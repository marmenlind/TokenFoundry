package com.lindstruct.foundry.engine

import com.lindstruct.foundry.engine.runtime.ColorMath
import com.lindstruct.foundry.engine.runtime.convertColor
import com.lindstruct.foundry.engine.runtime.readInput
import com.lindstruct.foundry.engine.runtime.validateInputValue
import com.lindstruct.foundry.model.DomainFailure
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.wireJson
import com.lindstruct.foundry.testing.MemoryPlatform
import kotlin.math.abs
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class BulkAndWorkflowFixesTest {
    private val engine = DomainEngine(createEngine())

    @AfterTest
    fun close() {
        engine.close()
    }

    @Test
    fun bulkTypeSetsClearsReplacesAndUpdatesAliasConsumers() {
        val snap = Snapshot(
            "TypeTest",
            listOf(
                Source(
                    "tokens.json",
                    """
                    {
                      "space": {
                        "${'$'}type": "dimension",
                        "sm": { "${'$'}value": { "value": 8, "unit": "px" } },
                        "md": { "${'$'}type": "dimension", "${'$'}value": { "value": 16, "unit": "px" } }
                      },
                      "alias": {
                        "${'$'}type": "dimension",
                        "${'$'}value": "{space.md}"
                      },
                      "colorTarget": {
                        "${'$'}type": "number",
                        "${'$'}value": 42
                      }
                    }
                    """.trimIndent(),
                ),
            ),
        )

        val clearType = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("space.md").j(),
                "edit" to obj("kind" to "type".j(), "value" to "".j()),
            ),
        )
        assertTrue(clearType.validationErrors.isEmpty())
        val clearedSnap = clearType.view.snapshot!!
        val mdAfterClear = engine.inspectToken(clearedSnap, "space.md")!!
        assertFalse(mdAfterClear.node.containsKey("${'$'}type"))
        assertEquals("dimension", mdAfterClear.type)

        val consumerSnap = Snapshot(
            "ConsumerType",
            listOf(
                Source(
                    "tokens.json",
                    """
                    {
                      "base": { "${'$'}type": "number", "${'$'}value": 12 },
                      "ref": { "${'$'}type": "number", "${'$'}value": "{base}" }
                    }
                    """.trimIndent(),
                ),
            ),
        )
        val retype = engine.review(
            "bulk",
            consumerSnap,
            obj(
                "paths" to listOf("base").j(),
                "edit" to obj(
                    "kind" to "type".j(),
                    "value" to "dimension".j(),
                    "replacement" to obj("value" to JsonPrimitive(12), "unit" to "px".j()),
                    "updateConsumers" to true.j(),
                ),
            ),
        )
        assertTrue(retype.validationErrors.isEmpty())
        val afterSnap = retype.view.snapshot!!
        val baseAfter = engine.inspectToken(afterSnap, "base")!!
        val refAfter = engine.inspectToken(afterSnap, "ref")!!
        assertEquals("dimension", baseAfter.node["${'$'}type"]!!.jsonPrimitive.content)
        assertEquals("dimension", refAfter.node["${'$'}type"]!!.jsonPrimitive.content)
        assertEquals(12.0, refAfter.resolved.jsonObject["value"]!!.jsonPrimitive.double)
        assertEquals("px", refAfter.resolved.jsonObject["unit"]!!.jsonPrimitive.content)
    }

    @Test
    fun bulkDescriptionSupportsSetClearPrefixSuffixAndReplace() {
        val snap = Snapshot(
            "DescTest",
            listOf(
                Source(
                    "tokens.json",
                    """
                    {
                      "a": { "${'$'}type": "number", "${'$'}value": 1, "${'$'}description": "old note" },
                      "b": { "${'$'}type": "number", "${'$'}value": 2, "${'$'}description": "second old" }
                    }
                    """.trimIndent(),
                ),
            ),
        )

        val s1 = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("a", "b").j(),
                "edit" to obj("kind" to "description".j(), "mode" to "prefix".j(), "value" to "[v2] ".j()),
            ),
        ).view.snapshot!!
        assertEquals("[v2] old note", engine.inspectToken(s1, "a")!!.node["${'$'}description"]!!.jsonPrimitive.content)

        val s2 = engine.review(
            "bulk",
            s1,
            obj(
                "paths" to listOf("a").j(),
                "edit" to obj("kind" to "description".j(), "mode" to "suffix".j(), "value" to "!".j()),
            ),
        ).view.snapshot!!
        assertEquals("[v2] old note!", engine.inspectToken(s2, "a")!!.node["${'$'}description"]!!.jsonPrimitive.content)

        val s3 = engine.review(
            "bulk",
            s2,
            obj(
                "paths" to listOf("a", "b").j(),
                "edit" to obj(
                    "kind" to "description".j(),
                    "mode" to "replace".j(),
                    "find" to "old".j(),
                    "value" to "new".j(),
                ),
            ),
        ).view.snapshot!!
        assertEquals("[v2] new note!", engine.inspectToken(s3, "a")!!.node["${'$'}description"]!!.jsonPrimitive.content)

        val s4 = engine.review(
            "bulk",
            s3,
            obj(
                "paths" to listOf("a").j(),
                "edit" to obj("kind" to "description".j(), "mode" to "clear".j()),
            ),
        ).view.snapshot!!
        assertFalse(engine.inspectToken(s4, "a")!!.node.containsKey("${'$'}description"))
    }

    @Test
    fun bulkValueSupportsReplaceLinksAndColorSpaceConversion() {
        val snap = Snapshot(
            "ValueTest",
            listOf(
                Source(
                    "tokens.json",
                    """
                    {
                      "color": {
                        "primary": {
                          "${'$'}type": "color",
                          "${'$'}value": { "colorSpace": "srgb", "components": [0.2, 0.4, 0.8] }
                        },
                        "secondary": {
                          "${'$'}type": "color",
                          "${'$'}value": { "colorSpace": "srgb", "components": [0.9, 0.1, 0.1] }
                        },
                        "alias": {
                          "${'$'}type": "color",
                          "${'$'}value": "{color.primary}"
                        }
                      }
                    }
                    """.trimIndent(),
                ),
            ),
        )

        val after = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("color.primary", "color.alias").j(),
                "edit" to obj(
                    "kind" to "value".j(),
                    "pointer" to "/colorSpace".j(),
                    "value" to "oklch".j(),
                    "replaceLinks" to false.j(),
                ),
            ),
        ).view.snapshot!!
        val primary = engine.inspectToken(after, "color.primary")!!
        val alias = engine.inspectToken(after, "color.alias")!!
        assertEquals("oklch", primary.value.jsonObject["colorSpace"]!!.jsonPrimitive.content)
        assertEquals("{color.primary}", alias.value.jsonPrimitive.content)

        val overwriteAlias = engine.review(
            "bulk",
            after,
            obj(
                "paths" to listOf("color.alias").j(),
                "edit" to obj(
                    "kind" to "value".j(),
                    "value" to "{color.secondary}".j(),
                    "referenceFile" to "tokens.json".j(),
                    "replaceLinks" to true.j(),
                ),
            ),
        )
        assertTrue(overwriteAlias.validationErrors.isEmpty())
        assertEquals(
            "{color.secondary}",
            engine.inspectToken(overwriteAlias.view.snapshot!!, "color.alias")!!.value.jsonPrimitive.content,
        )
    }

    @Test
    fun bulkConvertUnitConvertsNumericValuesRelabelsAndHandlesCompositesAndMs() {
        val snap = Snapshot(
            "UnitTest",
            listOf(
                Source(
                    "tokens.json",
                    """
                    {
                      "spacePx": { "${'$'}type": "dimension", "${'$'}value": { "value": 32, "unit": "px" } },
                      "spaceAlias": { "${'$'}type": "dimension", "${'$'}value": "{spacePx}" },
                      "anim": { "${'$'}type": "duration", "${'$'}value": { "value": 250, "unit": "ms" } },
                      "heading": {
                        "${'$'}type": "typography",
                        "${'$'}value": {
                          "fontFamily": "Inter",
                          "fontSize": { "value": 16, "unit": "px" },
                          "fontWeight": 600,
                          "letterSpacing": { "value": 0, "unit": "px" },
                          "lineHeight": 1.4
                        }
                      }
                    }
                    """.trimIndent(),
                ),
            ),
        )

        val remSnap = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("spacePx", "spaceAlias", "heading").j(),
                "edit" to obj(
                    "kind" to "convertUnit".j(),
                    "targetUnit" to "rem".j(),
                    "convertValue" to true.j(),
                    "rootPx" to JsonPrimitive(16.0),
                    "includeNested" to true.j(),
                    "replaceLinks" to false.j(),
                ),
            ),
        ).view.snapshot!!
        val pxAfter = engine.inspectToken(remSnap, "spacePx")!!
        assertEquals(2.0, pxAfter.value.jsonObject["value"]!!.jsonPrimitive.double)
        assertEquals("rem", pxAfter.value.jsonObject["unit"]!!.jsonPrimitive.content)
        assertEquals("{spacePx}", engine.inspectToken(remSnap, "spaceAlias")!!.value.jsonPrimitive.content)
        val headingFontSize = engine.inspectToken(remSnap, "heading")!!.value.jsonObject["fontSize"]!!.jsonObject
        assertEquals(1.0, headingFontSize["value"]!!.jsonPrimitive.double)
        assertEquals("rem", headingFontSize["unit"]!!.jsonPrimitive.content)

        val secSnap = engine.review(
            "bulk",
            remSnap,
            obj(
                "paths" to listOf("anim").j(),
                "edit" to obj("kind" to "convertUnit".j(), "targetUnit" to "s".j(), "convertValue" to true.j()),
            ),
        ).view.snapshot!!
        val secVal = engine.inspectToken(secSnap, "anim")!!.value.jsonObject
        assertEquals(0.25, secVal["value"]!!.jsonPrimitive.double)
        assertEquals("s", secVal["unit"]!!.jsonPrimitive.content)

        val relabelSnap = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("spacePx", "spaceAlias").j(),
                "edit" to obj(
                    "kind" to "convertUnit".j(),
                    "targetUnit" to "rem".j(),
                    "convertValue" to false.j(),
                    "replaceLinks" to true.j(),
                ),
            ),
        ).view.snapshot!!
        val pxRelabel = engine.inspectToken(relabelSnap, "spacePx")!!.value.jsonObject
        assertEquals(32.0, pxRelabel["value"]!!.jsonPrimitive.double)
        val aliasRelabel = engine.inspectToken(relabelSnap, "spaceAlias")!!.value.jsonObject
        assertEquals("rem", aliasRelabel["unit"]!!.jsonPrimitive.content)
    }

    @Test
    fun bulkMathTransformScalesClampsAndRejectsDivideByZero() {
        val snap = Snapshot(
            "MathTest",
            listOf(
                Source(
                    "tokens.json",
                    """
                    {
                      "pad": { "${'$'}type": "dimension", "${'$'}value": { "value": 10, "unit": "px" } },
                      "ratio": { "${'$'}type": "number", "${'$'}value": 1.5 }
                    }
                    """.trimIndent(),
                ),
            ),
        )

        val after = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("pad", "ratio").j(),
                "edit" to obj(
                    "kind" to "math".j(),
                    "op" to "multiply".j(),
                    "operand" to JsonPrimitive(2.0),
                    "min" to JsonPrimitive(5.0),
                    "max" to JsonPrimitive(18.0),
                ),
            ),
        ).view.snapshot!!
        assertEquals(18.0, engine.inspectToken(after, "pad")!!.value.jsonObject["value"]!!.jsonPrimitive.double)
        assertEquals(5.0, engine.inspectToken(after, "ratio")!!.value.jsonPrimitive.double)

        assertFailsWith<DomainFailure> {
            engine.review(
                "bulk",
                snap,
                obj(
                    "paths" to listOf("pad").j(),
                    "edit" to obj("kind" to "math".j(), "op" to "divide".j(), "operand" to JsonPrimitive(0.0)),
                ),
            )
        }
    }

    @Test
    fun bulkColorTransformHandlesSpaceOklchAlphaAndHexFallback() {
        val snap = Snapshot(
            "ColorBulkTest",
            listOf(
                Source(
                    "tokens.json",
                    """
                    {
                      "brand": {
                        "${'$'}type": "color",
                        "${'$'}value": { "colorSpace": "srgb", "components": [0.2, 0.4, 0.8], "hex": "#3366cc" }
                      }
                    }
                    """.trimIndent(),
                ),
            ),
        )

        val s1 = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("brand").j(),
                "edit" to obj(
                    "kind" to "color".j(),
                    "mode" to "convertSpace".j(),
                    "targetSpace" to "oklch".j(),
                    "alphaMode" to "set".j(),
                    "alpha" to JsonPrimitive(0.5),
                    "hexMode" to "remove".j(),
                ),
            ),
        ).view.snapshot!!
        val v1 = engine.inspectToken(s1, "brand")!!.value.jsonObject
        assertEquals("oklch", v1["colorSpace"]!!.jsonPrimitive.content)
        assertEquals(0.5, v1["alpha"]!!.jsonPrimitive.double)
        assertFalse(v1.containsKey("hex"))

        val s2 = engine.review(
            "bulk",
            s1,
            obj(
                "paths" to listOf("brand").j(),
                "edit" to obj("kind" to "color".j(), "mode" to "hex".j(), "hexMode" to "generate".j()),
            ),
        ).view.snapshot!!
        val v2 = engine.inspectToken(s2, "brand")!!.value.jsonObject
        assertTrue(v2["hex"]!!.jsonPrimitive.content.startsWith("#"))

        val sAdjusted = engine.review(
            "bulk",
            s2,
            obj(
                "paths" to listOf("brand").j(),
                "edit" to obj(
                    "kind" to "color".j(),
                    "mode" to "adjust".j(),
                    "lightnessDelta" to JsonPrimitive(0.05),
                ),
            ),
        ).view.snapshot!!
        assertEquals(
            "oklch",
            engine.inspectToken(sAdjusted, "brand")!!.value.jsonObject["colorSpace"]!!.jsonPrimitive.content,
        )

        val sRgbSnap = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("brand").j(),
                "edit" to obj(
                    "kind" to "color".j(),
                    "mode" to "adjust".j(),
                    "lightnessDelta" to JsonPrimitive(0.05),
                ),
            ),
        ).view.snapshot!!
        assertEquals(
            "srgb",
            engine.inspectToken(sRgbSnap, "brand")!!.value.jsonObject["colorSpace"]!!.jsonPrimitive.content,
        )
    }

    @Test
    fun bulkUnlinkRetargetMetadataAndCaseRenameWork() {
        val snap = Snapshot(
            "AliasMetaTest",
            listOf(
                Source(
                    "tokens.json",
                    """
                    {
                      "legacy": {
                        "accentColor": {
                          "${'$'}type": "color",
                          "${'$'}value": { "colorSpace": "srgb", "components": [1, 0, 0] }
                        }
                      },
                      "semantic": {
                        "border": {
                          "${'$'}type": "border",
                          "${'$'}value": {
                            "color": "{legacy.accentColor}",
                            "width": { "value": 2, "unit": "px" },
                            "style": "solid"
                          }
                        },
                        "fg": { "${'$'}type": "color", "${'$'}value": "{legacy.accentColor}" }
                      }
                    }
                    """.trimIndent(),
                ),
            ),
        )

        val sRetarget = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("semantic.fg", "semantic.border").j(),
                "edit" to obj(
                    "kind" to "retargetAliases".j(),
                    "find" to "^legacy\\.".j(),
                    "replace" to "core.".j(),
                    "regex" to true.j(),
                ),
            ),
        ).view.snapshot!!
        assertEquals("{core.accentColor}", engine.inspectToken(sRetarget, "semantic.fg")!!.value.jsonPrimitive.content)
        val borderColor = engine.inspectToken(sRetarget, "semantic.border")!!.value.jsonObject["color"]!!
        assertEquals("{core.accentColor}", borderColor.jsonPrimitive.content)

        val sUnlink = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("semantic.fg", "semantic.border").j(),
                "edit" to obj("kind" to "unlinkAliases".j(), "includeSubfields" to true.j()),
            ),
        ).view.snapshot!!
        val unlinkedFg = engine.inspectToken(sUnlink, "semantic.fg")!!.value.jsonObject
        assertEquals("srgb", unlinkedFg["colorSpace"]!!.jsonPrimitive.content)
        val borderColorObj = engine.inspectToken(sUnlink, "semantic.border")!!.value.jsonObject["color"]!!.jsonObject
        assertEquals("srgb", borderColorObj["colorSpace"]!!.jsonPrimitive.content)

        val sMeta = engine.review(
            "bulk",
            snap,
            obj(
                "paths" to listOf("semantic.fg").j(),
                "edit" to obj(
                    "kind" to "metadata".j(),
                    "deprecatedMode" to "reason".j(),
                    "deprecatedReason" to "Use semantic.text".j(),
                    "extensionNamespace" to "com.figma".j(),
                    "extensionMode" to "set".j(),
                    "extensionValue" to obj("hiddenFromPublishing" to true.j()),
                ),
            ),
        ).view.snapshot!!
        val metaNode = engine.inspectToken(sMeta, "semantic.fg")!!.node
        assertEquals("Use semantic.text", metaNode["${'$'}deprecated"]!!.jsonPrimitive.content)
        val figmaExt = metaNode["${'$'}extensions"]!!.jsonObject["com.figma"]!!.jsonObject
        assertEquals(true, figmaExt["hiddenFromPublishing"]!!.jsonPrimitive.content.toBoolean())

        val afterRename = engine.review(
            "bulkRename",
            snap,
            obj(
                "paths" to listOf("legacy.accentColor").j(),
                "mode" to "case".j(),
                "caseStyle" to "kebab".j(),
            ),
        ).view.snapshot!!
        assertNotNull(engine.inspectToken(afterRename, "legacy.accent-color"))
        assertNull(engine.inspectToken(afterRename, "legacy.accentColor"))
    }

    @Test
    fun resolverModifierAndSetAndSourceDeletePlusOverridesAndOverrideInContextWork() {
        val snap = Snapshot(
            "ResolverTest",
            listOf(
                Source(
                    "tokens/base.json",
                    """
                    {
                      "color": {
                        "bg": { "${'$'}type": "color", "${'$'}value": { "colorSpace": "srgb", "components": [1, 1, 1] } },
                        "fg": { "${'$'}type": "color", "${'$'}value": { "colorSpace": "srgb", "components": [0, 0, 0] } }
                      }
                    }
                    """.trimIndent(),
                ),
                Source(
                    "tokens/dark.json",
                    """
                    {
                      "color": {
                        "bg": {
                          "${'$'}type": "color",
                          "${'$'}value": { "colorSpace": "srgb", "components": [0.1, 0.1, 0.1] }
                        }
                      }
                    }
                    """.trimIndent(),
                ),
                Source(
                    "tokens/extra.json",
                    """{ "extraNum": { "${'$'}type": "number", "${'$'}value": 1 } }""",
                ),
                Source(
                    "tokens.resolver.json",
                    """
                    {
                      "version": "2025.10",
                      "sets": {
                        "base": { "sources": [{ "${'$'}ref": "tokens/base.json" }] },
                        "extra": { "sources": [{ "${'$'}ref": "tokens/extra.json" }] }
                      },
                      "modifiers": {
                        "theme": {
                          "default": "light",
                          "contexts": {
                            "light": [{ "${'$'}ref": "tokens/base.json" }],
                            "dark": [{ "${'$'}ref": "tokens/dark.json" }]
                          }
                        }
                      },
                      "resolutionOrder": [
                        { "${'$'}ref": "#/sets/base" },
                        { "${'$'}ref": "#/sets/extra" },
                        { "${'$'}ref": "#/modifiers/theme" }
                      ]
                    }
                    """.trimIndent(),
                ),
            ),
        )

        val darkInspect = engine.inspect(snap, "tokens.resolver.json", mapOf("theme" to "dark"))
        assertTrue(darkInspect.rows.first { it.path == "color.bg" }.overrides)
        assertFalse(darkInspect.rows.first { it.path == "color.fg" }.overrides)

        val overrideReview = engine.review(
            "overrideInContext",
            snap,
            obj("path" to "color.fg".j(), "file" to "tokens/dark.json".j()),
            resolver = "tokens.resolver.json",
            contexts = mapOf("theme" to "dark"),
            layer = "modifier:theme:dark",
        )
        assertTrue(overrideReview.validationErrors.isEmpty())
        val withOverride = overrideReview.view.snapshot!!
        assertTrue(
            engine.inspect(withOverride, "tokens.resolver.json", mapOf("theme" to "dark"))
                .rows.first { it.path == "color.fg" }.overrides,
        )

        val removed = engine.review(
            "removeOverride",
            withOverride,
            obj("path" to "color.fg".j()),
            resolver = "tokens.resolver.json",
            contexts = mapOf("theme" to "dark"),
            layer = "modifier:theme:dark",
        ).view.snapshot!!
        assertFalse(
            engine.inspect(removed, "tokens.resolver.json", mapOf("theme" to "dark"))
                .rows.first { it.path == "color.fg" }.overrides,
        )

        val delSet = engine.review(
            "setPath",
            snap,
            obj("resolver" to "tokens.resolver.json".j(), "from" to "extra".j(), "to" to JsonNull),
        ).view.snapshot!!
        val delSetDoc = wireJson.parseToJsonElement(
            delSet.files.first { it.path == "tokens.resolver.json" }.text,
        ).jsonObject
        assertFalse(delSetDoc["sets"]!!.jsonObject.containsKey("extra"))
        val delOrderRefs = delSetDoc["resolutionOrder"]!!.jsonArray.mapNotNull {
            it.jsonObject["${'$'}ref"]?.jsonPrimitive?.content
        }
        assertFalse("#/sets/extra" in delOrderRefs)

        val renMod = engine.review(
            "modifierPath",
            snap,
            obj("resolver" to "tokens.resolver.json".j(), "from" to "theme".j(), "to" to "appearance".j()),
        ).view.snapshot!!
        val afterRenMod = wireJson.parseToJsonElement(
            renMod.files.first { it.path == "tokens.resolver.json" }.text,
        ).jsonObject["modifiers"]!!.jsonObject
        assertTrue(afterRenMod.containsKey("appearance"))
        assertFalse(afterRenMod.containsKey("theme"))

        val delMod = engine.review(
            "modifierPath",
            snap,
            obj("resolver" to "tokens.resolver.json".j(), "from" to "theme".j(), "to" to JsonNull),
        ).view.snapshot!!
        val afterDelMod = wireJson.parseToJsonElement(
            delMod.files.first { it.path == "tokens.resolver.json" }.text,
        ).jsonObject["modifiers"]!!.jsonObject
        assertFalse(afterDelMod.containsKey("theme"))

        val delSource = engine.review(
            "sourcePath",
            snap,
            obj("from" to "tokens/extra.json".j(), "to" to JsonNull),
        ).view.snapshot!!
        assertTrue(delSource.files.none { it.path == "tokens/extra.json" })
    }

    @Test
    fun editDescriptionClearCombineRenameMetadataExtendsAndColorInputValidation() {
        val snap = Snapshot(
            "EditMetaColorTest",
            listOf(
                Source(
                    "tokens.json",
                    """
                    {
                      "baseGroup": {
                        "${'$'}type": "number",
                        "x": { "${'$'}value": 1 }
                      },
                      "sub": {
                        "${'$'}extends": "{baseGroup}",
                        "item": { "${'$'}value": 4, "${'$'}description": "drop me" }
                      }
                    }
                    """.trimIndent(),
                ),
            ),
        )

        val afterEdit = engine.review(
            "edit",
            snap,
            obj(
                "path" to "sub.item".j(),
                "to" to "sub.renamedItem".j(),
                "value" to "9".j(),
                "description" to "".j(),
            ),
        ).view.snapshot!!
        val renamedNode = engine.inspectToken(afterEdit, "sub.renamedItem")!!
        assertEquals(9, renamedNode.value.jsonPrimitive.content.toInt())
        assertFalse(renamedNode.node.containsKey("${'$'}description"))

        val metaGroup = engine.review(
            "metadataFields",
            afterEdit,
            obj(
                "file" to "tokens.json".j(),
                "path" to "sub".j(),
                "fields" to obj("${'$'}description" to "Extended".j()),
            ),
        ).view.snapshot!!
        val subTree = wireJson.parseToJsonElement(
            metaGroup.files.first { it.path == "tokens.json" }.text,
        ).jsonObject["sub"]!!.jsonObject
        assertEquals("{baseGroup}", subTree["${'$'}extends"]!!.jsonPrimitive.content)
        assertEquals("Extended", subTree["${'$'}description"]!!.jsonPrimitive.content)

        val white = obj(
            "colorSpace" to "srgb".j(),
            "components" to JsonArray(listOf(JsonPrimitive(1.0), JsonPrimitive(1.0), JsonPrimitive(1.0))),
        )
        val xyzWhite = convertColor(white, "xyz-d65")!!
        val zValue = xyzWhite.components[2].jsonPrimitive.double
        assertTrue(abs(zValue - 1.08883) < 0.002, "Expected Z~1.08883, got $zValue")

        val hexAlpha = readInput("#11223380", "color").jsonObject
        assertEquals("srgb", hexAlpha["colorSpace"]!!.jsonPrimitive.content)
        assertTrue(abs(hexAlpha["alpha"]!!.jsonPrimitive.double - (128.0 / 255.0)) < 0.01)

        val oklchCss = ColorMath.parseCssOrHexColor("oklch(0.65 0.2 250 / 50%)")
        assertNotNull(oklchCss)
        assertEquals("oklch", oklchCss["colorSpace"]!!.jsonPrimitive.content)
        assertEquals(0.5, oklchCss["alpha"]!!.jsonPrimitive.double)

        assertFailsWith<IllegalArgumentException> {
            validateInputValue("gradient", JsonArray(emptyList()))
        }
        assertFailsWith<IllegalArgumentException> {
            validateInputValue("shadow", JsonArray(emptyList()))
        }
        assertFailsWith<IllegalArgumentException> {
            validateInputValue("strokeStyle", obj("dashArray" to JsonArray(emptyList()), "lineCap" to "round".j()))
        }
    }

    @Test
    fun applyReviewPrunesDeletedAndRemapsRenamedSelectionInSession() = runBlocking {
        val localEngine = DomainEngine(createEngine())
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val session = FoundrySession(localEngine, MemoryPlatform(), scope)
            session.start()
            session.repo.openSnapshot(
                Snapshot(
                    "SelTest",
                    listOf(
                        Source(
                            "tokens.json",
                            """
                            {
                              "oldName": { "${'$'}type": "number", "${'$'}value": 1 },
                              "dropMe": { "${'$'}type": "number", "${'$'}value": 2 }
                            }
                            """.trimIndent(),
                        ),
                    ),
                ),
            )
            session.select("oldName", toggle = true)
            session.select("dropMe", toggle = true)
            assertEquals(setOf("oldName", "dropMe"), session.repo.project!!.grid.checked)

            session.reviews.prepare(
                "move",
                obj(
                    "moves" to JsonArray(
                        listOf(obj("path" to "oldName".j(), "to" to "newName".j(), "file" to "tokens.json".j())),
                    ),
                ),
            )
            assertNotNull(session.reviews.pending, session.repo.message)
            session.reviews.acceptReview()
            assertTrue("newName" in session.repo.project!!.grid.checked)
            assertFalse("oldName" in session.repo.project!!.grid.checked)

            session.reviews.prepare(
                "delete",
                obj("paths" to listOf("dropMe").j()),
            )
            assertNotNull(session.reviews.pending, session.repo.message)
            session.reviews.acceptReview()
            assertEquals(setOf("newName"), session.repo.project!!.grid.checked)
        } finally {
            scope.cancel()
            localEngine.close()
        }
    }
}
