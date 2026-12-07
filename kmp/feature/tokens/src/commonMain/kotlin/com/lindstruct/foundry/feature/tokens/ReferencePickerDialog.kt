@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.lindstruct.foundry.feature.tokens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.DenseField
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.GroupList
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.MaterialLazyActionList
import com.lindstruct.foundry.designsystem.MaterialListRowScope
import com.lindstruct.foundry.designsystem.MaterialListState
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.Symbol
import com.lindstruct.foundry.designsystem.materialListAction
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.dialogFromFormKey
import com.lindstruct.foundry.model.ReferenceChoicesResult
import com.lindstruct.foundry.model.TokenDetails
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.wireJson
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray

private fun writeOwnerValue(session: FoundrySession, owner: String, text: String) {
    if (owner == "inline") session.inlineText(text) else session.repo.setField(owner, "value", text)
}

/** Virtualized token reference and literal-value picker dialog. */
@Composable
fun ReferencePickerDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("reference")
    val owner = fields["owner"].orEmpty()
    val project = session.repo.project ?: return
    val view = session.repo.view

    var query by remember { mutableStateOf("") }
    var group by remember { mutableStateOf(fields["source"].orEmpty().substringBeforeLast('.', "")) }
    var collapsed by remember { mutableStateOf(emptySet<String>()) }
    var selected by remember { mutableStateOf("") }
    var parts by remember { mutableStateOf(emptyList<String>()) }
    var fieldToken by remember { mutableStateOf("") }
    var literal by remember { mutableStateOf(fields["literal"] == "true") }
    var literalText by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf("") }

    val searchFocus = remember { FocusRequester() }
    val literalFocus = remember { FocusRequester() }
    val resultsList = remember { MaterialListState() }
    val inputMode = LocalInputModeManager.current

    LaunchedEffect(literal) {
        withFrameNanos { }
        if (literal) literalFocus.requestFocus() else searchFocus.requestFocus()
    }

    val sourcePath = fields["source"].orEmpty()
    val sourceParts = remember(fields["sourceField"]) {
        fields["sourceField"].orEmpty().split('/').filter { it.isNotEmpty() }
    }

    var result by remember { mutableStateOf(ReferenceChoicesResult()) }
    var sourceDetails by remember { mutableStateOf<TokenDetails?>(null) }

    LaunchedEffect(view?.revision, project.resolver, project.contexts, project.editingSet, fields) {
        val sources = fields["sources"]?.let { raw ->
            runCatching { wireJson.parseToJsonElement(raw).jsonArray.map { it.text() } }.getOrNull()
        }.orEmpty()
        result = session.engine.referenceChoices(
            snapshot = project.history.current,
            source = sourcePath,
            type = fields["type"].orEmpty(),
            sourceField = sourceParts,
            sources = sources,
            resolver = project.resolver,
            contexts = project.contexts,
            layer = project.editingSet,
        )
        sourceDetails = if (sourcePath.isNotEmpty()) {
            session.inspectTokenDetails(sourcePath)
        } else {
            null
        }
    }

    val returnDialog = fields["returnDialog"].orEmpty()
    val closePicker: () -> Unit = {
        if (returnDialog.isNotEmpty()) {
            session.showDialog(dialogFromFormKey(returnDialog))
        } else {
            onDismiss()
        }
    }

    val tokens = result.tokens
    val groups = remember(result.groups) { result.groups.sorted() }
    val current = group.takeIf { it in groups }.orEmpty()
    val choices = remember(tokens, query, current) {
        if (query.isBlank()) {
            if (current.isEmpty()) {
                tokens
            } else {
                tokens.filter {
                    it.path.substringBeforeLast('.', "") == current || it.path.startsWith("$current.")
                }
            }
        } else {
            val terms = query.trim().split(Regex("\\s+"))
            tokens.filter { token -> terms.all { token.path.contains(it, ignoreCase = true) } }
        }
    }

    val chosen = remember(tokens, fieldToken) { tokens.find { it.path == fieldToken } }
    var previousFieldToken by remember { mutableStateOf("") }
    LaunchedEffect(fieldToken) {
        if (fieldToken != previousFieldToken) {
            previousFieldToken = fieldToken
            withFrameNanos { }
            resultsList.focusEntry()
        }
    }

    val selectedToken = remember(tokens, selected) { tokens.find { it.path == selected } }
    val canLink = selectedToken != null && (
        parts.isEmpty() && selectedToken.whole ||
            parts.isNotEmpty() && selectedToken.fields.any { it.field == parts }
        )

    fun apply() {
        try {
            val ownerFields = session.repo.form(owner)
            val details = sourceDetails ?: session.selectedDetails
            val rootText = if (owner == "inline") {
                session.inline?.fields?.get("text").orEmpty()
            } else {
                ownerFields["value"] ?: details?.input ?: session.selected?.input.orEmpty()
            }
            val rootType = ownerFields["type"] ?: details?.type ?: session.selected?.type.orEmpty()
            val args = obj(
                "file" to fields["file"].orEmpty().j(),
                "path" to selected.j(),
                "parts" to parts.j(),
                "sourceField" to sourceParts.j(),
                "type" to rootType.j(),
                "text" to rootText.j(),
                "original" to (details?.value ?: JsonNull),
                "resolved" to (details?.resolved ?: JsonNull),
            )
            val value = if (!literal) {
                session.engine.call(
                    operation = "referenceValue",
                    snapshot = project.history.current,
                    args = args,
                    resolver = project.resolver,
                    contexts = project.contexts,
                    layer = project.editingSet,
                )
            } else {
                session.engine.call(
                    operation = "literalValue",
                    args = JsonObject(
                        args + mapOf(
                            "input" to literalText.j(),
                            "inputType" to fields["type"].orEmpty().j(),
                        ),
                    ),
                )
            }
            if (literal) {
                val isAlias = value is JsonPrimitive && value.isString && value.content.startsWith("{") ||
                    value is JsonObject && value.containsKey("\$ref")
                check(!isAlias) { "Enter a literal value or choose Link token." }
            }
            writeOwnerValue(session, owner, value.text())
            if (owner.isNotEmpty() && owner != "inline") {
                session.repo.setField(owner, "valueMode", "fields", edited = false)
            }
            closePicker()
        } catch (failure: Exception) {
            problem = failure.message ?: "Enter a valid value."
        }
    }

    Modal(
        title = if (literal) "Enter a value" else "Link token",
        close = closePicker,
        confirmLabel = if (literal) "Use value" else "Link token",
        enabled = if (literal) literalText.isNotBlank() else canLink,
        onConfirm = { apply() },
        wide = !literal,
        modifier = Modifier.onPreviewKeyEvent { event ->
            val confirmShortcut = event.type == KeyEventType.KeyDown &&
                (event.isCtrlPressed || event.isMetaPressed) &&
                event.key == Key.Enter
            val canConfirm = if (literal) literalText.isNotBlank() else canLink
            if (confirmShortcut && canConfirm) {
                apply()
                true
            } else {
                false
            }
        },
        leading = {
            ActionButton(if (literal) "Choose token" else "Enter value") {
                literal = !literal
                problem = ""
            }
        },
    ) {
        if (literal) {
            Field(
                label = "Value",
                value = literalText,
                change = {
                    literalText = it
                    problem = ""
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(literalFocus)
                    .testTag("literal-value"),
                singleLine = false,
            )
            Text(
                "Enter a ${fields["type"].orEmpty().ifBlank { "token" }} value.",
                style = MaterialTheme.typography.bodySmall,
            )
        } else {
            DenseField(
                label = "Search tokens",
                value = query,
                change = {
                    query = it
                    fieldToken = ""
                    selected = ""
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(searchFocus)
                    .onPreviewKeyEvent { event ->
                        if (event.type == KeyEventType.KeyDown &&
                            event.key == Key.DirectionDown &&
                            choices.isNotEmpty()
                        ) {
                            inputMode.requestInputMode(InputMode.Keyboard)
                            resultsList.focusEntry()
                            true
                        } else {
                            false
                        }
                    },
                leading = { Symbol("search") },
            )

            Row(
                Modifier
                    .fillMaxWidth()
                    .height(400.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp)),
            ) {
                GroupList(
                    label = "Token groups",
                    groups = groups,
                    selected = current,
                    collapsed = collapsed,
                    toggle = { path ->
                        collapsed = if (path in collapsed) collapsed - path else collapsed + path
                    },
                    select = { path ->
                        group = path
                        query = ""
                        fieldToken = ""
                        selected = ""
                    },
                    modifier = Modifier.width(250.dp).fillMaxHeight(),
                    tagPrefix = "reference-group",
                )
                VerticalDivider()
                Column(Modifier.weight(1f).fillMaxHeight().testTag("reference-results")) {
                    Text(
                        text = chosen?.path ?: current.ifBlank { "All tokens" },
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                            .padding(horizontal = 8.dp, vertical = 4.dp),
                        style = MaterialTheme.typography.bodySmall,
                    )
                    if (chosen != null) {
                        ActionButton("Back to tokens", "arrow_back") { fieldToken = "" }
                    }

                    if (chosen != null) {
                        val fieldChoices = chosen.fields
                        val selectedIndex = fieldChoices
                            .indexOfFirst { selected == fieldToken && parts == it.field }
                            .takeIf { it >= 0 }
                        MaterialLazyActionList(
                            label = "Token fields",
                            rowCount = fieldChoices.size,
                            modifier = Modifier.weight(1f).fillMaxWidth(),
                            state = resultsList,
                            selectedIndex = selectedIndex,
                            singleSelection = true,
                        ) {
                            itemsIndexed(
                                items = fieldChoices,
                                key = { _, field -> field.field.joinToString("/") },
                            ) { index, field ->
                                MaterialListRowScope(index) {
                                    val path = field.field
                                    val checked = selected == fieldToken && parts == path
                                    val choose = {
                                        selected = fieldToken
                                        parts = path
                                    }
                                    ListItem(
                                        selected = checked,
                                        onClick = choose,
                                        modifier = Modifier
                                            .materialListAction(selected = checked, onActivate = choose)
                                            .testTag("reference-field-" + path.joinToString("/")),
                                        leadingContent = { RadioButton(checked, onClick = null) },
                                        supportingContent = {
                                            Text(field.display.ifEmpty { field.value.toString() }, maxLines = 1)
                                        },
                                    ) {
                                        Text(path.joinToString(" · "))
                                    }
                                }
                            }
                        }
                    } else {
                        val hasFields = remember(choices) { choices.any { it.fields.isNotEmpty() } }
                        val selectedIndex = remember(choices, selected) {
                            choices.indexOfFirst { it.path == selected }.takeIf { it >= 0 }
                        }
                        MaterialLazyActionList(
                            label = "Compatible tokens",
                            rowCount = choices.size,
                            modifier = Modifier.weight(1f).fillMaxWidth(),
                            state = resultsList,
                            selectedIndex = selectedIndex,
                            singleSelection = true,
                            multiAction = hasFields,
                        ) {
                            itemsIndexed(
                                items = choices,
                                key = { _, token -> token.path },
                            ) { index, token ->
                                MaterialListRowScope(index) {
                                    val path = token.path
                                    val whole = token.whole
                                    val checked = selected == path && parts.isEmpty()
                                    val label: @Composable () -> Unit = {
                                        Text(
                                            text = path.substringAfterLast('.'),
                                            fontFamily = LocalCodeFont.current,
                                            style = MaterialTheme.typography.bodySmall,
                                        )
                                    }
                                    val preview: @Composable () -> Unit = {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            if (token.swatch.size == 3) {
                                                val swatchColor = Color(
                                                    red = token.swatch[0].toFloat().coerceIn(0f, 1f),
                                                    green = token.swatch[1].toFloat().coerceIn(0f, 1f),
                                                    blue = token.swatch[2].toFloat().coerceIn(0f, 1f),
                                                )
                                                Box(
                                                    Modifier
                                                        .size(12.dp)
                                                        .background(swatchColor, CircleShape)
                                                        .border(
                                                            1.dp,
                                                            MaterialTheme.colorScheme.outlineVariant,
                                                            CircleShape,
                                                        ),
                                                )
                                            }
                                            Spacer(Modifier.width(6.dp))
                                            Text(
                                                text = token.display,
                                                style = MaterialTheme.typography.bodySmall,
                                                maxLines = 1,
                                                fontFamily = LocalCodeFont.current,
                                            )
                                        }
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        val choose = {
                                            if (whole) {
                                                selected = path
                                                parts = emptyList()
                                            } else {
                                                fieldToken = path
                                            }
                                        }
                                        val primary = Modifier
                                            .weight(1f)
                                            .materialListAction(selected = selected == path, onActivate = choose)
                                            .testTag("reference-token-$path")
                                        if (whole) {
                                            ListItem(
                                                selected = checked,
                                                onClick = choose,
                                                modifier = primary,
                                                leadingContent = { RadioButton(checked, onClick = null) },
                                                trailingContent = preview,
                                                content = label,
                                            )
                                        } else {
                                            ListItem(
                                                onClick = choose,
                                                modifier = primary.semantics {
                                                    if (selected == path) {
                                                        stateDescription = "Contains selected field"
                                                    }
                                                },
                                                leadingContent = {
                                                    Symbol(if (selected == path) "check" else "tune")
                                                },
                                                trailingContent = preview,
                                                content = label,
                                            )
                                        }
                                        if (token.fields.isNotEmpty()) {
                                            ActionIcon("chevron_right", "Choose field of $path") {
                                                fieldToken = path
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if (choices.isEmpty() && chosen == null) {
                        Text(
                            text = "No compatible tokens in this group.",
                            modifier = Modifier.padding(16.dp),
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
            }

            Text(
                text = "${fields["type"].orEmpty().ifBlank { "All" }} tokens",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (problem.isNotBlank()) {
            Text(problem, color = MaterialTheme.colorScheme.error)
        }
    }
}
