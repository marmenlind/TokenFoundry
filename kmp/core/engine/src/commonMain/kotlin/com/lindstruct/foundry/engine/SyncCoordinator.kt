package com.lindstruct.foundry.engine

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.lindstruct.foundry.model.ConflictRequest
import com.lindstruct.foundry.model.DomainFailure
import com.lindstruct.foundry.model.FolderObservation
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.prettyJson
import com.lindstruct.foundry.model.sameSources
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.urlEncode
import com.lindstruct.foundry.model.wireJson
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Coordinates cloud workspaces, GitHub sessions/PRs, Figma syncing, and local folder monitoring.
 */
class SyncCoordinator(
    private val repo: ProjectRepository,
) {
    private val engine get() = repo.engine
    private val platform get() = repo.platform
    private val scope get() = repo.scope

    var cloudStatus by mutableStateOf("Local draft")
        internal set
    var cloudListing by mutableStateOf(JsonArray(emptyList()))
        internal set
    var cloudListed by mutableStateOf(false)
        internal set
    var cloudProblem by mutableStateOf("")
        internal set
    var cloudLoading by mutableStateOf(false)
        internal set
    private var cloudListRequest = 0

    var sessionInfo by mutableStateOf<JsonObject?>(null)
        internal set
    var sessionProblem by mutableStateOf("")
        internal set
    var sessionLoading by mutableStateOf(false)
        internal set
    var signingIn by mutableStateOf(false)
        internal set

    var cloudPhase by mutableStateOf("idle")
        internal set
    var cloudPhaseProject by mutableStateOf<String?>(null)
        internal set
    var repositoryPhase by mutableStateOf<String?>(null)
        internal set
    var repositoryPhaseProject by mutableStateOf<String?>(null)
        internal set
    var repositoryProblem by mutableStateOf("")
        internal set

    var inviteCode by mutableStateOf("")
        internal set
    var incomingReview by mutableStateOf<JsonObject?>(null)
        internal set

    var folderObservation by mutableStateOf<FolderObservation?>(null)
        internal set
    private var folderMonitor: Job? = null
    private var monitoredFolder: Pair<String, String>? = null
    private var folderScan = 0

    val folderChanged: Boolean
        get() = folderObservation?.let { obs ->
            val p = repo.project
            val files = obs.files
            p != null &&
                obs.projectId == p.id &&
                obs.destination == p.destination &&
                files != null &&
                !sameSources(files, p.history.current.baseline)
        } == true

    private var authJob: Job? = null
    private var sessionRequest = 0
    private val sessionInitialization = Mutex()
    private var bearer: String? = null
    private var syncing = false

    // Callbacks wired by ReviewCoordinator / FoundrySession to coordinate active UI modals.
    internal var isUiBusyForSync: () -> Boolean = { false }
    internal var isInlineOpen: () -> Boolean = { false }
    internal var isDialogOpen: () -> Boolean = { false }
    internal var onPrepareReview: (String, JsonObject, Boolean, String?) -> Unit = { _, _, _, _ -> }
    internal var onRecordConflict: (ConflictRequest) -> Unit = {}
    internal var onSetPendingDestination: (String?) -> Unit = {}
    internal var onSetPendingRepository: (JsonObject?) -> Unit = {}
    internal var onSetPendingCloud: (JsonObject?) -> Unit = {}
    internal var onSetFolderReviewFiles: (List<Source>?) -> Unit = {}
    internal var onDismissDialog: () -> Unit = {}
    internal var onClearPendingAndConflict: () -> Unit = {}

    fun resetSessionForApiBase(base: String) {
        cancelSignIn()
        sessionRequest++
        sessionInfo = null
        sessionLoading = false
        sessionProblem = ""
        repo.recovery = repo.recovery.copy(apiBase = base.trimEnd('/'))
        bearer = null
        repo.persist()
    }

    private suspend fun requestJson(
        base: String,
        path: String,
        method: String,
        body: JsonElement?,
        token: String?,
    ): JsonObject {
        val response = platform.request(base, path, method, body?.toString(), token)
        val result = runCatching { wireJson.parseToJsonElement(response.body).jsonObject }.getOrNull()
        if (response.status !in 200..299) {
            val fallback = "The request failed (${response.status}). Your draft is retained."
            throw DomainFailure(
                message = result?.string("message", fallback) ?: fallback,
                conflicts = result?.get("conflicts")?.jsonArray ?: JsonArray(emptyList()),
                code = result?.string("code").orEmpty(),
                status = response.status,
            )
        }
        return result
            ?: throw Exception(
                "The backend returned an incomplete response (${response.status}). Your draft is retained.",
            )
    }

    private fun sessionView(data: JsonObject): JsonObject =
        engine.call("githubSession", args = obj("data" to data)).jsonObject

    fun setApiBase(base: String) {
        if (repo.recovery.apiBase == base) return
        authJob?.cancel()
        platform.cancelSignIn()
        authJob = null
        sessionRequest++
        cloudListRequest++
        bearer = null
        signingIn = false
        sessionLoading = false
        cloudLoading = false
        sessionInfo = null
        sessionProblem = ""
        cloudListing = JsonArray(emptyList())
        cloudListed = false
        cloudProblem = ""
        repo.recovery = repo.recovery.copy(apiBase = base)
        repo.persist()
    }

    suspend fun api(path: String, method: String = "GET", body: JsonElement? = null): JsonObject {
        val base = repo.recovery.apiBase
        var token: String? = null
        if (!platform.isWeb && path != "/git/session/anonymous") {
            sessionInitialization.withLock {
                check(base == repo.recovery.apiBase) { "The backend changed. Try again." }
                token = bearer ?: platform.loadSession(base)
                if (token == null) {
                    token = requestJson(base, "/git/session/anonymous", "POST", null, null).string("token")
                    currentCoroutineContext().ensureActive()
                    check(base == repo.recovery.apiBase) { "The backend changed. Try again." }
                    platform.saveSession(base, token)
                }
                check(base == repo.recovery.apiBase) { "The backend changed. Try again." }
                bearer = token
            }
        }
        val result = requestJson(base, path, method, body, token)
        check(base == repo.recovery.apiBase) { "The backend changed. Try again." }
        return result
    }

    fun refreshSession() {
        val request = ++sessionRequest
        sessionLoading = true
        scope.launch {
            try {
                val result = sessionView(api("/git/session"))
                if (request == sessionRequest) {
                    sessionInfo = result
                    sessionProblem = ""
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: DomainFailure) {
                if (request == sessionRequest) {
                    if (error.status in listOf(401, 403)) {
                        val state = if (error.status == 401) "signed-out" else "forbidden"
                        sessionInfo = obj("state" to state.j())
                        sessionProblem = ""
                    } else {
                        sessionProblem = error.message.orEmpty()
                    }
                }
            } catch (error: Exception) {
                if (request == sessionRequest) sessionProblem = error.message.orEmpty()
            } finally {
                if (request == sessionRequest) sessionLoading = false
            }
        }
    }

    fun signIn() {
        if (signingIn) return
        val base = repo.recovery.apiBase
        sessionRequest++
        sessionLoading = false
        signingIn = true
        sessionProblem = ""
        authJob = scope.launch {
            try {
                val token = platform.signIn(base)
                currentCoroutineContext().ensureActive()
                if (token == null && !platform.isWeb) return@launch
                check(repo.recovery.apiBase == base) { "The backend changed. Start sign-in again." }
                val session = sessionView(requestJson(base, "/git/session", "GET", null, token))
                check(session.string("state") == "connected") { "GitHub sign-in did not complete. Try again." }
                currentCoroutineContext().ensureActive()
                check(repo.recovery.apiBase == base) { "The backend changed. Start sign-in again." }
                if (!platform.isWeb) {
                    sessionInitialization.withLock {
                        check(repo.recovery.apiBase == base) { "The backend changed. Start sign-in again." }
                        platform.saveSession(base, token)
                        bearer = token
                    }
                }
                sessionInfo = session
                repo.message = "GitHub connected"
                listCloud()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                sessionProblem = error.message ?: "GitHub sign-in failed."
                repo.message = sessionProblem
            } finally {
                signingIn = false
                repo.onPublish()
            }
        }
    }

    fun cancelSignIn() {
        authJob?.cancel()
        platform.cancelSignIn()
        authJob = null
    }

    fun signOut() = repo.perform {
        platform.request(repo.recovery.apiBase, "/git/sign-out", "POST", bearer = bearer)
        bearer = null
        platform.saveSession(repo.recovery.apiBase, null)
        sessionInfo = obj("state" to "signed-out".j())
        sessionProblem = ""
        listCloud()
        repo.message = "Signed out. Local drafts are retained."
    }

    fun listCloud() {
        val request = ++cloudListRequest
        cloudLoading = true
        scope.launch {
            try {
                val result = api("/git/workspaces")
                if (request == cloudListRequest) {
                    cloudListing = result["workspaces"]?.jsonArray ?: JsonArray(emptyList())
                    cloudListed = true
                    cloudProblem = ""
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (request == cloudListRequest) cloudProblem = error.message.orEmpty()
            } finally {
                if (request == cloudListRequest) cloudLoading = false
            }
        }
    }

    fun openCloud(id: String) = repo.perform {
        val cloud = api("/git/workspaces/$id")
        val draft = cloud.getValue("draft").jsonObject
        val baseline = cloud.getValue("baseline").jsonObject
        repo.openSnapshot(
            Snapshot(
                cloud.string("name"),
                wireJson.decodeFromJsonElement(draft.getValue("files")),
                wireJson.decodeFromJsonElement(baseline.getValue("files")),
            ),
        )
        repo.updateProject {
            it.copy(
                cloud = cloud,
                repository = cloud["repository"]?.jsonObject,
                sharedBasis = wireJson.decodeFromJsonElement(draft.getValue("files")),
            )
        }
    }

    fun deleteCloud(id: String) = repo.perform {
        api("/git/workspaces/$id", "DELETE")
        repo.recovery = repo.recovery.copy(
            projects = repo.recovery.projects.map {
                if (it.cloud?.string("id") == id) {
                    it.copy(cloud = null, sharedBasis = null, sharedCheckpoint = null, sharedRepository = null)
                } else {
                    it
                }
            },
        )
        cloudListing = JsonArray(cloudListing.filter { it.jsonObject.string("id") != id })
        onDismissDialog()
        repo.persist()
    }

    fun openRepository(repository: String, root: String, destination: Boolean = false) = repo.perform {
        val response = api(
            "/git/open",
            "POST",
            obj("repository" to repository.j(), "root" to root.j(), "destination" to destination.j()),
        )
        if (destination && repo.project != null) {
            onSetPendingRepository(response)
            onPrepareReview(
                "attachReview",
                obj("files" to response.getValue("files"), "root" to root.j()),
                false,
                "connectGitHub",
            )
        } else {
            repo.openSnapshot(
                Snapshot(
                    repository.substringAfter('/'),
                    wireJson.decodeFromJsonElement(response.getValue("files")),
                ),
            )
            repo.updateProject { it.copy(repository = response) }
        }
    }

    fun checkRepository() = repo.perform {
        val p = repo.project ?: return@perform
        val pin = p.repository ?: return@perform
        repositoryPhaseProject = p.id
        repositoryPhase = "checking"
        repositoryProblem = ""
        try {
            val latest = api(
                "/git/open",
                "POST",
                obj("repository" to pin["repository"], "root" to pin["root"], "branch" to pin["branch"]),
            )
            onSetPendingRepository(latest)
            onPrepareReview("latest", obj("files" to latest.getValue("files")), false, null)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            repositoryProblem = error.message.orEmpty()
            throw error
        } finally {
            repositoryPhase = null
        }
    }

    fun disconnectFolder() {
        onSetFolderReviewFiles(null)
        repo.updateProject { it.copy(destination = null) }
        onDismissDialog()
    }

    fun connectFolder() = repo.perform {
        val original = repo.project ?: return@perform
        val destination = platform.chooseDestination() ?: return@perform
        val observed = platform.readDestination(destination)
        if (repo.project?.id != original.id || repo.project?.history?.current != original.history.current) {
            repo.message = "The project changed. Connect the folder again to review the current draft."
            return@perform
        }
        onSetPendingDestination(destination)
        onPrepareReview(
            "attachReview",
            obj(
                "files" to wireJson.encodeToJsonElement(
                    kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
                    observed,
                ),
            ),
            false,
            null,
        )
    }

    fun checkFolder() = repo.perform {
        val original = repo.project ?: return@perform
        val destination = original.destination ?: return@perform
        check(!isUiBusyForSync()) { "Finish the current edit or review before checking folder changes." }
        val scan = ++folderScan
        val known = (original.history.current.files + original.history.current.baseline).map { it.path }.toSet()
        val files = repo.folderProjectFiles(
            original.history.current.name,
            platform.readDestination(destination),
            known,
        )
        if (repo.project?.id != original.id || repo.project?.destination != destination || scan != folderScan) {
            return@perform
        }
        folderObservation = FolderObservation(original.id, destination, files)
        if (sameSources(files, repo.project!!.history.current.baseline)) {
            onSetFolderReviewFiles(null)
            repo.message = "Project files are up to date"
            return@perform
        }
        onSetFolderReviewFiles(files)
        onPrepareReview(
            "latest",
            obj(
                "files" to wireJson.encodeToJsonElement(
                    kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
                    files,
                ),
                "previewCurrent" to true.j(),
            ),
            false,
            "folderRefresh",
        )
    }

    fun restartFolderMonitor(force: Boolean = false) {
        if (!repo.ready) return
        val target = repo.project?.destination?.takeIf { platform.monitorsFolders }?.let { repo.project!!.id to it }
        if (!force && target == monitoredFolder) return
        folderMonitor?.cancel()
        folderMonitor = null
        monitoredFolder = target
        folderScan++
        folderObservation = null
        if (target == null) return
        folderMonitor = scope.launch {
            try {
                platform.destinationChanges(target.second).collectLatest {
                    delay(200)
                    while (repo.busy) delay(100)
                    observeFolder(target.first, target.second)
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (monitoredFolder == target) {
                    folderObservation = FolderObservation(
                        target.first,
                        target.second,
                        problem = error.message ?: "The folder could not be checked.",
                    )
                }
            }
        }
    }

    private suspend fun observeFolder(id: String, destination: String) {
        val original = repo.project?.takeIf { it.id == id && it.destination == destination } ?: return
        val scan = ++folderScan
        val known = (original.history.current.files + original.history.current.baseline).map { it.path }.toSet()
        val files = repo.folderProjectFiles(
            original.history.current.name,
            platform.readDestination(destination),
            known,
        )
        if (repo.project?.id != id || repo.project?.destination != destination || folderScan != scan || repo.busy) {
            return
        }
        folderObservation = FolderObservation(id, destination, files)
    }

    fun retryFolderMonitor() = restartFolderMonitor(force = true)

    fun folderWindowFocused() {
        val p = repo.project ?: return
        val destination = p.destination ?: return
        if (!platform.monitorsFolders) return
        scope.launch {
            while (repo.busy) delay(100)
            try {
                observeFolder(p.id, destination)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (repo.project?.id == p.id && repo.project?.destination == destination) {
                    folderObservation = FolderObservation(p.id, destination, problem = error.message.orEmpty())
                }
            }
        }
    }

    fun syncCloud() = repo.perform { syncShared(background = false) }

    suspend fun pollCloud(): Boolean {
        if (repo.project?.cloud == null || syncing || repo.busy || isUiBusyForSync()) return true
        if (!platform.online || !platform.isForeground) return true
        return syncShared(background = true)
    }

    private suspend fun syncShared(background: Boolean = false): Boolean {
        val p = repo.project ?: return true
        if (syncing) return true
        syncing = true
        if (!background) {
            cloudPhaseProject = p.id
            cloudPhase = "saving"
        }
        try {
            val before = p.history.current
            var cloud = p.cloud?.let { api("/git/workspaces/" + it.string("id")) }
            if (cloud == null) {
                cloud = api("/git/workspaces", "POST", obj("client" to p.id.j(), "snapshot" to sharedSnapshot(p)))
            } else {
                val basis = p.sharedBasis?.let {
                    wireJson.encodeToJsonElement(kotlinx.serialization.builtins.ListSerializer(Source.serializer()), it)
                } ?: checkNotNull(p.cloud).getValue("draft").jsonObject.getValue("files")
                val remote = cloud.getValue("draft").jsonObject
                val remoteCheckpoint: List<Source> = wireJson.decodeFromJsonElement(
                    cloud.getValue("baseline").jsonObject.getValue("files"),
                )
                val checkpoint = p.sharedCheckpoint ?: wireJson.decodeFromJsonElement(
                    checkNotNull(p.cloud).getValue("baseline").jsonObject.getValue("files"),
                )
                val previousRepository = p.sharedRepository ?: checkNotNull(p.cloud)["repository"]?.jsonObject
                val remoteRepository = cloud["repository"]?.jsonObject
                val localCheckpointChanged =
                    before.baseline != checkpoint || repositoryPin(p.repository) != previousRepository
                val remoteCheckpointChanged =
                    remoteCheckpoint != checkpoint || remoteRepository != previousRepository
                if (localCheckpointChanged && remoteCheckpointChanged &&
                    (before.baseline != remoteCheckpoint || repositoryPin(p.repository) != remoteRepository)
                ) {
                    error(
                        "The repository checkpoint changed in another client. " +
                            "Keep your draft and review the latest repository revision.",
                    )
                }
                val args = obj("baseline" to basis, "remote" to remote.getValue("files"))
                val files = try {
                    engine.call("mergeShared", before, args)
                } catch (failure: DomainFailure) {
                    if (failure.conflicts.isEmpty() && failure.renames.isEmpty()) throw failure
                    onSetPendingCloud(cloud)
                    onRecordConflict(
                        ConflictRequest(
                            operation = "mergeSharedReview",
                            args = args,
                            revision = checkNotNull(repo.view).revision,
                            conflicts = wireJson.decodeFromJsonElement(failure.conflicts),
                            renames = wireJson.decodeFromJsonElement(failure.renames),
                        ),
                    )
                    cloudPhaseProject = p.id
                    cloudPhase = "conflict"
                    cloudStatus = "Review concurrent edits before syncing"
                    return true
                }
                if (repo.project?.id != p.id ||
                    repo.project?.history?.current != before ||
                    isInlineOpen() ||
                    isDialogOpen()
                ) {
                    cloudPhaseProject = p.id
                    cloudPhase = "updates"
                    cloudStatus = "Remote updates available. Finish the current edit, then sync."
                    return true
                }
                val repository = if (localCheckpointChanged) {
                    p.repository
                } else {
                    remoteRepository?.let {
                        JsonObject(p.repository.orEmpty().filterKeys { k -> k != "branch" && k != "pullRequest" } + it)
                    }
                }
                val mergedFiles: List<Source> = wireJson.decodeFromJsonElement(files)
                val merged = p.copy(
                    repository = repository,
                    history = p.history.copy(
                        current = before.copy(
                            files = mergedFiles,
                            baseline = if (localCheckpointChanged) before.baseline else remoteCheckpoint,
                        ),
                    ),
                )
                val remoteFiles: List<Source> = wireJson.decodeFromJsonElement(remote.getValue("files"))
                val needsUpload = merged.history.current.files != remoteFiles ||
                    merged.history.current.baseline != remoteCheckpoint ||
                    repositoryPin(merged.repository) != remoteRepository
                if (needsUpload) {
                    cloudPhaseProject = p.id
                    cloudPhase = "saving"
                    cloud = api(
                        "/git/workspaces/" + cloud.string("id"),
                        "PUT",
                        obj("before" to remote.getValue("revision"), "snapshot" to sharedSnapshot(merged)),
                    )
                }
            }
            if (repo.project?.id == p.id &&
                repo.project?.history?.current == before &&
                !isInlineOpen() &&
                !isDialogOpen()
            ) {
                val draft: List<Source> = wireJson.decodeFromJsonElement(
                    cloud.getValue("draft").jsonObject.getValue("files"),
                )
                val checkpoint: List<Source> = wireJson.decodeFromJsonElement(
                    cloud.getValue("baseline").jsonObject.getValue("files"),
                )
                val pin = cloud["repository"]?.jsonObject
                val expectedRepo = pin?.let { remotePin ->
                    val baseRepo = p.repository.orEmpty().filterKeys { k -> k != "branch" && k != "pullRequest" }
                    JsonObject(baseRepo + remotePin)
                }
                val unchanged = p.cloud == cloud &&
                    before.files == draft &&
                    before.baseline == checkpoint &&
                    p.repository == expectedRepo &&
                    p.sharedBasis == draft &&
                    p.sharedCheckpoint == checkpoint &&
                    p.sharedRepository == pin
                if (!unchanged) {
                    repo.replaceProject(p.id) { current ->
                        val nextRepo = pin?.let { remote ->
                            val baseRepo = current.repository.orEmpty().filterKeys { k ->
                                k != "branch" && k != "pullRequest"
                            }
                            JsonObject(baseRepo + remote)
                        }
                        current.copy(
                            history = current.history.copy(current = before.copy(files = draft, baseline = checkpoint)),
                            repository = nextRepo,
                            cloud = cloud,
                            sharedBasis = draft,
                            sharedCheckpoint = checkpoint,
                            sharedRepository = pin,
                        )
                    }
                }
                cloudPhaseProject = p.id
                cloudPhase = "saved"
                cloudStatus = "Cloud draft saved"
            } else {
                repo.replaceProject(p.id) {
                    it.copy(
                        cloud = cloud,
                        sharedBasis = before.files,
                        sharedCheckpoint = before.baseline,
                        sharedRepository = repositoryPin(p.repository),
                    )
                }
                cloudPhaseProject = p.id
                cloudPhase = "updates"
                cloudStatus = "The response belongs to an earlier draft. Sync again to review updates."
            }
            return true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            cloudPhaseProject = p.id
            cloudPhase = "offline"
            if (background) return false
            throw error
        } finally {
            syncing = false
        }
    }

    private fun sharedSnapshot(p: com.lindstruct.foundry.model.ProjectSession) = obj(
        "name" to p.history.current.name.j(),
        "files" to wireJson.encodeToJsonElement(
            kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
            p.history.current.files,
        ),
        "baseline" to wireJson.encodeToJsonElement(
            kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
            p.history.current.baseline,
        ),
        "repository" to repositoryPin(p.repository),
    )

    suspend fun inspectPairingSeed(pair: String, secret: String): JsonObject? {
        val result = api("/git/workspaces/pairing-seed", "POST", obj("pair" to pair.j(), "secret" to secret.j()))
        return if (result["hasSeed"]?.jsonPrimitive?.boolean == true) result else null
    }

    fun createProjectFromFigmaPairing(
        pair: String,
        secret: String,
        document: String,
        name: String,
        role: String,
        projectName: String,
    ) = repo.perform {
        val seed = inspectPairingSeed(pair, secret)
            ?: throw IllegalStateException(
                "The Figma snapshot for this pairing link expired. Start pairing again from the plugin.",
            )
        val files: List<Source> = wireJson.decodeFromJsonElement(seed.getValue("files"))
        val resolvedName = projectName.trim().ifEmpty { seed.string("name").ifEmpty { name } }
        repo.openSnapshot(Snapshot(resolvedName, files, files))
        val created = repo.project ?: return@perform
        val cloud = api(
            "/git/workspaces",
            "POST",
            obj("client" to created.id.j(), "snapshot" to sharedSnapshot(created)),
        )
        val workspaceId = cloud.string("id")
        val result = api(
            "/git/workspaces/$workspaceId/pair",
            "POST",
            obj(
                "pair" to pair.j(),
                "secret" to secret.j(),
                "document" to document.j(),
                "name" to name.j(),
                "role" to role.j(),
            ),
        )
        val nextCloud = result["workspace"]?.jsonObject ?: result
        repo.updateProject {
            it.copy(
                cloud = nextCloud,
                sharedBasis = created.history.current.files,
                sharedCheckpoint = created.history.current.baseline,
            )
        }
        listCloud()
        onDismissDialog()
        repo.message = "Created $resolvedName from Figma and connected"
    }

    fun pairFigma(pair: String, secret: String, document: String, name: String, role: String) = repo.perform {
        if (repo.project?.cloud == null) syncShared()
        val cloud = repo.project?.cloud ?: return@perform
        val result = api(
            "/git/workspaces/" + cloud.string("id") + "/pair",
            "POST",
            obj(
                "pair" to pair.j(),
                "secret" to secret.j(),
                "document" to document.j(),
                "name" to name.j(),
                "role" to role.j(),
            ),
        )
        repo.updateProject { it.copy(cloud = result["workspace"]?.jsonObject ?: result) }
        onDismissDialog()
        repo.message = "Figma file connected"
    }

    fun cloudAction(action: String, body: JsonObject) = repo.perform {
        val p = repo.project ?: return@perform
        val cloud = p.cloud ?: return@perform
        val actual = if (action == "unlink") {
            val document = body.string("document")
            val entry = cloud["documents"]?.jsonArray?.firstOrNull {
                it.jsonObject.string("id") == document
            }?.jsonObject
            val before = obj(
                "file" to (
                    entry?.let { obj("id" to it["id"], "name" to it["name"], "role" to it["role"]) } ?: JsonNull
                    ),
                "connections" to entry?.get("connections")?.jsonArray.orEmpty().map {
                    it.jsonObject.string("id")
                }.sorted().j(),
                "incoming" to JsonArray(
                    cloud["incoming"]?.jsonArray.orEmpty()
                        .filter { it.jsonObject.string("document") == document }
                        .sortedBy { it.jsonObject.string("id") },
                ),
            )
            JsonObject(body + ("before" to before))
        } else {
            body
        }
        val result = api("/git/workspaces/" + cloud.string("id") + "/" + action, "POST", actual)
        repo.replaceProject(p.id) { it.copy(cloud = result["workspace"]?.jsonObject ?: result) }
        repo.message = "Workspace updated"
    }

    fun createFigmaInvite(role: String) = repo.perform {
        val id = repo.project?.id ?: return@perform
        if (repo.project?.cloud == null) syncShared()
        val cloud = repo.project?.cloud ?: return@perform
        check(repo.project?.id == id) { "The active project changed. Create a code in the current project." }
        val code = api("/git/workspaces/" + cloud.string("id") + "/invites", "POST", obj("role" to role.j()))
            .string("code")
        if (repo.project?.id == id) inviteCode = code
    }

    fun reconnectFigma(document: JsonObject) = repo.perform {
        val cloud = repo.project?.cloud ?: return@perform
        inviteCode = api(
            "/git/workspaces/" + cloud.string("id") + "/invites",
            "POST",
            obj("role" to document["role"], "document" to document["id"]),
        ).string("code")
    }

    fun copyInvite() = repo.perform { platform.writeClipboard(inviteCode) }

    fun downloadFigmaSnapshot() = repo.perform {
        val snapshot = repo.project?.history?.current ?: return@perform
        val encoded = prettyJson.encodeToString(
            JsonElement.serializer(),
            engine.callAsync("figmaSnapshot", snapshot),
        )
        platform.download("foundry-figma.json", encoded.encodeToByteArray(), "application/json")
    }

    fun reviewIncoming(incoming: JsonObject) = repo.perform {
        syncShared()
        if (isUiBusyForSync()) return@perform
        val cloud = repo.project?.cloud ?: return@perform
        val replicaParam = incoming["replica"]?.let { "&replica=" + urlEncode(it.text()) } ?: ""
        val path = "/git/workspaces/" + cloud.string("id") + "/review?document=" +
            urlEncode(incoming.string("document")) + replicaParam
        val review = api(path)
        val draftRev = review["current"]?.jsonObject?.get("revision")
            ?: cloud.getValue("draft").jsonObject.getValue("revision")
        val nextIncoming = JsonObject(
            review + mapOf(
                "document" to incoming.getValue("document"),
                "replica" to (incoming["replica"] ?: JsonNull),
                "draftRevision" to draftRev,
                "localRevision" to checkNotNull(repo.view).revision.j(),
            ),
        )
        incomingReview = nextIncoming
        repo.updateProject {
            it.copy(incomingReviews = it.incomingReviews + (incomingFormKey(nextIncoming) to nextIncoming))
        }
    }

    fun removeIncomingInput(key: String) =
        repo.updateProject { it.copy(incomingReviews = it.incomingReviews - key, forms = it.forms - key) }

    fun reviewRetainedIncoming(key: String) {
        repo.project?.incomingReviews?.get(key)?.let { reviewIncoming(it) }
    }

    fun resolveIncoming(choices: JsonArray) = repo.perform {
        val incoming = incomingReview ?: return@perform
        val p = repo.project ?: return@perform
        val cloud = p.cloud ?: return@perform
        check(incoming.string("localRevision") == repo.view?.revision) {
            "The local draft changed. Sync it and review the incoming changes again."
        }
        val before = p.history.current
        val result = api(
            "/git/workspaces/" + cloud.string("id") + "/resolve",
            "POST",
            obj(
                "document" to incoming["document"],
                "replica" to incoming["replica"]?.takeUnless { it == JsonNull },
                "proposal" to incoming["proposal"],
                "revision" to incoming["draftRevision"],
                "choices" to choices,
            ),
        )
        val nextCloud = result["workspace"]?.jsonObject
            ?: error("The workspace response is incomplete. Your draft is retained.")
        if (result["accepted"]?.jsonPrimitive?.boolean != true) {
            val nextReview = JsonObject(
                incoming + result + ("draftRevision" to nextCloud.getValue("draft").jsonObject.getValue("revision")),
            )
            // Preserve authored JSON, but require a fresh choice against changed sources.
            repo.form(incomingFormKey(incoming))
                .filterKeys { it.startsWith("custom:") }
                .forEach { (key, value) -> repo.setField(incomingFormKey(nextReview), key, value) }
            incomingReview = nextReview
            repo.replaceProject(p.id) {
                it.copy(
                    cloud = nextCloud,
                    incomingReviews = it.incomingReviews + (incomingFormKey(nextReview) to nextReview),
                )
            }
            repo.message = "The review changed. Review the current conflicts before applying."
        } else {
            val files: List<Source> = wireJson.decodeFromJsonElement(
                nextCloud.getValue("draft").jsonObject.getValue("files"),
            )
            repo.replaceProject(p.id) { current ->
                current.copy(
                    cloud = nextCloud,
                    sharedBasis = if (current.history.current == before) files else before.files,
                    history = if (current.history.current == before) {
                        current.history.apply(before.copy(files = files))
                    } else {
                        current.history
                    },
                )
            }
            repo.replaceProject(p.id) {
                it.copy(
                    incomingReviews = it.incomingReviews - incomingFormKey(incoming),
                    forms = it.forms - incomingFormKey(incoming),
                )
            }
            incomingReview = null
            repo.message = "Figma changes applied"
        }
    }
}

fun incomingFormKey(incoming: JsonObject): String =
    "incoming:" + incoming.string("document") + ":" +
        incoming["replica"].toString() + ":" +
        incoming["draftRevision"].toString() + ":" +
        incoming["proposal"].toString()

internal fun repositoryPin(repository: JsonObject?): JsonObject? = repository?.let {
    obj(
        "repository" to it["repository"],
        "root" to it["root"],
        "revision" to it["revision"],
        "branch" to it["branch"],
        "pullRequest" to it["pullRequest"],
    )
}
