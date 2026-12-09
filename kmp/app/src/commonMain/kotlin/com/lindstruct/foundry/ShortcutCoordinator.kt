package com.lindstruct.foundry

import com.lindstruct.foundry.designsystem.ShortcutUiState
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.feature.tokens.openMoveSelectionDialog
import com.lindstruct.foundry.feature.tokens.openNewTokenDialog
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.WorkspaceRoute

/** Handles global access keys, key-tips overlays, and menu/toolbar shortcut dispatch. */
fun handleAccessKey(
    session: FoundrySession,
    shortcuts: ShortcutUiState,
    key: String,
    command: Boolean,
    shift: Boolean,
): Boolean {
    shortcuts.keyboardNavigation = true
    val letter = key.uppercase()
    if (command) {
        val noModal = session.dialog == null &&
            session.reviews.pending == null &&
            session.reviews.conflict == null &&
            session.sync.incomingReview == null
        when (letter) {
            "S" -> {
                if (shift) {
                    session.route = WorkspaceRoute.Workspace
                } else if (noModal && session.finishInline()) {
                    session.reviews.reviewForSave()
                }
                return true
            }
            "Z" -> if (noModal && session.inline == null && !session.gridFocused) {
                if (shift) session.repo.redo() else session.repo.undo()
                return true
            }
            "Y" -> if (noModal && session.inline == null && !session.gridFocused) {
                session.repo.redo()
                return true
            }
            "F" -> if (noModal && session.inline == null && session.route == WorkspaceRoute.Tokens) {
                session.focusTarget = "search"
                return true
            }
            "D" -> if (noModal &&
                session.inline == null &&
                session.route == WorkspaceRoute.Tokens &&
                session.selection.isNotEmpty() &&
                !session.repo.busy
            ) {
                openMoveSelectionDialog(session, "duplicate")
                return true
            }
        }
    }
    if (command || !shortcuts.keyTips || shortcuts.menuTarget != null) return false
    if (key == "Tab") {
        shortcuts.dismissKeyTips()
        return false
    }
    if (key != "Escape" && !session.finishInline()) return true
    val tipGroup = shortcuts.tipGroup
    if (tipGroup != null) {
        return handleTipGroupKey(session, shortcuts, tipGroup, key, letter)
    }
    return handleTopLevelTipKey(session, shortcuts, letter)
}

private fun handleTipGroupKey(
    session: FoundrySession,
    shortcuts: ShortcutUiState,
    tipGroup: String,
    key: String,
    letter: String,
): Boolean {
    if (key == "Escape") {
        shortcuts.tipGroup = null
        return true
    }
    val hasSelection = session.selection.isNotEmpty() && !session.repo.busy
    val action: (() -> Unit)? = if (!hasSelection) {
        null
    } else {
        when (tipGroup to letter) {
            "bulk" to "R" -> ({ session.showBulk("rename") })
            "bulk" to "V" -> ({ session.showBulk("value") })
            "bulk" to "T" -> ({ session.showBulk("type") })
            "bulk" to "D" -> ({ session.showBulk("description") })
            "bulk" to "X" -> ({ session.showBulk("transform") })
            "structure" to "M" -> ({ openMoveSelectionDialog(session, "move") })
            "structure" to "U" -> ({ openMoveSelectionDialog(session, "duplicate") })
            "structure" to "D" -> ({
                session.showDialog(
                    DialogState.DeleteSelection,
                    mapOf("paths" to session.selection.joinToString(",")),
                )
            })
            else -> null
        }
    }
    if (action != null) {
        shortcuts.dismissKeyTips()
        action()
    }
    return true
}

private fun handleTopLevelTipKey(
    session: FoundrySession,
    shortcuts: ShortcutUiState,
    letter: String,
): Boolean {
    when (letter) {
        "T" -> {
            session.route = WorkspaceRoute.Tokens
            shortcuts.dismissKeyTips()
        }
        "V" -> {
            session.route = WorkspaceRoute.Variants
            shortcuts.dismissKeyTips()
        }
        "W" -> {
            session.route = WorkspaceRoute.Workspace
            shortcuts.dismissKeyTips()
        }
        "4" -> {
            session.route = WorkspaceRoute.Changes
            shortcuts.dismissKeyTips()
        }
        "5" -> {
            session.route = WorkspaceRoute.Figma
            shortcuts.dismissKeyTips()
        }
        "F" -> shortcuts.menuTarget = "File"
        "E" -> shortcuts.menuTarget = "Edit"
        "I" -> shortcuts.menuTarget = "View"
        "K" -> shortcuts.menuTarget = "Help"
        "S" -> {
            session.focusTarget = "search"
            shortcuts.dismissKeyTips()
        }
        "H" -> {
            session.setGroupsOpen(true)
            shortcuts.menuTarget = "Group actions"
        }
        "G" -> {
            session.focusTarget = "groups"
            shortcuts.dismissKeyTips()
        }
        "C" -> {
            session.focusTarget = "controls"
            shortcuts.dismissKeyTips()
        }
        "N" -> {
            openNewTokenDialog(session)
            shortcuts.dismissKeyTips()
        }
        "D" -> {
            session.showInspector()
            shortcuts.dismissKeyTips()
        }
        "B" -> {
            session.focusTarget = "bulk"
            shortcuts.tipGroup = "bulk"
        }
        "M" -> {
            session.focusTarget = "structure"
            shortcuts.tipGroup = "structure"
        }
        "R" -> {
            session.route = WorkspaceRoute.Changes
            shortcuts.dismissKeyTips()
        }
        "ESCAPE" -> shortcuts.dismissKeyTips()
        else -> {
            shortcuts.dismissKeyTips()
            return false
        }
    }
    return true
}
