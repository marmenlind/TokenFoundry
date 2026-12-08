@file:OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)

package com.lindstruct.foundry

import com.lindstruct.foundry.engine.DomainEngine
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.createEngine
import com.lindstruct.foundry.feature.projects.ProjectsStore
import com.lindstruct.foundry.feature.tokens.colorFromHex
import com.lindstruct.foundry.model.AppRecovery
import com.lindstruct.foundry.model.History
import com.lindstruct.foundry.model.ProjectSession
import com.lindstruct.foundry.model.ProjectUiPreferences
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.UiPreferences
import com.lindstruct.foundry.model.exampleSnapshot
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.wireJson
import com.lindstruct.foundry.platform.ApiResponse
import com.lindstruct.foundry.platform.RecoveryEnvelope
import com.lindstruct.foundry.testing.MemoryPlatform
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.double
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class EditorParityTest {
    private val engine = DomainEngine(createEngine())

    @AfterTest
    fun close() = engine.close()

    private val connected = """{"login":"fixture","repositories":["example/tokens"]}"""

    private fun response(path: String) = ApiResponse(
        200,
        when (path) {
            "/git/session/anonymous" -> """{"token":"anonymous"}"""
            "/git/session" -> connected
            else -> """{"workspaces":[]}"""
        },
    )

    private fun tokenDetails(snapshot: Snapshot, path: String) =
        engine.inspectToken(snapshot, path)!!

    @Test
    fun nativeSignInValidatesAndPersistsSessionThenRefreshesProjectDiscovery() = runTest {
        var saved: String? = null
        val platform = object : MemoryPlatform() {
            override suspend fun saveSession(base: String, token: String?) {
                saved = token
            }
        }
        platform.respond = { path, _, _ -> response(path) }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.sync.signIn()
        advanceUntilIdle()
        assertEquals("fixture", session.sync.sessionInfo!!.string("login"))
        assertEquals("native-session", saved)
        assertFalse(session.sync.signingIn)
        assertTrue(platform.requests.any { it.first == "/git/workspaces" })
    }

    @Test
    fun browserCookieSignInRefreshesSessionEvenWithoutBearerToken() = runTest {
        val platform = object : MemoryPlatform() {
            override val isWeb = true
            override suspend fun signIn(base: String): String? = null
        }
        platform.respond = { path, _, _ -> response(path) }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.sync.signIn()
        advanceUntilIdle()
        assertEquals("connected", session.sync.sessionInfo!!.string("state"))
        assertFalse(session.sync.signingIn)
        assertFalse(platform.requests.any { it.first == "/git/session/anonymous" })
    }

    @Test
    fun cancellingNativeSignInClosesItsPendingWorkAndDoesNotChangeTheDraft() = runTest {
        var finished = false
        val platform = object : MemoryPlatform() {
            override suspend fun signIn(base: String): String? {
                try {
                    awaitCancellation()
                } finally {
                    finished = true
                }
            }
        }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(exampleSnapshot())
        val before = session.repo.project!!.history
        session.sync.signIn()
        runCurrent()
        assertTrue(session.sync.signingIn)
        session.sync.cancelSignIn()
        runCurrent()
        assertTrue(finished)
        assertFalse(session.sync.signingIn)
        assertNull(session.sync.sessionInfo)
        assertEquals(before, session.repo.project!!.history)
    }

    @Test
    fun failedSignInRetainsUnfinishedEditsAndReportsAnActionableError() = runTest {
        val platform = object : MemoryPlatform() {
            override suspend fun signIn(base: String): String? = error("Sign-in timed out. Try again.")
        }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(exampleSnapshot())
        session.repo.setField("inspector:opacity", "value", "unfinished")
        session.sync.signIn()
        advanceUntilIdle()
        assertContains(session.sync.sessionProblem, "timed out")
        assertEquals("unfinished", session.repo.form("inspector:opacity")["value"])
        assertFalse(session.repo.busy)
    }

    @Test
    fun hexPickerPreservesTheAuthoredColorSpaceAlphaAndExtensions() = runTest {
        val session = FoundrySession(engine, MemoryPlatform(), this)
        val original = wireJson.parseToJsonElement(
            """{"colorSpace":"display-p3","components":[1,0,0],"alpha":0.4,"vendor":"kept"}""",
        ).jsonObject
        val next = colorFromHex(session, "#335577", original)
        assertEquals("display-p3", next.string("colorSpace"))
        assertEquals(original["alpha"], next["alpha"])
        assertEquals(original["vendor"], next["vendor"])
        val roundtrip = engine.call(
            "convertColor",
            args = obj("value" to next, "space" to "srgb".j()),
        ).jsonObject.getValue("value").jsonObject.getValue("components").jsonArray
        listOf(.2, 1.0 / 3, 119.0 / 255).forEachIndexed { index, expected ->
            assertEquals(expected, roundtrip[index].jsonPrimitive.double, .00001)
        }
    }

    @Test
    fun enteringALiteralForACompositeFieldPreservesItsOtherFields() {
        val original = wireJson.parseToJsonElement(
            """{"colorSpace":"srgb","components":[0.1,0.2,0.3],"alpha":0.4}""",
        )
        val next = engine.call(
            "literalValue",
            args = obj(
                "type" to "color".j(),
                "text" to original.toString().j(),
                "original" to original,
                "sourceField" to listOf("components", "1").j(),
                "inputType" to "number".j(),
                "input" to "0.7".j(),
            ),
        ).jsonObject
        assertEquals(JsonPrimitive(.7), next.getValue("components").jsonArray[1])
        assertEquals(original.jsonObject["alpha"], next["alpha"])
        assertEquals(JsonPrimitive(.1), next.getValue("components").jsonArray[0])
    }

    @Test
    fun referenceChoicesIncludeReadableDisplayValuesAndColorSwatches() {
        val result = engine.call(
            "referenceChoices",
            exampleSnapshot(),
            obj("source" to "color.alias".j(), "type" to "color".j()),
        ).jsonObject
        val primary = result.getValue("tokens").jsonArray
            .first { it.jsonObject.string("path") == "color.primary" }
            .jsonObject
        assertTrue(primary.string("display").startsWith("#"))
        assertEquals(3, primary.getValue("swatch").jsonArray.size)
    }

    @Test
    fun displayingAColorAsHexNeverRoundsItsAuthoredCoordinates() {
        val snapshot = exampleSnapshot()
        val row = engine.inspect(snapshot).rows.first { it.path == "color.primary" }
        val details = tokenDetails(snapshot, "color.primary")
        val parsed = engine.call(
            "inputValue",
            args = obj("text" to row.input.j(), "type" to row.type.j(), "original" to details.value),
        )
        assertEquals(details.value, parsed)
        assertEquals(JsonPrimitive(.255), parsed.jsonObject.getValue("components").jsonArray[0])
    }

    @Test
    fun combiningCopiesPreservesFloatingPaneSizesAcrossTheJsonBoundary() = runTest {
        val snapshot = exampleSnapshot()
        val copies = listOf("a", "b").mapIndexed { index, id ->
            ProjectSession(
                id = id,
                history = History(snapshot),
                copyGroup = obj("id" to "group".j(), "baseline" to wireJson.encodeToJsonElement(snapshot.files)),
                updated = index.toLong(),
                groupPaneWidth = 252f,
            )
        }
        val platform = MemoryPlatform()
        val payload = wireJson.encodeToString(
            AppRecovery.serializer(),
            AppRecovery(projects = copies),
        )
        platform.recovery = RecoveryEnvelope(1, payload)
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.startCombine(listOf("a", "b"))
        session.repo.acceptCombined()
        advanceUntilIdle()
        assertEquals(1, session.repo.recovery.projects.size)
        assertEquals(252f, session.repo.project!!.groupPaneWidth)
        assertEquals(snapshot.files, session.repo.project!!.history.current.files)
    }

    @Test
    fun uiPreferencesPersistIndependentlyOfRecovery() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(exampleSnapshot())
        session.repo.updateProjectPrefs { it.copy(groupPaneWidth = 310f, inspectorOpen = true) }
        advanceUntilIdle()
        val id = session.repo.project!!.id
        val savedPrefs: UiPreferences = platform.preferences
        assertEquals(310f, savedPrefs.projects[id]?.groupPaneWidth)
        assertTrue(savedPrefs.projects[id]?.inspectorOpen == true)
    }

    @Test
    fun linkingAndEnteringColorFieldsPreserveTheUntouchedCoordinates() {
        val snapshot = exampleSnapshot()
        val details = tokenDetails(snapshot, "color.primary")
        val common = obj(
            "file" to details.file.j(),
            "type" to details.type.j(),
            "text" to details.input.j(),
            "original" to details.value,
            "sourceField" to listOf("components", "0").j(),
        )
        val linked = engine.call(
            "referenceValue",
            snapshot,
            JsonObject(common + mapOf("path" to "opacity".j(), "parts" to emptyList<String>().j())),
        ).jsonObject
        assertEquals(JsonPrimitive(.373), linked.getValue("components").jsonArray[1])
        assertEquals("{opacity}", linked.getValue("components").jsonArray[0].text())
        val none = engine.call(
            operation = "literalValue",
            args = JsonObject(common + mapOf("inputType" to "numberOrNone".j(), "input" to "none".j())),
        ).jsonObject
        assertEquals("none", none.getValue("components").jsonArray[0].text())
        assertEquals(JsonPrimitive(.471), none.getValue("components").jsonArray[2])
    }

    @Test
    fun changingBackendDuringSessionDiscoveryNeverTransfersTheOldSession() = runTest {
        val gate = CompletableDeferred<String>()
        val sent = mutableListOf<Pair<String, String?>>()
        val saved = mutableListOf<Pair<String, String?>>()
        val platform = object : MemoryPlatform() {
            override suspend fun request(
                base: String,
                path: String,
                method: String,
                body: String?,
                bearer: String?,
            ): ApiResponse {
                sent += base to bearer
                if (path == "/git/session/anonymous") {
                    return ApiResponse(200, """{"token":"old-anonymous"}""")
                }
                return response(path)
            }

            override suspend fun saveSession(base: String, token: String?) {
                saved += base to token
            }

            override suspend fun loadSession(base: String): String? =
                if (base == defaultApiBase) gate.await() else null
        }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.sync.refreshSession()
        runCurrent()
        session.sync.setApiBase("https://another.example")
        gate.complete("old-private-session")
        advanceUntilIdle()
        session.sync.refreshSession()
        advanceUntilIdle()
        assertTrue(sent.any { it.first == "https://another.example" })
        assertTrue(sent.none { it.first == "https://another.example" && it.second == "old-private-session" })
    }

    @Test
    fun cachedDestinationsAreNotReportedAsVerifiedConnections() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(exampleSnapshot())
        session.repo.updateProject { proj ->
            proj.copy(
                destination = "folder",
                history = History(proj.history.current.copy(baseline = proj.history.current.files)),
                cloud = obj(
                    "id" to "shared".j(),
                    "documents" to JsonArray(emptyList()),
                    "incoming" to JsonArray(emptyList()),
                    "draft" to obj("revision" to "one".j()),
                ),
            )
        }
        val p = session.repo.project!!
        session.activate(null)
        session.sync.listCloud()
        advanceUntilIdle()
        val statuses = ProjectsStore(session).projectStatuses(p)
        assertEquals("pending", statuses.first { it.icon == "folder_open" }.dotState)
        assertEquals("bad", statuses.first { it.icon == "desktop_cloud" }.dotState)
    }

    @Test
    fun linkingAColorSpaceConvertsCoordinatesInsteadOfReinterpretingThem() {
        val source = Source(
            "tokens.json",
            """{"source":{"${'$'}type":"color","${'$'}value":{"colorSpace":"srgb","components":[0.2,0.4,0.6],"alpha":0.4}},""" +
                """"target":{"${'$'}type":"color","${'$'}value":{"colorSpace":"hsl","components":[60,100,50]}}}""",
        )
        val snapshot = Snapshot("Color space", listOf(source))
        val details = tokenDetails(snapshot, "source")
        val linked = engine.call(
            "referenceValue",
            snapshot,
            obj(
                "file" to "tokens.json".j(),
                "path" to "target".j(),
                "parts" to listOf("colorSpace").j(),
                "sourceField" to listOf("colorSpace").j(),
                "text" to details.input.j(),
                "type" to "color".j(),
                "original" to details.value,
                "resolved" to details.resolved,
            ),
        ).jsonObject
        assertTrue(linked.getValue("colorSpace") is JsonObject)
        assertEquals(JsonPrimitive(.4), linked["alpha"])
        val updated = engine.review("edit", snapshot, obj("path" to "source".j(), "value" to linked.toString().j()))
            .view.snapshot!!
        val nextDetails = tokenDetails(updated, "source")
        val rgb = engine.call("convertColor", args = obj("value" to nextDetails.resolved, "space" to "srgb".j()))
            .jsonObject.getValue("value").jsonObject.getValue("components").jsonArray
        listOf(.2, .4, .6).forEachIndexed { index, expected ->
            assertEquals(expected, rgb[index].jsonPrimitive.double, .00001)
        }
    }

    @Test
    fun sessionDiscoveryMapsWorkerAuthenticationStatusesWithoutAConnectionError() = runTest {
        val platform = MemoryPlatform()
        var status = 401
        platform.respond = { path, _, _ ->
            if (path == "/git/session/anonymous") {
                ApiResponse(200, """{"token":"anonymous"}""")
            } else {
                ApiResponse(status, "")
            }
        }
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.sync.refreshSession()
        advanceUntilIdle()
        assertEquals("signed-out", session.sync.sessionInfo!!.string("state"))
        assertEquals("", session.sync.sessionProblem)
        status = 403
        session.sync.refreshSession()
        advanceUntilIdle()
        assertEquals("forbidden", session.sync.sessionInfo!!.string("state"))
        assertEquals("", session.sync.sessionProblem)
    }

    @Test
    fun footerStatusesReportAllConnectionsWithAccurateStates() = runTest {
        val platform = MemoryPlatform()
        val session = FoundrySession(engine, platform, this)
        session.start()
        session.repo.openSnapshot(exampleSnapshot())
        val baseProject = session.repo.project!!

        // Local-only draft: Local, Cloud, GitHub, Figma shown (no Folder until attached)
        val localOnly = computeFooterStatuses(session, baseProject, now = 1_000L)
        assertEquals(listOf("local", "cloud", "github", "figma"), localOnly.map { it.kind })
        assertEquals("pending", localOnly.first { it.kind == "local" }.dotState)
        assertEquals("bad", localOnly.first { it.kind == "cloud" }.dotState)
        assertEquals("bad", localOnly.first { it.kind == "github" }.dotState)
        assertEquals("bad", localOnly.first { it.kind == "figma" }.dotState)

        // Connected folder + cloud + linked up-to-date Figma device
        val linkedProject = baseProject.copy(
            destination = "tokens-dir",
            cloud = obj(
                "id" to "ws-1".j(),
                "draft" to obj("revision" to "rev-1".j()),
                "documents" to JsonArray(
                    listOf(
                        obj(
                            "id" to "doc-1".j(),
                            "name" to "Design".j(),
                            "connections" to JsonArray(
                                listOf(
                                    obj(
                                        "id" to "grant-1".j(),
                                        "expires" to JsonPrimitive(10_000L),
                                        "acknowledged" to JsonPrimitive(true),
                                        "baseline" to "rev-1".j(),
                                    ),
                                ),
                            ),
                        ),
                    ),
                ),
                "incoming" to JsonArray(emptyList()),
            ),
        )
        val connected = computeFooterStatuses(session, linkedProject, now = 1_000L)
        assertEquals(listOf("local", "folder", "cloud", "github", "figma"), connected.map { it.kind })
        assertEquals("good", connected.first { it.kind == "figma" }.dotState)
        assertEquals("Up to date", connected.first { it.kind == "figma" }.message)

        // Pending incoming changes from Figma surface as pending
        val withIncoming = linkedProject.copy(
            cloud = JsonObject(
                linkedProject.cloud.orEmpty() + ("incoming" to JsonArray(listOf(obj("document" to "doc-1".j())))),
            ),
        )
        val incomingStatuses = computeFooterStatuses(session, withIncoming, now = 1_000L)
        assertEquals("pending", incomingStatuses.first { it.kind == "figma" }.dotState)
        assertEquals("Changes need review", incomingStatuses.first { it.kind == "figma" }.message)
    }
}
