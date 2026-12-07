package com.lindstruct.foundry.engine.runtime

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

data class StructureMove(
    val path: String,
    val to: String,
    val file: String? = null,
)

data class ClipboardFragment(
    val file: String,
    val node: JsonObject,
    val path: String? = null,
    val type: String? = null,
    val referenceType: String? = null,
)

data class ClipboardEntry(
    val path: String,
    val group: Boolean,
    val fragments: List<ClipboardFragment>,
)

data class RewrittenReference(
    val before: String,
    val after: String,
)

data class RewriteResult(
    val text: String,
    val count: Int,
    val references: List<RewrittenReference>,
)

data class DefinitionPointerMove(
    val file: String,
    val destinationFile: String,
    val from: List<String>,
    val to: List<String>,
)

data class SetPointerEndpoint(
    val file: String,
    val name: String,
)

data class StructureLocation(
    val file: String,
    val path: String,
)

data class StructureRelocation(
    val from: StructureLocation,
    val to: StructureLocation,
    val node: JsonObject,
)

data class MoveFilesResult(
    val files: List<ParsedFile>,
    val referencesUpdated: Int,
    val relocations: List<StructureRelocation>,
)

data class PasteFilesResult(
    val files: List<ParsedFile>,
    val referencesUpdated: Int,
)

data class DeletePathsResult(
    val files: List<ParsedFile>,
    val roots: List<String>,
)

private data class ReferenceMove(
    val from: StructureLocation,
    val to: StructureLocation,
)

private const val MAX_CLIPBOARD_LENGTH = 4 * 1024 * 1024

private val formatIndentRegex = Regex("""\r?\n([\t ]+)"""")
private val aliasExtractRegex = Regex("""\{([^{}]+)\}""")
private val bracesRegex = Regex("""[{}]""")

private val clipboardPrettyJson = Json {
    prettyPrint = true
    prettyPrintIndent = "  "
}

private fun containsPath(root: String, path: String): Boolean =
    path == root || path.startsWith("$root.")

private fun jsonStringKey(parts: List<String>): String =
    JsonArray(parts.map(::JsonPrimitive)).toString()

fun formatOptions(text: String): FormattingOptions {
    val indent = formatIndentRegex.find(text)?.groupValues?.get(1) ?: "  "
    return FormattingOptions(
        tabSize = indent.length,
        insertSpaces = !indent.contains('\t'),
        eol = if (text.contains("\r\n")) "\r\n" else "\n",
    )
}

private fun rewritePointer(
    value: String,
    ownerBefore: String,
    ownerAfter: String,
    moves: List<ReferenceMove>,
): String = try {
    val (file, parts) = tokenPointer(value, ownerBefore)
    val moved = moves.find { move ->
        val fromParts = move.from.path.split('.')
        move.from.file == file &&
            fromParts.size <= parts.size &&
            fromParts.indices.all { index -> fromParts[index] == parts[index] }
    }
    if (moved == null && ownerBefore == ownerAfter) {
        value
    } else {
        val target = if (moved != null) {
            val fromParts = moved.from.path.split('.')
            moved.to.path.split('.') + parts.drop(fromParts.size)
        } else {
            parts
        }
        serializeTokenPointer(ownerAfter, moved?.to?.file ?: file, target)
    }
} catch (_: Throwable) {
    value
}

private fun rewriteDocumentReferences(
    file: ParsedFile,
    replace: (reference: String, path: List<Any>) -> String,
): RewriteResult {
    if (file.parseIssue != null) {
        return RewriteResult(text = file.text, count = 0, references = emptyList())
    }
    val ast = parseTree(file.text)
        ?: throw IllegalStateException("Missing token document.")
    val edits = ArrayList<JsoncEdit>()
    val references = ArrayList<RewrittenReference>()

    fun walk(value: JsonElement, location: List<Any>) {
        when (value) {
            is JsonArray -> {
                for (index in value.indices) {
                    walk(value[index], location + index)
                }
            }
            is JsonObject -> {
                for ((key, item) in value) {
                    if (key == "\$extensions") continue
                    val field = location + key
                    val text = item.asJsonString()
                    if (text == null || (key != "\$ref" && key != "\$extends")) {
                        walk(item, field)
                        continue
                    }
                    val next = replace(text, field)
                    if (text == next) continue
                    val node = findNodeAtLocation(ast, field)
                        ?: throw IllegalStateException("Missing reference in ${file.path}.")
                    edits.add(
                        JsoncEdit(
                            offset = node.offset,
                            length = node.length,
                            content = JsonPrimitive(next).toString(),
                        ),
                    )
                    references.add(RewrittenReference(before = text, after = next))
                }
            }
            else -> Unit
        }
    }

    walk(file.tree, emptyList())
    return RewriteResult(
        text = applyEdits(file.text, edits),
        count = edits.size,
        references = references,
    )
}

fun rewriteDefinitionPointers(
    file: ParsedFile,
    moves: List<DefinitionPointerMove>,
): RewriteResult {
    val byFile = HashMap<String, HashMap<String, Pair<String, List<String>>>>()
    for (move in moves) {
        val paths = byFile.getOrPut(move.file) { HashMap() }
        paths[jsonStringKey(move.from)] = move.destinationFile to move.to
    }
    return rewriteDocumentReferences(file) { reference, _ ->
        if (!reference.contains('#')) return@rewriteDocumentReferences reference
        try {
            val target = tokenPointer(reference, file.path)
            val paths = byFile[target.file] ?: return@rewriteDocumentReferences reference
            for (size in target.parts.size downTo 1) {
                val destination = paths[jsonStringKey(target.parts.subList(0, size))]
                if (destination != null) {
                    val (destFile, destParts) = destination
                    val pointer = serializeTokenPointer(
                        file.path,
                        destFile,
                        destParts + target.parts.drop(size),
                    )
                    return@rewriteDocumentReferences if (
                        destFile == file.path &&
                        target.file == file.path &&
                        !reference.startsWith('#')
                    ) {
                        reference.substring(0, reference.indexOf('#')) + pointer
                    } else {
                        pointer
                    }
                }
            }
        } catch (_: Throwable) {
            // Keep malformed pointers for validation.
        }
        reference
    }
}

fun rewriteSourcePointers(
    file: ParsedFile,
    from: String,
    to: String,
): RewriteResult = rewriteSourceMoves(file, mapOf(from to to))

fun rewriteSourceMoves(
    file: ParsedFile,
    moves: Map<String, String>,
): RewriteResult {
    val owner = moves[file.path] ?: file.path
    return rewriteDocumentReferences(file) { reference, _ ->
        if (reference.isEmpty() || reference.startsWith('{')) {
            return@rewriteDocumentReferences reference
        }
        val hash = reference.indexOf('#')
        val resource = if (hash < 0) reference else reference.substring(0, hash)
        val target = try {
            tokenPointer("$resource#", file.path).file
        } catch (_: Throwable) {
            return@rewriteDocumentReferences reference
        }
        val destination = moves[target] ?: target
        if ((owner == file.path && destination == target) || (resource.isEmpty() && target == file.path)) {
            return@rewriteDocumentReferences reference
        }
        val serialized = serializeTokenPointer(owner, destination, emptyList())
        val newResource = serialized.dropLast(1)
        val suffix = if (hash < 0) {
            if (newResource.isNotEmpty()) "" else "#"
        } else {
            reference.substring(hash)
        }
        newResource + suffix
    }
}

fun rewriteSetPointers(
    file: ParsedFile,
    origin: SetPointerEndpoint,
    destination: SetPointerEndpoint,
): RewriteResult {
    return rewriteDocumentReferences(file) { reference, field ->
        if (reference.isEmpty() || reference.startsWith('{')) {
            return@rewriteDocumentReferences reference
        }
        val isOriginSet = file.path == origin.file &&
            field.getOrNull(0) == "sets" &&
            field.getOrNull(1) == origin.name
        val owner = if (isOriginSet) destination.file else file.path
        try {
            val target = resolverPointer(reference, file.path)
            val moved = target.file == origin.file &&
                target.parts.getOrNull(0) == "sets" &&
                target.parts.getOrNull(1) == origin.name
            if (!moved && owner == file.path) return@rewriteDocumentReferences reference
            val targetFile = if (moved) destination.file else target.file
            val resource = serializeTokenPointer(owner, targetFile, emptyList()).dropLast(1)
            val hash = reference.indexOf('#')
            if (!moved) {
                val suffix = if (hash < 0) {
                    if (resource.isNotEmpty()) "" else "#"
                } else {
                    reference.substring(hash)
                }
                return@rewriteDocumentReferences resource + suffix
            }
            val fragment = reference.substring(hash + 1)
            val slash = if (fragment.startsWith('/')) "/" else ""
            val segments = fragment.substring(slash.length).split('/')
            val section = segments.getOrNull(0).orEmpty()
            val oldName = segments.getOrNull(1).orEmpty()
            val rest = if (segments.size > 2) segments.drop(2) else emptyList()
            if (section.isEmpty() || oldName.isEmpty() || rest.size != target.parts.size - 2) {
                return@rewriteDocumentReferences serializeTokenPointer(
                    owner,
                    targetFile,
                    listOf("sets", destination.name) + target.parts.drop(2),
                )
            }
            val key = serializeTokenPointer(targetFile, targetFile, listOf(destination.name)).drop(2)
            "$resource#$slash" + (listOf(section, key) + rest).joinToString("/")
        } catch (_: Throwable) {
            reference
        }
    }
}

private data class ExtensionEntry(
    val path: String,
    val file: String,
    val base: AuthoredLocation,
)

private fun inheritedMoves(
    workspace: Workspace,
    moves: List<ReferenceMove>,
): List<ReferenceMove> {
    val projections = LinkedHashMap<String, ReferenceMove>()
    val groups = workspace.graph.groups
    val tokens = workspace.graph.tokens
    val extensions = ArrayList<ExtensionEntry>()
    for ((path, group) in groups) {
        for ((file, definition) in group.definitionDetails) {
            val base = definition.extendsLoc ?: continue
            extensions.add(ExtensionEntry(path, file, base))
        }
    }
    val queue = moves.toMutableList()
    var cursor = 0
    while (cursor < queue.size) {
        val (from, to) = queue[cursor++]
        for ((path, file, base) in extensions) {
            val prefix = if (base.path.isNotEmpty()) "${base.path}." else ""
            if (from.file != base.file ||
                to.file != base.file ||
                from.path == base.path ||
                to.path == base.path ||
                !from.path.startsWith(prefix) ||
                !to.path.startsWith(prefix)
            ) {
                continue
            }
            fun project(location: StructureLocation): StructureLocation {
                val remainder = location.path.substring(prefix.length)
                val projected = listOf(path, remainder).filter { it.isNotEmpty() }.joinToString(".")
                return StructureLocation(file, projected)
            }

            val inheritedRoot = project(from)
            fun add(oldPath: StructureLocation, destination: StructureLocation) {
                val key = jsonStringKey(listOf(oldPath.file, oldPath.path))
                if (projections.containsKey(key) ||
                    moves.any { it.from.file == file && containsPath(it.from.path, oldPath.path) }
                ) {
                    return
                }
                if (tokens.containsKey(destination.path)) return
                val group = groups[oldPath.path]
                val definition = group?.definitionDetails?.get(file)
                val existingGroup = groups.containsKey(destination.path)
                if (group != null && definition != null && (definition.authored || existingGroup)) {
                    for (child in group.members) {
                        add(
                            StructureLocation(file, child),
                            StructureLocation(file, destination.path + child.substring(oldPath.path.length)),
                        )
                    }
                    return
                }
                val sourcePath = from.path + oldPath.path.substring(inheritedRoot.path.length)
                val sourceToken = tokens[sourcePath]
                val baseGroup = groups[sourcePath]?.definitionDetails?.get(from.file)
                val targetToken = tokens[oldPath.path]
                val origin = if (targetToken?.file == file) {
                    targetToken.inheritedSource
                } else {
                    definition?.source
                }
                val baseOrigin = if (sourceToken?.file == from.file) {
                    sourceToken.inheritedSource ?: AuthoredLocation(from.file, sourcePath)
                } else {
                    baseGroup?.source
                }
                if (origin == null ||
                    origin.file != baseOrigin?.file ||
                    origin.path != baseOrigin.path ||
                    (targetToken != null && existingGroup)
                ) {
                    return
                }
                val projection = ReferenceMove(oldPath, destination)
                projections[key] = projection
                queue.add(projection)
            }

            add(inheritedRoot, project(to))
        }
    }
    return projections.values.toList()
}

private data class ReferenceRewriteResult(
    val text: String,
    val count: Int,
)

private fun rewriteReferences(
    file: String,
    text: String,
    moves: List<StructureRelocation>,
    targets: List<ReferenceMove>,
    duplicate: Boolean,
): ReferenceRewriteResult {
    val parsed = parseTokenFile(file, text)
    if (parsed.parseIssue != null) {
        throw IllegalArgumentException(parsed.parseIssue.message)
    }
    val ast = parseTree(text) ?: throw IllegalStateException("Missing token document.")
    val edits = ArrayList<JsoncEdit>()

    fun rewrite(
        value: JsonElement,
        location: List<Any>,
        ownerBefore: String,
        pointer: Boolean = false,
    ) {
        when (value) {
            is JsonPrimitive -> {
                if (!value.isString) return
                val str = value.content
                val target = if (!str.endsWith('\n')) {
                    aliasExtractRegex.matchEntire(str)?.groupValues?.get(1)
                } else {
                    null
                }
                val moved = target?.let { t -> targets.find { containsPath(it.from.path, t) } }
                val replaced = when {
                    moved != null -> "{" + moved.to.path + target.substring(moved.from.path.length) + "}"
                    pointer -> rewritePointer(str, ownerBefore, file, targets)
                    else -> str
                }
                if (replaced != str) {
                    val node = findNodeAtLocation(ast, location)
                        ?: throw IllegalStateException("Missing reference in $file.")
                    edits.add(
                        JsoncEdit(
                            offset = node.offset,
                            length = node.length,
                            content = JsonPrimitive(replaced).toString(),
                        ),
                    )
                }
            }
            is JsonArray -> {
                for (index in value.indices) {
                    rewrite(value[index], location + index, ownerBefore)
                }
            }
            is JsonObject -> {
                for ((key, item) in value) {
                    rewrite(item, location + key, ownerBefore, key == "\$ref")
                }
            }
            else -> Unit
        }
    }

    fun walk(node: JsonObject, location: List<String>) {
        val path = location.joinToString(".")
        val ownerMove = moves.find { file == it.to.file && containsPath(it.to.path, path) }
        val ownerBefore = ownerMove?.from?.file ?: file
        for ((key, value) in node) {
            val next = location + key
            if (key == "\$value" || key == "\$ref" || key == "\$extends") {
                if (!duplicate || ownerMove != null) {
                    rewrite(value, next, ownerBefore, key != "\$value")
                }
            } else if ((!key.startsWith('$') || key == "\$root") && value is JsonObject) {
                walk(value, next)
            }
        }
    }

    walk(parsed.tree, emptyList())
    return ReferenceRewriteResult(
        text = applyEdits(text, edits),
        count = edits.size,
    )
}

fun copyEntries(workspace: Workspace, paths: List<String>): List<ClipboardEntry> {
    val entries = paths.distinct()
    require(entries.isNotEmpty()) { "Select a token or group to copy." }
    return entries.map { path ->
        val token = workspace.graph.tokens[path]
        val group = workspace.graph.groups[path]
        require(path.isNotEmpty() && (token != null || !group?.definitionDetails.isNullOrEmpty())) {
            "Choose a token or group to copy."
        }
        val origins = when {
            token != null -> listOf(token.inheritedSource ?: AuthoredLocation(token.file, path))
            group != null && group.files.isNotEmpty() ->
                group.files.keys.map { file -> AuthoredLocation(file, path) }
            else -> group?.definitionDetails?.values?.map { it.source } ?: emptyList()
        }
        val seen = HashSet<String>()
        val fragments = ArrayList<ClipboardFragment>()
        for (origin in origins) {
            val key = jsonStringKey(listOf(origin.file, origin.path))
            if (!seen.add(key)) continue
            val file = origin.file
            val source = workspace.files.find { it.path == file }
                ?: throw IllegalStateException("Missing source file: $file")
            val node = nodeAt(source.tree, origin.path) as? JsonObject
                ?: throw IllegalStateException("Missing object at ${origin.path}")
            val type = token?.type ?: group?.authoredTypes?.get(file) ?: group?.type
            fragments.add(
                ClipboardFragment(
                    file = file,
                    node = node,
                    path = if (origin.path != path) origin.path else null,
                    type = type,
                    referenceType = token?.referenceType,
                ),
            )
        }
        ClipboardEntry(path = path, group = group != null, fragments = fragments)
    }
}

private fun ClipboardFragment.toJson(): JsonObject {
    val map = LinkedHashMap<String, JsonElement>()
    map["file"] = JsonPrimitive(file)
    map["node"] = node
    if (path != null) map["path"] = JsonPrimitive(path)
    if (type != null) map["type"] = JsonPrimitive(type)
    if (referenceType != null) map["referenceType"] = JsonPrimitive(referenceType)
    return JsonObject(map)
}

private fun ClipboardEntry.toJson(): JsonObject = JsonObject(
    linkedMapOf(
        "path" to JsonPrimitive(path),
        "group" to JsonPrimitive(group),
        "fragments" to JsonArray(fragments.map { it.toJson() }),
    ),
)

fun encodeClipboard(entries: List<ClipboardEntry>): String {
    val payload = JsonObject(
        linkedMapOf(
            "format" to JsonPrimitive("foundry.tokens"),
            "version" to JsonPrimitive(1),
            "entries" to JsonArray(entries.map { it.toJson() }),
        ),
    )
    return clipboardPrettyJson.encodeToString(JsonObject.serializer(), payload)
}

fun decodeClipboardEntries(text: String): List<ClipboardEntry> {
    require(text.length <= MAX_CLIPBOARD_LENGTH) { "This clipboard contains too much token data." }
    val payload = parseJsonSafe(text)
    val versionPrimitive = (payload as? JsonObject)?.get("version") as? JsonPrimitive
    val isVersionOne = versionPrimitive != null &&
        !versionPrimitive.isString &&
        versionPrimitive.longOrNull == 1L &&
        versionPrimitive.doubleOrNull == 1.0
    val rawEntries = (payload as? JsonObject)?.get("entries") as? JsonArray
    if (payload !is JsonObject ||
        payload["format"].asJsonString() != "foundry.tokens" ||
        !isVersionOne ||
        rawEntries == null ||
        rawEntries.isEmpty()
    ) {
        throw IllegalArgumentException("The clipboard does not contain Foundry tokens or groups.")
    }
    return rawEntries.map { item ->
        val entryObj = item as? JsonObject
        val entryPath = entryObj?.get("path")?.asJsonString()
        val isGroup = (entryObj?.get("group") as? JsonPrimitive)
            ?.takeIf { !it.isString }
            ?.booleanOrNull
        val rawFragments = entryObj?.get("fragments") as? JsonArray
        if (entryObj == null ||
            entryPath.isNullOrEmpty() ||
            isGroup == null ||
            rawFragments == null ||
            rawFragments.isEmpty()
        ) {
            throw IllegalArgumentException("A copied entry is incomplete.")
        }
        val fragments = rawFragments.map { rawFragment ->
            val fragObj = rawFragment as? JsonObject
            val file = fragObj?.get("file")?.asJsonString()
            val node = fragObj?.get("node") as? JsonObject
            val invalidFile = file.isNullOrEmpty() ||
                file.split('/').any { part -> part.isEmpty() || part == "." || part == ".." }
            if (fragObj == null || invalidFile || node == null) {
                throw IllegalArgumentException("A copied source is incomplete.")
            }
            val fragPath = fragObj["path"].asJsonString()?.takeIf { it.isNotEmpty() }
            val type = fragObj["type"].asJsonString()
            val referenceType = fragObj["referenceType"].asJsonString()
            ClipboardFragment(
                file = file,
                node = node,
                path = fragPath,
                type = type,
                referenceType = referenceType,
            )
        }
        val uniqueSources = fragments.map { jsonStringKey(listOf(it.file, it.path ?: entryPath)) }.toSet()
        if (uniqueSources.size != fragments.size || (!isGroup && fragments.size != 1)) {
            throw IllegalArgumentException("The copied entry has conflicting sources.")
        }
        ClipboardEntry(path = entryPath, group = isGroup, fragments = fragments)
    }
}

fun decodeClipboard(text: String): JsonArray =
    JsonArray(decodeClipboardEntries(text).map { it.toJson() })

fun clipboardEntriesFromJson(array: JsonArray): List<ClipboardEntry> =
    array.map { element ->
        val obj = element as? JsonObject ?: throw IllegalArgumentException("A copied entry is incomplete.")
        val entryPath = obj["path"].asJsonString() ?: throw IllegalArgumentException("A copied entry is incomplete.")
        val isGroup = (obj["group"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
            ?: throw IllegalArgumentException("A copied entry is incomplete.")
        val rawFragments = obj["fragments"] as? JsonArray
            ?: throw IllegalArgumentException("A copied entry is incomplete.")
        val fragments = rawFragments.map { raw ->
            val frag = raw as? JsonObject ?: throw IllegalArgumentException("A copied source is incomplete.")
            val file = frag["file"].asJsonString() ?: throw IllegalArgumentException("A copied source is incomplete.")
            val node = frag["node"] as? JsonObject
                ?: throw IllegalArgumentException("A copied source is incomplete.")
            ClipboardFragment(
                file = file,
                node = node,
                path = frag["path"].asJsonString()?.takeIf { it.isNotEmpty() },
                type = frag["type"].asJsonString(),
                referenceType = frag["referenceType"].asJsonString(),
            )
        }
        ClipboardEntry(path = entryPath, group = isGroup, fragments = fragments)
    }

private fun planMove(workspace: Workspace, move: StructureMove): List<StructureRelocation> {
    val tokens = workspace.graph.tokens
    val groups = workspace.graph.groups
    val path = move.path
    val to = move.to
    val token = tokens[path]
    val group = groups[path]
    if (token?.inheritedSource != null || (group != null && group.files.isEmpty())) {
        throw IllegalArgumentException("Choose an authored token or group to move.")
    }
    if (path.isEmpty() || (token == null && group == null)) {
        throw IllegalArgumentException("Choose a token or group to move.")
    }
    val names = to.split('.')
    val invalidDestination = names.withIndex().any { (index, name) ->
        name.trim().isEmpty() ||
            bracesRegex.containsMatchIn(name) ||
            (name.startsWith('$') && !(token != null && name == "\$root" && index == names.lastIndex))
    }
    require(!invalidDestination) { "Enter a valid destination path." }
    if (path != to && (tokens.containsKey(to) || groups.containsKey(to) || containsPath(path, to))) {
        throw IllegalArgumentException("The destination already exists or lies inside the moved group.")
    }
    val file = move.file
        ?: token?.file
        ?: group?.files?.keys?.singleOrNull()
        ?: ""
    val parent = groups[parentPath(to)]
    if (parent == null || !parent.authoredTypes.containsKey(file)) {
        throw IllegalArgumentException("The destination file must contain the destination group.")
    }
    val sources = if (token != null) listOf(token.file) else group!!.files.keys.toList()
    if (sources.size > 1 && !sources.all { parent.authoredTypes.containsKey(it) }) {
        throw IllegalArgumentException(
            "This group spans multiple files. Choose a destination shared by those files, or move its children.",
        )
    }
    return sources.map { sourceFile ->
        val destination = if (sources.size > 1) sourceFile else file
        if (path == to && sourceFile == destination) {
            throw IllegalArgumentException("Choose another path or file.")
        }
        val source = workspace.files.find { it.path == sourceFile }
            ?: throw IllegalStateException("Missing source file: $sourceFile")
        val node = nodeAt(source.tree, path) as? JsonObject
            ?: throw IllegalStateException("Missing object at $path")
        val type = token?.type ?: group?.authoredTypes?.get(sourceFile)
        val inherited = parent.authoredTypes[destination]
        if (type == null && inherited != null && !node.containsKey("\$type")) {
            throw IllegalArgumentException("This move would change the inherited token type.")
        }
        val moved = if (type != null &&
            type != inherited &&
            !node.containsKey("\$type") &&
            token?.referenceType == null
        ) {
            JsonObject(node + ("\$type" to JsonPrimitive(type)))
        } else {
            node
        }
        StructureRelocation(
            from = StructureLocation(sourceFile, path),
            to = StructureLocation(destination, to),
            node = moved,
        )
    }
}

private fun mergeClipboardGroups(left: JsonObject, right: JsonObject): JsonObject {
    val merged = LinkedHashMap<String, JsonElement>(left)
    for ((key, value) in right) {
        val previous = merged[key]
        if (previous == null) {
            merged[key] = value
        } else if (!sameJson(previous, value)) {
            if (key == "\$extensions" &&
                previous is JsonObject &&
                value is JsonObject &&
                value.keys.all { ns -> !previous.containsKey(ns) || sameJson(previous[ns], value[ns]) }
            ) {
                merged[key] = JsonObject(previous + value)
                continue
            }
            if (key.startsWith('$') ||
                previous !is JsonObject ||
                value !is JsonObject ||
                previous.containsKey("\$value") ||
                value.containsKey("\$value")
            ) {
                throw IllegalArgumentException(
                    "Copied sources have different definitions for $key. " +
                        "Keep their original files by choosing a shared destination.",
                )
            }
            merged[key] = mergeClipboardGroups(previous, value)
        }
    }
    return JsonObject(merged)
}

fun pasteFiles(
    workspace: Workspace,
    entries: JsonArray,
    moves: List<StructureMove>,
): PasteFilesResult = pasteFiles(workspace, clipboardEntriesFromJson(entries), moves)

fun pasteFiles(
    workspace: Workspace,
    entries: List<ClipboardEntry>,
    moves: List<StructureMove>,
): PasteFilesResult {
    if (entries.isEmpty() || entries.size != moves.size) {
        throw IllegalArgumentException("Choose a destination for every copied entry.")
    }
    val hasOverlap = entries.withIndex().any { (index, entry) ->
        entries.subList(0, index).any { other ->
            containsPath(other.path, entry.path) || containsPath(entry.path, other.path)
        }
    }
    require(!hasOverlap) { "The copied entries overlap." }

    val seen = HashSet<String>()
    val relocations = ArrayList<StructureRelocation>()
    for ((index, entry) in entries.withIndex()) {
        val move = moves[index]
        if (move.path != entry.path ||
            seen.contains(move.to) ||
            seen.any { path -> containsPath(path, move.to) || containsPath(move.to, path) }
        ) {
            throw IllegalArgumentException("Choose distinct destinations for the copied entries.")
        }
        seen.add(move.to)
        val parts = move.to.split('.')
        val invalidName = parts.withIndex().any { (position, name) ->
            name.trim().isEmpty() ||
                bracesRegex.containsMatchIn(name) ||
                (name.startsWith('$') && !(name == "\$root" && !entry.group && position == parts.lastIndex))
        }
        require(!invalidName) { "Enter a valid destination name." }
        if (workspace.graph.tokens.containsKey(move.to) || workspace.graph.groups.containsKey(move.to)) {
            throw IllegalArgumentException("${move.to} already exists. Choose a different name.")
        }
        val parent = workspace.graph.groups[parentPath(move.to)]
        val moveFile = move.file
        if (parent == null || moveFile == null || !parent.authoredTypes.containsKey(moveFile)) {
            throw IllegalArgumentException("Choose a file that contains the destination group.")
        }
        val preserveFiles = entry.fragments.size > 1 &&
            entry.fragments.all { parent.authoredTypes.containsKey(it.file) }
        for (fragment in entry.fragments) {
            val file = if (preserveFiles) fragment.file else moveFile
            val inherited = parent.authoredTypes[file]
            if (fragment.type == null && inherited != null && !fragment.node.containsKey("\$type")) {
                throw IllegalArgumentException("This paste would change the inherited type of ${entry.path}.")
            }
            val node = if (fragment.type != null &&
                fragment.type != inherited &&
                !fragment.node.containsKey("\$type") &&
                fragment.referenceType == null
            ) {
                JsonObject(fragment.node + ("\$type" to JsonPrimitive(fragment.type)))
            } else {
                fragment.node
            }
            relocations.add(
                StructureRelocation(
                    from = StructureLocation(fragment.file, fragment.path ?: entry.path),
                    to = StructureLocation(file, move.to),
                    node = node,
                ),
            )
        }
    }

    var referencesUpdated = 0
    val insertions = LinkedHashMap<String, LinkedHashMap<String, JsonObject>>()
    for (copy in relocations) {
        val wrapper = copy.to.path.split('.').foldRight(copy.node) { part, acc ->
            JsonObject(mapOf(part to acc))
        }
        val otherTargets = relocations.filter { it !== copy }.map { ReferenceMove(it.from, it.to) }
        val rewritten = rewriteReferences(
            file = copy.to.file,
            text = wrapper.toString(),
            moves = listOf(copy),
            targets = listOf(ReferenceMove(copy.from, copy.to)) + otherTargets,
            duplicate = true,
        )
        referencesUpdated += rewritten.count
        val parsed = parseTokenFile(copy.to.file, rewritten.text)
        val node = nodeAt(parsed.tree, copy.to.path) as? JsonObject
            ?: throw IllegalStateException("Missing pasted node at ${copy.to.path}")
        val paths = insertions.getOrPut(copy.to.file) { LinkedHashMap() }
        val current = paths[copy.to.path]
        paths[copy.to.path] = if (current != null) mergeClipboardGroups(current, node) else node
    }

    val files = workspace.files.map { file ->
        val nodes = insertions[file.path] ?: return@map file
        val formattingOptions = formatOptions(file.text)
        var text = file.text
        for ((path, node) in nodes) {
            text = applyEdits(text, modify(text, path.split('.'), ModifyValue.Set(node), formattingOptions))
        }
        parseTokenFile(file.path, text)
    }
    return PasteFilesResult(files = files, referencesUpdated = referencesUpdated)
}

fun moveFiles(
    workspace: Workspace,
    moves: List<StructureMove>,
    duplicate: Boolean = false,
): MoveFilesResult {
    require(moves.isNotEmpty()) { "Choose a different destination." }
    for ((index, move) in moves.withIndex()) {
        if (duplicate && move.path == move.to) {
            throw IllegalArgumentException("Choose a new path for the copy.")
        }
        val overlapping = moves.subList(0, index).any { other ->
            containsPath(other.path, move.path) ||
                containsPath(move.path, other.path) ||
                containsPath(other.to, move.to) ||
                containsPath(move.to, other.to)
        }
        require(!overlapping) { "Selected tokens have overlapping sources or destinations." }
    }
    val relocations = moves.flatMap { planMove(workspace, it) }
    val baseTargets = relocations.map { ReferenceMove(it.from, it.to) }
    val targets = if (duplicate) baseTargets else baseTargets + inheritedMoves(workspace, baseTargets)
    var referencesUpdated = 0
    val files = workspace.files.map { entry ->
        if (entry.parseIssue != null) return@map entry
        val formattingOptions = formatOptions(entry.text)
        var text = entry.text
        if (!duplicate) {
            for (relocation in relocations) {
                if (entry.path == relocation.from.file) {
                    text = applyEdits(
                        text,
                        modify(text, relocation.from.path.split('.'), ModifyValue.Remove, formattingOptions),
                    )
                }
            }
        }
        for (relocation in relocations) {
            if (entry.path == relocation.to.file) {
                text = applyEdits(
                    text,
                    modify(
                        text,
                        relocation.to.path.split('.'),
                        ModifyValue.Set(relocation.node),
                        formattingOptions,
                    ),
                )
            }
        }
        val rewritten = rewriteReferences(entry.path, text, relocations, targets, duplicate)
        text = rewritten.text
        referencesUpdated += rewritten.count
        if (text == entry.text) entry else parseTokenFile(entry.path, text)
    }
    return MoveFilesResult(
        files = files,
        referencesUpdated = referencesUpdated,
        relocations = relocations,
    )
}

fun deletePathsInFiles(
    workspace: Workspace,
    paths: List<String>,
): DeletePathsResult {
    val graph = workspace.graph
    val selection = paths.toSet()
    val roots = selection.sorted().filter { path ->
        var group = parentPath(path)
        while (group.isNotEmpty()) {
            if (group in selection) return@filter false
            group = parentPath(group)
        }
        true
    }
    val deletions = LinkedHashMap<String, MutableList<String>>()
    for (path in roots) {
        val token = graph.tokens[path]
        if (token?.inheritedSource != null) {
            throw IllegalArgumentException(
                "Remove the source definition or override the inherited value first.",
            )
        }
        val files: Collection<String>? = when {
            token != null -> {
                if (path in graph.equivalentDefinitions) {
                    graph.definitions[path]?.map { it.file }
                } else {
                    listOf(token.file)
                }
            }
            else -> graph.groups[path]?.files?.keys
        }
        if (path.isEmpty() || files == null) {
            throw IllegalArgumentException("Choose an existing token or group to delete.")
        }
        for (file in files) {
            deletions.getOrPut(file) { ArrayList() }.add(path)
        }
    }
    val files = workspace.files.map { file ->
        val removed = deletions[file.path] ?: return@map file
        val formattingOptions = formatOptions(file.text)
        var text = file.text
        for (path in removed) {
            text = applyEdits(text, modify(text, path.split('.'), ModifyValue.Remove, formattingOptions))
        }
        parseTokenFile(file.path, text)
    }
    return DeletePathsResult(files = files, roots = roots)
}
