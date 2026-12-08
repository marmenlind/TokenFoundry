package com.lindstruct.foundry.feature.projects

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.ConnectedListRow
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.SectionCard
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.designsystem.Symbol
import com.lindstruct.foundry.engine.FoundrySession

/**
 * Dialog for choosing how to open an existing project (files, folder, or GitHub repository).
 */
@Composable
fun OpenProjectDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val store = remember(session) { ProjectsStore(session) }
    val options = listOf(
        Triple("Files", "Token files or a project ZIP", "file_open"),
        Triple("Folder", "A project directory on this computer", "folder_open"),
        Triple("GitHub repository", "A repository you can access", "account_tree"),
    )
    Modal(title = "Open project", close = onDismiss) {
        MaterialActionList(
            label = "Open project",
            rowCount = options.size,
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            options.forEachIndexed { index, (label, supporting, icon) ->
                ConnectedListRow(
                    index = index,
                    count = options.size,
                    title = label,
                    enabled = !store.busy,
                    action = {
                        when (index) {
                            0 -> store.openFiles(folder = false)
                            1 -> store.openFiles(folder = true)
                            else -> store.openGitHubDialog()
                        }
                    },
                    leading = { Symbol(icon) },
                    supporting = { Text(supporting) },
                )
            }
        }
    }
}

/**
 * Dialog listing recently opened desktop folders with open and forget actions.
 */
@Composable
fun RecentFoldersDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val store = remember(session) { ProjectsStore(session) }
    Modal(title = "Recent folders", close = onDismiss) {
        RecentFoldersList(store, onOpened = onDismiss)
    }
}

/**
 * Dialog for creating a new blank or example-seeded project.
 */
@Composable
fun NewProjectDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val store = remember(session) { ProjectsStore(session) }
    var name by remember { mutableStateOf("") }
    var includeExample by remember { mutableStateOf(false) }
    Modal(
        title = "Create project",
        close = onDismiss,
        confirmLabel = "Create",
        enabled = !store.busy && name.isNotBlank(),
        onConfirm = { store.createProject(name, includeExample) },
    ) {
        Field(
            label = "Project name",
            value = name,
            change = { name = it },
            modifier = Modifier.fillMaxWidth().testTag("form-name"),
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(
                checked = includeExample,
                onCheckedChange = { includeExample = it },
            )
            Text("Include example tokens")
        }
    }
}

/**
 * Dialog for renaming the active project.
 */
@Composable
fun RenameProjectDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val store = remember(session) { ProjectsStore(session) }
    val fields = store.formFields("renameProject")
    val name = fields["name"] ?: store.activeProjectName
    Modal(
        title = "Rename project",
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !store.busy,
        onConfirm = { store.renameProject(name, onDismiss) },
    ) {
        Field(
            label = "Project name",
            value = name,
            change = { store.setField("renameProject", "name", it) },
            modifier = Modifier.fillMaxWidth().testTag("form-name"),
        )
    }
}

/**
 * Dialog for resolving differences and combining multiple copies of the same project.
 */
@Composable
fun CombineCopiesDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val store = remember(session) { ProjectsStore(session) }
    val plan = store.loadCombinePlan()
    val fields = store.copyMergeFields()

    when {
        plan.error != null -> {
            Modal(title = "Combine ${store.localCopiesLabel}", close = onDismiss) {
                Text(plan.error, color = MaterialTheme.colorScheme.error)
            }
        }
        plan.moves.isNotEmpty() -> {
            val allChosen = plan.moves.all { fields.containsKey(store.combineMoveKey(it.id)) }
            Modal(
                title = "Review source moves",
                close = onDismiss,
                confirmLabel = "Continue",
                enabled = !store.busy && allChosen,
                onConfirm = { store.advanceCombineMoves(plan.moves) },
            ) {
                Text("Match moved files before combining project copies.")
                plan.moves.forEach { move ->
                    val key = store.combineMoveKey(move.id)
                    val options = buildList {
                        add("__choose__" to "Choose a file")
                        if (move.separate) add("" to "Treat as deleted")
                        move.candidates.forEach { candidate -> add(candidate to candidate) }
                    }
                    SelectField(
                        label = move.from,
                        value = fields[key] ?: "__choose__",
                        options = options,
                        change = { chosen ->
                            if (chosen != "__choose__") store.setCopyMergeField(key, chosen)
                        },
                    )
                }
            }
        }
        plan.conflicts.isNotEmpty() -> {
            val allResolved = plan.conflicts.all { conflict ->
                !fields[store.combineConflictKey(conflict.id)].isNullOrEmpty()
            }
            Modal(
                title = "Resolve copy conflicts",
                close = onDismiss,
                confirmLabel = "Continue",
                enabled = !store.busy && allResolved,
                onConfirm = { store.advanceCombineConflicts(plan.conflicts) },
            ) {
                Text("Choose how to resolve conflicting edits across copies.")
                plan.conflicts.forEach { conflict ->
                    val key = store.combineConflictKey(conflict.id)
                    val customKey = store.combineConflictCustomKey(conflict.id)
                    val selected = fields[key].orEmpty()
                    SectionCard(conflict.label) {
                        conflict.options.filter { it.detail.isNotEmpty() }.forEach { option ->
                            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(
                                    option.label,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Text(option.detail, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                        SelectField(
                            label = "Resolution",
                            value = selected,
                            options = listOf("" to "Choose a definition") +
                                conflict.options.map { it.key to it.label },
                            change = { chosen ->
                                if (chosen.isNotBlank()) store.setCopyMergeField(key, chosen)
                            },
                        )
                        if (selected == "custom") {
                            Field(
                                label = "Definition",
                                value = fields[customKey] ?: conflict.customSeed,
                                change = { store.setCopyMergeField(customKey, it) },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = conflict.kind != "file",
                            )
                        }
                    }
                }
            }
        }
        else -> {
            val allFieldsSelected = plan.fields.all { item ->
                item.options.isNotEmpty() || fields.containsKey(store.combineFieldKey(item.field))
            }
            Modal(
                title = "Combine ${store.localCopiesLabel}",
                close = onDismiss,
                confirmLabel = "Combine",
                enabled = !store.busy && allFieldsSelected,
                onConfirm = { store.acceptCombined(plan.fields) },
            ) {
                val summary = if (plan.combinedName.isNotEmpty()) {
                    "${plan.combinedName} · ${plan.combinedFileCount} source files"
                } else {
                    "Combine these ${store.localCopiesLabel} into a single project copy."
                }
                Text(summary, style = MaterialTheme.typography.bodyMedium)
                plan.fields.forEach { item ->
                    val key = store.combineFieldKey(item.field)
                    val current = fields[key] ?: item.options.firstOrNull()?.key.orEmpty()
                    if (item.options.isNotEmpty()) {
                        SelectField(
                            label = item.label,
                            value = current,
                            options = item.options.map { it.key to it.label },
                            change = { store.setCopyMergeField(key, it) },
                        )
                    } else {
                        Field(
                            label = item.label,
                            value = current,
                            change = { store.setCopyMergeField(key, it) },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }
        }
    }
}

/**
 * Confirmation dialog for removing a single local/browser project copy.
 */
@Composable
fun ForgetCopyDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val store = remember(session) { ProjectsStore(session) }
    val id = store.formFields("forget")["id"].orEmpty()
    Modal(
        title = "Remove ${store.localCopyLabel}?",
        close = onDismiss,
        confirmLabel = "Remove copy",
        enabled = !store.busy && id.isNotEmpty(),
        onConfirm = { store.forgetCopy(id, onDismiss) },
    ) {
        Text(
            "Remove this ${store.localCopyLabel} and its unfinished input? " +
                "Export a recovery copy first to keep it.",
        )
    }
}

/**
 * Confirmation dialog for removing multiple local/browser project copies.
 */
@Composable
fun ForgetCopiesDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val store = remember(session) { ProjectsStore(session) }
    val ids = store.forgetCopyIds()
    Modal(
        title = "Remove ${store.localCopiesLabel}?",
        close = onDismiss,
        confirmLabel = "Remove",
        enabled = !store.busy && ids.isNotEmpty(),
        onConfirm = { store.forgetCopies(ids, onDismiss) },
    ) {
        Text(
            "Remove ${ids.size} ${store.localCopiesLabel} and their unfinished input? " +
                "Export recovery copies first to keep them.",
        )
    }
}

/**
 * Dialog for opening a GitHub repository or connecting the current project to one.
 */
@Composable
fun GitHubOpenDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val store = remember(session) { ProjectsStore(session) }
    val fields = store.formFields("github")
    val repository = fields["repository"].orEmpty()
    val root = fields["root"].orEmpty()
    val destination = fields["destination"] == "true"
    val account = store.gitHubAccount()
    val canChooseRepository = account.connected && account.repositories.isNotEmpty()
    val selectedRepository = if (repository in account.repositories) {
        repository
    } else {
        account.repositories.firstOrNull().orEmpty()
    }

    LaunchedEffect(Unit) {
        if (session.sync.sessionInfo == null && !account.loading && !account.signingIn) {
            store.refreshSession()
        }
    }
    LaunchedEffect(account.connected, selectedRepository, repository) {
        if (account.connected && selectedRepository.isNotEmpty() && repository != selectedRepository) {
            store.setField("github", "repository", selectedRepository)
        }
    }

    Modal(
        title = if (destination) "Connect repository" else "Open GitHub repository",
        close = onDismiss,
        confirmLabel = if (canChooseRepository) {
            if (destination) "Connect repository" else "Open repository"
        } else {
            null
        },
        enabled = !store.busy && selectedRepository.isNotBlank(),
        onConfirm = { store.openRepository(selectedRepository, root, destination) },
        leading = {
            if (canChooseRepository) {
                account.appInstallUrl?.takeIf { it.isNotBlank() }?.let { url ->
                    ActionButton(
                        label = "Manage access",
                        icon = "open_in_new",
                        compact = false,
                        action = { store.openUrl(url) },
                    )
                }
            }
        },
    ) {
        when {
            account.loading && !account.connected -> {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    Text("Checking GitHub session…", style = MaterialTheme.typography.bodyMedium)
                }
            }
            account.state == "forbidden" -> {
                Text(
                    text = "Your account does not have access to GitHub integration.",
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodyMedium,
                )
                Row(
                    Modifier.fillMaxWidth().padding(top = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = onDismiss, modifier = Modifier.testTag("dialog-cancel")) {
                        Text("Close")
                    }
                }
            }
            !account.connected -> {
                if (account.problem.isNotBlank()) {
                    Text(
                        text = account.problem,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                Text(
                    text = if (account.signingIn) {
                        "Complete GitHub sign-in in the popup window."
                    } else {
                        "Sign in to GitHub to see the repositories you can access."
                    },
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium,
                )
                Row(
                    Modifier.fillMaxWidth().padding(top = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = onDismiss, modifier = Modifier.testTag("dialog-cancel")) {
                        Text("Cancel")
                    }
                    if (account.problem.isNotBlank() && !account.signingIn) {
                        ActionButton(
                            label = "Retry",
                            outlined = true,
                            compact = false,
                            action = store::refreshSession,
                        )
                    }
                    ActionButton(
                        label = if (account.signingIn) "Cancel sign-in" else "Sign in to GitHub",
                        icon = "account_tree",
                        filled = !account.signingIn,
                        outlined = account.signingIn,
                        compact = false,
                        enabled = !store.busy,
                        action = { if (account.signingIn) store.cancelSignIn() else store.signIn() },
                    )
                }
            }
            account.repositories.isEmpty() -> {
                Text(
                    text = "Signed in as @${account.login}",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
                Text(
                    text = "Install the TokenFoundry GitHub App on the repositories you want to edit, " +
                        "then refresh this list.",
                    style = MaterialTheme.typography.bodyMedium,
                )
                Row(
                    Modifier.fillMaxWidth().padding(top = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = onDismiss, modifier = Modifier.testTag("dialog-cancel")) {
                        Text("Cancel")
                    }
                    ActionButton(
                        label = "Refresh",
                        icon = "sync",
                        outlined = true,
                        compact = false,
                        enabled = !account.loading,
                        action = store::refreshSession,
                    )
                    account.appInstallUrl?.takeIf { it.isNotBlank() }?.let { url ->
                        ActionButton(
                            label = "Manage repository access",
                            icon = "open_in_new",
                            filled = true,
                            compact = false,
                            action = { store.openUrl(url) },
                        )
                    }
                }
            }
            else -> {
                Text(
                    text = "Signed in as @${account.login}",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    SelectField(
                        label = "Repository",
                        value = selectedRepository,
                        options = account.repositories.map { it to it },
                        change = { store.setField("github", "repository", it) },
                        modifier = Modifier.weight(1f).testTag("form-repository"),
                    )
                    ActionIcon(
                        name = "sync",
                        label = "Refresh repositories",
                        enabled = !account.loading && !store.busy,
                        modifier = Modifier.padding(top = 6.dp),
                        action = store::refreshSession,
                    )
                }
                Field(
                    label = "Token folder (optional)",
                    value = root,
                    change = { store.setField("github", "root", it) },
                    modifier = Modifier.fillMaxWidth().testTag("form-root"),
                )
                Text(
                    text = if (destination) {
                        "Leave empty to use the repository root."
                    } else {
                        "Leave empty to scan the repository root."
                    },
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}

/**
 * Confirmation dialog for deleting a cloud workspace copy while retaining local copies.
 */
@Composable
fun DeleteCloudDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val store = remember(session) { ProjectsStore(session) }
    val fields = store.formFields("deleteCloud")
    val id = fields["id"].orEmpty()
    val name = fields["name"].orEmpty()
    Modal(
        title = "Delete cloud copy?",
        close = onDismiss,
        confirmLabel = "Delete",
        enabled = !store.busy && id.isNotEmpty(),
        onConfirm = { store.deleteCloud(id) },
    ) {
        Text("Delete the cloud copy of $name? Local copies remain. Linked Figma files lose sync access.")
    }
}
