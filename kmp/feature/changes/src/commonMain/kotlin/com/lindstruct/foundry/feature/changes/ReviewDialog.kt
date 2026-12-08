package com.lindstruct.foundry.feature.changes

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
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
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.Disclosure
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.runtime.ColorMath
import com.lindstruct.foundry.engine.runtime.formatCompactValue
import com.lindstruct.foundry.model.PendingReview
import com.lindstruct.foundry.model.ReviewImpactItem
import com.lindstruct.foundry.model.string
import kotlinx.serialization.json.JsonElement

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
            val target = pathChange.to?.takeIf { it.isNotBlank() }?.let { " → $it" }.orEmpty()
            Text(
                "${pathChange.from}$target",
                fontFamily = LocalCodeFont.current,
                style = MaterialTheme.typography.bodySmall,
            )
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

@Composable
private fun ReviewValues(records: List<ReviewImpactItem>) {
    if (records.isEmpty()) return
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.fillMaxWidth()) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.surfaceContainer)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    "Token",
                    Modifier.weight(1.4f),
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    "Before",
                    Modifier.weight(1f),
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    "After",
                    Modifier.weight(1f),
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            HorizontalDivider()
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 280.dp)) {
                itemsIndexed(records, key = { index, item -> "$index:${item.path}" }) { index, row ->
                    if (index > 0) {
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                    }
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            row.path,
                            Modifier.weight(1.4f),
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = LocalCodeFont.current,
                        )
                        ReviewValueCell(
                            value = row.before,
                            problem = row.beforeProblem,
                            modifier = Modifier.weight(1f),
                        )
                        ReviewValueCell(
                            value = row.after,
                            problem = row.afterProblem,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ReviewValueCell(
    value: JsonElement,
    problem: String?,
    modifier: Modifier = Modifier,
) {
    if (problem != null) {
        Text(
            problem,
            modifier = modifier,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
        )
        return
    }
    val formatted = remember(value) { formatCompactValue(null, value).ifEmpty { "—" } }
    val swatch = remember(value) { ColorMath.swatch(value) }
    Row(
        modifier = modifier,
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
            style = MaterialTheme.typography.bodySmall,
            fontFamily = LocalCodeFont.current,
        )
    }
}
