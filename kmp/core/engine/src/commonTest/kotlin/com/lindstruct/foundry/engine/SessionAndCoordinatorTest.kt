@file:OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
package com.lindstruct.foundry.engine

import com.lindstruct.foundry.model.AppRecovery
import com.lindstruct.foundry.model.Column
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.FileChange
import com.lindstruct.foundry.model.RecoveryCodec
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.wireJson
import com.lindstruct.foundry.platform.ApiResponse
import com.lindstruct.foundry.platform.DiskConflict
import com.lindstruct.foundry.platform.OpenedFiles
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
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

class SessionAndCoordinatorTest {
    private val engine = DomainEngine(createEngine())

    @AfterTest
    fun close() = engine.close()

    private fun fixture() = Snapshot(
        "Project",
        listOf(
            Source(
                "tokens.json",
                """{"a":{"${'$'}type":"number","${'$'}value":1},"b":{"${'$'}type":"number","${'$'}value":2}}""",
            ),
        ),
    )

    private fun rowValue(session: FoundrySession, path: String) =
        engine.inspectToken(
            session.repo.project!!.history.current,
            path,
            session.repo.project!!.resolver,
            session.repo.project!!.contexts,
        )!!.value

    @Test
    fun cancellingAFilePickerReopensItsFormWithUnfinishedInput() = runTest {
        lateinit var session: FoundrySession
        val platform = object : MemoryPlatform() {
            override suspend fun openFiles(folder: Boolean): OpenedFiles? {
                assertNull(session.dialog)
                return null
            }
        }
        session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        session.showDialog(DialogState.ImportChanges)
        session.repo.setField("importChanges", "text", "unfinished proposal")
        session.openFiles(proposal = true)
        advanceUntilIdle()
        assertEquals(DialogState.ImportChanges, session.dialog)
        assertEquals("unfinished proposal", session.repo.form("importChanges")["text"])
        assertNull(session.reviews.pending)
    }

    @Test
    fun invalidChosenProposalsRetainTheirContentsForRepairInTheImportForm() = runTest {
        lateinit var session: FoundrySession
        val platform = object : MemoryPlatform() {
            override suspend fun openFiles(folder: Boolean): OpenedFiles {
                assertNull(session.dialog)
                return OpenedFiles("proposal", listOf(Source("changes.patch", "unfinished patch")))
            }
        }
        session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        val before = session.repo.project!!.history
        session.showDialog(DialogState.ImportChanges)
        session.openFiles(proposal = true)
        advanceUntilIdle()
        assertEquals(DialogState.ImportChanges, session.dialog)
        assertEquals("unfinished patch", session.repo.form("importChanges")["text"])
        assertEquals("patch", session.repo.form("importChanges")["format"])
        assertEquals(before, session.repo.project!!.history)
        assertNull(session.reviews.pending)
        assertTrue(session.repo.message.isNotEmpty())
    }

    @Test
    fun cancellingTheFirstDesktopFolderPickerRetainsTheDraftAndDoesNotExport() = runTest {
        var exports = 0
        val platform = object : MemoryPlatform() {
            override suspend fun download(name: String, bytes: ByteArray, mediaType: String) {
                exports++
            }
        }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        session.showDialog(DialogState.NewToken, mapOf("value" to "unfinished input"))
        session.dismissDialog()
        val before = session.repo.project!!.history
        session.reviews.reviewForSave()
        advanceUntilIdle()
        assertNull(session.reviews.pending)
        assertNull(session.repo.project!!.destination)
        assertEquals(0, exports)
        assertEquals(before, session.repo.project!!.history)
        assertEquals("unfinished input", session.repo.form("token")["value"])
    }

    @Test
    fun pendingSaveDestinationsStayWithTheirProjectAcrossNavigation() = runTest {
        val destinations = mutableListOf<String>()
        val platform = object : MemoryPlatform() {
            override suspend fun chooseDestination() = "first-folder"
            override suspend fun saveFiles(destination: String, expected: List<Source>, changes: List<FileChange>) {
                destinations += destination
            }
        }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        val first = session.repo.project!!.id
        session.reviews.save()
        advanceUntilIdle()
        assertEquals("first-folder", session.repo.project!!.savedReview!!.destination)
        session.repo.openSnapshot(fixture().copy(name = "Second"), "second-folder")
        session.reviews.save()
        advanceUntilIdle()
        session.reviews.acceptReview()
        advanceUntilIdle()
        assertEquals(listOf("second-folder"), destinations)
        session.activate(first)
        assertNotNull(session.reviews.pending)
        session.reviews.acceptReview()
        advanceUntilIdle()
        assertEquals(listOf("second-folder", "first-folder"), destinations)
    }

    @Test
    fun browserProjectsWithoutAFolderKeepTheReviewedDownloadWorkflow() = runTest {
        val platform = object : MemoryPlatform() {
            override val isWeb = true
            override suspend fun chooseDestination(): String? =
                error("The browser must not request a folder for a portable download.")
        }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        session.select("a", Column.Value)
        session.beginInline()
        session.inlineText("4")
        session.commitInline()
        val before = session.repo.project!!.history
        session.reviews.reviewForSave()
        advanceUntilIdle()
        assertEquals("download", session.reviews.pending!!.finalAction)
        assertFalse(session.reviews.pending!!.save)
        assertEquals(before, session.repo.project!!.history)
        session.reviews.cancelReview()
        assertEquals(before, session.repo.project!!.history)
    }

    @Test
    fun editsMadeDuringADesktopWriteStayUnsavedAgainstTheWrittenCheckpoint() = runTest {
        val writing = CompletableDeferred<Unit>()
        var written: List<FileChange> = emptyList()
        val platform = object : MemoryPlatform() {
            override suspend fun saveFiles(destination: String, expected: List<Source>, changes: List<FileChange>) {
                written = changes
                writing.await()
            }
        }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture(), "folder")
        fun edit(value: String) {
            session.select("a", Column.Value)
            session.beginInline()
            session.inlineText(value)
            session.commitInline()
        }
        edit("4")
        val reviewed = session.repo.project!!.history.current.files
        session.reviews.reviewForSave()
        runCurrent()
        session.reviews.acceptReview()
        runCurrent()
        assertTrue(session.repo.busy)
        assertTrue(written.any { it.after?.contains(":4") == true })
        edit("5")
        writing.complete(Unit)
        advanceUntilIdle()
        assertEquals(JsonPrimitive(5), rowValue(session, "a"))
        assertEquals(reviewed, session.repo.project!!.history.current.baseline)
        assertTrue(session.workspaceChanges.changes.any { it.after?.contains(":5") == true })
    }

    @Test
    fun cancelReviewAndValidationFailureRetainSourcesAndInput() = runTest {
        val session = FoundrySession(engine, MemoryPlatform(), this)
        session.start()
        session.repo.openSnapshot(fixture())
        val original = session.repo.project!!.history.current
        session.select("a", Column.Value)
        session.beginInline()
        session.inlineText("\"invalid\"")
        session.commitInline()
        assertEquals(original, session.repo.project!!.history.current)
        assertEquals("\"invalid\"", session.inline!!.fields["text"])
        session.cancelInline()
        session.reviews.prepare("edit", obj("path" to "a".j(), "value" to "4".j()))
        assertNotNull(session.reviews.pending)
        session.reviews.cancelReview()
        assertEquals(original, session.repo.project!!.history.current)
        assertTrue(session.repo.project!!.history.past.isEmpty())
    }

    @Test
    fun recoverySurvivesNavigationAndRestartWithAnUnfinishedForm() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        val id = session.repo.project!!.id
        session.showDialog(DialogState.EditSource("tokens.json"), mapOf("text" to "unfinished {"))
        session.repo.setField("source:tokens.json", "text", "unfinished {\n")
        session.dismissDialog()
        session.activate(null)
        advanceUntilIdle()
        val restored = FoundrySession(engine, platform, this)
        restored.start()
        restored.activate(id)
        assertEquals("unfinished {\n", restored.repo.form("source:tokens.json")["text"])
        assertEquals(
            session.repo.recovery.projects.first().history.current.files,
            restored.repo.project!!.history.current.files,
        )
    }

    @Test
    fun cancelledPersistenceStillAdvancesRevisionBeforeTheNextWrite() = runTest {
        val platform = MemoryPlatform().apply { delayWrite = 500 }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        advanceTimeBy(200)
        session.repo.renameProject("Next")
        advanceUntilIdle()
        assertEquals("", session.repo.storageProblem)
        assertTrue(platform.recovery.revision >= 2)
        assertEquals("Next", RecoveryCodec.decode(platform.recovery.payload).projects.single().history.current.name)
    }

    @Test
    fun reviewedSourceEditsResumeAcrossProjectSwitchAndRestartWithoutApplying() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        val id = session.repo.project!!.id
        val before = session.repo.project!!.history
        session.showDialog(
            DialogState.EditSource("tokens.json"),
            mapOf("file" to "tokens.json", "text" to fixture().files.single().text),
        )
        val input = fixture().files.single().text.replace(":1", ":4")
        session.repo.setField("source:tokens.json", "text", input)
        session.reviews.prepare("source", obj("file" to "tokens.json".j(), "text" to input.j()))
        val reviewed = assertNotNull(session.reviews.pending)
        session.activate(null)
        session.activate(id)
        assertEquals(reviewed, session.reviews.pending)
        assertEquals(before, session.repo.project!!.history)
        advanceUntilIdle()
        val restored = FoundrySession(engine, platform, this)
        restored.start()
        assertEquals(reviewed, restored.reviews.pending)
        assertEquals(DialogState.EditSource("tokens.json"), restored.dialog)
        assertEquals(before, restored.repo.project!!.history)
        assertTrue(restored.repo.project!!.forms.getValue("source:tokens.json").edited)
        restored.reviews.cancelReview()
        assertEquals(input, restored.repo.form("source:tokens.json")["text"])
        assertNull(restored.repo.project!!.savedReview)
        restored.reviews.prepare("source", obj("file" to "tokens.json".j(), "text" to input.j()))
        restored.reviews.acceptReview()
        assertEquals(JsonPrimitive(4), rowValue(restored, "a"))
        assertFalse("source:tokens.json" in restored.repo.project!!.forms)
        assertNull(restored.repo.project!!.savedReview)
    }

    @Test
    fun unfinishedFormsResumeAfterRestartAndRemovalDoesNotDiscardAppliedChanges() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        session.showDialog(DialogState.NewToken, mapOf("path" to "new"))
        session.repo.setField("token", "value", "unfinished {")
        advanceUntilIdle()
        val restored = FoundrySession(engine, platform, this)
        restored.start()
        assertEquals(DialogState.NewToken, restored.dialog)
        assertEquals("unfinished {", restored.repo.form("token")["value"])
        restored.dismissDialog()
        val before = restored.repo.project!!.history
        restored.resumeForm("token")
        assertEquals(DialogState.NewToken, restored.dialog)
        restored.removeForm("token")
        assertFalse("token" in restored.repo.project!!.forms)
        assertEquals(before, restored.repo.project!!.history)
    }

    @Test
    fun failedStorageRetainsEditableAndExportableDraft() = runTest {
        val platform = MemoryPlatform().apply { storageFails = true }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        advanceUntilIdle()
        session.select("a", Column.Value)
        session.beginInline()
        session.inlineText("7")
        session.commitInline()
        assertEquals(JsonPrimitive(7), rowValue(session, "a"))
        assertEquals("Storage unavailable", session.repo.storageProblem)
        assertTrue(engine.call("archive", session.repo.project!!.history.current).jsonArray.isNotEmpty())
    }

    @Test
    fun sharedSessionUsesExistingApiShapeAndDoesNotWriteUnchangedDraft() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        val source = session.repo.project!!.history.current
        val inspected = session.repo.view!!
        val cloud = obj(
            "id" to "a".repeat(64).j(),
            "name" to source.name.j(),
            "version" to JsonPrimitive(1),
            "draft" to obj(
                "revision" to inspected.revision.j(),
                "files" to wireJson.encodeToJsonElement(source.files),
            ),
            "baseline" to obj(
                "revision" to inspected.baselineRevision.j(),
                "files" to wireJson.encodeToJsonElement(source.baseline),
            ),
            "documents" to JsonArray(emptyList()),
            "incoming" to JsonArray(emptyList()),
            "activity" to JsonArray(emptyList()),
        )
        platform.respond = { path, _, _ ->
            if (path == "/git/session/anonymous") {
                ApiResponse(200, "{\"token\":\"anonymous\"}")
            } else {
                ApiResponse(200, cloud.toString())
            }
        }
        session.sync.syncCloud()
        advanceUntilIdle()
        session.sync.syncCloud()
        advanceUntilIdle()
        val create = platform.requests.first { it.first == "/git/workspaces" }
        assertEquals("POST", create.second)
        assertEquals(
            source.files,
            wireJson.decodeFromJsonElement(create.third!!.getValue("snapshot").jsonObject.getValue("files")),
        )
        assertEquals(0, platform.requests.count { it.second == "PUT" })
    }

    @Test
    fun githubSaveSendsReviewedPreimagesAndContinuesTheReturnedBranch() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        var proposed = 0
        platform.respond = { path, _, body ->
            when (path) {
                "/git/session/anonymous" -> ApiResponse(200, "{\"token\":\"anonymous\"}")
                "/git/open" -> ApiResponse(
                    200,
                    obj(
                        "repository" to "owner/repo".j(),
                        "revision" to "1".repeat(40).j(),
                        "root" to "".j(),
                        "files" to wireJson.encodeToJsonElement(fixture().files),
                    ).toString(),
                )
                "/git/propose" -> {
                    proposed++
                    assertTrue(body!!.getValue("changes").jsonArray.isNotEmpty())
                    val rev = proposed.toString().repeat(40)
                    val branch = "token-editor/branch"
                    val url = "https://github.com/owner/repo/pull/1"
                    ApiResponse(200, """{"url":"$url","branch":"$branch","revision":"$rev"}""")
                }
                else -> ApiResponse(404, "{}")
            }
        }
        session.sync.openRepository("owner/repo", "")
        advanceUntilIdle()
        repeat(2) { index ->
            session.select("a", Column.Value)
            session.beginInline()
            session.inlineText((index + 4).toString())
            session.commitInline()
            session.reviews.save()
            advanceUntilIdle()
            assertNotNull(session.reviews.pending)
            session.reviews.acceptReview()
            advanceUntilIdle()
        }
        assertEquals(2, proposed)
        assertEquals(
            "token-editor/branch",
            platform.requests.last { it.first == "/git/propose" }.third!!.string("branch"),
        )
        assertEquals(session.repo.project!!.history.current.files, session.repo.project!!.history.current.baseline)
    }

    @Test
    fun editsMadeDuringAGitHubWriteRemainUnsavedAgainstTheReviewedCheckpoint() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        session.repo.updateProject {
            it.copy(
                repository = obj(
                    "repository" to "owner/repo".j(),
                    "revision" to "1".repeat(40).j(),
                    "root" to "".j(),
                ),
            )
        }
        val release = CompletableDeferred<Unit>()
        platform.beforeResponse = { path, _ -> if (path == "/git/propose") release.await() }
        platform.respond = { path, _, _ ->
            if (path == "/git/session/anonymous") {
                ApiResponse(200, "{\"token\":\"anonymous\"}")
            } else {
                val url = "https://github.com/owner/repo/pull/1"
                val rev = "2".repeat(40)
                ApiResponse(200, """{"url":"$url","branch":"token-editor/branch","revision":"$rev"}""")
            }
        }
        fun edit(value: String) {
            session.select("a", Column.Value)
            session.beginInline()
            session.inlineText(value)
            session.commitInline()
        }
        edit("4")
        val written = session.repo.project!!.history.current.files
        session.reviews.save()
        runCurrent()
        session.reviews.acceptReview()
        runCurrent()
        assertTrue(session.repo.busy)
        edit("5")
        release.complete(Unit)
        advanceUntilIdle()
        assertEquals(JsonPrimitive(5), rowValue(session, "a"))
        assertEquals(written, session.repo.project!!.history.current.baseline)
        assertTrue(session.workspaceChanges.changes.isNotEmpty())
        assertNull(session.repo.project!!.savedReview)
    }

    @Test
    fun diskConflictRequiresExplicitChoicesAndNeverWritesBeforeReview() = runTest {
        var writes = 0
        var expectedFiles = emptyList<Source>()
        val latest = fixture().files.map { it.copy(text = it.text.replace(":1", ":8")) }
        val platform = object : MemoryPlatform() {
            override suspend fun readDestination(destination: String) = latest
            override suspend fun saveFiles(destination: String, expected: List<Source>, changes: List<FileChange>) {
                writes++
                if (writes == 1) throw DiskConflict(latest)
                expectedFiles = expected
            }
        }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture(), "folder")
        session.select("a", Column.Value)
        session.beginInline()
        session.inlineText("4")
        session.commitInline()
        session.reviews.save()
        advanceUntilIdle()
        assertEquals(0, writes)
        session.reviews.acceptReview()
        advanceUntilIdle()
        assertNotNull(session.reviews.conflict)
        assertEquals(1, writes)
        val form = "conflict:latest:" + session.reviews.conflict!!.revision
        val firstConflict = session.reviews.conflict!!.conflicts.first().id
        session.repo.setField(form, "keep:$firstConflict", "draft")
        advanceUntilIdle()
        val restarted = FoundrySession(engine, platform, this)
        restarted.start()
        assertEquals(session.reviews.conflict, restarted.reviews.conflict)
        assertEquals("draft", restarted.repo.form(form)["keep:$firstConflict"])
        val choices = JsonArray(
            session.reviews.conflict!!.conflicts.map {
                obj("id" to it.id.j(), "keep" to "draft".j())
            },
        )
        session.reviews.resolveConflicts(choices)
        session.reviews.acceptReview()
        advanceUntilIdle()
        assertEquals(JsonPrimitive(4), rowValue(session, "a"))
        session.reviews.save()
        advanceUntilIdle()
        session.reviews.acceptReview()
        advanceUntilIdle()
        assertEquals(latest, expectedFiles)
        assertEquals(2, writes)
    }

    @Test
    fun delayedSharedSaveKeepsNewLocalInputAndMergesRemoteChangesOnTheNextSync() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        val initial = session.repo.project!!.history.current
        fun cloud(snapshot: Snapshot) = obj(
            "id" to "a".repeat(64).j(),
            "name" to snapshot.name.j(),
            "version" to JsonPrimitive(1),
            "draft" to obj(
                "revision" to engine.inspect(snapshot).revision.j(),
                "files" to wireJson.encodeToJsonElement(snapshot.files),
            ),
            "baseline" to obj(
                "revision" to engine.inspect(snapshot).baselineRevision.j(),
                "files" to wireJson.encodeToJsonElement(snapshot.baseline),
            ),
            "documents" to JsonArray(emptyList()),
            "incoming" to JsonArray(emptyList()),
            "activity" to JsonArray(emptyList()),
        )
        session.repo.updateProject { it.copy(cloud = cloud(initial), sharedBasis = initial.files) }
        var server = cloud(
            initial.copy(
                files = initial.files.map {
                    if (it.path == "tokens.json") it.copy(text = it.text.replace(":2", ":9")) else it
                },
            ),
        )
        platform.respond = { path, method, body ->
            if (path == "/git/session/anonymous") {
                ApiResponse(200, "{\"token\":\"anonymous\"}")
            } else {
                if (method == "PUT") {
                    val snapshot = body!!.getValue("snapshot").jsonObject
                    server = cloud(
                        Snapshot(
                            snapshot.string("name"),
                            wireJson.decodeFromJsonElement(snapshot.getValue("files")),
                            wireJson.decodeFromJsonElement(snapshot.getValue("baseline")),
                        ),
                    )
                }
                ApiResponse(200, server.toString())
            }
        }
        fun edit(value: String) {
            session.select("a", Column.Value)
            session.beginInline()
            session.inlineText(value)
            session.commitInline()
        }
        edit("4")
        val gate = CompletableDeferred<Unit>()
        platform.beforeResponse = { _, method -> if (method == "PUT") gate.await() }
        session.sync.syncCloud()
        runCurrent()
        assertTrue(session.repo.busy)
        edit("5")
        gate.complete(Unit)
        advanceUntilIdle()
        assertEquals(JsonPrimitive(5), rowValue(session, "a"))
        platform.beforeResponse = { _, _ -> }
        session.sync.syncCloud()
        advanceUntilIdle()
        assertNull(session.reviews.conflict)
        assertEquals(JsonPrimitive(5), rowValue(session, "a"))
        assertEquals(JsonPrimitive(9), rowValue(session, "b"))
    }

    @Test
    fun projectRenameChangesTheManifestWithoutChangingItsIdentity() = runTest {
        val session = FoundrySession(engine, MemoryPlatform(), this)
        session.start()
        session.repo.openSnapshot(fixture())
        val before = engine.call("projectInfo", session.repo.project!!.history.current).jsonObject
        session.repo.renameProject("Renamed")
        val after = engine.call("projectInfo", session.repo.project!!.history.current).jsonObject
        assertEquals(before["projectId"], after["projectId"])
        assertEquals("Renamed", after.string("name"))
        assertTrue(session.workspaceChanges.changes.any { it.path == "foundry.project.json" })
    }

    @Test
    fun refreshedFigmaReviewRetainsCustomInputButRequiresNewChoices() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(fixture())
        val snapshot = session.repo.project!!.history.current
        val cloud = obj(
            "id" to "a".repeat(64).j(),
            "name" to snapshot.name.j(),
            "draft" to obj(
                "revision" to session.repo.view!!.revision.j(),
                "files" to wireJson.encodeToJsonElement(snapshot.files),
            ),
            "baseline" to obj("files" to wireJson.encodeToJsonElement(snapshot.baseline)),
        )
        val conflicts = JsonArray(
            listOf(obj("path" to "a".j(), "local" to JsonPrimitive(3), "remote" to JsonPrimitive(1))),
        )
        session.repo.updateProject { it.copy(cloud = cloud, sharedBasis = snapshot.files) }
        platform.respond = { path, _, _ ->
            when {
                path == "/git/session/anonymous" -> ApiResponse(200, "{\"token\":\"anonymous\"}")
                path.contains("/review?") -> ApiResponse(
                    200,
                    obj("proposal" to "first".j(), "conflicts" to conflicts).toString(),
                )
                path.endsWith("/resolve") -> ApiResponse(
                    200,
                    obj(
                        "accepted" to JsonPrimitive(false),
                        "proposal" to "second".j(),
                        "conflicts" to conflicts,
                        "workspace" to cloud,
                    ).toString(),
                )
                else -> ApiResponse(200, cloud.toString())
            }
        }
        session.sync.reviewIncoming(obj("document" to "file".j()))
        advanceUntilIdle()
        val previous = incomingFormKey(checkNotNull(session.sync.incomingReview))
        session.repo.setField(previous, "keep:a", "Custom")
        session.repo.setField(previous, "custom:a", "{ unfinished")
        session.sync.resolveIncoming(JsonArray(emptyList()))
        advanceUntilIdle()
        val current = incomingFormKey(checkNotNull(session.sync.incomingReview))
        assertNotEquals(previous, current)
        assertEquals("{ unfinished", session.repo.form(current)["custom:a"])
        assertNull(session.repo.form(current)["keep:a"])
        assertEquals(snapshot, session.repo.project!!.history.current)
    }
}
