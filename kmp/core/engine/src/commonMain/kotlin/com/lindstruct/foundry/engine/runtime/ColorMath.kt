package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.ColorInfo
import com.lindstruct.foundry.model.ColorSpaceOption
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.pow
import kotlin.math.round
import kotlin.math.sign
import kotlin.math.sin
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

data class ColorRange(
    val min: Double,
    val max: Double,
)

data class ColorSpaceDefinition(
    val key: String,
    val name: String,
    val components: List<String>,
    val ranges: List<ColorRange>,
)

data class ConvertedColor(
    val components: JsonArray,
    val clipped: Boolean,
)

data class DisplayColorResult(
    val css: String,
    val fallback: String? = null,
)

private data class ParsedColor(
    val node: SpaceNode,
    val coords: Array<Double?>,
    val alpha: Double,
)

private enum class SpaceNode(val parent: SpaceNode?) {
    XYZ_D65(null),
    XYZ_D50(XYZ_D65),
    LAB(XYZ_D50),
    LCH(LAB),
    PROPHOTO_LINEAR(XYZ_D50),
    PROPHOTO_RGB(PROPHOTO_LINEAR),
    OKLAB(XYZ_D65),
    OKLCH(OKLAB),
    SRGB_LINEAR(XYZ_D65),
    SRGB(SRGB_LINEAR),
    HSL(SRGB),
    HSV(SRGB),
    HWB(HSV),
    P3_LINEAR(XYZ_D65),
    DISPLAY_P3(P3_LINEAR),
    A98_LINEAR(XYZ_D65),
    A98_RGB(A98_LINEAR),
    REC2020_LINEAR(XYZ_D65),
    REC2020(REC2020_LINEAR),
}

object ColorMath {
    const val IN_GAMUT_EPSILON: Double = 0.000075

    private val rgbLabels = listOf("Red", "Green", "Blue")
    private val xyzLabels = listOf("X", "Y", "Z")
    private val defaultLabels = listOf("Component 1", "Component 2", "Component 3")
    private val unitRange = ColorRange(0.0, 1.0)
    private val percentRange = ColorRange(0.0, 100.0)
    private val hueRange = ColorRange(0.0, 360.0)
    private val unboundedRange = ColorRange(Double.NEGATIVE_INFINITY, Double.POSITIVE_INFINITY)
    private val chromaRange = ColorRange(0.0, Double.POSITIVE_INFINITY)
    private val scaleRanges = listOf(unitRange, unitRange, unitRange)

    val colorSpaces: Map<String, ColorSpaceDefinition> = linkedMapOf(
        "srgb" to ColorSpaceDefinition("srgb", "sRGB", rgbLabels, scaleRanges),
        "srgb-linear" to ColorSpaceDefinition("srgb-linear", "Linear sRGB", rgbLabels, scaleRanges),
        "hsl" to ColorSpaceDefinition(
            "hsl",
            "HSL",
            listOf("Hue", "Saturation", "Lightness"),
            listOf(hueRange, percentRange, percentRange),
        ),
        "hwb" to ColorSpaceDefinition(
            "hwb",
            "HWB",
            listOf("Hue", "Whiteness", "Blackness"),
            listOf(hueRange, percentRange, percentRange),
        ),
        "lab" to ColorSpaceDefinition(
            "lab",
            "CIELAB",
            listOf("Lightness", "A", "B"),
            listOf(percentRange, unboundedRange, unboundedRange),
        ),
        "lch" to ColorSpaceDefinition(
            "lch",
            "LCH",
            listOf("Lightness", "Chroma", "Hue"),
            listOf(percentRange, chromaRange, hueRange),
        ),
        "oklab" to ColorSpaceDefinition(
            "oklab",
            "OKLab",
            listOf("Lightness", "A", "B"),
            listOf(unitRange, unboundedRange, unboundedRange),
        ),
        "oklch" to ColorSpaceDefinition(
            "oklch",
            "OKLCH",
            listOf("Lightness", "Chroma", "Hue"),
            listOf(unitRange, chromaRange, hueRange),
        ),
        "display-p3" to ColorSpaceDefinition("display-p3", "Display P3", rgbLabels, scaleRanges),
        "a98-rgb" to ColorSpaceDefinition("a98-rgb", "A98 RGB", rgbLabels, scaleRanges),
        "prophoto-rgb" to ColorSpaceDefinition("prophoto-rgb", "ProPhoto RGB", rgbLabels, scaleRanges),
        "rec2020" to ColorSpaceDefinition("rec2020", "Rec. 2020", rgbLabels, scaleRanges),
        "xyz-d65" to ColorSpaceDefinition(
            "xyz-d65",
            "XYZ D65",
            xyzLabels,
            listOf(chromaRange, chromaRange, chromaRange),
        ),
        "xyz-d50" to ColorSpaceDefinition(
            "xyz-d50",
            "XYZ D50",
            xyzLabels,
            listOf(chromaRange, chromaRange, chromaRange),
        ),
    )

    private val spaceNodes = mapOf(
        "srgb" to SpaceNode.SRGB,
        "srgb-linear" to SpaceNode.SRGB_LINEAR,
        "hsl" to SpaceNode.HSL,
        "hwb" to SpaceNode.HWB,
        "lab" to SpaceNode.LAB,
        "lch" to SpaceNode.LCH,
        "oklab" to SpaceNode.OKLAB,
        "oklch" to SpaceNode.OKLCH,
        "display-p3" to SpaceNode.DISPLAY_P3,
        "a98-rgb" to SpaceNode.A98_RGB,
        "prophoto-rgb" to SpaceNode.PROPHOTO_RGB,
        "rec2020" to SpaceNode.REC2020,
        "xyz-d65" to SpaceNode.XYZ_D65,
        "xyz-d50" to SpaceNode.XYZ_D50,
    )

    private val d50White = doubleArrayOf(
        0.3457 / 0.3585,
        1.0,
        (1.0 - 0.3457 - 0.3585) / 0.3585,
    )

    // Bradford chromatic adaptation matrices (colorjs.io/fn adapt.js)
    private val mD65ToD50 = arrayOf(
        doubleArrayOf(1.0479297925449969, 0.022946870601609652, -0.05019226628920524),
        doubleArrayOf(0.02962780877005599, 0.9904344267538799, -0.017073799063418826),
        doubleArrayOf(-0.009243040646204504, 0.015055191490298152, 0.7518742814281371),
    )
    private val mD50ToD65 = arrayOf(
        doubleArrayOf(0.955473421488075, -0.02309845494876471, 0.06325924320057072),
        doubleArrayOf(-0.0283697093338637, 1.0099953980813041, 0.021041441191917323),
        doubleArrayOf(0.012314014864481998, -0.020507649298898964, 1.330365926242124),
    )

    // Linear sRGB <-> XYZ D65 (colorjs.io/fn srgb-linear.js)
    private val mSrgbToXyz = arrayOf(
        doubleArrayOf(0.41239079926595934, 0.357584339383878, 0.1804807884018343),
        doubleArrayOf(0.21263900587151027, 0.715168678767756, 0.07219231536073371),
        doubleArrayOf(0.01933081871559182, 0.11919477979462598, 0.9505321522496607),
    )
    private val mXyzToSrgb = arrayOf(
        doubleArrayOf(3.2409699419045226, -1.537383177570094, -0.4986107602930034),
        doubleArrayOf(-0.9692436362808796, 1.8759675015077202, 0.04155505740717559),
        doubleArrayOf(0.05563007969699366, -0.20397695888897652, 1.0569715142428786),
    )

    // Linear Display P3 <-> XYZ D65 (colorjs.io/fn p3-linear.js)
    private val mP3ToXyz = arrayOf(
        doubleArrayOf(0.4865709486482162, 0.26566769316909306, 0.1982172852343625),
        doubleArrayOf(0.2289745640697488, 0.6917385218365064, 0.079286914093745),
        doubleArrayOf(0.0, 0.04511338185890264, 1.043944368900976),
    )
    private val mXyzToP3 = arrayOf(
        doubleArrayOf(2.493496911941425, -0.9313836179191239, -0.40271078445071684),
        doubleArrayOf(-0.8294889695615747, 1.7626640603183463, 0.023624685841943577),
        doubleArrayOf(0.03584583024378447, -0.07617238926804182, 0.9568845240076872),
    )

    // Linear A98 RGB <-> XYZ D65 (colorjs.io/fn a98rgb-linear.js)
    private val mA98ToXyz = arrayOf(
        doubleArrayOf(0.5766690429101305, 0.1855582379065463, 0.1882286462349947),
        doubleArrayOf(0.29734497525053605, 0.6273635662554661, 0.07529145849399788),
        doubleArrayOf(0.02703136138641234, 0.07068885253582723, 0.9913375368376388),
    )
    private val mXyzToA98 = arrayOf(
        doubleArrayOf(2.0415879038107465, -0.5650069742788596, -0.34473135077832956),
        doubleArrayOf(-0.9692436362808795, 1.8759675015077202, 0.04155505740717557),
        doubleArrayOf(0.013444280632031142, -0.11836239223101838, 1.0151749943912054),
    )

    // Linear ProPhoto RGB <-> XYZ D50 (colorjs.io/fn prophoto-linear.js)
    private val mProphotoToXyz = arrayOf(
        doubleArrayOf(0.7977666449006423, 0.13518129740053308, 0.0313477341283922),
        doubleArrayOf(0.2880748288194013, 0.711835234241873, 0.00008993693872564),
        doubleArrayOf(0.0, 0.0, 0.8251046025104602),
    )
    private val mXyzToProphoto = arrayOf(
        doubleArrayOf(1.3457868816471583, -0.25557208737979464, -0.05110186497554526),
        doubleArrayOf(-0.5446307051249019, 1.5082477428451468, 0.02052744743642139),
        doubleArrayOf(0.0, 0.0, 1.2119675456389452),
    )

    // Linear Rec. 2020 <-> XYZ D65 (colorjs.io/fn rec2020-linear.js)
    private val mRec2020ToXyz = arrayOf(
        doubleArrayOf(0.6369580483012914, 0.14461690358620832, 0.1688809751641721),
        doubleArrayOf(0.2627002120112671, 0.6779980715188708, 0.05930171646986196),
        doubleArrayOf(0.0, 0.028072693049087428, 1.060985057710791),
    )
    private val mXyzToRec2020 = arrayOf(
        doubleArrayOf(1.716651187971268, -0.355670783776392, -0.253366281373660),
        doubleArrayOf(-0.666684351832489, 1.616481236634939, 0.0157685458139111),
        doubleArrayOf(0.017639857445311, -0.042770613257809, 0.942103121235474),
    )

    // OKLab <-> XYZ D65 (colorjs.io/fn oklab.js)
    private val mXyzToLms = arrayOf(
        doubleArrayOf(0.8190224379967030, 0.3619062600528904, -0.1288737815209879),
        doubleArrayOf(0.0329836539323885, 0.9292868615863434, 0.0361446663506424),
        doubleArrayOf(0.0481771893596242, 0.2642395317527308, 0.6335478284694309),
    )
    private val mLmsToXyz = arrayOf(
        doubleArrayOf(1.2268798758459243, -0.5578149944602171, 0.2813910456659647),
        doubleArrayOf(-0.0405757452148008, 1.1122868032803170, -0.0717110580655164),
        doubleArrayOf(-0.0763729366746601, -0.4214933324022432, 1.5869240198367816),
    )
    private val mLmsToOklab = arrayOf(
        doubleArrayOf(0.2104542683093140, 0.7936177747023054, -0.0040720430116193),
        doubleArrayOf(1.9779985324311684, -2.4285922420485799, 0.4505937096174110),
        doubleArrayOf(0.0259040424655478, 0.7827717124575296, -0.8086757549230774),
    )
    private val mOklabToLms = arrayOf(
        doubleArrayOf(1.0, 0.3963377773761749, 0.2158037573099136),
        doubleArrayOf(1.0, -0.1055613458156586, -0.0638541728258133),
        doubleArrayOf(1.0, -0.0894841775298119, -1.2914855480194092),
    )

    private const val LAB_EPSILON = 216.0 / 24389.0
    private const val LAB_EPSILON3 = 24.0 / 116.0
    private const val LAB_KAPPA = 24389.0 / 27.0
    private const val LCH_EPSILON = 250.0 / 100_000.0
    private const val OKLCH_EPSILON = 0.8 / 100_000.0
    private const val PROPHOTO_ET = 1.0 / 512.0
    private const val PROPHOTO_ET2 = 16.0 / 512.0
    private const val CSS_DECIMAL_SCALE = 1_000_000_000_000.0
    private const val CSS_DECIMAL_LONG = 1_000_000_000_000L

    fun colorSpace(name: String?): ColorSpaceDefinition? =
        if (name != null) colorSpaces[name] else null

    fun colorHex(value: JsonObject): String? {
        if (!isValidSrgbColor(value)) return null
        val components = value["components"] as? JsonArray ?: return null
        val sb = StringBuilder(7).append('#')
        for (element in components) {
            val channel = (element as JsonPrimitive).doubleOrNull ?: return null
            sb.append(roundHalfUpByte(channel).toString(16).padStart(2, '0').uppercase())
        }
        return sb.toString()
    }

    fun colorHexWithAlpha(value: JsonObject): String? {
        val hex = colorHex(value) ?: return null
        val alpha = (value["alpha"] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull ?: return hex
        if (alpha >= 1.0) return hex
        val alphaByte = roundHalfUpByte(alpha).toString(16).padStart(2, '0').uppercase()
        return hex + alphaByte
    }

    fun parseCssOrHexColor(raw: String): JsonObject? {
        val text = raw.trim()
        if (text.startsWith('#')) {
            val body = text.substring(1)
            val validHex = body.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }
            if (!validHex) return null
            val expanded = when (body.length) {
                3, 4 -> buildString(body.length * 2) {
                    for (ch in body) {
                        append(ch)
                        append(ch)
                    }
                }
                6, 8 -> body
                else -> return null
            }
            val r = expanded.substring(0, 2).toInt(16) / 255.0
            val g = expanded.substring(2, 4).toInt(16) / 255.0
            val b = expanded.substring(4, 6).toInt(16) / 255.0
            val map = linkedMapOf<String, JsonElement>(
                "colorSpace" to JsonPrimitive("srgb"),
                "components" to JsonArray(listOf(toJsonNumber(r), toJsonNumber(g), toJsonNumber(b))),
                "hex" to JsonPrimitive("#${expanded.substring(0, 6).uppercase()}"),
            )
            if (expanded.length == 8) {
                val a = roundTo8(expanded.substring(6, 8).toInt(16) / 255.0)
                if (a < 1.0) map["alpha"] = toJsonNumber(a)
            }
            return JsonObject(map)
        }
        val paren = text.indexOf('(')
        if (paren <= 0 || !text.endsWith(')')) return null
        val fn = text.substring(0, paren).trim().lowercase()
        val inner = text.substring(paren + 1, text.length - 1).trim()
        val alphaSplit = inner.split('/', limit = 2)
        val mainPart = alphaSplit[0].trim()
        val tokens = mainPart.replace(',', ' ').trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        fun parseAlphaToken(rawAlpha: String): Double? {
            val t = rawAlpha.trim()
            val v = if (t.endsWith('%')) {
                t.dropLast(1).toDoubleOrNull()?.div(100.0)
            } else {
                t.toDoubleOrNull()
            } ?: return null
            return v.takeIf { it.isFinite() && it in 0.0..1.0 }
        }
        fun parseUnitOrPercent(token: String, hundredScale: Boolean): Double? {
            val t = token.trim().lowercase()
            if (t == "none") return null
            return if (t.endsWith('%')) {
                val pct = t.dropLast(1).toDoubleOrNull() ?: return Double.NaN
                if (hundredScale) pct else pct / 100.0
            } else if (t.endsWith("deg")) {
                t.dropLast(3).toDoubleOrNull() ?: Double.NaN
            } else if (t.endsWith("turn")) {
                (t.dropLast(4).toDoubleOrNull() ?: Double.NaN) * 360.0
            } else if (t.endsWith("rad")) {
                (t.dropLast(3).toDoubleOrNull() ?: Double.NaN) * (180.0 / PI)
            } else {
                t.toDoubleOrNull() ?: Double.NaN
            }
        }
        var alpha: Double? = null
        if (alphaSplit.size == 2) {
            alpha = parseAlphaToken(alphaSplit[1]) ?: return null
        } else if ((fn == "rgba" || fn == "hsla") && tokens.size == 4) {
            alpha = parseAlphaToken(tokens[3]) ?: return null
        }
        val expectedSpace: String
        val coords: Array<Double?>
        when (fn) {
            "color" -> {
                if (tokens.size < 4) return null
                expectedSpace = tokens[0].lowercase()
                if (colorSpace(expectedSpace) == null) return null
                coords = Array(3) { idx ->
                    val rawVal = parseUnitOrPercent(tokens[idx + 1], hundredScale = false)
                    if (rawVal != null && !rawVal.isFinite()) return null
                    rawVal
                }
            }
            "rgb", "rgba" -> {
                if (tokens.size < 3 || tokens.size > 4) return null
                expectedSpace = "srgb"
                coords = Array(3) { idx ->
                    val rawToken = tokens[idx].trim()
                    if (rawToken.equals("none", ignoreCase = true)) {
                        null
                    } else if (rawToken.endsWith('%')) {
                        val p = rawToken.dropLast(1).toDoubleOrNull()?.div(100.0) ?: return null
                        p.takeIf { it.isFinite() }?.coerceIn(0.0, 1.0) ?: return null
                    } else {
                        val n = rawToken.toDoubleOrNull() ?: return null
                        (n / 255.0).takeIf { it.isFinite() }?.coerceIn(0.0, 1.0) ?: return null
                    }
                }
                if (alphaSplit.size == 1 && tokens.size == 4) {
                    alpha = parseAlphaToken(tokens[3]) ?: return null
                }
            }
            "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch" -> {
                val baseFn = fn.removeSuffix("a")
                if (tokens.size < 3 || tokens.size > 4) return null
                expectedSpace = baseFn
                val scaleTo100 = baseFn == "hsl" || baseFn == "hwb" || baseFn == "lab" || baseFn == "lch"
                coords = Array(3) { idx ->
                    val tok = tokens[idx].trim()
                    if (tok.equals("none", ignoreCase = true)) {
                        null
                    } else if ((baseFn == "lab" || baseFn == "oklab") && idx > 0 && tok.endsWith('%')) {
                        val p = tok.dropLast(1).toDoubleOrNull() ?: return null
                        val maxRef = if (baseFn == "lab") 125.0 else 0.4
                        (p / 100.0) * maxRef
                    } else if ((baseFn == "lch" || baseFn == "oklch") && idx == 1 && tok.endsWith('%')) {
                        val p = tok.dropLast(1).toDoubleOrNull() ?: return null
                        val maxRef = if (baseFn == "lch") 150.0 else 0.4
                        (p / 100.0) * maxRef
                    } else {
                        val parsed = parseUnitOrPercent(tok, hundredScale = scaleTo100)
                        if (parsed != null && !parsed.isFinite()) return null
                        if (parsed != null && colorSpace(expectedSpace)?.ranges?.getOrNull(idx)?.max == 360.0) {
                            wrapHue(parsed)
                        } else {
                            parsed
                        }
                    }
                }
                if (alphaSplit.size == 1 && tokens.size == 4) {
                    alpha = parseAlphaToken(tokens[3]) ?: return null
                }
            }
            else -> return null
        }
        val def = colorSpace(expectedSpace) ?: return null
        val comps = coords.mapIndexed { idx, v ->
            if (v == null) {
                JsonPrimitive("none")
            } else {
                val range = def.ranges[idx]
                if (v < range.min || v > range.max || (range.max == 360.0 && v == 360.0)) return null
                toJsonNumber(roundTo8(v))
            }
        }
        val map = linkedMapOf<String, JsonElement>(
            "colorSpace" to JsonPrimitive(expectedSpace),
            "components" to JsonArray(comps),
        )
        if (alpha != null && alpha < 1.0) map["alpha"] = toJsonNumber(roundTo8(alpha))
        return JsonObject(map)
    }

    /** Matches `integrations/figma/projection.ts` direct sRGB projection check. */
    fun isValidSrgbColor(value: JsonObject): Boolean {
        val spacePrim = value["colorSpace"] as? JsonPrimitive ?: return false
        if (!spacePrim.isString || spacePrim.content != "srgb") return false
        val components = value["components"] as? JsonArray ?: return false
        if (components.size != 3) return false
        val inRange = components.all { item ->
            val prim = item as? JsonPrimitive ?: return@all false
            if (prim.isString) return@all false
            val num = prim.doubleOrNull ?: return@all false
            num.isFinite() && num in 0.0..1.0
        }
        if (!inRange) return false
        val alphaElem = value["alpha"] ?: return true
        val alphaPrim = alphaElem as? JsonPrimitive ?: return false
        if (alphaPrim.isString) return false
        val alpha = alphaPrim.doubleOrNull ?: return false
        return alpha.isFinite() && alpha in 0.0..1.0
    }

    fun colorInfo(value: JsonElement?): ColorInfo {
        val obj = value as? JsonObject
        val spaceName = (obj?.get("colorSpace") as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty()
        val space = colorSpace(spaceName)
        val hex = if (obj != null) colorHex(obj) else null
        return ColorInfo(
            spaces = colorSpaces.entries.map { (key, def) -> ColorSpaceOption(key, def.name) },
            labels = space?.components ?: defaultLabels,
            hex = hex,
            preview = swatch(value),
        )
    }

    fun swatch(value: JsonElement?): List<Double> {
        val converted = convertColor(value, "srgb") ?: return emptyList()
        return converted.components.map { element ->
            val prim = element as? JsonPrimitive
            if (prim != null && !prim.isString) prim.doubleOrNull ?: 0.0 else 0.0
        }
    }

    fun inGamut(
        coords: List<Double?>,
        space: String,
        epsilon: Double = IN_GAMUT_EPSILON,
    ): Boolean {
        val node = spaceNodes[space] ?: return false
        return inGamut(coords.toTypedArray(), node, node, epsilon)
    }

    fun inGamut(
        coords: List<Double?>,
        sourceSpace: String,
        targetSpace: String,
        epsilon: Double = IN_GAMUT_EPSILON,
    ): Boolean {
        val sourceNode = spaceNodes[sourceSpace] ?: return false
        val targetNode = spaceNodes[targetSpace] ?: return false
        return inGamut(coords.toTypedArray(), sourceNode, targetNode, epsilon)
    }

    fun toGamut(
        coords: List<Double?>,
        sourceSpace: String,
        targetSpace: String = sourceSpace,
        method: String = "clip",
    ): List<Double?> {
        require(method == "clip") { "Only clip gamut mapping is supported: $method" }
        val sourceNode = spaceNodes[sourceSpace]
            ?: throw IllegalArgumentException("Unknown color space: $sourceSpace")
        val targetNode = spaceNodes[targetSpace]
            ?: throw IllegalArgumentException("Unknown color space: $targetSpace")
        val targetCoords = convertNodes(sourceNode, targetNode, coords.toTypedArray())
        val clipped = if (inGamut(targetCoords, targetNode, targetNode, 0.0)) {
            targetCoords
        } else {
            clipToGamut(targetCoords, targetNode)
        }
        val result = if (sourceNode == targetNode) {
            clipped
        } else {
            convertNodes(targetNode, sourceNode, clipped)
        }
        return result.toList()
    }

    fun convertColor(value: JsonElement?, name: String): ConvertedColor? {
        val authored = parseColorObject(value) ?: return null
        val definition = colorSpace(name) ?: return null
        val targetNode = spaceNodes[name] ?: return null
        var converted = convertNodes(authored.node, targetNode, authored.coords)
        var clipped = !inGamut(converted, targetNode, targetNode, IN_GAMUT_EPSILON)
        if (clipped) {
            converted = clipToGamut(converted, targetNode)
        }
        if (converted.any { it != null && !it.isFinite() }) return null
        val components = converted.mapIndexed { index, coordinate ->
            if (coordinate == null) {
                JsonPrimitive("none")
            } else {
                val range = definition.ranges[index]
                val rounded = roundTo8(coordinate)
                if (range.max == 360.0) {
                    toJsonNumber(wrapHue(rounded))
                } else {
                    val limited = rounded.coerceIn(range.min, range.max)
                    if (abs(limited - rounded) > 1e-7) {
                        clipped = true
                    }
                    toJsonNumber(limited)
                }
            }
        }
        return ConvertedColor(JsonArray(components), clipped)
    }

    fun displayColor(value: JsonElement?, gamut: String = "srgb"): DisplayColorResult? {
        val color = parseColorObject(value) ?: return null
        val spaceId = when (gamut) {
            "p3", "display-p3" -> "display-p3"
            "rec2020" -> "rec2020"
            else -> "srgb"
        }
        val targetNode = spaceNodes[spaceId] ?: return null
        val outside = !inGamut(color.coords, color.node, targetNode, IN_GAMUT_EPSILON)
        val hex = ((value as? JsonObject)?.get("hex") as? JsonPrimitive)
            ?.takeIf { it.isString }
            ?.content
        if (outside && hex != null && isHex6(hex)) {
            val opacity = roundHalfUpByte(color.alpha).toString(16).padStart(2, '0').lowercase()
            return DisplayColorResult(
                css = hex + opacity,
                fallback = "Using the authored sRGB fallback",
            )
        }
        var preview = convertNodes(color.node, targetNode, color.coords)
        if (outside) {
            preview = clipToGamut(preview, targetNode)
        }
        if (preview.any { it != null && !it.isFinite() }) return null
        val channels = preview.joinToString(" ") { formatCssNumber(it ?: 0.0) }
        val alpha = formatCssNumber(color.alpha)
        return DisplayColorResult(
            css = "color($spaceId $channels / $alpha)",
            fallback = if (outside) "Preview mapped to the display gamut" else null,
        )
    }

    private fun parseColorObject(value: JsonElement?): ParsedColor? {
        val obj = value as? JsonObject ?: return null
        val spacePrim = obj["colorSpace"] as? JsonPrimitive ?: return null
        if (!spacePrim.isString) return null
        val node = spaceNodes[spacePrim.content] ?: return null
        val rawComponents = obj["components"] as? JsonArray ?: return null
        if (rawComponents.size != 3) return null
        val coords = Array<Double?>(3) { index ->
            val prim = rawComponents[index] as? JsonPrimitive ?: return null
            if (prim.isString) {
                if (prim.content == "none") return@Array null else return null
            }
            val num = prim.doubleOrNull ?: return null
            if (!num.isFinite()) return null
            num
        }
        val alpha = when (val alphaElem = obj["alpha"]) {
            null -> 1.0
            else -> {
                val alphaPrim = alphaElem as? JsonPrimitive ?: return null
                if (alphaPrim.isString) return null
                val num = alphaPrim.doubleOrNull ?: return null
                if (!num.isFinite() || num < 0.0 || num > 1.0) return null
                num
            }
        }
        return ParsedColor(node, coords, alpha)
    }

    private fun inGamut(
        coords: Array<Double?>,
        sourceNode: SpaceNode,
        targetNode: SpaceNode,
        epsilon: Double,
    ): Boolean {
        val gamutNode = gamutNode(targetNode) ?: return true
        val checkCoords = if (sourceNode == gamutNode) {
            coords
        } else {
            convertNodes(sourceNode, gamutNode, coords)
        }
        return checkCoords.all { c ->
            c == null || (c >= -epsilon && c <= 1.0 + epsilon)
        }
    }

    private fun gamutNode(node: SpaceNode): SpaceNode? = when (node) {
        SpaceNode.XYZ_D65,
        SpaceNode.XYZ_D50,
        SpaceNode.LAB,
        SpaceNode.LCH,
        SpaceNode.OKLAB,
        SpaceNode.OKLCH,
        -> null
        SpaceNode.HSL, SpaceNode.HSV, SpaceNode.HWB -> SpaceNode.SRGB
        else -> node
    }

    private fun clipToGamut(coords: Array<Double?>, target: SpaceNode): Array<Double?> {
        if (inGamut(coords, target, target, 0.0)) return coords.copyOf()
        return when (target) {
            SpaceNode.HSL, SpaceNode.HWB, SpaceNode.HSV -> arrayOf(
                coords[0],
                (coords[1] ?: 0.0).coerceIn(0.0, 100.0),
                (coords[2] ?: 0.0).coerceIn(0.0, 100.0),
            )
            SpaceNode.XYZ_D65,
            SpaceNode.XYZ_D50,
            SpaceNode.LAB,
            SpaceNode.LCH,
            SpaceNode.OKLAB,
            SpaceNode.OKLCH,
            -> coords.copyOf()
            else -> Array(3) { index -> (coords[index] ?: 0.0).coerceIn(0.0, 1.0) }
        }
    }

    private fun convertNodes(
        from: SpaceNode,
        to: SpaceNode,
        coords: Array<Double?>,
    ): Array<Double?> {
        if (from == to) return coords.copyOf()
        var current = Array<Double?>(3) { index -> coords[index] ?: 0.0 }
        val fromPath = pathToRoot(from)
        val toPath = pathToRoot(to)
        var lca = 0
        val limit = minOf(fromPath.size, toPath.size)
        while (lca + 1 < limit && fromPath[lca + 1] == toPath[lca + 1]) {
            lca++
        }
        for (i in fromPath.lastIndex downTo lca + 1) {
            current = toBase(fromPath[i], current)
        }
        for (i in lca + 1..toPath.lastIndex) {
            current = fromBase(toPath[i], current)
        }
        return current
    }

    private fun pathToRoot(node: SpaceNode): List<SpaceNode> {
        val reversed = mutableListOf<SpaceNode>()
        var cursor: SpaceNode? = node
        while (cursor != null) {
            reversed.add(cursor)
            cursor = cursor.parent
        }
        return reversed.asReversed()
    }

    private fun toBase(node: SpaceNode, coords: Array<Double?>): Array<Double?> {
        val c0 = coords[0] ?: 0.0
        val c1 = coords[1] ?: 0.0
        val c2 = coords[2] ?: 0.0
        return when (node) {
            SpaceNode.XYZ_D65 -> coords
            SpaceNode.XYZ_D50 -> mulVec(c0, c1, c2, mD50ToD65)
            SpaceNode.LAB -> labToXyzD50(c0, c1, c2)
            SpaceNode.LCH -> lchToLab(c0, c1, c2)
            SpaceNode.PROPHOTO_LINEAR -> mulVec(c0, c1, c2, mProphotoToXyz)
            SpaceNode.PROPHOTO_RGB -> arrayOf(
                prophotoToLinear(c0),
                prophotoToLinear(c1),
                prophotoToLinear(c2),
            )
            SpaceNode.OKLAB -> oklabToXyzD65(c0, c1, c2)
            SpaceNode.OKLCH -> lchToLab(c0, c1, c2)
            SpaceNode.SRGB_LINEAR -> mulVec(c0, c1, c2, mSrgbToXyz)
            SpaceNode.SRGB -> arrayOf(
                srgbToLinear(c0),
                srgbToLinear(c1),
                srgbToLinear(c2),
            )
            SpaceNode.HSL -> hslToSrgb(c0, c1, c2)
            SpaceNode.HSV -> hsvToSrgb(c0, c1, c2)
            SpaceNode.HWB -> hwbToHsv(c0, c1, c2)
            SpaceNode.P3_LINEAR -> mulVec(c0, c1, c2, mP3ToXyz)
            SpaceNode.DISPLAY_P3 -> arrayOf(
                srgbToLinear(c0),
                srgbToLinear(c1),
                srgbToLinear(c2),
            )
            SpaceNode.A98_LINEAR -> mulVec(c0, c1, c2, mA98ToXyz)
            SpaceNode.A98_RGB -> arrayOf(
                a98ToLinear(c0),
                a98ToLinear(c1),
                a98ToLinear(c2),
            )
            SpaceNode.REC2020_LINEAR -> mulVec(c0, c1, c2, mRec2020ToXyz)
            SpaceNode.REC2020 -> arrayOf(
                rec2020ToLinear(c0),
                rec2020ToLinear(c1),
                rec2020ToLinear(c2),
            )
        }
    }

    private fun fromBase(node: SpaceNode, coords: Array<Double?>): Array<Double?> {
        val c0 = coords[0]
        val c1 = coords[1] ?: 0.0
        val c2 = coords[2] ?: 0.0
        val v0 = c0 ?: 0.0
        return when (node) {
            SpaceNode.XYZ_D65 -> coords
            SpaceNode.XYZ_D50 -> mulVec(v0, c1, c2, mD65ToD50)
            SpaceNode.LAB -> xyzD50ToLab(v0, c1, c2)
            SpaceNode.LCH -> labToLch(v0, c1, c2, LCH_EPSILON)
            SpaceNode.PROPHOTO_LINEAR -> mulVec(v0, c1, c2, mXyzToProphoto)
            SpaceNode.PROPHOTO_RGB -> arrayOf(
                linearToProphoto(v0),
                linearToProphoto(c1),
                linearToProphoto(c2),
            )
            SpaceNode.OKLAB -> xyzD65ToOklab(v0, c1, c2)
            SpaceNode.OKLCH -> labToLch(v0, c1, c2, OKLCH_EPSILON)
            SpaceNode.SRGB_LINEAR -> mulVec(v0, c1, c2, mXyzToSrgb)
            SpaceNode.SRGB -> arrayOf(
                linearToSrgb(v0),
                linearToSrgb(c1),
                linearToSrgb(c2),
            )
            SpaceNode.HSL -> srgbToHsl(v0, c1, c2)
            SpaceNode.HSV -> srgbToHsv(v0, c1, c2)
            SpaceNode.HWB -> arrayOf(c0, (c2 * (100.0 - c1)) / 100.0, 100.0 - c2)
            SpaceNode.P3_LINEAR -> mulVec(v0, c1, c2, mXyzToP3)
            SpaceNode.DISPLAY_P3 -> arrayOf(
                linearToSrgb(v0),
                linearToSrgb(c1),
                linearToSrgb(c2),
            )
            SpaceNode.A98_LINEAR -> mulVec(v0, c1, c2, mXyzToA98)
            SpaceNode.A98_RGB -> arrayOf(
                linearToA98(v0),
                linearToA98(c1),
                linearToA98(c2),
            )
            SpaceNode.REC2020_LINEAR -> mulVec(v0, c1, c2, mXyzToRec2020)
            SpaceNode.REC2020 -> arrayOf(
                linearToRec2020(v0),
                linearToRec2020(c1),
                linearToRec2020(c2),
            )
        }
    }

    private fun mulVec(
        x: Double,
        y: Double,
        z: Double,
        matrix: Array<DoubleArray>,
    ): Array<Double?> = arrayOf(
        x * matrix[0][0] + y * matrix[0][1] + z * matrix[0][2],
        x * matrix[1][0] + y * matrix[1][1] + z * matrix[1][2],
        x * matrix[2][0] + y * matrix[2][1] + z * matrix[2][2],
    )

    private fun srgbToLinear(value: Double): Double {
        val sign = if (value < 0.0) -1.0 else 1.0
        val absVal = value * sign
        return if (absVal <= 0.04045) {
            value / 12.92
        } else {
            sign * ((absVal + 0.055) / 1.055).pow(2.4)
        }
    }

    private fun linearToSrgb(value: Double): Double {
        val sign = if (value < 0.0) -1.0 else 1.0
        val absVal = value * sign
        return if (absVal > 0.0031308) {
            sign * (1.055 * absVal.pow(1.0 / 2.4) - 0.055)
        } else {
            12.92 * value
        }
    }

    private fun a98ToLinear(value: Double): Double =
        abs(value).pow(563.0 / 256.0) * sign(value)

    private fun linearToA98(value: Double): Double =
        abs(value).pow(256.0 / 563.0) * sign(value)

    private fun prophotoToLinear(value: Double): Double {
        val sign = if (value < 0.0) -1.0 else 1.0
        val absVal = value * sign
        return if (absVal < PROPHOTO_ET2) value / 16.0 else sign * absVal.pow(1.8)
    }

    private fun linearToProphoto(value: Double): Double {
        val sign = if (value < 0.0) -1.0 else 1.0
        val absVal = value * sign
        return if (absVal >= PROPHOTO_ET) sign * absVal.pow(1.0 / 1.8) else 16.0 * value
    }

    private fun rec2020ToLinear(value: Double): Double {
        val sign = if (value < 0.0) -1.0 else 1.0
        return sign * (value * sign).pow(2.4)
    }

    private fun linearToRec2020(value: Double): Double {
        val sign = if (value < 0.0) -1.0 else 1.0
        return sign * (value * sign).pow(1.0 / 2.4)
    }

    private fun xyzD50ToLab(x: Double, y: Double, z: Double): Array<Double?> {
        val fx = labF(x / d50White[0])
        val fy = labF(y / d50White[1])
        val fz = labF(z / d50White[2])
        return arrayOf(116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))
    }

    private fun labF(value: Double): Double =
        if (value > LAB_EPSILON) cbrt(value) else (LAB_KAPPA * value + 16.0) / 116.0

    private fun labToXyzD50(l: Double, a: Double, b: Double): Array<Double?> {
        val f1 = (l + 16.0) / 116.0
        val f0 = a / 500.0 + f1
        val f2 = f1 - b / 200.0
        val x = if (f0 > LAB_EPSILON3) f0 * f0 * f0 else (116.0 * f0 - 16.0) / LAB_KAPPA
        val y = if (l > 8.0) f1 * f1 * f1 else l / LAB_KAPPA
        val z = if (f2 > LAB_EPSILON3) f2 * f2 * f2 else (116.0 * f2 - 16.0) / LAB_KAPPA
        return arrayOf(x * d50White[0], y * d50White[1], z * d50White[2])
    }

    private fun labToLch(l: Double, a: Double, b: Double, epsilon: Double): Array<Double?> {
        val isAchromatic = abs(a) < epsilon && abs(b) < epsilon
        val hue = if (isAchromatic) null else wrapHue(atan2(b, a) * 180.0 / PI)
        val chroma = if (isAchromatic) 0.0 else hypot(a, b)
        return arrayOf(l, chroma, hue)
    }

    private fun lchToLab(l: Double, c: Double, h: Double): Array<Double?> {
        val chroma = if (c < 0.0) 0.0 else c
        val rad = h * PI / 180.0
        return arrayOf(l, chroma * cos(rad), chroma * sin(rad))
    }

    private fun xyzD65ToOklab(x: Double, y: Double, z: Double): Array<Double?> {
        val lms = mulVec(x, y, z, mXyzToLms)
        return mulVec(
            cbrt(lms[0]!!),
            cbrt(lms[1]!!),
            cbrt(lms[2]!!),
            mLmsToOklab,
        )
    }

    private fun oklabToXyzD65(l: Double, a: Double, b: Double): Array<Double?> {
        val lmsg = mulVec(l, a, b, mOklabToLms)
        val l0 = lmsg[0]!!
        val l1 = lmsg[1]!!
        val l2 = lmsg[2]!!
        return mulVec(l0 * l0 * l0, l1 * l1 * l1, l2 * l2 * l2, mLmsToXyz)
    }

    private fun srgbToHsl(r: Double, g: Double, b: Double): Array<Double?> {
        val max = maxOf(r, g, b)
        val min = minOf(r, g, b)
        var h: Double? = null
        var s = 0.0
        val l = (min + max) / 2.0
        val d = max - min
        if (d != 0.0) {
            s = if (l == 0.0 || l == 1.0) 0.0 else (max - l) / minOf(l, 1.0 - l)
            var hue = when (max) {
                r -> (g - b) / d + (if (g < b) 6.0 else 0.0)
                g -> (b - r) / d + 2.0
                else -> (r - g) / d + 4.0
            } * 60.0
            if (s < 0.0) {
                hue += 180.0
                s = abs(s)
            }
            if (hue >= 360.0) {
                hue -= 360.0
            }
            h = hue
        }
        return arrayOf(h, s * 100.0, l * 100.0)
    }

    private fun hslToSrgb(hRaw: Double, sPct: Double, lPct: Double): Array<Double?> {
        val h = wrapHue(hRaw)
        val s = sPct / 100.0
        val l = lPct / 100.0
        fun channel(n: Double): Double {
            val k = (n + h / 30.0) % 12.0
            val a = s * minOf(l, 1.0 - l)
            return l - a * maxOf(-1.0, minOf(k - 3.0, 9.0 - k, 1.0))
        }
        return arrayOf(channel(0.0), channel(8.0), channel(4.0))
    }

    private fun srgbToHsv(r: Double, g: Double, b: Double): Array<Double?> {
        val max = maxOf(r, g, b)
        val min = minOf(r, g, b)
        var h: Double? = null
        var s = 0.0
        val v = max
        val d = max - min
        if (d != 0.0) {
            var hue = when (max) {
                r -> (g - b) / d + (if (g < b) 6.0 else 0.0)
                g -> (b - r) / d + 2.0
                else -> (r - g) / d + 4.0
            } * 60.0
            if (hue >= 360.0) {
                hue -= 360.0
            }
            h = hue
        }
        if (v != 0.0) {
            s = d / v
        }
        return arrayOf(h, s * 100.0, v * 100.0)
    }

    private fun hsvToSrgb(hRaw: Double, sPct: Double, vPct: Double): Array<Double?> {
        val h = wrapHue(hRaw)
        val s = sPct / 100.0
        val v = vPct / 100.0
        fun channel(n: Double): Double {
            val k = (n + h / 60.0) % 6.0
            return v - v * s * maxOf(0.0, minOf(k, 4.0 - k, 1.0))
        }
        return arrayOf(channel(5.0), channel(3.0), channel(1.0))
    }

    private fun hwbToHsv(h: Double, wPct: Double, bPct: Double): Array<Double?> {
        val w = wPct / 100.0
        val b = bPct / 100.0
        val sum = w + b
        if (sum >= 1.0) {
            val gray = w / sum
            return arrayOf(h, 0.0, gray * 100.0)
        }
        val v = 1.0 - b
        val s = if (v == 0.0) 0.0 else 1.0 - w / v
        return arrayOf(h, s * 100.0, v * 100.0)
    }

    private fun wrapHue(angle: Double): Double {
        val wrapped = ((angle % 360.0) + 360.0) % 360.0
        return if (wrapped >= 360.0 || wrapped == 0.0) 0.0 else wrapped
    }

    private fun roundTo8(value: Double): Double {
        val rounded = round(value * 100_000_000.0) / 100_000_000.0
        return if (rounded == 0.0) 0.0 else rounded
    }

    private fun toJsonNumber(value: Double): JsonPrimitive {
        val normalized = if (value == 0.0) 0.0 else value
        if (normalized >= Long.MIN_VALUE.toDouble() && normalized <= Long.MAX_VALUE.toDouble()) {
            val asLong = normalized.toLong()
            if (asLong.toDouble() == normalized) {
                return JsonPrimitive(asLong)
            }
        }
        return JsonPrimitive(normalized)
    }

    private fun roundHalfUpByte(unitValue: Double): Int {
        val scaled = unitValue * 255.0
        val floored = floor(scaled)
        val rounded = if (scaled - floored >= 0.5) floored.toInt() + 1 else floored.toInt()
        return rounded.coerceIn(0, 255)
    }

    private fun isHex6(value: String): Boolean {
        if (value.length != 7 || value[0] != '#') return false
        for (i in 1 until 7) {
            val ch = value[i]
            val valid = ch in '0'..'9' || ch in 'a'..'f' || ch in 'A'..'F'
            if (!valid) return false
        }
        return true
    }

    private fun formatCssNumber(value: Double): String {
        if (!value.isFinite()) return value.toString()
        if (value == 0.0) return "0"
        if (abs(value) >= 1_000_000.0) {
            val asLong = value.toLong()
            return if (asLong.toDouble() == value) asLong.toString() else value.toString()
        }
        val roundedScaled = round(abs(value) * CSS_DECIMAL_SCALE)
        if (roundedScaled == 0.0) return "0"
        val scaledLong = roundedScaled.toLong()
        val whole = scaledLong / CSS_DECIMAL_LONG
        val frac = scaledLong % CSS_DECIMAL_LONG
        val prefix = if (value < 0.0) "-" else ""
        if (frac == 0L) return "$prefix$whole"
        val fracDigits = frac.toString().padStart(12, '0').trimEnd('0')
        return "$prefix$whole.$fracDigits"
    }
}

val colorSpaces: Map<String, ColorSpaceDefinition>
    get() = ColorMath.colorSpaces

fun colorSpace(name: String?): ColorSpaceDefinition? =
    ColorMath.colorSpace(name)

fun colorHex(value: JsonObject): String? =
    ColorMath.colorHex(value)

fun convertColor(value: JsonElement?, name: String): ConvertedColor? =
    ColorMath.convertColor(value, name)

fun displayColor(value: JsonElement?, gamut: String = "srgb"): DisplayColorResult? =
    ColorMath.displayColor(value, gamut)

fun inGamut(
    coords: List<Double?>,
    space: String,
    epsilon: Double = ColorMath.IN_GAMUT_EPSILON,
): Boolean = ColorMath.inGamut(coords, space, epsilon)

fun toGamut(
    coords: List<Double?>,
    sourceSpace: String,
    targetSpace: String = sourceSpace,
    method: String = "clip",
): List<Double?> = ColorMath.toGamut(coords, sourceSpace, targetSpace, method)
