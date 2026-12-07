@file:OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
package com.lindstruct.foundry.engine

import com.lindstruct.foundry.model.Column
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.sameSources
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.testing.MemoryPlatform
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

private class FolderPlatform : MemoryPlatform() {
    override val monitorsFolders = true
    var disk = listOf(
        Source(
            "tokens.json",
            """{"a":{"${'$'}type":"number","${'$'}value":1},"b":{"${'$'}type":"number","${'$'}value":2}}""",
        ),
    )
    val hints = MutableSharedFlow<Unit>(extraBufferCapacity = 8)
    var reads = 0
    var stopped = 0
    var unavailable = false
    var beforeRead: suspend () -> Unit = {}

    override fun folderIdentity(destination: String) = destination.lowercase().replace('\\', '/').trimEnd('/')

    override fun destinationChanges(destination: String): Flow<Unit> = flow {
        try {
            emit(Unit)
            hints.collect { emit(Unit) }
        } finally {
            stopped++
        }
    }

    override suspend fun readDestination(destination: String): List<Source> {
        reads++
        val observed = disk
        beforeRead()
        check(!unavailable) { "Folder unavailable" }
        return observed
    }

    fun external(a: Int = 1, b: Int = 2) {
        disk = disk.map { it.copy(text = it.text.replace(":1", ":$a").replace(":2", ":$b")) }
    }
}

class FolderWorkflowTest {
    private val engine = DomainEngine(createEngine())

    @AfterTest
    fun close() = engine.close()

    private suspend fun TestScope.open(platform: FolderPlatform): FoundrySession =
        FoundrySession(engine, platform, backgroundScope).also {
            it.start()
            it.repo.openSnapshot(Snapshot("Project", platform.disk), "C:/Project")
            runCurrent()
            advanceTimeBy(201)
            runCurrent()
        }

    private fun edit(session: FoundrySession, value: String) {
        session.select("a", Column.Value)
        session.beginInline()
        session.inlineText(value)
        session.commitInline()
    }

    private fun value(session: FoundrySession, path: String) =
        engine.inspectToken(
            session.repo.project!!.history.current,
            path,
            session.repo.project!!.resolver,
            session.repo.project!!.contexts,
        )!!.value

    @Test
    fun recentFolderResumesTheExistingDraftAndDeduplicatesItsIdentity() = runTest {
        val platform = FolderPlatform()
        val session = open(platform)
        val id = session.repo.project!!.id
        edit(session, "4")
        session.showDialog(DialogState.EditSource("tokens.json"), mapOf("text" to "unfinished {"))
        session.dismissDialog()
        session.activate(null)
        val reads = platform.reads
        platform.external(b = 9)
        session.reopenFolder("c:/project/")
        runCurrent()
        assertEquals(id, session.repo.project!!.id)
        assertEquals(reads, platform.reads)
        assertEquals(JsonPrimitive(4), value(session, "a"))
        assertEquals("unfinished {", session.repo.form("source:tokens.json")["text"])
        assertEquals(1, session.repo.recovery.projects.size)
        assertEquals(1, session.repo.recovery.recentFolders.size)
        advanceTimeBy(201)
        runCurrent()
        session.repo.flushRecovery()
        val restored = FoundrySession(engine, platform, backgroundScope)
        restored.start()
        assertEquals(id, restored.repo.project!!.id)
        assertEquals(1, restored.repo.recovery.recentFolders.size)
        assertEquals("unfinished {", restored.repo.form("source:tokens.json")["text"])
        restored.repo.forgetRecentFolder("c:/project/")
        assertTrue(restored.repo.recovery.recentFolders.isEmpty())
        assertEquals(id, restored.repo.project!!.id)
    }

    @Test
    fun notificationsOnlyObserveAndReviewMergesExternalEditsWithoutWriting() = runTest {
        val platform = FolderPlatform()
        val session = open(platform)
        edit(session, "4")
        session.showDialog(DialogState.EditSource("tokens.json"), mapOf("text" to "unfinished {"))
        session.dismissDialog()
        val before = session.repo.project!!.history
        platform.external(b = 9)
        platform.hints.emit(Unit)
        runCurrent()
        advanceTimeBy(201)
        runCurrent()
        assertTrue(session.sync.folderChanged)
        assertEquals(before, session.repo.project!!.history)
        assertNull(session.reviews.pending)
        session.sync.checkFolder()
        runCurrent()
        assertNotNull(session.reviews.pending)
        assertEquals(before, session.repo.project!!.history)
        assertEquals(listOf("tokens.json"), session.reviews.pending!!.review.previewChanges!!.map { it.path })
        assertTrue(session.reviews.pending!!.review.diff.contains(":9"))
        assertTrue(session.reviews.pending!!.review.impact.any { it.path == "b" })
        session.reviews.acceptReview()
        runCurrent()
        assertNull(session.reviews.pending)
        assertFalse(session.sync.folderChanged)
        assertEquals(JsonPrimitive(4), value(session, "a"))
        assertEquals(JsonPrimitive(9), value(session, "b"))
        assertEquals("unfinished {", session.repo.form("source:tokens.json")["text"])
        assertEquals(
            platform.disk.single(),
            session.repo.project!!.history.current.baseline.first { it.path == "tokens.json" },
        )
        assertTrue(session.workspaceChanges.changes.isNotEmpty())
        assertTrue(platform.disk.single().text.contains(":1"))
    }

    @Test
    fun filesChangingDuringReviewRequireANewReview() = runTest {
        val platform = FolderPlatform()
        val session = open(platform)
        edit(session, "4")
        platform.external(b = 8)
        session.sync.checkFolder()
        runCurrent()
        val first = session.reviews.pending
        assertNotNull(first)
        val before = session.repo.project!!.history
        platform.disk = platform.disk.map { it.copy(text = it.text.replace(":8", ":9")) }
        session.reviews.acceptReview()
        runCurrent()
        assertNotNull(session.reviews.pending)
        assertNotEquals(first, session.reviews.pending)
        assertEquals(before, session.repo.project!!.history)
        assertTrue(session.repo.message.contains("changed again"))
        session.reviews.acceptReview()
        runCurrent()
        assertEquals(JsonPrimitive(9), value(session, "b"))
        assertEquals(JsonPrimitive(4), value(session, "a"))
    }

    @Test
    fun folderConflictsSurviveRestartAndRecheckDiskBeforeApplyingChoices() = runTest {
        val platform = FolderPlatform()
        val session = open(platform)
        edit(session, "4")
        platform.external(a = 8)
        session.sync.checkFolder()
        runCurrent()
        val request = assertNotNull(session.reviews.conflict)
        assertTrue(request.folderReview)
        advanceTimeBy(201)
        runCurrent()
        session.repo.flushRecovery()
        val restored = FoundrySession(engine, platform, backgroundScope)
        restored.start()
        assertEquals(request, restored.reviews.conflict)
        val choices = JsonArray(request.conflicts.map { obj("id" to it.id.j(), "keep" to "draft".j()) })
        restored.reviews.resolveConflicts(choices)
        platform.disk = platform.disk.map { it.copy(text = it.text.replace(":8", ":9")) }
        restored.reviews.acceptReview()
        runCurrent()
        assertEquals(JsonPrimitive(4), value(restored, "a"))
        assertNotNull(restored.reviews.conflict)
        assertTrue(restored.reviews.conflict!!.args.toString().contains(":9"))
        assertNull(restored.reviews.pending)
    }

    @Test
    fun anOldScanCannotAttachToAnotherProjectAndSwitchingStopsItsMonitor() = runTest {
        val platform = FolderPlatform()
        val session = open(platform)
        val old = session.repo.project!!.id
        val release = CompletableDeferred<Unit>()
        platform.beforeRead = { release.await() }
        platform.external(b = 9)
        platform.hints.emit(Unit)
        runCurrent()
        advanceTimeBy(201)
        runCurrent()
        session.repo.openSnapshot(Snapshot("Other", listOf(Source("other.tokens.json", "{}"))))
        release.complete(Unit)
        runCurrent()
        assertNotEquals(old, session.repo.project!!.id)
        assertNull(session.sync.folderObservation)
        assertFalse(session.sync.folderChanged)
        assertTrue(platform.stopped > 0)
    }

    @Test
    fun unavailableFoldersKeepDraftsAndRetryObservesThemAgain() = runTest {
        val platform = FolderPlatform()
        val session = open(platform)
        edit(session, "4")
        val before = session.repo.project!!.history
        platform.unavailable = true
        platform.hints.emit(Unit)
        runCurrent()
        advanceTimeBy(201)
        runCurrent()
        assertEquals("Folder unavailable", session.sync.folderObservation!!.problem)
        assertEquals(before, session.repo.project!!.history)
        platform.unavailable = false
        platform.external(b = 9)
        session.sync.retryFolderMonitor()
        runCurrent()
        advanceTimeBy(201)
        runCurrent()
        assertEquals("", session.sync.folderObservation!!.problem)
        assertTrue(session.sync.folderChanged)
        assertEquals(before, session.repo.project!!.history)
    }

    @Test
    fun sourceOrderingDoesNotProduceAFalseExternalChange() {
        val files = listOf(Source("a.json", "{}"), Source("b.json", "{}"))
        assertTrue(sameSources(files, files.reversed()))
        assertFalse(sameSources(files, files.dropLast(1)))
        assertFalse(sameSources(files, files.map { it.copy(text = "{ }") }))
    }
}
