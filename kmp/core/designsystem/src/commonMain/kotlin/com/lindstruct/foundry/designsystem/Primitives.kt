@file:OptIn(
    androidx.compose.material3.ExperimentalMaterial3Api::class,
    androidx.compose.ui.text.ExperimentalTextApi::class,
)

package com.lindstruct.foundry.designsystem

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenu
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilledTonalToggleButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.PlainTooltip
import androidx.compose.material3.SearchBarDefaults
import androidx.compose.material3.SegmentedListItem
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.ToggleButtonSize
import androidx.compose.material3.TooltipBox
import androidx.compose.material3.TooltipDefaults
import androidx.compose.material3.TriStateCheckbox
import androidx.compose.material3.Typography
import androidx.compose.material3.rememberTooltipState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lindstruct.foundry.designsystem.resources.Res
import com.lindstruct.foundry.designsystem.resources.noto_sans_mono
import com.lindstruct.foundry.designsystem.resources.roboto
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import org.jetbrains.compose.resources.Font

val LocalCodeFont = staticCompositionLocalOf<FontFamily> { FontFamily.Monospace }

@Composable
fun foundryCodeFont(): FontFamily {
    val regular = Font(
        Res.font.noto_sans_mono,
        FontWeight.Normal,
        variationSettings = FontVariation.Settings(FontVariation.weight(400)),
    )
    val medium = Font(
        Res.font.noto_sans_mono,
        FontWeight.Medium,
        variationSettings = FontVariation.Settings(FontVariation.weight(500)),
    )
    val semiBold = Font(
        Res.font.noto_sans_mono,
        FontWeight.SemiBold,
        variationSettings = FontVariation.Settings(FontVariation.weight(600)),
    )
    val bold = Font(
        Res.font.noto_sans_mono,
        FontWeight.Bold,
        variationSettings = FontVariation.Settings(FontVariation.weight(700)),
    )
    return remember(regular, medium, semiBold, bold) { FontFamily(regular, medium, semiBold, bold) }
}

@Composable
fun foundryTypography(): Typography {
    val regular = Font(
        Res.font.roboto,
        FontWeight.Normal,
        variationSettings = FontVariation.Settings(FontVariation.weight(400)),
    )
    val medium = Font(
        Res.font.roboto,
        FontWeight.Medium,
        variationSettings = FontVariation.Settings(FontVariation.weight(500)),
    )
    val semiBold = Font(
        Res.font.roboto,
        FontWeight.SemiBold,
        variationSettings = FontVariation.Settings(FontVariation.weight(600)),
    )
    val bold = Font(
        Res.font.roboto,
        FontWeight.Bold,
        variationSettings = FontVariation.Settings(FontVariation.weight(700)),
    )
    return remember(regular, medium, semiBold, bold) {
        val font = FontFamily(regular, medium, semiBold, bold)
        val base = Typography()
        base.copy(
            displayLarge = base.displayLarge.copy(fontFamily = font),
            displayMedium = base.displayMedium.copy(fontFamily = font),
            displaySmall = base.displaySmall.copy(fontFamily = font),
            headlineLarge = base.headlineLarge.copy(fontFamily = font),
            headlineMedium = base.headlineMedium.copy(fontFamily = font),
            headlineSmall = base.headlineSmall.copy(fontFamily = font),
            titleLarge = base.titleLarge.copy(fontFamily = font),
            titleMedium = base.titleMedium.copy(fontFamily = font),
            titleSmall = base.titleSmall.copy(fontFamily = font),
            bodyLarge = base.bodyLarge.copy(fontFamily = font),
            bodyMedium = base.bodyMedium.copy(fontFamily = font),
            bodySmall = base.bodySmall.copy(fontFamily = font),
            labelLarge = base.labelLarge.copy(fontFamily = font),
            labelMedium = base.labelMedium.copy(fontFamily = font),
            labelSmall = base.labelSmall.copy(fontFamily = font),
        )
    }
}

@Composable
fun Symbol(
    name: String,
    modifier: Modifier = Modifier.size(20.dp),
    color: Color = LocalContentColor.current,
    filled: Boolean = false,
) {
    if (name == "expand_less") {
        Symbol("expand_more", modifier.rotate(180f), color, filled)
        return
    }
    val path = remember(name, filled) {
        val raw = (if (filled) symbolPaths[name + "_filled"] else symbolPaths[name + "_outline"])
            ?: symbolPaths[name]
            ?: error("Missing Material Symbol: $name")
        PathParser().parsePathString(raw).toPath()
    }
    Canvas(modifier) {
        val viewport = if (name == "figma") 24f else 960f
        scale(size.width / viewport, size.height / viewport, Offset.Zero) {
            translate(0f, if (name == "figma") 0f else 960f) {
                drawPath(path, color)
            }
        }
    }
}

/** The editor uses compact pointer controls; other M3 controls retain their default targets. */
@Composable
fun ActionIcon(
    name: String,
    label: String,
    enabled: Boolean = true,
    modifier: Modifier = Modifier,
    action: () -> Unit,
) {
    TooltipBox(
        positionProvider = TooltipDefaults.rememberTooltipPositionProvider(),
        tooltip = { PlainTooltip { Text(label) } },
        state = rememberTooltipState(),
    ) {
        CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 32.dp) {
            IconButton(
                onClick = action,
                enabled = enabled,
                modifier = modifier
                    .materialListAction(enabled, onActivate = action)
                    .size(32.dp)
                    .semantics { contentDescription = label },
            ) {
                Symbol(name)
            }
        }
    }
}

@Composable
fun GridCheckbox(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    indeterminate: Boolean = false,
) {
    CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 32.dp) {
        val state = when {
            indeterminate -> ToggleableState.Indeterminate
            checked -> ToggleableState.On
            else -> ToggleableState.Off
        }
        val toggle = { onCheckedChange(if (indeterminate) true else !checked) }
        // Give the official focus ring the full compact target, rather than the smaller box.
        TriStateCheckbox(
            state = state,
            onClick = toggle,
            modifier = modifier
                .materialListAction(selected = checked, onActivate = toggle)
                .size(32.dp),
        )
    }
}

@Composable
fun ActionButton(
    label: String,
    icon: String? = null,
    filled: Boolean = false,
    outlined: Boolean = false,
    enabled: Boolean = true,
    compact: Boolean = true,
    modifier: Modifier = Modifier,
    selected: Boolean = false,
    action: () -> Unit,
) {
    val content: @Composable RowScope.() -> Unit = {
        if (icon != null) {
            Symbol(icon, Modifier.size(ButtonDefaults.IconSize))
            Spacer(Modifier.width(ButtonDefaults.IconSpacing))
        }
        Text(label, maxLines = 1)
    }
    val padding = when {
        compact -> PaddingValues(horizontal = 12.dp, vertical = 0.dp)
        filled || outlined -> {
            if (icon == null) ButtonDefaults.ContentPadding else ButtonDefaults.ButtonWithIconContentPadding
        }
        else -> ButtonDefaults.TextButtonContentPadding
    }
    val minSize = if (compact) 32.dp else LocalMinimumInteractiveComponentSize.current
    CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides minSize) {
        val listModifier = modifier.materialListAction(enabled, selected, action)
        val size = if (compact) listModifier.height(32.dp) else listModifier.heightIn(min = ButtonDefaults.MinHeight)
        when {
            filled -> Button(action, size, enabled = enabled, contentPadding = padding, content = content)
            selected -> FilledTonalButton(
                action,
                size.semantics { this.selected = true },
                enabled = enabled,
                contentPadding = padding,
                content = content,
            )
            outlined -> OutlinedButton(action, size, enabled = enabled, contentPadding = padding, content = content)
            else -> TextButton(action, size, enabled = enabled, contentPadding = padding, content = content)
        }
    }
}

@Composable
fun ConnectedChoices(
    label: String,
    selected: String,
    options: List<Pair<String, String>>,
    change: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val focus = remember(options) { options.map { FocusRequester() } }
    Row(
        modifier
            .selectableGroup()
            .semantics { contentDescription = label },
        horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween),
    ) {
        options.forEachIndexed { index, (value, title) ->
            CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 32.dp) {
                val shapes = when (index) {
                    0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
                    options.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes()
                    else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
                }
                val tag = label.lowercase().replace(' ', '-') + "-" + value
                FilledTonalToggleButton(
                    checked = selected == value,
                    onCheckedChange = { change(value) },
                    buttonSize = ToggleButtonSize.ExtraSmall,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    shapes = shapes,
                    modifier = Modifier
                        .weight(1f)
                        .testTag(tag)
                        .focusRequester(focus[index])
                        .semantics {
                            role = Role.RadioButton
                            this.selected = selected == value
                        }
                        .onPreviewKeyEvent { event ->
                            if (event.type != KeyEventType.KeyDown) {
                                false
                            } else {
                                val next = when (event.key) {
                                    Key.DirectionRight -> (index + 1) % options.size
                                    Key.DirectionLeft -> (index + options.size - 1) % options.size
                                    Key.MoveHome -> 0
                                    Key.MoveEnd -> options.lastIndex
                                    else -> -1
                                }
                                if (next < 0) {
                                    false
                                } else {
                                    change(options[next].first)
                                    focus[next].requestFocus()
                                    true
                                }
                            }
                        },
                ) {
                    Text(title, maxLines = 1, softWrap = false, style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}

@Composable
fun ConnectedListRow(
    index: Int,
    count: Int,
    title: String,
    action: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    leading: (@Composable () -> Unit)? = null,
    supporting: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    titleContent: (@Composable () -> Unit)? = null,
) {
    val label: @Composable () -> Unit = titleContent ?: { Text(title) }
    if (trailing == null) {
        SegmentedListItem(
            onClick = action,
            shapes = ListItemDefaults.segmentedShapes(index, count),
            colors = ListItemDefaults.segmentedColors(),
            enabled = enabled,
            modifier = modifier
                .materialListAction(enabled, onActivate = action)
                .fillMaxWidth(),
            leadingContent = leading,
            supportingContent = supporting,
        ) {
            label()
        }
    } else {
        var trailingWidthPx by remember { mutableIntStateOf(0) }
        val trailingReserve = with(LocalDensity.current) {
            if (trailingWidthPx > 0) trailingWidthPx.toDp() + 8.dp else 44.dp
        }
        Box(modifier.fillMaxWidth()) {
            SegmentedListItem(
                onClick = action,
                shapes = ListItemDefaults.segmentedShapes(index, count),
                colors = ListItemDefaults.segmentedColors(),
                enabled = enabled,
                modifier = Modifier
                    .fillMaxWidth()
                    .materialListAction(enabled, onActivate = action),
                leadingContent = leading,
                supportingContent = supporting,
                trailingContent = { Spacer(Modifier.width(trailingReserve)) },
            ) {
                label()
            }
            Row(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .padding(end = 12.dp)
                    .onSizeChanged { trailingWidthPx = it.width },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                trailing()
            }
        }
    }
}

@Composable
fun KeyTip(key: String, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier.testTag("key-tip-$key"),
        color = MaterialTheme.colorScheme.inverseSurface,
        contentColor = MaterialTheme.colorScheme.inverseOnSurface,
        shape = MaterialTheme.shapes.extraSmall,
    ) {
        Text(
            key,
            Modifier.padding(horizontal = 4.dp, vertical = 1.dp),
            style = MaterialTheme.typography.labelSmall,
        )
    }
}

@Composable
fun Hint(key: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val shortcuts = LocalShortcutUi.current
    Box(modifier) {
        content()
        if (shortcuts.keyTips &&
            shortcuts.menuTarget == null &&
            shortcuts.tipGroup == null &&
            key.isNotEmpty()
        ) {
            KeyTip(key, Modifier.align(Alignment.TopEnd))
        }
    }
}

@Composable
fun ToolbarHint(group: String, key: String, content: @Composable () -> Unit) {
    val shortcuts = LocalShortcutUi.current
    Box {
        content()
        if (shortcuts.keyTips && shortcuts.menuTarget == null && shortcuts.tipGroup == group) {
            KeyTip(key, Modifier.align(Alignment.TopEnd))
        }
    }
}

@Composable
fun DenseField(
    label: String,
    value: String,
    change: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    error: Boolean = false,
    linkHighlight: Boolean = false,
    trailing: (@Composable () -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
) {
    val shortcuts = LocalShortcutUi.current
    val state = rememberTextFieldState(value)
    val currentValue by rememberUpdatedState(value)
    val onChange by rememberUpdatedState(change)
    LaunchedEffect(value) {
        if (state.text.toString() != value) state.setTextAndPlaceCursorAtEnd(value)
    }
    LaunchedEffect(state) {
        snapshotFlow { state.text.toString() }
            .distinctUntilChanged()
            .collectLatest { if (it != currentValue) onChange(it) }
    }
    val colors = if (linkHighlight && !error) {
        OutlinedTextFieldDefaults.colors(
            focusedTextColor = MaterialTheme.colorScheme.primary,
            unfocusedTextColor = MaterialTheme.colorScheme.primary,
        )
    } else {
        OutlinedTextFieldDefaults.colors()
    }
    OutlinedTextField(
        state = state,
        enabled = enabled,
        label = { Text(label) },
        isError = error,
        colors = colors,
        lineLimits = TextFieldLineLimits.SingleLine,
        trailingIcon = trailing,
        leadingIcon = leading,
        textStyle = MaterialTheme.typography.bodyLarge,
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
        modifier = modifier
            .height(48.dp)
            .onFocusChanged { shortcuts.inputFocused = it.hasFocus },
    )
}

@Composable
fun Field(
    label: String,
    value: String,
    change: (String) -> Unit,
    modifier: Modifier = Modifier,
    singleLine: Boolean = true,
    error: Boolean = false,
    linkHighlight: Boolean = false,
) {
    if (singleLine) {
        DenseField(label, value, change, modifier, error = error, linkHighlight = linkHighlight)
        return
    }
    val shortcuts = LocalShortcutUi.current
    val colors = if (linkHighlight && !error) {
        OutlinedTextFieldDefaults.colors(
            focusedTextColor = MaterialTheme.colorScheme.primary,
            unfocusedTextColor = MaterialTheme.colorScheme.primary,
        )
    } else {
        OutlinedTextFieldDefaults.colors()
    }
    OutlinedTextField(
        value = value,
        onValueChange = change,
        label = { Text(label) },
        singleLine = false,
        isError = error,
        colors = colors,
        textStyle = MaterialTheme.typography.bodySmall.copy(fontFamily = LocalCodeFont.current),
        modifier = modifier.onFocusChanged { shortcuts.inputFocused = it.hasFocus },
    )
}

@Composable
fun Choice(
    label: String,
    selected: String,
    choices: List<String>,
    change: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var expanded by remember { mutableStateOf(false) }
    Box(modifier) {
        AssistChip(
            onClick = { expanded = true },
            label = { Text("$label · ${selected.ifEmpty { "All" }}") },
            trailingIcon = { Symbol("expand_more", Modifier.size(16.dp)) },
            modifier = Modifier.height(32.dp),
        )
        DropdownMenu(expanded, { expanded = false }) {
            choices.forEach { value ->
                DropdownMenuItem(
                    text = { Text(value.ifEmpty { "All" }) },
                    onClick = {
                        expanded = false
                        change(value)
                    },
                )
            }
        }
    }
}

@Composable
fun SearchField(
    value: String,
    label: String,
    change: (String) -> Unit,
    modifier: Modifier = Modifier,
    pill: Boolean = false,
    fieldModifier: Modifier = Modifier,
) {
    if (pill) {
        SearchBarDefaults.InputField(
            query = value,
            onQueryChange = change,
            onSearch = {},
            expanded = false,
            onExpandedChange = {},
            modifier = modifier
                .then(fieldModifier)
                .semantics { contentDescription = label },
            placeholder = { Text(label) },
            leadingIcon = { Symbol("search", Modifier.size(24.dp)) },
            trailingIcon = {
                if (value.isNotEmpty()) ActionIcon("close", "Clear $label", action = { change("") })
            },
        )
        return
    }
    val colors = MaterialTheme.colorScheme
    Row(
        modifier
            .height(34.dp)
            .clip(RoundedCornerShape(4.dp))
            .background(colors.surface)
            .border(1.dp, colors.outline, RoundedCornerShape(4.dp))
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Symbol("search", Modifier.size(18.dp), colors.onSurfaceVariant)
        Spacer(Modifier.width(8.dp))
        Box(Modifier.weight(1f)) {
            if (value.isEmpty()) {
                Text(label, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
            }
            BasicTextField(
                value = value,
                onValueChange = change,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.onSurface),
                cursorBrush = SolidColor(colors.primary),
                modifier = Modifier
                    .fillMaxWidth()
                    .then(fieldModifier)
                    .semantics { contentDescription = label },
            )
        }
        if (value.isNotEmpty()) {
            ActionIcon("close", "Clear $label", action = { change("") })
        }
    }
}

@Composable
fun SelectField(
    label: String,
    value: String,
    options: List<Pair<String, String>>,
    change: (String) -> Unit,
    modifier: Modifier = Modifier,
    outlined: Boolean = true,
) {
    var expanded by remember { mutableStateOf(false) }
    val title = options.find { it.first == value }?.second ?: value
    val state = rememberTextFieldState(title)
    LaunchedEffect(title) { state.setTextAndPlaceCursorAtEnd(title) }
    ExposedDropdownMenuBox(expanded, { expanded = it }, modifier) {
        val anchorModifier = Modifier
            .fillMaxWidth()
            .height(48.dp)
            .menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable)
        if (outlined) {
            OutlinedTextField(
                state = state,
                readOnly = true,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                    unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                ),
                label = { Text(label) },
                lineLimits = TextFieldLineLimits.SingleLine,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded) },
                modifier = anchorModifier,
            )
        } else {
            TextField(
                state = state,
                readOnly = true,
                label = { Text(label) },
                lineLimits = TextFieldLineLimits.SingleLine,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded) },
                modifier = anchorModifier,
            )
        }
        ExposedDropdownMenu(expanded, { expanded = false }) {
            options.forEach { (key, optionTitle) ->
                DropdownMenuItem(
                    text = { Text(optionTitle) },
                    onClick = {
                        expanded = false
                        change(key)
                    },
                )
            }
        }
    }
}

@Composable
fun ManagementPage(modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    Box(
        modifier
            .fillMaxWidth()
            .testTag("workspace-management")
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surface)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 24.dp),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier
                .widthIn(max = 928.dp)
                .fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            content = content,
        )
    }
}

@Composable
fun ManagementPageHeader(
    title: String,
    subtitle: String = "",
    modifier: Modifier = Modifier,
    actions: (@Composable RowScope.() -> Unit)? = null,
) {
    Row(
        modifier.fillMaxWidth().testTag("page-header"),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.headlineSmall)
            if (subtitle.isNotEmpty()) {
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (actions != null) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
                content = actions,
            )
        }
    }
}

@Composable
fun SectionCard(
    title: String,
    supporting: String = "",
    modifier: Modifier = Modifier,
    actions: (@Composable RowScope.() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit = {},
) {
    OutlinedCard(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        colors = androidx.compose.material3.CardDefaults.outlinedCardColors(
            containerColor = MaterialTheme.colorScheme.surface,
        ),
    ) {
        Column(Modifier.padding(32.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge)
            if (supporting.isNotEmpty()) {
                Text(supporting, style = MaterialTheme.typography.bodyMedium)
            }
            content()
            if (actions != null) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    verticalAlignment = Alignment.CenterVertically,
                    content = actions,
                )
            }
        }
    }
}

@Composable
fun CodeText(text: String, modifier: Modifier = Modifier) {
    SelectionContainer(modifier) {
        Text(
            text = text,
            fontFamily = LocalCodeFont.current,
            fontSize = 12.sp,
            modifier = Modifier
                .fillMaxWidth()
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .padding(12.dp),
        )
    }
}

@Composable
fun Notice(text: String, error: Boolean = false, actions: @Composable RowScope.() -> Unit = {}) {
    val container = if (error) {
        MaterialTheme.colorScheme.errorContainer
    } else {
        MaterialTheme.colorScheme.secondaryContainer
    }
    Row(
        Modifier
            .fillMaxWidth()
            .background(container)
            .padding(horizontal = 16.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
        actions()
    }
}

@Composable
fun StatusDot(state: String) {
    val dark = MaterialTheme.colorScheme.surface.red < .5f
    val color = when (state) {
        "good" -> if (dark) Color(0xff81c784) else Color(0xff2e7d32)
        "pending" -> if (dark) Color(0xfff9cf58) else Color(0xff806000)
        else -> MaterialTheme.colorScheme.error
    }
    Box(Modifier.size(8.dp).background(color, CircleShape))
}

@Composable
fun Disclosure(
    label: String,
    initiallyOpen: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    var open by remember { mutableStateOf(initiallyOpen) }
    Column(Modifier.fillMaxWidth()) {
        ActionButton(
            label = label,
            icon = if (open) "expand_more" else "chevron_right",
            modifier = Modifier.semantics {
                stateDescription = if (open) "Expanded" else "Collapsed"
            },
            action = { open = !open },
        )
        if (open) {
            MaterialListDetails {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .padding(start = 16.dp, top = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    content = content,
                )
            }
        }
    }
}
