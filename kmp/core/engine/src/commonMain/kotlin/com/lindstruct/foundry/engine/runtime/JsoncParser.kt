package com.lindstruct.foundry.engine.runtime

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

enum class JsoncNodeType {
    OBJECT,
    ARRAY,
    PROPERTY,
    STRING,
    NUMBER,
    BOOLEAN,
    NULL,
}

object JsoncParseErrorCode {
    const val INVALID_SYMBOL = 1
    const val INVALID_NUMBER_FORMAT = 2
    const val PROPERTY_NAME_EXPECTED = 3
    const val VALUE_EXPECTED = 4
    const val COLON_EXPECTED = 5
    const val COMMA_EXPECTED = 6
    const val CLOSE_BRACE_EXPECTED = 7
    const val CLOSE_BRACKET_EXPECTED = 8
    const val END_OF_FILE_EXPECTED = 9
    const val INVALID_COMMENT_TOKEN = 10
    const val UNEXPECTED_END_OF_COMMENT = 11
    const val UNEXPECTED_END_OF_STRING = 12
    const val UNEXPECTED_END_OF_NUMBER = 13
    const val INVALID_UNICODE = 14
    const val INVALID_ESCAPE_CHARACTER = 15
    const val INVALID_CHARACTER = 16
}

fun printParseErrorCode(code: Int): String = when (code) {
    JsoncParseErrorCode.INVALID_SYMBOL -> "InvalidSymbol"
    JsoncParseErrorCode.INVALID_NUMBER_FORMAT -> "InvalidNumberFormat"
    JsoncParseErrorCode.PROPERTY_NAME_EXPECTED -> "PropertyNameExpected"
    JsoncParseErrorCode.VALUE_EXPECTED -> "ValueExpected"
    JsoncParseErrorCode.COLON_EXPECTED -> "ColonExpected"
    JsoncParseErrorCode.COMMA_EXPECTED -> "CommaExpected"
    JsoncParseErrorCode.CLOSE_BRACE_EXPECTED -> "CloseBraceExpected"
    JsoncParseErrorCode.CLOSE_BRACKET_EXPECTED -> "CloseBracketExpected"
    JsoncParseErrorCode.END_OF_FILE_EXPECTED -> "EndOfFileExpected"
    JsoncParseErrorCode.INVALID_COMMENT_TOKEN -> "InvalidCommentToken"
    JsoncParseErrorCode.UNEXPECTED_END_OF_COMMENT -> "UnexpectedEndOfComment"
    JsoncParseErrorCode.UNEXPECTED_END_OF_STRING -> "UnexpectedEndOfString"
    JsoncParseErrorCode.UNEXPECTED_END_OF_NUMBER -> "UnexpectedEndOfNumber"
    JsoncParseErrorCode.INVALID_UNICODE -> "InvalidUnicode"
    JsoncParseErrorCode.INVALID_ESCAPE_CHARACTER -> "InvalidEscapeCharacter"
    JsoncParseErrorCode.INVALID_CHARACTER -> "InvalidCharacter"
    else -> "<unknown ParseErrorCode>"
}

data class JsoncParseError(
    val error: Int,
    val offset: Int,
    val length: Int,
)

class JsoncNode(
    val type: JsoncNodeType,
    val offset: Int,
    var length: Int,
    var colonOffset: Int = -1,
    var value: JsonElement? = null,
    val children: MutableList<JsoncNode> = mutableListOf(),
    var parent: JsoncNode? = null,
) {
    val keyNode: JsoncNode?
        get() = if (type == JsoncNodeType.PROPERTY) children.firstOrNull() else null

    val propertyKey: String?
        get() = (keyNode?.value as? JsonPrimitive)?.contentOrNull

    val propertyValue: JsoncNode?
        get() = if (type == JsoncNodeType.PROPERTY && children.size >= 2) children[1] else null
}

data class JsoncEdit(
    val offset: Int,
    val length: Int,
    val content: String,
)

data class FormattingOptions(
    val tabSize: Int = 2,
    val insertSpaces: Boolean = true,
    val eol: String = "\n",
    val keepLines: Boolean = false,
)

sealed interface ModifyValue {
    data object Remove : ModifyValue
    data class Set(val value: JsonElement) : ModifyValue
}

fun parseTree(
    text: String,
    errors: MutableList<JsoncParseError> = mutableListOf(),
    disallowComments: Boolean = false,
    allowTrailingComma: Boolean = true,
): JsoncNode? {
    val artificialRoot = JsoncNode(
        type = JsoncNodeType.ARRAY,
        offset = -1,
        length = -1,
    )
    var currentParent: JsoncNode = artificialRoot

    fun ensurePropertyComplete(endOffset: Int) {
        if (currentParent.type == JsoncNodeType.PROPERTY) {
            currentParent.length = endOffset - currentParent.offset
            currentParent = currentParent.parent ?: artificialRoot
        }
    }

    fun appendNode(node: JsoncNode): JsoncNode {
        currentParent.children.add(node)
        return node
    }

    visit(
        text = text,
        onError = { error, offset, length ->
            errors.add(JsoncParseError(error = error, offset = offset, length = length))
        },
        onObjectProperty = { name, offset, length ->
            val propNode = appendNode(
                JsoncNode(
                    type = JsoncNodeType.PROPERTY,
                    offset = offset,
                    length = -1,
                    parent = currentParent,
                ),
            )
            propNode.children.add(
                JsoncNode(
                    type = JsoncNodeType.STRING,
                    offset = offset,
                    length = length,
                    value = JsonPrimitive(name),
                    parent = propNode,
                ),
            )
            currentParent = propNode
        },
        onObjectBegin = { offset, _ ->
            currentParent = appendNode(
                JsoncNode(
                    type = JsoncNodeType.OBJECT,
                    offset = offset,
                    length = -1,
                    parent = currentParent,
                ),
            )
            true
        },
        onObjectEnd = { offset, length ->
            ensurePropertyComplete(offset + length)
            currentParent.length = offset + length - currentParent.offset
            currentParent = currentParent.parent ?: artificialRoot
            ensurePropertyComplete(offset + length)
        },
        onArrayBegin = { offset, _ ->
            currentParent = appendNode(
                JsoncNode(
                    type = JsoncNodeType.ARRAY,
                    offset = offset,
                    length = -1,
                    parent = currentParent,
                ),
            )
            true
        },
        onArrayEnd = { offset, length ->
            currentParent.length = offset + length - currentParent.offset
            currentParent = currentParent.parent ?: artificialRoot
            ensurePropertyComplete(offset + length)
        },
        onLiteralValue = { value, offset, length ->
            appendNode(
                JsoncNode(
                    type = nodeTypeForLiteral(value),
                    offset = offset,
                    length = length,
                    value = value,
                    parent = currentParent,
                ),
            )
            ensurePropertyComplete(offset + length)
        },
        onSeparator = { sep, offset, _ ->
            if (currentParent.type == JsoncNodeType.PROPERTY) {
                if (sep == ':') {
                    currentParent.colonOffset = offset
                } else if (sep == ',') {
                    ensurePropertyComplete(offset)
                }
            }
        },
        disallowComments = disallowComments,
        allowTrailingComma = allowTrailingComma,
    )

    val result = artificialRoot.children.firstOrNull()
    if (result != null) {
        result.parent = null
    }
    return result
}

fun visit(
    text: String,
    onError: (error: Int, offset: Int, length: Int) -> Unit = { _, _, _ -> },
    onObjectProperty: (property: String, offset: Int, length: Int) -> Unit = { _, _, _ -> },
    onObjectBegin: (offset: Int, length: Int) -> Boolean = { _, _ -> true },
    onObjectEnd: (offset: Int, length: Int) -> Unit = { _, _ -> },
    onArrayBegin: (offset: Int, length: Int) -> Boolean = { _, _ -> true },
    onArrayEnd: (offset: Int, length: Int) -> Unit = { _, _ -> },
    onLiteralValue: (value: JsonElement, offset: Int, length: Int) -> Unit = { _, _, _ -> },
    onSeparator: (character: Char, offset: Int, length: Int) -> Unit = { _, _, _ -> },
    onComment: (offset: Int, length: Int) -> Unit = { _, _ -> },
    disallowComments: Boolean = false,
    allowTrailingComma: Boolean = true,
    allowEmptyContent: Boolean = false,
): Boolean {
    val scanner = JsoncScanner(text, ignoreTrivia = false)
    var suppressedCallbacks = 0

    fun reportError(error: Int) {
        if (suppressedCallbacks == 0) {
            onError(error, scanner.tokenOffset, scanner.tokenLength)
        }
    }

    fun scanNext(): Int {
        while (true) {
            val token = scanner.scan()
            when (scanner.tokenError) {
                ScanError.INVALID_UNICODE -> reportError(JsoncParseErrorCode.INVALID_UNICODE)
                ScanError.INVALID_ESCAPE_CHARACTER -> reportError(JsoncParseErrorCode.INVALID_ESCAPE_CHARACTER)
                ScanError.UNEXPECTED_END_OF_NUMBER -> reportError(JsoncParseErrorCode.UNEXPECTED_END_OF_NUMBER)
                ScanError.UNEXPECTED_END_OF_COMMENT -> {
                    if (!disallowComments) {
                        reportError(JsoncParseErrorCode.UNEXPECTED_END_OF_COMMENT)
                    }
                }
                ScanError.UNEXPECTED_END_OF_STRING -> reportError(JsoncParseErrorCode.UNEXPECTED_END_OF_STRING)
                ScanError.INVALID_CHARACTER -> reportError(JsoncParseErrorCode.INVALID_CHARACTER)
            }
            when (token) {
                SyntaxKind.LINE_COMMENT_TRIVIA, SyntaxKind.BLOCK_COMMENT_TRIVIA -> {
                    if (disallowComments) {
                        reportError(JsoncParseErrorCode.INVALID_COMMENT_TOKEN)
                    } else if (suppressedCallbacks == 0) {
                        onComment(scanner.tokenOffset, scanner.tokenLength)
                    }
                }
                SyntaxKind.UNKNOWN -> reportError(JsoncParseErrorCode.INVALID_SYMBOL)
                SyntaxKind.TRIVIA, SyntaxKind.LINE_BREAK_TRIVIA -> Unit
                else -> return token
            }
        }
    }

    fun handleError(
        error: Int,
        skipUntilAfter: IntArray = intArrayOf(),
        skipUntil: IntArray = intArrayOf(),
    ) {
        reportError(error)
        if (skipUntilAfter.isNotEmpty() || skipUntil.isNotEmpty()) {
            var token = scanner.token
            while (token != SyntaxKind.EOF) {
                if (token in skipUntilAfter) {
                    scanNext()
                    break
                }
                if (token in skipUntil) {
                    break
                }
                token = scanNext()
            }
        }
    }

    lateinit var parseValue: () -> Boolean

    fun parseString(isValue: Boolean): Boolean {
        val value = scanner.tokenValue
        if (suppressedCallbacks == 0) {
            if (isValue) {
                onLiteralValue(JsonPrimitive(value), scanner.tokenOffset, scanner.tokenLength)
            } else {
                onObjectProperty(value, scanner.tokenOffset, scanner.tokenLength)
            }
        }
        scanNext()
        return true
    }

    fun parseLiteral(): Boolean {
        when (scanner.token) {
            SyntaxKind.NUMERIC_LITERAL -> {
                val raw = scanner.tokenValue
                val element = parseNumberLiteral(raw) {
                    handleError(JsoncParseErrorCode.INVALID_NUMBER_FORMAT)
                }
                if (suppressedCallbacks == 0) {
                    onLiteralValue(element, scanner.tokenOffset, scanner.tokenLength)
                }
            }
            SyntaxKind.NULL_KEYWORD -> {
                if (suppressedCallbacks == 0) {
                    onLiteralValue(JsonNull, scanner.tokenOffset, scanner.tokenLength)
                }
            }
            SyntaxKind.TRUE_KEYWORD -> {
                if (suppressedCallbacks == 0) {
                    onLiteralValue(JsonPrimitive(true), scanner.tokenOffset, scanner.tokenLength)
                }
            }
            SyntaxKind.FALSE_KEYWORD -> {
                if (suppressedCallbacks == 0) {
                    onLiteralValue(JsonPrimitive(false), scanner.tokenOffset, scanner.tokenLength)
                }
            }
            else -> return false
        }
        scanNext()
        return true
    }

    fun parseProperty(): Boolean {
        if (scanner.token != SyntaxKind.STRING_LITERAL) {
            handleError(
                JsoncParseErrorCode.PROPERTY_NAME_EXPECTED,
                skipUntil = intArrayOf(SyntaxKind.CLOSE_BRACE, SyntaxKind.COMMA),
            )
            return false
        }
        parseString(isValue = false)
        if (scanner.token == SyntaxKind.COLON) {
            if (suppressedCallbacks == 0) {
                onSeparator(':', scanner.tokenOffset, scanner.tokenLength)
            }
            scanNext()
            if (!parseValue()) {
                handleError(
                    JsoncParseErrorCode.VALUE_EXPECTED,
                    skipUntil = intArrayOf(SyntaxKind.CLOSE_BRACE, SyntaxKind.COMMA),
                )
            }
        } else {
            handleError(
                JsoncParseErrorCode.COLON_EXPECTED,
                skipUntil = intArrayOf(SyntaxKind.CLOSE_BRACE, SyntaxKind.COMMA),
            )
        }
        return true
    }

    fun parseObject(): Boolean {
        if (suppressedCallbacks > 0) {
            suppressedCallbacks++
        } else if (!onObjectBegin(scanner.tokenOffset, scanner.tokenLength)) {
            suppressedCallbacks = 1
        }
        scanNext()
        var needsComma = false
        while (scanner.token != SyntaxKind.CLOSE_BRACE && scanner.token != SyntaxKind.EOF) {
            if (scanner.token == SyntaxKind.COMMA) {
                if (!needsComma) {
                    handleError(JsoncParseErrorCode.VALUE_EXPECTED)
                }
                if (suppressedCallbacks == 0) {
                    onSeparator(',', scanner.tokenOffset, scanner.tokenLength)
                }
                scanNext()
                if (scanner.token == SyntaxKind.CLOSE_BRACE && allowTrailingComma) {
                    break
                }
            } else if (needsComma) {
                handleError(JsoncParseErrorCode.COMMA_EXPECTED)
            }
            if (!parseProperty()) {
                handleError(
                    JsoncParseErrorCode.VALUE_EXPECTED,
                    skipUntil = intArrayOf(SyntaxKind.CLOSE_BRACE, SyntaxKind.COMMA),
                )
            }
            needsComma = true
        }
        if (suppressedCallbacks > 0) {
            suppressedCallbacks--
            if (suppressedCallbacks == 0) {
                onObjectEnd(scanner.tokenOffset, scanner.tokenLength)
            }
        } else {
            onObjectEnd(scanner.tokenOffset, scanner.tokenLength)
        }
        if (scanner.token != SyntaxKind.CLOSE_BRACE) {
            handleError(
                JsoncParseErrorCode.CLOSE_BRACE_EXPECTED,
                skipUntilAfter = intArrayOf(SyntaxKind.CLOSE_BRACE),
            )
        } else {
            scanNext()
        }
        return true
    }

    fun parseArray(): Boolean {
        if (suppressedCallbacks > 0) {
            suppressedCallbacks++
        } else if (!onArrayBegin(scanner.tokenOffset, scanner.tokenLength)) {
            suppressedCallbacks = 1
        }
        scanNext()
        var needsComma = false
        while (scanner.token != SyntaxKind.CLOSE_BRACKET && scanner.token != SyntaxKind.EOF) {
            if (scanner.token == SyntaxKind.COMMA) {
                if (!needsComma) {
                    handleError(JsoncParseErrorCode.VALUE_EXPECTED)
                }
                if (suppressedCallbacks == 0) {
                    onSeparator(',', scanner.tokenOffset, scanner.tokenLength)
                }
                scanNext()
                if (scanner.token == SyntaxKind.CLOSE_BRACKET && allowTrailingComma) {
                    break
                }
            } else if (needsComma) {
                handleError(JsoncParseErrorCode.COMMA_EXPECTED)
            }
            if (!parseValue()) {
                handleError(
                    JsoncParseErrorCode.VALUE_EXPECTED,
                    skipUntil = intArrayOf(SyntaxKind.CLOSE_BRACKET, SyntaxKind.COMMA),
                )
            }
            needsComma = true
        }
        if (suppressedCallbacks > 0) {
            suppressedCallbacks--
            if (suppressedCallbacks == 0) {
                onArrayEnd(scanner.tokenOffset, scanner.tokenLength)
            }
        } else {
            onArrayEnd(scanner.tokenOffset, scanner.tokenLength)
        }
        if (scanner.token != SyntaxKind.CLOSE_BRACKET) {
            handleError(
                JsoncParseErrorCode.CLOSE_BRACKET_EXPECTED,
                skipUntilAfter = intArrayOf(SyntaxKind.CLOSE_BRACKET),
            )
        } else {
            scanNext()
        }
        return true
    }

    parseValue = {
        when (scanner.token) {
            SyntaxKind.OPEN_BRACKET -> parseArray()
            SyntaxKind.OPEN_BRACE -> parseObject()
            SyntaxKind.STRING_LITERAL -> parseString(isValue = true)
            else -> parseLiteral()
        }
    }

    scanNext()
    if (scanner.token == SyntaxKind.EOF) {
        if (allowEmptyContent) {
            return true
        }
        handleError(JsoncParseErrorCode.VALUE_EXPECTED)
        return false
    }
    if (!parseValue()) {
        handleError(JsoncParseErrorCode.VALUE_EXPECTED)
        return false
    }
    if (scanner.token != SyntaxKind.EOF) {
        handleError(JsoncParseErrorCode.END_OF_FILE_EXPECTED)
    }
    return true
}

fun findNodeAtLocation(root: JsoncNode?, path: List<Any>): JsoncNode? {
    var node = root ?: return null
    for (segment in path) {
        when (segment) {
            is String -> {
                if (node.type != JsoncNodeType.OBJECT) {
                    return null
                }
                val match = node.children.firstOrNull { prop ->
                    prop.type == JsoncNodeType.PROPERTY &&
                        prop.children.size == 2 &&
                        prop.propertyKey == segment
                } ?: return null
                node = match.children[1]
            }
            is Int -> {
                if (node.type != JsoncNodeType.ARRAY || segment !in node.children.indices) {
                    return null
                }
                node = node.children[segment]
            }
            else -> return null
        }
    }
    return node
}

fun modify(
    text: String,
    path: List<Any>,
    value: ModifyValue,
    options: FormattingOptions? = FormattingOptions(),
    isArrayInsertion: Boolean = false,
    getInsertionIndex: ((List<String>) -> Int)? = null,
): List<JsoncEdit> {
    val element = when (value) {
        ModifyValue.Remove -> null
        is ModifyValue.Set -> value.value
    }
    return modify(
        text = text,
        path = path,
        value = element,
        options = options,
        isArrayInsertion = isArrayInsertion,
        getInsertionIndex = getInsertionIndex,
    )
}

fun modify(
    text: String,
    path: List<Any>,
    value: JsonElement?,
    options: FormattingOptions? = FormattingOptions(),
    isArrayInsertion: Boolean = false,
    getInsertionIndex: ((List<String>) -> Int)? = null,
): List<JsoncEdit> {
    val remaining = path.toMutableList()
    val root = parseTree(text)
    var parent: JsoncNode? = null
    var lastSegment: Any? = null
    var currentValue: JsonElement? = value

    while (remaining.isNotEmpty()) {
        lastSegment = remaining.removeAt(remaining.lastIndex)
        parent = findNodeAtLocation(root, remaining)
        if (parent == null && currentValue != null) {
            currentValue = when (lastSegment) {
                is String -> JsonObject(mapOf(lastSegment to currentValue))
                is Int -> JsonArray(listOf(currentValue))
                else -> throw IllegalArgumentException("Unsupported path segment: $lastSegment")
            }
        } else {
            break
        }
    }

    if (parent == null) {
        if (currentValue == null) {
            throw IllegalStateException("Cannot delete in empty document")
        }
        val rootOffset = root?.offset ?: if (text.startsWith("\uFEFF")) 1 else 0
        val rootLength = root?.length ?: 0
        return withFormatting(
            text = text,
            edit = JsoncEdit(rootOffset, rootLength, currentValue.toString()),
            options = options,
        )
    }

    if (parent.type == JsoncNodeType.OBJECT && lastSegment is String) {
        val existing = findNodeAtLocation(parent, listOf(lastSegment))
        if (existing != null) {
            if (currentValue == null) {
                val propNode = existing.parent ?: throw IllegalStateException("Malformed AST")
                val propertyIndex = parent.children.indexOf(propNode)
                val removeBegin: Int
                var removeEnd = propNode.offset + propNode.length
                if (propertyIndex > 0) {
                    val previous = parent.children[propertyIndex - 1]
                    removeBegin = previous.offset + previous.length
                } else {
                    removeBegin = parent.offset + 1
                    if (parent.children.size > 1) {
                        removeEnd = parent.children[1].offset
                    }
                }
                return withFormatting(
                    text = text,
                    edit = JsoncEdit(removeBegin, removeEnd - removeBegin, ""),
                    options = options,
                )
            }
            return withFormatting(
                text = text,
                edit = JsoncEdit(existing.offset, existing.length, currentValue.toString()),
                options = options,
            )
        }

        if (currentValue == null) {
            return emptyList()
        }
        val keyLiteral = JsonPrimitive(lastSegment).toString()
        val newProperty = "$keyLiteral: $currentValue"
        val existingKeys = parent.children.mapNotNull { it.propertyKey }
        val rawIndex = getInsertionIndex?.invoke(existingKeys) ?: parent.children.size
        val index = rawIndex.coerceIn(0, parent.children.size)
        val edit = when {
            index > 0 -> {
                val previous = parent.children[index - 1]
                JsoncEdit(previous.offset + previous.length, 0, ",$newProperty")
            }
            parent.children.isEmpty() -> JsoncEdit(parent.offset + 1, 0, newProperty)
            else -> JsoncEdit(parent.offset + 1, 0, "$newProperty,")
        }
        return withFormatting(text = text, edit = edit, options = options)
    }

    if (parent.type == JsoncNodeType.ARRAY && lastSegment is Int) {
        if (lastSegment == -1) {
            if (currentValue == null) {
                throw IllegalArgumentException("Cannot remove Array index -1")
            }
            val newItem = currentValue.toString()
            val edit = if (parent.children.isEmpty()) {
                JsoncEdit(parent.offset + 1, 0, newItem)
            } else {
                val previous = parent.children.last()
                JsoncEdit(previous.offset + previous.length, 0, ",$newItem")
            }
            return withFormatting(text = text, edit = edit, options = options)
        }

        if (currentValue == null) {
            if (lastSegment !in parent.children.indices) {
                throw IllegalArgumentException(
                    "Cannot remove Array index $lastSegment as length is not sufficient",
                )
            }
            val toRemove = parent.children[lastSegment]
            val edit = when {
                parent.children.size == 1 -> JsoncEdit(parent.offset + 1, parent.length - 2, "")
                lastSegment == parent.children.size - 1 -> {
                    val previous = parent.children[lastSegment - 1]
                    val start = previous.offset + previous.length
                    val end = toRemove.offset + toRemove.length
                    JsoncEdit(start, end - start, "")
                }
                else -> {
                    val next = parent.children[lastSegment + 1]
                    JsoncEdit(toRemove.offset, next.offset - toRemove.offset, "")
                }
            }
            return withFormatting(text = text, edit = edit, options = options)
        }

        if (lastSegment < 0) {
            throw IllegalArgumentException(
                "Cannot ${if (isArrayInsertion) "insert" else "modify"} Array index $lastSegment",
            )
        }
        val newItem = currentValue.toString()
        val edit = when {
            !isArrayInsertion && lastSegment < parent.children.size -> {
                val target = parent.children[lastSegment]
                JsoncEdit(target.offset, target.length, newItem)
            }
            parent.children.isEmpty() || lastSegment == 0 -> {
                val content = if (parent.children.isEmpty()) newItem else "$newItem,"
                JsoncEdit(parent.offset + 1, 0, content)
            }
            else -> {
                val index = lastSegment.coerceAtMost(parent.children.size)
                val previous = parent.children[index - 1]
                JsoncEdit(previous.offset + previous.length, 0, ",$newItem")
            }
        }
        return withFormatting(text = text, edit = edit, options = options)
    }

    val expected = if (lastSegment is Int) "index" else "property"
    throw IllegalArgumentException("Cannot add $expected to parent of type ${parent.type}")
}

fun applyEdits(text: String, edits: List<JsoncEdit>): String {
    if (edits.isEmpty()) {
        return text
    }
    val sorted = edits.sortedWith(compareBy<JsoncEdit> { it.offset }.thenBy { it.length })
    val chunks = ArrayList<String>(sorted.size * 2 + 1)
    var lastModifiedOffset = text.length
    for (i in sorted.indices.reversed()) {
        val edit = sorted[i]
        if (edit.offset < 0 || edit.length < 0 || edit.offset + edit.length > lastModifiedOffset) {
            throw IllegalArgumentException("Overlapping edit")
        }
        val editEnd = edit.offset + edit.length
        if (editEnd < lastModifiedOffset) {
            chunks.add(text.substring(editEnd, lastModifiedOffset))
        }
        if (edit.content.isNotEmpty()) {
            chunks.add(edit.content)
        }
        lastModifiedOffset = edit.offset
    }
    if (lastModifiedOffset > 0) {
        chunks.add(text.substring(0, lastModifiedOffset))
    }
    val builder = StringBuilder(text.length)
    for (i in chunks.indices.reversed()) {
        builder.append(chunks[i])
    }
    return builder.toString()
}

private object ScanError {
    const val NONE = 0
    const val UNEXPECTED_END_OF_COMMENT = 1
    const val UNEXPECTED_END_OF_STRING = 2
    const val UNEXPECTED_END_OF_NUMBER = 3
    const val INVALID_UNICODE = 4
    const val INVALID_ESCAPE_CHARACTER = 5
    const val INVALID_CHARACTER = 6
}

private object SyntaxKind {
    const val OPEN_BRACE = 1
    const val CLOSE_BRACE = 2
    const val OPEN_BRACKET = 3
    const val CLOSE_BRACKET = 4
    const val COMMA = 5
    const val COLON = 6
    const val NULL_KEYWORD = 7
    const val TRUE_KEYWORD = 8
    const val FALSE_KEYWORD = 9
    const val STRING_LITERAL = 10
    const val NUMERIC_LITERAL = 11
    const val LINE_COMMENT_TRIVIA = 12
    const val BLOCK_COMMENT_TRIVIA = 13
    const val LINE_BREAK_TRIVIA = 14
    const val TRIVIA = 15
    const val UNKNOWN = 16
    const val EOF = 17
}

private class JsoncScanner(
    private val text: String,
    private val ignoreTrivia: Boolean = false,
) {
    private val len = text.length
    private var pos = 0
    var tokenValue: String = ""
        private set
    var tokenOffset: Int = 0
        private set
    var token: Int = SyntaxKind.UNKNOWN
        private set
    var tokenError: Int = ScanError.NONE
        private set

    val tokenLength: Int
        get() = pos - tokenOffset

    fun scan(): Int = if (ignoreTrivia) scanNextNonTrivia() else scanNext()

    private fun scanNextNonTrivia(): Int {
        var result: Int
        do {
            result = scanNext()
        } while (result in SyntaxKind.LINE_COMMENT_TRIVIA..SyntaxKind.TRIVIA)
        return result
    }

    private fun scanNext(): Int {
        tokenValue = ""
        tokenError = ScanError.NONE
        tokenOffset = pos
        if (pos >= len) {
            tokenOffset = len
            token = SyntaxKind.EOF
            return token
        }
        var ch = text[pos]
        if (isWhiteSpace(ch) || (pos == 0 && ch == '\uFEFF')) {
            val start = pos
            pos++
            while (pos < len && isWhiteSpace(text[pos])) {
                pos++
            }
            tokenValue = text.substring(start, pos)
            token = SyntaxKind.TRIVIA
            return token
        }
        if (isLineBreak(ch)) {
            val start = pos
            pos++
            if (ch == '\r' && pos < len && text[pos] == '\n') {
                pos++
            }
            tokenValue = text.substring(start, pos)
            token = SyntaxKind.LINE_BREAK_TRIVIA
            return token
        }
        when (ch) {
            '{' -> {
                pos++
                token = SyntaxKind.OPEN_BRACE
            }
            '}' -> {
                pos++
                token = SyntaxKind.CLOSE_BRACE
            }
            '[' -> {
                pos++
                token = SyntaxKind.OPEN_BRACKET
            }
            ']' -> {
                pos++
                token = SyntaxKind.CLOSE_BRACKET
            }
            ':' -> {
                pos++
                token = SyntaxKind.COLON
            }
            ',' -> {
                pos++
                token = SyntaxKind.COMMA
            }
            '"' -> {
                pos++
                tokenValue = scanString()
                token = SyntaxKind.STRING_LITERAL
            }
            '/' -> {
                val start = pos
                if (pos + 1 < len && text[pos + 1] == '/') {
                    pos += 2
                    while (pos < len && !isLineBreak(text[pos])) {
                        pos++
                    }
                    tokenValue = text.substring(start, pos)
                    token = SyntaxKind.LINE_COMMENT_TRIVIA
                } else if (pos + 1 < len && text[pos + 1] == '*') {
                    pos += 2
                    val safeLength = len - 1
                    var closed = false
                    while (pos < safeLength) {
                        if (text[pos] == '*' && text[pos + 1] == '/') {
                            pos += 2
                            closed = true
                            break
                        }
                        pos++
                    }
                    if (!closed) {
                        pos = len
                        tokenError = ScanError.UNEXPECTED_END_OF_COMMENT
                    }
                    tokenValue = text.substring(start, pos)
                    token = SyntaxKind.BLOCK_COMMENT_TRIVIA
                } else {
                    pos++
                    tokenValue = "/"
                    token = SyntaxKind.UNKNOWN
                }
            }
            '-' -> {
                pos++
                if (pos >= len || !isAsciiDigit(text[pos])) {
                    tokenValue = "-"
                    token = SyntaxKind.UNKNOWN
                } else {
                    tokenValue = "-${scanNumber()}"
                    token = SyntaxKind.NUMERIC_LITERAL
                }
            }
            in '0'..'9' -> {
                tokenValue = scanNumber()
                token = SyntaxKind.NUMERIC_LITERAL
            }
            else -> {
                while (pos < len && isUnknownContentChar(text[pos])) {
                    pos++
                }
                if (tokenOffset == pos) {
                    pos++
                }
                val word = text.substring(tokenOffset, pos)
                tokenValue = word
                token = when (word) {
                    "true" -> SyntaxKind.TRUE_KEYWORD
                    "false" -> SyntaxKind.FALSE_KEYWORD
                    "null" -> SyntaxKind.NULL_KEYWORD
                    else -> SyntaxKind.UNKNOWN
                }
            }
        }
        return token
    }

    private fun scanHexDigits(count: Int): Int {
        var value = 0
        var digits = 0
        while (digits < count && pos < len) {
            val ch = text[pos]
            val nibble = when (ch) {
                in '0'..'9' -> ch.code - '0'.code
                in 'A'..'F' -> ch.code - 'A'.code + 10
                in 'a'..'f' -> ch.code - 'a'.code + 10
                else -> -1
            }
            if (nibble < 0) {
                break
            }
            value = value * 16 + nibble
            pos++
            digits++
        }
        return if (digits < count) -1 else value
    }

    private fun scanNumber(): String {
        val start = pos
        if (text[pos] == '0') {
            pos++
        } else {
            pos++
            while (pos < len && isAsciiDigit(text[pos])) {
                pos++
            }
        }
        if (pos < len && text[pos] == '.') {
            pos++
            if (pos < len && isAsciiDigit(text[pos])) {
                pos++
                while (pos < len && isAsciiDigit(text[pos])) {
                    pos++
                }
            } else {
                tokenError = ScanError.UNEXPECTED_END_OF_NUMBER
                return text.substring(start, pos)
            }
        }
        var end = pos
        if (pos < len && (text[pos] == 'e' || text[pos] == 'E')) {
            pos++
            if (pos < len && (text[pos] == '+' || text[pos] == '-')) {
                pos++
            }
            if (pos < len && isAsciiDigit(text[pos])) {
                pos++
                while (pos < len && isAsciiDigit(text[pos])) {
                    pos++
                }
                end = pos
            } else {
                tokenError = ScanError.UNEXPECTED_END_OF_NUMBER
            }
        }
        return text.substring(start, end)
    }

    private fun scanString(): String {
        val builder = StringBuilder()
        var start = pos
        while (true) {
            if (pos >= len) {
                builder.append(text, start, pos)
                tokenError = ScanError.UNEXPECTED_END_OF_STRING
                break
            }
            val ch = text[pos]
            if (ch == '"') {
                builder.append(text, start, pos)
                pos++
                break
            }
            if (ch == '\\') {
                builder.append(text, start, pos)
                pos++
                if (pos >= len) {
                    tokenError = ScanError.UNEXPECTED_END_OF_STRING
                    break
                }
                when (text[pos++]) {
                    '"' -> builder.append('"')
                    '\\' -> builder.append('\\')
                    '/' -> builder.append('/')
                    'b' -> builder.append('\b')
                    'f' -> builder.append('\u000C')
                    'n' -> builder.append('\n')
                    'r' -> builder.append('\r')
                    't' -> builder.append('\t')
                    'u' -> {
                        val code = scanHexDigits(4)
                        if (code >= 0) {
                            builder.append(code.toChar())
                        } else {
                            tokenError = ScanError.INVALID_UNICODE
                        }
                    }
                    else -> tokenError = ScanError.INVALID_ESCAPE_CHARACTER
                }
                start = pos
                continue
            }
            if (ch.code in 0..0x1F) {
                if (isLineBreak(ch)) {
                    builder.append(text, start, pos)
                    tokenError = ScanError.UNEXPECTED_END_OF_STRING
                    break
                }
                tokenError = ScanError.INVALID_CHARACTER
            }
            pos++
        }
        return builder.toString()
    }
}

private fun parseNumberLiteral(raw: String, onInvalid: () -> Unit): JsonElement {
    val isInteger = !raw.contains('.') && !raw.contains('e') && !raw.contains('E')
    if (isInteger) {
        raw.toLongOrNull()?.let { return JsonPrimitive(it) }
    }
    val parsed = raw.toDoubleOrNull()
    if (parsed == null || !parsed.isFinite()) {
        onInvalid()
        return JsonPrimitive(0)
    }
    return JsonPrimitive(parsed)
}

private fun nodeTypeForLiteral(value: JsonElement): JsoncNodeType = when (value) {
    JsonNull -> JsoncNodeType.NULL
    is JsonPrimitive -> {
        val content = value.content
        when {
            value.isString -> JsoncNodeType.STRING
            content == "true" || content == "false" -> JsoncNodeType.BOOLEAN
            else -> JsoncNodeType.NUMBER
        }
    }
    is JsonObject -> JsoncNodeType.OBJECT
    is JsonArray -> JsoncNodeType.ARRAY
}

private fun isWhiteSpace(ch: Char): Boolean = ch == ' ' || ch == '\t'

private fun isLineBreak(ch: Char): Boolean = ch == '\n' || ch == '\r'

private fun isAsciiDigit(ch: Char): Boolean = ch in '0'..'9'

private fun isUnknownContentChar(ch: Char): Boolean {
    if (isWhiteSpace(ch) || isLineBreak(ch)) {
        return false
    }
    return when (ch) {
        '}', ']', '{', '[', '"', ':', ',', '/' -> false
        else -> true
    }
}

private fun withFormatting(
    text: String,
    edit: JsoncEdit,
    options: FormattingOptions?,
): List<JsoncEdit> {
    if (options == null) {
        return listOf(edit)
    }
    var newText = applySingleEdit(text, edit)
    var begin = edit.offset
    var end = edit.offset + edit.content.length
    if (edit.length == 0 || edit.content.isEmpty()) {
        while (begin > 0 && !isLineBreak(newText[begin - 1])) {
            begin--
        }
        while (end < newText.length && !isLineBreak(newText[end])) {
            end++
        }
    }
    val formatEdits = formatRange(
        documentText = newText,
        rangeStart = begin,
        rangeEnd = end,
        options = options.copy(keepLines = false),
    )
    for (i in formatEdits.indices.reversed()) {
        val formatEdit = formatEdits[i]
        newText = applySingleEdit(newText, formatEdit)
        begin = minOf(begin, formatEdit.offset)
        end = maxOf(end, formatEdit.offset + formatEdit.length)
        end += formatEdit.content.length - formatEdit.length
    }
    val editLength = text.length - (newText.length - end) - begin
    return listOf(JsoncEdit(begin, editLength, newText.substring(begin, end)))
}

private fun applySingleEdit(text: String, edit: JsoncEdit): String =
    text.substring(0, edit.offset) + edit.content + text.substring(edit.offset + edit.length)

private fun formatRange(
    documentText: String,
    rangeStart: Int,
    rangeEnd: Int,
    options: FormattingOptions,
): List<JsoncEdit> {
    var formatTextStart = rangeStart
    while (formatTextStart > 0 && !isLineBreak(documentText[formatTextStart - 1])) {
        formatTextStart--
    }
    var endOffset = rangeEnd
    while (endOffset < documentText.length && !isLineBreak(documentText[endOffset])) {
        endOffset++
    }
    val formatText = documentText.substring(formatTextStart, endOffset)
    val skipLeadingBom = formatTextStart == 0 && formatText.startsWith("\uFEFF")
    val effectiveTabSize = if (options.tabSize > 0) options.tabSize else 4
    val initialIndentLevel = computeIndentLevel(
        content = formatText,
        startIndex = if (skipLeadingBom) 1 else 0,
        tabSize = effectiveTabSize,
    )
    val eol = detectEol(options, documentText)
    var numberLineBreaks = 0
    var indentLevel = 0
    val indentValue = if (options.insertSpaces) " ".repeat(effectiveTabSize) else "\t"
    val scanner = JsoncScanner(formatText, ignoreTrivia = false)
    var hasError = false

    fun newLinesAndIndent(): String {
        val breaks = if (numberLineBreaks > 1) eol.repeat(numberLineBreaks) else eol
        val level = (initialIndentLevel + indentLevel).coerceAtLeast(0)
        return breaks + indentValue.repeat(level)
    }

    fun scanNext(): Int {
        var token = scanner.scan()
        numberLineBreaks = 0
        while (token == SyntaxKind.TRIVIA || token == SyntaxKind.LINE_BREAK_TRIVIA) {
            if (token == SyntaxKind.LINE_BREAK_TRIVIA) {
                numberLineBreaks = if (options.keepLines) numberLineBreaks + 1 else 1
            }
            token = scanner.scan()
        }
        hasError = token == SyntaxKind.UNKNOWN || scanner.tokenError != ScanError.NONE
        return token
    }

    val edits = mutableListOf<JsoncEdit>()
    fun addEdit(content: String, startOffset: Int, finishOffset: Int) {
        if (!hasError &&
            startOffset < rangeEnd &&
            finishOffset > rangeStart &&
            documentText.substring(startOffset, finishOffset) != content
        ) {
            edits.add(JsoncEdit(startOffset, finishOffset - startOffset, content))
        }
    }

    var firstToken = scanNext()
    if (options.keepLines && numberLineBreaks > 0) {
        val insertPos = if (skipLeadingBom) 1 else 0
        addEdit(eol.repeat(numberLineBreaks), insertPos, insertPos)
    }
    if (firstToken != SyntaxKind.EOF) {
        val firstTokenStart = scanner.tokenOffset + formatTextStart
        val indentStart = if (skipLeadingBom) 1 else formatTextStart
        val initialIndent = indentValue.repeat(initialIndentLevel)
        if (firstTokenStart >= indentStart) {
            addEdit(initialIndent, indentStart, firstTokenStart)
        }
    }

    while (firstToken != SyntaxKind.EOF) {
        var firstTokenEnd = scanner.tokenOffset + scanner.tokenLength + formatTextStart
        var secondToken = scanNext()
        var replaceContent = ""
        var needsLineBreak = false

        while (numberLineBreaks == 0 &&
            (secondToken == SyntaxKind.LINE_COMMENT_TRIVIA ||
                secondToken == SyntaxKind.BLOCK_COMMENT_TRIVIA)
        ) {
            val commentStart = scanner.tokenOffset + formatTextStart
            addEdit(" ", firstTokenEnd, commentStart)
            firstTokenEnd = scanner.tokenOffset + scanner.tokenLength + formatTextStart
            needsLineBreak = secondToken == SyntaxKind.LINE_COMMENT_TRIVIA
            replaceContent = if (needsLineBreak) newLinesAndIndent() else ""
            secondToken = scanNext()
        }

        when {
            secondToken == SyntaxKind.CLOSE_BRACE -> {
                if (firstToken != SyntaxKind.OPEN_BRACE) {
                    indentLevel--
                }
                if ((options.keepLines && numberLineBreaks > 0) ||
                    (!options.keepLines && firstToken != SyntaxKind.OPEN_BRACE)
                ) {
                    replaceContent = newLinesAndIndent()
                } else if (options.keepLines) {
                    replaceContent = " "
                }
            }
            secondToken == SyntaxKind.CLOSE_BRACKET -> {
                if (firstToken != SyntaxKind.OPEN_BRACKET) {
                    indentLevel--
                }
                if ((options.keepLines && numberLineBreaks > 0) ||
                    (!options.keepLines && firstToken != SyntaxKind.OPEN_BRACKET)
                ) {
                    replaceContent = newLinesAndIndent()
                } else if (options.keepLines) {
                    replaceContent = " "
                }
            }
            else -> {
                when (firstToken) {
                    SyntaxKind.OPEN_BRACKET, SyntaxKind.OPEN_BRACE -> {
                        indentLevel++
                        replaceContent = if (options.keepLines && numberLineBreaks == 0) {
                            " "
                        } else {
                            newLinesAndIndent()
                        }
                    }
                    SyntaxKind.COMMA -> {
                        replaceContent = if (options.keepLines && numberLineBreaks == 0) {
                            " "
                        } else {
                            newLinesAndIndent()
                        }
                    }
                    SyntaxKind.LINE_COMMENT_TRIVIA -> {
                        replaceContent = newLinesAndIndent()
                    }
                    SyntaxKind.BLOCK_COMMENT_TRIVIA -> {
                        if (numberLineBreaks > 0) {
                            replaceContent = newLinesAndIndent()
                        } else if (!needsLineBreak) {
                            replaceContent = " "
                        }
                    }
                    SyntaxKind.COLON -> {
                        if (options.keepLines && numberLineBreaks > 0) {
                            replaceContent = newLinesAndIndent()
                        } else if (!needsLineBreak) {
                            replaceContent = " "
                        }
                    }
                    SyntaxKind.STRING_LITERAL -> {
                        if (options.keepLines && numberLineBreaks > 0) {
                            replaceContent = newLinesAndIndent()
                        } else if (secondToken == SyntaxKind.COLON && !needsLineBreak) {
                            replaceContent = ""
                        }
                    }
                    SyntaxKind.NULL_KEYWORD,
                    SyntaxKind.TRUE_KEYWORD,
                    SyntaxKind.FALSE_KEYWORD,
                    SyntaxKind.NUMERIC_LITERAL,
                    SyntaxKind.CLOSE_BRACE,
                    SyntaxKind.CLOSE_BRACKET,
                    -> {
                        if (options.keepLines && numberLineBreaks > 0) {
                            replaceContent = newLinesAndIndent()
                        } else {
                            val isComment = secondToken == SyntaxKind.LINE_COMMENT_TRIVIA ||
                                secondToken == SyntaxKind.BLOCK_COMMENT_TRIVIA
                            if (isComment && !needsLineBreak) {
                                replaceContent = " "
                            } else if (secondToken != SyntaxKind.COMMA && secondToken != SyntaxKind.EOF) {
                                hasError = true
                            }
                        }
                    }
                    SyntaxKind.UNKNOWN -> hasError = true
                }
                if (numberLineBreaks > 0 &&
                    (secondToken == SyntaxKind.LINE_COMMENT_TRIVIA ||
                        secondToken == SyntaxKind.BLOCK_COMMENT_TRIVIA)
                ) {
                    replaceContent = newLinesAndIndent()
                }
            }
        }

        if (secondToken == SyntaxKind.EOF) {
            replaceContent = if (options.keepLines && numberLineBreaks > 0) newLinesAndIndent() else ""
        }
        val secondTokenStart = scanner.tokenOffset + formatTextStart
        addEdit(replaceContent, firstTokenEnd, secondTokenStart)
        firstToken = secondToken
    }

    return edits
}

private fun computeIndentLevel(content: String, startIndex: Int, tabSize: Int): Int {
    var index = startIndex
    var chars = 0
    while (index < content.length) {
        when (content[index]) {
            ' ' -> chars++
            '\t' -> chars += tabSize
            else -> break
        }
        index++
    }
    return chars / tabSize
}

private fun detectEol(options: FormattingOptions, text: String): String {
    for (i in text.indices) {
        when (text[i]) {
            '\r' -> return if (i + 1 < text.length && text[i + 1] == '\n') "\r\n" else "\r"
            '\n' -> return "\n"
        }
    }
    return options.eol.ifEmpty { "\n" }
}
