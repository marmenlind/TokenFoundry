package com.lindstruct.foundry

import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createComposeRule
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
import com.lindstruct.foundry.model.exampleSnapshot
import com.lindstruct.foundry.testing.MemoryPlatform
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Rule

@OptIn(ExperimentalTestApi::class)
class GroupNavigationUiTest {
    @get:Rule
    val ui = createComposeRule()

    private val engine = DomainEngine(createEngine())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val session = FoundrySession(engine, MemoryPlatform(), scope)

    @AfterTest
    fun finish() {
        scope.cancel()
        engine.close()
    }

    private fun start(inline: Boolean = false) {
        runBlocking { session.start() }
        session.repo.openSnapshot(
            Snapshot(
                "Groups",
                listOf(
                    Source(
                        "tokens.json",
                        """{"alpha":{"one":{"${'$'}type":"number","${'$'}value":1},"child":{"two":{"${'$'}type":"number","${'$'}value":2}}},"beta":{"three":{"${'$'}type":"number","${'$'}value":3}}}""",
                    ),
                ),
            ),
        )
        session.selectGroup("alpha")
        session.select("alpha.one", Column.Value, check = true)
        session.repo.updateProjectPrefs { it.copy(collapsedGroups = emptySet()) }
        session.repo.setField("inspector:alpha.one", "description", "Keep this unfinished input")
        if (inline) session.beginInline()
        ui.setContent { FoundryApp(session) }
    }

    private fun key(key: Key) = ui.onAllNodes(isFocused()).onLast().performKeyInput { pressKey(key) }

    private fun enterGroups() {
        ui.onNodeWithContentDescription("Group actions").performSemanticsAction(SemanticsActions.RequestFocus)
        key(Key.Tab)
        ui.onNodeWithTag("group-").assertIsFocused()
    }

    @Test
    fun arrowsFocusIndividualActionsAndNeverChangeTheWorkingView() {
        start()
        val before = session.repo.project!!.history.current
        val grid = session.repo.project!!.grid
        val forms = session.repo.project!!.forms
        val beta = ui.onNodeWithTag("group-beta")
        enterGroups()
        key(Key.DirectionDown)
        ui.onNodeWithTag("group-alpha").assertIsFocused()
        key(Key.DirectionRight)
        ui.onNodeWithTag("group-toggle-alpha").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithTag("group-alpha.child").assertIsFocused()
        key(Key.DirectionDown)
        beta.assertIsFocused().assertIsNotSelected()
        ui.runOnIdle {
            assertEquals("alpha", session.repo.project!!.group)
            assertEquals(grid, session.repo.project!!.grid)
            assertEquals(forms, session.repo.project!!.forms)
            assertEquals(before, session.repo.project!!.history.current)
        }
        key(Key.DirectionDown)
        ui.onNodeWithTag("group-").assertIsFocused()
        key(Key.DirectionLeft)
        beta.assertIsFocused()
        key(Key.Enter)
        ui.runOnIdle {
            assertEquals("beta", session.repo.project!!.group)
            assertEquals(forms, session.repo.project!!.forms)
            assertEquals(before, session.repo.project!!.history.current)
        }
    }

    @Test
    fun expandAndCollapseAreExplicitSecondaryActionsAndDoNotActivateTheGroup() {
        start()
        enterGroups()
        ui.onNodeWithTag("group-row-alpha").assert(hasClickAction().not())
        ui.onNodeWithTag("group-toggle-alpha").assert(hasAnyAncestor(hasTestTag("group-row-alpha")))
        key(Key.DirectionRight)
        key(Key.DirectionRight)
        ui.onNodeWithTag("group-toggle-alpha").assertIsFocused()
        key(Key.Spacebar)
        ui.onNodeWithTag("group-toggle-alpha").assertIsFocused()
        ui.onNodeWithTag("group-alpha.child").assertDoesNotExist()
        ui.runOnIdle { assertEquals("alpha", session.repo.project!!.group) }
        key(Key.DirectionRight)
        ui.onNodeWithTag("group-beta").assertIsFocused()
        key(Key.DirectionLeft)
        key(Key.Enter)
        ui.onNodeWithTag("group-alpha.child").assertExists()
        ui.onNodeWithTag("group-toggle-alpha").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithTag("group-alpha.child").assertIsFocused()
        ui.runOnIdle { assertEquals("alpha", session.repo.project!!.group) }
    }

    @Test
    fun invalidInlineInputSurvivesArrowBrowsingAndBlocksGroupActivation() {
        start(inline = true)
        ui.onNodeWithTag("inline-editor").performTextReplacement("invalid number")
        val before = session.repo.project!!.history.current
        enterGroups()
        repeat(4) { key(Key.DirectionDown) }
        ui.onNodeWithTag("group-beta").assertIsFocused()
        ui.runOnIdle {
            assertEquals("alpha", session.repo.project!!.group)
            assertNotNull(session.inline)
            assertEquals(before, session.repo.project!!.history.current)
        }
        key(Key.Spacebar)
        ui.onNodeWithTag("inline-editor").assertTextContains("invalid number")
        ui.runOnIdle {
            assertEquals("alpha", session.repo.project!!.group)
            assertNotNull(session.inline)
            assertEquals(before, session.repo.project!!.history.current)
        }
    }

    @Test
    fun moveDestinationRequiresActivationAfterArrowFocus() {
        start()
        ui.onNodeWithText("Move", substring = false).performClick()
        val before = session.repo.project!!.history.current
        val destination = session.repo.form("move")["destination"]
        ui.onNodeWithContentDescription("Close").performSemanticsAction(SemanticsActions.RequestFocus)
        key(Key.Tab)
        ui.onNodeWithTag("move-group-").assertIsFocused()
        repeat(3) { key(Key.DirectionDown) }
        ui.onNodeWithTag("move-group-alpha.child").assertIsFocused()
        ui.runOnIdle {
            assertEquals(destination, session.repo.form("move")["destination"])
            assertEquals(before, session.repo.project!!.history.current)
            assertNull(session.reviews.pending)
        }
        key(Key.Enter)
        ui.runOnIdle {
            assertEquals("alpha.child", session.repo.form("move")["destination"])
            assertEquals(before, session.repo.project!!.history.current)
            assertNull(session.reviews.pending)
        }
    }

    @Test
    fun referenceGroupArrowsPreserveSearchAndResultsUntilActivation() {
        runBlocking { session.start() }
        session.repo.openSnapshot(exampleSnapshot())
        session.select("opacity")
        session.showDialog(
            DialogState.ReferencePicker,
            mapOf("owner" to "inspector:opacity", "type" to "number", "source" to "opacity", "file" to "tokens.json"),
        )
        ui.setContent { FoundryApp(session) }
        val search = ui.onNode(hasText("Search tokens") and hasSetTextAction())
        search.performTextReplacement("space.small")
        search.performSemanticsAction(SemanticsActions.RequestFocus)
        key(Key.Tab)
        ui.onNodeWithTag("reference-group-").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithTag("reference-group-color").assertIsFocused()
        ui.onNodeWithTag("reference-token-space.small").assertExists()
        search.assertTextContains("space.small")
        key(Key.Enter)
        ui.onNodeWithTag("reference-token-space.small").assertDoesNotExist()
        ui.onNode(hasSetTextAction() and hasText("space.small")).assertDoesNotExist()
    }
}
