package com.lindstruct.foundry.platform

import java.nio.file.Files
import kotlin.io.path.ExperimentalPathApi
import kotlin.io.path.Path
import kotlin.io.path.deleteExisting
import kotlin.io.path.deleteRecursively
import kotlin.io.path.exists
import kotlin.io.path.writeText
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout

class DesktopFolderMonitorTest {
    @OptIn(ExperimentalPathApi::class)
    @Test
    fun observesNestedCreationModificationAndDeletionAndClosesWhenCancelled() = runBlocking {
        val root = Files.createTempDirectory("foundry-monitor")
        val events = Channel<Unit>(Channel.UNLIMITED)
        val monitor = launch { desktopFolderChanges(root).collect { events.send(Unit) } }
        suspend fun next() {
            withTimeout(10_000) { events.receive() }
        }
        try {
            next() // Recursive registration has completed.
            val nested = root.resolve("sets").let { Files.createDirectory(it) }
            nested.resolve("color.tokens.json").writeText("{}")
            next()
            nested.resolve("color.tokens.json").writeText("{ }")
            next()
            nested.resolve("color.tokens.json").deleteExisting()
            next()
            monitor.cancelAndJoin()
            assertTrue(monitor.isCancelled)
            root.deleteRecursively()
            assertFalse(root.exists())
        } finally {
            monitor.cancelAndJoin()
            if (root.exists()) root.deleteRecursively()
        }
    }

    @Test
    fun desktopFolderIdentityNormalizesEquivalentPaths() {
        val path = Path(".").toAbsolutePath().normalize()
        val platform = DesktopPlatform(path)
        assertEquals(
            platform.folderIdentity(path.toString()),
            platform.folderIdentity(path.resolve("sub/..").toString()),
        )
    }
}
