package com.lindstruct.foundry.feature.tokens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.designsystem.materialListAction
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.runtime.colorSpaces
import com.lindstruct.foundry.model.BulkOptionsResult
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.MoveTargetGroup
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
import kotlin.math.pow
import kotlin.math.round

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
    val parentGroupType = remember(view?.groups, groupName) {
        var probe = groupName.trim()
        var found = ""
        while (true) {
            val gType = view?.groups?.find { it.path == probe }?.type.orEmpty()
            if (gType.isNotEmpty()) {
                found = gType
                break
            }
            if (probe.isEmpty()) break
            probe = probe.substringBeforeLast('.', "")
        }
        found
    }
    LaunchedEffect(editingPath, parentGroupType) {
        if (editingPath == null && !isGroup && !fields.containsKey("type") && parentGroupType.isNotEmpty()) {
            session.repo.setField(formKind, "type", "", edited = false)
            session.repo.setField(formKind, "value", defaultValue(parentGroupType), edited = false)
        }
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
                val groupNode = if (isGroup) {
                    val map = linkedMapOf<String, JsonElement>()
                    val gType = value("groupType").trim()
                    if (gType.isNotEmpty()) map["\$type"] = JsonPrimitive(gType)
                    val gDesc = value("groupDescription").trim()
                    if (gDesc.isNotEmpty()) map["\$description"] = JsonPrimitive(gDesc)
                    val gExtends = value("groupExtends").trim()
                    if (gExtends.isNotEmpty()) map["\$extends"] = JsonPrimitive(gExtends)
                    JsonObject(map)
                } else {
                    null
                }
                val args = obj(
                    "path" to (editingPath ?: effectivePath).j(),
                    "to" to editingPath?.let { origin -> effectivePath.takeIf { it != origin }?.j() },
                    "file" to chosenFile.j(),
                    "type" to value("type", if (parentGroupType.isNotEmpty()) "" else "number").j(),
                    "value" to value("value", defaultValue(parentGroupType.ifEmpty { "number" })).j(),
                    "description" to value("description").j(),
                    "create" to (editingPath == null).j(),
                    "node" to when {
                        isGroup -> groupNode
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
        if (isGroup) {
            SelectField(
                label = "Default type (optional)",
                value = value("groupType"),
                options = listOf("" to "None") + tokenTypes.map { it to it },
                change = { set("groupType", it) },
            )
            Field(
                label = "Description (optional)",
                value = value("groupDescription"),
                change = { set("groupDescription", it) },
                modifier = Modifier.fillMaxWidth(),
            )
            Field(
                label = "Extends group (optional)",
                value = value("groupExtends"),
                change = { set("groupExtends", it) },
                modifier = Modifier.fillMaxWidth(),
            )
        } else {
            val defaultTypeSelection = if (editingPath == null && parentGroupType.isNotEmpty()) "" else "number"
            val selectedType = fields["type"] ?: defaultTypeSelection
            val typeOptions = buildList {
                if (editingPath == null && parentGroupType.isNotEmpty()) {
                    add("" to "Inherit from group ($parentGroupType)")
                } else if (editingPath != null) {
                    add("" to "From group or linked token")
                }
                addAll(tokenTypes.map { it to it })
            }
            val effectiveEditorType = selectedType.ifEmpty { parentGroupType }.ifEmpty { "number" }
            SelectField(
                label = "Token type",
                value = selectedType,
                options = typeOptions,
                change = { type ->
                    set("type", type)
                    val target = type.ifEmpty { parentGroupType }.ifEmpty { "number" }
                    if (editingPath == null) set("value", defaultValue(target))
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
                    type = effectiveEditorType,
                    text = value("value", defaultValue(effectiveEditorType)),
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

    val baseRaw = node["\$extends"] ?: node["\$ref"]
    val initialBase = when (baseRaw) {
        is JsonObject -> baseRaw.toString()
        is JsonPrimitive -> if (baseRaw.isString) baseRaw.content else ""
        else -> ""
    }
    val deprecatedChoice = value("deprecated", initialDeprecated)

    Modal(
        title = title,
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy,
        onConfirm = {
            session.repo.safe {
                val baseVal = value("base", initialBase).trim()
                val depVal = when (deprecatedChoice) {
                    "true" -> JsonPrimitive(true)
                    "false" -> JsonPrimitive(false)
                    "reason" -> value("reason", deprecated?.text().orEmpty()).j()
                    else -> JsonNull
                }
                val extText = value("extensions", node["\$extensions"]?.toString().orEmpty())
                val extendsField: JsonElement = when {
                    baseVal.isEmpty() -> JsonNull
                    baseVal.startsWith("{") -> wireJson.parseToJsonElement(baseVal)
                    else -> baseVal.j()
                }
                val data = obj(
                    "\$description" to (
                        value("description", node.string("\$description"))
                            .takeIf { it.isNotEmpty() }?.j() ?: JsonNull
                        ),
                    "\$type" to (
                        value("type", node.string("\$type"))
                            .takeIf { it.isNotEmpty() }?.j() ?: JsonNull
                        ),
                    "\$extends" to extendsField,
                    "\$ref" to JsonNull,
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
                value = value("base", initialBase),
                change = { set("base", it) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        SelectField(
            label = "Deprecation",
            value = deprecatedChoice,
            options = listOf(
                "" to "Not specified",
                "false" to "Not deprecated",
                "true" to "Deprecated",
                "reason" to "Deprecated with reason",
            ),
            change = { set("deprecated", it) },
        )
        if (deprecatedChoice == "reason") {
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

/** Dialog for bulk-renaming, transforming, or bulk-editing value, type, or description across selected tokens. */
@Composable
fun BulkValueDialog(session: FoundrySession, kind: String, onDismiss: () -> Unit) {
    val formKind = if (kind.isEmpty()) "bulk" else "bulk:$kind"
    val fields = session.repo.form(formKind)
    val action = fields["field"] ?: kind.ifEmpty { "value" }
    val project = session.repo.project ?: return
    val view = session.repo.view
    fun value(key: String, default: String = "") = fields[key] ?: default
    fun set(key: String, text: String) = session.repo.setField(formKind, key, text)
    fun tokenCountText(count: Int) = if (count == 1) "1 selected token" else "$count selected tokens"

    if (action == "rename") {
        val renameMode = value("renameMode", "replace")
        val caseStyle = value("caseStyle", "kebab")
        val findVal = value("find")
        val nameVal = value("name")
        val useRegex = renameMode == "replace" && value("regex") == "true"
        val previewRegex = remember(findVal, useRegex) {
            if (useRegex && findVal.isNotEmpty()) runCatching { Regex(findVal) }.getOrNull() else null
        }
        val regexValid = !useRegex || findVal.isEmpty() || previewRegex != null
        val previewChanges = remember(session.selection, renameMode, caseStyle, findVal, nameVal, previewRegex) {
            session.selection.mapNotNull { path ->
                val leaf = path.substringAfterLast('.')
                val nextLeaf = when (renameMode) {
                    "prefix" -> nameVal + leaf
                    "suffix" -> leaf + nameVal
                    "case" -> previewCaseTransform(leaf, caseStyle)
                    else -> when {
                        previewRegex != null -> previewRegex.replace(leaf, nameVal)
                        findVal.isNotEmpty() -> leaf.replace(findVal, nameVal)
                        else -> leaf
                    }
                }
                if (nextLeaf == leaf) {
                    null
                } else {
                    val prefix = if ('.' in path) path.substringBeforeLast('.') + "." else ""
                    path to (prefix + nextLeaf)
                }
            }
        }
        Modal(
            title = "Rename",
            close = onDismiss,
            confirmLabel = "Review changes",
            enabled = !session.repo.busy && regexValid && previewChanges.isNotEmpty(),
            onConfirm = {
                session.repo.safe {
                    session.reviews.prepare(
                        operation = "bulkRename",
                        args = obj(
                            "paths" to session.selection.j(),
                            "mode" to renameMode.j(),
                            "find" to findVal.j(),
                            "name" to nameVal.j(),
                            "caseStyle" to caseStyle.j(),
                            "regex" to useRegex.j(),
                        ),
                    )
                }
            },
        ) {
            Text(tokenCountText(session.selection.size), style = MaterialTheme.typography.bodyMedium)
            SelectField(
                label = "Rename method",
                value = renameMode,
                options = listOf(
                    "replace" to "Find and replace",
                    "prefix" to "Add prefix",
                    "suffix" to "Add suffix",
                    "case" to "Convert case",
                ),
                change = { set("renameMode", it) },
            )
            if (renameMode == "case") {
                SelectField(
                    label = "Case style",
                    value = caseStyle,
                    options = listOf(
                        "kebab" to "kebab-case",
                        "camel" to "camelCase",
                        "snake" to "snake_case",
                        "pascal" to "PascalCase",
                        "lower" to "lowercase",
                        "upper" to "UPPERCASE",
                    ),
                    change = { set("caseStyle", it) },
                )
            } else {
                if (renameMode == "replace") {
                    Field(
                        label = "Find in token name",
                        value = findVal,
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
                    value = nameVal,
                    change = { set("name", it) },
                    modifier = Modifier.fillMaxWidth().testTag("form-name"),
                )
                if (renameMode == "replace") {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(value("regex") == "true", { set("regex", it.toString()) })
                        Text("Use regular expression")
                    }
                    if (!regexValid) {
                        Text(
                            "Enter a valid regular expression.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }
            }
            PreviewRenameList(previewChanges)
        }
        return
    }

    val transformActions = setOf("transform", "unit", "math", "color", "unlink", "retarget", "metadata")
    if (action in transformActions) {
        val defaultTransform = if (action == "transform") "unit" else action
        val transformMode = value("transformMode", defaultTransform)
        val rowsByPath = remember(view?.rows) { view?.rows.orEmpty().associateBy { it.path } }

        val unitTarget = value("targetUnit", "rem")
        val unitConvertVal = value("convertValue", "true") == "true"
        val unitRootPx = value("rootPx", "16").toDoubleOrNull()?.takeIf { it > 0.0 } ?: 16.0
        val unitDecimals = value("decimals", "3").toIntOrNull()?.coerceIn(0, 8) ?: 3
        val mathOp = value("mathOp", "multiply")
        val mathOperand = value("mathOperand", "1.25").toDoubleOrNull()
        val mathMin = value("mathMin").toDoubleOrNull()
        val mathMax = value("mathMax").toDoubleOrNull()
        val colorAction = value("colorMode", "convertSpace")
        val targetSpace = value("targetSpace", "oklch")
        val colorAlphaMode = value("alphaMode", "keep")
        val colorAlphaVal = value("alpha", "1").toDoubleOrNull()?.takeIf { it in 0.0..1.0 }
        val retargetFind = value("retargetFind")
        val retargetRegexValid = value("retargetRegex") != "true" || retargetFind.isEmpty() ||
            runCatching { Regex(retargetFind) }.isSuccess

        val canConfirm = !session.repo.busy && when (transformMode) {
            "unit" -> unitTarget.isNotBlank() && (
                !unitConvertVal ||
                    unitTarget !in listOf("px", "rem") ||
                    value("rootPx", "16").toDoubleOrNull()?.let { it > 0.0 } == true
                )
            "math" -> if (mathOp == "clamp") {
                (mathMin != null || mathMax != null) && (mathMin == null || mathMax == null || mathMin <= mathMax)
            } else {
                mathOperand != null && (mathOp != "divide" || mathOperand != 0.0)
            }
            "color" -> colorAlphaMode != "set" && colorAlphaMode != "multiply" || colorAlphaVal != null
            "retarget" -> retargetFind.isNotEmpty() && retargetRegexValid
            "metadata" -> {
                val extMode = value("extensionMode", "keep")
                val extNs = value("extensionNamespace").trim()
                val extJsonValid = extMode !in listOf("set", "merge") ||
                    runCatching { wireJson.parseToJsonElement(value("extensionValue", "{}")) }.isSuccess
                val depOk = value("deprecatedMode", "keep") != "keep" || (extMode != "keep" && extNs.isNotEmpty())
                depOk && extJsonValid
            }
            else -> true
        }

        Modal(
            title = "Transform selection",
            close = onDismiss,
            confirmLabel = "Review changes",
            enabled = canConfirm,
            onConfirm = {
                session.repo.safe {
                    val editPayload = when (transformMode) {
                        "unit" -> obj(
                            "kind" to "convertUnit".j(),
                            "targetUnit" to unitTarget.j(),
                            "convertValue" to unitConvertVal.j(),
                            "rootPx" to JsonPrimitive(unitRootPx),
                            "decimals" to unitDecimals.j(),
                            "includeNested" to (value("includeNested", "true") == "true").j(),
                            "replaceLinks" to (value("replaceLinks") == "true").j(),
                        )
                        "math" -> obj(
                            "kind" to "math".j(),
                            "op" to mathOp.j(),
                            "operand" to JsonPrimitive(mathOperand ?: 1.0),
                            "min" to mathMin?.takeIf { mathOp == "clamp" }?.let(::JsonPrimitive),
                            "max" to mathMax?.takeIf { mathOp == "clamp" }?.let(::JsonPrimitive),
                            "decimals" to unitDecimals.j(),
                            "includeNested" to (value("includeNested") == "true").j(),
                            "replaceLinks" to (value("replaceLinks") == "true").j(),
                        )
                        "color" -> obj(
                            "kind" to "color".j(),
                            "mode" to colorAction.j(),
                            "targetSpace" to targetSpace.takeIf { colorAction == "convertSpace" }?.j(),
                            "lightnessDelta" to JsonPrimitive(value("lightnessDelta", "0").toDoubleOrNull() ?: 0.0),
                            "chromaScale" to JsonPrimitive(value("chromaScale", "1").toDoubleOrNull() ?: 1.0),
                            "hueDelta" to JsonPrimitive(value("hueDelta", "0").toDoubleOrNull() ?: 0.0),
                            "alphaMode" to colorAlphaMode.j(),
                            "alpha" to colorAlphaVal?.let(::JsonPrimitive),
                            "hexMode" to value("hexMode", "keep").j(),
                            "includeNested" to (value("includeNested", "true") == "true").j(),
                            "replaceLinks" to (value("replaceLinks") == "true").j(),
                        )
                        "unlink" -> obj(
                            "kind" to "unlinkAliases".j(),
                            "includeSubfields" to (value("includeSubfields", "true") == "true").j(),
                        )
                        "retarget" -> obj(
                            "kind" to "retargetAliases".j(),
                            "find" to retargetFind.j(),
                            "replace" to value("retargetReplace").j(),
                            "regex" to (value("retargetRegex") == "true").j(),
                        )
                        else -> obj(
                            "kind" to "metadata".j(),
                            "deprecatedMode" to value("deprecatedMode", "keep").j(),
                            "deprecatedReason" to value("deprecatedReason").j(),
                            "extensionNamespace" to value("extensionNamespace").trim().j(),
                            "extensionMode" to value("extensionMode", "keep").j(),
                            "extensionValue" to value("extensionValue", "{}").takeIf {
                                value("extensionMode", "keep") in listOf("set", "merge")
                            }?.let { wireJson.parseToJsonElement(it) },
                        )
                    }
                    session.reviews.prepare(
                        operation = "bulk",
                        args = obj("paths" to session.selection.j(), "edit" to editPayload),
                    )
                }
            },
        ) {
            Text(tokenCountText(session.selection.size), style = MaterialTheme.typography.bodyMedium)
            SelectField(
                label = "Transform action",
                value = transformMode,
                options = listOf(
                    "unit" to "Convert units (px / rem / dp / ms / s)",
                    "math" to "Math / scale numbers & dimensions",
                    "color" to "Color space, lightness, alpha & hex",
                    "unlink" to "Unlink aliases to resolved values",
                    "retarget" to "Retarget alias paths",
                    "metadata" to "Deprecate or edit \$extensions",
                ),
                change = { set("transformMode", it) },
                outlined = true,
            )
            when (transformMode) {
                "unit" -> {
                    SelectField(
                        label = "Target unit",
                        value = unitTarget,
                        options = listOf(
                            "px" to "px (pixels)",
                            "rem" to "rem (root em)",
                            "dp" to "dp (Android)",
                            "sp" to "sp (Android text)",
                            "ms" to "ms (milliseconds)",
                            "s" to "s (seconds)",
                        ),
                        change = { set("targetUnit", it) },
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(unitConvertVal, { set("convertValue", it.toString()) })
                        Text("Convert numeric values cleanly")
                    }
                    if (unitConvertVal && unitTarget in listOf("px", "rem")) {
                        Field(
                            label = "Root font size (px)",
                            value = value("rootPx", "16"),
                            change = { set("rootPx", it) },
                            modifier = Modifier.fillMaxWidth().testTag("form-root-px"),
                        )
                    }
                    Field(
                        label = "Decimal places",
                        value = value("decimals", "3"),
                        change = { set("decimals", it) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(value("includeNested", "true") == "true", { set("includeNested", it.toString()) })
                        Text("Include composite subfields")
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(value("replaceLinks") == "true", { set("replaceLinks", it.toString()) })
                        Text("Replace linked values")
                    }
                    val unitPreview = remember(
                        session.selection,
                        rowsByPath,
                        unitTarget,
                        unitConvertVal,
                        unitRootPx,
                        unitDecimals,
                    ) {
                        previewUnitConversions(
                            session.selection.mapNotNull { rowsByPath[it] },
                            unitTarget,
                            unitConvertVal,
                            unitRootPx,
                            unitDecimals,
                        )
                    }
                    PreviewRenameList(unitPreview)
                }
                "math" -> {
                    SelectField(
                        label = "Operation",
                        value = mathOp,
                        options = listOf(
                            "multiply" to "Multiply by",
                            "divide" to "Divide by",
                            "add" to "Add",
                            "subtract" to "Subtract",
                            "clamp" to "Clamp to range",
                        ),
                        change = { set("mathOp", it) },
                    )
                    if (mathOp == "clamp") {
                        Field("Minimum (optional)", value("mathMin"), { set("mathMin", it) }, Modifier.fillMaxWidth())
                        Field("Maximum (optional)", value("mathMax"), { set("mathMax", it) }, Modifier.fillMaxWidth())
                    } else {
                        Field(
                            label = "Operand",
                            value = value("mathOperand", "1.25"),
                            change = { set("mathOperand", it) },
                            modifier = Modifier.fillMaxWidth().testTag("form-math-operand"),
                        )
                    }
                    Field("Decimal places", value("decimals", "3"), { set("decimals", it) }, Modifier.fillMaxWidth())
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(value("includeNested") == "true", { set("includeNested", it.toString()) })
                        Text("Include composite subfields")
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(value("replaceLinks") == "true", { set("replaceLinks", it.toString()) })
                        Text("Replace linked values")
                    }
                    val mathPreview = remember(
                        session.selection,
                        rowsByPath,
                        mathOp,
                        mathOperand,
                        mathMin,
                        mathMax,
                        unitDecimals,
                    ) {
                        previewMathTransforms(
                            session.selection.mapNotNull { rowsByPath[it] },
                            mathOp,
                            mathOperand ?: 1.0,
                            mathMin,
                            mathMax,
                            unitDecimals,
                        )
                    }
                    PreviewRenameList(mathPreview)
                }
                "color" -> {
                    SelectField(
                        label = "Color action",
                        value = colorAction,
                        options = listOf(
                            "convertSpace" to "Convert color space",
                            "adjust" to "Adjust lightness, chroma, hue or opacity",
                            "hex" to "Generate or remove sRGB fallback hex",
                        ),
                        change = { set("colorMode", it) },
                    )
                    if (colorAction == "convertSpace") {
                        SelectField(
                            label = "Target color space",
                            value = targetSpace,
                            options = colorSpaces.entries.map { (k, def) -> k to def.name },
                            change = { set("targetSpace", it) },
                        )
                    } else if (colorAction == "adjust") {
                        Field(
                            "Lightness offset (-1 to 1)",
                            value("lightnessDelta", "0"),
                            { set("lightnessDelta", it) },
                            Modifier.fillMaxWidth(),
                        )
                        Field(
                            "Chroma scale (1 = keep)",
                            value("chromaScale", "1"),
                            { set("chromaScale", it) },
                            Modifier.fillMaxWidth(),
                        )
                        Field(
                            "Hue shift (-360 to 360)",
                            value("hueDelta", "0"),
                            { set("hueDelta", it) },
                            Modifier.fillMaxWidth(),
                        )
                    }
                    SelectField(
                        label = "Opacity",
                        value = colorAlphaMode,
                        options = listOf(
                            "keep" to "Keep existing opacity",
                            "set" to "Set opacity",
                            "multiply" to "Multiply opacity",
                            "clear" to "Remove explicit opacity (opaque)",
                        ),
                        change = { set("alphaMode", it) },
                    )
                    if (colorAlphaMode == "set" || colorAlphaMode == "multiply") {
                        Field("Alpha (0 to 1)", value("alpha", "1"), { set("alpha", it) }, Modifier.fillMaxWidth())
                    }
                    SelectField(
                        label = "sRGB fallback hex",
                        value = value("hexMode", "keep"),
                        options = listOf(
                            "keep" to "Keep if valid",
                            "generate" to "Generate fallback hex",
                            "remove" to "Remove fallback hex",
                        ),
                        change = { set("hexMode", it) },
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(value("includeNested", "true") == "true", { set("includeNested", it.toString()) })
                        Text("Include nested colors (borders, shadows, gradients)")
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(value("replaceLinks") == "true", { set("replaceLinks", it.toString()) })
                        Text("Replace linked values")
                    }
                }
                "unlink" -> {
                    Text(
                        "Replace {token.alias} and reference links with their resolved literal values.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        val subfields = value("includeSubfields", "true") == "true"
                        Checkbox(subfields, { set("includeSubfields", it.toString()) })
                        Text("Also unlink references inside composite fields")
                    }
                }
                "retarget" -> {
                    Field("Find in alias path", retargetFind, { set("retargetFind", it) }, Modifier.fillMaxWidth())
                    Field(
                        "Replace with",
                        value("retargetReplace"),
                        { set("retargetReplace", it) },
                        Modifier.fillMaxWidth(),
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(value("retargetRegex") == "true", { set("retargetRegex", it.toString()) })
                        Text("Use regular expression")
                    }
                }
                "metadata" -> {
                    val depMode = value("deprecatedMode", "keep")
                    SelectField(
                        label = "Deprecation",
                        value = depMode,
                        options = listOf(
                            "keep" to "Keep existing",
                            "true" to "Mark deprecated",
                            "reason" to "Mark deprecated with reason",
                            "false" to "Mark not deprecated",
                            "clear" to "Remove \$deprecated",
                        ),
                        change = { set("deprecatedMode", it) },
                    )
                    if (depMode == "reason") {
                        Field(
                            "Deprecation reason",
                            value("deprecatedReason"),
                            { set("deprecatedReason", it) },
                            Modifier.fillMaxWidth(),
                        )
                    }
                    val extMode = value("extensionMode", "keep")
                    SelectField(
                        label = "Extensions update",
                        value = extMode,
                        options = listOf(
                            "keep" to "Do not modify \$extensions",
                            "set" to "Set namespace value",
                            "merge" to "Merge object into namespace",
                            "remove" to "Remove namespace",
                        ),
                        change = { set("extensionMode", it) },
                    )
                    if (extMode != "keep") {
                        Field(
                            "Extension namespace (e.g. org.example)",
                            value("extensionNamespace"),
                            { set("extensionNamespace", it) },
                            Modifier.fillMaxWidth(),
                        )
                        if (extMode == "set" || extMode == "merge") {
                            Field(
                                label = "Extension JSON value",
                                value = value("extensionValue", "{}"),
                                change = { set("extensionValue", it) },
                                modifier = Modifier.fillMaxWidth().heightIn(min = 100.dp, max = 220.dp),
                                singleLine = false,
                            )
                        }
                    }
                    SelectField(
                        label = "Figma publishing & scope preset (optional)",
                        value = value("figmaPreset"),
                        options = listOf(
                            "" to "Choose a Figma preset…",
                            "publish" to "Publish in Figma (default)",
                            "hidePublishing" to "Hide from Figma publishing",
                            "hidePicker" to "Hide from native Figma pickers (scopes: [])",
                            "fillsOnly" to "Color: Fills only (ALL_FILLS)",
                            "gapSize" to "Spacing: Gap & Width/Height",
                            "cornerRadius" to "Shape: Corner radius only",
                        ),
                        change = { preset ->
                            set("figmaPreset", preset)
                            val payload = when (preset) {
                                "publish" -> """{"hiddenFromPublishing":false}"""
                                "hidePublishing" -> """{"hiddenFromPublishing":true}"""
                                "hidePicker" -> """{"scopes":[]}"""
                                "fillsOnly" -> """{"scopes":["ALL_FILLS"]}"""
                                "gapSize" -> """{"scopes":["GAP","WIDTH_HEIGHT"]}"""
                                "cornerRadius" -> """{"scopes":["CORNER_RADIUS"]}"""
                                else -> null
                            }
                            if (payload != null) {
                                set("extensionMode", "merge")
                                set("extensionNamespace", "com.figma")
                                set("extensionValue", payload)
                            }
                        },
                    )
                }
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
        if (info.file.isNotEmpty() && fields["file"] != info.file) {
            session.repo.setField(formKind, "file", info.file, edited = false)
        }
    }

    val options = info.options
    val type = info.type
    val initial = info.initial
    val input = fields["value"] ?: if (initial is JsonPrimitive && initial.isString) {
        initial.content
    } else {
        initial.toString()
    }
    val typeSelected = fields.containsKey("type")
    val replacement = action == "type" && type.isNotEmpty() && info.incompatible.isNotEmpty()
    val dialogTitle = when (action) {
        "description" -> "Change description"
        "type" -> "Change type"
        else -> "Change value"
    }
    val descMode = value("descMode", "set")
    val descFind = value("descFind")
    val descRegexValid = value("descRegex") != "true" ||
        descMode != "replace" ||
        descFind.isEmpty() ||
        runCatching { Regex(descFind) }.isSuccess

    Modal(
        title = dialogTitle,
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy &&
            invalid.values.none { it } &&
            (action != "type" || typeSelected) &&
            (action != "description" || descMode != "replace" || (descFind.isNotEmpty() && descRegexValid)),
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
                val editPayload = when (action) {
                    "description" -> obj(
                        "kind" to "description".j(),
                        "mode" to descMode.j(),
                        "find" to value("descFind").j(),
                        "regex" to (value("descRegex") == "true").j(),
                        "value" to editValue,
                    )
                    "type" -> obj(
                        "kind" to "type".j(),
                        "value" to editValue,
                        "referenceFile" to info.file.j(),
                        "replacement" to parsed.takeIf { replacement },
                        "updateConsumers" to (fields["updateConsumers"] == "true").j(),
                    )
                    else -> obj(
                        "kind" to "value".j(),
                        "value" to editValue,
                        "pointer" to fields["pointer"]?.takeIf { it.isNotBlank() }?.j(),
                        "replaceLinks" to (fields["replaceLinks"] == "true").j(),
                        "referenceFile" to info.file.j(),
                    )
                }
                session.reviews.prepare(
                    operation = "bulk",
                    args = obj("paths" to session.selection.j(), "edit" to editPayload),
                )
            }
        },
    ) {
        Text(tokenCountText(session.selection.size), style = MaterialTheme.typography.bodyMedium)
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
            SelectField(
                label = "Description edit",
                value = descMode,
                options = listOf(
                    "set" to "Replace description",
                    "replace" to "Find and replace",
                    "prefix" to "Add prefix",
                    "suffix" to "Add suffix",
                    "clear" to "Clear description",
                ),
                change = { set("descMode", it) },
            )
            if (descMode == "replace") {
                Field(
                    label = "Find in description",
                    value = value("descFind"),
                    change = { set("descFind", it) },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            if (descMode != "clear") {
                Field(
                    label = when (descMode) {
                        "replace" -> "Replace with"
                        "prefix" -> "Prefix"
                        "suffix" -> "Suffix"
                        else -> "Description"
                    },
                    value = fields["description"].orEmpty(),
                    change = { set("description", it) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 120.dp, max = 320.dp)
                        .testTag("form-description"),
                    singleLine = false,
                )
            }
            if (descMode == "replace") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(value("descRegex") == "true", { set("descRegex", it.toString()) })
                    Text("Use regular expression")
                }
            }
        } else {
            if (action == "type" || type.isBlank()) {
                val typeOptions = if (action == "type") {
                    listOf("" to "Inherit from group (clear \$type)") + tokenTypes.map { it to it }
                } else {
                    tokenTypes.map { it to it }
                }
                SelectField(
                    label = if (action == "type") "New type" else "Token type",
                    value = fields["type"].orEmpty(),
                    options = typeOptions,
                    change = {
                        set("type", it)
                        if (it.isNotEmpty()) set("value", defaultValue(it))
                    },
                    outlined = true,
                )
            }
            if (action == "type" && !fields["type"].isNullOrBlank()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(fields["updateConsumers"] == "true", { set("updateConsumers", it.toString()) })
                    Text("Update matching explicit \$type on alias consumers")
                }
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
                    val count = info.incompatible.size
                    Text(
                        "$count ${if (count == 1) "token needs" else "tokens need"} a replacement value.",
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

@Composable
private fun PreviewRenameList(changes: List<Pair<String, String>>) {
    if (changes.isEmpty()) {
        Text(
            "No matching tokens would change.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        return
    }
    Column(
        Modifier.fillMaxWidth().heightIn(max = 140.dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            "Preview (${changes.size} ${if (changes.size == 1) "change" else "changes"})",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        changes.take(12).forEach { (before, after) ->
            Text(
                text = "$before -> $after",
                fontFamily = LocalCodeFont.current,
                style = MaterialTheme.typography.bodySmall,
            )
        }
        if (changes.size > 12) {
            Text(
                "…and ${changes.size - 12} more",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private fun previewCaseTransform(name: String, style: String): String {
    val parts = name.replace(Regex("([a-z0-9])([A-Z])"), "$1 $2")
        .split(Regex("[-_\\s]+"))
        .filter { it.isNotEmpty() }
    if (parts.isEmpty()) return name
    return when (style) {
        "kebab" -> parts.joinToString("-") { it.lowercase() }
        "snake" -> parts.joinToString("_") { it.lowercase() }
        "camel" -> parts.mapIndexed { i, p ->
            val lower = p.lowercase()
            if (i == 0) lower else lower.replaceFirstChar { it.uppercase() }
        }.joinToString("")
        "pascal" -> parts.joinToString("") { it.lowercase().replaceFirstChar { c -> c.uppercase() } }
        "lower" -> name.lowercase()
        "upper" -> name.uppercase()
        else -> name
    }
}

private fun previewUnitConversions(
    rows: List<com.lindstruct.foundry.model.TokenSummary>,
    targetUnit: String,
    convertValue: Boolean,
    rootPx: Double,
    decimals: Int,
): List<Pair<String, String>> {
    val target = targetUnit.trim().lowercase()
    val durationUnits = setOf("ms", "s")
    val dimensionUnits = setOf("px", "rem", "dp", "sp")
    val regex = Regex("""^(-?(?:\d+(?:\.\d*)?|\.\d+))\s*([a-z]+)$""", RegexOption.IGNORE_CASE)
    return rows.mapNotNull { row ->
        if (row.isAlias) return@mapNotNull null
        val match = regex.matchEntire(row.input.trim()) ?: return@mapNotNull null
        val num = match.groupValues[1].toDoubleOrNull() ?: return@mapNotNull null
        val from = match.groupValues[2].lowercase()
        val sameFamily = (from in durationUnits && target in durationUnits) ||
            (from in dimensionUnits && target in dimensionUnits)
        if (!sameFamily || from == target) return@mapNotNull null
        val nextNum = if (!convertValue) {
            num
        } else if (from in durationUnits) {
            if (from == "ms") num / 1000.0 else num * 1000.0
        } else {
            val asPx = if (from == "rem") num * rootPx else num
            if (target == "rem") asPx / rootPx else asPx
        }
        val factor = 10.0.pow(decimals)
        val rounded = round(nextNum * factor) / factor
        val numText = rounded.toLong().takeIf { it.toDouble() == rounded }?.toString()
            ?: rounded.toString().trimEnd('0').trimEnd('.')
        row.path to "$num $from -> $numText $target"
    }
}

private fun previewMathTransforms(
    rows: List<com.lindstruct.foundry.model.TokenSummary>,
    op: String,
    operand: Double,
    min: Double?,
    max: Double?,
    decimals: Int,
): List<Pair<String, String>> {
    val dimRegex = Regex("""^(-?(?:\d+(?:\.\d*)?|\.\d+))\s*([a-z]+)$""", RegexOption.IGNORE_CASE)
    val factor = 10.0.pow(decimals)
    return rows.mapNotNull { row ->
        if (row.isAlias || (row.type != "number" && row.type != "dimension" && row.type != "duration")) {
            return@mapNotNull null
        }
        val text = row.input.trim()
        val dimMatch = dimRegex.matchEntire(text)
        val num = if (dimMatch != null) dimMatch.groupValues[1].toDoubleOrNull() else text.toDoubleOrNull()
        val unit = dimMatch?.groupValues?.get(2)?.lowercase().orEmpty()
        if (num == null) return@mapNotNull null
        val raw = when (op) {
            "multiply" -> num * operand
            "divide" -> if (operand == 0.0) return@mapNotNull null else num / operand
            "add" -> num + operand
            "subtract" -> num - operand
            "clamp" -> num.coerceIn(min ?: Double.NEGATIVE_INFINITY, max ?: Double.POSITIVE_INFINITY)
            else -> num
        }
        val rounded = round(raw * factor) / factor
        val numText = rounded.toLong().takeIf { it.toDouble() == rounded }?.toString()
            ?: rounded.toString().trimEnd('0').trimEnd('.')
        val after = if (unit.isNotEmpty()) "$numText $unit" else numText
        if (after == text) null else row.path to "$text -> $after"
    }
}

/** Dialog for moving, duplicating, or renaming tokens or groups across groups, files, or resolver layers. */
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
    val resolverConfig = view.resolvers.find { it.file == project.resolver }
    val nonManifestFiles = remember(project.history.current.files, resolverConfig) {
        val resolverFiles = view.resolvers.mapTo(HashSet()) { it.file }
        project.history.current.files
            .map { it.path }
            .filter { !it.endsWith("foundry.project.json") && it !in resolverFiles }
    }
    var moveTargets by remember(operation, paths) { mutableStateOf<List<MoveTargetGroup>>(emptyList()) }
    val defaultLayer = project.editingSet.ifEmpty {
        resolverConfig?.sets?.firstOrNull().orEmpty()
    }
    val selectedLayer = value("layer", defaultLayer)
    LaunchedEffect(project.history.current, paths, project.resolver, project.contexts, selectedLayer) {
        if (!isGroupMove && paths.isNotEmpty()) {
            moveTargets = runCatching {
                session.engine.moveTargets(
                    snapshot = project.history.current,
                    layer = selectedLayer,
                    paths = paths,
                    resolver = project.resolver,
                    contexts = project.contexts,
                )
            }.getOrDefault(emptyList())
        }
    }

    val defaultDestination = if (operation == "duplicate") {
        paths.map { it.substringBeforeLast('.', "") }.distinct().singleOrNull() ?: project.group
    } else {
        project.group
    }
    val destination = fields["destination"] ?: defaultDestination
    var collapsed by remember(operation) { mutableStateOf(emptySet<String>()) }
    val targetGroupSites = remember(moveTargets, destination) {
        moveTargets.find { it.path == destination }?.sites.orEmpty()
    }
    val currentRowFiles = remember(view.rows, paths) {
        val set = paths.toSet()
        view.rows.filter { it.path in set }.map { it.file }.distinct()
    }
    val defaultDestFile = currentRowFiles.singleOrNull() ?: nonManifestFiles.firstOrNull().orEmpty()
    val chosenFile = value("file", defaultDestFile)
    val chosenSiteKey = value("siteKey")
    val activeSite = targetGroupSites.find { "${it.file}|${it.parts.joinToString("/")}" == chosenSiteKey }
        ?: targetGroupSites.firstOrNull()

    val isSingleDuplicate = operation == "duplicate" && paths.size == 1
    val singleLeaf = paths.singleOrNull()?.substringAfterLast('.').orEmpty()
    val dupLeaf = value("toLeaf", if (singleLeaf.isNotEmpty()) "${singleLeaf}Copy" else "").trim()
    val dupSuffix = value("suffix", "Copy").trim()
    val targetPaths = paths.map { path ->
        val origParent = path.substringBeforeLast('.', "")
        val baseLeaf = path.substringAfterLast('.')
        val destLeaf = when {
            operation != "duplicate" -> baseLeaf
            isSingleDuplicate -> dupLeaf.ifEmpty { baseLeaf }
            destination == origParent && dupSuffix.isNotEmpty() -> baseLeaf + dupSuffix
            else -> baseLeaf
        }
        val joined = listOf(destination.trimEnd('.'), destLeaf).filter(String::isNotEmpty).joinToString(".")
        path to joined
    }
    val crossFileMove = operation == "move" && (
        (resolverConfig != null && targetGroupSites.isNotEmpty() && activeSite != null) ||
            (resolverConfig == null && chosenFile.isNotEmpty() && currentRowFiles.any { it != chosenFile })
        )
    val unchanged = if (isGroupMove) {
        value("to") == value("path") && (groupOperation != "duplicate" || chosenFile == value("origFile"))
    } else {
        paths.isEmpty() || (targetPaths.all { (from, to) -> from == to } && !crossFileMove)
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
                                "file" to chosenFile.j(),
                            ),
                        ),
                    )
                    session.reviews.prepare(groupOperation, obj("moves" to moves))
                } else {
                    require(paths.isNotEmpty()) { "Select tokens or a group first." }
                    val rowsByPath = view.rows.associateBy { it.path }
                    val moves = JsonArray(
                        targetPaths.map { (path, target) ->
                            val rowFile = if (operation == "move" && resolverConfig == null && chosenFile.isNotEmpty()) {
                                chosenFile
                            } else {
                                rowsByPath[path]?.file.orEmpty().ifEmpty { chosenFile }
                            }
                            val itemObj = obj("path" to path.j(), "to" to target.j(), "file" to rowFile.j())
                            itemObj
                        },
                    )
                    val targetPayload = if (resolverConfig != null &&
                        operation == "move" &&
                        selectedLayer.isNotEmpty() &&
                        activeSite != null
                    ) {
                        val layerObj = if (selectedLayer in resolverConfig.sets) {
                            obj("set" to selectedLayer.j())
                        } else {
                            val modParts = selectedLayer.split(" / ", limit = 2)
                            obj(
                                "option" to obj(
                                    "modifier" to modParts.getOrElse(0) { "" }.j(),
                                    "context" to modParts.getOrElse(1) { "" }.j(),
                                ),
                            )
                        }
                        obj(
                            "layer" to layerObj,
                            "source" to obj(
                                "file" to activeSite.file.j(),
                                "parts" to activeSite.parts.j(),
                            ),
                            "group" to destination.j(),
                        )
                    } else {
                        null
                    }
                    session.reviews.prepare(
                        operation,
                        if (targetPayload != null) {
                            obj("moves" to moves, "target" to targetPayload)
                        } else {
                            obj("moves" to moves)
                        },
                    )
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
            if (nonManifestFiles.size > 1) {
                SelectField(
                    label = "Destination file",
                    value = chosenFile,
                    options = nonManifestFiles.map { it to it },
                    change = { set("file", it) },
                )
            } else {
                Field(
                    label = "Destination file",
                    value = chosenFile,
                    change = { set("file", it) },
                    modifier = Modifier.fillMaxWidth().testTag("form-file"),
                )
            }
        } else {
            Text(paths.joinToString(", "))
            if (isSingleDuplicate) {
                Field(
                    label = "Duplicate token name",
                    value = dupLeaf,
                    change = { set("toLeaf", it) },
                    modifier = Modifier.fillMaxWidth().testTag("form-duplicate-name"),
                )
            } else if (operation == "duplicate") {
                Field(
                    label = "Name suffix (when duplicating in same group)",
                    value = dupSuffix,
                    change = { set("suffix", it) },
                    modifier = Modifier.fillMaxWidth().testTag("form-duplicate-suffix"),
                )
            }
            if (operation == "move" && resolverConfig != null) {
                val layerChoices = resolverConfig.sets + resolverConfig.modifiers.flatMap { mod ->
                    mod.contexts.map { "${mod.name} / $it" }
                }
                if (layerChoices.isNotEmpty()) {
                    SelectField(
                        label = "Destination set or variant",
                        value = selectedLayer,
                        options = layerChoices.map { it to it },
                        change = { set("layer", it) },
                    )
                }
                if (targetGroupSites.isNotEmpty()) {
                    SelectField(
                        label = "Destination source site",
                        value = activeSite?.let { "${it.file}|${it.parts.joinToString("/")}" }.orEmpty(),
                        options = targetGroupSites.map { site ->
                            val key = "${site.file}|${site.parts.joinToString("/")}"
                            val partsText = site.parts.joinToString("/")
                            val label = if (site.parts.isEmpty()) site.file else "${site.file} · $partsText"
                            key to label
                        },
                        change = { set("siteKey", it) },
                    )
                }
            } else if (operation == "move" && nonManifestFiles.size > 1) {
                SelectField(
                    label = "Destination file",
                    value = chosenFile,
                    options = nonManifestFiles.map { it to it },
                    change = { set("file", it) },
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Destination group: ", style = MaterialTheme.typography.labelLarge)
                Text(
                    destination.ifEmpty { "All tokens" },
                    modifier = Modifier.testTag("move-destination"),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            val groupPaths = remember(view.groups, moveTargets) {
                if (moveTargets.isNotEmpty()) moveTargets.map { it.path }.distinct() else view.groups.map { it.path }
            }
            GroupList(
                label = "Destination group",
                groups = groupPaths,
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

/** Confirmation dialog for deleting selected tokens or an explicitly targeted group. */
@Composable
fun DeleteSelectionDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val targetGroup = session.repo.form("delete")["targetGroup"].orEmpty()
    val paths = if (targetGroup.isNotEmpty()) {
        listOf(targetGroup)
    } else {
        session.selection.ifEmpty {
            listOfNotNull(session.repo.project?.group?.takeIf(String::isNotEmpty))
        }
    }
    val entryWord = if (paths.size == 1) "entry" else "entries"
    Modal(
        title = if (targetGroup.isNotEmpty()) "Delete group" else "Delete selection",
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy && paths.isNotEmpty(),
        onConfirm = {
            session.repo.safe {
                session.reviews.prepare("delete", obj("paths" to paths.j()))
            }
        },
    ) {
        Text("Delete ${paths.size} selected $entryWord?")
        Text(paths.joinToString("\n"))
        Text("References and downstream changes will be checked before applying.")
    }
}

/** Dialog for pasting copied/cut tokens into a target group and file. */
@Composable
fun PasteTokensDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("paste")
    val project = session.repo.project
    val view = session.repo.view
    fun value(key: String, default: String = "") = fields[key] ?: default
    fun set(key: String, text: String) = session.repo.setField("paste", key, text)

    val textValue = value("text")
    var entryPaths by remember { mutableStateOf<List<String>>(emptyList()) }
    var showGroups by remember { mutableStateOf(false) }
    var collapsed by remember { mutableStateOf(emptySet<String>()) }
    LaunchedEffect(textValue) {
        entryPaths = runCatching {
            session.engine.call("clipboard", args = obj("text" to textValue.j()))
                .jsonArray
                .map { it.jsonObject.string("path") }
        }.getOrDefault(emptyList())
    }
    val fileOptions = remember(project?.history?.current?.files, view?.resolvers) {
        val resolverFiles = view?.resolvers.orEmpty().mapTo(HashSet()) { it.file }
        project?.history?.current?.files.orEmpty()
            .map { it.path }
            .filter { !it.endsWith("foundry.project.json") && it !in resolverFiles }
    }
    val chosenFile = value("file").ifEmpty { fileOptions.firstOrNull().orEmpty() }
    val groupChoices = remember(view?.groups) {
        val paths = view?.groups.orEmpty().map { it.path }.filter { it.isNotEmpty() }.distinct().sorted()
        listOf("") + paths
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
                session.preparePaste(value("group"), chosenFile, textValue, destinations)
            }
        },
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Field(
                label = "Destination group",
                value = value("group"),
                change = { set("group", it) },
                modifier = Modifier.weight(1f).testTag("form-group"),
            )
            Spacer(Modifier.width(8.dp))
            ActionButton(if (showGroups) "Hide groups" else "Choose group") {
                showGroups = !showGroups
            }
        }
        if (showGroups) {
            GroupList(
                label = "Destination group",
                groups = groupChoices,
                selected = value("group").trim(),
                collapsed = collapsed,
                toggle = { p -> collapsed = if (p in collapsed) collapsed - p else collapsed + p },
                select = {
                    set("group", it)
                    showGroups = false
                },
                rootLabel = "Root (top level)",
                modifier = Modifier.fillMaxWidth().heightIn(max = 180.dp),
            )
        }
        if (fileOptions.size > 1) {
            SelectField(
                label = "Destination file",
                value = chosenFile,
                options = fileOptions.map { it to it },
                change = { set("file", it) },
            )
        } else {
            Field(
                label = "Destination file",
                value = chosenFile,
                change = { set("file", it) },
                modifier = Modifier.fillMaxWidth().testTag("form-file"),
            )
        }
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
    val noResolver = session.repo.project?.resolver == null
    val selectedRow = session.selected
    val hasSelection = session.selection.isNotEmpty()
    val actions = buildList {
        add(
            "Edit token" to {
                session.showInspector()
                onDismiss()
            },
        )
        if (hasSelection) {
            add("Change type…" to { session.showBulk("type") })
            add("Transform…" to { session.showBulk("transform") })
        }
        if (selectedRow != null && (selectedRow.isAlias || selectedRow.isStructuredRef)) {
            add(
                "Unlink alias to literal" to {
                    session.reviews.prepare(
                        operation = "bulk",
                        args = obj(
                            "paths" to listOf(selectedRow.path).j(),
                            "edit" to obj("kind" to "unlinkAliases".j(), "includeSubfields" to true.j()),
                        ),
                    )
                },
            )
        }
        if (selectedRow != null) {
            add(
                "Copy value" to {
                    session.repo.perform {
                        session.platform.writeClipboard(selectedRow.displayValue.ifEmpty { selectedRow.input })
                        session.repo.notify("Copied value")
                    }
                    onDismiss()
                },
            )
            add(
                "Copy resolved value" to {
                    session.repo.perform {
                        session.platform.writeClipboard(
                            selectedRow.displayResolved.ifEmpty { selectedRow.resolvedInput },
                        )
                        session.repo.notify("Copied resolved value")
                    }
                    onDismiss()
                },
            )
            add(
                "Copy {${selectedRow.path}}" to {
                    session.repo.perform {
                        session.platform.writeClipboard("{${selectedRow.path}}")
                        session.repo.notify("Copied alias reference")
                    }
                    onDismiss()
                },
            )
        }
        if (noResolver) {
            add(
                "Copy tokens" to {
                    session.copy()
                    onDismiss()
                },
            )
            add(
                "Cut tokens" to {
                    session.copy(cut = true)
                    onDismiss()
                },
            )
            add(
                "Paste into group…" to {
                    session.paste()
                },
            )
        }
        add("Move…" to { openMoveSelectionDialog(session, "move") })
        add("Duplicate…" to { openMoveSelectionDialog(session, "duplicate") })
        add(
            "Delete…" to {
                session.showDialog(
                    DialogState.DeleteSelection,
                    mapOf("paths" to session.selection.joinToString(",")),
                )
            },
        )
    }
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
