package com.lindstruct.foundry.feature.changes

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.Disclosure
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.Symbol
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.runtime.ColorMath
import com.lindstruct.foundry.engine.runtime.formatCompactValue
import com.lindstruct.foundry.model.PendingReview
import com.lindstruct.foundry.model.ReviewImpactItem
import com.lindstruct.foundry.model.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

@Composable
fun ReviewDialog(session: FoundrySession, pending: PendingReview) {
    val review = pending.review
    val structure = review.structure
    val records = review.importedValues.ifEmpty { review.bulk?.records.orEmpty() }
    val project = session.repo.project
    val confirmLabel = when {
        pending.finalAction == "download" -> session.repo.text.projectArchiveAction
        !pending.save -> "Apply to project"
        pending.finalAction == "github" -> {
            if (project?.repository?.string("branch").isNullOrEmpty()) {
                "Create pull request"
            } else {
                "Update pull request"
            }
        }
        else -> "Save to folder"
    }
    val title = structure?.title?.takeIf { it.isNotEmpty() }
        ?: if (records.isNotEmpty()) "Review selected token edits" else "Review changes"

    Modal(
        title = title,
        close = session.reviews::cancelReview,
        confirmLabel = confirmLabel,
        enabled = !session.repo.busy && review.validationErrors.isEmpty(),
        onConfirm = session.reviews::acceptReview,
        cancelLabel = "Back to edit",
        leading = {
            if (pending.finalAction == "download") {
                ActionButton("Export patch") {
                    session.reviews.export("patch")
                    session.reviews.cancelReview()
                }
            }
        },
    ) {
        val fileCount = review.previewChanges?.size
            ?: if (review.view.changes.isNotEmpty()) review.view.changes.size else review.view.changedFileCount
        Text(
            review.path.ifBlank { "$fileCount changed ${if (fileCount == 1) "file" else "files"}" },
            style = MaterialTheme.typography.bodyMedium,
        )
        review.validationErrors.forEach { error ->
            Text(error, color = MaterialTheme.colorScheme.error)
        }
        if (review.uninspectedSources.isNotEmpty()) {
            Text(
                "Foundry needs valid JSON to check references in these files: " +
                    review.uninspectedSources.joinToString(", "),
                color = MaterialTheme.colorScheme.error,
            )
        }
        structure?.paths.orEmpty().forEach { pathChange ->
            val target = pathChange.to?.takeIf { it.isNotBlank() }
            if (target != null) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                    itemVerticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        pathChange.from,
                        fontFamily = LocalCodeFont.current,
                        style = MaterialTheme.typography.bodySmall,
                    )
                    Symbol(
                        "arrow_forward",
                        Modifier.size(14.dp),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        target,
                        fontFamily = LocalCodeFont.current,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            } else {
                Text(
                    pathChange.from,
                    fontFamily = LocalCodeFont.current,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        if (records.isNotEmpty()) {
            ReviewValues(records)
        }
        if (review.inheritanceImpact.isNotEmpty()) {
            Disclosure("Inherited token changes (${review.inheritanceImpact.size})") {
                review.inheritanceImpact.forEach { change ->
                    Text("${change.path} · ${change.change}", style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        if (review.contextImpact.isNotEmpty()) {
            MaterialActionList("Context impacts", rowCount = review.contextImpact.size) {
                review.contextImpact.forEach { context ->
                    Disclosure(context.label.ifBlank { "Context impact" }) {
                        context.errors.forEach { error ->
                            Text(error, color = MaterialTheme.colorScheme.error)
                        }
                        ReviewValues(context.changes)
                    }
                }
            }
        }
        if (review.typeImpact.isNotEmpty()) {
            Disclosure("Effective type changes (${review.typeImpact.size})") {
                ReviewValues(review.typeImpact)
            }
        }
        Disclosure("Resolved value changes (${review.impact.size})") {
            ReviewValues(review.impact)
        }

        val diffLines = remember(pending.review.diff) { pending.review.diff.lines() }
        Disclosure("Show file changes") {
            if (diffLines.isEmpty() || (diffLines.size == 1 && diffLines.first().isEmpty())) {
                Text(
                    "No source file changes.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                val dark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerLow,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    BoxWithConstraints(Modifier.fillMaxWidth().heightIn(max = 400.dp)) {
                        val minLineWidth = maxWidth
                        val horizontalScroll = rememberScrollState()
                        LazyColumn(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(max = 400.dp)
                                .horizontalScroll(horizontalScroll)
                                .testTag("review-diff"),
                        ) {
                            itemsIndexed(diffLines) { _, line ->
                                val added = line.startsWith("+") && !line.startsWith("+++")
                                val removed = line.startsWith("-") && !line.startsWith("---")
                                val hunk = line.startsWith("@@")
                                val fileHeader = line.startsWith("---") || line.startsWith("+++")
                                val bg = when {
                                    added -> if (dark) Color(0xFF1A3323) else Color(0xFFE6F4EA)
                                    removed -> if (dark) Color(0xFF3C1F22) else Color(0xFFFCE8E6)
                                    hunk -> MaterialTheme.colorScheme.surfaceContainer
                                    else -> Color.Transparent
                                }
                                val fg = when {
                                    added -> if (dark) Color(0xFF81C995) else Color(0xFF137333)
                                    removed -> if (dark) Color(0xFFF28B82) else Color(0xFFA50E0E)
                                    hunk -> MaterialTheme.colorScheme.primary
                                    fileHeader -> MaterialTheme.colorScheme.onSurfaceVariant
                                    else -> MaterialTheme.colorScheme.onSurface
                                }
                                Text(
                                    text = line.ifEmpty { " " },
                                    modifier = Modifier
                                        .widthIn(min = minLineWidth)
                                        .background(bg)
                                        .padding(horizontal = 12.dp, vertical = 1.dp),
                                    color = fg,
                                    fontFamily = LocalCodeFont.current,
                                    style = MaterialTheme.typography.bodySmall,
                                    softWrap = false,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

private data class ValueFieldDiff(
    val fieldPath: String,
    val before: JsonElement,
    val after: JsonElement,
)

private fun isColorObject(value: JsonElement): Boolean =
    value is JsonObject && value.containsKey("colorSpace") && value["components"] is JsonArray

private fun isDimensionObject(value: JsonElement): Boolean =
    value is JsonObject && value.size == 2 && value.containsKey("value") && value.containsKey("unit")

private fun isLeafReviewValue(value: JsonElement): Boolean =
    value is JsonNull || value is JsonPrimitive || isColorObject(value) || isDimensionObject(value)

private fun diffCompositeFields(
    before: JsonElement,
    after: JsonElement,
    prefix: String = "",
): List<ValueFieldDiff> {
    if (before == after) return emptyList()
    if (before is JsonObject && after is JsonObject && !isLeafReviewValue(before) && !isLeafReviewValue(after)) {
        val keys = (before.keys + after.keys).distinct()
        return keys.flatMap { key ->
            val nextPath = if (prefix.isEmpty()) key else "$prefix.$key"
            diffCompositeFields(before[key] ?: JsonNull, after[key] ?: JsonNull, nextPath)
        }
    }
    if (before is JsonArray && after is JsonArray) {
        val count = maxOf(before.size, after.size)
        return (0 until count).flatMap { index ->
            val nextPath = "$prefix[$index]"
            diffCompositeFields(
                before.getOrElse(index) { JsonNull },
                after.getOrElse(index) { JsonNull },
                nextPath,
            )
        }
    }
    return listOf(ValueFieldDiff(prefix, before, after))
}

private fun formatReadableReviewValue(value: JsonElement): String {
    if (isLeafReviewValue(value)) return formatCompactValue(null, value).ifEmpty { "—" }
    return when (value) {
        is JsonObject -> value.entries.joinToString(" · ") { (k, v) -> "$k: ${formatReadableReviewValue(v)}" }
        is JsonArray -> value.joinToString(", ") { formatReadableReviewValue(it) }
        else -> formatCompactValue(null, value).ifEmpty { "—" }
    }
}

@Composable
private fun ReviewValues(records: List<ReviewImpactItem>) {
    if (records.isEmpty()) return
    val dark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 320.dp)) {
            itemsIndexed(records, key = { index, item -> "$index:${item.path}" }) { index, row ->
                if (index > 0) {
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                }
                Column(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        row.path,
                        fontFamily = LocalCodeFont.current,
                        fontWeight = FontWeight.Medium,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    val hasProblem = row.beforeProblem != null || row.afterProblem != null
                    if (hasProblem) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                            itemVerticalAlignment = Alignment.CenterVertically,
                        ) {
                            val beforeProblem = row.beforeProblem
                            if (beforeProblem != null) {
                                Text(
                                    beforeProblem,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.error,
                                )
                            } else if (row.before !is JsonNull) {
                                ReviewValueChip(row.before, removed = true, dark = dark)
                            }
                            Symbol(
                                "arrow_forward",
                                Modifier.size(14.dp),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            val afterProblem = row.afterProblem
                            if (afterProblem != null) {
                                Text(
                                    afterProblem,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.error,
                                )
                            } else if (row.after !is JsonNull) {
                                ReviewValueChip(row.after, removed = false, dark = dark)
                            }
                        }
                    } else if (!isLeafReviewValue(row.before) && !isLeafReviewValue(row.after)) {
                        val fieldDiffs = remember(row.before, row.after) {
                            diffCompositeFields(row.before, row.after)
                        }
                        fieldDiffs.forEach { diff ->
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                                itemVerticalAlignment = Alignment.CenterVertically,
                            ) {
                                if (diff.fieldPath.isNotBlank()) {
                                    Text(
                                        diff.fieldPath,
                                        fontFamily = LocalCodeFont.current,
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                if (diff.before !is JsonNull) {
                                    ReviewValueChip(diff.before, removed = true, dark = dark)
                                }
                                if (diff.before !is JsonNull && diff.after !is JsonNull) {
                                    Symbol(
                                        "arrow_forward",
                                        Modifier.size(14.dp),
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                if (diff.after !is JsonNull) {
                                    ReviewValueChip(diff.after, removed = false, dark = dark)
                                }
                            }
                        }
                    } else {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                            itemVerticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (row.before !is JsonNull) {
                                ReviewValueChip(row.before, removed = true, dark = dark)
                            }
                            if (row.before !is JsonNull && row.after !is JsonNull) {
                                Symbol(
                                    "arrow_forward",
                                    Modifier.size(14.dp),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            if (row.after !is JsonNull) {
                                ReviewValueChip(row.after, removed = false, dark = dark)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ReviewValueChip(
    value: JsonElement,
    removed: Boolean,
    dark: Boolean,
) {
    val bg = when {
        removed && dark -> Color(0xFF3C1F22)
        removed -> Color(0xFFFCE8E6)
        dark -> Color(0xFF1A3323)
        else -> Color(0xFFE6F4EA)
    }
    val fg = when {
        removed && dark -> Color(0xFFF28B82)
        removed -> Color(0xFFA50E0E)
        dark -> Color(0xFF81C995)
        else -> Color(0xFF137333)
    }
    val formatted = remember(value) { formatReadableReviewValue(value) }
    val swatch = remember(value) { ColorMath.swatch(value) }
    Row(
        modifier = Modifier
            .background(bg, RoundedCornerShape(6.dp))
            .padding(horizontal = 6.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (swatch.size == 3) {
            val swatchColor = Color(
                red = swatch[0].toFloat().coerceIn(0f, 1f),
                green = swatch[1].toFloat().coerceIn(0f, 1f),
                blue = swatch[2].toFloat().coerceIn(0f, 1f),
            )
            Box(
                Modifier
                    .size(12.dp)
                    .background(swatchColor, CircleShape)
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape),
            )
        }
        Text(
            formatted,
            color = fg,
            style = MaterialTheme.typography.bodySmall,
            fontFamily = LocalCodeFont.current,
        )
    }
}
