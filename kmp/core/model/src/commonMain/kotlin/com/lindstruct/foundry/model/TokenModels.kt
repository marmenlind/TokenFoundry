package com.lindstruct.foundry.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

@Serializable
data class Source(
    val path: String,
    val text: String,
)

@Serializable
data class Snapshot(
    val name: String,
    val files: List<Source>,
    val baseline: List<Source> = files,
)

@Serializable
data class Consumers(
    val direct: List<String> = emptyList(),
    val downstream: List<String> = emptyList(),
)

@Serializable
data class TokenOrigin(
    val file: String = "",
    val set: String = "",
    val context: String = "",
    val parts: List<String> = emptyList(),
)

@Serializable
data class TokenReferenceEdge(
    val target: String = "",
    val text: String = "",
)

/** Lightweight token projection for virtualized grid rows and instant search/filtering. */
@Serializable
data class TokenSummary(
    val path: String,
    val file: String,
    val sourceParts: List<String> = emptyList(),
    val type: String = "",
    val input: String = "",
    val resolvedInput: String = "",
    val displayValue: String = "",
    val displayResolved: String = "",
    val description: String = "",
    val inherited: Boolean = false,
    val overrides: Boolean = false,
    val deprecated: Boolean = false,
    val deprecatedReason: String = "",
    val issue: String = "",
    val isAlias: Boolean = false,
    val isStructuredRef: Boolean = false,
    val swatch: List<Double> = emptyList(),
) {
    val searchKey: String = buildString {
        append(path.lowercase())
        append('\n')
        append(type.lowercase())
        append('\n')
        append(input.lowercase())
        append('\n')
        append(description.lowercase())
        append('\n')
        append(resolvedInput.lowercase())
    }
}

/** Full token AST node and relationship graph fetched lazily when inspecting a token. */
@Serializable
data class TokenDetails(
    val path: String,
    val file: String,
    val sourceParts: List<String> = emptyList(),
    val type: String = "",
    val node: JsonObject = JsonObject(emptyMap()),
    val value: JsonElement = JsonNull,
    val resolved: JsonElement = JsonNull,
    val input: String = "",
    val resolvedInput: String = "",
    val description: String = "",
    val inherited: Boolean = false,
    val overrides: Boolean = false,
    val deprecated: JsonElement = JsonPrimitive(false),
    val issue: String = "",
    val consumers: Consumers = Consumers(),
    val origins: List<TokenOrigin> = emptyList(),
    val references: List<TokenReferenceEdge> = emptyList(),
    val preview: String? = null,
    val swatch: List<Double> = emptyList(),
)

@Serializable
data class CreationSource(
    val key: String,
    val label: String,
)

@Serializable
data class GroupRow(
    val path: String,
    val files: List<String> = emptyList(),
    val type: String = "",
    val creationSources: List<CreationSource> = emptyList(),
)

@Serializable
data class Diagnostic(
    val file: String,
    val path: String = "",
    val field: String = "",
    val message: String,
    val severity: String = "error",
)

@Serializable
data class ModifierOption(
    val name: String,
    val contexts: List<String>,
    val defaultContext: String = "",
    val sources: Map<String, List<String>> = emptyMap(),
)

@Serializable
data class ResolverInfo(
    val file: String,
    val sets: List<String>,
    val modifiers: List<ModifierOption>,
)

@Serializable
data class FileChange(
    val path: String,
    val before: String? = null,
    val after: String? = null,
)

@Serializable
data class TokenChangeSummary(
    val path: String,
    val file: String = "",
    val kind: String = "",
    val type: String = "",
    val before: JsonElement = JsonNull,
    val after: JsonElement = JsonNull,
    val beforeDisplay: String = "",
    val afterDisplay: String = "",
    val beforeSwatch: List<Double> = emptyList(),
    val afterSwatch: List<Double> = emptyList(),
)

@Serializable
data class WorkspaceChanges(
    val changes: List<FileChange> = emptyList(),
    val tokenChanges: List<TokenChangeSummary> = emptyList(),
)

@Serializable
data class ReviewImpactItem(
    val path: String = "",
    val before: JsonElement = JsonNull,
    val after: JsonElement = JsonNull,
    val kind: String = "",
    val beforeProblem: String? = null,
    val afterProblem: String? = null,
)

@Serializable
data class InheritanceImpactItem(
    val path: String = "",
    val change: String = "",
)

@Serializable
data class ContextImpactSection(
    val label: String = "Context impact",
    val errors: List<String> = emptyList(),
    val changes: List<ReviewImpactItem> = emptyList(),
)

@Serializable
data class StructurePathChange(
    val from: String = "",
    val to: String? = null,
)

@Serializable
data class ReviewStructure(
    val title: String = "",
    val paths: List<StructurePathChange> = emptyList(),
)

@Serializable
data class BulkReviewSummary(
    val records: List<ReviewImpactItem> = emptyList(),
)

@Serializable
data class WorkspaceView(
    val snapshot: Snapshot? = null,
    val revision: String,
    val baselineRevision: String,
    val rows: List<TokenSummary> = emptyList(),
    val groups: List<GroupRow> = emptyList(),
    val diagnostics: List<Diagnostic> = emptyList(),
    val contextErrors: List<String> = emptyList(),
    val resolvers: List<ResolverInfo> = emptyList(),
    val hasChanges: Boolean = false,
    val changedFileCount: Int = 0,
    val changes: List<FileChange> = emptyList(),
    val tokenChanges: List<TokenChangeSummary> = emptyList(),
)

@Serializable
data class Review(
    val view: WorkspaceView,
    val diff: String,
    val path: String = "",
    val validationErrors: List<String> = emptyList(),
    val impact: List<ReviewImpactItem> = emptyList(),
    val inheritanceImpact: List<InheritanceImpactItem> = emptyList(),
    val typeImpact: List<ReviewImpactItem> = emptyList(),
    val contextImpact: List<ContextImpactSection> = emptyList(),
    val structure: ReviewStructure? = null,
    val importedValues: List<ReviewImpactItem> = emptyList(),
    val previewChanges: List<FileChange>? = null,
    val bulk: BulkReviewSummary? = null,
    val uninspectedSources: List<String> = emptyList(),
)

@Serializable
data class ReferenceFieldChoice(
    val field: List<String> = emptyList(),
    val value: JsonElement = JsonNull,
    val type: String = "",
    val display: String = "",
)

@Serializable
data class ReferenceTokenChoice(
    val path: String,
    val type: String = "",
    val value: JsonElement = JsonNull,
    val whole: Boolean = false,
    val display: String = "",
    val swatch: List<Double> = emptyList(),
    val fields: List<ReferenceFieldChoice> = emptyList(),
)

@Serializable
data class ReferenceChoicesResult(
    val tokens: List<ReferenceTokenChoice> = emptyList(),
    val groups: List<String> = emptyList(),
)

@Serializable
data class ColorSpaceOption(
    val key: String,
    val name: String,
)

@Serializable
data class ColorInfo(
    val spaces: List<ColorSpaceOption> = emptyList(),
    val labels: List<String> = emptyList(),
    val hex: String? = null,
    val preview: List<Double> = emptyList(),
)

@Serializable
data class MoveTargetSite(
    val file: String = "",
    val parts: List<String> = emptyList(),
)

@Serializable
data class MoveTargetGroup(
    val path: String,
    val sites: List<MoveTargetSite> = emptyList(),
    val layer: JsonElement? = null,
    val files: List<String> = emptyList(),
)

@Serializable
data class BulkOptionField(
    val pointer: String,
    val label: String,
    val type: String,
)

@Serializable
data class BulkOptionsResult(
    val options: List<BulkOptionField> = emptyList(),
    val type: String = "",
    val initial: JsonElement = JsonNull,
    val file: String = "",
    val incompatible: List<String> = emptyList(),
)

@Serializable
data class SourceChoiceItem(
    val label: String,
    val reference: String,
)

@Serializable
data class ServiceStatusBadge(
    val state: String,
    val label: String,
)

@Serializable
data class ServiceStatusEntry(
    val connection: ServiceStatusBadge,
    val sync: ServiceStatusBadge,
)

@Serializable
data class ServiceStatusSummary(
    val github: ServiceStatusEntry,
    val figma: ServiceStatusEntry,
)

class DomainFailure(
    message: String,
    val conflicts: JsonArray = JsonArray(emptyList()),
    val code: String = "",
    val status: Int = 0,
    val renames: JsonArray = JsonArray(emptyList()),
) : Exception(message)

val tokenTypes = listOf(
    "color",
    "dimension",
    "fontFamily",
    "fontWeight",
    "duration",
    "cubicBezier",
    "number",
    "strokeStyle",
    "border",
    "transition",
    "shadow",
    "gradient",
    "typography",
)
