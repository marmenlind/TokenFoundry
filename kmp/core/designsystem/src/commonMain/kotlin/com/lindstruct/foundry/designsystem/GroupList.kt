package com.lindstruct.foundry.designsystem

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.model.visibleGroups

/** Indentation describes hierarchy; the M3 list keys traverse its visible actions. */
@Composable
fun GroupList(
    label: String,
    groups: List<String>,
    selected: String,
    collapsed: Set<String>,
    toggle: (String) -> Unit,
    select: (String) -> Unit,
    modifier: Modifier = Modifier,
    state: MaterialListState = remember { MaterialListState() },
    rootLabel: String = "All tokens",
    includeRoot: Boolean = true,
    tagPrefix: String = "group",
    actionKey: (String, KeyEvent) -> Boolean = { _, _ -> false },
) {
    val visible = remember(groups, collapsed, includeRoot) {
        visibleGroups(groups, collapsed).filter { includeRoot || it.isNotEmpty() }
    }
    val parentSet = remember(groups) {
        groups.asSequence()
            .filter { it.isNotEmpty() }
            .map { it.substringBeforeLast('.', "") }
            .filter { it.isNotEmpty() }
            .toHashSet()
    }
    val multiAction = remember(visible, parentSet) { visible.any { it in parentSet } }
    val selectedIndex = remember(visible, selected) { visible.indexOf(selected).takeIf { it >= 0 } }
    val lazyState = rememberLazyListState()

    MaterialLazyActionList(
        label = label,
        rowCount = visible.size,
        modifier = modifier,
        state = state,
        lazyState = lazyState,
        selectedIndex = selectedIndex,
        singleSelection = !multiAction,
        multiAction = multiAction,
    ) {
        itemsIndexed(visible, key = { _, path -> path }) { index, path ->
            MaterialListRowScope(index) {
                val children = path in parentSet
                val checked = selected == path
                val choose = { select(path) }
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 1.dp)
                        .testTag("$tagPrefix-row-$path"),
                    shape = RoundedCornerShape(16.dp),
                    color = if (checked) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent,
                ) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .onPreviewKeyEvent { actionKey(path, it) },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val indent = if (path.isEmpty()) 0 else path.count { it == '.' } * 12
                        val iconName = when {
                            path.isEmpty() -> "newsstand"
                            children && path !in collapsed -> "folder_open"
                            else -> "folder"
                        }
                        ListItem(
                            selected = checked,
                            onClick = choose,
                            modifier = Modifier
                                .weight(1f)
                                .materialListAction(selected = checked, onActivate = choose)
                                .testTag("$tagPrefix-$path"),
                            colors = ListItemDefaults.colors(
                                containerColor = Color.Transparent,
                                selectedContainerColor = Color.Transparent,
                            ),
                            contentPadding = PaddingValues(start = (16 + indent).dp, end = 12.dp),
                            leadingContent = { Symbol(iconName) },
                        ) {
                            Text(path.substringAfterLast('.').ifEmpty { rootLabel })
                        }
                        if (children) {
                            val icon = if (path in collapsed) "chevron_right" else "expand_more"
                            val desc = if (path in collapsed) "Expand $path" else "Collapse $path"
                            ActionIcon(
                                name = icon,
                                label = desc,
                                modifier = Modifier
                                    .padding(end = 8.dp)
                                    .testTag("$tagPrefix-toggle-$path")
                                    .semantics {
                                        stateDescription = if (path in collapsed) "Collapsed" else "Expanded"
                                    },
                                action = { toggle(path) },
                            )
                        }
                    }
                }
            }
        }
    }
}
