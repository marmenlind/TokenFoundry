package com.lindstruct.foundry.feature.tokens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.CodeText
import com.lindstruct.foundry.designsystem.ConnectedChoices
import com.lindstruct.foundry.designsystem.DenseField
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.runtime.firstValidationIssue
import com.lindstruct.foundry.engine.runtime.fontWeightKeywords
import com.lindstruct.foundry.engine.runtime.lineCapKeywords
import com.lindstruct.foundry.engine.runtime.strokeStyleKeywords
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.TokenDetails
import com.lindstruct.foundry.model.defaultValue
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.prettyJson
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.tokenTypes
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject

/** Side inspector showing token metadata, structured value editor, origins, and relationships. */
@Composable
fun TokenInspector(session: FoundrySession, modifier: Modifier = Modifier) {
    val summary = session.selected
    val closeFocus = remember { FocusRequester() }
    LaunchedEffect(session.focusTarget) {
        if (session.focusTarget == "inspector") {
            closeFocus.requestFocus()
            session.focusTarget = null
        }
    }

    Column(modifier.testTag("token-inspector")) {
        Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Token details", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
            ActionIcon(
                name = "close",
                label = "Close inspector",
                modifier = Modifier.focusRequester(closeFocus),
                action = session::hideInspector,
            )
        }
        if (summary == null) {
            Text(
                text = "Select a token to inspect its value, source and references.",
                modifier = Modifier.padding(16.dp),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            return
        }

        val project = session.repo.project
        val view = session.repo.view
        var fallbackDetails by remember(summary.path) { mutableStateOf<TokenDetails?>(null) }
        LaunchedEffect(summary.path, view?.revision, project?.editingSet, project?.contexts) {
            fallbackDetails = if (session.selectedDetails?.path != summary.path) {
                session.inspectTokenDetails(summary.path)
            } else {
                null
            }
        }
        val details = session.selectedDetails?.takeIf { it.path == summary.path } ?: fallbackDetails

        val kind = "inspector:" + summary.path
        val fields = session.repo.form(kind)
        val type = fields["type"] ?: summary.type
        val text = fields["value"] ?: summary.input
        val description = fields["description"] ?: summary.description
        val name = fields["name"] ?: summary.path.substringAfterLast('.')
        val invalid = remember(summary.path) { mutableStateMapOf<String, Boolean>() }
        val originalValue = details?.value ?: JsonNull

        var candidate by remember(summary.path) { mutableStateOf<JsonElement?>(null) }
        LaunchedEffect(text, type, originalValue) {
            candidate = runCatching {
                session.engine.call(
                    operation = "inputValue",
                    args = obj("text" to text.j(), "type" to type.j(), "original" to originalValue),
                )
            }.getOrNull()
        }

        val valueDirty = if (details != null) candidate != details.value else text != summary.input
        val dirty = name != summary.path.substringAfterLast('.') ||
            type != summary.type ||
            valueDirty ||
            description != summary.description

        val knownPaths = remember(view?.revision) {
            view?.rows?.mapTo(HashSet()) { it.path } ?: emptySet()
        }

        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    summary.path,
                    Modifier.weight(1f),
                    fontFamily = LocalCodeFont.current,
                    style = MaterialTheme.typography.bodyMedium,
                )
                ActionIcon("content_copy", "Copy token path") {
                    session.repo.perform { session.platform.writeClipboard(summary.path) }
                }
            }
            Text("Definition in", style = MaterialTheme.typography.bodySmall)
            ActionButton(summary.file) { openSourceDialog(session, summary.file) }

            DenseField(
                label = "Token name",
                value = name,
                change = { session.repo.setField(kind, "name", it) },
                modifier = Modifier.fillMaxWidth(),
            )
            SelectField(
                label = "Token type",
                value = type,
                options = listOf("" to "From group or linked token") + tokenTypes.map { it to it },
                change = { next ->
                    session.repo.setField(kind, "type", next)
                    if (next != type && next.isNotEmpty()) {
                        val trimmedText = text.trim()
                        val isAliasInput = trimmedText.startsWith("{") ||
                            (candidate is JsonObject && candidate?.jsonObject?.containsKey("\$ref") == true)
                        val compatible = isAliasInput ||
                            (candidate != null && firstValidationIssue(next, candidate, allowReferences = true) == null)
                        if (trimmedText.isEmpty() || !compatible) {
                            session.repo.setField(kind, "value", defaultValue(next))
                        }
                    }
                },
                outlined = true,
            )
            ValueEditor(
                session = session,
                owner = kind,
                type = type,
                text = text,
                original = originalValue,
                write = { session.repo.setField(kind, "value", it) },
                invalid = invalid,
                resolvedHint = summary.resolvedInput,
                resolvedSwatch = summary.swatch,
                resolvedValue = details?.resolved,
            )
            DenseField(
                label = "Token description",
                value = description,
                change = { session.repo.setField(kind, "description", it) },
                modifier = Modifier.fillMaxWidth().testTag("inspector-description"),
            )
            ActionButton("Edit token metadata", "tune") {
                session.showDialog(
                    DialogState.Metadata,
                    mapOf("path" to summary.path, "file" to summary.file),
                )
            }
            if (summary.inherited) {
                Text("Inherited definition", style = MaterialTheme.typography.bodySmall)
            }
            if (summary.overrides) {
                ActionButton("Revert override") {
                    session.reviews.prepare("removeOverride", obj("path" to summary.path.j()))
                }
            }
            val resolverConfig = view?.resolvers?.find { it.file == project?.resolver }
            if (resolverConfig != null && project?.editingSet.isNullOrEmpty()) {
                val contextOverrides = resolverConfig.modifiers.mapNotNull { mod ->
                    val chosenCtx = project?.contexts?.get(mod.name) ?: mod.defaultContext
                    val ctxFile = chosenCtx.takeIf { it.isNotEmpty() }
                        ?.let { mod.sources[it]?.firstOrNull() }
                        ?.takeIf { it.isNotEmpty() && it != summary.file }
                    if (ctxFile != null) Triple(mod.name, chosenCtx, ctxFile) else null
                }
                contextOverrides.forEach { (modName, chosenCtx, ctxFile) ->
                    ActionButton("Override in $modName / $chosenCtx", "layers") {
                        session.reviews.prepare(
                            "overrideInContext",
                            obj(
                                "path" to summary.path.j(),
                                "modifier" to modName.j(),
                                "context" to chosenCtx.j(),
                                "file" to ctxFile.j(),
                            ),
                        )
                    }
                }
            }
            if (summary.issue.isNotEmpty()) {
                Text(summary.issue, color = MaterialTheme.colorScheme.error)
            }

            val origins = details?.origins.orEmpty()
            if (origins.isNotEmpty()) {
                HorizontalDivider()
                Text("Where this value comes from", style = MaterialTheme.typography.titleMedium)
                MaterialActionList("Value origins", rowCount = origins.size) {
                    origins.reversed().forEachIndexed { index, origin ->
                        val prefix = if (index == 0) "Current value" else "Earlier value"
                        val parts = listOf(origin.file, origin.set, origin.context)
                            .filter { it.isNotBlank() }
                            .joinToString(" · ")
                        val originLabel = if (parts.isEmpty()) prefix else "$prefix · $parts"
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(originLabel, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                            ActionIcon("north_east", "Open source for $originLabel") {
                                openSourceDialog(session, origin.file)
                            }
                        }
                    }
                }
            }

            HorizontalDivider()
            Text("Token relationships", style = MaterialTheme.typography.titleMedium)
            RelationshipSection(
                session = session,
                title = "References",
                knownPaths = knownPaths,
                entries = details?.references.orEmpty().map { edge ->
                    val label = edge.target.ifBlank { edge.text }
                    val detail = edge.text.takeUnless { it == "{${edge.target}}" }.orEmpty()
                    Triple(label, edge.target, detail)
                },
            )
            RelationshipSection(
                session = session,
                title = "Direct consumers",
                knownPaths = knownPaths,
                entries = details?.consumers?.direct.orEmpty().map { Triple(it, it, "") },
            )
            RelationshipSection(
                session = session,
                title = "Downstream consumers",
                knownPaths = knownPaths,
                entries = details?.consumers?.downstream.orEmpty().map { Triple(it, it, "") },
            )
        }

        Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.End) {
            ActionButton("Reset", enabled = dirty || fields.isNotEmpty()) {
                session.repo.updateProject { it.copy(forms = it.forms - kind) }
                invalid.clear()
            }
            ActionButton(
                label = "Review changes",
                filled = true,
                enabled = dirty &&
                    candidate != null &&
                    !session.repo.busy &&
                    invalid.values.none { it },
            ) {
                val prefix = summary.path.substringBeforeLast('.', "")
                val nextPath = listOf(prefix, name).filter { it.isNotEmpty() }.joinToString(".")
                session.reviews.prepare(
                    operation = "edit",
                    args = obj(
                        "path" to summary.path.j(),
                        "to" to nextPath.takeIf { it != summary.path }?.j(),
                        "file" to summary.file.j(),
                        "type" to type.j(),
                        "value" to text.j(),
                        "description" to description.j(),
                    ),
                    finalAction = "inspector:$kind",
                )
            }
        }
    }
}

@Composable
private fun RelationshipSection(
    session: FoundrySession,
    title: String,
    knownPaths: Set<String>,
    entries: List<Triple<String, String, String>>,
) {
    val sectionTag = "relationships-" + title.lowercase().replace(' ', '-')
    Column(
        Modifier.fillMaxWidth().testTag(sectionTag),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text("$title (${entries.size})", style = MaterialTheme.typography.bodyMedium)
        MaterialActionList("$title (${entries.size})", rowCount = entries.size) {
            entries.forEach { (label, target, detail) ->
                ActionButton(
                    label = label,
                    icon = "arrow_forward",
                    enabled = target.isNotBlank() && target in knownPaths,
                    modifier = Modifier
                        .testTag("relationship-$target")
                        .semantics { if (detail.isNotBlank()) contentDescription = "$label · $detail" },
                    action = { session.select(target) },
                )
                if (detail.isNotBlank()) {
                    Text(detail, style = MaterialTheme.typography.bodySmall, fontFamily = LocalCodeFont.current)
                }
            }
        }
    }
}

/** Shared value editor supporting structured fields, aliases, color pickers, and raw JSON. */
@Composable
fun ValueEditor(
    session: FoundrySession,
    owner: String,
    type: String,
    text: String,
    original: JsonElement,
    write: (String) -> Unit,
    invalid: MutableMap<String, Boolean>,
    resolvedHint: String = "",
    resolvedSwatch: List<Double> = emptyList(),
    resolvedValue: JsonElement? = null,
) {
    val fields = session.repo.form(owner)
    val json = fields["valueMode"] == "json"
    var parsed by remember(owner) { mutableStateOf<JsonElement?>(null) }
    var parsedText by remember(owner) { mutableStateOf("") }
    LaunchedEffect(text, type, original) {
        parsed = runCatching {
            session.engine.call(
                operation = "inputValue",
                args = obj("text" to text.j(), "type" to type.j(), "original" to original),
            )
        }.getOrNull()
        parsedText = text
    }

    val linkFocus = remember { FocusRequester() }
    val literalFocus = remember { FocusRequester() }
    var returnFromLiteral by remember { mutableStateOf(false) }
    fun isAliasValue(element: JsonElement?): Boolean =
        element is JsonPrimitive && element.isString && element.content.startsWith("{") ||
            element is JsonObject && element.containsKey("\$ref")

    val currentParsed = parsed
    val alias = isAliasValue(currentParsed)

    LaunchedEffect(session.dialog, returnFromLiteral, parsedText) {
        if (session.dialog == null && returnFromLiteral && parsedText == text) {
            withFrameNanos { }
            if (isAliasValue(parsed) && !json) literalFocus.requestFocus() else linkFocus.requestFocus()
            returnFromLiteral = false
        }
    }

    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            "Value",
            style = MaterialTheme.typography.titleMedium,
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.weight(1f),
        )
        ActionIcon("link", "Link token", modifier = Modifier.focusRequester(linkFocus)) {
            openValueReference(session, owner, type)
        }
        ConnectedChoices(
            label = "Value format",
            selected = if (json) "json" else "fields",
            options = listOf("fields" to "Fields", "json" to "JSON"),
            change = { next ->
                val wantJson = next == "json"
                if (wantJson == json) return@ConnectedChoices
                if (wantJson) {
                    session.repo.setField(owner, "valueMode", "json", edited = false)
                    invalid.remove("json")
                    if (currentParsed != null) {
                        session.repo.setField(
                            owner,
                            "value",
                            prettyJson.encodeToString(JsonElement.serializer(), currentParsed),
                            edited = false,
                        )
                    }
                } else {
                    val parsedJson = runCatching {
                        com.lindstruct.foundry.model.wireJson.parseToJsonElement(text)
                    }.getOrNull() ?: currentParsed
                    session.repo.setField(owner, "valueMode", "fields", edited = false)
                    invalid.remove("json")
                    if (parsedJson != null && parsedJson != JsonNull) {
                        val formatted = runCatching {
                            session.engine.call(
                                operation = "displayValue",
                                args = obj("type" to type.j(), "value" to parsedJson),
                            ).text()
                        }.getOrNull()
                        if (formatted != null) {
                            session.repo.setField(owner, "value", formatted, edited = false)
                        }
                    }
                }
            },
            modifier = Modifier.width(124.dp),
        )
    }

    val enumChoices = when (type) {
        "dimensionUnit" -> listOf("px", "rem", "dp", "sp")
        "durationUnit" -> listOf("ms", "s")
        "lineCap" -> listOf("butt", "round", "square")
        "colorSpace" -> listOf(
            "srgb", "srgb-linear", "hsl", "hwb", "lab", "lch", "oklab",
            "oklch", "display-p3", "a98-rgb", "prophoto-rgb", "rec2020", "xyz-d65", "xyz-d50",
        )
        else -> null
    }

    when {
        !json && enumChoices != null -> {
            SelectField("Value", text, enumChoices.map { it to it }, write)
        }
        !json && type == "boolean" -> {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(text == "true", { write(it.toString()) })
                Text("Value")
            }
        }
        json -> {
            val jsonValid = remember(text) {
                runCatching { com.lindstruct.foundry.model.wireJson.parseToJsonElement(text) }.isSuccess
            }
            LaunchedEffect(jsonValid) {
                if (jsonValid) invalid.remove("json") else invalid["json"] = true
            }
            Field(
                label = "Token value JSON",
                value = text,
                change = write,
                modifier = Modifier.fillMaxWidth().testTag("token-value"),
                singleLine = false,
                error = !jsonValid,
            )
            if (!jsonValid) {
                Text(
                    "Enter valid JSON.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error,
                )
            }
        }
        alias -> {
            DenseField(
                label = "Token value",
                value = text,
                change = write,
                modifier = Modifier.fillMaxWidth().testTag("token-value"),
                linkHighlight = true,
                trailing = {
                    ActionIcon("link", "Change linked token") {
                        openValueReference(session, owner, type)
                    }
                },
            )
            if (resolvedHint.isNotBlank()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        "Resolved",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (resolvedSwatch.size == 3) {
                        val swatchColor = Color(
                            red = resolvedSwatch[0].toFloat().coerceIn(0f, 1f),
                            green = resolvedSwatch[1].toFloat().coerceIn(0f, 1f),
                            blue = resolvedSwatch[2].toFloat().coerceIn(0f, 1f),
                        )
                        Box(
                            Modifier
                                .size(12.dp)
                                .background(swatchColor, CircleShape)
                                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape),
                        )
                    }
                    Text(
                        resolvedHint,
                        fontFamily = LocalCodeFont.current,
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            ActionButton("Enter a value", modifier = Modifier.focusRequester(literalFocus)) {
                returnFromLiteral = true
                openValueReference(session, owner, type, literal = true)
            }
        }
        !json && type == "strokeStyle" -> {
            val isDashed = currentParsed is JsonObject
            ConnectedChoices(
                label = "Stroke kind",
                selected = if (isDashed) "dashed" else "keyword",
                options = listOf("keyword" to "Keyword", "dashed" to "Dash pattern"),
                change = { mode ->
                    if (mode == "dashed" && !isDashed) {
                        write(
                            prettyJson.encodeToString(
                                JsonElement.serializer(),
                                obj(
                                    "dashArray" to JsonArray(listOf(obj("value" to 4.j(), "unit" to "px".j()))),
                                    "lineCap" to "round".j(),
                                ),
                            ),
                        )
                    } else if (mode == "keyword" && isDashed) {
                        write("solid")
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
            if (isDashed) {
                StructuredValue(
                    session = session,
                    value = currentParsed,
                    path = "value",
                    change = { write(prettyJson.encodeToString(JsonElement.serializer(), it)) },
                    invalid = invalid,
                    rootType = type,
                    owner = owner,
                    resolvedRoot = resolvedValue,
                )
            } else {
                val selectedKeyword = text.takeIf { it in strokeStyleKeywords } ?: "solid"
                SelectField(
                    label = "Stroke style",
                    value = selectedKeyword,
                    options = strokeStyleKeywords.sorted().map { it to it },
                    change = write,
                )
            }
        }
        !json && type == "fontWeight" -> {
            val presets = listOf(
                "100" to "100 (Thin)",
                "200" to "200 (Extra Light)",
                "300" to "300 (Light)",
                "400" to "400 (Regular)",
                "500" to "500 (Medium)",
                "600" to "600 (Semi Bold)",
                "700" to "700 (Bold)",
                "800" to "800 (Extra Bold)",
                "900" to "900 (Black)",
            ) + fontWeightKeywords.sorted().map { it to it }
            Field(
                label = "Font weight",
                value = text,
                change = write,
                modifier = Modifier.fillMaxWidth().testTag("token-value"),
            )
            SelectField(
                label = "Weight preset",
                value = presets.firstOrNull { it.first == text.trim() }?.first.orEmpty(),
                options = listOf("" to "Custom ($text)") + presets,
                change = { if (it.isNotEmpty()) write(it) },
            )
        }
        currentParsed is JsonObject || currentParsed is JsonArray -> {
            if (type == "fontFamily" && currentParsed is JsonArray) {
                ActionButton("Use single font name") {
                    val first = (currentParsed.firstOrNull() as? JsonPrimitive)?.content ?: "sans-serif"
                    write(first)
                }
            } else if (type == "shadow" && currentParsed is JsonObject) {
                ActionButton("Convert to multi-layer shadow") {
                    write(prettyJson.encodeToString(JsonElement.serializer(), JsonArray(listOf(currentParsed))))
                }
            } else if (type == "shadow" && currentParsed is JsonArray && currentParsed.size == 1) {
                ActionButton("Use single shadow layer") {
                    write(prettyJson.encodeToString(JsonElement.serializer(), currentParsed.first()))
                }
            }
            StructuredValue(
                session = session,
                value = currentParsed,
                path = "value",
                change = { write(prettyJson.encodeToString(JsonElement.serializer(), it)) },
                invalid = invalid,
                rootType = type.ifEmpty { session.selected?.type.orEmpty() },
                owner = owner,
                resolvedRoot = resolvedValue,
            )
        }
        else -> {
            if (type == "fontFamily") {
                ActionButton("Use fallback font list") {
                    val primary = text.trim().ifEmpty { "sans-serif" }
                    write(
                        prettyJson.encodeToString(
                            JsonElement.serializer(),
                            JsonArray(listOf(JsonPrimitive(primary), JsonPrimitive("sans-serif"))),
                        ),
                    )
                }
            }
            Field(
                label = if (type == "number") "Number" else "Token value",
                value = text,
                change = write,
                modifier = Modifier.fillMaxWidth().testTag("token-value"),
            )
        }
    }
}

/** Recursive structured value editor for composite DTCG token types. */
@Composable
fun StructuredValue(
    session: FoundrySession,
    value: JsonElement,
    path: String,
    change: (JsonElement) -> Unit,
    invalid: MutableMap<String, Boolean>,
    depth: Int = 0,
    rootType: String = "",
    owner: String = "",
    resolvedRoot: JsonElement? = null,
) {
    if (value is JsonObject && value.containsKey("colorSpace")) {
        ColorFields(session, owner, value, path, change, invalid)
        return
    }
    if (depth > 8) {
        CodeText(value.toString())
        return
    }

    val effectiveRootType = session.repo.form(owner)["type"] ?: rootType
    val parts = if (depth == 0) emptyList() else path.removePrefix("value/").split('/')
    var fieldType by remember(effectiveRootType, path) { mutableStateOf<String?>(null) }
    LaunchedEffect(effectiveRootType, parts) {
        fieldType = if (parts.isEmpty()) {
            effectiveRootType.takeIf { it.isNotEmpty() }
        } else {
            runCatching {
                session.engine.call(
                    operation = "referenceFieldType",
                    args = obj("type" to effectiveRootType.j(), "parts" to parts.j()),
                ).takeUnless { it == JsonNull }?.text()
            }.getOrNull()
        }
    }

    val label = when {
        parts.size == 1 && effectiveRootType == "cubicBezier" -> {
            listOf("X1", "Y1", "X2", "Y2").getOrNull(parts.last().toIntOrNull() ?: -1).orEmpty()
        }
        else -> {
            path.substringAfterLast('/')
                .replace(Regex("([a-z])([A-Z])"), "$1 $2")
                .replaceFirstChar { it.uppercase() }
        }
    }
    val resolvedFieldType = fieldType
    val trailing: (@Composable () -> Unit)? = if (depth > 0 && owner.isNotEmpty() && resolvedFieldType != null) {
        {
            ActionIcon("link", "Link ${label.lowercase()}") {
                openValueReference(session, owner, resolvedFieldType, parts)
            }
        }
    } else {
        null
    }

    val alias = value is JsonObject && value.containsKey("\$ref") ||
        value is JsonPrimitive && value.isString && value.content.startsWith("{")
    if (alias) {
        fun resolvedSubValue(): JsonElement? {
            var cursor = resolvedRoot ?: return null
            for (seg in parts) {
                cursor = when (cursor) {
                    is JsonObject -> cursor[seg] ?: return null
                    is JsonArray -> seg.toIntOrNull()?.let { cursor.getOrNull(it) } ?: return null
                    else -> return null
                }
            }
            return cursor
        }
        DenseField(
            label = label,
            value = value.text(),
            change = {},
            modifier = Modifier.fillMaxWidth(),
            enabled = false,
            trailing = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val unlinkVal = resolvedSubValue()
                        ?: resolvedFieldType?.takeIf { it.isNotEmpty() }?.let { t ->
                            runCatching {
                                session.engine.call(
                                    operation = "inputValue",
                                    args = obj("text" to defaultValue(t).j(), "type" to t.j()),
                                )
                            }.getOrNull()
                        }
                    if (unlinkVal != null) {
                        ActionIcon("close", "Unlink $label") {
                            change(unlinkVal)
                        }
                    }
                    trailing?.invoke()
                }
            },
        )
        return
    }

    if (depth > 0 && (value is JsonObject || value is JsonArray)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
            trailing?.invoke()
        }
    }

    when (value) {
        is JsonObject -> Column(
            Modifier.padding(start = if (depth == 0) 0.dp else 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            value.forEach { (name, child) ->
                if (name == "colorSpace") return@forEach
                StructuredValue(
                    session = session,
                    value = child,
                    path = "$path/$name",
                    change = { change(JsonObject(value + (name to it))) },
                    invalid = invalid,
                    depth = depth + 1,
                    rootType = effectiveRootType,
                    owner = owner,
                    resolvedRoot = resolvedRoot,
                )
            }
            if (value.containsKey("offsetX")) {
                if (!value.containsKey("inset")) {
                    TextButton(onClick = { change(JsonObject(value + ("inset" to JsonPrimitive(false)))) }) {
                        Text("Add inset")
                    }
                } else {
                    TextButton(onClick = { change(JsonObject(value - "inset")) }) {
                        Text("Remove inset")
                    }
                }
            }
        }
        is JsonArray -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val fixed = resolvedFieldType in listOf("cubicBezier", "colorComponents")
            value.forEachIndexed { index, child ->
                if (!fixed) Text("Item ${index + 1}", style = MaterialTheme.typography.labelLarge)
                StructuredValue(
                    session = session,
                    value = child,
                    path = "$path/$index",
                    change = { replacement ->
                        change(JsonArray(value.mapIndexed { i, item -> if (i == index) replacement else item }))
                    },
                    invalid = invalid,
                    depth = depth + 1,
                    rootType = effectiveRootType,
                    owner = owner,
                    resolvedRoot = resolvedRoot,
                )
                if (!fixed && value.size > 1) {
                    Row {
                        ActionIcon("arrow_upward", "Move item ${index + 1} up", index > 0) {
                            val next = value.toMutableList()
                            next.add(index - 1, next.removeAt(index))
                            change(JsonArray(next))
                        }
                        ActionIcon("arrow_downward", "Move item ${index + 1} down", index < value.lastIndex) {
                            val next = value.toMutableList()
                            next.add(index + 1, next.removeAt(index))
                            change(JsonArray(next))
                        }
                    }
                    TextButton(onClick = { change(JsonArray(value.filterIndexed { i, _ -> i != index })) }) {
                        Text("Remove item ${index + 1}")
                    }
                }
            }
            if (!fixed) {
                TextButton(onClick = { change(JsonArray(value + (value.lastOrNull() ?: JsonPrimitive("")))) }) {
                    Text("Add item")
                }
            }
        }
        is JsonPrimitive -> {
            if (path.endsWith("/unit") && value.isString) {
                val parentParts = parts.dropLast(1)
                val parentDuration = effectiveRootType == "duration" ||
                    (effectiveRootType == "transition" && parentParts.lastOrNull() in listOf("duration", "delay"))
                val unitOptions = if (parentDuration || value.content in listOf("ms", "s")) {
                    listOf("ms", "s")
                } else {
                    listOf("px", "rem", "dp", "sp")
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SelectField(
                        label = "Unit",
                        value = value.content,
                        options = unitOptions.map { it to it },
                        change = { change(JsonPrimitive(it)) },
                        modifier = Modifier.weight(1f),
                    )
                    trailing?.invoke()
                }
            } else if (path.endsWith("/lineCap") && value.isString) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SelectField(
                        label = "Line cap",
                        value = value.content,
                        options = lineCapKeywords.sorted().map { it to it },
                        change = { change(JsonPrimitive(it)) },
                        modifier = Modifier.weight(1f),
                    )
                    trailing?.invoke()
                }
            } else if (value.booleanOrNull != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(value.boolean, { change(JsonPrimitive(it)) })
                    Text(label)
                    trailing?.invoke()
                }
            } else {
                var text by remember(value) {
                    mutableStateOf(session.repo.form(owner)["raw:$path"] ?: value.content)
                }
                LaunchedEffect(text, value) {
                    val isComponents = path.contains("/components/")
                    invalid[path] = !value.isString &&
                        text.toDoubleOrNull()?.isFinite() != true &&
                        !(isComponents && text == "none")
                }
                DenseField(
                    label = label,
                    value = text,
                    change = { input ->
                        text = input
                        if (owner.isNotEmpty()) session.repo.setField(owner, "raw:$path", input)
                        val isComponents = path.contains("/components/")
                        val next: JsonElement? = when {
                            isComponents && input == "none" -> JsonPrimitive("none")
                            value.isString && !isComponents -> JsonPrimitive(input)
                            else -> input.toDoubleOrNull()?.takeIf { it.isFinite() }?.let { JsonPrimitive(it) }
                        }
                        invalid[path] = next == null
                        if (next != null) {
                            change(next)
                            if (owner.isNotEmpty()) session.repo.clearField(owner, "raw:$path")
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    error = invalid[path] == true,
                    trailing = trailing,
                )
            }
        }
    }
}
