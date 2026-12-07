package com.lindstruct.foundry

import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.pressKey
import com.lindstruct.foundry.engine.DomainEngine
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.createEngine
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.exampleSnapshot
import com.lindstruct.foundry.model.wireJson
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
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Rule

@OptIn(ExperimentalTestApi::class)
class InspectorUiTest {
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

    private fun inspectorReviewButton() =
        ui.onNode(hasText("Review changes") and hasAnyAncestor(hasTestTag("token-inspector")))

    private fun start() {
        runBlocking { session.start() }
        session.repo.openSnapshot(exampleSnapshot())
        session.select("color.primary")
        ui.setContent { FoundryApp(session) }
        ui.waitForIdle()
    }

    @Test
    fun nativeColorSheetUsesTwoFormatChoicesAndASeparateLinkActionWithoutChangingTheValue() {
        start()
        ui.onNodeWithText("Edit token", substring = false).performClick()
        ui.onNodeWithContentDescription("Close inspector").assertIsFocused()
        ui.onNodeWithText("Red", substring = false).assertExists()
        ui.onNodeWithText("Green", substring = false).assertExists()
        ui.onNodeWithText("Blue", substring = false).assertExists()
        inspectorReviewButton().assertIsNotEnabled()
        val before = session.repo.project!!.history.current
        ui.onNodeWithTag("value-format-toggle").performClick()
        ui.onNodeWithTag("token-value").assertExists()
        inspectorReviewButton().assertIsNotEnabled()
        ui.runOnIdle {
            assertEquals(before, session.repo.project!!.history.current)
            val details = session.inspectTokenDetails("color.primary")!!
            assertEquals(JsonPrimitive(.255), details.value.jsonObject.getValue("components").jsonArray[0])
        }
        ui.onNodeWithTag("value-format-toggle").performClick()
        ui.onNodeWithText("Link token", substring = false).performClick()
        ui.onNodeWithTag("dialog-cancel").performClick()
        ui.onNodeWithContentDescription("Close inspector").performClick()
        ui.onNodeWithText("Edit token", substring = false).assertIsFocused()
    }

    @Test
    fun jsonModeRoundTripsAliasWithoutLeakingQuotes() {
        start()
        ui.runOnIdle {
            session.select("color.accent")
            session.showInspector()
        }
        ui.onNodeWithTag("value-format-toggle").performClick()
        ui.runOnIdle {
            assertEquals(""""{color.primary}"""", session.repo.form("inspector:color.accent")["value"])
        }
        ui.onNodeWithTag("value-format-toggle").performClick()
        ui.runOnIdle {
            assertEquals("{color.primary}", session.repo.form("inspector:color.accent")["value"])
        }
        inspectorReviewButton().assertIsNotEnabled()
    }

    @Test
    fun opacityIsOptionalAndColorSpaceConversionCanBeUndoneBeforeApplying() {
        start()
        ui.onNodeWithText("Edit token", substring = false).performClick()
        ui.onNodeWithContentDescription("Include opacity").performScrollTo().assertIsOff().performClick()
        ui.runOnIdle {
            val parsed = wireJson.parseToJsonElement(session.repo.form("inspector:color.primary").getValue("value"))
            assertTrue(parsed.jsonObject.containsKey("alpha"))
        }
        ui.onNodeWithContentDescription("Include opacity").performClick()
        inspectorReviewButton().assertIsNotEnabled()
        ui.onNodeWithText("sRGB", substring = false).performScrollTo().performClick()
        ui.onNodeWithText("HSL", substring = false).performClick()
        ui.onNodeWithText("Undo color-space conversion", substring = false).performScrollTo().performClick()
        ui.runOnIdle {
            val raw = session.repo.form("inspector:color.primary").getValue("value")
            val value = wireJson.parseToJsonElement(raw).jsonObject
            assertFalse(value.containsKey("alpha"))
            assertEquals(JsonPrimitive(.255), value.getValue("components").jsonArray[0])
        }
        inspectorReviewButton().assertIsNotEnabled()
    }

    @Test
    fun selectAllIsBeforeTheRovingBodyAndTogglesAllVisibleTokens() {
        start()
        ui.runOnIdle { session.select("color.primary", check = true) }
        val all = ui.onNodeWithContentDescription("Select all visible tokens")
        ui.onNodeWithTag("token-grid").performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.Tab)
            keyUp(Key.ShiftLeft)
        }
        all.assertIsFocused()
        all.performKeyInput { pressKey(Key.Spacebar) }
        ui.runOnIdle { assertEquals(session.rows.map { it.path }.toSet(), session.repo.project!!.grid.checked) }
        all.performKeyInput {
            pressKey(Key.Spacebar)
            pressKey(Key.Tab)
        }
        ui.onNodeWithTag("token-grid").assertIsFocused()
        ui.runOnIdle { assertTrue(session.repo.project!!.grid.checked.isEmpty()) }
    }

    @Test
    fun relationshipsUseOnePatternAndJumpWithoutEditingTheProject() {
        start()
        ui.runOnIdle {
            session.select("color.accent")
            session.showInspector()
        }
        val before = session.repo.project!!.history.current
        ui.onNodeWithTag("relationships-references").performScrollTo().assertExists()
        ui.onNodeWithTag("relationships-direct-consumers").performScrollTo().assertExists()
        ui.onNodeWithTag("relationships-downstream-consumers").performScrollTo().assertExists()
        ui.onNodeWithTag("relationship-color.primary").performScrollTo().performClick()
        ui.runOnIdle {
            assertEquals("color.primary", session.repo.project!!.grid.path)
            assertEquals(before, session.repo.project!!.history.current)
        }
        inspectorReviewButton().assertIsNotEnabled()
    }

    @Test
    fun tokenMetadataOnlyEditsDeprecationAndExtensionsAndPreservesInspectorFields() {
        start()
        ui.runOnIdle {
            session.repo.openSnapshot(
                Snapshot(
                    "Metadata fixture",
                    listOf(
                        Source(
                            "tokens.json",
                            """{"amount":{"${'$'}type":"number","${'$'}value":8,"${'$'}description":"Keep this","${'$'}deprecated":false,"${'$'}extensions":{"vendor":{"keep":true}}}}""",
                        ),
                    ),
                ),
            )
            session.select("amount")
            session.showInspector()
        }
        val before = session.repo.project!!.history.current
        ui.onNodeWithText("Edit token metadata").performScrollTo().performClick()
        ui.onNodeWithText("Token metadata", substring = false).assertExists()
        for (label in listOf("Description", "Type", "Source file", "Extends group")) {
            ui.onNode(hasText(label) and hasAnyAncestor(hasTestTag("dialog"))).assertDoesNotExist()
        }
        ui.onNodeWithTag("metadata-extensions").performTextReplacement("""{"vendor":{"keep":true,"added":true}}""")
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.runOnIdle {
            assertEquals(before, session.repo.project!!.history.current)
            assertNotNull(session.reviews.pending)
        }
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.runOnIdle {
            val node = session.selectedDetails!!.node
            assertEquals(JsonPrimitive(8), node["${'$'}value"])
            assertEquals(JsonPrimitive("Keep this"), node["${'$'}description"])
            assertEquals(JsonPrimitive("number"), node["${'$'}type"])
            assertEquals(JsonPrimitive(false), node["${'$'}deprecated"])
            assertEquals(JsonPrimitive(true), node["${'$'}extensions"]!!.jsonObject["vendor"]!!.jsonObject["added"])
        }
    }

    @Test
    fun enterAValueOpensAModalAndCancellationKeepsTheAlias() {
        start()
        ui.runOnIdle {
            session.select("color.accent")
            session.showInspector()
        }
        val before = session.repo.project!!.history.current
        ui.onNodeWithText("Enter a value").performScrollTo().performClick()
        ui.onNodeWithTag("literal-value").assertIsFocused().performTextReplacement("#336699")
        ui.runOnIdle {
            assertEquals(before, session.repo.project!!.history.current)
            assertNull(session.repo.form("inspector:color.accent")["value"])
        }
        ui.onNodeWithTag("dialog-cancel").performClick()
        ui.onNodeWithText("Enter a value").assertIsFocused().performClick()
        ui.onNodeWithTag("literal-value").performTextReplacement("#336699")
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.runOnIdle {
            assertEquals(before, session.repo.project!!.history.current)
            assertNotNull(session.repo.form("inspector:color.accent")["value"])
        }
        ui.onNodeWithText("Link token", substring = false).assertIsFocused()
        inspectorReviewButton().assertIsEnabled()
    }

    @Test
    fun snackbarDisplaysMessageAndItsDismissActionClearsTheMessage() {
        start()
        ui.runOnIdle { session.repo.notify("There are no changes to review.") }
        ui.onNodeWithTag("snackbar").assertExists()
        ui.onNodeWithContentDescription("Dismiss").performClick()
        ui.runOnIdle { assertEquals("", session.repo.message) }
        ui.onNodeWithTag("snackbar").assertDoesNotExist()
    }
}
