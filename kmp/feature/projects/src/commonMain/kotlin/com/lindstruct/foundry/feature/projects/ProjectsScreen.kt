package com.lindstruct.foundry.feature.projects

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.ConnectedListRow
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.PortCommand
import com.lindstruct.foundry.designsystem.ReferenceMenu
import com.lindstruct.foundry.designsystem.SearchField
import com.lindstruct.foundry.designsystem.SectionCard
import com.lindstruct.foundry.designsystem.StatusDot
import com.lindstruct.foundry.designsystem.Symbol
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.ProjectSession
import com.lindstruct.foundry.model.RecentFolder

private const val PROJECTS_PER_PAGE = 6

/**
 * Full Home / Projects screen for creating, opening, combining, and managing projects.
 */
@Composable
fun ProjectsScreen(session: FoundrySession, modifier: Modifier = Modifier) {
    val store = remember(session) { ProjectsStore(session) }
    LaunchedEffect(session) {
        store.listCloud()
        store.refreshSession()
    }

    var query by remember { mutableStateOf("") }
    var page by remember { mutableIntStateOf(0) }
    var expanded by remember { mutableStateOf(emptySet<String>()) }

    val found = store.entries(query)
    val maxPage = ((found.size - 1) / PROJECTS_PER_PAGE).coerceAtLeast(0)
    val current = page.coerceAtMost(maxPage)
    val shown = found.drop(current * PROJECTS_PER_PAGE).take(PROJECTS_PER_PAGE)
    val totalRows = shown.sumOf { 1 + if (it.id in expanded && it.copies.size > 1) it.copies.size else 0 }

    Box(modifier.verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier
                .testTag("projects-home")
                .widthIn(max = 1024.dp)
                .fillMaxWidth()
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Projects", Modifier.weight(1f), style = MaterialTheme.typography.headlineLarge)
                if (!session.platform.isWeb) {
                    ActionIcon(
                        name = "settings",
                        label = "Settings",
                        modifier = Modifier.testTag("home-settings"),
                        action = {
                            session.showDialog(
                                DialogState.Settings,
                                mapOf("apiBase" to session.repo.recovery.apiBase),
                            )
                        },
                    )
                    Spacer(Modifier.width(8.dp))
                }
                ActionButton(
                    label = "Open example",
                    icon = "token",
                    compact = false,
                    enabled = !store.busy,
                    action = store::openExample,
                )
                Spacer(Modifier.width(8.dp))
                ActionButton(
                    label = "Open",
                    icon = "file_open",
                    outlined = true,
                    compact = false,
                    enabled = !store.busy,
                    action = store::openProjectDialog,
                )
                Spacer(Modifier.width(8.dp))
                ActionButton(
                    label = "Create",
                    icon = "add",
                    filled = true,
                    compact = false,
                    enabled = !store.busy,
                    action = store::openNewProjectDialog,
                )
            }

            if (store.cloudLoading) {
                LinearProgressIndicator(Modifier.fillMaxWidth())
            }

            if (store.hasAnyEntries() || store.gitHubAccount().repositories.isNotEmpty()) {
                SearchField(
                    value = query,
                    label = "Find project",
                    change = {
                        query = it
                        page = 0
                    },
                    modifier = Modifier.fillMaxWidth(),
                    pill = true,
                )
            }

            if (store.hasCopyMergeDraft) {
                ActionButton(
                    label = "Continue combining ${store.localCopiesLabel}",
                    action = store::openCombineCopiesDialog,
                )
            }

            MaterialActionList(
                label = "Projects",
                rowCount = totalRows,
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                shown.forEachIndexed { index, entry ->
                    ProjectEntryRow(
                        store = store,
                        entry = entry,
                        index = index,
                        count = shown.size,
                        isExpanded = entry.id in expanded,
                        onToggleExpand = {
                            expanded = if (entry.id in expanded) expanded - entry.id else expanded + entry.id
                        },
                    )
                }
            }

            if (found.isEmpty()) {
                val emptyText = if (query.isBlank()) {
                    "Create a project or open existing sources."
                } else {
                    "No matching projects."
                }
                Text(
                    text = emptyText,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            ProjectsPaginationRow(
                total = found.size,
                currentPage = current,
                onPrevious = { page = (current - 1).coerceAtLeast(0) },
                onNext = { page = (current + 1).coerceAtMost(maxPage) },
            )

            if (!store.isWeb && store.recentFolders.isNotEmpty()) {
                RecentFoldersCard(store)
            }

            if (store.cloudProblem.isNotBlank()) {
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(store.cloudProblem, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                    ActionButton("Retry", action = store::listCloud)
                }
            }

            GitHubAccountCard(store, query)
        }
    }
}

@Composable
private fun ProjectEntryRow(
    store: ProjectsStore,
    entry: HomeEntry,
    index: Int,
    count: Int,
    isExpanded: Boolean,
    onToggleExpand: () -> Unit,
) {
    val latest = entry.copies.firstOrNull()
    val hasMultipleCopies = entry.copies.size > 1
    ConnectedListRow(
        index = index,
        count = count,
        title = entry.name,
        enabled = !store.busy,
        action = {
            when {
                hasMultipleCopies -> onToggleExpand()
                latest != null -> store.activateProject(latest.id)
                else -> store.openCloudProject(entry.id)
            }
        },
        supporting = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (latest != null) {
                    ProjectStatuses(store.session, latest.session)
                } else {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Symbol("desktop_cloud", Modifier.size(14.dp))
                        Text("Cloud", style = MaterialTheme.typography.bodySmall)
                        StatusDot("good")
                    }
                }
                if (hasMultipleCopies) {
                    Text(
                        "${entry.copies.size} ${store.localCopiesLabel}",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        },
        trailing = {
            if (hasMultipleCopies) {
                ActionIcon(
                    name = if (isExpanded) "expand_less" else "expand_more",
                    label = "${store.localCopiesLabel} of ${entry.name}",
                    action = onToggleExpand,
                )
            }
            if (hasMultipleCopies || (latest != null && entry.cloudId != null)) {
                val copyIds = entry.copies.map { it.id }
                val removeLabel = if (hasMultipleCopies) {
                    "Remove all ${store.localCopiesLabel}"
                } else {
                    "Remove ${store.localCopyLabel}"
                }
                ReferenceMenu(
                    label = "Actions for ${entry.name}",
                    sections = listOf(
                        listOfNotNull(
                            if (hasMultipleCopies) {
                                PortCommand("Combine ${store.localCopiesLabel}", "database") {
                                    store.startCombine(copyIds)
                                }
                            } else {
                                null
                            },
                            PortCommand(removeLabel, "database") {
                                store.openForgetCopies(copyIds)
                            },
                            entry.cloudId?.let { cloudId ->
                                PortCommand("Delete cloud copy", "desktop_cloud") {
                                    store.openDeleteCloud(cloudId, entry.name)
                                }
                            },
                        ),
                    ),
                    icon = "more_horiz",
                )
            } else if (latest != null) {
                ActionIcon(
                    name = "delete",
                    label = "Remove ${store.localCopyLabel} of ${entry.name}",
                    enabled = !store.busy,
                    action = { store.openForgetCopy(latest.id) },
                )
            } else {
                ActionIcon(
                    name = "delete",
                    label = "Delete cloud copy of ${entry.name}",
                    enabled = !store.busy,
                    action = { store.openDeleteCloud(entry.id, entry.name) },
                )
            }
        },
    )
    if (isExpanded && hasMultipleCopies) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(start = 32.dp, top = 8.dp, bottom = 8.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            entry.copies.forEachIndexed { copyIndex, copy ->
                val copyTitle = if (copyIndex == 0) {
                    "Latest ${store.localCopyLabel}"
                } else {
                    store.localCopyTitle
                }
                ConnectedListRow(
                    index = copyIndex,
                    count = entry.copies.size,
                    title = copyTitle,
                    enabled = !store.busy,
                    action = { store.activateProject(copy.id) },
                    supporting = {
                        Text(
                            "${copy.updatedText} · ${copy.statusSummary}",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    },
                    trailing = {
                        ActionIcon(
                            name = "download",
                            label = "${store.copyExportActionLabel} of ${entry.name}",
                            enabled = !store.busy,
                            action = { store.downloadProjectRecovery(copy.id) },
                        )
                        ActionIcon(
                            name = "delete",
                            label = "Remove ${store.localCopyLabel} from ${copy.updatedText}",
                            enabled = !store.busy,
                            action = { store.openForgetCopy(copy.id) },
                        )
                    },
                )
            }
        }
    }
}

@Composable
private fun ProjectsPaginationRow(
    total: Int,
    currentPage: Int,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
) {
    val pageLabel = if (total == 0) {
        "0 projects"
    } else {
        val start = currentPage * PROJECTS_PER_PAGE + 1
        val end = minOf((currentPage + 1) * PROJECTS_PER_PAGE, total)
        val unit = if (total == 1) "project" else "projects"
        "$start–$end of $total $unit"
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(pageLabel, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
        if (total > PROJECTS_PER_PAGE) {
            val totalPages = (total + PROJECTS_PER_PAGE - 1) / PROJECTS_PER_PAGE
            ActionIcon(
                name = "chevron_left",
                label = "Previous projects",
                enabled = currentPage > 0,
                action = onPrevious,
            )
            Text("Page ${currentPage + 1} of $totalPages", style = MaterialTheme.typography.bodySmall)
            ActionIcon(
                name = "chevron_right",
                label = "Next projects",
                enabled = (currentPage + 1) * PROJECTS_PER_PAGE < total,
                action = onNext,
            )
        }
    }
}

/**
 * Displays compact connection and local-draft status indicators for a project session.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProjectStatuses(
    session: FoundrySession,
    project: ProjectSession,
    compact: Boolean = false,
) {
    val store = remember(session) { ProjectsStore(session) }
    val badges = store.projectStatuses(project, compact)
    if (badges.isEmpty()) return
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        badges.forEach { badge ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Symbol(badge.icon, Modifier.size(14.dp))
                Text(
                    text = badge.label,
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                StatusDot(badge.dotState)
            }
        }
    }
}

@Composable
fun RecentFolders(session: FoundrySession) {
    RecentFoldersList(remember(session) { ProjectsStore(session) })
}

@Composable
internal fun RecentFoldersCard(store: ProjectsStore) {
    SectionCard(
        title = "Recent folders",
        supporting = "Reopen a desktop token folder or remove it from this list.",
        modifier = Modifier.testTag("recent-folders-card"),
    ) {
        RecentFoldersList(store)
    }
}

@Composable
internal fun RecentFoldersList(store: ProjectsStore, onOpened: (() -> Unit)? = null) {
    val folders: List<RecentFolder> = store.recentFolders
    if (folders.isEmpty()) {
        Text(
            "No recent folders.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        return
    }
    MaterialActionList(
        label = "Recent folders",
        rowCount = folders.size,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        folders.forEachIndexed { index, folder ->
            val title = folder.name.ifBlank {
                folder.path.substringAfterLast('/').substringAfterLast('\\').ifBlank { folder.path }
            }
            ConnectedListRow(
                index = index,
                count = folders.size,
                title = title,
                enabled = !store.busy,
                action = {
                    store.reopenFolder(folder.path)
                    onOpened?.invoke()
                },
                leading = { Symbol("folder_open") },
                supporting = {
                    Text(
                        folder.path,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodySmall,
                    )
                },
                trailing = {
                    if (store.revealsFolders) {
                        ActionIcon(
                            name = "open_in_new",
                            label = "Show $title in file manager",
                            enabled = !store.busy,
                            action = { store.revealFolder(folder.path) },
                        )
                    }
                    ActionIcon(
                        name = "close",
                        label = "Remove $title from recent folders",
                        enabled = !store.busy,
                        action = { store.forgetRecentFolder(folder.path) },
                    )
                },
            )
        }
    }
}

@Composable
internal fun GitHubAccountCard(store: ProjectsStore, query: String = "") {
    val account = store.gitHubAccount()
    if (!account.connected) {
        val summary = when {
            account.signingIn -> "Complete sign-in in your browser."
            account.problem.isNotBlank() -> account.problem
            account.loading -> "Checking GitHub connection…"
            else -> "Sign in to open repositories and save pull requests."
        }
        OutlinedCard(Modifier.fillMaxWidth().testTag("github-account-card")) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Symbol("account_tree")
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        if (account.signingIn) "GitHub · Signing in…" else "GitHub",
                        style = MaterialTheme.typography.titleMedium,
                    )
                    Text(
                        text = summary,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (account.problem.isNotBlank()) {
                            MaterialTheme.colorScheme.error
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        },
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    when {
                        account.signingIn -> {
                            ActionButton("Cancel sign-in", outlined = true, action = store::cancelSignIn)
                        }
                        else -> {
                            if (account.problem.isNotBlank()) {
                                ActionButton("Retry", action = store::refreshSession)
                            }
                            ActionButton(
                                label = "Sign in",
                                icon = "account_tree",
                                outlined = true,
                                enabled = !store.busy,
                                action = store::signIn,
                            )
                        }
                    }
                }
            }
        }
        return
    }

    var showAllRepos by remember { mutableStateOf(false) }
    val filteredRepos = remember(account.repositories, query) {
        if (query.isBlank()) {
            account.repositories
        } else {
            account.repositories.filter { it.contains(query, ignoreCase = true) }
        }
    }
    Column(
        Modifier.fillMaxWidth().testTag("github-account-card"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("GitHub repositories", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "Signed in as @${account.login}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            ActionIcon(
                name = "sync",
                label = "Refresh repositories",
                enabled = !account.loading && !store.busy,
                action = store::refreshSession,
            )
            account.appInstallUrl?.takeIf { it.isNotBlank() }?.let { url ->
                ActionButton(
                    label = "Manage access",
                    icon = "open_in_new",
                    outlined = true,
                    action = { store.openUrl(url) },
                )
            }
            ActionButton(
                label = "Sign out",
                outlined = true,
                enabled = !store.busy,
                action = store::signOut,
            )
        }
        when {
            account.repositories.isEmpty() -> {
                OutlinedCard(Modifier.fillMaxWidth()) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(
                            text = "No repositories connected yet. Install the TokenFoundry GitHub App " +
                                "on the repositories you want to edit.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(1f),
                        )
                        account.appInstallUrl?.takeIf { it.isNotBlank() }?.let { url ->
                            ActionButton(
                                label = "Manage repository access",
                                icon = "open_in_new",
                                outlined = true,
                                action = { store.openUrl(url) },
                            )
                        }
                    }
                }
            }
            filteredRepos.isEmpty() -> {
                Text(
                    text = "No repositories match \"$query\".",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            else -> {
                val visibleRepos = if (showAllRepos) filteredRepos else filteredRepos.take(6)
                MaterialActionList(
                    label = "GitHub repositories",
                    rowCount = visibleRepos.size,
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    visibleRepos.forEachIndexed { index, repo ->
                        ConnectedListRow(
                            index = index,
                            count = visibleRepos.size,
                            title = repo,
                            enabled = !store.busy,
                            action = { store.openRepository(repo, "", false) },
                            leading = { Symbol("account_tree") },
                            supporting = {
                                Text("Open repository", style = MaterialTheme.typography.bodySmall)
                            },
                            trailing = {
                                ActionIcon(
                                    name = "folder_open",
                                    label = "Choose folder in $repo",
                                    enabled = !store.busy,
                                ) {
                                    store.openGitHubDialog(repo)
                                }
                            },
                        )
                    }
                }
                if (filteredRepos.size > 6) {
                    ActionButton(
                        if (showAllRepos) "Show fewer" else "Show all ${filteredRepos.size} repositories",
                    ) {
                        showAllRepos = !showAllRepos
                    }
                }
            }
        }
    }
}
