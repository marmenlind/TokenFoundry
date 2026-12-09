package com.lindstruct.foundry.engine

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.lindstruct.foundry.model.ConflictRequest
import com.lindstruct.foundry.model.DomainFailure
import com.lindstruct.foundry.model.FolderObservation
import com.lindstruct.foundry.model.PendingReview
import com.lindstruct.foundry.model.SavedReview
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.WorkspaceView
import com.lindstruct.foundry.model.applyReviewed
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.prettyJson
import com.lindstruct.foundry.model.sameSources
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.wireJson
import com.lindstruct.foundry.platform.DiskConflict
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Owns optimistic review transactions, save/export workflows, and conflict resolution.
 */
class ReviewCoordinator(
    private val repo: ProjectRepository,
    private val sync: SyncCoordinator,
) {
    private val engine get() = repo.engine
    private val platform get() = repo.platform

    var pending by mutableStateOf<PendingReview?>(null)
        internal set
    var conflict by mutableStateOf<ConflictRequest?>(null)
        internal set

    var pendingDestination: String? = null
        internal set
    var pendingRepository: JsonObject? = null
        internal set
    var pendingCloud: JsonObject? = null
        internal set
    var folderReviewFiles: List<Source>? = null
        internal set

    internal var onClearModalState: () -> Unit = {}
    internal var onNavigate: (WorkspaceRoute) -> Unit = {}
    internal var onChooseResolver: (String?) -> Unit = {}
    internal var onReturnToGridAfterDialog: () -> Unit = {}
    internal var onAfterSaveSuccess: () -> Unit = {}
    internal var onClearCutPaths: () -> Unit = {}
    internal var onHasInline: () -> Boolean = { false }
    internal var onFinishInline: () -> Boolean = { true }
    internal var currentDialogKey: () -> String? = { null }
    internal var onRestoreDialogFromSaved: (String?) -> Unit = {}

    fun resetTransient() {
        folderReviewFiles = null
        pending = null
        pendingDestination = null
        conflict = null
        pendingRepository = null
        pendingCloud = null
    }

    private fun rememberReview() {
        val transaction = pending ?: return
        repo.updateProject {
            it.copy(
                savedReview = SavedReview(
                    transaction = transaction,
                    form = currentDialogKey(),
                    destination = pendingDestination,
                    repository = pendingRepository,
                    cloud = pendingCloud,
                    folderFiles = folderReviewFiles,
                ),
            )
        }
    }

    fun restoreSavedUi() {
        val p = repo.project ?: return
        val saved = p.savedReview
        if (saved != null) {
            if (saved.transaction.expectedRevision == repo.view?.revision) {
                val restoredSnapshot = saved.transaction.review.view.snapshot ?: p.history.current
                engine.inspect(restoredSnapshot, p.resolver, p.contexts, p.editingSet)
                pending = saved.transaction
                onRestoreDialogFromSaved(saved.form)
                pendingDestination = saved.destination
                pendingRepository = saved.repository
                pendingCloud = saved.cloud
                folderReviewFiles = saved.folderFiles
            } else {
                repo.message = "The draft changed. Reopen the saved input and review it again."
            }
        }
        if (pending == null && p.conflict?.active == true) resumeConflict()
    }

    fun prepare(
        operation: String,
        args: JsonObject = obj(),
        save: Boolean = false,
        finalAction: String? = null,
    ) = repo.safe {
        val p = repo.project ?: return@safe
        val current = checkNotNull(repo.view)
        try {
            val review = engine.review(operation, p.history.current, args, p.resolver, p.contexts, p.editingSet)
            pending = PendingReview(review, current.revision, save, finalAction)
            rememberReview()
            conflict = null
            repo.message = ""
            repo.onPublish()
        } catch (failure: DomainFailure) {
            if (failure.conflicts.isEmpty() && failure.renames.isEmpty()) throw failure
            val isFolderReview = operation == "latest" &&
                folderReviewFiles != null &&
                (finalAction == "folderRefresh" || finalAction == "conflict" && conflict?.folderReview == true)
            recordConflict(
                ConflictRequest(
                    operation = operation,
                    args = args,
                    revision = current.revision,
                    conflicts = wireJson.decodeFromJsonElement(failure.conflicts),
                    renames = wireJson.decodeFromJsonElement(failure.renames),
                    folderReview = isFolderReview,
                ),
            )
        }
    }

    fun resolveSourceRenames(choices: JsonArray) {
        val request = conflict ?: return
        check(repo.view?.revision == request.revision) { "The draft changed. Review source moves again." }
        prepare(request.operation, JsonObject(request.args + ("renames" to choices)), finalAction = "conflict")
    }

    fun resolveConflicts(choices: JsonArray) {
        val request = conflict ?: return
        if (repo.view?.revision != request.revision) {
            conflict = null
            repo.notify("The draft changed. Start the conflict review again.")
            return
        }
        prepare(request.operation, JsonObject(request.args + ("choices" to choices)), finalAction = "conflict")
    }

    fun recordConflict(request: ConflictRequest) {
        val saved = request.copy(repository = pendingRepository, cloud = pendingCloud, destination = pendingDestination)
        conflict = saved
        repo.updateProject { it.copy(conflict = saved, savedReview = null) }
    }

    fun resumeConflict() {
        val saved = repo.project?.conflict ?: return
        if (saved.revision != repo.view?.revision) {
            repo.notify("The draft changed. Start a new review to check the current conflicts.")
            return
        }
        if (saved.folderReview && repo.project?.destination != null) {
            folderReviewFiles = wireJson.decodeFromJsonElement(saved.args.getValue("files"))
        }
        conflict = saved
        pendingRepository = saved.repository
        pendingCloud = saved.cloud
        pendingDestination = saved.destination
    }

    fun cancelReview() {
        repo.updateProject { it.copy(savedReview = null) }
        folderReviewFiles = null
        pending = null
        pendingDestination = null
        pendingRepository = null
        pendingCloud = null
        if (repo.project?.conflict?.active == true) resumeConflict()
        repo.onPublish()
    }

    fun acceptReview() {
        val transaction = pending ?: return
        if (transaction.save) {
            repo.perform { saveReviewed(transaction) }
            return
        }
        if (folderReviewFiles != null &&
            (transaction.finalAction == "folderRefresh" || transaction.finalAction == "conflict")
        ) {
            repo.perform {
                val p = repo.project ?: return@perform
                val destination = p.destination ?: return@perform
                val known = (p.history.current.files + p.history.current.baseline).map { it.path }.toSet()
                val observed = repo.folderProjectFiles(
                    p.history.current.name,
                    platform.readDestination(destination),
                    known,
                )
                if (repo.project?.id != p.id || repo.project?.destination != destination || pending != transaction) {
                    return@perform
                }
                if (!sameSources(observed, checkNotNull(folderReviewFiles))) {
                    sync.folderObservation = FolderObservation(p.id, destination, observed)
                    folderReviewFiles = observed
                    pending = null
                    conflict = null
                    repo.updateProject { it.copy(conflict = null, savedReview = null) }
                    prepare(
                        "latest",
                        obj(
                            "files" to wireJson.encodeToJsonElement(
                                kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
                                observed,
                            ),
                            "previewCurrent" to true.j(),
                        ),
                        finalAction = "folderRefresh",
                    )
                    repo.message = "Project files changed again. Review the current files before applying."
                } else {
                    folderReviewFiles = null
                    applyReview(transaction)
                }
            }
            return
        }
        applyReview(transaction)
    }

    private fun applyReview(transaction: PendingReview) {
        repo.safe {
            val p = repo.project ?: return@safe
            val current = checkNotNull(repo.view)
            val next = applyReviewed(p, transaction, current.revision)
            val dialogKey = currentDialogKey().orEmpty()
            val remap = transaction.review.structure?.paths
                .orEmpty()
                .filter { !it.to.isNullOrEmpty() && it.from.isNotEmpty() }
                .associate { it.from to it.to!! }
            val validPaths = transaction.review.view.rows.mapTo(HashSet()) { it.path }
            fun remapAndFilter(path: String): String? {
                val mapped = remap[path] ?: path
                return mapped.takeIf { it in validPaths }
            }
            val nextChecked = next.grid.checked.mapNotNull(::remapAndFilter).toSet()
            val mappedActive = remapAndFilter(next.grid.path).orEmpty()
            val resolvedActive = transaction.review.path.takeIf { it.isNotEmpty() && it in validPaths }
                ?: mappedActive
            val nextAnchor = next.grid.anchor?.let(::remapAndFilter)
            repo.updateProject(refresh = true) {
                next.copy(
                    savedReview = null,
                    activeForm = null,
                    forms = next.forms - dialogKey,
                    grid = next.grid.copy(
                        path = resolvedActive,
                        checked = nextChecked,
                        anchor = nextAnchor,
                    ),
                    repository = pendingRepository ?: next.repository,
                    cloud = pendingCloud ?: next.cloud,
                    sharedBasis = pendingCloud?.get("draft")?.jsonObject?.get("files")?.let {
                        wireJson.decodeFromJsonElement(it)
                    } ?: next.sharedBasis,
                    destination = pendingDestination ?: next.destination,
                    conflict = if (transaction.finalAction in listOf("conflict", "folderRefresh")) {
                        null
                    } else {
                        next.conflict
                    },
                )
            }
            repo.project?.destination?.let { repo.rememberFolder(it, repo.project!!.history.current.name) }
            pendingRepository = null
            pendingCloud = null
            pendingDestination = null
            if (transaction.finalAction == "launchProposal") {
                repo.recovery = repo.recovery.copy(pendingProposal = null)
            }
            pending = null
            folderReviewFiles = null
            onClearModalState()
            repo.message = ""
            onReturnToGridAfterDialog()
            if (transaction.finalAction == "resolverSetup") {
                val added = transaction.review.view.resolvers.lastOrNull { config ->
                    p.history.current.files.none { it.path == config.file }
                }
                if (added != null) {
                    onChooseResolver(added.file)
                    onNavigate(WorkspaceRoute.Variants)
                }
            }
            if (transaction.finalAction == "cut") onClearCutPaths()
            val action = transaction.finalAction
            if (action?.startsWith("inspector:") == true) {
                repo.updateProject { it.copy(forms = it.forms - action.removePrefix("inspector:")) }
            }
            if (transaction.finalAction == "download") export("archive")
            repo.onPublish()
        }
    }

    fun save() = repo.perform {
        val p = repo.project ?: return@perform
        if (onHasInline() || pending != null) return@perform
        var target = p
        if (p.repository != null) {
            prepare("review", save = true, finalAction = "github")
            return@perform
        }
        if (p.destination == null) {
            val destination = platform.chooseDestination() ?: return@perform
            val observed = platform.readDestination(destination)
            check(repo.project?.id == p.id && repo.project?.history?.current == p.history.current) {
                "The project changed while choosing a folder. Review the current draft before saving."
            }
            pendingDestination = destination
            val args = obj(
                "files" to wireJson.encodeToJsonElement(
                    kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
                    observed,
                ),
            )
            val attached: WorkspaceView = try {
                wireJson.decodeFromJsonElement(engine.call("attach", p.history.current, args))
            } catch (failure: DomainFailure) {
                if (failure.conflicts.isEmpty() && failure.renames.isEmpty()) throw failure
                pending = null
                recordConflict(
                    ConflictRequest(
                        operation = "attachReview",
                        args = args,
                        revision = checkNotNull(repo.view).revision,
                        conflicts = wireJson.decodeFromJsonElement(failure.conflicts),
                        renames = wireJson.decodeFromJsonElement(failure.renames),
                    ),
                )
                return@perform
            }
            target = p.copy(history = p.history.copy(current = attached.snapshot ?: p.history.current))
        }
        val review = engine.review(
            "review",
            target.history.current,
            resolver = target.resolver,
            contexts = target.contexts,
            layer = target.editingSet,
        )
        pending = PendingReview(review, checkNotNull(repo.view).revision, save = true)
        rememberReview()
        repo.onPublish()
    }

    private suspend fun saveReviewed(transaction: PendingReview) {
        val p = repo.project ?: return
        val current = checkNotNull(repo.view)
        check(transaction.expectedRevision == current.revision) { "The draft changed. Review it again before saving." }
        check(transaction.review.validationErrors.isEmpty()) { transaction.review.validationErrors.joinToString("\n") }
        if (transaction.finalAction == "github") {
            saveGitHub(transaction)
            return
        }
        val destination = pendingDestination ?: p.destination ?: error("Choose a save folder.")
        val snapshot = transaction.review.view.snapshot ?: p.history.current
        val fileChanges = engine.workspaceChanges(snapshot).changes
        try {
            platform.saveFiles(destination, snapshot.baseline, fileChanges)
            repo.replaceProject(p.id) { latest ->
                val history = if (latest.history.current == p.history.current) {
                    latest.history.apply(snapshot).saved()
                } else {
                    latest.history.copy(current = latest.history.current.copy(baseline = snapshot.files))
                }
                latest.copy(history = history, destination = destination, savedReview = null, activeForm = null)
            }
            repo.rememberFolder(destination, p.history.current.name)
            if (repo.project?.id == p.id && pending == transaction) {
                sync.folderObservation = FolderObservation(p.id, destination, snapshot.files)
                pending = null
                folderReviewFiles = null
                pendingDestination = null
                onClearModalState()
                repo.message = "Saved to folder"
                onAfterSaveSuccess()
            }
        } catch (changed: DiskConflict) {
            folderReviewFiles = changed.latest
            val args = obj(
                "files" to wireJson.encodeToJsonElement(
                    kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
                    changed.latest,
                ),
            )
            try {
                val review = engine.review(
                    "latest",
                    snapshot,
                    args,
                    resolver = p.resolver,
                    contexts = p.contexts,
                    layer = p.editingSet,
                )
                pending = PendingReview(review, current.revision, save = true)
                rememberReview()
            } catch (failure: DomainFailure) {
                if (failure.conflicts.isEmpty() && failure.renames.isEmpty()) throw failure
                pending = null
                recordConflict(
                    ConflictRequest(
                        operation = "latest",
                        args = args,
                        revision = current.revision,
                        conflicts = wireJson.decodeFromJsonElement(failure.conflicts),
                        renames = wireJson.decodeFromJsonElement(failure.renames),
                        folderReview = true,
                    ),
                )
            }
            repo.message = "Files changed on disk. Review the merged draft, then save again."
        }
        repo.onPublish()
    }

    private suspend fun saveGitHub(transaction: PendingReview) {
        val p = repo.project ?: return
        val pin = p.repository ?: return
        sync.repositoryPhaseProject = p.id
        sync.repositoryPhase = "saving"
        sync.repositoryProblem = ""
        val written = transaction.review.view.snapshot ?: p.history.current
        val fileChanges = engine.workspaceChanges(written).changes
        val request = obj(
            "repository" to pin.getValue("repository"),
            "revision" to pin.getValue("revision"),
            "root" to pin["root"],
            "branch" to pin["branch"],
            "changes" to wireJson.encodeToJsonElement(
                kotlinx.serialization.builtins.ListSerializer(com.lindstruct.foundry.model.FileChange.serializer()),
                fileChanges,
            ),
            "workspace" to p.cloud?.get("id"),
        )
        try {
            val result = sync.api("/git/propose", "POST", request)
            val url = result.string("url")
            require(url.startsWith("https://github.com/" + pin.string("repository") + "/pull/")) {
                "The backend returned an invalid pull request URL. Retain the reviewed draft and retry."
            }
            repo.replaceProject(p.id) { latest ->
                val history = if (latest.history.current == p.history.current) {
                    latest.history.apply(written).saved()
                } else {
                    latest.history.copy(current = latest.history.current.copy(baseline = written.files))
                }
                val encodedWritten = wireJson.encodeToJsonElement(
                    kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
                    written.files,
                )
                latest.copy(
                    history = history,
                    savedReview = null,
                    activeForm = null,
                    repository = JsonObject(pin + result + mapOf("pullRequest" to url.j(), "files" to encodedWritten)),
                    cloud = result["workspace"]?.jsonObject ?: latest.cloud,
                )
            }
            if (repo.project?.id == p.id && pending == transaction) {
                pending = null
                onClearModalState()
                repo.message = "Pull request saved"
                onAfterSaveSuccess()
            }
        } catch (failure: DomainFailure) {
            if (failure.status != 409 || failure.code !in listOf("base_changed", "proposal_unavailable")) {
                sync.repositoryProblem = failure.message.orEmpty()
                throw failure
            }
            val latest = sync.api(
                "/git/open",
                "POST",
                obj(
                    "repository" to pin.getValue("repository"),
                    "root" to pin["root"],
                    "branch" to if (failure.code == "proposal_unavailable") null else pin["branch"],
                ),
            )
            if (repo.project?.id != p.id ||
                repo.project?.history?.current != p.history.current ||
                pending != transaction
            ) {
                repo.notify(
                    "The repository changed while saving. Reopen its draft and check the latest repository revision.",
                )
                return
            }
            pendingRepository = latest
            prepare("latest", obj("files" to latest.getValue("files")))
            repo.notify(failure.message.orEmpty())
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            sync.repositoryProblem = error.message.orEmpty()
            throw error
        } finally {
            sync.repositoryPhase = null
        }
    }

    fun reviewForSave() {
        val p = repo.project
        if (!platform.isWeb || p?.repository != null || p?.destination != null) save()
        else prepare("review", finalAction = "download")
    }

    fun export(kind: String) = repo.perform {
        val p = repo.project ?: return@perform
        val result = engine.call(kind, p.history.current, resolver = p.resolver, contexts = p.contexts)
        val bytes = if (kind in listOf("archive", "editableSources")) {
            result.jsonArray.map { it.jsonPrimitive.int.toByte() }.toByteArray()
        } else {
            val raw = if (result is JsonPrimitive) result.content else prettyJson.encodeToString(result)
            raw.encodeToByteArray()
        }
        val suffix = when (kind) {
            "archive", "editableSources" -> ".zip"
            "patch" -> ".patch"
            "proposalExport" -> ".changes.json"
            else -> ".resolved.json"
        }
        platform.download(p.history.current.name + suffix, bytes)
    }

    fun downloadSource(file: Source) = repo.perform {
        platform.download(file.path.substringAfterLast('/'), file.text.encodeToByteArray(), "application/json")
    }

    fun revertFile(file: String) = repo.safe { repo.transform("revertFile", obj("file" to file.j())) }

    fun revertToken(file: String, path: String) =
        repo.safe { repo.transform("revertToken", obj("file" to file.j(), "path" to path.j())) }

    fun discard() = repo.safe {
        repo.transform("discard")
        onClearModalState()
    }

    fun reviewLaunchProposal() {
        repo.recovery.pendingProposal?.let {
            prepare("proposal", obj("text" to it.j(), "format" to "json".j()), finalAction = "launchProposal")
        }
    }

    fun discardLaunchProposal() {
        repo.recovery = repo.recovery.copy(pendingProposal = null)
        onClearModalState()
        repo.persist()
    }
}
