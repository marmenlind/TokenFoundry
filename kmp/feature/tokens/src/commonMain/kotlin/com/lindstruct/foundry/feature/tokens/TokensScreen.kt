@file:OptIn(
    androidx.compose.material3.ExperimentalMaterial3Api::class,
    androidx.compose.foundation.ExperimentalFoundationApi::class,
    androidx.compose.ui.ExperimentalComposeUiApi::class,
)

package com.lindstruct.foundry.feature.tokens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.foundation.focusGroup
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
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
import androidx.compose.ui.input.pointer.PointerKeyboardModifiers
import androidx.compose.ui.input.pointer.isCtrlPressed
import androidx.compose.ui.input.pointer.isMetaPressed
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.isShiftPressed
import androidx.compose.ui.input.pointer.onPointerEvent
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.CollectionItemInfo
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.collectionItemInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.Choice
import com.lindstruct.foundry.designsystem.GroupList
import com.lindstruct.foundry.designsystem.Hint
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.MaterialListState
import com.lindstruct.foundry.designsystem.PortCommand
import com.lindstruct.foundry.designsystem.ReferenceMenu
import com.lindstruct.foundry.designsystem.SearchField
import com.lindstruct.foundry.designsystem.Symbol
import com.lindstruct.foundry.designsystem.ToolbarHint
import com.lindstruct.foundry.designsystem.GridCheckbox
import com.lindstruct.foundry.designsystem.horizontalResizePointer
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.runtime.formatCompactValue
import com.lindstruct.foundry.model.Column
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.GridState
import com.lindstruct.foundry.model.KeyStroke
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.defaultValue
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.tokenTypes
import com.lindstruct.foundry.model.wireJson
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/** Main token workspace with group sidebar, filter/toolbar controls, virtualized grid, and inspector. */
@Composable
fun TokensScreen(
    session: FoundrySession,
    gridFocusRequester: FocusRequester,
    onOpenDetails: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val project = session.repo.project
    val view = session.repo.view
    val prefs = session.repo.currentUiPrefs
    val projectId = project?.id
    var groupPaneWidth by remember(projectId) { mutableStateOf(prefs.groupPaneWidth) }
    var inspectorPaneWidth by remember(projectId) { mutableStateOf(prefs.inspectorPaneWidth) }
    LaunchedEffect(prefs.groupPaneWidth) { groupPaneWidth = prefs.groupPaneWidth }
    LaunchedEffect(prefs.inspectorPaneWidth) { inspectorPaneWidth = prefs.inspectorPaneWidth }

    val searchFocus = remember { FocusRequester() }
    val controlsFocus = remember { FocusRequester() }
    val detailsFocus = remember { FocusRequester() }
    val bulkFocus = remember { FocusRequester() }
    val structureFocus = remember { FocusRequester() }

    LaunchedEffect(session.focusTarget) {
        when (session.focusTarget) {
            "search" -> searchFocus.requestFocus()
            "controls" -> controlsFocus.requestFocus()
            "bulk" -> bulkFocus.requestFocus()
            "structure" -> structureFocus.requestFocus()
            "details" -> {
                withFrameNanos { }
                detailsFocus.requestFocus()
            }
        }
        if (session.focusTarget !in listOf("groups", "inspector")) {
            session.focusTarget = null
        }
    }

    BoxWithConstraints(modifier.fillMaxWidth()) {
        val compact = maxWidth < 672.dp
        LaunchedEffect(compact) {
            if (compact) {
                session.repo.updateProjectPrefs(persistDisk = false) { it.copy(groupsVisible = false) }
            }
        }
        LaunchedEffect(session.focusTarget) {
            if (compact && session.focusTarget == "groups") {
                session.setGroupsOpen(true)
            }
        }
        if (compact && session.groupsOpen) {
            ModalBottomSheet(onDismissRequest = { session.setGroupsOpen(false) }) {
                GroupTree(session, Modifier.fillMaxWidth().height(480.dp))
            }
        }

        val maxInspector = (maxWidth.value - (if (session.groupsOpen) 216f else 0f) - 260f - 16f)
            .coerceIn(280f, 600f)
        val shownInspector = inspectorPaneWidth.coerceIn(280f, maxInspector)
        val maxGroups = (maxWidth.value - (if (session.inspector) shownInspector else 0f) - 260f - 16f)
            .coerceIn(216f, 600f)
        val shownGroups = groupPaneWidth.coerceIn(216f, maxGroups)

        Row(Modifier.fillMaxSize()) {
            if (session.groupsOpen && !compact) {
                GroupTree(
                    session = session,
                    modifier = Modifier
                        .testTag("groups-pane")
                        .width(shownGroups.dp)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(16.dp))
                        .background(MaterialTheme.colorScheme.surfaceContainerLow),
                )
                PaneHandle(
                    label = "Resize groups pane",
                    onDragEnd = {
                        session.repo.updateProjectPrefs { it.copy(groupPaneWidth = groupPaneWidth) }
                    },
                ) { delta ->
                    groupPaneWidth = (groupPaneWidth + delta).coerceIn(216f, 600f)
                }
            }

            if (!compact || !session.inspector) {
                Column(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .testTag("workspace-main")
                        .clip(RoundedCornerShape(16.dp))
                        .background(MaterialTheme.colorScheme.surface),
                ) {
                    val showTypeFilter = !view?.rows.isNullOrEmpty() || !project?.typeFilter.isNullOrEmpty()
                    val resolverFiles = remember(view?.resolvers) {
                        view?.resolvers.orEmpty().mapTo(HashSet()) { it.file }
                    }
                    val sourceFileChoices = remember(project?.history?.current?.files, resolverFiles) {
                        project?.history?.current?.files.orEmpty()
                            .map { it.path }
                            .filter { !it.endsWith("foundry.project.json") && it !in resolverFiles }
                    }
                    val quickFilterChoices = listOf(
                        "" to "All",
                        "aliases" to "Aliases",
                        "deprecated" to "Deprecated",
                        "overrides" to "Overrides",
                        "inherited" to "Inherited",
                    )
                    val quickFilterLabel = quickFilterChoices.find { it.first == project?.quickFilter.orEmpty() }
                        ?.second ?: "All"
                    BoxWithConstraints(Modifier.fillMaxWidth()) {
                        val rightClusterReserve = if (showTypeFilter) 480.dp else 312.dp
                        val headingLimit = if (maxWidth >= 660.dp) maxWidth - rightClusterReserve else maxWidth - 16.dp
                        val searchWidth = minOf(220.dp, maxWidth - 16.dp)
                        FlowRow(
                            Modifier
                                .fillMaxWidth()
                                .focusRequester(controlsFocus)
                                .focusGroup()
                                .semantics { contentDescription = "Token controls" }
                                .heightIn(min = 46.dp)
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                            itemVerticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(
                                Modifier.widthIn(max = headingLimit),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                ActionIcon(
                                    name = if (session.groupsOpen) "left_panel_close" else "left_panel_open",
                                    label = if (session.groupsOpen) "Hide groups" else "Show groups",
                                    action = { session.setGroupsOpen(!session.groupsOpen) },
                                )
                                Hint("C", Modifier.weight(1f, fill = false)) {
                                    Text(
                                        text = project?.group?.ifEmpty { "All tokens" }.orEmpty(),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        style = MaterialTheme.typography.titleSmall,
                                    )
                                }
                                ActionButton(
                                    label = if (project?.resolver == null) {
                                        "Set up variants"
                                    } else {
                                        "Manage variants"
                                    },
                                    action = {
                                        if (project?.resolver == null) {
                                            session.showDialog(DialogState.NewResolver)
                                        } else {
                                            session.route = WorkspaceRoute.Variants
                                        }
                                    },
                                )
                            }
                            if (!compact) {
                                FlowRow(
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    itemVerticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (showTypeFilter) {
                                        Choice(
                                            label = "Type",
                                            selected = project?.typeFilter.orEmpty(),
                                            choices = listOf("") + tokenTypes,
                                            change = session::setType,
                                            modifier = Modifier.testTag("type-filter"),
                                        )
                                        Choice(
                                            label = "Filter",
                                            selected = quickFilterLabel,
                                            choices = quickFilterChoices.map { it.second },
                                            change = { label ->
                                                val mapped = quickFilterChoices
                                                    .find { it.second == label }
                                                    ?.first
                                                    .orEmpty()
                                                session.setQuickFilter(mapped)
                                            },
                                            modifier = Modifier.testTag("quick-filter"),
                                        )
                                        if (sourceFileChoices.size > 1) {
                                            Choice(
                                                label = "File",
                                                selected = project?.fileFilter.orEmpty(),
                                                choices = listOf("") + sourceFileChoices,
                                                change = session::setFileFilter,
                                                modifier = Modifier.testTag("file-filter"),
                                            )
                                        }
                                    }
                                    Hint("S") {
                                        SearchField(
                                            value = project?.query.orEmpty(),
                                            label = "Search tokens",
                                            change = session::setQuery,
                                            modifier = Modifier.width(searchWidth),
                                            fieldModifier = Modifier
                                                .focusRequester(searchFocus)
                                                .testTag("search"),
                                        )
                                    }
                                }
                            }
                        }
                    }
                    if (compact) {
                        Column(
                            Modifier.fillMaxWidth().padding(8.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            SearchField(
                                value = project?.query.orEmpty(),
                                label = "Search tokens",
                                change = session::setQuery,
                                modifier = Modifier.fillMaxWidth(),
                                fieldModifier = Modifier.focusRequester(searchFocus).testTag("search"),
                            )
                            if (showTypeFilter) {
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Choice(
                                        label = "Type",
                                        selected = project?.typeFilter.orEmpty(),
                                        choices = listOf("") + tokenTypes,
                                        change = session::setType,
                                        modifier = Modifier.testTag("type-filter"),
                                    )
                                    Choice(
                                        label = "Filter",
                                        selected = quickFilterLabel,
                                        choices = quickFilterChoices.map { it.second },
                                        change = { label ->
                                            val mapped = quickFilterChoices.find { it.second == label }?.first.orEmpty()
                                            session.setQuickFilter(mapped)
                                        },
                                        modifier = Modifier.testTag("quick-filter"),
                                    )
                                }
                            }
                        }
                    }

                    val resolverConfig = view?.resolvers?.find { it.file == project?.resolver }
                    if (resolverConfig != null) {
                        FlowRow(
                            Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            val setChoices = listOf("All tokens") + resolverConfig.sets +
                                resolverConfig.modifiers.flatMap { option ->
                                    option.contexts.map { "${option.name} / $it" }
                                }
                            Choice(
                                label = "Edit set",
                                selected = project?.editingSet.orEmpty().ifEmpty { "All tokens" },
                                choices = setChoices,
                                change = { session.chooseEditingSet(if (it == "All tokens") "" else it) },
                            )
                            resolverConfig.modifiers.forEach { option ->
                                Choice(
                                    label = "Preview",
                                    selected = project?.contexts?.get(option.name) ?: option.defaultContext,
                                    choices = option.contexts,
                                    change = { session.chooseContext(option.name, it) },
                                )
                            }
                        }
                    }

                    HorizontalDivider()
                    val checked = session.selection.isNotEmpty()
                    val hasCheckedBoxes = project?.grid?.checked?.isNotEmpty() == true
                    val busy = session.repo.busy
                    val unresolvedCount = remember(view?.revision) {
                        view?.rows?.count { it.issue.isNotEmpty() } ?: 0
                    }
                    FlowRow(
                        Modifier
                            .fillMaxWidth()
                            .testTag("token-toolbar")
                            .padding(horizontal = 8.dp, vertical = 4.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                        itemVerticalAlignment = Alignment.CenterVertically,
                    ) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(2.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                            itemVerticalAlignment = Alignment.CenterVertically,
                        ) {
                            val diagnostics = view?.diagnostics.orEmpty()
                            if (diagnostics.isNotEmpty()) {
                                ActionButton("Issues (${diagnostics.size})", "error") {
                                    session.showDialog(DialogState.WorkspaceIssues)
                                }
                            }
                            if (unresolvedCount > 0) {
                                ActionButton(
                                    label = "Unresolved ($unresolvedCount)",
                                    icon = "error",
                                    outlined = true,
                                    selected = project?.onlyUnresolved == true,
                                    action = session::toggleUnresolved,
                                )
                            }
                            val bulkFields = listOf(
                                "Rename" to "text_fields",
                                "Value" to "tune",
                                "Type" to "category",
                                "Description" to "description",
                            )
                            val bulkColumns = listOf(Column.Name, Column.Value, Column.Type, Column.Description)
                            val bulkTips = listOf("R", "V", "T", "D")
                            bulkFields.forEachIndexed { index, (label, icon) ->
                                Hint(if (label == "Rename") "B" else "") {
                                    ToolbarHint("bulk", bulkTips[index]) {
                                        val buttonModifier = (if (label == "Rename") {
                                            Modifier.focusRequester(bulkFocus)
                                        } else {
                                            Modifier
                                        }).semantics {
                                            contentDescription = if (label == "Rename") {
                                                label
                                            } else {
                                                "Change ${label.lowercase()}"
                                            }
                                        }
                                        ActionButton(
                                            label = label,
                                            icon = icon,
                                            enabled = checked && !busy,
                                            modifier = buttonModifier,
                                            selected = project?.grid?.path?.isNotEmpty() == true &&
                                                project.grid.column == bulkColumns[index],
                                            action = { session.showBulk(label.lowercase()) },
                                        )
                                    }
                                }
                            }
                            VerticalDivider(Modifier.height(32.dp).padding(horizontal = 4.dp))
                            ToolbarHint("bulk", "X") {
                                ReferenceMenu(
                                    label = "Transform",
                                    icon = "tune",
                                    sections = listOf(
                                        listOf(
                                            PortCommand("Convert units…", "straighten", checked && !busy) {
                                                session.showBulk("unit")
                                            },
                                            PortCommand("Math / scale…", "numbers", checked && !busy) {
                                                session.showBulk("math")
                                            },
                                            PortCommand("Color transform…", "palette", checked && !busy) {
                                                session.showBulk("color")
                                            },
                                        ),
                                        listOf(
                                            PortCommand("Unlink aliases…", "close", checked && !busy) {
                                                session.showBulk("unlink")
                                            },
                                            PortCommand("Retarget aliases…", "swap_horiz", checked && !busy) {
                                                session.showBulk("retarget")
                                            },
                                            PortCommand("Deprecate & extensions…", "description", checked && !busy) {
                                                session.showBulk("metadata")
                                            },
                                        ),
                                    ),
                                )
                            }
                            VerticalDivider(Modifier.height(32.dp).padding(horizontal = 4.dp))
                            Hint("M") {
                                ToolbarHint("structure", "M") {
                                    ActionButton(
                                        label = "Move",
                                        icon = "swap_horiz",
                                        enabled = checked && !busy,
                                        modifier = Modifier.focusRequester(structureFocus),
                                        action = { openMoveSelectionDialog(session, "move") },
                                    )
                                }
                            }
                            ToolbarHint("structure", "U") {
                                ActionButton(
                                    label = "Duplicate",
                                    icon = "content_copy",
                                    enabled = checked && !busy,
                                    action = { openMoveSelectionDialog(session, "duplicate") },
                                )
                            }
                            ToolbarHint("structure", "D") {
                                ActionButton(
                                    label = "Delete",
                                    icon = "delete",
                                    enabled = checked && !busy,
                                    action = {
                                        session.showDialog(
                                            DialogState.DeleteSelection,
                                            mapOf("paths" to session.selection.joinToString(",")),
                                        )
                                    },
                                )
                            }
                        }
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Hint("D") {
                                ActionButton(
                                    label = "Edit token",
                                    icon = "edit",
                                    modifier = Modifier.focusRequester(detailsFocus),
                                    action = {
                                        session.showInspector()
                                        onOpenDetails()
                                    },
                                )
                            }
                            Hint("N") {
                                ActionButton(
                                    label = "New token",
                                    icon = "add",
                                    filled = true,
                                    enabled = !busy && session.creationFiles.isNotEmpty(),
                                    modifier = Modifier.testTag("new-token"),
                                    action = { openNewTokenDialog(session) },
                                )
                            }
                        }
                    }

                    HorizontalDivider()
                    if (session.creationFiles.isEmpty() &&
                        view?.resolvers.isNullOrEmpty() &&
                        view?.rows.isNullOrEmpty() &&
                        project != null
                    ) {
                        Column(
                            Modifier.fillMaxWidth().padding(24.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Text(
                                "Add tokens to ${project.history.current.name}",
                                style = MaterialTheme.typography.bodyLarge,
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                ActionButton("Import files", filled = true, compact = false) {
                                    session.openFiles(add = true)
                                }
                                ActionButton("New source file", outlined = true, compact = false) {
                                    session.showDialog(DialogState.NewSource)
                                }
                            }
                        }
                    }

                    TokenGrid(session, gridFocusRequester, onOpenDetails, Modifier.weight(1f))

                    HorizontalDivider(Modifier.testTag("table-footer-divider"))
                    val allRows = session.allRows
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .height(36.dp)
                            .background(MaterialTheme.colorScheme.surfaceContainerLow)
                            .padding(horizontal = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "${allRows.size} ${if (allRows.size == 1) "token" else "tokens"}",
                            style = MaterialTheme.typography.bodySmall,
                        )
                        Spacer(Modifier.width(16.dp))
                        Text(
                            if (view?.hasChanges == true) "Unsaved changes" else "",
                            style = MaterialTheme.typography.bodySmall,
                        )
                        Spacer(Modifier.weight(1f))
                        if (allRows.size > 100) {
                            val maxPage = ((allRows.size - 1) / 100).coerceAtLeast(0)
                            val page = (project?.gridPage ?: 0).coerceAtMost(maxPage)
                            ActionIcon(
                                name = "chevron_left",
                                label = "Previous page",
                                enabled = page > 0 && session.inline == null,
                                action = { session.gridPage(page - 1) },
                            )
                            Text(
                                "Page ${page + 1} of ${(allRows.size + 99) / 100}",
                                style = MaterialTheme.typography.bodySmall,
                            )
                            ActionIcon(
                                name = "chevron_right",
                                label = "Next page",
                                enabled = (page + 1) * 100 < allRows.size && session.inline == null,
                                action = { session.gridPage(page + 1) },
                            )
                        }
                        if (hasCheckedBoxes) {
                            Text(
                                "${project.grid.checked.size} selected",
                                style = MaterialTheme.typography.bodySmall,
                            )
                            ActionIcon("close", "Clear selection") {
                                session.repo.updateProject(durable = false) {
                                    it.copy(grid = it.grid.copy(checked = emptySet()))
                                }
                            }
                        }
                    }
                }
            }

            if (session.inspector) {
                if (!compact) {
                    PaneHandle(
                        label = "Resize token details pane",
                        onDragEnd = {
                            session.repo.updateProjectPrefs { it.copy(inspectorPaneWidth = inspectorPaneWidth) }
                        },
                    ) { delta ->
                        inspectorPaneWidth = (inspectorPaneWidth - delta).coerceIn(280f, 600f)
                    }
                }
                val inspectorModifier = (if (compact) Modifier.weight(1f) else Modifier.width(shownInspector.dp))
                    .fillMaxHeight()
                    .clip(RoundedCornerShape(16.dp))
                    .background(MaterialTheme.colorScheme.surface)
                TokenInspector(session, inspectorModifier)
            }
        }
    }
}

@Composable
private fun GroupTree(session: FoundrySession, modifier: Modifier) {
    val project = session.repo.project ?: return
    val view = session.repo.view
    val groups = remember(view?.revision) { view?.groups.orEmpty().map { it.path } }
    val listState = remember(project.id) { MaterialListState() }
    val inputMode = LocalInputModeManager.current
    val busy = session.repo.busy
    val collapsed = session.repo.currentUiPrefs.collapsedGroups

    LaunchedEffect(session.focusTarget) {
        if (session.focusTarget == "groups") {
            inputMode.requestInputMode(InputMode.Keyboard)
            listState.focusEntry()
            session.focusTarget = null
        }
    }

    Column(modifier.padding(vertical = 4.dp)) {
        Row(
            Modifier.fillMaxWidth().height(36.dp).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Hint("G", Modifier.weight(1f)) {
                Text("Groups", style = MaterialTheme.typography.labelLarge)
            }
            val selectedGroup = project.group
            val noResolver = project.resolver == null
            val groupFile = view?.groups?.find { it.path == selectedGroup }?.files?.firstOrNull().orEmpty()
            ReferenceMenu(
                label = "Group actions",
                sections = listOf(
                    listOf(
                        PortCommand("New group", "create_new_folder", !busy && session.creationFiles.isNotEmpty()) {
                            openNewTokenDialog(session, group = true)
                        },
                        PortCommand("Add group value", "add_circle", selectedGroup.isNotEmpty()) {
                            openNewTokenDialog(session, root = true)
                        },
                        PortCommand("Edit group metadata", "tune") {
                            openMetadataDialog(session)
                        },
                    ),
                    listOf(
                        PortCommand("Rename group", "text_fields", selectedGroup.isNotEmpty()) {
                            openGroupMoveDialog(session, selectedGroup, "rename", groupFile)
                        },
                        PortCommand("Move group", "swap_horiz", selectedGroup.isNotEmpty()) {
                            openGroupMoveDialog(session, selectedGroup, "move", groupFile)
                        },
                        PortCommand("Copy group", "content_copy", noResolver && selectedGroup.isNotEmpty()) {
                            session.copy(paths = listOf(selectedGroup))
                        },
                        PortCommand("Paste into group…", "content_paste", noResolver) {
                            session.paste()
                        },
                        PortCommand("Duplicate group", "content_copy", selectedGroup.isNotEmpty()) {
                            openGroupMoveDialog(session, selectedGroup, "duplicate", groupFile)
                        },
                        PortCommand("Delete group", "delete", selectedGroup.isNotEmpty()) {
                            session.showDialog(
                                DialogState.DeleteSelection,
                                mapOf("targetGroup" to selectedGroup),
                            )
                        },
                    ),
                ),
                icon = "more_horiz",
            )
        }
        GroupList(
            label = "Groups",
            groups = groups,
            selected = project.group,
            collapsed = collapsed,
            toggle = { path ->
                session.repo.updateProjectPrefs {
                    val next = if (path in it.collapsedGroups) {
                        it.collapsedGroups - path
                    } else {
                        it.collapsedGroups + path
                    }
                    it.copy(collapsedGroups = next)
                }
            },
            select = { path ->
                if (session.finishInline()) session.selectGroup(path)
            },
            modifier = Modifier.weight(1f).fillMaxWidth().testTag("group-tree"),
            state = listState,
            actionKey = { path, event ->
                if (event.type != KeyEventType.KeyDown) {
                    false
                } else if ((event.isCtrlPressed || event.isMetaPressed) &&
                    event.key == Key.C &&
                    path.isNotEmpty() &&
                    project.resolver == null
                ) {
                    session.copy(paths = listOf(path))
                    true
                } else if (event.key == Key.F2 && path.isNotEmpty()) {
                    val file = view?.groups?.find { it.path == path }?.files?.firstOrNull().orEmpty()
                    openGroupMoveDialog(session, path, "rename", file)
                    true
                } else if (event.key == Key.Delete && path.isNotEmpty()) {
                    if (session.finishInline()) {
                        session.selectGroup(path)
                        session.showDialog(
                            DialogState.DeleteSelection,
                            mapOf("targetGroup" to path),
                        )
                    }
                    true
                } else {
                    false
                }
            },
        )
    }
}

@Composable
private fun PaneHandle(
    label: String,
    onDragEnd: () -> Unit = {},
    resize: (Float) -> Unit,
) {
    val resizeCurrent by rememberUpdatedState(resize)
    val dragEndCurrent by rememberUpdatedState(onDragEnd)
    Box(
        Modifier
            .width(8.dp)
            .fillMaxHeight()
            .pointerHoverIcon(horizontalResizePointer())
            .pointerInput(Unit) {
                detectDragGestures(
                    onDragEnd = { dragEndCurrent() },
                    onDragCancel = { dragEndCurrent() },
                ) { change, amount ->
                    change.consume()
                    resizeCurrent(amount.x / density)
                }
            }
            .onKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown ||
                    event.key !in listOf(Key.DirectionLeft, Key.DirectionRight)
                ) {
                    false
                } else {
                    val step = (if (event.key == Key.DirectionLeft) -1f else 1f) *
                        (if (event.isShiftPressed) 48f else 16f)
                    resizeCurrent(step)
                    dragEndCurrent()
                    true
                }
            }
            .focusable()
            .semantics { contentDescription = label },
    )
}

@Composable
private fun TokenGrid(
    session: FoundrySession,
    gridFocusRequester: FocusRequester,
    onOpenDetails: () -> Unit,
    modifier: Modifier,
) {
    var gridFocused by remember { mutableStateOf(false) }
    SideEffect {
        session.platform.gridClipboard(
            gridFocused &&
                session.dialog == null &&
                session.reviews.pending == null &&
                session.inline == null &&
                session.reviews.conflict == null &&
                session.sync.incomingReview == null,
        )
    }
    DisposableEffect(Unit) {
        onDispose {
            session.gridFocused = false
            session.platform.gridClipboard(false)
        }
    }

    val listState = rememberLazyListState()
    val rows = session.rows
    val project = session.repo.project
    val grid = project?.grid ?: GridState()
    val hasResolver = project?.resolver != null
    val widths = remember { mutableStateListOf(42f, 282f, 258f, 188f, 100f, 204f) }
    val density = LocalDensity.current.density
    val horizontal = rememberScrollState()
    val gridLine = MaterialTheme.colorScheme.outlineVariant

    LaunchedEffect(session.focusEpoch) {
        if (session.dialog == null && session.reviews.pending == null && session.inline == null) {
            if (session.focusAfterDialog) withFrameNanos { }
            if (session.dialog == null && session.reviews.pending == null && session.inline == null) {
                gridFocusRequester.requestFocus()
            }
        }
    }

    LaunchedEffect(grid.path) {
        val index = rows.indexOfFirst { it.path == grid.path }
        if (index >= 0) {
            val layout = listState.layoutInfo
            val item = layout.visibleItemsInfo.find { it.index == index }
            when {
                item != null && item.offset < layout.viewportStartOffset ->
                    listState.animateScrollBy((item.offset - layout.viewportStartOffset).toFloat())
                item != null && item.offset + item.size > layout.viewportEndOffset ->
                    listState.animateScrollBy((item.offset + item.size - layout.viewportEndOffset).toFloat())
                item == null && index < (layout.visibleItemsInfo.firstOrNull()?.index ?: 0) ->
                    listState.animateScrollToItem(index)
                item == null ->
                    listState.animateScrollToItem((index - layout.visibleItemsInfo.size + 1).coerceAtLeast(0))
            }
        }
    }

    Column(
        modifier
            .fillMaxWidth()
            .onSizeChanged { size ->
                val available = size.width / density
                val free = (available - 42f - 100f - 144f - 144f - 120f - 112f).coerceAtLeast(0f)
                listOf(
                    42f,
                    144f + free * 3f / 9f,
                    144f + free * 2.5f / 9f,
                    120f + free * 1.5f / 9f,
                    100f,
                    112f + free * 2f / 9f,
                ).forEachIndexed { index, width -> widths[index] = width }
            }
            .horizontalScroll(horizontal)
            .width(widths.sum().dp)
            .onKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown ||
                    !gridFocused ||
                    session.inline != null ||
                    session.repo.busy
                ) {
                    false
                } else {
                    val stroke = event.toKeyStroke()
                    if (stroke.alt &&
                        stroke.shift &&
                        (stroke.key == "ArrowLeft" || stroke.key == "ArrowRight")
                    ) {
                        val col = grid.column.ordinal
                        val delta = if (stroke.key == "ArrowRight") 8f else -8f
                        widths[col] = (widths[col] + delta).coerceAtLeast(72f)
                        true
                    } else {
                        session.handleGridKey(stroke)
                    }
                }
            }
            .testTag("token-table")
            .semantics {
                contentDescription = "Token grid"
                stateDescription = if (grid.path.isEmpty()) {
                    "No active cell"
                } else {
                    "${grid.path}, ${grid.column.label}"
                }
                collectionInfo = CollectionInfo(rows.size, Column.entries.size)
            },
    ) {
        Row(Modifier.background(MaterialTheme.colorScheme.surfaceContainerLow).height(42.dp)) {
            Column.entries.forEach { column ->
                Row(
                    Modifier
                        .width(widths[column.ordinal].dp)
                        .fillMaxHeight()
                        .drawBehind {
                            drawLine(
                                color = gridLine,
                                start = Offset(size.width - 0.5f, 0f),
                                end = Offset(size.width - 0.5f, size.height),
                                strokeWidth = 1f,
                            )
                            drawLine(
                                color = gridLine,
                                start = Offset(0f, size.height - 0.5f),
                                end = Offset(size.width, size.height - 0.5f),
                                strokeWidth = 1f,
                            )
                        },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (column == Column.Check) {
                        val targetPaths = session.allRows.map { it.path }
                        val allChecked = targetPaths.isNotEmpty() && targetPaths.all { it in grid.checked }
                        val anyChecked = targetPaths.any { it in grid.checked }
                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                            GridCheckbox(
                                checked = allChecked,
                                onCheckedChange = { checked ->
                                    session.repo.updateProject(durable = false) { current ->
                                        val updated = if (checked) {
                                            current.grid.checked + targetPaths
                                        } else {
                                            current.grid.checked - targetPaths.toSet()
                                        }
                                        current.copy(grid = current.grid.copy(checked = updated))
                                    }
                                },
                                modifier = Modifier
                                    .testTag("select-all-tokens")
                                    .semantics { contentDescription = "Select all visible tokens" },
                                indeterminate = anyChecked && !allChecked,
                            )
                        }
                    } else {
                        val isSorted = project?.sortColumn == column.label
                        Row(
                            Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .focusProperties { canFocus = false }
                                .clickable { session.toggleSort(column) }
                                .padding(start = 12.dp, end = 4.dp)
                                .testTag("sort-${column.name}"),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(column.label, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (isSorted) {
                                Symbol(
                                    name = if (project.sortDescending) "arrow_downward" else "arrow_upward",
                                    modifier = Modifier.size(14.dp),
                                )
                            }
                        }
                        Box(
                            Modifier
                                .width(6.dp)
                                .fillMaxHeight()
                                .pointerInput(column) {
                                    detectDragGestures { change, amount ->
                                        change.consume()
                                        widths[column.ordinal] = (widths[column.ordinal] + amount.x / density)
                                            .coerceAtLeast(80f)
                                    }
                                }
                                .semantics { contentDescription = "Resize ${column.label} column" },
                        )
                    }
                }
            }
        }

        if (rows.isEmpty()) {
            Box(Modifier.fillMaxWidth().padding(32.dp)) {
                Text(
                    if (project?.query.isNullOrBlank()) "No tokens in this group" else "No matching tokens",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        LazyColumn(
            modifier = Modifier
                .weight(1f)
                .focusRequester(gridFocusRequester)
                .onFocusChanged {
                    gridFocused = it.isFocused
                    session.gridFocused = it.isFocused
                }
                .focusable()
                .testTag("token-grid")
                .onPointerEvent(PointerEventType.Press, PointerEventPass.Initial) {
                    if (session.inline == null) gridFocusRequester.requestFocus()
                },
            state = listState,
        ) {
            itemsIndexed(rows, key = { _, row -> row.path }) { index, row ->
                Row(
                    Modifier
                        .height(IntrinsicSize.Min)
                        .heightIn(min = 40.dp)
                        .semantics {
                            collectionItemInfo = CollectionItemInfo(index, 1, 0, Column.entries.size)
                        },
                ) {
                    Column.entries.forEach { column ->
                        val active = grid.path == row.path && grid.column == column
                        val editing = session.inline?.fields?.get("path") == row.path &&
                            session.inline?.fields?.get("column") == column.name
                        var modifiers by remember { mutableStateOf(PointerKeyboardModifiers()) }
                        var pointerSelected by remember { mutableStateOf(false) }

                        val cellBackground = when {
                            active && gridFocused -> MaterialTheme.colorScheme.primaryContainer
                            row.path in grid.checked -> MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.5f)
                            else -> Color.Transparent
                        }

                        Box(
                            modifier = Modifier
                                .width(widths[column.ordinal].dp)
                                .heightIn(min = 40.dp)
                                .fillMaxHeight()
                                .background(cellBackground)
                                .drawBehind {
                                    drawLine(
                                        color = gridLine,
                                        start = Offset(size.width - 0.5f, 0f),
                                        end = Offset(size.width - 0.5f, size.height),
                                        strokeWidth = 1f,
                                    )
                                }
                                .border(
                                    width = if (active && gridFocused) 1.dp else 0.dp,
                                    color = if (active && gridFocused) {
                                        MaterialTheme.colorScheme.primary
                                    } else {
                                        Color.Transparent
                                    },
                                )
                                .focusProperties { canFocus = false }
                                .combinedClickable(
                                    onClick = {
                                        if (!pointerSelected && !editing) {
                                            session.select(row.path, column, check = true)
                                            if (session.inline == null) gridFocusRequester.requestFocus()
                                        }
                                        pointerSelected = false
                                    },
                                    onDoubleClick = {
                                        pointerSelected = false
                                        session.select(row.path, column, check = true)
                                        session.beginInline()
                                    },
                                )
                                .onPointerEvent(PointerEventType.Press) { event ->
                                    modifiers = event.keyboardModifiers
                                    if (!editing &&
                                        column != Column.Check &&
                                        event.changes.none { change -> change.isConsumed }
                                    ) {
                                        pointerSelected = true
                                        if (event.buttons.isSecondaryPressed) {
                                            session.selectForMenu(row.path, column)
                                            session.showDialog(DialogState.TokenContextMenu)
                                        } else {
                                            session.select(
                                                path = row.path,
                                                column = column,
                                                toggle = modifiers.isCtrlPressed || modifiers.isMetaPressed,
                                                range = modifiers.isShiftPressed,
                                                check = true,
                                            )
                                        }
                                        if (session.inline == null) gridFocusRequester.requestFocus()
                                    }
                                }
                                .testTag("cell-${row.path}-${column.name}")
                                .padding(horizontal = if (editing || column == Column.Check) 0.dp else 8.dp),
                            contentAlignment = if (column == Column.Check) {
                                Alignment.Center
                            } else {
                                Alignment.CenterStart
                            },
                        ) {
                            if (editing) {
                                androidx.compose.runtime.key(row.path, column) {
                                    InlineCell(session)
                                }
                            } else {
                                when (column) {
                                    Column.Check -> GridCheckbox(
                                        checked = row.path in grid.checked,
                                        onCheckedChange = { session.select(row.path, column, toggle = true) },
                                        modifier = Modifier
                                            .focusProperties { canFocus = false }
                                            .semantics { contentDescription = "Select ${row.path}" },
                                    )
                                    else -> Row(
                                        Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        if (column == Column.Value && (row.isAlias || row.isStructuredRef)) {
                                            Symbol(
                                                name = "link",
                                                modifier = Modifier.size(14.dp),
                                                color = MaterialTheme.colorScheme.primary,
                                            )
                                            Spacer(Modifier.width(6.dp))
                                        }
                                        val showSwatch = row.swatch.size >= 3 && (
                                            column == Column.Resolved ||
                                                (column == Column.Value && !row.isAlias && !row.isStructuredRef)
                                            )
                                        if (showSwatch) {
                                            val swatchColor = Color(
                                                red = row.swatch[0].toFloat().coerceIn(0f, 1f),
                                                green = row.swatch[1].toFloat().coerceIn(0f, 1f),
                                                blue = row.swatch[2].toFloat().coerceIn(0f, 1f),
                                            )
                                            Box(
                                                Modifier
                                                    .size(12.dp)
                                                    .clip(CircleShape)
                                                    .background(swatchColor)
                                                    .border(
                                                        1.dp,
                                                        MaterialTheme.colorScheme.outlineVariant,
                                                        CircleShape,
                                                    ),
                                            )
                                            Spacer(Modifier.width(6.dp))
                                        }
                                        val rawValueText = if (row.type == "color" &&
                                            row.input.trimStart().startsWith("{")
                                        ) {
                                            runCatching {
                                                formatCompactValue("color", wireJson.parseToJsonElement(row.input))
                                            }.getOrNull().orEmpty()
                                        } else if (row.type == "color" &&
                                            row.input.length == 9 &&
                                            row.input.startsWith("#")
                                        ) {
                                            row.displayResolved.ifEmpty { row.resolvedInput.ifEmpty { row.input } }
                                        } else {
                                            ""
                                        }.ifEmpty { row.displayValue.ifEmpty { row.input.replace('\n', ' ') } }
                                        val cellText = when (column) {
                                            Column.Name -> row.path
                                            Column.Value -> rawValueText
                                            Column.Resolved -> row.displayResolved
                                                .ifEmpty { row.resolvedInput.replace('\n', ' ') }
                                                .ifEmpty { rawValueText }
                                            Column.Type -> row.type
                                            Column.Description -> row.description
                                            Column.Check -> ""
                                        }
                                        val isCodeColumn = column in listOf(
                                            Column.Name,
                                            Column.Value,
                                            Column.Resolved,
                                        )
                                        val isLinkCell = (column == Column.Value &&
                                            (row.isAlias || row.isStructuredRef)) ||
                                            ((column == Column.Value || column == Column.Resolved) &&
                                                isUrlValue(cellText))
                                        Text(
                                            text = cellText,
                                            modifier = Modifier.weight(1f),
                                            maxLines = 1,
                                            softWrap = false,
                                            overflow = if (column == Column.Name) {
                                                TextOverflow.StartEllipsis
                                            } else {
                                                TextOverflow.Ellipsis
                                            },
                                            fontSize = 12.sp,
                                            letterSpacing = 0.sp,
                                            lineHeight = 16.sp,
                                            fontWeight = if (isLinkCell && row.issue.isEmpty()) {
                                                FontWeight.Medium
                                            } else {
                                                FontWeight.Normal
                                            },
                                            color = when {
                                                row.issue.isNotEmpty() -> MaterialTheme.colorScheme.error
                                                isLinkCell -> MaterialTheme.colorScheme.primary
                                                else -> MaterialTheme.colorScheme.onSurface
                                            },
                                            fontFamily = if (isCodeColumn) LocalCodeFont.current else null,
                                        )
                                        if (column == Column.Name) {
                                            ReferenceMenu(
                                                label = "Actions for ${row.path}",
                                                sections = listOf(
                                                    listOfNotNull(
                                                        PortCommand("Edit token", "edit") {
                                                            session.select(row.path)
                                                            session.showInspector()
                                                            onOpenDetails()
                                                        },
                                                        PortCommand("Rename token", "text_fields") {
                                                            session.select(row.path, Column.Name)
                                                            session.beginInline()
                                                        },
                                                        PortCommand("Change type…", "category") {
                                                            session.select(row.path)
                                                            session.showBulk("type")
                                                        },
                                                        PortCommand("Transform…", "tune") {
                                                            session.select(row.path)
                                                            session.showBulk("transform")
                                                        },
                                                        if (row.isAlias || row.isStructuredRef) {
                                                            PortCommand("Unlink alias", "close") {
                                                                session.reviews.prepare(
                                                                    operation = "bulk",
                                                                    args = obj(
                                                                        "paths" to listOf(row.path).j(),
                                                                        "edit" to obj(
                                                                            "kind" to "unlinkAliases".j(),
                                                                            "includeSubfields" to true.j(),
                                                                        ),
                                                                    ),
                                                                )
                                                            }
                                                        } else {
                                                            null
                                                        },
                                                        PortCommand("Edit metadata", "tune") {
                                                            session.showDialog(
                                                                DialogState.Metadata,
                                                                mapOf("path" to row.path, "file" to row.file),
                                                            )
                                                        },
                                                    ),
                                                    listOf(
                                                        PortCommand("Copy value", "content_copy") {
                                                            session.repo.perform {
                                                                session.platform.writeClipboard(
                                                                    row.displayValue.ifEmpty { row.input },
                                                                )
                                                                session.repo.notify("Copied value")
                                                            }
                                                        },
                                                        PortCommand("Copy resolved value", "content_copy") {
                                                            session.repo.perform {
                                                                session.platform.writeClipboard(
                                                                    row.displayResolved.ifEmpty { row.resolvedInput },
                                                                )
                                                                session.repo.notify("Copied resolved value")
                                                            }
                                                        },
                                                        PortCommand("Copy {${row.path}}", "link") {
                                                            session.repo.perform {
                                                                session.platform.writeClipboard("{${row.path}}")
                                                                session.repo.notify("Copied alias reference")
                                                            }
                                                        },
                                                        PortCommand("Copy token", "content_copy", !hasResolver) {
                                                            session.copy(paths = listOf(row.path))
                                                        },
                                                        PortCommand("Move token…", "swap_horiz") {
                                                            session.select(row.path)
                                                            openMoveSelectionDialog(session, "move")
                                                        },
                                                        PortCommand("Duplicate token…", "content_copy") {
                                                            session.select(row.path)
                                                            openMoveSelectionDialog(session, "duplicate")
                                                        },
                                                        PortCommand("Delete token…", "delete") {
                                                            session.select(row.path)
                                                            session.showDialog(
                                                                DialogState.DeleteSelection,
                                                                mapOf("paths" to row.path),
                                                            )
                                                        },
                                                    ),
                                                ),
                                                icon = "more_horiz",
                                                triggerModifier = Modifier.focusProperties { canFocus = false },
                                                onOpen = { session.selectForMenu(row.path) },
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
    }
}

@Composable
private fun InlineCell(session: FoundrySession) {
    val focus = remember { FocusRequester() }
    val initial = session.inline?.fields?.get("text").orEmpty()
    val path = session.inline?.fields?.get("path").orEmpty()
    val column = session.inline?.fields?.get("column").orEmpty()
    val row = session.repo.view?.rows?.find { it.path == path }

    LaunchedEffect(Unit) { focus.requestFocus() }
    LaunchedEffect(session.dialog) {
        if (session.dialog == null) {
            withFrameNanos { }
            focus.requestFocus()
        }
    }

    var inlineColor by remember(path, column) { mutableStateOf<JsonObject?>(null) }
    LaunchedEffect(path, row?.type, column, initial) {
        inlineColor = if (row?.type == "color" && column == "Value") {
            val original = session.inspectTokenDetails(row.path)?.value ?: JsonNull
            runCatching {
                session.engine.call(
                    operation = "inputValue",
                    args = obj("text" to initial.j(), "type" to "color".j(), "original" to original),
                ) as? JsonObject
            }.getOrNull()?.takeIf { it.containsKey("colorSpace") }
        } else {
            null
        }
    }

    val state = rememberTextFieldState(initial)
    DisposableEffect(state) {
        session.inlineInput = { state.text.toString() }
        onDispose {
            session.inlineInput = null
            session.inlineHitTest = null
        }
    }
    LaunchedEffect(Unit) { state.edit { selection = TextRange(0, length) } }
    LaunchedEffect(initial) { if (state.text.toString() != initial) state.setTextAndPlaceCursorAtEnd(initial) }
    LaunchedEffect(state) {
        snapshotFlow { state.text.toString() }
            .distinctUntilChanged()
            .collect { session.inlineText(it) }
    }

    OutlinedTextField(
        state = state,
        lineLimits = TextFieldLineLimits.SingleLine,
        textStyle = MaterialTheme.typography.bodySmall.copy(
            fontFamily = LocalCodeFont.current,
            fontSize = 11.sp,
            letterSpacing = 0.sp,
        ),
        shape = RoundedCornerShape(0.dp),
        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
        trailingIcon = if (column == "Value") {
            {
                Row {
                    inlineColor?.let { color ->
                        ColorPickerButton(session, color, onClose = { focus.requestFocus() }) { next ->
                            val formatted = runCatching {
                                session.engine.call(
                                    operation = "displayValue",
                                    args = obj("type" to "color".j(), "value" to next),
                                ).text()
                            }.getOrNull() ?: next.toString()
                            session.inlineText(formatted)
                        }
                    }
                    ActionIcon("link", "Link inline value") {
                        openValueReference(session, "inline", row?.type.orEmpty())
                    }
                }
            }
        } else {
            null
        },
        modifier = Modifier
            .fillMaxWidth()
            .height(40.dp)
            .onGloballyPositioned { coords ->
                val bounds = coords.boundsInRoot()
                session.inlineHitTest = { x, y -> bounds.contains(Offset(x, y)) }
            }
            .focusRequester(focus)
            .testTag("inline-editor")
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown || state.composition != null) {
                    false
                } else {
                    when (event.key) {
                        Key.Escape -> {
                            session.cancelInline()
                            true
                        }
                        Key.Enter, Key.NumPadEnter -> {
                            session.commitInline("Enter", event.isShiftPressed)
                            true
                        }
                        Key.Tab -> {
                            session.commitInline("Tab", event.isShiftPressed)
                            true
                        }
                        else -> false
                    }
                }
            },
    )
}

/** Opens the New Token or New Group dialog seeded with the active group, inherited type, and creation file. */
fun openNewTokenDialog(session: FoundrySession, group: Boolean = false, root: Boolean = false) {
    val activeGroup = session.repo.project?.group.orEmpty()
    val leafName = if (root) "\$root" else ""
    val path = listOf(activeGroup, leafName).filter(String::isNotEmpty).joinToString(".")
    val groups = session.repo.view?.groups.orEmpty()
    var probe = activeGroup
    var inheritedType = ""
    while (true) {
        val t = groups.find { it.path == probe }?.type.orEmpty()
        if (t.isNotEmpty()) {
            inheritedType = t
            break
        }
        if (probe.isEmpty()) break
        probe = probe.substringBeforeLast('.', "")
    }
    val initialType = if (!group && inheritedType.isNotEmpty()) "" else "number"
    val initialValue = defaultValue(inheritedType.ifEmpty { "number" })
    session.showDialog(
        state = if (group) DialogState.NewGroup else DialogState.NewToken,
        fields = mapOf(
            "group" to activeGroup,
            "name" to leafName,
            "path" to path,
            "file" to session.creationFiles.firstOrNull().orEmpty(),
            "type" to initialType,
            "value" to initialValue,
            "description" to "",
        ),
    )
}

/** Opens the Move or Duplicate dialog seeded with the current selection. */
fun openMoveSelectionDialog(session: FoundrySession, operation: String) {
    val leaf = session.selected?.path.orEmpty().substringAfterLast('.')
    val paths = session.selection
    session.showDialog(
        state = DialogState.MoveSelection(operation),
        fields = mapOf(
            "to" to (session.selected?.path.orEmpty() + if (operation == "duplicate") "Copy" else ""),
            "toLeaf" to (if (operation == "duplicate" && leaf.isNotEmpty()) "${leaf}Copy" else leaf),
            "file" to session.selected?.file.orEmpty(),
            "paths" to paths.joinToString(","),
        ),
    )
}

/** Opens the Metadata dialog for the current group or selected token file. */
fun openMetadataDialog(session: FoundrySession) {
    val activeGroup = session.repo.project?.group.orEmpty()
    val view = session.repo.view
    val resolverFiles = view?.resolvers.orEmpty().mapTo(HashSet()) { it.file }
    val groupFile = view?.groups.orEmpty()
        .find { it.path == activeGroup }
        ?.files
        ?.firstOrNull()
        .orEmpty()
    val fallbackFile = session.repo.project?.history?.current?.files.orEmpty()
        .firstOrNull { !it.path.endsWith("foundry.project.json") && it.path !in resolverFiles }
        ?.path
        .orEmpty()
    val targetFile = groupFile.ifEmpty { session.selected?.file?.takeIf { it.isNotEmpty() } ?: fallbackFile }
    session.showDialog(
        state = DialogState.Metadata,
        fields = mapOf(
            "path" to activeGroup,
            "file" to targetFile,
            "changes" to "{}",
        ),
    )
}

private fun openGroupMoveDialog(
    session: FoundrySession,
    path: String,
    operation: String,
    file: String,
) {
    session.showDialog(
        state = DialogState.MoveSelection("groupMove"),
        fields = mapOf(
            "path" to path,
            "to" to path,
            "operation" to operation,
            "file" to file,
            "origFile" to file,
        ),
    )
}

private fun isUrlValue(text: String): Boolean {
    val trimmed = text.trim()
    return (trimmed.startsWith("http://", ignoreCase = true) ||
        trimmed.startsWith("https://", ignoreCase = true)) &&
        trimmed.none { it.isWhitespace() }
}

internal fun openSourceDialog(session: FoundrySession, filePath: String) {
    val file = session.repo.project?.history?.current?.files?.find { it.path == filePath } ?: return
    session.showDialog(
        state = DialogState.EditSource(file.path),
        fields = mapOf("file" to file.path, "text" to file.text),
    )
}

private fun KeyEvent.toKeyStroke(): KeyStroke = KeyStroke(
    key = when (key) {
        Key.DirectionDown -> "ArrowDown"
        Key.DirectionUp -> "ArrowUp"
        Key.DirectionLeft -> "ArrowLeft"
        Key.DirectionRight -> "ArrowRight"
        Key.MoveHome -> "Home"
        Key.MoveEnd -> "End"
        Key.Enter, Key.NumPadEnter -> "Enter"
        Key.Escape -> "Escape"
        Key.Tab -> "Tab"
        Key.Spacebar -> "Space"
        Key.Delete -> "Delete"
        Key.Backspace -> "Backspace"
        Key.F2 -> "F2"
        Key.F10 -> "F10"
        Key.Menu -> "ContextMenu"
        Key.Slash, Key.NumPadDivide -> "/"
        Key.A -> "a"
        Key.C -> "c"
        Key.X -> "x"
        Key.V -> "v"
        Key.Z -> "z"
        Key.Y -> "y"
        else -> ""
    },
    shift = isShiftPressed,
    command = isCtrlPressed || isMetaPressed,
    alt = isAltPressed,
)
