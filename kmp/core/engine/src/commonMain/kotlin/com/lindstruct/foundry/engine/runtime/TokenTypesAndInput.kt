package com.lindstruct.foundry.engine.runtime

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

private val strictJson = Json {
    isLenient = false
    allowSpecialFloatingPointValues = false
}

private val jsPrettyJson = Json {
    prettyPrint = true
    prettyPrintIndent = "  "
}

private val aliasPattern = Regex("""^\{[^{}]+\}$""")
private val aliasObjectStartPattern = Regex("^\\{\\s*\"")
private val dimensionInputPattern =
    Regex("""^(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-z%]+)$""", RegexOption.IGNORE_CASE)
private val hexColorInputPattern = Regex("""^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$""", RegexOption.IGNORE_CASE)
private val unquotedSpecialStartPattern = Regex("""^[\[\{"\d-]""")
private val nonNegativeIntPattern = Regex("""^(0|[1-9][0-9]*)$""")
private val invalidPointerEscapePattern = Regex("""~(?![01])""")
private val invalidProjectCharPattern = Regex("""[\\:?#]""")
private val invalidResolveSegmentPattern = Regex("""[\\/:]""")
private val resolverPathPattern = Regex("""\.resolver\.json$""", RegexOption.IGNORE_CASE)
private val resolverSchemaPattern = Regex("""/resolver\.json(?:[#?].*)?$""")
private val discoverPathPattern = Regex(
    """(?:^|/)(?:tokens\.json|[^/]+\.tokens(?:\.json)?)$""",
    RegexOption.IGNORE_CASE,
)
private val invalidNameChars = Regex("""[.{}]""")
private val trailingRootPattern = Regex("(^|\\.)\\${'$'}root$")
private val camelCaseBoundaryPattern = Regex("""([a-z])([A-Z])""")

const val PROJECT_MANIFEST_FILE: String = "foundry.project.json"

val dtcgTypes: List<String> = listOf(
    "color",
    "dimension",
    "fontFamily",
    "fontWeight",
    "duration",
    "cubicBezier",
    "number",
    "strokeStyle",
    "border",
    "transition",
    "shadow",
    "gradient",
    "typography",
)

data class TokenPointer(
    val file: String,
    val parts: List<String>,
)

data class CompositeFieldDescriptor(
    val key: String,
    val label: String,
    val type: String,
)

val shadowFields: List<CompositeFieldDescriptor> = listOf(
    CompositeFieldDescriptor("color", "Color", "color"),
    CompositeFieldDescriptor("offsetX", "Horizontal offset", "dimension"),
    CompositeFieldDescriptor("offsetY", "Vertical offset", "dimension"),
    CompositeFieldDescriptor("blur", "Blur", "dimension"),
    CompositeFieldDescriptor("spread", "Spread", "dimension"),
    CompositeFieldDescriptor("inset", "Inset", "boolean"),
)

val compositeFields: Map<String, List<CompositeFieldDescriptor>> = mapOf(
    "border" to listOf(
        CompositeFieldDescriptor("color", "Color", "color"),
        CompositeFieldDescriptor("width", "Width", "dimension"),
        CompositeFieldDescriptor("style", "Stroke style", "strokeStyle"),
    ),
    "transition" to listOf(
        CompositeFieldDescriptor("duration", "Duration", "duration"),
        CompositeFieldDescriptor("delay", "Delay", "duration"),
        CompositeFieldDescriptor("timingFunction", "Timing curve", "cubicBezier"),
    ),
    "shadowLayer" to shadowFields,
    "gradientStop" to listOf(
        CompositeFieldDescriptor("color", "Color", "color"),
        CompositeFieldDescriptor("position", "Position", "number"),
    ),
    "typography" to listOf(
        CompositeFieldDescriptor("fontFamily", "Font family", "fontFamily"),
        CompositeFieldDescriptor("fontSize", "Font size", "dimension"),
        CompositeFieldDescriptor("fontWeight", "Font weight", "fontWeight"),
        CompositeFieldDescriptor("letterSpacing", "Letter spacing", "dimension"),
        CompositeFieldDescriptor("lineHeight", "Line height", "number"),
    ),
)

private val simpleInputTypes = setOf(
    "number",
    "fontWeight",
    "fontFamily",
    "dimension",
    "duration",
    "strokeStyle",
)

internal fun JsonElement?.asJsonString(): String? =
    (this as? JsonPrimitive)?.takeIf { it.isString }?.content

internal fun JsonElement?.asFiniteDouble(): Double? =
    (this as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull?.takeIf { it.isFinite() }

internal fun JsonElement?.asJsonBoolean(): Boolean? =
    (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

internal fun toJsonNumber(value: Double): JsonPrimitive {
    val normalized = if (value == 0.0) 0.0 else value
    if (normalized >= Long.MIN_VALUE.toDouble() && normalized <= Long.MAX_VALUE.toDouble()) {
        val asLong = normalized.toLong()
        if (asLong.toDouble() == normalized) {
            return JsonPrimitive(asLong)
        }
    }
    return JsonPrimitive(normalized)
}

private fun isFiniteJsonTree(element: JsonElement): Boolean = when (element) {
    is JsonNull -> true
    is JsonPrimitive -> {
        if (element.isString) {
            true
        } else {
            val content = element.content
            content == "true" || content == "false" || element.doubleOrNull?.isFinite() == true
        }
    }
    is JsonArray -> element.all(::isFiniteJsonTree)
    is JsonObject -> element.values.all(::isFiniteJsonTree)
}

fun parseJsonSafe(text: String): JsonElement {
    val stripped = text.removePrefix("\uFEFF")
    val parsed = strictJson.parseToJsonElement(stripped)
    if (!isFiniteJsonTree(parsed)) {
        throw IllegalArgumentException("Expected finite JSON data.")
    }
    return parsed
}

fun isJsonObject(value: JsonElement?): Boolean = value is JsonObject

fun errorMessage(error: Throwable): String = error.message ?: "Unknown error."

fun bomOf(text: String): String = if (text.startsWith("\uFEFF")) "\uFEFF" else ""

fun eolOf(text: String): String {
    var index = 0
    while (index < text.length) {
        when (text[index]) {
            '\r' -> return if (index + 1 < text.length && text[index + 1] == '\n') "\r\n" else "\r"
            '\n' -> return "\n"
        }
        index++
    }
    return "\n"
}

fun sameJson(left: JsonElement?, right: JsonElement?): Boolean {
    if (left === right) return true
    if (left == null || right == null) return false
    if (left is JsonNull && right is JsonNull) return true
    if (left is JsonPrimitive && right is JsonPrimitive) {
        if (left.isString != right.isString) return false
        if (left.isString) return left.content == right.content
        val leftBool = left.content == "true" || left.content == "false"
        val rightBool = right.content == "true" || right.content == "false"
        if (leftBool || rightBool) return left.content == right.content
        val leftLong = left.longOrNull
        val rightLong = right.longOrNull
        if (leftLong != null && rightLong != null) return leftLong == rightLong
        val leftNum = left.doubleOrNull
        val rightNum = right.doubleOrNull
        return leftNum != null && rightNum != null && leftNum == rightNum
    }
    if (left is JsonArray && right is JsonArray) {
        if (left.size != right.size) return false
        for (i in left.indices) {
            if (!sameJson(left[i], right[i])) return false
        }
        return true
    }
    if (left is JsonObject && right is JsonObject) {
        if (left.size != right.size) return false
        for ((key, value) in left) {
            if (!right.containsKey(key) || !sameJson(value, right[key])) return false
        }
        return true
    }
    return false
}

fun utf8Bytes(text: String): ByteArray {
    val bytes = ArrayList<Byte>(text.length)
    var index = 0
    while (index < text.length) {
        val ch = text[index]
        val codePoint = if (ch.isHighSurrogate() && index + 1 < text.length && text[index + 1].isLowSurrogate()) {
            val low = text[index + 1]
            index += 2
            0x10000 + ((ch.code - 0xD800) shl 10) + (low.code - 0xDC00)
        } else {
            index += 1
            if (ch.code in 0xD800..0xDFFF) 0xFFFD else ch.code
        }
        when {
            codePoint < 0x80 -> bytes.add(codePoint.toByte())
            codePoint < 0x800 -> {
                bytes.add((0xC0 or (codePoint shr 6)).toByte())
                bytes.add((0x80 or (codePoint and 0x3F)).toByte())
            }
            codePoint < 0x10000 -> {
                bytes.add((0xE0 or (codePoint shr 12)).toByte())
                bytes.add((0x80 or ((codePoint shr 6) and 0x3F)).toByte())
                bytes.add((0x80 or (codePoint and 0x3F)).toByte())
            }
            else -> {
                bytes.add((0xF0 or (codePoint shr 18)).toByte())
                bytes.add((0x80 or ((codePoint shr 12) and 0x3F)).toByte())
                bytes.add((0x80 or ((codePoint shr 6) and 0x3F)).toByte())
                bytes.add((0x80 or (codePoint and 0x3F)).toByte())
            }
        }
    }
    return bytes.toByteArray()
}

fun utf8ByteCount(text: String): Int {
    var count = 0
    var index = 0
    while (index < text.length) {
        val ch = text[index]
        val codePoint = if (ch.isHighSurrogate() && index + 1 < text.length && text[index + 1].isLowSurrogate()) {
            index += 2
            0x10000
        } else {
            index += 1
            if (ch.code in 0xD800..0xDFFF) 0xFFFD else ch.code
        }
        count += when {
            codePoint < 0x80 -> 1
            codePoint < 0x800 -> 2
            codePoint < 0x10000 -> 3
            else -> 4
        }
    }
    return count
}

fun requireValidUtf8(bytes: ByteArray): String =
    bytes.decodeToString(throwOnInvalidSequence = true)

fun validProjectPath(path: String): Boolean {
    if (path.isEmpty() || invalidProjectCharPattern.containsMatchIn(path)) return false
    if (path.any { it.code < 32 || it.code == 127 }) return false
    return path.split('/').none { part ->
        part.isEmpty() || part == "." || part == ".." || part.lowercase() == ".git"
    }
}

fun isProjectFile(path: String): Boolean =
    path == PROJECT_MANIFEST_FILE || path.endsWith("/$PROJECT_MANIFEST_FILE")

fun projectDirectory(path: String): String {
    val sb = StringBuilder(path.length)
    var index = 0
    while (index < path.length) {
        val ch = path[index]
        if (ch.isHighSurrogate() && index + 1 < path.length && path[index + 1].isLowSurrogate()) {
            sb.append('-')
            index += 2
            continue
        }
        index += 1
        val allowed = ch.isLetter() ||
            ch.category == CharCategory.DECIMAL_DIGIT_NUMBER ||
            ch.category == CharCategory.LETTER_NUMBER ||
            ch.category == CharCategory.OTHER_NUMBER ||
            ch == '.' || ch == '_' || ch == ' ' || ch == '-'
        sb.append(if (allowed) ch else '-')
    }
    val trimmed = sb.toString().trim { it == '.' || it == ' ' }
    return trimmed.ifEmpty { "Project" }
}

fun textareaText(text: String): String =
    text.replace("\r\n", "\n").replace("\r", "\n")

fun diffSourceLines(before: String, after: String): List<DiffChange> =
    diffLines(before, after)

private fun splitLinesWithAnyEnding(text: String): List<String> {
    if (text.isEmpty()) return emptyList()
    val lines = ArrayList<String>()
    var start = 0
    var index = 0
    while (index < text.length) {
        val ch = text[index]
        if (ch == '\r') {
            val end = if (index + 1 < text.length && text[index + 1] == '\n') index + 2 else index + 1
            lines.add(text.substring(start, end))
            start = end
            index = end
        } else if (ch == '\n') {
            val end = index + 1
            lines.add(text.substring(start, end))
            start = end
            index = end
        } else {
            index++
        }
    }
    if (start < text.length) {
        lines.add(text.substring(start))
    }
    return lines
}

private fun splitLinesWithLf(text: String): List<String> {
    if (text.isEmpty()) return emptyList()
    val lines = ArrayList<String>()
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

private fun lineEndingOrNull(line: String): String? = when {
    line.endsWith("\r\n") -> "\r\n"
    line.endsWith("\r") -> "\r"
    line.endsWith("\n") -> "\n"
    else -> null
}

fun sourceText(original: String, input: String): String {
    val normalized = textareaText(input)
    val originalNormalized = textareaText(original)
    if (normalized == originalNormalized) return original
    val ending = eolOf(original)
    val lines = splitLinesWithAnyEnding(original)
    var offset = 0
    var replaced: List<String> = emptyList()
    val out = StringBuilder(input.length)
    for (change in diffLines(originalNormalized, normalized)) {
        if (change.added) {
            val added = splitLinesWithLf(change.value)
            for (index in added.indices) {
                val line = added[index]
                if (line.endsWith('\n')) {
                    val targetEnding = replaced.getOrNull(index)?.let(::lineEndingOrNull) ?: ending
                    out.append(line, 0, line.length - 1).append(targetEnding)
                } else {
                    out.append(line)
                }
            }
            replaced = emptyList()
        } else {
            val end = (offset + change.count).coerceAtMost(lines.size)
            val retained = if (offset < end) lines.subList(offset, end) else emptyList()
            offset += change.count
            replaced = if (change.removed) retained else emptyList()
            if (!change.removed) {
                for (line in retained) out.append(line)
            }
        }
    }
    return out.toString()
}

fun isResolverFile(path: String, tree: JsonObject): Boolean {
    if (resolverPathPattern.containsMatchIn(path)) return true
    val schema = tree["\$schema"].asJsonString()
    if (schema != null && resolverSchemaPattern.containsMatchIn(schema)) return true
    return tree["resolutionOrder"] is JsonArray && tree["version"].asJsonString() != null
}

fun tokenGroup(node: JsonObject): Boolean? {
    val extendsNode = node["\$extends"]
    var tokens = node["\$ref"].asJsonString() != null ||
        extendsNode.asJsonString() != null ||
        (extendsNode is JsonObject && extendsNode["\$ref"].asJsonString() != null)
    for ((key, child) in node) {
        if (key.startsWith('$') && key != "\$root") continue
        if (child !is JsonObject) return null
        if (child.containsKey("\$value")) {
            tokens = true
            continue
        }
        val nested = tokenGroup(child) ?: return null
        if (nested) tokens = true
    }
    return tokens
}

fun discoverSource(path: String, text: String): Boolean {
    if (discoverPathPattern.containsMatchIn(path) || resolverPathPattern.containsMatchIn(path)) return true
    val parsed = parseTokenFile(path, text)
    if (parsed.parseIssue != null) return false
    return isResolverFile(path, parsed.tree) || (!parsed.tree.containsKey("\$value") && tokenGroup(parsed.tree) == true)
}

private fun isUnreservedUriComponentChar(code: Int): Boolean =
    code in 'A'.code..'Z'.code ||
        code in 'a'.code..'z'.code ||
        code in '0'.code..'9'.code ||
        code == '-'.code || code == '_'.code || code == '.'.code ||
        code == '!'.code || code == '~'.code || code == '*'.code ||
        code == '\''.code || code == '('.code || code == ')'.code

internal fun encodeUriComponent(text: String): String {
    val bytes = utf8Bytes(text)
    val sb = StringBuilder(bytes.size)
    for (byte in bytes) {
        val code = byte.toInt() and 0xFF
        if (isUnreservedUriComponentChar(code)) {
            sb.append(code.toChar())
        } else {
            sb.append('%')
            sb.append(code.toString(16).uppercase().padStart(2, '0'))
        }
    }
    return sb.toString()
}

private fun hexDigit(ch: Char): Int = when (ch) {
    in '0'..'9' -> ch.code - '0'.code
    in 'A'..'F' -> ch.code - 'A'.code + 10
    in 'a'..'f' -> ch.code - 'a'.code + 10
    else -> -1
}

internal fun decodeUriComponent(text: String): String {
    if (!text.contains('%')) return text
    val out = StringBuilder(text.length)
    var index = 0
    while (index < text.length) {
        val ch = text[index]
        if (ch != '%') {
            out.append(ch)
            index++
            continue
        }
        val bytes = ArrayList<Byte>()
        while (index < text.length && text[index] == '%') {
            if (index + 2 >= text.length) throw IllegalArgumentException("URI malformed")
            val hi = hexDigit(text[index + 1])
            val lo = hexDigit(text[index + 2])
            if (hi < 0 || lo < 0) throw IllegalArgumentException("URI malformed")
            bytes.add(((hi shl 4) or lo).toByte())
            index += 3
        }
        try {
            out.append(bytes.toByteArray().decodeToString(throwOnInvalidSequence = true))
        } catch (_: Exception) {
            throw IllegalArgumentException("URI malformed")
        }
    }
    return out.toString()
}

private fun resolvePointerFile(owner: String, target: String): String {
    if (owner.isEmpty() || target.startsWith('/') || invalidProjectCharPattern.containsMatchIn(target)) {
        throw IllegalArgumentException("Only relative pointers to open token files can be resolved.")
    }
    val parts = owner.split('/').dropLast(1).toMutableList()
    for (part in target.split('/')) {
        val segment = decodeUriComponent(part)
        if (invalidResolveSegmentPattern.containsMatchIn(segment)) {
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

fun escapePointerSegment(part: String): String =
    part.replace("~", "~0").replace("/", "~1")

fun unescapePointerSegment(part: String): String =
    part.replace("~1", "/").replace("~0", "~")

fun parseJsonPointer(pointer: String): List<String> {
    if (pointer.isEmpty()) return emptyList()
    if (!pointer.startsWith('/') || invalidPointerEscapePattern.containsMatchIn(pointer)) {
        throw IllegalArgumentException("Invalid JSON Pointer: $pointer")
    }
    return pointer.substring(1).split('/').map(::unescapePointerSegment)
}

fun tokenPointer(ref: String, owner: String): TokenPointer {
    val separator = ref.indexOf('#')
    if (separator < 0) throw IllegalArgumentException("Expected a JSON Pointer.")
    val resource = ref.substring(0, separator)
    val file = if (resource.isNotEmpty()) resolvePointerFile(owner, resource) else owner
    val fragment = decodeUriComponent(ref.substring(separator + 1))
    if (fragment.isEmpty() || fragment == "/") return TokenPointer(file, emptyList())
    if (!fragment.startsWith('/') || invalidPointerEscapePattern.containsMatchIn(fragment)) {
        throw IllegalArgumentException("Invalid JSON Pointer: $ref")
    }
    val parts = fragment.substring(1).split('/').map(::unescapePointerSegment)
    return TokenPointer(file, parts)
}

fun resolverPointer(ref: String, file: String): TokenPointer {
    val hash = ref.indexOf('#')
    val target = when {
        hash < 0 -> "$ref#"
        hash + 1 < ref.length &&
            ref[hash + 1] != '/' &&
            !ref.substring(hash + 1).startsWith("%2f", ignoreCase = true) ->
            ref.substring(0, hash + 1) + "/" + ref.substring(hash + 1)
        else -> ref
    }
    return tokenPointer(target, file)
}

fun serializeTokenPointer(fromFile: String, toFile: String, parts: List<String>): String {
    val source = fromFile.split('/').dropLast(1)
    val destination = toFile.split('/')
    var shared = 0
    if (fromFile != toFile) {
        while (shared < source.size && shared < destination.size - 1 && source[shared] == destination[shared]) {
            shared++
        }
    }
    val resource = if (fromFile == toFile) {
        ""
    } else {
        val ups = List(source.size - shared) { ".." }
        val downs = destination.drop(shared).map(::encodeUriComponent)
        (ups + downs).joinToString("/")
    }
    val fragment = if (parts.isNotEmpty()) {
        "/" + parts.joinToString("/") { encodeUriComponent(escapePointerSegment(it)) }
    } else {
        ""
    }
    return "$resource#$fragment"
}

fun tokenPathToSegments(path: String): List<String> =
    if (path.isEmpty()) emptyList() else path.split('.')

fun joinTokenPath(segments: List<String>): String =
    segments.joinToString(".")

fun clampGradientPosition(position: Double): Double =
    position.coerceIn(0.0, 1.0)

fun isNumber(value: JsonElement?): Boolean =
    value.asFiniteDouble() != null

fun isTokenNode(value: JsonElement?): Boolean {
    if (value !is JsonObject) return false
    val type = value["\$type"]
    val description = value["\$description"]
    val ref = value["\$ref"]
    return (type == null || type.asJsonString() != null) &&
        (description == null || description.asJsonString() != null) &&
        (ref == null || ref.asJsonString() != null)
}

fun isColor(value: JsonElement?): Boolean {
    if (value !is JsonObject) return false
    val colorSpace = value["colorSpace"]?.asJsonString() ?: return false
    val definition = colorSpace(colorSpace) ?: return false
    val components = value["components"] as? JsonArray ?: return false
    if (components.size != 3) return false
    for (index in components.indices) {
        val part = components[index]
        if (part.asJsonString() == "none") continue
        val num = part.asFiniteDouble() ?: return false
        val range = definition.ranges.getOrNull(index) ?: continue
        if (num < range.min || num > range.max || (range.max == 360.0 && num == 360.0)) return false
    }
    val alpha = value["alpha"]
    if (alpha != null) {
        val a = alpha.asFiniteDouble() ?: return false
        if (a < 0.0 || a > 1.0) return false
    }
    return true
}

fun isDimension(value: JsonElement?): Boolean {
    if (value !is JsonObject) return false
    return value["value"].asFiniteDouble() != null && value["unit"].asJsonString() != null
}

fun isDuration(value: JsonElement?): Boolean {
    if (value !is JsonObject) return false
    val unit = value["unit"].asJsonString() ?: return false
    return value["value"].asFiniteDouble() != null && (unit == "ms" || unit == "s")
}

fun isCubicBezier(value: JsonElement?): Boolean {
    if (value !is JsonArray || value.size != 4) return false
    for (index in 0 until 4) {
        val coord = value[index].asFiniteDouble() ?: return false
        if (index % 2 == 0 && (coord < 0.0 || coord > 1.0)) return false
    }
    return true
}

fun isTypography(value: JsonElement?): Boolean {
    if (value !is JsonObject) return false
    return value["fontFamily"].asJsonString() != null &&
        isDimension(value["fontSize"]) &&
        isNumber(value["fontWeight"]) &&
        isDimension(value["letterSpacing"]) &&
        isNumber(value["lineHeight"])
}

fun defaultTokenValue(type: String): JsonElement = when (type) {
    "number", "numberOrNone" -> JsonPrimitive(0)
    "boolean" -> JsonPrimitive(false)
    "dimension" -> JsonObject(mapOf("value" to JsonPrimitive(0), "unit" to JsonPrimitive("px")))
    "duration" -> JsonObject(mapOf("value" to JsonPrimitive(0), "unit" to JsonPrimitive("ms")))
    "fontFamily", "fontName" -> JsonPrimitive("sans-serif")
    "fontWeight" -> JsonPrimitive(400)
    "cubicBezier" -> JsonArray(
        listOf(JsonPrimitive(0.2), JsonPrimitive(0), JsonPrimitive(0), JsonPrimitive(1)),
    )
    "color" -> JsonObject(
        mapOf(
            "colorSpace" to JsonPrimitive("srgb"),
            "components" to JsonArray(listOf(JsonPrimitive(0), JsonPrimitive(0), JsonPrimitive(0))),
        ),
    )
    "colorComponents" -> JsonArray(listOf(JsonPrimitive(0), JsonPrimitive(0), JsonPrimitive(0)))
    "colorSpace" -> JsonPrimitive("srgb")
    "hex" -> JsonPrimitive("#000000")
    "dimensionUnit" -> JsonPrimitive("px")
    "durationUnit" -> JsonPrimitive("ms")
    "lineCap" -> JsonPrimitive("butt")
    "strokeStyle" -> JsonPrimitive("solid")
    "dashArray" -> JsonArray(
        listOf(JsonObject(mapOf("value" to JsonPrimitive(2), "unit" to JsonPrimitive("px")))),
    )
    "gradient" -> JsonArray(
        listOf(
            defaultTokenValue("gradientStop"),
            JsonObject(
                mapOf(
                    "color" to JsonObject(
                        mapOf(
                            "colorSpace" to JsonPrimitive("srgb"),
                            "components" to JsonArray(
                                listOf(JsonPrimitive(1), JsonPrimitive(1), JsonPrimitive(1)),
                            ),
                        ),
                    ),
                    "position" to JsonPrimitive(1),
                ),
            ),
        ),
    )
    "shadow" -> defaultTokenValue("shadowLayer")
    else -> {
        val members = compositeFields[type]
        if (members == null) {
            JsonPrimitive("")
        } else {
            val entries = LinkedHashMap<String, JsonElement>()
            for ((key, _, memberType) in members) {
                if (key == "inset") continue
                entries[key] = when (key) {
                    "lineHeight" -> JsonPrimitive(1.5)
                    "fontSize" -> JsonObject(mapOf("value" to JsonPrimitive(16), "unit" to JsonPrimitive("px")))
                    else -> defaultTokenValue(memberType)
                }
            }
            JsonObject(entries)
        }
    }
}

fun canEditType(type: String?): Boolean = type != null && type in dtcgTypes

fun tokenDisplayName(path: String): String =
    trailingRootPattern.replace(path, "$1Group value")

fun valueFieldLabel(path: List<String>, value: JsonElement? = null, type: String? = null): String {
    var parent = value
    var parentType = type
    val labels = path.mapIndexed { index, key ->
        if (key == "\$value") {
            "Value"
        } else {
            val numeric = key.all { it in '0'..'9' } && key.isNotEmpty()
            val names = when {
                parentType == "cubicBezier" -> listOf("X1", "Y1", "X2", "Y2")
                index > 0 && path[index - 1] == "components" && parent is JsonObject ->
                    colorSpace((parent as JsonObject)["colorSpace"].asJsonString())?.components
                else -> null
            }
            val name = if (numeric) {
                val itemIndex = key.toIntOrNull() ?: 0
                names?.getOrNull(itemIndex) ?: run {
                    val prefix = when (parentType) {
                        "gradient" -> "Gradient stop "
                        "shadow" -> "Shadow layer "
                        else -> "Item "
                    }
                    "$prefix${itemIndex + 1}"
                }
            } else {
                val fromComposite = parentType?.let { compositeFields[it] }
                    ?.firstOrNull { it.key == key }
                    ?.label
                fromComposite ?: camelCaseBoundaryPattern.replace(key, "$1 $2")
                    .replaceFirstChar { it.uppercase() }
            }
            parentType = tokenFieldType(parentType, listOf(key))
            if (key != "components") {
                parent = when (val current = parent) {
                    is JsonArray -> key.toIntOrNull()?.let { current.getOrNull(it) }
                    is JsonObject -> current[key]
                    else -> null
                }
            }
            name
        }
    }
    return labels.joinToString(" \u203A ")
}

fun valueFieldEditorType(type: String?, path: List<String>): String? {
    val parent = tokenFieldType(type, path.dropLast(1))
    val field = path.lastOrNull()
    if (parent == "color" && (field == "hex" || field == "colorSpace")) return field
    if (parent == "dimension" && field == "unit") return "dimensionUnit"
    if (parent == "duration" && field == "unit") return "durationUnit"
    if (parent == "strokeStyle" && field == "lineCap") return "lineCap"
    if (parent == "fontFamily" && field != null && field.isNotEmpty() && field.all { it in '0'..'9' }) {
        return "fontName"
    }
    return tokenFieldType(type, path)
}

fun inputFormat(type: String?, value: JsonElement? = null): String {
    if ((value is JsonObject && value["colorSpace"].asJsonString() == "srgb" && colorHex(value) != null) ||
        (type == "color" && value == null)
    ) {
        return "hex"
    }
    if (type != null && type in simpleInputTypes &&
        (value == null || value is JsonNull || (value !is JsonArray && (value !is JsonObject || isDimension(value))))
    ) {
        return "text"
    }
    val str = value.asJsonString()
    if (str != null && aliasPattern.matches(str)) return "text"
    return "json"
}

private fun formatJsPrimitive(primitive: JsonPrimitive): String {
    if (primitive.isString) return primitive.content
    val content = primitive.content
    if (content == "true" || content == "false" || content == "null") return content
    val num = primitive.doubleOrNull ?: return content
    if (!num.isFinite()) return content
    if (num == 0.0) return "0"
    if (num >= Long.MIN_VALUE.toDouble() && num <= Long.MAX_VALUE.toDouble()) {
        val asLong = num.toLong()
        if (asLong.toDouble() == num) return asLong.toString()
    }
    return content
}

fun displayInput(type: String?, value: JsonElement?): String {
    if (value == null) return ""
    val format = inputFormat(type, value)
    if (format == "hex" && value is JsonObject) {
        return ColorMath.colorHexWithAlpha(value) ?: ""
    }
    if (format == "text" && isDimension(value)) {
        val obj = value as JsonObject
        val num = obj["value"] as JsonPrimitive
        val unit = obj["unit"].asJsonString() ?: ""
        return "${formatJsPrimitive(num)} $unit"
    }
    if (format == "text") {
        if (value is JsonNull) return "null"
        if (value is JsonPrimitive) return formatJsPrimitive(value)
    }
    return jsPrettyJson.encodeToString(JsonElement.serializer(), value)
}

private fun formatCompactNumber(value: Double, decimals: Int): String {
    if (!value.isFinite()) return value.toString()
    val factor = when (decimals) {
        0 -> 1.0
        1 -> 10.0
        2 -> 100.0
        else -> 1000.0
    }
    val rounded = kotlin.math.round(value * factor) / factor
    if (rounded == 0.0) return "0"
    val asLong = rounded.toLong()
    if (asLong.toDouble() == rounded) return asLong.toString()
    val str = rounded.toString()
    return if ('.' in str) str.trimEnd('0').trimEnd('.') else str
}

/** Formats any resolved or authored token value into a compact single-line display string. */
fun formatCompactValue(type: String?, value: JsonElement?): String {
    if (value == null || value is JsonNull) return ""
    if (value is JsonObject && value.containsKey("colorSpace")) {
        val space = value["colorSpace"]?.asJsonString().orEmpty()
        val components = value["components"] as? JsonArray
        if (space.isNotEmpty() && components != null && components.size == 3 &&
            components.all { it is JsonPrimitive && (it.content == "none" || it.doubleOrNull != null) }
        ) {
            val alpha = value["alpha"]?.asFiniteDouble()?.takeIf { it < 1.0 }
            val alphaSuffix = alpha?.let { " / ${formatCompactNumber(it * 100.0, 2)}%" }.orEmpty()
            val hex = if (space == "srgb") colorHex(value) else null
            if (hex != null) return "$hex$alphaSuffix"
            val unitLike = space in setOf("lch", "lab", "hsl", "hwb")
            val formattedParts = components.map { part ->
                val prim = part as JsonPrimitive
                val num = prim.doubleOrNull
                when {
                    prim.isString -> prim.content
                    num != null -> formatCompactNumber(num, if (unitLike || kotlin.math.abs(num) > 2.0) 2 else 3)
                    else -> prim.content
                }
            }
            return "$space(${formattedParts.joinToString(" ")}$alphaSuffix)"
        }
    }
    if (isDimension(value)) {
        val obj = value as JsonObject
        val num = obj["value"] as JsonPrimitive
        val unit = obj["unit"].asJsonString() ?: ""
        return "${formatJsPrimitive(num)} $unit"
    }
    if (value is JsonPrimitive) return formatJsPrimitive(value)
    return jsPrettyJson.encodeToString(JsonElement.serializer(), value).replace(Regex("\\s+"), " ").trim()
}

fun readInput(text: String, type: String?, original: JsonElement? = null): JsonElement {
    val value = text.trim()
    if (value.isEmpty()) throw IllegalArgumentException("Enter a token value.")
    if (aliasPattern.matches(value) && !aliasObjectStartPattern.containsMatchIn(value)) {
        return JsonPrimitive(value)
    }
    if (type == "color") {
        val slashHex = if ('/' in value && value.trimStart().startsWith('#')) {
            val parts = value.split('/', limit = 2)
            val hexPart = ColorMath.parseCssOrHexColor(parts[0].trim())
            val alphaRaw = parts[1].trim()
            val parsedAlpha = if (alphaRaw.endsWith('%')) {
                alphaRaw.dropLast(1).toDoubleOrNull()?.div(100.0)
            } else {
                alphaRaw.toDoubleOrNull()
            }
            if (hexPart != null && parsedAlpha != null && parsedAlpha.isFinite() && parsedAlpha in 0.0..1.0) {
                val map = LinkedHashMap(hexPart)
                if (parsedAlpha < 1.0) map["alpha"] = toJsonNumber(parsedAlpha) else map.remove("alpha")
                JsonObject(map)
            } else {
                null
            }
        } else {
            null
        }
        val parsedColor = slashHex ?: ColorMath.parseCssOrHexColor(value)
        if (parsedColor != null) {
            val hexOnly = hexColorInputPattern.matches(value)
            val base = (original as? JsonObject)?.takeIf {
                hexOnly && isColor(it) && it["colorSpace"].asJsonString() == "srgb"
            }
            if (base == null) return parsedColor
            val map = LinkedHashMap<String, JsonElement>()
            map.putAll(base)
            map["colorSpace"] = parsedColor.getValue("colorSpace")
            map["components"] = parsedColor.getValue("components")
            parsedColor["hex"]?.let { map["hex"] = it }
            parsedColor["alpha"]?.let { map["alpha"] = it }
            return JsonObject(map)
        }
    }
    if (type == "dimension" || type == "duration") {
        val match = dimensionInputPattern.matchEntire(value)
        if (match != null) {
            val num = match.groupValues[1].toDoubleOrNull()
            val unit = match.groupValues[2].lowercase()
            if (unit.isNotEmpty() && num != null && num.isFinite()) {
                val base = (original as? JsonObject)?.takeIf(::isDimension)
                val map = LinkedHashMap<String, JsonElement>()
                if (base != null) map.putAll(base)
                map["value"] = toJsonNumber(num)
                map["unit"] = JsonPrimitive(unit)
                return JsonObject(map)
            }
        }
    }
    if (type == "fontFamily" && !value.startsWith("[") && !value.startsWith("\"") && !value.startsWith("{")) {
        return JsonPrimitive(value)
    }
    if ((type == "fontWeight" || type == "strokeStyle") && !unquotedSpecialStartPattern.containsMatchIn(value)) {
        return JsonPrimitive(value)
    }
    try {
        return parseJsonSafe(value)
    } catch (_: Throwable) {
        throw IllegalArgumentException(
            "Enter a value such as #336699, 8 px, {color.primary}, or valid JSON.",
        )
    }
}

fun validateInputValue(type: String?, value: JsonElement?) {
    if (type == null) return
    val issue = firstValidationIssue(type, value, allowReferences = true)
    if (issue != null) throw IllegalArgumentException(issue)
}
