@file:OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class, kotlin.js.ExperimentalWasmJsInterop::class)

package com.lindstruct.foundry

import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.window.ComposeViewport
import com.lindstruct.foundry.engine.DomainEngine
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.createEngine
import com.lindstruct.foundry.platform.createPlatform

@JsFun("() => document.getElementById('loading')?.remove()")
private external fun removeLoading()

fun main() {
    removeLoading()
    ComposeViewport {
        val scope = rememberCoroutineScope()
        val engine = remember { DomainEngine(createEngine()) }
        val session = remember { FoundrySession(engine, createPlatform(), scope) }
        LaunchedEffect(Unit) { session.start() }
        DisposableEffect(Unit) { onDispose { engine.close() } }
        FoundryApp(session)
    }
}
