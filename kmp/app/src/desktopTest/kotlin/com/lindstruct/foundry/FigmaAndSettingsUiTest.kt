package com.lindstruct.foundry

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import com.lindstruct.foundry.engine.DomainEngine
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.createEngine
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.exampleSnapshot
import com.lindstruct.foundry.platform.ApiResponse
import com.lindstruct.foundry.testing.MemoryPlatform
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Rule

@OptIn(ExperimentalTestApi::class)
class FigmaAndSettingsUiTest {
    @get:Rule
    val ui = createComposeRule()

    private val engine = DomainEngine(createEngine())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val platform = MemoryPlatform().apply {
        respond = { path, method, _ ->
            when {
                path == "/git/session/anonymous" -> ApiResponse(200, """{"token":"anon"}""")
                path == "/git/session" -> ApiResponse(401, "")
                path == "/git/workspaces" && method == "GET" -> ApiResponse(
                    200,
                    """{"workspaces":[{"id":"ws-summary","name":"Playground","documents":2,"incoming":1,"updated":1234}]}""",
                )
                else -> ApiResponse(200, "{}")
            }
        }
    }
    private val session = FoundrySession(engine, platform, scope)

    @AfterTest
    fun finish() {
        scope.cancel()
        engine.close()
    }

    @Test
    fun figmaTabRendersConnectAndSnapshotCardsAndFooterShowsAllServices() {
        runBlocking { session.start() }
        session.repo.openSnapshot(exampleSnapshot())
        session.route = WorkspaceRoute.Figma

        ui.setContent { FoundryApp(session) }
        ui.waitForIdle()

        ui.onNodeWithTag("figma-screen").assertIsDisplayed()
        ui.onNodeWithText("File role").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("Figma snapshot").performScrollTo().assertIsDisplayed()

        ui.onNodeWithTag("footer-status-local").assertIsDisplayed()
        ui.onNodeWithTag("footer-status-cloud").assertIsDisplayed()
        ui.onNodeWithTag("footer-status-github").assertIsDisplayed()
        ui.onNodeWithTag("footer-status-figma").assertIsDisplayed()
    }

    @Test
    fun desktopSettingsDialogUpdatesBackendUrl() {
        runBlocking { session.start() }
        session.repo.openSnapshot(exampleSnapshot())
        session.showDialog(DialogState.Settings, mapOf("apiBase" to session.repo.recovery.apiBase))

        ui.setContent { FoundryApp(session) }
        ui.waitForIdle()

        ui.onNodeWithTag("form-api-base").performTextReplacement("http://localhost:5173/")
        ui.onNodeWithTag("dialog-confirm").performClick()
        ui.waitForIdle()

        assertEquals("http://localhost:5173", session.repo.recovery.apiBase)
    }
}
