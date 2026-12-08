package com.lindstruct.foundry.feature.changes

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ConnectedChoices
import com.lindstruct.foundry.designsystem.Disclosure
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.runtime.ColorMath
import com.lindstruct.foundry.model.ConflictItem
import com.lindstruct.foundry.model.ConflictRequest
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.prettyJson
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.wireJson
import kotlin.math.roundToInt
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonPrimitive

@Composable
fun ConflictDialog(session: FoundrySession, conflict: ConflictRequest) {
    if (conflict.renames.isNotEmpty()) {
        SourceRenamesContent(session, conflict)
    } else {
        ConflictResolutionContent(session, conflict)
    }
}

@Composable
private fun SourceRenamesContent(session: FoundrySession, conflict: ConflictRequest) {
    val formKey = "sourceRenames:${conflict.revision}"
    val fields = session.repo.form(formKey)
    val valid = !session.repo.busy && conflict.renames.all { fields.containsKey(it.id) }

    Modal(
        title = "Review source moves",
        close = session::dismissDialog,
        confirmLabel = "Review changes",
        enabled = valid,
        onConfirm = {
            session.repo.safe {
                val choices = JsonArray(
                    conflict.renames.map { question ->
                        obj("id" to question.id.j(), "to" to fields.getValue(question.id).j())
                    },
                )
                session.reviews.resolveSourceRenames(choices)
            }
        },
    ) {
        Text("Match moved files before merging their edits and updating references.")
        conflict.renames.forEach { question ->
            val options = remember(question) {
                buildList {
                    add("__choose__" to "Choose a file")
                    if (question.separate) add("" to "Treat as deleted")
                    question.candidates.forEach { add(it to it) }
                }
            }
            SelectField(
                label = question.from,
                value = fields[question.id] ?: "__choose__",
                options = options,
                change = { selected ->
                    if (selected != "__choose__") {
                        session.repo.setField(formKey, question.id, selected)
                    }
                },
            )
        }
    }
}

@Composable
private fun ConflictResolutionContent(session: FoundrySession, conflict: ConflictRequest) {
    val formKey = "conflict:${conflict.operation}:${conflict.revision}"
    val choices = session.repo.form(formKey)
    val imported = conflict.operation in listOf("addSources", "proposal")
    val remote = when {
        imported -> "Import"
        conflict.operation == "attachReview" -> "Destination"
        conflict.operation == "mergeSharedReview" -> "Workspace"
        conflict.repository != null -> "Repository"
        else -> "Folder"
    }
    val draft = if (imported) "Current" else "Your draft"
    val title = when {
        conflict.operation == "addSources" -> "Reconcile imported tokens"
        imported -> "Reconcile imported changes"
        conflict.operation == "attachReview" -> "Review destination files"
        conflict.operation == "mergeSharedReview" -> "Resolve workspace changes"
        else -> "Reconcile ${remote.lowercase()} changes"
    }
    val resolvedCount = remember(conflict.conflicts, choices) {
        conflict.conflicts.count { item -> isConflictItemResolved(item, choices) }
    }
    val valid = !session.repo.busy && resolvedCount == conflict.conflicts.size

    Modal(
        title = title,
        close = session::dismissDialog,
        confirmLabel = "Review merged changes",
        enabled = valid,
        wide = true,
        onConfirm = {
            session.repo.safe {
                val resolved = JsonArray(
                    conflict.conflicts.map { item ->
                        val keep = choices.getValue("keep:${item.id}")
                        obj(
                            "id" to item.id.j(),
                            "keep" to keep.j(),
                            "value" to if (keep == "custom") {
                                conflictValue(item, choices["custom:${item.id}"] ?: conflictInput(item))
                            } else {
                                null
                            },
                        )
                    },
                )
                session.reviews.resolveConflicts(resolved)
            }
        },
    ) {
        Text(
            "Non-conflicting changes merge automatically. " +
                "Resolve conflicts below, then review the result before saving.",
        )
        if (conflict.conflicts.size > 1) {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "$resolvedCount of ${conflict.conflicts.size} resolved",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f),
                )
                ActionButton("Keep all ${draft.lowercase()}", outlined = true) {
                    conflict.conflicts.forEach { item ->
                        session.repo.setField(formKey, "keep:${item.id}", "draft")
                    }
                }
                ActionButton("Use all ${remote.lowercase()}", outlined = true) {
                    conflict.conflicts.forEach { item ->
                        session.repo.setField(formKey, "keep:${item.id}", "repository")
                    }
                }
            }
        }
        LazyColumn(
            Modifier.fillMaxWidth().heightIn(max = 520.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            itemsIndexed(conflict.conflicts, key = { index, item -> "$index:${item.id}" }) { _, item ->
                ConflictItemCard(
                    item = item,
                    showBefore = conflict.operation != "addSources" && item.before != null,
                    draftLabel = draft,
                    remoteLabel = remote,
                    selectedKeep = choices["keep:${item.id}"].orEmpty(),
                    customText = choices["custom:${item.id}"] ?: conflictInput(item),
                    onSelectKeep = { keep -> session.repo.setField(formKey, "keep:${item.id}", keep) },
                    onCustomChange = { text -> session.repo.setField(formKey, "custom:${item.id}", text) },
                )
            }
        }
    }
}

@Composable
private fun ConflictItemCard(
    item: ConflictItem,
    showBefore: Boolean,
    draftLabel: String,
    remoteLabel: String,
    selectedKeep: String,
    customText: String,
    onSelectKeep: (String) -> Unit,
    onCustomChange: (String) -> Unit,
) {
    val itemPath = item.parts.joinToString(".")
    val cardTitle = if (itemPath.isNotEmpty()) "${item.file} · $itemPath" else item.file

    OutlinedCard(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.outlinedCardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    cardTitle,
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.weight(1f),
                )
                ConnectedChoices(
                    label = "Resolution for $cardTitle",
                    selected = selectedKeep,
                    options = listOf(
                        "draft" to draftLabel,
                        "repository" to remoteLabel,
                        "custom" to "Custom",
                    ),
                    change = onSelectKeep,
                    modifier = Modifier.width(264.dp).testTag("conflict-resolution"),
                )
            }

            if (item.kind == "file") {
                FileConflictComparison(
                    item = item,
                    showBefore = showBefore,
                    draftLabel = draftLabel,
                    remoteLabel = remoteLabel,
                )
            } else {
                TokenConflictComparison(
                    item = item,
                    showBefore = showBefore,
                    draftLabel = draftLabel,
                    remoteLabel = remoteLabel,
                )
            }

            if (selectedKeep == "custom") {
                val seed = conflictSeed(item)
                val dimension = seed is JsonObject &&
                    seed["unit"] != null &&
                    seed["value"]?.jsonPrimitive?.doubleOrNull != null
                val multiline = item.kind == "file" || (!dimension && seed !is JsonPrimitive)
                val unitLabel = (seed as? JsonObject)?.get("unit")?.text().orEmpty()
                val fieldLabel = when {
                    item.kind == "file" -> "Merged source file"
                    dimension -> "Value ($unitLabel)"
                    multiline -> "Definition (JSON)"
                    else -> "New value"
                }
                val customValid = remember(item, customText) { isCustomValid(item, customText) }
                Field(
                    label = fieldLabel,
                    value = customText,
                    change = onCustomChange,
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = !multiline,
                    error = !customValid,
                )
            }
        }
    }
}

@Composable
private fun TokenConflictComparison(
    item: ConflictItem,
    showBefore: Boolean,
    draftLabel: String,
    remoteLabel: String,
) {
    val entries = buildList {
        if (showBefore) add("Before" to item.before)
        add(draftLabel to item.draft)
        add(remoteLabel to item.repository)
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        entries.forEach { (label, value) ->
            val swatch = remember(value) { conflictSwatchColor(value) }
            val formatted = remember(value) { formatConflictTokenValue(value) }
            Column(
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(8.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerLow)
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    label,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (swatch != null) {
                        Box(
                            Modifier
                                .size(12.dp)
                                .clip(CircleShape)
                                .background(swatch)
                                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape),
                        )
                    }
                    Text(
                        text = formatted,
                        style = MaterialTheme.typography.bodySmall,
                        fontFamily = LocalCodeFont.current,
                    )
                }
            }
        }
    }
}

@Composable
private fun FileConflictComparison(
    item: ConflictItem,
    showBefore: Boolean,
    draftLabel: String,
    remoteLabel: String,
) {
    val draftText = item.draft?.text().orEmpty()
    val remoteText = item.repository?.text().orEmpty()
    val beforeText = item.before?.text().orEmpty()
    val diffRows = remember(draftText, remoteText) { computeLineDiff(draftText, remoteText) }
    val added = diffRows.count { it.first == '+' }
    val removed = diffRows.count { it.first == '-' }
    val summary = when {
        item.draft == null -> "Removed in $draftLabel; present in $remoteLabel."
        item.repository == null -> "Present in $draftLabel; removed in $remoteLabel."
        added == 0 && removed == 0 -> "Same lines with different formatting or line endings."
        else -> "+$added / -$removed lines differ between $draftLabel and $remoteLabel."
    }
    var viewTab by remember(item.id) { mutableStateOf("diff") }
    val tabOptions = buildList {
        add("diff" to "Diff")
        add("draft" to draftLabel)
        add("repository" to remoteLabel)
        if (showBefore) add("before" to "Before")
    }

    Text(
        summary,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Disclosure("Inspect diff and source") {
        ConnectedChoices(
            label = "Source comparison view",
            selected = viewTab,
            options = tabOptions,
            change = { viewTab = it },
            modifier = Modifier.fillMaxWidth(),
        )
        Box(
            Modifier
                .fillMaxWidth()
                .heightIn(max = 260.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surfaceContainerLow)
                .verticalScroll(rememberScrollState())
                .horizontalScroll(rememberScrollState())
                .padding(10.dp),
        ) {
            if (viewTab == "diff") {
                Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    val visibleRows = diffRows.filter { it.first != ' ' }.ifEmpty { diffRows.take(40) }
                    visibleRows.take(250).forEach { (kind, line) ->
                        val prefix = when (kind) {
                            '+' -> "+ "
                            '-' -> "- "
                            else -> "  "
                        }
                        val color = when (kind) {
                            '+' -> MaterialTheme.colorScheme.primary
                            '-' -> MaterialTheme.colorScheme.error
                            else -> MaterialTheme.colorScheme.onSurfaceVariant
                        }
                        Text(
                            text = prefix + line,
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = LocalCodeFont.current,
                            fontWeight = if (kind == ' ') FontWeight.Normal else FontWeight.Medium,
                            color = color,
                        )
                    }
                }
            } else {
                val content = when (viewTab) {
                    "draft" -> draftText.ifEmpty { "Removed" }
                    "repository" -> remoteText.ifEmpty { "Removed" }
                    else -> beforeText.ifEmpty { "Removed" }
                }
                Text(
                    text = content,
                    style = MaterialTheme.typography.bodySmall,
                    fontFamily = LocalCodeFont.current,
                )
            }
        }
    }
}

private fun isConflictItemResolved(item: ConflictItem, choices: Map<String, String>): Boolean {
    val keep = choices["keep:${item.id}"] ?: return false
    if (keep != "custom") return true
    val customValue = choices["custom:${item.id}"] ?: conflictInput(item)
    return isCustomValid(item, customValue)
}

private fun conflictSwatchColor(value: JsonElement?): Color? {
    val swatch = ColorMath.swatch(value)
    if (swatch.size < 3) return null
    return Color(
        red = swatch[0].toFloat().coerceIn(0f, 1f),
        green = swatch[1].toFloat().coerceIn(0f, 1f),
        blue = swatch[2].toFloat().coerceIn(0f, 1f),
        alpha = swatch.getOrElse(3) { 1.0 }.toFloat().coerceIn(0f, 1f),
    )
}

private fun formatConflictTokenValue(value: JsonElement?): String {
    if (value == null || value == JsonNull) return "Removed"
    if (value is JsonPrimitive) return if (value.isString) value.content else value.toString()
    if (value is JsonObject) {
        val number = value["value"]?.jsonPrimitive?.doubleOrNull
        val unit = (value["unit"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        if (number != null && unit != null) {
            val clean = if (number % 1.0 == 0.0) number.toLong().toString() else number.toString()
            return "$clean $unit"
        }
        if (value["colorSpace"] is JsonPrimitive && value["components"] is JsonArray) {
            val swatch = ColorMath.swatch(value)
            if (swatch.size >= 3) {
                val hex = swatch.take(3).joinToString("") { channel ->
                    val byte = (channel.coerceIn(0.0, 1.0) * 255.0).roundToInt().coerceIn(0, 255)
                    byte.toString(16).uppercase().padStart(2, '0')
                }
                val alpha = swatch.getOrElse(3) { 1.0 }
                return if (alpha < 0.999) "#$hex · ${(alpha * 100).roundToInt()}%" else "#$hex"
            }
        }
        return prettyJson.encodeToString(JsonElement.serializer(), value)
    }
    return prettyJson.encodeToString(JsonElement.serializer(), value)
}

private fun computeLineDiff(beforeText: String, afterText: String): List<Pair<Char, String>> {
    val a = beforeText.replace("\r\n", "\n").lines()
    val b = afterText.replace("\r\n", "\n").lines()
    if (a.size > 400 || b.size > 400) {
        return a.map { '-' to it } + b.map { '+' to it }
    }
    val dp = Array(a.size + 1) { IntArray(b.size + 1) }
    for (i in a.lastIndex downTo 0) {
        for (j in b.lastIndex downTo 0) {
            dp[i][j] = if (a[i] == b[j]) dp[i + 1][j + 1] + 1 else maxOf(dp[i + 1][j], dp[i][j + 1])
        }
    }
    val out = ArrayList<Pair<Char, String>>(a.size + b.size)
    var i = 0
    var j = 0
    while (i < a.size && j < b.size) {
        when {
            a[i] == b[j] -> {
                out.add(' ' to a[i])
                i++
                j++
            }
            dp[i + 1][j] >= dp[i][j + 1] -> {
                out.add('-' to a[i])
                i++
            }
            else -> {
                out.add('+' to b[j])
                j++
            }
        }
    }
    while (i < a.size) out.add('-' to a[i++])
    while (j < b.size) out.add('+' to b[j++])
    return out
}

private fun conflictSeed(conflict: ConflictItem): JsonElement =
    conflict.draft ?: conflict.repository ?: conflict.before ?: JsonNull

private fun conflictInput(conflict: ConflictItem): String {
    val seed = conflictSeed(conflict)
    return if (seed is JsonObject &&
        seed["value"]?.jsonPrimitive?.doubleOrNull != null &&
        seed["unit"] is JsonPrimitive
    ) {
        seed.getValue("value").text()
    } else {
        seed.text()
    }
}

private fun isCustomValid(conflict: ConflictItem, text: String): Boolean =
    runCatching { conflictValue(conflict, text) }.isSuccess

private fun conflictValue(conflict: ConflictItem, text: String): JsonElement {
    val seed = conflictSeed(conflict)
    if (conflict.kind == "file" || (seed is JsonPrimitive && seed.isString)) return text.j()
    if (seed is JsonObject &&
        seed["value"]?.jsonPrimitive?.doubleOrNull != null &&
        seed["unit"] is JsonPrimitive
    ) {
        val number = text.toDoubleOrNull()?.takeIf { it.isFinite() } ?: error("Enter a finite number.")
        return JsonObject(seed + ("value" to JsonPrimitive(number)))
    }
    if (seed is JsonPrimitive && seed.doubleOrNull != null) {
        val number = text.toDoubleOrNull()?.takeIf { it.isFinite() } ?: error("Enter a finite number.")
        return JsonPrimitive(number)
    }
    return wireJson.parseToJsonElement(text)
}
