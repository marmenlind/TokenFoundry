package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.ContextImpactSection
import com.lindstruct.foundry.model.InheritanceImpactItem
import com.lindstruct.foundry.model.ReviewImpactItem
import com.lindstruct.foundry.model.ReviewStructure
import com.lindstruct.foundry.model.Source
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

private val INVALID_FILE_PATH_CHAR_REGEX = Regex("[\\\\:\\r\\n]")

/** In-memory token workspace with baseline snapshots, parsed files, and evaluated graph. */
data class Workspace(
    val name: String,
    val baseline: List<Source>,
    val files: List<ParsedFile>,
    val graph: TokenGraph,
)

/** File-level text change between two workspace states. */
data class FileChange(
    val path: String,
    val before: String? = null,
    val after: String? = null,
)

/** Thrown when a review operation produces no file changes. */
class NoChangesException : IllegalStateException("There are no changes to review.")

/** Thrown when merging repository or import changes requires conflict choices. */
class RepositoryConflictsException(
    message: String,
    val conflicts: List<JsonObject>,
) : RuntimeException(message)

/** Thrown when aligning renamed or moved source files requires user choices. */
class SourceRenamesException(
    message: String,
    val renames: List<JsonObject>,
) : RuntimeException(message)

/** Named resolver context input set used when computing review context impact. */
data class ReviewContextInput(
    val label: String,
    val inputs: Map<String, String>,
)

/** Resolver review scope specifying the manifest file and context variations to inspect. */
data class ResolverReviewScope(
    val file: String,
    val contexts: List<ReviewContextInput>,
    val labelPrefix: String? = null,
)

/** Result of a reviewed workspace mutation, including diff, impact, and diagnostics. */
data class EngineReview(
    val file: String,
    val diff: String,
    val next: Workspace,
    val path: String,
    val impact: List<ReviewImpactItem>,
    val inheritanceImpact: List<InheritanceImpactItem> = emptyList(),
    val typeImpact: List<JsonObject> = emptyList(),
    val validationErrors: List<String> = emptyList(),
    val contextImpact: List<ContextImpactSection> = emptyList(),
    val structure: ReviewStructure? = null,
    val importedValues: List<JsonObject> = emptyList(),
    val bulk: JsonObject? = null,
    val uninspectedSources: List<String> = emptyList(),
)

/** Token-level change between a workspace's baseline and current files. */
data class TokenBaselineChange(
    val path: String,
    val file: String,
    val kind: String,
    val type: String = "",
    val before: JsonElement? = null,
    val after: JsonElement? = null,
    val beforeDisplay: String = "",
    val afterDisplay: String = "",
    val beforeSwatch: List<Double> = emptyList(),
    val afterSwatch: List<Double> = emptyList(),
)

/** Raised when parsing a strict token file fails with a message and byte/char offset. */
class TokenFileException(
    message: String,
    val offset: Int,
) : RuntimeException(message)

internal data class RelocationEntry(
    val fromFile: String,
    val fromPath: String,
    val toFile: String,
    val toPath: String,
)

internal data class ProposalValueChange(
    val path: String,
    val before: JsonElement,
    val after: JsonElement,
)

internal fun requireParsedFile(path: String, text: String): ParsedFile {
    val parsed = parseTokenFile(path, text)
    val issue = parsed.parseIssue
    if (issue != null) {
        throw TokenFileException(issue.message, issue.offset ?: 0)
    }
    return parsed
}

internal fun canonicalJsonElement(value: JsonElement): JsonElement = when (value) {
    is JsonArray -> JsonArray(value.map(::canonicalJsonElement))
    is JsonObject -> JsonObject(
        value.keys.sorted().associateWith { key -> canonicalJsonElement(value.getValue(key)) },
    )
    is JsonPrimitive -> {
        if (value.isString || value.booleanOrNull != null) {
            value
        } else {
            val num = value.doubleOrNull
            if (num != null && num.isFinite()) toJsonNumber(num) else value
        }
    }
    is JsonNull -> JsonNull
}

internal fun valueKey(value: JsonElement?): String? {
    if (value == null) return null
    val normalized = canonicalJsonElement(value)
    return when (normalized) {
        is JsonNull -> "null"
        is JsonPrimitive -> {
            if (normalized.isString) {
                normalized.toString()
            } else {
                val boolVal = normalized.booleanOrNull
                if (boolVal != null) {
                    if (boolVal) "true" else "false"
                } else {
                    val longVal = normalized.longOrNull
                    if (longVal != null) {
                        longVal.toString()
                    } else {
                        val dbl = normalized.doubleOrNull
                        if (dbl != null && dbl.isFinite()) {
                            (if (dbl == 0.0) 0.0 else dbl).toString()
                        } else {
                            normalized.toString()
                        }
                    }
                }
            }
        }
        is JsonArray -> normalized.joinToString(",", "[", "]") { valueKey(it) ?: "null" }
        is JsonObject -> normalized.entries.joinToString(",", "{", "}") { (k, v) ->
            "${JsonPrimitive(k)}:${valueKey(v) ?: "null"}"
        }
    }
}

internal fun valueKeyMap(map: Map<String, JsonElement?>): String {
    val filtered = LinkedHashMap<String, JsonElement>()
    for ((key, value) in map) {
        if (value != null) filtered[key] = value
    }
    return valueKey(JsonObject(filtered)) ?: "{}"
}

/** Inspects parsed workspace files, scoping standalone diagnostics when resolvers exist. */
fun inspectFiles(files: List<ParsedFile>): TokenGraph {
    val ready = files.filter { it.parseIssue == null && !isProjectFile(it.path) }
    val manifests = ready.filter(::isResolverFile)
    val contextual = linkedSetOf<String>()
    val models = manifests.map { compileResolver(it, ready) }
    for (model in models) {
        contextual.addAll(model.sourceFiles)
    }
    val standalone = ready.filter { it.path !in contextual }
    val standalonePaths = standalone.mapTo(hashSetOf()) { it.path }
    val inspectInput = if (standalone.isNotEmpty() && models.isNotEmpty()) {
        standalone + ready.filter { it.path in contextual && !isResolverFile(it) }
    } else {
        standalone
    }
    var graph = inspectDocuments(inspectInput)
    if (models.isNotEmpty()) {
        val nonStandalone = graph.tokens.filterValues { it.file !in standalonePaths }.keys
        graph = graph.copy(
            documentDiagnostics = graph.documentDiagnostics.filter { it.file in standalonePaths },
            resolved = graph.resolved - nonStandalone,
            issues = graph.issues - nonStandalone,
            referenceIssues = graph.referenceIssues - nonStandalone,
            validation = graph.validation - nonStandalone,
        )
    }
    val extraDiagnostics = mutableListOf<DocumentDiagnostic>()
    for (model in models) {
        for (issue in model.issues) {
            extraDiagnostics.add(
                DocumentDiagnostic(
                    file = issue.file,
                    path = issue.parts,
                    message = issue.message,
                    tokenPath = null,
                    field = issue.parts.joinToString("/"),
                    severity = issue.severity,
                    targetKind = "source",
                    targetPath = "",
                ),
            )
        }
    }
    for (file in files) {
        val parseIssue = file.parseIssue ?: continue
        extraDiagnostics.add(
            DocumentDiagnostic(
                file = file.path,
                path = emptyList(),
                message = parseIssue.message,
                tokenPath = null,
                field = "",
                severity = "error",
                targetKind = "source",
                targetPath = "",
                offset = parseIssue.offset,
            ),
        )
    }
    return if (extraDiagnostics.isEmpty()) {
        graph
    } else {
        graph.copy(documentDiagnostics = graph.documentDiagnostics + extraDiagnostics)
    }
}

/** Validates paths, parses sources, and inspects the initial workspace graph. */
fun openWorkspace(
    name: String,
    sources: List<Source>,
    validateProject: Boolean = true,
): Workspace {
    if (validateProject) readProject(sources)
    val paths = hashSetOf<String>()
    val files = sources.map { (path, text) ->
        val invalidPart = path.split('/').any { it.isEmpty() || it == "." || it == ".." }
        if (INVALID_FILE_PATH_CHAR_REGEX.containsMatchIn(path) || invalidPart || !paths.add(path)) {
            throw IllegalArgumentException("Invalid or duplicate file path: $path")
        }
        parseTokenFile(path, text)
    }
    val baseline = files.map { Source(it.path, it.text) }
    return Workspace(name = name, baseline = baseline, files = files, graph = inspectFiles(files))
}

/** Produces a portable workspace snapshot with an updated project manifest. */
fun portableWorkspace(workspace: Workspace, root: String = ""): Workspace {
    val sources = projectSources(
        name = workspace.name,
        sources = workspace.files.map { Source(it.path, it.text) },
        root = root,
    )
    return openWorkspace(workspace.name, sources).copy(baseline = workspace.baseline)
}

/** Discards uncommitted workspace edits and restores the pinned baseline. */
fun discardWorkspaceChanges(workspace: Workspace): Workspace {
    val manifest = workspace.files.firstOrNull { isProjectFile(it.path) }
    val sources = if (manifest != null && workspace.baseline.none { isProjectFile(it.path) }) {
        projectSources(workspace.name, workspace.baseline + Source(manifest.path, manifest.text))
    } else {
        workspace.baseline
    }
    return openWorkspace(workspace.name, sources).copy(baseline = workspace.baseline)
}

/** Lists file-level differences between the workspace baseline and current files. */
fun workspaceChanges(workspace: Workspace): List<FileChange> =
    workspaceChanges(workspace.baseline, workspace.files)

internal fun workspaceChanges(baseline: List<Source>, files: List<ParsedFile>): List<FileChange> {
    val before = LinkedHashMap<String, String>(baseline.size)
    for (source in baseline) {
        before[source.path] = source.text
    }
    val changes = mutableListOf<FileChange>()
    for (file in files) {
        val original = before.remove(file.path)
        if (original != file.text) {
            changes.add(FileChange(path = file.path, before = original, after = file.text))
        }
    }
    for ((path, text) in before) {
        changes.add(FileChange(path = path, before = text, after = null))
    }
    return changes
}

private fun safeParseTree(path: String, text: String?): JsonObject? {
    if (text == null) return null
    val parsed = parseTokenFile(path, text)
    return if (parsed.parseIssue == null) parsed.tree else null
}

private data class AuthoredTokenInfo(
    val node: JsonObject,
    val type: String?,
)

private fun collectAuthoredTokens(
    tree: JsonObject,
    prefix: String = "",
    inheritedType: String? = null,
    out: LinkedHashMap<String, AuthoredTokenInfo> = linkedMapOf(),
): LinkedHashMap<String, AuthoredTokenInfo> {
    val groupType = tree["\$type"].asJsonString() ?: inheritedType
    for ((key, value) in tree) {
        if (value !is JsonObject) continue
        if (key == "\$root" && prefix.isNotEmpty() && (value.containsKey("\$value") || value.containsKey("\$ref"))) {
            val tokenType = value["\$type"].asJsonString() ?: groupType
            out["$prefix.\$root"] = AuthoredTokenInfo(value, tokenType)
            continue
        }
        if (key.startsWith('$')) continue
        val path = if (prefix.isEmpty()) key else "$prefix.$key"
        if (value.containsKey("\$value") || value.containsKey("\$ref")) {
            val tokenType = value["\$type"].asJsonString() ?: groupType
            out[path] = AuthoredTokenInfo(value, tokenType)
        } else {
            collectAuthoredTokens(value, path, groupType, out)
        }
    }
    return out
}

private fun tokenDisplayValue(node: JsonObject?): JsonElement? {
    if (node == null) return null
    if (node.containsKey("\$value")) return node["\$value"]
    val ref = node["\$ref"].asJsonString()
    return if (ref != null) JsonObject(mapOf("\$ref" to JsonPrimitive(ref))) else null
}

private fun compactDisplay(type: String?, value: JsonElement?): String {
    if (value == null || value is JsonNull) return ""
    return displayInput(type, value).replace('\n', ' ').trim()
}

private fun colorSwatch(type: String?, value: JsonElement?): List<Double> {
    if (type != "color" || value == null || value is JsonNull) return emptyList()
    return ColorMath.swatch(value)
}

/** Summarizes token-level additions, removals, and modifications against baseline. */
fun workspaceTokenChanges(workspace: Workspace): List<TokenBaselineChange> =
    workspaceTokenChanges(workspace.baseline, workspace.files)

internal fun workspaceTokenChanges(
    baseline: List<Source>,
    files: List<ParsedFile>,
): List<TokenBaselineChange> {
    val changes = workspaceChanges(baseline, files)
    val tokens = mutableListOf<TokenBaselineChange>()
    for ((path, before, after) in changes) {
        val beforeTree = safeParseTree(path, before)
        val afterTree = safeParseTree(path, after)
        if ((before != null && beforeTree == null) || (after != null && afterTree == null)) continue
        if ((beforeTree != null && isResolverFile(ParsedFile(path, "", beforeTree))) ||
            (afterTree != null && isResolverFile(ParsedFile(path, "", afterTree)))
        ) {
            continue
        }
        val beforeTokens = beforeTree?.let { collectAuthoredTokens(it) } ?: linkedMapOf()
        val afterTokens = afterTree?.let { collectAuthoredTokens(it) } ?: linkedMapOf()
        val allPaths = (beforeTokens.keys + afterTokens.keys).toList().sorted()
        for (tokenPath in allPaths) {
            val prevInfo = beforeTokens[tokenPath]
            val nextInfo = afterTokens[tokenPath]
            val prev = prevInfo?.node
            val next = nextInfo?.node
            if (valueKey(prev) == valueKey(next)) continue
            val kind = when {
                prev == null -> "added"
                next == null -> "removed"
                else -> "modified"
            }
            val beforeValue = tokenDisplayValue(prev)
            val afterValue = tokenDisplayValue(next)
            val beforeType = prevInfo?.type ?: nextInfo?.type
            val afterType = nextInfo?.type ?: prevInfo?.type
            val effectiveType = nextInfo?.type ?: prevInfo?.type.orEmpty()
            tokens.add(
                TokenBaselineChange(
                    path = tokenPath,
                    file = path,
                    kind = kind,
                    type = effectiveType,
                    before = beforeValue,
                    after = afterValue,
                    beforeDisplay = compactDisplay(beforeType, beforeValue),
                    afterDisplay = compactDisplay(afterType, afterValue),
                    beforeSwatch = colorSwatch(beforeType, beforeValue),
                    afterSwatch = colorSwatch(afterType, afterValue),
                ),
            )
        }
    }
    return tokens.sortedWith { a, b ->
        val byFile = a.file.compareTo(b.file)
        if (byFile != 0) byFile else a.path.compareTo(b.path)
    }
}

/** Renders a unified patch for a single [FileChange]. */
fun diffFile(change: FileChange): String {
    val oldPath = if (change.before == null) "/dev/null" else "a/${change.path}"
    val newPath = if (change.after == null) "/dev/null" else "b/${change.path}"
    return createTwoFilesPatch(oldPath, newPath, change.before ?: "", change.after ?: "")
}

internal fun pathUnder(root: String, path: String): Boolean =
    root.isEmpty() || path == root || path.startsWith("$root.")

internal fun relocatedPath(from: String, to: String, path: String): String {
    val suffix = path.substring(from.length).removePrefix(".")
    return listOf(to, suffix).filter { it.isNotEmpty() }.joinToString(".")
}

private fun settledRelocations(
    before: Workspace,
    files: List<ParsedFile>,
    after: TokenGraph,
): List<RelocationEntry> {
    val targets = files.associateBy { it.path }
    val original = before.files.associateBy { it.path }
    val removedFiles = before.files.filter { !targets.containsKey(it.path) }.associateBy { it.text }
    val moved = mutableListOf<RelocationEntry>()
    for (file in files) {
        if (original.containsKey(file.path)) continue
        val prior = removedFiles[file.text] ?: continue
        moved.add(RelocationEntry(prior.path, "", file.path, ""))
    }
    val removed = LinkedHashMap<String, MutableList<Pair<String, String>>>()
    val observed = hashSetOf<String>()
    fun remember(path: String, file: String, node: JsonElement?) {
        val obj = node as? JsonObject ?: return
        val targetTree = targets[file]?.tree ?: JsonObject(emptyMap())
        if (nodeAt(targetTree, path) != null) return
        val key = valueKey(obj) ?: return
        if (!observed.add("$file\u0000$path")) return
        removed.getOrPut(key) { mutableListOf() }.add(file to path)
    }
    for (path in (before.graph.issues.keys + before.graph.validation.keys)) {
        val token = before.graph.tokens[path] ?: continue
        remember(path, token.file, token.authoredNode)
    }
    for (issue in before.graph.documentDiagnostics) {
        val tokenPath = issue.tokenPath
        if (issue.severity == "error" && !tokenPath.isNullOrEmpty()) {
            val origTree = original[issue.file]?.tree ?: JsonObject(emptyMap())
            remember(tokenPath, issue.file, nodeAt(origTree, tokenPath))
        }
    }
    val matched = hashSetOf<String>()
    fun match(path: String, file: String, node: JsonElement?) {
        val obj = node as? JsonObject ?: return
        val key = valueKey(obj) ?: return
        val candidates = removed[key] ?: return
        if (candidates.size != 1) return
        val (fromFile, fromPath) = candidates[0]
        val origTree = original[file]?.tree ?: JsonObject(emptyMap())
        if (!matched.add(key) || nodeAt(origTree, path) != null) return
        moved.add(RelocationEntry(fromFile, fromPath, file, path))
    }
    for (path in (after.issues.keys + after.validation.keys)) {
        val token = after.tokens[path] ?: continue
        match(path, token.file, token.authoredNode)
    }
    for (issue in after.documentDiagnostics) {
        val tokenPath = issue.tokenPath
        if (issue.severity == "error" && !tokenPath.isNullOrEmpty()) {
            val targetTree = targets[issue.file]?.tree ?: JsonObject(emptyMap())
            match(tokenPath, issue.file, nodeAt(targetTree, tokenPath))
        }
    }
    return moved
}

internal fun reviewFiles(
    workspace: Workspace,
    files: List<ParsedFile>,
    editedValues: Set<String>,
    path: String,
    rejectNewInvalid: Boolean = false,
    relocations: List<RelocationEntry> = emptyList(),
    knownWorkspace: Workspace? = null,
    previewValidation: Boolean = false,
    sourceMove: SourceMove? = null,
    settled: Boolean = false,
): EngineReview {
    var currentFiles = files
    if (currentFiles.any { isProjectFile(it.path) }) {
        val sources = projectSources(
            name = workspace.name,
            sources = currentFiles.map { Source(it.path, it.text) },
            root = "",
            move = sourceMove,
        )
        currentFiles = sources.map { source ->
            currentFiles.firstOrNull { it.path == source.path && it.text == source.text }
                ?: requireParsedFile(source.path, source.text)
        }
    }
    val updated = inspectFiles(currentFiles)
    val moves = if (settled) settledRelocations(workspace, currentFiles, updated) else relocations
    val validationErrors = mutableListOf<String>()

    fun reportValidation(message: String) {
        if (!previewValidation) throw IllegalStateException(message)
        validationErrors.add(message)
    }

    fun previousPath(id: String): String {
        val file = updated.tokens[id]?.file
        val move = moves.firstOrNull { file == it.toFile && pathUnder(it.toPath, id) }
        return if (move != null) relocatedPath(move.toPath, move.fromPath, id) else id
    }

    fun knownAt(id: String): TokenGraph? =
        if (knownWorkspace?.graph?.tokens?.get(id)?.file == updated.tokens[id]?.file) {
            knownWorkspace?.graph
        } else {
            null
        }

    for ((id, issue) in updated.issues) {
        val previous = previousPath(id)
        val known = knownAt(id)
        val previousIssue = workspace.graph.issues[previous]
        val knownIssue = known?.issues?.get(id)
        val existing = linkedSetOf<String>()
        if (previousIssue != null) existing.addAll(referenceProblems(workspace.graph, previous, previousIssue))
        if (known != null && knownIssue != null) existing.addAll(referenceProblems(known, id, knownIssue))
        for (problem in referenceProblems(updated, id, issue)) {
            if (problem !in existing || (id in editedValues && !rejectNewInvalid)) {
                reportValidation("$id · $problem")
            }
        }
    }

    for ((id, problems) in updated.validation) {
        val before = previousPath(id)
        if (id in editedValues && !rejectNewInvalid) {
            if (!previewValidation) throw IllegalStateException("$id · ${problems.joinToString("\n")}")
            for (problem in problems) reportValidation("$id · $problem")
            continue
        }
        if (rejectNewInvalid || workspace.graph.tokens.containsKey(before)) {
            val known = workspace.graph.validation[before].orEmpty()
            val local = knownAt(id)?.validation?.get(id).orEmpty()
            val introduced = problems.filter { it !in known && it !in local }
            for (problem in introduced) reportValidation("$id · $problem")
        }
    }

    val previousDiagnostics = workspace.graph.documentDiagnostics.mapTo(hashSetOf()) { issue ->
        val issueTokenPath = issue.tokenPath.orEmpty()
        val moved = moves.firstOrNull { it.fromFile == issue.file && pathUnder(it.fromPath, issueTokenPath) }
        val mapped = when {
            moved != null -> issue.copy(
                file = moved.toFile,
                tokenPath = relocatedPath(moved.fromPath, moved.toPath, issueTokenPath).ifEmpty { null },
            )
            sourceMove != null && issue.file == sourceMove.from -> issue.copy(file = sourceMove.to)
            else -> issue
        }
        diagnosticKey(mapped)
    }
    knownWorkspace?.graph?.documentDiagnostics?.forEach { previousDiagnostics.add(diagnosticKey(it)) }
    for (issue in updated.documentDiagnostics) {
        if (issue.severity == "error" && diagnosticKey(issue) !in previousDiagnostics) {
            reportValidation("${issue.file} · ${issue.tokenPath.orEmpty()} · ${issue.field} · ${issue.message}")
        }
    }

    val review = describeReview(workspace, workspace.copy(files = currentFiles, graph = updated), path)
    return if (validationErrors.isEmpty()) review else review.copy(validationErrors = validationErrors)
}

private fun describeReview(before: Workspace, next: Workspace, path: String): EngineReview {
    val changes = workspaceChanges(before.files.map { Source(it.path, it.text) }, next.files)
    if (changes.isEmpty()) throw NoChangesException()
    val resolvedKeys = LinkedHashSet<String>(before.graph.resolved.size + next.graph.resolved.size)
    resolvedKeys.addAll(before.graph.resolved.keys)
    resolvedKeys.addAll(next.graph.resolved.keys)
    val impact = resolvedKeys.mapNotNull { id ->
        val previous = before.graph.resolved[id]
        val after = next.graph.resolved[id]
        if (valueKey(previous) == valueKey(after)) {
            null
        } else {
            ReviewImpactItem(
                path = id,
                before = previous ?: JsonNull,
                after = after ?: JsonNull,
            )
        }
    }
    val typeImpact = before.graph.tokens.entries.mapNotNull { (tokenPath, token) ->
        val candidate = next.graph.tokens[tokenPath]
        if (candidate != null && token.type != candidate.type) {
            val map = linkedMapOf<String, JsonElement>("path" to JsonPrimitive(tokenPath))
            token.type?.let { map["before"] = JsonPrimitive(it) }
            candidate.type?.let { map["after"] = JsonPrimitive(it) }
            JsonObject(map)
        } else {
            null
        }
    }
    val inheritanceImpact = mutableListOf<InheritanceImpactItem>()
    for ((tokenPath, entry) in before.graph.tokens) {
        val prevSource = entry.inheritedSource ?: continue
        val after = next.graph.tokens[tokenPath]
        if (after == null) {
            inheritanceImpact.add(InheritanceImpactItem(path = tokenPath, change = "Removed"))
        } else if (after.inheritedSource?.file != prevSource.file || after.inheritedSource.path != prevSource.path) {
            inheritanceImpact.add(InheritanceImpactItem(path = tokenPath, change = "Source changed"))
        }
    }
    for ((tokenPath, entry) in next.graph.tokens) {
        if (entry.inheritedSource != null && before.graph.tokens[tokenPath]?.inheritedSource == null) {
            val change = if (before.graph.tokens.containsKey(tokenPath)) "Source changed" else "Added"
            inheritanceImpact.add(InheritanceImpactItem(path = tokenPath, change = change))
        }
    }
    val uninspectedSources = next.files.filter { it.parseIssue != null }.map { it.path }
    return EngineReview(
        file = changes.joinToString(", ") { it.path },
        diff = changes.joinToString("") { diffFile(it) },
        next = next,
        path = path,
        impact = impact,
        inheritanceImpact = inheritanceImpact,
        typeImpact = typeImpact,
        uninspectedSources = uninspectedSources,
    )
}

internal fun reviewSavedFiles(original: Workspace, files: List<ParsedFile>): EngineReview =
    reviewAffectedResolvers(
        workspace = original,
        review = reviewFiles(
            workspace = original,
            files = files,
            editedValues = emptySet(),
            path = "",
            rejectNewInvalid = true,
            previewValidation = true,
            settled = true,
        ),
    )

/** Reviews all changes in [workspace] against its pinned baseline. */
fun reviewWorkspace(workspace: Workspace): EngineReview {
    val original = openWorkspace(workspace.name, workspace.baseline, validateProject = false)
    return reviewSavedFiles(original, workspace.files)
}

/** Reverts all changes in a single source file back to its baseline state. */
fun revertFileChange(workspace: Workspace, filePath: String): Workspace {
    if (isProjectFile(filePath) && workspace.baseline.none { it.path == filePath }) {
        throw IllegalArgumentException("Save the project manifest with its source files.")
    }
    val baselineIndex = workspace.baseline.indexOfFirst { it.path == filePath }
    val baselineFile = if (baselineIndex >= 0) workspace.baseline[baselineIndex] else null
    val currentSources = workspace.files.map { Source(it.path, it.text) }
    val nextSources: List<Source> = if (baselineFile != null) {
        if (currentSources.any { it.path == filePath }) {
            currentSources.map { if (it.path == filePath) Source(filePath, baselineFile.text) else it }
        } else {
            val result = mutableListOf<Source>()
            var inserted = false
            val beforeSet = workspace.baseline.subList(0, baselineIndex).mapTo(hashSetOf()) { it.path }
            for (file in currentSources) {
                if (!inserted && file.path !in beforeSet) {
                    result.add(Source(filePath, baselineFile.text))
                    inserted = true
                }
                result.add(file)
            }
            if (!inserted) result.add(Source(filePath, baselineFile.text))
            result
        }
    } else {
        if (currentSources.size <= 1) {
            throw IllegalStateException("Keep at least one source file in the workspace.")
        }
        currentSources.filter { it.path != filePath }
    }
    val finalSources = if (nextSources.any { isProjectFile(it.path) }) {
        projectSources(workspace.name, nextSources)
    } else {
        nextSources
    }
    return openWorkspace(workspace.name, finalSources).copy(baseline = workspace.baseline)
}

/** Reverts a single token definition inside [filePath] back to its baseline value. */
fun revertTokenChange(workspace: Workspace, filePath: String, tokenPath: String): Workspace {
    val baselineFile = workspace.baseline.firstOrNull { it.path == filePath }
    val currentFile = workspace.files.firstOrNull { it.path == filePath }
    val baselineTree = baselineFile?.let { requireParsedFile(filePath, it.text).tree }
    val baselineNode = baselineTree?.let { nodeAt(it, tokenPath) }
    if (baselineFile == null && baselineNode == null && currentFile == null) return workspace
    val baseText = currentFile?.text ?: "{}"
    val formattingOptions = formatOptions(baseText)
    var editedText = applyEdits(
        baseText,
        modify(baseText, tokenPath.split('.'), baselineNode, formattingOptions),
    )
    if (baselineNode == null) {
        val parts = tokenPath.split('.').toMutableList()
        while (parts.size > 1) {
            parts.removeAt(parts.lastIndex)
            val parsed = requireParsedFile(filePath, editedText).tree
            val parentStr = parts.joinToString(".")
            val currentParent = nodeAt(parsed, parentStr)
            val baselineParent = baselineTree?.let { nodeAt(it, parentStr) }
            if (currentParent !is JsonObject || currentParent.isNotEmpty() || baselineParent != null) break
            editedText = applyEdits(editedText, modify(editedText, parts, null, formattingOptions))
        }
    }
    val parsedEdited = requireParsedFile(filePath, editedText).tree
    if (baselineFile != null && baselineTree != null && valueKey(parsedEdited) == valueKey(baselineTree)) {
        editedText = baselineFile.text
    }
    val currentSources = workspace.files.map { Source(it.path, it.text) }
    val nextSources: List<Source> = when {
        baselineFile == null && parsedEdited.isEmpty() && currentSources.size > 1 ->
            currentSources.filter { it.path != filePath }
        currentSources.any { it.path == filePath } ->
            currentSources.map { if (it.path == filePath) Source(filePath, editedText) else it }
        else -> currentSources + Source(filePath, editedText)
    }
    val finalSources = if (nextSources.any { isProjectFile(it.path) }) {
        projectSources(workspace.name, nextSources)
    } else {
        nextSources
    }
    return openWorkspace(workspace.name, finalSources).copy(baseline = workspace.baseline)
}

internal fun parseProposal(text: String): List<ProposalValueChange> {
    val document = try {
        parseJsonSafe(text)
    } catch (failure: Throwable) {
        throw IllegalArgumentException("Invalid JSON. Choose a .json file with token value changes.", failure)
    }
    val obj = document as? JsonObject
    val schemaVersion = obj?.get("schemaVersion")?.asFiniteDouble()
    val changes = obj?.get("changes") as? JsonArray
    if (obj == null || schemaVersion != 1.0 || changes == null || changes.isEmpty()) {
        throw IllegalArgumentException(
            "No token value changes found. Choose JSON with old and new values, " +
                "or use Add tokens to import DTCG sources.",
        )
    }
    val paths = hashSetOf<String>()
    return changes.mapIndexed { index, change ->
        val entry = change as? JsonObject
        val path = entry?.get("path").asJsonString()
        val before = entry?.get("before")
        val after = entry?.get("after")
        if (entry == null || path.isNullOrEmpty() || !paths.add(path) ||
            !entry.containsKey("before") || !entry.containsKey("after") || before == null || after == null
        ) {
            throw IllegalArgumentException(
                "Invalid change at entry ${index + 1}. List each token once with its old and new values.",
            )
        }
        ProposalValueChange(path = path, before = before, after = after)
    }
}
