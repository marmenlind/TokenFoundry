@file:OptIn(
    androidx.compose.material3.ExperimentalMaterial3Api::class,
    androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class,
    androidx.compose.ui.ExperimentalComposeUiApi::class,
)

package com.lindstruct.foundry.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialogDefaults
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenuGroup
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenuPopup
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.window.PopupProperties
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.onPointerEvent
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.lindstruct.foundry.model.commandKeys

data class PortCommand(
    val label: String,
    val icon: String,
    val enabled: Boolean = true,
    val supporting: String = "",
    val shortcut: String = "",
    val action: () -> Unit,
)

@Composable
fun ReferenceMenu(
    label: String,
    sections: List<List<PortCommand>>,
    icon: String? = null,
    outlined: Boolean = false,
    enabled: Boolean = true,
    showLabel: Boolean = false,
    compact: Boolean = true,
    triggerModifier: Modifier = Modifier,
    onOpen: () -> Unit = {},
) {
    val shortcuts = LocalShortcutUi.current
    val modalOpen = LocalMaterialListModalState.current
    var expanded by remember { mutableStateOf(false) }

    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val parentList = LocalMaterialList.current
    var tabDirection by remember { mutableStateOf<FocusDirection?>(null) }

    LaunchedEffect(expanded, tabDirection) {
        if (!expanded && tabDirection != null) {
            withFrameNanos { }
            focus.requestFocus()
            val handled = parentList?.dispatch?.invoke("Tab", tabDirection == FocusDirection.Previous) == true
            if (!handled) focusManager.moveFocus(tabDirection!!)
            tabDirection = null
        }
    }

    var restoreAfterDialog by remember { mutableStateOf(false) }
    val isModalOpen = modalOpen()
    LaunchedEffect(isModalOpen) {
        if (restoreAfterDialog && !isModalOpen) {
            withFrameNanos { }
            focus.requestFocus()
            restoreAfterDialog = false
        }
    }
    LaunchedEffect(shortcuts.menuTarget, enabled) {
        if (enabled && shortcuts.menuTarget == label) {
            onOpen()
            expanded = true
        }
    }

    fun close(restore: Boolean = true) {
        expanded = false
        shortcuts.menuTarget = null
        if (restore) focus.requestFocus()
    }

    Box {
        if (outlined || showLabel) {
            ActionButton(
                label = label,
                icon = icon,
                outlined = outlined,
                enabled = enabled,
                compact = compact,
                modifier = triggerModifier
                    .materialListAction(enabled, onActivate = {
                        onOpen()
                        expanded = true
                    })
                    .focusRequester(focus),
                action = {
                    onOpen()
                    expanded = true
                },
            )
        } else if (icon == null) {
            CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 32.dp) {
                Surface(
                    onClick = {
                        onOpen()
                        expanded = true
                    },
                    enabled = enabled,
                    shape = CircleShape,
                    color = if (expanded) {
                        MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
                    } else {
                        Color.Transparent
                    },
                    contentColor = if (enabled) {
                        MaterialTheme.colorScheme.onSurface
                    } else {
                        MaterialTheme.colorScheme.onSurface.copy(alpha = 0.38f)
                    },
                    modifier = triggerModifier
                        .materialListAction(enabled, onActivate = {
                            onOpen()
                            expanded = true
                        })
                        .height(32.dp)
                        .focusRequester(focus),
                ) {
                    Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                        Text(label, style = MaterialTheme.typography.bodyMedium, maxLines = 1)
                    }
                }
            }
        } else {
            ActionIcon(
                name = icon,
                label = label,
                enabled = enabled,
                modifier = triggerModifier.focusRequester(focus),
                action = {
                    onOpen()
                    expanded = true
                },
            )
        }
        if (shortcuts.keyTips && shortcuts.menuTarget == null && shortcuts.tipGroup == null) {
            val tip = mapOf(
                "File" to "F",
                "Edit" to "E",
                "View" to "I",
                "Help" to "K",
                "Group actions" to "H",
            )[label]
            tip?.let { KeyTip(it, Modifier.align(Alignment.TopEnd)) }
        }
        ReferenceMenuPopup(
            expanded = expanded,
            sections = sections,
            onDismiss = { close(false) },
            onCancel = { close(true) },
            onBeforeActivate = { close(true) },
            onAfterActivate = { restoreAfterDialog = modalOpen() },
            onTab = { shift ->
                tabDirection = if (shift) FocusDirection.Previous else FocusDirection.Next
                close(false)
            },
        )
    }
}

/** Keyboard-accessible dropdown menu popup used by both toolbar triggers and grid context menus. */
@Composable
fun ReferenceMenuPopup(
    expanded: Boolean,
    sections: List<List<PortCommand>>,
    onDismiss: () -> Unit,
    onCancel: () -> Unit = onDismiss,
    onBeforeActivate: () -> Unit = onDismiss,
    onAfterActivate: () -> Unit = {},
    onTab: ((Boolean) -> Unit)? = null,
) {
    val shortcuts = LocalShortcutUi.current
    val listKeys = LocalMaterialListKeyRouter.current

    DisposableEffect(expanded, listKeys) {
        // Snapshot the registration; expanded can change before disposal runs.
        val counted = expanded
        if (counted) listKeys?.let { it.menus++ }
        onDispose { if (counted) listKeys?.let { it.menus-- } }
    }

    val commands = sections.flatten()
    val keys = commandKeys(commands.map { it.label })
    val itemFocus = remember(commands.size) { commands.map { FocusRequester() } }
    var current by remember { mutableIntStateOf(0) }
    var menuAltTap by remember { mutableStateOf(false) }

    LaunchedEffect(expanded) {
        if (expanded) {
            current = commands.indexOfFirst { it.enabled }.coerceAtLeast(0)
            withFrameNanos { }
            itemFocus.getOrNull(current)?.requestFocus()
        }
    }

    fun activate(index: Int) {
        if (commands[index].enabled) {
            onBeforeActivate()
            shortcuts.dismissKeyTips()
            commands[index].action()
            onAfterActivate()
        }
    }

    fun menuKey(event: KeyEvent): Boolean {
        if (event.key == Key.AltLeft || event.key == Key.AltRight) {
            if (event.type == KeyEventType.KeyDown) {
                menuAltTap = !event.isCtrlPressed && !event.isMetaPressed && !event.isShiftPressed
            } else if (menuAltTap) {
                shortcuts.onToggleKeyTips()
                menuAltTap = false
            }
            return true
        }
        if (event.type != KeyEventType.KeyDown) return false
        menuAltTap = false
        shortcuts.keyboardNavigation = true
        if (event.key == Key.Escape) {
            onCancel()
            return true
        }
        if (event.key == Key.Tab && onTab != null) {
            shortcuts.dismissKeyTips()
            onTab(event.isShiftPressed)
            return true
        }
        val enabled = commands.indices.filter { commands[it].enabled }
        val position = enabled.indexOf(current).coerceAtLeast(0)
        val next = when (event.key) {
            Key.DirectionDown -> enabled.getOrNull((position + 1) % enabled.size.coerceAtLeast(1))
            Key.DirectionUp -> enabled.getOrNull((position + enabled.size - 1) % enabled.size.coerceAtLeast(1))
            Key.MoveHome -> enabled.firstOrNull()
            Key.MoveEnd -> enabled.lastOrNull()
            else -> null
        }
        if (next != null) {
            current = next
            itemFocus[next].requestFocus()
            return true
        }
        if (event.key == Key.Enter || event.key == Key.NumPadEnter || event.key == Key.Spacebar) {
            activate(current)
            return true
        }
        val index = keys.indexOf(event.letter())
        if (index >= 0) {
            activate(index)
            return true
        }
        return false
    }

    val nonEmptySections = sections.filter { it.isNotEmpty() }
    val totalCommands = nonEmptySections.sumOf { it.size }
    DropdownMenuPopup(
        expanded = expanded,
        onDismissRequest = {
            shortcuts.dismissKeyTips()
            onDismiss()
        },
        properties = PopupProperties(focusable = expanded, dismissOnBackPress = false),
        modifier = Modifier
            .onPreviewKeyEvent(::menuKey)
            .onPointerEvent(PointerEventType.Press, PointerEventPass.Initial) {
                shortcuts.dismissKeyTips()
                shortcuts.keyboardNavigation = false
            },
    ) {
        if (nonEmptySections.isNotEmpty()) {
            DropdownMenuGroup(
                shapes = MenuDefaults.groupShape(0, 1),
            ) {
                var index = 0
                nonEmptySections.forEachIndexed { sectionIndex, section ->
                    if (sectionIndex > 0) {
                        HorizontalDivider(modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
                    }
                    section.forEach { command ->
                        val commandIndex = index++
                        val key = keys[commandIndex]
                        DropdownMenuItem(
                            onClick = { activate(commandIndex) },
                            text = { Text(command.label) },
                            shape = MenuDefaults.itemShape(commandIndex, totalCommands).shape,
                            leadingIcon = { Symbol(command.icon) },
                            trailingContent = when {
                                shortcuts.keyTips -> { { KeyTip(key) } }
                                command.shortcut.isNotEmpty() -> {
                                    {
                                        Text(
                                            command.shortcut,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                }
                                else -> null
                            },
                            supportingText = if (command.supporting.isNotEmpty()) {
                                { Text(command.supporting) }
                            } else {
                                null
                            },
                            enabled = command.enabled,
                            modifier = Modifier
                                .focusRequester(itemFocus[commandIndex])
                                .onFocusChanged { if (it.isFocused) current = commandIndex }
                                .onPreviewKeyEvent(::menuKey),
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun Modal(
    title: String,
    close: () -> Unit,
    confirmLabel: String? = null,
    enabled: Boolean = true,
    onConfirm: () -> Unit = {},
    cancelLabel: String = "Cancel",
    secondary: @Composable RowScope.() -> Unit = {},
    wide: Boolean = false,
    leading: @Composable RowScope.() -> Unit = {},
    modifier: Modifier = Modifier,
    scrollable: Boolean = true,
    content: @Composable ColumnScope.() -> Unit,
) {
    val maxDialogWidth = if (wide || title.contains("source", true) || title.contains("Review", true)) {
        920.dp
    } else {
        560.dp
    }
    BasicAlertDialog(
        onDismissRequest = close,
        modifier = modifier.widthIn(max = maxDialogWidth).fillMaxWidth(),
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            Modifier.fillMaxWidth().heightIn(max = 840.dp),
            shape = AlertDialogDefaults.shape,
            color = AlertDialogDefaults.containerColor,
            tonalElevation = AlertDialogDefaults.TonalElevation,
        ) {
            Column(Modifier.padding(24.dp).testTag("dialog")) {
                Row(
                    Modifier.fillMaxWidth().padding(bottom = 20.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = title,
                        color = AlertDialogDefaults.titleContentColor,
                        style = MaterialTheme.typography.headlineSmall,
                        modifier = Modifier.weight(1f),
                    )
                    ActionIcon("close", "Close", action = close)
                }
                val bodyModifier = Modifier
                    .weight(1f, fill = false)
                    .fillMaxWidth()
                    .then(if (scrollable) Modifier.verticalScroll(rememberScrollState()) else Modifier)
                Column(
                    bodyModifier,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    content = content,
                )
                if (confirmLabel != null) {
                    Row(
                        Modifier.fillMaxWidth().padding(top = 20.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        leading()
                        Spacer(Modifier.weight(1f))
                        TextButton(onClick = close, modifier = Modifier.testTag("dialog-cancel")) {
                            Text(cancelLabel)
                        }
                        secondary()
                        Button(
                            onClick = onConfirm,
                            enabled = enabled,
                            modifier = Modifier.testTag("dialog-confirm"),
                        ) {
                            Text(confirmLabel)
                        }
                    }
                }
            }
        }
    }
}
