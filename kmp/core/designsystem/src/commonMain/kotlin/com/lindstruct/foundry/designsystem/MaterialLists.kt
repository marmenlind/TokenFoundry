@file:OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)

package com.lindstruct.foundry.designsystem

import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.InputMode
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
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.onPointerEvent
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.launch

/** Web dispatches through the existing keyboard bridge during scene focus transfers. */
class MaterialListKeyRouter {
    internal var active: MaterialListState? = null
    internal var inModal = false
    var menus = 0
    var modalOpen: () -> Boolean = { false }

    private data class Press(val key: String, val list: MaterialListState, val action: MaterialListState.Action)

    private var press: Press? = null

    fun key(key: String, command: Boolean, shift: Boolean, down: Boolean, repeat: Boolean): Boolean {
        val normalized = if (key in listOf(" ", "Space", "Spacebar")) "Space" else key
        if (key.isEmpty()) {
            press = null
            return false
        }
        if (!down) {
            val pending = press?.takeIf { it.key == normalized } ?: return false
            press = null
            if (!command &&
                menus == 0 &&
                active === pending.list &&
                pending.list.actionFocused &&
                pending.list.current == pending.action.id &&
                pending.action.enabled &&
                inModal == modalOpen()
            ) {
                pending.action.activate?.invoke()
            }
            return true
        }
        val list = active ?: return false
        if (command || menus > 0 || !list.actionFocused || inModal != modalOpen()) return false
        list.keyboardInput()
        if (normalized == "Enter" || normalized == "Space") {
            if (repeat) return press?.key == normalized
            val action = list.actions.firstOrNull {
                it.id == list.current && it.enabled && it.activate != null
            } ?: return false
            press = Press(normalized, list, action)
            return true
        }
        press = null
        return list.dispatch(key, shift)
    }
}

val LocalMaterialListKeyRouter = staticCompositionLocalOf<MaterialListKeyRouter?> { null }

/** Focus belongs to actions, never to the list container. Selection is changed only by activation. */
class MaterialListState {
    internal class Action(val id: Int, val focus: FocusRequester) {
        var enabled = true
        var selected = false
        var bounds = Rect.Zero
        var activate: (() -> Unit)? = null
        var rowIndex: Int? = null
    }

    internal val actions = mutableListOf<Action>()
    internal var nextId = 0
    internal var current: Int? = null
    internal var actionFocused = false
    internal var focusedInModal = false
    internal var skippingForTab = false
    internal var preferSelectedEntry = true
    private var entering = false
    internal var dispatch: (String, Boolean) -> Boolean = { _, _ -> false }
    internal var keyboardInput: () -> Unit = {}

    // Optional lazy-list hooks so arrow-key wrapping works even when off-screen rows are virtualized.
    internal var lazyState: LazyListState? = null
    internal var lazyRowCount: Int = 0
    internal var lazySelectedIndex: Int? = null
    internal var lazyScope: kotlinx.coroutines.CoroutineScope? = null

    private fun ordered(): List<Action> =
        actions.filter { it.enabled }.sortedWith(compareBy({ it.bounds.top }, { it.bounds.left }, { it.id }))

    private fun focus(action: Action?): Boolean {
        if (action == null) return false
        current = action.id
        return action.focus.requestFocus()
    }

    fun focusEntry(): Boolean {
        val ordered = ordered()
        val lazy = lazyState
        val selectedIdx = lazySelectedIndex
        if (lazy != null && preferSelectedEntry && selectedIdx != null && selectedIdx in 0 until lazyRowCount) {
            val match = ordered.firstOrNull { it.selected }
            if (match != null) return focus(match)
            scrollAndFocusRow(lazy, selectedIdx, firstActionInRow = true)
            return true
        }
        if (lazy != null && lazyRowCount > 0 && ordered.none { it.rowIndex == 0 }) {
            scrollAndFocusRow(lazy, 0, firstActionInRow = true)
            return true
        }
        return focus(ordered.firstOrNull { preferSelectedEntry && it.selected } ?: ordered.firstOrNull())
    }

    internal fun enter(direction: FocusDirection) {
        if (entering || direction != FocusDirection.Next && direction != FocusDirection.Previous) return
        entering = true
        keyboardInput()
        try {
            focusEntry()
        } finally {
            entering = false
        }
    }

    internal fun navigate(key: Key): Boolean {
        val ordered = ordered()
        if (ordered.isEmpty() && lazyRowCount == 0) return false
        val index = ordered.indexOfFirst { it.id == current }
        val lazy = lazyState
        if (lazy != null && lazyRowCount > 0) {
            val currentAction = ordered.getOrNull(index)
            val currentRow = currentAction?.rowIndex
            when (key) {
                Key.MoveHome -> {
                    if (ordered.any { it.rowIndex == 0 }) return focus(ordered.first())
                    scrollAndFocusRow(lazy, 0, firstActionInRow = true)
                    return true
                }
                Key.MoveEnd -> {
                    val last = lazyRowCount - 1
                    if (ordered.any { it.rowIndex == last }) return focus(ordered.last())
                    scrollAndFocusRow(lazy, last, firstActionInRow = false)
                    return true
                }
                Key.DirectionDown, Key.DirectionRight -> {
                    if (index in 0 until ordered.lastIndex) return focus(ordered[index + 1])
                    if (currentRow != null && currentRow < lazyRowCount - 1) {
                        scrollAndFocusRow(lazy, currentRow + 1, firstActionInRow = true)
                        return true
                    }
                    if (ordered.any { it.rowIndex == 0 }) return focus(ordered.first())
                    scrollAndFocusRow(lazy, 0, firstActionInRow = true)
                    return true
                }
                Key.DirectionUp, Key.DirectionLeft -> {
                    if (index > 0) return focus(ordered[index - 1])
                    if (currentRow != null && currentRow > 0) {
                        scrollAndFocusRow(lazy, currentRow - 1, firstActionInRow = false)
                        return true
                    }
                    val last = lazyRowCount - 1
                    if (ordered.any { it.rowIndex == last }) return focus(ordered.last())
                    scrollAndFocusRow(lazy, last, firstActionInRow = false)
                    return true
                }
                else -> return false
            }
        }
        if (ordered.isEmpty()) return false
        val next = when (key) {
            Key.DirectionDown, Key.DirectionRight -> if (index < 0) 0 else (index + 1) % ordered.size
            Key.DirectionUp, Key.DirectionLeft -> {
                if (index < 0) ordered.lastIndex else (index + ordered.size - 1) % ordered.size
            }
            Key.MoveHome -> 0
            Key.MoveEnd -> ordered.lastIndex
            else -> return false
        }
        return focus(ordered[next])
    }

    private fun scrollAndFocusRow(lazy: LazyListState, rowIndex: Int, firstActionInRow: Boolean) {
        val scope = lazyScope ?: return
        scope.launch {
            lazy.scrollToItem(rowIndex)
            withFrameNanos { }
            val candidates = ordered().filter { it.rowIndex == rowIndex }
            val target = if (firstActionInRow) candidates.firstOrNull() else candidates.lastOrNull()
            focus(target ?: ordered().firstOrNull())
        }
    }
}

internal val LocalMaterialList = staticCompositionLocalOf<MaterialListState?> { null }
internal val LocalMaterialListRowIndex = staticCompositionLocalOf<Int?> { null }
val LocalMaterialListModalState = staticCompositionLocalOf<() -> Boolean> { { false } }

/** Expanded detail contains its own widgets, rather than more actions on its disclosure row. */
@Composable
fun MaterialListDetails(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalMaterialList provides null, content = content)
}

@Composable
private fun MaterialListHost(
    label: String,
    state: MaterialListState,
    singleSelection: Boolean,
    multiSelection: Boolean,
    multiAction: Boolean,
    rowCount: Int?,
    modifier: Modifier,
    content: @Composable (Modifier) -> Unit,
) {
    val manager = LocalFocusManager.current
    val inputMode = LocalInputModeManager.current
    val router = LocalMaterialListKeyRouter.current
    val modalOpen = LocalMaterialListModalState.current
    val suspended = modalOpen()
    var restore by remember(state) { mutableStateOf<Int?>(null) }

    LaunchedEffect(suspended) {
        if (suspended && state.actionFocused) {
            restore = state.current
        } else if (!suspended && restore != null) {
            val id = restore
            restore = null
            state.actions.firstOrNull { it.id == id && it.enabled }?.let { action ->
                if (action.focus.requestFocus()) {
                    // A scene can retain logical focus without emitting another focus callback.
                    state.current = action.id
                    state.actionFocused = true
                    state.focusedInModal = modalOpen()
                    router?.active = state
                    router?.inModal = modalOpen()
                }
            }
        }
    }

    DisposableEffect(state, router) {
        onDispose { if (router?.active === state) router.active = null }
    }

    SideEffect {
        state.preferSelectedEntry = !multiAction
        state.keyboardInput = { inputMode.requestInputMode(InputMode.Keyboard) }
        state.dispatch = { key, shift ->
            state.keyboardInput()
            if (key == "Tab") {
                // Skip siblings only during this search; direct focus and popup restoration stay native.
                state.skippingForTab = true
                try {
                    manager.moveFocus(if (shift) FocusDirection.Previous else FocusDirection.Next)
                } finally {
                    state.skippingForTab = false
                }
            } else {
                when (key) {
                    "ArrowDown" -> state.navigate(Key.DirectionDown)
                    "ArrowRight" -> state.navigate(Key.DirectionRight)
                    "ArrowUp" -> state.navigate(Key.DirectionUp)
                    "ArrowLeft" -> state.navigate(Key.DirectionLeft)
                    "Home" -> state.navigate(Key.MoveHome)
                    "End" -> state.navigate(Key.MoveEnd)
                    else -> false
                }
            }
        }
    }

    val containerModifier = modifier
        .then(if (singleSelection) Modifier.selectableGroup() else Modifier)
        .semantics {
            contentDescription = when {
                multiAction -> label
                multiSelection -> "Select one or more: $label"
                singleSelection -> "Select one: $label"
                else -> label
            }
            isTraversalGroup = true
            rowCount?.let { collectionInfo = CollectionInfo(it, 1) }
        }
        .focusProperties { onEnter = { state.enter(requestedFocusDirection) } }
        .focusGroup()
        .onPreviewKeyEvent { event ->
            val plain = !event.isCtrlPressed && !event.isMetaPressed && !event.isAltPressed
            if (!state.actionFocused || event.type != KeyEventType.KeyDown || !plain) {
                false
            } else {
                state.dispatch(event.listKeyName(), event.isShiftPressed)
            }
        }

    CompositionLocalProvider(LocalMaterialList provides state) {
        content(containerModifier)
    }
}

private fun KeyEvent.listKeyName(): String = when (key) {
    Key.DirectionDown -> "ArrowDown"
    Key.DirectionUp -> "ArrowUp"
    Key.DirectionLeft -> "ArrowLeft"
    Key.DirectionRight -> "ArrowRight"
    Key.MoveHome -> "Home"
    Key.MoveEnd -> "End"
    Key.Tab -> "Tab"
    else -> ""
}

/** One Tab stop per list. Arrows visit every enabled primary and secondary action, then wrap. */
@Composable
fun MaterialActionList(
    label: String,
    modifier: Modifier = Modifier,
    state: MaterialListState = remember { MaterialListState() },
    singleSelection: Boolean = false,
    multiSelection: Boolean = false,
    multiAction: Boolean = false,
    rowCount: Int? = null,
    verticalArrangement: Arrangement.Vertical = Arrangement.Top,
    content: @Composable ColumnScope.() -> Unit,
) {
    MaterialListHost(label, state, singleSelection, multiSelection, multiAction, rowCount, modifier) { hostModifier ->
        Column(hostModifier, verticalArrangement = verticalArrangement, content = content)
    }
}

/** Virtualized MaterialActionList backed by LazyColumn with arrow-key scroll-to-focus support. */
@Composable
fun MaterialLazyActionList(
    label: String,
    rowCount: Int,
    modifier: Modifier = Modifier,
    state: MaterialListState = remember { MaterialListState() },
    lazyState: LazyListState = rememberLazyListState(),
    selectedIndex: Int? = null,
    singleSelection: Boolean = false,
    multiSelection: Boolean = false,
    multiAction: Boolean = false,
    verticalArrangement: Arrangement.Vertical = Arrangement.Top,
    content: LazyListScope.() -> Unit,
) {
    val scope = rememberCoroutineScope()
    SideEffect {
        state.lazyState = lazyState
        state.lazyRowCount = rowCount
        state.lazySelectedIndex = selectedIndex
        state.lazyScope = scope
    }
    DisposableEffect(state) {
        onDispose {
            state.lazyState = null
            state.lazyRowCount = 0
            state.lazySelectedIndex = null
            state.lazyScope = null
        }
    }
    MaterialListHost(label, state, singleSelection, multiSelection, multiAction, rowCount, modifier) { hostModifier ->
        LazyColumn(
            modifier = hostModifier,
            state = lazyState,
            verticalArrangement = verticalArrangement,
            content = content,
        )
    }
}

@Composable
fun MaterialListRowScope(rowIndex: Int, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalMaterialListRowIndex provides rowIndex, content = content)
}

/** Attach before the official component's focus target. Outside a list this is a no-op. */
@Composable
fun Modifier.materialListAction(
    enabled: Boolean = true,
    selected: Boolean = false,
    onActivate: (() -> Unit)? = null,
): Modifier {
    val list = LocalMaterialList.current ?: return this
    val rowIndex = LocalMaterialListRowIndex.current
    val router = LocalMaterialListKeyRouter.current
    val modalOpen = LocalMaterialListModalState.current
    val action = remember(list) { MaterialListState.Action(list.nextId++, FocusRequester()) }

    SideEffect {
        action.enabled = enabled
        action.selected = selected
        action.activate = onActivate
        action.rowIndex = rowIndex
    }
    DisposableEffect(list, action) {
        list.actions.add(action)
        onDispose { list.actions.remove(action) }
    }

    return this
        .focusRequester(action.focus)
        .focusProperties { canFocus = enabled && (!list.skippingForTab || list.current == action.id) }
        .onFocusChanged {
            if (it.isFocused) {
                list.current = action.id
                list.actionFocused = true
                list.focusedInModal = modalOpen()
                router?.active = list
                router?.inModal = modalOpen()
            } else if (list.current == action.id && (list.focusedInModal || !modalOpen())) {
                list.actionFocused = false
                if (router?.active === list) router.active = null
            }
        }
        .onPointerEvent(PointerEventType.Press, PointerEventPass.Initial) { event ->
            if (enabled && event.changes.none { it.isConsumed }) action.focus.requestFocus()
        }
        // Clipping must not collapse off-screen rows to Rect.Zero and reorder navigation.
        .onGloballyPositioned { action.bounds = it.findRootCoordinates().localBoundingBoxOf(it, clipBounds = false) }
}
