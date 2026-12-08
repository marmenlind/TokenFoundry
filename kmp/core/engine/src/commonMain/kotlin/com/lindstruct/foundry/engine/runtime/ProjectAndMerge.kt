package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.wireJson
import kotlin.random.Random
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull

const val projectFile: String = PROJECT_MANIFEST_FILE
const val MAXIMUM_PROJECT_BYTES: Int = 8 * 1024 * 1024
const val MAXIMUM_PROJECT_FILES: Int = 200
const val MAXIMUM_PROJECT_PAYLOAD_BYTES: Int = MAXIMUM_PROJECT_BYTES * 4 + 64 * 1024

private const val HEX_DIGITS = "0123456789abcdef"

private val uuidRegex = Regex(
    "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    RegexOption.IGNORE_CASE,
)
private val sha256SuffixRegex = Regex(":[a-f0-9]{64}$")
private val hex64Regex = Regex("^[a-f0-9]{64}$")

private val manifestPrettyJson = Json {
    prettyPrint = true
    prettyPrintIndent = "  "
}

data class ProjectManifest(
    val format: String = "token-foundry/project",
    val schemaVersion: Int,
    val projectId: String,
    val name: String,
    val files: List<String>,
    val sourceIds: Map<String, String>,
    val entrypoints: List<String>? = null,
)

data class SourcePathMove(
    val from: String,
    val to: String,
)

data class SourceRenameChoice(
    val id: String,
    val to: String,
)

data class SourceRenamePrompt(
    val id: String,
    val from: String,
    val candidates: List<String>,
    val separate: Boolean,
)

data class AlignedProjectSources(
    val base: List<Source>,
    val draft: List<Source>,
    val external: List<Source>,
)

data class RepositoryConflict(
    val id: String,
    val file: String,
    val parts: List<String>,
    val kind: String,
    val before: JsonElement? = null,
    val draft: JsonElement? = null,
    val repository: JsonElement? = null,
)

data class RepositoryChoice(
    val id: String,
    val keep: String,
    val value: JsonElement? = null,
)

data class RepositoryChoiceTarget(
    val file: String,
    val kind: String,
    val parts: List<String>,
)

sealed interface ChangeFileResolution {
    data class Sources(val files: List<Source>) : ChangeFileResolution
    data class ValueProposal(val proposalJson: String) : ChangeFileResolution
}

class WorkspaceMergeInvalidException(
    message: String,
    val conflicts: List<JsonObject> = emptyList(),
) : RuntimeException(message)

private fun isUuid(value: String): Boolean =
    !value.endsWith('\n') && uuidRegex.matches(value)

private fun isHex64(value: String): Boolean =
    !value.endsWith('\n') && hex64Regex.matches(value)

private fun randomUuid(): String {
    val bytes = Random.nextBytes(16)
    bytes[6] = ((bytes[6].toInt() and 0x0f) or 0x40).toByte()
    bytes[8] = ((bytes[8].toInt() and 0x3f) or 0x80).toByte()
    val hex = buildString(32) {
        for (byte in bytes) {
            val value = byte.toInt() and 0xff
            append(HEX_DIGITS[value ushr 4])
            append(HEX_DIGITS[value and 0x0f])
        }
    }
    return hex.substring(0, 8) + "-" +
        hex.substring(8, 12) + "-" +
        hex.substring(12, 16) + "-" +
        hex.substring(16, 20) + "-" +
        hex.substring(20)
}

private fun legacySourceId(project: String, path: String): String {
    val bytes = sha256(utf8Bytes("$project\n$path"))
    val hex = buildString(32) {
        for (index in 0 until 16) {
            val value = bytes[index].toInt() and 0xff
            append(HEX_DIGITS[value ushr 4])
            append(HEX_DIGITS[value and 0x0f])
        }
    }
    return hex.substring(0, 8) + "-" +
        hex.substring(8, 12) + "-8" +
        hex.substring(13, 16) + "-a" +
        hex.substring(17, 20) + "-" +
        hex.substring(20)
}

private fun uniqueSourcePaths(paths: List<String>): Boolean {
    val folded = paths.map { it.lowercase() }
    if (folded.toSet().size != paths.size) return false
    return folded.all { path -> folded.none { other -> other.startsWith("$path/") } }
}

private fun JsonElement?.exactInt(): Int? {
    val primitive = (this as? JsonPrimitive)?.takeIf { !it.isString } ?: return null
    if (primitive.booleanOrNull != null) return null
    val asLong = primitive.longOrNull
    if (asLong != null && asLong in Int.MIN_VALUE..Int.MAX_VALUE) return asLong.toInt()
    val asDouble = primitive.doubleOrNull ?: return null
    if (!asDouble.isFinite()) return null
    val truncated = asDouble.toInt()
    return if (truncated.toDouble() == asDouble) truncated else null
}

private fun JsonElement?.isSafePositiveInt(): Boolean {
    val primitive = (this as? JsonPrimitive)?.takeIf { !it.isString } ?: return false
    if (primitive.booleanOrNull != null) return false
    val asLong = primitive.longOrNull ?: return false
    return asLong > 0L && asLong <= 9_007_199_254_740_991L
}

private fun JsonElement?.asExactBoolean(): Boolean? =
    (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

fun projectRoot(sources: List<Source>): String =
    sources.find { isProjectFile(it.path) }?.path?.dropLast(projectFile.length) ?: ""

fun projectManifestToJson(manifest: ProjectManifest): JsonObject {
    val map = LinkedHashMap<String, JsonElement>()
    map["format"] = JsonPrimitive(manifest.format)
    map["schemaVersion"] = JsonPrimitive(manifest.schemaVersion)
    map["projectId"] = JsonPrimitive(manifest.projectId)
    map["name"] = JsonPrimitive(manifest.name)
    map["files"] = JsonArray(manifest.files.map(::JsonPrimitive))
    map["sourceIds"] = JsonObject(manifest.sourceIds.mapValues { JsonPrimitive(it.value) })
    if (manifest.entrypoints != null) {
        map["entrypoints"] = JsonArray(manifest.entrypoints.map(::JsonPrimitive))
    }
    return JsonObject(map)
}

fun parseProject(text: String): ProjectManifest {
    val value = parseJsonSafe(text.removePrefix("\uFEFF"))
    val version = (value as? JsonObject)?.get("schemaVersion").exactInt()
    if (value !is JsonObject ||
        value["format"].asJsonString() != "token-foundry/project" ||
        (version != 1 && version != 2)
    ) {
        throw IllegalArgumentException(
            "Unsupported project format. Open a TokenFoundry project with schema version 1 or 2.",
        )
    }
    val projectId = value["projectId"].asJsonString()
    val name = value["name"].asJsonString()
    val rawFiles = value["files"] as? JsonArray
    val files = rawFiles?.mapNotNull { it.asJsonString() }
    val hasEntrypoints = value.containsKey("entrypoints")
    val rawEntrypoints = if (hasEntrypoints) value["entrypoints"] as? JsonArray else null
    val entrypoints = rawEntrypoints?.mapNotNull { it.asJsonString() }

    val validFiles = rawFiles != null &&
        files != null &&
        files.size == rawFiles.size &&
        files.size < MAXIMUM_PROJECT_FILES &&
        files.all { validProjectPath(it) && !isProjectFile(it) } &&
        uniqueSourcePaths(files)
    val validEntrypoints = !hasEntrypoints || (
        rawEntrypoints != null &&
            entrypoints != null &&
            entrypoints.size == rawEntrypoints.size &&
            files != null &&
            entrypoints.all { it in files } &&
            entrypoints.toSet().size == entrypoints.size
        )
    if (projectId == null || !isUuid(projectId) || name == null || name.trim().isEmpty() ||
        !validFiles || !validEntrypoints
    ) {
        throw IllegalArgumentException(
            "Invalid project manifest. Check its ID, name and relative source paths.",
        )
    }

    val hasRawIds = value.containsKey("sourceIds")
    val rawIds = if (hasRawIds) value["sourceIds"] else null
    if (hasRawIds) {
        val idsObj = rawIds as? JsonObject
            ?: throw IllegalArgumentException("Invalid project source IDs.")
        val invalidEntry = idsObj.entries.any { (path, id) ->
            val idStr = id.asJsonString()
            !validProjectPath(path) || idStr == null || !isUuid(idStr)
        }
        if (invalidEntry) throw IllegalArgumentException("Invalid project source IDs.")
    }
    val sourceIds = LinkedHashMap<String, String>()
    if (rawIds is JsonObject) {
        for ((path, id) in rawIds) {
            val idStr = id.asJsonString() ?: continue
            sourceIds[path] = idStr
        }
    }
    for (path in files!!) {
        if (!sourceIds.containsKey(path)) {
            sourceIds[path] = legacySourceId(projectId, path)
        }
    }
    if (files.map { sourceIds[it] }.toSet().size != files.size) {
        throw IllegalArgumentException("Each project source needs a unique ID.")
    }
    return ProjectManifest(
        format = "token-foundry/project",
        schemaVersion = if (version == 1) 1 else 2,
        projectId = projectId,
        name = name,
        files = files,
        sourceIds = sourceIds,
        entrypoints = entrypoints,
    )
}

fun readProject(sources: List<Source>): ProjectManifest? {
    val manifests = sources.filter { isProjectFile(it.path) }
    if (manifests.size > 1) throw IllegalArgumentException("Open one project directory at a time.")
    val source = manifests.firstOrNull() ?: return null
    if (!validProjectPath(source.path)) {
        throw IllegalArgumentException("The project manifest must be inside the project directory.")
    }
    val prefix = source.path.dropLast(projectFile.length)
    val project = parseProject(source.text)
    val paths = sources.map { it.path }.toSet()
    if (paths.size != sources.size) {
        throw IllegalArgumentException("The project contains duplicate file paths.")
    }
    for (path in project.files) {
        if ("$prefix$path" !in paths) {
            throw IllegalArgumentException(
                "Project source missing: $path. Restore it or update $projectFile.",
            )
        }
    }
    for (path in paths) {
        if (path != source.path && (!path.startsWith(prefix) || path.drop(prefix.length) !in project.files)) {
            throw IllegalArgumentException("Source not listed in $projectFile: $path.")
        }
    }
    return project
}

fun projectMembers(sources: List<Source>): List<Source> {
    val manifest = sources.find { isProjectFile(it.path) } ?: return sources.toList()
    val prefix = manifest.path.dropLast(projectFile.length)
    val declaration = parseProject(manifest.text)
    val selected = sources.filter { file ->
        file === manifest || (file.path.startsWith(prefix) && file.path.drop(prefix.length) in declaration.files)
    }
    readProject(selected)
    return selected
}

fun projectSources(
    name: String,
    sources: List<Source>,
    root: String = "",
    move: SourcePathMove? = null,
): List<Source> {
    val previous = sources.find { isProjectFile(it.path) }
    val prefix = when {
        previous != null -> previous.path.dropLast(projectFile.length)
        root.isNotEmpty() -> root.removeSuffix("/") + "/"
        else -> ""
    }
    val project = if (previous != null) {
        parseProject(previous.text)
    } else {
        ProjectManifest(
            schemaVersion = 2,
            projectId = randomUuid(),
            name = name,
            files = emptyList(),
            sourceIds = emptyMap(),
        )
    }
    val files = sources.filter { !isProjectFile(it.path) }
    val invalidPaths = files.any {
        !it.path.startsWith(prefix) || !validProjectPath(it.path.drop(prefix.length))
    }
    if (invalidPaths || !uniqueSourcePaths(files.map { it.path })) {
        throw IllegalArgumentException("Project sources need unique relative paths inside the project directory.")
    }
    val ids = LinkedHashMap<String, String>(project.sourceIds)
    if (move != null) {
        val from = move.from.drop(prefix.length)
        val to = move.to.drop(prefix.length)
        val id = ids.remove(from)
        if (id != null) ids[to] = id
    }
    val paths = files.map { it.path.drop(prefix.length) }.sorted()
    val nextSourceIds = LinkedHashMap<String, String>(paths.size)
    for (path in paths) {
        nextSourceIds[path] = ids[path] ?: randomUuid()
    }
    val nextEntrypoints = project.entrypoints?.map { path ->
        if (move != null && "$prefix$path" == move.from) move.to.drop(prefix.length) else path
    }?.filter { it in paths }
    val next = ProjectManifest(
        format = project.format,
        schemaVersion = 2,
        projectId = project.projectId,
        name = name,
        files = paths,
        sourceIds = nextSourceIds,
        entrypoints = nextEntrypoints,
    )
    val unchanged = previous != null &&
        projectManifestToJson(project).toString() == projectManifestToJson(next).toString()
    val text = if (unchanged) {
        previous!!.text
    } else {
        manifestPrettyJson.encodeToString(JsonObject.serializer(), projectManifestToJson(next)) + "\n"
    }
    parseProject(text)
    return files + Source(path = "$prefix$projectFile", text = text)
}

fun projectArchive(name: String, sources: List<Source>): ByteArray {
    val files = projectSources(name, sources)
    readProject(files)
    val totalBytes = files.sumOf { utf8Bytes(it.text).size }
    if (totalBytes > MAXIMUM_PROJECT_BYTES) throw IllegalArgumentException("Project sources exceed 8 MB.")
    val prefix = projectRoot(files)
    val directory = projectDirectory(name) + "/"
    val entries = LinkedHashMap<String, ByteArray>(files.size)
    for (file in files) {
        entries[directory + file.path.drop(prefix.length)] = utf8Bytes(file.text)
    }
    val archive = ZipArchive.zip(entries)
    if (archive.size > MAXIMUM_PROJECT_BYTES) throw IllegalArgumentException("Project archive exceeds 8 MB.")
    return archive
}

fun openProjectArchive(bytes: ByteArray): List<Source> {
    if (bytes.size > MAXIMUM_PROJECT_BYTES) throw IllegalArgumentException("Project archive exceeds 8 MB.")
    val rawEntries = ZipArchive.unzip(bytes)
    var totalSize = 0
    val seen = HashSet<String>()
    val sources = ArrayList<Source>(rawEntries.size)
    for ((path, content) in rawEntries) {
        if (!validProjectPath(path) || !seen.add(path)) {
            throw IllegalArgumentException("Invalid or duplicate project path: $path")
        }
        totalSize += content.size
        if (totalSize > MAXIMUM_PROJECT_BYTES || seen.size > MAXIMUM_PROJECT_FILES) {
            throw IllegalArgumentException("Project exceeds 8 MB or 200 files.")
        }
        sources.add(Source(path = path, text = requireValidUtf8(content)))
    }
    if (readProject(sources) == null) {
        throw IllegalArgumentException("No $projectFile found in this archive.")
    }
    val prefix = projectRoot(sources)
    return sources.map { Source(path = it.path.drop(prefix.length), text = it.text) }
}

private data class ManifestDeclaration(
    val manifest: ProjectManifest,
    val prefix: String,
    val path: String,
)

private fun declaration(files: List<Source>): ManifestDeclaration? {
    val metadata = files.find { isProjectFile(it.path) } ?: return null
    if (metadata.text.trim().isEmpty()) return null
    val project = parseProject(metadata.text)
    val prefix = metadata.path.dropLast(projectFile.length)
    return ManifestDeclaration(manifest = project, prefix = prefix, path = metadata.path)
}

private fun identities(files: List<Source>): LinkedHashMap<String, String> {
    val decl = declaration(files) ?: return LinkedHashMap()
    val result = LinkedHashMap<String, String>()
    for ((path, id) in decl.manifest.sourceIds) {
        val fullPath = "${decl.prefix}$path"
        if (files.any { it.path == fullPath }) {
            result[id] = fullPath
        }
    }
    return result
}

fun sourceIdentities(files: List<Source>): Map<String, String> {
    val result = LinkedHashMap<String, String>()
    for ((id, path) in identities(files)) {
        result[path] = id
    }
    return result
}

fun relocateProjectSources(
    sources: List<Source>,
    moves: List<SourcePathMove>,
    knownIds: Map<String, String> = emptyMap(),
    canonical: Boolean = false,
): List<Source> {
    if (moves.isEmpty()) return sources.toList()
    val project = declaration(sources)
    val mapping = LinkedHashMap<String, String>(moves.size)
    for (move in moves) mapping[move.from] = move.to
    if (mapping.size != moves.size) throw IllegalArgumentException("Move each source only once.")
    val files = sources.filter { !isProjectFile(it.path) }.map { file ->
        val path = mapping[file.path] ?: file.path
        val parsed = parseTokenFile(file.path, file.text)
        if (parsed.parseIssue != null) throw IllegalArgumentException(parsed.parseIssue.message)
        val text = rewriteSourceMoves(parsed, mapping).text
        Source(path = path, text = text)
    }
    if (files.map { it.path.lowercase() }.toSet().size != files.size) {
        throw IllegalArgumentException("A source move would overwrite another file.")
    }
    if (project == null) return files
    val prefix = project.prefix
    fun moved(path: String): String {
        val full = "$prefix$path"
        val dest = moves.find { it.from == full }?.to ?: full
        return dest.drop(prefix.length)
    }

    val nextSourceIds = LinkedHashMap<String, String>()
    for ((path, id) in project.manifest.sourceIds) {
        nextSourceIds[moved(path)] = id
    }
    for (move in moves) {
        val authored = project.manifest.sourceIds[move.from.drop(prefix.length)]
        val id = if (canonical || sources.none { it.path == move.from }) {
            knownIds[move.from] ?: authored
        } else {
            authored ?: knownIds[move.from]
        }
        if (id != null) {
            nextSourceIds[move.to.drop(prefix.length)] = id
        }
    }
    val metadata = ProjectManifest(
        format = project.manifest.format,
        schemaVersion = 2,
        projectId = project.manifest.projectId,
        name = project.manifest.name,
        files = project.manifest.files.map(::moved),
        sourceIds = nextSourceIds,
        entrypoints = project.manifest.entrypoints?.map(::moved),
    )
    val text = manifestPrettyJson.encodeToString(JsonObject.serializer(), projectManifestToJson(metadata)) + "\n"
    return projectSources(project.manifest.name, files + Source(path = project.path, text = text))
}

private fun SourceRenamePrompt.toJson(): JsonObject = JsonObject(
    linkedMapOf(
        "id" to JsonPrimitive(id),
        "from" to JsonPrimitive(from),
        "candidates" to JsonArray(candidates.map(::JsonPrimitive)),
        "separate" to JsonPrimitive(separate),
    ),
)

fun alignProjectSources(
    base: List<Source>,
    draft: List<Source>,
    external: List<Source>,
    choices: List<SourceRenameChoice> = emptyList(),
): AlignedProjectSources {
    val before = declaration(base)
    val local = declaration(draft)
    val remote = declaration(external)
    if (before == null ||
        before.manifest.projectId != local?.manifest?.projectId ||
        (remote != null && remote.manifest.projectId != before.manifest.projectId)
    ) {
        return AlignedProjectSources(base = base, draft = draft, external = external)
    }
    val baselineIds = identities(base)
    val draftIds = identities(draft)
    val externalIds = identities(external)
    val draftOwners = sourceIdentities(draft)
    val beforeIdsSet = before.manifest.sourceIds.values.toSet()
    for (file in base) {
        val id = draftOwners[file.path]
        val previous = baselineIds.entries.find { it.value == file.path }
        if (id != null && !baselineIds.containsKey(id) && (previous == null || id in beforeIdsSet)) {
            if (previous != null) baselineIds.remove(previous.key)
            baselineIds[id] = file.path
        }
    }
    val removed = base.filter { file -> !isProjectFile(file.path) && external.none { it.path == file.path } }
    val added = external.filter { file -> !isProjectFile(file.path) && base.none { it.path == file.path } }
    val digestPayload = listOf(base, draft, external).map { list -> list.sortedBy { it.path } }
    val digest = sha256Hex(
        utf8Bytes(wireJson.encodeToString(ListSerializer(ListSerializer(Source.serializer())), digestPayload)),
    )
    val questions = ArrayList<SourceRenamePrompt>()
    val baseMoves = ArrayList<SourcePathMove>()
    val draftMoves = ArrayList<SourcePathMove>()
    val externalMoves = ArrayList<SourcePathMove>()
    val used = HashSet<String>()

    for ((id, from) in baselineIds) {
        val ours = draftIds[id]
        val theirs = externalIds[id]
        var target: String? = when {
            theirs != null && theirs != from -> theirs
            ours != null && ours != from -> ours
            else -> null
        }
        var candidates: List<String>? = null
        val divergent = ours != null && theirs != null && ours != from && theirs != from && ours != theirs
        if (divergent) {
            candidates = listOf(ours, theirs)
        } else if (theirs == null && removed.any { it.path == from } && added.isNotEmpty()) {
            val original = base.find { it.path == from }
            val exact = added.filter { it.text == original?.text }
            if (exact.size == 1 && removed.count { it.text == original?.text } == 1) {
                target = exact.first().path
            } else {
                candidates = added.map { it.path }
            }
        }
        if (candidates != null) {
            val question = SourceRenamePrompt(
                id = "$from:$digest",
                from = from,
                candidates = candidates,
                separate = !divergent,
            )
            val choice = choices.find { it.id == question.id }
            if (choice == null ||
                (choice.to.isNotEmpty() && choice.to !in candidates) ||
                (choice.to.isEmpty() && divergent)
            ) {
                questions.add(question)
                continue
            }
            target = choice.to.takeIf { it.isNotEmpty() }
        }
        if (target == null) continue
        if (!used.add(target)) throw IllegalArgumentException("Choose a different destination for each moved source.")
        if (from != target) baseMoves.add(SourcePathMove(from, target))
        if (ours != null && ours != target) draftMoves.add(SourcePathMove(ours, target))
        if (theirs != null && theirs != target) {
            externalMoves.add(SourcePathMove(theirs, target))
        } else if (theirs == null && from != target) {
            externalMoves.add(SourcePathMove(from, target))
        }
    }
    if (questions.isNotEmpty()) {
        throw SourceRenamesException(
            "Review source file moves before merging.",
            questions.map { it.toJson() },
        )
    }
    val known = LinkedHashMap<String, String>(baselineIds.size)
    for ((id, path) in baselineIds) known[path] = id
    return AlignedProjectSources(
        base = relocateProjectSources(base, baseMoves, known, canonical = true),
        draft = relocateProjectSources(draft, draftMoves, known),
        external = relocateProjectSources(external, externalMoves, known),
    )
}

fun repositoryChoiceTarget(id: String): RepositoryChoiceTarget? = try {
    val stripped = sha256SuffixRegex.replace(id, "")
    val parsed = parseJsonSafe(stripped) as? JsonArray ?: return null
    if (parsed.size != 3) return null
    val file = parsed[0].asJsonString() ?: return null
    val kind = parsed[1].asJsonString()
    if (kind != "value" && kind != "file") return null
    val partsArr = parsed[2] as? JsonArray ?: return null
    val parts = partsArr.map { it.asJsonString() ?: return null }
    RepositoryChoiceTarget(file = file, kind = kind, parts = parts)
} catch (_: Throwable) {
    null
}

fun repositoryChoiceKey(id: String): String {
    val target = repositoryChoiceTarget(id) ?: return id
    return JsonArray(
        listOf(
            JsonPrimitive(target.file),
            JsonPrimitive(target.kind),
            JsonArray(target.parts.map(::JsonPrimitive)),
        ),
    ).toString()
}

private fun canonicalConflictValue(value: JsonElement?): JsonElement = when (value) {
    null -> JsonArray(listOf(JsonPrimitive(false)))
    is JsonArray -> JsonArray(listOf(JsonPrimitive(true), JsonArray(value.map(::canonicalConflictValue))))
    is JsonObject -> {
        val sorted = LinkedHashMap<String, JsonElement>(value.size)
        for (key in value.keys.sorted()) {
            sorted[key] = canonicalConflictValue(value[key])
        }
        JsonArray(listOf(JsonPrimitive(true), JsonObject(sorted)))
    }
    else -> JsonArray(listOf(JsonPrimitive(true), value))
}

fun conflictRevision(
    before: JsonElement?,
    draft: JsonElement?,
    repository: JsonElement?,
    identity: JsonElement? = null,
): String {
    val items = ArrayList<JsonElement>(4)
    items.add(canonicalConflictValue(before))
    items.add(canonicalConflictValue(draft))
    items.add(canonicalConflictValue(repository))
    if (identity != null) items.add(canonicalConflictValue(identity))
    return sha256Hex(utf8Bytes(JsonArray(items).toString()))
}

private fun RepositoryConflict.toJson(): JsonObject {
    val map = LinkedHashMap<String, JsonElement>()
    map["id"] = JsonPrimitive(id)
    map["file"] = JsonPrimitive(file)
    map["parts"] = JsonArray(parts.map(::JsonPrimitive))
    map["kind"] = JsonPrimitive(kind)
    if (before != null) map["before"] = before
    if (draft != null) map["draft"] = draft
    if (repository != null) map["repository"] = repository
    return JsonObject(map)
}

private data class MergePatch(
    val parts: List<String>,
    val value: JsonElement?,
    val raw: String? = null,
)

private fun diffJsonPatches(
    before: JsonElement?,
    after: JsonElement?,
    sources: List<String> = emptyList(),
): List<MergePatch> {
    val trees = sources.map { text -> text to parseTree(text) }
    fun walk(previous: JsonElement?, next: JsonElement?, parts: List<String>): List<MergePatch> {
        if (sameJson(previous, next)) return emptyList()
        if (previous is JsonObject && next is JsonObject && parts.lastOrNull() != "\$value") {
            val keys = LinkedHashSet<String>(previous.size + next.size)
            keys.addAll(previous.keys)
            keys.addAll(next.keys)
            return keys.flatMap { key -> walk(previous[key], next[key], parts + key) }
        }
        for ((text, tree) in trees) {
            val node = findNodeAtLocation(tree, parts) ?: continue
            val raw = text.substring(node.offset, node.offset + node.length)
            val parsedRaw = runCatching { parseJsonSafe(raw) }.getOrNull()
            if (parsedRaw != null && sameJson(parsedRaw, next)) {
                return listOf(MergePatch(parts = parts, value = next, raw = raw))
            }
        }
        return listOf(MergePatch(parts = parts, value = next))
    }
    return walk(before, after, emptyList())
}

private fun applyMergePatches(text: String, patches: List<MergePatch>): String {
    var result = text
    for (patch in patches) {
        val tree = parseTree(result)
        val node = findNodeAtLocation(tree, patch.parts)
        if (node != null && patch.raw != null) {
            result = result.substring(0, node.offset) + patch.raw + result.substring(node.offset + node.length)
            continue
        }
        val modifyValue = patch.value?.let { ModifyValue.Set(it) } ?: ModifyValue.Remove
        val updated = applyEdits(result, modify(result, patch.parts, modifyValue, formatOptions(result)))
        val nextTree = parseTree(updated)
        val created = findNodeAtLocation(nextTree, patch.parts)
        result = if (created != null && patch.raw != null) {
            updated.substring(0, created.offset) + patch.raw + updated.substring(created.offset + created.length)
        } else {
            updated
        }
    }
    return result
}

fun parseRepositoryChoices(element: JsonElement?): List<RepositoryChoice> {
    val array = element as? JsonArray ?: return emptyList()
    return array.map { item ->
        val obj = item as? JsonObject ?: throw IllegalArgumentException("Invalid conflict choice.")
        val id = obj["id"].asJsonString() ?: throw IllegalArgumentException("Invalid conflict choice.")
        val keep = obj["keep"].asJsonString() ?: throw IllegalArgumentException("Invalid conflict choice.")
        RepositoryChoice(id = id, keep = keep, value = obj["value"])
    }
}

fun parseSourceRenameChoices(element: JsonElement?): List<SourceRenameChoice> {
    val array = element as? JsonArray ?: return emptyList()
    return array.map { item ->
        val obj = item as? JsonObject ?: throw IllegalArgumentException("Invalid source rename choice.")
        val id = obj["id"].asJsonString() ?: throw IllegalArgumentException("Invalid source rename choice.")
        val to = obj["to"].asJsonString() ?: throw IllegalArgumentException("Invalid source rename choice.")
        SourceRenameChoice(id = id, to = to)
    }
}

fun mergeRepositorySources(
    baseline: List<Source>,
    draftFiles: List<Source>,
    repositoryFiles: List<Source>,
    choices: List<RepositoryChoice> = emptyList(),
    renames: List<SourceRenameChoice> = emptyList(),
): List<Source> {
    fun projectIdentity(files: List<Source>): String? {
        val manifest = files.find { isProjectFile(it.path) } ?: return null
        return try {
            parseProject(manifest.text).projectId
        } catch (_: Throwable) {
            null
        }
    }

    val localProject = projectIdentity(draftFiles)
    val remoteProject = projectIdentity(repositoryFiles)
    if (projectIdentity(baseline) == localProject &&
        localProject != null &&
        remoteProject != null &&
        localProject != remoteProject
    ) {
        throw IllegalArgumentException(
            "This location now contains another project. Save your draft to a project file, " +
                "then open the changed location separately.",
        )
    }
    val aligned = alignProjectSources(baseline, draftFiles, repositoryFiles, renames)
    val base = aligned.base.associate { it.path to it.text }
    val local = aligned.draft.associate { it.path to it.text }
    val remote = aligned.external.associate { it.path to it.text }
    val baseIds = sourceIdentities(aligned.base)
    val localIds = sourceIdentities(aligned.draft)
    val remoteIds = sourceIdentities(aligned.external)
    val chosenIds = LinkedHashMap<String, String>()
    val identityConflicts = localIds.keys.filter { path ->
        base.containsKey(path) &&
            remoteIds.containsKey(path) &&
            localIds[path] != remoteIds[path] &&
            (localIds[path] != baseIds[path] || local[path] != base[path]) &&
            (remoteIds[path] != baseIds[path] || remote[path] != base[path])
    }.toSet()
    val selected = LinkedHashMap<String, RepositoryChoice>(choices.size)
    for (choice in choices) selected[choice.id] = choice
    if (selected.size != choices.size) {
        throw IllegalArgumentException("Choose each repository conflict only once.")
    }
    val conflicts = ArrayList<RepositoryConflict>()
    var unresolved = false

    fun choose(
        file: String,
        parts: List<String>,
        kind: String,
        before: JsonElement?,
        draft: JsonElement?,
        repository: JsonElement?,
        sourceIdentity: JsonElement? = null,
    ): JsonElement? {
        val id = JsonArray(
            listOf(
                JsonPrimitive(file),
                JsonPrimitive(kind),
                JsonArray(parts.map(::JsonPrimitive)),
            ),
        ).toString() + ":" + conflictRevision(before, draft, repository, sourceIdentity)
        conflicts.add(
            RepositoryConflict(
                id = id,
                file = file,
                parts = parts,
                kind = kind,
                before = before,
                draft = draft,
                repository = repository,
            ),
        )
        val choice = selected[id]
        if (choice == null) {
            unresolved = true
            return repository
        }
        if (sourceIdentity != null) {
            val owner = if (choice.keep == "repository") remoteIds[file] else localIds[file]
            if (owner != null) chosenIds[file] = owner
        }
        return when (choice.keep) {
            "draft" -> draft
            "repository" -> repository
            else -> choice.value ?: throw IllegalArgumentException("Enter a custom definition for $file.")
        }
    }

    fun merge(
        file: String,
        parts: List<String>,
        before: JsonElement?,
        draft: JsonElement?,
        repository: JsonElement?,
    ): JsonElement? {
        if (isProjectFile(file) && parts.size == 1 && parts[0] == "files") return repository
        if (isProjectFile(file) &&
            parts.size == 2 &&
            parts[0] == "sourceIds" &&
            (file.dropLast(projectFile.length) + parts[1]) in identityConflicts
        ) {
            return repository
        }
        if (sameJson(draft, before)) return repository
        if (sameJson(repository, before) || sameJson(draft, repository)) return draft
        if ((before is JsonObject || before == null) &&
            draft is JsonObject &&
            repository is JsonObject &&
            parts.lastOrNull() != "\$value"
        ) {
            val semanticKeys = listOf("\$type", "\$extends", "\$ref")
            if (semanticKeys.any { key -> !sameJson(draft[key], repository[key]) }) {
                return choose(file, parts, "value", before, draft, repository)
            }
            val keys = LinkedHashSet<String>()
            if (before is JsonObject) keys.addAll(before.keys)
            keys.addAll(repository.keys)
            keys.addAll(draft.keys)
            val result = LinkedHashMap<String, JsonElement>()
            for (key in keys) {
                val value = merge(
                    file,
                    parts + key,
                    (before as? JsonObject)?.get(key),
                    draft[key],
                    repository[key],
                )
                if (value != null) result[key] = value
            }
            return JsonObject(result)
        }
        return choose(file, parts, "value", before, draft, repository)
    }

    val allPaths = LinkedHashSet<String>()
    allPaths.addAll(remote.keys)
    allPaths.addAll(local.keys)
    allPaths.addAll(base.keys)
    val files = ArrayList<Source>()
    for (path in allPaths) {
        val before = base[path]
        val ours = local[path]
        val theirs = remote[path]
        var text: String? = null
        if (ours != null && theirs != null && path in identityConflicts) {
            val identityArr = JsonArray(
                listOf(
                    baseIds[path]?.let(::JsonPrimitive) ?: JsonNull,
                    localIds[path]?.let(::JsonPrimitive) ?: JsonNull,
                    remoteIds[path]?.let(::JsonPrimitive) ?: JsonNull,
                ),
            )
            val selectedText = choose(
                path,
                emptyList(),
                "file",
                before?.let(::JsonPrimitive),
                JsonPrimitive(ours),
                JsonPrimitive(theirs),
                identityArr,
            )
            text = selectedText.asJsonString()
                ?: throw IllegalArgumentException("Enter source text for $path.")
        } else if (ours == before) {
            text = theirs
        } else if (theirs == before || ours == theirs) {
            text = ours
        } else if (before == null && ours != null && theirs != null) {
            val pOurs = parseTokenFile(path, ours)
            val pTheirs = parseTokenFile(path, theirs)
            if (pOurs.parseIssue == null && pTheirs.parseIssue == null) {
                if (sameJson(pOurs.tree, pTheirs.tree)) {
                    text = theirs
                    remoteIds[path]?.let { chosenIds[path] = it }
                } else {
                    val merged = merge(path, emptyList(), null, pOurs.tree, pTheirs.tree)
                    text = applyMergePatches(theirs, diffJsonPatches(pTheirs.tree, merged, listOf(ours, theirs)))
                    remoteIds[path]?.let { chosenIds[path] = it }
                }
            }
            if (text == null) {
                val value = choose(
                    path,
                    emptyList(),
                    "file",
                    null,
                    JsonPrimitive(ours),
                    JsonPrimitive(theirs),
                )
                text = value.asJsonString() ?: throw IllegalArgumentException("Enter source text for $path.")
            }
        } else if (before != null && ours != null && theirs != null) {
            val pBefore = parseTokenFile(path, before)
            val pOurs = parseTokenFile(path, ours)
            val pTheirs = parseTokenFile(path, theirs)
            if (pBefore.parseIssue == null && pOurs.parseIssue == null && pTheirs.parseIssue == null) {
                val localExact = applyMergePatches(
                    before,
                    diffJsonPatches(pBefore.tree, pOurs.tree, listOf(ours)),
                ) == ours
                val remoteExact = applyMergePatches(
                    before,
                    diffJsonPatches(pBefore.tree, pTheirs.tree, listOf(theirs)),
                ) == theirs
                if (isProjectFile(path) || localExact || remoteExact) {
                    val merged = merge(path, emptyList(), pBefore.tree, pOurs.tree, pTheirs.tree)
                    val anchor = if (remoteExact) ours else theirs
                    val anchorTree = if (remoteExact) pOurs.tree else pTheirs.tree
                    text = applyMergePatches(anchor, diffJsonPatches(anchorTree, merged, listOf(ours, theirs)))
                }
            }
            if (text == null) {
                val value = choose(
                    path,
                    emptyList(),
                    "file",
                    JsonPrimitive(before),
                    JsonPrimitive(ours),
                    JsonPrimitive(theirs),
                )
                text = value.asJsonString() ?: throw IllegalArgumentException("Enter source text for $path.")
            }
        } else {
            val value = choose(
                path,
                emptyList(),
                "file",
                before?.let(::JsonPrimitive),
                ours?.let(::JsonPrimitive),
                theirs?.let(::JsonPrimitive),
            )
            if (value != null) {
                text = value.asJsonString() ?: throw IllegalArgumentException("Enter source text for $path.")
            }
        }
        if (text != null) files.add(Source(path = path, text = text))
    }

    if (choices.any { choice -> conflicts.none { it.id == choice.id } }) {
        throw RepositoryConflictsException(
            "The conflict values changed. Your input is retained; review the current definitions before applying it.",
            conflicts.map { it.toJson() },
        )
    }
    if (unresolved) {
        val lead = conflicts.firstOrNull()?.file ?: "A source file"
        throw RepositoryConflictsException(
            "$lead changed in the repository. Choose the definitions to keep before saving.",
            conflicts.map { it.toJson() },
        )
    }

    val manifestIndex = files.indexOfFirst { isProjectFile(it.path) }
    if (manifestIndex >= 0) {
        val manifest = files[manifestIndex]
        val declaration = parseProject(manifest.text)
        if (chosenIds.isNotEmpty()) {
            val prefix = manifest.path.dropLast(projectFile.length)
            val nextIds = LinkedHashMap<String, String>(declaration.sourceIds)
            for ((path, id) in chosenIds) nextIds[path.drop(prefix.length)] = id
            val updated = declaration.copy(sourceIds = nextIds)
            val manifestText = manifestPrettyJson.encodeToString(
                JsonObject.serializer(),
                projectManifestToJson(updated),
            ) + "\n"
            val updatedFiles = files.toMutableList()
            updatedFiles[manifestIndex] = Source(path = manifest.path, text = manifestText)
            return projectSources(declaration.name, updatedFiles)
        }
        return projectSources(declaration.name, files)
    }
    return files
}

fun destinationSources(sources: List<Source>, root: String = ""): List<Source> {
    val previous = projectRoot(sources)
    val prefix = if (root.isNotEmpty()) root.removeSuffix("/") + "/" else ""
    return sources.map { file -> Source(path = prefix + file.path.drop(previous.length), text = file.text) }
}

fun attachDestination(
    workspace: Workspace,
    observed: List<Source>,
    root: String = "",
    choices: List<RepositoryChoice> = emptyList(),
): Workspace {
    val desired = destinationSources(workspace.files.map { Source(it.path, it.text) }, root)
    val paths = desired.map { it.path }.toSet()
    val baseline = observed.filter { it.path in paths }
    val merged = mergeRepositorySources(emptyList(), desired, baseline, choices)
    val original = workspace.files.find { isProjectFile(it.path) }
    val manifest = merged.find { isProjectFile(it.path) }
    if (original == null ||
        manifest == null ||
        parseProject(original.text).projectId != parseProject(manifest.text).projectId
    ) {
        throw IllegalArgumentException("Keep this project\u2019s manifest or choose another destination.")
    }
    return openWorkspace(workspace.name, projectSources(workspace.name, merged, root)).copy(baseline = baseline)
}

private val copyFields = listOf("editor", "github", "folderLocation", "repositoryReview")

private fun decodeSourceList(element: JsonElement?): List<Source> {
    val array = element as? JsonArray ?: return emptyList()
    return wireJson.decodeFromJsonElement(ListSerializer(Source.serializer()), array)
}

private fun encodeSourceList(files: List<Source>): JsonElement =
    wireJson.encodeToJsonElement(ListSerializer(Source.serializer()), files)

private fun recordUpdatedKey(record: JsonObject): Double =
    record["updated"]?.asFiniteDouble() ?: 0.0

private fun recordId(record: JsonObject): String =
    (record["id"] as? JsonPrimitive)?.content ?: ""

private fun sortCopyRecords(records: List<JsonObject>): List<JsonObject> =
    records.sortedWith(
        compareByDescending<JsonObject> { recordUpdatedKey(it) }
            .thenBy { recordId(it) },
    )

fun linkedCopies(records: List<JsonObject>, origin: String, project: String): List<JsonObject> =
    sortCopyRecords(
        records.filter { record ->
            val shared = record["shared"] as? JsonObject
            shared != null &&
                shared["origin"].asJsonString() == origin &&
                shared["id"].asJsonString() == project
        },
    )

fun relatedCopies(records: List<JsonObject>, selected: JsonObject): List<JsonObject> {
    val shared = selected["shared"] as? JsonObject
    if (shared != null) {
        return linkedCopies(records, shared["origin"].asJsonString().orEmpty(), shared["id"].asJsonString().orEmpty())
    }
    val selectedCopyGroup = (selected["copyGroup"] as? JsonObject)?.get("id")?.asJsonString()
    val selectedId = recordId(selected)
    return sortCopyRecords(
        records.filter { record ->
            if (record["shared"] != null && record["shared"] != JsonNull) return@filter false
            if (selectedCopyGroup != null) {
                (record["copyGroup"] as? JsonObject)?.get("id")?.asJsonString() == selectedCopyGroup
            } else {
                recordId(record) == selectedId
            }
        },
    )
}

private fun sameCopyFiles(left: List<Source>, right: List<Source>): Boolean =
    left.size == right.size && left.all { file -> right.any { it.path == file.path && it.text == file.text } }

private fun copyFieldIdentity(
    record: JsonObject,
    field: String,
    folders: Map<String, String>,
): JsonElement? {
    if (field == "github") {
        val github = record["github"] as? JsonObject ?: return null
        val map = LinkedHashMap<String, JsonElement>()
        github["repository"]?.let { map["repository"] = it }
        github["root"]?.let { map["root"] = it }
        github["branch"]?.let { map["branch"] = it }
        github["pullRequest"]?.let { map["pullRequest"] = it }
        return JsonObject(map)
    }
    if (field == "folderLocation") {
        val folderLocation = record["folderLocation"] as? JsonObject ?: return null
        val map = LinkedHashMap<String, JsonElement>()
        val folderName = folders[recordId(record)] ?: folderLocation["name"].asJsonString()
        if (folderName != null) map["folder"] = JsonPrimitive(folderName)
        folderLocation["write"]?.let { map["write"] = it }
        folderLocation["choices"]?.let { map["choices"] = it }
        folderLocation["renames"]?.let { map["renames"] = it }
        return JsonObject(map)
    }
    return record[field]
}

fun reconcileProjectCopies(
    input: List<JsonObject>,
    options: JsonObject? = null,
    folders: Map<String, String> = emptyMap(),
): JsonObject {
    val copies = sortCopyRecords(input)
    val latest = copies.firstOrNull()
        ?: throw IllegalArgumentException("This browser copy is unavailable. Reopen Projects.")
    if (relatedCopies(copies, latest).size != copies.size) {
        throw IllegalArgumentException("These browser copies belong to different projects.")
    }
    val selectedFields = options?.get("fields") as? JsonObject
    val selectedSources = options?.get("sources") as? JsonObject
    val selectedRenames = options?.get("renames") as? JsonObject
    val fields = ArrayList<JsonObject>()
    val owners = LinkedHashMap<String, JsonObject>()
    for (field in copyFields) {
        val withField = copies.filter { copy -> copy[field] != null && copy[field] != JsonNull }
        val candidates = ArrayList<JsonObject>()
        for (copy in withField) {
            val idValue = copyFieldIdentity(copy, field, folders)
            if (candidates.none { other -> sameSourceValue(idValue, copyFieldIdentity(other, field, folders)) }) {
                candidates.add(copy)
            }
        }
        val selected = selectedFields?.get(field)?.asJsonString()
        if (selected != null && candidates.none { recordId(it) == selected }) {
            throw IllegalArgumentException("The browser copies changed. Review the current copies again.")
        }
        if (candidates.size > 1) {
            fields.add(
                JsonObject(
                    linkedMapOf(
                        "field" to JsonPrimitive(field),
                        "copies" to JsonArray(candidates),
                    ),
                ),
            )
        }
        val owner = candidates.find { recordId(it) == selected } ?: candidates.firstOrNull()
        if (owner != null) owners[field] = owner
    }

    val primary = owners["folderLocation"] ?: owners["github"] ?: latest
    val baselineOwner = owners["github"] ?: owners["folderLocation"] ?: latest
    var workFiles = decodeSourceList(latest["files"])
    val maxFigmaDocs = copies.maxOfOrNull { copy ->
        (copy["figmaDocuments"] as? JsonPrimitive)?.intOrNull ?: 0
    }?.coerceAtLeast(0) ?: 0

    fun buildRecord(currentFiles: List<Source>): JsonObject {
        val map = LinkedHashMap<String, JsonElement>(primary)
        map["name"] = latest["name"] ?: JsonPrimitive("")
        map["files"] = encodeSourceList(currentFiles)
        baselineOwner["baseline"]?.let { map["baseline"] = it }
        latest["copyGroup"]?.takeUnless { it == JsonNull }?.let { map["copyGroup"] = it }
        map["folder"] = JsonPrimitive(
            owners.containsKey("folderLocation") || copies.any { it["folder"].asExactBoolean() == true },
        )
        latest["shared"]?.takeUnless { it == JsonNull }?.let { map["shared"] = it }
        map["figmaDocuments"] = JsonPrimitive(maxFigmaDocs)
        owners["editor"]?.get("editor")?.takeUnless { it == JsonNull }?.let { map["editor"] = it }
            ?: map.remove("editor")
        owners["github"]?.get("github")?.takeUnless { it == JsonNull }?.let { map["github"] = it }
            ?: map.remove("github")
        owners["folderLocation"]?.get("folderLocation")?.takeUnless { it == JsonNull }?.let {
            map["folderLocation"] = it
        } ?: map.remove("folderLocation")
        owners["repositoryReview"]?.get("repositoryReview")?.takeUnless { it == JsonNull }?.let {
            map["repositoryReview"] = it
        } ?: map.remove("repositoryReview")
        return JsonObject(map)
    }

    val fieldsArray = JsonArray(fields)
    for (copy in copies.drop(1)) {
        val copyFiles = decodeSourceList(copy["files"])
        if (sameCopyFiles(copyFiles, workFiles)) continue
        val copyBaseline = decodeSourceList(
            (copy["shared"] as? JsonObject)?.get("accepted")?.let { (it as? JsonObject)?.get("files") }
                ?: (copy["copyGroup"] as? JsonObject)?.get("baseline")
                ?: copy["baseline"],
        )
        val copyId = recordId(copy)
        val copyChoices = parseRepositoryChoices(selectedSources?.get(copyId))
        val copyRenames = parseSourceRenameChoices(selectedRenames?.get(copyId))
        try {
            workFiles = mergeRepositorySources(copyBaseline, copyFiles, workFiles, copyChoices, copyRenames)
        } catch (failure: SourceRenamesException) {
            return JsonObject(
                linkedMapOf(
                    "record" to buildRecord(workFiles),
                    "fields" to fieldsArray,
                    "moves" to JsonObject(
                        linkedMapOf(
                            "copy" to copy,
                            "questions" to JsonArray(failure.renames),
                        ),
                    ),
                ),
            )
        } catch (failure: RepositoryConflictsException) {
            return JsonObject(
                linkedMapOf(
                    "record" to buildRecord(workFiles),
                    "fields" to fieldsArray,
                    "conflict" to JsonObject(
                        linkedMapOf(
                            "copy" to copy,
                            "conflicts" to JsonArray(failure.conflicts),
                        ),
                    ),
                ),
            )
        }
    }

    return JsonObject(
        linkedMapOf(
            "record" to buildRecord(workFiles),
            "fields" to fieldsArray,
        ),
    )
}

fun combineCopiesPlan(
    input: List<JsonObject>,
    options: JsonObject? = null,
    folders: Map<String, String> = emptyMap(),
): JsonObject {
    val plan = reconcileProjectCopies(input, options, folders)
    val recordEditor = (plan["record"] as? JsonObject)?.get("editor")
    val ownerId = input.find { record -> sameSourceValue(record["editor"], recordEditor) }?.let(::recordId)
    val map = LinkedHashMap<String, JsonElement>(plan)
    if (ownerId != null && ownerId.isNotEmpty()) {
        map["editorOwner"] = JsonPrimitive(ownerId)
    }
    return JsonObject(map)
}

private fun overlayImportedValue(current: JsonElement?, incoming: JsonElement): JsonElement {
    if (current !is JsonObject || incoming !is JsonObject) return incoming
    val result = LinkedHashMap<String, JsonElement>(current)
    for ((key, value) in incoming) {
        result[key] = if (key == "\$value") value else overlayImportedValue(current[key], value)
    }
    return JsonObject(result)
}

fun mergeTokenImport(
    current: Source,
    incoming: String,
    choices: List<RepositoryChoice> = emptyList(),
): String {
    val beforeFile = parseTokenFile(current.path, current.text)
    if (beforeFile.parseIssue != null) throw IllegalArgumentException(beforeFile.parseIssue.message)
    val importedFile = parseTokenFile(current.path, incoming)
    if (importedFile.parseIssue != null) throw IllegalArgumentException(importedFile.parseIssue.message)
    val conflicts = ArrayList<RepositoryConflict>()
    val selected = LinkedHashMap<String, RepositoryChoice>(choices.size)
    for (choice in choices) selected[choice.id] = choice
    var unresolved = false
    var text = current.text

    fun write(parts: List<String>, previous: JsonElement?, next: JsonElement?) {
        if (sameJson(previous, next)) return
        if (previous is JsonObject && next is JsonObject && parts.lastOrNull() != "\$value") {
            val keys = LinkedHashSet<String>(previous.size + next.size)
            keys.addAll(previous.keys)
            keys.addAll(next.keys)
            for (key in keys) write(parts + key, previous[key], next[key])
            return
        }
        val modifyValue = next?.let { ModifyValue.Set(it) } ?: ModifyValue.Remove
        text = applyEdits(text, modify(text, parts, modifyValue, formatOptions(text)))
        val rawTree = parseTree(incoming)
        val writtenTree = parseTree(text)
        val rawNode = findNodeAtLocation(rawTree, parts)
        val written = findNodeAtLocation(writtenTree, parts)
        if (rawNode != null && written != null) {
            val rawSlice = incoming.substring(rawNode.offset, rawNode.offset + rawNode.length)
            val parsedRaw = runCatching { parseJsonSafe(rawSlice) }.getOrNull()
            if (parsedRaw != null && sameJson(parsedRaw, next)) {
                text = text.substring(0, written.offset) + rawSlice + text.substring(written.offset + written.length)
            }
        }
    }

    fun visit(previous: JsonElement?, next: JsonElement, parts: List<String>) {
        var candidate = overlayImportedValue(previous, next)
        if (sameJson(previous, candidate)) return
        val token = parts.none { it.startsWith('$') && it != "\$root" } && (
            (previous is JsonObject && (previous.containsKey("\$value") || previous.containsKey("\$ref"))) ||
                (next is JsonObject && (next.containsKey("\$value") || next.containsKey("\$ref")))
            )
        if (token && candidate is JsonObject && next is JsonObject) {
            val updated = LinkedHashMap<String, JsonElement>(candidate)
            if (next.containsKey("\$value") && !next.containsKey("\$ref")) updated.remove("\$ref")
            if (next.containsKey("\$ref") && !next.containsKey("\$value")) updated.remove("\$value")
            candidate = JsonObject(updated)
        }
        if (previous is JsonObject && next is JsonObject && !token) {
            for ((key, value) in next) {
                visit(previous[key], value, parts + key)
            }
            return
        }
        if (previous == null) {
            write(parts, previous, candidate)
            return
        }
        val id = JsonArray(
            listOf(
                JsonPrimitive(current.path),
                JsonPrimitive("value"),
                JsonArray(parts.map(::JsonPrimitive)),
            ),
        ).toString() + ":" + conflictRevision(null, previous, candidate)
        conflicts.add(
            RepositoryConflict(
                id = id,
                file = current.path,
                parts = parts,
                kind = "value",
                before = null,
                draft = previous,
                repository = candidate,
            ),
        )
        val choice = selected[id]
        if (choice == null) {
            unresolved = true
            return
        }
        if (choice.keep == "custom" && choice.value == null) {
            throw IllegalArgumentException("Enter an imported definition.")
        }
        val replacement = when (choice.keep) {
            "draft" -> previous
            "repository" -> candidate
            else -> choice.value
        }
        write(parts, previous, replacement)
    }

    visit(beforeFile.tree, importedFile.tree, emptyList())
    if (choices.any { choice -> conflicts.none { it.id == choice.id } }) {
        throw RepositoryConflictsException(
            "The conflict values changed. Your input is retained; review the current definitions before applying it.",
            conflicts.map { it.toJson() },
        )
    }
    if (unresolved) {
        val lead = conflicts.firstOrNull()?.file ?: "A source file"
        throw RepositoryConflictsException(
            "$lead changed in the repository. Choose the definitions to keep before saving.",
            conflicts.map { it.toJson() },
        )
    }
    return text
}

fun isTokenProposal(value: JsonElement?): Boolean {
    val obj = value as? JsonObject ?: return false
    if (obj["schemaVersion"].exactInt() != 1) return false
    val sourceRevision = obj["sourceRevision"].asJsonString() ?: return false
    if (!isHex64(sourceRevision)) return false

    val hasIntentId = obj.containsKey("intentId")
    val hasIntentSeq = obj.containsKey("intentSequence")
    if (hasIntentId != hasIntentSeq) return false
    if (hasIntentId) {
        val intentId = obj["intentId"].asJsonString() ?: return false
        if (!isHex64(intentId) || !obj["intentSequence"].isSafePositiveInt()) return false
    }
    if (obj.containsKey("submissionId")) {
        val submissionId = obj["submissionId"].asJsonString() ?: return false
        if (!isHex64(submissionId) ||
            obj["acknowledgedReceipt"].asJsonString() == null ||
            obj["workspaceId"].asJsonString() == null
        ) {
            return false
        }
    }
    if (obj.containsKey("acknowledgedReceipt") && obj["acknowledgedReceipt"].asJsonString() == null) {
        return false
    }
    val changes = obj["changes"] as? JsonArray ?: return false
    return changes.all { raw ->
        val row = raw as? JsonObject ?: return@all false
        if (row["path"].asJsonString() == null || !row.containsKey("before") || !row.containsKey("after")) {
            return@all false
        }
        if (!row.containsKey("source")) return@all true
        val source = row["source"] as? JsonObject ?: return@all false
        val file = source["file"].asJsonString() ?: return@all false
        if (!validProjectPath(file)) return@all false
        if (source.containsKey("id") && source["id"].asJsonString() == null) return@all false
        val before = row["before"]
        val after = row["after"]
        (before == JsonNull || before.asJsonString() != null) &&
            (after == JsonNull || after.asJsonString() != null)
    }
}

fun hasSourceChanges(proposal: JsonObject): Boolean {
    val changes = proposal["changes"] as? JsonArray ?: return false
    return changes.any { (it as? JsonObject)?.containsKey("source") == true }
}

fun sourceChangeFiles(baseline: List<Source>, proposal: JsonObject): List<Source> {
    val changes = proposal["changes"] as? JsonArray
    if (!isTokenProposal(proposal) || changes == null || changes.isEmpty() ||
        changes.any { (it as? JsonObject)?.containsKey("source") != true }
    ) {
        throw IllegalArgumentException(
            "Source edits need one matching source baseline. Value and source edits cannot be mixed.",
        )
    }
    val paths = HashSet<String>()
    val files = LinkedHashMap<String, String>(baseline.size)
    for (file in baseline) files[file.path] = file.text
    val identities = sourceIdentities(baseline)
    val prefix = projectRoot(baseline)
    for (raw in changes) {
        val change = raw as? JsonObject ?: throw IllegalArgumentException(
            "The source identity or baseline changed. Review this definition again.",
        )
        val source = change["source"] as? JsonObject
        val sourceFile = source?.get("file")?.asJsonString()
        val sourceId = source?.get("id")?.asJsonString()
        val before = if (change["before"] == JsonNull) null else change["before"]?.asJsonString()
        val after = change["after"]
        if (source == null ||
            sourceFile == null ||
            !validProjectPath(sourceFile) ||
            !sourceFile.startsWith(prefix) ||
            !paths.add(sourceFile) ||
            sourceId != identities[sourceFile] ||
            files[sourceFile] != before
        ) {
            throw IllegalArgumentException("The source identity or baseline changed. Review this definition again.")
        }
        if (after == JsonNull) {
            if (isProjectFile(sourceFile)) {
                throw IllegalArgumentException("The project manifest cannot be removed.")
            }
            files.remove(sourceFile)
        } else {
            val afterText = after.asJsonString()
                ?: throw IllegalArgumentException("Source edits must preserve authored source text.")
            files[sourceFile] = afterText
        }
    }
    val sources = files.map { (path, text) -> Source(path, text) }
    val previousProject = readProject(baseline)
    val nextProject = readProject(sources)
    if (previousProject?.projectId != nextProject?.projectId) {
        throw IllegalArgumentException("Source edits cannot replace the project identity.")
    }
    return sources
}

private data class PatchMetadata(
    val isBinary: Boolean = false,
    val oldMode: String? = null,
    val newMode: String? = null,
    val isRename: Boolean = false,
    val isCopy: Boolean = false,
)

private fun extractPatchMetadata(text: String, expectedCount: Int): List<PatchMetadata> {
    val lines = text.split('\n')
    val list = ArrayList<PatchMetadata>(expectedCount)
    var index = 0
    while (index < lines.size) {
        val line = lines[index]
        val startsPatch = line.startsWith("diff --git ") ||
            line.startsWith("Index: ") ||
            line.startsWith("--- ") ||
            line.startsWith("@@ ")
        if (!startsPatch) {
            index++
            continue
        }
        var isBinary = false
        var oldMode: String? = null
        var newMode: String? = null
        var isRename = false
        var isCopy = false
        var sawGitHeader = false
        if (line.startsWith("diff --git ")) {
            sawGitHeader = true
            index++
        }
        while (index < lines.size) {
            val current = lines[index]
            if (sawGitHeader && (current.startsWith("diff --git ") || current.startsWith("Index: "))) break
            if (current == "GIT binary patch" || current.startsWith("Binary files ")) isBinary = true
            if (current.startsWith("old mode ")) oldMode = current.removePrefix("old mode ").trim()
            if (current.startsWith("new mode ")) newMode = current.removePrefix("new mode ").trim()
            if (current.startsWith("new file mode ")) newMode = current.removePrefix("new file mode ").trim()
            if (current.startsWith("deleted file mode ")) oldMode = current.removePrefix("deleted file mode ").trim()
            if (current.startsWith("rename from ") || current.startsWith("rename to ")) isRename = true
            if (current.startsWith("copy from ") || current.startsWith("copy to ")) isCopy = true
            if (current.startsWith("--- ") || current.startsWith("@@ ")) break
            index++
        }
        while (index < lines.size) {
            val current = lines[index]
            if (current.startsWith("diff --git ") || current.startsWith("Index: ")) break
            if (current.startsWith("--- ") && index > 0 && !lines[index - 1].startsWith("===") &&
                !lines[index - 1].startsWith("Index:") && !lines[index - 1].startsWith("diff ")
            ) {
                break
            }
            index++
            if (current.startsWith("@@ ")) {
                while (index < lines.size) {
                    val hunkLine = lines[index]
                    if (hunkLine.isEmpty() ||
                        hunkLine.startsWith('+') ||
                        hunkLine.startsWith('-') ||
                        hunkLine.startsWith(' ') ||
                        hunkLine.startsWith('\\')
                    ) {
                        index++
                    } else {
                        break
                    }
                }
            }
        }
        list.add(
            PatchMetadata(
                isBinary = isBinary,
                oldMode = oldMode,
                newMode = newMode,
                isRename = isRename,
                isCopy = isCopy,
            ),
        )
    }
    while (list.size < expectedCount) list.add(PatchMetadata())
    return list
}

private fun patchPath(name: String?): String? {
    if (name == "/dev/null") return null
    val stripped = when {
        name == null -> null
        name.startsWith("a/") -> name.drop(2)
        name.startsWith("b/") -> name.drop(2)
        else -> name
    }
    if (stripped.isNullOrEmpty() || !validProjectPath(stripped)) {
        throw IllegalArgumentException("The patch contains an invalid source path.")
    }
    return stripped
}

fun preparePatchSources(
    workspace: Workspace,
    text: String,
    choices: List<RepositoryChoice> = emptyList(),
): List<Source> {
    if (utf8Bytes(text).size > MAXIMUM_PROJECT_PAYLOAD_BYTES) {
        throw IllegalArgumentException("The patch exceeds the project size limit.")
    }
    val patches = parsePatch(text)
    if (patches.isEmpty()) throw IllegalArgumentException("Choose a unified .patch file with source changes.")
    val metadata = extractPatchMetadata(text, patches.size)
    val before = LinkedHashMap<String, String>(workspace.files.size)
    for (file in workspace.files) before[file.path] = file.text
    val remote = LinkedHashMap<String, String>(before)
    val touched = HashSet<String>()
    val moves = ArrayList<SourcePathMove>()
    val baselineFiles = workspace.files.map { Source(it.path, it.text) }
    val prefix = projectRoot(baselineFiles)

    for ((index, patch) in patches.withIndex()) {
        val meta = metadata[index]
        if (meta.isBinary ||
            (meta.oldMode != null && meta.oldMode != "100644") ||
            (meta.newMode != null && meta.newMode != "100644")
        ) {
            throw IllegalArgumentException("Only ordinary text source patches can be imported.")
        }
        val from = patchPath(patch.oldFileName)
        val to = patchPath(patch.newFileName)
        if ((from == null && to == null) ||
            (patch.hunks.isEmpty() && !meta.isRename && !meta.isCopy && from == to)
        ) {
            throw IllegalArgumentException("The patch has no source changes.")
        }
        for (path in listOfNotNull(from, to).distinct()) {
            if (!path.startsWith(prefix) || !touched.add(path)) {
                throw IllegalArgumentException(
                    "The patch repeats a source or targets a path outside this project: $path",
                )
            }
        }
        if (from != null && isProjectFile(from) && from != to) {
            throw IllegalArgumentException("The project manifest cannot be removed or moved by a patch.")
        }
        val known = if (from != null) workspace.baseline.find { it.path == from }?.text else ""
        val current = if (from != null) before[from] else ""
        var base = known
        var after = if (base == null) null else applyPatch(base, patch, fuzzFactor = 0, autoConvertLineEndings = false)
        if (after == null) {
            base = current
            after = if (base == null) null else applyPatch(base, patch, fuzzFactor = 0, autoConvertLineEndings = false)
        }
        if (after == null || base == null) {
            val targetName = from ?: to
            throw IllegalArgumentException(
                "The patch does not match $targetName. Open its matching source version before importing.",
            )
        }
        if (from != null) {
            before[from] = base
            if (!meta.isCopy || from == to) remote.remove(from)
        } else if (to != null) {
            before.remove(to)
        }
        if (from != null && to != null && from != to) before.remove(to)
        if (to != null) {
            remote[to] = after
        } else if (after.isNotEmpty()) {
            throw IllegalArgumentException("The deletion patch does not remove the complete source file.")
        }
        if (from != null && to != null && from != to && !meta.isCopy) {
            moves.add(SourcePathMove(from, to))
        }
    }

    var incoming = remote.map { (path, value) -> Source(path, value) }
    val touchedManifest = touched.any(::isProjectFile)
    if (touchedManifest) readProject(incoming)
    if (!touchedManifest) {
        val rootDir = prefix.removeSuffix("/")
        for (move in moves) {
            incoming = projectSources(workspace.name, incoming, rootDir, move)
        }
    }
    return mergeRepositorySources(
        baseline = before.map { (path, value) -> Source(path, value) },
        draftFiles = baselineFiles,
        repositoryFiles = incoming,
        choices = choices,
    )
}

private data class ParsedValueChange(
    val path: String,
    val before: JsonElement,
    val after: JsonElement,
)

private fun parseValueChanges(text: String): List<ParsedValueChange> {
    val document = try {
        parseJsonSafe(text)
    } catch (_: Throwable) {
        throw IllegalArgumentException("Invalid JSON. Choose a .json file with token value changes.")
    }
    val rawChanges = (document as? JsonObject)?.get("changes") as? JsonArray
    if (document !is JsonObject ||
        document["schemaVersion"].exactInt() != 1 ||
        rawChanges == null ||
        rawChanges.isEmpty()
    ) {
        throw IllegalArgumentException(
            "No token value changes found. Choose JSON with old and new values, " +
                "or use Add tokens to import DTCG sources.",
        )
    }
    val paths = HashSet<String>()
    return rawChanges.mapIndexed { index, raw ->
        val obj = raw as? JsonObject
        val path = obj?.get("path")?.asJsonString()
        val before = obj?.get("before")
        val after = obj?.get("after")
        if (path == null || path.isEmpty() || !paths.add(path) || before == null || after == null) {
            throw IllegalArgumentException(
                "Invalid change at entry ${index + 1}. List each token once with its old and new values.",
            )
        }
        ParsedValueChange(path = path, before = before, after = after)
    }
}

fun resolveJsonChanges(
    workspace: Workspace,
    text: String,
    choices: List<RepositoryChoice> = emptyList(),
): ChangeFileResolution {
    val document = runCatching { parseJsonSafe(text) }.getOrNull()
    if (document is JsonObject && isTokenProposal(document) && hasSourceChanges(document)) {
        val before = LinkedHashMap<String, String>(workspace.files.size)
        for (file in workspace.files) before[file.path] = file.text
        val rawChanges = document["changes"] as JsonArray
        for (raw in rawChanges) {
            val change = raw as JsonObject
            val source = change["source"] as? JsonObject
            val sourceFile = source?.get("file")?.asJsonString()
            val beforeVal = change["before"]
            val beforeStr = beforeVal?.asJsonString()
            if (source == null || sourceFile == null || (beforeVal != JsonNull && beforeStr == null)) {
                throw IllegalArgumentException("Source and value edits cannot be mixed.")
            }
            if (beforeVal == JsonNull) {
                before.remove(sourceFile)
            } else {
                before[sourceFile] = beforeStr!!
            }
        }
        val baseline = before.map { (path, value) -> Source(path, value) }
        val incoming = sourceChangeFiles(baseline, document)
        val merged = mergeRepositorySources(
            baseline = baseline,
            draftFiles = workspace.files.map { Source(it.path, it.text) },
            repositoryFiles = incoming,
            choices = choices,
        )
        return ChangeFileResolution.Sources(merged)
    }

    val changes = parseValueChanges(text)
    val conflicts = ArrayList<RepositoryConflict>()
    val selected = LinkedHashMap<String, RepositoryChoice>(choices.size)
    for (choice in choices) selected[choice.id] = choice
    var unresolved = false

    val adjusted = ArrayList<JsonObject>()
    for (change in changes) {
        val token = workspace.graph.tokens[change.path]
            ?: throw IllegalArgumentException("Token missing: ${change.path}")
        if (sameSourceValue(token.value, change.after)) continue
        if (sameSourceValue(token.value, change.before)) {
            adjusted.add(
                JsonObject(
                    linkedMapOf(
                        "path" to JsonPrimitive(change.path),
                        "before" to change.before,
                        "after" to change.after,
                    ),
                ),
            )
            continue
        }
        val parts = change.path.split('.') + "\$value"
        val id = JsonArray(
            listOf(
                JsonPrimitive(token.file),
                JsonPrimitive("value"),
                JsonArray(parts.map(::JsonPrimitive)),
            ),
        ).toString() + ":" + conflictRevision(change.before, token.value, change.after)
        conflicts.add(
            RepositoryConflict(
                id = id,
                file = token.file,
                parts = parts,
                kind = "value",
                before = change.before,
                draft = token.value,
                repository = change.after,
            ),
        )
        val choice = selected[id]
        if (choice == null) {
            unresolved = true
            continue
        }
        if (choice.keep == "draft") continue
        val after = if (choice.keep == "repository") {
            change.after
        } else {
            choice.value ?: throw IllegalArgumentException("Enter a token value.")
        }
        adjusted.add(
            JsonObject(
                linkedMapOf(
                    "path" to JsonPrimitive(change.path),
                    "before" to token.value,
                    "after" to after,
                ),
            ),
        )
    }

    if (choices.any { choice -> conflicts.none { it.id == choice.id } }) {
        throw RepositoryConflictsException(
            "The conflict values changed. Your input is retained; review the current definitions before applying it.",
            conflicts.map { it.toJson() },
        )
    }
    if (unresolved) {
        val lead = conflicts.firstOrNull()?.file ?: "A source file"
        throw RepositoryConflictsException(
            "$lead changed in the repository. Choose the definitions to keep before saving.",
            conflicts.map { it.toJson() },
        )
    }
    if (adjusted.isEmpty()) throw NoChangesException()
    val proposal = JsonObject(
        linkedMapOf(
            "schemaVersion" to JsonPrimitive(1),
            "changes" to JsonArray(adjusted),
        ),
    )
    return ChangeFileResolution.ValueProposal(proposal.toString())
}

fun resolveChangeFile(
    workspace: Workspace,
    text: String,
    format: String,
    choices: List<RepositoryChoice> = emptyList(),
): ChangeFileResolution =
    if (format == "patch") {
        ChangeFileResolution.Sources(preparePatchSources(workspace, text, choices))
    } else {
        resolveJsonChanges(workspace, text, choices)
    }

private fun sameSourceFiles(left: List<Source>, right: List<Source>): Boolean =
    left === right || (
        left.size == right.size &&
            left.indices.all { index ->
                left[index].path == right[index].path && left[index].text == right[index].text
            }
        )

fun mergeWorkspaceSources(
    name: String,
    baseline: List<Source>,
    local: List<Source>,
    remote: List<Source>,
    choices: List<RepositoryChoice>? = null,
    validateReview: (
        (localWorkspace: Workspace, remoteWorkspace: Workspace, merged: List<Source>) -> List<Source>?
    )? = null,
): List<Source> {
    if (choices == null) {
        if (sameSourceFiles(local, baseline) || sameSourceFiles(local, remote)) return remote
        if (sameSourceFiles(remote, baseline)) return local
    }
    try {
        if (validateReview != null) {
            val localWs = openWorkspace(name, local).copy(baseline = baseline)
            val remoteWs = openWorkspace(name, remote)
            return validateReview(localWs, remoteWs, emptyList()) ?: remote
        }
        val merged = mergeRepositorySources(baseline, local, remote, choices.orEmpty())
        val nextName = readProject(merged)?.name ?: name
        openWorkspace(nextName, merged)
        return merged
    } catch (failure: RepositoryConflictsException) {
        throw failure
    } catch (failure: SourceRenamesException) {
        throw failure
    } catch (failure: Throwable) {
        var conflicts: List<JsonObject> = emptyList()
        if (!choices.isNullOrEmpty()) {
            try {
                mergeRepositorySources(baseline, local, remote)
            } catch (unresolved: RepositoryConflictsException) {
                conflicts = unresolved.conflicts
            }
        }
        throw WorkspaceMergeInvalidException(
            failure.message ?: "The combined draft is invalid. Review the affected definitions before saving.",
            conflicts,
        )
    }
}
