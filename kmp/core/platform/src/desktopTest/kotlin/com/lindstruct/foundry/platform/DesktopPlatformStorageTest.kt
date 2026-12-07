package com.lindstruct.foundry.platform

import com.lindstruct.foundry.model.FileChange
import com.lindstruct.foundry.model.Source
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlinx.coroutines.runBlocking

class DesktopPlatformStorageTest {
    @Test
    fun conflictChecksAllPreimagesBeforeWritingAnyFile() = runBlocking {
        val folder = Files.createTempDirectory("foundry-files-test")
        Files.writeString(folder.resolve("a.tokens.json"), "upstream")
        Files.writeString(folder.resolve("b.tokens.json"), "original")
        val platform = DesktopPlatform(folder.resolve("recovery"))
        assertFailsWith<DiskConflict> {
            platform.saveFiles(
                folder.toString(),
                listOf(Source("a.tokens.json", "original"), Source("b.tokens.json", "original")),
                listOf(
                    FileChange("b.tokens.json", "original", "edited"),
                    FileChange("a.tokens.json", "original", "edited"),
                ),
            )
        }
        assertEquals("original", Files.readString(folder.resolve("b.tokens.json")))
        assertEquals("upstream", Files.readString(folder.resolve("a.tokens.json")))
    }

    @Test
    fun folderWritesRejectTraversalAndPreserveUtf8BomAndCrlf() = runBlocking {
        val folder = Files.createTempDirectory("foundry-path-test")
        val platform = DesktopPlatform(folder.resolve("recovery"))
        assertFailsWith<IllegalArgumentException> {
            platform.saveFiles(folder.toString(), emptyList(), listOf(FileChange("../outside.json", null, "bad")))
        }
        val text = "\uFEFF{\r\n\t\"å\": {}\r\n}\r\n"
        platform.saveFiles(folder.toString(), emptyList(), listOf(FileChange("nested/tokens.json", null, text)))
        assertContentEquals(text.encodeToByteArray(), Files.readAllBytes(folder.resolve("nested/tokens.json")))
    }

    @Test
    fun staleRecoveryWriterCannotOverwriteNewerCopy() = runBlocking {
        val folder = Files.createTempDirectory("foundry-recovery-test")
        val first = DesktopPlatform(folder)
        val second = DesktopPlatform(folder)
        assertEquals(RecoveryEnvelope(), first.loadRecovery())
        val saved = first.saveRecovery(0, "first draft")
        assertFailsWith<RecoveryConflict> { second.saveRecovery(0, "stale draft") }
        assertEquals(saved, second.loadRecovery())
    }
}
