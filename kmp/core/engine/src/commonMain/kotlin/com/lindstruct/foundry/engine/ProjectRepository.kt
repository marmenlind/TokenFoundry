package com.lindstruct.foundry.engine

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.lindstruct.foundry.model.AppRecovery
import com.lindstruct.foundry.model.FormDraft
import com.lindstruct.foundry.model.History
import com.lindstruct.foundry.model.PlatformText
import com.lindstruct.foundry.model.ProjectSession
import com.lindstruct.foundry.model.ProjectUiPreferences
import com.lindstruct.foundry.model.RecentFolder
import com.lindstruct.foundry.model.RecoveryCodec
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.UiPreferences
import com.lindstruct.foundry.model.WorkspaceView
import com.lindstruct.foundry.model.copyRecord
import com.lindstruct.foundry.model.detachedRecoverySession
import com.lindstruct.foundry.model.exampleSnapshot
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.prettyJson
import com.lindstruct.foundry.model.projectCopyKey
import com.lindstruct.foundry.model.projectExampleSnapshot
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.wireJson
import com.lindstruct.foundry.platform.Platform
import kotlin.time.Clock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/**
 * Owns durable project sessions, undo/redo history, recent folders, and decoupled UI preferences.
 */
class ProjectRepository(
    val engine: DomainEngine,
    val platform: Platform,
    val scope: CoroutineScope,
) {
    val text = PlatformText(platform.isWeb)
    var recovery by mutableStateOf(AppRecovery(apiBase = platform.defaultApiBase))
        internal set
    var preferences by mutableStateOf(UiPreferences())
        internal set
    val project: ProjectSession?
        get() = recovery.projects.find { it.id == recovery.activeId }

    var view by mutableStateOf<WorkspaceView?>(null)
        internal set
    var ready by mutableStateOf(false)
        internal set
    var busy by mutableStateOf(false)
        internal set
    var message by mutableStateOf("")
        internal set
    var storageProblem by mutableStateOf("")
        internal set

    var recoveryRevision: Long = 0L
        internal set
    private var persistJob: Job? = null
    private var prefsJob: Job? = null
    private val persistence = Mutex()
    private val homeForms = mutableStateMapOf<String, Map<String, String>>()

    internal var onPublish: () -> Unit = {}
    internal var onRefreshMonitor: () -> Unit = {}
    internal var onDialogClear: () -> Unit = {}
    internal var onOpenProject: () -> Unit = {}
    internal var onActiveChanged: (replace: Boolean) -> Unit = {}

    fun notify(text: String) {
        message = text
        onPublish()
    }

    fun uiPrefsFor(projectId: String): ProjectUiPreferences {
        val fromPrefs = preferences.projects[projectId]
        if (fromPrefs != null) return fromPrefs
        val p = recovery.projects.find { it.id == projectId } ?: return ProjectUiPreferences()
        return ProjectUiPreferences(
            groupPaneWidth = p.groupPaneWidth,
            inspectorPaneWidth = p.inspectorPaneWidth,
            collapsedGroups = p.collapsedGroups,
            groupsVisible = p.groupsVisible,
            inspectorOpen = p.inspectorOpen,
        )
    }

    val currentUiPrefs: ProjectUiPreferences
        get() = project?.let { uiPrefsFor(it.id) } ?: ProjectUiPreferences()

    fun updatePreferences(change: (UiPreferences) -> UiPreferences) {
        preferences = change(preferences)
        persistPreferences()
    }

    fun updateProjectPrefs(
        persistDisk: Boolean = true,
        change: (ProjectUiPreferences) -> ProjectUiPreferences,
    ) {
        val currentProject = project ?: return
        val updatedPrefs = change(uiPrefsFor(currentProject.id))
        preferences = preferences.copy(
            projects = preferences.projects + (currentProject.id to updatedPrefs),
        )
        // Mirror onto in-memory ProjectSession so existing session assertions stay consistent
        // without triggering a heavy recovery.json rewrite.
        val synced = currentProject.copy(
            groupPaneWidth = updatedPrefs.groupPaneWidth,
            inspectorPaneWidth = updatedPrefs.inspectorPaneWidth,
            collapsedGroups = updatedPrefs.collapsedGroups,
            groupsVisible = updatedPrefs.groupsVisible,
            inspectorOpen = updatedPrefs.inspectorOpen,
        )
        recovery = recovery.copy(
            projects = recovery.projects.map { if (it.id == currentProject.id) synced else it },
        )
        if (persistDisk) persistPreferences()
    }

    private fun persistPreferences() {
        if (!ready) return
        prefsJob?.cancel()
        prefsJob = scope.launch {
            delay(180)
            try {
                withContext(NonCancellable) { platform.savePreferences(preferences) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
            }
        }
    }

    fun persist(durable: Boolean = true) {
        onPublish()
        if (!durable || !ready || storageProblem.isNotEmpty()) return
        persistJob?.cancel()
        persistJob = scope.launch {
            delay(180)
            try {
                persistence.withLock {
                    val payload = RecoveryCodec.encode(recovery)
                    withContext(NonCancellable) {
                        recoveryRevision = platform.saveRecovery(recoveryRevision, payload).revision
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                storageProblem = error.message ?: "Local recovery could not be saved. Export a recovery copy."
                onPublish()
            }
        }
    }

    suspend fun flushRecovery() {
        persistJob?.join()
        prefsJob?.join()
        if (storageProblem.isNotEmpty()) throw Exception(storageProblem)
    }

    fun refresh() {
        view = project?.let {
            engine.inspect(it.history.current, it.resolver, it.contexts, it.editingSet)
        }
        onRefreshMonitor()
        onPublish()
    }

    fun updateProject(
        refresh: Boolean = false,
        durable: Boolean = true,
        change: (ProjectSession) -> ProjectSession,
    ) {
        val current = project ?: return
        val next = change(current).copy(updated = Clock.System.now().toEpochMilliseconds())
        recovery = recovery.copy(
            projects = recovery.projects.map { if (it.id == current.id) next else it },
        )
        if (refresh) refresh() else onRefreshMonitor()
        persist(durable = durable)
    }

    fun replaceProject(id: String, change: (ProjectSession) -> ProjectSession) {
        recovery = recovery.copy(
            projects = recovery.projects.map { if (it.id == id) change(it) else it },
        )
        refresh()
        persist(durable = true)
    }

    fun theme(dark: Boolean = !isDark) {
        recovery = recovery.copy(dark = dark)
        preferences = preferences.copy(dark = dark)
        persistPreferences()
        persist(durable = true)
    }

    val isDark: Boolean
        get() = preferences.dark || recovery.dark

    fun safe(block: () -> Unit) {
        try {
            block()
        } catch (error: Exception) {
            message = error.message ?: "The operation failed. Your draft is retained."
        }
        onPublish()
    }

    fun perform(block: suspend () -> Unit) {
        if (busy) return
        scope.launch {
            busy = true
            try {
                block()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                message = error.message ?: "The operation failed. Your draft is retained."
            } finally {
                busy = false
                onPublish()
            }
        }
    }

    fun openSnapshot(snapshot: Snapshot, destination: String? = null) {
        val manifest = engine.call("projectInfo", snapshot)
        val named = if (manifest is JsonObject) {
            snapshot.copy(name = manifest.string("name", snapshot.name))
        } else {
            snapshot
        }
        val sources: List<Source> = wireJson.decodeFromJsonElement(engine.call("portable", named))
        val inspected = engine.inspect(named.copy(files = sources))
        val id = platform.newId()
        val collapsed = inspected.groups.map { it.path }.filter { it.isNotEmpty() }.toSet()
        val session = ProjectSession(
            id = id,
            history = History(named.copy(files = sources)),
            destination = destination,
            collapsedGroups = collapsed,
        )
        recovery = recovery.copy(projects = recovery.projects + session, activeId = id)
        preferences = preferences.copy(
            projects = preferences.projects + (id to ProjectUiPreferences(collapsedGroups = collapsed)),
        )
        destination?.let { rememberFolder(it, named.name) }
        onOpenProject()
        refresh()
        persistPreferences()
        persist(durable = true)
    }

    fun newProject(name: String) =
        openSnapshot(Snapshot(name.ifBlank { "Untitled" }, listOf(Source("tokens.json", "{}\n"))))

    fun createProject(name: String, example: Boolean) {
        require(name.isNotBlank()) { "Enter a project name." }
        val trimmed = name.trim()
        val source = if (example) projectExampleSnapshot(trimmed) else Snapshot(trimmed, emptyList())
        val files: List<Source> = wireJson.decodeFromJsonElement(engine.call("portable", source))
        openSnapshot(Snapshot(trimmed, files, files))
    }

    fun openExample() = openSnapshot(exampleSnapshot())

    fun renameProject(name: String) {
        require(name.isNotBlank()) { "Enter a project name." }
        transform("renameProject", obj("name" to name.trim().j()))
    }

    fun transform(operation: String, args: JsonObject = obj()) {
        val current = project ?: return
        val result: WorkspaceView = wireJson.decodeFromJsonElement(
            engine.call(operation, current.history.current, args, current.resolver, current.contexts),
        )
        val nextSnapshot = result.snapshot ?: current.history.current
        updateProject(refresh = true) { it.copy(history = it.history.apply(nextSnapshot)) }
    }

    fun undo() {
        updateProject(refresh = true) { it.copy(history = it.history.undo()) }
    }

    fun redo() {
        updateProject(refresh = true) { it.copy(history = it.history.redo()) }
    }

    fun forgetProject(id: String) {
        recovery = recovery.copy(
            projects = recovery.projects.filterNot { it.id == id },
            activeId = recovery.activeId.takeUnless { it == id },
        )
        onDialogClear()
        refresh()
        onActiveChanged(true)
        persist(durable = true)
    }

    fun rememberFolder(destination: String, name: String) {
        if (platform.isWeb) return
        val identity = platform.folderIdentity(destination)
        val deduped = recovery.recentFolders.filter { platform.folderIdentity(it.path) != identity }
        recovery = recovery.copy(
            recentFolders = (listOf(RecentFolder(destination, name)) + deduped).take(12),
        )
    }

    fun forgetRecentFolder(destination: String) {
        val identity = platform.folderIdentity(destination)
        recovery = recovery.copy(
            recentFolders = recovery.recentFolders.filter { platform.folderIdentity(it.path) != identity },
        )
        persist(durable = true)
    }

    fun existingFolder(destination: String): ProjectSession? =
        recovery.projects
            .filter { it.destination?.let(platform::folderIdentity) == platform.folderIdentity(destination) }
            .maxByOrNull { it.updated }

    fun revealFolder(destination: String) = perform {
        platform.revealFolder(destination)
    }

    fun folderProjectFiles(name: String, files: List<Source>, known: Set<String> = emptySet()): List<Source> {
        val relevant = files.filter { file ->
            file.path in known ||
                file.path.endsWith("foundry.project.json") ||
                engine.call("discover", args = obj("path" to file.path.j(), "text" to file.text.j()))
                    .toString() == "true"
        }
        return wireJson.decodeFromJsonElement(engine.call("members", Snapshot(name, relevant)))
    }

    fun downloadRecovery() = perform {
        platform.download(
            "foundry-recovery.json",
            prettyJson.encodeToString(recovery).encodeToByteArray(),
            "application/json",
        )
    }

    fun downloadProjectRecovery(id: String) = perform {
        val selected = recovery.projects.firstOrNull { it.id == id } ?: return@perform
        platform.download(
            "foundry-recovery.json",
            wireJson.encodeToString(recovery.copy(projects = listOf(selected), activeId = id)).encodeToByteArray(),
            "application/json",
        )
    }

    fun loadLatestRecovery() = perform {
        val saved = platform.loadRecovery()
        val latest = RecoveryCodec.decode(saved.payload)
        require(latest.format == recovery.format && latest.version == 1)
        val keep = project?.let { detachedRecoverySession(it, platform.newId()) }
        recovery = latest.copy(
            projects = latest.projects + listOfNotNull(keep),
            activeId = keep?.id ?: latest.activeId,
        )
        recoveryRevision = saved.revision
        storageProblem = ""
        refresh()
        onActiveChanged(true)
        persist(durable = true)
    }

    fun startCombine(ids: List<String>) {
        recovery = recovery.copy(copyMerge = obj("ids" to ids.j(), "options" to obj(), "fields" to obj()))
        persist(durable = true)
    }

    fun combinePlan(): JsonObject {
        val draft = checkNotNull(recovery.copyMerge)
        val ids = draft.getValue("ids").jsonArray.map { it.text() }
        val records = recovery.projects.filter { it.id in ids }.map { copyRecord(it, recovery.apiBase) }
        check(records.size == ids.size) { "The copies changed. Reopen Projects and review them again." }
        return engine.call(
            "combineCopies",
            args = obj("records" to JsonArray(records), "options" to draft["options"]),
        ).jsonObject
    }

    fun copyMergeField(key: String, value: String) {
        val draft = recovery.copyMerge ?: return
        val existingFields = draft["fields"]?.jsonObject ?: obj()
        recovery = recovery.copy(
            copyMerge = JsonObject(draft + ("fields" to JsonObject(existingFields + (key to value.j())))),
        )
        persist(durable = true)
    }

    fun advanceCombine(options: JsonObject) {
        val draft = checkNotNull(recovery.copyMerge)
        recovery = recovery.copy(copyMerge = JsonObject(draft + ("options" to options)))
        persist(durable = true)
    }

    fun acceptCombined() = safe {
        val draft = checkNotNull(recovery.copyMerge)
        val plan = combinePlan()
        val record = plan.getValue("record").jsonObject
        check(plan["conflict"] == null && plan["moves"] == null) {
            "Resolve the remaining source choices first."
        }
        val fields = draft.getValue("options").jsonObject["fields"]?.jsonObject ?: obj()
        check(plan.getValue("fields").jsonArray.all { fields.containsKey(it.jsonObject.string("field")) }) {
            "Choose which unfinished input and connections to retain."
        }
        val ids = draft.getValue("ids").jsonArray.map { it.text() }.toSet()
        val selected = recovery.projects.filter { it.id in ids }
        val owner = selected.find { it.id == plan.string("editorOwner") }
            ?: error("Review the current copies again.")
        val primary = selected.first { it.id == record.string("id") }
        val files: List<Source> = wireJson.decodeFromJsonElement(record.getValue("files"))
        val baseline: List<Source> = wireJson.decodeFromJsonElement(record.getValue("baseline"))
        val destination = selected.firstOrNull {
            it.destination?.let { name -> obj("name" to name.j()) } == record["folderLocation"]
        }?.destination
        val next = owner.copy(
            id = primary.id,
            history = primary.history.apply(Snapshot(record.string("name"), files, baseline)),
            repository = record["github"] as? JsonObject,
            destination = destination,
            cloud = primary.cloud,
            copyGroup = primary.copyGroup,
            sharedBasis = primary.sharedBasis,
            sharedCheckpoint = primary.sharedCheckpoint,
        )
        engine.inspect(next.history.current)
        recovery = recovery.copy(
            projects = recovery.projects.filterNot { it.id in ids } + next,
            activeId = next.id,
            copyMerge = null,
        )
        onDialogClear()
        refresh()
        onActiveChanged(false)
        persist(durable = true)
        message = text.localCopies.replaceFirstChar { it.uppercase() } + " combined"
    }

    fun form(kind: String): Map<String, String> =
        if (kind == "pair") {
            homeForms[kind].orEmpty()
        } else {
            project?.forms?.get(kind)?.fields ?: homeForms[kind].orEmpty()
        }

    fun setField(kind: String, name: String, value: String, edited: Boolean = true) {
        if (project == null || kind == "pair") {
            homeForms[kind] = homeForms[kind].orEmpty() + (name to value)
            return
        }
        updateProject { p ->
            val draft = p.forms[kind] ?: FormDraft(kind)
            val next = draft.copy(fields = draft.fields + (name to value), edited = draft.edited || edited)
            p.copy(forms = p.forms + (kind to next))
        }
    }

    fun clearRawFields(kind: String, path: String) {
        updateProject { p ->
            val draft = p.forms[kind] ?: return@updateProject p
            p.copy(
                forms = p.forms + (
                    kind to draft.copy(fields = draft.fields.filterKeys { !it.startsWith("raw:$path/") })
                    ),
            )
        }
    }

    fun clearField(kind: String, name: String) {
        updateProject { p ->
            val draft = p.forms[kind] ?: return@updateProject p
            p.copy(forms = p.forms + (kind to draft.copy(fields = draft.fields - name)))
        }
    }

    fun ensureForm(kind: String, fields: Map<String, String> = emptyMap()) {
        val p = project
        val scopedKinds = listOf(
            "metadata", "resolverEntry", "resolverOrder", "setPath", "sourcePath",
            "groupMove", "reference", "forget", "forgetCopies", "deleteCloud",
            "cloudAction", "removeIncoming", "removeSavedInput",
            "bulk", "bulk:rename", "bulk:value", "bulk:type", "bulk:description",
            "bulk:transform", "bulk:unit", "bulk:math", "bulk:color", "bulk:unlink",
            "bulk:retarget", "bulk:metadata",
            "move", "duplicate", "delete",
        )
        if (kind == "pair") {
            homeForms[kind] = homeForms[kind] ?: fields
        } else if (p != null && kind in scopedKinds && fields.isNotEmpty()) {
            val identity = listOf(
                "file", "path", "from", "original", "kind", "index", "owner",
                "operation", "source", "sourceField", "sources", "id", "ids", "key", "document",
                "literal", "selection", "paths", "targetGroup", "entryKind", "targetFile",
            )
            fun key(values: Map<String, String>) =
                kind + ":target:" + identity.map { values[it].orEmpty() }.j().toString()
            val existing = p.forms[kind]
            if (existing == null || key(existing.fields) != key(fields)) {
                updateProject { current ->
                    val retained = if (existing == null) {
                        current.forms
                    } else {
                        current.forms + (key(existing.fields) to existing)
                    }
                    current.copy(forms = retained + (kind to (retained[key(fields)] ?: FormDraft(kind, fields))))
                }
            }
        } else if (p != null && kind !in p.forms) {
            updateProject { it.copy(forms = it.forms + (kind to FormDraft(kind, fields))) }
        }
        val overwriteHome = kind in listOf("forget", "forgetCopies", "deleteCloud") && homeForms[kind] != fields
        if (p == null && (kind !in homeForms || overwriteHome)) {
            homeForms[kind] = fields
        }
    }

    fun setHomeForm(kind: String, fields: Map<String, String>) {
        homeForms[kind] = fields
    }

    fun homeForm(kind: String): Map<String, String> = homeForms[kind].orEmpty()

    fun copyKeyForProject(session: ProjectSession): String = projectCopyKey(session)
}
