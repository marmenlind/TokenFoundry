package com.lindstruct.foundry.engine

import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class FigmaProjectionParityTest {
    private val engine = DomainEngine(createEngine())

    @AfterTest
    fun close() = engine.close()

    @Test
    fun figmaBundleProjectsVisibleByDefaultScopesExtensionsAndCompositeStyles() = runTest {
        val tokensJson = """
            {
              "ref": {
                "palette": {
                  "brand": { "${'$'}type": "color", "${'$'}value": { "colorSpace": "srgb", "components": [0.2, 0.4, 0.8] } }
                }
              },
              "sevan": {
                "sys": {
                  "color": {
                    "primary": {
                      "${'$'}type": "color",
                      "${'$'}value": "{ref.palette.brand}",
                      "${'$'}extensions": {
                        "com.figma": {
                          "scopes": ["SHAPE_FILL"],
                          "hiddenFromPublishing": true
                        }
                      }
                    }
                  }
                }
              },
              "font": {
                "sans": { "${'$'}type": "fontFamily", "${'$'}value": "Inter" },
                "sizeMd": { "${'$'}type": "dimension", "${'$'}value": { "value": 16, "unit": "px" } },
                "bold": { "${'$'}type": "fontWeight", "${'$'}value": 700 }
              },
              "blur": {
                "md": { "${'$'}type": "dimension", "${'$'}value": { "value": 12, "unit": "px" } }
              },
              "text": {
                "body": {
                  "${'$'}type": "typography",
                  "${'$'}value": {
                    "fontFamily": "{font.sans}",
                    "fontSize": "{font.sizeMd}",
                    "fontWeight": "{font.bold}",
                    "letterSpacing": { "value": 0.2, "unit": "px" },
                    "lineHeight": 1.5
                  }
                }
              },
              "elevation": {
                "card": {
                  "${'$'}type": "shadow",
                  "${'$'}value": {
                    "color": "{ref.palette.brand}",
                    "offsetX": { "value": 0, "unit": "px" },
                    "offsetY": { "value": 4, "unit": "px" },
                    "blur": "{blur.md}",
                    "spread": { "value": 0, "unit": "px" }
                  }
                }
              },
              "surface": {
                "hero": {
                  "${'$'}type": "gradient",
                  "${'$'}value": [
                    { "color": "{ref.palette.brand}", "position": 0 },
                    { "color": "{sevan.sys.color.primary}", "position": 1 }
                  ]
                }
              }
            }
        """.trimIndent()

        val bundle = engine.callAsync(
            "figmaSnapshot",
            Snapshot("Parity", listOf(Source("tokens.json", tokensJson))),
        ).jsonObject
        val vars = bundle["variables"]?.jsonArray?.map { it.jsonObject }.orEmpty()
        val refBrand = vars.find { it["path"]?.jsonPrimitive?.content == "ref.palette.brand" }
        val sevanPrimary = vars.find { it["path"]?.jsonPrimitive?.content == "sevan.sys.color.primary" }

        assertNotNull(refBrand)
        assertNull(refBrand["hiddenFromPublishing"])

        assertNotNull(sevanPrimary)
        assertEquals(true, sevanPrimary["hiddenFromPublishing"]?.jsonPrimitive?.boolean)
        val scopes = sevanPrimary["scopes"]?.jsonArray?.map { it.jsonPrimitive.content }
        assertEquals(listOf("SHAPE_FILL"), scopes)

        val styles = bundle["styles"]?.jsonArray?.map { it.jsonObject }.orEmpty()
        assertEquals(3, styles.size)

        val textStyle = styles.find { it["path"]?.jsonPrimitive?.content == "text.body" }
        assertNotNull(textStyle)
        assertEquals("TEXT", textStyle["styleType"]?.jsonPrimitive?.content)
        assertEquals("font.sizeMd", textStyle["bindings"]?.jsonObject?.get("fontSize")?.jsonPrimitive?.content)

        val effectStyle = styles.find { it["path"]?.jsonPrimitive?.content == "elevation.card" }
        assertNotNull(effectStyle)
        assertEquals("EFFECT", effectStyle["styleType"]?.jsonPrimitive?.content)
        assertEquals("blur.md", effectStyle["bindings"]?.jsonObject?.get("0.blur")?.jsonPrimitive?.content)

        val paintStyle = styles.find { it["path"]?.jsonPrimitive?.content == "surface.hero" }
        assertNotNull(paintStyle)
        assertEquals("PAINT", paintStyle["styleType"]?.jsonPrimitive?.content)
        assertEquals(
            "ref.palette.brand",
            paintStyle["bindings"]?.jsonObject?.get("stop.0.color")?.jsonPrimitive?.content,
        )
        assertTrue(styles.all { it["hiddenFromPublishing"]?.jsonPrimitive?.boolean != true })
        assertFalse(vars.isEmpty())
    }
}
