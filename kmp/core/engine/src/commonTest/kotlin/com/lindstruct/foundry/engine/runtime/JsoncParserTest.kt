package com.lindstruct.foundry.engine.runtime

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long

class JsoncParserTest {
    @Test
    fun preservesBomCrlfAndTabIndentationAcrossEdits() {
        val original = "\uFEFF{\r\n\t// Keep header comment\r\n\t\"first\": {\r\n\t\t\"value\": 1\r\n\t}\r\n}"
        val options = FormattingOptions(tabSize = 1, insertSpaces = false, eol = "\r\n")

        val updated = applyEdits(
            original,
            modify(original, listOf("first", "value"), JsonPrimitive(42), options),
        )
        assertEquals(
            "\uFEFF{\r\n\t// Keep header comment\r\n\t\"first\": {\r\n\t\t\"value\": 42\r\n\t}\r\n}",
            updated,
        )

        val added = applyEdits(
            updated,
            modify(updated, listOf("second"), JsonPrimitive("ok"), options),
        )
        assertEquals(
            "\uFEFF{\r\n\t// Keep header comment\r\n\t\"first\": {\r\n" +
                "\t\t\"value\": 42\r\n\t},\r\n\t\"second\": \"ok\"\r\n}",
            added,
        )

        val singleLineBom = "\uFEFF{\"a\": 1}"
        val singleUpdated = applyEdits(
            singleLineBom,
            modify(singleLineBom, listOf("b"), JsonPrimitive(2), FormattingOptions(tabSize = 2, insertSpaces = true)),
        )
        assertEquals("\uFEFF{\n  \"a\": 1,\n  \"b\": 2\n}", singleUpdated)
    }

    @Test
    fun parsesCommentsAndReportsErrorsWhenDisallowed() {
        val jsonc = """
            {
              // line comment
              "a": /* inline */ 1,
              "b": true,
            }
        """.trimIndent()

        val okErrors = mutableListOf<JsoncParseError>()
        val okTree = parseTree(jsonc, okErrors, disallowComments = false, allowTrailingComma = true)
        assertNotNull(okTree)
        assertTrue(okErrors.isEmpty())

        val strictErrors = mutableListOf<JsoncParseError>()
        parseTree(jsonc, strictErrors, disallowComments = true, allowTrailingComma = false)
        assertTrue(strictErrors.any { it.error == JsoncParseErrorCode.INVALID_COMMENT_TOKEN })
        assertTrue(strictErrors.any { it.error == JsoncParseErrorCode.PROPERTY_NAME_EXPECTED })
        assertEquals("InvalidCommentToken", printParseErrorCode(JsoncParseErrorCode.INVALID_COMMENT_TOKEN))

        val unclosedErrors = mutableListOf<JsoncParseError>()
        parseTree("{\"a\": 1 /* unclosed", unclosedErrors)
        assertTrue(unclosedErrors.any { it.error == JsoncParseErrorCode.UNEXPECTED_END_OF_COMMENT })
    }

    @Test
    fun visitorDetectsDuplicateKeysPerObjectScope() {
        fun findDuplicateKey(text: String): Pair<String, Int>? {
            val stack = mutableListOf<MutableSet<String>>()
            var duplicate: Pair<String, Int>? = null
            visit(
                text = text,
                onObjectBegin = { _, _ ->
                    stack.add(mutableSetOf())
                    true
                },
                onObjectProperty = { name, offset, _ ->
                    val current = stack.last()
                    if (!current.add(name) && duplicate == null) {
                        duplicate = name to offset
                    }
                },
                onObjectEnd = { _, _ ->
                    stack.removeAt(stack.lastIndex)
                },
            )
            return duplicate
        }

        val validSiblingScopes = """{"a": {"x": 1}, "b": {"x": 2}}"""
        assertNull(findDuplicateKey(validSiblingScopes))

        val duplicateText = "\uFEFF{\"a\": 1, \"b\": 2, \"a\": 3}"
        val dup = findDuplicateKey(duplicateText)
        assertNotNull(dup)
        assertEquals("a", dup.first)
        assertEquals(duplicateText.lastIndexOf("\"a\""), dup.second)
    }

    @Test
    fun findNodeAtLocationHandlesNestedPathsEscapedKeysAndArrays() {
        val text = """
            {
              "group": {
                "a\"b": [10, {"\u0041/key": "hit", "emoji\uD83D\uDE00": false}]
              }
            }
        """.trimIndent()
        val root = parseTree(text)
        assertNotNull(root)

        assertEquals(root, findNodeAtLocation(root, emptyList()))

        val hit = findNodeAtLocation(root, listOf("group", "a\"b", 1, "A/key"))
        assertNotNull(hit)
        assertEquals(JsoncNodeType.STRING, hit.type)
        assertEquals("hit", hit.value?.jsonPrimitive?.content)
        assertEquals("A/key", hit.parent?.propertyKey)
        assertEquals("\"\\u0041/key\"", hit.parent?.keyNode?.let { text.substring(it.offset, it.offset + it.length) })

        val emojiNode = findNodeAtLocation(root, listOf("group", "a\"b", 1, "emoji\uD83D\uDE00"))
        assertNotNull(emojiNode)
        assertEquals(JsoncNodeType.BOOLEAN, emojiNode.type)
        assertEquals(false, emojiNode.value?.jsonPrimitive?.boolean)

        val numNode = findNodeAtLocation(root, listOf("group", "a\"b", 0))
        assertNotNull(numNode)
        assertEquals(JsoncNodeType.NUMBER, numNode.type)
        assertEquals(10L, numNode.value?.jsonPrimitive?.long)

        assertNull(findNodeAtLocation(root, listOf("group", "a\"b", 5)))
        assertNull(findNodeAtLocation(root, listOf("group", "missing")))
        assertNull(findNodeAtLocation(root, listOf("group", "a\"b", "notAnIndex")))
    }

    @Test
    fun modifiesExistingPropertyInPlaceWithoutDisturbingSiblings() {
        val text = "{\n  // keep\n  \"a\" :  1, // comment\n  \"b\": 2\n}"
        val result = applyEdits(text, modify(text, listOf("a"), JsonPrimitive(99)))
        assertEquals("{\n  // keep\n  \"a\" :  99, // comment\n  \"b\": 2\n}", result)

        val nestedResult = applyEdits(
            text,
            modify(text, listOf("a"), JsonObject(mapOf("x" to JsonPrimitive(true)))),
        )
        assertEquals("{\n  // keep\n  \"a\" :  {\n    \"x\": true\n  }, // comment\n  \"b\": 2\n}", nestedResult)
    }

    @Test
    fun addsPropertiesIntoEmptyAndPopulatedObjectsWithInsertionIndex() {
        val empty = "{}"
        assertEquals("{\n  \"a\": 1\n}", applyEdits(empty, modify(empty, listOf("a"), JsonPrimitive(1))))

        val emptyCrlf = "{\r\n}"
        assertEquals(
            "{\r\n  \"a\": 1\r\n}",
            applyEdits(emptyCrlf, modify(emptyCrlf, listOf("a"), JsonPrimitive(1), FormattingOptions(eol = "\r\n"))),
        )

        val populated = "{\n  \"a\": 1,\n  \"c\": 3\n}"
        val insertMiddle = applyEdits(
            populated,
            modify(
                text = populated,
                path = listOf("b"),
                value = JsonPrimitive(2),
                getInsertionIndex = { keys -> keys.indexOf("c") },
            ),
        )
        assertEquals("{\n  \"a\": 1,\n  \"b\": 2,\n  \"c\": 3\n}", insertMiddle)

        val insertFirst = applyEdits(
            populated,
            modify(
                text = populated,
                path = listOf("first"),
                value = JsonPrimitive(0),
                getInsertionIndex = { 0 },
            ),
        )
        assertEquals("{\n  \"first\": 0,\n  \"a\": 1,\n  \"c\": 3\n}", insertFirst)
    }

    @Test
    fun removesFirstMiddleLastAndOnlyPropertiesAndDistinguishesJsonNull() {
        val text = "{\n  \"a\": 1,\n  \"b\": 2,\n  \"c\": 3\n}"

        assertEquals("{\n  \"b\": 2,\n  \"c\": 3\n}", applyEdits(text, modify(text, listOf("a"), null)))
        assertEquals("{\n  \"a\": 1,\n  \"c\": 3\n}", applyEdits(text, modify(text, listOf("b"), ModifyValue.Remove)))
        assertEquals("{\n  \"a\": 1,\n  \"b\": 2\n}", applyEdits(text, modify(text, listOf("c"), null)))
        assertEquals(text, applyEdits(text, modify(text, listOf("missing"), null)))

        val single = "{\"only\": 1}"
        assertEquals("{}", applyEdits(single, modify(single, listOf("only"), null)))

        val withNull = applyEdits(single, modify(single, listOf("nullable"), JsonNull))
        assertEquals("{\n  \"only\": 1,\n  \"nullable\": null\n}", withNull)

        val setExplicitNull = applyEdits(single, modify(single, listOf("only"), ModifyValue.Set(JsonNull)))
        assertEquals("{\"only\": null}", setExplicitNull)
    }

    @Test
    fun createsMissingIntermediateObjectsAndHandlesEmptyDocument() {
        val base = "{\n  \"existing\": true\n}"
        val nested = applyEdits(base, modify(base, listOf("group", "sub", "token"), JsonPrimitive("#fff")))
        assertEquals(
            "{\n  \"existing\": true,\n  \"group\": {\n    \"sub\": {\n      \"token\": \"#fff\"\n    }\n  }\n}",
            nested,
        )

        val fromEmpty = applyEdits("", modify("", listOf("root", "leaf"), JsonArray(listOf(JsonPrimitive(1)))))
        assertEquals("{\n  \"root\": {\n    \"leaf\": [\n      1\n    ]\n  }\n}", fromEmpty)
    }

    @Test
    fun modifiesInsertsAndRemovesArrayElements() {
        val singleLine = "[1, 2, 3]"
        assertEquals("[1, 20, 3]", applyEdits(singleLine, modify(singleLine, listOf(1), JsonPrimitive(20))))
        assertEquals("[\n  1,\n  3\n]", applyEdits(singleLine, modify(singleLine, listOf(1), null)))
        assertEquals(
            "[1, 3]",
            applyEdits(singleLine, modify(singleLine, listOf(1), null, options = null)),
        )
        assertEquals(
            "[1, 2]",
            applyEdits(singleLine, modify(singleLine, listOf(2), null, options = null)),
        )
        assertEquals(
            "[2, 3]",
            applyEdits(singleLine, modify(singleLine, listOf(0), null, options = null)),
        )

        val multiLine = "[\n  \"a\",\n  \"b\"\n]"
        val inserted = applyEdits(
            multiLine,
            modify(multiLine, listOf(1), JsonPrimitive("mid"), isArrayInsertion = true),
        )
        assertEquals("[\n  \"a\",\n  \"mid\",\n  \"b\"\n]", inserted)

        val appended = applyEdits(
            multiLine,
            modify(multiLine, listOf(-1), JsonPrimitive("c")),
        )
        assertEquals("[\n  \"a\",\n  \"b\",\n  \"c\"\n]", appended)
    }

    @Test
    fun applyEditsSortsMultipleEditsAndRejectsOverlaps() {
        val text = "{\"first\": \"one\", \"second\": \"two\", \"third\": \"three\"}"
        val root = parseTree(text)
        assertNotNull(root)
        val third = assertNotNull(findNodeAtLocation(root, listOf("third")))
        val first = assertNotNull(findNodeAtLocation(root, listOf("first")))

        val edited = applyEdits(
            text,
            listOf(
                JsoncEdit(third.offset, third.length, "\"3\""),
                JsoncEdit(first.offset, first.length, "\"1\""),
            ),
        )
        assertEquals("{\"first\": \"1\", \"second\": \"two\", \"third\": \"3\"}", edited)

        val colocated = applyEdits(
            "ab",
            listOf(JsoncEdit(1, 0, "X"), JsoncEdit(1, 0, "Y")),
        )
        assertEquals("aXYb", colocated)

        assertFailsWith<IllegalArgumentException> {
            applyEdits(
                "abcdef",
                listOf(JsoncEdit(1, 3, "X"), JsoncEdit(2, 2, "Y")),
            )
        }
    }
}
