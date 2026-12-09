package com.lindstruct.foundry.feature.workspace

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.Choice
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.Notice
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.designsystem.materialListAction
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.dialogFormKey
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.wireJson
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray

internal const val LARGE_SOURCE_CHAR_LIMIT = 200_000

private val tokenFilenameRegex = Regex("^(tokens\\.json|[^/]+\\.tokens(\\.json)?)$", RegexOption.IGNORE_CASE)

/** Modal editor for a project source file with a >200KB read-only preview guard. */
@Composable
fun SourceFileDialog(
    session: FoundrySession,
    file: String,
    largeFileConfirmed: Boolean = false,
    onDismiss: () -> Unit,
) {
    val project = session.repo.project
    val source = project?.history?.current?.files?.find { it.path == file }
    val formKey = remember(file) { dialogFormKey(DialogState.EditSource(file)) }
    val fields = session.repo.form(formKey)
    val displayPath = fields["file"] ?: file
    val rawText = fields["text"] ?: source?.text.orEmpty()
    val isLarge = (source?.text?.length ?: rawText.length) > LARGE_SOURCE_CHAR_LIMIT ||
        rawText.length > LARGE_SOURCE_CHAR_LIMIT
    var confirmed by remember(file, largeFileConfirmed) {
        mutableStateOf(
            largeFileConfirmed || (session.dialog as? DialogState.EditSource)?.largeFileConfirmed == true,
        )
    }
    val showLargePreview = isLarge && !confirmed

    Modal(
        title = "Edit source",
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy && !showLargePreview,
        onConfirm = {
            session.repo.safe {
                session.reviews.prepare("source", obj("file" to displayPath.j(), "text" to rawText.j()))
            }
        },
    ) {
        Text(displayPath, fontWeight = FontWeight.Medium)
        if (showLargePreview) {
            val lines = remember(rawText) { rawText.split('\n') }
            val sizeLabel = remember(rawText.length) { formatCharSize(rawText.length) }
            val destination = project?.destination
            Text(
                text = "$sizeLabel · ${lines.size} lines",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Notice(
                text = "This file is $sizeLabel (${lines.size} lines). Editing huge files in a raw text field " +
                    "can be slow; prefer an external editor when available.",
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (session.platform.opensExternalFiles) {
                    ActionButton(
                        label = "Open in external editor",
                        icon = "open_in_new",
                        outlined = true,
                        enabled = destination != null && !session.repo.busy,
                        compact = false,
                        action = {
                            if (destination != null) {
                                session.repo.perform {
                                    session.platform.openExternalFile(destination, displayPath)
                                }
                            }
                        },
                    )
                }
                ActionButton(
                    label = "Edit raw text anyway",
                    icon = "edit",
                    outlined = true,
                    compact = false,
                    action = {
                        confirmed = true
                        if ((session.dialog as? DialogState.EditSource)?.file == file) {
                            session.dialog = DialogState.EditSource(file, largeFileConfirmed = true)
                        }
                    },
                )
            }
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(360.dp)
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(8.dp))
                    .testTag("large-source-preview"),
                color = MaterialTheme.colorScheme.surfaceContainer,
                shape = RoundedCornerShape(8.dp),
            ) {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(vertical = 8.dp),
                ) {
                    itemsIndexed(lines) { index, line ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 1.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Text(
                                text = "${index + 1}",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                fontFamily = LocalCodeFont.current,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.widthIn(min = 40.dp),
                            )
                            Text(
                                text = line.ifEmpty { " " },
                                fontFamily = LocalCodeFont.current,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }
            }
        } else {
            Field(
                label = "Source JSON",
                value = rawText,
                change = { updated ->
                    if (fields["file"] == null) {
                        session.repo.setField(formKey, "file", displayPath, edited = false)
                    }
                    session.repo.setField(formKey, "text", updated)
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 160.dp, max = 420.dp)
                    .testTag("form-text"),
                singleLine = false,
            )
        }
    }
}

/** Modal workflow for importing and merging additional token source files. */
@Composable
fun AddSourcesDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("addSources")
    val rawFiles = fields["files"].orEmpty()
    val files = remember(rawFiles) { decodeSourceList(rawFiles) }
    val existingPaths = session.repo.project?.history?.current?.files?.map { it.path }?.toSet().orEmpty()
    val allPathsValid = files.all { source ->
        val action = fields["action:${source.path}"] ?: "Merge tokens"
        action != "Use another path" || !(fields["path:${source.path}"] ?: source.path).isBlank()
    }

    Modal(
        title = "Add token sources",
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy && files.isNotEmpty() && allPathsValid,
        onConfirm = {
            session.repo.safe {
                val encodedFiles = encodeSourceList(files)
                val choices = JsonArray(
                    files.map { source ->
                        val path = source.path
                        val choice = when (fields["action:$path"] ?: "Merge tokens") {
                            "Skip" -> "skip".j()
                            "Use another path" -> obj("path" to (fields["path:$path"] ?: path).j())
                            else -> "merge".j()
                        }
                        JsonArray(listOf(path.j(), choice))
                    },
                )
                session.reviews.prepare("addSources", obj("files" to encodedFiles, "fileChoices" to choices))
            }
        },
    ) {
        Text("Choose how to import each source. Conflicting definitions require explicit choices before applying.")
        files.forEach { source ->
            val path = source.path
            val action = fields["action:$path"] ?: "Merge tokens"
            Text(path, fontWeight = FontWeight.Medium)
            if (path in existingPaths) {
                Text("A source already exists at this path.")
            }
            Choice(
                label = "Import $path",
                selected = action,
                choices = listOf("Merge tokens", "Skip", "Use another path"),
                change = { session.repo.setField("addSources", "action:$path", it) },
            )
            if (action == "Use another path") {
                Field(
                    label = "Destination path for $path",
                    value = fields["path:$path"] ?: path,
                    change = { session.repo.setField("addSources", "path:$path", it) },
                    modifier = Modifier.fillMaxWidth().testTag("form-path:$path"),
                )
            }
        }
    }
}

/** Modal dialog for creating a new token source file. */
@Composable
fun NewSourceDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val project = session.repo.project
    val fields = session.repo.form("newSource")
    val folders = remember(project?.history?.current?.files) {
        project?.history?.current?.files.orEmpty()
            .flatMap { source ->
                val parts = source.path.split('/')
                parts.dropLast(1).indices.map { index -> parts.take(index + 1).joinToString("/") }
            }
            .distinct()
            .sorted()
    }
    val name = fields["filename"].orEmpty()
    val selectedFolder = fields["folder"].orEmpty()
    val folder = if (selectedFolder == "/") fields["newFolder"].orEmpty() else selectedFolder
    val filename = normalizeTokenFilename(name)
    val fullPath = listOf(folder, filename).filter { it.isNotBlank() }.joinToString("/")

    Modal(
        title = "New source file",
        close = { session.removeForm("newSource") },
        confirmLabel = "Review changes",
        enabled = !session.repo.busy && name.isNotBlank(),
        onConfirm = {
            session.repo.safe {
                val initialText = fields["text"]?.takeIf { it.isNotEmpty() } ?: "{}\n"
                session.reviews.prepare("newSource", obj("path" to fullPath.j(), "text" to initialText.j()))
            }
        },
    ) {
        Field(
            label = "File name",
            value = name,
            change = { session.repo.setField("newSource", "filename", it) },
            modifier = Modifier.fillMaxWidth().testTag("form-filename"),
        )
        SelectField(
            label = "Folder",
            value = selectedFolder,
            options = listOf("" to "Project root") + folders.map { it to it } + ("/" to "New folder…"),
            change = { session.repo.setField("newSource", "folder", it) },
        )
        if (selectedFolder == "/") {
            Field(
                label = "New folder",
                value = fields["newFolder"].orEmpty(),
                change = { session.repo.setField("newSource", "newFolder", it) },
                modifier = Modifier.fillMaxWidth().testTag("form-newFolder"),
            )
        }
        Text(fullPath, style = MaterialTheme.typography.bodySmall)
    }
}

/** Modal dialog for renaming or moving an existing source file. */
@Composable
fun SourcePathDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("sourcePath")
    val fromPath = fields["from"].orEmpty()
    val toPath = fields["to"].orEmpty()

    Modal(
        title = "Rename or move source file",
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy && toPath.isNotBlank(),
        onConfirm = {
            session.repo.safe {
                session.reviews.prepare("sourcePath", obj("from" to fromPath.j(), "to" to toPath.j()))
            }
        },
    ) {
        Text(fromPath, fontFamily = LocalCodeFont.current, style = MaterialTheme.typography.bodyMedium)
        Field(
            label = "File path",
            value = toPath,
            change = { session.repo.setField("sourcePath", "to", it) },
            modifier = Modifier.fillMaxWidth().testTag("form-to"),
        )
    }
}

/** Confirmation modal for removing a source file with reference impact review. */
@Composable
fun DeleteSourceDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("deleteSource")
    val fromPath = fields["from"].orEmpty()

    Modal(
        title = "Remove source file",
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy,
        onConfirm = {
            session.repo.safe {
                session.reviews.prepare("sourcePath", obj("from" to fromPath.j(), "to" to null))
            }
        },
    ) {
        Text(fromPath, fontFamily = LocalCodeFont.current, style = MaterialTheme.typography.bodyMedium)
        Text("References to this file will be checked before removing it.")
    }
}

/** Modal listing all workspace source diagnostics and token issues. */
@Composable
fun WorkspaceIssuesDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val view = session.repo.view
    val diagnostics = view?.diagnostics.orEmpty()
    val tokenIssues = remember(view?.rows) {
        view?.rows.orEmpty().filter { it.issue.isNotEmpty() }
    }
    val files = session.repo.project?.history?.current?.files.orEmpty()

    Modal(title = "Workspace issues", close = onDismiss, confirmLabel = null) {
        if (diagnostics.isEmpty() && tokenIssues.isEmpty()) {
            Text("No workspace issues")
        }
        MaterialActionList("Source issues", rowCount = diagnostics.size) {
            diagnostics.forEach { issue ->
                val source = files.find { it.path == issue.file }
                Text("${issue.file} · ${issue.path} · ${issue.field}", fontWeight = FontWeight.Medium)
                Text(issue.message, color = MaterialTheme.colorScheme.error)
                TextButton(
                    onClick = { if (source != null) openSourceEditor(session, source) },
                    enabled = source != null,
                    modifier = Modifier
                        .materialListAction(
                            enabled = source != null,
                            onActivate = { if (source != null) openSourceEditor(session, source) },
                        )
                        .semantics { contentDescription = "Open source ${issue.file}: ${issue.message}" },
                ) {
                    Text("Open source")
                }
            }
        }
        MaterialActionList("Token issues", rowCount = tokenIssues.size) {
            tokenIssues.forEach { row ->
                val activate = {
                    session.route = WorkspaceRoute.Tokens
                    session.select(row.path)
                    session.showInspector()
                    onDismiss()
                }
                TextButton(
                    onClick = activate,
                    modifier = Modifier.materialListAction(onActivate = activate),
                ) {
                    Text("${row.path}: ${row.issue}")
                }
            }
        }
    }
}

/** Confirmation modal for disconnecting the linked local folder. */
@Composable
fun DisconnectFolderDialog(session: FoundrySession, onDismiss: () -> Unit) {
    Modal(
        title = "Disconnect folder?",
        close = onDismiss,
        confirmLabel = "Disconnect",
        enabled = !session.repo.busy,
        onConfirm = { session.sync.disconnectFolder() },
    ) {
        Text("Disconnect this folder? Source files and your local draft remain available.")
    }
}

private fun decodeSourceList(raw: String): List<Source> {
    if (raw.isBlank()) return emptyList()
    return runCatching {
        wireJson.decodeFromString(ListSerializer(Source.serializer()), raw)
    }.getOrDefault(emptyList())
}

private fun encodeSourceList(files: List<Source>) =
    wireJson.encodeToJsonElement(ListSerializer(Source.serializer()), files)

private fun normalizeTokenFilename(name: String): String = when {
    name == "tokens" -> "tokens.json"
    tokenFilenameRegex.matches(name) -> name
    else -> "$name.tokens.json"
}

private fun formatCharSize(chars: Int): String {
    if (chars < 1024) return "$chars bytes"
    val kb = (chars + 512) / 1024
    if (kb < 1024) return "$kb KB"
    val mbTenths = (chars * 10L) / (1024L * 1024L)
    return "${mbTenths / 10}.${mbTenths % 10} MB"
}
