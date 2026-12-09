package com.lindstruct.foundry.engine.runtime

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

private val nonNegativeIntRegex = Regex("""^(0|[1-9][0-9]*)$""")
private val aliasRegex = Regex("""^\{[^{}]+\}$""")
private val hex6Regex = Regex("""^#[0-9a-f]{6}$""", RegexOption.IGNORE_CASE)

val fontWeightKeywords: Set<String> = setOf(
    "thin",
    "hairline",
    "extra-light",
    "ultra-light",
    "light",
    "normal",
    "regular",
    "book",
    "medium",
    "semi-bold",
    "demi-bold",
    "bold",
    "extra-bold",
    "ultra-bold",
    "black",
    "heavy",
    "extra-black",
    "ultra-black",
)

val strokeStyleKeywords: Set<String> = setOf(
    "solid",
    "dashed",
    "dotted",
    "double",
    "groove",
    "ridge",
    "outset",
    "inset",
)

val lineCapKeywords: Set<String> = setOf("round", "butt", "square")

val dtcgDimensionUnits: Set<String> = setOf("px", "rem")

val androidDimensionUnits: Set<String> = setOf("dp", "sp")

val compositeFieldTypes: Map<String, Map<String, String>> = mapOf(
    "border" to mapOf(
        "color" to "color",
        "width" to "dimension",
        "style" to "strokeStyle",
    ),
    "transition" to mapOf(
        "duration" to "duration",
        "delay" to "duration",
        "timingFunction" to "cubicBezier",
    ),
    "shadow" to mapOf(
        "color" to "color",
        "offsetX" to "dimension",
        "offsetY" to "dimension",
        "blur" to "dimension",
        "spread" to "dimension",
    ),
    "gradientStop" to mapOf(
        "color" to "color",
        "position" to "number",
    ),
    "typography" to mapOf(
        "fontFamily" to "fontFamily",
        "fontSize" to "dimension",
        "fontWeight" to "fontWeight",
        "letterSpacing" to "dimension",
        "lineHeight" to "number",
    ),
)

private fun inRange(value: JsonElement?, min: Double, max: Double): Boolean {
    val num = value.asFiniteDouble() ?: return false
    return num in min..max
}

fun isAliasReference(candidate: JsonElement?): Boolean {
    val str = candidate.asJsonString() ?: return false
    return aliasRegex.matches(str)
}

fun isReferenceValue(candidate: JsonElement?): Boolean =
    isAliasReference(candidate) || (candidate is JsonObject && candidate["\$ref"].asJsonString() != null)

fun optionalValueFields(type: String?): List<String> = when (type) {
    "color" -> listOf("alpha", "hex")
    "shadow", "shadowLayer" -> listOf("inset")
    else -> emptyList()
}

fun tokenFieldType(type: String?, parts: List<String>): String? {
    var current = type
    for (part in parts) {
        val index = nonNegativeIntRegex.matches(part)
        current = when (current) {
            null -> return null
            "color" -> when (part) {
                "components" -> "colorComponents"
                "alpha" -> "number"
                "colorSpace", "hex" -> "string"
                else -> null
            }
            "dimension", "duration" -> when (part) {
                "value" -> "number"
                "unit" -> "string"
                else -> null
            }
            "fontFamily" -> if (index) "fontFamily" else null
            "colorComponents", "cubicBezier" -> if (index) "number" else null
            "strokeStyle" -> when (part) {
                "dashArray" -> "dashArray"
                "lineCap" -> "string"
                else -> null
            }
            "dashArray" -> if (index) "dimension" else null
            "gradient" -> if (index) "gradientStop" else null
            "shadow" -> when {
                index -> "shadowLayer"
                part == "inset" -> "boolean"
                else -> compositeFieldTypes["shadow"]?.get(part)
            }
            "shadowLayer" -> if (part == "inset") "boolean" else compositeFieldTypes["shadow"]?.get(part)
            else -> compositeFieldTypes[current]?.get(part)
        }
    }
    return current
}

fun validateTokenValue(value: JsonElement?, type: String?): List<String> =
    tokenValueIssues(type = type, value = value, allowReferences = false)

fun firstValidationIssue(
    type: String?,
    value: JsonElement?,
    allowReferences: Boolean = false,
): String? = tokenValueIssues(type = type, value = value, allowReferences = allowReferences).firstOrNull()

fun tokenValueIssues(
    type: String?,
    value: JsonElement?,
    allowReferences: Boolean = false,
    referenceType: ((candidate: JsonElement, field: String) -> String?)? = null,
    platformUnit: ((field: String, unit: String) -> Unit)? = null,
): List<String> {
    if (type != null && type !in dtcgTypes) {
        return listOf("\$type \u00B7 Unsupported token type $type.")
    }
    val issues = ArrayList<String>()

    fun validateColor(colorValue: JsonElement?, path: String, check: (String?, JsonElement?, String) -> Unit) {
        if (colorValue !is JsonObject) {
            issues.add("$path \u00B7 Expected a color object.")
            return
        }
        val space = colorValue["colorSpace"]
        val components = colorValue["components"]
        val alpha = colorValue["alpha"]
        val hex = colorValue["hex"]
        val spaceName = space.asJsonString()
        val ranges = colorSpace(spaceName)?.ranges
        if (allowReferences && isReferenceValue(space)) {
            check("string", space, "$path/colorSpace")
        } else if (ranges == null) {
            issues.add("$path/colorSpace \u00B7 Use a supported DTCG color space.")
        }
        if (components !is JsonArray || components.size != 3) {
            if (allowReferences && isReferenceValue(components)) {
                check("colorComponents", components, "$path/components")
            } else {
                issues.add("$path/components \u00B7 Expected three components.")
            }
        } else {
            for (index in components.indices) {
                val item = components[index]
                if (item.asJsonString() == "none") continue
                if (allowReferences && isReferenceValue(item)) {
                    check("number", item, "$path/components/$index")
                    continue
                }
                val range = ranges?.getOrNull(index)
                val num = item.asFiniteDouble()
                val outOfRange = num == null || (
                    range != null && (
                        num < range.min || num > range.max || (range.max == 360.0 && num == 360.0)
                        )
                    )
                if (outOfRange) {
                    val label = spaceName ?: "the selected color space"
                    issues.add("$path/components/$index \u00B7 Component is outside the range for $label.")
                }
            }
        }
        if (allowReferences && isReferenceValue(alpha)) {
            check("number", alpha, "$path/alpha")
        } else if (alpha != null && !inRange(alpha, 0.0, 1.0)) {
            issues.add("$path/alpha \u00B7 Use opacity from 0 to 1.")
        }
        if (allowReferences && isReferenceValue(hex)) {
            check("string", hex, "$path/hex")
        } else if (hex != null) {
            val hexStr = hex.asJsonString()
            if (hexStr == null || !hex6Regex.matches(hexStr)) {
                issues.add("$path/hex \u00B7 Use six hex digits, such as #336699.")
            }
        }
    }

    fun check(expected: String?, candidate: JsonElement?, path: String) {
        fun invalid(message: String): String = "$path \u00B7 $message"

        if (allowReferences && isReferenceValue(candidate)) {
            val actual = referenceType?.invoke(candidate!!, path)
            val targetType = when (expected) {
                "shadowLayer" -> "shadow"
                "gradientStop" -> "gradient"
                else -> expected
            }
            if (actual != null && targetType != null && targetType != actual && expected != actual) {
                issues.add(invalid("Expected a $targetType reference, found $actual."))
            }
            return
        }

        when (expected) {
            null -> {
                issues.add(invalid("Declare a type or inherit one from a group or reference."))
                return
            }
            "number" -> {
                if (!isNumber(candidate)) issues.add(invalid("Expected a finite number."))
                return
            }
            "dimension", "duration" -> {
                if (candidate !is JsonObject) {
                    issues.add(invalid("Expected an object with value and unit."))
                    return
                }
                check("number", candidate["value"], "$path/value")
                val unit = candidate["unit"]
                if (allowReferences && isReferenceValue(unit)) {
                    check("string", unit, "$path/unit")
                    return
                }
                val field = "$path/unit"
                val unitStr = unit.asJsonString()
                if (expected == "duration") {
                    if (unitStr != "ms" && unitStr != "s") {
                        issues.add("$field \u00B7 Use ms or s.")
                    }
                } else if (unitStr != null && unitStr in androidDimensionUnits) {
                    platformUnit?.invoke(field, unitStr)
                } else if (unitStr == null || unitStr !in dtcgDimensionUnits) {
                    issues.add("$field \u00B7 Use px or rem for a DTCG dimension.")
                }
                return
            }
            "fontFamily" -> {
                if (candidate is JsonArray) {
                    if (candidate.isEmpty()) {
                        issues.add(invalid("Expected at least one font name."))
                    } else {
                        for (index in candidate.indices) {
                            val name = candidate[index]
                            if (allowReferences && isReferenceValue(name)) {
                                check("fontFamily", name, "$path/$index")
                            } else {
                                val fontStr = name.asJsonString()
                                if (fontStr.isNullOrBlank()) {
                                    issues.add("$path/$index \u00B7 Expected a non-empty font name.")
                                }
                            }
                        }
                    }
                } else {
                    val fontStr = candidate.asJsonString()
                    if (fontStr.isNullOrBlank()) {
                        issues.add(invalid("Expected a font name or an array of font names."))
                    }
                }
                return
            }
            "fontWeight" -> {
                val str = candidate.asJsonString()
                val valid = inRange(candidate, 1.0, 1000.0) || (str != null && str in fontWeightKeywords)
                if (!valid) {
                    issues.add(invalid("Use a weight from 1 to 1000 or a DTCG weight name."))
                }
                return
            }
            "cubicBezier" -> {
                if (candidate !is JsonArray || candidate.size != 4) {
                    issues.add(invalid("Expected four B\u00E9zier coordinates."))
                    return
                }
                for (index in candidate.indices) {
                    val item = candidate[index]
                    if (allowReferences && isReferenceValue(item)) {
                        check("number", item, "$path/$index")
                        continue
                    }
                    val ok = if (index % 2 == 0) inRange(item, 0.0, 1.0) else isNumber(item)
                    if (!ok) {
                        val msg = if (index % 2 == 0) {
                            "Use a coordinate from 0 to 1."
                        } else {
                            "Expected a finite number."
                        }
                        issues.add("$path/$index \u00B7 $msg")
                    }
                }
                return
            }
            "color" -> {
                validateColor(candidate, path, ::check)
                return
            }
            "strokeStyle" -> {
                val str = candidate.asJsonString()
                if (str != null && str in strokeStyleKeywords) return
                if (candidate !is JsonObject) {
                    issues.add(invalid("Expected a DTCG stroke keyword or dash pattern."))
                    return
                }
                val dash = candidate["dashArray"]
                if (dash is JsonArray) {
                    if (dash.isEmpty()) {
                        issues.add("$path/dashArray \u00B7 Expected at least one dash dimension.")
                    } else {
                        for (index in dash.indices) {
                            check("dimension", dash[index], "$path/dashArray/$index")
                        }
                    }
                } else if (allowReferences && isReferenceValue(dash)) {
                    check("dashArray", dash, "$path/dashArray")
                } else {
                    issues.add("$path/dashArray \u00B7 Expected an array of dimensions.")
                }
                val cap = candidate["lineCap"]
                val capStr = cap.asJsonString()
                if (allowReferences && isReferenceValue(cap)) {
                    check("string", cap, "$path/lineCap")
                } else if (capStr == null || capStr !in lineCapKeywords) {
                    issues.add("$path/lineCap \u00B7 Use round, butt, or square.")
                }
                for (key in candidate.keys) {
                    if (key != "dashArray" && key != "lineCap") {
                        issues.add("$path/$key \u00B7 Unexpected field.")
                    }
                }
                return
            }
            "gradient", "shadow" -> {
                if (candidate is JsonArray) {
                    if (candidate.isEmpty()) {
                        issues.add(
                            invalid(
                                if (expected == "gradient") {
                                    "Expected at least one gradient stop."
                                } else {
                                    "Expected at least one shadow layer."
                                },
                            ),
                        )
                    } else {
                        val elemType = if (expected == "gradient") "gradientStop" else "shadowLayer"
                        for (index in candidate.indices) {
                            check(elemType, candidate[index], "$path/$index")
                        }
                    }
                    return
                }
                if (expected == "gradient") {
                    issues.add(invalid("Expected an array of gradient stops."))
                    return
                }
            }
        }

        val name = if (expected == "shadowLayer") "shadow" else expected
        val shape = compositeFieldTypes[name]
        if (shape == null || candidate !is JsonObject) {
            issues.add(invalid("Expected a $expected object."))
            return
        }
        for ((key, fieldType) in shape) {
            check(fieldType, candidate[key], "$path/$key")
        }
        val isShadow = expected == "shadow" || expected == "shadowLayer"
        val inset = candidate["inset"]
        if (isShadow && inset != null) {
            if (allowReferences && isReferenceValue(inset)) {
                check("boolean", inset, "$path/inset")
            } else if (inset.asJsonBoolean() == null) {
                issues.add("$path/inset \u00B7 Expected a boolean.")
            }
        }
        for (key in candidate.keys) {
            if (!shape.containsKey(key) && !(isShadow && key == "inset")) {
                issues.add("$path/$key \u00B7 Unexpected field.")
            }
        }
    }

    check(type, value, "\$value")
    return issues
}
