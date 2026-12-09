package com.lindstruct.foundry.engine

import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.lindstruct.foundry.model.AppLocation
import com.lindstruct.foundry.model.Column
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.FormDraft
import com.lindstruct.foundry.model.GridAction
import com.lindstruct.foundry.model.GridState
import com.lindstruct.foundry.model.KeyStroke
import com.lindstruct.foundry.model.RecoveryCodec
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.TokenDetails
import com.lindstruct.foundry.model.TokenSummary
import com.lindstruct.foundry.model.WorkspaceChanges
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.formatAppPath
import com.lindstruct.foundry.model.parseAppPath
import com.lindstruct.foundry.model.afterEdit
import com.lindstruct.foundry.model.applyReviewed
import com.lindstruct.foundry.model.detachedRecoverySession
import com.lindstruct.foundry.model.filteredRows
import com.lindstruct.foundry.model.gridKey
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.wireJson
import com.lindstruct.foundry.platform.Platform
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/**
 * Thin session facade wiring ProjectRepository, SyncCoordinator, ReviewCoordinator, and UI navigation state.
 */
class FoundrySession(
    val engine: DomainEngine,
    val platform: Platform,
    val scope: CoroutineScope,
) {
    val repo = ProjectRepository(engine, platform, scope)
    val sync = SyncCoordinator(repo)
    val reviews = ReviewCoordinator(repo, sync)

    private var routeState by mutableStateOf(WorkspaceRoute.Tokens)
    private var applyingLocation = false

    var route: WorkspaceRoute
        get() = routeState
        set(value) {
            navigate(value)
        }

    var dialog by mutableStateOf<DialogState?>(null)
    var inline by mutableStateOf<FormDraft?>(null)
        internal set

    var focusTarget by mutableStateOf<String?>(null)
    var gridFocused: Boolean = false
    var focusEpoch by mutableIntStateOf(0)
        internal set
    var focusAfterDialog by mutableStateOf(false)
        internal set

    var inlineInput: (() -> String)? = null
    var inlineHitTest: ((Float, Float) -> Boolean)? = null
    private var inlineRename: Pair<String, String>? = null
    private var cutPaths: Set<String> = emptySet()
    private var cutClipboard: String? = null
    private val interactionTrace = ArrayDeque<String>()

    var comparison by mutableStateOf(emptyList<com.lindstruct.foundry.model.ReviewImpactItem>())
        internal set

    // Lazy cached token details and workspace changes for the active selection / Changes tab.
    private var cachedDetailsKey: String? = null
    var selectedDetails by mutableStateOf<TokenDetails?>(null)
        private set

    private var cachedChangesRevision: String? = null
    var workspaceChanges by mutableStateOf(WorkspaceChanges())
        private set

    val allRows: List<TokenSummary> by derivedStateOf {
        val currentView = repo.view ?: return@derivedStateOf emptyList()
        val currentProject = repo.project ?: return@derivedStateOf emptyList()
        filteredRows(currentView, currentProject)
    }

    val rows: List<TokenSummary> by derivedStateOf {
        val list = allRows
        val page = repo.project?.gridPage ?: 0
        val maxPage = ((list.size - 1) / 100).coerceAtLeast(0)
        list.drop(minOf(page, maxPage) * 100).take(100)
    }

    val selected: TokenSummary?
        get() = repo.view?.rows?.find { it.path == repo.project?.grid?.path }

    val selection: List<String>
        get() = repo.project?.grid?.let {
            if (it.checked.isNotEmpty()) it.checked.toList()
            else listOfNotNull(it.path.takeIf(String::isNotEmpty))
        }.orEmpty()

    val creationChoices: List<Pair<String, String>>
        get() {
            val view = repo.view ?: return emptyList()
            val p = repo.project ?: return emptyList()
            val group = view.groups.find { it.path == p.group } ?: return emptyList()
            return if (group.creationSources.isNotEmpty()) {
                group.creationSources.map { it.key to it.label }
            } else {
                group.files.filter { path ->
                    p.history.current.files.any { it.path == path && !path.endsWith("foundry.project.json") }
                }.map { it to it }
            }
        }

    val creationFiles: List<String>
        get() = creationChoices.map { it.first }

    val inspector: Boolean
        get() = repo.currentUiPrefs.inspectorOpen

    val groupsOpen: Boolean
        get() = repo.currentUiPrefs.groupsVisible

    init {
        repo.onPublish = ::publish
        repo.onRefreshMonitor = {
            sync.restartFolderMonitor()
            refreshLazyInspectionCaches()
        }
        repo.onDialogClear = { dialog = null }
        repo.onOpenProject = {
            routeState = WorkspaceRoute.Tokens
            dialog = null
            inline = null
            reviews.resetTransient()
            sync.incomingReview = null
            returnToGrid(afterDialog = true)
            if (repo.ready) syncLocation(replace = false)
        }
        repo.onActiveChanged = { replace ->
            if (repo.project == null) routeState = WorkspaceRoute.Tokens
            if (repo.ready) syncLocation(replace = replace)
        }
        sync.isUiBusyForSync = {
            dialog != null || reviews.pending != null || reviews.conflict != null ||
                inline != null || sync.incomingReview != null
        }
        sync.isInlineOpen = { inline != null }
        sync.isDialogOpen = { dialog != null }
        sync.onPrepareReview = { op, args, save, finalAction -> reviews.prepare(op, args, save, finalAction) }
        sync.onRecordConflict = { reviews.recordConflict(it) }
        sync.onSetPendingDestination = { reviews.pendingDestination = it }
        sync.onSetPendingRepository = { reviews.pendingRepository = it }
        sync.onSetPendingCloud = { reviews.pendingCloud = it }
        sync.onSetFolderReviewFiles = { reviews.folderReviewFiles = it }
        sync.onDismissDialog = ::dismissDialog
        sync.onClearPendingAndConflict = {
            reviews.pending = null
            reviews.conflict = null
        }
        reviews.onClearModalState = { dialog = null }
        reviews.onNavigate = { route = it }
        reviews.onChooseResolver = ::chooseResolver
        reviews.onReturnToGridAfterDialog = { returnToGrid(afterDialog = true) }
        reviews.onAfterSaveSuccess = {
            dialog = null
            returnToGrid(afterDialog = true)
        }
        reviews.onClearCutPaths = { cutPaths = emptySet() }
        reviews.onHasInline = { inline != null }
        reviews.onFinishInline = ::finishInline
        reviews.currentDialogKey = { dialog?.let(::dialogFormKey) }
        reviews.onRestoreDialogFromSaved = { savedKey ->
            if (savedKey != null) dialog = dialogFromFormKey(savedKey)
        }
    }

    fun trace(action: String) {
        interactionTrace.addLast(action)
        if (interactionTrace.size > 12) interactionTrace.removeFirst()
    }

    fun publish() {
        if (!platform.testStateEnabled) return
        platform.publishTestState(
            obj(
                "ready" to repo.ready.j(),
                "busy" to repo.busy.j(),
                "page" to route.routeKey.j(),
                "dialog" to dialog?.let(::dialogFormKey)?.j(),
                "view" to repo.view?.let { v ->
                    val p = repo.project
                    obj(
                        "revision" to v.revision.j(),
                        "baselineRevision" to v.baselineRevision.j(),
                        "rows" to wireJson.encodeToJsonElement(
                            kotlinx.serialization.builtins.ListSerializer(TokenSummary.serializer()),
                            v.rows,
                        ),
                        "snapshot" to p?.history?.current?.let {
                            wireJson.encodeToJsonElement(Snapshot.serializer(), it)
                        },
                        "changes" to wireJson.encodeToJsonElement(
                            ListSerializer(com.lindstruct.foundry.model.FileChange.serializer()),
                            workspaceChanges.changes,
                        ),
                    )
                },
                "grid" to repo.project?.grid?.let { wireJson.encodeToJsonElement(GridState.serializer(), it) },
                "inline" to inline?.let { wireJson.encodeToJsonElement(FormDraft.serializer(), it) },
                "review" to reviews.pending?.review?.let {
                    wireJson.encodeToJsonElement(com.lindstruct.foundry.model.Review.serializer(), it)
                },
                "message" to repo.message.j(),
                "storageProblem" to repo.storageProblem.j(),
                "visiblePaths" to rows.map { it.path }.j(),
                "interactions" to interactionTrace.toList().j(),
            ).toString(),
        )
    }

    private fun refreshLazyInspectionCaches() {
        val currentProject = repo.project
        val currentView = repo.view
        if (currentProject == null || currentView == null) {
            cachedDetailsKey = null
            selectedDetails = null
            cachedChangesRevision = null
            workspaceChanges = WorkspaceChanges()
            return
        }
        val selectedPath = currentProject.grid.path
        val needDetails = selectedPath.isNotEmpty() &&
            (inspector || dialog is DialogState.EditToken || dialog is DialogState.Metadata)
        val detailsKey = if (needDetails) {
            listOf(
                currentView.revision,
                currentProject.resolver.orEmpty(),
                currentProject.contexts.toString(),
                currentProject.editingSet,
                selectedPath,
            ).joinToString("|")
        } else {
            null
        }
        if (detailsKey == null) {
            cachedDetailsKey = null
            selectedDetails = null
        } else if (detailsKey != cachedDetailsKey) {
            cachedDetailsKey = detailsKey
            selectedDetails = engine.inspectToken(
                snapshot = currentProject.history.current,
                path = selectedPath,
                resolver = currentProject.resolver,
                contexts = currentProject.contexts,
                layer = currentProject.editingSet,
                revision = currentView.revision,
            )
        }
        val changesKey = "${currentView.revision}:${currentView.baselineRevision}"
        if (currentView.hasChanges) {
            if (changesKey != cachedChangesRevision) {
                cachedChangesRevision = changesKey
                workspaceChanges = engine.workspaceChanges(currentProject.history.current, currentView.revision)
            }
        } else {
            cachedChangesRevision = changesKey
            workspaceChanges = WorkspaceChanges()
        }
    }

    fun inspectTokenDetails(path: String): TokenDetails? {
        val currentProject = repo.project ?: return null
        val currentView = repo.view ?: return null
        if (selectedDetails?.path == path &&
            cachedDetailsKey?.startsWith("${currentView.revision}|") == true
        ) {
            return selectedDetails
        }
        return engine.inspectToken(
            snapshot = currentProject.history.current,
            path = path,
            resolver = currentProject.resolver,
            contexts = currentProject.contexts,
            layer = currentProject.editingSet,
            revision = currentView.revision,
        )
    }

    suspend fun start() {
        platform.bindPaste { text ->
            val gridCanPaste = gridFocused &&
                dialog == null &&
                reviews.pending == null &&
                inline == null &&
                reviews.conflict == null &&
                sync.incomingReview == null &&
                repo.project?.resolver == null
            if (gridCanPaste) pasteText(text)
        }
        platform.bindLocationChanges(::applyLocation)
        var launch = obj()
        try {
            repo.preferences = platform.loadPreferences()
            val stored = platform.loadRecovery()
            repo.recoveryRevision = stored.revision
            if (stored.payload.isNotEmpty()) {
                val restored = RecoveryCodec.decode(stored.payload)
                require(restored.format == "token-foundry/kmp-recovery" && restored.version == 1) {
                    "Unsupported recovery format. Export the existing copy before resetting it."
                }
                restored.projects.forEach { engine.inspect(it.history.current) }
                repo.recovery = restored.copy(apiBase = platform.defaultApiBase.ifEmpty { restored.apiBase })
                if (!repo.preferences.dark && restored.dark) {
                    repo.preferences = repo.preferences.copy(dark = true)
                }
            }
            repo.refresh()
            restoreProjectUi()
            launch = platform.takeLaunchInput()
            launch["proposal"]?.takeUnless { it == JsonNull }?.let {
                repo.recovery = repo.recovery.copy(pendingProposal = it.text())
                repo.persist()
            }
            val initialWorkspace = launch.string("workspace")
            val initialPairing = launch.string("pairing")
            val currentPath = platform.currentLocation()
            if (currentPath != null && !initialWorkspace.matches(Regex("[a-f0-9]{64}"))) {
                when (val parsed = parseAppPath(currentPath)) {
                    is AppLocation.Project -> {
                        val found = repo.recovery.projects.find {
                            it.id == parsed.projectId || it.cloud?.string("id") == parsed.projectId
                        }
                        if (found != null) {
                            repo.recovery = repo.recovery.copy(activeId = found.id)
                            routeState = parsed.route
                            repo.refresh()
                            restoreProjectUi()
                        } else {
                            repo.recovery = repo.recovery.copy(activeId = null)
                            routeState = WorkspaceRoute.Tokens
                            repo.refresh()
                        }
                    }
                    AppLocation.Projects, null -> {
                        if (initialPairing.isEmpty() && launch["proposal"] == null && repo.recovery.activeId != null) {
                            repo.recovery = repo.recovery.copy(activeId = null)
                            routeState = WorkspaceRoute.Tokens
                            repo.refresh()
                        }
                    }
                }
                syncLocation(replace = true)
            }
        } catch (error: Exception) {
            repo.storageProblem = error.message.orEmpty()
        }
        repo.ready = true
        sync.restartFolderMonitor()
        try {
            val workspace = launch.string("workspace")
            val pairing = launch.string("pairing")
            if (workspace.matches(Regex("[a-f0-9]{64}"))) {
                val cloud = sync.api("/git/workspaces/$workspace")
                val draft = cloud.getValue("draft").jsonObject
                val baseline = cloud.getValue("baseline").jsonObject
                applyingLocation = true
                try {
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
                } finally {
                    applyingLocation = false
                }
                syncLocation(replace = true)
            }
            if (pairing.isNotEmpty()) {
                showDialog(DialogState.PairFigma, mapOf("pairing" to pairing))
            }
        } catch (error: Exception) {
            repo.message = error.message.orEmpty()
        }
        publish()
    }

    private fun restoreProjectUi() {
        val p = repo.project ?: return
        inline = p.forms["inline"]
        dialog = p.activeForm?.takeIf { it in p.forms }?.let(::dialogFromFormKey)
        reviews.restoreSavedUi()
    }

    fun returnToGrid(afterDialog: Boolean = false) {
        focusAfterDialog = afterDialog
        focusEpoch++
    }

    fun navigate(next: WorkspaceRoute) {
        if (routeState == next) return
        if (inline != null) storeInline()
        routeState = next
        if (repo.ready && repo.project != null) {
            syncLocation(replace = false)
        }
    }

    private fun syncLocation(replace: Boolean = false) {
        if (applyingLocation) return
        val activeProject = repo.project
        val location = if (activeProject == null) {
            AppLocation.Projects
        } else {
            AppLocation.Project(activeProject.id, routeState)
        }
        platform.navigateLocation(formatAppPath(location), replace)
    }

    private fun applyLocation(pathname: String) {
        applyingLocation = true
        try {
            when (val parsed = parseAppPath(pathname)) {
                AppLocation.Projects, null -> {
                    if (repo.project != null) {
                        activate(null, syncHistory = false)
                    } else {
                        routeState = WorkspaceRoute.Tokens
                    }
                    if (parsed == null) platform.navigateLocation("/", replace = true)
                }
                is AppLocation.Project -> {
                    val found = repo.recovery.projects.find {
                        it.id == parsed.projectId || it.cloud?.string("id") == parsed.projectId
                    }
                    if (found != null) {
                        if (repo.recovery.activeId != found.id) {
                            activate(found.id, syncHistory = false, targetRoute = parsed.route)
                        } else if (routeState != parsed.route) {
                            if (inline != null) storeInline()
                            routeState = parsed.route
                        }
                    } else {
                        if (repo.project != null) activate(null, syncHistory = false)
                        platform.navigateLocation("/", replace = true)
                    }
                }
            }
        } finally {
            applyingLocation = false
        }
    }

    fun activate(id: String?, syncHistory: Boolean = true, targetRoute: WorkspaceRoute? = null) {
        if (inline != null) storeInline()
        routeState = if (id != null) (targetRoute ?: WorkspaceRoute.Tokens) else WorkspaceRoute.Tokens
        repo.recovery = repo.recovery.copy(activeId = id)
        reviews.resetTransient()
        dialog = null
        inline = repo.project?.forms?.get("inline")
        sync.incomingReview = null
        cutPaths = emptySet()
        repo.project?.destination?.let { repo.rememberFolder(it, repo.project!!.history.current.name) }
        repo.refresh()
        restoreProjectUi()
        returnToGrid()
        repo.persist()
        if (syncHistory && repo.ready) syncLocation(replace = false)
    }

    fun reopenFolder(destination: String) = repo.perform {
        repo.existingFolder(destination)?.let {
            activate(it.id)
            route = WorkspaceRoute.Tokens
            return@perform
        }
        val name = destination.substringAfterLast('/').substringAfterLast('\\')
        val files = repo.folderProjectFiles(name, platform.readDestination(destination))
        require(files.isNotEmpty()) { "No token sources found in this folder." }
        repo.openSnapshot(Snapshot(name, files), destination)
    }

    fun openFiles(folder: Boolean = false, add: Boolean = false, proposal: Boolean = false) = repo.perform {
        val returnTo = dialog?.takeUnless { it is DialogState.OpenProject }
        if (dialog != null) dismissDialog()
        val opened = try {
            platform.openFiles(folder)
        } finally {
            returnTo?.let { showDialog(it) }
        } ?: return@perform
        val openedDestination = opened.destination
        if (!add && !proposal && openedDestination != null) {
            repo.existingFolder(openedDestination)?.let {
                activate(it.id)
                route = WorkspaceRoute.Tokens
                return@perform
            }
        }
        val files: List<Source> = opened.archive?.let {
            wireJson.decodeFromJsonElement(
                engine.call(
                    "archiveOpen",
                    args = obj("bytes" to wireJson.encodeToJsonElement(ListSerializer(Int.serializer()), it)),
                ),
            )
        } ?: opened.files
        if (proposal) {
            val file = files.singleOrNull() ?: error("Choose one proposal or patch file.")
            val format = if (file.path.endsWith(".patch")) "patch" else "json"
            showDialog(DialogState.ImportChanges)
            repo.setField("importChanges", "text", file.text)
            repo.setField("importChanges", "format", format)
            reviews.prepare("proposal", obj("text" to file.text.j(), "format" to format.j()))
        } else if (add && repo.project != null) {
            val fields = mapOf(
                "files" to wireJson.encodeToJsonElement(
                    kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
                    files,
                ).toString(),
            )
            repo.updateProject { it.copy(forms = it.forms + ("addSources" to FormDraft("addSources", fields))) }
            showDialog(DialogState.AddSources)
        } else {
            val payload = files.singleOrNull()?.let {
                runCatching { wireJson.parseToJsonElement(it.text).jsonObject }.getOrNull()
            }
            when (payload?.string("format")) {
                "token-foundry/figma" -> repo.openSnapshot(
                    Snapshot(
                        payload.string("name", opened.name),
                        wireJson.decodeFromJsonElement(payload.getValue("files")),
                    ),
                )
                "token-foundry/kmp-recovery" -> {
                    val imported = RecoveryCodec.decode(files.single().text)
                    require(imported.version == 1) { "Unsupported recovery version." }
                    imported.projects.forEach { p -> engine.inspect(p.history.current) }
                    val projects = imported.projects.map { detachedRecoverySession(it, platform.newId()) }
                    repo.recovery = repo.recovery.copy(
                        projects = repo.recovery.projects + projects,
                        activeId = projects.firstOrNull()?.id,
                    )
                    routeState = WorkspaceRoute.Tokens
                    repo.refresh()
                    repo.persist()
                    if (repo.ready) syncLocation(replace = false)
                }
                else -> {
                    val relevant = files.filter { file ->
                        file.path.endsWith("foundry.project.json") ||
                            engine.call(
                                "discover",
                                args = obj("path" to file.path.j(), "text" to file.text.j()),
                            ).toString() == "true"
                    }
                    require(relevant.isNotEmpty()) { "No token sources found in this project." }
                    val members: List<Source> = wireJson.decodeFromJsonElement(
                        engine.call("members", Snapshot(opened.name, relevant)),
                    )
                    repo.openSnapshot(Snapshot(opened.name, members), opened.destination)
                }
            }
        }
    }

    fun showDialog(state: DialogState, fields: Map<String, String> = emptyMap()) {
        val key = dialogFormKey(state)
        repo.ensureForm(key, fields)
        dialog = state
        if (repo.project != null && state !is DialogState.PairFigma) {
            repo.updateProject { it.copy(activeForm = key) }
        }
        refreshLazyInspectionCaches()
        publish()
    }

    fun dismissDialog() {
        reviews.folderReviewFiles = null
        dialog = null
        repo.updateProject { it.copy(activeForm = null) }
        if (reviews.conflict != null) {
            repo.updateProject { it.copy(conflict = it.conflict?.copy(active = false)) }
            reviews.pendingRepository = null
            reviews.pendingCloud = null
            reviews.pendingDestination = null
        }
        reviews.conflict = null
        sync.incomingReview = null
        publish()
    }

    fun resumeForm(key: String) {
        val draft = repo.project?.forms?.get(key) ?: return
        if (draft.kind == "inline") {
            inline = draft
            route = WorkspaceRoute.Tokens
            returnToGrid()
            return
        }
        if (draft.kind.startsWith("inspector:")) {
            select(draft.kind.removePrefix("inspector:"))
            setInspectorOpen(true)
            route = WorkspaceRoute.Tokens
            return
        }
        repo.updateProject { it.copy(forms = it.forms + (draft.kind to draft)) }
        showDialog(dialogFromFormKey(draft.kind))
    }

    fun removeForm(key: String) {
        repo.updateProject {
            it.copy(forms = it.forms - key, activeForm = it.activeForm?.takeUnless { active -> active == key })
        }
        if (key == "inline") inline = null
        dismissDialog()
    }

    fun setInspectorOpen(open: Boolean) {
        repo.updateProjectPrefs { it.copy(inspectorOpen = open) }
        refreshLazyInspectionCaches()
    }

    fun setGroupsOpen(open: Boolean) {
        repo.updateProjectPrefs { it.copy(groupsVisible = open) }
    }

    fun showInspector() {
        setInspectorOpen(true)
        focusTarget = "inspector"
    }

    fun hideInspector() {
        setInspectorOpen(false)
        focusTarget = "details"
    }

    fun setQuery(query: String) = repo.updateProject(durable = false) { it.copy(query = query, gridPage = 0) }
    fun setType(type: String) = repo.updateProject(durable = false) { it.copy(typeFilter = type, gridPage = 0) }
    fun setQuickFilter(filter: String) =
        repo.updateProject(durable = false) { it.copy(quickFilter = filter, gridPage = 0) }
    fun setFileFilter(file: String) =
        repo.updateProject(durable = false) { it.copy(fileFilter = file, gridPage = 0) }
    fun toggleSort(column: Column) = repo.updateProject(durable = false) {
        val next = when {
            it.sortColumn != column.label -> column.label to false
            !it.sortDescending -> column.label to true
            else -> "" to false
        }
        it.copy(sortColumn = next.first, sortDescending = next.second, gridPage = 0)
    }
    fun chooseEditingSet(name: String) = repo.updateProject(refresh = true, durable = false) {
        it.copy(editingSet = name, group = "", grid = GridState())
    }

    fun toggleUnresolved() = repo.updateProject(durable = false) {
        it.copy(onlyUnresolved = !it.onlyUnresolved, grid = GridState())
    }

    fun selectGroup(group: String) = repo.updateProject(durable = false) {
        it.copy(group = group, gridPage = 0, grid = it.grid.copy(path = "", checked = emptySet()))
    }
    fun gridPage(page: Int) =
        repo.updateProject(durable = false) {
            val maxPage = ((allRows.size - 1) / 100).coerceAtLeast(0)
            it.copy(gridPage = page.coerceIn(0, maxPage), grid = it.grid.copy(path = ""))
        }

    fun chooseResolver(file: String?) =
        repo.updateProject(refresh = true) { it.copy(resolver = file, contexts = emptyMap(), grid = GridState()) }

    fun chooseContext(name: String, context: String) {
        repo.updateProject(refresh = true) { it.copy(contexts = it.contexts + (name to context)) }
        if (repo.form("comparison").isNotEmpty()) compare(repo.form("comparison"))
    }

    fun compare(contexts: Map<String, String>) = repo.safe {
        val p = repo.project ?: return@safe
        comparison = engine.compare(p.history.current, contexts, p.resolver, p.contexts)
    }

    fun showBulk(field: String) {
        val kind = "bulk:$field"
        val seeded = mapOf(
            "field" to field,
            "renameMode" to "replace",
            "selection" to selection.joinToString(","),
        )
        showDialog(DialogState.BulkEdit(field), seeded)
        repo.ensureForm(kind, seeded)
    }

    private fun inlineTarget(path: String): String {
        val rename = inlineRename ?: return path
        val missingOld = repo.view?.rows?.none { it.path == path } == true
        val hasNew = repo.view?.rows?.any { it.path == rename.second } == true
        return if (path == rename.first && missingOld && hasNew) rename.second else path
    }

    fun select(
        path: String,
        column: Column = Column.Name,
        toggle: Boolean = false,
        range: Boolean = false,
        check: Boolean = false,
    ) {
        if (inline != null &&
            (inline?.fields?.get("path") != path || inline?.fields?.get("column") != column.name) &&
            !finishInline()
        ) {
            return
        }
        val target = inlineTarget(path)
        trace("select:$target:${column.name}:$toggle:$range")
        val p = repo.project ?: return
        val grid = if (range) {
            val paths = rows.map { it.path }
            val anchor = p.grid.anchor ?: p.grid.path
            val from = paths.indexOf(anchor).coerceAtLeast(0)
            val to = paths.indexOf(target).coerceAtLeast(0)
            p.grid.copy(
                path = target,
                column = column,
                anchor = anchor,
                checked = paths.subList(minOf(from, to), maxOf(from, to) + 1).toSet(),
            )
        } else {
            val checked = when {
                toggle -> if (target in p.grid.checked) p.grid.checked - target else p.grid.checked + target
                check -> setOf(target)
                else -> p.grid.checked
            }
            p.grid.copy(path = target, column = column, anchor = null, checked = checked)
        }
        repo.updateProject(durable = false) { it.copy(grid = grid) }
        refreshLazyInspectionCaches()
    }

    fun selectForMenu(path: String, column: Column = Column.Name) {
        if (!finishInline()) return
        val target = inlineTarget(path)
        repo.updateProject(durable = false) { p ->
            val checked = if (target in p.grid.checked) p.grid.checked else setOf(target)
            p.copy(grid = p.grid.copy(path = target, column = column, anchor = null, checked = checked))
        }
        refreshLazyInspectionCaches()
    }

    fun handleGridKey(key: KeyStroke): Boolean {
        if (platform.isWeb && key.command && key.key.lowercase() == "v") return false
        val p = repo.project ?: return false
        val isSelectAll = key.command && key.key.lowercase() == "a"
        val keyPaths = if (isSelectAll) allRows.map { it.path } else rows.map { it.path }
        val result = gridKey(p.grid, keyPaths, key)
        trace(
            "key:${key.key}:${key.shift}:${p.grid.path}/${p.grid.anchor}" +
                "->${result.state.path}/${result.state.anchor}",
        )
        repo.updateProject(durable = false) { it.copy(grid = result.state) }
        refreshLazyInspectionCaches()
        when (result.action) {
            GridAction.Edit -> beginInline()
            GridAction.Copy -> if (p.resolver == null) {
                copy()
            } else {
                repo.notify("Copying tokens requires no active variants.")
            }
            GridAction.Cut -> if (p.resolver == null) {
                copy(cut = true)
            } else {
                repo.notify("Cutting tokens requires no active variants.")
            }
            GridAction.Paste -> if (p.resolver == null) {
                paste()
            } else {
                repo.notify("Pasting tokens requires no active variants.")
            }
            GridAction.Duplicate -> if (selection.isNotEmpty() && !repo.busy) {
                val selectedFile = selected?.file.orEmpty()
                val leaf = selected?.path.orEmpty()
                showDialog(
                    DialogState.MoveSelection("duplicate"),
                    mapOf("to" to (leaf + "Copy"), "file" to selectedFile, "paths" to selection.joinToString(",")),
                )
            }
            GridAction.Search -> focusTarget = "search"
            GridAction.Delete -> if (selection.isNotEmpty() && !repo.busy) {
                showDialog(DialogState.DeleteSelection, mapOf("paths" to selection.joinToString(",")))
            }
            GridAction.ContextMenu -> showDialog(DialogState.TokenContextMenu)
            GridAction.Undo -> {
                repo.undo()
                returnToGrid()
            }
            GridAction.Redo -> {
                repo.redo()
                returnToGrid()
            }
            else -> Unit
        }
        return result.consumed
    }

    fun beginInline() {
        inlineRename = null
        val row = selected ?: return
        val column = repo.project?.grid?.column ?: return
        if (!column.editable) return
        if (column == Column.Type) {
            showBulk("type")
            return
        }
        val initialText = when (column) {
            Column.Name -> row.path.substringAfterLast('.')
            Column.Value -> row.input
            Column.Type -> row.type
            Column.Description -> row.description
            else -> ""
        }
        inline = FormDraft("inline", mapOf("path" to row.path, "column" to column.name, "text" to initialText))
        storeInline()
    }

    private fun storeInline() {
        inline?.let { draft ->
            repo.updateProject { it.copy(forms = it.forms + ("inline" to draft)) }
        }
    }

    fun inlineText(text: String) {
        inline = inline?.let { it.copy(fields = it.fields + ("text" to text)) }
        storeInline()
    }

    fun finishInline(): Boolean {
        if (inline != null) commitInline("Blur")
        return inline == null
    }

    fun cancelInline() {
        inline = null
        repo.updateProject { it.copy(forms = it.forms - "inline") }
        returnToGrid()
    }

    fun commitInline(key: String = "Enter", shift: Boolean = false) = repo.safe {
        inlineInput?.let { inlineText(it()) }
        val p = repo.project ?: return@safe
        val draft = inline ?: return@safe
        val row = repo.view?.rows?.find { it.path == draft.fields["path"] } ?: return@safe
        val text = draft.fields["text"].orEmpty()
        val column = Column.valueOf(draft.fields.getValue("column"))
        val original = when (column) {
            Column.Name -> row.path.substringAfterLast('.')
            Column.Value -> row.input
            Column.Type -> row.type
            Column.Description -> row.description
            else -> ""
        }
        if (text == original) {
            inline = null
            val nextGrid = if (key == "Blur") p.grid else afterEdit(p.grid, rows.map { it.path }, key, shift)
            repo.updateProject(durable = false) { it.copy(grid = nextGrid, forms = it.forms - "inline") }
            repo.message = ""
            if (key != "Blur") returnToGrid()
            return@safe
        }
        val operation: String
        val args: JsonObject
        when (column) {
            Column.Name -> {
                operation = "rename"
                val prefix = row.path.substringBeforeLast('.', "")
                val to = if (prefix.isEmpty()) text else "$prefix.$text"
                args = obj("moves" to JsonArray(listOf(obj("path" to row.path.j(), "to" to to.j(), "file" to row.file.j()))))
            }
            Column.Value -> {
                operation = "edit"
                args = obj("path" to row.path.j(), "value" to text.j())
            }
            Column.Type -> {
                operation = "edit"
                args = obj("path" to row.path.j(), "type" to text.j(), "value" to row.input.j())
            }
            Column.Description -> {
                operation = "edit"
                args = obj("path" to row.path.j(), "description" to text.j(), "value" to row.input.j())
            }
            else -> return@safe
        }
        val current = checkNotNull(repo.view)
        val review = engine.review(operation, p.history.current, args, p.resolver, p.contexts, p.editingSet)
        val next = applyReviewed(
            p,
            com.lindstruct.foundry.model.PendingReview(review, current.revision),
            current.revision,
        )
        val paths = filteredRows(review.view, next).map { it.path }
        val editedGrid = if (column == Column.Name) {
            val renamed = review.path.ifEmpty { paths.firstOrNull().orEmpty() }
            next.grid.copy(
                path = renamed,
                checked = next.grid.checked.map { if (it == row.path) renamed else it }.toSet(),
                anchor = if (next.grid.anchor == row.path) renamed else next.grid.anchor,
            )
        } else {
            next.grid
        }
        if (column == Column.Name && key == "Blur") inlineRename = row.path to editedGrid.path
        val finalGrid = if (key == "Blur") editedGrid else afterEdit(editedGrid, paths, key, shift)
        repo.updateProject(refresh = true) { next.copy(grid = finalGrid, forms = next.forms - "inline") }
        inline = null
        repo.message = ""
        if (key != "Blur") returnToGrid()
        publish()
    }

    fun copy(cut: Boolean = false, paths: List<String> = selection) = repo.perform {
        val p = repo.project ?: return@perform
        val text = engine.call("copy", p.history.current, obj("paths" to paths.j())).text()
        platform.writeClipboard(text)
        cutPaths = if (cut) paths.toSet() else emptySet()
        cutClipboard = if (cut) text.replace("\r\n", "\n") else null
        repo.message = if (cut) {
            "Choose a destination and paste to move the selection."
        } else {
            val noun = if (paths.size == 1) "entry" else "entries"
            "Copied ${paths.size} $noun"
        }
    }

    fun paste() = repo.perform {
        val text = platform.readClipboard()
        pasteText(text)
    }

    fun pasteText(text: String) {
        if (repo.project == null || repo.busy && dialog != null) return
        if (text.replace("\r\n", "\n") != cutClipboard) cutPaths = emptySet()
        val p = repo.project
        val resolverFiles = repo.view?.resolvers?.map { it.file }?.toSet().orEmpty()
        val fallbackFile = p?.history?.current?.files
            ?.firstOrNull { !it.path.endsWith("foundry.project.json") && it.path !in resolverFiles }
            ?.path.orEmpty()
        val file = selected?.file?.takeIf { it.isNotEmpty() } ?: fallbackFile
        val fields = mapOf("text" to text, "group" to p?.group.orEmpty(), "file" to file)
        repo.updateProject { it.copy(forms = it.forms + ("paste" to FormDraft("paste", fields))) }
        dialog = DialogState.PasteTokens
    }

    fun preparePaste(group: String, file: String, text: String, destinations: Map<String, String> = emptyMap()) =
        repo.safe {
            val entries = engine.call("clipboard", args = obj("text" to text.j())).jsonArray
            val moves = JsonArray(
                entries.map { item ->
                    val path = item.jsonObject.string("path")
                    val target = destinations[path]
                        ?: listOf(group, path.substringAfterLast('.')).filter { it.isNotEmpty() }.joinToString(".")
                    obj("path" to path.j(), "to" to target.j(), "file" to file.j())
                },
            )
            reviews.prepare(
                operation = if (cutPaths.isNotEmpty()) "move" else "paste",
                args = obj("text" to text.j(), "moves" to moves),
                finalAction = if (cutPaths.isNotEmpty()) "cut" else null,
            )
        }
}

fun dialogFormKey(state: DialogState): String = when (state) {
    DialogState.OpenProject -> "openProject"
    DialogState.RecentFolders -> "recentFolders"
    DialogState.NewProject -> "newProject"
    DialogState.RenameProject -> "renameProject"
    DialogState.NewToken -> "token"
    DialogState.NewGroup -> "group"
    is DialogState.EditToken -> "edit:${state.path}"
    is DialogState.EditSource -> "source:${state.file}"
    DialogState.AddSources -> "addSources"
    DialogState.ImportChanges -> "importChanges"
    DialogState.Metadata -> "metadata"
    is DialogState.BulkEdit -> if (state.kind.isEmpty()) "bulk" else "bulk:${state.kind}"
    is DialogState.MoveSelection -> state.operation
    DialogState.DeleteSelection -> "delete"
    DialogState.PasteTokens -> "paste"
    DialogState.ReferencePicker -> "reference"
    DialogState.NewSource -> "newSource"
    DialogState.SourcePath -> "sourcePath"
    DialogState.DeleteSource -> "deleteSource"
    DialogState.NewResolver -> "newResolver"
    DialogState.ResolverEntry -> "resolverEntry"
    DialogState.ResolverOrder -> "resolverOrder"
    DialogState.SetPath -> "setPath"
    DialogState.CompareContexts -> "compare"
    DialogState.GitHubOpen -> "github"
    DialogState.PairFigma -> "pair"
    DialogState.FigmaInvite -> "invite"
    DialogState.CombineCopies -> "combineCopies"
    DialogState.WorkspaceIssues -> "issues"
    DialogState.Shortcuts -> "shortcuts"
    DialogState.Settings -> "settings"
    DialogState.TokenContextMenu -> "context"
    DialogState.DisconnectFolder -> "disconnectFolder"
    DialogState.DiscardChanges -> "discard"
    DialogState.DiscardProposal -> "discardProposal"
    DialogState.DeleteCloud -> "deleteCloud"
    DialogState.ForgetCopy -> "forget"
    DialogState.ForgetCopies -> "forgetCopies"
    DialogState.CloudAction -> "cloudAction"
    DialogState.RemoveSavedInput -> "removeSavedInput"
    DialogState.RemoveIncoming -> "removeIncoming"
}

fun dialogFromFormKey(key: String): DialogState = when {
    key.startsWith("edit:") -> DialogState.EditToken(key.removePrefix("edit:"))
    key.startsWith("source:") -> DialogState.EditSource(key.removePrefix("source:"))
    key.startsWith("bulk:") -> DialogState.BulkEdit(key.removePrefix("bulk:"))
    key == "bulk" -> DialogState.BulkEdit("")
    key in listOf("move", "duplicate", "groupMove") -> DialogState.MoveSelection(key)
    else -> when (key) {
        "openProject" -> DialogState.OpenProject
        "recentFolders" -> DialogState.RecentFolders
        "newProject" -> DialogState.NewProject
        "renameProject" -> DialogState.RenameProject
        "token" -> DialogState.NewToken
        "group" -> DialogState.NewGroup
        "addSources" -> DialogState.AddSources
        "importChanges" -> DialogState.ImportChanges
        "metadata" -> DialogState.Metadata
        "delete" -> DialogState.DeleteSelection
        "paste" -> DialogState.PasteTokens
        "reference" -> DialogState.ReferencePicker
        "newSource" -> DialogState.NewSource
        "sourcePath" -> DialogState.SourcePath
        "deleteSource" -> DialogState.DeleteSource
        "newResolver" -> DialogState.NewResolver
        "resolverEntry" -> DialogState.ResolverEntry
        "resolverOrder" -> DialogState.ResolverOrder
        "setPath" -> DialogState.SetPath
        "compare" -> DialogState.CompareContexts
        "github" -> DialogState.GitHubOpen
        "pair" -> DialogState.PairFigma
        "invite" -> DialogState.FigmaInvite
        "combineCopies" -> DialogState.CombineCopies
        "issues" -> DialogState.WorkspaceIssues
        "shortcuts" -> DialogState.Shortcuts
        "settings" -> DialogState.Settings
        "context" -> DialogState.TokenContextMenu
        "disconnectFolder" -> DialogState.DisconnectFolder
        "discard" -> DialogState.DiscardChanges
        "discardProposal" -> DialogState.DiscardProposal
        "deleteCloud" -> DialogState.DeleteCloud
        "forget" -> DialogState.ForgetCopy
        "forgetCopies" -> DialogState.ForgetCopies
        "cloudAction" -> DialogState.CloudAction
        "removeSavedInput" -> DialogState.RemoveSavedInput
        "removeIncoming" -> DialogState.RemoveIncoming
        else -> DialogState.OpenProject
    }
}
