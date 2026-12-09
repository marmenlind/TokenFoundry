@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.lindstruct.foundry.feature.tokens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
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
import androidx.compose.ui.text.style.TextOverflow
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
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.designsystem.Symbol
import com.lindstruct.foundry.designsystem.materialListAction
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.dialogFromFormKey
import com.lindstruct.foundry.engine.runtime.ColorMath
import com.lindstruct.foundry.model.ReferenceChoicesResult
import com.lindstruct.foundry.model.TokenDetails
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.prettyJson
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
    var literal by remember(fields["literal"], fields["owner"], fields["sourceField"]) {
        mutableStateOf(fields["literal"] == "true")
    }
    var literalType by remember(fields["type"]) { mutableStateOf(fields["type"].orEmpty()) }
    var literalText by remember(fields["owner"], fields["sourceField"]) { mutableStateOf("") }
    var literalColor by remember(fields["source"], fields["type"]) {
        mutableStateOf(
            obj(
                "colorSpace" to "srgb".j(),
                "components" to JsonArray(listOf(JsonPrimitive(0), JsonPrimitive(0), JsonPrimitive(0))),
            ),
        )
    }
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
            val rootType = if (literal && sourceParts.isEmpty() && literalType.isNotEmpty()) {
                literalType
            } else {
                ownerFields["type"] ?: details?.type ?: session.selected?.type.orEmpty()
            }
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
                            "inputType" to literalType.ifEmpty { fields["type"].orEmpty() }.j(),
                        ),
                    ),
                )
            }
            if (literal) {
                val checkedEl = if (sourceParts.isEmpty()) {
                    value
                } else {
                    var sub: JsonElement? = value
                    for (seg in sourceParts) {
                        sub = when (sub) {
                            is JsonObject -> sub[seg]
                            is JsonArray -> seg.toIntOrNull()?.let { sub.getOrNull(it) }
                            else -> null
                        }
                    }
                    sub
                }
                val isAlias = checkedEl is JsonPrimitive && checkedEl.isString && checkedEl.content.startsWith("{") ||
                    checkedEl is JsonObject && checkedEl.containsKey("\$ref")
                check(!isAlias) { "Enter a literal value or choose Link token." }
                if (sourceParts.isEmpty() &&
                    owner.isNotEmpty() &&
                    owner != "inline" &&
                    literalType != fields["type"].orEmpty()
                ) {
                    session.repo.setField(owner, "type", literalType)
                }
            }
            val nextText = if (sourceParts.isEmpty()) {
                val formatted = runCatching {
                    session.engine.call(
                        operation = "displayValue",
                        args = obj("type" to rootType.j(), "value" to value),
                    ).text()
                }.getOrNull()
                formatted ?: if (value is JsonObject || value is JsonArray) {
                    prettyJson.encodeToString(JsonElement.serializer(), value)
                } else {
                    value.text()
                }
            } else if (value is JsonObject || value is JsonArray) {
                prettyJson.encodeToString(JsonElement.serializer(), value)
            } else {
                value.text()
            }
            writeOwnerValue(session, owner, nextText)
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
            fun applyColorChoice(nextColor: JsonObject) {
                literalColor = nextColor
                val hex = if (nextColor.string("colorSpace") == "srgb" && nextColor["alpha"] == null) {
                    ColorMath.colorHex(nextColor)
                } else {
                    null
                }
                literalText = hex ?: prettyJson.encodeToString(JsonElement.serializer(), nextColor)
                problem = ""
            }
            if (sourceParts.isEmpty()) {
                SelectField(
                    label = "Token type",
                    value = literalType,
                    options = listOf("" to "From group or linked token") + tokenTypes.map { it to it },
                    change = { next ->
                        literalType = next
                        problem = ""
                    },
                    outlined = true,
                )
            }
            if (literalType == "color") {
                val resolvedColorObj = (sourceDetails?.resolved as? JsonObject)?.takeIf {
                    it.containsKey("colorSpace") && it["components"] is JsonArray
                }
                val currentSpace = literalColor.string("colorSpace").ifEmpty { "srgb" }
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    SelectField(
                        label = "Color space",
                        value = currentSpace,
                        options = ColorMath.colorSpaces.entries.map { (key, def) -> key to def.name },
                        change = { space ->
                            val converted = ColorMath.convertColor(literalColor, space)
                            if (converted != null) {
                                val nextMap = LinkedHashMap(literalColor)
                                nextMap["colorSpace"] = space.j()
                                nextMap["components"] = converted.components
                                if (space != "srgb") nextMap.remove("hex")
                                applyColorChoice(JsonObject(nextMap))
                            }
                        },
                        modifier = Modifier.weight(1f),
                    )
                    ColorPickerButton(session, literalColor) { next -> applyColorChoice(next) }
                }
                if (currentSpace != "srgb") {
                    val spaceDef = ColorMath.colorSpace(currentSpace)
                    val labels = spaceDef?.components ?: listOf("Component 1", "Component 2", "Component 3")
                    val comps = (literalColor["components"] as? JsonArray).orEmpty()
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        labels.forEachIndexed { idx, label ->
                            val raw = (comps.getOrNull(idx) as? JsonPrimitive)?.content.orEmpty()
                            var channelDraft by remember(currentSpace, idx) { mutableStateOf(raw) }
                            LaunchedEffect(raw) {
                                val nextNum = raw.toDoubleOrNull()
                                val draftNum = channelDraft.toDoubleOrNull()
                                if (nextNum == null || draftNum == null || kotlin.math.abs(draftNum - nextNum) > 1e-6) {
                                    channelDraft = raw
                                }
                            }
                            DenseField(
                                label = label,
                                value = channelDraft,
                                change = { text ->
                                    channelDraft = text
                                    text.toDoubleOrNull()?.takeIf { it.isFinite() }?.let { num ->
                                        val nextComps = MutableList(3) { i -> comps.getOrNull(i) ?: JsonPrimitive(0) }
                                        nextComps[idx] = JsonPrimitive(num)
                                        val nextMap = LinkedHashMap(literalColor)
                                        nextMap["components"] = JsonArray(nextComps)
                                        nextMap.remove("hex")
                                        applyColorChoice(JsonObject(nextMap))
                                    }
                                },
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }
                if (resolvedColorObj != null && literalText.isEmpty()) {
                    ActionButton("Use resolved value") { applyColorChoice(resolvedColorObj) }
                }
            }
            Field(
                label = "Value",
                value = literalText,
                change = { next ->
                    literalText = next
                    if (literalType == "color") {
                        try {
                            val parsed = wireJson.parseToJsonElement(next)
                            if (parsed is JsonObject && parsed.containsKey("colorSpace")) literalColor = parsed
                        } catch (_: Exception) {
                        }
                    }
                    problem = ""
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(literalFocus)
                    .testTag("literal-value"),
                singleLine = false,
            )
            Text(
                "Enter a ${literalType.ifBlank { "token" }} value.",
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
                    .background(MaterialTheme.colorScheme.surfaceContainer)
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
                Column(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .background(MaterialTheme.colorScheme.surfaceContainer)
                        .testTag("reference-results"),
                ) {
                    Text(
                        text = chosen?.path ?: current.ifBlank { "All tokens" },
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    HorizontalDivider()
                    if (chosen != null) {
                        ActionButton(
                            "Back to tokens",
                            "arrow_back",
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        ) { fieldToken = "" }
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
                                        colors = ListItemDefaults.colors(
                                            containerColor = if (checked) {
                                                MaterialTheme.colorScheme.secondaryContainer
                                            } else {
                                                Color.Transparent
                                            },
                                        ),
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
                                    HorizontalDivider(
                                        color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f),
                                    )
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
                                                softWrap = false,
                                                overflow = TextOverflow.Ellipsis,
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
                                                colors = ListItemDefaults.colors(
                                                    containerColor = if (checked) {
                                                        MaterialTheme.colorScheme.secondaryContainer
                                                    } else {
                                                        Color.Transparent
                                                    },
                                                ),
                                                modifier = primary,
                                                leadingContent = { RadioButton(checked, onClick = null) },
                                                trailingContent = preview,
                                                content = label,
                                            )
                                        } else {
                                            ListItem(
                                                onClick = choose,
                                                colors = ListItemDefaults.colors(
                                                    containerColor = if (selected == path) {
                                                        MaterialTheme.colorScheme.secondaryContainer
                                                    } else {
                                                        Color.Transparent
                                                    },
                                                ),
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
