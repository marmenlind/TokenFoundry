package com.lindstruct.foundry.engine.runtime

/** Represents a single contiguous change block returned by [diffLines]. */
data class DiffChange(
    val added: Boolean,
    val removed: Boolean,
    val value: String,
    val count: Int,
)

/** Represents a single unified diff hunk. */
data class PatchHunk(
    val oldStart: Int,
    val oldLines: Int,
    val newStart: Int,
    val newLines: Int,
    val lines: List<String>,
)

/** Represents a parsed file patch from unified diff text. */
data class ParsedPatch(
    val oldFileName: String?,
    val newFileName: String?,
    val hunks: List<PatchHunk>,
)

private class PathNode(
    val count: Int,
    val added: Boolean,
    val removed: Boolean,
    val previous: PathNode?,
)

private class PathState(
    var oldPos: Int,
    var lastComponent: PathNode?,
)

private fun tokenizeLines(value: String): List<String> {
    if (value.isEmpty()) return emptyList()
    val tokens = ArrayList<String>()
    var start = 0
    while (start < value.length) {
        val nlIndex = value.indexOf('\n', start)
        if (nlIndex == -1) {
            tokens.add(value.substring(start))
            break
        }
        tokens.add(value.substring(start, nlIndex + 1))
        start = nlIndex + 1
    }
    return tokens
}

private fun addToPath(path: PathState, added: Boolean, removed: Boolean, oldPosInc: Int): PathState {
    val last = path.lastComponent
    val nextNode = if (last != null && last.added == added && last.removed == removed) {
        PathNode(last.count + 1, added, removed, last.previous)
    } else {
        PathNode(1, added, removed, last)
    }
    return PathState(path.oldPos + oldPosInc, nextNode)
}

private fun extractCommon(
    basePath: PathState,
    newTokens: List<String>,
    oldTokens: List<String>,
    diagonalPath: Int,
): Int {
    val newLen = newTokens.size
    val oldLen = oldTokens.size
    var oldPos = basePath.oldPos
    var newPos = oldPos - diagonalPath
    var commonCount = 0
    while (newPos + 1 < newLen && oldPos + 1 < oldLen && oldTokens[oldPos + 1] == newTokens[newPos + 1]) {
        newPos++
        oldPos++
        commonCount++
    }
    if (commonCount > 0) {
        basePath.lastComponent = PathNode(commonCount, added = false, removed = false, basePath.lastComponent)
    }
    basePath.oldPos = oldPos
    return newPos
}

private fun buildDiffChanges(
    lastComponent: PathNode?,
    newTokens: List<String>,
    oldTokens: List<String>,
): List<DiffChange> {
    val reversed = ArrayList<PathNode>()
    var cursor = lastComponent
    while (cursor != null) {
        reversed.add(cursor)
        cursor = cursor.previous
    }
    reversed.reverse()

    val result = ArrayList<DiffChange>(reversed.size)
    var newPos = 0
    var oldPos = 0
    for (component in reversed) {
        val value = if (!component.removed) {
            val joined = newTokens.subList(newPos, newPos + component.count).joinToString("")
            newPos += component.count
            if (!component.added) oldPos += component.count
            joined
        } else {
            val joined = oldTokens.subList(oldPos, oldPos + component.count).joinToString("")
            oldPos += component.count
            joined
        }
        result.add(DiffChange(component.added, component.removed, value, component.count))
    }
    return result
}

/** Computes a Myers O(ND) line-level diff preserving line endings. */
fun diffLines(before: String, after: String): List<DiffChange> {
    val oldTokens = tokenizeLines(before)
    val newTokens = tokenizeLines(after)
    val oldLen = oldTokens.size
    val newLen = newTokens.size
    val maxEditLength = oldLen + newLen
    val offset = maxEditLength + 1
    val bestPath = arrayOfNulls<PathState>(2 * maxEditLength + 3)

    val initial = PathState(-1, null)
    bestPath[offset] = initial
    var newPos = extractCommon(initial, newTokens, oldTokens, 0)
    if (initial.oldPos + 1 >= oldLen && newPos + 1 >= newLen) {
        return buildDiffChanges(initial.lastComponent, newTokens, oldTokens)
    }

    var minDiagonal = -maxEditLength - 1
    var maxDiagonal = maxEditLength + 1
    var editLength = 1
    while (editLength <= maxEditLength) {
        var diagonal = maxOf(minDiagonal, -editLength)
        val diagonalLimit = minOf(maxDiagonal, editLength)
        while (diagonal <= diagonalLimit) {
            val removePath = bestPath[offset + diagonal - 1]
            val addPath = bestPath[offset + diagonal + 1]
            if (removePath != null) {
                bestPath[offset + diagonal - 1] = null
            }
            val canAdd = addPath != null && (addPath.oldPos - diagonal) in 0 until newLen
            val canRemove = removePath != null && removePath.oldPos + 1 < oldLen
            if (!canAdd && !canRemove) {
                bestPath[offset + diagonal] = null
                diagonal += 2
                continue
            }

            val addPreferred = !canRemove ||
                (canAdd && removePath != null && addPath != null && removePath.oldPos < addPath.oldPos)
            val basePath = if (addPreferred) {
                addToPath(requireNotNull(addPath), added = true, removed = false, oldPosInc = 0)
            } else {
                addToPath(requireNotNull(removePath), added = false, removed = true, oldPosInc = 1)
            }

            newPos = extractCommon(basePath, newTokens, oldTokens, diagonal)
            if (basePath.oldPos + 1 >= oldLen && newPos + 1 >= newLen) {
                return buildDiffChanges(basePath.lastComponent, newTokens, oldTokens)
            }
            bestPath[offset + diagonal] = basePath
            if (basePath.oldPos + 1 >= oldLen) {
                maxDiagonal = minOf(maxDiagonal, diagonal - 1)
            }
            if (newPos + 1 >= newLen) {
                minDiagonal = maxOf(minDiagonal, diagonal + 1)
            }
            diagonal += 2
        }
        editLength++
    }
    error("Unreachable diff termination.")
}

private fun quoteFileNameIfNeeded(name: String): String {
    var needsQuoting = false
    for (ch in name) {
        if (ch < ' ' || ch > '~' || ch == '"' || ch == '\\') {
            needsQuoting = true
            break
        }
    }
    if (!needsQuoting) return name

    val bytes = name.encodeToByteArray()
    val out = StringBuilder(bytes.size + 4)
    out.append('"')
    for (byte in bytes) {
        val code = byte.toInt() and 0xff
        when (code) {
            7 -> out.append("\\a")
            8 -> out.append("\\b")
            9 -> out.append("\\t")
            10 -> out.append("\\n")
            11 -> out.append("\\v")
            12 -> out.append("\\f")
            13 -> out.append("\\r")
            34 -> out.append("\\\"")
            92 -> out.append("\\\\")
            in 32..126 -> out.append(code.toChar())
            else -> {
                out.append('\\')
                out.append(code.toString(8).padStart(3, '0'))
            }
        }
    }
    out.append('"')
    return out.toString()
}

/** Creates a unified patch string matching `diff`'s `createTwoFilesPatch`. */
fun createTwoFilesPatch(
    oldFileName: String,
    newFileName: String,
    oldStr: String,
    newStr: String,
    oldHeader: String = "",
    newHeader: String = "",
    context: Int = 4,
): String {
    val diff = diffLines(oldStr, newStr)
    val diffLinesList = ArrayList<List<String>>(diff.size + 1)
    for (entry in diff) {
        diffLinesList.add(tokenizeLines(entry.value))
    }
    val paddedDiff = diff + DiffChange(added = false, removed = false, value = "", count = 0)
    diffLinesList.add(emptyList())

    val hunks = ArrayList<PatchHunk>()
    var oldRangeStart = 0
    var newRangeStart = 0
    var curRange = ArrayList<String>()
    var oldLine = 1
    var newLine = 1

    for (i in paddedDiff.indices) {
        val current = paddedDiff[i]
        val lines = diffLinesList[i]
        if (current.added || current.removed) {
            if (oldRangeStart == 0) {
                oldRangeStart = oldLine
                newRangeStart = newLine
                if (i > 0) {
                    val prevLines = diffLinesList[i - 1]
                    val startIdx = maxOf(0, prevLines.size - maxOf(context, 0))
                    if (context > 0) {
                        for (k in startIdx until prevLines.size) {
                            curRange.add(" " + prevLines[k])
                        }
                    }
                    oldRangeStart -= curRange.size
                    newRangeStart -= curRange.size
                }
            }
            val prefix = if (current.added) "+" else "-"
            for (line in lines) {
                curRange.add(prefix + line)
            }
            if (current.added) {
                newLine += lines.size
            } else {
                oldLine += lines.size
            }
        } else {
            if (oldRangeStart != 0) {
                if (lines.size <= context * 2 && i < paddedDiff.size - 2) {
                    for (line in lines) {
                        curRange.add(" $line")
                    }
                } else {
                    val contextSize = minOf(lines.size, context)
                    for (k in 0 until contextSize) {
                        curRange.add(" " + lines[k])
                    }
                    hunks.add(
                        PatchHunk(
                            oldStart = oldRangeStart,
                            oldLines = oldLine - oldRangeStart + contextSize,
                            newStart = newRangeStart,
                            newLines = newLine - newRangeStart + contextSize,
                            lines = curRange,
                        ),
                    )
                    oldRangeStart = 0
                    newRangeStart = 0
                    curRange = ArrayList()
                }
            }
            oldLine += lines.size
            newLine += lines.size
        }
    }

    val formattedHunks = hunks.map { hunk ->
        val adjusted = ArrayList<String>(hunk.lines.size + 2)
        for (line in hunk.lines) {
            if (line.endsWith('\n')) {
                adjusted.add(line.substring(0, line.length - 1))
            } else {
                adjusted.add(line)
                adjusted.add("\\ No newline at end of file")
            }
        }
        hunk.copy(lines = adjusted)
    }

    val out = ArrayList<String>()
    if (oldFileName == newFileName) {
        out.add("Index: $oldFileName")
    }
    out.add("===================================================================")
    val oldHeaderSuffix = if (oldHeader.isNotEmpty()) "\t$oldHeader" else ""
    val newHeaderSuffix = if (newHeader.isNotEmpty()) "\t$newHeader" else ""
    out.add("--- ${quoteFileNameIfNeeded(oldFileName)}$oldHeaderSuffix")
    out.add("+++ ${quoteFileNameIfNeeded(newFileName)}$newHeaderSuffix")
    for (hunk in formattedHunks) {
        val oldStart = if (hunk.oldLines == 0) hunk.oldStart - 1 else hunk.oldStart
        val newStart = if (hunk.newLines == 0) hunk.newStart - 1 else hunk.newStart
        out.add("@@ -$oldStart,${hunk.oldLines} +$newStart,${hunk.newLines} @@")
        out.addAll(hunk.lines)
    }
    return out.joinToString("\n") + "\n"
}

private val DIFF_HEADER_RE = Regex("^(?:Index:\\s|diff(?: -r \\w+)+\\s)")
private val FILE_HEADER_RE = Regex("^(---|\\+\\+\\+)\\s+")
private val HUNK_HEADER_RE = Regex("@@ -(\\d+)(?:,(\\d+))? \\+(\\d+)(?:,(\\d+))? @@")
private val UNDERLINE_RE = Regex("^={67}")
private val HUNK_CONTINUATION_RE = Regex("^[+ -]")

private fun isGitDiffHeader(line: String): Boolean = line.startsWith("diff --git ")

private fun isDiffHeader(line: String): Boolean =
    isGitDiffHeader(line) || DIFF_HEADER_RE.containsMatchIn(line)

private fun isFileHeader(line: String): Boolean = FILE_HEADER_RE.containsMatchIn(line)

private fun isHunkHeader(line: String): Boolean = line.startsWith("@@ ")

private fun parseQuotedFileName(text: String): Pair<String, Int>? {
    if (!text.startsWith('"')) return null
    val result = StringBuilder()
    var j = 1
    while (j < text.length) {
        val ch = text[j]
        if (ch == '"') {
            return result.toString() to (j + 1)
        }
        if (ch == '\\' && j + 1 < text.length) {
            j++
            when (text[j]) {
                'a' -> result.append('\u0007')
                'b' -> result.append('\b')
                'f' -> result.append('\u000c')
                'n' -> result.append('\n')
                'r' -> result.append('\r')
                't' -> result.append('\t')
                'v' -> result.append('\u000b')
                '\\' -> result.append('\\')
                '"' -> result.append('"')
                in '0'..'7' -> {
                    if (j + 2 >= text.length || text[j + 1] !in '0'..'7' || text[j + 2] !in '0'..'7') {
                        return null
                    }
                    val octalBytes = ArrayList<Byte>()
                    octalBytes.add(text.substring(j, j + 3).toInt(8).toByte())
                    j += 3
                    while (j < text.length && text[j] == '\\' &&
                        j + 1 < text.length && text[j + 1] in '0'..'7'
                    ) {
                        if (j + 3 >= text.length || text[j + 2] !in '0'..'7' || text[j + 3] !in '0'..'7') {
                            return null
                        }
                        octalBytes.add(text.substring(j + 1, j + 4).toInt(8).toByte())
                        j += 4
                    }
                    result.append(octalBytes.toByteArray().decodeToString())
                    continue
                }
                else -> return null
            }
        } else {
            result.append(ch)
        }
        j++
    }
    return null
}

private fun unquoteIfQuoted(text: String): String =
    if (text.startsWith('"')) parseQuotedFileName(text)?.first ?: text else text

private fun parseGitDiffHeader(line: String): Pair<String, String>? {
    val rest = line.substring("diff --git ".length)
    if (rest.startsWith('"')) {
        val (oldName, rawLen) = parseQuotedFileName(rest) ?: return null
        val afterOld = rest.substring(minOf(rawLen + 1, rest.length))
        val newName = if (afterOld.startsWith('"')) {
            parseQuotedFileName(afterOld)?.first ?: return null
        } else {
            afterOld
        }
        return oldName to newName
    }
    val quoteIdx = rest.indexOf('"')
    if (quoteIdx > 0) {
        val oldName = rest.substring(0, quoteIdx - 1)
        val newName = parseQuotedFileName(rest.substring(quoteIdx))?.first ?: return null
        return oldName to newName
    }
    if (rest.startsWith("a/")) {
        val splits = ArrayList<Int>()
        var idx = 0
        while (true) {
            idx = rest.indexOf(" b/", idx + 1)
            if (idx == -1) break
            splits.add(idx)
        }
        if (splits.isNotEmpty()) {
            val mid = splits[splits.size / 2]
            return rest.substring(0, mid) to rest.substring(mid + 1)
        }
    }
    return null
}

/** Parses unified diff text into a list of [ParsedPatch] entries. */
fun parsePatch(patchText: String): List<ParsedPatch> {
    if (patchText.isEmpty()) return emptyList()
    val lines = patchText.split('\n')
    val patches = ArrayList<ParsedPatch>()
    var i = 0

    fun parseFileHeader(names: Array<String?>) {
        if (i >= lines.size) return
        val match = FILE_HEADER_RE.find(lines[i]) ?: return
        val prefix = match.groupValues[1]
        val rest = lines[i].substring(3).trim()
        val tabIndex = rest.indexOf('\t')
        val rawName = if (tabIndex >= 0) rest.substring(0, tabIndex) else rest
        val fileName = if (rawName.startsWith('"')) {
            unquoteIfQuoted(rawName)
        } else {
            rawName.replace("\\\\", "\\")
        }
        if (prefix == "---") names[0] = fileName else names[1] = fileName
        i++
    }

    fun parseHunk(): PatchHunk {
        val headerIndex = i
        val headerLine = lines[i++]
        val match = HUNK_HEADER_RE.find(headerLine)
            ?: throw IllegalArgumentException("Invalid hunk header at line ${headerIndex + 1}: $headerLine")
        var oldStart = match.groupValues[1].toInt()
        var oldLines = match.groupValues[2].takeIf { it.isNotEmpty() }?.toInt() ?: 1
        var newStart = match.groupValues[3].toInt()
        var newLines = match.groupValues[4].takeIf { it.isNotEmpty() }?.toInt() ?: 1
        if (oldLines == 0) oldStart += 1
        if (newLines == 0) newStart += 1

        val hunkLines = ArrayList<String>()
        var addCount = 0
        var removeCount = 0
        while (i < lines.size && (removeCount < oldLines || addCount < newLines || lines[i].startsWith('\\'))) {
            val line = lines[i]
            val op = if (line.isEmpty() && i != lines.size - 1) ' ' else line.firstOrNull()
            when (op) {
                '+', '-', ' ', '\\' -> {
                    hunkLines.add(line)
                    when (op) {
                        '+' -> addCount++
                        '-' -> removeCount++
                        ' ' -> {
                            addCount++
                            removeCount++
                        }
                    }
                }
                else -> throw IllegalArgumentException(
                    "Hunk at line ${headerIndex + 1} contained invalid line $line",
                )
            }
            i++
        }
        if (addCount == 0 && newLines == 1) newLines = 0
        if (removeCount == 0 && oldLines == 1) oldLines = 0
        require(addCount == newLines) {
            "Added line count did not match for hunk at line ${headerIndex + 1}"
        }
        require(removeCount == oldLines) {
            "Removed line count did not match for hunk at line ${headerIndex + 1}"
        }
        if (i < lines.size && lines[i].isNotEmpty() &&
            HUNK_CONTINUATION_RE.containsMatchIn(lines[i]) && !isFileHeader(lines[i])
        ) {
            throw IllegalArgumentException(
                "Hunk at line ${headerIndex + 1} has more lines than expected.",
            )
        }
        return PatchHunk(oldStart, oldLines, newStart, newLines, hunkLines)
    }

    while (i < lines.size) {
        val names = arrayOfNulls<String>(2)
        val hunks = ArrayList<PatchHunk>()
        var seenDiffHeader = false
        var stoppedOnNextHeader = false

        while (i < lines.size) {
            val line = lines[i]
            if (isFileHeader(line) || isHunkHeader(line)) break
            if (isGitDiffHeader(line)) {
                if (seenDiffHeader) {
                    stoppedOnNextHeader = true
                    break
                }
                seenDiffHeader = true
                parseGitDiffHeader(line)?.let { (oldName, newName) ->
                    names[0] = oldName
                    names[1] = newName
                }
                i++
                while (i < lines.size) {
                    val extLine = lines[i]
                    if (isFileHeader(extLine) || isHunkHeader(extLine) || isDiffHeader(extLine)) break
                    if (extLine.startsWith("rename from ")) {
                        names[0] = "a/" + unquoteIfQuoted(extLine.removePrefix("rename from "))
                    } else if (extLine.startsWith("rename to ")) {
                        names[1] = "b/" + unquoteIfQuoted(extLine.removePrefix("rename to "))
                    } else if (extLine.startsWith("copy from ")) {
                        names[0] = "a/" + unquoteIfQuoted(extLine.removePrefix("copy from "))
                    } else if (extLine.startsWith("copy to ")) {
                        names[1] = "b/" + unquoteIfQuoted(extLine.removePrefix("copy to "))
                    }
                    i++
                }
                continue
            } else if (isDiffHeader(line)) {
                if (seenDiffHeader) {
                    stoppedOnNextHeader = true
                    break
                }
                seenDiffHeader = true
            }
            i++
        }

        if (stoppedOnNextHeader) {
            patches.add(ParsedPatch(names[0], names[1], hunks))
            continue
        }

        parseFileHeader(names)
        parseFileHeader(names)
        if ((names[0] == null) != (names[1] == null)) {
            val missing = if (names[0] != null) "\"+++ ...\"" else "\"--- ...\""
            val known = names[0] ?: names[1]
            throw IllegalArgumentException("Missing $missing file header for $known")
        }

        while (i < lines.size) {
            val line = lines[i]
            if (isDiffHeader(line) || isFileHeader(line) || UNDERLINE_RE.containsMatchIn(line)) {
                break
            } else if (isHunkHeader(line)) {
                hunks.add(parseHunk())
            } else {
                i++
            }
        }
        patches.add(ParsedPatch(names[0], names[1], hunks))
    }

    return patches
}

private val HAS_UNIX_NL_RE = Regex("[^\\r]\\n")

private fun hasOnlyWinLineEndings(text: String): Boolean =
    text.contains("\r\n") && !text.startsWith('\n') && !HAS_UNIX_NL_RE.containsMatchIn(text)

private fun hasOnlyUnixLineEndings(text: String): Boolean =
    !text.contains("\r\n") && text.contains('\n')

private fun isUnixPatch(patch: ParsedPatch): Boolean =
    patch.hunks.none { hunk -> hunk.lines.any { !it.startsWith('\\') && it.endsWith('\r') } }

private fun isWinPatch(patch: ParsedPatch): Boolean =
    patch.hunks.any { hunk -> hunk.lines.any { it.endsWith('\r') } } &&
        patch.hunks.all { hunk ->
            hunk.lines.indices.all { idx ->
                val line = hunk.lines[idx]
                val nextLine = hunk.lines.getOrNull(idx + 1)
                line.startsWith('\\') || line.endsWith('\r') || (nextLine?.startsWith('\\') == true)
            }
        }

private fun unixToWinPatch(patch: ParsedPatch): ParsedPatch = patch.copy(
    hunks = patch.hunks.map { hunk ->
        hunk.copy(
            lines = hunk.lines.mapIndexed { idx, line ->
                val nextLine = hunk.lines.getOrNull(idx + 1)
                if (line.startsWith('\\') || line.endsWith('\r') || (nextLine?.startsWith('\\') == true)) {
                    line
                } else {
                    "$line\r"
                }
            },
        )
    },
)

private fun winToUnixPatch(patch: ParsedPatch): ParsedPatch = patch.copy(
    hunks = patch.hunks.map { hunk ->
        hunk.copy(
            lines = hunk.lines.map { line ->
                if (line.endsWith('\r')) line.substring(0, line.length - 1) else line
            },
        )
    },
)

private fun distanceIterator(start: Int, minLine: Int, maxLine: Int): () -> Int? {
    var wantForward = true
    var backwardExhausted = false
    var forwardExhausted = false
    var localOffset = 1
    fun next(): Int? {
        if (wantForward && !forwardExhausted) {
            if (backwardExhausted) localOffset++ else wantForward = false
            if (start + localOffset <= maxLine) return start + localOffset
            forwardExhausted = true
        }
        if (!backwardExhausted) {
            if (!forwardExhausted) wantForward = true
            if (minLine <= start - localOffset) return start - localOffset++
            backwardExhausted = true
            return next()
        }
        return null
    }
    return ::next
}

private class HunkApplyResult(
    val patchedLines: List<String>,
    val oldLineLastIndex: Int,
)

/** Applies a [ParsedPatch] to [source], returning `null` if any hunk fails to match. */
fun applyPatch(
    source: String,
    patch: ParsedPatch,
    fuzzFactor: Int = 0,
    autoConvertLineEndings: Boolean = false,
): String? {
    require(fuzzFactor >= 0) { "fuzzFactor must be non-negative." }
    if (patch.hunks.isEmpty()) return source

    val effectivePatch = if (autoConvertLineEndings) {
        when {
            hasOnlyWinLineEndings(source) && isUnixPatch(patch) -> unixToWinPatch(patch)
            hasOnlyUnixLineEndings(source) && isWinPatch(patch) -> winToUnixPatch(patch)
            else -> patch
        }
    } else {
        patch
    }

    val lines = source.split('\n').toMutableList()
    val hunks = effectivePatch.hunks

    var prevLine = ""
    var removeEofNl = false
    var addEofNl = false
    for (line in hunks.last().lines) {
        if (line.startsWith('\\')) {
            if (prevLine.startsWith('+')) removeEofNl = true
            else if (prevLine.startsWith('-')) addEofNl = true
        }
        prevLine = line
    }

    if (removeEofNl) {
        if (addEofNl) {
            if (fuzzFactor == 0 && lines.last() == "") return null
        } else if (lines.last() == "") {
            lines.removeAt(lines.lastIndex)
        } else if (fuzzFactor == 0) {
            return null
        }
    } else if (addEofNl) {
        if (lines.last() != "") {
            lines.add("")
        } else if (fuzzFactor == 0) {
            return null
        }
    }

    fun applyHunk(
        hunkLines: List<String>,
        startPos: Int,
        maxErrors: Int,
        startIndex: Int = 0,
        initialLastMatched: Boolean = true,
        initialPatched: List<String> = emptyList(),
    ): HunkApplyResult? {
        var toPos = startPos
        var lastContextMatched = initialLastMatched
        val patched = initialPatched.toMutableList()
        var nConsecutiveOldContextLines = 0
        var nextContextLineMustMatch = false

        for (idx in startIndex until hunkLines.size) {
            val hunkLine = hunkLines[idx]
            val op = if (hunkLine.isNotEmpty()) hunkLine[0] else ' '
            val content = if (hunkLine.isNotEmpty()) hunkLine.substring(1) else ""
            when (op) {
                '-' -> {
                    val existing = lines.getOrNull(toPos)
                    if (existing != null && existing == content) {
                        toPos++
                        nConsecutiveOldContextLines = 0
                    } else {
                        if (maxErrors == 0 || existing == null) return null
                        patched.add(existing)
                        return applyHunk(hunkLines, toPos + 1, maxErrors - 1, idx, false, patched)
                    }
                }
                '+' -> {
                    if (!lastContextMatched) return null
                    patched.add(content)
                    nConsecutiveOldContextLines = 0
                    nextContextLineMustMatch = true
                }
                ' ' -> {
                    nConsecutiveOldContextLines++
                    val existing = lines.getOrNull(toPos)
                    if (existing != null && existing == content) {
                        patched.add(existing)
                        lastContextMatched = true
                        nextContextLineMustMatch = false
                        toPos++
                    } else {
                        if (nextContextLineMustMatch || maxErrors == 0) return null
                        if (existing != null) {
                            val branch = patched + existing
                            val skipOne = applyHunk(hunkLines, toPos + 1, maxErrors - 1, idx + 1, false, branch)
                            if (skipOne != null) return skipOne
                            val retrySame = applyHunk(hunkLines, toPos + 1, maxErrors - 1, idx, false, branch)
                            if (retrySame != null) return retrySame
                        }
                        return applyHunk(hunkLines, toPos, maxErrors - 1, idx + 1, false, patched)
                    }
                }
            }
        }

        repeat(nConsecutiveOldContextLines) {
            patched.removeAt(patched.lastIndex)
        }
        toPos -= nConsecutiveOldContextLines
        return HunkApplyResult(patched, toPos - 1)
    }

    val resultLines = ArrayList<String>()
    var minLine = 0
    var prevHunkOffset = 0
    for (hunk in hunks) {
        var hunkResult: HunkApplyResult? = null
        val maxLine = lines.size - hunk.oldLines + fuzzFactor
        var toPos = 0
        for (maxErrors in 0..fuzzFactor) {
            val startPos = hunk.oldStart + prevHunkOffset - 1
            val iterator = distanceIterator(startPos, minLine, maxLine)
            var candidate: Int? = startPos
            while (candidate != null) {
                hunkResult = applyHunk(hunk.lines, candidate, maxErrors)
                if (hunkResult != null) {
                    toPos = candidate
                    break
                }
                candidate = iterator()
            }
            if (hunkResult != null) break
        }
        if (hunkResult == null) return null

        for (k in minLine until toPos) {
            resultLines.add(lines[k])
        }
        resultLines.addAll(hunkResult.patchedLines)
        minLine = hunkResult.oldLineLastIndex + 1
        prevHunkOffset = toPos + 1 - hunk.oldStart
    }
    for (k in minLine until lines.size) {
        resultLines.add(lines[k])
    }
    return resultLines.joinToString("\n")
}
