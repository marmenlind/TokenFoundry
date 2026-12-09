package com.lindstruct.foundry.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

const val MAX_HISTORY_STEPS = 50

@Serializable
data class History(
    val current: Snapshot,
    val past: List<Snapshot> = emptyList(),
    val future: List<Snapshot> = emptyList(),
) {
    fun apply(next: Snapshot): History {
        if (next == current) return this
        val nextPast = (past + current).takeLast(MAX_HISTORY_STEPS)
        return History(next, nextPast)
    }

    fun undo(): History {
        if (past.isEmpty()) return this
        return History(
            current = past.last().copy(baseline = current.baseline),
            past = past.dropLast(1),
            future = listOf(current) + future,
        )
    }

    fun redo(): History {
        if (future.isEmpty()) return this
        return History(
            current = future.first().copy(baseline = current.baseline),
            past = (past + current).takeLast(MAX_HISTORY_STEPS),
            future = future.drop(1),
        )
    }

    fun saved(): History = copy(current = current.copy(baseline = current.files))
}

@Serializable
data class FormDraft(
    val kind: String,
    val fields: Map<String, String> = emptyMap(),
    val edited: Boolean = false,
)

@Serializable
data class PendingReview(
    val review: Review,
    val expectedRevision: String,
    val save: Boolean = false,
    val finalAction: String? = null,
)

@Serializable
data class SavedReview(
    val transaction: PendingReview,
    val form: String? = null,
    val destination: String? = null,
    val repository: JsonObject? = null,
    val cloud: JsonObject? = null,
    val folderFiles: List<Source>? = null,
)

@Serializable
data class ProjectSession(
    val id: String,
    val history: History,
    val destination: String? = null,
    val grid: GridState = GridState(),
    val query: String = "",
    val typeFilter: String = "",
    val group: String = "",
    val resolver: String? = null,
    val contexts: Map<String, String> = emptyMap(),
    val forms: Map<String, FormDraft> = emptyMap(),
    val repository: JsonObject? = null,
    val cloud: JsonObject? = null,
    val conflict: ConflictRequest? = null,
    val activeForm: String? = null,
    val savedReview: SavedReview? = null,
    val collapsedGroups: Set<String> = emptySet(),
    val sharedBasis: List<Source>? = null,
    val sharedCheckpoint: List<Source>? = null,
    val sharedRepository: JsonObject? = null,
    val onlyUnresolved: Boolean = false,
    val editingSet: String = "",
    val updated: Long = 0,
    val copyGroup: JsonObject? = null,
    val incomingReviews: Map<String, JsonObject> = emptyMap(),
    val groupPaneWidth: Float = 252f,
    val inspectorPaneWidth: Float = 296f,
    val gridPage: Int = 0,
    val inspectorOpen: Boolean = false,
    val groupsVisible: Boolean = true,
    val quickFilter: String = "",
    val fileFilter: String = "",
    val sortColumn: String = "",
    val sortDescending: Boolean = false,
)

@Serializable
data class RecentFolder(
    val path: String,
    val name: String,
)

@Serializable
data class AppRecovery(
    val format: String = "token-foundry/kmp-recovery",
    val version: Int = 1,
    val projects: List<ProjectSession> = emptyList(),
    val activeId: String? = null,
    val dark: Boolean = false,
    val apiBase: String = "https://foundry.lindstruct.com",
    val recentFolders: List<RecentFolder> = emptyList(),
    val pendingProposal: String? = null,
    val copyMerge: JsonObject? = null,
)

/** Ephemeral UI layout preferences kept separate from durable project recovery writes. */
@Serializable
data class ProjectUiPreferences(
    val groupPaneWidth: Float = 252f,
    val inspectorPaneWidth: Float = 296f,
    val collapsedGroups: Set<String> = emptySet(),
    val groupsVisible: Boolean = true,
    val inspectorOpen: Boolean = false,
)

@Serializable
data class UiPreferences(
    val dark: Boolean = false,
    val projects: Map<String, ProjectUiPreferences> = emptyMap(),
)

/** Deduplicates identical source texts across undo snapshots when encoding recovery payloads. */
object RecoveryCodec {
    @Serializable
    private data class CompactEnvelope(
        val format: String = "token-foundry/kmp-recovery",
        val version: Int = 1,
        val recovery: AppRecovery,
        val blobs: Map<String, String> = emptyMap(),
    )

    fun encode(recovery: AppRecovery): String {
        val textToKey = LinkedHashMap<String, String>()
        val blobs = LinkedHashMap<String, String>()

        fun intern(source: Source): Source {
            if (source.text.length < 128) return source
            val key = textToKey.getOrPut(source.text) {
                val id = "@blob:${textToKey.size}"
                blobs[id] = source.text
                id
            }
            return source.copy(text = key)
        }

        fun internSnapshot(snapshot: Snapshot): Snapshot =
            snapshot.copy(
                files = snapshot.files.map(::intern),
                baseline = snapshot.baseline.map(::intern),
            )

        val compacted = recovery.copy(
            projects = recovery.projects.map { project ->
                project.copy(
                    history = project.history.copy(
                        current = internSnapshot(project.history.current),
                        past = project.history.past.map(::internSnapshot),
                        future = project.history.future.map(::internSnapshot),
                    ),
                    sharedBasis = project.sharedBasis?.map(::intern),
                    sharedCheckpoint = project.sharedCheckpoint?.map(::intern),
                )
            },
        )
        if (blobs.isEmpty()) return wireJson.encodeToString(recovery)
        return wireJson.encodeToString(CompactEnvelope(recovery = compacted, blobs = blobs))
    }

    fun decode(payload: String): AppRecovery {
        val element = wireJson.parseToJsonElement(payload).jsonObject
        if (element.containsKey("recovery") && element.containsKey("blobs")) {
            val envelope = wireJson.decodeFromJsonElement(CompactEnvelope.serializer(), element)
            val blobs = envelope.blobs

            fun resolve(source: Source): Source =
                if (source.text.startsWith("@blob:")) {
                    source.copy(text = blobs[source.text] ?: source.text)
                } else {
                    source
                }

            fun resolveSnapshot(snapshot: Snapshot): Snapshot =
                snapshot.copy(
                    files = snapshot.files.map(::resolve),
                    baseline = snapshot.baseline.map(::resolve),
                )

            return envelope.recovery.copy(
                projects = envelope.recovery.projects.map { project ->
                    project.copy(
                        history = project.history.copy(
                            current = resolveSnapshot(project.history.current),
                            past = project.history.past.map(::resolveSnapshot),
                            future = project.history.future.map(::resolveSnapshot),
                        ),
                        sharedBasis = project.sharedBasis?.map(::resolve),
                        sharedCheckpoint = project.sharedCheckpoint?.map(::resolve),
                    )
                },
            )
        }
        return wireJson.decodeFromJsonElement(AppRecovery.serializer(), element)
    }
}

/** Portable copies retain review content without retaining permission to write a destination. */
fun detachedRecoverySession(project: ProjectSession, id: String): ProjectSession =
    project.copy(
        id = id,
        destination = null,
        cloud = null,
        conflict = project.conflict?.copy(
            destination = null,
            repository = null,
            cloud = null,
            folderReview = false,
        ),
        savedReview = project.savedReview?.let { saved ->
            saved.copy(
                transaction = saved.transaction.copy(
                    save = false,
                    finalAction = saved.transaction.finalAction?.takeIf {
                        it == "resolverSetup" || it.startsWith("inspector:")
                    },
                ),
                destination = null,
                repository = null,
                cloud = null,
                folderFiles = null,
            )
        },
    )

/** Reviews are optimistic transactions. A stale asynchronous result never replaces new work. */
fun applyReviewed(
    project: ProjectSession,
    pending: PendingReview,
    currentRevision: String,
    fallbackFiles: List<Source> = project.history.current.files,
    fallbackBaseline: List<Source> = project.history.current.baseline,
): ProjectSession {
    check(pending.expectedRevision == currentRevision) {
        "The draft changed during review. Review the current draft again."
    }
    check(pending.review.validationErrors.isEmpty()) {
        pending.review.validationErrors.joinToString("\n")
    }
    val nextSnapshot = pending.review.view.snapshot
        ?: Snapshot(project.history.current.name, fallbackFiles, fallbackBaseline)
    return project.copy(history = project.history.apply(nextSnapshot))
}

fun filteredRows(view: WorkspaceView, project: ProjectSession): List<TokenSummary> {
    val terms = project.query.trim().lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
    val groupPrefix = if (project.group.isEmpty()) "" else project.group + "."
    val filtered = view.rows.filter { token ->
        (!project.onlyUnresolved || token.issue.isNotEmpty()) &&
            (project.group.isEmpty() || token.path == project.group || token.path.startsWith(groupPrefix)) &&
            (project.typeFilter.isEmpty() || project.typeFilter == token.type) &&
            (project.fileFilter.isEmpty() || project.fileFilter == token.file) &&
            when (project.quickFilter) {
                "aliases" -> token.isAlias || token.isStructuredRef
                "deprecated" -> token.deprecated
                "overrides" -> token.overrides
                "inherited" -> token.inherited
                else -> true
            } &&
            (terms.isEmpty() || terms.all { it in token.searchKey })
    }
    if (project.sortColumn.isEmpty()) return filtered
    val comparator = compareBy<TokenSummary, String>(String.CASE_INSENSITIVE_ORDER) { token ->
        when (project.sortColumn) {
            "Value" -> token.displayValue.ifEmpty { token.input }
            "Resolved" -> token.displayResolved.ifEmpty { token.resolvedInput }
            "Type" -> token.type
            "Description" -> token.description
            else -> token.path
        }
    }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.path }
    return if (project.sortDescending) filtered.sortedWith(comparator.reversed()) else filtered.sortedWith(comparator)
}

fun projectCopyKey(project: ProjectSession): String =
    project.cloud?.string("id")?.takeIf { it.isNotBlank() }
        ?: project.copyGroup?.string("id")
        ?: project.id

fun copyEditor(project: ProjectSession): JsonObject =
    wireJson.encodeToJsonElement(
        ProjectSession.serializer(),
        project.copy(
            id = "",
            history = History(Snapshot("", emptyList())),
            destination = null,
            repository = null,
            cloud = null,
            copyGroup = null,
            sharedBasis = null,
            sharedCheckpoint = null,
            sharedRepository = null,
            updated = 0,
        ),
    ).jsonObject

fun copyRecord(project: ProjectSession, apiBase: String): JsonObject = obj(
    "id" to project.id.j(),
    "revision" to JsonPrimitive(1),
    "updated" to JsonPrimitive(project.updated),
    "name" to project.history.current.name.j(),
    "files" to wireJson.encodeToJsonElement(
        kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
        project.history.current.files,
    ),
    "baseline" to wireJson.encodeToJsonElement(
        kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
        project.history.current.baseline,
    ),
    "folder" to (project.destination != null).j(),
    "folderLocation" to project.destination?.let { obj("name" to it.j()) },
    "editor" to copyEditor(project),
    "github" to project.repository,
    "copyGroup" to project.copyGroup,
    "shared" to project.cloud?.let {
        obj(
            "id" to it["id"],
            "origin" to apiBase.j(),
            "accepted" to obj(
                "files" to wireJson.encodeToJsonElement(
                    kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
                    project.sharedBasis ?: project.history.current.baseline,
                ),
            ),
        )
    },
)
