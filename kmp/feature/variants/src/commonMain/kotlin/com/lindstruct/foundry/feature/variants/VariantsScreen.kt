package com.lindstruct.foundry.feature.variants

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.ActionIcon
import com.lindstruct.foundry.designsystem.Choice
import com.lindstruct.foundry.designsystem.LocalCodeFont
import com.lindstruct.foundry.designsystem.ManagementPage
import com.lindstruct.foundry.designsystem.ManagementPageHeader
import com.lindstruct.foundry.designsystem.MaterialActionList
import com.lindstruct.foundry.designsystem.MaterialLazyActionList
import com.lindstruct.foundry.designsystem.MaterialListRowScope
import com.lindstruct.foundry.designsystem.PortCommand
import com.lindstruct.foundry.designsystem.ReferenceMenu
import com.lindstruct.foundry.designsystem.SearchField
import com.lindstruct.foundry.designsystem.SectionCard
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.runtime.ColorMath
import com.lindstruct.foundry.engine.runtime.formatCompactValue
import com.lindstruct.foundry.model.DialogState
import com.lindstruct.foundry.model.ResolverInfo
import com.lindstruct.foundry.model.WorkspaceRoute
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

private data class ResolutionOrderEntry(
    val index: Int,
    val label: String,
    val rawJson: String,
)

private data class ResolverDocumentState(
    val name: String = "",
    val order: List<ResolutionOrderEntry> = emptyList(),
    val orderElements: List<JsonElement> = emptyList(),
)

/** Variants configuration, set/modifier management, resolution order, and inline comparison screen. */
@Composable
fun VariantsScreen(
    session: FoundrySession,
    modifier: Modifier = Modifier,
) {
    val project = session.repo.project
    val view = session.repo.view
    val resolvers = view?.resolvers.orEmpty()
    val selected = resolvers.find { it.file == project?.resolver }
    val config = selected ?: resolvers.firstOrNull()

    LaunchedEffect(config?.file, selected == null) {
        if (selected == null && config != null) {
            session.chooseResolver(config.file)
        }
    }

    var comparing by remember { mutableStateOf(session.comparison.isNotEmpty()) }
    LaunchedEffect(session.comparison) {
        if (session.comparison.isNotEmpty()) {
            comparing = true
        }
    }

    var documentState by remember { mutableStateOf(ResolverDocumentState()) }
    val currentSnapshot = project?.history?.current
    LaunchedEffect(currentSnapshot, config?.file) {
        documentState = loadResolverDocumentState(session, config?.file)
    }

    ManagementPage(modifier) {
        ManagementPageHeader(
            title = "Variants",
            subtitle = "Resolve different values for the same tokens, such as light and dark.",
        )
        if (config == null) {
            SectionCard(
                title = "Set up variants",
                supporting = "Create a resolver document to define sets, modifiers, and resolution order.",
                actions = {
                    ActionButton(
                        label = "Set up variants",
                        filled = true,
                        compact = false,
                        action = { session.showDialog(DialogState.NewResolver) },
                    )
                },
            )
        } else {
            ResolverHeaderBar(
                session = session,
                resolvers = resolvers,
                config = config,
            )
            if (config.modifiers.isNotEmpty()) {
                VariantPreviewAndComparison(
                    session = session,
                    config = config,
                    comparing = comparing,
                    onToggleComparing = { comparing = !comparing },
                )
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = documentState.name.ifEmpty { config.file },
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.titleMedium,
                )
                ActionButton(
                    label = "Edit resolver JSON",
                    icon = "edit",
                    action = {
                        project?.history?.current?.files?.find { it.path == config.file }?.let { source ->
                            session.showDialog(
                                DialogState.EditSource(source.path),
                                mapOf("file" to source.path, "text" to source.text),
                            )
                        }
                    },
                )
            }
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                maxItemsInEachRow = 2,
            ) {
                TokenSetsSection(
                    session = session,
                    config = config,
                    modifier = Modifier.weight(1f).widthIn(min = 260.dp),
                )
                VariantDimensionsSection(
                    session = session,
                    config = config,
                    modifier = Modifier.weight(1f).widthIn(min = 260.dp),
                )
            }
            ResolutionOrderSection(
                session = session,
                config = config,
                documentState = documentState,
                contextErrors = view?.contextErrors.orEmpty(),
            )
        }
    }
}

@Composable
private fun ResolverHeaderBar(
    session: FoundrySession,
    resolvers: List<ResolverInfo>,
    config: ResolverInfo,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (resolvers.size > 1) {
            SelectField(
                label = "Variant configuration",
                value = config.file,
                options = resolvers.map { it.file to it.file },
                change = { session.chooseResolver(it) },
                modifier = Modifier.weight(1f),
            )
        } else {
            Spacer(Modifier.weight(1f))
        }
        ActionButton(
            label = "Set up variants",
            icon = "add",
            outlined = true,
            action = { session.showDialog(DialogState.NewResolver) },
        )
    }
}

@Composable
private fun VariantPreviewAndComparison(
    session: FoundrySession,
    config: ResolverInfo,
    comparing: Boolean,
    onToggleComparing: () -> Unit,
) {
    val activeContexts = session.repo.project?.contexts.orEmpty()
    val comparedContexts = session.repo.form("comparison")
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text("Variant comparison", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
        ActionButton(
            label = if (comparing) "Close comparison" else "Compare variants",
            action = onToggleComparing,
        )
    }
    if (!comparing) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            config.modifiers.forEach { option ->
                Choice(
                    label = option.name,
                    selected = activeContexts[option.name] ?: option.defaultContext,
                    choices = option.contexts,
                    change = { session.chooseContext(option.name, it) },
                )
            }
        }
    } else {
        config.modifiers.forEach { option ->
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Choice(
                    label = "Preview",
                    selected = activeContexts[option.name] ?: option.defaultContext,
                    choices = option.contexts,
                    change = { session.chooseContext(option.name, it) },
                )
                Choice(
                    label = "Compare with",
                    selected = comparedContexts[option.name] ?: option.defaultContext,
                    choices = option.contexts,
                    change = { chosen ->
                        session.repo.setField("comparison", option.name, chosen)
                        session.compare(session.repo.form("comparison"))
                    },
                )
            }
        }
        Comparison(session)
    }
}

@Composable
private fun TokenSetsSection(
    session: FoundrySession,
    config: ResolverInfo,
    modifier: Modifier = Modifier,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        HorizontalDivider()
        Text("Token sets", style = MaterialTheme.typography.titleMedium)
        Text(
            text = "Collect shared tokens from files or add them here.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        MaterialActionList("Token sets", rowCount = config.sets.size) {
            config.sets.forEach { name ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    ActionButton(
                        label = name,
                        icon = "edit",
                        action = {
                            val json = loadResolverNodeJson(session, config.file, "sets", name)
                            session.showDialog(
                                DialogState.ResolverEntry,
                                mapOf(
                                    "file" to config.file,
                                    "kind" to "sets",
                                    "name" to name,
                                    "original" to name,
                                    "json" to json,
                                ),
                            )
                        },
                    )
                    ReferenceMenu(
                        label = "Actions for set $name",
                        sections = listOf(
                            listOf(
                                PortCommand("Rename set…", "edit") {
                                    session.showDialog(
                                        DialogState.SetPath,
                                        mapOf("file" to config.file, "from" to name, "to" to name),
                                    )
                                },
                                PortCommand("Move set…", "swap_horiz") {
                                    session.showDialog(
                                        DialogState.SetPath,
                                        mapOf(
                                            "file" to config.file,
                                            "from" to name,
                                            "to" to name,
                                            "targetFile" to config.file,
                                        ),
                                    )
                                },
                                PortCommand("Remove set…", "delete") {
                                    session.showDialog(
                                        DialogState.SetPath,
                                        mapOf("file" to config.file, "from" to name, "to" to ""),
                                    )
                                },
                            ),
                        ),
                        icon = "more_horiz",
                    )
                }
            }
        }
        ActionButton(
            label = "New token set",
            icon = "add",
            action = {
                session.showDialog(
                    DialogState.ResolverEntry,
                    mapOf(
                        "file" to config.file,
                        "kind" to "sets",
                        "name" to "",
                        "json" to "{\"sources\":[]}",
                    ),
                )
            },
        )
    }
}

@Composable
private fun VariantDimensionsSection(
    session: FoundrySession,
    config: ResolverInfo,
    modifier: Modifier = Modifier,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        HorizontalDivider()
        Text("Variant dimensions", style = MaterialTheme.typography.titleMedium)
        Text(
            text = "Define the choices people can preview, such as Light and Dark.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        MaterialActionList("Variant dimensions", rowCount = config.modifiers.size) {
            config.modifiers.forEach { option ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = option.name,
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.titleSmall,
                    )
                    ReferenceMenu(
                        label = "Actions for ${option.name}",
                        sections = listOf(
                            listOf(
                                PortCommand("Edit dimension…", "edit") {
                                    val json = loadResolverNodeJson(session, config.file, "modifiers", option.name)
                                    session.showDialog(
                                        DialogState.ResolverEntry,
                                        mapOf(
                                            "file" to config.file,
                                            "kind" to "modifiers",
                                            "name" to option.name,
                                            "original" to option.name,
                                            "json" to json,
                                        ),
                                    )
                                },
                                PortCommand("Rename dimension…", "text_fields") {
                                    session.showDialog(
                                        DialogState.SetPath,
                                        mapOf(
                                            "file" to config.file,
                                            "entryKind" to "modifiers",
                                            "from" to option.name,
                                            "to" to option.name,
                                        ),
                                    )
                                },
                                PortCommand("Remove dimension…", "delete") {
                                    session.showDialog(
                                        DialogState.SetPath,
                                        mapOf(
                                            "file" to config.file,
                                            "entryKind" to "modifiers",
                                            "from" to option.name,
                                            "to" to "",
                                        ),
                                    )
                                },
                            ),
                        ),
                        icon = "more_horiz",
                    )
                }
                option.contexts.forEach { context ->
                    Row {
                        val suffix = if (context == option.defaultContext) " · Default" else ""
                        Text(
                            text = context + suffix,
                            modifier = Modifier.weight(1f),
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        Text(
                            text = option.sources[context]?.takeIf { it.isNotEmpty() }?.joinToString(", ")
                                ?: "Shared sets only",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
        ActionButton(
            label = "New variant dimension",
            icon = "add",
            action = {
                session.showDialog(
                    DialogState.ResolverEntry,
                    mapOf(
                        "file" to config.file,
                        "kind" to "modifiers",
                        "name" to "",
                        "json" to "{\"contexts\":{}}",
                    ),
                )
            },
        )
    }
}

@Composable
private fun ResolutionOrderSection(
    session: FoundrySession,
    config: ResolverInfo,
    documentState: ResolverDocumentState,
    contextErrors: List<String>,
) {
    fun reorder(index: Int, to: Int) {
        val next = documentState.orderElements.toMutableList()
        if (index !in next.indices) return
        val item = next.removeAt(index)
        if (to >= 0) next.add(to, item)
        session.reviews.prepare(
            operation = "resolverValue",
            args = obj(
                "file" to config.file.j(),
                "parts" to listOf("resolutionOrder").j(),
                "value" to JsonArray(next),
            ),
        )
    }

    HorizontalDivider()
    Text("Order of overrides", style = MaterialTheme.typography.titleMedium)
    Text(
        text = "Add sets and dimensions here to include them in the preview. " +
            "If two entries define the same token, the last one wins.",
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    MaterialActionList("Order of overrides", rowCount = documentState.order.size) {
        documentState.order.forEach { entry ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(entry.label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                ActionIcon("edit", "Edit ${entry.label}") {
                    session.showDialog(
                        DialogState.ResolverOrder,
                        mapOf(
                            "file" to config.file,
                            "index" to entry.index.toString(),
                            "json" to entry.rawJson,
                        ),
                    )
                }
                ActionIcon("arrow_upward", "Move ${entry.label} up", entry.index > 0) {
                    reorder(entry.index, entry.index - 1)
                }
                ActionIcon(
                    "arrow_downward",
                    "Move ${entry.label} down",
                    entry.index < documentState.order.lastIndex,
                ) {
                    reorder(entry.index, entry.index + 1)
                }
                ActionIcon("delete", "Remove ${entry.label}") {
                    reorder(entry.index, -1)
                }
            }
        }
    }
    ActionButton(
        label = "Add to override order",
        icon = "add",
        action = {
            session.showDialog(
                DialogState.ResolverOrder,
                mapOf(
                    "file" to config.file,
                    "index" to documentState.order.size.toString(),
                    "insert" to "true",
                    "json" to "{}",
                ),
            )
        },
    )
    contextErrors.forEach { errorText ->
        Text(errorText, color = MaterialTheme.colorScheme.error)
    }
}

/** Virtualized inline comparison table for resolved token differences across variant contexts. */
@Composable
fun Comparison(
    session: FoundrySession,
    modifier: Modifier = Modifier,
) {
    var query by remember { mutableStateOf("") }
    val matches = remember(session.comparison, query) {
        if (query.isBlank()) {
            session.comparison
        } else {
            session.comparison.filter { it.path.contains(query, ignoreCase = true) }
        }
    }

    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SearchField(query, "Search compared tokens", { query = it }, Modifier.fillMaxWidth())
        Row(Modifier.fillMaxWidth().padding(12.dp)) {
            Text("Token", Modifier.weight(2f))
            Text("Change", Modifier.weight(1f))
            Text("Preview", Modifier.weight(2f))
            Text("Compared variant", Modifier.weight(2f))
        }
        HorizontalDivider()
        if (matches.isEmpty()) {
            val emptyMessage = if (!session.repo.view?.contextErrors.isNullOrEmpty()) {
                "Choose the options for both variants to compare them."
            } else {
                "No differences in these tokens."
            }
            Text(emptyMessage)
        } else {
            MaterialLazyActionList(
                label = "Compared tokens",
                rowCount = matches.size,
                modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp),
            ) {
                itemsIndexed(matches, key = { index, item -> "$index:${item.path}" }) { index, change ->
                    MaterialListRowScope(index) {
                        Column(Modifier.fillMaxWidth()) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.weight(2f)) {
                                    ActionButton(
                                        label = change.path,
                                        action = {
                                            session.route = WorkspaceRoute.Tokens
                                            session.select(change.path)
                                            session.showInspector()
                                        },
                                    )
                                }
                                Text(change.kind, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                                ComparisonValueCell(
                                    problem = change.beforeProblem,
                                    value = change.before,
                                    modifier = Modifier.weight(2f),
                                )
                                ComparisonValueCell(
                                    problem = change.afterProblem,
                                    value = change.after,
                                    modifier = Modifier.weight(2f),
                                )
                            }
                            HorizontalDivider()
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ComparisonValueCell(
    problem: String?,
    value: JsonElement,
    modifier: Modifier = Modifier,
) {
    if (problem != null) {
        Text(
            text = problem,
            modifier = modifier,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
        )
        return
    }
    val swatch = remember(value) {
        if (value is JsonObject && value.containsKey("colorSpace")) ColorMath.swatch(value) else emptyList()
    }
    val display = remember(value) {
        if (value == JsonNull) {
            "Not set"
        } else {
            formatCompactValue(null, value).ifEmpty { value.toString() }
        }
    }
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (swatch.size == 3) {
            val fill = Color(
                red = swatch[0].toFloat().coerceIn(0f, 1f),
                green = swatch[1].toFloat().coerceIn(0f, 1f),
                blue = swatch[2].toFloat().coerceIn(0f, 1f),
            )
            Box(
                Modifier
                    .size(12.dp)
                    .clip(CircleShape)
                    .background(fill)
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape),
            )
        }
        Text(
            text = display,
            fontFamily = LocalCodeFont.current,
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

private fun loadResolverDocumentState(
    session: FoundrySession,
    file: String?,
): ResolverDocumentState {
    val snapshot = session.repo.project?.history?.current
    if (snapshot == null || file.isNullOrBlank()) return ResolverDocumentState()
    val doc = runCatching {
        session.engine.call("resolverDocument", snapshot, obj("file" to file.j())).jsonObject
    }.getOrNull() ?: obj()
    val orderElements = doc["resolutionOrder"]?.jsonArray.orEmpty()
    val entries = orderElements.mapIndexed { index, item ->
        val ref = (item as? JsonObject)?.string("\$ref").orEmpty()
        val label = ref
            .ifEmpty { "Inline entry ${index + 1}" }
            .replace("#/sets/", "Set · ")
            .replace("#/modifiers/", "Dimension · ")
        ResolutionOrderEntry(index = index, label = label, rawJson = item.toString())
    }
    return ResolverDocumentState(
        name = doc.string("name", file),
        order = entries,
        orderElements = orderElements,
    )
}

private fun loadResolverNodeJson(
    session: FoundrySession,
    file: String,
    kind: String,
    name: String,
): String {
    val snapshot = session.repo.project?.history?.current ?: return "{}"
    val doc = runCatching {
        session.engine.call("resolverDocument", snapshot, obj("file" to file.j())).jsonObject
    }.getOrNull() ?: return "{}"
    return doc[kind]?.jsonObject?.get(name)?.toString() ?: "{}"
}
