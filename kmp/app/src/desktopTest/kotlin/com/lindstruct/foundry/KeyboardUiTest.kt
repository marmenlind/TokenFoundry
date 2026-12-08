package com.lindstruct.foundry

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.swipe
import com.lindstruct.foundry.engine.DomainEngine
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.createEngine
import com.lindstruct.foundry.model.Column
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.exampleSnapshot
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.testing.MemoryPlatform
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Rule

@OptIn(ExperimentalTestApi::class)
class KeyboardUiTest {
    @get:Rule
    val ui = createComposeRule()

    private val engine = DomainEngine(createEngine())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val session = FoundrySession(engine, MemoryPlatform(), scope)

    private fun start() {
        runBlocking { session.start() }
        session.repo.openSnapshot(
            Snapshot(
                "UI fixture",
                listOf(
                    Source(
                        "tokens.json",
                        """{"a":{"${'$'}type":"number","${'$'}value":1},"b":{"${'$'}type":"number","${'$'}value":2},"c":{"${'$'}type":"number","${'$'}value":3}}""",
                    ),
                ),
            ),
        )
        ui.setContent { FoundryApp(session) }
        ui.waitForIdle()
    }

    @AfterTest
    fun finish() {
        scope.cancel()
        engine.close()
    }

    @Test
    fun renderedGridNavigatesAndSelectsRangesWithRealKeyEvents() {
        start()
        ui.runOnIdle { session.select("a", Column.Value) }
        ui.onNodeWithTag("token-grid").performSemanticsAction(SemanticsActions.RequestFocus)
        ui.onNodeWithTag("token-grid").performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.DirectionDown)
            keyUp(Key.ShiftLeft)
        }
        ui.runOnIdle {
            assertEquals("b", session.repo.project!!.grid.path)
            assertEquals(setOf("a", "b"), session.repo.project!!.grid.checked)
        }
        ui.onNodeWithTag("token-grid").performKeyInput { pressKey(Key.Escape) }
        ui.runOnIdle {
            assertEquals("", session.repo.project!!.grid.path)
            assertTrue(session.repo.project!!.grid.checked.isEmpty())
        }
    }

    @Test
    fun invalidInlineCommitRetainsInputThenEscapeRestoresGridFocus() {
        start()
        ui.runOnIdle { session.select("a", Column.Value) }
        ui.onNodeWithTag("token-grid").performSemanticsAction(SemanticsActions.RequestFocus)
        ui.onNodeWithTag("token-grid").performKeyInput { pressKey(Key.F2) }
        ui.onNodeWithTag("inline-editor").performTextReplacement("invalid")
        ui.onNodeWithTag("inline-editor").performKeyInput { pressKey(Key.Enter) }
        ui.onNodeWithTag("inline-editor").assertIsFocused().assertTextContains("invalid")
        ui.runOnIdle { assertEquals("1", session.repo.view!!.rows.first { it.path == "a" }.input) }
        ui.onNodeWithTag("inline-editor").performKeyInput { pressKey(Key.Escape) }
        ui.onNodeWithTag("token-grid").assertIsFocused()
        ui.onNodeWithTag("token-grid").performKeyInput { pressKey(Key.DirectionDown) }
        ui.runOnIdle { assertEquals("b", session.repo.project!!.grid.path) }
    }

    @Test
    fun tabCommitMovesToNextEditableColumnAndUndoRestoresSource() {
        start()
        ui.runOnIdle {
            session.select("a", Column.Value)
            session.beginInline()
        }
        ui.onNodeWithTag("inline-editor").performTextReplacement("9")
        ui.onNodeWithTag("inline-editor").performKeyInput { pressKey(Key.Tab) }
        ui.runOnIdle {
            assertEquals(Column.Type, session.repo.project!!.grid.column)
            assertEquals("9", session.repo.view!!.rows.first { it.path == "a" }.input)
        }
        ui.onNodeWithTag("token-grid").performKeyInput {
            keyDown(Key.CtrlLeft)
            pressKey(Key.Z)
            keyUp(Key.CtrlLeft)
        }
        ui.runOnIdle { assertEquals("1", session.repo.view!!.rows.first { it.path == "a" }.input) }
    }

    @Test
    fun searchKeepsNativeTextEditingKeys() {
        start()
        ui.onNodeWithTag("search").performClick().performTextReplacement("c")
        ui.runOnIdle {
            assertEquals(listOf("c"), session.rows.map { it.path })
            assertTrue(session.repo.project!!.grid.checked.isEmpty())
        }
    }

    @Test
    fun dialogCancellationReturnsFocusToTheInvokingControl() {
        start()
        ui.onNodeWithTag("new-token").performSemanticsAction(SemanticsActions.RequestFocus)
        ui.onNodeWithTag("new-token").performKeyInput { pressKey(Key.Enter) }
        ui.onNodeWithTag("dialog-cancel").performClick()
        ui.onNodeWithTag("new-token").assertIsFocused()
    }

    @Test
    fun applyingAReviewReturnsKeyboardFocusBeforeTheNextSaveShortcut() {
        start()
        ui.runOnIdle {
            session.repo.updateProject { it.copy(destination = "fixture-folder") }
            session.repo.setField("edit:a", "path", "a")
            session.reviews.prepare("edit", obj("path" to "a".j(), "value" to "4".j()))
        }
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.onNodeWithTag("token-grid").assertIsFocused()
        ui.onNodeWithTag("token-grid").performKeyInput {
            keyDown(Key.CtrlLeft)
            pressKey(Key.S)
            keyUp(Key.CtrlLeft)
        }
        ui.runOnIdle {
            assertTrue(session.reviews.pending!!.save)
            assertEquals("4", session.repo.view!!.rows.first { it.path == "a" }.input)
        }
    }

    @Test
    fun gridIsOneTabStopEvenWhenRowActionMenusArePresent() {
        start()
        ui.onNodeWithTag("token-grid").performSemanticsAction(SemanticsActions.RequestFocus)
        ui.onNodeWithTag("token-grid").performKeyInput { pressKey(Key.Tab) }
        ui.onNodeWithTag("token-grid").assertIsNotFocused()
        ui.onRoot().performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.Tab)
            keyUp(Key.ShiftLeft)
        }
        ui.onNodeWithTag("token-grid").assertIsFocused()
    }

    @Test
    fun paneResizeAccumulatesPointerMovementAndSupportsKeyboardSizing() {
        start()
        val handle = ui.onNodeWithContentDescription("Resize groups pane")
        ui.runOnIdle { assertEquals(252f, session.repo.currentUiPrefs.groupPaneWidth) }
        handle.performTouchInput { swipe(center, center + Offset(80f, 0f), durationMillis = 400) }
        ui.runOnIdle { assertTrue(session.repo.currentUiPrefs.groupPaneWidth > 300f) }
        val before = session.repo.currentUiPrefs.groupPaneWidth
        handle.performSemanticsAction(SemanticsActions.RequestFocus)
        handle.performKeyInput { pressKey(Key.DirectionLeft) }
        ui.runOnIdle { assertEquals(before - 16f, session.repo.currentUiPrefs.groupPaneWidth) }
    }

    @Test
    fun altTipsAreVisibleAndOpenTheGroupActionsMenu() {
        start()
        ui.onRoot().performKeyInput { pressKey(Key.AltLeft) }
        ui.onNodeWithTag("key-tip-T").assertExists()
        ui.onNodeWithTag("key-tip-G").assertExists()
        ui.onRoot().performKeyInput { pressKey(Key.H) }
        ui.onNodeWithText("New group").assertExists()
    }

    @Test
    fun projectHomeExposesSignInWithoutAnApiError() {
        runBlocking { session.start() }
        ui.setContent { FoundryApp(session) }
        ui.waitForIdle()
        ui.onNodeWithText("Sign in", substring = false).assertExists()
    }

    @Test
    fun clickingACellSelectsItsRowAndEnablesBulkActionsWithoutChangingSources() {
        start()
        val before = session.repo.project!!.history.current
        ui.onNodeWithTag("cell-a-Name").performMouseInput { click() }
        ui.runOnIdle { assertEquals(setOf("a"), session.repo.project!!.grid.checked) }
        ui.onNodeWithContentDescription("Select all visible tokens").assert(
            SemanticsMatcher.expectValue(SemanticsProperties.ToggleableState, ToggleableState.Indeterminate),
        )
        ui.onNodeWithText("Move", substring = false).assertIsEnabled()
        ui.onNodeWithTag("cell-b-Name").performMouseInput { click() }
        ui.runOnIdle {
            assertEquals(setOf("b"), session.repo.project!!.grid.checked)
            assertEquals(before, session.repo.project!!.history.current)
        }
    }

    @Test
    fun pointerHandoffCommitsExactlyOnceAndMovesTheActiveCell() {
        start()
        ui.onNodeWithTag("cell-a-Name").performMouseInput { doubleClick() }
        ui.onNodeWithTag("inline-editor").performTextReplacement("renamed")
        ui.onNodeWithTag("cell-b-Value").performMouseInput { click() }
        ui.onNodeWithTag("inline-editor").assertDoesNotExist()
        ui.runOnIdle {
            assertEquals("b", session.repo.project!!.grid.path)
            assertEquals(Column.Value, session.repo.project!!.grid.column)
            assertTrue(session.repo.view!!.rows.any { it.path == "renamed" })
            assertFalse(session.repo.view!!.rows.any { it.path == "a" })
        }
        ui.onNodeWithContentDescription("Change value").assertIsSelected()
        ui.onNodeWithTag("token-grid").performKeyInput { pressKey(Key.DirectionDown) }
        ui.runOnIdle { assertEquals("c", session.repo.project!!.grid.path) }
        ui.onNodeWithTag("cell-c-Type").performMouseInput { click() }
        ui.onNodeWithContentDescription("Change type").assertIsSelected()
        ui.onNodeWithTag("table-footer-divider").assertExists()
        ui.runOnIdle {
            session.select("b", Column.Name)
            session.beginInline()
        }
        ui.onNodeWithTag("inline-editor").performTextReplacement("bee")
        ui.onNodeWithTag("cell-b-Value").performMouseInput { click() }
        ui.onNodeWithTag("inline-editor").assertDoesNotExist()
        ui.runOnIdle {
            assertEquals("bee", session.repo.project!!.grid.path)
            assertEquals(Column.Value, session.repo.project!!.grid.column)
            session.select("bee", Column.Name, check = true)
            session.beginInline()
        }
        ui.onNodeWithTag("inline-editor").performTextReplacement("bee-again")
        ui.onNodeWithTag("inline-editor").performKeyInput { pressKey(Key.Enter) }
        ui.runOnIdle { assertEquals(setOf("bee-again"), session.repo.project!!.grid.checked) }
    }

    @Test
    fun invalidPointerHandoffRetainsTheDraftAndEscapeWorksOnTheFirstPress() {
        start()
        ui.runOnIdle {
            session.select("a", Column.Value)
            session.beginInline()
        }
        ui.onNodeWithTag("inline-editor").performTextReplacement("invalid")
        ui.onNodeWithTag("cell-b-Name").performMouseInput { click() }
        ui.onNodeWithTag("inline-editor").assertIsFocused().assertTextContains("invalid")
        ui.runOnIdle { assertEquals("a", session.repo.project!!.grid.path) }
        ui.onNodeWithTag("inline-editor").performKeyInput { pressKey(Key.Escape) }
        ui.onNodeWithTag("inline-editor").assertDoesNotExist()
        ui.onNodeWithTag("token-grid").assertIsFocused()
    }

    @Test
    fun menuTipsTransferFocusActivateSubcommandsAndReturnToTheWorkspaceLayer() {
        start()
        ui.runOnIdle {
            session.select("a", Column.Value)
            session.beginInline()
        }
        ui.onNodeWithTag("inline-editor").performTextReplacement("6")
        ui.onRoot().performKeyInput { pressKey(Key.AltLeft) }
        ui.onRoot().performKeyInput { pressKey(Key.F) }
        ui.onNodeWithTag("inline-editor").assertDoesNotExist()
        ui.runOnIdle { assertEquals("6", session.repo.view!!.rows.first { it.path == "a" }.input) }
        ui.onNodeWithTag("key-tip-T").assertDoesNotExist()
        ui.onNodeWithText("New project", substring = true).assertIsFocused().performKeyInput { pressKey(Key.N) }
        ui.onNodeWithText("Create project").assertExists()
        ui.onNodeWithTag("dialog-cancel").performClick()
        ui.onNodeWithText("File", substring = false).performKeyInput {
            pressKey(Key.AltLeft)
            pressKey(Key.F)
        }
        ui.onNodeWithText("New project", substring = true).performKeyInput { pressKey(Key.DirectionDown) }
        ui.onNodeWithText("Open project", substring = true).assertIsFocused()
        ui.onNodeWithText("Open project", substring = true).performKeyInput { pressKey(Key.Escape) }
        ui.onNodeWithTag("key-tip-T").assertExists()
        ui.onNodeWithText("File", substring = false).performKeyInput { pressKey(Key.Escape) }
        ui.onNodeWithTag("key-tip-T").assertDoesNotExist()
        ui.onNodeWithText("File", substring = false).performKeyInput { pressKey(Key.AltLeft) }
        ui.onNodeWithTag("cell-a-Value").performMouseInput { click() }
        ui.onNodeWithTag("key-tip-T").assertDoesNotExist()
    }

    @Test
    fun nestedToolbarTipsActivateChangeTypeAndShowCurrentType() {
        start()
        ui.onNodeWithTag("cell-a-Value").performMouseInput { click() }
        ui.onRoot().performKeyInput {
            pressKey(Key.AltLeft)
            pressKey(Key.B)
        }
        ui.onNodeWithTag("key-tip-F").assertDoesNotExist()
        ui.onNodeWithTag("key-tip-R").assertExists()
        ui.onNodeWithTag("token-grid").performKeyInput { pressKey(Key.T) }
        ui.onNodeWithText("Current type: number").assertExists()
        ui.onNodeWithTag("dialog-confirm").assertIsNotEnabled()
    }

    @Test
    fun moveUsesHierarchicalGroupsAndKeepsNameAndSourceUntilReviewIsApplied() {
        start()
        ui.runOnIdle {
            session.repo.openSnapshot(
                Snapshot(
                    "Move fixture",
                    listOf(
                        Source(
                            "tokens.json",
                            """{"a":{"${'$'}type":"number","${'$'}value":1},"section":{"deep":{"b":{"${'$'}type":"number","${'$'}value":2}}},"use":{"${'$'}type":"number","${'$'}value":"{a}"}}""",
                        ),
                    ),
                ),
            )
            session.select("a", Column.Name, check = true)
        }
        val before = session.repo.project!!.history.current
        ui.onNodeWithText("Move", substring = false).performClick()
        ui.onNodeWithText("Move token").assertExists()
        ui.onNodeWithText("Token name").assertDoesNotExist()
        ui.onNodeWithText("Source file").assertDoesNotExist()
        ui.onNodeWithTag("dialog-confirm").assertIsNotEnabled()
        ui.onNodeWithContentDescription("Collapse section").performClick()
        ui.onNodeWithTag("move-group-section.deep").assertDoesNotExist()
        ui.onAllNodesWithContentDescription("Expand section").onLast().performClick()
        ui.onNodeWithTag("move-group-section.deep").performMouseInput { click() }
        ui.onNodeWithTag("move-destination").assertTextEquals("section.deep")
        ui.onNodeWithTag("dialog-confirm").assertIsEnabled().performClick()
        ui.runOnIdle {
            assertEquals(before, session.repo.project!!.history.current)
            assertNotNull(session.reviews.pending)
        }
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.runOnIdle {
            assertTrue(session.repo.view!!.rows.any { it.path == "section.deep.a" && it.file == "tokens.json" })
            assertEquals("{section.deep.a}", session.repo.view!!.rows.first { it.path == "use" }.input)
        }
    }

    @Test
    fun tabLeavesTheMenuAndTheGroupsPaneKeepsFocusOnItems() {
        start()
        ui.onRoot().performKeyInput {
            pressKey(Key.AltLeft)
            pressKey(Key.F)
        }
        ui.onNodeWithText("New project", substring = true).performKeyInput { pressKey(Key.Tab) }
        ui.onNodeWithText("Edit", substring = false).assertIsFocused()
        ui.onNodeWithTag("key-tip-T").assertDoesNotExist()
        ui.onNode(hasText("All tokens") and hasAnyAncestor(hasTestTag("group-tree"))).performMouseInput { click() }
        ui.onNodeWithTag("group-tree").performKeyInput { pressKey(Key.DirectionDown) }
        ui.onNodeWithTag("group-").assertIsFocused()
    }

    @Test
    fun dimensionInspectorDisplaysAllExpectedFields() {
        start()
        ui.runOnIdle {
            session.repo.openSnapshot(exampleSnapshot())
            session.select("space.small")
            session.showInspector()
        }
        ui.onNodeWithText("Token name", substring = false).assertExists()
        ui.onNodeWithText("Token type", substring = false).assertExists()
        ui.onNodeWithText("Unit", substring = false).assertExists()
        ui.onNodeWithText("Token description", substring = false).assertExists()
    }

    @Test
    fun escapeOutsideGridRestoresFocusToTokenGrid() {
        start()
        ui.onNodeWithTag("cell-a-Value").performMouseInput { click() }
        ui.onNodeWithTag("token-grid").assertIsFocused()

        ui.onNode(hasText("All tokens") and hasAnyAncestor(hasTestTag("group-tree"))).performMouseInput { click() }
        ui.onNodeWithTag("group-").assertIsFocused()
        ui.onNodeWithTag("group-").performKeyInput { pressKey(Key.Escape) }

        ui.onNodeWithTag("token-grid").assertIsFocused()
    }
}
