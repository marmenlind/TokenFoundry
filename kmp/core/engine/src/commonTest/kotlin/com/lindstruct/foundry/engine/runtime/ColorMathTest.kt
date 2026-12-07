package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

class ColorMathTest {
    private fun colorObj(
        space: String,
        vararg components: Any,
        alpha: Double? = null,
        hex: String? = null,
    ): JsonObject {
        val array = JsonArray(
            components.map { item ->
                when (item) {
                    is Int -> JsonPrimitive(item)
                    is Long -> JsonPrimitive(item)
                    is Double -> JsonPrimitive(item)
                    is String -> JsonPrimitive(item)
                    else -> error("Unsupported component: $item")
                }
            },
        )
        return obj(
            "colorSpace" to space.j(),
            "components" to array,
            "alpha" to alpha?.let { JsonPrimitive(it) },
            "hex" to hex?.j(),
        )
    }

    @Test
    fun convertsAndRendersEveryDtcgColorSpaceWithinComponentLimits() {
        val original = colorObj("srgb", 0.25, 0.5, 0.75, alpha = 0.8)
        assertEquals(14, ColorMath.colorSpaces.size)
        val cssPattern = Regex("^color\\(srgb [^N]+ / 0\\.8\\)$")

        for ((space, definition) in ColorMath.colorSpaces) {
            val converted = ColorMath.convertColor(original, space)
            assertNotNull(converted, space)
            assertEquals(3, converted.components.size, space)

            converted.components.forEachIndexed { index, element ->
                val prim = element as? JsonPrimitive
                assertNotNull(prim, "$space[$index]")
                if (prim.isString) {
                    assertEquals("none", prim.content, "$space[$index]")
                } else {
                    val number = prim.doubleOrNull
                    assertNotNull(number, "$space[$index]")
                    assertTrue(number.isFinite(), "$space[$index]")
                    val range = definition.ranges[index]
                    assertTrue(number >= range.min, "$space[$index] < ${range.min}")
                    if (range.max == 360.0) {
                        assertTrue(number < 360.0, "$space[$index] == 360")
                    } else {
                        assertTrue(number <= range.max, "$space[$index] > ${range.max}")
                    }
                }
            }

            val value = obj(
                "colorSpace" to space.j(),
                "components" to converted.components,
                "alpha" to JsonPrimitive(0.8),
            )
            val preview = ColorMath.displayColor(value)
            assertNotNull(preview, space)
            assertFalse(preview.css.contains("NaN"), "$space css contained NaN: ${preview.css}")
            assertTrue(cssPattern.matches(preview.css), "$space css mismatch: ${preview.css}")

            val roundTrip = ColorMath.convertColor(value, "srgb")
            assertNotNull(roundTrip, "$space round-trip")
            listOf(0.25, 0.5, 0.75).forEachIndexed { index, expected ->
                val actual = (roundTrip.components[index] as JsonPrimitive).doubleOrNull!!
                assertTrue(abs(actual - expected) < 1e-6, "$space[$index]: $actual vs $expected")
            }
        }

        assertEquals(
            colorObj("srgb", 0.25, 0.5, 0.75, alpha = 0.8),
            original,
        )
    }

    @Test
    fun usesAuthoredFallbackOnlyForPreviewsOutsideDisplayGamut() {
        val value = colorObj("display-p3", 0, 1, 0, alpha = 0.5, hex = "#12AB34")
        assertEquals(
            DisplayColorResult("#12AB3480", "Using the authored sRGB fallback"),
            ColorMath.displayColor(value, "srgb"),
        )
        val p3Display = ColorMath.displayColor(value, "p3")
        assertNotNull(p3Display)
        assertNull(p3Display.fallback)
        assertEquals("color(display-p3 0 1 0 / 0.5)", p3Display.css)

        val clippedSrgb = ColorMath.convertColor(value, "srgb")
        assertNotNull(clippedSrgb)
        assertTrue(clippedSrgb.clipped)
        assertEquals(JsonPrimitive("#12AB34"), value["hex"])

        val noHex = colorObj("display-p3", 0, 1, 0, alpha = 0.5)
        val mapped = ColorMath.displayColor(noHex, "srgb")
        assertNotNull(mapped)
        assertEquals("Preview mapped to the display gamut", mapped.fallback)
        assertTrue(mapped.css.startsWith("color(srgb "))
        assertTrue(mapped.css.endsWith(" / 0.5)"))
    }

    @Test
    fun handlesNoneChannelsPowerlesslyAndInDisplayPreview() {
        val grey = colorObj("srgb", 0.5, 0.5, 0.5)
        for (polar in listOf("hsl", "hwb", "lch", "oklch")) {
            val converted = ColorMath.convertColor(grey, polar)
            assertNotNull(converted, polar)
            assertFalse(converted.clipped, polar)
            val hueIndex = if (polar == "hsl" || polar == "hwb") 0 else 2
            assertEquals(JsonPrimitive("none"), converted.components[hueIndex], polar)
        }

        val sameSpace = colorObj("hsl", "none", 0, 50)
        val preserved = ColorMath.convertColor(sameSpace, "hsl")
        assertNotNull(preserved)
        assertEquals(
            JsonArray(listOf(JsonPrimitive("none"), JsonPrimitive(0), JsonPrimitive(50))),
            preserved.components,
        )

        val noneHueToRgb = ColorMath.convertColor(colorObj("hsl", "none", 50, 50), "srgb")
        assertNotNull(noneHueToRgb)
        assertEquals(
            JsonArray(listOf(JsonPrimitive(0.75), JsonPrimitive(0.25), JsonPrimitive(0.25))),
            noneHueToRgb.components,
        )

        val displayWithNone = ColorMath.displayColor(colorObj("srgb", "none", 0.5, 0.25))
        assertEquals(DisplayColorResult("color(srgb 0 0.5 0.25 / 1)", null), displayWithNone)
    }

    @Test
    fun wrapsPolarHuesStrictlyIntoZeroTo360Range() {
        val hsl360 = ColorMath.convertColor(colorObj("hsl", 360, 100, 50), "hsl")
        assertNotNull(hsl360)
        assertEquals(JsonPrimitive(0), hsl360.components[0])

        val hslNegative = ColorMath.convertColor(colorObj("hsl", -30, 100, 50), "hsl")
        assertNotNull(hslNegative)
        assertEquals(JsonPrimitive(330), hslNegative.components[0])

        val hwbWrapped = ColorMath.convertColor(colorObj("hwb", 725.5, 10, 20), "hwb")
        assertNotNull(hwbWrapped)
        assertEquals(JsonPrimitive(5.5), hwbWrapped.components[0])

        val oklchWrapped = ColorMath.convertColor(colorObj("oklch", 0.7, 0.1, -15), "oklch")
        assertNotNull(oklchWrapped)
        assertEquals(JsonPrimitive(345), oklchWrapped.components[2])

        val lch360 = ColorMath.convertColor(colorObj("lch", 50, 20, 360), "lch")
        assertNotNull(lch360)
        assertEquals(JsonPrimitive(0), lch360.components[2])
    }

    @Test
    fun exposesColorInfoMetadataAndHexFormatting() {
        assertEquals(
            listOf(
                "srgb",
                "srgb-linear",
                "hsl",
                "hwb",
                "lab",
                "lch",
                "oklab",
                "oklch",
                "display-p3",
                "a98-rgb",
                "prophoto-rgb",
                "rec2020",
                "xyz-d65",
                "xyz-d50",
            ),
            ColorMath.colorSpaces.keys.toList(),
        )

        val srgb = colorObj("srgb", 0.25, 0.5, 0.75)
        assertEquals("#4080BF", ColorMath.colorHex(srgb))
        val info = ColorMath.colorInfo(srgb)
        assertEquals(14, info.spaces.size)
        assertEquals(listOf("Red", "Green", "Blue"), info.labels)
        assertEquals("#4080BF", info.hex)
        assertEquals(listOf(0.25, 0.5, 0.75), info.preview)

        val oklch = colorObj("oklch", 0.7, 0.15, 180)
        assertNull(ColorMath.colorHex(oklch))
        val oklchInfo = ColorMath.colorInfo(oklch)
        assertEquals(listOf("Lightness", "Chroma", "Hue"), oklchInfo.labels)
        assertNull(oklchInfo.hex)
        assertEquals(3, oklchInfo.preview.size)

        assertNull(ColorMath.colorHex(colorObj("srgb", 1.2, 0, 0)))
        assertNull(ColorMath.colorHex(colorObj("srgb", "none", 0, 0)))
        assertEquals(
            listOf("Component 1", "Component 2", "Component 3"),
            ColorMath.colorInfo(JsonNull).labels,
        )
    }

    @Test
    fun validatesKnownColorConversionsAndRejectsInvalidInputs() {
        val white = colorObj("srgb", 1, 1, 1)
        val whiteLab = ColorMath.convertColor(white, "lab")
        assertNotNull(whiteLab)
        assertEquals(JsonArray(listOf(JsonPrimitive(100), JsonPrimitive(0), JsonPrimitive(0))), whiteLab.components)

        val whiteOklab = ColorMath.convertColor(white, "oklab")
        assertNotNull(whiteOklab)
        assertEquals(JsonArray(listOf(JsonPrimitive(1), JsonPrimitive(0), JsonPrimitive(0))), whiteOklab.components)

        val whiteProphoto = ColorMath.convertColor(white, "prophoto-rgb")
        assertNotNull(whiteProphoto)
        assertEquals(JsonArray(listOf(JsonPrimitive(1), JsonPrimitive(1), JsonPrimitive(1))), whiteProphoto.components)

        assertTrue(ColorMath.inGamut(listOf(1.00005, 0.0, 0.5), "srgb"))
        assertFalse(ColorMath.inGamut(listOf(1.0002, 0.0, 0.5), "srgb"))
        assertEquals(listOf(1.0, 0.0, 0.5), ColorMath.toGamut(listOf(1.2, -0.1, 0.5), "srgb"))

        assertNull(ColorMath.convertColor(JsonNull, "srgb"))
        assertNull(ColorMath.convertColor(colorObj("unknown", 0, 0, 0), "srgb"))
        assertNull(ColorMath.convertColor(white, "unknown"))
        assertNull(ColorMath.convertColor(colorObj("srgb", 0, 0, 0, alpha = 1.5), "lab"))
        assertNull(ColorMath.displayColor(colorObj("srgb", 0, 0, 0, alpha = -0.1)))
    }
}
