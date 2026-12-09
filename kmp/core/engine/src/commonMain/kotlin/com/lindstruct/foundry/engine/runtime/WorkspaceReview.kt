package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.ReviewStructure
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.StructurePathChange
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

private val BRACE_REGEX = Regex("[{}]")
private val CRLF_OR_LF_REGEX = Regex("\\r?\\n")

/** Import resolution choice for a source file in [reviewAddSources]. */
sealed interface SourceImportChoice {
    data object Merge : SourceImportChoice
    data object Skip : SourceImportChoice
    data class Rename(val path: String) : SourceImportChoice
}

/** Destination layer, source site, and logical group for cross-set resolver moves. */
data class MoveDestination(
    val layer: ResolverLayer,
    val source: ResolverOrigin,
    val group: String,
)

/** Single path entry for [reviewResolverStructure]. */
data class StructureChange(
    val path: String,
    val to: String? = null,
)

private data class ResolverDefinitionMove(
    val file: String,
    val destinationFile: String,
    val path: String,
    val logical: String,
    val from: List<String>,
    val to: List<String>,
)

private data class AliasMatch(
    val file: String,
    val parts: List<String>,
    val text: String,
    var replacement: String? = null,
)

private data class FileAliasEdit(
    val parts: List<String>,
    val text: String,
    val replacement: String,
)

/** Reviews applying a token value proposal JSON document. */
fun reviewProposal(workspace: Workspace, text: String): EngineReview {
    val changes = parseProposal(text).filter { valueKey(it.before) != valueKey(it.after) }
    if (changes.isEmpty()) {
        throw IllegalArgumentException("The file lists the same values before and after.")
    }
    val missing = changes.filter { !workspace.graph.tokens.containsKey(it.path) }
    if (missing.isNotEmpty()) {
        val missingPaths = missing.joinToString("\n") { it.path }
        throw IllegalStateException(
            "Tokens missing. Open the files that contain them together, then import again.\n$missingPaths",
        )
    }
    val sources = workspace.files.associateByTo(linkedMapOf()) { it.path }
    for ((path, before, after) in changes) {
        val primary = workspace.graph.tokens[path]
            ?: throw IllegalStateException("Missing token $path")
        for (token in editableDefinitions(workspace, path)) {
            if (valueKey(token.value) != valueKey(before)) {
                throw IllegalStateException(
                    "Value mismatch for $path. Check the open token file and the old value in the import.",
                )
            }
            val source = sources[token.file]
                ?: throw IllegalStateException("Missing token file ${token.file}")
            val change = TokenChange(
                path = path,
                node = mapOf("\$value" to rebaseReferences(after, primary.file, token.file)),
                create = false,
            )
            sources[token.file] = if (token.inheritedSource != null) {
                overrideToken(source, token, change)
            } else {
                editFile(source, change)
            }
        }
    }
    val review = reviewFiles(
        workspace = workspace,
        files = sources.values.toList(),
        editedValues = changes.mapTo(hashSetOf()) { it.path },
        path = "",
    )
    return review.copy(
        importedValues = changes.map {
            JsonObject(
                linkedMapOf(
                    "path" to JsonPrimitive(it.path),
                    "before" to it.before,
                    "after" to it.after,
                ),
            )
        },
    )
}

/** Reviews adding a new source file at [path] with raw [text]. */
fun reviewCreateSource(workspace: Workspace, path: String, text: String): EngineReview {
    if (workspace.files.any { it.path.startsWith("$path/") || path.startsWith("${it.path}/") }) {
        throw IllegalArgumentException("The destination conflicts with an open source file.")
    }
    val rawSources = workspace.files.map { Source(it.path, it.text) } + Source(path, text)
    val projectInput = if (rawSources.any { isProjectFile(it.path) }) {
        projectSources(workspace.name, rawSources)
    } else {
        rawSources
    }
    val next = openWorkspace(workspace.name, projectInput)
    return reviewAffectedResolvers(
        workspace,
        reviewFiles(workspace, next.files, emptySet(), "", rejectNewInvalid = true),
    )
}

/** Reviews importing or merging external source files into [workspace]. */
fun reviewAddSources(
    workspace: Workspace,
    input: List<Source>,
    choices: Map<String, SourceImportChoice> = emptyMap(),
    definitions: List<RepositoryChoice> = emptyList(),
): EngineReview {
    val sources = workspace.files.associateTo(linkedMapOf()) { it.path to Source(it.path, it.text) }
    var imported = openWorkspace("Import", input.filter { !isProjectFile(it.path) }).files
    for ((from, choice) in choices) {
        if (choice !is SourceImportChoice.Rename) continue
        imported = imported.map { file ->
            val path = if (file.path == from) choice.path else file.path
            val rewritten = rewriteSourcePointers(file, from, choice.path)
            requireParsedFile(path, rewritten.text)
        }
    }
    val renamed = choices.entries.mapNotNull { (from, choice) ->
        (choice as? SourceImportChoice.Rename)?.let { it.path to from }
    }.toMap()
    val conflicts = mutableListOf<JsonObject>()
    for (source in imported) {
        val originalPath = renamed[source.path] ?: source.path
        val choice = choices[originalPath]
        if (choice == SourceImportChoice.Skip) continue
        val path = source.path
        val existing = sources[path]
        if (existing?.text == source.text) continue
        if (existing != null && (choice != SourceImportChoice.Merge || path != originalPath)) {
            throw IllegalStateException(
                "A different file already exists at $path. Choose Merge tokens, Skip or another path.",
            )
        }
        try {
            val text = if (existing != null) {
                mergeTokenImport(
                    current = existing,
                    incoming = source.text,
                    choices = definitions.filter { repositoryChoiceTarget(it.id)?.file == path },
                )
            } else {
                source.text
            }
            sources[path] = Source(path, text)
        } catch (failure: RepositoryConflictsException) {
            conflicts.addAll(failure.conflicts)
        }
    }
    if (conflicts.isNotEmpty()) {
        val firstFile = conflicts.firstOrNull()?.get("file").asJsonString() ?: "A source file"
        throw RepositoryConflictsException(
            "$firstFile changed in the repository. Choose the definitions to keep before saving.",
            conflicts,
        )
    }
    val files = openWorkspace(workspace.name, projectSources(workspace.name, sources.values.toList())).files
    val review = reviewFiles(workspace, files, emptySet(), "", previewValidation = true)
    return reviewAffectedResolvers(
        workspace,
        review.copy(structure = ReviewStructure(title = "Add token sources", paths = emptyList())),
    )
}

/** Reviews replacing the workspace's sources with an imported snapshot [sources]. */
fun reviewImportedSources(workspace: Workspace, sources: List<Source>): EngineReview {
    if (sources.size == workspace.files.size &&
        sources.all { source -> workspace.files.any { it.path == source.path && it.text == source.text } }
    ) {
        throw NoChangesException()
    }
    val input = if (workspace.files.any { isProjectFile(it.path) }) {
        projectSources(workspace.name, sources)
    } else {
        sources
    }
    val files = openWorkspace(workspace.name, input).files
    val review = reviewAffectedResolvers(
        workspace,
        reviewFiles(workspace, files, emptySet(), "", previewValidation = true),
    )
    val projectName = readProject(files.map { Source(it.path, it.text) })?.name ?: workspace.name
    return review.copy(next = review.next.copy(name = projectName))
}

/** Reviews renaming, moving, or removing a source file [from] -> [to]. */
fun reviewSourcePath(workspace: Workspace, from: String, to: String? = null): EngineReview {
    if (isProjectFile(from) || (to != null && isProjectFile(to))) {
        throw IllegalArgumentException("The project manifest must stay at $PROJECT_MANIFEST_FILE.")
    }
    val source = workspace.files.firstOrNull { it.path == from }
        ?: throw IllegalArgumentException("Missing source file.")
    if (to == from) throw IllegalArgumentException("Enter a different path.")
    if (to == null && workspace.files.count { !isProjectFile(it.path) } == 1) {
        throw IllegalStateException("Create another source file before removing the last one.")
    }
    if (to != null && workspace.files.any {
            it.path == to || it.path.startsWith("$to/") || to.startsWith("${it.path}/")
        }
    ) {
        throw IllegalArgumentException("The destination conflicts with an open source file.")
    }
    val updated = workspace.files.mapNotNull { file ->
        if (to == null) {
            if (file === source) null else file
        } else {
            val rewritten = rewriteSourcePointers(file, from, to)
            val path = if (file === source) to else file.path
            when {
                path == file.path && rewritten.text == file.text -> file
                rewritten.text == file.text -> file.copy(path = path)
                else -> requireParsedFile(path, rewritten.text)
            }
        }
    }
    if (to != null) openWorkspace(workspace.name, listOf(Source(to, source.text)))
    val review = reviewAffectedResolvers(
        workspace = workspace,
        review = reviewFiles(
            workspace = workspace,
            files = updated,
            editedValues = emptySet(),
            path = "",
            previewValidation = true,
            sourceMove = to?.let { SourceMove(from, it) },
        ),
        renamed = to?.let { from to it },
    )
    val action = when {
        to == null -> "Remove"
        from.substringBeforeLast('/', "") == to.substringBeforeLast('/', "") -> "Rename"
        else -> "Move"
    }
    val structurePath = StructurePathChange(from = from, to = to)
    return review.copy(
        structure = ReviewStructure(title = "$action source file", paths = listOf(structurePath)),
    )
}

/** Reviews renaming, moving, or removing a named resolver set. */
fun reviewSetPath(
    workspace: Workspace,
    resolver: String,
    from: String,
    destination: String? = null,
    targetFile: String = resolver,
): EngineReview {
    val definition = workspace.files.firstOrNull { it.path == resolver && isResolverFile(it) }
        ?: throw IllegalArgumentException("Missing Resolver document.")
    val target = workspace.files.firstOrNull {
        it.path == targetFile && isResolverFile(it) && it.parseIssue == null
    } ?: throw IllegalArgumentException("Missing destination Resolver.")
    val sets = definition.tree["sets"] as? JsonObject
        ?: throw IllegalArgumentException("Missing named sets.")
    if (!sets.containsKey(from)) throw IllegalArgumentException("Choose an existing set.")
    val to = destination?.trim()
    val move = targetFile != resolver
    val destinationSets = target.tree["sets"]
    if (destinationSets != null && destinationSets !is JsonObject) {
        throw IllegalStateException("Repair the destination\u2019s named sets before moving this set.")
    }
    if (destination != null &&
        (to.isNullOrEmpty() || (destinationSets is JsonObject && destinationSets.containsKey(to)))
    ) {
        throw IllegalArgumentException("Enter a unique set name in the destination.")
    }
    if (move && to.isNullOrEmpty()) {
        throw IllegalArgumentException("Enter a name for the moved set.")
    }
    val rewritten = workspace.files.map { file ->
        if (to.isNullOrEmpty()) {
            file
        } else {
            val result = rewriteSetPointers(file, SetLocation(resolver, from), SetLocation(targetFile, to))
            if (result.text == file.text) file else requireParsedFile(file.path, result.text)
        }
    }
    val sourceText = rewritten.firstOrNull { it.path == resolver }?.text
        ?: throw IllegalStateException("Missing source Resolver.")
    val sourceAst = parseTree(sourceText) ?: throw IllegalStateException("Missing Resolver source.")
    val sourceNode = findNodeAtLocation(sourceAst, listOf("sets", from))
        ?: throw IllegalStateException("Missing named set.")
    val files = rewritten.map { file ->
        if (file.path != resolver && file.path != targetFile) return@map file
        val formattingOptions = formatOptions(file.text)
        var text = file.text
        if (file.path == resolver) {
            text = if (!to.isNullOrEmpty() && !move) {
                val key = sourceNode.parent?.keyNode ?: throw IllegalStateException("Missing set name.")
                applyEdits(text, listOf(JsoncEdit(key.offset, key.length, JsonPrimitive(to).toString())))
            } else {
                var nextText = applyEdits(text, modify(text, listOf("sets", from), null, formattingOptions))
                if (to.isNullOrEmpty()) {
                    val oldRef = "#/sets/${escapePointerSegment(from)}"
                    val orderArr = definition.tree["resolutionOrder"] as? JsonArray
                    if (orderArr != null) {
                        val filtered = orderArr.filterNot { item ->
                            (item as? JsonObject)?.get("\$ref")?.asJsonString() == oldRef
                        }
                        if (filtered.size != orderArr.size) {
                            nextText = applyEdits(
                                nextText,
                                modify(nextText, listOf("resolutionOrder"), JsonArray(filtered), formattingOptions),
                            )
                        }
                    }
                }
                nextText
            }
        } else if (move && !to.isNullOrEmpty()) {
            text = applyEdits(text, modify(text, listOf("sets", to), JsonNull, formattingOptions))
            val targetAst = parseTree(text) ?: throw IllegalStateException("Missing destination Resolver.")
            val slot = findNodeAtLocation(targetAst, listOf("sets", to))
                ?: throw IllegalStateException("Missing destination set.")
            val raw = sourceText.substring(sourceNode.offset, sourceNode.offset + sourceNode.length)
            val beforeIndent = lineIndent(sourceText, sourceNode.offset)
            val afterIndent = lineIndent(text, slot.offset)
            val moved = raw.split(CRLF_OR_LF_REGEX).mapIndexed { index, line ->
                if (index == 0) {
                    line
                } else {
                    afterIndent + if (line.startsWith(beforeIndent)) line.substring(beforeIndent.length) else line
                }
            }.joinToString(formattingOptions.eol)
            text = applyEdits(text, listOf(JsoncEdit(slot.offset, slot.length, moved)))
        }
        if (text == file.text) file else requireParsedFile(file.path, text)
    }
    val review = reviewFiles(workspace, files, emptySet(), "", previewValidation = true)
    val paths = if (move && !to.isNullOrEmpty()) {
        listOf(StructurePathChange(from = "$resolver · $from", to = "$targetFile · $to"))
    } else {
        listOf(StructurePathChange(from = from, to = to))
    }
    val title = when {
        move -> "Review set move"
        !to.isNullOrEmpty() -> "Review set rename"
        else -> "Review set removal"
    }
    return review.copy(structure = ReviewStructure(title = title, paths = paths))
}

/** Reviews renaming or removing a variant modifier dimension [from] -> [to]. */
fun reviewModifierPath(
    workspace: Workspace,
    resolver: String,
    from: String,
    destination: String? = null,
): EngineReview {
    val definition = workspace.files.firstOrNull { it.path == resolver && isResolverFile(it) }
        ?: throw IllegalArgumentException("Missing Resolver document.")
    val modifiers = definition.tree["modifiers"] as? JsonObject
        ?: throw IllegalArgumentException("Missing variant dimensions.")
    if (!modifiers.containsKey(from)) throw IllegalArgumentException("Choose an existing variant dimension.")
    val to = destination?.trim()
    if (destination != null && (to.isNullOrEmpty() || (to != from && modifiers.containsKey(to)))) {
        throw IllegalArgumentException("Enter a unique variant dimension name.")
    }
    if (to == from) throw IllegalArgumentException("Enter a different variant dimension name.")
    val oldRef = "#/modifiers/${escapePointerSegment(from)}"
    val newRef = to?.let { "#/modifiers/${escapePointerSegment(it)}" }
    val formattingOptions = formatOptions(definition.text)
    var text = definition.text
    val orderArr = definition.tree["resolutionOrder"] as? JsonArray
    if (orderArr != null) {
        if (to == null) {
            val filtered = orderArr.filterNot { item ->
                (item as? JsonObject)?.get("\$ref")?.asJsonString() == oldRef
            }
            if (filtered.size != orderArr.size) {
                text = applyEdits(text, modify(text, listOf("resolutionOrder"), JsonArray(filtered), formattingOptions))
            }
        } else if (newRef != null) {
            val mapped = orderArr.map { item ->
                val obj = item as? JsonObject
                if (obj?.get("\$ref")?.asJsonString() == oldRef) {
                    JsonObject(obj + ("\$ref" to JsonPrimitive(newRef)))
                } else {
                    item
                }
            }
            text = applyEdits(text, modify(text, listOf("resolutionOrder"), JsonArray(mapped), formattingOptions))
        }
    }
    if (to == null) {
        text = applyEdits(text, modify(text, listOf("modifiers", from), null, formattingOptions))
    } else {
        val ast = parseTree(text) ?: throw IllegalStateException("Missing Resolver source.")
        val modNode = findNodeAtLocation(ast, listOf("modifiers", from))
            ?: throw IllegalStateException("Missing variant dimension.")
        val keyNode = modNode.parent?.keyNode ?: throw IllegalStateException("Missing dimension name.")
        text = applyEdits(text, listOf(JsoncEdit(keyNode.offset, keyNode.length, JsonPrimitive(to).toString())))
    }
    val nextFile = requireParsedFile(definition.path, text)
    val files = workspace.files.map { if (it.path == resolver) nextFile else it }
    val review = reviewFiles(workspace, files, emptySet(), "", previewValidation = true)
    val title = if (to == null) "Remove variant dimension" else "Rename variant dimension"
    return review.copy(
        structure = ReviewStructure(title = title, paths = listOf(StructurePathChange(from = from, to = to))),
    )
}

/** Reviews repository source changes against a given [baseline]. */
fun reviewRepositorySources(
    name: String,
    baseline: List<Source>,
    sources: List<Source>,
): EngineReview = reviewSavedFiles(
    original = openWorkspace(name, baseline, validateProject = false),
    files = openWorkspace(name, sources).files,
)

/** Merges [workspace] against [latest] and returns a review if anything differs from [latest]. */
fun reviewAgainstLatest(
    workspace: Workspace,
    latest: Workspace,
    choices: List<RepositoryChoice> = emptyList(),
    renames: List<SourceRenameChoice> = emptyList(),
): EngineReview? {
    val sources = mergeRepositorySources(
        baseline = workspace.baseline,
        draftFiles = workspace.files.map { Source(it.path, it.text) },
        repositoryFiles = latest.files.map { Source(it.path, it.text) },
        choices = choices,
        renames = renames,
    )
    val name = readProject(sources)?.name ?: workspace.name
    val files = openWorkspace(name, sources).files
    if (workspaceChanges(latest.files.map { Source(it.path, it.text) }, files).isEmpty()) return null
    val namedLatest = latest.copy(name = name)
    val next = reviewAffectedResolvers(
        workspace = namedLatest,
        review = reviewFiles(
            workspace = namedLatest,
            files = files,
            editedValues = emptySet(),
            path = "",
            knownWorkspace = workspace,
        ),
    )
    if (next.validationErrors.isNotEmpty()) {
        throw IllegalStateException(next.validationErrors.joinToString("\n"))
    }
    return next
}

/** Reviews a single token or group move/rename. */
fun reviewMove(workspace: Workspace, move: Move, rename: Boolean = false): EngineReview =
    reviewMoves(workspace, listOf(move), rename)

/** Reviews an edit combined with renaming/moving a token. */
fun reviewRenameWithEdit(workspace: Workspace, move: Move, change: TokenChange): EngineReview {
    val edited = reviewEdit(workspace, move.file.orEmpty(), change)
    val moved = moveFiles(edited.next, listOf(move))
    return reviewStructure(
        workspace = workspace,
        files = moved.files,
        action = "Rename",
        paths = listOf(StructurePathChange(from = move.path, to = move.to)),
        relocations = moved.relocations,
    )
}

/** Reviews moving or renaming one or more authored tokens or groups. */
fun reviewMoves(workspace: Workspace, moves: List<Move>, rename: Boolean = false): EngineReview {
    val moved = moveFiles(workspace, moves)
    return reviewStructure(
        workspace = workspace,
        files = moved.files,
        action = if (rename) "Rename" else "Move",
        paths = moves.map { StructurePathChange(from = it.path, to = it.to) },
        relocations = moved.relocations,
    )
}

/** Reviews duplicating tokens or groups, falling back to copy/paste for inherited definitions. */
fun reviewDuplicate(workspace: Workspace, moves: List<Move>): EngineReview {
    val hasInherited = moves.any { move ->
        workspace.graph.tokens[move.path]?.inheritedSource != null ||
            workspace.graph.groups[move.path]?.files?.isEmpty() == true
    }
    if (hasInherited) {
        val entries = copyEntries(workspace, moves.map { it.path })
        val review = reviewPaste(workspace, entries, moves)
        val structure = review.structure ?: throw IllegalStateException("Missing duplicate review.")
        val label = when {
            entries.size != 1 -> "selected tokens"
            entries[0].group -> "group"
            else -> "token"
        }
        return review.copy(structure = structure.copy(title = "Duplicate $label"))
    }
    val duplicated = moveFiles(workspace, moves, duplicate = true)
    return reviewStructure(
        workspace = workspace,
        files = duplicated.files,
        action = "Duplicate",
        paths = moves.map { StructurePathChange(from = it.path, to = it.to) },
        relocations = duplicated.relocations,
    )
}

/** Reviews pasting copied [entries] into target [moves]. */
fun reviewPaste(
    workspace: Workspace,
    entries: List<ClipboardEntry>,
    moves: List<Move>,
): EngineReview {
    val pasted = pasteFiles(workspace, entries, moves)
    val single = moves.singleOrNull()
    val review = reviewFiles(
        workspace = workspace,
        files = pasted.files,
        editedValues = emptySet(),
        path = single?.to ?: "",
        rejectNewInvalid = true,
        previewValidation = true,
    )
    return review.copy(
        structure = ReviewStructure(
            title = "Review paste",
            paths = moves.map { StructurePathChange(from = it.path, to = it.to) },
        ),
    )
}

private fun reviewStructure(
    workspace: Workspace,
    files: List<ParsedFile>,
    action: String,
    paths: List<StructurePathChange>,
    relocations: List<StructureRelocation> = emptyList(),
): EngineReview {
    for ((path, definitions) in workspace.graph.definitions) {
        if (definitions.size < 2 || paths.none { pathUnder(it.from, path) }) continue
        val allDeleted = action == "Delete" && definitions.all { token ->
            val tree = files.firstOrNull { it.path == token.file }?.tree ?: JsonObject(emptyMap())
            nodeAt(tree, path) == null
        }
        if (allDeleted) continue
        throw IllegalStateException(
            "$path has definitions in multiple files. Open a source file to change its structure.",
        )
    }
    val single = paths.singleOrNull()
    val entries = relocations.map {
        RelocationEntry(it.from.file, it.from.path, it.to.file, it.to.path)
    }
    val review = reviewFiles(
        workspace = workspace,
        files = files,
        editedValues = emptySet(),
        path = single?.to ?: "",
        relocations = entries,
        previewValidation = true,
    )
    val subject = if (single != null) {
        if (workspace.graph.tokens.containsKey(single.from)) "token" else "group"
    } else {
        "${paths.size} tokens"
    }
    return review.copy(structure = ReviewStructure(title = "$action $subject", paths = paths))
}

/** Reviews removing a local token override so it reverts to its inherited definition. */
fun reviewRemoveOverride(workspace: Workspace, path: String): EngineReview {
    val token = workspace.graph.tokens[path]
    if (token == null || !token.overrides || token.inheritedSource != null) {
        throw IllegalArgumentException("Choose a local token override.")
    }
    val review = reviewDelete(workspace, listOf(path))
    val structure = review.structure?.copy(title = "Use inherited value")
    return review.copy(path = path, structure = structure)
}

private fun definitionSite(file: String, parts: List<String>): String =
    JsonArray(listOf(JsonPrimitive(file), JsonArray(parts.map(::JsonPrimitive)))).toString()

private fun definitionAliases(
    workspace: Workspace,
    moves: List<ResolverDefinitionMove>,
): Map<String, List<FileAliasEdit>> {
    val moved = moves.associateBy { definitionSite(it.file, it.from) }
    val paths = moves.flatMap { move ->
        if (move.path == move.logical) {
            emptyList()
        } else if (move.path.endsWith(".\$root")) {
            listOf(move.path, parentPath(move.path))
        } else {
            listOf(move.path)
        }
    }.toSet()
    if (paths.isEmpty()) return emptyMap()
    val sources = workspace.files.associateBy { it.path }
    val aliases = LinkedHashMap<String, AliasMatch>()
    val ready = workspace.files.filter { it.parseIssue == null }
    for (manifest in ready.filter(::isResolverFile)) {
        val model = compileResolver(manifest, ready)
        if (moves.none { it.file in model.sourceFiles }) continue
        val starting = chooseResolverInputs(model, emptyMap())
        for (inputs in activeContextCombinations(model, model, starting)) {
            val result = resolveResolver(model, inputs)
            for ((owner, links) in result.graph.links) {
                val ownerOrigin = winningOrigins(result, owner).lastOrNull() ?: continue
                for (link in links) {
                    if (!link.text.startsWith('{') || link.text.length < 2) continue
                    val targetPath = link.text.substring(1, link.text.length - 1)
                    if (targetPath !in paths) continue
                    val parts = ownerOrigin.parts + link.field
                    if (resolverValueAt(sources[ownerOrigin.file]?.tree, parts)?.asJsonString() != link.text) continue
                    val target = link.target.takeIf { it.isNotEmpty() }?.let {
                        winningOrigins(result, it).lastOrNull()
                    }
                    val targetMove = target?.let { moved[definitionSite(it.file, it.parts)] }
                    val existingDestination = targetMove != null && result.graph.tokens.containsKey(targetMove.logical)
                    val replacement = if (targetMove != null && !existingDestination) {
                        "{${targetMove.logical}}"
                    } else {
                        null
                    }
                    val key = definitionSite(ownerOrigin.file, parts)
                    val previous = aliases[key]
                    if (previous != null) {
                        if (previous.replacement != replacement) previous.replacement = null
                    } else {
                        val relocated = moved[definitionSite(ownerOrigin.file, ownerOrigin.parts)]
                        aliases[key] = AliasMatch(
                            file = relocated?.destinationFile ?: ownerOrigin.file,
                            parts = if (relocated != null) relocated.to + link.field else parts,
                            text = link.text,
                            replacement = replacement,
                        )
                    }
                }
            }
        }
    }
    val byFile = LinkedHashMap<String, MutableList<FileAliasEdit>>()
    for (entry in aliases.values) {
        val replacement = entry.replacement ?: continue
        byFile.getOrPut(entry.file) { mutableListOf() }.add(
            FileAliasEdit(parts = entry.parts, text = entry.text, replacement = replacement),
        )
    }
    return byFile
}

private fun relocateDefinitionLinks(
    node: JsonObject,
    owner: ResolverOrigin,
    destination: ResolverOrigin,
): JsonObject {
    fun visit(value: JsonElement): JsonElement {
        if (value is JsonArray) return JsonArray(value.map(::visit))
        if (value !is JsonObject) return value
        val mapped = LinkedHashMap<String, JsonElement>(value.size)
        for ((key, item) in value) {
            val refStr = item.asJsonString()
            if (key == "\$ref" && refStr != null && '#' in refStr) {
                val nextStr = try {
                    val target = tokenPointer(refStr, owner.file)
                    val withinOwner = owner.parts.size <= target.parts.size &&
                        owner.parts.indices.all { index -> owner.parts[index] == target.parts[index] }
                    if (refStr.startsWith('#') && !withinOwner) {
                        refStr
                    } else {
                        val withinDest = destination.parts.size <= target.parts.size &&
                            destination.parts.indices.all { index -> destination.parts[index] == target.parts[index] }
                        val qualified = !refStr.startsWith('#') || destination.file != owner.file || !withinDest
                        val pointer = serializeTokenPointer(destination.file, target.file, target.parts)
                        if (qualified && destination.file == target.file) {
                            encodeUriComponent(target.file.substringAfterLast('/')) + pointer
                        } else {
                            pointer
                        }
                    }
                } catch (_: Throwable) {
                    refStr
                }
                mapped[key] = JsonPrimitive(nextStr)
            } else if (key == "\$extensions") {
                mapped[key] = item
            } else {
                mapped[key] = visit(item)
            }
        }
        return JsonObject(mapped)
    }

    return visit(node) as? JsonObject ?: throw IllegalStateException("Expected token definition.")
}

/** Reviews structural operations (`rename`, `move`, `duplicate`, `delete`) inside a resolver context. */
fun reviewResolverStructure(
    workspace: Workspace,
    scope: ResolverBulkScope,
    operation: String,
    changes: List<StructureChange>,
    target: MoveDestination? = null,
): EngineReview {
    if (changes.isEmpty()) throw IllegalArgumentException("Choose a different destination.")
    val graph = scope.resolution.graph
    val sources = workspace.files.associateBy { it.path }
    val removals = LinkedHashMap<String, MutableList<List<String>>>()
    val additions = LinkedHashMap<String, MutableList<Pair<List<String>, JsonObject>>>()
    val pointers = mutableListOf<ResolverDefinitionMove>()
    var targetGraph: ResolverResolution? = null
    if (target != null) {
        if (operation != "move") throw IllegalArgumentException("Choose a destination set when moving tokens.")
        val manifest = sources[scope.review.file]
            ?: throw IllegalStateException("Missing variant configuration.")
        val model = compileResolver(manifest, workspace.files.filter { it.parseIssue == null })
        val layer = resolverLayer(model, target.layer)
            ?: throw IllegalStateException("Missing destination set.")
        targetGraph = resolveResolver(layer, emptyMap())
        val empty = if (target.group.isEmpty()) emptyLayerSite(model, target.layer, workspace.files) else null
        val sites = if (empty != null) listOf(empty) else targetGraph.origins[target.group].orEmpty()
        val targetSite = definitionSite(target.source.file, target.source.parts)
        if (sites.none { definitionSite(it.file, it.parts) == targetSite }) {
            throw IllegalArgumentException("Choose an authored group in the destination set.")
        }
    }
    val destinations = hashSetOf<String>()
    val sourceKeys = hashSetOf<String>()
    for ((path, to) in changes) {
        val token = graph.tokens[path] ?: throw IllegalArgumentException("Missing token $path")
        val origin = winningOrigins(scope.resolution, path).lastOrNull()
        if (origin == null || token.inheritedSource != null) {
            throw IllegalStateException("Open the authored definition of $path.")
        }
        val source = sources[origin.file] ?: throw IllegalStateException("Missing source file.")
        val key = definitionSite(origin.file, origin.parts)
        if (!sourceKeys.add(key)) throw IllegalArgumentException("Select each source definition once.")
        val originalObj = resolverValueAt(source.tree, origin.parts) as? JsonObject
            ?: throw IllegalStateException("Missing $path")
        val node = LinkedHashMap<String, JsonElement>(originalObj)
        val depth = path.split('.').size
        val root = origin.parts.dropLast(depth)
        if (operation != "duplicate") {
            removals.getOrPut(origin.file) { mutableListOf() }.add(origin.parts)
        }
        if (operation == "delete") continue

        val logical = to ?: throw IllegalArgumentException("Missing destination path.")
        val parts = logical.split('.')
        val file = target?.source?.file ?: origin.file
        if (target != null && parentPath(logical) != target.group) {
            throw IllegalArgumentException("Choose a group in the destination set.")
        }
        val invalidName = parts.withIndex().any { (index, part) ->
            part.trim().isEmpty() ||
                BRACE_REGEX.containsMatchIn(part) ||
                (part.startsWith('$') && !(part == "\$root" && index == parts.lastIndex))
        }
        if ((target == null && logical == path) || invalidName) {
            throw IllegalArgumentException("Choose a new token path without braces or reserved names.")
        }
        val option = target?.layer?.option
        val sameLayer = if (option != null) {
            option.first == origin.modifier && option.second == origin.context
        } else {
            target?.layer?.set == origin.set && origin.modifier == null
        }
        if (target != null && !sameLayer && target.source.file == origin.file &&
            target.source.parts.size >= root.size &&
            root.indices.all { index -> root[index] == target.source.parts[index] }
        ) {
            throw IllegalArgumentException(
                "These sets share this source. Choose a destination source unique to the destination set.",
            )
        }
        val destination = if (target != null) {
            target.source.parts + leafName(logical)
        } else {
            root + parts
        }
        val destinationKey = definitionSite(file, destination)
        val destinationGraph = targetGraph?.graph ?: graph
        val destinationSource = sources[file] ?: throw IllegalStateException("Missing destination source.")
        if (destinationKey in destinations ||
            destinationGraph.tokens.containsKey(logical) ||
            destinationGraph.groups.containsKey(logical) ||
            resolverValueAt(destinationSource.tree, destination) != null
        ) {
            throw IllegalArgumentException("The destination already exists: $logical")
        }
        if (target == null) {
            for (index in (root.size + 1) until destination.size) {
                val parent = resolverValueAt(source.tree, destination.subList(0, index))
                val invalidParent = parent != null &&
                    (parent !is JsonObject || parent.containsKey("\$value") || parent.containsKey("\$ref"))
                if (invalidParent) {
                    throw IllegalArgumentException("Choose a destination group: $logical")
                }
            }
        }
        if (token.type != null && token.referenceType == null && !node.containsKey("\$type") &&
            (target != null || parentPath(path) != parentPath(logical))
        ) {
            node["\$type"] = JsonPrimitive(token.type)
        }
        val relocated = target?.let {
            val groupDepth = if (it.group.isEmpty()) 0 else it.group.split('.').size
            relocateDefinitionLinks(
                node = JsonObject(node),
                owner = ResolverOrigin(file = origin.file, parts = root),
                destination = ResolverOrigin(file = file, parts = it.source.parts.dropLast(groupDepth)),
            )
        }
        destinations.add(destinationKey)
        additions.getOrPut(file) { mutableListOf() }.add(destination to (relocated ?: JsonObject(node)))
        if (operation != "duplicate") {
            pointers.add(
                ResolverDefinitionMove(
                    file = origin.file,
                    destinationFile = file,
                    path = path,
                    logical = logical,
                    from = origin.parts,
                    to = destination,
                ),
            )
        }
    }

    val aliases = if (pointers.isNotEmpty()) definitionAliases(workspace, pointers) else emptyMap()
    val defMoves = pointers.map {
        DefinitionMove(
            file = it.file,
            destinationFile = it.destinationFile,
            from = it.from,
            to = it.to,
        )
    }
    val files = workspace.files.map { source ->
        if (source.parseIssue != null) return@map source
        val formattingOptions = formatOptions(source.text)
        var text = source.text
        for (from in removals[source.path].orEmpty()) {
            text = applyEdits(text, modify(text, sourceLocation(source.tree, from), null, formattingOptions))
        }
        for ((destParts, destNode) in additions[source.path].orEmpty()) {
            text = applyEdits(text, modify(text, sourceLocation(source.tree, destParts), destNode, formattingOptions))
        }
        val localAliases = aliases[source.path]
        if (!localAliases.isNullOrEmpty()) {
            val tree = if (text == source.text) source.tree else requireParsedFile(source.path, text).tree
            val ast = parseTree(text) ?: throw IllegalStateException("Missing source document.")
            val edits = localAliases.mapNotNull { aliasEdit ->
                val location = findNodeAtLocation(ast, sourceLocation(tree, aliasEdit.parts))
                if (location == null || location.value?.asJsonString() != aliasEdit.text) {
                    null
                } else {
                    JsoncEdit(location.offset, location.length, JsonPrimitive(aliasEdit.replacement).toString())
                }
            }
            text = applyEdits(text, edits)
        }
        val changed = if (text == source.text) source else requireParsedFile(source.path, text)
        if (defMoves.isEmpty()) {
            changed
        } else {
            val rewritten = rewriteDefinitionPointers(changed, defMoves)
            if (rewritten.text == changed.text) changed else requireParsedFile(source.path, rewritten.text)
        }
    }

    val action = operation.replaceFirstChar { it.uppercase() }
    val paths = changes.map { StructurePathChange(from = it.path, to = it.to) }
    val baseReview = reviewStructure(workspace, files, action, paths)
    val subject = if (changes.size == 1) "token" else "selected tokens"
    val review = baseReview.copy(
        structure = baseReview.structure?.copy(title = "$action $subject"),
    )
    return reviewAffectedResolvers(
        workspace = workspace,
        review = review,
        scope = scope.review,
        hasStructureDestination = target != null,
    )
}

/** Reviews deleting authored tokens or groups at [paths]. */
fun reviewDelete(workspace: Workspace, paths: List<String>): EngineReview {
    val graph = workspace.graph
    val selection = paths.toSet()
    val roots = selection.sorted().filter { path ->
        var group = parentPath(path)
        while (group.isNotEmpty()) {
            if (group in selection) return@filter false
            group = parentPath(group)
        }
        true
    }
    val deletions = LinkedHashMap<String, MutableList<String>>()
    for (path in roots) {
        val token = graph.tokens[path]
        if (token?.inheritedSource != null) {
            throw IllegalStateException("Remove the source definition or override the inherited value first.")
        }
        val files: Collection<String>? = when {
            token != null -> if (path in graph.equivalentDefinitions) {
                graph.definitions[path]?.map { it.file }
            } else {
                listOf(token.file)
            }
            else -> graph.groups[path]?.files?.keys
        }
        if (path.isEmpty() || files == null) {
            throw IllegalArgumentException("Choose an existing token or group to delete.")
        }
        for (file in files) {
            deletions.getOrPut(file) { mutableListOf() }.add(path)
        }
    }
    val files = workspace.files.map { file ->
        val removed = deletions[file.path] ?: return@map file
        val formattingOptions = formatOptions(file.text)
        var text = file.text
        for (path in removed) {
            text = applyEdits(text, modify(text, path.split('.'), null, formattingOptions))
        }
        requireParsedFile(file.path, text)
    }
    return reviewStructure(workspace, files, "Delete", roots.map { StructurePathChange(from = it) })
}
