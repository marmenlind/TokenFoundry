package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.Consumers
import com.lindstruct.foundry.model.Diagnostic
import com.lindstruct.foundry.model.ReferenceChoicesResult
import com.lindstruct.foundry.model.ReferenceFieldChoice
import com.lindstruct.foundry.model.ReferenceTokenChoice
import com.lindstruct.foundry.model.wireJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

private val docInvalidNamePattern = Regex("""[.{}]""")
private val docAliasPattern = Regex("""^\{[^{}]+\}$""")
private val docAliasExtractPattern = Regex("""^\{([^{}]+)\}$""")
private val docNonNegIntPattern = Regex("""^(0|[1-9][0-9]*)$""")
private val docHex6Pattern = Regex("""^#[0-9a-f]{6}$""", RegexOption.IGNORE_CASE)

private val allowedReservedMetadata = setOf(
    "\$type",
    "\$description",
    "\$deprecated",
    "\$extensions",
    "\$ref",
)

private val misplacedReservedMetadata = setOf(
    "\$value",
    "\$root",
    "\$extends",
    "\$schema",
)

private val tokenNodeStringKeys = setOf("\$description", "\$type", "\$ref")

data class SourceIssue(
    val message: String,
    val offset: Int? = null,
    val length: Int? = null,
)

data class ParsedFile(
    val path: String,
    val text: String,
    val tree: JsonObject = JsonObject(emptyMap()),
    val ast: JsoncNode? = null,
    val parseIssue: SourceIssue? = null,
)

data class AuthoredLocation(
    val file: String,
    val path: String,
)

data class TokenEntry(
    val path: String,
    val parts: List<String>,
    val file: String,
    val type: String?,
    val authoredType: String?,
    val value: JsonElement,
    val authoredNode: JsonObject,
    val node: JsonObject,
    val deprecated: Boolean,
    val inheritedFrom: String? = null,
    val overrides: Boolean = false,
    val referenceType: String? = null,
    val deprecatedValue: JsonElement? = null,
    val inheritedSource: AuthoredLocation? = null,
    val overridesSource: AuthoredLocation? = null,
)

data class GroupDefinition(
    val source: AuthoredLocation,
    val authored: Boolean,
    val node: JsonObject,
    val type: String? = null,
    val extendsLoc: AuthoredLocation? = null,
    val deprecatedValue: JsonElement? = null,
)

data class GroupEntry(
    val path: String,
    val files: Map<String, JsonObject>,
    val definitions: List<String>,
    val type: String? = null,
    val extendsRef: String? = null,
    val definitionDetails: Map<String, GroupDefinition> = emptyMap(),
    val authoredTypes: Map<String, String?> = emptyMap(),
    val members: List<String> = emptyList(),
    val children: List<String> = emptyList(),
    val start: Int = 0,
    val end: Int = 0,
)

data class TokenLink(
    val path: String,
    val target: String,
    val file: String,
    val parts: List<String>,
    val field: List<String>,
    val kind: String,
    val text: String = "",
    val resolvedValue: JsonElement? = null,
)

data class DocumentDiagnostic(
    val file: String,
    val path: List<String>,
    val message: String,
    val tokenPath: String? = null,
    val field: String = "",
    val severity: String = "error",
    val targetKind: String = "source",
    val targetPath: String = "",
    val offset: Int? = null,
)

fun DocumentDiagnostic.toModelDiagnostic(): Diagnostic = Diagnostic(
    file = file,
    path = tokenPath ?: targetPath,
    field = field,
    message = message,
    severity = severity,
)

fun diagnosticKey(diag: DocumentDiagnostic): String = JsonArray(
    listOf(
        JsonPrimitive(diag.file),
        JsonPrimitive(diag.tokenPath ?: ""),
        JsonPrimitive(diag.field),
        JsonPrimitive(diag.message),
    ),
).toString()

data class TokenGraph(
    val tokens: Map<String, TokenEntry>,
    val groups: Map<String, GroupEntry>,
    val resolved: Map<String, JsonElement?>,
    val issues: Map<String, String>,
    val validation: Map<String, List<String>>,
    val links: Map<String, List<TokenLink>>,
    val documentDiagnostics: List<DocumentDiagnostic>,
    val rows: List<Pair<String, TokenEntry>> = emptyList(),
    val definitions: Map<String, List<TokenEntry>> = emptyMap(),
    val equivalentDefinitions: Set<String> = emptySet(),
    val sourceTokens: Map<String, Map<String, TokenEntry>> = emptyMap(),
    val dependencies: Map<String, Set<String>> = emptyMap(),
    val usedBy: Map<String, Set<String>> = emptyMap(),
    val referenceIssues: Map<String, Map<String, String>> = emptyMap(),
    val partialFields: Map<String, List<Pair<List<String>, JsonElement>>> = emptyMap(),
    val scopedLinks: Map<String, Map<String, Map<String, TokenLink>>> = emptyMap(),
    val conflicts: Set<String> = emptySet(),
)

fun parentPath(path: String): String {
    val dot = path.lastIndexOf('.')
    return if (dot <= 0) "" else path.substring(0, dot)
}

fun leafName(path: String): String {
    val dot = path.lastIndexOf('.')
    return if (dot < 0) path else path.substring(dot + 1)
}

fun nodeAt(root: JsonObject, path: String): JsonElement? {
    if (path.isEmpty()) return root
    var node: JsonElement? = root
    for (key in path.split('.')) {
        val obj = node as? JsonObject ?: return null
        node = obj[key] ?: return null
    }
    return node
}

fun valueAtParts(root: JsonElement?, parts: List<String>): JsonElement? {
    var current: JsonElement? = root
    for (key in parts) {
        current = when (current) {
            is JsonArray -> {
                if (docNonNegIntPattern.matches(key)) {
                    key.toIntOrNull()?.let { current.getOrNull(it) }
                } else {
                    null
                }
            }
            is JsonObject -> current[key]
            else -> null
        } ?: return null
    }
    return current
}

fun referenceLabel(value: JsonElement?): String? {
    val str = value.asJsonString()
    if (str != null && docAliasPattern.matches(str)) return str
    if (value is JsonObject) return value["\$ref"].asJsonString()
    return null
}

fun referenceProblems(graph: TokenGraph, path: String, primary: String): List<String> {
    val result = LinkedHashSet<String>()
    result.add(primary)
    graph.referenceIssues[path]?.values?.let { result.addAll(it) }
    return result.toList()
}

fun parseTokenFile(path: String, text: String): ParsedFile {
    val tree = try {
        val parsed = parseJsonSafe(text)
        if (parsed !is JsonObject) {
            throw IllegalArgumentException("Expected an object for $path.")
        }
        parsed
    } catch (failure: Throwable) {
        val errors = ArrayList<JsoncParseError>()
        parseTree(text, errors, disallowComments = true)
        val first = errors.firstOrNull()
        return ParsedFile(
            path = path,
            text = text,
            parseIssue = SourceIssue(
                message = errorMessage(failure),
                offset = first?.offset ?: 0,
                length = first?.length,
            ),
        )
    }

    val objects = ArrayList<HashSet<String>>()
    var duplicateIssue: SourceIssue? = null
    visit(
        text = text,
        onObjectBegin = { _, _ ->
            objects.add(HashSet())
            true
        },
        onObjectProperty = { name, offset, length ->
            if (duplicateIssue == null) {
                val keys = objects.lastOrNull()
                    ?: throw IllegalStateException("Missing JSON object.")
                if (!keys.add(name)) {
                    duplicateIssue = SourceIssue(
                        message = "Duplicate key $name in $path",
                        offset = offset,
                        length = length,
                    )
                }
            }
        },
        onObjectEnd = { _, _ ->
            if (objects.isNotEmpty()) {
                objects.removeAt(objects.lastIndex)
            }
        },
    )
    if (duplicateIssue != null) {
        return ParsedFile(path = path, text = text, parseIssue = duplicateIssue)
    }
    val ast = parseTree(text, disallowComments = true)
    return ParsedFile(path = path, text = text, tree = tree, ast = ast)
}

private data class MetadataIssue(
    val field: String,
    val message: String,
    val severity: String,
)

private fun metadataDiagnostics(
    node: JsonObject,
    kind: String,
    root: Boolean,
): List<MetadataIssue> {
    val issues = ArrayList<MetadataIssue>()
    for ((field, value) in node) {
        if (!field.startsWith('$')) continue
        val allowed = field in allowedReservedMetadata ||
            (if (kind == "token") field == "\$value" else field == "\$root" || field == "\$extends") ||
            (root && field == "\$schema")
        if (!allowed) {
            val misplaced = field in misplacedReservedMetadata
            issues.add(
                MetadataIssue(
                    field = field,
                    severity = if (misplaced) "error" else "warning",
                    message = if (misplaced) {
                        "Property is not allowed here."
                    } else {
                        "Unrecognized reserved property is preserved."
                    },
                ),
            )
            continue
        }
        val valid = when (field) {
            "\$type" -> value.asJsonString()?.let { it in dtcgTypes } == true
            "\$description", "\$ref", "\$schema" -> value.asJsonString() != null
            "\$deprecated" -> value.asJsonString() != null || value.asJsonBoolean() != null
            "\$extensions" -> value is JsonObject
            "\$extends" -> value.asJsonString() != null ||
                (value is JsonObject && value["\$ref"].asJsonString() != null)
            else -> true
        }
        if (!valid) {
            issues.add(
                MetadataIssue(
                    field = field,
                    severity = "error",
                    message = "Invalid value for $field.",
                ),
            )
        }
    }
    if (kind == "token" && node.containsKey("\$value") && node.containsKey("\$ref")) {
        issues.add(
            MetadataIssue(
                field = "\$ref",
                severity = "error",
                message = "A token cannot have both a value and a top-level reference.",
            ),
        )
    }
    return issues
}

private fun isGroupChildKey(key: String): Boolean =
    !key.startsWith('$') || key == "\$root"

private data class EffectiveEntry(
    val value: JsonElement,
    val authoredValue: JsonElement? = null,
    val source: AuthoredLocation,
    val token: Boolean,
    val children: LinkedHashMap<String, EffectiveEntry>? = null,
    val extendsLoc: AuthoredLocation? = null,
    val overrides: AuthoredLocation? = null,
    val invalidExtension: Boolean = false,
)

private fun groupMetadata(value: JsonElement): LinkedHashMap<String, JsonElement> {
    val result = LinkedHashMap<String, JsonElement>()
    if (value !is JsonObject) return result
    for ((key, item) in value) {
        if (!isGroupChildKey(key) && key != "\$extends" && key != "\$ref" && key != "\$schema") {
            result[key] = item
        }
    }
    return result
}

private fun mergeGroup(base: EffectiveEntry, local: EffectiveEntry): EffectiveEntry {
    val children = LinkedHashMap<String, EffectiveEntry>()
    base.children?.let { children.putAll(it) }
    local.children?.forEach { (key, child) ->
        val inherited = children[key]
        children[key] = if (inherited != null) overlayEntry(inherited, child) else child
    }
    val inheritedMetadata = groupMetadata(base.value)
    val localMetadata = groupMetadata(local.value)
    val merged = LinkedHashMap<String, JsonElement>(inheritedMetadata.size + localMetadata.size)
    merged.putAll(inheritedMetadata)
    merged.putAll(localMetadata)
    val inheritedExtensions = inheritedMetadata["\$extensions"] as? JsonObject
    val localExtensions = localMetadata["\$extensions"] as? JsonObject
    if (inheritedExtensions != null && localExtensions != null) {
        val combinedExt = LinkedHashMap<String, JsonElement>(
            inheritedExtensions.size + localExtensions.size,
        )
        combinedExt.putAll(inheritedExtensions)
        combinedExt.putAll(localExtensions)
        merged["\$extensions"] = JsonObject(combinedExt)
    }
    return local.copy(
        value = JsonObject(merged),
        children = children,
        authoredValue = local.authoredValue ?: local.value,
    )
}

private fun overlayEntry(inherited: EffectiveEntry, local: EffectiveEntry): EffectiveEntry =
    if (!inherited.token && !local.token && inherited.children != null && local.children != null) {
        mergeGroup(inherited, local)
    } else {
        local.copy(overrides = inherited.source)
    }

private fun entryKey(location: AuthoredLocation): String =
    "${location.file.length}:${location.file}${location.path}"

private data class GroupInheritanceResult(
    val roots: List<EffectiveEntry>,
    val groupDiagnostics: List<DocumentDiagnostic>,
)

private fun makeDiagnostic(
    file: String,
    tokenPath: String,
    field: String,
    message: String,
    severity: String,
    targetKind: String,
    targetPath: String,
    sourcePath: List<String>? = null,
    offset: Int? = null,
): DocumentDiagnostic {
    val resolvedPath = sourcePath ?: when {
        tokenPath.isNotEmpty() && field.isNotEmpty() -> tokenPath.split('.') + field.split('/')
        tokenPath.isNotEmpty() -> tokenPath.split('.')
        field.isNotEmpty() -> field.split('/')
        else -> emptyList()
    }
    return DocumentDiagnostic(
        file = file,
        path = resolvedPath,
        message = message,
        tokenPath = tokenPath.ifEmpty { null },
        field = field,
        severity = severity,
        targetKind = targetKind,
        targetPath = targetPath,
        offset = offset,
    )
}

private fun resolveGroupInheritance(files: List<ParsedFile>): GroupInheritanceResult {
    val entries = HashMap<String, Pair<AuthoredLocation, JsonElement>>()
    val groupDiagnostics = ArrayList<DocumentDiagnostic>()
    val active = HashSet<String>()
    val pendingBases = HashMap<String, EffectiveEntry>()
    val classifying = HashSet<String>()
    val completed = HashMap<String, EffectiveEntry>()
    val tokenKinds = HashMap<String, Boolean>()

    fun indexEntries(value: JsonElement, source: AuthoredLocation) {
        val key = entryKey(source)
        entries[key] = source to value
        if (value !is JsonObject || value.containsKey("\$value")) return
        for ((name, child) in value) {
            if (isGroupChildKey(name) && name.isNotEmpty() && !docInvalidNamePattern.containsMatchIn(name)) {
                val childPath = if (source.path.isEmpty()) name else "${source.path}.$name"
                indexEntries(child, AuthoredLocation(source.file, childPath))
            }
        }
    }

    for (file in files) {
        indexEntries(file.tree, AuthoredLocation(file.path, ""))
    }

    fun pointedLocation(ref: String, source: AuthoredLocation): AuthoredLocation? {
        val (file, parts) = tokenPointer(ref, source.file)
        val invalid = parts.any { part ->
            part.isEmpty() ||
                docInvalidNamePattern.containsMatchIn(part) ||
                (part.startsWith('$') && part != "\$root")
        }
        if (invalid) return null
        return AuthoredLocation(file, parts.joinToString("."))
    }

    lateinit var expand: (AuthoredLocation) -> EffectiveEntry

    fun effectiveAt(source: AuthoredLocation): EffectiveEntry? {
        val parts = if (source.path.isEmpty()) emptyList() else source.path.split('.')
        for (index in 0..parts.size) {
            val location = AuthoredLocation(source.file, parts.take(index).joinToString("."))
            val key = entryKey(location)
            val raw = entries[key]?.second as? JsonObject ?: return null
            val extendsGroup = raw.containsKey("\$extends") || raw["\$ref"].asJsonString() != null
            if (index == parts.size || (extendsGroup && key !in active)) {
                var current: EffectiveEntry? = expand(location)
                for (childName in parts.drop(index)) {
                    current = current?.children?.get(childName)
                }
                return current
            }
            val name = parts[index]
            val inherited = pendingBases[key]?.children?.get(name)
            if (inherited != null) {
                val child = AuthoredLocation(source.file, parts.take(index + 1).joinToString("."))
                var entry = if (entries.containsKey(entryKey(child))) {
                    overlayEntry(inherited, expand(child))
                } else {
                    inherited
                }
                for (childName in parts.drop(index + 1)) {
                    entry = entry.children?.get(childName) ?: return null
                }
                return entry
            }
        }
        return null
    }

    fun isToken(source: AuthoredLocation): Boolean {
        val key = entryKey(source)
        tokenKinds[key]?.let { return it }
        val value = entries[key]?.second as? JsonObject ?: return false
        if (value.containsKey("\$value")) return true
        val ref = value["\$ref"].asJsonString() ?: return false
        if (source.path == "\$root" || source.path.endsWith(".\$root")) return true
        if (value.containsKey("\$extends") || value.keys.any(::isGroupChildKey)) return false
        if (key in classifying) return false
        var token = true
        classifying.add(key)
        try {
            val target = pointedLocation(ref, source)
            if (target != null) {
                token = if (entries.containsKey(entryKey(target))) {
                    isToken(target)
                } else {
                    effectiveAt(target)?.token ?: true
                }
            }
        } catch (_: Throwable) {
            // The reference resolver reports malformed or missing leaf pointers.
        } finally {
            classifying.remove(key)
        }
        tokenKinds[key] = token
        return token
    }

    fun extensionTarget(
        ref: JsonElement?,
        source: AuthoredLocation,
    ): Pair<AuthoredLocation, EffectiveEntry>? {
        val text = ref.asJsonString() ?: (ref as? JsonObject)?.get("\$ref").asJsonString()
            ?: throw IllegalArgumentException("Expected a group reference.")
        val aliasMatch = docAliasExtractPattern.matchEntire(text)
        if (aliasMatch == null) {
            val target = pointedLocation(text, source) ?: return null
            val base = effectiveAt(target) ?: return null
            return target to base
        }
        val alias = aliasMatch.groupValues[1]
        val local = AuthoredLocation(source.file, alias)
        val localBase = effectiveAt(local)
        if (localBase != null) return local to localBase
        val candidates = ArrayList<Pair<AuthoredLocation, EffectiveEntry>>()
        for (file in files) {
            if (file.path == source.file) continue
            val target = AuthoredLocation(file.path, alias)
            val base = effectiveAt(target)
            if (base != null) candidates.add(target to base)
        }
        if (candidates.size > 1) {
            throw IllegalArgumentException(
                "Group reference has more than one source: $text. Use a file-relative pointer.",
            )
        }
        return candidates.firstOrNull()
    }

    expand = expand@{ source ->
        val key = entryKey(source)
        completed[key]?.let { return@expand it }
        if (key in active) {
            throw IllegalStateException("Circular group extension at ${source.path.ifEmpty { source.file }}.")
        }
        val (_, value) = entries[key] ?: throw IllegalStateException("Missing source entry.")
        val token = isToken(source)
        if (token || value !is JsonObject) {
            return@expand EffectiveEntry(value = value, source = source, token = token)
        }

        active.add(key)
        try {
            val field = when {
                value.containsKey("\$extends") -> "\$extends"
                value["\$ref"].asJsonString() != null -> "\$ref"
                else -> null
            }
            val children = LinkedHashMap<String, EffectiveEntry>()
            var result = EffectiveEntry(
                value = value,
                source = source,
                token = false,
                children = children,
            )
            var base: EffectiveEntry? = null
            if (field != null) {
                try {
                    val (target, baseEntry) = extensionTarget(value[field], source)
                        ?: throw IllegalArgumentException("The extension target could not be found.")
                    if (baseEntry.token || baseEntry.children == null) {
                        throw IllegalArgumentException("The extension target must be a group.")
                    }
                    if (baseEntry.invalidExtension) {
                        throw IllegalArgumentException(
                            "The extension target has an invalid or circular extension.",
                        )
                    }
                    val prefix = if (source.path.isEmpty()) "" else "${source.path}."
                    if (target.file == source.file && target.path.startsWith(prefix)) {
                        throw IllegalStateException(
                            "Circular group extension at ${source.path.ifEmpty { source.file }}.",
                        )
                    }
                    base = baseEntry
                    pendingBases[key] = baseEntry
                    result = result.copy(extendsLoc = target)
                } catch (failure: Throwable) {
                    base = null
                    result = result.copy(invalidExtension = true)
                    groupDiagnostics.add(
                        makeDiagnostic(
                            file = source.file,
                            tokenPath = source.path,
                            field = field,
                            message = errorMessage(failure),
                            severity = "error",
                            targetKind = "group",
                            targetPath = source.path,
                        ),
                    )
                }
            }
            for ((name, _) in value) {
                if (!isGroupChildKey(name) || name.isEmpty() || docInvalidNamePattern.containsMatchIn(name)) {
                    continue
                }
                val childPath = if (source.path.isEmpty()) name else "${source.path}.$name"
                children[name] = expand(AuthoredLocation(source.file, childPath))
            }
            if (base != null) {
                result = mergeGroup(base, result)
            }
            completed[key] = result
            result
        } finally {
            pendingBases.remove(key)
            active.remove(key)
        }
    }

    val roots = files.map { expand(AuthoredLocation(it.path, "")) }
    return GroupInheritanceResult(roots = roots, groupDiagnostics = groupDiagnostics)
}

private class MutableTokenEntry(
    val path: String,
    val parts: List<String>,
    val file: String,
    var type: String?,
    val authoredType: String?,
    val value: JsonElement,
    val authoredNode: JsonObject,
    val node: JsonObject,
    val deprecatedValue: JsonElement?,
    val inheritedFrom: AuthoredLocation?,
    val overrides: AuthoredLocation?,
    var referenceType: String? = null,
) {
    fun toImmutable(): TokenEntry {
        val depBool = when {
            deprecatedValue is JsonPrimitive && !deprecatedValue.isString -> deprecatedValue.asJsonBoolean() == true
            deprecatedValue is JsonPrimitive && deprecatedValue.isString -> true
            else -> false
        }
        return TokenEntry(
            path = path,
            parts = parts,
            file = file,
            type = type,
            authoredType = authoredType,
            value = value,
            authoredNode = authoredNode,
            node = node,
            deprecated = depBool,
            inheritedFrom = inheritedFrom?.let { it.path.ifEmpty { it.file } },
            overrides = overrides != null,
            referenceType = referenceType,
            deprecatedValue = deprecatedValue,
            inheritedSource = inheritedFrom,
            overridesSource = overrides,
        )
    }
}

private class MutableGroupState {
    val definitions = LinkedHashMap<String, GroupDefinition>()
    val files = LinkedHashMap<String, JsonObject>()
    val authoredTypes = LinkedHashMap<String, String?>()
    val members = LinkedHashSet<String>()
    val children = ArrayList<String>()
    var start: Int = 0
    var end: Int = 0
    var type: String? = null
}

private data class MutableEdge(
    val field: List<String>,
    val text: String,
    val file: String,
    val parts: List<String>,
    val target: String? = null,
    var value: JsonElement? = null,
)

private fun isPrefix(left: List<String>, right: List<String>): Boolean {
    if (left.size > right.size) return false
    for (i in left.indices) {
        if (left[i] != right[i]) return false
    }
    return true
}

private fun valueField(field: List<String>): List<String> =
    if (field.isEmpty() || field[0] == "\$ref") listOf("\$value") else field

fun inspectDocuments(files: List<ParsedFile>): TokenGraph {
    val parseDiagnostics = ArrayList<DocumentDiagnostic>()
    val readyFiles = ArrayList<ParsedFile>(files.size)
    for (file in files) {
        val issue = file.parseIssue
        if (issue != null) {
            parseDiagnostics.add(
                makeDiagnostic(
                    file = file.path,
                    tokenPath = "",
                    field = "",
                    message = issue.message,
                    severity = "error",
                    targetKind = "source",
                    targetPath = "",
                    offset = issue.offset,
                ),
            )
        } else {
            readyFiles.add(file)
        }
    }

    val tokens = LinkedHashMap<String, MutableTokenEntry>()
    val fileTokens = LinkedHashMap<String, LinkedHashMap<String, MutableTokenEntry>>()
    val sourceDefinitions = LinkedHashMap<String, ArrayList<MutableTokenEntry>>()
    val equivalentDefinitions = LinkedHashSet<String>()
    val explicitValues = HashMap<MutableTokenEntry, JsonElement>()
    val explicitIssues = HashMap<MutableTokenEntry, String>()
    val groups = LinkedHashMap<String, MutableGroupState>()
    groups[""] = MutableGroupState()
    val resolved = LinkedHashMap<String, JsonElement?>()
    val links = LinkedHashMap<String, LinkedHashMap<String, MutableEdge>>()
    val scopedLinks = LinkedHashMap<String, LinkedHashMap<String, LinkedHashMap<String, MutableEdge>>>()
    val dependencies = LinkedHashMap<String, LinkedHashSet<String>>()
    val usedBy = LinkedHashMap<String, LinkedHashSet<String>>()
    val issues = LinkedHashMap<String, String>()
    val referenceIssues = LinkedHashMap<String, LinkedHashMap<String, String>>()
    val partialFields = LinkedHashMap<String, ArrayList<Pair<List<String>, JsonElement>>>()

    val inheritance = resolveGroupInheritance(readyFiles)
    val documentDiagnostics = ArrayList<DocumentDiagnostic>(
        parseDiagnostics.size + inheritance.groupDiagnostics.size,
    )
    documentDiagnostics.addAll(parseDiagnostics)
    documentDiagnostics.addAll(inheritance.groupDiagnostics)
    val conflicts = LinkedHashSet<String>()

    fun collect(
        entry: EffectiveEntry,
        path: String,
        inheritedType: String?,
        file: String,
        inheritedDeprecation: JsonElement? = null,
        visible: Boolean = true,
    ): Boolean {
        val node = entry.value
        val authored = entry.source.file == file && entry.source.path == path
        val original = if (authored) entry.authoredValue ?: node else null
        fun report(
            field: String,
            message: String,
            targetKind: String,
            targetPath: String,
            severity: String = "error",
        ) {
            documentDiagnostics.add(
                makeDiagnostic(
                    file = file,
                    tokenPath = path,
                    field = field,
                    message = message,
                    severity = severity,
                    targetKind = targetKind,
                    targetPath = targetPath,
                ),
            )
        }
        if (node !is JsonObject) {
            report("", "Expected a token or group object.", "group", parentPath(path))
            return false
        }
        val originalKeys = (original as? JsonObject)?.keys?.filter(::isGroupChildKey) ?: emptyList()
        val token = entry.token
        if (token && path.isEmpty()) {
            report("\$value", "Expected a document containing token groups.", "source", path)
            return false
        }
        val kind = if (token) "token" else "group"
        if (authored && original is JsonObject) {
            for (diag in metadataDiagnostics(original, kind, path.isEmpty())) {
                report(diag.field, diag.message, kind, path, diag.severity)
            }
        }
        if (!token && leafName(path) == "\$root") {
            report("", "\$root must be a token.", "group", parentPath(path))
            return false
        }
        val authoredType = node["\$type"].asJsonString()
        val type = authoredType ?: inheritedType
        val deprecation = node["\$deprecated"]
        val deprecatedVal = if (deprecation.asJsonString() != null || deprecation.asJsonBoolean() != null) {
            deprecation
        } else {
            inheritedDeprecation
        }
        if (token) {
            if (authored) {
                for (child in originalKeys) {
                    report(child, "A token cannot contain child tokens or groups.", kind, path)
                }
            }
            val tokenNode = if (isTokenNode(node)) {
                node
            } else {
                JsonObject(
                    node.filter { (key, value) ->
                        key !in tokenNodeStringKeys || value.asJsonString() != null
                    },
                )
            }
            val tokenValue = node["\$value"] ?: if (node.containsKey("\$value")) {
                JsonNull
            } else {
                JsonObject(mapOf("\$ref" to (node["\$ref"] ?: JsonNull)))
            }
            val definition = MutableTokenEntry(
                path = path,
                parts = tokenPathToSegments(path),
                file = file,
                type = type,
                authoredType = authoredType,
                value = tokenValue,
                authoredNode = node,
                node = tokenNode,
                deprecatedValue = deprecatedVal,
                inheritedFrom = if (!authored) entry.source else null,
                overrides = entry.overrides,
            )
            val definitions = fileTokens.getOrPut(file) { LinkedHashMap() }
            definitions[path] = definition
            if (visible && groups.containsKey(path)) {
                val existing = tokens[path]?.file ?: groups[path]?.files?.keys?.firstOrNull()
                conflicts.add(path)
                report("", "Conflicting definition also exists in $existing.", "group", parentPath(path))
                return false
            }
            if (visible && !tokens.containsKey(path)) {
                tokens[path] = definition
            }
            return visible
        }

        val hiddenGroup = visible && tokens.containsKey(path)
        if (hiddenGroup) {
            conflicts.add(path)
            report(
                "",
                "Conflicting token definition exists in ${tokens[path]?.file}.",
                "group",
                parentPath(path),
            )
        }
        val group = groups.getOrPut(path) { MutableGroupState() }
        group.definitions[file] = GroupDefinition(
            source = entry.source,
            authored = authored,
            node = node,
            type = type,
            extendsLoc = entry.extendsLoc,
            deprecatedValue = deprecatedVal,
        )
        if (authored) {
            group.files[file] = node
            group.authoredTypes[file] = type
        }
        val keys = LinkedHashSet<String>()
        if (authored) keys.addAll(originalKeys)
        entry.children?.keys?.let { keys.addAll(it) }
        for (key in keys) {
            if (key.isEmpty() || docInvalidNamePattern.containsMatchIn(key)) {
                report(key, "Invalid token or group name.", kind, path)
                continue
            }
            val child = entry.children?.get(key)
            val childPath = if (path.isEmpty()) key else "$path.$key"
            if (child != null && collect(child, childPath, type, file, deprecatedVal, visible && !hiddenGroup)) {
                group.members.add(childPath)
            }
        }
        return visible && !hiddenGroup
    }

    val rows = ArrayList<Pair<String, MutableTokenEntry>>()
    fun indexGroup(path: String) {
        val group = groups[path] ?: throw IllegalStateException("Missing group $path.")
        group.start = rows.size
        val types = group.definitions.values.map { it.type }.toSet()
        group.type = if (types.size == 1) types.first() else null
        for (child in group.members) {
            val token = tokens[child]
            if (token != null) {
                rows.add(child to token)
            } else {
                group.children.add(child)
                indexGroup(child)
            }
        }
        group.end = rows.size
    }

    fun recordReference(owner: String, path: String) {
        if (owner == path) return
        dependencies.getOrPut(owner) { LinkedHashSet() }.add(path)
        usedBy.getOrPut(path) { LinkedHashSet() }.add(owner)
    }

    fun fieldKey(field: List<String>): String =
        JsonArray(field.map(::JsonPrimitive)).toString()

    fun track(owner: String, source: MutableTokenEntry, edge: MutableEdge) {
        val fileMap = scopedLinks.getOrPut(source.file) { LinkedHashMap() }
        val ownerLinks = fileMap.getOrPut(owner) { LinkedHashMap() }
        val key = fieldKey(edge.field)
        val previous = ownerLinks[key]
        if (previous != null && previous.text == edge.text && previous.value != null) {
            edge.value = previous.value
        }
        ownerLinks[key] = edge
        if (tokens[owner] === source && owner !in conflicts) {
            links[owner] = ownerLinks
        }
    }

    fun setLinkValue(
        owner: String,
        source: MutableTokenEntry,
        field: List<String>,
        value: JsonElement,
    ): JsonElement {
        val edge = scopedLinks[source.file]?.get(owner)?.get(fieldKey(field))
        if (edge != null) edge.value = value
        return value
    }

    fun property(value: JsonElement?, key: String): JsonElement? = when (value) {
        is JsonArray -> if (docNonNegIntPattern.matches(key)) key.toIntOrNull()?.let { value.getOrNull(it) } else null
        is JsonObject -> value[key]
        else -> null
    }

    val activeFields = HashSet<String>()
    val activePointers = HashSet<String>()
    val active = HashSet<MutableTokenEntry>()

    lateinit var resolve: (String, MutableTokenEntry?) -> JsonElement
    lateinit var resolveValue: (
        JsonElement,
        String,
        MutableTokenEntry,
        List<String>,
        MutableList<Pair<List<String>, JsonElement>>?,
    ) -> JsonElement
    lateinit var readField: (String, List<String>, MutableTokenEntry?) -> Pair<JsonElement, String?>
    lateinit var pointer: (
        JsonElement?,
        String,
        MutableTokenEntry,
        List<String>,
        List<String>,
    ) -> Pair<JsonElement, String?>

    fun reference(
        owner: String,
        source: MutableTokenEntry,
        path: String,
        field: List<String>,
        properties: List<String>,
    ): JsonElement {
        val token = fileTokens[source.file]?.get(path) ?: tokens[path]
        val text = "{$path}"
        track(
            owner,
            source,
            MutableEdge(
                field = field,
                text = text,
                target = path,
                file = token?.file ?: "",
                parts = path.split('.') + "\$value",
            ),
        )
        val root = "$path.\$root"
        if (!tokens.containsKey(path) && tokens.containsKey(root)) {
            throw IllegalArgumentException(
                "Reference points to a group. Use {$root} to reference its root token.",
            )
        }
        if (tokens[owner] === source && owner !in conflicts) {
            recordReference(owner, path)
        }
        val exact = fileTokens[source.file]?.get(path)
        return if (properties.isNotEmpty()) readField(path, properties, exact).first else resolve(path, exact)
    }

    readField = readField@{ path, properties, exact ->
        val token = exact ?: tokens[path]
            ?: throw IllegalArgumentException("Reference target is missing: $path")
        if (exact == null && path in conflicts) {
            throw IllegalStateException("Conflicting source definitions for $path.")
        }
        val field = listOf("\$value") + properties
        val key = JsonArray(
            listOf(
                JsonPrimitive(token.file),
                JsonPrimitive(path),
                JsonArray(field.map(::JsonPrimitive)),
            ),
        ).toString()
        if (key in activeFields) {
            val ptr = serializeTokenPointer(token.file, token.file, path.split('.') + field)
            throw IllegalStateException("Circular reference: $ptr")
        }
        activeFields.add(key)
        try {
            var value = token.value
            for (index in properties.indices) {
                val propertyName = properties[index]
                if (token.type == "gradient" && index == 1 && referenceLabel(value) != null) {
                    value = resolveValue(value, path, token, field.subList(0, index + 1), null)
                }
                if (referenceLabel(value) != null) {
                    val authoredField = if (index == 0 && !token.authoredNode.containsKey("\$value")) {
                        listOf("\$ref")
                    } else {
                        field.subList(0, index + 1)
                    }
                    val remaining = properties.subList(index, properties.size)
                    val alias = value.asJsonString()
                    if (alias != null && docAliasPattern.matches(alias)) {
                        val aliasPath = alias.substring(1, alias.length - 1)
                        val aliasValue = reference(path, token, aliasPath, authoredField, remaining)
                        val resolvedType = token.type
                            ?: fileTokens[token.file]?.get(aliasPath)?.type
                            ?: tokens[aliasPath]?.type
                        return@readField aliasValue to tokenFieldType(resolvedType, properties)
                    }
                    if (value is JsonObject) {
                        val (pointedVal, pointedType) = pointer(
                            value["\$ref"],
                            path,
                            token,
                            authoredField,
                            remaining,
                        )
                        val resolvedType = tokenFieldType(token.type, properties) ?: pointedType
                        return@readField pointedVal to resolvedType
                    }
                }
                val next = property(value, propertyName)
                if (next == null) {
                    val ptr = serializeTokenPointer(token.file, token.file, path.split('.') + field)
                    throw IllegalArgumentException("Pointer target is missing: $ptr")
                }
                value = next
            }
            val resolvedVal = resolveValue(value, path, token, field, null)
            resolvedVal to tokenFieldType(token.type, properties)
        } finally {
            activeFields.remove(key)
        }
    }

    pointer = pointer@{ ref, owner, source, field, suffix ->
        val refStr = ref.asJsonString()
            ?: throw IllegalArgumentException("Expected a JSON Pointer to a token value.")
        val originFile = source.inheritedFrom?.file ?: source.file
        val tracked = tokens[owner] === source && owner !in conflicts
        track(
            owner,
            source,
            MutableEdge(field = field, text = refStr, file = originFile, parts = emptyList()),
        )
        val (file, parts) = tokenPointer(refStr, originFile)
        val valueIndex = parts.indexOf("\$value")
        val pathParts = if (valueIndex < 0) parts else parts.subList(0, valueIndex)
        val path = pathParts.joinToString(".")
        val definitions = fileTokens[file]
        val token = if (pathParts.any { '.' in it }) null else definitions?.get(path)
        val properties = (if (valueIndex < 0) emptyList() else parts.subList(valueIndex + 1, parts.size)) + suffix
        val pointedToken = if (token != null) path else null
        track(
            owner,
            source,
            MutableEdge(
                field = field,
                text = refStr,
                file = file,
                parts = parts,
                target = pointedToken,
            ),
        )
        if (token != null && properties.isEmpty()) {
            if (tracked) recordReference(owner, path)
            val resolvedVal = resolve(path, token)
            return@pointer resolvedVal to token.type
        }
        if (groups[path]?.definitions?.containsKey(file) == true && valueIndex < 0) {
            throw IllegalArgumentException(
                "Pointer target is a group. Use an explicit token path: $refStr",
            )
        }
        val locationKey = JsonArray(
            listOf(
                JsonPrimitive(file),
                JsonArray(parts.map(::JsonPrimitive)),
                JsonArray(suffix.map(::JsonPrimitive)),
            ),
        ).toString()
        if (locationKey in activePointers) {
            throw IllegalStateException("Circular reference: $refStr")
        }
        activePointers.add(locationKey)
        try {
            if (token != null) {
                if (tracked) recordReference(owner, path)
                return@pointer readField(path, properties, token)
            }
            val route = parts + suffix
            for (length in (parts.size - 1) downTo 0) {
                val locationParts = route.subList(0, length)
                if (locationParts.any { '.' in it }) continue
                val target = locationParts.joinToString(".")
                val effectiveToken = definitions?.get(target)
                val groupDef = groups[target]?.definitions?.get(file)
                val node = effectiveToken?.authoredNode ?: groupDef?.node ?: continue
                var current: JsonElement? = node
                for (key in route.subList(length, route.size)) {
                    current = property(current, key)
                    if (current == null) break
                }
                if (current == null) break
                if (effectiveToken != null) {
                    if (tracked) recordReference(owner, target)
                    track(
                        owner,
                        source,
                        MutableEdge(
                            field = field,
                            text = refStr,
                            file = file,
                            parts = parts,
                            target = target,
                        ),
                    )
                }
                return@pointer current to null
            }
            throw IllegalArgumentException("Pointer target is missing: $refStr")
        } finally {
            activePointers.remove(locationKey)
        }
    }

    fun resolveLink(
        value: JsonElement,
        owner: String,
        source: MutableTokenEntry,
        field: List<String>,
    ): JsonElement {
        val alias = value.asJsonString()
        if (alias != null && docAliasPattern.matches(alias)) {
            val targetPath = alias.substring(1, alias.length - 1)
            return setLinkValue(owner, source, field, reference(owner, source, targetPath, field, emptyList()))
        }
        if (value is JsonObject && value.containsKey("\$ref")) {
            val pointed = pointer(value["\$ref"], owner, source, field, emptyList())
            return setLinkValue(owner, source, field, pointed.first)
        }
        return value
    }

    fun comparableDefinition(token: MutableTokenEntry, node: JsonObject): JsonElement {
        val edges = scopedLinks[token.file]?.get(token.path)
        fun walk(value: JsonElement, parts: List<String>): JsonElement {
            val hasEdge = edges?.containsKey(fieldKey(parts)) == true
            if (hasEdge) {
                val str = value.asJsonString()
                if (str != null && docAliasPattern.matches(str)) {
                    return JsonPrimitive("{__reference__}")
                }
                if (value is JsonObject && value["\$ref"].asJsonString() != null) {
                    val updated = LinkedHashMap<String, JsonElement>(value.size)
                    updated.putAll(value)
                    updated["\$ref"] = JsonPrimitive("__reference__")
                    return JsonObject(updated)
                }
            }
            if (parts.size == 1 && parts[0] == "\$ref" && edges?.containsKey("[\"\$value\"]") == true) {
                return JsonPrimitive("__reference__")
            }
            if (value is JsonArray) {
                return JsonArray(value.mapIndexed { idx, item -> walk(item, parts + idx.toString()) })
            }
            if (value is JsonObject) {
                val mapped = LinkedHashMap<String, JsonElement>(value.size)
                for ((key, item) in value) {
                    mapped[key] = walk(item, parts + key)
                }
                return JsonObject(mapped)
            }
            return value
        }
        return walk(node, emptyList())
    }

    fun sameDefinition(
        left: MutableTokenEntry,
        right: MutableTokenEntry,
        seen: HashMap<MutableTokenEntry, HashSet<MutableTokenEntry>> = HashMap(),
    ): Boolean {
        if (left === right || seen[left]?.contains(right) == true) return true
        if (left.type != right.type ||
            !sameJson(left.deprecatedValue, right.deprecatedValue) ||
            !sameJson(comparableDefinition(left, left.authoredNode), comparableDefinition(right, right.authoredNode)) ||
            !sameJson(comparableDefinition(left, left.node), comparableDefinition(right, right.node))
        ) {
            return false
        }
        seen.getOrPut(left) { HashSet() }.add(right)
        val leftEdges = scopedLinks[left.file]?.get(left.path)
        val rightEdges = scopedLinks[right.file]?.get(right.path)
        if ((leftEdges?.size ?: 0) != (rightEdges?.size ?: 0)) return false
        if (leftEdges != null) {
            for ((field, edge) in leftEdges) {
                val other = rightEdges?.get(field) ?: return false
                if (edge.parts != other.parts) return false
                val target = edge.target?.let { fileTokens[edge.file]?.get(it) }
                val otherTarget = other.target?.let { fileTokens[other.file]?.get(it) }
                if (target != null && otherTarget != null) {
                    if (!sameDefinition(target, otherTarget, seen)) return false
                } else if (target != null || otherTarget != null || !sameJson(edge.value, other.value)) {
                    return false
                }
            }
        }
        return true
    }

    resolveValue = resolveValue@{ value, owner, source, field, fields ->
        if (value is JsonArray) {
            var failure: Throwable? = null
            val out = ArrayList<JsonElement>(value.size)
            for (index in value.indices) {
                val child = value[index]
                val key = index.toString()
                try {
                    val location = field + key
                    val resolvedChild = resolveValue(child, owner, source, location, fields)
                    fields?.add(location.drop(1) to resolvedChild)
                    out.add(resolvedChild)
                } catch (error: Throwable) {
                    if (failure == null) failure = error
                    out.add(child)
                }
            }
            if (failure != null) throw failure
            return@resolveValue JsonArray(out)
        }
        if (value is JsonObject && !value.containsKey("\$ref")) {
            var failure: Throwable? = null
            val out = LinkedHashMap<String, JsonElement>(value.size)
            for ((key, child) in value) {
                try {
                    val location = field + key
                    val resolvedChild = resolveValue(child, owner, source, location, fields)
                    fields?.add(location.drop(1) to resolvedChild)
                    out[key] = resolvedChild
                } catch (error: Throwable) {
                    if (failure == null) failure = error
                    out[key] = child
                }
            }
            if (failure != null) throw failure
            return@resolveValue JsonObject(out)
        }
        try {
            val result = resolveLink(value, owner, source, field)
            val stopIndex = field.getOrNull(1) ?: ""
            if (source.type == "gradient" && docNonNegIntPattern.matches(stopIndex)) {
                if (field.size == 2 &&
                    referenceLabel(value) != null &&
                    result is JsonArray &&
                    result.size == 1 &&
                    result[0] is JsonObject
                ) {
                    return@resolveValue result[0]
                }
                if (field.size == 3 && field[2] == "position") {
                    val pos = result.asFiniteDouble()
                    if (pos != null) {
                        return@resolveValue toJsonNumber(clampGradientPosition(pos))
                    }
                }
            }
            return@resolveValue result
        } catch (failure: Throwable) {
            if (field.size == 1) throw failure
            val location = field.joinToString("/")
            val message = "$location \u00B7 ${errorMessage(failure)}"
            if (tokens[owner] === source && owner !in conflicts) {
                referenceIssues.getOrPut(owner) { LinkedHashMap() }[location] = message
            }
            throw IllegalStateException(message, failure)
        }
    }

    resolve = resolve@{ path, exact ->
        if (exact == null && path in conflicts) {
            val message = "Conflicting source definitions for $path."
            issues[path] = message
            throw IllegalStateException(message)
        }
        val token = exact ?: tokens[path]
            ?: throw IllegalArgumentException("Reference target is missing: $path")
        val indexed = exact == null && tokens[path] === token && path !in conflicts
        if (indexed) {
            resolved[path]?.let { return@resolve it }
            issues[path]?.let { throw IllegalStateException(it) }
        } else {
            explicitValues[token]?.let { return@resolve it }
            explicitIssues[token]?.let { throw IllegalStateException(it) }
        }
        if (token in active) throw IllegalStateException("Circular reference: $path")
        active.add(token)
        val fields = ArrayList<Pair<List<String>, JsonElement>>()
        try {
            val alias = token.value.asJsonString()
            val link = if (alias != null && docAliasPattern.matches(alias)) {
                alias.substring(1, alias.length - 1)
            } else {
                null
            }
            val field = listOf(if (token.authoredNode.containsKey("\$value")) "\$value" else "\$ref")
            val pointed = if (token.value is JsonObject && token.value.containsKey("\$ref")) {
                pointer(token.value["\$ref"], path, token, field, emptyList())
            } else {
                null
            }
            val result = if (pointed != null) {
                setLinkValue(path, token, field, pointed.first)
            } else {
                resolveValue(token.value, path, token, listOf("\$value"), fields)
            }
            val candidateType = if (link != null) {
                (fileTokens[token.file]?.get(link) ?: tokens[link])?.type
            } else {
                pointed?.second
            }
            val targetType = candidateType?.takeIf { it in dtcgTypes }
            if (targetType != null) token.referenceType = targetType
            val ownDeclaredType = token.node["\$type"].asJsonString()
            if (ownDeclaredType != null && targetType != null && ownDeclaredType != targetType) {
                throw IllegalArgumentException(
                    "Expected a $ownDeclaredType reference, found $targetType.",
                )
            }
            if (ownDeclaredType == null && targetType != null) {
                token.type = targetType
            }
            if (indexed) {
                val defs = sourceDefinitions[path].orEmpty()
                for (other in defs) {
                    if (other === token) continue
                    val otherValue = resolve(path, other)
                    if (!sameDefinition(token, other) || !sameJson(result, otherValue)) {
                        val filesLabel = defs.joinToString(", ") { it.file }
                        throw IllegalStateException("Conflicting source definitions for $path: $filesLabel.")
                    }
                }
            }
            if (indexed) {
                resolved[path] = result
            } else {
                explicitValues[token] = result
            }
            if (indexed && (sourceDefinitions[path]?.size ?: 0) > 1) {
                equivalentDefinitions.add(path)
            }
            return@resolve result
        } catch (error: Throwable) {
            if (indexed) {
                issues[path] = errorMessage(error)
                if (fields.isNotEmpty()) partialFields[path] = fields
            } else {
                explicitIssues[token] = errorMessage(error)
            }
            throw error
        } finally {
            active.remove(token)
        }
    }

    for (root in inheritance.roots) {
        collect(root, "", null, root.source.file)
    }
    for (source in fileTokens.values) {
        for ((path, token) in source) {
            sourceDefinitions.getOrPut(path) { ArrayList() }.add(token)
        }
    }
    for ((path, entries) in sourceDefinitions) {
        entries.sortWith { left, right -> left.file.compareTo(right.file) }
        val first = entries.firstOrNull()
        if (first != null && tokens.containsKey(path)) {
            tokens[path] = first
        }
    }
    indexGroup("")
    for (path in tokens.keys.toList()) {
        try {
            resolve(path, null)
        } catch (_: Throwable) {
            // Diagnostics are available for each row.
        }
        val defs = sourceDefinitions[path]
        val issueMsg = issues[path]
        if (defs != null && defs.size > 1 &&
            issueMsg != null && issueMsg.startsWith("Conflicting source definitions")
        ) {
            for (source in defs.drop(1)) {
                documentDiagnostics.add(
                    makeDiagnostic(
                        file = source.file,
                        tokenPath = path,
                        field = "",
                        message = issueMsg,
                        severity = "error",
                        targetKind = "token",
                        targetPath = path,
                    ),
                )
            }
        }
    }

    val validation = LinkedHashMap<String, List<String>>()
    for ((path, token) in tokens) {
        val value = resolved[path]
        val platformUnits = LinkedHashMap<String, String>()
        val platformUnit: (String, String) -> Unit = { field, unit ->
            platformUnits[field] = unit
        }
        val authoredIssues = tokenValueIssues(
            type = token.type,
            value = token.value,
            allowReferences = true,
            referenceType = { _, field ->
                val sourceField = if (field == "\$value" && !token.authoredNode.containsKey("\$value")) {
                    "\$ref"
                } else {
                    field
                }
                val edge = links[path]?.get(fieldKey(sourceField.split('/')))
                val target = edge?.target?.let { fileTokens[edge.file]?.get(it) }
                if (edge == null || target == null) {
                    null
                } else {
                    val valueIndex = edge.parts.indexOf("\$value")
                    if (valueIndex >= 0) {
                        tokenFieldType(target.type, edge.parts.subList(valueIndex + 1, edge.parts.size))
                    } else {
                        val depth = edge.target.split('.').size
                        if (edge.parts.size == depth) target.type else null
                    }
                }
            },
            platformUnit = platformUnit,
        )
        val origin = token.overrides ?: token.inheritedFrom
        val base = origin?.let { fileTokens[it.file]?.get(it.path) }
        val inheritedType = if (origin != null && base?.file == origin.file) base.type else null
        val resolvedIssues = if (value != null) {
            tokenValueIssues(
                type = token.type,
                value = value,
                allowReferences = false,
                platformUnit = if (referenceLabel(token.value) == null) platformUnit else null,
            )
        } else {
            emptyList()
        }
        val ownIssues = ArrayList<String>(authoredIssues.size + resolvedIssues.size)
        ownIssues.addAll(authoredIssues)
        ownIssues.addAll(resolvedIssues)
        platformUnits.forEach { (field, unit) ->
            documentDiagnostics.add(
                makeDiagnostic(
                    file = token.file,
                    tokenPath = path,
                    field = field,
                    message = "$unit is an Android unit. DTCG 2025.10 dimensions use px or rem.",
                    severity = "warning",
                    targetKind = "token",
                    targetPath = path,
                    sourcePath = path.split('.') + field.split('/'),
                ),
            )
        }
        val inheritedIssues = if (value != null && inheritedType != null && inheritedType != token.type) {
            tokenValueIssues(type = inheritedType, value = value, allowReferences = false)
                .filter { it !in ownIssues }
                .map { "$it (inherited $inheritedType constraint from ${origin?.path})" }
        } else {
            emptyList()
        }
        val issuesForToken = LinkedHashSet<String>(ownIssues.size + inheritedIssues.size)
        issuesForToken.addAll(ownIssues)
        issuesForToken.addAll(inheritedIssues)
        if (issuesForToken.isNotEmpty()) {
            validation[path] = issuesForToken.toList()
        }
    }

    val frozenByEntry = HashMap<MutableTokenEntry, TokenEntry>()
    fun freezeToken(entry: MutableTokenEntry): TokenEntry =
        frozenByEntry.getOrPut(entry) { entry.toImmutable() }

    val immutableTokens = LinkedHashMap<String, TokenEntry>(tokens.size)
    for ((path, entry) in tokens) immutableTokens[path] = freezeToken(entry)

    val immutableRows = rows.map { (path, entry) -> path to freezeToken(entry) }

    val immutableSourceTokens = LinkedHashMap<String, Map<String, TokenEntry>>(fileTokens.size)
    for ((file, map) in fileTokens) {
        val frozenMap = LinkedHashMap<String, TokenEntry>(map.size)
        for ((path, entry) in map) frozenMap[path] = freezeToken(entry)
        immutableSourceTokens[file] = frozenMap
    }

    val immutableDefinitions = LinkedHashMap<String, List<TokenEntry>>(sourceDefinitions.size)
    for ((path, list) in sourceDefinitions) {
        immutableDefinitions[path] = list.map(::freezeToken)
    }

    val immutableGroups = LinkedHashMap<String, GroupEntry>(groups.size)
    for ((path, group) in groups) {
        val extendsRef = group.definitions.values
            .firstNotNullOfOrNull { it.extendsLoc }
            ?.let { it.path.ifEmpty { it.file } }
        immutableGroups[path] = GroupEntry(
            path = path,
            files = group.files.toMap(),
            definitions = group.definitions.keys.toList(),
            type = group.type,
            extendsRef = extendsRef,
            definitionDetails = group.definitions.toMap(),
            authoredTypes = group.authoredTypes.toMap(),
            members = group.members.toList(),
            children = group.children.toList(),
            start = group.start,
            end = group.end,
        )
    }

    fun freezeEdge(owner: String, edge: MutableEdge): TokenLink = TokenLink(
        path = owner,
        target = edge.target ?: "",
        file = edge.file,
        parts = edge.parts,
        field = edge.field,
        kind = if (edge.text.startsWith('{')) "alias" else "pointer",
        text = edge.text,
        resolvedValue = edge.value,
    )

    val immutableLinks = LinkedHashMap<String, List<TokenLink>>(links.size)
    for ((owner, edgeMap) in links) {
        immutableLinks[owner] = edgeMap.values.map { freezeEdge(owner, it) }
    }

    val immutableScopedLinks = LinkedHashMap<String, Map<String, Map<String, TokenLink>>>(scopedLinks.size)
    for ((file, ownerMap) in scopedLinks) {
        val frozenOwnerMap = LinkedHashMap<String, Map<String, TokenLink>>(ownerMap.size)
        for ((owner, edgeMap) in ownerMap) {
            val frozenEdgeMap = LinkedHashMap<String, TokenLink>(edgeMap.size)
            for ((key, edge) in edgeMap) {
                frozenEdgeMap[key] = freezeEdge(owner, edge)
            }
            frozenOwnerMap[owner] = frozenEdgeMap
        }
        immutableScopedLinks[file] = frozenOwnerMap
    }

    return TokenGraph(
        tokens = immutableTokens,
        groups = immutableGroups,
        resolved = resolved,
        issues = issues,
        validation = validation,
        links = immutableLinks,
        documentDiagnostics = documentDiagnostics,
        rows = immutableRows,
        definitions = immutableDefinitions,
        equivalentDefinitions = equivalentDefinitions,
        sourceTokens = immutableSourceTokens,
        dependencies = dependencies.mapValues { it.value.toSet() },
        usedBy = usedBy.mapValues { it.value.toSet() },
        referenceIssues = referenceIssues.mapValues { it.value.toMap() },
        partialFields = partialFields.mapValues { it.value.toList() },
        scopedLinks = immutableScopedLinks,
        conflicts = conflicts,
    )
}

fun fieldDependsOn(
    graph: TokenGraph,
    path: String,
    field: List<String>,
    dependency: String,
    dependencyField: List<String> = emptyList(),
): Boolean {
    val start = graph.tokens[path] ?: return false
    val targetToken = graph.tokens[dependency] ?: return false
    val startTokens = if (path in graph.equivalentDefinitions) {
        graph.definitions[path] ?: listOf(start)
    } else {
        listOf(start)
    }
    val depTokens = if (dependency in graph.equivalentDefinitions) {
        graph.definitions[dependency] ?: listOf(targetToken)
    } else {
        listOf(targetToken)
    }
    val targetFiles = depTokens.map { it.file }.toSet()
    val pending = ArrayDeque(
        startTokens.map { Triple(it.file, path, listOf("\$value") + field) },
    )
    val seen = HashSet<String>()
    val scope = listOf("\$value") + dependencyField
    while (pending.isNotEmpty()) {
        val entry = pending.removeFirst()
        val (entryFile, entryPath, entryField) = entry
        if (entryFile in targetFiles && entryPath == dependency &&
            (isPrefix(scope, entryField) || isPrefix(entryField, scope))
        ) {
            return true
        }
        val key = "$entryFile\u0000$entryPath\u0000${entryField.joinToString("\u0001")}"
        if (!seen.add(key)) continue
        val ownerLinks = graph.scopedLinks[entryFile]?.get(entryPath)?.values ?: continue
        for (link in ownerLinks) {
            if (link.target.isEmpty() || link.resolvedValue == null) continue
            val source = valueField(link.field)
            if (!isPrefix(source, entryField) && !isPrefix(entryField, source)) continue
            val targetDepth = link.target.split('.').size
            val targetField = valueField(link.parts.drop(targetDepth))
            pending.addLast(
                Triple(
                    link.file,
                    link.target,
                    targetField + entryField.drop(source.size),
                ),
            )
        }
    }
    return false
}

private data class IncomingConsumer(
    val file: String,
    val path: String,
    val edge: TokenLink,
)

fun referenceConsumers(graph: TokenGraph, path: String): Consumers {
    val start = graph.tokens[path] ?: return Consumers()
    val direct = LinkedHashSet<String>()
    val downstream = LinkedHashSet<String>()

    val incoming = HashMap<String, HashMap<String, ArrayList<IncomingConsumer>>>()
    for ((file, owners) in graph.scopedLinks) {
        for ((owner, references) in owners) {
            for (edge in references.values) {
                if (edge.target.isEmpty()) continue
                incoming
                    .getOrPut(edge.file) { HashMap() }
                    .getOrPut(edge.target) { ArrayList() }
                    .add(IncomingConsumer(file, owner, edge))
            }
        }
    }

    val initialTokens = if (path in graph.equivalentDefinitions) {
        graph.definitions[path] ?: listOf(start)
    } else {
        listOf(start)
    }
    val queue = ArrayDeque(initialTokens.map { Triple(it.file, path, emptyList<String>()) })
    val visited = HashSet<String>()

    while (queue.isNotEmpty()) {
        val (changeFile, changePath, changeField) = queue.removeFirst()
        val consumers = incoming[changeFile]?.get(changePath) ?: continue
        val depth = changePath.split('.').size
        for (consumer in consumers) {
            if (consumer.file == start.file && consumer.path == path) continue
            val visible = graph.tokens[consumer.path]?.file == consumer.file
            if (changeField.isEmpty() && visible) {
                direct.add(consumer.path)
            }
            if (consumer.edge.resolvedValue == null) continue
            val target = consumer.edge.parts.drop(depth)
            val targetField = target.ifEmpty { listOf("\$value") }
            if (!isPrefix(targetField, changeField) && !isPrefix(changeField, targetField)) continue
            val source = valueField(consumer.edge.field)
            val field = source + changeField.drop(targetField.size)
            val visitKey = "${consumer.file}\u0000${consumer.path}\u0000${field.joinToString("\u0001")}"
            if (!visited.add(visitKey)) continue
            queue.addLast(Triple(consumer.file, consumer.path, field))
            if (visible && consumer.path !in direct) {
                downstream.add(consumer.path)
            }
        }
    }
    return Consumers(direct = direct.toList(), downstream = downstream.toList())
}

private data class FieldCandidate(
    val field: List<String>,
    val value: JsonElement,
    val type: String,
)

private fun validFieldChoice(type: String, value: JsonElement, expected: String?): Boolean {
    when (expected) {
        null -> Unit
        "fontName" -> return type == "fontFamily" && value.asJsonString() != null
        "numberOrNone" -> return type == "number" && (value.asJsonString() == "none" || isNumber(value))
        "dimensionUnit" -> {
            val s = value.asJsonString()
            return type == "string" && (s == "px" || s == "rem" || s == "dp" || s == "sp")
        }
        "durationUnit" -> {
            val s = value.asJsonString()
            return type == "string" && (s == "ms" || s == "s")
        }
        "lineCap" -> {
            val s = value.asJsonString()
            return type == "string" && (s == "butt" || s == "round" || s == "square")
        }
        "colorSpace" -> return type == "string" && value.asJsonString()?.let { colorSpace(it) != null } == true
        "hex" -> return type == "string" && value.asJsonString()?.let { docHex6Pattern.matches(it) } == true
    }
    if (expected != null && expected != type) return false
    return when (type) {
        "string" -> expected == type && value.asJsonString() != null
        "boolean" -> expected == type && value.asJsonBoolean() != null
        "shadowLayer" -> expected == type && value is JsonObject && validateTokenValue(value, "shadow").isEmpty()
        "gradientStop" -> expected == type &&
            value is JsonObject &&
            validateTokenValue(JsonArray(listOf(value)), "gradient").isEmpty()
        "colorComponents" -> expected == type && value is JsonArray && value.size == 3
        "dashArray" -> expected == type &&
            value is JsonArray &&
            value.all { validateTokenValue(it, "dimension").isEmpty() }
        else -> type in dtcgTypes && validateTokenValue(value, type).isEmpty()
    }
}

private fun wholeTypeMatches(expected: String?, type: String?, value: JsonElement?): Boolean =
    expected == null ||
        expected == type ||
        (expected == "shadowLayer" && type == "shadow" && value is JsonObject) ||
        (expected == "fontName" && type == "fontFamily" && value.asJsonString() != null) ||
        (expected == "numberOrNone" && type == "number" && isNumber(value))

private fun findFieldCandidates(value: JsonElement?, type: String?): MutableList<FieldCandidate> {
    val matches = ArrayList<FieldCandidate>()
    fun visitValue(node: JsonElement?, parentType: String?, prefix: List<String>) {
        when (node) {
            is JsonObject -> {
                for ((key, item) in node) {
                    val fieldType = tokenFieldType(parentType, listOf(key)) ?: continue
                    val field = prefix + key
                    matches.add(FieldCandidate(field, item, fieldType))
                    visitValue(item, fieldType, field)
                }
            }
            is JsonArray -> {
                for (index in node.indices) {
                    val key = index.toString()
                    val fieldType = tokenFieldType(parentType, listOf(key)) ?: continue
                    val item = node[index]
                    val field = prefix + key
                    matches.add(FieldCandidate(field, item, fieldType))
                    visitValue(item, fieldType, field)
                }
            }
            else -> Unit
        }
    }
    visitValue(value, type, emptyList())
    return matches
}

fun referenceChoices(
    graph: TokenGraph,
    source: String,
    type: String? = null,
    sourceField: List<String> = emptyList(),
    sources: List<String> = listOf(source),
): ReferenceChoicesResult {
    val expectedType = type?.takeIf { it.isNotEmpty() }
    val sourceSet = sources.toSet()
    val excluded = LinkedHashSet<String>(sourceSet)
    val queue = ArrayDeque(sourceSet)
    while (queue.isNotEmpty()) {
        val current = queue.removeFirst()
        for (consumer in graph.usedBy[current].orEmpty()) {
            if (excluded.add(consumer)) {
                queue.addLast(consumer)
            }
        }
    }

    val groups = LinkedHashSet<String>()
    groups.add("")
    val tokens = ArrayList<ReferenceTokenChoice>()

    for ((path, token) in graph.rows) {
        if (path in sourceSet && sourceField.isEmpty()) continue
        val resolvedValue = graph.resolved[path]
        val candidates = findFieldCandidates(resolvedValue, token.type)
        for ((partialField, partialValue) in graph.partialFields[path].orEmpty()) {
            val partialType = tokenFieldType(token.type, partialField)
            if (partialType != null) {
                candidates.add(FieldCandidate(partialField, partialValue, partialType))
            }
        }
        val matches = candidates.filter { validFieldChoice(it.type, it.value, expectedType) }
        val fields = if (path in excluded) {
            matches.filter { match ->
                sources.none { from -> fieldDependsOn(graph, path, match.field, from, sourceField) }
            }
        } else {
            matches
        }
        val blocked = path in excluded && (
            sourceField.isEmpty() ||
                sources.any { from -> fieldDependsOn(graph, path, emptyList(), from, sourceField) }
            )
        val whole = !blocked &&
            !graph.issues.containsKey(path) &&
            !graph.validation.containsKey(path) &&
            wholeTypeMatches(expectedType, token.type, resolvedValue)
        if (!whole && fields.isEmpty()) continue

        val tokenType = token.type ?: ""
        tokens.add(
            ReferenceTokenChoice(
                path = path,
                type = tokenType,
                value = resolvedValue ?: JsonNull,
                whole = whole,
                display = formatCompactValue(token.type, resolvedValue),
                swatch = if (token.type == "color") ColorMath.swatch(resolvedValue) else emptyList(),
                fields = fields.map { field ->
                    ReferenceFieldChoice(
                        field = field.field,
                        value = field.value,
                        type = field.type,
                        display = formatCompactValue(field.type, field.value),
                    )
                },
            ),
        )
        var parent = parentPath(path)
        while (groups.add(parent)) {
            parent = parentPath(parent)
        }
    }
    return ReferenceChoicesResult(tokens = tokens, groups = groups.toList())
}

fun referenceOptions(
    graph: TokenGraph,
    source: String,
    type: String? = null,
    sourceField: List<String> = emptyList(),
    sources: List<String> = listOf(source),
): JsonObject = wireJson.encodeToJsonElement(
    ReferenceChoicesResult.serializer(),
    referenceChoices(graph, source, type, sourceField, sources),
).jsonObject
