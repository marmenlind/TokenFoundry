package com.lindstruct.foundry.feature.workspace

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.ConnectedListRow
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.ManagementPage
import com.lindstruct.foundry.designsystem.ManagementPageHeader
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.Notice
import com.lindstruct.foundry.designsystem.PortCommand
import com.lindstruct.foundry.designsystem.ReferenceMenu
import com.lindstruct.foundry.designsystem.SearchField
import com.lindstruct.foundry.designsystem.SectionCard
import com.lindstruct.foundry.designsystem.Symbol
import com.lindstruct.foundry.designsystem.materialListAction
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.model.Diagnostic
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.ProjectSession
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.TokenSummary
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.string

private const val SOURCES_PER_PAGE = 8
private const val DIAGNOSTIC_PREVIEW_LIMIT = 5

/** Project workspace screen with connections, diagnostics, save/export actions, and source files. */
@Composable
fun WorkspaceScreen(session: FoundrySession, modifier: Modifier = Modifier) {
    val project = session.repo.project ?: return
    LaunchedEffect(Unit) { session.sync.refreshSession() }

    ManagementPage(modifier) {
        ManagementPageHeader(
            title = "Project",
            subtitle = project.history.current.name,
        ) {
            ActionButton(
                label = "Rename project",
                icon = "edit",
                outlined = true,
                compact = false,
                action = {
                    session.showDialog(
                        DialogState.RenameProject,
                        mapOf("name" to project.history.current.name),
                    )
                },
            )
        }

        FolderUpdates(session)

        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val columns = ((maxWidth + 12.dp) / 272.dp).toInt().coerceIn(1, 3)
            val cards: List<@Composable (Modifier) -> Unit> = listOf(
                { cardMod -> CloudConnectionCard(session, project, cardMod) },
                { cardMod -> FolderConnectionCard(session, project, cardMod) },
                { cardMod -> GitHubConnectionCard(session, project, cardMod) },
            )
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                cards.chunked(columns).forEach { rowCards ->
                    Row(
                        modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        rowCards.forEach { renderCard ->
                            renderCard(Modifier.weight(1f).fillMaxHeight())
                        }
                        repeat(columns - rowCards.size) {
                            Spacer(Modifier.weight(1f))
                        }
                    }
                }
            }
        }

        SaveAndExportSection(session, project)
        WorkspaceDiagnosticsSection(session, project)
        SourceFilesSection(session, project)
    }
}

/** Displays local folder monitoring issues or pending external disk changes. */
@Composable
fun FolderUpdates(session: FoundrySession) {
    val project = session.repo.project ?: return
    val observation = session.sync.folderObservation?.takeIf {
        it.projectId == project.id && it.destination == project.destination
    } ?: return
    if (observation.problem.isNotEmpty()) {
        Notice("Folder unavailable: ${observation.problem}", error = true) {
            ActionButton("Retry", action = session.sync::retryFolderMonitor)
        }
    } else if (session.sync.folderChanged) {
        Notice("Project files changed on disk. Your local draft is unchanged.") {
            ActionButton(
                label = "Review folder changes",
                enabled = !session.repo.busy &&
                    session.inline == null &&
                    session.reviews.pending == null &&
                    session.dialog == null &&
                    session.reviews.conflict == null,
                action = session.sync::checkFolder,
            )
        }
    }
}

@Composable
private fun ConnectionCard(
    name: String,
    icon: String,
    summary: String,
    detail: String,
    modifier: Modifier,
    actions: @Composable RowScope.() -> Unit,
) {
    OutlinedCard(
        modifier = modifier.testTag("connection-$name").heightIn(min = 192.dp),
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.outlinedCardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Symbol(icon, color = MaterialTheme.colorScheme.primary)
                Text(name, style = MaterialTheme.typography.titleMedium)
            }
            Text(summary, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(
                text = detail,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.weight(1f))
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                actions()
            }
        }
    }
}

@Composable
private fun CloudConnectionCard(session: FoundrySession, project: ProjectSession, modifier: Modifier) {
    val cloud = project.cloud
    val summary = when {
        cloud == null -> "Not connected"
        session.sync.cloudPhaseProject != project.id -> "Checking cloud connection…"
        else -> session.sync.cloudStatus
    }
    val detail = "Signed-in copies belong to your account. Anonymous copies expire after 30 days without activity."
    ConnectionCard("Cloud", "desktop_cloud", summary, detail, modifier) {
        if (cloud == null) {
            ActionButton(
                label = "Connect",
                icon = "desktop_cloud",
                outlined = true,
                action = session.sync::syncCloud,
            )
        } else {
            ActionButton("Check updates", "sync", outlined = true, action = session.sync::syncCloud)
            ReferenceMenu(
                label = "Cloud actions",
                sections = listOf(
                    listOf(
                        PortCommand("Sync cloud copy", "sync") { session.sync.syncCloud() },
                        PortCommand("Delete cloud copy…", "delete") {
                            session.showDialog(
                                DialogState.DeleteCloud,
                                mapOf("id" to cloud.string("id"), "name" to project.history.current.name),
                            )
                        },
                    ),
                ),
                icon = "more_horiz",
            )
        }
    }
}

@Composable
private fun FolderConnectionCard(session: FoundrySession, project: ProjectSession, modifier: Modifier) {
    val destination = project.destination
    val summary = when {
        session.sync.folderObservation?.problem?.isNotEmpty() == true -> "Folder unavailable"
        session.sync.folderChanged -> "External changes need review"
        destination != null -> "Connected"
        else -> "Not connected"
    }
    val detail = (if (session.platform.isWeb) null else destination)
        ?: "Reads and writes project files directly."
    ConnectionCard("Folder", "folder_open", summary, detail, modifier) {
        if (destination == null) {
            ActionButton(
                label = "Connect",
                icon = "create_new_folder",
                outlined = true,
                action = session.sync::connectFolder,
            )
        } else {
            ActionButton("Check updates", "sync", outlined = true, action = session.sync::checkFolder)
            ActionButton("Save", "download", filled = true, action = session.reviews::save)
            ReferenceMenu(
                label = "Folder actions",
                sections = listOf(
                    listOfNotNull(
                        if (session.platform.revealsFolders) {
                            PortCommand("Show in file manager", "folder_open") {
                                session.repo.revealFolder(destination)
                            }
                        } else {
                            null
                        },
                        if (!session.platform.isWeb) {
                            PortCommand("Copy folder path", "content_copy") {
                                session.repo.perform { session.platform.writeClipboard(destination) }
                            }
                        } else {
                            null
                        },
                        PortCommand("Change folder…", "folder_open") { session.sync.connectFolder() },
                        PortCommand("Disconnect folder", "close") {
                            session.showDialog(DialogState.DisconnectFolder)
                        },
                    ),
                ),
                icon = "more_horiz",
            )
        }
    }
}

@Composable
private fun GitHubConnectionCard(session: FoundrySession, project: ProjectSession, modifier: Modifier) {
    val repoPin = project.repository
    val sessionInfo = session.sync.sessionInfo
    val sessionProblem = session.sync.sessionProblem
    val signingIn = session.sync.signingIn
    val summary = when {
        signingIn -> "Signing in…"
        sessionProblem.isNotBlank() -> "Connection unavailable"
        else -> repoPin?.string("repository") ?: "Not connected"
    }
    val detail = sessionProblem.ifBlank {
        when {
            signingIn -> "Complete sign-in in your browser."
            repoPin != null -> repoPin.string("branch", "Repository branch")
            sessionInfo?.string("state") == "connected" ->
                "Signed in as @${sessionInfo.string("login")}"
            else -> "Save reviewed changes to a pull request in your repository."
        }
    }
    ConnectionCard("GitHub", "account_tree", summary, detail, modifier) {
        if (sessionInfo?.string("state") != "connected") {
            ActionButton(
                label = if (signingIn) "Cancel sign-in" else "Sign in",
                icon = "account_tree",
                outlined = true,
                action = { if (signingIn) session.sync.cancelSignIn() else session.sync.signIn() },
            )
        } else if (repoPin == null) {
            ActionButton(
                label = "Connect",
                icon = "account_tree",
                outlined = true,
                action = { session.showDialog(DialogState.GitHubOpen, mapOf("destination" to "true")) },
            )
        } else {
            val prUrl = repoPin.string("pullRequest")
            val appInstallUrl = sessionInfo.string("appInstallUrl")
            ActionButton("Check updates", "sync", outlined = true, action = session.sync::checkRepository)
            ActionButton("Save", "merge", filled = true, action = session.reviews::save)
            ReferenceMenu(
                label = "GitHub actions",
                sections = listOf(
                    listOfNotNull(
                        PortCommand("View pull request", "north_east", prUrl.isNotBlank()) {
                            session.platform.openUrl(prUrl)
                        },
                        PortCommand("Change repository…", "folder_open") {
                            session.showDialog(DialogState.GitHubOpen, mapOf("destination" to "true"))
                        },
                        appInstallUrl.takeIf { it.isNotBlank() }?.let { url ->
                            PortCommand("Manage repository access", "open_in_new") {
                                session.platform.openUrl(url)
                            }
                        },
                        PortCommand("Disconnect GitHub", "close") {
                            session.repo.updateProject { it.copy(repository = null) }
                        },
                    ),
                ),
                icon = "more_horiz",
            )
        }
    }
}

@Composable
private fun SaveAndExportSection(session: FoundrySession, project: ProjectSession) {
    val canDirectSave = !session.platform.isWeb || project.repository != null || project.destination != null
    val saveLabel = if (canDirectSave) "Review and save" else "Review and download"
    val hasResolver = project.resolver != null
    val contextClean = session.repo.view?.contextErrors.isNullOrEmpty()
    val hasChanges = session.repo.view?.hasChanges == true
    val exportCommands = buildList {
        add(
            PortCommand(
                label = "${session.repo.text.projectArchiveAction} (.zip)",
                icon = "archive",
                enabled = !session.repo.busy,
                supporting = "Complete editable project with all token files",
            ) { session.reviews.export("archive") },
        )
        if (hasResolver) {
            add(
                PortCommand(
                    label = "Resolved tokens (.json)",
                    icon = "download",
                    enabled = !session.repo.busy && contextClean,
                    supporting = "Flattened values for the active variant preview",
                ) { session.reviews.export("resolvedExport") },
            )
            add(
                PortCommand(
                    label = "Variant source files (.zip)",
                    icon = "folder_zip",
                    enabled = !session.repo.busy,
                    supporting = "Only source files referenced by the active variant",
                ) { session.reviews.export("editableSources") },
            )
        }
        add(
            PortCommand(
                label = "Unified diff (.patch)",
                icon = "difference",
                enabled = !session.repo.busy && hasChanges,
                supporting = "Git-compatible patch of uncommitted changes",
            ) { session.reviews.export("patch") },
        )
    }
    SectionCard(
        title = "Save and export",
        supporting = "Review pending edits before saving, or export a standalone copy.",
        actions = {
            ReferenceMenu(
                label = "Export",
                icon = "archive",
                outlined = true,
                compact = false,
                sections = listOf(exportCommands),
            )
            ActionButton(
                label = saveLabel,
                icon = "download",
                filled = true,
                compact = false,
                enabled = !session.repo.busy,
                action = session.reviews::reviewForSave,
            )
        },
    )
}

@Composable
private fun WorkspaceDiagnosticsSection(session: FoundrySession, project: ProjectSession) {
    val view = session.repo.view
    val diagnostics: List<Diagnostic> = view?.diagnostics.orEmpty()
    val tokenIssues: List<TokenSummary> = remember(view?.rows) {
        view?.rows.orEmpty().filter { it.issue.isNotEmpty() }
    }
    val totalIssues = diagnostics.size + tokenIssues.size
    val supporting = if (totalIssues == 0) {
        "No workspace issues"
    } else {
        "${diagnostics.size} source ${if (diagnostics.size == 1) "issue" else "issues"} · " +
            "${tokenIssues.size} token ${if (tokenIssues.size == 1) "issue" else "issues"}"
    }
    SectionCard(
        title = if (totalIssues == 0) "Workspace issues" else "Workspace issues ($totalIssues)",
        supporting = supporting,
        actions = if (totalIssues > 0) {
            {
                ActionButton(
                    label = "View all issues",
                    outlined = true,
                    compact = false,
                    action = { session.showDialog(DialogState.WorkspaceIssues) },
                )
            }
        } else {
            null
        },
    ) {
        if (diagnostics.isNotEmpty()) {
            MaterialActionList("Source issues", rowCount = minOf(diagnostics.size, DIAGNOSTIC_PREVIEW_LIMIT)) {
                diagnostics.take(DIAGNOSTIC_PREVIEW_LIMIT).forEach { issue ->
                    val source = project.history.current.files.find { it.path == issue.file }
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text("${issue.file} · ${issue.path} · ${issue.field}", fontWeight = FontWeight.Medium)
                            Text(
                                issue.message,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                        TextButton(
                            onClick = { if (source != null) openSourceEditor(session, source) },
                            enabled = source != null,
                            modifier = Modifier
                                .materialListAction(
                                    enabled = source != null,
                                    onActivate = { if (source != null) openSourceEditor(session, source) },
                                )
                                .semantics { contentDescription = "Open source ${issue.file}: ${issue.message}" },
                        ) {
                            Text("Open source")
                        }
                    }
                }
            }
        }
        if (tokenIssues.isNotEmpty()) {
            MaterialActionList("Token issues", rowCount = minOf(tokenIssues.size, DIAGNOSTIC_PREVIEW_LIMIT)) {
                tokenIssues.take(DIAGNOSTIC_PREVIEW_LIMIT).forEach { row ->
                    val activate = {
                        session.route = WorkspaceRoute.Tokens
                        session.select(row.path)
                        session.showInspector()
                    }
                    TextButton(
                        onClick = activate,
                        modifier = Modifier.materialListAction(onActivate = activate),
                    ) {
                        Text("${row.path}: ${row.issue}")
                    }
                }
            }
        }
    }
}

@Composable
private fun SourceFilesSection(session: FoundrySession, project: ProjectSession) {
    var query by remember { mutableStateOf("") }
    var page by remember { mutableIntStateOf(0) }
    val allFiles = project.history.current.files
    val files = remember(allFiles, query) {
        allFiles.filter { it.path.contains(query, ignoreCase = true) }.sortedBy { it.path }
    }
    val currentPage = page.coerceAtMost(((files.size - 1) / SOURCES_PER_PAGE).coerceAtLeast(0))
    val pageFiles = files.drop(currentPage * SOURCES_PER_PAGE).take(SOURCES_PER_PAGE)
    val nonManifestCount = allFiles.count { !it.path.endsWith("foundry.project.json") }

    OutlinedCard(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.outlinedCardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Source files", style = MaterialTheme.typography.titleMedium)
                Text("${allFiles.size}", style = MaterialTheme.typography.bodySmall)
                Spacer(Modifier.weight(1f))
                ActionButton(
                    label = "Add files",
                    icon = "file_open",
                    outlined = true,
                    action = { session.openFiles(add = true) },
                )
                ActionButton(
                    label = "New file",
                    icon = "add",
                    outlined = true,
                    action = {
                        session.showDialog(
                            DialogState.NewSource,
                            mapOf("path" to "", "text" to "{}\n"),
                        )
                    },
                )
            }
            SearchField(
                value = query,
                label = "Find source file",
                change = {
                    query = it
                    page = 0
                },
                modifier = Modifier.fillMaxWidth(),
                pill = true,
            )
            MaterialActionList(
                label = "Source files",
                rowCount = pageFiles.size,
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                pageFiles.forEachIndexed { index, file ->
                    val isManifest = file.path.endsWith("foundry.project.json")
                    ConnectedListRow(
                        index = index,
                        count = pageFiles.size,
                        title = file.path,
                        titleContent = {
                            Text(
                                text = file.path,
                                fontFamily = LocalCodeFont.current,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        },
                        action = { openSourceEditor(session, file) },
                        leading = { Symbol("description") },
                        trailing = {
                            ReferenceMenu(
                                label = "Actions for ${file.path}",
                                sections = listOf(
                                    listOf(
                                        PortCommand("Edit source", "edit") { openSourceEditor(session, file) },
                                        PortCommand("Rename or move…", "text_fields", !isManifest) {
                                            session.showDialog(
                                                DialogState.SourcePath,
                                                mapOf("from" to file.path, "to" to file.path),
                                            )
                                        },
                                        PortCommand(session.repo.text.exportVerb, "download") {
                                            session.reviews.downloadSource(file)
                                        },
                                        PortCommand(
                                            label = "Remove file…",
                                            icon = "delete",
                                            enabled = !isManifest && nonManifestCount > 1,
                                        ) {
                                            session.showDialog(
                                                DialogState.DeleteSource,
                                                mapOf("from" to file.path),
                                            )
                                        },
                                    ),
                                ),
                                icon = "more_horiz",
                            )
                        },
                    )
                }
            }
            if (files.isEmpty()) {
                Text("No matching source files.", style = MaterialTheme.typography.bodyMedium)
            }
            if (files.size > SOURCES_PER_PAGE) {
                val start = currentPage * SOURCES_PER_PAGE + 1
                val end = minOf((currentPage + 1) * SOURCES_PER_PAGE, files.size)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ActionIcon("chevron_left", "Previous files", currentPage > 0, action = { page-- })
                    Text("$start–$end of ${files.size}", style = MaterialTheme.typography.bodySmall)
                    ActionIcon(
                        name = "chevron_right",
                        label = "Next files",
                        enabled = (currentPage + 1) * SOURCES_PER_PAGE < files.size,
                        action = { page++ },
                    )
                }
            }
        }
    }
}

internal fun openSourceEditor(session: FoundrySession, source: Source) {
    val fields = if (source.text.length > LARGE_SOURCE_CHAR_LIMIT) {
        mapOf("file" to source.path)
    } else {
        mapOf("file" to source.path, "text" to source.text)
    }
    session.showDialog(DialogState.EditSource(source.path), fields)
}
