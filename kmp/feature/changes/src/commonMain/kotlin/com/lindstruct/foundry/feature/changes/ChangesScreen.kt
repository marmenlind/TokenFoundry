package com.lindstruct.foundry.feature.changes

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.ManagementPage
import com.lindstruct.foundry.designsystem.ManagementPageHeader
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.MaterialLazyActionList
import com.lindstruct.foundry.designsystem.MaterialListDetails
import com.lindstruct.foundry.designsystem.MaterialListRowScope
import com.lindstruct.foundry.designsystem.PortCommand
import com.lindstruct.foundry.designsystem.ReferenceMenu
import com.lindstruct.foundry.designsystem.SectionCard
import com.lindstruct.foundry.designsystem.Symbol
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.runtime.createTwoFilesPatch
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.FileChange
import com.lindstruct.foundry.model.FormDraft
import com.lindstruct.foundry.model.TokenChangeSummary
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

@Composable
fun ChangesScreen(session: FoundrySession, modifier: Modifier = Modifier) {
    val project = session.repo.project
    val busy = session.repo.busy
    val workspaceChanges = session.workspaceChanges
    val changes = workspaceChanges.changes
    val tokens = workspaceChanges.tokenChanges
    var expandedFile by remember { mutableStateOf<String?>(null) }

    val subtitle = when {
        project?.repository != null -> "Save reviewed changes to your repository."
        project?.destination != null -> "Save reviewed changes to the project folder."
        !session.platform.isWeb -> "Save reviewed changes to a project folder."
        else -> "Download the complete project to keep an independent editable copy."
    }
    val reviewLabel = if (!session.platform.isWeb || project?.repository != null || project?.destination != null) {
        "Review and save"
    } else {
        "Review and download"
    }

    ManagementPage(modifier) {
        ManagementPageHeader(
            title = "Changes",
            subtitle = subtitle,
        ) {
            ActionButton(
                label = "Discard changes",
                outlined = true,
                compact = false,
                enabled = changes.isNotEmpty() && !busy,
                action = { session.showDialog(DialogState.DiscardChanges) },
            )
            ActionButton(
                label = reviewLabel,
                filled = true,
                compact = false,
                enabled = changes.isNotEmpty() && !busy,
                modifier = Modifier.testTag("review-changes"),
                action = session.reviews::reviewForSave,
            )
        }

        SectionCard(
            title = "Share changes",
            supporting = "Import change proposals or export a diff to share with teammates.",
            actions = {
                ActionButton(
                    label = "Import changes",
                    icon = "file_open",
                    outlined = true,
                    enabled = !busy,
                    action = { session.showDialog(DialogState.ImportChanges) },
                )
                ReferenceMenu(
                    label = "Export changes",
                    icon = "download",
                    outlined = true,
                    sections = listOf(
                        listOf(
                            PortCommand(
                                label = "Git patch (.patch)",
                                icon = "difference",
                                enabled = changes.isNotEmpty() && !busy,
                                supporting = "Unified diff for Git or code review",
                            ) { session.reviews.export("patch") },
                            PortCommand(
                                label = "Change proposal (.changes.json)",
                                icon = "code_blocks",
                                enabled = changes.isNotEmpty() && !busy,
                                supporting = "Structured change file for TokenFoundry",
                            ) { session.reviews.export("proposalExport") },
                        ),
                    ),
                )
            },
        )

        if (session.repo.recovery.pendingProposal != null) {
            SectionCard(
                title = "Pending proposal",
                supporting = "Review the pending proposal or discard it.",
                actions = {
                    ActionButton(
                        label = "Discard proposal",
                        outlined = true,
                        enabled = !busy,
                        action = { session.showDialog(DialogState.DiscardProposal) },
                    )
                    ActionButton(
                        label = "Review proposal",
                        filled = true,
                        enabled = !busy,
                        action = session.reviews::reviewLaunchProposal,
                    )
                },
            )
        }

        UnfinishedInput(session)

        val retained = remember(project?.incomingReviews, project?.forms) {
            project?.incomingReviews.orEmpty().filter { (key, _) ->
                session.repo.form(key).keys.any { it.startsWith("custom:") }
            }
        }
        if (retained.isNotEmpty()) {
            SectionCard(
                title = "Saved Figma review input",
                supporting = "Earlier input remains available when the source or incoming changes are updated.",
            ) {
                MaterialActionList("Saved Figma review input", rowCount = retained.size) {
                    retained.forEach { (key, review) ->
                        val doc = review.string("document")
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(doc, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                            ActionButton(
                                label = "Review current changes",
                                modifier = Modifier.semantics {
                                    contentDescription = "Review current changes for $doc"
                                },
                                action = { session.sync.reviewRetainedIncoming(key) },
                            )
                            ActionButton(
                                label = "Remove saved input",
                                modifier = Modifier.semantics {
                                    contentDescription = "Remove saved input for $doc"
                                },
                                action = { session.showDialog(DialogState.RemoveIncoming, mapOf("key" to key)) },
                            )
                        }
                    }
                }
            }
        }

        project?.conflict?.let {
            SectionCard(
                title = "Unfinished conflict review",
                supporting = "Resume your saved conflict choices.",
                actions = {
                    ActionButton(
                        label = "Continue conflict review",
                        filled = true,
                        action = session.reviews::resumeConflict,
                    )
                },
            )
        }

        val incoming = remember(project?.cloud) {
            (project?.cloud?.get("incoming") as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()
        }
        if (incoming.isNotEmpty()) {
            SectionCard("Figma changes needing review") {
                MaterialActionList("Figma changes needing review", rowCount = incoming.size) {
                    incoming.forEach { entry ->
                        val doc = entry.string("document")
                        val count = ((entry["proposal"] as? JsonObject)?.get("changes") as? JsonArray)?.size ?: 0
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "$doc · $count token ${if (count == 1) "change" else "changes"}",
                                Modifier.weight(1f),
                            )
                            ActionButton(
                                label = "Review changes",
                                modifier = Modifier.semantics {
                                    contentDescription = "Review changes from $doc"
                                },
                                action = { session.sync.reviewIncoming(entry) },
                            )
                        }
                    }
                }
            }
        }

        if (tokens.isNotEmpty()) {
            val tokenTitle = "${tokens.size} changed ${if (tokens.size == 1) "token" else "tokens"}"
            SectionCard(tokenTitle, "Revert individual tokens back to the last checkpoint.") {
                MaterialLazyActionList(
                    label = "Changed tokens",
                    rowCount = tokens.size,
                    multiAction = true,
                    modifier = Modifier.fillMaxWidth().heightIn(max = 360.dp),
                ) {
                    itemsIndexed(
                        tokens,
                        key = { index, token -> "$index:${token.file}:${token.path}" },
                    ) { index, token ->
                        MaterialListRowScope(index) {
                            Column(Modifier.fillMaxWidth()) {
                                if (index > 0) HorizontalDivider()
                                TokenChangeRow(
                                    token = token,
                                    onInspect = {
                                        session.route = WorkspaceRoute.Tokens
                                        session.select(token.path)
                                        session.showInspector()
                                    },
                                    onRevert = { session.reviews.revertToken(token.file, token.path) },
                                )
                            }
                        }
                    }
                }
            }
        }

        val filesTitle = if (changes.isEmpty()) {
            "No source changes"
        } else {
            "${changes.size} changed source ${if (changes.size == 1) "file" else "files"}"
        }
        SectionCard(filesTitle) {
            if (changes.isEmpty()) {
                Text(
                    "Token edits and synced Figma changes appear here.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                MaterialLazyActionList(
                    label = "Changed source files",
                    rowCount = changes.size,
                    modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp),
                ) {
                    itemsIndexed(changes, key = { index, file -> "$index:${file.path}" }) { index, file ->
                        val status = when {
                            file.before == null -> "Added"
                            file.after == null -> "Removed"
                            else -> "Modified"
                        }
                        val isExpanded = expandedFile == file.path
                        MaterialListRowScope(index) {
                            Column(Modifier.fillMaxWidth()) {
                                Row(
                                    Modifier.fillMaxWidth().padding(vertical = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        "${file.path} · $status",
                                        Modifier
                                            .weight(1f)
                                            .focusProperties { canFocus = false }
                                            .clickable(
                                                interactionSource = remember { MutableInteractionSource() },
                                                indication = null,
                                            ) {
                                                expandedFile = if (isExpanded) null else file.path
                                            },
                                        style = MaterialTheme.typography.bodyMedium,
                                    )
                                    ActionButton(
                                        label = "Discard",
                                        modifier = Modifier.semantics {
                                            contentDescription = "Discard changes to ${file.path}"
                                        },
                                        enabled = !file.path.endsWith("foundry.project.json") || file.before != null,
                                        action = { session.reviews.revertFile(file.path) },
                                    )
                                }
                                if (isExpanded) {
                                    MaterialListDetails {
                                        FileChangePreview(file)
                                    }
                                }
                                HorizontalDivider()
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FileChangePreview(file: FileChange) {
    val diffText = remember(file.path, file.before, file.after) {
        if (file.before != null && file.after != null) {
            createTwoFilesPatch("a/${file.path}", "b/${file.path}", file.before.orEmpty(), file.after.orEmpty())
        } else {
            ""
        }
    }
    val lines = remember(diffText, file.before, file.after) {
        diffText.ifEmpty { (file.after ?: file.before).orEmpty() }.lines()
    }
    val header = when {
        file.before == null -> "Added file (${lines.size} lines)"
        file.after == null -> "Removed file (${lines.size} lines)"
        else -> "Unified diff (${lines.size} lines)"
    }
    Column(
        Modifier
            .fillMaxWidth()
            .padding(start = 12.dp, bottom = 8.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(header, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        LazyColumn(
            Modifier
                .fillMaxWidth()
                .heightIn(max = 200.dp)
                .background(MaterialTheme.colorScheme.surfaceContainer),
        ) {
            itemsIndexed(lines) { lineIndex, line ->
                val lineBg = when {
                    line.startsWith("+") && !line.startsWith("+++") ->
                        MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.35f)
                    line.startsWith("-") && !line.startsWith("---") ->
                        MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.35f)
                    else -> Color.Transparent
                }
                val lineText = if (diffText.isNotEmpty()) {
                    line.ifEmpty { " " }
                } else {
                    "${lineIndex + 1}  ${line.ifEmpty { " " }}"
                }
                Text(
                    text = lineText,
                    fontFamily = LocalCodeFont.current,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(lineBg)
                        .padding(horizontal = 8.dp, vertical = 1.dp),
                )
            }
        }
    }
}

@Composable
fun UnfinishedInput(session: FoundrySession) {
    val forms = session.repo.project?.forms.orEmpty()
    val ignoredKeys = remember { setOf("newProject", "renameProject", "settings", "pair", "invite", "gitHubOpen") }
    val drafts = remember(forms) {
        forms.filter { (key, draft) ->
            draft.edited &&
                key !in ignoredKeys &&
                !key.startsWith("conflict:") &&
                !key.startsWith("incoming:") &&
                !key.startsWith("sourceRenames:")
        }
    }
    if (drafts.isEmpty()) return
    SectionCard("Unfinished input", "Resume an earlier edit or remove its saved input.") {
        MaterialActionList("Unfinished input", rowCount = drafts.size) {
            drafts.forEach { (key, draft) ->
                val name = unfinishedDraftLabel(draft)
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    ActionButton(
                        label = "Resume",
                        modifier = Modifier.semantics { contentDescription = "Resume $name" },
                        action = { session.resumeForm(key) },
                    )
                    ActionButton(
                        label = "Remove input",
                        modifier = Modifier.semantics { contentDescription = "Remove input for $name" },
                        action = { session.showDialog(DialogState.RemoveSavedInput, mapOf("key" to key)) },
                    )
                }
            }
        }
    }
}

private fun unfinishedDraftLabel(draft: FormDraft): String = when {
    draft.kind.startsWith("source:") -> "Source · ${draft.kind.removePrefix("source:")}"
    draft.kind.startsWith("inspector:") -> "Token · ${draft.kind.removePrefix("inspector:")}"
    draft.kind.startsWith("edit:") -> "Token · ${draft.kind.removePrefix("edit:")}"
    draft.kind.startsWith("bulk:") -> "Selected tokens · ${draft.kind.removePrefix("bulk:")}"
    draft.kind == "inline" -> "Token · ${draft.fields["path"].orEmpty()}"
    draft.kind == "resolverEntry" -> "Variant · ${draft.fields["name"].orEmpty()}"
    else -> draft.kind.replaceFirstChar { it.uppercase() }
}

@Composable
private fun TokenChangeRow(
    token: TokenChangeSummary,
    onInspect: () -> Unit,
    onRevert: () -> Unit,
) {
    val kind = token.kind.ifBlank {
        when {
            token.before is JsonNull -> "added"
            token.after is JsonNull -> "removed"
            else -> "modified"
        }
    }
    val beforeText = token.beforeDisplay.ifBlank { token.before.text() }
    val afterText = token.afterDisplay.ifBlank { token.after.text() }

    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    token.path,
                    fontFamily = LocalCodeFont.current,
                    fontWeight = FontWeight.Medium,
                    style = MaterialTheme.typography.bodyLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                ChangeStatusBadge(kind)
                if (token.file.isNotBlank()) {
                    Text(
                        token.file,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                when (kind) {
                    "added" -> ChangeValueChip(
                        text = afterText,
                        swatch = token.afterSwatch,
                        muted = false,
                    )
                    "removed" -> ChangeValueChip(
                        text = beforeText,
                        swatch = token.beforeSwatch,
                        muted = true,
                        strikethrough = true,
                    )
                    else -> {
                        ChangeValueChip(
                            text = beforeText,
                            swatch = token.beforeSwatch,
                            muted = true,
                        )
                        Symbol(
                            "arrow_forward",
                            Modifier.size(16.dp),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        ChangeValueChip(
                            text = afterText,
                            swatch = token.afterSwatch,
                            muted = false,
                        )
                    }
                }
            }
        }
        ActionButton(
            label = "Open",
            modifier = Modifier.semantics {
                contentDescription = "Open ${token.path}"
            },
            action = onInspect,
        )
        ActionButton(
            label = "Revert",
            modifier = Modifier.semantics {
                contentDescription = "Revert ${token.path}"
            },
            action = onRevert,
        )
    }
}

@Composable
private fun ChangeStatusBadge(kind: String) {
    val (label, container, content) = when (kind) {
        "added" -> Triple(
            "Added",
            MaterialTheme.colorScheme.tertiaryContainer,
            MaterialTheme.colorScheme.onTertiaryContainer,
        )
        "removed" -> Triple(
            "Removed",
            MaterialTheme.colorScheme.errorContainer,
            MaterialTheme.colorScheme.onErrorContainer,
        )
        else -> Triple(
            "Modified",
            MaterialTheme.colorScheme.secondaryContainer,
            MaterialTheme.colorScheme.onSecondaryContainer,
        )
    }
    Surface(
        shape = RoundedCornerShape(6.dp),
        color = container,
    ) {
        Text(
            text = label,
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
            style = MaterialTheme.typography.labelSmall,
            color = content,
        )
    }
}

@Composable
private fun ChangeValueChip(
    text: String,
    swatch: List<Double>,
    muted: Boolean,
    strikethrough: Boolean = false,
) {
    val color = if (muted) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (swatch.size >= 3) {
            val alpha = swatch.getOrElse(3) { 1.0 }.toFloat().coerceIn(0f, 1f)
            val fill = Color(
                red = swatch[0].toFloat().coerceIn(0f, 1f),
                green = swatch[1].toFloat().coerceIn(0f, 1f),
                blue = swatch[2].toFloat().coerceIn(0f, 1f),
                alpha = alpha,
            )
            Box(
                Modifier
                    .size(12.dp)
                    .clip(CircleShape)
                    .background(fill)
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape),
            )
        }
        Text(
            text = text,
            fontFamily = LocalCodeFont.current,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = if (muted) FontWeight.Normal else FontWeight.Medium,
            textDecoration = if (strikethrough) TextDecoration.LineThrough else TextDecoration.None,
            color = color,
        )
    }
}
