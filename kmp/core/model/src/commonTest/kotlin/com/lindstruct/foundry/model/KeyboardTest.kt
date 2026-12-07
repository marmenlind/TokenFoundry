package com.lindstruct.foundry.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class KeyboardTest {
    private val rows = listOf("a", "b", "c", "d")

    @Test
    fun arrowsClampAndCommandJumpsToEdges() {
        val start = GridState("b", Column.Value)
        assertEquals("c", gridKey(start, rows, KeyStroke("ArrowDown")).state.path)
        assertEquals("a", gridKey(start, rows, KeyStroke("ArrowUp", command = true)).state.path)
        assertEquals("d", gridKey(start, rows, KeyStroke("ArrowDown", command = true)).state.path)
        assertEquals(Column.Name, gridKey(start, rows, KeyStroke("Home")).state.column)
        assertEquals(GridState("d", Column.Description), gridKey(start, rows, KeyStroke("End", command = true)).state)
        assertEquals(Column.Check, gridKey(GridState("a", Column.Check), rows, KeyStroke("ArrowLeft")).state.column)
    }

    @Test
    fun rangeSelectionGrowsAndShrinksFromOriginalAnchor() {
        val start = GridState("b")
        val extended = gridKey(start, rows, KeyStroke("ArrowDown", shift = true)).state
        assertEquals(setOf("b", "c"), extended.checked)
        val expanded = gridKey(extended, rows, KeyStroke("ArrowDown", shift = true)).state
        assertEquals(setOf("b", "c", "d"), expanded.checked)
        assertEquals(setOf("b", "c"), gridKey(expanded, rows, KeyStroke("ArrowUp", shift = true)).state.checked)
    }

    @Test
    fun selectionOnlyIncludesVisibleRowsAndEscapeClearsIt() {
        val selected = gridKey(GridState("b"), rows.take(2), KeyStroke("a", command = true)).state
        assertEquals(setOf("a", "b"), selected.checked)
        val toggle = gridKey(selected, rows, KeyStroke("Space")).state
        assertEquals(setOf("a"), toggle.checked)
        val cleared = gridKey(toggle, rows, KeyStroke("Escape")).state
        assertTrue(cleared.checked.isEmpty())
        assertEquals("", cleared.path)
    }

    @Test
    fun editingNavigationSkipsReadonlyColumnsAndWraps() {
        assertEquals(Column.Type, afterEdit(GridState("a", Column.Value), rows, "Tab", false).column)
        assertEquals(GridState("b", Column.Name), afterEdit(GridState("a", Column.Description), rows, "Tab", false))
        assertEquals(GridState("a", Column.Description), afterEdit(GridState("b", Column.Name), rows, "Tab", true))
        assertEquals("a", afterEdit(GridState("b"), rows, "Enter", true).path)
    }

    @Test
    fun imeAndNativeTabAreNotConsumed() {
        assertFalse(gridKey(GridState("a"), rows, KeyStroke("Enter", composing = true)).consumed)
        assertFalse(gridKey(GridState("a"), rows, KeyStroke("Tab")).consumed)
        assertEquals(GridAction.None, gridKey(GridState("a", Column.Resolved), rows, KeyStroke("F2")).action)
    }

    @Test
    fun contextMenusAndColumnSizingMatchReferenceKeys() {
        assertEquals(GridAction.ContextMenu, gridKey(GridState("a"), rows, KeyStroke("F10", shift = true)).action)
        assertEquals(GridAction.ContextMenu, gridKey(GridState("a"), rows, KeyStroke("ArrowDown", alt = true)).action)
        assertEquals(
            GridAction.ResizeRight,
            gridKey(GridState("a"), rows, KeyStroke("ArrowRight", shift = true, alt = true)).action,
        )
    }

    @Test
    fun collapsedGroupsOnlyChangeVisibleRows() {
        val groups = listOf("a", "a.b", "a.b.c", "z")
        assertEquals(listOf("", "a", "z"), visibleGroups(groups, setOf("a")))
        assertEquals(listOf("", "a", "a.b", "z"), visibleGroups(groups, setOf("a.b")))
        assertEquals(listOf("", "a", "a.b", "a.b.c", "z"), visibleGroups(groups, emptySet()))
    }

    @Test
    fun selectingTheVisiblePageKeepsSelectionsOnOtherPages() {
        val next = gridKey(
            GridState("a", checked = setOf("another-page")),
            listOf("a", "b"),
            KeyStroke("a", command = true),
        )
        assertEquals(setOf("another-page", "a", "b"), next.state.checked)
    }
}
