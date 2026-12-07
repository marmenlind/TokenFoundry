package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.ReviewImpactItem
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

const val RESOLVER_VERSION = "2025.10"
const val RESOLVER_SCHEMA = "https://www.designtokens.org/schemas/2025.10/resolver.json"

private val SCHEMA_SUFFIX_REGEX = Regex("/resolver\\.json(?:[#?].*)?$")
private val ARRAY_INDEX_REGEX = Regex("^(0|[1-9][0-9]*)$")
private val INVALID_TILDE_ESCAPE_REGEX = Regex("~(?![01])")

data class ResolverOrigin(
    val file: String,
    val parts: List<String> = emptyList(),
    val set: String? = null,
    val modifier: String? = null,
    val context: String? = null,
)

data class ResolverIssue(
    val file: String,
    val parts: List<String> = emptyList(),
    val message: String,
    val severity: String = "error",
)

data class ResolverContribution(
    val tree: JsonObject,
    val origin: ResolverOrigin,
    val fields: Map<String, ResolverOrigin>,
)

sealed interface ResolverEntry {
    val name: String
}

data class ResolverSet(
    override val name: String,
    val sources: List<ResolverContribution>,
    val sourceSite: ResolverOrigin? = null,
) : ResolverEntry

data class ResolverModifier(
    override val name: String,
    val contexts: Map<String, List<ResolverContribution>>,
    val contextSites: Map<String, ResolverOrigin>,
    val defaultContext: String? = null,
) : ResolverEntry

data class CompiledResolver(
    val file: String,
    val issues: List<ResolverIssue>,
    val order: List<ResolverEntry>,
    val sets: Map<String, ResolverSet>,
    val modifiers: Map<String, ResolverModifier>,
    val sourceFiles: Set<String>,
)

data class ResolverLayer(
    val set: String? = null,
    val option: Pair<String, String>? = null,
)

data class ResolverResolution(
    val graph: TokenGraph,
    val origins: Map<String, List<ResolverOrigin>>,
    val errors: List<String>,
    val inputs: Map<String, String>,
    val file: String = "",
    val tree: JsonObject = JsonObject(emptyMap()),
)

data class ResolverPlan(
    val file: String,
    val contexts: Map<String, String>,
    val errors: List<String>,
    val contributions: List<ResolverContribution>,
)

private data class LocatedValue(
    val site: ResolverOrigin,
    val value: JsonElement?,
)

private data class ObjectSite(
    val value: JsonObject,
    val site: ResolverOrigin,
    val fields: Map<String, ResolverOrigin>,
)

private sealed interface MergeNode {
    fun toJson(): JsonElement

    class GroupNode(
        val entries: LinkedHashMap<String, MergeNode> = linkedMapOf(),
    ) : MergeNode {
        override fun toJson(): JsonElement =
            JsonObject(entries.mapValues { it.value.toJson() })
    }

    class LeafNode(val value: JsonElement) : MergeNode {
        override fun toJson(): JsonElement = value
    }
}

fun isResolverPath(path: String): Boolean =
    path.lowercase().endsWith(".resolver.json")

fun isResolverFile(file: ParsedFile): Boolean {
    if (isResolverPath(file.path)) return true
    val schema = jsonString(file.tree["\$schema"])
    if (schema != null && SCHEMA_SUFFIX_REGEX.containsMatchIn(schema)) return true
    return file.tree["resolutionOrder"] is JsonArray && jsonString(file.tree["version"]) != null
}

fun newResolverDocument(name: String): JsonObject = JsonObject(
    linkedMapOf(
        "\$schema" to JsonPrimitive(RESOLVER_SCHEMA),
        "name" to JsonPrimitive(name),
        "version" to JsonPrimitive(RESOLVER_VERSION),
        "sets" to JsonObject(emptyMap()),
        "modifiers" to JsonObject(emptyMap()),
        "resolutionOrder" to JsonArray(emptyList()),
    ),
)

fun resolverValueAt(tree: JsonElement?, parts: List<String>): JsonElement? {
    var node: JsonElement? = tree
    for (key in parts) {
        node = when (node) {
            is JsonArray -> {
                if (!ARRAY_INDEX_REGEX.matches(key)) return null
                val index = key.toIntOrNull() ?: return null
                if (index in node.indices) node[index] else null
            }
            is JsonObject -> node[key]
            else -> null
        }
        if (node == null) return null
    }
    return node
}

fun resolverLayer(model: CompiledResolver, layer: ResolverLayer): CompiledResolver? {
    val set = layer.set?.let { model.sets[it] }
    if (set != null) {
        return model.copy(order = listOf(set), modifiers = emptyMap())
    }
    val option = layer.option ?: return null
    val modifier = model.modifiers[option.first] ?: return null
    if (!modifier.contexts.containsKey(option.second)) return null
    val scopedModifier = modifier.copy(defaultContext = option.second)
    return model.copy(
        order = listOf(scopedModifier),
        modifiers = mapOf(modifier.name to scopedModifier),
    )
}

fun emptyLayerSite(
    model: CompiledResolver,
    layer: ResolverLayer,
    files: List<ParsedFile>,
): ResolverOrigin? {
    val site = when {
        layer.set != null -> model.sets[layer.set]?.sourceSite
        layer.option != null -> model.modifiers[layer.option.first]?.contextSites?.get(layer.option.second)
        else -> null
    } ?: return null
    val tree = files.firstOrNull { it.path == site.file }?.tree
    val value = resolverValueAt(tree, site.parts)
    return if (value is JsonArray && value.isEmpty()) site.copy(parts = site.parts + "0") else null
}

fun compileResolver(file: ParsedFile, allFiles: List<ParsedFile>): CompiledResolver {
    val root = ResolverOrigin(file = file.path)
    val trees = allFiles.associate { it.path to it.tree }
    val manifests = allFiles.filter(::isResolverFile).mapTo(linkedSetOf()) { it.path }
    manifests.add(file.path)
    val issues = linkedMapOf<String, ResolverIssue>()
    val sourceFiles = linkedSetOf(file.path)
    val order = mutableListOf<ResolverEntry>()
    val sets = linkedMapOf<String, ResolverSet>()
    val modifiers = linkedMapOf<String, ResolverModifier>()

    fun report(site: ResolverOrigin, message: String, severity: String = "error") {
        val dedupeKey = "${siteKey(site)}|$message"
        issues[dedupeKey] = ResolverIssue(
            file = site.file,
            parts = site.parts,
            message = message,
            severity = severity,
        )
    }

    fun resolveObject(
        located: LocatedValue,
        inOrder: Boolean,
        active: Set<String> = emptySet(),
    ): ObjectSite? {
        val value = located.value
        val site = located.site
        if (value !is JsonObject) {
            report(site, "Expected an object.")
            return null
        }
        val fieldSites = linkedMapOf<String, ResolverOrigin>()
        for (field in value.keys) {
            if (field != "\$ref") {
                fieldSites[field] = childSite(site, field)
            }
        }
        if (!value.containsKey("\$ref")) {
            return ObjectSite(value = value, site = site, fields = fieldSites)
        }
        val ref = jsonString(value["\$ref"])
        try {
            if (ref.isNullOrEmpty()) {
                throw IllegalArgumentException("Expected a nonempty reference.")
            }
            val target = resolveResolverPointer(ref, site.file)
            val firstPart = target.parts.firstOrNull()
            if (target.file in manifests &&
                (firstPart == "resolutionOrder" || (!inOrder && firstPart == "modifiers"))
            ) {
                throw IllegalArgumentException("Cannot reference $firstPart from this location.")
            }
            if (siteKey(target) in active || isWithin(target, site)) {
                throw IllegalArgumentException("Circular Resolver reference: $ref")
            }
            sourceFiles.add(target.file)
            val targetTree = trees[target.file]
            val selected = resolverValueAt(targetTree, target.parts)
                ?: throw IllegalArgumentException("Resolver reference target is missing: $ref")
            val ancestors = active + siteKey(site)
            val inherited = resolveObject(LocatedValue(target, selected), inOrder, ancestors) ?: return null
            val merged = linkedMapOf<String, JsonElement>()
            merged.putAll(inherited.value)
            for ((key, item) in value) {
                if (key != "\$ref") {
                    merged[key] = item
                }
            }
            val mergedFields = linkedMapOf<String, ResolverOrigin>()
            mergedFields.putAll(inherited.fields)
            mergedFields.putAll(fieldSites)
            return ObjectSite(
                site = inherited.site,
                value = JsonObject(merged),
                fields = mergedFields,
            )
        } catch (failure: Exception) {
            report(childSite(site, "\$ref"), failure.message ?: "Unknown error.")
            return null
        }
    }

    fun locatedField(node: ObjectSite, name: String): LocatedValue =
        LocatedValue(
            site = node.fields[name] ?: childSite(node.site, name),
            value = node.value[name],
        )

    fun expand(
        located: LocatedValue,
        scopeSet: String?,
        scopeModifier: String?,
        scopeContext: String?,
        ancestors: Set<String>,
    ): List<ResolverContribution> {
        val value = located.value
        val site = located.site
        if (value !is JsonArray) {
            report(site, "Expected an ordered array of token sources.")
            return emptyList()
        }
        val contributions = mutableListOf<ResolverContribution>()
        for ((index, item) in value.withIndex()) {
            val origin = childSite(site, index.toString())
            val resolved = resolveObject(LocatedValue(origin, item), inOrder = false) ?: continue
            val isManifest = resolved.site.file in manifests
            val head = resolved.site.parts.firstOrNull()
            if (isManifest && head == "modifiers" && resolved.site.parts.size == 2) {
                report(origin, "A source cannot reference a modifier.")
                continue
            }
            val isSetRef = isManifest && head == "sets" && resolved.site.parts.size == 2
            if (isSetRef || resolved.value["sources"] is JsonArray) {
                val nested = locatedField(resolved, "sources")
                val identity = siteKey(nested.site)
                if (identity in ancestors) {
                    report(origin, "Circular set reference.")
                    continue
                }
                val setName = if (head == "sets") resolved.site.parts.getOrNull(1) else null
                contributions.addAll(
                    expand(
                        located = nested,
                        scopeSet = setName ?: scopeSet,
                        scopeModifier = scopeModifier,
                        scopeContext = scopeContext,
                        ancestors = ancestors + identity,
                    ),
                )
            } else {
                contributions.add(
                    ResolverContribution(
                        tree = resolved.value,
                        origin = resolved.site.copy(
                            set = scopeSet,
                            modifier = scopeModifier,
                            context = scopeContext,
                        ),
                        fields = resolved.fields,
                    ),
                )
            }
        }
        return contributions
    }

    fun parseEntry(name: String, kind: String, node: ObjectSite): ResolverEntry {
        if (node.value.containsKey("description") && jsonString(node.value["description"]) == null) {
            report(locatedField(node, "description").site, "Expected a description string.")
        }
        if (node.value.containsKey("\$extensions") && node.value["\$extensions"] !is JsonObject) {
            report(locatedField(node, "\$extensions").site, "Expected a vendor extensions object.")
        }
        if (kind == "set") {
            val located = locatedField(node, "sources")
            val sources = expand(
                located = located,
                scopeSet = name,
                scopeModifier = null,
                scopeContext = null,
                ancestors = setOf(siteKey(located.site)),
            )
            return ResolverSet(name = name, sources = sources, sourceSite = located.site)
        }
        val located = locatedField(node, "contexts")
        val contexts = linkedMapOf<String, List<ResolverContribution>>()
        val contextSites = linkedMapOf<String, ResolverOrigin>()
        val rawContexts = located.value as? JsonObject
        if (rawContexts == null || rawContexts.isEmpty()) {
            report(located.site, "A modifier must have at least one context.")
        } else {
            if (rawContexts.size == 1) {
                report(located.site, "A modifier should have at least two contexts.", "warning")
            }
            for ((contextName, contextValue) in rawContexts) {
                val site = childSite(located.site, contextName)
                contextSites[contextName] = site
                contexts[contextName] = expand(
                    located = LocatedValue(site, contextValue),
                    scopeSet = null,
                    scopeModifier = name,
                    scopeContext = contextName,
                    ancestors = emptySet(),
                )
            }
        }
        val defaultElement = node.value["default"]
        val defaultString = jsonString(defaultElement)
        if (defaultElement != null && (defaultString == null || !contexts.containsKey(defaultString))) {
            report(locatedField(node, "default").site, "Choose a default from the modifier\u2019s contexts.")
        }
        return ResolverModifier(
            name = name,
            contexts = contexts,
            contextSites = contextSites,
            defaultContext = defaultString?.takeIf { contexts.containsKey(it) },
        )
    }

    val tree = file.tree
    if (jsonString(tree["version"]) != RESOLVER_VERSION) {
        report(childSite(root, "version"), "Resolver version must be \"$RESOLVER_VERSION\".")
    }
    for (fieldName in listOf("name", "description", "\$schema")) {
        if (tree.containsKey(fieldName) && jsonString(tree[fieldName]) == null) {
            report(childSite(root, fieldName), "Expected a string.")
        }
    }
    for ((keyName, kind) in listOf("sets" to "set", "modifiers" to "modifier")) {
        val collection = tree[keyName] ?: continue
        if (collection !is JsonObject) {
            report(childSite(root, keyName), "Expected a named object.")
            continue
        }
        for ((name, value) in collection) {
            val node = resolveObject(LocatedValue(childSite(root, keyName, name), value), inOrder = false)
                ?: continue
            when (val parsed = parseEntry(name, kind, node)) {
                is ResolverModifier -> modifiers[name] = parsed
                is ResolverSet -> sets[name] = parsed
            }
        }
    }
    val rawOrder = tree["resolutionOrder"]
    if (rawOrder !is JsonArray) {
        report(childSite(root, "resolutionOrder"), "Expected a resolution order array.")
    } else {
        val names = hashSetOf<String>()
        for ((index, item) in rawOrder.withIndex()) {
            val site = childSite(root, "resolutionOrder", index.toString())
            val node = resolveObject(LocatedValue(site, item), inOrder = true) ?: continue
            val referenced = node.site.file != site.file || siteKey(node.site) != siteKey(site)
            val head = node.site.parts.firstOrNull()
            val kind = when {
                referenced && head == "sets" -> "set"
                referenced && head == "modifiers" -> "modifier"
                else -> jsonString(node.value["type"])
            }
            val name = when {
                referenced && (head == "sets" || head == "modifiers") -> node.site.parts.getOrNull(1)
                else -> jsonString(node.value["name"])
            }
            if ((kind != "set" && kind != "modifier") || name.isNullOrEmpty()) {
                report(site, "Expected a named set or modifier, or a reference to one.")
                continue
            }
            if (!names.add(name)) {
                report(site, "Duplicate name in resolution order: $name.")
                continue
            }
            val parsed = parseEntry(name, kind, node)
            order.add(parsed)
            when (parsed) {
                is ResolverModifier -> modifiers[name] = parsed
                is ResolverSet -> sets[name] = parsed
            }
        }
    }
    return CompiledResolver(
        file = file.path,
        issues = issues.values.toList(),
        order = order,
        sets = sets,
        modifiers = modifiers,
        sourceFiles = sourceFiles,
    )
}

fun resolverInputs(
    model: CompiledResolver,
    provided: Map<String, String>,
): Pair<Map<String, String>, List<String>> =
    resolverInputsRaw(model, provided.mapValues { JsonPrimitive(it.value) })

fun resolverInputsRaw(
    model: CompiledResolver,
    provided: Map<String, JsonElement?>,
): Pair<Map<String, String>, List<String>> {
    val contexts = linkedMapOf<String, String>()
    val errors = mutableListOf<String>()
    val modifiersByLower = model.modifiers.entries.associate { it.key.lowercase() to it.value }
    for ((name, value) in provided) {
        val modifier = modifiersByLower[name.lowercase()]
        if (modifier == null) {
            errors.add("Unknown modifier $name.")
            continue
        }
        if (contexts.containsKey(modifier.name)) {
            errors.add("Duplicate input for ${modifier.name}.")
            continue
        }
        val textValue = jsonString(value)
        val match = textValue?.let { target ->
            modifier.contexts.keys.firstOrNull { it.equals(target, ignoreCase = true) }
        }
        if (match == null) {
            errors.add("Choose a valid context for $name.")
        } else {
            contexts[modifier.name] = match
        }
    }
    for ((name, modifier) in model.modifiers) {
        if (contexts.containsKey(name)) continue
        if (modifier.defaultContext != null) {
            contexts[name] = modifier.defaultContext
        } else if (provided.keys.none { it.equals(name, ignoreCase = true) }) {
            errors.add("Select a context for $name.")
        }
    }
    return contexts to errors
}

fun planResolver(
    model: CompiledResolver,
    provided: Map<String, String>,
): ResolverPlan = planResolverRaw(model, provided.mapValues { JsonPrimitive(it.value) })

fun planResolverRaw(
    model: CompiledResolver,
    provided: Map<String, JsonElement?>,
): ResolverPlan {
    val (contexts, errors) = resolverInputsRaw(model, provided)
    val contributions = if (errors.isNotEmpty()) {
        emptyList()
    } else {
        model.order.flatMap { entry ->
            when (entry) {
                is ResolverSet -> entry.sources
                is ResolverModifier -> entry.contexts[contexts[entry.name].orEmpty()].orEmpty()
            }
        }
    }
    return ResolverPlan(
        file = model.file,
        contexts = contexts,
        errors = errors,
        contributions = contributions,
    )
}

fun resolveResolver(
    model: CompiledResolver,
    inputs: Map<String, String> = emptyMap(),
    inspect: (List<ParsedFile>) -> TokenGraph = ::inspectDocuments,
): ResolverResolution = resolveResolverPlan(planResolver(model, inputs), inspect)

fun resolveResolverRaw(
    model: CompiledResolver,
    provided: Map<String, JsonElement?>,
    inspect: (List<ParsedFile>) -> TokenGraph = ::inspectDocuments,
): ResolverResolution = resolveResolverPlan(planResolverRaw(model, provided), inspect)

fun resolveResolverPlan(
    plan: ResolverPlan,
    inspect: (List<ParsedFile>) -> TokenGraph = ::inspectDocuments,
): ResolverResolution {
    val file = plan.file
    val origins = linkedMapOf<String, MutableList<ResolverOrigin>>()
    val roots = linkedMapOf<String, MutableList<ResolverOrigin>>()
    for (contribution in plan.contributions) {
        roots.getOrPut(contribution.origin.file) { mutableListOf() }.add(contribution.origin)
    }

    fun link(value: JsonElement?, site: ResolverOrigin, root: ResolverOrigin): JsonElement? {
        if (value is JsonArray) {
            var next: MutableList<JsonElement>? = null
            for ((index, item) in value.withIndex()) {
                if (item !is JsonObject && item !is JsonArray) continue
                val substituted = link(item, childSite(site, index.toString()), root) ?: JsonNull
                if (substituted !== item) {
                    if (next == null) next = value.toMutableList()
                    next[index] = substituted
                }
            }
            return if (next != null) JsonArray(next) else value
        }
        if (value !is JsonObject) return value
        var next: LinkedHashMap<String, JsonElement>? = null
        for (field in value.keys) {
            val item = value[field] ?: continue
            var substituted: JsonElement = item
            val str = jsonString(item)
            if ((field == "\$ref" || field == "\$extends") && str != null && '#' in str) {
                try {
                    val target = resolveTokenPointer(str, site.file)
                    if (str.startsWith('#') && !isWithin(root, target)) {
                        continue
                    }
                    val mounted = roots[target.file]
                        ?.filter { isWithin(it, target) }
                        ?.maxByOrNull { it.parts.size }
                    if (mounted != null) {
                        val rebased = serializeTokenPointer(
                            file,
                            file,
                            target.parts.drop(mounted.parts.size),
                        )
                        substituted = JsonPrimitive(rebased)
                    }
                } catch (_: Exception) {
                    // Keep malformed pointers intact for token diagnostics.
                }
            } else if (field != "\$extensions" && (item is JsonObject || item is JsonArray)) {
                substituted = link(item, childSite(site, field), root) ?: JsonNull
            }
            if (substituted !== item) {
                if (next == null) next = LinkedHashMap(value)
                next[field] = substituted
            }
        }
        return if (next != null) JsonObject(next) else value
    }

    fun tokenShape(
        value: JsonObject,
        site: ResolverOrigin,
        seen: MutableSet<String> = hashSetOf(),
    ): Boolean {
        if (value.containsKey("\$value")) return true
        val ref = jsonString(value["\$ref"]) ?: return false
        if (value.keys.any { !it.startsWith('$') || it == "\$root" }) return false
        try {
            val target = resolveTokenPointer(ref, site.file)
            val key = siteKey(target)
            if (!seen.add(key)) return true
            for (contribution in plan.contributions.asReversed()) {
                if (!isWithin(contribution.origin, target)) continue
                val relativeParts = target.parts.drop(contribution.origin.parts.size)
                val node = resolverValueAt(contribution.tree, relativeParts)
                if (node is JsonObject) return tokenShape(node, target, seen)
                if (node != null) return true
            }
        } catch (_: Exception) {
            // The Format graph reports invalid references.
        }
        return true
    }

    fun merge(
        before: MergeNode?,
        after: JsonElement,
        path: String,
        origin: ResolverOrigin,
        root: ResolverOrigin,
        fields: Map<String, ResolverOrigin>?,
    ): MergeNode {
        origins.getOrPut(path) { mutableListOf() }.add(origin)
        if (after !is JsonObject || tokenShape(after, origin)) {
            return MergeNode.LeafNode(link(after, origin, root) ?: JsonNull)
        }
        val next = if (before is MergeNode.GroupNode) before else MergeNode.GroupNode()
        for ((name, value) in after) {
            if (path.isEmpty() && name == "\$schema") continue
            val tokenPath = if (path.isEmpty()) name else "$path.$name"
            val site = fields?.get(name) ?: childSite(origin, name)
            val location = origin.copy(file = site.file, parts = site.parts)
            val merged = when {
                !name.startsWith('$') || name == "\$root" ->
                    merge(next.entries[name], value, tokenPath, location, root, null)
                name == "\$ref" || name == "\$extends" -> {
                    val linked = link(JsonObject(mapOf(name to value)), origin, root) as? JsonObject
                    MergeNode.LeafNode(linked?.get(name) ?: value)
                }
                else -> MergeNode.LeafNode(value)
            }
            next.entries[name] = merged
        }
        return next
    }

    var result: MergeNode = MergeNode.GroupNode()
    if (plan.errors.isEmpty()) {
        for (contribution in plan.contributions) {
            result = merge(
                before = result,
                after = contribution.tree,
                path = "",
                origin = contribution.origin,
                root = contribution.origin,
                fields = contribution.fields,
            )
        }
    }
    val tree = result.toJson() as? JsonObject ?: JsonObject(emptyMap())
    val graph = inspect(
        listOf(
            ParsedFile(
                path = file,
                text = "",
                tree = tree,
                ast = null,
                parseIssue = null,
            ),
        ),
    )
    return ResolverResolution(
        graph = graph,
        origins = origins,
        errors = plan.errors,
        inputs = plan.contexts,
        file = file,
        tree = tree,
    )
}

fun winningOrigins(resolution: ResolverResolution, path: String): List<ResolverOrigin> {
    val inherited = resolution.graph.tokens[path]?.inheritedSource
    return resolution.origins[inherited?.path ?: path] ?: emptyList()
}

/**
 * The composed graph rewrites pointers to the Resolver document. Persist new
 * pointers relative to the actual definition and retain untouched authored fields.
 */
fun authoredResolverValue(
    resolution: ResolverResolution,
    resolverFile: String,
    file: String,
    value: JsonElement,
    previous: JsonElement? = null,
    authored: JsonElement? = null,
): JsonElement {
    if (authored != null && canonicalJsonString(value) == canonicalJsonString(previous)) {
        return authored
    }
    if (value is JsonArray) {
        val prevArray = previous as? JsonArray
        val authoredArray = authored as? JsonArray
        return JsonArray(
            value.mapIndexed { index, part ->
                authoredResolverValue(
                    resolution = resolution,
                    resolverFile = resolverFile,
                    file = file,
                    value = part,
                    previous = prevArray?.getOrNull(index),
                    authored = authoredArray?.getOrNull(index),
                )
            },
        )
    }
    if (value !is JsonObject) return value
    val ref = jsonString(value["\$ref"])
    if (ref != null && ref.startsWith('#')) {
        val parts = resolveTokenPointer(ref, resolverFile).parts
        val boundary = parts.indexOf("\$value")
        val tokenParts = parts.subList(0, if (boundary < 0) parts.size else boundary)
        val target = winningOrigins(resolution, tokenParts.joinToString(".")).lastOrNull()
            ?: throw IllegalStateException("Choose an available token field.")
        val pointer = serializeTokenPointer(
            file,
            target.file,
            target.parts + parts.drop(tokenParts.size),
        )
        val rebasedRef = if (file == target.file) {
            encodeUriComponent(target.file.substringAfterLast('/')) + pointer
        } else {
            pointer
        }
        val updated = LinkedHashMap(value)
        updated["\$ref"] = JsonPrimitive(rebasedRef)
        return JsonObject(updated)
    }
    val prevObj = previous as? JsonObject
    val authoredObj = authored as? JsonObject
    return JsonObject(
        value.mapValues { (key, part) ->
            authoredResolverValue(
                resolution = resolution,
                resolverFile = resolverFile,
                file = file,
                value = part,
                previous = prevObj?.get(key),
                authored = authoredObj?.get(key),
            )
        },
    )
}

fun compareContexts(
    primary: ResolverResolution,
    secondary: ResolverResolution,
): List<ReviewImpactItem> {
    val paths = (primary.graph.tokens.keys + secondary.graph.tokens.keys).toList().sorted()
    val results = mutableListOf<ReviewImpactItem>()
    for (path in paths) {
        val previous = primary.graph.tokens[path]
        val next = secondary.graph.tokens[path]
        val beforeValue = primary.graph.resolved[path]
        val afterValue = secondary.graph.resolved[path]
        val beforeProblem = primary.graph.issues[path]
            ?: primary.graph.validation[path]?.takeIf { it.isNotEmpty() }?.joinToString("\n")
        val afterProblem = secondary.graph.issues[path]
            ?: secondary.graph.validation[path]?.takeIf { it.isNotEmpty() }?.joinToString("\n")
        val kind = when {
            beforeProblem != null || afterProblem != null -> "Invalid"
            previous == null -> "Added"
            next == null -> "Removed"
            else -> "Changed"
        }
        if (kind == "Changed" && previous?.type == next?.type &&
            canonicalJsonString(beforeValue) == canonicalJsonString(afterValue)
        ) {
            continue
        }
        results.add(
            ReviewImpactItem(
                path = path,
                before = beforeValue ?: JsonNull,
                after = afterValue ?: JsonNull,
                kind = kind,
                beforeProblem = beforeProblem,
                afterProblem = afterProblem,
            ),
        )
    }
    return results
}

fun compareContextsJson(
    primary: ResolverResolution,
    secondary: ResolverResolution,
): JsonArray = JsonArray(
    compareContexts(primary, secondary).map { item ->
        val map = linkedMapOf<String, JsonElement>(
            "path" to JsonPrimitive(item.path),
            "kind" to JsonPrimitive(item.kind),
        )
        if (item.before !is JsonNull) map["before"] = item.before
        if (item.after !is JsonNull) map["after"] = item.after
        if (item.beforeProblem != null) map["beforeProblem"] = JsonPrimitive(item.beforeProblem)
        if (item.afterProblem != null) map["afterProblem"] = JsonPrimitive(item.afterProblem)
        JsonObject(map)
    },
)

fun resolvedSnapshot(resolution: ResolverResolution): JsonObject {
    val hasDocError = resolution.graph.documentDiagnostics.any { diagnostic ->
        !diagnostic.message.endsWith("is preserved.") &&
            !diagnostic.message.contains("is an Android unit.")
    }
    if (resolution.errors.isNotEmpty() ||
        resolution.graph.issues.isNotEmpty() ||
        resolution.graph.validation.isNotEmpty() ||
        hasDocError
    ) {
        throw IllegalStateException("Resolve the context\u2019s errors before exporting.")
    }
    val root = linkedMapOf<String, Any>()

    @Suppress("UNCHECKED_CAST")
    fun groupAt(parts: List<String>): LinkedHashMap<String, Any> {
        var parent = root
        for (part in parts) {
            val existing = parent[part] as? LinkedHashMap<String, Any>
            val group = existing ?: linkedMapOf<String, Any>().also { parent[part] = it }
            parent = group
        }
        return parent
    }

    val excludedGroupFields = setOf("\$root", "\$extends", "\$ref", "\$value")
    for (path in resolution.graph.groups.keys) {
        val parts = if (path.isEmpty()) emptyList() else path.split('.')
        val target = groupAt(parts)
        val definitionNode = resolveSnapshotGroupNode(resolution.tree, parts) ?: continue
        for ((field, value) in definitionNode) {
            if (field.startsWith('$') && field !in excludedGroupFields) {
                target[field] = value
            }
        }
    }

    for ((path, token) in resolution.graph.tokens) {
        val parts = path.split('.')
        if (parts.isEmpty()) continue
        val name = parts.last()
        val parent = groupAt(parts.dropLast(1))
        val node = linkedMapOf<String, JsonElement>()
        for ((key, value) in token.authoredNode) {
            if (key != "\$ref") {
                node[key] = value
            }
        }
        val tokenType = token.type
        if (tokenType != null) {
            node["\$type"] = JsonPrimitive(tokenType)
        }
        node["\$value"] = resolution.graph.resolved[path] ?: JsonNull
        val deprecated = deprecatedJson(token.deprecated)
        if (deprecated != null) {
            node["\$deprecated"] = deprecated
        }
        parent[name] = JsonObject(node)
    }

    return buildSnapshotObject(root)
}

@Suppress("UNCHECKED_CAST")
private fun buildSnapshotObject(map: LinkedHashMap<String, Any>): JsonObject =
    JsonObject(
        map.mapValues { (_, value) ->
            when (value) {
                is JsonElement -> value
                is LinkedHashMap<*, *> -> buildSnapshotObject(value as LinkedHashMap<String, Any>)
                else -> JsonNull
            }
        },
    )

private fun resolveSnapshotGroupNode(
    rootTree: JsonObject,
    parts: List<String>,
    active: Set<String> = emptySet(),
): JsonObject? {
    var current: JsonObject = rootTree
    val pathSoFar = mutableListOf<String>()
    for (part in parts) {
        pathSoFar.add(part)
        val expanded = expandGroupObject(rootTree, current, pathSoFar.joinToString("."), active)
            ?: return null
        current = expanded[part] as? JsonObject ?: return null
    }
    return expandGroupObject(rootTree, current, parts.joinToString("."), active)
}

private fun expandGroupObject(
    rootTree: JsonObject,
    node: JsonObject,
    path: String,
    active: Set<String>,
): JsonObject? {
    val refRaw = node["\$extends"] ?: node["\$ref"]
    val refText = when (refRaw) {
        is JsonPrimitive -> if (refRaw.isString) refRaw.content else null
        is JsonObject -> jsonString(refRaw["\$ref"])
        else -> null
    }
    if (refText == null || path in active) return node
    val targetParts = when {
        refText.startsWith('{') && refText.endsWith('}') -> refText.substring(1, refText.length - 1).split('.')
        '#' in refText -> runCatching { resolveTokenPointer(refText, "").parts }.getOrNull()
        else -> null
    } ?: return node
    val base = resolveSnapshotGroupNode(rootTree, targetParts, active + path) ?: return node
    val merged = linkedMapOf<String, JsonElement>()
    for ((key, value) in base) {
        if (!key.startsWith('$') || (key != "\$extends" && key != "\$ref" && key != "\$schema")) {
            merged[key] = value
        }
    }
    for ((key, value) in node) {
        if (key == "\$extensions" && merged["\$extensions"] is JsonObject && value is JsonObject) {
            val combinedExt = LinkedHashMap(merged["\$extensions"] as JsonObject)
            combinedExt.putAll(value)
            merged[key] = JsonObject(combinedExt)
        } else {
            merged[key] = value
        }
    }
    return JsonObject(merged)
}

private fun deprecatedJson(value: Any?): JsonElement? = when (value) {
    null, is JsonNull -> null
    is JsonElement -> value
    is Boolean -> JsonPrimitive(value)
    is String -> JsonPrimitive(value)
    else -> null
}

private fun childSite(site: ResolverOrigin, vararg parts: String): ResolverOrigin =
    site.copy(parts = site.parts + parts)

private fun siteKey(site: ResolverOrigin): String =
    JsonArray(listOf(JsonPrimitive(site.file)) + site.parts.map { JsonPrimitive(it) }).toString()

private fun isWithin(left: ResolverOrigin, right: ResolverOrigin): Boolean {
    if (left.file != right.file || left.parts.size > right.parts.size) return false
    for (index in left.parts.indices) {
        if (left.parts[index] != right.parts[index]) return false
    }
    return true
}

private fun jsonString(element: JsonElement?): String? =
    (element as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun canonicalJsonString(value: JsonElement?): String? {
    if (value == null) return null
    return when (value) {
        is JsonNull -> "null"
        is JsonPrimitive -> {
            if (value.isString) return value.toString()
            val boolVal = value.booleanOrNull
            if (boolVal != null) return if (boolVal) "true" else "false"
            val dbl = value.doubleOrNull
            if (dbl != null && dbl.isFinite()) {
                val normalized = if (dbl == 0.0) 0.0 else dbl
                if (normalized >= Long.MIN_VALUE.toDouble() && normalized <= Long.MAX_VALUE.toDouble()) {
                    val asLong = normalized.toLong()
                    if (asLong.toDouble() == normalized) return asLong.toString()
                }
                return normalized.toString()
            }
            value.toString()
        }
        is JsonArray -> value.joinToString(",", "[", "]") { canonicalJsonString(it) ?: "null" }
        is JsonObject -> value.keys.sorted().joinToString(",", "{", "}") { key ->
            "${JsonPrimitive(key)}:${canonicalJsonString(value[key]) ?: "null"}"
        }
    }
}

private fun resolveFilePath(owner: String, target: String): String {
    if (owner.isEmpty() || target.startsWith('/') || target.any { it == '\\' || it == ':' || it == '?' || it == '#' }) {
        throw IllegalArgumentException("Only relative pointers to open token files can be resolved.")
    }
    val parts = owner.split('/').dropLast(1).toMutableList()
    for (part in target.split('/')) {
        val segment = decodeUriComponent(part)
        if (segment.any { it == '\\' || it == '/' || it == ':' }) {
            throw IllegalArgumentException("Only relative pointers to open token files can be resolved.")
        }
        if (segment.isEmpty() || segment == ".") continue
        if (segment == "..") {
            if (parts.isEmpty()) throw IllegalArgumentException("Pointer leaves the open checkout.")
            parts.removeAt(parts.lastIndex)
        } else {
            parts.add(segment)
        }
    }
    return parts.joinToString("/")
}

private fun resolveTokenPointer(ref: String, owner: String): ResolverOrigin {
    val separator = ref.indexOf('#')
    if (separator < 0) throw IllegalArgumentException("Expected a JSON Pointer.")
    val resource = ref.substring(0, separator)
    val file = if (resource.isNotEmpty()) resolveFilePath(owner, resource) else owner
    val fragment = decodeUriComponent(ref.substring(separator + 1))
    if (fragment.isEmpty() || fragment == "/") return ResolverOrigin(file = file, parts = emptyList())
    if (!fragment.startsWith('/') || INVALID_TILDE_ESCAPE_REGEX.containsMatchIn(fragment)) {
        throw IllegalArgumentException("Invalid JSON Pointer: $ref")
    }
    val parts = fragment.substring(1).split('/').map { part ->
        part.replace("~1", "/").replace("~0", "~")
    }
    return ResolverOrigin(file = file, parts = parts)
}

private fun resolveResolverPointer(ref: String, file: String): ResolverOrigin {
    val hash = ref.indexOf('#')
    val target = when {
        hash < 0 -> "$ref#"
        hash + 1 < ref.length &&
            ref[hash + 1] != '/' &&
            !ref.substring(hash + 1).lowercase().startsWith("%2f") ->
            ref.substring(0, hash + 1) + "/" + ref.substring(hash + 1)
        else -> ref
    }
    return resolveTokenPointer(target, file)
}
