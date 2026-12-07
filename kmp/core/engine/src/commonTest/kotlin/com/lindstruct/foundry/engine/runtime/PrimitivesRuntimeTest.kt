package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.Source
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PrimitivesRuntimeTest {
    private fun hexToBytes(hex: String): ByteArray {
        require(hex.length % 2 == 0)
        return ByteArray(hex.length / 2) { index ->
            hex.substring(index * 2, index * 2 + 2).toInt(16).toByte()
        }
    }

    @Test
    fun sha256MatchesFips180Vectors() {
        assertEquals(
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            sha256Hex(""),
        )
        assertEquals(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            sha256Hex("abc"),
        )
        assertEquals(
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
            sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
        )
        assertEquals(
            "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3",
            sha256Hex("a".repeat(1_000)),
        )
        assertEquals(
            "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
            sha256Hex("a".repeat(1_000_000)),
        )
    }

    @Test
    fun sourceDigestSortsByPathAndRejectsDuplicates() {
        val ordered = listOf(
            Source("a.json", """{"a":1}"""),
            Source("b.json", """{"b":2}"""),
        )
        val reversed = ordered.reversed()
        val expected = "fb4e1e6b9a4a3f466c2e0cc8d705f6de5db49f52c2e09227907096432a6ac7bd"
        assertEquals(expected, sourceDigest(ordered))
        assertEquals(expected, sourceDigest(reversed))
        assertFailsWith<IllegalArgumentException> {
            sourceDigest(listOf(Source("a.json", "{}"), Source("a.json", "{}")))
        }
    }

    @Test
    fun zipArchiveRoundTripsUtf8NestedAndEmptyEntriesDeterministically() {
        val first = linkedMapOf(
            "z/unicode-åäö-🎨.txt" to "åäö 🎨 line\n".encodeToByteArray(),
            "a/nested/empty.json" to ByteArray(0),
            "tokens.json" to """{"color":{"${'$'}value":"#112233"}}""".encodeToByteArray(),
        )
        val second = linkedMapOf(
            "tokens.json" to """{"color":{"${'$'}value":"#112233"}}""".encodeToByteArray(),
            "z/unicode-åäö-🎨.txt" to "åäö 🎨 line\n".encodeToByteArray(),
            "a/nested/empty.json" to ByteArray(0),
        )
        val archiveA = ZipArchive.zip(first)
        val archiveB = ZipArchive.zip(second)
        assertContentEquals(archiveA, archiveB)

        val restored = ZipArchive.unzip(archiveA)
        assertEquals(setOf("a/nested/empty.json", "tokens.json", "z/unicode-åäö-🎨.txt"), restored.keys)
        assertContentEquals(ByteArray(0), restored.getValue("a/nested/empty.json"))
        assertContentEquals(first.getValue("tokens.json"), restored.getValue("tokens.json"))
        assertContentEquals(first.getValue("z/unicode-åäö-🎨.txt"), restored.getValue("z/unicode-åäö-🎨.txt"))

        val withComment = archiveA + "trailing zip comment".encodeToByteArray()
        withComment[archiveA.size - 2] = 20
        withComment[archiveA.size - 1] = 0
        assertContentEquals(first.getValue("tokens.json"), ZipArchive.unzip(withComment).getValue("tokens.json"))
    }

    @Test
    fun zipArchiveDecodesFixedAndDynamicDeflateAndRejectsCorruption() {
        val fixedDeflateZip = hexToBytes(
            "504b0304140000000800efb1875d6fff9d801d0000000001000010000000" +
                "6e65737465642f68656c6c6f2e747874f348cdc9c9d75108c9cf4ecd" +
                "73cb2fcd4b29aa5454182182a979295c00504b0304140000000800ef" +
                "b1875d00000000020000000000000009000000656d7074792e747874" +
                "0300504b01021400140000000800efb1875d6fff9d801d0000000001" +
                "00001000000000000000000000000000000000006e65737465642f68" +
                "656c6c6f2e747874504b01021400140000000800efb1875d00000000" +
                "020000000000000009000000000000000000000000004b000000656d" +
                "7074792e747874504b0506000000000200020075000000740000000000",
        )
        val fixedRestored = ZipArchive.unzip(fixedDeflateZip)
        assertEquals(
            "Hello, TokenFoundry! ".repeat(12) + "end\n",
            fixedRestored.getValue("nested/hello.txt").decodeToString(),
        )
        assertContentEquals(ByteArray(0), fixedRestored.getValue("empty.txt"))

        val dynamicDeflateZip = hexToBytes(
            "504b0304140000000800f2b1875d6513a3f4fa000000eb0300000b000000" +
                "7661726965642e6a736f6e75923b6a03411044739d62d9d886e9ee9d" +
                "cfea003e817363f006466805c60e8cd0ddd52da85654d940bd170caf" +
                "bf7fb7f36b394ed7f9b4fd7f94f938959769de3fcf9b3fe7f7cb69db" +
                "df2e7ffbd74f8cb7c30317e0e28c74c60b7805afced8c278056fe0cd" +
                "992a8c37f00bf8c5993618bf80afe0ab33a332be826fe05bfcb7281" +
                "31a840ea187202b133a84016184608d0903c20a610da11a13d66c968" +
                "d25224ba7997d87f30cfd283d78ea6c2d195ba2b6169adb7738195ca" +
                "2b82a4dee3b9c8c2e515d8d66f71d4e869728af95a6f71d4ec697a8a" +
                "f9dd6f71d4ef69738001df4007c87932720710356e80df80e27af40e" +
                "20c4ce919f87e3bdc01504b01021400140000000800f2b1875d6513a3" +
                "f4fa000000eb0300000b000000000000000000000000000000000076" +
                "61726965642e6a736f6e504b0506000000000100010039000000230100000000",
        )
        val expectedVaried = (0 until 20).joinToString("\n") { i ->
            """item-$i: {"key_$i": ${i * 17}, "name": "TokenFoundry_$i"}"""
        } + "\n"
        val dynRestored = ZipArchive.unzip(dynamicDeflateZip)
        assertEquals(expectedVaried, dynRestored.getValue("varied.json").decodeToString())

        val badCrc = ZipArchive.zip(mapOf("a.txt" to "hello".encodeToByteArray()))
        badCrc[30 + 5] = (badCrc[30 + 5].toInt() xor 0x01).toByte()
        assertFailsWith<IllegalArgumentException> { ZipArchive.unzip(badCrc) }

        val truncatedDeflate = dynamicDeflateZip.copyOf()
        truncatedDeflate[50] = (truncatedDeflate[50].toInt() xor 0xff).toByte()
        assertFailsWith<IllegalArgumentException> { ZipArchive.unzip(truncatedDeflate) }
    }

    @Test
    fun diffLinesAndUnifiedPatchMatchJsDiffAndRoundTrip() {
        val changes = diffLines("alpha\r\nbeta\r\n", "alpha\r\ngamma\r\ndelta\r\n")
        assertEquals(
            listOf(
                DiffChange(added = false, removed = false, value = "alpha\r\n", count = 1),
                DiffChange(added = false, removed = true, value = "beta\r\n", count = 1),
                DiffChange(added = true, removed = false, value = "gamma\r\ndelta\r\n", count = 2),
            ),
            changes,
        )

        val noNlPatch = createTwoFilesPatch("a/f.txt", "b/f.txt", "one\ntwo", "one\nthree")
        assertEquals(
            "===================================================================\n" +
                "--- a/f.txt\n+++ b/f.txt\n@@ -1,2 +1,2 @@\n one\n-two\n" +
                "\\ No newline at end of file\n+three\n\\ No newline at end of file\n",
            noNlPatch,
        )
        val parsedNoNl = parsePatch(noNlPatch).single()
        assertEquals("a/f.txt", parsedNoNl.oldFileName)
        assertEquals("b/f.txt", parsedNoNl.newFileName)
        assertEquals("one\nthree", applyPatch("one\ntwo", parsedNoNl))
        assertNull(applyPatch("one\nother", parsedNoNl))

        val addPatch = createTwoFilesPatch("a/f.txt", "b/f.txt", "one\n", "one\ntwo\n")
        assertEquals(
            "===================================================================\n" +
                "--- a/f.txt\n+++ b/f.txt\n@@ -1,1 +1,2 @@\n one\n+two\n",
            addPatch,
        )
        assertEquals("one\ntwo\n", applyPatch("one\n", parsePatch(addPatch).single()))

        val delPatch = createTwoFilesPatch("a/f.txt", "b/f.txt", "one\ntwo\n", "one\n")
        assertEquals(
            "===================================================================\n" +
                "--- a/f.txt\n+++ b/f.txt\n@@ -1,2 +1,1 @@\n one\n-two\n",
            delPatch,
        )
        assertEquals("one\n", applyPatch("one\ntwo\n", parsePatch(delPatch).single()))

        val crlfPatch = createTwoFilesPatch("a/f.txt", "b/f.txt", "one\r\ntwo\r\n", "one\r\nthree\r\n")
        assertEquals(
            "===================================================================\n" +
                "--- a/f.txt\n+++ b/f.txt\n@@ -1,2 +1,2 @@\n one\r\n-two\r\n+three\r\n",
            crlfPatch,
        )
        val parsedCrlf = parsePatch(crlfPatch).single()
        assertEquals("one\r\nthree\r\n", applyPatch("one\r\ntwo\r\n", parsedCrlf))
        assertNull(applyPatch("one\ntwo\n", parsedCrlf))

        val sameNamePatch = createTwoFilesPatch("f.txt", "f.txt", "a\n", "b\n")
        assertTrue(sameNamePatch.startsWith("Index: f.txt\n===="))
        assertEquals("b\n", applyPatch("a\n", parsePatch(sameNamePatch).single()))
    }
}
