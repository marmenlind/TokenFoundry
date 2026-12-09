package com.lindstruct.foundry.feature.variants

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.Choice
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.designsystem.materialListAction
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.wireJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

/** Guided setup dialog for creating a new variant resolver configuration (`DialogState.NewResolver`). */
@Composable
fun VariantSetupDialog(
    session: FoundrySession,
    onDismiss: () -> Unit,
) {
    val project = session.repo.project ?: return
    val resolvers = session.repo.view?.resolvers.orEmpty()
    val kind = "newResolver"
    val fields = session.repo.form(kind)
    fun value(key: String, default: String = ""): String = fields[key] ?: default
    val files = project.history.current.files
        .filter { file ->
            !file.path.endsWith("foundry.project.json") && resolvers.none { it.file == file.path }
        }
        .map { it.path }
    val configName = value("name", project.history.current.name)

    Modal(
        title = "Set up variants",
        close = onDismiss,
        confirmLabel = "Set up variants",
        enabled = configName.isNotBlank(),
        onConfirm = {
            session.repo.safe {
                session.reviews.prepare(
                    operation = "setupResolver",
                    args = obj(
                        "name" to configName.j(),
                        "files" to files.filter { value("base:$it", "true") == "true" }.j(),
                        "dimension" to value("dimension").j(),
                        "options" to JsonArray(
                            (0..1).map { index ->
                                obj(
                                    "name" to value("choice:$index").j(),
                                    "file" to value("source:$index").j(),
                                )
                            },
                        ),
                        "default" to value("default").j(),
                    ),
                    finalAction = "resolverSetup",
                )
            }
        },
    ) {
        Field(
            label = "Configuration name",
            value = configName,
            change = { session.repo.setField(kind, "name", it) },
            modifier = Modifier.fillMaxWidth().testTag("config-name"),
        )
        Text("Shared source files", style = MaterialTheme.typography.titleSmall)
        MaterialActionList("Shared source files", multiSelection = true, rowCount = files.size) {
            files.forEach { file ->
                val checked = value("base:$file", "true") == "true"
                val choose = { session.repo.setField(kind, "base:$file", (!checked).toString()) }
                ListItem(
                    checked = checked,
                    onCheckedChange = { session.repo.setField(kind, "base:$file", it.toString()) },
                    modifier = Modifier
                        .materialListAction(selected = checked, onActivate = choose)
                        .semantics { contentDescription = file },
                    colors = ListItemDefaults.colors(
                        containerColor = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0f),
                    ),
                    leadingContent = { Checkbox(checked, onCheckedChange = null) },
                ) {
                    Text(file)
                }
            }
        }
        Field(
            label = "First variant dimension",
            value = value("dimension"),
            change = { session.repo.setField(kind, "dimension", it) },
            modifier = Modifier.fillMaxWidth().testTag("config-dimension"),
        )
        Text("Optional. You can add more in Manage variants.", style = MaterialTheme.typography.bodySmall)
        if (value("dimension").isNotBlank()) {
            (0..1).forEach { index ->
                Field(
                    label = if (index == 0) "First choice" else "Second choice",
                    value = value("choice:$index"),
                    change = { session.repo.setField(kind, "choice:$index", it) },
                    modifier = Modifier.fillMaxWidth().testTag("config-choice-$index"),
                )
                SelectField(
                    label = if (index == 0) "First choice source" else "Second choice source",
                    value = value("source:$index"),
                    options = listOf("" to "Use shared values") + files.map { it to it },
                    change = { chosen ->
                        session.repo.setField(kind, "source:$index", chosen)
                        if (chosen.isNotBlank()) session.repo.setField(kind, "base:$chosen", "false")
                    },
                )
            }
            SelectField(
                label = "Default choice",
                value = value("default"),
                options = listOf(
                    "" to "Ask when previewing",
                    "0" to value("choice:0", "First choice"),
                    "1" to value("choice:1", "Second choice"),
                ),
                change = { session.repo.setField(kind, "default", it) },
            )
            Text("The selected choice overrides matching tokens from the shared files.")
        }
    }
}

/** Dialog for creating or editing a token set or variant dimension entry (`DialogState.ResolverEntry`). */
@Composable
fun ResolverEntryDialog(
    session: FoundrySession,
    onDismiss: () -> Unit,
) {
    val kind = "resolverEntry"
    val fields = session.repo.form(kind)
    val section = fields["kind"] ?: "sets"
    val file = fields["file"].orEmpty()
    val jsonText = fields["json"] ?: "{}"
    val isNew = fields["original"].isNullOrEmpty()

    var node by remember { mutableStateOf(obj()) }
    LaunchedEffect(jsonText) {
        node = runCatching { wireJson.parseToJsonElement(jsonText).jsonObject }.getOrDefault(obj())
    }

    val snapshot = session.repo.project?.history?.current
    var sourceChoices by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
    LaunchedEffect(snapshot, file) {
        sourceChoices = if (snapshot != null && file.isNotBlank()) {
            runCatching {
                session.engine.sourceChoices(snapshot, file).map { it.reference to it.label }
            }.getOrDefault(emptyList())
        } else {
            emptyList()
        }
    }

    val original = fields["original"].orEmpty()
    val invalidInline = remember(file, section, original) { mutableStateMapOf<String, Boolean>() }
    val contexts = node["contexts"]?.jsonObject ?: obj()

    fun writeNode(next: JsonObject) {
        node = next
        session.repo.setField(kind, "json", next.toString())
    }

    val title = (if (isNew) "New " else "Edit ") +
        if (section == "sets") "token set" else "variant dimension"

    Modal(
        title = title,
        close = onDismiss,
        confirmLabel = "Review changes",
        onConfirm = {
            session.repo.safe {
                require(invalidInline.values.none { it }) { "Enter valid inline source JSON." }
                val name = fields["name"].orEmpty().trim()
                require(name.isNotEmpty()) { "Enter a unique name." }
                if (section == "modifiers") {
                    require(
                        contexts.isNotEmpty() &&
                            contexts.keys.all { it.isNotBlank() } &&
                            contexts.keys.map { it.lowercase() }.toSet().size == contexts.size,
                    ) {
                        "Give every option a unique name."
                    }
                }
                session.reviews.prepare(
                    operation = "resolverEntry",
                    args = obj(
                        "file" to file.j(),
                        "kind" to section.j(),
                        "name" to name.j(),
                        "value" to node,
                    ),
                )
            }
        },
    ) {
        if (isNew) {
            Field(
                label = if (section == "sets") "Set name" else "Variant name",
                value = fields["name"].orEmpty(),
                change = { session.repo.setField(kind, "name", it) },
                modifier = Modifier.fillMaxWidth().testTag("config-name"),
            )
        } else {
            Text(fields["name"].orEmpty(), style = MaterialTheme.typography.titleMedium)
        }

        if (section == "sets") {
            val sources = node["sources"] as? JsonArray ?: JsonArray(emptyList())
            SourceFields(
                sources = sources,
                choices = sourceChoices,
                scopeKey = "sets",
                invalid = invalidInline,
                write = { writeNode(JsonObject(node + ("sources" to it))) },
            )
        } else {
            contexts.entries.forEachIndexed { index, (optionName, rawSources) ->
                Field(
                    label = "Option ${index + 1} name",
                    value = optionName,
                    change = { nextName ->
                        val renamedContexts = JsonObject(
                            contexts.entries.associate { (key, value) ->
                                (if (key == optionName) nextName else key) to value
                            },
                        )
                        val defaultUpdate = if (node.string("default") == optionName) {
                            mapOf("default" to nextName.j())
                        } else {
                            emptyMap()
                        }
                        writeNode(JsonObject(node + ("contexts" to renamedContexts) + defaultUpdate))
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
                val optionSources = rawSources as? JsonArray ?: JsonArray(emptyList())
                SourceFields(
                    sources = optionSources,
                    choices = sourceChoices,
                    scopeKey = "opt:$index",
                    invalid = invalidInline,
                    write = { nextSources ->
                        writeNode(
                            JsonObject(node + ("contexts" to JsonObject(contexts + (optionName to nextSources)))),
                        )
                    },
                )
                ActionButton(
                    label = "Remove option ${index + 1}",
                    icon = "delete",
                    action = {
                        val updatedMap = LinkedHashMap(node)
                        updatedMap["contexts"] = JsonObject(contexts - optionName)
                        if (node.string("default") == optionName) {
                            updatedMap.remove("default")
                        }
                        writeNode(JsonObject(updatedMap))
                    },
                )
            }
            ActionButton(
                label = "Add option",
                icon = "add",
                action = {
                    val next = generateSequence(1) { it + 1 }
                        .map { "Option $it" }
                        .first { it !in contexts }
                    writeNode(
                        JsonObject(
                            node + ("contexts" to JsonObject(contexts + (next to JsonArray(emptyList())))),
                        ),
                    )
                },
            )
            SelectField(
                label = "Default choice",
                value = node.string("default"),
                options = listOf("" to "Ask when previewing") + contexts.keys.map { it to it },
                change = { selected ->
                    val updated = if (selected.isEmpty()) node - "default" else node + ("default" to selected.j())
                    writeNode(JsonObject(updated))
                },
            )
        }
    }
}

@Composable
private fun SourceFields(
    sources: JsonArray,
    choices: List<Pair<String, String>>,
    scopeKey: String,
    invalid: MutableMap<String, Boolean>,
    write: (JsonArray) -> Unit,
) {
    var inlineDrafts by remember { mutableStateOf<Map<Int, String>>(emptyMap()) }
    LaunchedEffect(sources.size) {
        inlineDrafts = emptyMap()
        invalid.keys.filter { it.startsWith("$scopeKey:") }.forEach { invalid.remove(it) }
    }

    sources.forEachIndexed { index, item ->
        val ref = (item as? JsonObject)?.string("\$ref").orEmpty()
        val selectOptions = choices + if (choices.none { it.first == ref }) {
            listOf(ref to ref.ifBlank { "Inline tokens" })
        } else {
            emptyList()
        }
        val errorKey = "$scopeKey:$index"
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            SelectField(
                label = "Source ${index + 1}",
                value = ref,
                options = selectOptions,
                change = { target ->
                    inlineDrafts = inlineDrafts - index
                    invalid.remove(errorKey)
                    write(
                        JsonArray(
                            sources.mapIndexed { i, value ->
                                if (i == index) obj("\$ref" to target.j()) else value
                            },
                        ),
                    )
                },
                modifier = Modifier.weight(1f),
            )
            ActionIcon("arrow_upward", "Move source ${index + 1} up", index > 0) {
                inlineDrafts = emptyMap()
                invalid.keys.filter { it.startsWith("$scopeKey:") }.forEach { invalid.remove(it) }
                val next = sources.toMutableList()
                next.add(index - 1, next.removeAt(index))
                write(JsonArray(next))
            }
            ActionIcon("delete", "Remove source ${index + 1}") {
                inlineDrafts = emptyMap()
                invalid.keys.filter { it.startsWith("$scopeKey:") }.forEach { invalid.remove(it) }
                write(JsonArray(sources.filterIndexed { i, _ -> i != index }))
            }
        }
        if (ref.isEmpty()) {
            Field(
                label = "Inline source JSON",
                value = inlineDrafts[index] ?: item.toString(),
                change = { input ->
                    inlineDrafts = inlineDrafts + (index to input)
                    val parsed = runCatching { wireJson.parseToJsonElement(input) }.getOrNull()
                    if (parsed != null) {
                        invalid.remove(errorKey)
                        write(
                            JsonArray(
                                sources.mapIndexed { i, value ->
                                    if (i == index) parsed else value
                                },
                            ),
                        )
                    } else {
                        invalid[errorKey] = true
                    }
                },
                modifier = Modifier.fillMaxWidth(),
                singleLine = false,
                error = invalid[errorKey] == true,
            )
        }
    }
    Row {
        ActionButton(
            label = "Add source",
            icon = "add",
            action = {
                write(JsonArray(sources + obj("\$ref" to (choices.firstOrNull()?.first ?: "").j())))
            },
        )
        ActionButton(
            label = "Add inline tokens",
            icon = "add",
            action = { write(JsonArray(sources + obj())) },
        )
    }
}

/** Dialog for adding or editing a resolutionOrder entry (`DialogState.ResolverOrder`). */
@Composable
fun ResolverOrderDialog(
    session: FoundrySession,
    onDismiss: () -> Unit,
) {
    val kind = "resolverOrder"
    val fields = session.repo.form(kind)
    val file = fields["file"].orEmpty()
    val jsonText = fields["json"] ?: "{}"
    val snapshot = session.repo.project?.history?.current

    var options by remember { mutableStateOf(listOf("" to "Inline entry (advanced)")) }
    var parsedRef by remember { mutableStateOf("") }

    LaunchedEffect(snapshot, file) {
        val tree = if (snapshot != null && file.isNotBlank()) {
            runCatching {
                session.engine.call("resolverDocument", snapshot, obj("file" to file.j())).jsonObject
            }.getOrNull() ?: obj()
        } else {
            obj()
        }
        val entryOptions = listOf("sets", "modifiers").flatMap { section ->
            tree[section]?.jsonObject?.keys.orEmpty().map { name ->
                val escaped = name.replace("~", "~0").replace("/", "~1")
                val prefix = if (section == "sets") "Set · " else "Dimension · "
                "#/$section/$escaped" to "$prefix$name"
            }
        }
        options = listOf("" to "Inline entry (advanced)") + entryOptions
    }

    LaunchedEffect(jsonText) {
        val current = runCatching { wireJson.parseToJsonElement(jsonText).jsonObject }.getOrNull() ?: obj()
        parsedRef = current.string("\$ref")
    }

    val reference = fields["reference"] ?: parsedRef
    val isInsert = fields["insert"] == "true"

    Modal(
        title = if (isInsert) "Add to override order" else "Edit override order entry",
        close = onDismiss,
        confirmLabel = "Review changes",
        onConfirm = {
            session.repo.safe {
                val entryValue = if (reference.isNotEmpty()) {
                    obj("\$ref" to reference.j())
                } else {
                    wireJson.parseToJsonElement(jsonText)
                }
                session.reviews.prepare(
                    operation = "resolverValue",
                    args = obj(
                        "file" to file.j(),
                        "parts" to listOf("resolutionOrder", fields["index"].orEmpty()).j(),
                        "value" to entryValue,
                        "insert" to isInsert.j(),
                    ),
                )
            }
        },
    ) {
        SelectField(
            label = "Entry",
            value = reference,
            options = options,
            change = { session.repo.setField(kind, "reference", it) },
        )
        if (reference.isEmpty()) {
            Field(
                label = "Inline entry JSON",
                value = jsonText,
                change = { session.repo.setField(kind, "json", it) },
                modifier = Modifier.fillMaxWidth(),
                singleLine = false,
            )
        }
    }
}

/** Dialog for renaming, moving, or removing a token set or variant dimension (`DialogState.SetPath`). */
@Composable
fun SetPathDialog(
    session: FoundrySession,
    onDismiss: () -> Unit,
) {
    val kind = "setPath"
    val fields = session.repo.form(kind)
    fun value(key: String, default: String = ""): String = fields[key] ?: default
    fun set(key: String, text: String) = session.repo.setField(kind, key, text)
    val isModifier = value("entryKind") == "modifiers"
    val title = when {
        isModifier && value("to").isEmpty() -> "Remove variant dimension"
        isModifier -> "Rename variant dimension"
        value("to").isEmpty() -> "Remove set"
        else -> "Rename or move set"
    }

    Modal(
        title = title,
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy,
        onConfirm = {
            session.repo.safe {
                if (isModifier) {
                    session.reviews.prepare(
                        operation = "modifierPath",
                        args = obj(
                            "resolver" to value("file").j(),
                            "from" to value("from").j(),
                            "to" to value("to").takeIf(String::isNotBlank)?.j(),
                        ),
                    )
                } else {
                    session.reviews.prepare(
                        operation = "setPath",
                        args = obj(
                            "resolver" to value("file").j(),
                            "from" to value("from").j(),
                            "to" to value("to").takeIf(String::isNotBlank)?.j(),
                            "targetFile" to value("targetFile", value("file")).j(),
                        ),
                    )
                }
            }
        },
    ) {
        Text(value("from"))
        Field(
            label = if (isModifier) "New dimension name (empty to remove)" else "New set name (empty to remove)",
            value = value("to"),
            change = { set("to", it) },
            modifier = Modifier.fillMaxWidth().testTag("form-to"),
        )
        if (!isModifier) {
            Field(
                label = "Destination configuration",
                value = value("targetFile", value("file")),
                change = { set("targetFile", it) },
                modifier = Modifier.fillMaxWidth().testTag("form-targetFile"),
            )
        }
    }
}

/** Dialog for choosing variant contexts to compare (`DialogState.CompareContexts`). */
@Composable
fun CompareContextsDialog(
    session: FoundrySession,
    onDismiss: () -> Unit,
) {
    val kind = "compare"
    val fields = session.repo.form(kind)
    fun value(key: String, default: String = ""): String = fields[key] ?: default
    fun set(key: String, text: String) = session.repo.setField(kind, key, text)

    val resolvers = session.repo.view?.resolvers.orEmpty()
    val resolverFile = session.repo.project?.resolver
    val activeConfig = resolvers.find { it.file == resolverFile } ?: resolvers.firstOrNull()
    val modifiers = activeConfig?.modifiers.orEmpty()

    Modal(
        title = "Compare contexts",
        close = onDismiss,
        confirmLabel = "Compare",
        enabled = !session.repo.busy,
        onConfirm = {
            session.compare(
                fields.filterKeys { it.startsWith("context:") }
                    .mapKeys { it.key.removePrefix("context:") },
            )
            onDismiss()
            session.route = WorkspaceRoute.Variants
        },
    ) {
        if (modifiers.isEmpty()) {
            Text(
                text = "No variant dimensions in the active configuration.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            modifiers.forEach { option ->
                Choice(
                    label = option.name,
                    selected = value("context:" + option.name, option.defaultContext),
                    choices = option.contexts,
                    change = { set("context:" + option.name, it) },
                )
            }
        }
    }
}
