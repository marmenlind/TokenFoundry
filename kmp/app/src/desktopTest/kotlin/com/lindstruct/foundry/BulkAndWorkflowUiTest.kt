package com.lindstruct.foundry

import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.pressKey
import com.lindstruct.foundry.engine.DomainEngine
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.createEngine
import com.lindstruct.foundry.model.Column
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.testing.MemoryPlatform
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Rule

@OptIn(ExperimentalTestApi::class)
class BulkAndWorkflowUiTest {
    @get:Rule
    val ui = androidx.compose.ui.test.junit4.createComposeRule()

    private class PasteTrackingPlatform : MemoryPlatform() {
        var gridClipboardActive: Boolean = false
        private var pasteHandler: ((String) -> Unit)? = null

        override fun bindPaste(handler: (String) -> Unit) {
            pasteHandler = handler
        }

        override fun gridClipboard(active: Boolean) {
            gridClipboardActive = active
        }

        fun dispatchPaste(text: String) {
            pasteHandler?.invoke(text)
        }
    }

    private val engine = DomainEngine(createEngine())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val platform = PasteTrackingPlatform()
    private val session = FoundrySession(engine, platform, scope)

    @AfterTest
    fun finish() {
        scope.cancel()
        engine.close()
    }

    private fun startWith(snapshot: Snapshot) {
        runBlocking { session.start() }
        session.repo.openSnapshot(snapshot)
        ui.setContent { FoundryApp(session) }
        ui.waitForIdle()
    }

    private fun fixtureSnapshot(): Snapshot = Snapshot(
        "BulkUiFixture",
        listOf(
            Source(
                "tokens.json",
                """
                {
                  "brand": {
                    "primary": {
                      "${'$'}type": "color",
                      "${'$'}value": { "colorSpace": "srgb", "components": [0.2, 0.4, 0.8] },
                      "${'$'}description": "Brand blue"
                    },
                    "accent": {
                      "${'$'}type": "color",
                      "${'$'}value": "{brand.primary}",
                      "${'$'}description": "Primary alias"
                    }
                  },
                  "space": {
                    "pad": { "${'$'}type": "dimension", "${'$'}value": { "value": 32, "unit": "px" } }
                  },
                  "other": {
                    "count": { "${'$'}type": "number", "${'$'}value": 4, "${'$'}deprecated": true }
                  }
                }
                """.trimIndent(),
            ),
        ),
    )

    @Test
    fun soloFocusEnablesTypeChangeWithIncompatibleReplacementAndApplies() {
        startWith(fixtureSnapshot())
        ui.runOnIdle { session.select("other.count") }
        ui.onNodeWithContentDescription("Change type").assertIsEnabled().performClick()
        ui.onNodeWithText("Change type", substring = false).assertExists()
        ui.onNodeWithText("Current type: number", substring = false).assertExists()

        ui.onNodeWithText("New type", substring = false).performClick()
        ui.onAllNodesWithText("color", substring = false).onLast().performClick()
        ui.onNodeWithText("1 token needs a replacement value.", substring = false).assertExists()

        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.runOnIdle {
            val details = session.inspectTokenDetails("other.count")!!
            assertEquals("color", details.node["${'$'}type"]!!.jsonPrimitive.content)
        }
    }

    @Test
    fun bulkDescriptionPrefixEditsMultipleCheckedTokens() {
        startWith(fixtureSnapshot())
        ui.runOnIdle {
            session.select("brand.primary", toggle = true)
            session.select("brand.accent", toggle = true)
        }
        ui.onNodeWithContentDescription("Change description").assertIsEnabled().performClick()
        ui.onNodeWithText("Description edit", substring = false).performClick()
        ui.onNodeWithText("Add prefix", substring = false).performClick()
        ui.onNodeWithTag("form-description").performTextReplacement("[sys] ")
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.onNodeWithTag("dialog-confirm").performClick()

        ui.runOnIdle {
            assertEquals(
                "[sys] Brand blue",
                session.inspectTokenDetails("brand.primary")!!.node["${'$'}description"]!!.jsonPrimitive.content,
            )
            assertEquals(
                "[sys] Primary alias",
                session.inspectTokenDetails("brand.accent")!!.node["${'$'}description"]!!.jsonPrimitive.content,
            )
        }
    }

    @Test
    fun transformMenuConvertsUnitsPxToRemAndAppliesMathScale() {
        startWith(fixtureSnapshot())
        ui.runOnIdle { session.select("space.pad") }

        ui.onNodeWithContentDescription("Transform").performClick()
        ui.onNodeWithText("Convert units\u2026", substring = false).performClick()
        ui.onNodeWithText("Transform selection", substring = false).assertExists()
        ui.onNodeWithTag("form-root-px").assertExists()
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.onNodeWithTag("dialog-confirm").performClick()

        ui.runOnIdle {
            val valObj = session.inspectTokenDetails("space.pad")!!.value.jsonObject
            assertEquals(2.0, valObj["value"]!!.jsonPrimitive.double)
            assertEquals("rem", valObj["unit"]!!.jsonPrimitive.content)
        }

        ui.onNodeWithContentDescription("Transform").performClick()
        ui.onNodeWithText("Math / scale\u2026", substring = false).performClick()
        ui.onNodeWithTag("form-math-operand").performTextReplacement("3")
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.onNodeWithTag("dialog-confirm").performClick()

        ui.runOnIdle {
            val valObj = session.inspectTokenDetails("space.pad")!!.value.jsonObject
            assertEquals(6.0, valObj["value"]!!.jsonPrimitive.double)
            assertEquals("rem", valObj["unit"]!!.jsonPrimitive.content)
        }
    }

    @Test
    fun deleteGroupTargetsGroupAndPreservesCheckedOtherTokens() {
        startWith(fixtureSnapshot())
        ui.runOnIdle {
            session.select("other.count", toggle = true)
            session.selectGroup("brand")
            session.showDialog(DialogState.DeleteSelection, mapOf("targetGroup" to "brand"))
        }
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.onNodeWithTag("dialog-confirm").performClick()

        ui.runOnIdle {
            assertNull(session.inspectTokenDetails("brand.primary"))
            assertNull(session.inspectTokenDetails("brand.accent"))
            assertNotNull(session.inspectTokenDetails("other.count"))
        }
    }

    @Test
    fun inGroupDuplicateCreatesSiblingTokenInSameGroup() {
        startWith(fixtureSnapshot())
        ui.runOnIdle { session.select("space.pad") }

        ui.onNodeWithText("Duplicate", substring = false).performClick()
        ui.onNodeWithTag("form-duplicate-name").performTextReplacement("padLarge")
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.onNodeWithTag("dialog-confirm").performClick()

        ui.runOnIdle {
            assertNotNull(session.inspectTokenDetails("space.pad"))
            assertNotNull(session.inspectTokenDetails("space.padLarge"))
        }
    }

    @Test
    fun quickFilterAndColumnSortingFilterAndOrderVisibleRows() {
        startWith(fixtureSnapshot())

        ui.onNodeWithTag("quick-filter").performClick()
        ui.onNodeWithText("Aliases", substring = false).performClick()
        ui.runOnIdle {
            assertEquals(listOf("brand.accent"), session.rows.map { it.path })
        }

        ui.onNodeWithTag("quick-filter").performClick()
        ui.onNodeWithText("Deprecated", substring = false).performClick()
        ui.runOnIdle {
            assertEquals(listOf("other.count"), session.rows.map { it.path })
        }

        ui.onNodeWithTag("quick-filter").performClick()
        ui.onNodeWithText("All", substring = false).performClick()

        ui.onNodeWithTag("sort-${Column.Name.name}").performClick()
        ui.runOnIdle {
            val asc = session.rows.map { it.path }
            assertEquals(asc.sorted(), asc)
        }
        ui.onNodeWithTag("sort-${Column.Name.name}").performClick()
        ui.runOnIdle {
            val desc = session.rows.map { it.path }
            assertEquals(desc.sortedDescending(), desc)
        }
    }

    @Test
    fun ctrlASelectsAcrossMoreThanOneHundredPaginatedRows() {
        val entries = (0 until 120).joinToString(",\n") { idx ->
            val key = idx.toString().padStart(3, '0')
            """"t$key": { "${'$'}type": "number", "${'$'}value": $idx }"""
        }
        startWith(Snapshot("LargeFixture", listOf(Source("tokens.json", "{\n$entries\n}"))))

        ui.onNodeWithTag("token-grid").performSemanticsAction(SemanticsActions.RequestFocus)
        ui.onNodeWithTag("token-grid").performKeyInput {
            keyDown(Key.CtrlLeft)
            pressKey(Key.A)
            keyUp(Key.CtrlLeft)
        }
        ui.runOnIdle {
            assertEquals(120, session.repo.project!!.grid.checked.size)
        }
    }

    @Test
    fun globalCtrlZUndoesLastEditOutsideGridFocus() {
        startWith(fixtureSnapshot())
        val initialSnapshot = session.repo.project!!.history.current

        ui.runOnIdle {
            session.reviews.prepare(
                "bulk",
                obj(
                    "paths" to listOf("other.count").j(),
                    "edit" to obj(
                        "kind" to "math".j(),
                        "op" to "multiply".j(),
                        "operand" to kotlinx.serialization.json.JsonPrimitive(5.0),
                    ),
                ),
            )
            session.reviews.acceptReview()
            assertEquals(20.0, session.inspectTokenDetails("other.count")!!.value.jsonPrimitive.double)
        }

        ui.onNodeWithTag("new-token").performSemanticsAction(SemanticsActions.RequestFocus)
        ui.onNodeWithTag("new-token").performKeyInput {
            keyDown(Key.CtrlLeft)
            pressKey(Key.Z)
            keyUp(Key.CtrlLeft)
        }
        ui.runOnIdle {
            assertEquals(initialSnapshot, session.repo.project!!.history.current)
        }
    }

    @Test
    fun colorAliasDisplaysReferenceTextAndTransformButtonShowsLabelAndDisabledState() {
        startWith(fixtureSnapshot())

        ui.onNodeWithTag("cell-brand.accent-Value").assertTextContains("{brand.primary}")
        ui.onNodeWithTag("cell-brand.accent-Resolved").assertTextContains("#3366CC", substring = true)
        ui.onNodeWithText("Transform", substring = false).assertExists().assertIsNotEnabled()

        ui.runOnIdle { session.select("space.pad") }
        ui.onNodeWithText("Transform", substring = false).assertIsEnabled()
    }

    @Test
    fun contextMenuOpensInlineDropdownWithDedupedCopyActionsInsteadOfModal() {
        startWith(fixtureSnapshot())

        ui.runOnIdle {
            session.selectForMenu("brand.accent", Column.Value)
            session.showDialog(DialogState.TokenContextMenu)
        }
        ui.onNodeWithText("Token actions", substring = false).assertDoesNotExist()
        ui.onAllNodesWithText("Edit token", substring = false).assertCountEquals(2)
        ui.onNodeWithText("Unlink alias", substring = false).assertExists()
        ui.onNodeWithText("Copy {brand.accent}", substring = false).assertExists()
        ui.onNodeWithText("Copy resolved value", substring = false).assertExists()
        ui.onNodeWithText("Copy value", substring = false).assertDoesNotExist()

        ui.runOnIdle {
            session.dismissDialog()
            session.selectForMenu("brand.primary", Column.Name)
            session.showDialog(DialogState.TokenContextMenu)
        }
        ui.onNodeWithText("Copy {brand.primary}", substring = false).assertExists()
        ui.onNodeWithText("Copy value", substring = false).assertExists()
        ui.onNodeWithText("Copy resolved value", substring = false).assertDoesNotExist()
    }

    @Test
    fun clipboardPasteDoesNotHijackSearchFocusAndWorksWhenGridFocused() {
        startWith(fixtureSnapshot())
        ui.runOnIdle { session.copy(paths = listOf("space.pad")) }
        val copied = platform.clipboard

        ui.onNodeWithTag("search").performSemanticsAction(SemanticsActions.RequestFocus)
        ui.waitForIdle()
        assertFalse(platform.gridClipboardActive)
        ui.runOnIdle { platform.dispatchPaste(copied) }
        assertNull(session.dialog)

        ui.onNodeWithTag("token-grid").performSemanticsAction(SemanticsActions.RequestFocus)
        ui.waitForIdle()
        assertTrue(platform.gridClipboardActive)
        ui.runOnIdle { platform.dispatchPaste(copied) }
        assertEquals(DialogState.PasteTokens, session.dialog)
    }
}
