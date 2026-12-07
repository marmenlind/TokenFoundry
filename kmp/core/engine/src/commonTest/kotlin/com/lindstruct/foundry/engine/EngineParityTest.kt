package com.lindstruct.foundry.engine

import com.lindstruct.foundry.model.DomainFailure
import com.lindstruct.foundry.model.History
import com.lindstruct.foundry.model.PendingReview
import com.lindstruct.foundry.model.ProjectSession
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.applyReviewed
import com.lindstruct.foundry.model.copyRecord
import com.lindstruct.foundry.model.exampleSnapshot
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.tokenTypes
import com.lindstruct.foundry.model.wireJson
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** These assertions run against the same engine bundle in GraalJS and browser JS. */
class EngineParityTest {
    private val engine = DomainEngine(createEngine())

    @AfterTest
    fun close() = engine.close()

    private fun snapshot(text: String) = Snapshot("Fixture", listOf(Source("tokens.json", text)))

    private fun token(
        snapshot: Snapshot,
        path: String,
        resolver: String? = null,
        contexts: Map<String, String> = emptyMap(),
    ) = engine.inspectToken(snapshot, path, resolver, contexts)!!

    private val source = "\uFEFF{\r\n\t\"group\": {\r\n\t\t\"${'$'}type\": \"number\",\r\n" +
        "\t\t\"a\": { \"${'$'}value\": 1, \"${'$'}extensions\": {\"vendor.example\": {\"keep\": true}} },\r\n" +
        "\t\t\"alias\": { \"${'$'}value\": \"{group.a}\" }\r\n\t}\r\n}\r\n"

    @Test
    fun inspectorRenameAndValueEditRepairConsumersTogether() {
        val input = snapshot(source)
        val result = engine.review(
            "edit",
            input,
            obj("path" to "group.a".j(), "to" to "group.changed".j(), "value" to "7".j()),
        )
        val updated = result.view.snapshot!!
        val alias = token(updated, "group.alias")
        assertEquals(JsonPrimitive(7), alias.resolved)
        assertEquals(JsonPrimitive("{group.changed}"), alias.value)
        assertFalse(result.view.rows.any { it.path == "group.a" })
        assertEquals(input.files, updated.baseline)
    }

    @Test
    fun bulkRenameRepairsAliasesAndRetainsExtensions() {
        val result = engine.review(
            "bulkRename",
            snapshot(source),
            obj(
                "paths" to listOf("group.a").j(),
                "mode" to "prefix".j(),
                "name" to "new-".j(),
                "find" to "".j(),
                "regex" to false.j(),
            ),
        )
        val updated = result.view.snapshot!!
        assertEquals(JsonPrimitive("{group.new-a}"), token(updated, "group.alias").value)
        assertTrue(updated.files.single().text.contains("vendor.example"))
    }

    @Test
    fun figmaSnapshotExportsOriginalProjectionAndExactSourceText() = runTest {
        val input = exampleSnapshot()
        val bundle = engine.callAsync("figmaSnapshot", input).jsonObject
        assertEquals("token-foundry/figma", bundle.string("format"))
        assertEquals(input.files, wireJson.decodeFromJsonElement(bundle.getValue("files")))
        assertEquals(engine.inspect(input).revision, bundle.string("revision"))
        assertTrue(bundle.getValue("variables").jsonArray.isNotEmpty())
        assertTrue(bundle.getValue("unsupported").jsonArray.isNotEmpty())
    }

    @Test
    fun setupVariantsCreatesRealSharedSourcesAndChoiceOverrides() {
        val input = Snapshot(
            "Variants",
            listOf(
                Source("base.tokens.json", """{"a":{"${'$'}type":"number","${'$'}value":4}}"""),
                Source("dark.tokens.json", """{"a":{"${'$'}type":"number","${'$'}value":12}}"""),
            ),
        )
        val result = engine.review(
            "setupResolver",
            input,
            obj(
                "name" to "Theme".j(),
                "files" to listOf("base.tokens.json").j(),
                "dimension" to "appearance".j(),
                "default" to "0".j(),
                "options" to JsonArray(
                    listOf(
                        obj("name" to "light".j(), "file" to "".j()),
                        obj("name" to "dark".j(), "file" to "dark.tokens.json".j()),
                    ),
                ),
            ),
        )
        val updated = result.view.snapshot!!
        assertEquals(input.files, updated.files.filter { it.path != "theme.resolver.json" })
        assertEquals(
            JsonPrimitive(12),
            token(updated, "a", "theme.resolver.json", mapOf("appearance" to "dark")).resolved,
        )
        assertEquals(
            JsonPrimitive(4),
            engine.inspectToken(
                updated,
                "a",
                "theme.resolver.json",
                mapOf("appearance" to "dark"),
                "foundation",
            )!!.resolved,
        )
    }

    @Test
    fun metadataFieldsRemoveOnlyChosenMetadataAndRetainValuesAndUnknownExtensions() {
        val input = snapshot(source)
        val result = engine.review(
            "metadataFields",
            input,
            obj(
                "file" to "tokens.json".j(),
                "path" to "group.a".j(),
                "fields" to obj("${'$'}description" to "Details".j(), "${'$'}deprecated" to "Use the replacement".j()),
            ),
        )
        val updated = result.view.snapshot!!
        val details = token(updated, "group.a")
        assertEquals(JsonPrimitive(1), details.value)
        assertEquals("Details", details.description)
        assertEquals(JsonPrimitive("Use the replacement"), details.deprecated)
        assertTrue(updated.files.single().text.contains("vendor.example"))
    }

    @Test
    fun referencePickerExcludesSelfAndConsumersAndOffersCompatibleFields() {
        val input = snapshot(
            """{"a":{"${'$'}type":"number","${'$'}value":1},"b":{"${'$'}type":"number","${'$'}value":"{a}"},""" +
                """"size":{"${'$'}type":"dimension","${'$'}value":{"value":12,"unit":"px"}}}""",
        )
        val options = engine.call("referenceChoices", input, obj("source" to "a".j(), "type" to "number".j()))
            .jsonObject.getValue("tokens").jsonArray.map { it.jsonObject }
        assertFalse(options.any { it.string("path") in listOf("a", "b") })
        val size = options.single { it.string("path") == "size" }
        assertFalse(size.getValue("whole").jsonPrimitive.boolean)
        assertEquals(
            listOf("value".j()),
            size.getValue("fields").jsonArray.single().jsonObject.getValue("field").jsonArray.toList(),
        )
        val reference = engine.call(
            "referenceValue",
            input,
            obj("file" to "tokens.json".j(), "path" to "size".j(), "parts" to listOf("value").j()),
        )
        val review = engine.review("edit", input, obj("path" to "a".j(), "value" to reference.toString().j()))
        assertEquals(JsonPrimitive(12), token(review.view.snapshot!!, "b").resolved)
        assertTrue(review.validationErrors.isEmpty())
    }

    @Test
    fun copyReconciliationMergesIndependentChangesUsingEachAcknowledgedBaseline() {
        val input = snapshot("""{"a":{"${'$'}type":"number","${'$'}value":1},"b":{"${'$'}type":"number","${'$'}value":2}}""")
        val group = obj("id" to "linked".j(), "baseline" to wireJson.encodeToJsonElement(input.files))
        val first = ProjectSession(
            "one",
            History(engine.review("edit", input, obj("path" to "a".j(), "value" to "3".j())).view.snapshot!!),
            copyGroup = group,
            updated = 1,
        )
        val second = ProjectSession(
            "two",
            History(engine.review("edit", input, obj("path" to "b".j(), "value" to "4".j())).view.snapshot!!),
            copyGroup = group,
            updated = 2,
        )
        val plan = engine.call(
            "combineCopies",
            args = obj(
                "records" to JsonArray(listOf(copyRecord(first, ""), copyRecord(second, ""))),
                "options" to obj(),
            ),
        ).jsonObject
        assertNull(plan["conflict"])
        val sources: List<Source> = wireJson.decodeFromJsonElement(plan.getValue("record").jsonObject.getValue("files"))
        val merged = input.copy(files = sources)
        assertEquals(JsonPrimitive(3), token(merged, "a").value)
        assertEquals(JsonPrimitive(4), token(merged, "b").value)
        assertEquals(JsonPrimitive(2), token(first.history.current, "b").value)
    }

    @Test
    fun figmaCustomInputUsesTheOriginalNumericColorAndSourceContracts() {
        assertEquals(
            JsonPrimitive(17),
            engine.call(
                "figmaConflictInput",
                args = obj("text" to "17".j(), "row" to obj("type" to "FLOAT".j(), "path" to "a".j())),
            ),
        )
        val color = engine.call(
            "figmaConflictInput",
            args = obj("text" to "#FF000080".j(), "row" to obj("type" to "COLOR".j(), "path" to "c".j())),
        ).jsonObject
        assertEquals(JsonPrimitive(1), color["r"])
        assertEquals(JsonPrimitive(0), color["g"])
        assertEquals(
            "{ unparsed source input",
            engine.call(
                "figmaConflictInput",
                args = obj("source" to true.j(), "text" to "{ unparsed source input".j()),
            ).text(),
        )
        assertFailsWith<DomainFailure> {
            engine.call(
                "figmaConflictInput",
                args = obj("text" to "bad".j(), "row" to obj("type" to "FLOAT".j(), "path" to "a".j())),
            )
        }
    }

    @Test
    fun inspectionPreservesBytesAndResolvesAliases() {
        val input = snapshot(source)
        val view = engine.inspect(input)
        val details = token(input, "group.alias")
        val targetDetails = token(input, "group.a")
        assertEquals(JsonPrimitive(1), details.resolved)
        assertEquals(listOf("group.alias"), targetDetails.consumers.direct)
        assertEquals(64, view.revision.length)
    }

    @Test
    fun editPreservesBomCrlfIndentAndUnknownExtensions() {
        val input = snapshot(source)
        val review = engine.review("edit", input, obj("path" to "group.a".j(), "value" to "2".j()))
        val updated = review.view.snapshot!!
        val text = updated.files.single().text
        assertEquals(source.replace("\"${'$'}value\": 1", "\"${'$'}value\": 2"), text)
        assertEquals(JsonPrimitive(2), token(updated, "group.alias").resolved)
        assertEquals(source, updated.baseline.single().text)
        assertTrue(review.impact.any { it.path == "group.alias" })
    }

    @Test
    fun renameRepairsReferencesAndDeleteCannotBreakThem() {
        val input = snapshot(source)
        val review = engine.review(
            "rename",
            input,
            obj("moves" to JsonArray(listOf(obj("path" to "group.a".j(), "to" to "group.renamed".j(), "file" to "tokens.json".j())))),
        )
        assertEquals(JsonPrimitive("{group.renamed}"), token(review.view.snapshot!!, "group.alias").value)
        val deletion = engine.review("delete", input, obj("paths" to listOf("group.a").j()))
        assertTrue(deletion.validationErrors.any { it.contains("group.alias") })
        assertFailsWith<IllegalStateException> {
            applyReviewed(ProjectSession("id", History(input)), PendingReview(deletion, "revision"), "revision")
        }
    }

    @Test
    fun malformedSourcesRemainAvailableForRepair() {
        val input = Snapshot(
            "Broken",
            listOf(
                Source("broken.tokens.json", "{ invalid"),
                Source("valid.tokens.json", "{\"a\":{\"${'$'}type\":\"number\",\"${'$'}value\":1}}"),
            ),
        )
        val view = engine.inspect(input)
        assertTrue(view.diagnostics.any { it.file == "broken.tokens.json" })
        assertEquals(1, view.rows.size)
    }

    @Test
    fun exampleCoversEveryTokenTypeWithoutDiagnostics() {
        val view = engine.inspect(exampleSnapshot())
        assertEquals(tokenTypes.toSet(), view.rows.map { it.type }.toSet())
        assertTrue(view.diagnostics.isEmpty(), view.diagnostics.toString())
        assertTrue(view.rows.all { it.issue.isEmpty() }, view.rows.filter { it.issue.isNotEmpty() }.toString())
    }

    @Test
    fun invalidTypedInputNeverCreatesAReview() {
        assertFailsWith<DomainFailure> {
            engine.review("edit", snapshot(source), obj("path" to "group.a".j(), "value" to "\"bad\"".j()))
        }
        assertEquals(source, snapshot(source).files.single().text)
    }

    @Test
    fun resolverContextChangesPrecedeAliasResolutionAndEditAuthoredSource() {
        val base = Source("base.tokens.json", """{"space":{"${'$'}type":"number","gap":{"${'$'}value":4}},"alias":{"${'$'}type":"number","${'$'}value":"{space.gap}"}}""")
        val dark = Source("dark.tokens.json", """{"space":{"gap":{"${'$'}value":12}}}""")
        val config = Source(
            "theme.resolver.json",
            """{"version":"2025.10","sets":{"base":{"sources":[{"${'$'}ref":"base.tokens.json"}]}},"modifiers":{"theme":{"default":"light","contexts":{"light":[],"dark":[{"${'$'}ref":"dark.tokens.json"}]}}},"resolutionOrder":[{"${'$'}ref":"#/sets/base"},{"${'$'}ref":"#/modifiers/theme"}]}""",
        )
        val input = Snapshot("Variants", listOf(base, dark, config))
        assertEquals(JsonPrimitive(12), token(input, "alias", config.path, mapOf("theme" to "dark")).resolved)
        val review = engine.review(
            "edit",
            input,
            obj("path" to "space.gap".j(), "value" to "16".j()),
            config.path,
            mapOf("theme" to "dark"),
        )
        val updated = review.view.snapshot!!
        assertEquals(base.text, updated.files.first { it.path == base.path }.text)
        assertTrue(updated.files.first { it.path == dark.path }.text.contains("16"))
    }

    @Test
    fun independentIncomingEditsMergeAndConflictsRequireExplicitChoices() {
        val input = snapshot("""{"a":{"${'$'}type":"number","${'$'}value":1},"b":{"${'$'}type":"number","${'$'}value":2}}""")
        val edited = engine.review("edit", input, obj("path" to "a".j(), "value" to "3".j())).view.snapshot!!
        val latest = input.files.map { it.copy(text = it.text.replace(":2", ":4")) }
        val merged = engine.review("latest", edited, obj("files" to wireJson.encodeToJsonElement(latest)))
            .view.snapshot!!
        assertEquals(JsonPrimitive(3), token(merged, "a").value)
        assertEquals(JsonPrimitive(4), token(merged, "b").value)
        val conflicting = input.files.map { it.copy(text = it.text.replace(":1", ":7")) }
        val failure = assertFailsWith<DomainFailure> {
            engine.review("latest", edited, obj("files" to wireJson.encodeToJsonElement(conflicting)))
        }
        assertTrue(failure.conflicts.isNotEmpty())
    }

    @Test
    fun portableArchiveRoundTripsSources() {
        val input = snapshot(source)
        val bytes = engine.call("archive", input)
        val reopened: List<Source> = wireJson.decodeFromJsonElement(
            engine.call("archiveOpen", args = obj("bytes" to bytes)),
        )
        assertEquals(source, reopened.first { it.path == "tokens.json" }.text)
    }

    @Test
    fun sourceProposalExportCanReplayStructuralChanges() {
        val input = snapshot(source)
        val next = engine.review(
            "newSource",
            input,
            obj("path" to "added.tokens.json".j(), "text" to "{}\n".j()),
        ).view.snapshot!!
        val proposal = engine.call("proposalExport", next)
        val replay = engine.review("proposal", input, obj("text" to proposal.toString().j(), "format" to "json".j()))
        assertEquals(next.files, replay.view.snapshot!!.files)
    }

    @Test
    fun valueOnlyProposalsKeepTheOriginalCompactContractAndColorPrecision() {
        val input = snapshot("""{"c":{"${'$'}type":"color","${'$'}value":{"colorSpace":"srgb","components":[0.123456789,0.2,0.3]}}}""")
        val row = engine.inspect(input).rows.single()
        val review = engine.review(
            "edit",
            input,
            obj("path" to "c".j(), "value" to row.input.j(), "description" to "Keep precision".j()),
        )
        assertEquals(token(input, "c").value, token(review.view.snapshot!!, "c").value)
        val next = engine.review("edit", snapshot(source), obj("path" to "group.a".j(), "value" to "7".j()))
            .view.snapshot!!
        val proposal = engine.call("proposalExport", next).jsonObject
        assertEquals("group.a", proposal.getValue("changes").jsonArray.single().jsonObject.string("path"))
        assertNull(proposal.getValue("changes").jsonArray.single().jsonObject["source"])
    }

    @Test
    fun collidingSourceImportRequiresCurrentDefinitionChoices() {
        val input = snapshot("""{"a":{"${'$'}type":"number","${'$'}value":1}}""")
        val imported = listOf(
            Source("tokens.json", """{"a":{"${'$'}type":"number","${'$'}value":7},"b":{"${'$'}type":"number","${'$'}value":2}}"""),
        )
        val args = obj(
            "files" to wireJson.encodeToJsonElement(imported),
            "fileChoices" to JsonArray(listOf(JsonArray(listOf("tokens.json".j(), "merge".j())))),
        )
        val failure = assertFailsWith<DomainFailure> { engine.review("addSources", input, args) }
        assertTrue(failure.conflicts.isNotEmpty())
        val choices = JsonArray(
            failure.conflicts.map { obj("id" to it.jsonObject.getValue("id"), "keep" to "repository".j()) },
        )
        val review = engine.review("addSources", input, JsonObject(args + ("choices" to choices)))
        val updated = review.view.snapshot!!
        assertEquals(JsonPrimitive(7), token(updated, "a").value)
        assertEquals(JsonPrimitive(2), token(updated, "b").value)
        assertEquals(input.files, updated.baseline)
    }

    @Test
    fun nestedCreateAutoCreatesMissingGroupsAndWorkspaceChangesIncludeDisplaySummaries() {
        val base = Snapshot(
            name = "Nested",
            files = listOf(
                Source("tokens.json", "{}\n"),
                Source(
                    "palette.json",
                    """{"palette":{"primary":{"${'$'}type":"color","${'$'}value":{"colorSpace":"srgb","components":[0.07,0.37,0.58]}}}}""",
                ),
            ),
        )
        val created = engine.review(
            "edit",
            base,
            obj(
                "file" to "tokens.json".j(),
                "path" to "color.accent.subtle".j(),
                "type" to "color".j(),
                "value" to "{palette.primary}".j(),
                "description" to "Soft accent tint".j(),
                "create" to true.j(),
            ),
        ).view.snapshot!!
        assertEquals(JsonPrimitive("{palette.primary}"), token(created, "color.accent.subtle").value)

        val recolored = engine.review(
            "edit",
            created,
            obj(
                "file" to "palette.json".j(),
                "path" to "palette.primary".j(),
                "type" to "color".j(),
                "value" to """{"colorSpace":"oklch","components":[0.58,0.19,255]}""".j(),
            ),
        ).view.snapshot!!
        val changes = engine.workspaceChanges(recolored).tokenChanges
        val added = changes.first { it.path == "color.accent.subtle" }
        assertEquals("added", added.kind)
        assertEquals("{palette.primary}", added.afterDisplay)
        val modified = changes.first { it.path == "palette.primary" }
        assertEquals("modified", modified.kind)
        assertTrue(modified.beforeDisplay.startsWith("#"))
        assertTrue(modified.afterDisplay.contains("\"oklch\""))
        assertTrue(modified.afterSwatch.size >= 3)
        val displayRoundTrip = engine.call(
            "displayValue",
            args = obj("type" to "color".j(), "value" to JsonPrimitive("{palette.primary}")),
        ).jsonPrimitive.content
        assertEquals("{palette.primary}", displayRoundTrip)
    }
}
