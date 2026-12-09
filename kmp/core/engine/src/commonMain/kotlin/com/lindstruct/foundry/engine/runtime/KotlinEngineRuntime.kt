package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.engine.EngineRuntime
import com.lindstruct.foundry.model.ReviewStructure
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.StructurePathChange
import com.lindstruct.foundry.model.wireJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

internal typealias Move = StructureMove
internal typealias DefinitionMove = DefinitionPointerMove
internal typealias SetLocation = SetPointerEndpoint
internal typealias SourceMove = SourcePathMove

private data class ResolutionScopeData(
    val model: CompiledResolver,
    val layer: ResolverLayer?,
    val result: ResolverResolution,
)

/** Pure commonMain implementation of [EngineRuntime] with LRU workspace caching. */
class KotlinEngineRuntime : EngineRuntime {
    private val workspaceCache = LinkedHashMap<String, Workspace>()

    override fun invoke(request: String): String {
        return try {
            val parsed = parseJsonSafe(request).jsonObject
            val result = run(parsed)
            JsonObject(
                mapOf(
                    "ok" to JsonPrimitive(true),
                    "value" to result,
                ),
            ).toString()
        } catch (error: Throwable) {
            errorResponse(error)
        }
    }

    override suspend fun invokeAsync(request: String): String {
        return try {
            val parsed = parseJsonSafe(request).jsonObject
            val operation = str(parsed["operation"]).orEmpty()
            if (operation == "figmaSnapshot") {
                val snapObj = parsed["snapshot"]?.jsonObject
                    ?: throw IllegalArgumentException("Snapshot is required.")
                val snap = wireJson.decodeFromJsonElement<Snapshot>(snapObj)
                val w = openWorkspace(snap.name, snap.files)
                val bundle = figmaBundle(w.name, w.files)
                JsonObject(
                    mapOf(
                        "ok" to JsonPrimitive(true),
                        "value" to bundle,
                    ),
                ).toString()
            } else {
                invoke(request)
            }
        } catch (error: Throwable) {
            errorResponse(error)
        }
    }

    private fun errorResponse(error: Throwable): String {
        val conflicts = when (error) {
            is RepositoryConflictsException -> JsonArray(error.conflicts)
            is WorkspaceMergeInvalidException -> JsonArray(error.conflicts)
            else -> JsonArray(emptyList())
        }
        val renames = when (error) {
            is SourceRenamesException -> JsonArray(error.renames)
            else -> JsonArray(emptyList())
        }
        return JsonObject(
            mapOf(
                "ok" to JsonPrimitive(false),
                "message" to JsonPrimitive(error.message ?: error.toString()),
                "conflicts" to conflicts,
                "renames" to renames,
            ),
        ).toString()
    }

    private fun cacheWorkspace(workspace: Workspace): Workspace {
        val fileSources = workspace.files.map { Source(it.path, it.text) }
        val baseSources = workspace.baseline.map { Source(it.path, it.text) }
        val key = "${sourceDigest(fileSources)}:${sourceDigest(baseSources)}:${workspace.name}"
        workspaceCache.remove(key)
        workspaceCache[key] = workspace
        if (workspaceCache.size > 4) {
            val oldest = workspaceCache.keys.firstOrNull()
            if (oldest != null) workspaceCache.remove(oldest)
        }
        return workspace
    }

    private fun openSnapshot(snapshot: Snapshot): Workspace {
        val baseline = snapshot.baseline
        val key = "${sourceDigest(snapshot.files)}:${sourceDigest(baseline)}:${snapshot.name}"
        val cached = workspaceCache[key]
        if (cached != null) {
            workspaceCache.remove(key)
            workspaceCache[key] = cached
            return cached
        }
        val opened = openWorkspace(snapshot.name, snapshot.files)
        return cacheWorkspace(opened.copy(baseline = baseline))
    }

    private fun openFromRequest(request: JsonObject): Workspace {
        val snapEl = request["snapshot"]
        if (snapEl is JsonObject) {
            val snap = wireJson.decodeFromJsonElement<Snapshot>(snapEl)
            return openSnapshot(snap)
        }
        val revision = str(request["revision"])
        if (!revision.isNullOrEmpty()) {
            for ((key, entry) in workspaceCache) {
                if (key.startsWith("$revision:")) return entry
            }
        }
        return openSnapshot(Snapshot("Untitled", emptyList()))
    }

    private fun resolution(workspace: Workspace, request: JsonObject): ResolutionScopeData? {
        val resolverPath = str(request["resolver"]) ?: return null
        val file = workspace.files.find { it.path == resolverPath } ?: return null
        if (file.parseIssue != null || !isResolverFile(file)) return null
        val ready = workspace.files.filter { it.parseIssue == null }
        val compiled = compileResolver(file, ready)
        val layerName = str(request["layer"])
        val layer = if (!layerName.isNullOrEmpty()) {
            if (compiled.sets.containsKey(layerName)) {
                ResolverLayer(set = layerName)
            } else {
                var found: ResolverLayer? = null
                for ((modName, modifier) in compiled.modifiers) {
                    for (ctx in modifier.contexts.keys) {
                        if ("$modName / $ctx" == layerName) {
                            found = ResolverLayer(option = modName to ctx)
                            break
                        }
                    }
                    if (found != null) break
                }
                found
            }
        } else {
            null
        }
        val model = if (layer != null) resolverLayer(compiled, layer) ?: compiled else compiled
        val rawContexts = (request["contexts"] as? JsonObject)
            ?.mapValues { (_, v) -> str(v).orEmpty() }
            ?: emptyMap()
        val inputs = if (layer != null) {
            val filtered = rawContexts.filterKeys { model.modifiers.containsKey(it) }.toMutableMap()
            layer.option?.let { (mod, ctx) -> filtered[mod] = ctx }
            filtered
        } else {
            rawContexts
        }
        val resolved = resolveResolver(model, inputs)
        return ResolutionScopeData(model, layer, resolved)
    }

    private fun singleLineDisplay(text: String): String = try {
        parseJsonSafe(text).toString().replace('\n', ' ')
    } catch (_: Throwable) {
        text.replace('\n', ' ')
    }

    private fun workspaceChangeSummary(workspace: Workspace): Pair<Boolean, Int> {
        val baseMap = workspace.baseline.associate { it.path to it.text }
        val curMap = workspace.files.associate { it.path to it.text }
        val allPaths = (baseMap.keys + curMap.keys).toSet()
        var count = 0
        for (path in allPaths) {
            if (baseMap[path] != curMap[path]) count++
        }
        return (count > 0) to count
    }

    private fun inspectResult(
        workspace: Workspace,
        request: JsonObject,
        includeSnapshot: Boolean,
    ): JsonObject {
        val composed = resolution(workspace, request)
        val graph = composed?.result?.graph ?: workspace.graph
        val rows = graph.tokens.entries.map { (path, token) ->
            val origins = if (composed != null) winningOrigins(composed.result, path) else emptyList()
            val origin = origins.lastOrNull()
            val input = displayInput(token.type, token.value)
            val resolvedVal = graph.resolved[path] ?: JsonNull
            val resolvedInput = formatCompactValue(token.type, if (resolvedVal is JsonNull) null else resolvedVal)
            val valStr = str(token.value)
            val isAlias = valStr != null && valStr.startsWith('{')
            val isStructuredRef = token.value is JsonObject && token.value.containsKey("\$ref")
            val issueParts = listOfNotNull(graph.issues[path]) + (graph.validation[path] ?: emptyList())
            val swatchList = if (token.type == "color") {
                ColorMath.swatch(resolvedVal).map { toJsonNumber(it) }
            } else {
                emptyList()
            }
            val originParts = origin?.parts ?: path.split('.')
            JsonObject(
                mapOf(
                    "path" to JsonPrimitive(path),
                    "file" to JsonPrimitive(origin?.file ?: token.file),
                    "sourceParts" to JsonArray(originParts.map { JsonPrimitive(it) }),
                    "type" to JsonPrimitive(token.type.orEmpty()),
                    "input" to JsonPrimitive(input),
                    "resolvedInput" to JsonPrimitive(resolvedInput),
                    "displayValue" to JsonPrimitive(singleLineDisplay(input)),
                    "displayResolved" to JsonPrimitive(singleLineDisplay(resolvedInput)),
                    "description" to JsonPrimitive(str(token.node["\$description"]).orEmpty()),
                    "inherited" to JsonPrimitive(token.inheritedFrom != null),
                    "overrides" to JsonPrimitive(
                        token.inheritedSource == null && (token.overrides || origins.size > 1),
                    ),
                    "deprecated" to JsonPrimitive(token.deprecated),
                    "deprecatedReason" to JsonPrimitive(
                        token.deprecatedValue?.let(::str).orEmpty(),
                    ),
                    "issue" to JsonPrimitive(issueParts.filter { it.isNotEmpty() }.joinToString("\n")),
                    "isAlias" to JsonPrimitive(isAlias),
                    "isStructuredRef" to JsonPrimitive(isStructuredRef),
                    "swatch" to JsonArray(swatchList),
                ),
            )
        }
        val (hasChanges, changedFileCount) = workspaceChangeSummary(workspace)
        val readyFiles = workspace.files.filter { it.parseIssue == null }
        val resolverItems = readyFiles.filter { isResolverFile(it) }.map { file ->
            val model = compileResolver(file, readyFiles)
            val mods = model.modifiers.entries.map { (modName, modValue) ->
                val sourcesByCtx = modValue.contexts.entries.associate { (ctxName, contribs) ->
                    val distinct = contribs.map { it.origin.set ?: it.origin.file }.distinct()
                    ctxName to JsonArray(distinct.map { JsonPrimitive(it) })
                }
                JsonObject(
                    mapOf(
                        "name" to JsonPrimitive(modName),
                        "contexts" to JsonArray(modValue.contexts.keys.map { JsonPrimitive(it) }),
                        "defaultContext" to JsonPrimitive(modValue.defaultContext.orEmpty()),
                        "sources" to JsonObject(sourcesByCtx),
                    ),
                )
            }
            JsonObject(
                mapOf(
                    "file" to JsonPrimitive(file.path),
                    "sets" to JsonArray(model.sets.keys.map { JsonPrimitive(it) }),
                    "modifiers" to JsonArray(mods),
                    "issues" to JsonArray(
                        model.issues.map { issue ->
                            JsonObject(
                                mapOf(
                                    "file" to JsonPrimitive(issue.file),
                                    "parts" to JsonArray(issue.parts.map { JsonPrimitive(it) }),
                                    "message" to JsonPrimitive(issue.message),
                                    "severity" to JsonPrimitive(issue.severity),
                                ),
                            )
                        },
                    ),
                ),
            )
        }
        val groupItems = graph.groups.entries.map { (path, group) ->
            val creationSources = if (composed != null) {
                val matched = (composed.result.origins[path] ?: emptyList())
                    .filter { it.modifier == null || composed.layer != null }
                    .map { origin ->
                        val key = JsonArray(
                            listOf(
                                JsonPrimitive(origin.file),
                                JsonArray(origin.parts.map { JsonPrimitive(it) }),
                            ),
                        ).toString()
                        val label = buildString {
                            append(origin.file)
                            if (!origin.set.isNullOrEmpty()) append(" \u00B7 ${origin.set}")
                            if (!origin.context.isNullOrEmpty()) append(" \u00B7 ${origin.context}")
                            if (origin.parts.isNotEmpty()) append(" \u00B7 ${origin.parts.joinToString("/")}")
                        }
                        JsonObject(mapOf("key" to JsonPrimitive(key), "label" to JsonPrimitive(label)))
                    }
                val extra = if (path.isEmpty() && composed.layer != null) {
                    val site = emptyLayerSite(composed.model, composed.layer, readyFiles)
                    if (site != null) {
                        listOf(
                            JsonObject(
                                mapOf(
                                    "key" to JsonPrimitive(composed.model.file),
                                    "label" to JsonPrimitive("${composed.model.file} \u00B7 new inline source"),
                                ),
                            ),
                        )
                    } else {
                        emptyList()
                    }
                } else {
                    emptyList()
                }
                matched + extra
            } else {
                emptyList()
            }
            JsonObject(
                mapOf(
                    "path" to JsonPrimitive(path),
                    "files" to JsonArray(group.files.keys.map { JsonPrimitive(it) }),
                    "definitions" to JsonArray(group.definitions.map { JsonPrimitive(it) }),
                    "type" to JsonPrimitive(group.type.orEmpty()),
                    "creationSources" to JsonArray(creationSources),
                ),
            )
        }
        val diagnostics = workspace.graph.documentDiagnostics +
            (composed?.result?.graph?.documentDiagnostics ?: emptyList())
        val map = linkedMapOf<String, JsonElement>()
        if (includeSnapshot) {
            val snap = Snapshot(
                name = workspace.name,
                files = workspace.files.map { Source(it.path, it.text) },
                baseline = workspace.baseline.map { Source(it.path, it.text) },
            )
            map["snapshot"] = wireJson.encodeToJsonElement(Snapshot.serializer(), snap)
        }
        val fileSources = workspace.files.map { Source(it.path, it.text) }
        val baseSources = workspace.baseline.map { Source(it.path, it.text) }
        map["revision"] = JsonPrimitive(sourceDigest(fileSources))
        map["baselineRevision"] = JsonPrimitive(sourceDigest(baseSources))
        map["rows"] = JsonArray(rows)
        map["groups"] = JsonArray(groupItems)
        map["diagnostics"] = JsonArray(
            diagnostics.map { wireJson.encodeToJsonElement(it.toModelDiagnostic()) },
        )
        map["contextErrors"] = JsonArray((composed?.result?.errors ?: emptyList()).map { JsonPrimitive(it) })
        map["resolvers"] = JsonArray(resolverItems)
        map["hasChanges"] = JsonPrimitive(hasChanges)
        map["changedFileCount"] = JsonPrimitive(changedFileCount)
        return JsonObject(map)
    }

    private fun inspectTokenResult(
        workspace: Workspace,
        request: JsonObject,
        path: String,
    ): JsonElement {
        val composed = resolution(workspace, request)
        val graph = composed?.result?.graph ?: workspace.graph
        val token = graph.tokens[path] ?: return JsonNull
        val origins = if (composed != null) winningOrigins(composed.result, path) else emptyList()
        val origin = origins.lastOrNull()
        val consumers = referenceConsumers(graph, path)
        val resolvedVal = graph.resolved[path]
        val preview = try {
            ColorMath.displayColor(resolvedVal ?: token.value)?.css
        } catch (_: Throwable) {
            null
        }
        val issueParts = listOfNotNull(graph.issues[path]) + (graph.validation[path] ?: emptyList())
        val refs = (graph.links[path] ?: emptyList()).map { link ->
            JsonObject(
                mapOf(
                    "path" to JsonPrimitive(link.path),
                    "target" to JsonPrimitive(link.target),
                    "file" to JsonPrimitive(link.file),
                    "parts" to JsonArray(link.parts.map { JsonPrimitive(it) }),
                    "field" to JsonArray(link.field.map { JsonPrimitive(it) }),
                    "kind" to JsonPrimitive(link.kind),
                ),
            )
        }
        val originObjs = origins.map { o ->
            val objMap = linkedMapOf<String, JsonElement>(
                "file" to JsonPrimitive(o.file),
                "parts" to JsonArray(o.parts.map { JsonPrimitive(it) }),
            )
            if (o.set != null) objMap["set"] = JsonPrimitive(o.set)
            if (o.modifier != null) objMap["modifier"] = JsonPrimitive(o.modifier)
            if (o.context != null) objMap["context"] = JsonPrimitive(o.context)
            JsonObject(objMap)
        }
        val swatchList = if (token.type == "color") {
            ColorMath.swatch(resolvedVal).map { toJsonNumber(it) }
        } else {
            emptyList()
        }
        val depVal = token.node["\$deprecated"] ?: JsonPrimitive(token.deprecated)
        return JsonObject(
            mapOf(
                "path" to JsonPrimitive(path),
                "file" to JsonPrimitive(origin?.file ?: token.file),
                "sourceParts" to JsonArray((origin?.parts ?: path.split('.')).map { JsonPrimitive(it) }),
                "type" to JsonPrimitive(token.type.orEmpty()),
                "node" to token.node,
                "value" to token.value,
                "resolved" to (resolvedVal ?: JsonNull),
                "input" to JsonPrimitive(displayInput(token.type, token.value)),
                "resolvedInput" to JsonPrimitive(formatCompactValue(token.type, resolvedVal)),
                "description" to JsonPrimitive(str(token.node["\$description"]).orEmpty()),
                "inherited" to JsonPrimitive(token.inheritedFrom != null),
                "overrides" to JsonPrimitive((token.overrides && token.inheritedSource == null) || origins.size > 1),
                "deprecated" to depVal,
                "issue" to JsonPrimitive(issueParts.filter { it.isNotEmpty() }.joinToString("\n")),
                "references" to JsonArray(refs),
                "consumers" to wireJson.encodeToJsonElement(consumers),
                "origins" to JsonArray(originObjs),
                "preview" to (preview?.let { JsonPrimitive(it) } ?: JsonNull),
                "swatch" to JsonArray(swatchList),
            ),
        )
    }

    private fun reviewView(review: EngineReview, request: JsonObject): JsonObject {
        cacheWorkspace(review.next)
        val map = linkedMapOf<String, JsonElement>(
            "view" to inspectResult(review.next, request, includeSnapshot = true),
            "diff" to JsonPrimitive(review.diff),
            "path" to JsonPrimitive(review.path),
            "impact" to JsonArray(review.impact.map { wireJson.encodeToJsonElement(it) }),
            "inheritanceImpact" to JsonArray(
                review.inheritanceImpact.map { wireJson.encodeToJsonElement(it) },
            ),
            "typeImpact" to JsonArray(review.typeImpact),
            "validationErrors" to JsonArray(review.validationErrors.map { JsonPrimitive(it) }),
            "contextImpact" to JsonArray(
                review.contextImpact.map { wireJson.encodeToJsonElement(it) },
            ),
            "structure" to (review.structure?.let { wireJson.encodeToJsonElement(it) } ?: JsonNull),
            "importedValues" to JsonArray(review.importedValues),
            "bulk" to (review.bulk ?: JsonNull),
            "uninspectedSources" to JsonArray(
                review.uninspectedSources.map { JsonPrimitive(it) },
            ),
        )
        return JsonObject(map)
    }

    private fun readEditorInput(
        text: String,
        type: String?,
        original: JsonElement? = null,
    ): JsonElement {
        if (original != null && text == displayInput(type, original)) return original
        val rawTypes = setOf(
            "string", "boolean", "fontName", "numberOrNone", "dimensionUnit",
            "durationUnit", "lineCap", "colorSpace", "hex", "shadowLayer",
            "gradientStop", "colorComponents", "dashArray",
        )
        if (type in rawTypes) {
            return try {
                parseJsonSafe(text)
            } catch (_: Throwable) {
                JsonPrimitive(text)
            }
        }
        return readInput(text, type, original)
    }

    private fun replaceEditorField(
        value: JsonElement?,
        parts: List<String>,
        replacement: JsonElement,
        resolvedReplacement: JsonElement,
        preview: JsonElement? = null,
        original: JsonElement? = null,
    ): JsonElement {
        if (parts.isEmpty()) return replacement
        val part = parts.first()
        val rest = parts.drop(1)
        if (value is JsonArray) {
            val idxTarget = part.toIntOrNull()
            val prevArr = preview as? JsonArray
            val origArr = original as? JsonArray
            return JsonArray(
                value.mapIndexed { index, child ->
                    if (index == idxTarget) {
                        replaceEditorField(
                            child,
                            rest,
                            replacement,
                            resolvedReplacement,
                            prevArr?.getOrNull(index),
                            origArr?.getOrNull(index),
                        )
                    } else {
                        child
                    }
                },
            )
        }
        if (value !is JsonObject) {
            throw IllegalStateException("The source field no longer exists.")
        }
        val origObj = original as? JsonObject
        val prevObj = preview as? JsonObject
        if (rest.isEmpty() && part == "colorSpace" && value.containsKey("components")) {
            val spaceStr = str(value["colorSpace"])
            val before = if (spaceStr != null && ColorMath.colorSpace(spaceStr) != null) {
                spaceStr
            } else if (origObj != null && sameSourceValue(value["colorSpace"], origObj["colorSpace"])) {
                str(prevObj?.get("colorSpace"))
            } else {
                null
            }
            val nextSpace = str(resolvedReplacement)
            if (before == null || nextSpace == null || ColorMath.colorSpace(nextSpace) == null) {
                throw IllegalStateException("Repair the color space before converting.")
            }
            if (before == nextSpace) {
                val copy = LinkedHashMap(value)
                copy["colorSpace"] = replacement
                return JsonObject(copy)
            }
            val channels = value["components"] as? JsonArray
            val literalChannels = channels != null && channels.all { ch ->
                val prim = ch as? JsonPrimitive ?: return@all false
                (!prim.isString && prim.doubleOrNull != null) || (prim.isString && prim.content == "none")
            }
            if (!literalChannels) {
                throw IllegalStateException(
                    "Use literal components before converting to a different color space.",
                )
            }
            val inputColor = LinkedHashMap(value)
            inputColor["colorSpace"] = JsonPrimitive(before)
            inputColor["alpha"] = JsonPrimitive(1)
            val converted = ColorMath.convertColor(JsonObject(inputColor), nextSpace)
                ?: throw IllegalStateException(
                    "Repair the color space and components before converting.",
                )
            val updated = LinkedHashMap(value)
            updated["colorSpace"] = replacement
            updated["components"] = converted.components
            return JsonObject(updated)
        }
        val updated = LinkedHashMap(value)
        updated[part] = replaceEditorField(
            value[part],
            rest,
            replacement,
            resolvedReplacement,
            prevObj?.get(part),
            origObj?.get(part),
        )
        return JsonObject(updated)
    }

    private fun run(request: JsonObject): JsonElement {
        val operation = str(request["operation"]).orEmpty()
        val args = (request["args"] as? JsonObject) ?: JsonObject(emptyMap())
        when (operation) {
            "combineCopies" -> {
                val records = args["records"]?.jsonArray?.map { it.jsonObject } ?: emptyList()
                val options = args["options"] as? JsonObject
                val folders = (args["folders"] as? JsonObject)
                    ?.mapValues { (_, v) -> str(v).orEmpty() }
                    ?: emptyMap()
                return combineCopiesPlan(records, options, folders)
            }
            "discover" -> {
                val ok = discoverSource(str(args["path"]).orEmpty(), str(args["text"]).orEmpty())
                return JsonPrimitive(ok)
            }
            "archiveOpen" -> {
                val arr = args["bytes"]?.jsonArray ?: JsonArray(emptyList())
                val bytes = ByteArray(arr.size) { idx -> arr[idx].jsonPrimitive.int.toByte() }
                val sources = openProjectArchive(bytes)
                return wireJson.encodeToJsonElement(sources)
            }
            "githubSession" -> {
                val data = args["data"] as? JsonObject
                    ?: throw IllegalArgumentException("Couldn't read the GitHub session.")
                val login = str(data["login"])
                    ?: throw IllegalArgumentException("Couldn't read the GitHub session.")
                val repos = data["repositories"] as? JsonArray
                    ?: throw IllegalArgumentException("Couldn't read the GitHub session.")
                val validRepos = repos.mapNotNull { el ->
                    str(el)?.takeIf { REPOSITORY_NAME_REGEX.matches(it) }
                }
                val result = linkedMapOf<String, JsonElement>(
                    "state" to JsonPrimitive("connected"),
                    "login" to JsonPrimitive(login),
                    "repositories" to JsonArray(validRepos.map { JsonPrimitive(it) }),
                )
                val appInstall = str(data["appInstallUrl"])
                if (appInstall != null && appInstall.startsWith("https://github.com/apps/")) {
                    result["appInstallUrl"] = JsonPrimitive(appInstall)
                }
                return JsonObject(result)
            }
            "serviceStatus" -> return runServiceStatus(args)
            "colorInfo" -> return runColorInfo(args["value"])
            "literalValue" -> {
                val replacement = readEditorInput(str(args["input"]).orEmpty(), str(args["inputType"]))
                val sourceField = args["sourceField"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
                if (sourceField.isEmpty()) return replacement
                val baseVal = readEditorInput(
                    str(args["text"]).orEmpty(),
                    str(args["type"]),
                    args["original"],
                )
                return replaceEditorField(
                    baseVal,
                    sourceField,
                    replacement,
                    replacement,
                    args["resolved"],
                    args["original"],
                )
            }
            "convertColor" -> {
                val valObj = args["value"]?.jsonObject
                    ?: throw IllegalStateException("The color cannot be converted to this space.")
                val space = str(args["space"]).orEmpty()
                val converted = ColorMath.convertColor(valObj, space)
                    ?: throw IllegalStateException("The color cannot be converted to this space.")
                val nextObj = LinkedHashMap(valObj)
                nextObj["colorSpace"] = JsonPrimitive(space)
                nextObj["components"] = converted.components
                return JsonObject(
                    mapOf(
                        "value" to JsonObject(nextObj),
                        "clipped" to JsonPrimitive(converted.clipped),
                    ),
                )
            }
            "inputValue" -> {
                return readEditorInput(str(args["text"]).orEmpty(), str(args["type"]), args["original"])
            }
            "displayValue" -> {
                val valueEl = args["value"]?.takeUnless { it is JsonNull }
                return JsonPrimitive(displayInput(str(args["type"]), valueEl))
            }
            "referenceFieldType" -> {
                val parts = args["parts"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
                val fieldType = tokenFieldType(str(args["type"]), parts)
                return if (fieldType != null) JsonPrimitive(fieldType) else JsonNull
            }
            "figmaConflictInput" -> {
                val text = str(args["text"]).orEmpty()
                if (bool(args["alias"])) {
                    return JsonObject(mapOf("alias" to JsonPrimitive(text.trim())))
                }
                if (bool(args["source"])) return JsonPrimitive(text)
                val row = args["row"]?.jsonObject
                    ?: throw IllegalArgumentException("Variable row is required.")
                return parseVariableValue(row, text)
            }
            "clipboard" -> return decodeClipboard(str(args["text"]).orEmpty())
        }

        val workspace = openFromRequest(request)
        val scope = resolution(workspace, request)
        val resolverPath = str(request["resolver"])
        val ctxMap = (request["contexts"] as? JsonObject)
            ?.mapValues { (_, v) -> str(v).orEmpty() }
            ?: emptyMap()
        val reviewScope = if (scope != null && resolverPath != null) {
            ResolverReviewScope(resolverPath, listOf(ReviewContextInput("Selected context", ctxMap)))
        } else {
            null
        }
        val bulkScope = if (scope != null && reviewScope != null) {
            ResolverBulkScope(scope.result, reviewScope)
        } else {
            null
        }

        val review: EngineReview = when (operation) {
            "inspect" -> return inspectResult(workspace, request, includeSnapshot = false)
            "inspectToken" -> return inspectTokenResult(workspace, request, str(args["path"]).orEmpty())
            "workspaceChanges" -> return JsonObject(
                mapOf(
                    "changes" to JsonArray(
                        workspaceChanges(workspace).map { fc ->
                            JsonObject(
                                mapOf(
                                    "path" to JsonPrimitive(fc.path),
                                    "before" to (fc.before?.let { JsonPrimitive(it) } ?: JsonNull),
                                    "after" to (fc.after?.let { JsonPrimitive(it) } ?: JsonNull),
                                ),
                            )
                        },
                    ),
                    "tokenChanges" to JsonArray(
                        workspaceTokenChanges(workspace).map { tc ->
                            val map = linkedMapOf<String, JsonElement>(
                                "path" to JsonPrimitive(tc.path),
                                "file" to JsonPrimitive(tc.file),
                                "kind" to JsonPrimitive(tc.kind),
                                "type" to JsonPrimitive(tc.type),
                                "beforeDisplay" to JsonPrimitive(tc.beforeDisplay),
                                "afterDisplay" to JsonPrimitive(tc.afterDisplay),
                                "beforeSwatch" to JsonArray(tc.beforeSwatch.map { toJsonNumber(it) }),
                                "afterSwatch" to JsonArray(tc.afterSwatch.map { toJsonNumber(it) }),
                            )
                            tc.before?.let { map["before"] = it }
                            tc.after?.let { map["after"] = it }
                            JsonObject(map)
                        },
                    ),
                ),
            )
            "edit" -> runEdit(workspace, scope, reviewScope, bulkScope, args)
            "metadata" -> {
                val file = str(args["file"]).orEmpty()
                val path = str(args["path"]).orEmpty()
                val rawChanges = args["changes"] as? JsonObject ?: JsonObject(emptyMap())
                val changes = rawChanges.entries.associate { (k, v) -> k to if (v is JsonNull) null else v }
                reviewMetadata(workspace, file, path, changes)
            }
            "metadataNode" -> {
                val file = str(args["file"]).orEmpty()
                val path = str(args["path"]).orEmpty()
                val tree = workspace.files.find { it.path == file }?.tree ?: JsonObject(emptyMap())
                return nodeAt(tree, path) ?: JsonObject(emptyMap())
            }
            "metadataFields" -> runMetadataFields(workspace, scope, reviewScope, args)
            "overrideInContext" -> runOverrideInContext(workspace, scope, reviewScope, args)
            "bulkOptions" -> return runBulkOptions(workspace, scope, args)
            "referenceChoices" -> {
                val graph = scope?.result?.graph ?: workspace.graph
                val src = str(args["source"]).orEmpty()
                val type = str(args["type"])?.takeIf { it.isNotEmpty() }
                val sourceField = args["sourceField"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
                val srcs = args["sources"]?.jsonArray?.mapNotNull { str(it) } ?: listOf(src)
                val choices = referenceOptions(graph, src, type, sourceField, srcs)
                return enhanceReferenceChoices(choices)
            }
            "referenceValue" -> return runReferenceValue(workspace, scope, args)
            "source" -> reviewSource(
                workspace,
                str(args["file"]).orEmpty(),
                str(args["text"]).orEmpty(),
                true,
                reviewScope,
            )
            "resolverValue" -> {
                val parts = args["parts"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
                reviewResolverValue(
                    workspace,
                    str(args["file"]).orEmpty(),
                    parts,
                    args["value"]?.takeIf { it !is JsonNull },
                    bool(args["insert"]),
                )
            }
            "resolverEntry" -> {
                val file = str(args["file"]).orEmpty()
                val kind = str(args["kind"]).orEmpty()
                val name = str(args["name"]).orEmpty()
                val source = workspace.files.find { it.path == file }
                    ?: throw IllegalStateException("Choose a resolver source.")
                val edited = reviewResolverValue(
                    workspace,
                    file,
                    listOf(kind, name),
                    args["value"]?.takeIf { it !is JsonNull },
                ).next
                val ref = "#/$kind/${escapePointerSegment(name)}"
                val order = (source.tree["resolutionOrder"] as? JsonArray) ?: JsonArray(emptyList())
                val hasRef = order.any { str((it as? JsonObject)?.get("\$ref")) == ref }
                val next = if (hasRef) {
                    edited
                } else {
                    val appended = JsonArray(order + JsonObject(mapOf("\$ref" to JsonPrimitive(ref))))
                    reviewResolverValue(edited, file, listOf("resolutionOrder"), appended).next
                }
                reviewWorkspace(next)
            }
            "newSource" -> reviewCreateSource(
                workspace,
                str(args["path"]).orEmpty(),
                str(args["text"]) ?: "{}\n",
            )
            "newResolver" -> {
                val doc = newResolverDocument(str(args["name"]) ?: workspace.name)
                reviewCreateSource(
                    workspace,
                    str(args["path"]).orEmpty(),
                    prettyFormat(doc) + "\n",
                )
            }
            "resolverDocument" -> {
                val file = str(args["file"]).orEmpty()
                return workspace.files.find { it.path == file }?.tree ?: JsonObject(emptyMap())
            }
            "sourceChoices" -> return runSourceChoices(workspace, str(args["file"]).orEmpty())
            "moveTargets" -> return runMoveTargets(workspace, scope, args)
            "setupResolver" -> runSetupResolver(workspace, args)
            "addSources" -> {
                val incoming = args["files"]?.jsonArray?.map {
                    wireJson.decodeFromJsonElement<Source>(it)
                } ?: emptyList()
                val fileChoices = (args["fileChoices"] as? JsonArray)?.associate { entry ->
                    val pair = entry.jsonArray
                    val k = str(pair[0]).orEmpty()
                    val v = str(pair[1]) ?: str((pair[1] as? JsonObject)?.get("path")).orEmpty()
                    k to when (v) {
                        "merge" -> SourceImportChoice.Merge
                        "skip" -> SourceImportChoice.Skip
                        else -> SourceImportChoice.Rename(v)
                    }
                } ?: emptyMap()
                val choices = parseRepositoryChoices(args["choices"])
                reviewAddSources(workspace, incoming, fileChoices, choices)
            }
            "sourcePath" -> reviewSourcePath(
                workspace,
                str(args["from"]).orEmpty(),
                str(args["to"]),
            )
            "setPath" -> reviewSetPath(
                workspace,
                str(args["resolver"]).orEmpty(),
                str(args["from"]).orEmpty(),
                str(args["to"]),
                str(args["targetFile"]) ?: str(args["resolver"]).orEmpty(),
            )
            "modifierPath" -> reviewModifierPath(
                workspace,
                str(args["resolver"]).orEmpty(),
                str(args["from"]).orEmpty(),
                str(args["to"]),
            )
            "bulk" -> {
                val paths = args["paths"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
                val editObj = args["edit"]?.jsonObject ?: JsonObject(emptyMap())
                val bulkEdit = parseBulkEdit(editObj)
                reviewBulkEdit(workspace, paths, bulkEdit, bulkScope)
            }
            "bulkRename" -> runBulkRename(workspace, scope, bulkScope, args)
            "move", "rename", "duplicate", "delete" -> runStructure(workspace, bulkScope, operation, args)
            "copy" -> {
                val paths = args["paths"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
                return JsonPrimitive(encodeClipboard(copyEntries(workspace, paths)))
            }
            "paste" -> {
                val entries = decodeClipboardEntries(str(args["text"]).orEmpty())
                val moves = parseMoves(args["moves"])
                reviewPaste(workspace, entries, moves)
            }
            "removeOverride" -> {
                val path = str(args["path"]).orEmpty()
                if (scope != null) {
                    val origins = winningOrigins(scope.result, path)
                    if (origins.size > 1) {
                        val last = origins.last()
                        val base = reviewResolverValue(workspace, last.file, last.parts, null, false)
                        reviewAffectedResolvers(workspace, base, reviewScope)
                    } else {
                        reviewRemoveOverride(workspace, path)
                    }
                } else {
                    reviewRemoveOverride(workspace, path)
                }
            }
            "proposal" -> {
                val text = str(args["text"]).orEmpty()
                val format = str(args["format"]) ?: "json"
                val choices = parseRepositoryChoices(args["choices"])
                when (val res = resolveChangeFile(workspace, text, format, choices)) {
                    is ChangeFileResolution.Sources -> reviewImportedSources(workspace, res.files)
                    is ChangeFileResolution.ValueProposal -> reviewProposal(workspace, res.proposalJson)
                }
            }
            "review" -> reviewWorkspace(workspace)
            "patch" -> {
                val patchText = workspaceChanges(workspace).joinToString("") { diffFile(it) }
                return JsonPrimitive(patchText)
            }
            "proposalExport" -> return runProposalExport(workspace)
            "revertFile" -> {
                val next = cacheWorkspace(revertFileChange(workspace, str(args["file"]).orEmpty()))
                return inspectResult(next, request, includeSnapshot = true)
            }
            "revertToken" -> {
                val next = cacheWorkspace(
                    revertTokenChange(workspace, str(args["file"]).orEmpty(), str(args["path"]).orEmpty()),
                )
                return inspectResult(next, request, includeSnapshot = true)
            }
            "discard" -> {
                val next = cacheWorkspace(discardWorkspaceChanges(workspace))
                return inspectResult(next, request, includeSnapshot = true)
            }
            "portable" -> {
                val sources = projectSources(
                    workspace.name,
                    workspace.files.map { Source(it.path, it.text) },
                )
                return wireJson.encodeToJsonElement(sources)
            }
            "renameProject" -> {
                val newName = str(args["name"]).orEmpty()
                val nextSources = projectSources(newName, workspace.files.map { Source(it.path, it.text) })
                val next = cacheWorkspace(openWorkspace(newName, nextSources).copy(baseline = workspace.baseline))
                return inspectResult(next, request, includeSnapshot = true)
            }
            "projectInfo" -> {
                val info = readProject(workspace.files.map { Source(it.path, it.text) })
                return if (info != null) projectManifestToJson(info) else JsonNull
            }
            "members" -> {
                val members = projectMembers(workspace.files.map { Source(it.path, it.text) })
                return wireJson.encodeToJsonElement(members)
            }
            "archive" -> {
                val bytes = projectArchive(workspace.name, workspace.files.map { Source(it.path, it.text) })
                return JsonArray(bytes.map { JsonPrimitive(it.toInt() and 0xff) })
            }
            "editableSources" -> {
                if (scope == null) throw IllegalStateException("Choose a resolver configuration first.")
                val entries = linkedMapOf<String, ByteArray>()
                for (file in workspace.files) {
                    if (scope.model.sourceFiles.contains(file.path)) {
                        entries[file.path] = utf8Bytes(file.text)
                    }
                }
                val zipped = ZipArchive.zip(entries)
                return JsonArray(zipped.map { JsonPrimitive(it.toInt() and 0xff) })
            }
            "figmaSnapshot" -> throw IllegalStateException("Use the asynchronous projection operation.")
            "resolvedExport" -> {
                if (scope == null) throw IllegalStateException("Choose a resolver context first.")
                return resolvedSnapshot(scope.result)
            }
            "compare" -> {
                if (scope == null) throw IllegalStateException("Choose a resolver first.")
                val otherCtx = (args["contexts"] as? JsonObject)
                    ?.mapValues { (_, v) -> str(v).orEmpty() }
                    ?: emptyMap()
                val secondary = resolveResolver(scope.model, otherCtx)
                return JsonArray(
                    compareContexts(scope.result, secondary).map { wireJson.encodeToJsonElement(it) },
                )
            }
            "latest" -> return runLatest(workspace, request, args)
            "mergeShared" -> {
                val baseline = args["baseline"]?.jsonArray?.map {
                    wireJson.decodeFromJsonElement<Source>(it)
                } ?: emptyList()
                val remote = args["remote"]?.jsonArray?.map {
                    wireJson.decodeFromJsonElement<Source>(it)
                } ?: emptyList()
                val choices = parseRepositoryChoices(args["choices"])
                val local = workspace.files.map { Source(it.path, it.text) }
                val merged = mergeWorkspaceSources(workspace.name, baseline, local, remote, choices)
                return wireJson.encodeToJsonElement(merged)
            }
            "mergeSharedReview" -> {
                val baseline = args["baseline"]?.jsonArray?.map {
                    wireJson.decodeFromJsonElement<Source>(it)
                } ?: emptyList()
                val remote = args["remote"]?.jsonArray?.map {
                    wireJson.decodeFromJsonElement<Source>(it)
                } ?: emptyList()
                val choices = parseRepositoryChoices(args["choices"])
                val local = workspace.files.map { Source(it.path, it.text) }
                val merged = mergeWorkspaceSources(workspace.name, baseline, local, remote, choices)
                reviewImportedSources(workspace, merged)
            }
            "attach" -> {
                val observed = args["files"]?.jsonArray?.map {
                    wireJson.decodeFromJsonElement<Source>(it)
                } ?: emptyList()
                val root = str(args["root"]).orEmpty()
                val choices = parseRepositoryChoices(args["choices"])
                val next = cacheWorkspace(attachDestination(workspace, observed, root, choices))
                return inspectResult(next, request, includeSnapshot = true)
            }
            "attachReview" -> {
                val observed = args["files"]?.jsonArray?.map {
                    wireJson.decodeFromJsonElement<Source>(it)
                } ?: emptyList()
                val root = str(args["root"]).orEmpty()
                val choices = parseRepositoryChoices(args["choices"])
                reviewWorkspace(attachDestination(workspace, observed, root, choices))
            }
            else -> throw IllegalArgumentException("Unknown domain operation: $operation")
        }
        return reviewView(review, request)
    }

    private fun runServiceStatus(args: JsonObject): JsonObject {
        val gh = (args["github"] as? JsonObject) ?: JsonObject(emptyMap())
        val ghStatus = githubStatus(gh)
        val fig = (args["figma"] as? JsonObject) ?: JsonObject(emptyMap())
        val figView = fig["view"] as? JsonObject
        val figPhase = str(fig["phase"]).orEmpty()
        val figOnline = bool(fig["online"])
        val figNow = fig["now"]?.jsonPrimitive?.doubleOrNull ?: 0.0
        val figStatus = figmaStatus(figView, figPhase, figOnline, figNow)
        return JsonObject(
            mapOf(
                "github" to wireJson.encodeToJsonElement(ghStatus),
                "figma" to wireJson.encodeToJsonElement(figStatus),
            ),
        )
    }

    private fun runColorInfo(value: JsonElement?): JsonObject {
        val info = ColorMath.colorInfo(value)
        return JsonObject(
            mapOf(
                "spaces" to JsonArray(
                    info.spaces.map { s ->
                        JsonObject(mapOf("key" to JsonPrimitive(s.key), "name" to JsonPrimitive(s.name)))
                    },
                ),
                "labels" to JsonArray(info.labels.map { JsonPrimitive(it) }),
                "hex" to (info.hex?.let { JsonPrimitive(it) } ?: JsonNull),
                "preview" to JsonArray(info.preview.map { toJsonNumber(it) }),
            ),
        )
    }

    private fun runEdit(
        workspace: Workspace,
        scope: ResolutionScopeData?,
        reviewScope: ResolverReviewScope?,
        bulkScope: ResolverBulkScope?,
        args: JsonObject,
    ): EngineReview {
        val path = str(args["path"]).orEmpty()
        val create = bool(args["create"])
        val argFile = str(args["file"])
        val toPath = str(args["to"])
        val graph = scope?.result?.graph ?: workspace.graph
        val current = graph.tokens[path]
        val parentGroupPath = if ('.' in path) path.substringBeforeLast('.') else ""
        val inherited = graph.groups[parentGroupPath]?.type
        val argType = str(args["type"])
        val type = when {
            argType == "" -> inherited
            argType != null -> argType
            else -> current?.type
        }
        val argVal = str(args["value"])
        val valueChanged = create || (argVal != null && argVal != displayInput(current?.type, current?.value))
        val typeChanged = argType != null && argType != current?.type
        val explicitNode = args["node"] as? JsonObject
        val node = if (explicitNode != null) {
            LinkedHashMap<String, JsonElement?>().apply {
                explicitNode.forEach { (k, v) -> put(k, v) }
            }
        } else {
            val map = LinkedHashMap<String, JsonElement?>()
            if (create || (typeChanged && !argType.isNullOrEmpty())) {
                if (type != null) map["\$type"] = JsonPrimitive(type)
            } else if (typeChanged && argType == "") {
                map["\$type"] = null
            }
            val valueEl = if (valueChanged) {
                readInput(argVal.orEmpty(), type, current?.value)
            } else {
                current?.value ?: JsonNull
            }
            if (valueChanged || typeChanged) {
                validateInputValue(type, valueEl)
            }
            if (valueChanged) map["\$value"] = valueEl
            val argDesc = str(args["description"])
            val curDesc = str(current?.node?.get("\$description")).orEmpty()
            if (argDesc != null && argDesc.trim() != curDesc) {
                val trimmed = argDesc.trim()
                if (trimmed.isNotEmpty()) {
                    map["\$description"] = JsonPrimitive(trimmed)
                } else if (!create && curDesc.isNotEmpty()) {
                    map["\$description"] = null
                }
            }
            map
        }
        val nonNullNode = JsonObject(node.mapNotNull { (k, v) -> v?.let { k to it } }.toMap())
        if (create && scope != null) {
            val parts = path.split('.')
            var parent = parts.dropLast(1)
            fun findOrigin(groupParts: List<String>): ResolverOrigin? {
                val list = scope.result.origins[groupParts.joinToString(".")] ?: return null
                return list.find { o ->
                    val key = JsonArray(
                        listOf(JsonPrimitive(o.file), JsonArray(o.parts.map { JsonPrimitive(it) })),
                    ).toString()
                    key == argFile || o.file == argFile
                } ?: list.lastOrNull()
            }
            var origin = findOrigin(parent)
            while (origin == null && parent.isNotEmpty()) {
                parent = parent.dropLast(1)
                origin = findOrigin(parent)
            }
            val baseReview = if (origin != null) {
                reviewResolverValue(
                    workspace,
                    origin.file,
                    origin.parts + parts.drop(parent.size),
                    nonNullNode,
                )
            } else {
                val ready = workspace.files.filter { it.parseIssue == null }
                val site = scope.layer?.let { emptyLayerSite(scope.model, it, ready) }
                    ?: throw IllegalStateException("Choose an authored source for the new token.")
                var tree: JsonElement = nonNullNode
                for (part in parts.asReversed()) {
                    tree = JsonObject(mapOf(part to tree))
                }
                reviewResolverValue(workspace, site.file, site.parts, tree, true)
            }
            return reviewAffectedResolvers(workspace, baseReview, reviewScope)
        }
        if (!toPath.isNullOrEmpty() && toPath != path && node.isEmpty()) {
            val move = Move(path, toPath, argFile ?: current?.file.orEmpty())
            return if (bulkScope != null) {
                reviewResolverStructure(
                    workspace,
                    bulkScope,
                    "rename",
                    listOf(StructureChange(move.path, move.to)),
                )
            } else {
                reviewMoves(workspace, listOf(move), rename = true)
            }
        }
        val move = if (!toPath.isNullOrEmpty() && toPath != path) {
            Move(path, toPath, argFile ?: current?.file.orEmpty())
        } else {
            null
        }
        if (move != null && explicitNode == null && scope == null) {
            return reviewRenameWithEdit(
                workspace,
                move,
                TokenChange(
                    path = path,
                    node = node,
                    create = false,
                    inheritType = typeChanged && argType == "",
                ),
            )
        }
        var review = if (scope != null && current != null && !create) {
            val origin = winningOrigins(scope.result, path).lastOrNull()
                ?: throw IllegalStateException("Choose an authored source for this token.")
            val source = workspace.files.find { it.path == origin.file }
            val authored = source?.let { resolverValueAt(it.tree, origin.parts) }
            val next = if (explicitNode != null) {
                explicitNode
            } else {
                val merged = if (authored is JsonObject) LinkedHashMap(authored) else LinkedHashMap()
                for ((k, v) in node) {
                    if (v == null) merged.remove(k) else merged[k] = v
                }
                val authoredVal = node["\$value"]
                if (authoredVal != null) {
                    merged.remove("\$ref")
                    merged["\$value"] = authoredResolverValue(
                        scope.result,
                        scope.model.file,
                        origin.file,
                        authoredVal,
                        current.authoredNode["\$value"],
                        merged["\$value"],
                    )
                }
                if (typeChanged && argType == "") merged.remove("\$type")
                JsonObject(merged)
            }
            reviewAffectedResolvers(
                workspace,
                reviewResolverValue(workspace, origin.file, origin.parts, next),
                reviewScope,
            )
        } else if (explicitNode != null && !create) {
            val targetFile = argFile ?: current?.file.orEmpty()
            reviewAffectedResolvers(
                workspace,
                reviewResolverValue(workspace, targetFile, path.split('.'), explicitNode),
            )
        } else {
            val targetFile = argFile ?: current?.file.orEmpty()
            reviewEdit(
                workspace,
                targetFile,
                TokenChange(
                    path = path,
                    node = node,
                    create = create,
                    inheritType = typeChanged && argType == "",
                ),
            )
        }
        if (move != null) {
            review = if (bulkScope != null) {
                val ctxMap = wireJson.encodeToJsonElement(
                    reviewScope!!.contexts.firstOrNull()?.inputs ?: emptyMap(),
                )
                val nextScope = resolution(
                    review.next,
                    JsonObject(mapOf("resolver" to JsonPrimitive(reviewScope.file), "contexts" to ctxMap)),
                )
                val nextBulk = nextScope?.let { ResolverBulkScope(it.result, reviewScope) } ?: bulkScope
                val moved = reviewResolverStructure(
                    review.next,
                    nextBulk,
                    "rename",
                    listOf(StructureChange(move.path, move.to)),
                )
                val baseCombined = reviewFiles(
                    workspace = workspace,
                    files = moved.next.files,
                    editedValues = setOf(move.path, move.to),
                    path = move.to,
                    relocations = listOf(RelocationEntry(move.file.orEmpty(), move.path, move.file.orEmpty(), move.to)),
                    previewValidation = true,
                ).copy(structure = moved.structure)
                reviewAffectedResolvers(workspace, baseCombined, reviewScope)
            } else {
                val moved = moveFiles(review.next, listOf(move))
                val relocs = moved.relocations
                val paths = listOf(StructurePathChange(from = move.path, to = move.to))
                reviewStructureFiles(workspace, moved.files, "Rename", paths, relocs)
            }
        }
        return review
    }

    private fun reviewStructureFiles(
        workspace: Workspace,
        files: List<ParsedFile>,
        action: String,
        paths: List<StructurePathChange>,
        relocations: List<StructureRelocation>,
    ): EngineReview {
        val entries = relocations.map { RelocationEntry(it.from.file, it.from.path, it.to.file, it.to.path) }
        val single = paths.singleOrNull()
        val review = reviewFiles(
            workspace = workspace,
            files = files,
            editedValues = emptySet(),
            path = single?.to ?: "",
            relocations = entries,
            previewValidation = true,
        )
        return review.copy(structure = ReviewStructure(title = "$action token", paths = paths))
    }

    private fun runMetadataFields(
        workspace: Workspace,
        scope: ResolutionScopeData?,
        reviewScope: ResolverReviewScope?,
        args: JsonObject,
    ): EngineReview {
        val file = str(args["file"]).orEmpty()
        val path = str(args["path"]).orEmpty()
        val fields = args["fields"]?.jsonObject ?: JsonObject(emptyMap())
        val graph = scope?.result?.graph ?: workspace.graph
        val origin = if (scope != null && path.isNotEmpty() && graph.tokens.containsKey(path)) {
            winningOrigins(scope.result, path).lastOrNull()
        } else {
            null
        }
        val targetFile = origin?.file ?: file
        val targetParts = origin?.parts ?: if (path.isEmpty()) emptyList() else path.split('.')
        val tree = workspace.files.find { it.path == targetFile }?.tree ?: JsonObject(emptyMap())
        val current = (resolverValueAt(tree, targetParts) as? JsonObject) ?: JsonObject(emptyMap())
        val changes = linkedMapOf<String, JsonElement?>()
        for ((field, value) in fields) {
            val nextVal = if (value is JsonNull) null else value
            val prevVal = current[field]
            if (valueKey(nextVal) != valueKey(prevVal)) {
                changes[field] = nextVal
            }
        }
        val review = if (origin != null) {
            val merged = LinkedHashMap(current)
            for ((k, v) in changes) {
                if (v == null) merged.remove(k) else merged[k] = v
            }
            reviewAffectedResolvers(
                workspace,
                reviewResolverValue(workspace, targetFile, targetParts, JsonObject(merged)),
                reviewScope,
            ).copy(path = path)
        } else {
            reviewMetadata(workspace, targetFile, path, changes)
        }
        return review
    }

    private fun runOverrideInContext(
        workspace: Workspace,
        scope: ResolutionScopeData?,
        reviewScope: ResolverReviewScope?,
        args: JsonObject,
    ): EngineReview {
        val path = str(args["path"]).orEmpty()
        val modifierName = str(args["modifier"]).orEmpty()
        val contextName = str(args["context"]).orEmpty()
        val rawFile = str(args["file"]).orEmpty()
        if (scope == null || (rawFile.isEmpty() && modifierName.isEmpty())) {
            throw IllegalStateException("Select a variant context file to create an override.")
        }
        val token = scope.result.graph.tokens[path]
            ?: throw IllegalArgumentException("Missing token $path.")
        val contribs = if (modifierName.isNotEmpty() && contextName.isNotEmpty()) {
            scope.model.modifiers[modifierName]?.contexts?.get(contextName).orEmpty()
        } else {
            emptyList()
        }
        val writableContrib = contribs.firstOrNull { contrib ->
            workspace.files.any { it.path == contrib.origin.file }
        }
        val targetFile = writableContrib?.origin?.file ?: rawFile
        val baseParts = writableContrib?.origin?.parts.orEmpty()
        val sourceFile = workspace.files.firstOrNull { it.path == targetFile }
            ?: throw IllegalArgumentException("Missing destination source file: $targetFile")
        val destParts = baseParts + path.split('.')
        val existing = resolverValueAt(sourceFile.tree, destParts)
        if (existing != null) {
            throw IllegalStateException("An override already exists in $targetFile.")
        }
        val cloned = LinkedHashMap<String, JsonElement>()
        val authoredType = token.authoredNode["\$type"] ?: token.type?.let(::JsonPrimitive)
        if (authoredType != null) cloned["\$type"] = authoredType
        val authoredVal = token.authoredNode["\$value"] ?: token.value
        cloned["\$value"] = rebaseReferences(authoredVal, token.file, targetFile)
        token.authoredNode["\$description"]?.let { cloned["\$description"] = it }
        return reviewAffectedResolvers(
            workspace,
            reviewResolverValue(workspace, targetFile, destParts, JsonObject(cloned)),
            reviewScope,
        ).copy(path = path)
    }

    private fun runBulkOptions(
        workspace: Workspace,
        scope: ResolutionScopeData?,
        args: JsonObject,
    ): JsonObject {
        val graph = scope?.result?.graph ?: workspace.graph
        val paths = args["paths"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
        val tokens = paths.mapNotNull { graph.tokens[it] }
        val first = tokens.firstOrNull()
        val commonType = if (first != null && tokens.all { it.type == first.type }) first.type else null
        val options = linkedMapOf<String, JsonObject>()
        fun visit(
            rootValue: JsonElement?,
            value: JsonElement?,
            type: String?,
            parts: List<String> = emptyList(),
        ) {
            if (value == null) return
            if (value is JsonObject && value.containsKey("\$ref")) return
            val ownKeys = when (value) {
                is JsonObject -> value.keys
                is JsonArray -> value.indices.map { it.toString() }
                else -> return
            }
            val keys = (ownKeys + optionalValueFields(tokenFieldType(type, parts))).toSet()
            for (key in keys) {
                val subPath = parts + key
                val fieldType = valueFieldEditorType(type, subPath) ?: continue
                val pointer = "/" + subPath.joinToString("/") { escapePointerSegment(it) }
                options[pointer] = JsonObject(
                    mapOf(
                        "pointer" to JsonPrimitive(pointer),
                        "label" to JsonPrimitive(valueFieldLabel(subPath, rootValue, type)),
                        "type" to JsonPrimitive(fieldType),
                    ),
                )
                val child = when (value) {
                    is JsonObject -> value[key]
                    is JsonArray -> key.toIntOrNull()?.let { value.getOrNull(it) }
                    else -> null
                }
                visit(rootValue, child, type, subPath)
            }
        }
        for (token in tokens) {
            val rootVal = graph.resolved[token.path] ?: token.value
            visit(rootVal, rootVal, token.type)
        }
        val action = str(args["action"]).orEmpty()
        val argType = str(args["type"])
        val pointer = str(args["pointer"]).orEmpty()
        val target = if (action == "type") {
            argType
        } else {
            options[pointer]?.get("type")?.let { str(it) } ?: commonType ?: argType
        }
        var initial: JsonElement? = first?.value
        if (pointer.isNotEmpty()) {
            for (seg in pointer.split('/').drop(1)) {
                val key = unescapePointerSegment(seg)
                initial = when (initial) {
                    is JsonObject -> initial[key]
                    is JsonArray -> key.toIntOrNull()?.let { initial.getOrNull(it) }
                    else -> null
                }
            }
        }
        val initStr = str(initial)
        val needsDefault = initial == null || initial is JsonNull || action == "type" ||
            (initStr != null && initStr.startsWith('{')) ||
            (pointer.isNotEmpty() && initial is JsonObject && initial.containsKey("\$ref"))
        if (needsDefault) {
            initial = if (!target.isNullOrEmpty()) defaultTokenValue(target) else JsonNull
        }
        val incompatible = if (action == "type" && !argType.isNullOrEmpty()) {
            paths.filter { p -> needsBulkReplacement(graph, p, argType) }
        } else {
            emptyList()
        }
        return JsonObject(
            mapOf(
                "options" to JsonArray(options.values.toList()),
                "type" to JsonPrimitive(target.orEmpty()),
                "initial" to initial,
                "file" to JsonPrimitive(first?.file.orEmpty()),
                "incompatible" to JsonArray(incompatible.map { JsonPrimitive(it) }),
            ),
        )
    }

    private fun enhanceReferenceChoices(result: JsonObject): JsonObject {
        val tokens = result["tokens"]?.jsonArray?.map { entry ->
            val obj = entry.jsonObject
            val type = str(obj["type"])
            val valEl = obj["value"]
            val swatchList = if (type == "color") {
                ColorMath.swatch(valEl).map { toJsonNumber(it) }
            } else {
                emptyList()
            }
            val fields = obj["fields"]?.jsonArray?.map { f ->
                val fObj = f.jsonObject
                val updatedF = LinkedHashMap(fObj)
                updatedF["display"] = JsonPrimitive(formatCompactValue(str(fObj["type"]), fObj["value"]))
                JsonObject(updatedF)
            } ?: emptyList()
            val updated = LinkedHashMap(obj)
            updated["display"] = JsonPrimitive(formatCompactValue(type, valEl))
            updated["swatch"] = JsonArray(swatchList)
            updated["fields"] = JsonArray(fields)
            JsonObject(updated)
        } ?: emptyList()
        val next = LinkedHashMap(result)
        next["tokens"] = JsonArray(tokens)
        return JsonObject(next)
    }

    private fun runReferenceValue(
        workspace: Workspace,
        scope: ResolutionScopeData?,
        args: JsonObject,
    ): JsonElement {
        val path = str(args["path"]).orEmpty()
        val graph = scope?.result?.graph ?: workspace.graph
        val target = graph.tokens[path] ?: throw IllegalStateException("Choose a token that still exists.")
        val parts = args["parts"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
        val reference: JsonElement = if (parts.isEmpty()) {
            JsonPrimitive("{$path}")
        } else {
            val pointer = serializeTokenPointer(
                str(args["file"]).orEmpty(),
                target.file,
                path.split('.') + "\$value" + parts,
            )
            JsonObject(mapOf("\$ref" to JsonPrimitive(pointer)))
        }
        val sourceField = args["sourceField"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
        if (sourceField.isEmpty()) return reference
        val current = readEditorInput(str(args["text"]).orEmpty(), str(args["type"]), args["original"])
        var targetValue = graph.resolved[path]
        for (p in parts) {
            targetValue = when (targetValue) {
                is JsonObject -> targetValue[p]
                is JsonArray -> p.toIntOrNull()?.let { targetValue.getOrNull(it) }
                else -> null
            }
        }
        return replaceEditorField(
            current,
            sourceField,
            reference,
            targetValue ?: JsonNull,
            args["resolved"],
            args["original"],
        )
    }

    private fun runSourceChoices(workspace: Workspace, ownerFile: String): JsonArray {
        val result = mutableListOf<JsonObject>()
        val nonResolvers = workspace.files.filter { !isResolverFile(it) }
        for (file in nonResolvers) {
            if (file.path.endsWith("foundry.project.json")) continue
            val ptr = serializeTokenPointer(ownerFile, file.path, emptyList()).dropLast(1)
            result.add(JsonObject(mapOf("label" to JsonPrimitive(file.path), "reference" to JsonPrimitive(ptr))))
        }
        fun walk(filePath: String, node: JsonObject, parts: List<String>) {
            for ((key, value) in node) {
                if (key.startsWith('$') || value !is JsonObject || value.containsKey("\$value")) continue
                val path = parts + key
                val ptr = serializeTokenPointer(ownerFile, filePath, path)
                result.add(
                    JsonObject(
                        mapOf(
                            "label" to JsonPrimitive("${path.joinToString(" \u203A ")} \u00B7 $filePath"),
                            "reference" to JsonPrimitive(ptr),
                        ),
                    ),
                )
                walk(filePath, value, path)
            }
        }
        for (file in nonResolvers) walk(file.path, file.tree, emptyList())
        val ownerTree = workspace.files.find { it.path == ownerFile }?.tree
        val sets = ownerTree?.get("sets") as? JsonObject
        if (sets != null) {
            for (name in sets.keys) {
                val ptr = serializeTokenPointer(ownerFile, ownerFile, listOf("sets", name))
                result.add(
                    JsonObject(
                        mapOf(
                            "label" to JsonPrimitive("Set \u00B7 $name"),
                            "reference" to JsonPrimitive(ptr),
                        ),
                    ),
                )
            }
        }
        return JsonArray(result)
    }

    private fun runMoveTargets(
        workspace: Workspace,
        scope: ResolutionScopeData?,
        args: JsonObject,
    ): JsonArray {
        val layerName = str(args["layer"])
        val layer = if (scope != null && !layerName.isNullOrEmpty()) {
            if (scope.model.sets.containsKey(layerName)) {
                ResolverLayer(set = layerName)
            } else {
                var found: ResolverLayer? = null
                for ((modName, mod) in scope.model.modifiers) {
                    for (ctx in mod.contexts.keys) {
                        if ("$modName / $ctx" == layerName) {
                            found = ResolverLayer(option = modName to ctx)
                            break
                        }
                    }
                    if (found != null) break
                }
                found
            }
        } else {
            null
        }
        val model = if (scope != null && layer != null) resolverLayer(scope.model, layer) else null
        val ready = workspace.files.filter { it.parseIssue == null }
        val target = if (model != null) resolveResolver(model, emptyMap()) else scope?.result
        val graph = target?.graph ?: workspace.graph
        val selectedPaths = args["paths"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
        val items = graph.groups.keys.filter { path ->
            layerName != null || selectedPaths.none { sel -> path == sel || path.startsWith("$sel.") }
        }.map { path ->
            val origins = target?.origins?.get(path) ?: emptyList()
            val empty = if (model != null && layer != null && path.isEmpty()) {
                emptyLayerSite(model, layer, ready)
            } else {
                null
            }
            val sites = if (empty != null) listOf(empty) else origins
            val layerEl = layer?.let { l ->
                val opt = l.option
                if (l.set != null) {
                    JsonObject(mapOf("set" to JsonPrimitive(l.set)))
                } else if (opt != null) {
                    JsonObject(
                        mapOf(
                            "option" to JsonObject(
                                mapOf(
                                    "modifier" to JsonPrimitive(opt.first),
                                    "context" to JsonPrimitive(opt.second),
                                ),
                            ),
                        ),
                    )
                } else {
                    JsonNull
                }
            } ?: JsonNull
            val sitesArr = sites.map { o ->
                val objMap = linkedMapOf<String, JsonElement>(
                    "file" to JsonPrimitive(o.file),
                    "parts" to JsonArray(o.parts.map { JsonPrimitive(it) }),
                )
                if (o.set != null) objMap["set"] = JsonPrimitive(o.set)
                if (o.modifier != null) objMap["modifier"] = JsonPrimitive(o.modifier)
                if (o.context != null) objMap["context"] = JsonPrimitive(o.context)
                JsonObject(objMap)
            }
            val filesList = graph.groups[path]?.files?.keys?.toList() ?: emptyList()
            JsonObject(
                mapOf(
                    "path" to JsonPrimitive(path),
                    "sites" to JsonArray(sitesArr),
                    "layer" to layerEl,
                    "files" to JsonArray(filesList.map { JsonPrimitive(it) }),
                ),
            )
        }
        return JsonArray(items)
    }

    private fun runSetupResolver(workspace: Workspace, args: JsonObject): EngineReview {
        val name = str(args["name"])?.trim().orEmpty()
        if (name.isEmpty()) throw IllegalArgumentException("Enter a configuration name.")
        val slug = name.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').ifEmpty { "resolver" }
        val path = str(args["path"])?.takeIf { it.isNotEmpty() } ?: "$slug.resolver.json"
        val doc = LinkedHashMap(newResolverDocument(name))
        fun link(file: String): JsonObject = JsonObject(
            mapOf("\$ref" to JsonPrimitive(serializeTokenPointer(path, file, emptyList()).dropLast(1))),
        )
        val order = mutableListOf<JsonElement>()
        val files = args["files"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
        if (files.isNotEmpty()) {
            doc["sets"] = JsonObject(
                mapOf("foundation" to JsonObject(mapOf("sources" to JsonArray(files.map { link(it) })))),
            )
            order.add(JsonObject(mapOf("\$ref" to JsonPrimitive("#/sets/foundation"))))
        }
        val dimension = str(args["dimension"])?.trim().orEmpty()
        if (dimension.isNotEmpty()) {
            val options = args["options"]?.jsonArray?.map { it.jsonObject } ?: emptyList()
            val names = options.map { str(it["name"])?.trim().orEmpty() }
            if (names.any { it.isEmpty() } || names.map { it.lowercase() }.toSet().size != names.size) {
                throw IllegalArgumentException("Give the two choices different names.")
            }
            val contexts = linkedMapOf<String, JsonElement>()
            for (i in options.indices) {
                val optFile = str(options[i]["file"])?.takeIf { it.isNotEmpty() }
                contexts[names[i]] = JsonArray(if (optFile != null) listOf(link(optFile)) else emptyList())
            }
            val modMap = linkedMapOf<String, JsonElement>("contexts" to JsonObject(contexts))
            val defIdx = str(args["default"])
            if (!defIdx.isNullOrEmpty()) {
                val defName = defIdx.toIntOrNull()?.let { names.getOrNull(it) }
                if (defName != null) modMap["default"] = JsonPrimitive(defName)
            }
            doc["modifiers"] = JsonObject(mapOf(dimension to JsonObject(modMap)))
            val modPtr = serializeTokenPointer(path, path, listOf("modifiers", dimension))
            order.add(JsonObject(mapOf("\$ref" to JsonPrimitive(modPtr))))
        }
        doc["resolutionOrder"] = JsonArray(order)
        return reviewCreateSource(workspace, path, prettyFormat(JsonObject(doc)) + "\n")
    }

    private fun runBulkRename(
        workspace: Workspace,
        scope: ResolutionScopeData?,
        bulkScope: ResolverBulkScope?,
        args: JsonObject,
    ): EngineReview {
        val graph = scope?.result?.graph ?: workspace.graph
        val findStr = str(args["find"]).orEmpty()
        val regex = if (bool(args["regex"]) && findStr.isNotEmpty()) Regex(findStr) else null
        val mode = str(args["mode"]).orEmpty()
        val nameArg = str(args["name"]).orEmpty()
        val caseStyle = str(args["caseStyle"]).orEmpty()
        val paths = args["paths"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
        val moves = paths.mapNotNull { path ->
            val current = graph.tokens[path] ?: throw IllegalStateException("The selected token was removed.")
            val leaf = path.substringAfterLast('.')
            val nextLeaf = when {
                mode == "case" -> applyCaseStyle(leaf, caseStyle)
                mode == "prefix" -> nameArg + leaf
                mode == "suffix" -> leaf + nameArg
                regex != null -> regex.replace(leaf, nameArg)
                findStr.isNotEmpty() -> leaf.replace(findStr, nameArg)
                else -> leaf
            }
            if (nextLeaf == leaf) {
                null
            } else {
                val prefix = if ('.' in path) path.substringBeforeLast('.') + "." else ""
                Move(path, prefix + nextLeaf, current.file)
            }
        }
        return if (bulkScope != null) {
            reviewResolverStructure(
                workspace,
                bulkScope,
                "rename",
                moves.map { StructureChange(it.path, it.to) },
            )
        } else {
            reviewMoves(workspace, moves, rename = true)
        }
    }

    private fun runStructure(
        workspace: Workspace,
        bulkScope: ResolverBulkScope?,
        operation: String,
        args: JsonObject,
    ): EngineReview {
        val paths = args["paths"]?.jsonArray?.mapNotNull { str(it) } ?: emptyList()
        val moves = parseMoves(args["moves"])
        if (bulkScope != null) {
            val resolvedChanges = if (moves.isNotEmpty()) {
                moves.map { StructureChange(it.path, it.to) }
            } else {
                paths.map { StructureChange(it, null) }
            }
            val targetObj = (args["target"] as? JsonObject)?.let { t ->
                val lObj = t["layer"] as? JsonObject
                val lSet = str(lObj?.get("set"))
                val lOpt = (lObj?.get("option") as? JsonObject)?.let { o ->
                    str(o["modifier"]).orEmpty() to str(o["context"]).orEmpty()
                }
                val sObj = t["source"] as? JsonObject
                val src = ResolverOrigin(
                    file = str(sObj?.get("file")).orEmpty(),
                    parts = sObj?.get("parts")?.jsonArray?.mapNotNull { str(it) } ?: emptyList(),
                    set = str(sObj?.get("set")),
                    modifier = str(sObj?.get("modifier")),
                    context = str(sObj?.get("context")),
                )
                MoveDestination(
                    layer = ResolverLayer(set = lSet, option = lOpt),
                    source = src,
                    group = str(t["group"]).orEmpty(),
                )
            }
            return reviewResolverStructure(workspace, bulkScope, operation, resolvedChanges, targetObj)
        }
        return when (operation) {
            "delete" -> reviewDelete(workspace, paths)
            "duplicate" -> reviewDuplicate(workspace, moves)
            else -> reviewMoves(workspace, moves, rename = operation == "rename")
        }
    }

    private fun runProposalExport(workspace: Workspace): JsonElement {
        val baseSources = workspace.baseline.map { Source(it.path, it.text) }
        val curSources = workspace.files.map { Source(it.path, it.text) }
        val baseline = openWorkspace(workspace.name, baseSources, validateProject = false)
        val changes = workspace.graph.tokens.entries.mapNotNull { (path, token) ->
            val before = baseline.graph.tokens[path]
            if (before != null && !sameSourceValue(before.value, token.value)) {
                JsonObject(
                    mapOf(
                        "path" to JsonPrimitive(path),
                        "before" to before.value,
                        "after" to token.value,
                    ),
                )
            } else {
                null
            }
        }
        if (changes.isNotEmpty()) {
            try {
                val payload = JsonObject(
                    mapOf(
                        "schemaVersion" to JsonPrimitive(1),
                        "changes" to JsonArray(changes),
                    ),
                ).toString()
                val replayed = reviewProposal(baseline, payload).next
                val replayedSources = replayed.files.map { Source(it.path, it.text) }
                val rem = workspaceChanges(
                    Workspace(workspace.name, replayedSources, workspace.files, workspace.graph),
                )
                if (rem.isEmpty()) {
                    return JsonObject(
                        mapOf(
                            "schemaVersion" to JsonPrimitive(1),
                            "sourceRevision" to JsonPrimitive(sourceDigest(baseSources)),
                            "changes" to JsonArray(changes),
                        ),
                    )
                }
            } catch (_: Throwable) {
                // Structural edits carry complete source preimages.
            }
        }
        val proposal = sourceChanges(baseSources, sourceDigest(baseSources), curSources)
        val changeArr = proposal["changes"]?.jsonArray
        if (changeArr == null || changeArr.isEmpty()) throw NoChangesException()
        return proposal
    }

    private fun runLatest(workspace: Workspace, request: JsonObject, args: JsonObject): JsonObject {
        val latestFiles = args["files"]?.jsonArray?.map {
            wireJson.decodeFromJsonElement<Source>(it)
        } ?: emptyList()
        val choices = parseRepositoryChoices(args["choices"])
        val renames = parseSourceRenameChoices(args["renames"])
        val latestWork = openWorkspace(workspace.name, latestFiles)
        val result = reviewAgainstLatest(workspace, latestWork, choices, renames)
        val next = result?.next ?: latestWork.copy(baseline = latestFiles)
        cacheWorkspace(next)
        val reviewed = if (result != null) {
            reviewView(result, request)
        } else {
            JsonObject(
                mapOf(
                    "view" to inspectResult(next, request, includeSnapshot = true),
                    "diff" to JsonPrimitive(""),
                    "validationErrors" to JsonArray(emptyList()),
                    "impact" to JsonArray(emptyList()),
                ),
            )
        }
        if (!bool(args["previewCurrent"])) return reviewed
        val nextSources = next.files.map { Source(it.path, it.text) }
        val curSources = workspace.files.map { Source(it.path, it.text) }
        val previewChanges = workspaceChanges(Workspace(workspace.name, curSources, next.files, next.graph))
        if (previewChanges.isEmpty()) {
            val out = LinkedHashMap(reviewed)
            out["diff"] = JsonPrimitive("")
            out["impact"] = JsonArray(emptyList())
            out["previewChanges"] = JsonArray(emptyList())
            return JsonObject(out)
        }
        val preview = reviewRepositorySources(workspace.name, curSources, nextSources)
        val previewView = LinkedHashMap(reviewView(preview, request))
        previewView["view"] = inspectResult(next, request, includeSnapshot = true)
        previewView["previewChanges"] = JsonArray(
            previewChanges.map { fc ->
                JsonObject(
                    mapOf(
                        "path" to JsonPrimitive(fc.path),
                        "before" to (fc.before?.let { JsonPrimitive(it) } ?: JsonNull),
                        "after" to (fc.after?.let { JsonPrimitive(it) } ?: JsonNull),
                    ),
                )
            },
        )
        return JsonObject(previewView)
    }

    private fun applyCaseStyle(name: String, style: String): String {
        val normalized = name
            .replace(Regex("([a-z0-9])([A-Z])"), "$1 $2")
            .split(Regex("[-_\\s]+"))
            .filter { it.isNotEmpty() }
        if (normalized.isEmpty()) return name
        return when (style) {
            "kebab" -> normalized.joinToString("-") { it.lowercase() }
            "snake" -> normalized.joinToString("_") { it.lowercase() }
            "camel" -> normalized.mapIndexed { idx, part ->
                val lower = part.lowercase()
                if (idx == 0) lower else lower.replaceFirstChar { it.uppercase() }
            }.joinToString("")
            "pascal" -> normalized.joinToString("") { part ->
                part.lowercase().replaceFirstChar { it.uppercase() }
            }
            "lower" -> name.lowercase()
            "upper" -> name.uppercase()
            else -> name
        }
    }

    private fun parseBulkEdit(obj: JsonObject): BulkEdit {
        return when (str(obj["kind"])) {
            "value" -> BulkEdit.Value(
                value = obj["value"] ?: JsonNull,
                pointer = str(obj["pointer"])?.takeIf { it.isNotEmpty() },
                referenceFile = str(obj["referenceFile"])?.takeIf { it.isNotEmpty() },
                replaceLinks = bool(obj["replaceLinks"]),
            )
            "description" -> BulkEdit.Description(
                value = str(obj["value"]) ?: str(obj["description"]).orEmpty(),
                mode = str(obj["mode"]) ?: "set",
                find = str(obj["find"]).orEmpty(),
                regex = bool(obj["regex"]),
            )
            "type" -> BulkEdit.Type(
                value = str(obj["value"]) ?: str(obj["type"]).orEmpty(),
                replacement = obj["replacement"]?.takeIf { it !is JsonNull },
                referenceFile = str(obj["referenceFile"])?.takeIf { it.isNotEmpty() },
                updateConsumers = bool(obj["updateConsumers"]),
            )
            "convertUnit" -> BulkEdit.ConvertUnit(
                targetUnit = str(obj["targetUnit"]).orEmpty(),
                convertValue = !obj.containsKey("convertValue") || bool(obj["convertValue"]),
                rootPx = obj["rootPx"]?.jsonPrimitive?.doubleOrNull ?: 16.0,
                decimals = obj["decimals"]?.jsonPrimitive?.intOrNull ?: 3,
                includeNested = !obj.containsKey("includeNested") || bool(obj["includeNested"]),
                replaceLinks = bool(obj["replaceLinks"]),
            )
            "math" -> BulkEdit.MathTransform(
                op = str(obj["op"]) ?: "multiply",
                operand = obj["operand"]?.jsonPrimitive?.doubleOrNull ?: 1.0,
                min = obj["min"]?.jsonPrimitive?.doubleOrNull,
                max = obj["max"]?.jsonPrimitive?.doubleOrNull,
                decimals = obj["decimals"]?.jsonPrimitive?.intOrNull ?: 3,
                includeNested = bool(obj["includeNested"]),
                replaceLinks = bool(obj["replaceLinks"]),
            )
            "color" -> BulkEdit.ColorTransform(
                mode = str(obj["mode"]) ?: "convertSpace",
                targetSpace = str(obj["targetSpace"])?.takeIf { it.isNotEmpty() },
                lightnessDelta = obj["lightnessDelta"]?.jsonPrimitive?.doubleOrNull ?: 0.0,
                chromaScale = obj["chromaScale"]?.jsonPrimitive?.doubleOrNull ?: 1.0,
                hueDelta = obj["hueDelta"]?.jsonPrimitive?.doubleOrNull ?: 0.0,
                alpha = obj["alpha"]?.jsonPrimitive?.doubleOrNull,
                alphaMode = str(obj["alphaMode"]) ?: "keep",
                hexMode = str(obj["hexMode"]) ?: "keep",
                includeNested = !obj.containsKey("includeNested") || bool(obj["includeNested"]),
                replaceLinks = bool(obj["replaceLinks"]),
            )
            "unlinkAliases" -> BulkEdit.UnlinkAliases(
                includeSubfields = !obj.containsKey("includeSubfields") || bool(obj["includeSubfields"]),
            )
            "retargetAliases" -> BulkEdit.RetargetAliases(
                find = str(obj["find"]).orEmpty(),
                replace = str(obj["replace"]).orEmpty(),
                regex = bool(obj["regex"]),
            )
            "metadata" -> BulkEdit.Metadata(
                deprecatedMode = str(obj["deprecatedMode"]) ?: "keep",
                deprecatedReason = str(obj["deprecatedReason"]).orEmpty(),
                extensionNamespace = str(obj["extensionNamespace"]).orEmpty(),
                extensionMode = str(obj["extensionMode"]) ?: "keep",
                extensionValue = obj["extensionValue"]?.takeIf { it !is JsonNull },
            )
            else -> {
                val valueEl = obj["value"]
                if (valueEl != null && valueEl !is JsonNull) {
                    BulkEdit.Value(
                        value = valueEl,
                        pointer = str(obj["pointer"])?.takeIf { it.isNotEmpty() },
                        referenceFile = str(obj["referenceFile"])?.takeIf { it.isNotEmpty() },
                        replaceLinks = bool(obj["replaceLinks"]),
                    )
                } else {
                    val descEl = obj["description"]
                    if (descEl != null && descEl !is JsonNull) {
                        BulkEdit.Description(str(descEl).orEmpty())
                    } else {
                        BulkEdit.Type(
                            value = str(obj["type"]).orEmpty(),
                            replacement = obj["replacement"]?.takeIf { it !is JsonNull },
                            referenceFile = str(obj["referenceFile"])?.takeIf { it.isNotEmpty() },
                        )
                    }
                }
            }
        }
    }

    private fun parseMoves(element: JsonElement?): List<Move> {
        val arr = element as? JsonArray ?: return emptyList()
        return arr.map { item ->
            val obj = item.jsonObject
            Move(
                path = str(obj["path"]).orEmpty(),
                to = str(obj["to"]).orEmpty(),
                file = str(obj["file"]).orEmpty(),
            )
        }
    }

    private fun str(element: JsonElement?): String? =
        (element as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun bool(element: JsonElement?): Boolean =
        (element as? JsonPrimitive)?.booleanOrNull == true

    private fun prettyFormat(element: JsonElement): String =
        kotlinx.serialization.json.Json {
            prettyPrint = true
            prettyPrintIndent = "  "
        }.encodeToString(JsonElement.serializer(), element)
}
