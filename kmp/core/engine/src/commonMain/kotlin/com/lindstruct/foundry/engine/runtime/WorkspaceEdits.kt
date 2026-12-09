package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.ContextImpactSection
import com.lindstruct.foundry.model.ReviewImpactItem
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.wireJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.pow
import kotlin.math.round

private val NON_NEG_INT_REGEX = Regex("^(0|[1-9][0-9]*)$")
private val INVALID_POINTER_ESCAPE_REGEX = Regex("~(?![01])")

/** Token edit payload for creating, updating, or overriding an authored token. */
data class TokenChange(
    val path: String,
    val node: Map<String, JsonElement?>,
    val create: Boolean,
    val inheritType: Boolean = false,
)

/** Metadata updates keyed by reserved DTCG field name (`null` removes the field). */
typealias MetadataChange = Map<String, JsonElement?>

/** Bulk edit command over a selection of tokens. */
sealed interface BulkEdit {
    data class Value(
        val value: JsonElement,
        val pointer: String? = null,
        val referenceFile: String? = null,
        val replaceLinks: Boolean = false,
    ) : BulkEdit

    data class Description(
        val value: String,
        val mode: String = "set",
        val find: String = "",
        val regex: Boolean = false,
    ) : BulkEdit

    data class Type(
        val value: String,
        val replacement: JsonElement? = null,
        val referenceFile: String? = null,
        val updateConsumers: Boolean = false,
    ) : BulkEdit

    data class ConvertUnit(
        val targetUnit: String,
        val convertValue: Boolean = true,
        val rootPx: Double = 16.0,
        val decimals: Int = 3,
        val includeNested: Boolean = true,
        val replaceLinks: Boolean = false,
    ) : BulkEdit

    data class MathTransform(
        val op: String,
        val operand: Double = 1.0,
        val min: Double? = null,
        val max: Double? = null,
        val decimals: Int = 3,
        val includeNested: Boolean = false,
        val replaceLinks: Boolean = false,
    ) : BulkEdit

    data class ColorTransform(
        val mode: String,
        val targetSpace: String? = null,
        val lightnessDelta: Double = 0.0,
        val chromaScale: Double = 1.0,
        val hueDelta: Double = 0.0,
        val alpha: Double? = null,
        val alphaMode: String = "keep",
        val hexMode: String = "keep",
        val includeNested: Boolean = true,
        val replaceLinks: Boolean = false,
    ) : BulkEdit

    data class UnlinkAliases(
        val includeSubfields: Boolean = true,
    ) : BulkEdit

    data class RetargetAliases(
        val find: String,
        val replace: String,
        val regex: Boolean = false,
    ) : BulkEdit

    data class Metadata(
        val deprecatedMode: String = "keep",
        val deprecatedReason: String = "",
        val extensionNamespace: String = "",
        val extensionMode: String = "keep",
        val extensionValue: JsonElement? = null,
    ) : BulkEdit
}

/** Active resolver resolution paired with its review context scope for bulk/structure edits. */
data class ResolverBulkScope(
    val resolution: ResolverResolution,
    val review: ResolverReviewScope,
)

private data class PendingBulkEdit(
    val change: TokenChange,
    val location: List<String>,
)

private data class BulkRecord(
    val path: String,
    val before: JsonElement?,
    val after: JsonElement?,
)

internal fun lineIndent(text: String, offset: Int): String {
    val lineStart = text.lastIndexOf('\n', offset) + 1
    var end = lineStart
    while (end < offset && (text[end] == ' ' || text[end] == '\t')) {
        end++
    }
    return text.substring(lineStart, end)
}

private fun splitLinesKeepingNewline(text: String): List<String> {
    if (text.isEmpty()) return emptyList()
    val lines = mutableListOf<String>()
    var start = 0
    while (start < text.length) {
        val nl = text.indexOf('\n', start)
        if (nl < 0) {
            lines.add(text.substring(start))
            break
        }
        lines.add(text.substring(start, nl + 1))
        start = nl + 1
    }
    return lines
}

private fun serializeScalarJson(value: JsonElement): String {
    if (value is JsonPrimitive && !value.isString && value.booleanOrNull == null) {
        val dbl = value.doubleOrNull
        if (dbl != null && dbl.isFinite()) return toJsonNumber(dbl).toString()
    }
    return value.toString()
}

private fun valueEdits(node: JsoncNode, value: JsonElement): List<JsoncEdit>? {
    if (node.type == JsoncNodeType.OBJECT && value is JsonObject) {
        val children = node.children
        if (children.size != value.size) return null
        val edits = mutableListOf<JsoncEdit>()
        for (property in children) {
            val key = property.propertyKey ?: return null
            val child = property.propertyValue ?: return null
            val next = value[key] ?: return null
            val changed = valueEdits(child, next) ?: return null
            edits.addAll(changed)
        }
        return edits
    }
    if (node.type == JsoncNodeType.ARRAY && value is JsonArray) {
        if (node.children.size != value.size) return null
        val edits = mutableListOf<JsoncEdit>()
        for (index in node.children.indices) {
            val changed = valueEdits(node.children[index], value[index]) ?: return null
            edits.addAll(changed)
        }
        return edits
    }
    if (node.type == JsoncNodeType.OBJECT || node.type == JsoncNodeType.ARRAY ||
        value is JsonObject || value is JsonArray
    ) {
        return null
    }
    return if (sameJson(node.value, value)) {
        emptyList()
    } else {
        listOf(JsoncEdit(node.offset, node.length, serializeScalarJson(value)))
    }
}

private fun editField(
    text: String,
    location: List<Any>,
    value: JsonElement?,
    formattingOptions: FormattingOptions,
): String {
    val ast = if (value == null) null else parseTree(text)
    val node = ast?.let { findNodeAtLocation(it, location) }
    val edits = if (node != null && value != null) valueEdits(node, value) else null
    return applyEdits(text, edits ?: modify(text, location, value, formattingOptions))
}

internal fun changeDocument(tree: JsonObject, change: TokenChange): JsonObject {
    val parts = change.path.split('.')
    if (parts.any { it.isEmpty() || it.contains('.') || it.contains('{') || it.contains('}') }) {
        throw IllegalArgumentException("Invalid token or group name.")
    }
    for (i in 0 until parts.lastIndex) {
        if (parts[i].startsWith('$')) {
            throw IllegalArgumentException("Invalid token or group name.")
        }
    }
    val key = leafName(change.path)
    if (key.isEmpty() || key.any { it == '.' || it == '{' || it == '}' } ||
        (key.startsWith('$') && key != "\$root")
    ) {
        throw IllegalArgumentException("Invalid token or group name.")
    }
    var ancestor = tree as JsonElement?
    for (i in 0 until parts.lastIndex) {
        val obj = ancestor as? JsonObject
        if (obj != null && obj.containsKey("\$value")) {
            throw IllegalArgumentException("The parent group is missing.")
        }
        ancestor = obj?.get(parts[i])
        if (ancestor != null && ancestor !is JsonObject) {
            throw IllegalArgumentException("The parent group is missing.")
        }
    }
    val parent = nodeAt(tree, parentPath(change.path))
    if (!change.create && (parent !is JsonObject || parent.containsKey("\$value"))) {
        throw IllegalArgumentException("The parent group is missing.")
    }
    val existingObj = parent as? JsonObject
    if (existingObj != null && (existingObj.containsKey("\$value") || existingObj.containsKey("\$ref"))) {
        throw IllegalArgumentException("The parent group is missing.")
    }
    val exists = existingObj?.containsKey(key) == true
    if (change.create == exists) {
        throw IllegalArgumentException(
            if (change.create) "That name already exists in this group." else "The token no longer exists.",
        )
    }
    val current = existingObj?.get(key) as? JsonObject
    val token = LinkedHashMap<String, JsonElement>()
    if (current != null) token.putAll(current)
    for ((fieldKey, fieldVal) in change.node) {
        if (fieldVal == null) token.remove(fieldKey) else token[fieldKey] = fieldVal
    }
    if (change.node.containsKey("\$value")) token.remove("\$ref")
    if (change.inheritType) token.remove("\$type")
    val updatedToken = JsonObject(token)

    fun replaceAt(node: JsonObject, pathParts: List<String>, depth: Int): JsonObject {
        val next = LinkedHashMap<String, JsonElement>(node.size + 1)
        next.putAll(node)
        if (depth == pathParts.size - 1) {
            next[pathParts[depth]] = updatedToken
        } else {
            val child = node[pathParts[depth]] as? JsonObject ?: JsonObject(emptyMap())
            next[pathParts[depth]] = replaceAt(child, pathParts, depth + 1)
        }
        return JsonObject(next)
    }
    return replaceAt(tree, parts, 0)
}

internal fun editFile(source: ParsedFile, change: TokenChange): ParsedFile {
    val tree = changeDocument(source.tree, change)
    val location = change.path.split('.')
    val next = nodeAt(tree, change.path) as? JsonObject
        ?: throw IllegalStateException("Missing ${change.path}")
    val formattingOptions = formatOptions(source.text)
    var text = source.text
    if (change.create) {
        text = applyEdits(text, modify(text, location, next, formattingOptions))
    } else {
        val previous = nodeAt(source.tree, change.path) as? JsonObject
            ?: throw IllegalStateException("Missing ${change.path}")
        for (key in (previous.keys + next.keys)) {
            if (valueKey(previous[key]) != valueKey(next[key])) {
                text = editField(text, location + key, next[key], formattingOptions)
            }
        }
    }
    return if (text == source.text) source else requireParsedFile(source.path, text)
}

internal fun editableDefinitions(workspace: Workspace, path: String): List<TokenEntry> {
    val definitions = workspace.graph.definitions[path].orEmpty()
    if (definitions.size > 1 && path !in workspace.graph.equivalentDefinitions) {
        throw IllegalStateException("Choose a source file to edit $path. ${workspace.graph.issues[path]}")
    }
    return definitions
}

internal fun rebaseReferences(value: JsonElement, from: String, to: String): JsonElement {
    if (from == to) return value
    if (value is JsonArray) return JsonArray(value.map { rebaseReferences(it, from, to) })
    if (value !is JsonObject) return value
    val mapped = LinkedHashMap<String, JsonElement>(value.size)
    for ((key, item) in value) {
        val refStr = item.asJsonString()
        if (key == "\$ref" && refStr != null) {
            val target = tokenPointer(refStr, from)
            mapped[key] = JsonPrimitive(serializeTokenPointer(to, target.file, target.parts))
        } else {
            mapped[key] = rebaseReferences(item, from, to)
        }
    }
    return JsonObject(mapped)
}

private fun rebaseReferencesMap(
    node: Map<String, JsonElement?>,
    from: String,
    to: String,
): Map<String, JsonElement?> {
    if (from == to) return node
    val mapped = LinkedHashMap<String, JsonElement?>(node.size)
    for ((key, item) in node) {
        if (item == null) {
            mapped[key] = null
        } else {
            val refStr = item.asJsonString()
            if (key == "\$ref" && refStr != null) {
                val target = tokenPointer(refStr, from)
                mapped[key] = JsonPrimitive(serializeTokenPointer(to, target.file, target.parts))
            } else {
                mapped[key] = rebaseReferences(item, from, to)
            }
        }
    }
    return mapped
}

internal fun overrideToken(file: ParsedFile, token: TokenEntry, change: TokenChange): ParsedFile {
    val from = requireNotNull(token.inheritedSource) { "Missing inherited token source." }.file
    val original = LinkedHashMap<String, JsonElement>(token.authoredNode)
    original["\$value"]?.let { original["\$value"] = rebaseReferences(it, from, file.path) }
    original["\$ref"]?.asJsonString()?.let { ref ->
        val target = tokenPointer(ref, from)
        original["\$ref"] = JsonPrimitive(serializeTokenPointer(file.path, target.file, target.parts))
    }
    for ((key, value) in change.node) {
        if (value == null) original.remove(key) else original[key] = value
    }
    if (change.node.containsKey("\$value")) original.remove("\$ref")
    if (change.inheritType) original.remove("\$type")
    val options = formatOptions(file.text)
    val text = applyEdits(file.text, modify(file.text, change.path.split('.'), JsonObject(original), options))
    return requireParsedFile(file.path, text)
}

/** Reviews creating, editing, or overriding a single token definition. */
fun reviewEdit(workspace: Workspace, file: String, change: TokenChange): EngineReview {
    val source = workspace.files.firstOrNull { it.path == file }
        ?: throw IllegalArgumentException("Missing destination file.")
    val graph = workspace.graph
    if (change.create && (graph.tokens.containsKey(change.path) || graph.groups.containsKey(change.path))) {
        throw IllegalArgumentException("That name already exists in the workspace.")
    }
    if (!change.create && graph.tokens[change.path]?.file != file) {
        throw IllegalArgumentException("The token belongs to another file or no longer exists.")
    }
    val token = graph.tokens[change.path]
    val parent = graph.groups[parentPath(change.path)]
    if (change.create) {
        val segments = change.path.split('.')
        for (i in 1 until segments.size) {
            val prefix = segments.take(i).joinToString(".")
            if (graph.tokens.containsKey(prefix)) {
                throw IllegalArgumentException("Cannot create inside token $prefix.")
            }
        }
    } else if (parent?.files?.containsKey(file) != true &&
        !(token?.inheritedSource != null && parent?.definitionDetails?.containsKey(file) == true)
    ) {
        throw IllegalArgumentException("The destination file does not contain the parent group.")
    }
    val origins = if (change.create) emptyList() else editableDefinitions(workspace, change.path)
    val files = workspace.files.map { entry ->
        val definition = origins.firstOrNull { it.file == entry.path }
        if (definition == null && entry !== source) {
            entry
        } else {
            val local = change.copy(node = rebaseReferencesMap(change.node, file, entry.path))
            if (definition?.inheritedSource != null) overrideToken(entry, definition, local) else editFile(entry, local)
        }
    }
    val editedValues = if (change.node.containsKey("\$value") ||
        change.node.containsKey("\$type") ||
        change.inheritType
    ) {
        setOf(change.path)
    } else {
        emptySet()
    }
    return reviewFiles(workspace, files, editedValues, change.path)
}

private fun updateMetadataFile(
    workspace: Workspace,
    file: String,
    path: String,
    changes: MetadataChange,
): Triple<String, TokenEntry?, GroupDefinition?> {
    val source = workspace.files.firstOrNull { it.path == file }
        ?: throw IllegalArgumentException("Missing source file.")
    val token = workspace.graph.tokens[path]
    val group = workspace.graph.groups[path]?.definitionDetails?.get(file)
    if (if (token != null) token.file != file else group == null) {
        throw IllegalArgumentException("Choose the authored source of this token or group.")
    }
    val location = if (path.isEmpty()) emptyList() else path.split('.')
    val options = formatOptions(source.text)
    var text = if (token?.inheritedSource != null) {
        overrideToken(source, token, TokenChange(path, emptyMap(), create = false)).text
    } else {
        source.text
    }
    for ((key, value) in changes) {
        text = editField(text, location + key, value, options)
    }
    return Triple(text, token, group)
}

/** Reviews metadata edits (`$description`, `$type`, `$deprecated`, `$extensions`, etc.) on a token or group. */
fun reviewMetadata(
    workspace: Workspace,
    file: String,
    path: String,
    changes: MetadataChange,
): EngineReview {
    val (text, token, group) = updateMetadataFile(workspace, file, path, changes)
    val review = reviewSource(workspace, file, text, group != null && changes.containsKey("\$type"))
    return if (token != null) review.copy(path = path) else review
}

/** Reviews coordinated metadata updates across one or more files. */
fun reviewMetadataChanges(
    workspace: Workspace,
    path: String,
    changes: Map<String, MetadataChange>,
): EngineReview {
    if (changes.size == 1) {
        val entry = changes.entries.first()
        return reviewMetadata(workspace, entry.key, path, entry.value)
    }
    val files = workspace.files.map { file ->
        val patch = changes[file.path] ?: return@map file
        val (text, _, _) = updateMetadataFile(workspace, file.path, path, patch)
        requireParsedFile(file.path, text)
    }
    return reviewAffectedResolvers(
        workspace,
        reviewFiles(
            workspace = workspace,
            files = files,
            editedValues = emptySet(),
            path = path,
            rejectNewInvalid = true,
            previewValidation = true,
        ),
    )
}

internal fun reviewSourceChange(
    workspace: Workspace,
    file: String,
    text: String,
    previewValidation: Boolean,
): EngineReview {
    val previous = workspace.files.firstOrNull { it.path == file }
        ?: throw IllegalArgumentException("Missing source file.")
    val parsed = requireParsedFile(file, text)
    val files = workspace.files.map { if (it === previous) parsed else it }
    val changedPaths = linkedSetOf<String>()
    for ((path, entry) in workspace.graph.tokens) {
        if (entry.file != file) continue
        val before = nodeAt(previous.tree, path) as? JsonObject ?: continue
        val next = nodeAt(parsed.tree, path) as? JsonObject ?: continue
        if (listOf("\$value", "\$type", "\$ref").any { valueKey(next[it]) != valueKey(before[it]) }) {
            changedPaths.add(path)
        }
    }
    return reviewFiles(
        workspace = workspace,
        files = files,
        editedValues = changedPaths,
        path = "",
        rejectNewInvalid = true,
        previewValidation = previewValidation,
    )
}

/** Reviews replacing a source file's raw JSON text and evaluates affected resolvers. */
fun reviewSource(
    workspace: Workspace,
    file: String,
    text: String,
    previewValidation: Boolean = false,
    scope: ResolverReviewScope? = null,
): EngineReview {
    val next = reviewAffectedResolvers(
        workspace = workspace,
        review = reviewSourceChange(workspace, file, text, previewValidation),
        scope = scope,
    )
    if (!previewValidation && next.validationErrors.isNotEmpty()) {
        throw IllegalStateException(next.validationErrors.joinToString("\n"))
    }
    return next
}

internal fun chooseResolverInputs(
    model: CompiledResolver,
    requested: Map<String, String>,
): Map<String, String> {
    val (contexts, _) = resolverInputs(model, requested)
    val result = LinkedHashMap(contexts)
    for ((name, modifier) in model.modifiers) {
        val value = modifier.contexts.keys.firstOrNull()
        if (value != null && !result.containsKey(name)) {
            result[name] = value
        }
    }
    return result
}

private fun graphProblems(graph: TokenGraph, path: String): Set<String> {
    val issue = graph.issues[path]
    val result = linkedSetOf<String>()
    if (issue != null) result.addAll(referenceProblems(graph, path, issue))
    graph.validation[path]?.let { result.addAll(it) }
    return result
}

private fun inputKey(values: Map<String, String>): String =
    JsonArray(
        values.entries.sortedBy { it.key }.map { (k, v) ->
            JsonArray(listOf(JsonPrimitive(k), JsonPrimitive(v)))
        },
    ).toString()

private fun resolverSiteKey(site: ResolverOrigin): JsonArray =
    JsonArray(listOf(JsonPrimitive(site.file)) + site.parts.map(::JsonPrimitive))

private fun contributionSignature(contributions: List<ResolverContribution>?): JsonElement {
    if (contributions == null) return JsonNull
    return JsonArray(
        contributions.map { contribution ->
            val fieldsArray = JsonArray(
                contribution.fields.entries.map { (key, site) ->
                    JsonArray(listOf(JsonPrimitive(key), resolverSiteKey(site)))
                },
            )
            JsonArray(listOf(contribution.tree, resolverSiteKey(contribution.origin), fieldsArray))
        },
    )
}

internal fun equivalentResolverChoices(
    previous: CompiledResolver,
    next: CompiledResolver,
    name: String,
    preferred: String?,
): List<String> {
    val modifier = next.modifiers[name] ?: return emptyList()
    val before = previous.modifiers.values.firstOrNull { it.name.equals(name, ignoreCase = true) }
    val representatives = LinkedHashMap<String, String>()
    for ((choice, contributions) in modifier.contexts) {
        val previousChoice = before?.let { prev ->
            prev.contexts.keys.firstOrNull { it.equals(choice, ignoreCase = true) }
                ?: prev.defaultContext
                ?: prev.contexts.keys.firstOrNull()
        }
        val beforeContributions = previousChoice?.let { before.contexts[it] }
        val key = valueKey(
            JsonArray(
                listOf(
                    contributionSignature(beforeContributions),
                    contributionSignature(contributions),
                ),
            ),
        ) ?: ""
        if (choice == preferred || !representatives.containsKey(key)) {
            representatives[key] = choice
        }
    }
    return representatives.values.toList()
}

internal fun activeContextCombinations(
    previous: CompiledResolver,
    next: CompiledResolver,
    starting: Map<String, String>,
): Sequence<Map<String, String>> = sequence {
    val modifiers = next.order.filterIsInstance<ResolverModifier>().map { entry ->
        entry.name to equivalentResolverChoices(previous, next, entry.name, starting[entry.name])
    }
    val inputs = LinkedHashMap(starting)
    suspend fun SequenceScope<Map<String, String>>.visit(index: Int) {
        if (index >= modifiers.size) {
            yield(LinkedHashMap(inputs))
            return
        }
        val (name, choices) = modifiers[index]
        for (value in choices) {
            inputs[name] = value
            visit(index + 1)
        }
    }
    visit(0)
}

private fun appendResolverImpact(
    review: EngineReview,
    previous: CompiledResolver,
    next: CompiledResolver,
    scope: ResolverReviewScope,
    hasStructureDestination: Boolean,
): EngineReview {
    val active = scope.contexts.firstOrNull()
    val selected = chooseResolverInputs(next, active?.inputs ?: emptyMap())
    val contexts = scope.contexts.toMutableList()
    val explicit = contexts.mapTo(hashSetOf()) { inputKey(chooseResolverInputs(next, it.inputs)) }
    for (modifier in next.modifiers.values) {
        for (context in modifier.contexts.keys) {
            val variation = LinkedHashMap(selected)
            variation[modifier.name] = context
            if (explicit.add(inputKey(variation))) {
                contexts.add(
                    ReviewContextInput(
                        label = "${scope.labelPrefix ?: ""}${modifier.name} / $context",
                        inputs = variation,
                    ),
                )
            }
        }
    }
    val validationErrors = review.validationErrors.toMutableList()
    val contextImpact = mutableListOf<ContextImpactSection>()
    val graphCache = HashMap<String, TokenGraph>()
    val matchingKeys = hashSetOf<String>()

    fun inspectComposition(files: List<ParsedFile>): TokenGraph {
        val key = JsonArray(
            files.map { file ->
                JsonObject(mapOf("path" to JsonPrimitive(file.path), "tree" to file.tree))
            },
        ).toString()
        graphCache[key]?.let { return it }
        val graph = inspectDocuments(files)
        if (graphCache.size == 16) graphCache.clear()
        graphCache[key] = graph
        return graph
    }

    fun inspect(ctx: ReviewContextInput, showUnchanged: Boolean) {
        val before = resolveResolver(previous, chooseResolverInputs(previous, ctx.inputs), ::inspectComposition)
        val after = resolveResolver(next, chooseResolverInputs(next, ctx.inputs), ::inspectComposition)
        val changes = if (before.errors.isNotEmpty() || after.errors.isNotEmpty()) {
            emptyList()
        } else {
            compareContexts(before, after).filter {
                it.kind != "Invalid" || it.beforeProblem != it.afterProblem
            }
        }
        val sourceChanges = if (hasStructureDestination && review.structure != null &&
            before.errors.isEmpty() && after.errors.isEmpty()
        ) {
            review.structure.paths.mapNotNull { entry ->
                if (entry.from != entry.to) return@mapNotNull null
                val left = winningOrigins(before, entry.from).lastOrNull() ?: return@mapNotNull null
                val right = winningOrigins(after, entry.from).lastOrNull() ?: return@mapNotNull null
                val leftSite = JsonArray(
                    listOf(JsonPrimitive(left.file), JsonArray(left.parts.map(::JsonPrimitive))),
                )
                val rightSite = JsonArray(
                    listOf(JsonPrimitive(right.file), JsonArray(right.parts.map(::JsonPrimitive))),
                )
                if (leftSite == rightSite) return@mapNotNull null
                listOf(
                    entry.from,
                    left.set ?: left.context ?: left.file,
                    right.set ?: right.context ?: right.file,
                )
            }
        } else {
            emptyList()
        }
        val problems = mutableListOf<String>()
        for (path in (after.graph.issues.keys + after.graph.validation.keys)) {
            val existing = graphProblems(before.graph, path)
            for (problem in graphProblems(after.graph, path)) {
                if (problem !in existing) problems.add("$path · $problem")
            }
        }
        val existingDiagnostics = before.graph.documentDiagnostics.mapTo(hashSetOf()) { diagnosticKey(it) }
        for (issue in after.graph.documentDiagnostics) {
            if (issue.severity == "error" && diagnosticKey(issue) !in existingDiagnostics) {
                problems.add("${issue.tokenPath.orEmpty()} · ${issue.field} · ${issue.message}")
            }
        }
        if (!showUnchanged && changes.isEmpty() && sourceChanges.isEmpty() && problems.isEmpty()) return
        val impact = ContextImpactSection(label = ctx.label, errors = after.errors, changes = changes)
        if (!showUnchanged) {
            val key = JsonArray(
                listOf(
                    JsonArray(changes.map { wireJson.encodeToJsonElement(ReviewImpactItem.serializer(), it) }),
                    JsonArray(after.errors.map(::JsonPrimitive)),
                    JsonArray(problems.map(::JsonPrimitive)),
                    JsonArray(sourceChanges.map { JsonArray(it.map(::JsonPrimitive)) }),
                ),
            ).toString()
            if (!matchingKeys.add(key)) return
        }
        for (problem in problems) validationErrors.add("${ctx.label} · $problem")
        contextImpact.add(impact)
    }

    for (context in contexts) inspect(context, showUnchanged = true)
    for (combination in activeContextCombinations(previous, next, selected)) {
        val key = inputKey(combination)
        if (key in explicit) continue
        val alternatives = combination.entries.filter { (name, value) -> value != selected[name] }
        val altLabel = alternatives.joinToString(" · ") { (name, value) -> "$name / $value" }
        val label = "${scope.labelPrefix ?: ""}$altLabel".ifEmpty { scope.file }
        inspect(ReviewContextInput(label = label, inputs = combination), showUnchanged = false)
    }
    return review.copy(
        contextImpact = review.contextImpact + contextImpact,
        validationErrors = validationErrors.distinct(),
    )
}

/** Evaluates resolver manifests impacted by [review] and appends context impact and errors. */
fun reviewAffectedResolvers(
    workspace: Workspace,
    review: EngineReview,
    scope: ResolverReviewScope? = null,
    renamed: Pair<String, String>? = null,
): EngineReview = reviewAffectedResolvers(
    workspace = workspace,
    review = review,
    scope = scope,
    renamed = renamed,
    hasStructureDestination = false,
)

internal fun reviewAffectedResolvers(
    workspace: Workspace,
    review: EngineReview,
    scope: ResolverReviewScope? = null,
    renamed: Pair<String, String>? = null,
    hasStructureDestination: Boolean = false,
): EngineReview {
    val current = review.next.files.filter { it.parseIssue == null }
    val resolvers = current.filter(::isResolverFile)
    if (resolvers.isEmpty()) return review
    val previous = workspace.files.filter { it.parseIssue == null }
    val changed = workspaceChanges(workspace.files.map { Source(it.path, it.text) }, review.next.files)
        .mapTo(hashSetOf()) { it.path }
    var result = review
    for (manifest in resolvers) {
        val originalPath = if (manifest.path == renamed?.second) renamed.first else manifest.path
        val original = previous.firstOrNull { it.path == originalPath && isResolverFile(it) }
        val before = compileResolver(
            original ?: ParsedFile(manifest.path, "", newResolverDocument(manifest.path)),
            previous,
        )
        val after = compileResolver(manifest, current)
        if (manifest.path !in changed && (before.sourceFiles + after.sourceFiles).none { it in changed }) continue
        val display = if (scope?.file == manifest.path) {
            scope
        } else {
            ResolverReviewScope(
                file = manifest.path,
                labelPrefix = "${manifest.path} · ",
                contexts = listOf(ReviewContextInput(label = manifest.path, inputs = emptyMap())),
            )
        }
        result = appendResolverImpact(result, before, after, display, hasStructureDestination)
    }
    return result
}

internal fun sourceLocation(tree: JsonElement?, parts: List<String>): List<Any> {
    val location = mutableListOf<Any>()
    var current = tree
    for (key in parts) {
        location.add(if (current is JsonArray) key.toInt() else key)
        current = resolverValueAt(current, listOf(key))
    }
    return location
}

/** Reviews setting or inserting a value at [parts] inside a resolver or source file. */
fun reviewResolverValue(
    workspace: Workspace,
    file: String,
    parts: List<String>,
    value: JsonElement?,
    insert: Boolean = false,
): EngineReview {
    val source = workspace.files.firstOrNull { it.path == file }
        ?: throw IllegalArgumentException("Missing source file.")
    val location = sourceLocation(source.tree, parts)
    val text = applyEdits(
        source.text,
        modify(
            text = source.text,
            path = location,
            value = value,
            options = formatOptions(source.text),
            isArrayInsertion = insert,
        ),
    )
    return reviewSourceChange(workspace, file, text, previewValidation = true)
}

/** Returns true when changing [path] to [type] requires replacing an incompatible value or reference. */
fun needsBulkReplacement(graph: TokenGraph, path: String, type: String): Boolean {
    val token = graph.tokens[path] ?: throw IllegalArgumentException("Missing selected token.")
    val resolved = graph.resolved[path]
    return (token.referenceType != null && token.referenceType != type) ||
        firstValidationIssue(type, token.value, allowReferences = true) != null ||
        firstValidationIssue(type, resolved, allowReferences = false) != null
}

private fun replaceValueField(
    value: JsonElement,
    parts: List<String>,
    replacement: JsonElement,
    type: String?,
): Pair<JsonElement?, JsonElement> {
    if (parts.isEmpty()) return value to replacement
    val part = parts[0]
    val rest = parts.subList(1, parts.size)
    val childType = tokenFieldType(type, listOf(part))
    if (value is JsonArray && NON_NEG_INT_REGEX.matches(part)) {
        val index = part.toInt()
        if (index < value.size) {
            val (previous, updated) = replaceValueField(value[index], rest, replacement, childType)
            val list = value.toMutableList()
            list[index] = updated
            return previous to JsonArray(list)
        }
    }
    if (value is JsonObject && !value.containsKey("\$ref")) {
        if (rest.isEmpty() && part == "colorSpace" && value.containsKey("components")) {
            val nextSpace = replacement.asJsonString()
                ?: throw IllegalArgumentException("Choose a supported DTCG color space.")
            val beforeSpace = value["colorSpace"]
            val currentSpace = beforeSpace.asJsonString()
            if (currentSpace == nextSpace) return beforeSpace to value
            val converted = ColorMath.convertColor(value, nextSpace)
                ?: throw IllegalStateException("Repair the color before converting its color space.")
            val map = LinkedHashMap(value)
            map["colorSpace"] = JsonPrimitive(nextSpace)
            map["components"] = converted.components
            if (nextSpace != "srgb") {
                map.remove("hex")
            } else {
                ColorMath.colorHex(JsonObject(map))?.let { map["hex"] = JsonPrimitive(it) }
            }
            return beforeSpace to JsonObject(map)
        }
        if (!value.containsKey(part) && rest.isEmpty() && part in optionalValueFields(type)) {
            val map = LinkedHashMap(value)
            map[part] = replacement
            return null to JsonObject(map)
        }
        val child = value[part] ?: throw IllegalArgumentException("The field is missing.")
        val (previous, updated) = replaceValueField(child, rest, replacement, childType)
        val map = LinkedHashMap(value)
        map[part] = updated
        return previous to JsonObject(map)
    }
    throw IllegalArgumentException("The field is missing or is inside a reference.")
}

private fun roundDecimals(value: Double, decimals: Int): Double {
    if (!value.isFinite()) return value
    val clamped = decimals.coerceIn(0, 8)
    val factor = 10.0.pow(clamped)
    val rounded = round(value * factor) / factor
    return if (rounded == 0.0) 0.0 else rounded
}

private val durationUnitSet = setOf("ms", "s")
private val dimensionUnitSet = dtcgDimensionUnits + androidDimensionUnits

private fun convertNumericUnit(
    num: Double,
    fromUnit: String,
    toUnit: String,
    convertValue: Boolean,
    rootPx: Double,
    decimals: Int,
): Double {
    if (!convertValue || fromUnit == toUnit) return num
    val converted = when {
        fromUnit in durationUnitSet && toUnit in durationUnitSet -> when {
            fromUnit == "ms" && toUnit == "s" -> num / 1000.0
            fromUnit == "s" && toUnit == "ms" -> num * 1000.0
            else -> num
        }
        fromUnit in dimensionUnitSet && toUnit in dimensionUnitSet -> {
            val safeRoot = if (rootPx.isFinite() && rootPx > 0.0) rootPx else 16.0
            val asPx = if (fromUnit == "rem") num * safeRoot else num
            if (toUnit == "rem") asPx / safeRoot else asPx
        }
        else -> num
    }
    return roundDecimals(converted, decimals)
}

private fun transformQuantityValue(
    element: JsonElement,
    type: String?,
    edit: BulkEdit.ConvertUnit,
    rootCall: Boolean = true,
): JsonElement? {
    if (!rootCall && !edit.includeNested) return element
    if (isDimension(element)) {
        val obj = element as JsonObject
        val num = obj["value"].asFiniteDouble() ?: return element
        val unit = obj["unit"].asJsonString()?.lowercase() ?: return element
        val target = edit.targetUnit.trim().lowercase()
        val isDuration = type == "duration" || unit in durationUnitSet
        val matchesFamily = if (isDuration) target in durationUnitSet else target in dimensionUnitSet
        if (!matchesFamily) return element
        val nextNum = convertNumericUnit(num, unit, target, edit.convertValue, edit.rootPx, edit.decimals)
        val map = LinkedHashMap(obj)
        map["value"] = toJsonNumber(nextNum)
        map["unit"] = JsonPrimitive(target)
        return JsonObject(map)
    }
    if (element is JsonArray && edit.includeNested) {
        return JsonArray(
            element.mapIndexed { idx, child ->
                val childType = tokenFieldType(type, listOf(idx.toString()))
                transformQuantityValue(child, childType, edit, rootCall = false) ?: child
            },
        )
    }
    if (element is JsonObject && !element.containsKey("\$ref") && edit.includeNested) {
        val map = LinkedHashMap<String, JsonElement>(element.size)
        for ((k, v) in element) {
            val childType = tokenFieldType(type, listOf(k))
            map[k] = transformQuantityValue(v, childType, edit, rootCall = false) ?: v
        }
        return JsonObject(map)
    }
    return element
}

private fun applyMathScalar(num: Double, edit: BulkEdit.MathTransform): Double {
    val computed = when (edit.op) {
        "multiply" -> num * edit.operand
        "divide" -> {
            require(edit.operand != 0.0) { "Cannot divide by zero." }
            num / edit.operand
        }
        "add" -> num + edit.operand
        "subtract" -> num - edit.operand
        else -> num
    }
    val bounded = if (edit.op == "clamp" || edit.min != null || edit.max != null) {
        val lo = edit.min ?: Double.NEGATIVE_INFINITY
        val hi = edit.max ?: Double.POSITIVE_INFINITY
        require(lo <= hi) { "Minimum bound cannot exceed maximum bound." }
        computed.coerceIn(lo, hi)
    } else {
        computed
    }
    return roundDecimals(bounded, edit.decimals)
}

private fun transformMathValue(
    element: JsonElement,
    type: String?,
    edit: BulkEdit.MathTransform,
    rootCall: Boolean = true,
): JsonElement {
    if (!rootCall && !edit.includeNested) return element
    if ((type == null || type == "number") && element.asFiniteDouble() != null) {
        return toJsonNumber(applyMathScalar(element.asFiniteDouble()!!, edit))
    }
    if ((type == null || type == "dimension" || type == "duration") && isDimension(element)) {
        val obj = element as JsonObject
        val num = obj["value"].asFiniteDouble() ?: return element
        val map = LinkedHashMap(obj)
        map["value"] = toJsonNumber(applyMathScalar(num, edit))
        return JsonObject(map)
    }
    if (element is JsonArray && edit.includeNested) {
        return JsonArray(
            element.mapIndexed { idx, child ->
                val childType = tokenFieldType(type, listOf(idx.toString()))
                transformMathValue(child, childType, edit, rootCall = false)
            },
        )
    }
    if (element is JsonObject && !element.containsKey("\$ref") && edit.includeNested) {
        val map = LinkedHashMap<String, JsonElement>(element.size)
        for ((k, v) in element) {
            val childType = tokenFieldType(type, listOf(k))
            map[k] = transformMathValue(v, childType, edit, rootCall = false)
        }
        return JsonObject(map)
    }
    return element
}

private fun applyColorTransformSingle(colorObj: JsonObject, edit: BulkEdit.ColorTransform): JsonObject {
    val currentSpace = colorObj["colorSpace"].asJsonString() ?: return colorObj
    var nextMap = LinkedHashMap(colorObj)
    when (edit.mode) {
        "convertSpace" -> {
            val targetSpace = edit.targetSpace?.takeIf { it.isNotEmpty() } ?: currentSpace
            if (targetSpace != currentSpace) {
                val converted = ColorMath.convertColor(colorObj, targetSpace)
                    ?: throw IllegalStateException("Repair the color before converting its color space.")
                nextMap["colorSpace"] = JsonPrimitive(targetSpace)
                nextMap["components"] = converted.components
                if (targetSpace != "srgb" && edit.hexMode != "generate") nextMap.remove("hex")
            }
        }
        "adjust" -> {
            val oklch = ColorMath.convertColor(colorObj, "oklch")
                ?: throw IllegalStateException("Repair the color before adjusting channels.")
            val comps = oklch.components
            val lRaw = comps[0].asFiniteDouble() ?: 0.0
            val cRaw = comps[1].asFiniteDouble() ?: 0.0
            val hRaw = comps[2].asFiniteDouble()
            val nextL = (lRaw + edit.lightnessDelta).coerceIn(0.0, 1.0)
            val nextC = (cRaw * edit.chromaScale).coerceAtLeast(0.0)
            val nextH = if (hRaw == null) null else (((hRaw + edit.hueDelta) % 360.0) + 360.0) % 360.0
            val adjustedOklch = JsonObject(
                mapOf(
                    "colorSpace" to JsonPrimitive("oklch"),
                    "components" to JsonArray(
                        listOf(
                            toJsonNumber(roundDecimals(nextL, 6)),
                            toJsonNumber(roundDecimals(nextC, 6)),
                            if (nextH == null) JsonPrimitive("none") else toJsonNumber(roundDecimals(nextH, 4)),
                        ),
                    ),
                ),
            )
            val destSpace = edit.targetSpace?.takeIf { it.isNotEmpty() } ?: currentSpace
            val converted = if (destSpace == "oklch") {
                ColorMath.convertColor(adjustedOklch, "oklch")
            } else {
                ColorMath.convertColor(adjustedOklch, destSpace)
            } ?: return colorObj
            nextMap["colorSpace"] = JsonPrimitive(destSpace)
            nextMap["components"] = converted.components
            if (destSpace != "srgb") nextMap.remove("hex")
        }
    }
    when (edit.alphaMode) {
        "set" -> {
            val a = edit.alpha?.coerceIn(0.0, 1.0)
            if (a != null) {
                if (a >= 1.0) nextMap.remove("alpha") else nextMap["alpha"] = toJsonNumber(roundDecimals(a, 4))
            }
        }
        "multiply" -> {
            val existing = nextMap["alpha"].asFiniteDouble() ?: 1.0
            val scaled = (existing * (edit.alpha ?: 1.0)).coerceIn(0.0, 1.0)
            if (scaled >= 1.0) nextMap.remove("alpha") else nextMap["alpha"] = toJsonNumber(roundDecimals(scaled, 4))
        }
        "clear" -> nextMap.remove("alpha")
    }
    val finalSpace = nextMap["colorSpace"].asJsonString()
    when (edit.hexMode) {
        "remove" -> nextMap.remove("hex")
        "generate" -> {
            val srgbObj = if (finalSpace == "srgb") {
                JsonObject(nextMap)
            } else {
                ColorMath.convertColor(JsonObject(nextMap), "srgb")?.let { conv ->
                    JsonObject(mapOf("colorSpace" to JsonPrimitive("srgb"), "components" to conv.components))
                }
            }
            val hex = srgbObj?.let { ColorMath.colorHex(it) }
            if (hex != null) nextMap["hex"] = JsonPrimitive(hex)
        }
        else -> if (finalSpace == "srgb" && nextMap.containsKey("hex")) {
            ColorMath.colorHex(JsonObject(nextMap))?.let { nextMap["hex"] = JsonPrimitive(it) }
        }
    }
    return JsonObject(nextMap)
}

private fun transformColorValue(
    element: JsonElement,
    edit: BulkEdit.ColorTransform,
    rootCall: Boolean = true,
): JsonElement {
    if (!rootCall && !edit.includeNested) return element
    if (element is JsonObject && element.containsKey("colorSpace") && element["components"] is JsonArray) {
        return applyColorTransformSingle(element, edit)
    }
    if (element is JsonArray && edit.includeNested) {
        return JsonArray(element.map { transformColorValue(it, edit, rootCall = false) })
    }
    if (element is JsonObject && !element.containsKey("\$ref") && edit.includeNested) {
        val map = LinkedHashMap<String, JsonElement>(element.size)
        for ((k, v) in element) {
            map[k] = transformColorValue(v, edit, rootCall = false)
        }
        return JsonObject(map)
    }
    return element
}

private fun retargetAliasTree(
    element: JsonElement,
    find: String,
    replace: String,
    regex: Regex?,
    tokenFile: String,
): JsonElement {
    if (element is JsonArray) {
        return JsonArray(element.map { retargetAliasTree(it, find, replace, regex, tokenFile) })
    }
    if (element is JsonObject) {
        val map = LinkedHashMap<String, JsonElement>(element.size)
        for ((k, v) in element) {
            val strVal = v.asJsonString()
            if (k == "\$ref" && strVal != null && '#' in strVal) {
                val rewritten = try {
                    val ptr = tokenPointer(strVal, tokenFile)
                    val joined = ptr.parts.joinToString(".")
                    val updatedJoined = if (regex != null) {
                        regex.replace(joined, replace)
                    } else {
                        joined.replace(find, replace)
                    }
                    if (updatedJoined == joined) {
                        strVal
                    } else {
                        serializeTokenPointer(tokenFile, ptr.file, updatedJoined.split('.'))
                    }
                } catch (_: Throwable) {
                    strVal
                }
                map[k] = JsonPrimitive(rewritten)
            } else {
                map[k] = retargetAliasTree(v, find, replace, regex, tokenFile)
            }
        }
        return JsonObject(map)
    }
    val strVal = element.asJsonString()
    if (strVal != null && strVal.startsWith("{") && strVal.endsWith("}")) {
        val inner = strVal.substring(1, strVal.length - 1)
        val updated = if (regex != null) regex.replace(inner, replace) else inner.replace(find, replace)
        return JsonPrimitive("{$updated}")
    }
    return element
}

/** Reviews a bulk value, description, type, unit, math, color, alias, or metadata edit across [selection]. */
fun reviewBulkEdit(
    workspace: Workspace,
    selection: List<String>,
    edit: BulkEdit,
    scope: ResolverBulkScope? = null,
): EngineReview {
    val graph = scope?.resolution?.graph ?: workspace.graph
    val paths = selection.distinct()
    val selectionSet = paths.toHashSet()
    val pointer = (edit as? BulkEdit.Value)?.pointer
    if (!pointer.isNullOrEmpty() &&
        (!pointer.startsWith('/') || INVALID_POINTER_ESCAPE_REGEX.containsMatchIn(pointer))
    ) {
        throw IllegalArgumentException("Enter a JSON Pointer such as /width/value.")
    }
    if (edit is BulkEdit.Type && edit.value.isNotEmpty() && edit.value !in dtcgTypes) {
        throw IllegalArgumentException("Choose a DTCG token type.")
    }
    if (edit is BulkEdit.ConvertUnit && edit.targetUnit.isBlank()) {
        throw IllegalArgumentException("Choose a target unit.")
    }
    if (edit is BulkEdit.MathTransform && edit.op == "divide" && edit.operand == 0.0) {
        throw IllegalArgumentException("Cannot divide by zero.")
    }
    if (edit is BulkEdit.RetargetAliases && edit.find.isEmpty()) {
        throw IllegalArgumentException("Enter text to find in aliases.")
    }
    val retargetRegex = if (edit is BulkEdit.RetargetAliases && edit.regex) Regex(edit.find) else null
    val descRegex = if (edit is BulkEdit.Description && edit.regex && edit.find.isNotEmpty()) Regex(edit.find) else null
    val parts = if (pointer.isNullOrEmpty()) {
        emptyList()
    } else {
        pointer.substring(1).split('/').map { it.replace("~1", "/").replace("~0", "~") }
    }
    val records = mutableListOf<BulkRecord>()
    val errors = mutableListOf<String>()
    val changes = LinkedHashMap<String, LinkedHashMap<String, PendingBulkEdit>>()
    val sources = workspace.files.associateBy { it.path }
    val label = when (edit) {
        is BulkEdit.Description -> "Description"
        is BulkEdit.Type -> "Token type"
        is BulkEdit.Value -> if (!pointer.isNullOrEmpty()) pointer else "Token value"
        is BulkEdit.ConvertUnit -> "Unit (${edit.targetUnit})"
        is BulkEdit.MathTransform -> "Math (${edit.op})"
        is BulkEdit.ColorTransform -> "Color transform"
        is BulkEdit.UnlinkAliases -> "Unlink aliases"
        is BulkEdit.RetargetAliases -> "Retarget aliases"
        is BulkEdit.Metadata -> "Token metadata"
    }

    for (path in paths) {
        try {
            val token = graph.tokens[path] ?: throw IllegalArgumentException("Missing selected token.")
            val origin = scope?.let { winningOrigins(it.resolution, path).lastOrNull() }
            if (scope != null && (origin == null || token.inheritedSource != null)) {
                throw IllegalStateException("Open the source definition to edit this token.")
            }
            val file = origin?.file ?: token.file
            val location = origin?.parts ?: path.split('.')
            var before: JsonElement?
            val node: LinkedHashMap<String, JsonElement?>
            var after: JsonElement?
            var inheritType = false
            when (edit) {
                is BulkEdit.Description -> {
                    before = token.authoredNode["\$description"]
                    val prevStr = before?.asJsonString().orEmpty()
                    val nextStr = when (edit.mode) {
                        "clear" -> ""
                        "prefix" -> if (prevStr.isEmpty()) edit.value else edit.value + prevStr
                        "suffix" -> if (prevStr.isEmpty()) edit.value else prevStr + edit.value
                        "replace" -> if (edit.find.isEmpty()) prevStr
                        else if (descRegex != null) descRegex.replace(prevStr, edit.value)
                        else prevStr.replace(edit.find, edit.value)
                        else -> edit.value
                    }
                    val nextDesc = nextStr.takeIf { it.isNotEmpty() }?.let(::JsonPrimitive)
                    node = linkedMapOf("\$description" to nextDesc)
                    after = nextDesc
                }
                is BulkEdit.Type -> {
                    before = token.type?.let(::JsonPrimitive)
                    if (edit.value.isEmpty()) {
                        inheritType = true
                        after = null
                        node = linkedMapOf("\$type" to null)
                    } else {
                        after = JsonPrimitive(edit.value)
                        node = linkedMapOf("\$type" to JsonPrimitive(edit.value))
                        if (edit.replacement != null && needsBulkReplacement(graph, path, edit.value)) {
                            before = token.value
                            val rebased = edit.referenceFile?.let {
                                rebaseReferences(edit.replacement, it, token.file)
                            } ?: edit.replacement
                            after = rebased
                            node["\$value"] = rebased
                        }
                    }
                }
                is BulkEdit.Value -> {
                    if (parts.isNotEmpty()) {
                        val linked = referenceLabel(token.value) != null || !token.authoredNode.containsKey("\$value")
                        val literal = if (edit.replaceLinks && linked) {
                            graph.resolved[path]
                        } else {
                            token.authoredNode["\$value"]
                        }
                        if (tokenFieldType(token.type, parts) == null || literal == null) {
                            throw IllegalStateException("The field is unavailable for this authored value.")
                        }
                        val usable = if (token.inheritedSource != null && !(edit.replaceLinks && linked)) {
                            rebaseReferences(literal, token.inheritedSource.file, token.file)
                        } else {
                            literal
                        }
                        val rebased = edit.referenceFile?.let {
                            rebaseReferences(edit.value, it, token.file)
                        } ?: edit.value
                        val updated = replaceValueField(usable, parts, rebased, token.type)
                        after = if (parts.lastOrNull() == "colorSpace") updated.second else rebased
                        before = if (linked) {
                            token.value
                        } else if (parts.lastOrNull() == "colorSpace") {
                            usable
                        } else {
                            updated.first
                        }
                        node = linkedMapOf("\$value" to updated.second)
                    } else {
                        before = token.value
                        val rebased = edit.referenceFile?.let {
                            rebaseReferences(edit.value, it, token.file)
                        } ?: edit.value
                        after = rebased
                        node = linkedMapOf("\$value" to rebased)
                    }
                }
                is BulkEdit.ConvertUnit -> {
                    val linked = isReferenceValue(token.value) || !token.authoredNode.containsKey("\$value")
                    if (linked && !edit.replaceLinks) continue
                    val baseVal = if (linked) graph.resolved[path] else token.authoredNode["\$value"]
                    if (baseVal == null) continue
                    val rebased = if (token.inheritedSource != null && !linked) {
                        rebaseReferences(baseVal, token.inheritedSource.file, token.file)
                    } else {
                        baseVal
                    }
                    val updated = transformQuantityValue(rebased, token.type, edit) ?: continue
                    before = token.value
                    after = updated
                    node = linkedMapOf("\$value" to updated)
                }
                is BulkEdit.MathTransform -> {
                    val linked = isReferenceValue(token.value) || !token.authoredNode.containsKey("\$value")
                    if (linked && !edit.replaceLinks) continue
                    val baseVal = if (linked) graph.resolved[path] else token.authoredNode["\$value"]
                    if (baseVal == null) continue
                    val rebased = if (token.inheritedSource != null && !linked) {
                        rebaseReferences(baseVal, token.inheritedSource.file, token.file)
                    } else {
                        baseVal
                    }
                    val updated = transformMathValue(rebased, token.type, edit)
                    before = token.value
                    after = updated
                    node = linkedMapOf("\$value" to updated)
                }
                is BulkEdit.ColorTransform -> {
                    val linked = isReferenceValue(token.value) || !token.authoredNode.containsKey("\$value")
                    if (linked && !edit.replaceLinks) continue
                    val baseVal = if (linked) graph.resolved[path] else token.authoredNode["\$value"]
                    if (baseVal == null) continue
                    val rebased = if (token.inheritedSource != null && !linked) {
                        rebaseReferences(baseVal, token.inheritedSource.file, token.file)
                    } else {
                        baseVal
                    }
                    val updated = transformColorValue(rebased, edit)
                    before = token.value
                    after = updated
                    node = linkedMapOf("\$value" to updated)
                }
                is BulkEdit.UnlinkAliases -> {
                    val resolved = graph.resolved[path] ?: continue
                    val authored = token.authoredNode["\$value"]
                    val hasWholeAlias = isReferenceValue(token.value) || authored == null
                    val nextVal = when {
                        hasWholeAlias -> resolved
                        edit.includeSubfields -> {
                            // Materialize resolved subfields only if value differs from authored
                            resolved
                        }
                        else -> token.value
                    }
                    before = token.value
                    after = nextVal
                    node = linkedMapOf("\$value" to nextVal)
                }
                is BulkEdit.RetargetAliases -> {
                    val authored = token.authoredNode["\$value"] ?: token.value
                    val baseVal = if (token.inheritedSource != null) {
                        rebaseReferences(authored, token.inheritedSource.file, token.file)
                    } else {
                        authored
                    }
                    val updated = retargetAliasTree(baseVal, edit.find, edit.replace, retargetRegex, token.file)
                    before = token.value
                    after = updated
                    node = linkedMapOf("\$value" to updated)
                }
                is BulkEdit.Metadata -> {
                    node = linkedMapOf()
                    when (edit.deprecatedMode) {
                        "clear" -> node["\$deprecated"] = null
                        "false" -> node["\$deprecated"] = JsonPrimitive(false)
                        "true" -> node["\$deprecated"] = JsonPrimitive(true)
                        "reason" -> node["\$deprecated"] = JsonPrimitive(edit.deprecatedReason)
                    }
                    val ns = edit.extensionNamespace.trim()
                    if (ns.isNotEmpty() && edit.extensionMode != "keep") {
                        val existingExt = (token.authoredNode["\$extensions"] as? JsonObject) ?: JsonObject(emptyMap())
                        val nextExt = LinkedHashMap(existingExt)
                        when (edit.extensionMode) {
                            "remove" -> nextExt.remove(ns)
                            "set" -> if (edit.extensionValue != null) nextExt[ns] = edit.extensionValue
                            "merge" -> {
                                val prevEntry = existingExt[ns] as? JsonObject
                                val addEntry = edit.extensionValue as? JsonObject
                                if (prevEntry != null && addEntry != null) {
                                    nextExt[ns] = JsonObject(prevEntry + addEntry)
                                } else if (edit.extensionValue != null) {
                                    nextExt[ns] = edit.extensionValue
                                }
                            }
                        }
                        node["\$extensions"] = if (nextExt.isEmpty()) null else JsonObject(nextExt)
                    }
                    if (node.isEmpty()) continue
                    before = token.authoredNode
                    val previewMap = LinkedHashMap(token.authoredNode)
                    for ((k, v) in node) if (v == null) previewMap.remove(k) else previewMap[k] = v
                    after = JsonObject(previewMap)
                }
            }
            val typeMatches = edit !is BulkEdit.Type ||
                (if (inheritType) !token.authoredNode.containsKey("\$type") else token.type == edit.value)
            if (valueKey(before) == valueKey(after) && typeMatches) {
                continue
            }
            val authoredVal = node["\$value"]
            if (scope != null && origin != null && authoredVal != null) {
                val original = resolverValueAt(sources[file]?.tree, location)
                node["\$value"] = authoredResolverValue(
                    resolution = scope.resolution,
                    resolverFile = scope.review.file,
                    file = file,
                    value = authoredVal,
                    previous = token.authoredNode["\$value"],
                    authored = (original as? JsonObject)?.get("\$value"),
                )
            }
            val origins = if (scope != null) listOf(token) else editableDefinitions(workspace, path)
            for (definition in origins) {
                val destination = if (scope != null) file else definition.file
                val local = if (scope != null) node else rebaseReferencesMap(node, file, destination)
                val group = changes.getOrPut(destination) { linkedMapOf() }
                val key = if (scope != null) JsonArray(location.map(::JsonPrimitive)).toString() else path
                val existing = group[key]
                if (existing != null && valueKeyMap(existing.change.node) != valueKeyMap(local)) {
                    throw IllegalStateException(
                        "These tokens share a source definition and require different edits. " +
                            "Edit the definition directly.",
                    )
                }
                if (existing == null) {
                    val tokenChange = TokenChange(path, local, create = false, inheritType = inheritType)
                    group[key] = PendingBulkEdit(tokenChange, location)
                }
            }
            records.add(BulkRecord(path = path, before = before, after = after))

            if (edit is BulkEdit.Type && edit.updateConsumers && edit.value.isNotEmpty()) {
                val oldType = token.type
                for ((consumerPath, links) in graph.links) {
                    if (consumerPath in selectionSet) continue
                    val consumer = graph.tokens[consumerPath] ?: continue
                    val consumerLinksTarget = links.any { it.kind == "alias" && it.target == path }
                    if (!consumerLinksTarget) continue
                    if (consumer.authoredNode["\$type"]?.asJsonString() != oldType) continue
                    if (scope != null && consumer.inheritedSource != null) continue
                    val cNode = linkedMapOf<String, JsonElement?>("\$type" to JsonPrimitive(edit.value))
                    val cOrigin = scope?.let { winningOrigins(it.resolution, consumerPath).lastOrNull() }
                    val cDest = cOrigin?.file ?: consumer.file
                    val cLoc = cOrigin?.parts ?: consumerPath.split('.')
                    val cKey = if (scope != null) JsonArray(cLoc.map(::JsonPrimitive)).toString() else consumerPath
                    val cGroup = changes.getOrPut(cDest) { linkedMapOf() }
                    if (!cGroup.containsKey(cKey)) {
                        cGroup[cKey] = PendingBulkEdit(TokenChange(consumerPath, cNode, create = false), cLoc)
                        records.add(
                            BulkRecord(
                                path = consumerPath,
                                before = oldType?.let(::JsonPrimitive),
                                after = JsonPrimitive(edit.value),
                            ),
                        )
                    }
                }
            }
        } catch (failure: Throwable) {
            errors.add("$path · ${errorMessage(failure)}")
        }
    }
    if (records.isEmpty()) {
        throw IllegalStateException(
            if (errors.isNotEmpty()) errors.joinToString("\n") else "No matching tokens were changed.",
        )
    }

    val files = workspace.files.map { file ->
        val updates = changes[file.path] ?: return@map file
        val ast = parseTree(file.text) ?: throw IllegalStateException("Missing source document.")
        val formattingOptions = formatOptions(file.text)
        val edits = updates.values.mapNotNull { (change, location) ->
            val token = if (scope != null) {
                graph.tokens[change.path]
            } else {
                graph.sourceTokens[file.path]?.get(change.path)
            }
            if (token?.inheritedSource != null) return@mapNotNull null
            val sourcePath = mutableListOf<Any>()
            for (key in location) {
                val parent = findNodeAtLocation(ast, sourcePath)
                sourcePath.add(if (parent?.type == JsoncNodeType.ARRAY) key.toInt() else key)
            }
            val node = findNodeAtLocation(ast, sourcePath)
                ?: throw IllegalStateException("Missing ${change.path}")
            val original = file.text.substring(node.offset, node.offset + node.length)
            val indent = lineIndent(file.text, node.offset)
            val sourceLines = splitLinesKeepingNewline(original)
            var text = sourceLines.mapIndexed { index, line ->
                if (index > 0 && line.startsWith(indent)) line.substring(indent.length) else line
            }.joinToString("")
            for ((key, value) in change.node) {
                text = editField(text, listOf(key), value, formattingOptions)
            }
            if (change.node.containsKey("\$value")) {
                text = applyEdits(text, modify(text, listOf("\$ref"), null, formattingOptions))
            }
            JsoncEdit(node.offset, node.length, text.replace("\n", "\n$indent"))
        }
        val text = applyEdits(file.text, edits)
        var source = requireParsedFile(file.path, text)
        for ((change, _) in updates.values) {
            val token = if (scope != null) {
                graph.tokens[change.path]
            } else {
                graph.sourceTokens[file.path]?.get(change.path)
            }
            if (token?.inheritedSource != null) {
                source = overrideToken(source, token, change)
            }
        }
        source
    }

    val strictValues = if (scope != null ||
        edit is BulkEdit.Description ||
        edit is BulkEdit.Metadata ||
        edit is BulkEdit.RetargetAliases ||
        !pointer.isNullOrEmpty()
    ) {
        emptySet()
    } else {
        records.mapTo(hashSetOf()) { it.path }
    }
    var review = reviewFiles(workspace, files, strictValues, "", previewValidation = true)
    if (scope != null) review = reviewAffectedResolvers(workspace, review, scope.review)
    if (!pointer.isNullOrEmpty() && scope == null) {
        val field = "\$value$pointer"
        for ((path, _, _) in records) {
            val previous = linkedSetOf<String>()
            workspace.graph.validation[path]?.let { previous.addAll(it) }
            workspace.graph.referenceIssues[path]?.values?.let { previous.addAll(it) }
            val problems = review.next.graph.validation[path].orEmpty() +
                review.next.graph.referenceIssues[path]?.values.orEmpty()
            for (problem in problems) {
                val location = problem.substringBefore(" · ")
                if (problem !in previous || location == field || location.startsWith("$field/")) {
                    errors.add("$path · $problem")
                }
            }
        }
    }
    val bulkRecords = records.map { rec ->
        val map = linkedMapOf<String, JsonElement>("path" to JsonPrimitive(rec.path))
        rec.before?.let { map["before"] = it }
        rec.after?.let { map["after"] = it }
        JsonObject(map)
    }
    val bulkJson = JsonObject(
        linkedMapOf(
            "label" to JsonPrimitive(label),
            "selected" to JsonPrimitive(paths.size),
            "records" to JsonArray(bulkRecords),
        ),
    )
    return review.copy(
        bulk = bulkJson,
        validationErrors = (errors + review.validationErrors).distinct(),
    )
}
