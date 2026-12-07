package com.lindstruct.foundry.feature.tokens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.GroupList
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.designsystem.materialListAction
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.model.BulkOptionsResult
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.defaultValue
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.tokenTypes
import com.lindstruct.foundry.model.wireJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/** Dialog for creating a new token. */
@Composable
fun NewTokenDialog(session: FoundrySession, onDismiss: () -> Unit) {
    TokenDefinitionDialog(
        session = session,
        formKind = "token",
        title = "New token",
        isGroup = false,
        editingPath = null,
        onDismiss = onDismiss,
    )
}

/** Dialog for creating a new token group. */
@Composable
fun NewGroupDialog(session: FoundrySession, onDismiss: () -> Unit) {
    TokenDefinitionDialog(
        session = session,
        formKind = "group",
        title = "New group",
        isGroup = true,
        editingPath = null,
        onDismiss = onDismiss,
    )
}

/** Dialog for editing an existing token definition. */
@Composable
fun EditTokenDialog(session: FoundrySession, path: String, onDismiss: () -> Unit) {
    TokenDefinitionDialog(
        session = session,
        formKind = "edit:$path",
        title = "Edit token",
        isGroup = false,
        editingPath = path,
        onDismiss = onDismiss,
    )
}

@Composable
private fun TokenDefinitionDialog(
    session: FoundrySession,
    formKind: String,
    title: String,
    isGroup: Boolean,
    editingPath: String?,
    onDismiss: () -> Unit,
) {
    val project = session.repo.project
    val view = session.repo.view
    val fields = session.repo.form(formKind)
    fun value(key: String, default: String = "") = fields[key] ?: default
    fun set(key: String, text: String) = session.repo.setField(formKind, key, text)

    val invalid = remember(formKind) { mutableStateMapOf<String, Boolean>() }
    var originalValue by remember(editingPath) { mutableStateOf<JsonElement>(JsonNull) }
    var showGroupTree by remember(formKind) { mutableStateOf(false) }
    var showFilePicker by remember(formKind) { mutableStateOf(false) }
    var collapsedTree by remember(formKind) { mutableStateOf(emptySet<String>()) }

    LaunchedEffect(editingPath, view?.revision) {
        originalValue = if (editingPath == null) {
            JsonNull
        } else {
            session.selectedDetails?.takeIf { it.path == editingPath }?.value
                ?: session.inspectTokenDetails(editingPath)?.value
                ?: JsonNull
        }
    }

    val groupName = if (editingPath == null) {
        fields["group"] ?: project?.group.orEmpty()
    } else {
        ""
    }
    val entryName = if (editingPath == null) {
        fields["name"] ?: value("path").let { p ->
            when {
                p.isEmpty() -> ""
                groupName.isNotEmpty() && p.startsWith("$groupName.") -> p.removePrefix("$groupName.")
                else -> p
            }
        }
    } else {
        value("path")
    }
    val effectivePath = if (editingPath == null) {
        val g = groupName.trim()
        val n = entryName.trim()
        when {
            n.isEmpty() -> g
            g.isEmpty() -> n
            n.startsWith("$g.") -> n
            else -> "$g.$n"
        }
    } else {
        value("path").trim()
    }

    val allSourceFiles = remember(project?.history?.current?.files) {
        project?.history?.current?.files.orEmpty()
            .filter { !it.path.endsWith("foundry.project.json") }
            .map { it.path to it.path }
    }
    val groupChoices = remember(view?.groups, allSourceFiles, effectivePath, groupName) {
        val groups = view?.groups.orEmpty()
        fun filesFor(groupPath: String): List<Pair<String, String>> {
            val found = groups.find { it.path == groupPath } ?: return emptyList()
            return if (found.creationSources.isNotEmpty()) {
                found.creationSources.map { it.key to it.label }
            } else {
                found.files
                    .filter { path -> allSourceFiles.any { it.first == path } }
                    .map { it to it }
            }
        }
        var candidate = filesFor(groupName.trim())
        var probe = groupName.trim().ifEmpty { effectivePath.substringBeforeLast('.', "") }
        while (candidate.isEmpty() && probe.isNotEmpty()) {
            candidate = filesFor(probe)
            probe = probe.substringBeforeLast('.', "")
        }
        if (candidate.isEmpty()) candidate = filesFor("")
        candidate.ifEmpty { allSourceFiles }
    }
    val fileOptions = if (editingPath == null) groupChoices else session.creationChoices
    val chosenFile = value("file").takeIf { key -> fileOptions.any { it.first == key } }
        ?: fileOptions.firstOrNull()?.first.orEmpty()
    LaunchedEffect(editingPath, chosenFile) {
        if (editingPath == null && chosenFile.isNotEmpty() && fields["file"] != chosenFile) {
            session.repo.setField(formKind, "file", chosenFile, edited = false)
        }
    }

    val treeGroups = remember(view?.groups) {
        val paths = view?.groups.orEmpty().map { it.path }.filter { it.isNotEmpty() }.distinct().sorted()
        listOf("") + paths
    }

    Modal(
        title = title,
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy &&
            effectivePath.isNotBlank() &&
            chosenFile.isNotBlank() &&
            invalid.values.none { it },
        onConfirm = {
            session.repo.safe {
                require(effectivePath.isNotBlank()) { "Enter a token or group name." }
                val args = obj(
                    "path" to (editingPath ?: effectivePath).j(),
                    "to" to editingPath?.let { origin -> effectivePath.takeIf { it != origin }?.j() },
                    "file" to chosenFile.j(),
                    "type" to value("type", "number").j(),
                    "value" to value("value", "0").j(),
                    "description" to value("description").j(),
                    "create" to (editingPath == null).j(),
                    "node" to when {
                        isGroup -> obj()
                        value("mode") == "node" -> wireJson.parseToJsonElement(value("node", "{}"))
                        else -> null
                    },
                )
                session.reviews.prepare("edit", args)
            }
        },
    ) {
        if (editingPath == null) {
            Field(
                label = if (isGroup) "Group name" else "Token name",
                value = entryName,
                change = { set("name", it) },
                modifier = Modifier.fillMaxWidth().testTag("form-name"),
            )
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = if (isGroup) "Parent group" else "Group",
                        style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier.weight(1f),
                    )
                    ActionButton(if (showGroupTree) "Hide tree" else "Choose group") {
                        showGroupTree = !showGroupTree
                    }
                }
                Field(
                    label = if (isGroup) "Parent group (blank for root)" else "Group (blank for root)",
                    value = groupName,
                    change = { set("group", it) },
                    modifier = Modifier.fillMaxWidth().testTag("form-group"),
                )
                if (showGroupTree) {
                    GroupList(
                        label = "Token groups",
                        groups = treeGroups,
                        selected = groupName.trim(),
                        collapsed = collapsedTree,
                        toggle = { path ->
                            collapsedTree = if (path in collapsedTree) collapsedTree - path else collapsedTree + path
                        },
                        select = { chosen ->
                            set("group", chosen)
                            showGroupTree = false
                        },
                        rootLabel = "Root (top level)",
                        tagPrefix = "form-group-item",
                        modifier = Modifier.fillMaxWidth().heightIn(max = 180.dp).testTag("form-group-tree"),
                    )
                }
            }
            if (fileOptions.size > 1 || showFilePicker) {
                SelectField(
                    label = "Source file",
                    value = chosenFile,
                    options = fileOptions,
                    change = { set("file", it) },
                )
            } else if (chosenFile.isNotEmpty()) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "Saved in $chosenFile",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = { showFilePicker = true }) {
                        Text("Change")
                    }
                }
            }
        } else {
            Field(
                label = if (isGroup) "Group path" else "Token path",
                value = value("path"),
                change = { set("path", it) },
                modifier = Modifier.fillMaxWidth().testTag("form-path"),
            )
            SelectField(
                label = "Source file",
                value = chosenFile,
                options = fileOptions,
                change = { set("file", it) },
            )
        }
        if (!isGroup) {
            SelectField(
                label = "Token type",
                value = value("type", "number"),
                options = tokenTypes.map { it to it },
                change = { type ->
                    set("type", type)
                    if (editingPath == null) set("value", defaultValue(type))
                },
                outlined = true,
            )
            if (value("mode") == "node") {
                Field(
                    label = "Token definition JSON",
                    value = value("node", "{}"),
                    change = { set("node", it) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 160.dp, max = 420.dp)
                        .testTag("form-node"),
                    singleLine = false,
                )
            } else {
                ValueEditor(
                    session = session,
                    owner = formKind,
                    type = value("type", "number"),
                    text = value("value", "0"),
                    original = originalValue,
                    write = { set("value", it) },
                    invalid = invalid,
                )
                Field(
                    label = "Description",
                    value = value("description"),
                    change = { set("description", it) },
                    modifier = Modifier.fillMaxWidth().testTag("form-description"),
                )
            }
        }
        Text(
            text = "Edits are applied after reviewing their source diff and reference impact.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** Dialog for editing project, group, or token metadata fields (`$description`, `$type`, `$extends`, `$deprecated`). */
@Composable
fun MetadataFieldsDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val kind = "metadata"
    val fields = session.repo.form(kind)
    val file = fields["file"].orEmpty()
    val path = fields["path"].orEmpty()
    val project = session.repo.project ?: return
    val view = session.repo.view

    fun value(key: String, default: String = "") = fields[key] ?: default
    fun set(key: String, text: String) = session.repo.setField(kind, key, text)

    var node by remember(file, path) { mutableStateOf(JsonObject(emptyMap())) }
    LaunchedEffect(project.history.current, file, path) {
        node = runCatching {
            session.engine.call(
                operation = "metadataNode",
                snapshot = project.history.current,
                args = obj("file" to file.j(), "path" to path.j()),
            ).jsonObject
        }.getOrDefault(JsonObject(emptyMap()))
    }

    val isToken = remember(view?.revision, path) {
        view?.rows?.any { it.path == path } == true
    }
    val deprecated = node["\$deprecated"]
    val initialDeprecated = when {
        deprecated == JsonPrimitive(true) -> "true"
        deprecated == JsonPrimitive(false) -> "false"
        deprecated is JsonPrimitive && deprecated.isString -> "reason"
        else -> ""
    }

    val title = when {
        isToken -> "Token metadata"
        path.isBlank() -> "Project metadata"
        else -> "Group metadata"
    }

    Modal(
        title = title,
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy,
        onConfirm = {
            session.repo.safe {
                val baseVal = value("base", node.string("\$extends", node.string("\$ref")))
                val depVal = when (value("deprecated", initialDeprecated)) {
                    "true" -> JsonPrimitive(true)
                    "false" -> JsonPrimitive(false)
                    "reason" -> value("reason", deprecated?.text().orEmpty()).j()
                    else -> JsonNull
                }
                val extText = value("extensions", node["\$extensions"]?.toString().orEmpty())
                val data = obj(
                    "\$description" to (
                        value("description", node.string("\$description"))
                            .takeIf { it.isNotEmpty() }?.j() ?: JsonNull
                        ),
                    "\$type" to (
                        value("type", node.string("\$type"))
                            .takeIf { it.isNotEmpty() }?.j() ?: JsonNull
                        ),
                    "\$extends" to (baseVal.takeIf { it.startsWith("{") }?.j() ?: JsonNull),
                    "\$ref" to (baseVal.takeIf { it.isNotBlank() && !it.startsWith("{") }?.j() ?: JsonNull),
                    "\$deprecated" to depVal,
                    "\$extensions" to (
                        extText.takeIf { it.isNotBlank() }
                            ?.let { wireJson.parseToJsonElement(it) } ?: JsonNull
                        ),
                )
                val filteredFields = if (isToken) {
                    JsonObject(data.filterKeys { it in setOf("\$deprecated", "\$extensions") })
                } else {
                    data
                }
                session.reviews.prepare(
                    operation = "metadataFields",
                    args = obj("file" to file.j(), "path" to path.j(), "fields" to filteredFields),
                )
            }
        },
    ) {
        Text(path.ifBlank { "All tokens" }, style = MaterialTheme.typography.titleMedium)
        if (!isToken) {
            val sources = view?.groups?.find { it.path == path }?.files.orEmpty()
            if (sources.size > 1) {
                SelectField("Source file", file, sources.map { it to it }, { set("file", it) })
            }
            Field(
                label = "Description",
                value = value("description", node.string("\$description")),
                change = { set("description", it) },
                modifier = Modifier.fillMaxWidth().testTag("inspector-description"),
            )
            SelectField(
                label = "Type",
                value = value("type", node.string("\$type")),
                options = listOf("" to "Inherit type") + tokenTypes.map { it to it },
                change = { set("type", it) },
            )
            Field(
                label = "Extends group",
                value = value("base", node.string("\$extends", node.string("\$ref"))),
                change = { set("base", it) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        SelectField(
            label = "Deprecation",
            value = value("deprecated", initialDeprecated),
            options = listOf(
                "" to "Not specified",
                "false" to "Not deprecated",
                "true" to "Deprecated",
                "reason" to "Deprecated with reason",
            ),
            change = { set("deprecated", it) },
        )
        if (value("deprecated") == "reason" || deprecated is JsonPrimitive && deprecated.isString) {
            Field(
                label = "Deprecation reason",
                value = value("reason", deprecated?.text().orEmpty()),
                change = { set("reason", it) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        Field(
            label = "Extensions JSON",
            value = value("extensions", node["\$extensions"]?.toString().orEmpty()),
            change = { set("extensions", it) },
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 160.dp, max = 420.dp)
                .testTag("metadata-extensions"),
            singleLine = false,
        )
    }
}

/** Dialog for bulk-renaming or bulk-editing value, type, or description across selected tokens. */
@Composable
fun BulkValueDialog(session: FoundrySession, kind: String, onDismiss: () -> Unit) {
    val formKind = if (kind.isEmpty()) "bulk" else "bulk:$kind"
    val fields = session.repo.form(formKind)
    val action = fields["field"] ?: kind.ifEmpty { "value" }
    val project = session.repo.project ?: return
    fun value(key: String, default: String = "") = fields[key] ?: default
    fun set(key: String, text: String) = session.repo.setField(formKind, key, text)

    if (action == "rename") {
        val renameMode = value("renameMode", "replace")
        Modal(
            title = "Rename",
            close = onDismiss,
            confirmLabel = "Review changes",
            enabled = !session.repo.busy,
            onConfirm = {
                session.repo.safe {
                    session.reviews.prepare(
                        operation = "bulkRename",
                        args = obj(
                            "paths" to session.selection.j(),
                            "mode" to renameMode.j(),
                            "find" to value("find").j(),
                            "name" to value("name").j(),
                            "regex" to (value("regex") == "true").j(),
                        ),
                    )
                }
            },
        ) {
            Text("${session.selection.size} selected tokens", style = MaterialTheme.typography.bodyMedium)
            SelectField(
                label = "Rename method",
                value = renameMode,
                options = listOf(
                    "replace" to "Find and replace",
                    "prefix" to "Add prefix",
                    "suffix" to "Add suffix",
                ),
                change = { set("renameMode", it) },
            )
            if (renameMode == "replace") {
                Field(
                    label = "Find in token name",
                    value = value("find"),
                    change = { set("find", it) },
                    modifier = Modifier.fillMaxWidth().testTag("form-find"),
                )
            }
            val targetLabel = when (renameMode) {
                "replace" -> "Replace with"
                "prefix" -> "Prefix"
                else -> "Suffix"
            }
            Field(
                label = targetLabel,
                value = value("name"),
                change = { set("name", it) },
                modifier = Modifier.fillMaxWidth().testTag("form-name"),
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(value("regex") == "true", { set("regex", it.toString()) })
                Text("Use regular expression")
            }
        }
        return
    }

    val invalid = remember(formKind) { mutableStateMapOf<String, Boolean>() }
    var info by remember(formKind) { mutableStateOf(BulkOptionsResult()) }
    LaunchedEffect(
        project.history.current,
        session.selection,
        action,
        fields["pointer"],
        fields["type"],
        project.resolver,
        project.contexts,
        project.editingSet,
    ) {
        info = runCatching {
            session.engine.bulkOptions(
                snapshot = project.history.current,
                paths = session.selection,
                action = action,
                pointer = fields["pointer"].orEmpty(),
                type = fields["type"].orEmpty(),
                resolver = project.resolver,
                contexts = project.contexts,
                layer = project.editingSet,
            )
        }.getOrDefault(BulkOptionsResult())
    }

    val options = info.options
    val type = info.type
    val initial = info.initial
    val input = fields["value"] ?: if (initial is JsonPrimitive && initial.isString) {
        initial.content
    } else {
        initial.toString()
    }
    val replacement = action == "type" && info.incompatible.isNotEmpty()
    val dialogTitle = when (action) {
        "description" -> "Change description"
        "type" -> "Change type"
        else -> "Change value"
    }

    Modal(
        title = dialogTitle,
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy &&
            invalid.values.none { it } &&
            (action != "type" || !fields["type"].isNullOrBlank()),
        onConfirm = {
            session.repo.safe {
                val parsed = if (action == "value" || replacement) {
                    session.engine.call(
                        operation = "inputValue",
                        args = obj("text" to input.j(), "type" to type.j(), "original" to initial),
                    )
                } else {
                    JsonNull
                }
                val editValue = when (action) {
                    "description" -> fields["description"].orEmpty().j()
                    "type" -> fields["type"].orEmpty().j()
                    else -> parsed
                }
                session.reviews.prepare(
                    operation = "bulk",
                    args = obj(
                        "paths" to session.selection.j(),
                        "edit" to obj(
                            "kind" to action.j(),
                            "value" to editValue,
                            "pointer" to fields["pointer"]?.takeIf { it.isNotBlank() }?.j(),
                            "replaceLinks" to (fields["replaceLinks"] == "true").j(),
                            "referenceFile" to info.file.j(),
                            "replacement" to parsed.takeIf { replacement },
                        ),
                    ),
                )
            }
        },
    ) {
        Text("${session.selection.size} selected tokens", style = MaterialTheme.typography.bodyMedium)
        if (action == "type") {
            val selectedSet = session.selection.toSet()
            val types = session.repo.view?.rows.orEmpty()
                .filter { it.path in selectedSet }
                .groupingBy { it.type.ifBlank { "Automatic" } }
                .eachCount()
            val summaryText = if (types.size == 1) {
                "Current type: ${types.keys.single()}"
            } else {
                "Current types: " + types.entries.joinToString { "${it.key} (${it.value})" }
            }
            Text(summaryText, Modifier.testTag("current-token-types"), style = MaterialTheme.typography.bodyMedium)
        }
        if (action == "description") {
            Field(
                label = "Description",
                value = fields["description"].orEmpty(),
                change = { set("description", it) },
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 160.dp, max = 420.dp)
                    .testTag("form-description"),
                singleLine = false,
            )
        } else {
            if (action == "type" || type.isBlank()) {
                SelectField(
                    label = if (action == "type") "New type" else "Token type",
                    value = fields["type"].orEmpty(),
                    options = tokenTypes.map { it to it },
                    change = {
                        set("type", it)
                        set("value", defaultValue(it))
                    },
                    outlined = true,
                )
            }
            if (action == "value" && options.isNotEmpty()) {
                SelectField(
                    label = "Field",
                    value = fields["pointer"].orEmpty(),
                    options = listOf("" to "Whole value") + options.map { it.pointer to it.label },
                    change = { pointer ->
                        set("pointer", pointer)
                        val fieldType = options.find { it.pointer == pointer }?.type
                            ?: session.selected?.type.orEmpty()
                        set("type", fieldType)
                        set("value", defaultValue(fieldType))
                    },
                )
            }
            if (action == "value" || replacement) {
                if (replacement) {
                    Text(
                        "${info.incompatible.size} tokens need a replacement value.",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                ValueEditor(
                    session = session,
                    owner = formKind,
                    type = type,
                    text = input,
                    original = initial,
                    write = { set("value", it) },
                    invalid = invalid,
                )
            }
            if (action == "value" && fields["pointer"].orEmpty().isNotEmpty()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(fields["replaceLinks"] == "true", { set("replaceLinks", it.toString()) })
                    Text("Replace linked values")
                }
            }
        }
    }
}

/** Dialog for moving, duplicating, or renaming tokens or groups. */
@Composable
fun MoveSelectionDialog(session: FoundrySession, operation: String, onDismiss: () -> Unit) {
    val fields = session.repo.form(operation)
    val project = session.repo.project ?: return
    val view = session.repo.view ?: return
    fun value(key: String, default: String = "") = fields[key] ?: default
    fun set(key: String, text: String) = session.repo.setField(operation, key, text)

    val isGroupMove = operation == "groupMove"
    val groupOperation = value("operation", "move")
    val paths = if (isGroupMove) {
        listOf(value("path")).filter(String::isNotEmpty)
    } else {
        session.selection.ifEmpty { listOfNotNull(project.group.takeIf(String::isNotEmpty)) }
    }
    val noun = if (paths.size == 1) "token" else "tokens"
    val title = when {
        isGroupMove -> "${groupOperation.replaceFirstChar { it.uppercase() }} group"
        operation == "duplicate" -> "Duplicate $noun"
        else -> "Move $noun"
    }
    val destination = fields["destination"] ?: project.group
    var collapsed by remember(operation) { mutableStateOf(emptySet<String>()) }
    val unchanged = if (isGroupMove) {
        value("to") == value("path")
    } else {
        paths.isEmpty() || paths.all { path ->
            val target = listOf(destination, path.substringAfterLast('.'))
                .filter(String::isNotEmpty)
                .joinToString(".")
            target == path
        }
    }

    Modal(
        title = title,
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy && !unchanged,
        onConfirm = {
            session.repo.safe {
                if (isGroupMove) {
                    val moves = JsonArray(
                        listOf(
                            obj(
                                "path" to value("path").j(),
                                "to" to value("to").j(),
                                "file" to value("file").j(),
                            ),
                        ),
                    )
                    session.reviews.prepare(groupOperation, obj("moves" to moves))
                } else {
                    require(paths.isNotEmpty()) { "Select tokens or a group first." }
                    val rowsByPath = view.rows.associateBy { it.path }
                    val moves = JsonArray(
                        paths.map { path ->
                            val target = listOf(destination.trimEnd('.'), path.substringAfterLast('.'))
                                .filter(String::isNotEmpty)
                                .joinToString(".")
                            val rowFile = rowsByPath[path]?.file.orEmpty().ifEmpty { value("file") }
                            obj("path" to path.j(), "to" to target.j(), "file" to rowFile.j())
                        },
                    )
                    session.reviews.prepare(operation, obj("moves" to moves))
                }
            }
        },
    ) {
        if (isGroupMove) {
            Text(value("path"))
            Field(
                label = "Destination path",
                value = value("to"),
                change = { set("to", it) },
                modifier = Modifier.fillMaxWidth().testTag("form-to"),
            )
            Field(
                label = "Destination file",
                value = value("file"),
                change = { set("file", it) },
                modifier = Modifier.fillMaxWidth().testTag("form-file"),
            )
        } else {
            Text(paths.joinToString(", "))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Destination: ", style = MaterialTheme.typography.labelLarge)
                Text(
                    destination.ifEmpty { "All tokens" },
                    modifier = Modifier.testTag("move-destination"),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            GroupList(
                label = "Destination group",
                groups = view.groups.map { it.path },
                selected = destination,
                collapsed = collapsed,
                toggle = { path ->
                    collapsed = if (path in collapsed) collapsed - path else collapsed + path
                },
                select = { set("destination", it) },
                modifier = Modifier.fillMaxWidth().heightIn(max = 260.dp),
                tagPrefix = "move-group",
            )
        }
    }
}

/** Confirmation dialog for deleting selected tokens or the active group. */
@Composable
fun DeleteSelectionDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val paths = session.selection.ifEmpty {
        listOfNotNull(session.repo.project?.group?.takeIf(String::isNotEmpty))
    }
    Modal(
        title = "Delete selection",
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy,
        onConfirm = {
            session.repo.safe {
                session.reviews.prepare("delete", obj("paths" to paths.j()))
            }
        },
    ) {
        Text("Delete ${paths.size} selected entries?")
        Text(paths.joinToString("\n"))
        Text("References and downstream changes will be checked before applying.")
    }
}

/** Dialog for pasting copied/cut tokens into a target group and file. */
@Composable
fun PasteTokensDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("paste")
    fun value(key: String, default: String = "") = fields[key] ?: default
    fun set(key: String, text: String) = session.repo.setField("paste", key, text)

    val textValue = value("text")
    var entryPaths by remember { mutableStateOf<List<String>>(emptyList()) }
    LaunchedEffect(textValue) {
        entryPaths = runCatching {
            session.engine.call("clipboard", args = obj("text" to textValue.j()))
                .jsonArray
                .map { it.jsonObject.string("path") }
        }.getOrDefault(emptyList())
    }

    Modal(
        title = "Paste tokens",
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy,
        onConfirm = {
            session.repo.safe {
                val destinations = fields
                    .filterKeys { it.startsWith("destination:") }
                    .mapKeys { it.key.removePrefix("destination:") }
                session.preparePaste(value("group"), value("file"), textValue, destinations)
            }
        },
    ) {
        Field(
            label = "Destination group",
            value = value("group"),
            change = { set("group", it) },
            modifier = Modifier.fillMaxWidth().testTag("form-group"),
        )
        Field(
            label = "Destination file",
            value = value("file"),
            change = { set("file", it) },
            modifier = Modifier.fillMaxWidth().testTag("form-file"),
        )
        entryPaths.forEach { path ->
            val defaultDest = listOf(value("group"), path.substringAfterLast('.'))
                .filter(String::isNotEmpty)
                .joinToString(".")
            Field(
                label = "Destination for $path",
                value = value("destination:$path", defaultDest),
                change = { set("destination:$path", it) },
                modifier = Modifier.fillMaxWidth().testTag("form-destination:$path"),
            )
        }
        Field(
            label = "Copied tokens",
            value = textValue,
            change = { set("text", it) },
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 160.dp, max = 420.dp)
                .testTag("form-text"),
            singleLine = false,
        )
    }
}

/** Keyboard-accessible context menu dialog for token row actions. */
@Composable
fun TokenContextMenuDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val actions = listOf(
        "Edit token" to {
            session.showInspector()
            onDismiss()
        },
        "Copy" to {
            session.copy()
            onDismiss()
        },
        "Cut" to {
            session.copy(cut = true)
            onDismiss()
        },
        "Paste" to {
            session.paste()
        },
        "Move…" to {
            openMoveSelectionDialog(session, "move")
        },
        "Duplicate…" to {
            openMoveSelectionDialog(session, "duplicate")
        },
        "Delete…" to {
            session.showDialog(DialogState.DeleteSelection)
        },
    )
    Modal(title = "Token actions", close = onDismiss, confirmLabel = null) {
        MaterialActionList("Token actions", rowCount = actions.size) {
            actions.forEach { (label, action) ->
                TextButton(
                    onClick = action,
                    modifier = Modifier.fillMaxWidth().materialListAction(onActivate = action),
                ) {
                    Text(label)
                }
            }
        }
    }
}
