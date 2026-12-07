package com.lindstruct.foundry

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import com.lindstruct.foundry.engine.DomainEngine
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.createEngine
import com.lindstruct.foundry.model.exampleSnapshot
import com.lindstruct.foundry.model.tokenTypes
import com.lindstruct.foundry.platform.DesktopPlatform
import com.lindstruct.foundry.platform.createPlatform
import java.awt.event.WindowAdapter
import java.awt.event.WindowEvent
import kotlinx.coroutines.launch

fun main(args: Array<String>) {
    if ("--verify-runtime" in args) {
        DomainEngine(createEngine()).use { engine ->
            val view = engine.inspect(exampleSnapshot())
            check(view.rows.map { it.type }.toSet() == tokenTypes.toSet())
            check(view.rows.all { it.issue.isEmpty() })
            println("TokenFoundry JVM runtime verified: ${view.rows.size} tokens, ${tokenTypes.size} DTCG types")
        }
        return
    }
    foundryWindow()
}

private fun foundryWindow() = application {
    val scope = rememberCoroutineScope()
    val engine = remember { DomainEngine(createEngine()) }
    val session = remember { FoundrySession(engine, createPlatform(), scope) }
    var closeFailed by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { session.start() }
    DisposableEffect(Unit) { onDispose { engine.close() } }

    val title = session.repo.project?.history?.current?.name?.let { "$it — TokenFoundry" } ?: "TokenFoundry"
    Window(
        onCloseRequest = {
            scope.launch {
                try {
                    session.repo.flushRecovery()
                    exitApplication()
                } catch (_: Exception) {
                    closeFailed = true
                }
            }
        },
        title = title,
        state = rememberWindowState(width = 1440.dp, height = 900.dp),
    ) {
        DisposableEffect(window) {
            (session.platform as? DesktopPlatform)?.windowOwner = window
            val listener = object : WindowAdapter() {
                override fun windowActivated(event: WindowEvent) {
                    session.sync.folderWindowFocused()
                }
            }
            window.addWindowListener(listener)
            onDispose {
                window.removeWindowListener(listener)
                (session.platform as? DesktopPlatform)?.windowOwner = null
            }
        }
        FoundryApp(session)
        if (closeFailed) {
            AlertDialog(
                onDismissRequest = { closeFailed = false },
                title = { Text("Recovery could not be saved") },
                text = {
                    Text("Save a recovery copy before closing, or keep the app open and resolve the storage problem.")
                },
                confirmButton = {
                    TextButton(onClick = { session.repo.downloadRecovery() }) {
                        Text("Save recovery copy")
                    }
                },
                dismissButton = {
                    TextButton(onClick = { closeFailed = false }) { Text("Keep editing") }
                    TextButton(onClick = { exitApplication() }) { Text("Close without recovery") }
                },
            )
        }
    }
}
