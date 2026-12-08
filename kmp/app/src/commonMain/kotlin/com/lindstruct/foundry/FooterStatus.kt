@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.lindstruct.foundry

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PlainTooltip
import androidx.compose.material3.Text
import androidx.compose.material3.TooltipBox
import androidx.compose.material3.TooltipDefaults
import androidx.compose.material3.rememberTooltipState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.StatusDot
import com.lindstruct.foundry.designsystem.Symbol
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.model.ProjectSession
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.string
import kotlin.time.Clock
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull

/** Status badge displayed in the editor footer for each local or remote destination. */
data class FooterServiceIndicator(
    val kind: String,
    val name: String,
    val icon: String,
    val dotState: String,
    val message: String,
    val targetRoute: WorkspaceRoute,
)

/**
 * Computes connection and sync status indicators for Local/Browser copy, Source folder (when connected),
 * Cloud, GitHub, and Figma, matching the React footer status contract.
 */
fun computeFooterStatuses(
    session: FoundrySession,
    project: ProjectSession,
    now: Long = Clock.System.now().toEpochMilliseconds(),
): List<FooterServiceIndicator> {
    val dirty = project.history.current.files != project.history.current.baseline
    val online = session.platform.online
    val cloud = project.cloud
    val cloudPhase = if (session.sync.cloudPhaseProject == project.id) session.sync.cloudPhase else "idle"
    val cloudOffline = !online || cloudPhase == "offline"
    val observation = session.sync.folderObservation?.takeIf {
        it.projectId == project.id && it.destination == project.destination
    }

    val durableClean =
        (
            project.destination != null &&
                observation?.problem.isNullOrEmpty() &&
                !session.sync.folderChanged &&
                !dirty &&
                (!session.platform.monitorsFolders || observation?.files != null)
            ) ||
            (
                project.repository != null &&
                    !dirty &&
                    session.sync.repositoryProblem.isEmpty() &&
                    !(session.sync.repositoryPhaseProject == project.id && session.sync.repositoryPhase == "saving")
                ) ||
            (cloud != null && cloudPhase == "saved")

    val indicators = mutableListOf<FooterServiceIndicator>()

    val localName = if (session.platform.isWeb) "Browser copy" else "Local copy"
    val (localState, localMessage) = when {
        session.repo.storageProblem.isNotEmpty() -> "bad" to session.repo.storageProblem
        durableClean -> {
            val savedMsg = if (session.platform.isWeb) {
                "Saved in browser and destination"
            } else {
                "Saved locally and in destination"
            }
            "good" to savedMsg
        }
        else -> "pending" to session.repo.text.localOnly
    }
    indicators += FooterServiceIndicator(
        kind = "local",
        name = localName,
        icon = "database",
        dotState = localState,
        message = localMessage,
        targetRoute = WorkspaceRoute.Workspace,
    )

    if (project.destination != null) {
        val (folderState, folderMessage) = when {
            observation?.problem?.isNotEmpty() == true -> "bad" to observation.problem
            session.sync.folderChanged -> "pending" to "Review folder changes"
            session.platform.monitorsFolders && observation?.files == null -> "pending" to "Checking folder…"
            dirty -> "pending" to "Changes waiting to be saved"
            else -> "good" to "Verified on disk"
        }
        indicators += FooterServiceIndicator(
            kind = "folder",
            name = "Source folder",
            icon = "folder_open",
            dotState = folderState,
            message = folderMessage,
            targetRoute = WorkspaceRoute.Workspace,
        )
    }

    val (cloudState, cloudMessage) = when {
        cloudOffline -> "bad" to if (cloud != null) "Cloud sync unavailable" else "Offline"
        cloud == null && cloudPhase == "saving" -> "pending" to "Connecting…"
        cloud == null -> "bad" to "Not connected"
        cloudPhase == "conflict" -> "pending" to "Conflicts need review"
        cloudPhase == "updates" -> "pending" to "Updates available"
        cloudPhase == "saving" -> "pending" to "Saving to cloud…"
        cloudPhase == "saved" -> "good" to "Saved to cloud"
        session.sync.cloudProblem.isNotEmpty() -> "bad" to session.sync.cloudProblem
        else -> "pending" to "Checking cloud connection…"
    }
    indicators += FooterServiceIndicator(
        kind = "cloud",
        name = "Cloud",
        icon = "desktop_cloud",
        dotState = cloudState,
        message = cloudMessage,
        targetRoute = WorkspaceRoute.Workspace,
    )

    val sessionInfo = session.sync.sessionInfo
    val ghState = sessionInfo?.string("state").orEmpty()
    val repo = project.repository
    val (gitState, gitMessage) = when {
        !online -> "bad" to "Offline"
        session.sync.sessionProblem.isNotBlank() -> "bad" to "Connection unavailable"
        session.sync.signingIn -> "pending" to "Signing in…"
        session.sync.sessionLoading && sessionInfo == null -> "pending" to "Checking sign-in…"
        sessionInfo == null || ghState == "signed-out" -> "bad" to "Sign in to connect"
        ghState == "forbidden" -> "bad" to "Access denied"
        repo == null -> "bad" to "No repository connected"
        session.sync.repositoryPhaseProject == project.id && session.sync.repositoryProblem.isNotEmpty() ->
            "bad" to session.sync.repositoryProblem
        session.sync.repositoryPhaseProject == project.id && session.sync.repositoryPhase != null ->
            "pending" to "Syncing repository…"
        dirty -> "pending" to "Changes waiting to be saved"
        else -> {
            val prUrl = repo.string("pullRequest")
            "good" to if (prUrl.isNotEmpty()) {
                "All changes saved to the pull request"
            } else {
                "No changes since opening the repository"
            }
        }
    }
    indicators += FooterServiceIndicator(
        kind = "github",
        name = "GitHub",
        icon = "account_tree",
        dotState = gitState,
        message = gitMessage,
        targetRoute = WorkspaceRoute.Workspace,
    )

    val (figmaState, figmaMessage) = computeFigmaFooterState(cloud, cloudPhase, online, now)
    indicators += FooterServiceIndicator(
        kind = "figma",
        name = "Figma",
        icon = "figma",
        dotState = figmaState,
        message = figmaMessage,
        targetRoute = WorkspaceRoute.Figma,
    )

    return indicators
}

private fun computeFigmaFooterState(
    cloud: JsonObject?,
    cloudPhase: String,
    online: Boolean,
    now: Long,
): Pair<String, String> {
    if (cloud == null) return "bad" to "Not connected"
    if (!online || cloudPhase == "offline") return "pending" to "Unavailable while offline"
    val documents = (cloud["documents"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
    val activeConnections = documents.flatMap { doc ->
        val listed = (doc["connections"] as? JsonArray)?.mapNotNull { it as? JsonObject }
        listed ?: listOfNotNull(doc.takeIf { (it["expires"] as? JsonPrimitive)?.longOrNull != null })
    }.filter { ((it["expires"] as? JsonPrimitive)?.longOrNull ?: 0L) > now }
    val count = activeConnections.size
    if (count == 0) return "bad" to "Not connected"
    val incomingCount = (cloud["incoming"] as? JsonArray)?.size ?: 0
    if (incomingCount > 0) return "pending" to "Changes need review"
    if (cloudPhase == "conflict") return "pending" to "Review project changes to sync"
    if (cloudPhase == "saving" || cloudPhase == "updates") return "pending" to "Waiting for cloud updates"
    val draftRevision = (cloud["draft"] as? JsonObject)?.string("revision").orEmpty()
    val current = activeConnections.count {
        it["acknowledged"] == JsonPrimitive(true) && it.string("baseline") == draftRevision
    }
    return when {
        current == count -> "good" to if (count == 1) "Up to date" else "Up to date on all devices"
        current > 0 -> "pending" to "$current of $count devices up to date"
        else -> "pending" to "Waiting for updates"
    }
}

/** Renders all aligned connection indicators with status tooltips in the editor footer. */
@Composable
fun FooterServiceIndicators(session: FoundrySession, project: ProjectSession) {
    var now by remember { mutableLongStateOf(Clock.System.now().toEpochMilliseconds()) }
    val nextExpiry = remember(project.cloud, now) {
        val docs = (project.cloud?.get("documents") as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
        docs.flatMap { doc ->
            val conns = (doc["connections"] as? JsonArray)?.mapNotNull { it as? JsonObject }
            conns?.mapNotNull { (it["expires"] as? JsonPrimitive)?.longOrNull }
                ?: listOfNotNull((doc["expires"] as? JsonPrimitive)?.longOrNull)
        }.filter { it > now }.minOrNull()
    }
    LaunchedEffect(nextExpiry) {
        if (nextExpiry != null) {
            delay((nextExpiry - Clock.System.now().toEpochMilliseconds() + 50L).coerceAtLeast(50L))
            now = Clock.System.now().toEpochMilliseconds()
        }
    }
    val indicators = computeFooterStatuses(session, project, now)
    Row(
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.testTag("footer-service-indicators"),
    ) {
        indicators.forEach { indicator ->
            TooltipBox(
                positionProvider = TooltipDefaults.rememberTooltipPositionProvider(),
                tooltip = { PlainTooltip { Text("${indicator.name} · ${indicator.message}") } },
                state = rememberTooltipState(),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    modifier = Modifier
                        .height(28.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable { session.route = indicator.targetRoute }
                        .padding(horizontal = 6.dp)
                        .testTag("footer-status-${indicator.kind}")
                        .semantics(mergeDescendants = true) {
                            contentDescription = "${indicator.name}. ${indicator.message}"
                        },
                ) {
                    Symbol(
                        name = indicator.icon,
                        modifier = Modifier.size(16.dp),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    StatusDot(indicator.dotState)
                }
            }
        }
    }
}
