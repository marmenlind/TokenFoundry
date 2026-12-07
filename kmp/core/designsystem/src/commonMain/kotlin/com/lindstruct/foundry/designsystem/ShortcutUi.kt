package com.lindstruct.foundry.designsystem

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.key

@Stable
class ShortcutUiState {
    var keyTips by mutableStateOf(false)
    var tipGroup by mutableStateOf<String?>(null)
    var menuTarget by mutableStateOf<String?>(null)
    var keyboardNavigation by mutableStateOf(false)
    var inputFocused by mutableStateOf(false)

    var onToggleKeyTips: () -> Unit = {
        keyboardNavigation = true
        keyTips = !keyTips
        tipGroup = null
    }

    fun dismissKeyTips() {
        keyTips = false
        tipGroup = null
    }
}

val LocalShortcutUi = staticCompositionLocalOf { ShortcutUiState() }

fun KeyEvent.letter(): String {
    val letters = listOf(
        Key.A, Key.B, Key.C, Key.D, Key.E, Key.F, Key.G, Key.H, Key.I, Key.J,
        Key.K, Key.L, Key.M, Key.N, Key.O, Key.P, Key.Q, Key.R, Key.S, Key.T,
        Key.U, Key.V, Key.W, Key.X, Key.Y, Key.Z, Key.One, Key.Two, Key.Three,
        Key.Four, Key.Five, Key.Six, Key.Seven, Key.Eight, Key.Nine, Key.Zero,
    )
    val index = letters.indexOf(key)
    return if (index < 0) "" else "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890"[index].toString()
}
