package com.lindstruct.foundry.model

import kotlinx.serialization.Serializable

@Serializable
enum class Column(val label: String, val editable: Boolean = true) {
    Check("Select", false),
    Name("Name"),
    Value("Value"),
    Resolved("Resolved", false),
    Type("Type"),
    Description("Description"),
}

@Serializable
data class GridState(
    val path: String = "",
    val column: Column = Column.Name,
    val checked: Set<String> = emptySet(),
    val anchor: String? = null,
)

data class KeyStroke(
    val key: String,
    val shift: Boolean = false,
    val command: Boolean = false,
    val alt: Boolean = false,
    val composing: Boolean = false,
)

enum class GridAction {
    None,
    Edit,
    ContextMenu,
    ResizeLeft,
    ResizeRight,
    Copy,
    Cut,
    Paste,
    Delete,
    Duplicate,
    Search,
    Undo,
    Redo,
}

data class GridResult(
    val state: GridState,
    val consumed: Boolean,
    val action: GridAction = GridAction.None,
)

/** Platform-independent interpretation; text fields keep their own native editing keys. */
fun gridKey(state: GridState, rows: List<String>, stroke: KeyStroke): GridResult {
    fun result(next: GridState = state, action: GridAction = GridAction.None) = GridResult(next, true, action)
    if (stroke.composing) return GridResult(state, false)
    val key = stroke.key.lowercase()
    if (!stroke.command && (
            key == "contextmenu" ||
                stroke.shift && key == "f10" ||
                stroke.alt && !stroke.shift && key == "arrowdown"
            )
    ) {
        return result(action = GridAction.ContextMenu)
    }
    if (stroke.alt) {
        return when {
            stroke.shift && !stroke.command && key == "arrowleft" -> result(action = GridAction.ResizeLeft)
            stroke.shift && !stroke.command && key == "arrowright" -> result(action = GridAction.ResizeRight)
            else -> GridResult(state, false)
        }
    }
    if (key == "tab") return GridResult(state.copy(anchor = null), false)
    if (stroke.command) {
        when (key) {
            "a" -> return result(state.copy(checked = state.checked + rows, anchor = null))
            "c" -> return result(action = GridAction.Copy)
            "d" -> return result(action = GridAction.Duplicate)
            "f" -> return result(action = GridAction.Search)
            "x" -> return result(action = GridAction.Cut)
            "v" -> return result(action = GridAction.Paste)
            "z" -> return result(action = if (stroke.shift) GridAction.Redo else GridAction.Undo)
            "y" -> return result(action = GridAction.Redo)
        }
    }
    if (!stroke.command && !stroke.shift && key == "/") return result(action = GridAction.Search)
    if (key == "escape") return result(state.copy(path = "", checked = emptySet(), anchor = null))
    if (rows.isEmpty()) return GridResult(state, false)
    val index = rows.indexOf(state.path).coerceAtLeast(0)
    val path = rows[index]
    if (state.path !in rows && !stroke.command &&
        key in listOf("arrowup", "arrowdown", "arrowleft", "arrowright")
    ) {
        return result(state.copy(path = rows.first(), column = Column.Name))
    }
    if (key == "enter" || key == "f2") {
        val action = if (state.column.editable) GridAction.Edit else GridAction.None
        return result(state.copy(path = path), action)
    }
    if (key == "delete" || key == "backspace") return result(action = GridAction.Delete)
    if (key == " " || key == "space") {
        if (stroke.command && stroke.shift) return result()
        val checked = when {
            stroke.shift -> setOf(path)
            path in state.checked -> state.checked - path
            else -> state.checked + path
        }
        return result(state.copy(path = path, checked = checked, anchor = null))
    }
    val column = state.column.ordinal
    val targetRow = when (key) {
        "arrowup" -> if (stroke.command) 0 else (index - 1).coerceAtLeast(0)
        "arrowdown" -> if (stroke.command) rows.lastIndex else (index + 1).coerceAtMost(rows.lastIndex)
        "home" -> if (stroke.command) 0 else index
        "end" -> if (stroke.command) rows.lastIndex else index
        "arrowleft", "arrowright" -> index
        else -> return GridResult(state, false)
    }
    val targetColumn = when (key) {
        "arrowleft" -> if (stroke.command) Column.Name.ordinal else (column - 1).coerceAtLeast(0)
        "arrowright" -> {
            if (stroke.command) Column.Description.ordinal
            else (column + 1).coerceAtMost(Column.entries.lastIndex)
        }
        "home" -> Column.Name.ordinal
        "end" -> Column.Description.ordinal
        else -> column
    }
    val extend = stroke.shift && (key == "arrowup" || key == "arrowdown")
    val anchor = if (extend) state.anchor?.takeIf { it in rows } ?: path else null
    val checked = if (extend) {
        val start = rows.indexOf(anchor).coerceAtLeast(0)
        rows.subList(minOf(start, targetRow), maxOf(start, targetRow) + 1).toSet()
    } else {
        state.checked
    }
    return result(
        next = state.copy(
            path = rows[targetRow],
            column = Column.entries[targetColumn],
            checked = checked,
            anchor = anchor,
        ),
    )
}

fun afterEdit(state: GridState, rows: List<String>, key: String, shift: Boolean): GridState {
    if (rows.isEmpty()) return state
    val row = rows.indexOf(state.path).coerceAtLeast(0)
    if (key == "Enter") {
        val target = (row + if (shift) -1 else 1).coerceIn(0, rows.lastIndex)
        return state.copy(path = rows[target])
    }
    val editable = Column.entries.filter { it.editable }
    val current = editable.indexOf(state.column).coerceAtLeast(0)
    val next = current + if (shift) -1 else 1
    return if (next in editable.indices) {
        state.copy(column = editable[next])
    } else {
        val targetRow = (row + if (shift) -1 else 1).coerceIn(0, rows.lastIndex)
        state.copy(
            path = rows[targetRow],
            column = if (shift) editable.last() else editable.first(),
        )
    }
}

/** Reserve the same first-available mnemonic letters as the original command menus. */
fun commandKeys(labels: List<String>): List<String> {
    val used = mutableSetOf<Char>()
    return labels.map { label ->
        val initials = label.split(Regex("[^a-zA-Z0-9]+")).joinToString("") { it.take(1) }
        val key = (initials + label + "1234567890").uppercase().first {
            (it in 'A'..'Z' || it in '0'..'9') && it !in used
        }
        used += key
        key.toString()
    }
}

fun visibleGroups(groups: List<String>, collapsed: Set<String>): List<String> =
    listOf("") + groups.filter { path ->
        path.isNotEmpty() && collapsed.none { parent -> path.startsWith("$parent.") }
    }
