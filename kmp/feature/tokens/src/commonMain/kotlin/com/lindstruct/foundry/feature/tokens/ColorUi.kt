package com.lindstruct.foundry.feature.tokens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.DenseField
import com.lindstruct.foundry.designsystem.GridCheckbox
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.dialogFormKey
import com.lindstruct.foundry.model.ColorInfo
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.wireJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Opens the reference/value picker dialog for a whole token or structured sub-field. */
fun openValueReference(
    session: FoundrySession,
    owner: String,
    type: String,
    parts: List<String> = emptyList(),
    literal: Boolean = false,
) {
    val sources = if (owner.startsWith("bulk:")) {
        session.selection
    } else {
        listOfNotNull(session.selected?.path)
    }
    val activeDialogKey = session.dialog?.let(::dialogFormKey).orEmpty()
    val inferredFile = session.selected?.file ?: session.repo.form(owner)["file"].orEmpty()
    session.showDialog(
        state = DialogState.ReferencePicker,
        fields = mapOf(
            "owner" to owner,
            "returnDialog" to activeDialogKey,
            "literal" to literal.toString(),
            "type" to type,
            "source" to session.selected?.path.orEmpty(),
            "sources" to sources.j().toString(),
            "sourceField" to parts.joinToString("/"),
            "file" to inferredFile,
        ),
    )
}

/** Converts an sRGB hex color into the color space of [original] and updates its components. */
fun colorFromHex(session: FoundrySession, hex: String, original: JsonObject): JsonObject {
    val rgb = session.engine.call(
        operation = "inputValue",
        args = obj("text" to hex.j(), "type" to "color".j(), "original" to original),
    ).jsonObject
    val converted = if (original.string("colorSpace") == "srgb") {
        rgb
    } else {
        session.engine.call(
            operation = "convertColor",
            args = obj("value" to rgb, "space" to original.getValue("colorSpace")),
        ).jsonObject.getValue("value").jsonObject
    }
    return JsonObject(original + ("components" to converted.getValue("components")))
}

/** Structured color editor supporting color spaces, sRGB hex, per-channel inputs, and opacity. */
@Composable
fun ColorFields(
    session: FoundrySession,
    owner: String,
    value: JsonObject,
    path: String,
    write: (JsonElement) -> Unit,
    invalid: MutableMap<String, Boolean>,
) {
    var info by remember(owner, path) { mutableStateOf<ColorInfo?>(null) }
    LaunchedEffect(value) {
        info = runCatching { session.engine.colorInfo(value) }.getOrNull()
    }

    var conversion by remember(owner, path) { mutableStateOf<JsonObject?>(null) }
    var warning by remember(owner, path) { mutableStateOf("") }
    val prefix = path.removePrefix("value").trim('/').split('/').filter { it.isNotEmpty() }

    fun link(field: String, type: String) {
        openValueReference(session, owner, type, prefix + field.split('/'))
    }

    val currentSpace = value.string("colorSpace")
    val spaces = info?.spaces?.map { it.key to it.name }.orEmpty()
        .ifEmpty { listOf(currentSpace to currentSpace) }

    Row(verticalAlignment = Alignment.CenterVertically) {
        SelectField(
            label = "Color space",
            value = currentSpace,
            options = spaces,
            change = { space ->
                session.repo.safe {
                    val next = session.engine.call(
                        operation = "convertColor",
                        args = obj("value" to value, "space" to space.j()),
                    ).jsonObject
                    conversion = obj(
                        "colorSpace" to value["colorSpace"],
                        "components" to value["components"],
                    )
                    warning = if (next["clipped"] == JsonPrimitive(true)) {
                        "Conversion clipped colors outside the new space."
                    } else {
                        ""
                    }
                    invalid.keys.filter { it.startsWith(path) }.toList().forEach { invalid.remove(it) }
                    session.repo.clearRawFields(owner, path)
                    write(next.getValue("value"))
                }
            },
            modifier = Modifier.weight(1f),
        )
        ActionIcon("link", "Link color space") { link("colorSpace", "colorSpace") }
    }

    if (warning.isNotBlank()) {
        Text(warning, style = MaterialTheme.typography.bodySmall)
    }
    conversion?.let { before ->
        ActionButton("Undo color-space conversion") {
            invalid.clear()
            session.repo.clearRawFields(owner, path)
            write(JsonObject(value + before))
            conversion = null
            warning = ""
        }
    }

    val hex = info?.hex
    if (currentSpace == "srgb") {
        var hexText by remember(hex, value) {
            mutableStateOf(session.repo.form(owner)["raw:$path/hex"] ?: hex.orEmpty())
        }
        LaunchedEffect(hex) { if (hex == null) invalid.remove("$path/hex") }
        DenseField(
            label = "sRGB hex",
            value = if (hex == null) "—" else hexText,
            change = { next ->
                hexText = next
                session.repo.setField(owner, "raw:$path/hex", next)
                val valid = Regex("#[0-9a-fA-F]{6}").matches(next)
                invalid["$path/hex"] = !valid
                if (valid) {
                    write(colorFromHex(session, next, value))
                    session.repo.clearField(owner, "raw:$path/hex")
                }
            },
            modifier = Modifier.fillMaxWidth(),
            enabled = hex != null,
            error = invalid["$path/hex"] == true,
            trailing = { ColorPickerButton(session, value) { write(it) } },
        )
    } else {
        ColorPickerButton(session, value) { write(it) }
    }

    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("Color channels", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
        ActionIcon("link", "Link color channels") { link("components", "colorComponents") }
    }

    val components = value["components"] as? JsonArray
    if (components == null) {
        DenseField(
            label = "Color channels",
            value = value["components"]?.text().orEmpty(),
            change = {},
            modifier = Modifier.fillMaxWidth(),
            enabled = false,
            trailing = {
                ActionIcon("link", "Change linked color channels") {
                    link("components", "colorComponents")
                }
            },
        )
    } else {
        val labels = info?.labels.orEmpty()
        components.forEachIndexed { index, component ->
            val label = labels.getOrNull(index) ?: "Component ${index + 1}"
            val key = "$path/components/$index"
            val active = component != JsonPrimitive("none")
            val componentEditable = component is JsonPrimitive &&
                !(component.isString && component.content.startsWith("{"))
            var input by remember(component) {
                mutableStateOf(session.repo.form(owner)["raw:$key"] ?: component.text())
            }
            LaunchedEffect(input, active) {
                invalid[key] = active && componentEditable && input.toDoubleOrNull()?.isFinite() != true
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                GridCheckbox(
                    checked = active,
                    onCheckedChange = { checked ->
                        if (!checked) {
                            session.repo.setField(owner, "channel:$key", component.toString(), edited = false)
                        }
                        invalid.remove(key)
                        val updated = components.mapIndexed { idx, part ->
                            when {
                                idx != index -> part
                                checked -> session.repo.form(owner)["channel:$key"]?.let { saved ->
                                    runCatching { wireJson.parseToJsonElement(saved) }.getOrNull()
                                } ?: JsonPrimitive(0)
                                else -> "none".j()
                            }
                        }
                        write(JsonObject(value + ("components" to JsonArray(updated))))
                    },
                    modifier = Modifier
                        .testTag("channel-$index-enabled")
                        .semantics { contentDescription = "Include ${label.lowercase()} channel" },
                )
                DenseField(
                    label = label,
                    value = if (active) input else "",
                    change = { next ->
                        input = next
                        session.repo.setField(owner, "raw:$key", next)
                        val number = next.toDoubleOrNull()?.takeIf { it.isFinite() }
                        invalid[key] = number == null
                        if (number != null) {
                            val updated = components.mapIndexed { idx, part ->
                                if (idx == index) JsonPrimitive(number) else part
                            }
                            write(JsonObject(value + ("components" to JsonArray(updated))))
                            session.repo.clearField(owner, "raw:$key")
                        }
                    },
                    modifier = Modifier.weight(1f),
                    enabled = active && componentEditable,
                    error = invalid[key] == true,
                    trailing = {
                        ActionIcon("link", "Link $label") { link("components/$index", "numberOrNone") }
                    },
                )
            }
        }
    }

    val alpha = value["alpha"] ?: JsonPrimitive(1)
    val alphaActive = value.containsKey("alpha")
    val alphaEditable = alpha is JsonPrimitive && !(alpha.isString && alpha.content.startsWith("{"))
    var alphaText by remember(alpha) {
        mutableStateOf(session.repo.form(owner)["raw:$path/alpha"] ?: alpha.text())
    }
    LaunchedEffect(alphaText, alphaActive) {
        invalid["$path/alpha"] = alphaActive &&
            alphaEditable &&
            alphaText.toDoubleOrNull()?.let { it.isFinite() && it in 0.0..1.0 } != true
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        GridCheckbox(
            checked = alphaActive,
            onCheckedChange = { checked ->
                if (!checked) {
                    session.repo.setField(owner, "channel:$path/alpha", alpha.toString(), edited = false)
                }
                val nextValue = if (checked) {
                    val restored = session.repo.form(owner)["channel:$path/alpha"]?.let { saved ->
                        runCatching { wireJson.parseToJsonElement(saved) }.getOrNull()
                    } ?: JsonPrimitive(1)
                    JsonObject(value + ("alpha" to restored))
                } else {
                    JsonObject(value - "alpha")
                }
                write(nextValue)
            },
            modifier = Modifier.semantics { contentDescription = "Include opacity" },
        )
        DenseField(
            label = "Opacity",
            value = alphaText,
            change = { next ->
                alphaText = next
                session.repo.setField(owner, "raw:$path/alpha", next)
                val number = next.toDoubleOrNull()?.takeIf { it.isFinite() && it in 0.0..1.0 }
                invalid["$path/alpha"] = number == null
                if (number != null) {
                    write(JsonObject(value + ("alpha" to JsonPrimitive(number))))
                    session.repo.clearField(owner, "raw:$path/alpha")
                }
            },
            modifier = Modifier.weight(1f),
            enabled = alphaActive && alphaEditable,
            error = invalid["$path/alpha"] == true,
            trailing = { ActionIcon("link", "Link opacity") { link("alpha", "number") } },
        )
    }
}

/** Swatch button that opens an interactive HSV/RGB color picker popup. */
@Composable
fun ColorPickerButton(
    session: FoundrySession,
    value: JsonObject,
    onClose: () -> Unit = {},
    change: (JsonObject) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    var opened by remember { mutableStateOf(false) }
    val closeCallback by rememberUpdatedState(onClose)
    LaunchedEffect(expanded) {
        if (expanded) {
            opened = true
        } else if (opened) {
            withFrameNanos { }
            closeCallback()
        }
    }

    var info by remember { mutableStateOf<ColorInfo?>(null) }
    LaunchedEffect(value) {
        info = runCatching { session.engine.colorInfo(value) }.getOrNull()
    }
    val channels = info?.preview?.map { it.toFloat() }.orEmpty()
    val color = if (channels.size == 3) {
        Color(
            red = channels[0].coerceIn(0f, 1f),
            green = channels[1].coerceIn(0f, 1f),
            blue = channels[2].coerceIn(0f, 1f),
        )
    } else {
        Color.Transparent
    }

    Box {
        CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 32.dp) {
            IconButton(
                onClick = { expanded = !expanded },
                modifier = Modifier
                    .size(32.dp)
                    .testTag("color-picker")
                    .semantics { contentDescription = "Choose color" },
                enabled = channels.size == 3,
            ) {
                Box(
                    Modifier
                        .size(20.dp)
                        .background(color, CircleShape)
                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape),
                )
            }
        }
        if (expanded) {
            Popup(
                alignment = Alignment.TopEnd,
                onDismissRequest = { expanded = false },
                properties = PopupProperties(focusable = true),
            ) {
                Surface(
                    modifier = Modifier.width(280.dp).testTag("color-picker-popup"),
                    shape = MaterialTheme.shapes.medium,
                    shadowElevation = 8.dp,
                    tonalElevation = 3.dp,
                ) {
                    Column(
                        Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text("Choose color", style = MaterialTheme.typography.titleSmall)
                        ColorPicker(color) { selected ->
                            val hex = "#" + listOf(selected.red, selected.green, selected.blue)
                                .joinToString("") { channel ->
                                    (channel * 255).roundToInt().coerceIn(0, 255)
                                        .toString(16)
                                        .padStart(2, '0')
                                }
                            change(colorFromHex(session, hex, value))
                        }
                        ActionButton("Done") { expanded = false }
                    }
                }
            }
        }
    }
}

/** Converts an sRGB [Color] to `[hue, saturation, brightness]` in HSV space. */
fun rgbHsv(color: Color): List<Float> {
    val high = max(color.red, max(color.green, color.blue))
    val low = min(color.red, min(color.green, color.blue))
    val delta = high - low
    val hue = if (delta == 0f) {
        0f
    } else {
        when (high) {
            color.red -> 60f * (((color.green - color.blue) / delta) % 6f)
            color.green -> 60f * ((color.blue - color.red) / delta + 2f)
            else -> 60f * ((color.red - color.green) / delta + 4f)
        }
    }
    val saturation = if (high == 0f) 0f else delta / high
    return listOf((hue + 360f) % 360f, saturation, high)
}

@Composable
private fun ColorPicker(color: Color, change: (Color) -> Unit) {
    val initial = remember { rgbHsv(color) }
    var hue by remember { mutableFloatStateOf(initial[0]) }
    var saturation by remember { mutableFloatStateOf(initial[1]) }
    var brightness by remember { mutableFloatStateOf(initial[2]) }
    val currentChange by rememberUpdatedState(change)
    val onPoint by rememberUpdatedState<(Offset, Float, Float) -> Unit>({ point, width, height ->
        saturation = (point.x / width).coerceIn(0f, 1f)
        brightness = 1f - (point.y / height).coerceIn(0f, 1f)
        currentChange(Color.hsv(hue, saturation, brightness))
    })

    Canvas(
        Modifier
            .fillMaxWidth()
            .height(160.dp)
            .testTag("color-saturation-brightness")
            .pointerInput(Unit) {
                detectTapGestures { onPoint(it, size.width.toFloat(), size.height.toFloat()) }
            }
            .pointerInput(Unit) {
                detectDragGestures { event, _ ->
                    event.consume()
                    onPoint(event.position, size.width.toFloat(), size.height.toFloat())
                }
            },
    ) {
        drawRect(Color.hsv(hue, 1f, 1f))
        drawRect(Brush.horizontalGradient(listOf(Color.White, Color.Transparent)))
        drawRect(Brush.verticalGradient(listOf(Color.Transparent, Color.Black)))
        drawCircle(
            color = Color.White,
            radius = 6.dp.toPx(),
            center = Offset(saturation * size.width, (1f - brightness) * size.height),
            style = Stroke(2.dp.toPx()),
        )
    }

    Text("Hue", style = MaterialTheme.typography.labelMedium)
    Slider(
        value = hue,
        onValueChange = {
            hue = it
            currentChange(Color.hsv(hue, saturation, brightness))
        },
        valueRange = 0f..360f,
        modifier = Modifier
            .testTag("color-hue")
            .semantics { contentDescription = "Hue" },
    )

    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf("Red" to color.red, "Green" to color.green, "Blue" to color.blue)
            .forEachIndexed { index, (label, channel) ->
                var text by remember(channel) { mutableStateOf((channel * 255).roundToInt().toString()) }
                OutlinedTextField(
                    value = text,
                    onValueChange = { next ->
                        text = next
                        next.toIntOrNull()?.takeIf { it in 0..255 }?.let { number ->
                            val rgb = mutableListOf(color.red, color.green, color.blue)
                            rgb[index] = number / 255f
                            val nextColor = Color(rgb[0], rgb[1], rgb[2])
                            val hsv = rgbHsv(nextColor)
                            hue = hsv[0]
                            saturation = hsv[1]
                            brightness = hsv[2]
                            currentChange(nextColor)
                        }
                    },
                    label = { Text(label) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
            }
    }
}
