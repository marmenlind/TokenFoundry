package com.lindstruct.foundry.feature.projects

import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.ProjectSession
import com.lindstruct.foundry.model.RecentFolder
import com.lindstruct.foundry.model.bool
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.sameSources
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.wireJson
import kotlin.time.Instant
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

data class ProjectCopySummary(
    val id: String,
    val updatedText: String,
    val statusSummary: String,
    val session: ProjectSession,
)

data class HomeEntry(
    val id: String,
    val name: String,
    val copies: List<ProjectCopySummary>,
    val cloudId: String?,
    val updated: Long,
)

data class ProjectStatusBadge(
    val label: String,
    val icon: String,
    val dotState: String,
)

data class GitHubAccountState(
    val state: String,
    val login: String,
    val repositories: List<String> = emptyList(),
    val appInstallUrl: String?,
    val signingIn: Boolean,
    val loading: Boolean,
    val problem: String,
) {
    val connected: Boolean get() = state == "connected"
}

data class CombineMoveQuestion(
    val id: String,
    val from: String,
    val separate: Boolean,
    val candidates: List<String>,
)

data class CombineConflictOption(
    val key: String,
    val label: String,
    val detail: String,
)

data class CombineConflictItem(
    val id: String,
    val label: String,
    val kind: String,
    val options: List<CombineConflictOption>,
    val customSeed: String,
)

data class CombineFieldOption(
    val key: String,
    val label: String,
)

data class CombineFieldItem(
    val field: String,
    val label: String,
    val options: List<CombineFieldOption>,
)

data class CombinePlanState(
    val error: String? = null,
    val combinedName: String = "",
    val combinedFileCount: Int = 0,
    val moves: List<CombineMoveQuestion> = emptyList(),
    val conflicts: List<CombineConflictItem> = emptyList(),
    val fields: List<CombineFieldItem> = emptyList(),
)

/**
 * State and action facade for the Projects home screen and project management dialogs.
 */
class ProjectsStore(val session: FoundrySession) {
    val busy: Boolean get() = session.repo.busy
    val isWeb: Boolean get() = session.repo.platform.isWeb
    val revealsFolders: Boolean get() = session.repo.platform.revealsFolders

    val localCopyLabel: String get() = session.repo.text.localCopy
    val localCopiesLabel: String get() = session.repo.text.localCopies
    val localCopyTitle: String get() = session.repo.text.localCopyTitle
    val copyExportActionLabel: String get() = session.repo.text.copyExportAction

    val cloudLoading: Boolean get() = session.sync.cloudLoading
    val cloudProblem: String get() = session.sync.cloudProblem
    val recentFolders: List<RecentFolder> get() = session.repo.recovery.recentFolders
    val hasCopyMergeDraft: Boolean get() = session.repo.recovery.copyMerge != null
    val hasActiveProject: Boolean get() = session.repo.project != null
    val activeProjectName: String get() = session.repo.project?.history?.current?.name.orEmpty()

    fun entries(query: String): List<HomeEntry> {
        val local = session.repo.recovery.projects
            .groupBy { session.repo.copyKeyForProject(it) }
            .map { (id, copies) ->
                val sorted = copies.sortedByDescending { it.updated }
                val latest = sorted.first()
                HomeEntry(
                    id = id,
                    name = latest.history.current.name,
                    copies = sorted.map { copy ->
                        val statusSummary = when {
                            copy.forms.values.any { it.edited } -> "Unfinished draft"
                            copy.history.current.files == copy.history.current.baseline -> "No source changes"
                            else -> "Source changes"
                        }
                        ProjectCopySummary(
                            id = copy.id,
                            updatedText = Instant.fromEpochMilliseconds(copy.updated).toString(),
                            statusSummary = statusSummary,
                            session = copy,
                        )
                    },
                    cloudId = latest.cloud?.string("id")?.takeIf { it.isNotEmpty() },
                    updated = latest.updated,
                )
            }
        val localCloudIds = local.mapNotNull { it.cloudId }.toSet()
        val remote = session.sync.cloudListing
            .mapNotNull { it as? JsonObject }
            .filter { cloud -> cloud.string("id") !in localCloudIds }
            .map { cloud ->
                HomeEntry(
                    id = cloud.string("id"),
                    name = cloud.string("name"),
                    copies = emptyList(),
                    cloudId = cloud.string("id"),
                    updated = cloud.string("updated").toLongOrNull() ?: 0L,
                )
            }
        val all = (local + remote).sortedByDescending { it.updated }
        return if (query.isBlank()) all else all.filter { it.name.contains(query, ignoreCase = true) }
    }

    fun hasAnyEntries(): Boolean =
        session.repo.recovery.projects.isNotEmpty() || session.sync.cloudListing.isNotEmpty()

    fun projectStatuses(project: ProjectSession, compact: Boolean = false): List<ProjectStatusBadge> {
        val badges = mutableListOf<ProjectStatusBadge>()
        if (project.cloud != null) {
            val cloudId = project.cloud?.string("id").orEmpty()
            val cloudKnown = session.sync.cloudListing.any { (it as? JsonObject)?.string("id") == cloudId }
            val dotState = when {
                session.sync.cloudPhaseProject == project.id -> when (session.sync.cloudPhase) {
                    "offline" -> "error"
                    "conflict", "updates" -> "pending"
                    else -> "good"
                }
                session.sync.cloudProblem.isNotEmpty() || (session.sync.cloudListed && !cloudKnown) -> "bad"
                else -> "good"
            }
            badges += ProjectStatusBadge("Cloud", "desktop_cloud", dotState)
        }
        val destination = project.destination
        if (destination != null) {
            val observation = session.sync.folderObservation?.takeIf {
                it.projectId == project.id && it.destination == destination
            }
            val dotState = when {
                observation?.problem?.isNotEmpty() == true -> "error"
                observation?.files == null -> "pending"
                !sameSources(observation.files!!, project.history.current.baseline) -> "pending"
                else -> "good"
            }
            val folderLabel = if (compact || isWeb) {
                "Folder"
            } else {
                destination.substringAfterLast('/').substringAfterLast('\\').ifEmpty { destination }
            }
            badges += ProjectStatusBadge(folderLabel, "folder_open", dotState)
        }
        val repository = project.repository
        if (repository != null) {
            val problem = session.sync.repositoryPhaseProject == project.id &&
                session.sync.repositoryProblem.isNotEmpty()
            val repoLabel = if (compact) {
                "GitHub"
            } else {
                repository.string("repository").ifEmpty { "GitHub" }
            }
            badges += ProjectStatusBadge(repoLabel, "account_tree", if (problem) "error" else "good")
        }
        if (badges.isEmpty() && !compact) {
            val changed = project.history.current.files != project.history.current.baseline
            badges += ProjectStatusBadge(
                label = session.repo.text.localCopyTitle,
                icon = "storage",
                dotState = if (changed) "pending" else "good",
            )
        }
        return badges
    }

    fun gitHubAccount(): GitHubAccountState {
        val info = session.sync.sessionInfo
        return GitHubAccountState(
            state = info?.string("state").orEmpty().ifEmpty { "signed-out" },
            login = info?.string("login").orEmpty(),
            repositories = (info?.get("repositories") as? JsonArray)?.map { it.text() }.orEmpty(),
            appInstallUrl = info?.get("appInstallUrl")?.takeUnless { it == JsonNull }?.text(),
            signingIn = session.sync.signingIn,
            loading = session.sync.sessionLoading,
            problem = session.sync.sessionProblem,
        )
    }

    fun formFields(kind: String): Map<String, String> = session.repo.form(kind)

    fun setField(kind: String, name: String, value: String) {
        session.repo.setField(kind, name, value)
    }

    fun forgetCopyIds(): List<String> {
        val raw = session.repo.form("forgetCopies")["ids"].orEmpty()
        if (raw.isBlank()) return emptyList()
        return runCatching {
            wireJson.parseToJsonElement(raw).jsonArray.map { it.text() }
        }.getOrDefault(emptyList())
    }

    fun listCloud() = session.sync.listCloud()

    fun refreshSession() = session.sync.refreshSession()

    fun signIn() = session.sync.signIn()

    fun cancelSignIn() = session.sync.cancelSignIn()

    fun signOut() = session.sync.signOut()

    fun openUrl(url: String) = session.repo.platform.openUrl(url)

    fun openExample() = session.repo.openExample()

    fun openProjectDialog() = session.showDialog(DialogState.OpenProject)

    fun openNewProjectDialog() = session.showDialog(
        DialogState.NewProject,
        mapOf("name" to "", "example" to "false"),
    )

    fun openCombineCopiesDialog() = session.showDialog(DialogState.CombineCopies)

    fun openGitHubDialog(repository: String = "") {
        if (repository.isNotBlank()) {
            session.showDialog(DialogState.GitHubOpen, mapOf("repository" to repository))
        } else {
            session.showDialog(DialogState.GitHubOpen)
        }
    }

    fun openFiles(folder: Boolean = false) = session.openFiles(folder = folder)

    fun activateProject(id: String) = session.activate(id)

    fun openCloudProject(id: String) = session.sync.openCloud(id)

    fun reopenFolder(destination: String) = session.reopenFolder(destination)

    fun revealFolder(destination: String) = session.repo.revealFolder(destination)

    fun forgetRecentFolder(destination: String) = session.repo.forgetRecentFolder(destination)

    fun downloadProjectRecovery(id: String) = session.repo.downloadProjectRecovery(id)

    fun startCombine(ids: List<String>) {
        session.repo.startCombine(ids)
        session.showDialog(DialogState.CombineCopies)
    }

    fun openForgetCopy(id: String) = session.showDialog(DialogState.ForgetCopy, mapOf("id" to id))

    fun openForgetCopies(ids: List<String>) =
        session.showDialog(DialogState.ForgetCopies, mapOf("ids" to ids.j().toString()))

    fun openDeleteCloud(id: String, name: String) =
        session.showDialog(DialogState.DeleteCloud, mapOf("id" to id, "name" to name))

    fun createProject(name: String, includeExample: Boolean) {
        session.repo.safe {
            session.repo.createProject(name, includeExample)
        }
    }

    fun renameProject(name: String, onSuccess: () -> Unit) {
        session.repo.safe {
            session.repo.renameProject(name)
            onSuccess()
        }
    }

    fun forgetCopy(id: String, onSuccess: () -> Unit) {
        session.repo.safe {
            session.repo.forgetProject(id)
            onSuccess()
        }
    }

    fun forgetCopies(ids: List<String>, onSuccess: () -> Unit) {
        session.repo.safe {
            ids.forEach { session.repo.forgetProject(it) }
            onSuccess()
        }
    }

    fun deleteCloud(id: String) = session.sync.deleteCloud(id)

    fun openRepository(repository: String, root: String, connectCurrentProject: Boolean) =
        session.sync.openRepository(repository, root, connectCurrentProject)

    fun copyMergeFields(): Map<String, String> {
        val raw = session.repo.recovery.copyMerge?.get("fields") as? JsonObject ?: return emptyMap()
        return raw.mapValues { it.value.text() }
    }

    fun setCopyMergeField(key: String, value: String) {
        session.repo.copyMergeField(key, value)
    }

    fun loadCombinePlan(): CombinePlanState {
        if (session.repo.recovery.copyMerge == null) {
            return CombinePlanState(error = "No copy merge is active.")
        }
        val plan = runCatching { session.repo.combinePlan() }.getOrElse { failure ->
            return CombinePlanState(error = failure.message ?: "Unable to prepare combined copies.")
        }
        val record = plan["record"] as? JsonObject
        val moves = (plan["moves"] as? JsonArray).orEmpty().mapNotNull { element ->
            val obj = element as? JsonObject ?: return@mapNotNull null
            val id = obj.string("id").ifEmpty { obj.string("from") }
            val from = obj.string("from").ifEmpty { obj.string("path") }
            val candidates = (obj["candidates"] as? JsonArray).orEmpty().map { it.text() }
            CombineMoveQuestion(
                id = id,
                from = from,
                separate = obj.bool("separate"),
                candidates = candidates,
            )
        }
        val conflictRaw = plan["conflict"]
        val conflictArray = when (conflictRaw) {
            is JsonArray -> conflictRaw
            is JsonObject -> (conflictRaw["conflicts"] as? JsonArray) ?: JsonArray(listOf(conflictRaw))
            else -> JsonArray(emptyList())
        }
        val conflicts = conflictArray.mapNotNull { element ->
            val item = element as? JsonObject ?: return@mapNotNull null
            val id = item.string("id").ifEmpty { item.string("path") }
            val file = item.string("file")
            val parts = (item["parts"] as? JsonArray).orEmpty().joinToString(".") { it.text() }
            val pathLabel = parts.ifEmpty { item.string("path") }
            val label = listOf(file, pathLabel).filter { it.isNotEmpty() }.joinToString(" · ").ifEmpty { id }
            val options = buildList {
                val explicit = item["options"] as? JsonArray
                if (explicit != null) {
                    explicit.forEach { entry ->
                        val obj = entry as? JsonObject
                        if (obj != null) {
                            val key = obj.string("id").ifEmpty { obj.string("key") }
                            val optionLabel = obj.string("label").ifEmpty { key }
                            val detail = obj["value"]?.text().orEmpty()
                            add(CombineConflictOption(key, optionLabel, detail))
                        } else {
                            val key = entry.text()
                            add(CombineConflictOption(key, key, ""))
                        }
                    }
                } else {
                    if (item.containsKey("draft")) {
                        add(CombineConflictOption("draft", "Keep current draft", item["draft"]?.text().orEmpty()))
                    }
                    if (item.containsKey("repository")) {
                        add(CombineConflictOption("repository", "Use other copy", item["repository"]?.text().orEmpty()))
                    }
                    add(CombineConflictOption("custom", "Enter another definition", ""))
                }
            }
            val seed = (item["draft"] ?: item["repository"] ?: item["before"] ?: JsonNull).text()
            CombineConflictItem(
                id = id,
                label = label,
                kind = item.string("kind"),
                options = options,
                customSeed = seed,
            )
        }
        val fields = (plan["fields"] as? JsonArray).orEmpty().mapNotNull { element ->
            val item = element as? JsonObject ?: return@mapNotNull null
            val field = item.string("field")
            if (field.isEmpty()) return@mapNotNull null
            val label = item.string("label").ifEmpty { field }
            val rawOptions = (item["options"] as? JsonArray)
                ?: (item["choices"] as? JsonArray)
                ?: JsonArray(emptyList())
            val options = rawOptions.mapNotNull { entry ->
                when (entry) {
                    is JsonObject -> {
                        val key = entry.string("value").ifEmpty { entry.string("id") }.ifEmpty { entry.string("key") }
                        val optionLabel = entry.string("label").ifEmpty { entry.string("name") }.ifEmpty { key }
                        if (key.isEmpty()) null else CombineFieldOption(key, optionLabel)
                    }
                    is JsonPrimitive -> {
                        val key = entry.text()
                        CombineFieldOption(key, key)
                    }
                    else -> null
                }
            }
            CombineFieldItem(field = field, label = label, options = options)
        }
        return CombinePlanState(
            combinedName = record?.string("name").orEmpty(),
            combinedFileCount = (record?.get("files") as? JsonArray)?.size ?: 0,
            moves = moves,
            conflicts = conflicts,
            fields = fields,
        )
    }

    fun advanceCombineMoves(moves: List<CombineMoveQuestion>) {
        session.repo.safe {
            val draft = session.repo.recovery.copyMerge ?: return@safe
            val options = (draft["options"] as? JsonObject) ?: obj()
            val fields = copyMergeFields()
            val encodedMoves = JsonArray(
                moves.map { move ->
                    obj("id" to move.id.j(), "to" to fields[combineMoveKey(move.id)].orEmpty().j())
                },
            )
            session.repo.advanceCombine(
                JsonObject(options + ("renames" to encodedMoves) + ("moves" to encodedMoves)),
            )
        }
    }

    fun advanceCombineConflicts(conflicts: List<CombineConflictItem>) {
        session.repo.safe {
            val draft = session.repo.recovery.copyMerge ?: return@safe
            val options = (draft["options"] as? JsonObject) ?: obj()
            val fields = copyMergeFields()
            val choices = JsonArray(
                conflicts.map { conflict ->
                    val keep = fields[combineConflictKey(conflict.id)].orEmpty()
                    val customText = fields[combineConflictCustomKey(conflict.id)] ?: conflict.customSeed
                    val customValue: JsonElement? = if (keep == "custom") {
                        if (conflict.kind == "file") customText.j()
                        else runCatching { wireJson.parseToJsonElement(customText) }.getOrDefault(customText.j())
                    } else {
                        null
                    }
                    obj("id" to conflict.id.j(), "keep" to keep.j(), "value" to customValue)
                },
            )
            session.repo.advanceCombine(JsonObject(options + ("choices" to choices)))
        }
    }

    fun acceptCombined(fields: List<CombineFieldItem>) {
        session.repo.safe {
            val draft = session.repo.recovery.copyMerge ?: return@safe
            val options = (draft["options"] as? JsonObject) ?: obj()
            val storedFields = copyMergeFields()
            if (fields.isNotEmpty()) {
                val chosen = JsonObject(
                    fields.associate { item ->
                        val selected = storedFields[combineFieldKey(item.field)]
                            ?: item.options.firstOrNull()?.key.orEmpty()
                        item.field to selected.j()
                    },
                )
                session.repo.advanceCombine(JsonObject(options + ("fields" to chosen)))
            }
            session.repo.acceptCombined()
        }
    }

    fun combineMoveKey(id: String): String = "move:$id"
    fun combineConflictKey(id: String): String = "conflict:$id"
    fun combineConflictCustomKey(id: String): String = "conflictCustom:$id"
    fun combineFieldKey(field: String): String = "field:$field"
}
