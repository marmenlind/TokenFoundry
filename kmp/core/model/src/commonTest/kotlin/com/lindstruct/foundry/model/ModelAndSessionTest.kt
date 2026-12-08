package com.lindstruct.foundry.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray

class ModelAndSessionTest {
    private val initial = Snapshot("Project", listOf(Source("tokens.json", "{}\n")))
    private val edited = initial.copy(files = listOf(Source("tokens.json", "{\"new\":{}}\n")))

    @Test
    fun historyIsTransactionalAndUndoAfterSaveUsesCurrentCheckpoint() {
        val history = History(initial).apply(edited).saved()
        assertEquals(edited.files, history.current.baseline)
        val undo = history.undo()
        assertEquals(initial.files, undo.current.files)
        assertEquals(edited.files, undo.current.baseline)
        assertEquals(edited.files, undo.redo().current.files)
        assertTrue(undo.apply(initial.copy(name = "Renamed")).future.isEmpty())
    }

    @Test
    fun historyCapsPastDepthAtMaxSteps() {
        var history = History(initial)
        repeat(75) { step ->
            history = history.apply(Snapshot("Project", listOf(Source("tokens.json", "{\"s\":$step}"))))
        }
        assertEquals(MAX_HISTORY_STEPS, history.past.size)
    }

    @Test
    fun recoveryCodecDeduplicatesRepeatedSourceBlobsAcrossHistory() {
        val bigText = "{\"a\":{\"${'$'}value\":1}}\n".repeat(20)
        val s1 = Snapshot("P", listOf(Source("a.json", bigText)))
        val s2 = Snapshot("P", listOf(Source("a.json", bigText), Source("b.json", "{}")))
        val session = ProjectSession("id", History(s1).apply(s2))
        val recovery = AppRecovery(projects = listOf(session), activeId = "id")
        val encoded = RecoveryCodec.encode(recovery)
        assertTrue(encoded.contains("@blob:0"))
        assertEquals(recovery, RecoveryCodec.decode(encoded))
    }

    @Test
    fun staleReviewCannotOverwriteAChangedDraft() {
        val project = ProjectSession("id", History(initial))
        val view = WorkspaceView(edited, "new", "old")
        val pending = PendingReview(Review(view, "diff"), "old")
        assertFailsWith<IllegalStateException> { applyReviewed(project, pending, "changed") }
        assertEquals(initial, project.history.current)
        assertEquals(edited, applyReviewed(project, pending, "old").history.current)
    }

    @Test
    fun portableRecoveryRetainsTheReviewButCannotReuseItsWriteDestinations() {
        val pending = PendingReview(
            Review(WorkspaceView(edited, "new", "old"), "diff"),
            "old",
            save = true,
            finalAction = "github",
        )
        val project = ProjectSession(
            "id",
            History(initial),
            destination = "machine-folder",
            cloud = obj("id" to "shared".j()),
            savedReview = SavedReview(
                pending,
                destination = "pending-folder",
                repository = obj("repository" to "owner/repo".j()),
                cloud = obj(),
                folderFiles = initial.files,
            ),
            conflict = ConflictRequest(
                "latest",
                obj(),
                "old",
                emptyList(),
                destination = "conflict-folder",
                folderReview = true,
            ),
        )
        val portable = detachedRecoverySession(project, "new-id")
        assertEquals("new-id", portable.id)
        assertEquals(project.history, portable.history)
        assertNull(portable.destination)
        assertNull(portable.cloud)
        val review = assertNotNull(portable.savedReview)
        assertEquals(pending.review, review.transaction.review)
        assertFalse(review.transaction.save)
        assertNull(review.transaction.finalAction)
        assertNull(review.destination)
        assertNull(review.repository)
        assertNull(review.cloud)
        assertNull(review.folderFiles)
        assertNull(portable.conflict?.destination)
        assertFalse(portable.conflict?.folderReview == true)
    }

    @Test
    fun failedValidationKeepsHistoryAndDraft() {
        val project = ProjectSession("id", History(initial))
        val pending = PendingReview(
            Review(WorkspaceView(edited, "new", "old"), "diff", validationErrors = listOf("Invalid token")),
            "old",
        )
        assertFailsWith<IllegalStateException> { applyReviewed(project, pending, "old") }
        assertTrue(project.history.past.isEmpty())
    }

    @Test
    fun recoveryRetainsSourceBytesAndUnfinishedForms() {
        val project = ProjectSession(
            "id",
            History(initial),
            forms = mapOf("source:tokens.json" to FormDraft("source:tokens.json", mapOf("text" to "unfinished {"))),
        )
        val source = AppRecovery(projects = listOf(project), activeId = "id")
        val encoded = wireJson.encodeToString(source)
        assertEquals(source, wireJson.decodeFromString<AppRecovery>(encoded))
    }

    @Test
    fun pairingUrlDecodesUtf8AndKeepsSecretsOutOfDisplayState() {
        val pairing = parsePairingUrl(
            "https://example.test/#pair=abc&secret=def&document=file&name=M%C3%B6rk+fil&role=library&seed=1",
        )
        assertEquals("Mörk fil", pairing.name)
        assertEquals(true, pairing.seed)
        val plain = parsePairingUrl("https://example.test/#pair=abc&secret=def&document=file&name=Plain")
        assertEquals(false, plain.seed)
        assertFailsWith<IllegalArgumentException> { parsePairingUrl("#pair=abc") }
    }

    @Test
    fun appPathFormatsAndParsesWorkspaceRoutes() {
        assertEquals("/", formatAppPath(AppLocation.Projects))
        assertEquals("/projects/p1/tokens", formatAppPath(AppLocation.Project("p1", WorkspaceRoute.Tokens)))
        assertEquals("/projects/p1/project", formatAppPath(AppLocation.Project("p1", WorkspaceRoute.Workspace)))
        assertEquals(AppLocation.Projects, parseAppPath("/"))
        assertEquals(AppLocation.Projects, parseAppPath("/index.html"))
        assertEquals(AppLocation.Project("p1", WorkspaceRoute.Tokens), parseAppPath("/projects/p1"))
        assertEquals(AppLocation.Project("p1", WorkspaceRoute.Variants), parseAppPath("/projects/p1/variants/"))
        assertEquals(AppLocation.Project("p1", WorkspaceRoute.Workspace), parseAppPath("/projects/p1/project"))
        assertEquals(AppLocation.Project("p1", WorkspaceRoute.Changes), parseAppPath("/projects/p1/changes"))
        assertEquals(AppLocation.Project("p1", WorkspaceRoute.Figma), parseAppPath("/projects/p1/figma"))
        assertNull(parseAppPath("/unknown/path"))
    }
}
