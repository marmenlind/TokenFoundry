@file:OptIn(kotlin.ExperimentalUnsignedTypes::class)

package com.lindstruct.foundry.engine.runtime

import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.wireJson
import kotlinx.serialization.builtins.ListSerializer

private val SHA256_H = intArrayOf(
    0x6a09e667,
    0xbb67ae85.toInt(),
    0x3c6ef372,
    0xa54ff53a.toInt(),
    0x510e527f,
    0x9b05688c.toInt(),
    0x1f83d9ab,
    0x5be0cd19,
)

private val SHA256_K = intArrayOf(
    0x428a2f98, 0x71374491, 0xb5c0fbcf.toInt(), 0xe9b5dba5.toInt(),
    0x3956c25b, 0x59f111f1, 0x923f82a4.toInt(), 0xab1c5ed5.toInt(),
    0xd807aa98.toInt(), 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe.toInt(), 0x9bdc06a7.toInt(), 0xc19bf174.toInt(),
    0xe49b69c1.toInt(), 0xefbe4786.toInt(), 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152.toInt(), 0xa831c66d.toInt(), 0xb00327c8.toInt(), 0xbf597fc7.toInt(),
    0xc6e00bf3.toInt(), 0xd5a79147.toInt(), 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e.toInt(), 0x92722c85.toInt(),
    0xa2bfe8a1.toInt(), 0xa81a664b.toInt(), 0xc24b8b70.toInt(), 0xc76c51a3.toInt(),
    0xd192e819.toInt(), 0xd6990624.toInt(), 0xf40e3585.toInt(), 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
    0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814.toInt(), 0x8cc70208.toInt(),
    0x90befffa.toInt(), 0xa4506ceb.toInt(), 0xbef9a3f7.toInt(), 0xc67178f2.toInt(),
)

private val HEX_DIGITS = "0123456789abcdef"

private val CRC32_TABLE = UIntArray(256) { index ->
    var crc = index.toUInt()
    repeat(8) {
        crc = if ((crc and 1u) != 0u) (crc shr 1) xor 0xedb88320u else crc shr 1
    }
    crc
}

private fun rotr(value: Int, bits: Int): Int = (value ushr bits) or (value shl (32 - bits))

/** Computes the FIPS 180-4 SHA-256 digest of [bytes]. */
fun sha256(bytes: ByteArray): ByteArray {
    val bitLength = bytes.size.toLong() * 8L
    val paddedSize = ((bytes.size + 9 + 63) / 64) * 64
    val padded = ByteArray(paddedSize)
    bytes.copyInto(padded)
    padded[bytes.size] = 0x80.toByte()
    for (shift in 0 until 8) {
        padded[paddedSize - 1 - shift] = ((bitLength ushr (shift * 8)) and 0xffL).toByte()
    }

    val h = SHA256_H.copyOf()
    val w = IntArray(64)
    var blockOffset = 0
    while (blockOffset < paddedSize) {
        for (t in 0 until 16) {
            val base = blockOffset + t * 4
            w[t] = ((padded[base].toInt() and 0xff) shl 24) or
                ((padded[base + 1].toInt() and 0xff) shl 16) or
                ((padded[base + 2].toInt() and 0xff) shl 8) or
                (padded[base + 3].toInt() and 0xff)
        }
        for (t in 16 until 64) {
            val s0 = rotr(w[t - 15], 7) xor rotr(w[t - 15], 18) xor (w[t - 15] ushr 3)
            val s1 = rotr(w[t - 2], 17) xor rotr(w[t - 2], 19) xor (w[t - 2] ushr 10)
            w[t] = w[t - 16] + s0 + w[t - 7] + s1
        }

        var a = h[0]
        var b = h[1]
        var c = h[2]
        var d = h[3]
        var e = h[4]
        var f = h[5]
        var g = h[6]
        var hVal = h[7]

        for (t in 0 until 64) {
            val s1 = rotr(e, 6) xor rotr(e, 11) xor rotr(e, 25)
            val ch = (e and f) xor (e.inv() and g)
            val temp1 = hVal + s1 + ch + SHA256_K[t] + w[t]
            val s0 = rotr(a, 2) xor rotr(a, 13) xor rotr(a, 22)
            val maj = (a and b) xor (a and c) xor (b and c)
            val temp2 = s0 + maj

            hVal = g
            g = f
            f = e
            e = d + temp1
            d = c
            c = b
            b = a
            a = temp1 + temp2
        }

        h[0] += a
        h[1] += b
        h[2] += c
        h[3] += d
        h[4] += e
        h[5] += f
        h[6] += g
        h[7] += hVal
        blockOffset += 64
    }

    val digest = ByteArray(32)
    for (i in 0 until 8) {
        val word = h[i]
        digest[i * 4] = ((word ushr 24) and 0xff).toByte()
        digest[i * 4 + 1] = ((word ushr 16) and 0xff).toByte()
        digest[i * 4 + 2] = ((word ushr 8) and 0xff).toByte()
        digest[i * 4 + 3] = (word and 0xff).toByte()
    }
    return digest
}

/** Computes the lowercase hex-encoded SHA-256 digest of [bytes]. */
fun sha256Hex(bytes: ByteArray): String {
    val digest = sha256(bytes)
    val chars = CharArray(digest.size * 2)
    for (i in digest.indices) {
        val value = digest[i].toInt() and 0xff
        chars[i * 2] = HEX_DIGITS[value ushr 4]
        chars[i * 2 + 1] = HEX_DIGITS[value and 0x0f]
    }
    return chars.concatToString()
}

/** Computes the lowercase hex-encoded SHA-256 digest of UTF-8 encoded [text]. */
fun sha256Hex(text: String): String = sha256Hex(text.encodeToByteArray())

/** Computes the canonical SHA-256 revision digest of [files] sorted by path. */
fun sourceDigest(files: List<Source>): String {
    val seen = HashSet<String>(files.size)
    for (file in files) {
        require(seen.add(file.path)) {
            "Source file paths must be unique before computing a revision."
        }
    }
    val sorted = files.sortedWith { left, right -> left.path.compareTo(right.path) }
    val json = wireJson.encodeToString(ListSerializer(Source.serializer()), sorted)
    return sha256Hex(json)
}

/** Computes the IEEE 802.3 CRC-32 checksum of [bytes]. */
fun crc32(bytes: ByteArray): UInt {
    var crc = 0xffffffffu
    for (byte in bytes) {
        val tableIndex = ((crc xor (byte.toUInt() and 0xffu)) and 0xffu).toInt()
        crc = (crc shr 8) xor CRC32_TABLE[tableIndex]
    }
    return crc xor 0xffffffffu
}
