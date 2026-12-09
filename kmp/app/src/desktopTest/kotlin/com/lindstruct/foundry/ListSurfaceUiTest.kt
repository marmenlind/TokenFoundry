package com.lindstruct.foundry

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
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
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.pressKey
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.engine.DomainEngine
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.createEngine
import com.lindstruct.foundry.feature.changes.UnfinishedInput
import com.lindstruct.foundry.feature.projects.RecentFolders
import com.lindstruct.foundry.model.AppRecovery
import com.lindstruct.foundry.model.Column as GridColumn
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.FormDraft
import com.lindstruct.foundry.model.History
import com.lindstruct.foundry.model.RecentFolder
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.exampleSnapshot
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.wireJson
import com.lindstruct.foundry.platform.RecoveryEnvelope
import com.lindstruct.foundry.testing.MemoryPlatform
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import org.junit.Rule

@OptIn(ExperimentalTestApi::class)
class ListSurfaceUiTest {
    @get:Rule
    val ui = createComposeRule()

    private val engine = DomainEngine(createEngine())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val platform = MemoryPlatform()
    private val session = FoundrySession(engine, platform, scope)
    private val source = Source(
        "tokens.json",
        """{"a":{"${'$'}type":"number","${'$'}value":1},"b":{"${'$'}type":"number","${'$'}value":2},"c":{"${'$'}type":"number","${'$'}value":3}}""",
    )

    @AfterTest
    fun finish() {
        scope.cancel()
        engine.close()
    }

    private fun start() {
        runBlocking { session.start() }
        session.repo.openSnapshot(Snapshot("First", listOf(source)))
    }

    private fun key(key: Key) = ui.onAllNodes(isFocused()).onLast().performKeyInput { pressKey(key) }

    private fun focus(node: SemanticsNodeInteraction) =
        node.performScrollTo().performSemanticsAction(SemanticsActions.RequestFocus)

    @Test
    fun openRoutesEnterFromTabWrapAndActivateTheFocusedRoute() {
        start()
        session.showDialog(DialogState.OpenProject)
        ui.setContent { FoundryApp(session) }
        ui.onNodeWithContentDescription("Close").performSemanticsAction(SemanticsActions.RequestFocus)
        key(Key.Tab)
        ui.onNodeWithText("Files").assertIsFocused()
        key(Key.DirectionRight)
        ui.onNodeWithText("Folder").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithText("GitHub repository").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithText("Files").assertIsFocused()
        key(Key.DirectionLeft)
        key(Key.Enter)
        ui.runOnIdle { assertEquals(DialogState.GitHubOpen, session.dialog) }
        ui.onNodeWithText("Sign in to GitHub to see the repositories you can access.").assertExists()
    }

    @Test
    fun projectsIncludeDeleteInArrowOrderAndCancelReturnsToThatAction() {
        start()
        session.repo.openSnapshot(Snapshot("Second", listOf(source)))
        session.activate(null)
        ui.setContent { FoundryApp(session) }
        focus(ui.onNodeWithText("Find project"))
        key(Key.Tab)
        ui.onNodeWithText("First").assertIsFocused()
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Remove local draft of First").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithText("Second").assertIsFocused()
        key(Key.DirectionLeft)
        ui.onNodeWithContentDescription("Remove local draft of First").assertIsFocused()
        key(Key.Enter)
        ui.onNodeWithTag("dialog-confirm").assertExists()
        ui.onNodeWithTag("dialog-cancel").performClick()
        ui.onNodeWithContentDescription("Remove local draft of First").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithText("Second").assertIsFocused()
        ui.runOnIdle { assertEquals(2, session.repo.recovery.projects.size) }
    }

    @Test
    fun sourceFilesExposePrimaryAndMenuActionsAndKeepMenuKeyboardBehavior() {
        start()
        session.repo.updateProject {
            it.copy(
                history = History(
                    it.history.current.copy(
                        files = listOf(source, Source("extra.json", """{"d":{"${'$'}type":"number","${'$'}value":4}}""")),
                    ),
                ),
            )
        }
        session.route = WorkspaceRoute.Workspace
        ui.setContent { FoundryApp(session) }
        focus(ui.onNodeWithText("tokens.json"))
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Actions for tokens.json").assertIsFocused()
        key(Key.Enter)
        ui.onNodeWithText("Edit source").assertIsFocused()
        key(Key.Escape)
        ui.onNodeWithContentDescription("Actions for tokens.json").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithText("extra.json").assertIsFocused()
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Actions for extra.json").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithText("tokens.json").assertIsFocused()
        key(Key.Enter)
        ui.runOnIdle { assertEquals(DialogState.EditSource("tokens.json"), session.dialog) }
    }

    @Test
    fun recentFolderSecondaryActionsCanRemoveARowAndReenterTheRemainingList() {
        val payload = wireJson.encodeToString(
            AppRecovery.serializer(),
            AppRecovery(recentFolders = listOf(RecentFolder("C:/one", "One"), RecentFolder("C:/two", "Two"))),
        )
        platform.recovery = RecoveryEnvelope(1, payload)
        runBlocking { session.start() }
        ui.setContent {
            MaterialTheme {
                Column {
                    ActionButton("Before", modifier = Modifier.testTag("before"), action = {})
                    RecentFolders(session)
                    ActionButton("After", modifier = Modifier.testTag("after"), action = {})
                }
            }
        }
        ui.onNodeWithTag("before").performSemanticsAction(SemanticsActions.RequestFocus)
        key(Key.Tab)
        ui.onNodeWithText("One").assertIsFocused()
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Remove One from recent folders").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithText("Two").assertIsFocused()
        key(Key.DirectionLeft)
        key(Key.Spacebar)
        ui.runOnIdle { assertEquals(listOf("Two"), session.repo.recovery.recentFolders.map { it.name }) }
        ui.onNodeWithContentDescription("Remove Two from recent folders").assertIsFocused()
        key(Key.DirectionLeft)
        ui.onNodeWithText("Two").assertIsFocused()
        ui.onNodeWithTag("before").performSemanticsAction(SemanticsActions.RequestFocus)
        key(Key.Tab)
        ui.onNodeWithText("Two").assertIsFocused()
        key(Key.Tab)
        ui.onNodeWithTag("after").assertIsFocused()
    }

    @Test
    fun savedInputOffersResumeAndRemoveForEachRowWithoutChangingSources() {
        start()
        val before = session.repo.project!!.history.current
        session.repo.updateProject {
            it.copy(
                forms = mapOf(
                    "edit:a" to FormDraft("edit:a", edited = true),
                    "edit:b" to FormDraft("edit:b", edited = true),
                ),
            )
        }
        ui.setContent {
            MaterialTheme {
                Column {
                    ActionButton("Before", modifier = Modifier.testTag("before"), action = {})
                    UnfinishedInput(session)
                    ActionButton("After", modifier = Modifier.testTag("after"), action = {})
                }
            }
        }
        ui.onNodeWithTag("before").performSemanticsAction(SemanticsActions.RequestFocus)
        key(Key.Tab)
        ui.onNodeWithContentDescription("Resume Token · a").assertIsFocused()
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Remove input for Token · a").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithContentDescription("Resume Token · b").assertIsFocused()
        key(Key.DirectionRight)
        key(Key.Enter)
        ui.runOnIdle {
            assertEquals(DialogState.RemoveSavedInput, session.dialog)
            assertEquals("edit:b", session.repo.form("removeSavedInput")["key"])
            assertEquals(before, session.repo.project!!.history.current)
        }
        key(Key.Tab)
        ui.onNodeWithTag("after").assertIsFocused()
    }

    @Test
    fun referenceFocusDoesNotSelectAndTabReentryReturnsToTheExplicitSelection() {
        start()
        session.select("c")
        session.showDialog(
            DialogState.ReferencePicker,
            mapOf("owner" to "inspector:c", "type" to "number", "source" to "c", "file" to "tokens.json"),
        )
        ui.setContent { FoundryApp(session) }
        ui.onNode(hasText("Search tokens") and hasSetTextAction()).assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithTag("reference-token-a").assertIsFocused().assertIsNotSelected()
        ui.onNodeWithTag("dialog-confirm").assertIsNotEnabled()
        key(Key.Spacebar)
        ui.onNodeWithTag("reference-token-a").assertIsSelected()
        key(Key.DirectionDown)
        ui.onNodeWithTag("reference-token-b").assertIsFocused().assertIsNotSelected()
        ui.onNodeWithTag("reference-token-a").assertIsSelected()
        key(Key.Tab)
        ui.onNodeWithText("Enter value").assertIsFocused()
        ui.onNodeWithText("Enter value").performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.Tab)
            keyUp(Key.ShiftLeft)
        }
        ui.onNodeWithTag("reference-token-a").assertIsFocused()
        ui.onNodeWithTag("reference-token-a").performKeyInput {
            keyDown(Key.CtrlLeft)
            pressKey(Key.Enter)
            keyUp(Key.CtrlLeft)
        }
        ui.runOnIdle {
            assertNull(session.dialog)
            assertEquals("{a}", session.repo.form("inspector:c")["value"])
            val actualText = session.repo.project!!.history.current.files.first { it.path == "tokens.json" }.text
            assertEquals(source.text, actualText)
        }
    }

    @Test
    fun variantMenusAndOverrideActionsSkipDisabledMovesAndExitToTheAddControl() {
        start()
        val resolver = Source(
            "theme.resolver.json",
            """{"version":"2025.10","sets":{"base":{"sources":[{"${'$'}ref":"tokens.json"}]}},"modifiers":{"theme":{"default":"light","contexts":{"light":[],"dark":[]}}},"resolutionOrder":[{"${'$'}ref":"#/sets/base"},{"${'$'}ref":"#/modifiers/theme"}]}""",
        )
        session.repo.openSnapshot(Snapshot("Variants", listOf(source, resolver)))
        session.route = WorkspaceRoute.Variants
        ui.setContent { FoundryApp(session) }
        focus(ui.onNodeWithText("base"))
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Actions for set base").assertIsFocused()
        key(Key.Enter)
        ui.onNodeWithText("Rename set…").assertIsFocused()
        key(Key.Escape)
        key(Key.DirectionDown)
        ui.onNodeWithText("base").assertIsFocused()
        key(Key.Tab)
        ui.onNodeWithText("New token set").assertIsFocused()
        focus(ui.onNodeWithContentDescription("Edit Set · base"))
        key(Key.DirectionDown)
        ui.onNodeWithContentDescription("Move Set · base down").assertIsFocused()
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Remove Set · base").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithContentDescription("Edit Dimension · theme").assertIsFocused()
        key(Key.DirectionUp)
        ui.onNodeWithContentDescription("Remove Set · base").assertIsFocused()
        key(Key.Tab)
        ui.onNodeWithText("Add to override order").assertIsFocused()
    }

    @Test
    fun sharedSourceCheckboxesNavigateWithoutTogglingUntilSpaceAndTabLeavesTheList() {
        start()
        session.repo.updateProject {
            it.copy(
                history = History(
                    it.history.current.copy(
                        files = it.history.current.files + Source(
                            "extra.json",
                            """{"d":{"${'$'}type":"number","${'$'}value":4}}""",
                        ),
                    ),
                ),
            )
        }
        session.showDialog(DialogState.NewResolver)
        ui.setContent { FoundryApp(session) }
        ui.onNodeWithTag("config-name").performSemanticsAction(SemanticsActions.RequestFocus)
        key(Key.Tab)
        ui.onNodeWithContentDescription("tokens.json").assertIsFocused().assertIsOn()
        key(Key.Spacebar)
        ui.onNodeWithContentDescription("tokens.json").assertIsOff()
        key(Key.Tab)
        ui.onNodeWithTag("config-dimension").assertIsFocused()
        ui.onNodeWithTag("config-dimension").performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.Tab)
            keyUp(Key.ShiftLeft)
        }
        ui.onNodeWithContentDescription("extra.json").assertIsFocused().assertIsOn()
        key(Key.DirectionUp)
        ui.onNodeWithContentDescription("tokens.json").assertIsFocused().assertIsOff()
        ui.onNodeWithText("tokens.json").performClick()
        ui.onNodeWithContentDescription("tokens.json").assertIsOn().assertIsFocused()
        key(Key.Spacebar)
        ui.onNodeWithContentDescription("tokens.json").assertIsOff()
        key(Key.Tab)
        ui.onNodeWithTag("config-dimension").assertIsFocused()
    }

    @Test
    fun changedTokenAndSourceListsCanBeReachedAndActivatedFromTheKeyboard() {
        start()
        val before = session.repo.project!!.history.current
        session.reviews.prepare("edit", obj("path" to "a".j(), "value" to "4".j()))
        session.reviews.acceptReview()
        session.route = WorkspaceRoute.Changes
        ui.setContent { FoundryApp(session) }
        focus(ui.onNodeWithContentDescription("Open a"))
        key(Key.DirectionDown)
        ui.onNodeWithContentDescription("Revert a").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithContentDescription("Open a").assertIsFocused()
        key(Key.Tab)
        ui.onNodeWithContentDescription("Discard changes to tokens.json").assertIsFocused()
        key(Key.DirectionRight)
        key(Key.Spacebar)
        ui.runOnIdle {
            assertEquals(before.files, session.repo.project!!.history.current.files)
            assertEquals("1", session.repo.view!!.rows.first { it.path == "a" }.input)
        }
    }

    @Test
    fun figmaDeviceActionsFollowTheirDocumentActionsAndWrapAcrossDocuments() {
        start()
        val extra = Source("extra.json", """{"d":{"${'$'}type":"number","${'$'}value":4}}""")
        session.repo.updateProject { proj ->
            proj.copy(
                history = History(proj.history.current.copy(files = proj.history.current.files + extra)),
                cloud = wireJson.parseToJsonElement(
                    """{"id":"cloud-fixture","incoming":[],"activity":[],"draft":{"revision":"one","files":[]},"documents":[{"id":"doc-1","name":"Library","role":"library","expires":9999999999999,"connections":[{"id":"device-1","name":"Laptop"}]},{"id":"doc-2","name":"Concept","role":"concept"}]}""",
                ).jsonObject,
            )
        }
        session.route = WorkspaceRoute.Figma
        ui.setContent { FoundryApp(session) }
        focus(ui.onNodeWithContentDescription("Revoke all device access for Library"))
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Remove link to Library").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithContentDescription("Revoke connection for Laptop in Library").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithContentDescription("Reconnect Concept").assertIsFocused()
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Remove link to Concept").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithContentDescription("Revoke all device access for Library").assertIsFocused()
        key(Key.DirectionLeft)
        key(Key.Enter)
        ui.runOnIdle {
            assertEquals(DialogState.CloudAction, session.dialog)
            assertEquals("doc-2", session.repo.form("cloudAction")["document"])
        }
    }

    @Test
    fun relationshipsUseArrowNavigationAndKeyboardActivationWithoutEditingTheSources() {
        start()
        session.repo.openSnapshot(
            Snapshot(
                "Relationships",
                listOf(
                    Source(
                        "tokens.json",
                        """{"a":{"${'$'}type":"number","${'$'}value":1},"b":{"${'$'}type":"number","${'$'}value":"{a}"},"c":{"${'$'}type":"number","${'$'}value":"{a}"}}""",
                    ),
                ),
            ),
        )
        session.select("a")
        session.showInspector()
        ui.setContent { FoundryApp(session) }
        val before = session.repo.project!!.history.current
        focus(ui.onNode(hasTestTag("relationship-b") and hasAnyAncestor(hasTestTag("relationships-direct-consumers"))))
        key(Key.DirectionDown)
        ui.onNode(hasTestTag("relationship-c") and hasAnyAncestor(hasTestTag("relationships-direct-consumers")))
            .assertIsFocused()
        key(Key.DirectionDown)
        ui.onNode(hasTestTag("relationship-b") and hasAnyAncestor(hasTestTag("relationships-direct-consumers")))
            .assertIsFocused()
        key(Key.DirectionLeft)
        key(Key.Enter)
        ui.runOnIdle {
            assertEquals("c", session.repo.project!!.grid.path)
            assertEquals(before, session.repo.project!!.history.current)
        }
        ui.runOnIdle {
            session.select("a", GridColumn.Value)
            session.beginInline()
        }
        ui.onNodeWithTag("inline-editor").performTextReplacement("invalid")
        ui.onNode(hasTestTag("relationship-b") and hasAnyAncestor(hasTestTag("relationships-direct-consumers")))
            .performScrollTo()
            .performClick()
        ui.onNodeWithTag("inline-editor").assertIsFocused().assertTextContains("invalid")
        ui.runOnIdle {
            assertEquals("a", session.repo.project!!.grid.path)
            assertEquals(before, session.repo.project!!.history.current)
        }
    }

    @Test
    fun referenceSubfieldsKeepTheirExplicitSecondaryActionAndKeyboardSelectionPath() {
        start()
        session.repo.openSnapshot(exampleSnapshot())
        session.select("opacity")
        session.showDialog(
            DialogState.ReferencePicker,
            mapOf("owner" to "inspector:opacity", "type" to "number", "source" to "opacity", "file" to "tokens.json"),
        )
        val before = session.repo.project!!.history.current
        ui.setContent { FoundryApp(session) }
        ui.onNode(hasText("Search tokens") and hasSetTextAction()).performTextReplacement("space.small")
        key(Key.DirectionDown)
        ui.onNodeWithTag("reference-token-space.small").assertIsFocused()
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Choose field of space.small").assertIsFocused()
        key(Key.Spacebar)
        ui.onNodeWithTag("reference-field-value").assertIsFocused().assertIsNotSelected()
        ui.onNodeWithTag("dialog-confirm").assertIsNotEnabled()
        key(Key.Spacebar)
        ui.onNodeWithTag("reference-field-value").assertIsSelected()
        ui.onNodeWithTag("reference-field-value").performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.Tab)
            keyUp(Key.ShiftLeft)
        }
        ui.onNodeWithText("Back to tokens").assertIsFocused()
        key(Key.Enter)
        ui.onNodeWithTag("reference-token-space.small").assertIsFocused()
        key(Key.DirectionRight)
        key(Key.Spacebar)
        ui.onNodeWithTag("reference-field-value").assertIsFocused().assertIsSelected()
        ui.onNodeWithTag("reference-field-value").performKeyInput {
            keyDown(Key.CtrlLeft)
            pressKey(Key.Enter)
            keyUp(Key.CtrlLeft)
        }
        ui.runOnIdle {
            assertNull(session.dialog)
            val valueJson = wireJson.parseToJsonElement(session.repo.form("inspector:opacity").getValue("value"))
            assertEquals("#/space/small/%24value/value", valueJson.jsonObject.string("${'$'}ref"))
            assertEquals(before, session.repo.project!!.history.current)
        }
    }
}
