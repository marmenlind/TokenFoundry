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
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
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
import com.lindstruct.foundry.engine.runtime.ColorMath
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
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt

/** Opens the reference/value picker dialog for a whole token or structured sub-field. */
fun openValueReference(
    session: FoundrySession,
    owner: String,
    type: String,
    parts: List<String> = emptyList(),
    literal: Boolean = false,
) {
    val isCreate = owner == "token" || owner == "group"
    val isBulk = owner.startsWith("bulk:")
    val sources = when {
        isCreate -> emptyList()
        isBulk -> session.selection
        else -> listOfNotNull(session.selected?.path)
    }
    val sourcePath = when {
        isCreate -> ""
        isBulk -> session.selection.firstOrNull().orEmpty()
        else -> session.selected?.path.orEmpty()
    }
    val activeDialogKey = session.dialog?.let(::dialogFormKey).orEmpty()
    val inferredFile = when {
        isCreate -> session.repo.form(owner)["file"].orEmpty()
        isBulk -> session.repo.form(owner)["file"]?.takeIf { it.isNotEmpty() }
            ?: session.selected?.file.orEmpty()
        else -> session.selected?.file ?: session.repo.form(owner)["file"].orEmpty()
    }
    session.showDialog(
        state = DialogState.ReferencePicker,
        fields = mapOf(
            "owner" to owner,
            "returnDialog" to activeDialogKey,
            "literal" to literal.toString(),
            "type" to type,
            "source" to sourcePath,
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
    val isSrgb = original.string("colorSpace") == "srgb"
    val converted = if (isSrgb) {
        rgb
    } else {
        session.engine.call(
            operation = "convertColor",
            args = obj("value" to rgb, "space" to original.getValue("colorSpace")),
        ).jsonObject.getValue("value").jsonObject
    }
    val nextMap = LinkedHashMap(original)
    nextMap["components"] = converted.getValue("components")
    if (isSrgb) {
        rgb["hex"]?.let { nextMap["hex"] = it } ?: nextMap.remove("hex")
    } else {
        nextMap.remove("hex")
    }
    return JsonObject(nextMap)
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
        val fallbackHex = value.string("hex")
        var fallbackText by remember(fallbackHex, value) {
            mutableStateOf(session.repo.form(owner)["raw:$path/fallbackHex"] ?: fallbackHex)
        }
        LaunchedEffect(fallbackHex) {
            if (fallbackHex.isEmpty() && fallbackText.isEmpty()) invalid.remove("$path/fallbackHex")
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DenseField(
                label = "sRGB fallback hex (optional)",
                value = fallbackText,
                change = { next ->
                    fallbackText = next
                    val trimmed = next.trim()
                    if (trimmed.isEmpty()) {
                        invalid.remove("$path/fallbackHex")
                        session.repo.clearField(owner, "raw:$path/fallbackHex")
                        write(JsonObject(value - "hex"))
                    } else {
                        val valid = Regex("#[0-9a-fA-F]{6}").matches(trimmed)
                        invalid["$path/fallbackHex"] = !valid
                        if (valid) {
                            session.repo.clearField(owner, "raw:$path/fallbackHex")
                            write(JsonObject(value + ("hex" to JsonPrimitive(trimmed.uppercase()))))
                        } else {
                            session.repo.setField(owner, "raw:$path/fallbackHex", next)
                        }
                    }
                },
                modifier = Modifier.weight(1f),
                error = invalid["$path/fallbackHex"] == true,
                trailing = { ActionIcon("link", "Link fallback hex") { link("hex", "hex") } },
            )
            ColorPickerButton(session, value) { write(it) }
        }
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
            val componentNum = (component as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull
            val formattedComponent = if (componentNum != null) {
                formatPickerNumber(componentNum, 4)
            } else {
                component.text()
            }
            var input by remember(component) {
                mutableStateOf(session.repo.form(owner)["raw:$key"] ?: formattedComponent)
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
                        val nextMap = LinkedHashMap(value)
                        nextMap["components"] = JsonArray(updated)
                        if (currentSpace == "srgb") {
                            ColorMath.colorHex(JsonObject(nextMap))
                                ?.let { nextMap["hex"] = JsonPrimitive(it) }
                                ?: nextMap.remove("hex")
                        } else {
                            nextMap.remove("hex")
                        }
                        write(JsonObject(nextMap))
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
                            val nextMap = LinkedHashMap(value)
                            nextMap["components"] = JsonArray(updated)
                            if (currentSpace == "srgb") {
                                ColorMath.colorHex(JsonObject(nextMap))
                                    ?.let { nextMap["hex"] = JsonPrimitive(it) }
                                    ?: nextMap.remove("hex")
                            } else {
                                nextMap.remove("hex")
                            }
                            write(JsonObject(nextMap))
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
                    modifier = Modifier.width(300.dp).testTag("color-picker-popup"),
                    shape = MaterialTheme.shapes.medium,
                    shadowElevation = 8.dp,
                    tonalElevation = 3.dp,
                ) {
                    val spaceKey = value.string("colorSpace").ifEmpty { "srgb" }
                    val spaceTitle = ColorMath.colorSpace(spaceKey)?.name ?: spaceKey
                    Column(
                        Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Row(
                            Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Box(
                                Modifier
                                    .size(16.dp)
                                    .background(color, CircleShape)
                                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape),
                            )
                            Text(
                                "Choose color",
                                style = MaterialTheme.typography.titleSmall,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                spaceTitle,
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        ColorPicker(value = value, preview = color, onValueChange = change)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            ActionButton("Done") { expanded = false }
                        }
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

private fun formatPickerNumber(value: Double, decimals: Int = 2): String {
    if (!value.isFinite()) return "0"
    val factor = when (decimals) {
        0 -> 1.0
        1 -> 10.0
        2 -> 100.0
        3 -> 1000.0
        else -> 10000.0
    }
    val rounded = round(value * factor) / factor
    if (rounded == 0.0) return "0"
    val asLong = rounded.toLong()
    if (asLong.toDouble() == rounded) return asLong.toString()
    val raw = rounded.toString()
    return if ('.' in raw) raw.trimEnd('0').trimEnd('.') else raw
}

private fun roundChannelValue(value: Double, decimals: Int = 4): Double {
    if (!value.isFinite()) return 0.0
    val factor = if (decimals <= 3) 1000.0 else 10000.0
    val rounded = round(value * factor) / factor
    return if (rounded == 0.0) 0.0 else rounded
}

private fun swatchColorForCoords(spaceKey: String, c0: Double, c1: Double, c2: Double): Color {
    val obj = JsonObject(
        mapOf(
            "colorSpace" to JsonPrimitive(spaceKey),
            "components" to JsonArray(listOf(JsonPrimitive(c0), JsonPrimitive(c1), JsonPrimitive(c2))),
        ),
    )
    val swatch = ColorMath.swatch(obj)
    return if (swatch.size == 3) {
        Color(
            red = swatch[0].toFloat().coerceIn(0f, 1f),
            green = swatch[1].toFloat().coerceIn(0f, 1f),
            blue = swatch[2].toFloat().coerceIn(0f, 1f),
        )
    } else {
        Color.Transparent
    }
}

private fun buildColorWithComponents(
    original: JsonObject,
    spaceKey: String,
    c0: Double,
    c1: Double,
    c2: Double,
    roundChannels: Boolean = false,
): JsonObject {
    val hueIndex = when (spaceKey) {
        "hsl", "hwb" -> 0
        "lch", "oklch" -> 2
        else -> -1
    }
    fun sanitize(idx: Int, v: Double): Double {
        var value = if (roundChannels) roundChannelValue(v, 4) else v
        if (idx == hueIndex) {
            value = ((value % 360.0) + 360.0) % 360.0
            if (value >= 360.0) value = 0.0
        }
        return if (value == 0.0) 0.0 else value
    }
    val components = JsonArray(
        listOf(
            JsonPrimitive(sanitize(0, c0)),
            JsonPrimitive(sanitize(1, c1)),
            JsonPrimitive(sanitize(2, c2)),
        ),
    )
    val nextMap = LinkedHashMap(original)
    nextMap["colorSpace"] = JsonPrimitive(spaceKey)
    nextMap["components"] = components
    val nextObj = JsonObject(nextMap)
    if (spaceKey == "srgb") {
        val hex = ColorMath.colorHex(nextObj)
        if (hex != null) nextMap["hex"] = JsonPrimitive(hex) else nextMap.remove("hex")
    } else {
        nextMap.remove("hex")
    }
    return JsonObject(nextMap)
}

private fun convertSrgbIntoOriginalSpace(original: JsonObject, selected: Color): JsonObject {
    val spaceKey = original.string("colorSpace").ifEmpty { "srgb" }
    val srgbObj = buildColorWithComponents(
        original = original,
        spaceKey = "srgb",
        c0 = selected.red.toDouble(),
        c1 = selected.green.toDouble(),
        c2 = selected.blue.toDouble(),
        roundChannels = true,
    )
    if (spaceKey == "srgb") return srgbObj
    val converted = ColorMath.convertColor(srgbObj, spaceKey) ?: return original
    val nextMap = LinkedHashMap(original)
    nextMap["colorSpace"] = JsonPrimitive(spaceKey)
    nextMap["components"] = converted.components
    nextMap.remove("hex")
    return JsonObject(nextMap)
}

@Composable
private fun ColorPicker(
    value: JsonObject,
    preview: Color,
    onValueChange: (JsonObject) -> Unit,
) {
    val spaceKey = value.string("colorSpace").ifEmpty { "srgb" }
    val rawComponents = value["components"] as? JsonArray
    val c0 = (rawComponents?.getOrNull(0) as? JsonPrimitive)?.doubleOrNull ?: 0.0
    val c1 = (rawComponents?.getOrNull(1) as? JsonPrimitive)?.doubleOrNull ?: 0.0
    val c2 = (rawComponents?.getOrNull(2) as? JsonPrimitive)?.doubleOrNull ?: 0.0

    val currentValue by rememberUpdatedState(value)
    val currentChange by rememberUpdatedState(onValueChange)

    val spaceDef = ColorMath.colorSpace(spaceKey)
    val labels = spaceDef?.components ?: listOf("Red", "Green", "Blue")

    if (spaceKey in setOf("lch", "oklch", "hsl", "hwb", "lab", "oklab")) {
        val isOklch = spaceKey == "oklch"
        val isOklab = spaceKey == "oklab"
        val isLabFamily = spaceKey == "lab" || isOklab

        val sliderLabel = if (isLabFamily) "Lightness" else "Hue"
        val sliderMax = when {
            isOklab -> 1f
            isLabFamily -> 100f
            else -> 359.9f
        }
        val initialSlider = when (spaceKey) {
            "hsl", "hwb" -> c0.toFloat()
            "lab", "oklab" -> c0.toFloat()
            else -> c2.toFloat()
        }.coerceIn(0f, sliderMax)

        var sliderVal by remember(spaceKey) { mutableFloatStateOf(initialSlider) }
        LaunchedEffect(spaceKey, c0, c2) {
            val external = when (spaceKey) {
                "hsl", "hwb", "lab", "oklab" -> c0.toFloat()
                else -> c2.toFloat()
            }.coerceIn(0f, sliderMax)
            sliderVal = external
        }

        val xMax = when (spaceKey) {
            "oklch" -> 0.4f
            "lch" -> 150f
            "hsl", "hwb" -> 100f
            "lab" -> 125f
            "oklab" -> 0.4f
            else -> 1f
        }
        val xMin = if (isLabFamily) -xMax else 0f
        val yMax = when (spaceKey) {
            "oklch" -> 1f
            "lch", "hsl", "hwb" -> 100f
            "lab" -> 125f
            "oklab" -> 0.4f
            else -> 1f
        }
        val yMin = if (isLabFamily) -yMax else 0f

        val currentX = c1.toFloat().coerceIn(xMin, xMax)
        val currentY = (if (spaceKey == "lch" || spaceKey == "oklch") c0 else c2).toFloat().coerceIn(yMin, yMax)

        fun emitSpaceCoords(x: Float, y: Float, slider: Float) {
            val nextObj = if (spaceKey == "lch" || spaceKey == "oklch") {
                buildColorWithComponents(
                    currentValue,
                    spaceKey,
                    y.toDouble(),
                    x.toDouble(),
                    slider.toDouble(),
                    roundChannels = true,
                )
            } else {
                buildColorWithComponents(
                    currentValue,
                    spaceKey,
                    slider.toDouble(),
                    x.toDouble(),
                    y.toDouble(),
                    roundChannels = true,
                )
            }
            currentChange(nextObj)
        }

        val onPlanePoint by rememberUpdatedState<(Offset, Float, Float) -> Unit>({ point, width, height ->
            val fx = (point.x / width).coerceIn(0f, 1f)
            val fy = (point.y / height).coerceIn(0f, 1f)
            val nextX = xMin + fx * (xMax - xMin)
            val nextY = if (spaceKey == "hwb") {
                yMin + fy * (yMax - yMin)
            } else {
                yMax - fy * (yMax - yMin)
            }
            emitSpaceCoords(nextX, nextY, sliderVal)
        })

        Canvas(
            Modifier
                .fillMaxWidth()
                .height(160.dp)
                .clip(RoundedCornerShape(8.dp))
                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(8.dp))
                .testTag("color-saturation-brightness")
                .pointerInput(Unit) {
                    detectTapGestures { onPlanePoint(it, size.width.toFloat(), size.height.toFloat()) }
                }
                .pointerInput(Unit) {
                    detectDragGestures { event, _ ->
                        event.consume()
                        onPlanePoint(event.position, size.width.toFloat(), size.height.toFloat())
                    }
                },
        ) {
            val cols = 24
            val rows = 16
            val cellW = size.width / cols
            val cellH = size.height / rows
            for (gx in 0 until cols) {
                val fx = (gx + 0.5f) / cols
                val sx = xMin + fx * (xMax - xMin)
                for (gy in 0 until rows) {
                    val fy = (gy + 0.5f) / rows
                    val sy = if (spaceKey == "hwb") {
                        yMin + fy * (yMax - yMin)
                    } else {
                        yMax - fy * (yMax - yMin)
                    }
                    val cellColor = if (spaceKey == "lch" || spaceKey == "oklch") {
                        swatchColorForCoords(spaceKey, sy.toDouble(), sx.toDouble(), sliderVal.toDouble())
                    } else {
                        swatchColorForCoords(spaceKey, sliderVal.toDouble(), sx.toDouble(), sy.toDouble())
                    }
                    drawRect(
                        color = cellColor,
                        topLeft = Offset(gx * cellW, gy * cellH),
                        size = Size(cellW + 0.8f, cellH + 0.8f),
                    )
                }
            }
            val dotFx = ((currentX - xMin) / (xMax - xMin)).coerceIn(0f, 1f)
            val dotFy = if (spaceKey == "hwb") {
                ((currentY - yMin) / (yMax - yMin)).coerceIn(0f, 1f)
            } else {
                ((yMax - currentY) / (yMax - yMin)).coerceIn(0f, 1f)
            }
            drawCircle(
                color = Color.White,
                radius = 6.dp.toPx(),
                center = Offset(dotFx * size.width, dotFy * size.height),
                style = Stroke(2.dp.toPx()),
            )
        }

        Text(sliderLabel, style = MaterialTheme.typography.labelMedium)
        Slider(
            value = sliderVal,
            onValueChange = {
                sliderVal = it
                emitSpaceCoords(currentX, currentY, it)
            },
            valueRange = 0f..sliderMax,
            modifier = Modifier
                .testTag("color-hue")
                .semantics { contentDescription = sliderLabel },
        )

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val coords = listOf(c0, c1, c2)
            labels.forEachIndexed { index, label ->
                val channel = coords[index]
                val decimals = if (isOklch || isOklab) 3 else 2
                var text by remember(spaceKey, index) {
                    mutableStateOf(formatPickerNumber(channel, decimals))
                }
                LaunchedEffect(channel) {
                    val parsed = text.toDoubleOrNull()
                    if (parsed == null || kotlin.math.abs(parsed - channel) > 1e-6) {
                        text = formatPickerNumber(channel, decimals)
                    }
                }
                OutlinedTextField(
                    value = text,
                    onValueChange = { next ->
                        text = next
                        next.toDoubleOrNull()?.takeIf { it.isFinite() }?.let { number ->
                            val updated = coords.toMutableList()
                            updated[index] = number
                            currentChange(
                                buildColorWithComponents(
                                    currentValue,
                                    spaceKey,
                                    updated[0],
                                    updated[1],
                                    updated[2],
                                ),
                            )
                        }
                    },
                    label = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    } else {
        var hue by remember(spaceKey) { mutableFloatStateOf(rgbHsv(preview)[0].coerceIn(0f, 359.9f)) }
        var saturation by remember(spaceKey) { mutableFloatStateOf(rgbHsv(preview)[1]) }
        var brightness by remember(spaceKey) { mutableFloatStateOf(rgbHsv(preview)[2]) }
        LaunchedEffect(preview, spaceKey) {
            val nextHsv = rgbHsv(preview)
            if (nextHsv[1] > 0.001f) hue = nextHsv[0].coerceIn(0f, 359.9f)
            saturation = nextHsv[1]
            brightness = nextHsv[2]
        }
        val onPoint by rememberUpdatedState<(Offset, Float, Float) -> Unit>({ point, width, height ->
            saturation = (point.x / width).coerceIn(0f, 1f)
            brightness = 1f - (point.y / height).coerceIn(0f, 1f)
            currentChange(convertSrgbIntoOriginalSpace(currentValue, Color.hsv(hue, saturation, brightness)))
        })

        Canvas(
            Modifier
                .fillMaxWidth()
                .height(160.dp)
                .clip(RoundedCornerShape(8.dp))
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
                hue = it.coerceIn(0f, 359.9f)
                currentChange(convertSrgbIntoOriginalSpace(currentValue, Color.hsv(hue, saturation, brightness)))
            },
            valueRange = 0f..359.9f,
            modifier = Modifier
                .testTag("color-hue")
                .semantics { contentDescription = "Hue" },
        )

        if (spaceKey == "srgb") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("Red" to preview.red, "Green" to preview.green, "Blue" to preview.blue)
                    .forEachIndexed { index, (label, channel) ->
                        var text by remember(channel) { mutableStateOf((channel * 255).roundToInt().toString()) }
                        OutlinedTextField(
                            value = text,
                            onValueChange = { next ->
                                text = next
                                next.toIntOrNull()?.takeIf { it in 0..255 }?.let { number ->
                                    val rgb = mutableListOf(preview.red, preview.green, preview.blue)
                                    rgb[index] = number / 255f
                                    val nextColor = Color(rgb[0], rgb[1], rgb[2])
                                    val hsv = rgbHsv(nextColor)
                                    hue = hsv[0]
                                    saturation = hsv[1]
                                    brightness = hsv[2]
                                    currentChange(convertSrgbIntoOriginalSpace(currentValue, nextColor))
                                }
                            },
                            label = { Text(label) },
                            singleLine = true,
                            modifier = Modifier.weight(1f),
                        )
                    }
            }
        } else {
            val coords = listOf(c0, c1, c2)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                labels.forEachIndexed { index, label ->
                    val channel = coords[index]
                    var text by remember(spaceKey, index) {
                        mutableStateOf(formatPickerNumber(channel, 3))
                    }
                    LaunchedEffect(channel) {
                        val parsed = text.toDoubleOrNull()
                        if (parsed == null || kotlin.math.abs(parsed - channel) > 1e-6) {
                            text = formatPickerNumber(channel, 3)
                        }
                    }
                    OutlinedTextField(
                        value = text,
                        onValueChange = { next ->
                            text = next
                            next.toDoubleOrNull()?.takeIf { it.isFinite() }?.let { number ->
                                val updated = coords.toMutableList()
                                updated[index] = number
                                currentChange(
                                    buildColorWithComponents(
                                        currentValue,
                                        spaceKey,
                                        updated[0],
                                        updated[1],
                                        updated[2],
                                    ),
                                )
                            }
                        },
                        label = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }
}
