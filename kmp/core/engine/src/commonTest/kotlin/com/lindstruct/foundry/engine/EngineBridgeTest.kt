package com.lindstruct.foundry.engine

import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.exampleSnapshot
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.tokenTypes
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.JsonPrimitive

class EngineBridgeTest {
    private val engine = DomainEngine(createEngine())

    @AfterTest
    fun close() = engine.close()

    @Test
    fun inspectReturnsLightweightSummariesAndLazyDetailsLoadOnDemand() {
        val snapshot = exampleSnapshot()
        val view = engine.inspect(snapshot)
        assertEquals(tokenTypes.toSet(), view.rows.map { it.type }.toSet())
        assertTrue(view.rows.isNotEmpty())
        assertNull(view.snapshot)
        assertFalse(view.hasChanges)

        val details = engine.inspectToken(snapshot, "color.accent", revision = view.revision)
        assertNotNull(details)
        assertEquals("color.accent", details.path)
        assertEquals(listOf("color.primary"), details.references.map { it.target })

        val primaryDetails = engine.inspectToken(snapshot, "color.primary", revision = view.revision)
        assertNotNull(primaryDetails)
        assertEquals(listOf("color.accent", "border", "shadow", "gradient"), primaryDetails.consumers.direct)

        val changes = engine.workspaceChanges(snapshot, revision = view.revision)
        assertTrue(changes.changes.isEmpty())
    }

    @Test
    fun editProducesUpdatedViewAndWorkspaceChangesOnDemand() {
        val snapshot = Snapshot(
            "Fixture",
            listOf(Source("tokens.json", """{"a":{"${'$'}type":"number","${'$'}value":1}}""")),
        )
        val review = engine.review("edit", snapshot, obj("path" to "a".j(), "value" to "2".j()))
        assertNotNull(review.view.snapshot)
        assertTrue(review.view.hasChanges)
        assertEquals(1, review.view.changedFileCount)
        assertEquals(JsonPrimitive(2), engine.inspectToken(review.view.snapshot!!, "a")?.value)

        val changes = engine.workspaceChanges(review.view.snapshot!!)
        assertEquals(1, changes.changes.size)
        assertEquals(1, changes.tokenChanges.size)
    }
}
