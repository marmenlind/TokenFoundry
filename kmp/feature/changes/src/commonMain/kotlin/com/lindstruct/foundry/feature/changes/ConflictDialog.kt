package com.lindstruct.foundry.feature.changes

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.SectionCard
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.model.ConflictItem
import com.lindstruct.foundry.model.ConflictRequest
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.wireJson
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
    val valid = remember(conflict.conflicts, choices, session.repo.busy) {
        !session.repo.busy && conflict.conflicts.all { item ->
            val keep = choices["keep:${item.id}"]
            val customValue = choices["custom:${item.id}"] ?: conflictInput(item)
            keep != null && (keep != "custom" || isCustomValid(item, customValue))
        }
    }

    Modal(
        title = title,
        close = session::dismissDialog,
        confirmLabel = "Review merged changes",
        enabled = valid,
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
        LazyColumn(
            Modifier.fillMaxWidth().heightIn(max = 520.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            itemsIndexed(conflict.conflicts, key = { index, item -> "$index:${item.id}" }) { _, item ->
                val itemPath = item.parts.joinToString(".")
                val cardTitle = if (itemPath.isNotEmpty()) "${item.file} · $itemPath" else item.file
                val selectedKeep = choices["keep:${item.id}"].orEmpty()
                val definitions = buildList {
                    if (conflict.operation != "addSources") add("Before" to item.before)
                    add(draft to item.draft)
                    add(remote to item.repository)
                }
                SectionCard(cardTitle) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        definitions.forEach { (label, value) ->
                            Column(Modifier.weight(1f)) {
                                Text(
                                    label,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Text(
                                    value?.text() ?: "Removed",
                                    style = MaterialTheme.typography.bodySmall,
                                    fontFamily = LocalCodeFont.current,
                                )
                            }
                        }
                    }
                    SelectField(
                        label = "Resolution",
                        value = selectedKeep,
                        options = listOf(
                            "" to "Choose a definition",
                            "draft" to "Keep ${draft.lowercase()}",
                            "repository" to "Use ${remote.lowercase()} definition",
                            "custom" to "Enter another definition",
                        ),
                        change = { selected ->
                            if (selected.isNotBlank()) {
                                session.repo.setField(formKey, "keep:${item.id}", selected)
                            }
                        },
                        modifier = Modifier.testTag("conflict-resolution"),
                    )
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
                        val customText = choices["custom:${item.id}"] ?: conflictInput(item)
                        val customValid = remember(item, customText) { isCustomValid(item, customText) }
                        Field(
                            label = fieldLabel,
                            value = customText,
                            change = { session.repo.setField(formKey, "custom:${item.id}", it) },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = !multiline,
                            error = !customValid,
                        )
                    }
                }
            }
        }
    }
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
