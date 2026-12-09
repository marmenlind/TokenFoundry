package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.CloudWorkspace
import com.lindstruct.foundry.model.FileChange
import com.lindstruct.foundry.model.RepositoryPin
import com.lindstruct.foundry.model.ServiceStatusBadge
import com.lindstruct.foundry.model.ServiceStatusEntry
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.wireJson
import kotlin.math.pow
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull

const val MAXIMUM_FIGMA_BYTES: Int = 8 * 1024 * 1024
const val maximumFigmaBytes: Int = MAXIMUM_FIGMA_BYTES
private const val PROJECT_FILE_NAME = "foundry.project.json"

val REPOSITORY_NAME_REGEX = Regex(
    "^[a-z0-9][a-z0-9-]*/(?!\\.{1,2}$)[a-z0-9_.-]+$",
    RegexOption.IGNORE_CASE,
)

private val NATIVE_MAPPING_ID_REGEX = Regex("^[a-zA-Z0-9_-]+$")
private val ALIAS_REGEX = Regex("^\\{([^{}]+)\\}$")
private val HEX_COLOR_REGEX = Regex("^#[a-f0-9]{6}(?:[a-f0-9]{2})?$", RegexOption.IGNORE_CASE)
private val UUID_REGEX = Regex(
    "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    RegexOption.IGNORE_CASE,
)

private val EASING_KINDS = setOf(
    "EASE_IN",
    "EASE_OUT",
    "EASE_IN_AND_OUT",
    "LINEAR",
    "EASE_IN_BACK",
    "EASE_OUT_BACK",
    "EASE_IN_AND_OUT_BACK",
    "CUSTOM_CUBIC_BEZIER",
    "GENTLE",
    "QUICK",
    "BOUNCY",
    "SLOW",
    "CUSTOM_SPRING",
    "HOLD",
)

private val OPACITY_SCOPE_REGEX = Regex("(?:^|[.-])opacity(?:\\.\\${'$'}root)?$")
private val FONT_SIZE_SCOPE_REGEX = Regex(
    "font-size|typescale\\..+\\.size(?:\\.\\${'$'}root)?$|" +
        "(?:label-text|headline|supporting-text|input-text)\\.size(?:\\.\\${'$'}root)?$",
)
private val LETTER_SPACING_SCOPE_REGEX = Regex("tracking|letter-spacing")
private val SHAPE_SCOPE_REGEX = Regex("(?:^|\\.)shape(?:\\.|$)")
private val CORNER_RADIUS_SCOPE_REGEX = Regex("corner|radius")
private val STROKE_SCOPE_REGEX = Regex("outline\\.width|border\\.width|thickness|stroke")
private val GAP_SCOPE_REGEX = Regex("spacing|space|gap|padding|margin|inset")

enum class TokenVariableScope {
    ALL_SCOPES,
    TEXT_CONTENT,
    CORNER_RADIUS,
    WIDTH_HEIGHT,
    GAP,
    ALL_FILLS,
    FRAME_FILL,
    SHAPE_FILL,
    TEXT_FILL,
    STROKE_COLOR,
    STROKE_FLOAT,
    EFFECT_FLOAT,
    EFFECT_COLOR,
    OPACITY,
    COLOR_OPACITY,
    FONT_FAMILY,
    FONT_STYLE,
    FONT_WEIGHT,
    FONT_SIZE,
    LINE_HEIGHT,
    LETTER_SPACING,
    PARAGRAPH_SPACING,
    PARAGRAPH_INDENT,
}

data class BezierPoints(
    val x1: Double,
    val y1: Double,
    val x2: Double,
    val y2: Double,
)

data class SpringParams(
    val bounce: Double,
)

data class FigmaEasing(
    val type: String,
    val easingFunctionCubicBezier: BezierPoints? = null,
    val easingFunctionSpring: SpringParams? = null,
)

data class NativeDestination(
    val name: String,
    val id: String? = null,
)

data class NativeMapping(
    val id: String,
    val collection: NativeDestination,
    val mode: NativeDestination,
    val resolver: String? = null,
    val resolverId: String? = null,
    val inputs: Map<String, JsonElement>? = null,
    val rootFontSize: Double? = null,
)

data class NativeOptions(
    val rootFontSize: Double? = null,
    val mappings: List<NativeMapping>? = null,
)

data class NativeOrigin(
    val file: String,
    val parts: List<String>,
)

data class NativeTarget(
    val mapping: String,
    val token: String,
    val collection: NativeDestination,
    val mode: NativeDestination,
    val origin: NativeOrigin? = null,
)

data class GitHubSessionInput(
    val state: String,
    val login: String = "",
    val repositories: List<String> = emptyList(),
)

data class RepositoryOperationInput(
    val client: String = "",
    val phase: String,
    val problem: String? = null,
)

private data class ProjectedVariable(
    val type: String,
    val value: JsonElement,
    val unit: String? = null,
    val projection: String? = null,
    val projectionReason: String? = null,
    val scale: Double? = null,
)

private data class VariableRowEntry(
    val path: String,
    val name: String,
    val file: String,
    val files: List<String>?,
    val description: String,
    val type: String,
    val sourceType: String,
    val before: JsonElement,
    val resolvedSource: JsonElement?,
    val value: JsonElement,
    val alias: String?,
    val unit: String?,
    var editable: Boolean,
    val target: NativeTarget?,
    val projection: String?,
    val projectionReason: String?,
    val scale: Double?,
    val scopes: List<TokenVariableScope>? = null,
    val hiddenFromPublishing: Boolean? = null,
)

private data class StyleRowEntry(
    val path: String,
    val name: String,
    val file: String,
    val description: String,
    val sourceType: String,
    val styleType: String,
    val hiddenFromPublishing: Boolean? = null,
    val value: JsonElement,
    var bindings: Map<String, String>? = null,
    val rootFontSize: Double? = null,
)

private data class FigmaExtensionConfig(
    val scopes: List<TokenVariableScope>? = null,
    val hiddenFromPublishing: Boolean? = null,
)

private val validScopeByName: Map<String, TokenVariableScope> =
    TokenVariableScope.entries.associateBy { it.name }

private fun parseFigmaExtensions(node: JsonObject?): FigmaExtensionConfig? {
    val extensions = node?.get("\$extensions") as? JsonObject ?: return null
    val figmaExt = extensions["com.figma"] as? JsonObject ?: return null
    val rawScopes = figmaExt["scopes"] as? JsonArray
    val scopes = rawScopes?.mapNotNull { item ->
        primitiveString(item)?.let(validScopeByName::get)
    }
    val hidden = (figmaExt["hiddenFromPublishing"] as? JsonPrimitive)?.booleanOrNull
    if (scopes == null && hidden == null) return null
    return FigmaExtensionConfig(scopes = scopes, hiddenFromPublishing = hidden)
}

fun sameSourceValue(a: JsonElement?, b: JsonElement?): Boolean =
    compareJsonValues(a, b, nativeFloats = false)

fun sameValue(a: JsonElement?, b: JsonElement?): Boolean =
    compareJsonValues(a, b, nativeFloats = true)

private fun compareJsonValues(a: JsonElement?, b: JsonElement?, nativeFloats: Boolean): Boolean {
    if (a == null && b == null) return true
    if (a == null || b == null) return false
    return when {
        a is JsonNull && b is JsonNull -> true
        a is JsonPrimitive && b is JsonPrimitive -> compareJsonPrimitives(a, b, nativeFloats)
        a is JsonArray && b is JsonArray ->
            a.size == b.size && a.indices.all { index -> compareJsonValues(a[index], b[index], nativeFloats) }
        a is JsonObject && b is JsonObject ->
            a.size == b.size && a.keys.all { key ->
                b.containsKey(key) && compareJsonValues(a[key], b[key], nativeFloats)
            }
        else -> false
    }
}

private fun compareJsonPrimitives(a: JsonPrimitive, b: JsonPrimitive, nativeFloats: Boolean): Boolean {
    if (a.isString || b.isString) {
        return a.isString && b.isString && a.content == b.content
    }
    val boolA = a.booleanOrNull
    val boolB = b.booleanOrNull
    if (boolA != null || boolB != null) {
        return boolA != null && boolA == boolB
    }
    if (!nativeFloats) {
        val longA = a.longOrNull
        val longB = b.longOrNull
        if (longA != null && longB != null) return longA == longB
    }
    val numA = a.doubleOrNull ?: return a.content == b.content
    val numB = b.doubleOrNull ?: return false
    if (!numA.isFinite() || !numB.isFinite()) return false
    val normA = normalizeNumber(numA, nativeFloats)
    val normB = normalizeNumber(numB, nativeFloats)
    return normA == normB
}

private fun normalizeNumber(value: Double, nativeFloats: Boolean): Double {
    val rounded = if (nativeFloats) value.toFloat().toDouble() else value
    return if (rounded == 0.0) 0.0 else rounded
}

fun isSourceFiles(value: JsonElement?): Boolean {
    val array = value as? JsonArray ?: return false
    if (array.isEmpty() || array.size > MAXIMUM_PROJECT_FILES) return false
    return array.all { item ->
        val obj = item as? JsonObject ?: return@all false
        val path = primitiveString(obj["path"]) ?: return@all false
        primitiveString(obj["text"]) ?: return@all false
        path.isNotEmpty()
    }
}

fun isSourceSnapshot(value: JsonElement?): Boolean {
    val obj = value as? JsonObject ?: return false
    return primitiveString(obj["name"]) != null && isSourceFiles(obj["files"])
}

fun sourceSnapshot(files: List<Source>, name: String = ""): JsonObject = JsonObject(
    linkedMapOf(
        "name" to JsonPrimitive(name),
        "revision" to JsonPrimitive(sourceDigest(files)),
        "files" to JsonArray(
            files.map { file ->
                JsonObject(
                    linkedMapOf(
                        "path" to JsonPrimitive(file.path),
                        "text" to JsonPrimitive(file.text),
                    ),
                )
            },
        ),
    ),
)

fun sourceChanges(
    before: List<Source>,
    beforeRevision: String,
    currentFiles: List<Source>,
): JsonObject {
    val identities = sourceIdentities(before)
    val beforeMap = LinkedHashMap<String, String>(before.size)
    for (file in before) {
        beforeMap[file.path] = file.text
    }
    val fileChanges = mutableListOf<FileChange>()
    for (file in currentFiles) {
        val original = beforeMap.remove(file.path)
        if (original != file.text) {
            fileChanges.add(FileChange(path = file.path, before = original, after = file.text))
        }
    }
    for ((path, text) in beforeMap) {
        fileChanges.add(FileChange(path = path, before = text, after = null))
    }
    val proposalChanges = fileChanges.map { change ->
        val id = identities[change.path]
        val sourceObj = linkedMapOf<String, JsonElement>("file" to JsonPrimitive(change.path))
        if (id != null) {
            sourceObj["id"] = JsonPrimitive(id)
        }
        JsonObject(
            linkedMapOf(
                "path" to JsonPrimitive(change.path),
                "before" to (change.before?.let(::JsonPrimitive) ?: JsonNull),
                "after" to (change.after?.let(::JsonPrimitive) ?: JsonNull),
                "source" to JsonObject(sourceObj),
            ),
        )
    }
    return JsonObject(
        linkedMapOf(
            "schemaVersion" to JsonPrimitive(1),
            "sourceRevision" to JsonPrimitive(beforeRevision),
            "changes" to JsonArray(proposalChanges),
        ),
    )
}

fun isFigmaEasing(value: JsonElement?): Boolean = parseFigmaEasing(value) != null

fun isCubicEasing(value: JsonElement?): Boolean =
    parseFigmaEasing(value)?.let { it.type == "CUSTOM_CUBIC_BEZIER" && it.easingFunctionCubicBezier != null } == true

fun isCubicEasing(value: FigmaEasing?): Boolean =
    value != null && value.type == "CUSTOM_CUBIC_BEZIER" && value.easingFunctionCubicBezier != null

fun cubicFromPoints(value: JsonElement?): FigmaEasing? {
    val array = value as? JsonArray ?: return null
    if (array.size != 4) return null
    val x1 = finiteJsonNumber(array[0]) ?: return null
    val y1 = finiteJsonNumber(array[1]) ?: return null
    val x2 = finiteJsonNumber(array[2]) ?: return null
    val y2 = finiteJsonNumber(array[3]) ?: return null
    if (x1 !in 0.0..1.0 || x2 !in 0.0..1.0) return null
    return FigmaEasing(
        type = "CUSTOM_CUBIC_BEZIER",
        easingFunctionCubicBezier = BezierPoints(x1, y1, x2, y2),
    )
}

fun easingPoints(value: FigmaEasing): List<Double> {
    val points = requireNotNull(value.easingFunctionCubicBezier) {
        "Easing does not contain cubic Bézier points."
    }
    return listOf(points.x1, points.y1, points.x2, points.y2)
}

fun parseEasingInput(text: String): FigmaEasing {
    val parsed = try {
        wireJson.parseToJsonElement(text)
    } catch (_: Exception) {
        throw IllegalArgumentException("Enter four control points for the cubic Bézier curve.")
    }
    val array = parsed as? JsonArray
        ?: throw IllegalArgumentException("Enter finite control points. X1 and X2 must be between 0 and 1.")
    if (array.size != 4) {
        throw IllegalArgumentException("Enter finite control points. X1 and X2 must be between 0 and 1.")
    }
    val nums = array.map { item ->
        when (item) {
            is JsonPrimitive -> when {
                item.isString -> item.content.trim().takeIf { it.isNotEmpty() }?.toDoubleOrNull() ?: Double.NaN
                item.booleanOrNull != null -> Double.NaN
                else -> item.doubleOrNull ?: Double.NaN
            }
            else -> Double.NaN
        }
    }
    if (nums.any { !it.isFinite() } || nums[0] !in 0.0..1.0 || nums[2] !in 0.0..1.0) {
        throw IllegalArgumentException("Enter finite control points. X1 and X2 must be between 0 and 1.")
    }
    return FigmaEasing(
        type = "CUSTOM_CUBIC_BEZIER",
        easingFunctionCubicBezier = BezierPoints(nums[0], nums[1], nums[2], nums[3]),
    )
}

fun sourceEasing(value: FigmaEasing, original: FigmaEasing? = null): FigmaEasing {
    if (!isCubicEasing(value)) return value
    val points = value.easingFunctionCubicBezier ?: return value
    val before = if (isCubicEasing(original)) original?.easingFunctionCubicBezier else null
    return FigmaEasing(
        type = "CUSTOM_CUBIC_BEZIER",
        easingFunctionCubicBezier = BezierPoints(
            x1 = sourcePoint(points.x1, before?.x1),
            y1 = sourcePoint(points.y1, before?.y1),
            x2 = sourcePoint(points.x2, before?.x2),
            y2 = sourcePoint(points.y2, before?.y2),
        ),
    )
}

fun roundedEasing(value: FigmaEasing): FigmaEasing {
    val points = requireNotNull(value.easingFunctionCubicBezier)
    return FigmaEasing(
        type = "CUSTOM_CUBIC_BEZIER",
        easingFunctionCubicBezier = BezierPoints(
            x1 = points.x1.toFloat().toDouble(),
            y1 = points.y1.toFloat().toDouble(),
            x2 = points.x2.toFloat().toDouble(),
            y2 = points.y2.toFloat().toDouble(),
        ),
    )
}

private fun sourcePoint(current: Double, original: Double?): Double {
    if (original != null && (current == original || current == original.toFloat().toDouble())) {
        return original
    }
    if (current == current.toFloat().toDouble()) {
        for (precision in 1..17) {
            val candidate = roundToSignificantDigits(current, precision)
            if (candidate.toFloat().toDouble() == current) return candidate
        }
    }
    return current
}

private fun roundToSignificantDigits(value: Double, precision: Int): Double {
    if (value == 0.0 || !value.isFinite()) return value
    val absValue = kotlin.math.abs(value)
    val magnitude = kotlin.math.floor(kotlin.math.log10(absValue)).toInt()
    val shift = precision - 1 - magnitude
    val factor = 10.0.pow(shift)
    return kotlin.math.round(value * factor) / factor
}

private fun parseFigmaEasing(value: JsonElement?): FigmaEasing? {
    val obj = value as? JsonObject ?: return null
    val type = primitiveString(obj["type"]) ?: return null
    if (type !in EASING_KINDS) return null
    val bezierElement = obj["easingFunctionCubicBezier"]
    val bezier = if (bezierElement != null) parseBezierPoints(bezierElement) ?: return null else null
    if (type == "CUSTOM_CUBIC_BEZIER" && bezier == null) return null
    val springElement = obj["easingFunctionSpring"]
    val spring = if (springElement != null) {
        val springObj = springElement as? JsonObject ?: return null
        val bounce = finiteJsonNumber(springObj["bounce"])
        if (bounce != null) {
            if (bounce !in 0.0..1.0) return null
            SpringParams(bounce)
        } else if (springObj.containsKey("bounce")) {
            return null
        } else {
            SpringParams(0.0)
        }
    } else {
        null
    }
    if (type == "CUSTOM_SPRING" && spring == null) return null
    return FigmaEasing(type = type, easingFunctionCubicBezier = bezier, easingFunctionSpring = spring)
}

private fun parseBezierPoints(value: JsonElement): BezierPoints? {
    val obj = value as? JsonObject ?: return null
    val x1 = finiteJsonNumber(obj["x1"]) ?: return null
    val y1 = finiteJsonNumber(obj["y1"]) ?: return null
    val x2 = finiteJsonNumber(obj["x2"]) ?: return null
    val y2 = finiteJsonNumber(obj["y2"]) ?: return null
    if (x1 !in 0.0..1.0 || x2 !in 0.0..1.0) return null
    return BezierPoints(x1, y1, x2, y2)
}

private fun figmaEasingToJson(easing: FigmaEasing): JsonObject {
    val map = linkedMapOf<String, JsonElement>("type" to JsonPrimitive(easing.type))
    easing.easingFunctionCubicBezier?.let { points ->
        map["easingFunctionCubicBezier"] = JsonObject(
            linkedMapOf(
                "x1" to toJsonNumber(points.x1),
                "y1" to toJsonNumber(points.y1),
                "x2" to toJsonNumber(points.x2),
                "y2" to toJsonNumber(points.y2),
            ),
        )
    }
    easing.easingFunctionSpring?.let { spring ->
        map["easingFunctionSpring"] = JsonObject(
            linkedMapOf("bounce" to toJsonNumber(spring.bounce)),
        )
    }
    return JsonObject(map)
}

fun isNativeMapping(value: JsonElement?): Boolean = parseNativeMapping(value) != null

fun isNativeOptions(value: JsonElement?): Boolean = parseNativeOptions(value) != null

fun isNativeTarget(value: JsonElement?): Boolean = parseNativeTarget(value) != null

fun nativeCellPath(mapping: String, token: String): String = "$mapping:$token"

fun nativeGroup(target: NativeTarget): String = JsonArray(
    listOf(
        JsonPrimitive(target.collection.id ?: target.collection.name),
        JsonPrimitive(target.token),
    ),
).toString()

private fun parseNativeDestination(value: JsonElement?): NativeDestination? {
    val obj = value as? JsonObject ?: return null
    val name = primitiveString(obj["name"]) ?: return null
    if (name.trim().isEmpty()) return null
    val idElement = obj["id"]
    val id = if (idElement != null) primitiveString(idElement) ?: return null else null
    return NativeDestination(name = name, id = id)
}

private fun parsePositiveFontSize(value: JsonElement?): Pair<Boolean, Double?> {
    if (value == null) return true to null
    val num = finiteJsonNumber(value) ?: return false to null
    if (num <= 0.0) return false to null
    return true to num
}

private fun parseNativeMapping(value: JsonElement?): NativeMapping? {
    val obj = value as? JsonObject ?: return null
    val id = primitiveString(obj["id"]) ?: return null
    if (!NATIVE_MAPPING_ID_REGEX.matches(id)) return null
    val collection = parseNativeDestination(obj["collection"]) ?: return null
    val mode = parseNativeDestination(obj["mode"]) ?: return null
    val resolver = if (obj.containsKey("resolver")) {
        primitiveString(obj["resolver"]) ?: return null
    } else {
        null
    }
    val resolverId = if (obj.containsKey("resolverId")) {
        primitiveString(obj["resolverId"]) ?: return null
    } else {
        null
    }
    val inputs = if (obj.containsKey("inputs")) {
        val inputsObj = obj["inputs"] as? JsonObject ?: return null
        if (!inputsObj.values.all(::isValidJsonValue)) return null
        inputsObj
    } else {
        null
    }
    val (validSize, rootFontSize) = parsePositiveFontSize(obj["rootFontSize"])
    if (!validSize) return null
    return NativeMapping(
        id = id,
        collection = collection,
        mode = mode,
        resolver = resolver,
        resolverId = resolverId,
        inputs = inputs,
        rootFontSize = rootFontSize,
    )
}

private fun parseNativeOptions(value: JsonElement?): NativeOptions? {
    val obj = value as? JsonObject ?: return null
    val (validSize, rootFontSize) = parsePositiveFontSize(obj["rootFontSize"])
    if (!validSize) return null
    val mappings = if (obj.containsKey("mappings")) {
        val arr = obj["mappings"] as? JsonArray ?: return null
        val parsed = arr.map { parseNativeMapping(it) ?: return null }
        if (parsed.map { it.id }.toSet().size != parsed.size) return null
        parsed
    } else {
        null
    }
    return NativeOptions(rootFontSize = rootFontSize, mappings = mappings)
}

private fun parseNativeTarget(value: JsonElement?): NativeTarget? {
    val obj = value as? JsonObject ?: return null
    val mapping = primitiveString(obj["mapping"]) ?: return null
    val token = primitiveString(obj["token"]) ?: return null
    val collection = parseNativeDestination(obj["collection"]) ?: return null
    val mode = parseNativeDestination(obj["mode"]) ?: return null
    val origin = if (obj.containsKey("origin")) {
        val originObj = obj["origin"] as? JsonObject ?: return null
        val file = primitiveString(originObj["file"]) ?: return null
        val partsArr = originObj["parts"] as? JsonArray ?: return null
        val parts = partsArr.map { primitiveString(it) ?: return null }
        NativeOrigin(file = file, parts = parts)
    } else {
        null
    }
    return NativeTarget(
        mapping = mapping,
        token = token,
        collection = collection,
        mode = mode,
        origin = origin,
    )
}

fun isCuratedFigmaVariable(path: String, hiddenFromPublishing: Boolean? = null): Boolean =
    hiddenFromPublishing != true && path.isNotEmpty()

fun variableScopes(
    path: String,
    type: String,
    sourceType: String,
    explicitScopes: List<TokenVariableScope>? = null,
): List<TokenVariableScope> {
    if (explicitScopes != null) return explicitScopes
    if (type == "COLOR") return listOf(TokenVariableScope.ALL_FILLS, TokenVariableScope.STROKE_COLOR)
    if (type == "STRING") return listOf(TokenVariableScope.FONT_FAMILY)
    if (type == "BOOLEAN" || type == "TIMING" || type == "EASING") return emptyList()
    if (sourceType == "fontWeight") return listOf(TokenVariableScope.FONT_WEIGHT)
    if (!path.endsWith('\n') && OPACITY_SCOPE_REGEX.containsMatchIn(path)) {
        return listOf(TokenVariableScope.OPACITY)
    }
    if (path.contains("line-height")) return listOf(TokenVariableScope.LINE_HEIGHT)
    if (!path.endsWith('\n') && FONT_SIZE_SCOPE_REGEX.containsMatchIn(path)) {
        return listOf(TokenVariableScope.FONT_SIZE)
    }
    if (LETTER_SPACING_SCOPE_REGEX.containsMatchIn(path)) return listOf(TokenVariableScope.LETTER_SPACING)
    val isShape = SHAPE_SCOPE_REGEX.containsMatchIn(path) || CORNER_RADIUS_SCOPE_REGEX.containsMatchIn(path)
    if (isShape && !path.endsWith("radius-ratio")) return listOf(TokenVariableScope.CORNER_RADIUS)
    if (STROKE_SCOPE_REGEX.containsMatchIn(path)) {
        return listOf(TokenVariableScope.STROKE_FLOAT, TokenVariableScope.WIDTH_HEIGHT)
    }
    if (GAP_SCOPE_REGEX.containsMatchIn(path)) {
        return listOf(TokenVariableScope.GAP, TokenVariableScope.WIDTH_HEIGHT)
    }
    return listOf(TokenVariableScope.WIDTH_HEIGHT)
}

fun variableScopes(row: JsonObject): List<TokenVariableScope> {
    val explicit = (row["scopes"] as? JsonArray)?.mapNotNull { item ->
        primitiveString(item)?.let(validScopeByName::get)
    }
    return variableScopes(
        path = primitiveString(row["path"]).orEmpty(),
        type = primitiveString(row["type"]).orEmpty(),
        sourceType = primitiveString(row["sourceType"]).orEmpty(),
        explicitScopes = explicit,
    )
}

fun parseVariableValue(row: JsonObject, text: String): JsonElement {
    val type = primitiveString(row["type"]).orEmpty()
    val path = primitiveString(row["path"]).orEmpty()
    if (type == "EASING") return figmaEasingToJson(parseEasingInput(text))
    if (type == "FLOAT" || type == "TIMING") {
        val trimmed = text.trim()
        val value = if (trimmed.isEmpty()) null else trimmed.toDoubleOrNull()?.takeIf { it.isFinite() }
        if (value == null) throw IllegalArgumentException("Enter a finite number for $path.")
        if (type == "TIMING" && value < 0.0) {
            throw IllegalArgumentException("Duration cannot be negative for $path.")
        }
        return toJsonNumber(value)
    }
    if (type == "BOOLEAN") {
        if (text != "true" && text != "false") {
            throw IllegalArgumentException("Choose true or false for $path.")
        }
        return JsonPrimitive(text == "true")
    }
    if (type == "COLOR") {
        if (text.endsWith('\n') || !HEX_COLOR_REGEX.matches(text)) {
            throw IllegalArgumentException("Enter a color as #RRGGBB or #RRGGBBAA.")
        }
        fun channel(offset: Int): JsonPrimitive =
            toJsonNumber(text.substring(offset, offset + 2).toInt(16) / 255.0)
        val alpha = if (text.length == 7) toJsonNumber(1.0) else channel(7)
        return JsonObject(
            linkedMapOf(
                "r" to channel(1),
                "g" to channel(3),
                "b" to channel(5),
                "a" to alpha,
            ),
        )
    }
    return JsonPrimitive(text)
}

fun figmaBundle(
    name: String,
    files: List<ParsedFile>,
    options: JsonObject? = null,
): JsonObject {
    val parsedOptions = if (options != null) {
        parseNativeOptions(options)
            ?: throw IllegalArgumentException("Choose valid Figma destinations and a positive root font size.")
    } else {
        null
    }
    val sources = files.map { Source(it.path, it.text) }
    val identities = sourceIdentities(sources)
    val nativeOptions = parsedOptions?.mappings?.let { mappings ->
        val updated = mappings.map { mapping ->
            val path = if (mapping.resolverId != null) {
                identities.entries.firstOrNull { it.value == mapping.resolverId }?.key
                    ?: throw IllegalStateException(
                        "The mapped variant configuration was removed. Choose its replacement.",
                    )
            } else {
                mapping.resolver
            }
            val id = path?.let { identities[it] }
            mapping.copy(resolver = path ?: mapping.resolver, resolverId = id ?: mapping.resolverId)
        }
        parsedOptions.copy(mappings = updated)
    } ?: parsedOptions

    val contextual = files.any(::isResolverFile)
    val serializedFiles = wireJson.encodeToString(ListSerializer(Source.serializer()), sources)
    if (utf8ByteCount(serializedFiles) > maximumFigmaBytes) {
        throw IllegalStateException("The token workspace exceeds the Figma sync size limit.")
    }

    val variables = mutableListOf<VariableRowEntry>()
    val styles = mutableListOf<StyleRowEntry>()
    val seenStyles = hashSetOf<String>()
    val unsupported = mutableListOf<Pair<String, String>>()
    for (file in files) {
        val issue = file.parseIssue
        if (issue != null) {
            unsupported.add(file.path to issue.message)
        }
    }

    val readyNonResolvers = files.filter {
        it.parseIssue == null && !isProjectFile(it.path) && !isResolverFile(it)
    }
    val perFileTokenFiles by lazy(LazyThreadSafetyMode.NONE) {
        if (readyNonResolvers.size <= 1) {
            emptyMap()
        } else {
            val byPath = linkedMapOf<String, MutableList<String>>()
            for (file in readyNonResolvers) {
                val singleGraph = inspectDocuments(listOf(file))
                for (tokenPath in singleGraph.tokens.keys) {
                    byPath.getOrPut(tokenPath) { mutableListOf() }.add(file.path)
                }
            }
            byPath
        }
    }

    fun append(
        graph: TokenGraph,
        mapping: NativeMapping? = null,
        originLookup: ((String) -> NativeOrigin?)? = null,
    ) {
        val names = hashSetOf<String>()
        for ((logicalPath, token) in graph.tokens) {
            val path = if (mapping != null) nativeCellPath(mapping.id, logicalPath) else logicalPath
            val resolved = graph.resolved[logicalPath]
            val reason = if (contextual && mapping == null) {
                "Choose a source context in the native mapping configuration."
            } else {
                graph.issues[logicalPath]
                    ?: graph.validation[logicalPath]?.takeIf { it.isNotEmpty() }?.joinToString("; ")
            }
            val fontSize = mapping?.rootFontSize ?: parsedOptions?.rootFontSize
            val projected = if (token.type != null && resolved != null && reason == null) {
                projectTokenValue(token.type!!, resolved, fontSize)
            } else {
                null
            }
            if (projected == null) {
                val styleTypes = when (token.type) {
                    "typography" -> if (resolved is JsonObject) "typography" to "TEXT" else null
                    "shadow" -> if (
                        resolved is JsonObject ||
                        (resolved is JsonArray && resolved.isNotEmpty() && resolved.all { it is JsonObject })
                    ) {
                        "shadow" to "EFFECT"
                    } else {
                        null
                    }
                    "gradient" -> if (
                        resolved is JsonArray && resolved.isNotEmpty() && resolved.all { it is JsonObject }
                    ) {
                        "gradient" to "PAINT"
                    } else {
                        null
                    }
                    else -> null
                }
                if (styleTypes != null && resolved != null && reason == null) {
                    if (seenStyles.add(logicalPath)) {
                        val styleName = logicalPath.split('.').joinToString("/") { part ->
                            if (part == "\$root") "root-value" else part
                        }
                        val source = originLookup?.invoke(logicalPath) ?: if (mapping?.resolver == null) {
                            val inherited = token.inheritedSource
                            NativeOrigin(
                                file = inherited?.file ?: token.file,
                                parts = (inherited?.path ?: logicalPath).split('.'),
                            )
                        } else {
                            null
                        }
                        val figmaExt = parseFigmaExtensions(token.node)
                        val rawBindings = extractStyleBindings(
                            styleType = styleTypes.first,
                            authored = token.value,
                            mapPath = { refPath ->
                                if (mapping != null) nativeCellPath(mapping.id, refPath) else refPath
                            },
                        )
                        styles.add(
                            StyleRowEntry(
                                path = logicalPath,
                                name = styleName,
                                file = source?.file ?: token.file,
                                description = primitiveString(token.node["\$description"]).orEmpty(),
                                sourceType = styleTypes.first,
                                styleType = styleTypes.second,
                                hiddenFromPublishing = figmaExt?.hiddenFromPublishing,
                                value = resolved,
                                bindings = rawBindings.takeIf { it.isNotEmpty() },
                                rootFontSize = fontSize,
                            ),
                        )
                    }
                    continue
                }
                val fallback = "Source only. No native Figma mapping for ${token.type ?: "this type"}."
                unsupported.add(path to (reason ?: fallback))
                continue
            }
            val variableName = logicalPath.split('.').joinToString("/") { part ->
                if (part == "\$root") "root-value" else part
            }
            if (!names.add(variableName)) {
                throw IllegalStateException("Figma variable name collision: $variableName")
            }
            val tokenValue = token.value
            val reference = primitiveString(tokenValue)?.let { text ->
                ALIAS_REGEX.matchEntire(text)?.groupValues?.get(1)
            }
            val alias = if (reference != null && mapping != null) {
                nativeCellPath(mapping.id, reference)
            } else {
                reference
            }
            val direct = !token.node.containsKey("\$ref") &&
                token.inheritedFrom == null &&
                !token.overrides
            val origins = if (mapping == null && readyNonResolvers.size > 1) {
                perFileTokenFiles[logicalPath]?.takeIf { it.isNotEmpty() } ?: listOf(token.file)
            } else {
                listOf(token.file)
            }
            val source = originLookup?.invoke(logicalPath) ?: if (mapping?.resolver == null) {
                val inherited = token.inheritedSource
                NativeOrigin(
                    file = inherited?.file ?: token.file,
                    parts = (inherited?.path ?: logicalPath).split('.'),
                )
            } else {
                null
            }
            val description = primitiveString(token.node["\$description"]).orEmpty()
            val figmaExt = parseFigmaExtensions(token.node)
            val resolvedSource = if (!sameSourceValue(tokenValue, resolved)) resolved else null
            val target = mapping?.let {
                NativeTarget(
                    mapping = it.id,
                    token = logicalPath,
                    collection = it.collection,
                    mode = it.mode,
                    origin = source,
                )
            }
            variables.add(
                VariableRowEntry(
                    path = path,
                    name = variableName,
                    file = source?.file ?: token.file,
                    files = if (origins.size > 1) origins else null,
                    description = description,
                    type = projected.type,
                    sourceType = token.type.orEmpty(),
                    before = tokenValue ?: JsonNull,
                    resolvedSource = resolvedSource,
                    value = projected.value,
                    alias = alias,
                    unit = projected.unit,
                    editable = mapping == null && direct && projected.projection != "approximate",
                    target = target,
                    projection = projected.projection,
                    projectionReason = projected.projectionReason,
                    scale = projected.scale,
                    scopes = figmaExt?.scopes,
                    hiddenFromPublishing = figmaExt?.hiddenFromPublishing,
                ),
            )
        }
    }

    val workspaceGraph by lazy(LazyThreadSafetyMode.NONE) { inspectWorkspaceFiles(files) }

    val mappings = nativeOptions?.mappings
    if (!mappings.isNullOrEmpty()) {
        val destinations = hashSetOf<String>()
        for (mapping in mappings) {
            val cell = JsonArray(
                listOf(
                    JsonPrimitive(mapping.collection.id ?: mapping.collection.name),
                    JsonPrimitive(mapping.mode.id ?: mapping.mode.name),
                ),
            ).toString()
            if (!destinations.add(cell)) {
                throw IllegalStateException("Choose one source context for each collection mode.")
            }
            if (mapping.resolver == null) {
                if (contextual) {
                    throw IllegalStateException("Choose a variant configuration for ${mapping.mode.name}.")
                }
                append(workspaceGraph, mapping)
                continue
            }
            val resolverFile = files.firstOrNull { it.path == mapping.resolver && isResolverFile(it) }
                ?: throw IllegalStateException("Missing variant configuration.")
            val model = compileResolver(resolverFile, files)
            val resolution = resolveResolverRaw(model, mapping.inputs ?: emptyMap())
            if (resolution.errors.isNotEmpty() || model.issues.any { it.severity == "error" }) {
                throw IllegalStateException(
                    "Repair the variant configuration before mapping ${mapping.mode.name}.",
                )
            }
            append(resolution.graph, mapping) { tokenPath ->
                winningOrigins(resolution, tokenPath).lastOrNull()?.let { origin ->
                    NativeOrigin(file = origin.file, parts = origin.parts)
                }
            }
        }
        val groups = linkedMapOf<String, VariableRowEntry>()
        for (row in variables) {
            val target = row.target ?: continue
            val group = nativeGroup(target)
            val previous = groups[group]
            if (previous != null && previous.type != row.type) {
                throw IllegalStateException(
                    "Figma variables have one native type. Map ${target.token} into separate " +
                        "collections for its different types.",
                )
            }
            groups[group] = row
        }
    } else {
        append(workspaceGraph)
    }

    val byPath = variables.associateBy { it.path }
    for (row in variables) {
        if (row.alias != null && byPath[row.alias]?.type != row.type) {
            throw IllegalStateException("Figma cannot preserve the alias ${row.path} \u2192 ${row.alias}.")
        }
        if (row.before is JsonObject && row.before.containsKey("\$ref")) {
            row.editable = false
        }
    }
    for (style in styles) {
        val raw = style.bindings ?: continue
        val filtered = raw.filterValues { byPath.containsKey(it) }
        style.bindings = filtered.takeIf { it.isNotEmpty() }
    }

    val bundle = linkedMapOf<String, JsonElement>(
        "format" to JsonPrimitive("token-foundry/figma"),
        "version" to JsonPrimitive(1),
        "name" to JsonPrimitive(name),
    )
    if (nativeOptions != null) {
        bundle["nativeOptions"] = nativeOptionsToJson(nativeOptions)
    }
    bundle["revision"] = JsonPrimitive(sourceDigest(sources))
    bundle["files"] = JsonArray(
        sources.map { file ->
            JsonObject(
                linkedMapOf(
                    "path" to JsonPrimitive(file.path),
                    "text" to JsonPrimitive(file.text),
                ),
            )
        },
    )
    bundle["variables"] = JsonArray(variables.map(::variableRowToJson))
    if (styles.isNotEmpty()) {
        bundle["styles"] = JsonArray(styles.map(::styleRowToJson))
    }
    bundle["unsupported"] = JsonArray(
        unsupported.map { (path, reason) ->
            JsonObject(
                linkedMapOf(
                    "path" to JsonPrimitive(path),
                    "reason" to JsonPrimitive(reason),
                ),
            )
        },
    )
    return JsonObject(bundle)
}

fun readBundle(text: String, options: JsonObject? = null): JsonObject {
    if (utf8ByteCount(text) > maximumFigmaBytes * 2) {
        throw IllegalStateException("The Figma snapshot is too large.")
    }
    val value = wireJson.parseToJsonElement(text)
    if (!isSourceSnapshot(value)) {
        throw IllegalArgumentException("Choose a Foundry Figma snapshot with original source files.")
    }
    val obj = value.jsonObject
    val name = primitiveString(obj["name"]).orEmpty()
    val parsedFiles = obj["files"]!!.jsonArray.map { item ->
        val fileObj = item.jsonObject
        parseTokenFile(
            path = primitiveString(fileObj["path"]).orEmpty(),
            text = primitiveString(fileObj["text"]).orEmpty(),
        )
    }
    return figmaBundle(name, parsedFiles, options)
}

private fun inspectWorkspaceFiles(files: List<ParsedFile>): TokenGraph {
    val ready = files.filter { it.parseIssue == null && !isProjectFile(it.path) }
    val manifests = ready.filter(::isResolverFile)
    if (manifests.isEmpty()) return inspectDocuments(ready)
    val contextual = hashSetOf<String>()
    val models = manifests.map { compileResolver(it, ready) }
    for (model in models) {
        contextual.addAll(model.sourceFiles)
    }
    val standalone = ready.filter { it.path !in contextual }
    val inspectedInput = if (standalone.isNotEmpty()) {
        standalone + ready.filter { it.path in contextual && !isResolverFile(it) }
    } else {
        standalone
    }
    return inspectDocuments(inspectedInput)
}

private fun projectTokenValue(
    type: String,
    value: JsonElement,
    rootFontSize: Double?,
): ProjectedVariable? {
    if (type == "color" && value is JsonObject) {
        val space = primitiveString(value["colorSpace"])
        if (space == "srgb" && ColorMath.isValidSrgbColor(value)) {
            val components = value["components"] as? JsonArray
            if (components != null && components.size == 3) {
                val r = finiteJsonNumber(components[0])
                val g = finiteJsonNumber(components[1])
                val b = finiteJsonNumber(components[2])
                val a = if (value.containsKey("alpha")) finiteJsonNumber(value["alpha"]) else 1.0
                if (r != null && g != null && b != null && a != null && a in 0.0..1.0) {
                    return ProjectedVariable(
                        type = "COLOR",
                        value = rgbaObject(r, g, b, a),
                    )
                }
            }
        }
        if (space != "srgb") {
            val converted = ColorMath.convertColor(value, "srgb")
            val components = converted?.components
            if (components != null && components.size == 3) {
                val r = finiteJsonNumber(components[0])
                val g = finiteJsonNumber(components[1])
                val b = finiteJsonNumber(components[2])
                val a = if (value.containsKey("alpha")) finiteJsonNumber(value["alpha"]) else 1.0
                if (r != null && g != null && b != null && a != null) {
                    val reason = if (converted.clipped) {
                        "sRGB preview with clipped colors. Original color space stays unchanged."
                    } else {
                        "sRGB preview. Original color space stays unchanged."
                    }
                    return ProjectedVariable(
                        type = "COLOR",
                        value = rgbaObject(r, g, b, a),
                        projection = "approximate",
                        projectionReason = reason,
                    )
                }
            }
        }
    }
    if (type == "dimension" && value is JsonObject && primitiveString(value["unit"]) == "rem") {
        val num = finiteJsonNumber(value["value"])
        if (num != null && rootFontSize != null) {
            return ProjectedVariable(
                type = "FLOAT",
                value = toJsonNumber(num),
                unit = "rem",
                projection = "approximate",
                projectionReason = "Native pixels use the configured root font size. Source stays in rem.",
                scale = rootFontSize,
            )
        }
    }
    if (type == "fontFamily" && value is JsonArray) {
        val first = primitiveString(value.firstOrNull())
        if (first != null) {
            return ProjectedVariable(
                type = "STRING",
                value = JsonPrimitive(first),
                projection = "approximate",
                projectionReason = "Figma uses the first font. Full font stack stays unchanged.",
            )
        }
    }
    if (type == "number" || type == "fontWeight") {
        val num = finiteJsonNumber(value)
        if (num != null) return ProjectedVariable(type = "FLOAT", value = toJsonNumber(num))
    }
    if (type == "dimension" && value is JsonObject) {
        val num = finiteJsonNumber(value["value"])
        val unit = primitiveString(value["unit"])
        if (num != null && unit in setOf("px", "dp", "sp")) {
            return ProjectedVariable(type = "FLOAT", value = toJsonNumber(num), unit = unit)
        }
    }
    if (type == "duration" && value is JsonObject) {
        val num = finiteJsonNumber(value["value"])
        val unit = primitiveString(value["unit"])
        if (num != null && num >= 0.0 && unit in setOf("ms", "s")) {
            return ProjectedVariable(type = "TIMING", value = toJsonNumber(num), unit = unit)
        }
    }
    if (type == "fontFamily") {
        val font = primitiveString(value)
        if (font != null) return ProjectedVariable(type = "STRING", value = JsonPrimitive(font))
    }
    if (type == "cubicBezier") {
        val curve = cubicFromPoints(value)
        if (curve != null) return ProjectedVariable(type = "EASING", value = figmaEasingToJson(curve))
    }
    return null
}

private fun rgbaObject(r: Double, g: Double, b: Double, a: Double): JsonObject = JsonObject(
    linkedMapOf(
        "r" to toJsonNumber(r),
        "g" to toJsonNumber(g),
        "b" to toJsonNumber(b),
        "a" to toJsonNumber(a),
    ),
)

private fun extractStyleBindings(
    styleType: String,
    authored: JsonElement?,
    mapPath: (String) -> String,
): Map<String, String> {
    val out = linkedMapOf<String, String>()
    fun aliasRef(el: JsonElement?): String? =
        primitiveString(el)?.let { ALIAS_REGEX.matchEntire(it)?.groupValues?.get(1) }
    if (styleType == "typography" && authored is JsonObject) {
        for (key in listOf("fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing")) {
            val ref = aliasRef(authored[key])
            if (ref != null) out[key] = mapPath(ref)
        }
    } else if (styleType == "shadow") {
        val layers = when (authored) {
            is JsonArray -> authored
            is JsonObject -> listOf(authored)
            else -> emptyList()
        }
        layers.forEachIndexed { idx, layer ->
            val layerObj = layer as? JsonObject ?: return@forEachIndexed
            for (key in listOf("color", "offsetX", "offsetY", "blur", "spread")) {
                val ref = aliasRef(layerObj[key])
                if (ref != null) out["$idx.$key"] = mapPath(ref)
            }
        }
    } else if (styleType == "gradient" && authored is JsonArray) {
        authored.forEachIndexed { idx, stop ->
            val stopObj = stop as? JsonObject ?: return@forEachIndexed
            val ref = aliasRef(stopObj["color"])
            if (ref != null) out["stop.$idx.color"] = mapPath(ref)
        }
    }
    return out
}

private fun styleRowToJson(row: StyleRowEntry): JsonObject {
    val map = linkedMapOf<String, JsonElement>(
        "path" to JsonPrimitive(row.path),
        "name" to JsonPrimitive(row.name),
        "file" to JsonPrimitive(row.file),
        "description" to JsonPrimitive(row.description),
        "sourceType" to JsonPrimitive(row.sourceType),
        "styleType" to JsonPrimitive(row.styleType),
    )
    row.hiddenFromPublishing?.let { map["hiddenFromPublishing"] = JsonPrimitive(it) }
    map["value"] = row.value
    row.bindings?.let { bindings ->
        map["bindings"] = JsonObject(bindings.mapValues { JsonPrimitive(it.value) })
    }
    row.rootFontSize?.let { map["rootFontSize"] = toJsonNumber(it) }
    return JsonObject(map)
}

private fun variableRowToJson(row: VariableRowEntry): JsonObject {
    val map = linkedMapOf<String, JsonElement>(
        "path" to JsonPrimitive(row.path),
        "name" to JsonPrimitive(row.name),
        "file" to JsonPrimitive(row.file),
    )
    row.files?.let { files ->
        map["files"] = JsonArray(files.map(::JsonPrimitive))
    }
    map["description"] = JsonPrimitive(row.description)
    map["type"] = JsonPrimitive(row.type)
    map["sourceType"] = JsonPrimitive(row.sourceType)
    map["before"] = row.before
    row.resolvedSource?.let { map["resolvedSource"] = it }
    map["value"] = row.value
    row.alias?.let { map["alias"] = JsonPrimitive(it) }
    row.unit?.let { map["unit"] = JsonPrimitive(it) }
    map["editable"] = JsonPrimitive(row.editable)
    row.target?.let { map["target"] = nativeTargetToJson(it) }
    row.projection?.let { map["projection"] = JsonPrimitive(it) }
    row.projectionReason?.let { map["projectionReason"] = JsonPrimitive(it) }
    row.scale?.let { map["scale"] = toJsonNumber(it) }
    row.scopes?.let { scopes ->
        map["scopes"] = JsonArray(scopes.map { JsonPrimitive(it.name) })
    }
    row.hiddenFromPublishing?.let { map["hiddenFromPublishing"] = JsonPrimitive(it) }
    return JsonObject(map)
}

private fun nativeDestinationToJson(dest: NativeDestination): JsonObject {
    val map = linkedMapOf<String, JsonElement>("name" to JsonPrimitive(dest.name))
    dest.id?.let { map["id"] = JsonPrimitive(it) }
    return JsonObject(map)
}

private fun nativeOptionsToJson(options: NativeOptions): JsonObject {
    val map = linkedMapOf<String, JsonElement>()
    options.rootFontSize?.let { map["rootFontSize"] = toJsonNumber(it) }
    options.mappings?.let { mappings ->
        map["mappings"] = JsonArray(
            mappings.map { mapping ->
                val entry = linkedMapOf<String, JsonElement>(
                    "id" to JsonPrimitive(mapping.id),
                    "collection" to nativeDestinationToJson(mapping.collection),
                    "mode" to nativeDestinationToJson(mapping.mode),
                )
                mapping.resolver?.let { entry["resolver"] = JsonPrimitive(it) }
                mapping.resolverId?.let { entry["resolverId"] = JsonPrimitive(it) }
                mapping.inputs?.let { entry["inputs"] = JsonObject(it) }
                mapping.rootFontSize?.let { entry["rootFontSize"] = toJsonNumber(it) }
                JsonObject(entry)
            },
        )
    }
    return JsonObject(map)
}

private fun nativeTargetToJson(target: NativeTarget): JsonObject {
    val map = linkedMapOf<String, JsonElement>(
        "mapping" to JsonPrimitive(target.mapping),
        "token" to JsonPrimitive(target.token),
        "collection" to nativeDestinationToJson(target.collection),
        "mode" to nativeDestinationToJson(target.mode),
    )
    target.origin?.let { origin ->
        map["origin"] = JsonObject(
            linkedMapOf(
                "file" to JsonPrimitive(origin.file),
                "parts" to JsonArray(origin.parts.map(::JsonPrimitive)),
            ),
        )
    }
    return JsonObject(map)
}

fun githubStatus(
    enabled: Boolean,
    online: Boolean,
    session: GitHubSessionInput?,
    error: String?,
    repository: RepositoryPin?,
    dirty: Boolean,
    stale: Boolean,
    interrupted: Boolean,
    operation: RepositoryOperationInput?,
): ServiceStatusEntry {
    if (!enabled) {
        return ServiceStatusEntry(
            connection = statusBadge("bad", "Not available in this editor"),
            sync = statusBadge("pending", "No repository selected"),
        )
    }
    val unavailable = when {
        !online -> "Offline"
        !error.isNullOrEmpty() -> "Connection unavailable"
        session?.state == "signed-out" -> "Sign in to connect"
        session?.state == "forbidden" -> "Access denied"
        else -> null
    }
    if (unavailable != null) {
        val syncLabel = if (repository != null) "Sign in to check for changes" else "Choose a repository"
        return ServiceStatusEntry(
            connection = statusBadge("bad", unavailable),
            sync = statusBadge("pending", syncLabel),
        )
    }
    if (session == null || session.state != "connected") {
        return ServiceStatusEntry(
            connection = statusBadge("pending", "Checking sign-in\u2026"),
            sync = statusBadge("pending", "Checking for changes\u2026"),
        )
    }
    if (repository != null && repository.repository !in session.repositories) {
        return ServiceStatusEntry(
            connection = statusBadge("bad", "No access to this repository"),
            sync = statusBadge("bad", "Repository access required"),
        )
    }
    val connection = if (repository != null) {
        statusBadge("good", "Signed in as @${session.login} \u00b7 ${repository.repository}")
    } else {
        statusBadge("bad", "No repository connected")
    }
    val sync = when {
        repository == null -> statusBadge("pending", "Choose a repository")
        operation?.phase == "failed" -> statusBadge("bad", "Save failed. Try again.")
        operation != null -> statusBadge(
            "pending",
            when (operation.phase) {
                "saving" -> "Saving changes\u2026"
                "waiting" -> "Updates waiting for the current edit"
                else -> "Checking for repository changes\u2026"
            },
        )
        stale -> statusBadge("pending", "Review the latest repository changes")
        interrupted -> statusBadge("pending", "Resume the unfinished save")
        dirty -> statusBadge("pending", "Changes waiting to be saved")
        else -> statusBadge(
            "good",
            if (!repository.pullRequest.isNullOrEmpty()) {
                "All changes saved to the pull request"
            } else {
                "No changes since opening the repository"
            },
        )
    }
    return ServiceStatusEntry(connection = connection, sync = sync)
}

fun githubStatus(input: JsonObject): ServiceStatusEntry {
    val enabled = (input["enabled"] as? JsonPrimitive)?.booleanOrNull == true
    val online = (input["online"] as? JsonPrimitive)?.booleanOrNull == true
    val sessionObj = input["session"] as? JsonObject
    val session = sessionObj?.let { obj ->
        GitHubSessionInput(
            state = primitiveString(obj["state"]).orEmpty(),
            login = primitiveString(obj["login"]).orEmpty(),
            repositories = (obj["repositories"] as? JsonArray)?.mapNotNull(::primitiveString).orEmpty(),
        )
    }
    val error = primitiveString(input["error"])
    val repoObj = input["repository"] as? JsonObject
    val repository = repoObj?.let { obj ->
        RepositoryPin(
            repository = primitiveString(obj["repository"]).orEmpty(),
            root = primitiveString(obj["root"]).orEmpty(),
            revision = primitiveString(obj["revision"]).orEmpty(),
            branch = primitiveString(obj["branch"]),
            pullRequest = primitiveString(obj["pullRequest"]),
        )
    }
    val dirty = (input["dirty"] as? JsonPrimitive)?.booleanOrNull == true
    val stale = (input["stale"] as? JsonPrimitive)?.booleanOrNull == true
    val interrupted = (input["interrupted"] as? JsonPrimitive)?.booleanOrNull == true
    val opObj = input["operation"] as? JsonObject
    val operation = opObj?.let { obj ->
        RepositoryOperationInput(
            client = primitiveString(obj["client"]).orEmpty(),
            phase = primitiveString(obj["phase"]).orEmpty(),
            problem = primitiveString(obj["problem"]),
        )
    }
    return githubStatus(
        enabled = enabled,
        online = online,
        session = session,
        error = error,
        repository = repository,
        dirty = dirty,
        stale = stale,
        interrupted = interrupted,
        operation = operation,
    )
}

fun figmaStatus(
    view: JsonObject?,
    phase: String,
    online: Boolean,
    now: Double,
): ServiceStatusEntry {
    if (view == null) {
        return ServiceStatusEntry(
            connection = statusBadge("bad", "Not connected"),
            sync = statusBadge("pending", "Connect Figma from the Figma page"),
        )
    }
    val documents = (view["documents"] as? JsonArray).orEmpty()
    val draftRevision = primitiveString((view["draft"] as? JsonObject)?.get("revision")).orEmpty()
    val incoming = (view["incoming"] as? JsonArray).orEmpty()
    val connections = mutableListOf<Triple<Double, Boolean, String>>()
    for (doc in documents) {
        val file = doc as? JsonObject ?: continue
        val explicit = file["connections"] as? JsonArray
        if (explicit != null) {
            for (conn in explicit) {
                val obj = conn as? JsonObject ?: continue
                val expires = finiteJsonNumber(obj["expires"]) ?: 0.0
                if (expires > now) {
                    val ack = (obj["acknowledged"] as? JsonPrimitive)?.booleanOrNull == true
                    val baseline = primitiveString(obj["baseline"]).orEmpty()
                    connections.add(Triple(expires, ack, baseline))
                }
            }
        } else {
            val expires = finiteJsonNumber(file["expires"]) ?: 0.0
            if (expires > now) {
                val ack = (file["acknowledged"] as? JsonPrimitive)?.booleanOrNull == true
                val baseline = primitiveString(file["baseline"]).orEmpty()
                connections.add(Triple(expires, ack, baseline))
            }
        }
    }
    return buildFigmaStatus(
        count = connections.size,
        current = connections.count { (_, ack, baseline) -> ack && baseline == draftRevision },
        incomingCount = incoming.size,
        phase = phase,
        online = online,
    )
}

fun figmaStatus(
    view: CloudWorkspace?,
    phase: String,
    online: Boolean,
    now: Long,
): ServiceStatusEntry {
    if (view == null) {
        return ServiceStatusEntry(
            connection = statusBadge("bad", "Not connected"),
            sync = statusBadge("pending", "Connect Figma from the Figma page"),
        )
    }
    val activeConnections = view.documents.flatMap { doc ->
        if (doc.connections.isNotEmpty()) {
            doc.connections.map { it.acknowledged to it.baseline }
        } else if (doc.expires > now) {
            listOf(doc.acknowledged to doc.baseline)
        } else {
            emptyList()
        }
    }
    return buildFigmaStatus(
        count = activeConnections.size,
        current = activeConnections.count { (ack, baseline) -> ack && baseline == view.draft.revision },
        incomingCount = view.incoming.size,
        phase = phase,
        online = online,
    )
}

private fun buildFigmaStatus(
    count: Int,
    current: Int,
    incomingCount: Int,
    phase: String,
    online: Boolean,
): ServiceStatusEntry {
    val paired = "$count paired ${if (count == 1) "device" else "devices"}"
    if (!online || phase == "offline") {
        return ServiceStatusEntry(
            connection = statusBadge("pending", "Unavailable while offline"),
            sync = statusBadge("pending", "Unavailable while offline"),
        )
    }
    val connection = statusBadge(if (count > 0) "good" else "bad", if (count > 0) paired else "Not connected")
    val sync = when {
        incomingCount > 0 -> statusBadge("pending", "Changes need review")
        phase == "conflict" || phase == "invalid" -> statusBadge("pending", "Review project changes to sync")
        count == 0 -> statusBadge("pending", "No paired devices")
        phase == "saving" || phase == "updates" -> statusBadge("pending", "Waiting for cloud updates")
        current == count -> statusBadge("good", if (count == 1) "Up to date" else "Up to date on all devices")
        else -> statusBadge(
            "pending",
            if (current > 0) "$current of $count devices up to date" else "Waiting for updates",
        )
    }
    return ServiceStatusEntry(connection = connection, sync = sync)
}

private fun statusBadge(state: String, label: String): ServiceStatusBadge =
    ServiceStatusBadge(state = state, label = label)

private fun isValidJsonValue(value: JsonElement): Boolean = when (value) {
    is JsonNull -> true
    is JsonPrimitive -> {
        if (value.isString || value.booleanOrNull != null) {
            true
        } else {
            value.doubleOrNull?.isFinite() == true
        }
    }
    is JsonArray -> value.all(::isValidJsonValue)
    is JsonObject -> value.values.all(::isValidJsonValue)
}

private fun primitiveString(element: JsonElement?): String? =
    (element as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun finiteJsonNumber(element: JsonElement?): Double? {
    val prim = element as? JsonPrimitive ?: return null
    if (prim.isString || prim.booleanOrNull != null) return null
    return prim.doubleOrNull?.takeIf { it.isFinite() }
}
