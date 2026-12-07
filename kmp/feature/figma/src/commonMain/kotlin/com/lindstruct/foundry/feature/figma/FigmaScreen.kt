package com.lindstruct.foundry.feature.figma

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.ManagementPage
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.SectionCard
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.designsystem.StatusDot
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.ProjectSession
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.long
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import kotlin.time.Clock
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

@Composable
fun FigmaScreen(session: FoundrySession, modifier: Modifier = Modifier) {
    val project = session.repo.project
    val cloud = project?.cloud
    val documents = cloud?.get("documents")?.jsonArray ?: JsonArray(emptyList())
    val incoming = cloud?.get("incoming")?.jsonArray ?: JsonArray(emptyList())
    var role by remember { mutableStateOf("library") }
    var connecting by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        session.sync.listCloud()
    }

    ManagementPage(modifier.testTag("figma-screen")) {
        Column {
            Text("Figma", style = MaterialTheme.typography.headlineSmall)
            Text(
                "Link your token library file and any concept files that consume its shared tokens.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        CloudWorkspaceSection(session = session, project = project, cloud = cloud)

        if (project != null) {
            FigmaInvitesAccessSection(
                session = session,
                project = project,
                cloud = cloud,
                documentsEmpty = documents.isEmpty(),
                connecting = connecting,
                role = role,
                onRoleChange = { role = it },
            )
        }

        if (documents.isNotEmpty()) {
            LinkedDocumentsSection(
                session = session,
                documents = documents,
                incoming = incoming,
                draftRevision = cloud?.get("draft")?.jsonObject?.string("revision").orEmpty(),
                connecting = connecting,
                onToggleConnect = { connecting = !connecting },
            )
        }

        if (project != null) {
            IncomingProposalsSection(
                session = session,
                project = project,
                documents = documents,
                incoming = incoming,
            )
        }

        RecentCloudActivitySection(session = session, currentCloud = cloud)

        if (project != null) {
            SectionCard(
                title = "Figma snapshot",
                supporting = "Transfer a copy into Figma without cloud sync.",
                actions = {
                    ActionButton(
                        label = "${session.repo.text.exportVerb} Figma snapshot",
                        outlined = true,
                        compact = false,
                        enabled = !session.repo.busy,
                        action = { session.sync.downloadFigmaSnapshot() },
                    )
                },
            )
        }
    }
}

@Composable
private fun CloudWorkspaceSection(
    session: FoundrySession,
    project: ProjectSession?,
    cloud: JsonObject?,
) {
    val busy = session.repo.busy
    val sync = session.sync
    val statusText = when {
        project == null -> "No active project"
        cloud == null -> "Local draft only · not connected to Cloud"
        sync.cloudPhaseProject != project.id -> "Checking cloud connection…"
        else -> sync.cloudStatus
    }
    val dotState = when {
        project == null || cloud == null -> "pending"
        sync.cloudPhase == "offline" || sync.cloudPhase == "conflict" -> "error"
        sync.cloudPhaseProject == project.id && sync.cloudPhase == "saved" -> "good"
        else -> "pending"
    }
    val draftRevision = cloud?.get("draft")?.jsonObject?.string("revision").orEmpty()
    val supporting = if (cloud == null) {
        "Create a shared Cloud workspace to sync tokens with Figma. Signed-in copies belong to your account. " +
            "Anonymous copies use ${session.repo.text.sessionLocation} and expire after 30 days without activity."
    } else {
        val name = cloud.string("name", project?.history?.current?.name.orEmpty())
        val revSuffix = if (draftRevision.isNotEmpty()) " · revision ${draftRevision.take(8)}" else ""
        "Workspace: $name$revSuffix"
    }

    SectionCard(
        title = "Shared cloud workspace",
        supporting = supporting,
        actions = {
            if (project != null && cloud == null) {
                ActionButton(
                    label = "Create cloud workspace",
                    icon = "desktop_cloud",
                    filled = true,
                    compact = false,
                    enabled = !busy,
                    action = { sync.syncCloud() },
                )
            } else if (project != null && cloud != null) {
                ActionButton(
                    label = "Delete cloud workspace…",
                    icon = "delete",
                    outlined = true,
                    enabled = !busy,
                    action = {
                        session.showDialog(
                            DialogState.DeleteCloud,
                            mapOf(
                                "id" to cloud.string("id"),
                                "name" to cloud.string("name", project.history.current.name),
                            ),
                        )
                    },
                )
                Spacer(Modifier.width(8.dp))
                ActionButton(
                    label = "Sync now",
                    icon = "sync",
                    filled = true,
                    enabled = !busy,
                    action = { sync.syncCloud() },
                )
            }
        },
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            StatusDot(dotState)
            Text(statusText, style = MaterialTheme.typography.bodyMedium)
        }
        if (sync.cloudProblem.isNotEmpty()) {
            Text(
                sync.cloudProblem,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
    }
}

@Composable
private fun FigmaInvitesAccessSection(
    session: FoundrySession,
    project: ProjectSession,
    cloud: JsonObject?,
    documentsEmpty: Boolean,
    connecting: Boolean,
    role: String,
    onRoleChange: (String) -> Unit,
) {
    val busy = session.repo.busy
    val sync = session.sync
    SectionCard(
        title = if (documentsEmpty) "Connect Figma" else "Invites & access",
        supporting = "Open TokenFoundry in Figma and choose Connect, or create a one-time pairing code below.",
        actions = {
            ActionButton(
                label = "Pair Figma file…",
                icon = "link",
                outlined = true,
                enabled = !busy,
                action = { session.showDialog(DialogState.PairFigma) },
            )
            Spacer(Modifier.width(8.dp))
            ActionButton(
                label = "Create invite…",
                icon = "confirmation_number",
                outlined = true,
                enabled = !busy,
                action = { session.showDialog(DialogState.FigmaInvite) },
            )
            if (cloud != null) {
                Spacer(Modifier.width(8.dp))
                ActionButton(
                    label = "Delete cloud…",
                    icon = "delete",
                    enabled = !busy,
                    action = {
                        session.showDialog(
                            DialogState.DeleteCloud,
                            mapOf(
                                "id" to cloud.string("id"),
                                "name" to cloud.string("name", project.history.current.name),
                            ),
                        )
                    },
                )
            }
        },
    ) {
        if (documentsEmpty || connecting) {
            SelectField(
                label = "File role",
                value = role,
                options = listOf(
                    "library" to "Library — edit shared tokens",
                    "concept" to "Concept — use shared tokens",
                ),
                change = onRoleChange,
            )
            ActionButton(
                label = if (documentsEmpty) "Connect Figma" else "Create pairing code",
                filled = true,
                compact = false,
                enabled = !busy,
                action = { sync.createFigmaInvite(role) },
            )
        }
        if (sync.inviteCode.isNotEmpty()) {
            OutlinedTextField(
                value = sync.inviteCode,
                onValueChange = {},
                readOnly = true,
                label = { Text("One-time pairing code") },
                modifier = Modifier.fillMaxWidth().testTag("figma-invite-code"),
            )
            ActionButton(
                label = "Copy code",
                icon = "content_copy",
                action = { sync.copyInvite() },
            )
        }
        Text(
            "Device access lasts eight hours. Reconnect in the plugin to resume syncing. " +
                "Pending edits remain available for review.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun LinkedDocumentsSection(
    session: FoundrySession,
    documents: JsonArray,
    incoming: JsonArray,
    draftRevision: String,
    connecting: Boolean,
    onToggleConnect: () -> Unit,
) {
    val busy = session.repo.busy
    val sync = session.sync
    val rowCount = documents.sumOf { 1 + it.jsonObject["connections"]?.jsonArray.orEmpty().size }
    SectionCard(
        title = "Linked files",
        actions = {
            ActionButton(
                label = if (connecting) "Hide pairing" else "Connect another file",
                action = onToggleConnect,
            )
            ActionButton(
                label = "Check updates",
                icon = "sync",
                outlined = true,
                enabled = !busy,
                action = { sync.syncCloud() },
            )
        },
    ) {
        MaterialActionList("Linked Figma files", rowCount = rowCount) {
            val now = Clock.System.now().toEpochMilliseconds()
            documents.forEach { item ->
                val document = item.jsonObject
                val docId = document.string("id")
                val docName = document.string("name")
                val docRole = document.string("role", "library")
                val pendingEntry = incoming.firstOrNull { it.jsonObject.string("document") == docId }?.jsonObject
                val pending = pendingEntry != null
                val roleLabel = if (docRole == "library") {
                    "Library · edits shared tokens"
                } else {
                    "Concept · uses shared tokens"
                }
                val statusLabel = figmaFileStatus(document, draftRevision, pending, now)
                Text(docName, style = MaterialTheme.typography.titleMedium)
                Text("$roleLabel · $statusLabel", style = MaterialTheme.typography.bodySmall)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (pendingEntry != null) {
                        ActionButton(
                            label = "Review changes",
                            enabled = !busy,
                            modifier = Modifier.semantics {
                                contentDescription = "Review changes from $docName"
                            },
                            action = { sync.reviewIncoming(pendingEntry) },
                        )
                    }
                    if ((document["expires"]?.jsonPrimitive?.longOrNull ?: 0L) > now) {
                        ActionButton(
                            label = "Revoke all device access",
                            enabled = !busy,
                            modifier = Modifier.semantics {
                                contentDescription = "Revoke all device access for $docName"
                            },
                            action = { sync.cloudAction("revoke", obj("document" to document["id"])) },
                        )
                    } else {
                        ActionButton(
                            label = "Reconnect",
                            outlined = true,
                            enabled = !busy,
                            modifier = Modifier.semantics { contentDescription = "Reconnect $docName" },
                            action = { sync.reconnectFigma(document) },
                        )
                    }
                    ActionButton(
                        label = "Remove link",
                        enabled = !busy,
                        modifier = Modifier.semantics { contentDescription = "Remove link to $docName" },
                        action = {
                            session.showDialog(
                                DialogState.CloudAction,
                                mapOf("action" to "unlink", "document" to docId, "name" to docName),
                            )
                        },
                    )
                }
                document["connections"]?.jsonArray.orEmpty().forEach { connection ->
                    val device = connection.jsonObject
                    val deviceName = device.string("name", "Device")
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(deviceName, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                        ActionButton(
                            label = "Revoke connection",
                            enabled = !busy,
                            modifier = Modifier.semantics {
                                contentDescription = "Revoke connection for $deviceName in $docName"
                            },
                            action = {
                                sync.cloudAction(
                                    "revoke",
                                    obj("document" to document["id"], "grant" to device["id"]),
                                )
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun IncomingProposalsSection(
    session: FoundrySession,
    project: ProjectSession,
    documents: JsonArray,
    incoming: JsonArray,
) {
    val busy = session.repo.busy
    val sync = session.sync
    val retained = project.incomingReviews.filter { (key, _) ->
        session.repo.form(key).keys.any { it.startsWith("custom:") }
    }
    if (incoming.isEmpty() && retained.isEmpty()) return

    if (incoming.isNotEmpty()) {
        SectionCard(
            title = "Pending incoming Figma proposals",
            supporting = "Review incoming token proposals from connected Figma files.",
        ) {
            MaterialActionList("Pending incoming Figma proposals", rowCount = incoming.size) {
                incoming.forEach { item ->
                    val entry = item.jsonObject
                    val docId = entry.string("document")
                    val docName = documents.firstOrNull { it.jsonObject.string("id") == docId }
                        ?.jsonObject?.string("name")?.ifEmpty { docId }
                        ?: docId
                    val changeCount = entry["proposal"]?.jsonObject?.get("changes")?.jsonArray?.size ?: 0
                    val retainedMatch = retained.entries.firstOrNull { (_, saved) ->
                        saved.string("document") == docId && saved["replica"] == entry["replica"]
                    }
                    Row(
                        Modifier.fillMaxWidth().padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(docName, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                            Text(
                                "$changeCount token ${if (changeCount == 1) "change" else "changes"}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        ActionButton(
                            label = "Review changes",
                            filled = true,
                            enabled = !busy,
                            modifier = Modifier.semantics {
                                contentDescription = "Review changes from $docName"
                            },
                            action = { sync.reviewIncoming(entry) },
                        )
                        if (retainedMatch != null) {
                            Spacer(Modifier.width(8.dp))
                            ActionButton(
                                label = "Remove saved input",
                                enabled = !busy,
                                modifier = Modifier.semantics {
                                    contentDescription = "Remove saved input for $docName"
                                },
                                action = {
                                    session.showDialog(
                                        DialogState.RemoveIncoming,
                                        mapOf("key" to retainedMatch.key),
                                    )
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    if (retained.isNotEmpty()) {
        SectionCard(
            title = "Saved Figma review input",
            supporting = "Earlier input remains available when the source or incoming changes are updated.",
        ) {
            MaterialActionList("Saved Figma review input", rowCount = retained.size) {
                retained.forEach { (key, review) ->
                    val docId = review.string("document")
                    val docName = documents.firstOrNull { it.jsonObject.string("id") == docId }
                        ?.jsonObject?.string("name")?.ifEmpty { docId }
                        ?: docId
                    Row(
                        Modifier.fillMaxWidth().padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(docName, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                        ActionButton(
                            label = "Review current changes",
                            enabled = !busy,
                            modifier = Modifier.semantics {
                                contentDescription = "Review current changes for $docName"
                            },
                            action = { sync.reviewRetainedIncoming(key) },
                        )
                        Spacer(Modifier.width(8.dp))
                        ActionButton(
                            label = "Remove saved input",
                            enabled = !busy,
                            modifier = Modifier.semantics {
                                contentDescription = "Remove saved input for $docName"
                            },
                            action = {
                                session.showDialog(DialogState.RemoveIncoming, mapOf("key" to key))
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RecentCloudActivitySection(
    session: FoundrySession,
    currentCloud: JsonObject?,
) {
    val sync = session.sync
    val busy = session.repo.busy
    val listing = sync.cloudListing
    val currentId = currentCloud?.string("id").orEmpty()
    val activityEntries = currentCloud?.get("activity")?.jsonArray.orEmpty()

    SectionCard(
        title = "Recent cloud activity",
        supporting = "Cloud workspaces and recent sync activity for your session.",
        actions = {
            ActionButton(
                label = "Refresh",
                icon = "sync",
                outlined = true,
                enabled = !sync.cloudLoading,
                action = { sync.listCloud() },
            )
        },
    ) {
        if (activityEntries.isNotEmpty()) {
            activityEntries.take(8).forEach { item ->
                val entry = item.jsonObject
                val summary = entry.string("summary").ifEmpty {
                    listOf(entry.string("action"), entry.string("document"))
                        .filter { it.isNotEmpty() }
                        .joinToString(" · ")
                }
                if (summary.isNotEmpty()) {
                    Text(summary, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        when {
            sync.cloudLoading && listing.isEmpty() -> {
                Text(
                    "Loading cloud activity…",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            listing.isEmpty() -> {
                Text(
                    "No cloud workspaces found yet.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            else -> {
                MaterialActionList("Cloud workspaces", rowCount = listing.size) {
                    listing.forEach { item ->
                        val workspace = item.jsonObject
                        val id = workspace.string("id")
                        val name = workspace.string("name", "Untitled workspace")
                        val docCount = workspace["documents"]?.jsonArray?.size ?: 0
                        val incomingCount = workspace["incoming"]?.jsonArray?.size ?: 0
                        val updated = workspace.long("updated")
                        val details = buildList {
                            if (id == currentId) add("Current workspace")
                            add("$docCount linked ${if (docCount == 1) "file" else "files"}")
                            if (incomingCount > 0) add("$incomingCount pending")
                            if (updated > 0L) add("updated $updated")
                        }.joinToString(" · ")
                        Row(
                            Modifier.fillMaxWidth().padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                                Text(
                                    details,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            if (id != currentId) {
                                ActionButton(
                                    label = "Open",
                                    enabled = !busy,
                                    action = {
                                        sync.openCloud(id)
                                        session.route = WorkspaceRoute.Figma
                                    },
                                )
                                Spacer(Modifier.width(8.dp))
                            }
                            ActionButton(
                                label = "Delete…",
                                enabled = !busy,
                                action = {
                                    session.showDialog(
                                        DialogState.DeleteCloud,
                                        mapOf("id" to id, "name" to name),
                                    )
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

fun figmaFileStatus(file: JsonObject, revision: String, pending: Boolean, now: Long): String {
    if ((file["expires"]?.jsonPrimitive?.longOrNull ?: 0L) <= now) {
        return if (pending) "Disconnected · edits need review" else "Disconnected"
    }
    val connections = file["connections"]?.jsonArray.orEmpty()
    if (connections.isEmpty()) {
        return if (file["acknowledged"] == JsonPrimitive(true) && file.string("baseline") == revision) {
            "Up to date"
        } else {
            "Waiting for device sync"
        }
    }
    val current = connections.count {
        it.jsonObject["acknowledged"] == JsonPrimitive(true) && it.jsonObject.string("baseline") == revision
    }
    return if (current == connections.size) {
        val unit = if (connections.size == 1) "connection" else "connections"
        "Up to date · ${connections.size} device $unit"
    } else {
        "$current of ${connections.size} device connections up to date"
    }
}
