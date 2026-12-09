@file:OptIn(
    androidx.compose.material3.ExperimentalMaterial3Api::class,
    androidx.compose.foundation.ExperimentalFoundationApi::class,
    androidx.compose.ui.ExperimentalComposeUiApi::class,
)

package com.lindstruct.foundry

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.draw.clip
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.RippleDefaults
import androidx.compose.material3.LocalRippleThemeConfiguration
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.onPointerEvent
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.Hint
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.LocalMaterialListKeyRouter
import com.lindstruct.foundry.designsystem.LocalMaterialListModalState
import com.lindstruct.foundry.designsystem.LocalShortcutUi
import com.lindstruct.foundry.designsystem.MaterialListKeyRouter
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.Notice
import com.lindstruct.foundry.designsystem.PortCommand
import com.lindstruct.foundry.designsystem.ReferenceMenu
import com.lindstruct.foundry.designsystem.ShortcutUiState
import com.lindstruct.foundry.designsystem.Symbol
import com.lindstruct.foundry.designsystem.brandColorScheme
import com.lindstruct.foundry.designsystem.foundryCodeFont
import com.lindstruct.foundry.designsystem.foundryTypography
import com.lindstruct.foundry.designsystem.letter
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.feature.changes.ChangesScreen
import com.lindstruct.foundry.feature.changes.ConflictDialog
import com.lindstruct.foundry.feature.changes.DiscardChangesDialog
import com.lindstruct.foundry.feature.changes.DiscardProposalDialog
import com.lindstruct.foundry.feature.changes.ImportChangesDialog
import com.lindstruct.foundry.feature.changes.RemoveIncomingDialog
import com.lindstruct.foundry.feature.changes.RemoveSavedInputDialog
import com.lindstruct.foundry.feature.changes.ReviewDialog
import com.lindstruct.foundry.feature.figma.CloudActionDialog
import com.lindstruct.foundry.feature.figma.FigmaInviteDialog
import com.lindstruct.foundry.feature.figma.FigmaScreen
import com.lindstruct.foundry.feature.figma.IncomingFigmaDialog
import com.lindstruct.foundry.feature.figma.PairFigmaDialog
import com.lindstruct.foundry.feature.projects.CombineCopiesDialog
import com.lindstruct.foundry.feature.projects.DeleteCloudDialog
import com.lindstruct.foundry.feature.projects.ForgetCopiesDialog
import com.lindstruct.foundry.feature.projects.ForgetCopyDialog
import com.lindstruct.foundry.feature.projects.GitHubOpenDialog
import com.lindstruct.foundry.feature.projects.NewProjectDialog
import com.lindstruct.foundry.feature.projects.OpenProjectDialog
import com.lindstruct.foundry.feature.projects.ProjectsScreen
import com.lindstruct.foundry.feature.projects.RecentFoldersDialog
import com.lindstruct.foundry.feature.projects.RenameProjectDialog
import com.lindstruct.foundry.feature.tokens.BulkValueDialog
import com.lindstruct.foundry.feature.tokens.DeleteSelectionDialog
import com.lindstruct.foundry.feature.tokens.EditTokenDialog
import com.lindstruct.foundry.feature.tokens.MetadataFieldsDialog
import com.lindstruct.foundry.feature.tokens.MoveSelectionDialog
import com.lindstruct.foundry.feature.tokens.NewGroupDialog
import com.lindstruct.foundry.feature.tokens.NewTokenDialog
import com.lindstruct.foundry.feature.tokens.PasteTokensDialog
import com.lindstruct.foundry.feature.tokens.ReferencePickerDialog
import com.lindstruct.foundry.feature.tokens.TokenContextMenuDialog
import com.lindstruct.foundry.feature.tokens.TokensScreen
import com.lindstruct.foundry.feature.tokens.openMoveSelectionDialog
import com.lindstruct.foundry.feature.tokens.openNewTokenDialog
import com.lindstruct.foundry.feature.variants.CompareContextsDialog
import com.lindstruct.foundry.feature.variants.ResolverEntryDialog
import com.lindstruct.foundry.feature.variants.ResolverOrderDialog
import com.lindstruct.foundry.feature.variants.SetPathDialog
import com.lindstruct.foundry.feature.variants.VariantSetupDialog
import com.lindstruct.foundry.feature.variants.VariantsScreen
import com.lindstruct.foundry.feature.workspace.AddSourcesDialog
import com.lindstruct.foundry.feature.workspace.DeleteSourceDialog
import com.lindstruct.foundry.feature.workspace.DisconnectFolderDialog
import com.lindstruct.foundry.feature.workspace.FolderUpdates
import com.lindstruct.foundry.feature.workspace.NewSourceDialog
import com.lindstruct.foundry.feature.workspace.SourceFileDialog
import com.lindstruct.foundry.feature.workspace.SourcePathDialog
import com.lindstruct.foundry.feature.workspace.WorkspaceIssuesDialog
import com.lindstruct.foundry.feature.workspace.WorkspaceScreen
import com.lindstruct.foundry.model.Column
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.string
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray

/** Thin top-level application shell wiring navigation, chrome, shortcuts, and feature screens. */
@Composable
fun FoundryApp(session: FoundrySession) {
    val shortcuts = remember(session) {
        ShortcutUiState().apply {
            onToggleKeyTips = {
                keyboardNavigation = true
                if (session.dialog == null && session.reviews.pending == null && session.reviews.conflict == null) {
                    keyTips = !keyTips
                    tipGroup = null
                }
            }
        }
    }
    val listModalState: () -> Boolean = remember(session) {
        {
            session.dialog != null ||
                session.reviews.pending != null ||
                session.reviews.conflict != null ||
                session.sync.incomingReview != null
        }
    }
    val listKeys = remember(session) { MaterialListKeyRouter().also { it.modalOpen = listModalState } }
    val gridFocus = remember { FocusRequester() }

    LaunchedEffect(session.focusEpoch) {
        if (session.focusEpoch > 0) {
            if (session.focusAfterDialog) withFrameNanos { }
            try {
                gridFocus.requestFocus()
            } catch (_: Exception) {
            }
        }
    }

    DisposableEffect(session, listKeys, shortcuts) {
        session.platform.bindKeyTips(
            handler = shortcuts.onToggleKeyTips,
            key = { key, command, shift -> handleAccessKey(session, shortcuts, key, command, shift) },
        )
        session.platform.bindListKeys { key, down, command, shift, repeat ->
            listKeys.key(key, command, shift, down, repeat)
        }
        onDispose {
            session.platform.bindKeyTips({}, { _, _, _ -> false })
            session.platform.bindListKeys { _, _, _, _, _ -> false }
        }
    }

    LaunchedEffect(session.repo.ready) {
        if (session.repo.ready) session.sync.refreshSession()
    }

    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(session.repo.message) {
        val message = session.repo.message
        if (message.isNotEmpty()) {
            snackbar.showSnackbar(message, withDismissAction = true, duration = SnackbarDuration.Short)
            if (session.repo.message == message) session.repo.notify("")
        }
    }

    var altTap by remember { mutableStateOf(false) }
    LaunchedEffect(session.repo.project?.id, session.repo.project?.cloud?.string("id")) {
        var delayMs = 5_000L
        var wasForeground = session.repo.platform.isForeground
        while (true) {
            delay(delayMs)
            val foreground = session.repo.platform.isForeground
            if (!foreground || !session.repo.platform.online) {
                wasForeground = foreground
                continue
            }
            if (!wasForeground) {
                delayMs = 5_000L
            }
            wasForeground = true
            val ok = session.sync.pollCloud()
            delayMs = if (ok) 5_000L else (delayMs * 2).coerceAtMost(60_000L)
        }
    }

    MaterialTheme(
        colorScheme = brandColorScheme(session.repo.preferences.dark),
        typography = foundryTypography(),
    ) {
        CompositionLocalProvider(
            LocalCodeFont provides foundryCodeFont(),
            LocalRippleThemeConfiguration provides RippleDefaults.InsetFocusRingThemeConfiguration,
            LocalShortcutUi provides shortcuts,
            LocalMaterialListModalState provides listModalState,
            LocalMaterialListKeyRouter provides listKeys,
        ) {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surfaceContainer) {
                Box(
                    Modifier
                        .fillMaxSize()
                        .onPointerEvent(PointerEventType.Press, PointerEventPass.Initial) { event ->
                            shortcuts.keyboardNavigation = false
                            shortcuts.dismissKeyTips()
                            val point = event.changes.firstOrNull()?.position
                            val insideInline = point != null &&
                                session.inlineHitTest?.invoke(point.x, point.y) == true
                            if (session.inline != null &&
                                session.dialog == null &&
                                !insideInline &&
                                !session.finishInline()
                            ) {
                                event.changes.forEach { it.consume() }
                            }
                        }
                        .onPreviewKeyEvent { event ->
                            if (event.type == KeyEventType.KeyDown) shortcuts.keyboardNavigation = true
                            if (event.key == Key.AltLeft || event.key == Key.AltRight) {
                                if (event.type == KeyEventType.KeyDown) {
                                    altTap = !event.isCtrlPressed && !event.isMetaPressed && !event.isShiftPressed
                                    altTap
                                } else if (altTap && session.dialog == null && session.reviews.pending == null) {
                                    shortcuts.keyTips = !shortcuts.keyTips
                                    shortcuts.tipGroup = null
                                    altTap = false
                                    true
                                } else {
                                    false
                                }
                            } else if (event.type != KeyEventType.KeyDown) {
                                false
                            } else {
                                altTap = false
                                val mapped = when (event.key) {
                                    Key.Escape -> "Escape"
                                    Key.Tab -> "Tab"
                                    else -> event.letter()
                                }
                                !event.isAltPressed && handleAccessKey(
                                    session = session,
                                    shortcuts = shortcuts,
                                    key = mapped,
                                    command = event.isCtrlPressed || event.isMetaPressed,
                                    shift = event.isShiftPressed,
                                )
                            }
                        }
                        .onKeyEvent { event ->
                            val noModal = session.dialog == null &&
                                session.reviews.pending == null &&
                                session.reviews.conflict == null &&
                                session.sync.incomingReview == null &&
                                session.inline == null
                            if (event.type == KeyEventType.KeyDown &&
                                event.key == Key.Escape &&
                                !event.isAltPressed &&
                                !event.isCtrlPressed &&
                                !event.isMetaPressed &&
                                !shortcuts.keyTips &&
                                shortcuts.menuTarget == null &&
                                session.repo.project != null &&
                                session.route == WorkspaceRoute.Tokens &&
                                !session.gridFocused &&
                                noModal
                            ) {
                                if (session.repo.project?.grid?.path.isNullOrEmpty()) {
                                    session.rows.firstOrNull()?.path?.let { session.select(it, Column.Name) }
                                }
                                session.returnToGrid()
                                true
                            } else {
                                false
                            }
                        },
                ) {
                    if (!session.repo.ready) {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator()
                        }
                    } else if (session.repo.project == null) {
                        ProjectsScreen(session, Modifier.fillMaxSize())
                    } else {
                        WorkspaceShell(session, shortcuts, gridFocus)
                    }
                    SnackbarHost(
                        hostState = snackbar,
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(start = 16.dp, end = 16.dp, bottom = 48.dp)
                            .widthIn(max = 560.dp)
                            .fillMaxWidth()
                            .testTag("snackbar-host"),
                    ) { data ->
                        Snackbar(data, Modifier.testTag("snackbar"))
                    }
                    FoundryDialogs(session)
                }
            }
        }
    }
}

@Composable
private fun WorkspaceShell(
    session: FoundrySession,
    shortcuts: ShortcutUiState,
    gridFocus: FocusRequester,
) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val narrow = maxWidth < 768.dp
        Column {
            Row(Modifier.weight(1f)) {
                if (!narrow) {
                    NavigationRail(
                        modifier = Modifier.testTag("workspace-rail").width(96.dp).fillMaxHeight(),
                        containerColor = Color.Transparent,
                    ) {
                        Spacer(Modifier.height(32.dp))
                        WorkspaceRoute.entries.forEach { entry ->
                            Hint(entry.keyTip) {
                                NavigationRailItem(
                                    selected = session.route == entry,
                                    onClick = { session.route = entry },
                                    icon = {
                                        Symbol(
                                            name = entry.icon,
                                            modifier = Modifier.size(24.dp),
                                            filled = session.route == entry,
                                        )
                                    },
                                    label = { Text(entry.label, style = MaterialTheme.typography.labelMedium) },
                                    modifier = Modifier.height(68.dp).testTag("nav-${entry.routeKey}"),
                                )
                            }
                        }
                        Spacer(Modifier.weight(1f))
                        ActionIcon(
                            name = if (session.repo.preferences.dark) "light_mode" else "dark_mode",
                            label = if (session.repo.preferences.dark) "Use light theme" else "Use dark theme",
                            modifier = Modifier.padding(bottom = 16.dp),
                            action = { session.repo.updatePreferences { it.copy(dark = !it.dark) } },
                        )
                    }
                }
                Column(Modifier.weight(1f).fillMaxHeight().padding(end = 8.dp)) {
                    Header(session, shortcuts)
                    FolderUpdates(session)
                    if (session.repo.recovery.pendingProposal != null) {
                        Notice("Linked changes apply to matching tokens in this project.") {
                            ActionButton("Dismiss", action = session.reviews::discardLaunchProposal)
                            ActionButton("Review linked changes", action = session.reviews::reviewLaunchProposal)
                        }
                    }
                    if (session.repo.storageProblem.isNotEmpty()) {
                        Notice(session.repo.storageProblem, error = true) {
                            val recoveryLabel = if (session.platform.isWeb) {
                                "Download work"
                            } else {
                                session.repo.text.recoveryAction
                            }
                            ActionButton(
                                label = recoveryLabel,
                                action = session.repo::downloadRecovery,
                            )
                            ActionButton("Review newer copy", action = session.repo::loadLatestRecovery)
                        }
                    }
                    Box(Modifier.weight(1f).fillMaxWidth()) {
                        when (session.route) {
                            WorkspaceRoute.Tokens -> TokensScreen(
                                session = session,
                                gridFocusRequester = gridFocus,
                                onOpenDetails = session::showInspector,
                                modifier = Modifier.fillMaxSize(),
                            )
                            WorkspaceRoute.Variants -> VariantsScreen(session, Modifier.fillMaxSize())
                            WorkspaceRoute.Workspace -> WorkspaceScreen(session, Modifier.fillMaxSize())
                            WorkspaceRoute.Changes -> ChangesScreen(session, Modifier.fillMaxSize())
                            WorkspaceRoute.Figma -> FigmaScreen(session, Modifier.fillMaxSize())
                        }
                        if (session.repo.busy) {
                            LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp).align(Alignment.TopCenter))
                        }
                    }
                    Footer(session)
                }
            }
            if (narrow) {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainer) {
                    WorkspaceRoute.entries.forEach { entry ->
                        NavigationBarItem(
                            selected = session.route == entry,
                            onClick = { session.route = entry },
                            icon = {
                                Symbol(
                                    name = entry.icon,
                                    modifier = Modifier.size(24.dp),
                                    filled = session.route == entry,
                                )
                            },
                            label = { Text(entry.label) },
                            modifier = Modifier.testTag("nav-${entry.routeKey}"),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun Header(session: FoundrySession, shortcuts: ShortcutUiState) {
    val dirty = session.repo.view?.hasChanges == true
    val onTokens = session.route == WorkspaceRoute.Tokens
    val selected = session.repo.project?.grid?.checked?.isNotEmpty() == true && !session.repo.busy && onTokens
    val nonManifestFiles = session.repo.project?.history?.current?.files
        ?.filter { !it.path.endsWith("foundry.project.json") }
        .orEmpty()
    val busy = session.repo.busy

    fun command(
        name: String,
        icon: String,
        enabled: Boolean = !busy,
        shortcut: String = "",
        action: () -> Unit,
    ) = PortCommand(name, icon, enabled, shortcut = shortcut, action = action)

    Row(
        Modifier.fillMaxWidth().testTag("workspace-header").height(48.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ReferenceMenu(
            label = "File",
            sections = listOf(
                listOf(
                    command("New project…", "add") { session.showDialog(DialogState.NewProject) },
                    command("Open project…", "folder_open") { session.showDialog(DialogState.OpenProject) },
                    command("Close project", "close") { session.activate(null) },
                ),
                if (!session.platform.isWeb) {
                    listOf(
                        command("Recent folders…", "folder_open", session.repo.recovery.recentFolders.isNotEmpty()) {
                            session.showDialog(DialogState.RecentFolders)
                        },
                    )
                } else {
                    emptyList()
                },
                listOf(
                    command("Add tokens…", "file_open") { session.openFiles(add = true) },
                    command("Import token changes…", "file_open") { session.showDialog(DialogState.ImportChanges) },
                ),
                listOf(
                    command("Save", "archive", shortcut = "Ctrl+S") { session.reviews.reviewForSave() },
                    command("${session.repo.text.projectArchiveAction}…", "download") {
                        session.reviews.export("archive")
                    },
                    command("Review changes", "compare_arrows", dirty) { session.route = WorkspaceRoute.Changes },
                    command("Export JSON changes (.json)", "difference", dirty) {
                        session.reviews.export("proposalExport")
                    },
                    command("Export patch (.patch)", "difference", dirty) { session.reviews.export("patch") },
                    command("Export token JSON", "download", nonManifestFiles.size == 1) {
                        nonManifestFiles.firstOrNull()?.let(session.reviews::downloadSource)
                    },
                ),
                if (session.repo.project?.resolver != null) {
                    listOf(
                        command("Export sources (.zip)", "archive") { session.reviews.export("editableSources") },
                        command("Export resolved JSON", "download", session.repo.view?.contextErrors.isNullOrEmpty()) {
                            session.reviews.export("resolvedExport")
                        },
                    )
                } else {
                    emptyList()
                },
            ),
        )
        ReferenceMenu(
            label = "Edit",
            sections = listOf(
                listOf(
                    command(
                        "Undo",
                        "undo",
                        session.repo.project?.history?.past?.isNotEmpty() == true,
                        shortcut = "Ctrl+Z",
                    ) { session.repo.undo() },
                    command(
                        "Redo",
                        "redo",
                        session.repo.project?.history?.future?.isNotEmpty() == true,
                        shortcut = "Ctrl+Shift+Z",
                    ) { session.repo.redo() },
                ),
                listOf(
                    command("New token", "add", onTokens && session.creationFiles.isNotEmpty()) {
                        openNewTokenDialog(session)
                    },
                    command("New group", "create_new_folder", onTokens) {
                        openNewTokenDialog(session, group = true)
                    },
                    command("Add group value", "add_circle", onTokens && !session.repo.project?.group.isNullOrEmpty()) {
                        openNewTokenDialog(session, root = true)
                    },
                ),
                listOf(
                    command("Edit token", "edit", onTokens) { session.showInspector() },
                    command("Move…", "swap_horiz", selected) { openMoveSelectionDialog(session, "move") },
                    command("Duplicate…", "content_copy", selected) { openMoveSelectionDialog(session, "duplicate") },
                    command("Delete…", "delete", selected) {
                        session.showDialog(
                            DialogState.DeleteSelection,
                            mapOf("paths" to session.selection.joinToString(",")),
                        )
                    },
                ),
                listOf(
                    command(
                        "Copy tokens",
                        "content_copy",
                        session.selection.isNotEmpty() && session.repo.project?.resolver == null,
                        shortcut = "Ctrl+C",
                    ) { session.copy() },
                    command(
                        "Paste into group…",
                        "content_paste",
                        session.repo.project?.resolver == null,
                        shortcut = "Ctrl+V",
                    ) { session.paste() },
                ),
            ),
        )
        ReferenceMenu(
            label = "View",
            sections = listOf(
                listOf(
                    command(
                        if (session.groupsOpen) "Hide groups" else "Show groups",
                        if (session.groupsOpen) "left_panel_close" else "left_panel_open",
                        onTokens,
                    ) { session.setGroupsOpen(!session.groupsOpen) },
                    command(
                        if (session.inspector) "Hide token details" else "Show token details",
                        "right_panel_open",
                        onTokens,
                    ) { session.setInspectorOpen(!session.inspector) },
                ),
                listOf(
                    command("Compare variants", "compare_arrows", session.repo.project?.resolver != null) {
                        session.route = WorkspaceRoute.Variants
                        session.showDialog(DialogState.CompareContexts)
                    },
                    command(
                        "Workspace issues",
                        "error",
                        session.repo.view?.diagnostics?.isNotEmpty() == true ||
                            session.repo.view?.rows?.any { it.issue.isNotEmpty() } == true,
                    ) { session.showDialog(DialogState.WorkspaceIssues) },
                ),
                listOf(
                    command(
                        if (session.repo.preferences.dark) "Use light theme" else "Use dark theme",
                        if (session.repo.preferences.dark) "light_mode" else "dark_mode",
                    ) { session.repo.updatePreferences { it.copy(dark = !it.dark) } },
                ),
            ),
        )
        ReferenceMenu(
            label = "Help",
            sections = listOfNotNull(
                listOf(
                    command("Keyboard shortcuts", "keyboard") { session.showDialog(DialogState.Shortcuts) },
                    command("Show key tips", "keyboard_command_key") { shortcuts.keyTips = true },
                ),
                if (!session.platform.isWeb) {
                    listOf(
                        command("Settings…", "settings") {
                            session.showDialog(
                                DialogState.Settings,
                                mapOf("apiBase" to session.repo.recovery.apiBase),
                            )
                        },
                    )
                } else {
                    null
                },
            ),
        )
        Spacer(Modifier.weight(1f))
        if (session.route != WorkspaceRoute.Changes) {
            Button(
                onClick = { session.route = WorkspaceRoute.Changes },
                enabled = dirty ||
                    (session.repo.project?.cloud?.get("incoming") as? JsonArray)?.isNotEmpty() == true,
                modifier = Modifier.height(32.dp).testTag("review-changes-top"),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = MaterialTheme.colorScheme.tertiary,
                    contentColor = MaterialTheme.colorScheme.onTertiary,
                ),
            ) {
                Text("Review changes")
            }
        }
    }
}

@Composable
private fun Footer(session: FoundrySession) {
    val project = session.repo.project
    val dirty = session.repo.view?.hasChanges == true
    val statusText = when {
        project?.destination == null && project?.repository == null -> session.repo.text.localOnly
        dirty -> "Unsaved changes"
        else -> "Project saved"
    }
    FlowRow(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        TextButton(
            onClick = { session.route = WorkspaceRoute.Workspace },
            modifier = Modifier.height(28.dp).testTag("project-name"),
            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
        ) {
            Text(project?.history?.current?.name.orEmpty(), maxLines = 1)
        }
        Box(
            Modifier
                .size(3.dp)
                .clip(CircleShape)
                .background(MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.65f)),
        )
        Text(
            text = statusText,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        project?.let { FooterServiceIndicators(session, it) }
    }
}

@Composable
private fun FoundryDialogs(session: FoundrySession) {
    session.sync.incomingReview?.let {
        IncomingFigmaDialog(session)
        return
    }
    session.reviews.pending?.let { pending ->
        ReviewDialog(session, pending)
        return
    }
    session.reviews.conflict?.let { conflict ->
        ConflictDialog(session, conflict)
        return
    }
    val state = session.dialog ?: return
    val close: () -> Unit = session::dismissDialog
    when (state) {
        DialogState.OpenProject -> OpenProjectDialog(session, close)
        DialogState.RecentFolders -> RecentFoldersDialog(session, close)
        DialogState.NewProject -> NewProjectDialog(session, close)
        DialogState.RenameProject -> RenameProjectDialog(session, close)
        DialogState.NewToken -> NewTokenDialog(session, close)
        DialogState.NewGroup -> NewGroupDialog(session, close)
        is DialogState.EditToken -> EditTokenDialog(session, state.path, close)
        is DialogState.EditSource -> SourceFileDialog(session, state.file, state.largeFileConfirmed, close)
        DialogState.AddSources -> AddSourcesDialog(session, close)
        DialogState.ImportChanges -> ImportChangesDialog(session, close)
        DialogState.Metadata -> MetadataFieldsDialog(session, close)
        is DialogState.BulkEdit -> BulkValueDialog(session, state.kind, close)
        is DialogState.MoveSelection -> MoveSelectionDialog(session, state.operation, close)
        DialogState.DeleteSelection -> DeleteSelectionDialog(session, close)
        DialogState.PasteTokens -> PasteTokensDialog(session, close)
        DialogState.ReferencePicker -> ReferencePickerDialog(session, close)
        DialogState.NewSource -> NewSourceDialog(session, close)
        DialogState.SourcePath -> SourcePathDialog(session, close)
        DialogState.DeleteSource -> DeleteSourceDialog(session, close)
        DialogState.NewResolver -> VariantSetupDialog(session, close)
        DialogState.ResolverEntry -> ResolverEntryDialog(session, close)
        DialogState.ResolverOrder -> ResolverOrderDialog(session, close)
        DialogState.SetPath -> SetPathDialog(session, close)
        DialogState.CompareContexts -> CompareContextsDialog(session, close)
        DialogState.GitHubOpen -> GitHubOpenDialog(session, close)
        DialogState.PairFigma -> PairFigmaDialog(session, close)
        DialogState.FigmaInvite -> FigmaInviteDialog(session, close)
        DialogState.CombineCopies -> CombineCopiesDialog(session, close)
        DialogState.WorkspaceIssues -> WorkspaceIssuesDialog(session, close)
        DialogState.Shortcuts -> ShortcutsDialog(close)
        DialogState.Settings -> SettingsDialog(session, close)
        DialogState.TokenContextMenu -> TokenContextMenuDialog(session, close)
        DialogState.DisconnectFolder -> DisconnectFolderDialog(session, close)
        DialogState.DiscardChanges -> DiscardChangesDialog(session, close)
        DialogState.DiscardProposal -> DiscardProposalDialog(session, close)
        DialogState.DeleteCloud -> DeleteCloudDialog(session, close)
        DialogState.ForgetCopy -> ForgetCopyDialog(session, close)
        DialogState.ForgetCopies -> ForgetCopiesDialog(session, close)
        DialogState.CloudAction -> CloudActionDialog(session, close)
        DialogState.RemoveSavedInput -> RemoveSavedInputDialog(session, close)
        DialogState.RemoveIncoming -> RemoveIncomingDialog(session, close)
    }
}

@Composable
private fun ShortcutsDialog(close: () -> Unit) {
    val entries = listOf(
        "Alt" to "Show or hide key tips",
        "Arrow keys" to "Move between grid cells or group items",
        "Enter / F2" to "Edit selected cell inline",
        "Tab / Enter" to "Commit inline edit and advance",
        "Escape" to "Cancel inline edit or close modal",
        "Space" to "Toggle row selection checkbox",
        "Delete" to "Delete selected tokens",
        "Ctrl/Cmd + C / X / V" to "Copy, cut, or paste tokens",
        "Ctrl/Cmd + D" to "Duplicate selected tokens",
        "Ctrl/Cmd + F or /" to "Search tokens",
        "Ctrl/Cmd + Z / Shift + Z" to "Undo or redo changes",
        "Ctrl/Cmd + S" to "Review and save changes",
    )
    Modal(title = "Keyboard shortcuts", close = close) {
        entries.forEach { (keys, label) ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(keys, style = MaterialTheme.typography.labelLarge, modifier = Modifier.width(180.dp))
                Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun SettingsDialog(session: FoundrySession, close: () -> Unit) {
    val defaultBase = session.platform.defaultApiBase
    val raw = session.repo.form("settings")["apiBase"] ?: session.repo.recovery.apiBase
    val trimmed = raw.trim()
    val valid = trimmed.isEmpty() ||
        ((trimmed.startsWith("http://") || trimmed.startsWith("https://")) && trimmed.none { it.isWhitespace() })
    Modal(
        title = "Settings",
        close = close,
        confirmLabel = "Save",
        enabled = !session.repo.busy && valid,
        secondary = {
            TextButton(onClick = { session.repo.setField("settings", "apiBase", defaultBase) }) {
                Text("Reset to default")
            }
        },
        onConfirm = {
            val next = trimmed.trimEnd('/').ifEmpty { defaultBase }
            session.sync.setApiBase(next)
            session.sync.refreshSession()
            session.sync.listCloud()
            session.repo.notify("Backend URL updated")
            close()
        },
    ) {
        Field(
            label = "Backend URL",
            value = raw,
            change = { session.repo.setField("settings", "apiBase", it) },
            modifier = Modifier.fillMaxWidth().testTag("form-api-base"),
            error = !valid,
            linkHighlight = true,
        )
        Text(
            "Default: $defaultBase. Set to http://localhost:5173 when running a local Worker.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
