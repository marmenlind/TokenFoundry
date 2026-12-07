package com.lindstruct.foundry.engine

import com.lindstruct.foundry.model.AppRecovery
import com.lindstruct.foundry.model.History
import com.lindstruct.foundry.model.MAX_HISTORY_STEPS
import com.lindstruct.foundry.model.ProjectSession
import com.lindstruct.foundry.model.RecoveryCodec
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.filteredRows
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.wireJson
import kotlin.system.measureTimeMillis
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class Md3ScaleBenchmarkTest {
    private val engine = DomainEngine(createEngine())

    @AfterTest
    fun close() = engine.close()

    private fun md3ScaleSnapshot(tokenCount: Int = 3000): Snapshot {
        val sb = StringBuilder(tokenCount * 70)
        sb.append('{')
        var written = 0
        for (groupIndex in 0 until 60) {
            if (groupIndex > 0) sb.append(',')
            sb.append("\"md3_group_").append(groupIndex).append("\":{")
            for (itemIndex in 0 until 50) {
                if (itemIndex > 0) sb.append(',')
                val hex = ((written * 2654435761L) and 0xFFFFFF).toString(16).padStart(6, '0')
                sb.append("\"token_").append(itemIndex).append("\":{")
                sb.append("\"${'$'}type\":\"color\",\"${'$'}value\":\"#").append(hex).append("\"")
                sb.append('}')
                written++
                if (written >= tokenCount) break
            }
            sb.append('}')
            if (written >= tokenCount) break
        }
        sb.append('}')
        return Snapshot("MD3 Scale", listOf(Source("md3.tokens.json", sb.toString())))
    }

    @Test
    fun inspectsFiltersDetailsHistoryCapAndCompactionAt3000TokenScale() {
        val snapshot = md3ScaleSnapshot(3000)
        // Warm engine JIT/cache before timing.
        val warmup = engine.inspect(snapshot)
        assertEquals(3000, warmup.rows.size)

        val inspectMs = measureTimeMillis {
            val view = engine.inspect(snapshot)
            assertEquals(3000, view.rows.size)
        }
        assertTrue(inspectMs < 1000, "Warm inspect of 3,000 tokens took ${inspectMs}ms")

        val project = ProjectSession("md3", History(snapshot), query = "md3_group_42 token_1")
        val filterMs = measureTimeMillis {
            val matched = filteredRows(warmup, project)
            assertTrue(matched.isNotEmpty())
        }
        assertTrue(filterMs < 50, "Filtered search over 3,000 tokens took ${filterMs}ms")

        val detailMs = measureTimeMillis {
            val details = engine.inspectToken(snapshot, "md3_group_42.token_1", revision = warmup.revision)
            assertNotNull(details)
        }
        assertTrue(detailMs < 50, "Single inspectToken call took ${detailMs}ms")

        var currentSnapshot = snapshot
        var history = History(snapshot)
        repeat(60) { index ->
            val replacement = "#${index.toString(16).padStart(6, '0')}"
            val baseText = currentSnapshot.files.first().text
            val patched = "\"edit_$index\":" + baseText.drop(baseText.indexOf('{') + 1).let { "{$it" }
            currentSnapshot = currentSnapshot.copy(
                name = "MD3 Scale $index",
                files = listOf(Source("md3.tokens.json", baseText.replaceFirst("#000000", replacement).ifEmpty { patched })),
            )
            history = history.apply(currentSnapshot)
        }
        assertEquals(MAX_HISTORY_STEPS, history.past.size)

        val recovery = AppRecovery(projects = listOf(ProjectSession("md3", history)), activeId = "md3")
        val rawSize = wireJson.encodeToString(AppRecovery.serializer(), recovery).length
        val compactSize = RecoveryCodec.encode(recovery).length
        assertTrue(compactSize < rawSize / 5, "Expected compacted recovery ($compactSize) << raw ($rawSize)")
    }
}
