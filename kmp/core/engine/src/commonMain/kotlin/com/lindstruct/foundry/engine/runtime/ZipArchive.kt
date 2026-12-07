package com.lindstruct.foundry.engine.runtime

/** Pure-Kotlin ZIP archive reader and writer supporting STORED (0) and DEFLATE (8). */
object ZipArchive {
    private const val LOCAL_FILE_HEADER_SIG = 0x04034b50u
    private const val CENTRAL_DIR_HEADER_SIG = 0x02014b50u
    private const val EOCD_SIG = 0x06054b50u
    private const val METHOD_STORED = 0
    private const val METHOD_DEFLATE = 8
    private const val FLAG_ENCRYPTED = 0x0001
    private const val FLAG_DATA_DESCRIPTOR = 0x0008
    private const val FLAG_UTF8 = 0x0800
    private const val VERSION_NEEDED = 20
    private const val DOS_TIME = 0
    private const val DOS_DATE = 0x0021
    private const val MAX_HUFFMAN_BITS = 15

    private val CODE_LENGTH_ORDER = intArrayOf(
        16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
    )

    private val LENGTH_BASE = intArrayOf(
        3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
        35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
    )

    private val LENGTH_EXTRA = intArrayOf(
        0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
        3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
    )

    private val DIST_BASE = intArrayOf(
        1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
        257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
    )

    private val DIST_EXTRA = intArrayOf(
        0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
        7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
    )

    private val FIXED_LIT_TREE = buildHuffmanTree(
        IntArray(288) { symbol ->
            when {
                symbol <= 143 -> 8
                symbol <= 255 -> 9
                symbol <= 279 -> 7
                else -> 8
            }
        },
    )

    private val FIXED_DIST_TREE = buildHuffmanTree(IntArray(32) { 5 })

    /** Writes [entries] into a deterministic STORED ZIP archive with UTF-8 filenames. */
    fun zip(entries: Map<String, ByteArray>): ByteArray {
        require(entries.size <= 0xffff) { "Too many ZIP entries: ${entries.size}." }
        val sorted = entries.entries.sortedBy { it.key }
        val records = ArrayList<ZipWriteRecord>(sorted.size)
        val out = ByteWriter()

        for ((name, data) in sorted) {
            val nameBytes = name.encodeToByteArray()
            require(nameBytes.size <= 0xffff) { "ZIP entry name exceeds 65535 bytes: $name" }
            val crc = crc32(data)
            val localOffset = out.size
            out.writeU32LE(LOCAL_FILE_HEADER_SIG)
            out.writeU16LE(VERSION_NEEDED)
            out.writeU16LE(FLAG_UTF8)
            out.writeU16LE(METHOD_STORED)
            out.writeU16LE(DOS_TIME)
            out.writeU16LE(DOS_DATE)
            out.writeU32LE(crc)
            out.writeU32LE(data.size.toUInt())
            out.writeU32LE(data.size.toUInt())
            out.writeU16LE(nameBytes.size)
            out.writeU16LE(0)
            out.writeBytes(nameBytes)
            out.writeBytes(data)
            records.add(ZipWriteRecord(nameBytes, crc, data.size, localOffset))
        }

        val centralDirOffset = out.size
        for (record in records) {
            out.writeU32LE(CENTRAL_DIR_HEADER_SIG)
            out.writeU16LE(VERSION_NEEDED)
            out.writeU16LE(VERSION_NEEDED)
            out.writeU16LE(FLAG_UTF8)
            out.writeU16LE(METHOD_STORED)
            out.writeU16LE(DOS_TIME)
            out.writeU16LE(DOS_DATE)
            out.writeU32LE(record.crc)
            out.writeU32LE(record.size.toUInt())
            out.writeU32LE(record.size.toUInt())
            out.writeU16LE(record.nameBytes.size)
            out.writeU16LE(0)
            out.writeU16LE(0)
            out.writeU16LE(0)
            out.writeU16LE(0)
            out.writeU32LE(0u)
            out.writeU32LE(record.localOffset.toUInt())
            out.writeBytes(record.nameBytes)
        }
        val centralDirSize = out.size - centralDirOffset

        out.writeU32LE(EOCD_SIG)
        out.writeU16LE(0)
        out.writeU16LE(0)
        out.writeU16LE(records.size)
        out.writeU16LE(records.size)
        out.writeU32LE(centralDirSize.toUInt())
        out.writeU32LE(centralDirOffset.toUInt())
        out.writeU16LE(0)

        return out.toByteArray()
    }

    /** Reads a ZIP archive, supporting STORED (0) and DEFLATE (8) entries. */
    fun unzip(bytes: ByteArray): Map<String, ByteArray> {
        val eocdOffset = findEocdOffset(bytes)
        val diskNumber = bytes.u16LE(eocdOffset + 4)
        val cdDisk = bytes.u16LE(eocdOffset + 6)
        val diskEntries = bytes.u16LE(eocdOffset + 8)
        val totalEntries = bytes.u16LE(eocdOffset + 10)
        val cdSize = bytes.u32LE(eocdOffset + 12)
        val cdOffset = bytes.u32LE(eocdOffset + 16)

        require(diskNumber == 0 && cdDisk == 0 && diskEntries == totalEntries) {
            "Multi-disk ZIP archives are not supported."
        }
        require(totalEntries != 0xffff && cdSize != 0xffffffffu && cdOffset != 0xffffffffu) {
            "ZIP64 archives are not supported."
        }
        val cdStart = cdOffset.toLong()
        val cdEnd = cdStart + cdSize.toLong()
        require(cdStart >= 0L && cdEnd <= eocdOffset.toLong()) {
            "Corrupt ZIP central directory bounds."
        }

        val entries = LinkedHashMap<String, ByteArray>(totalEntries)
        var cursor = cdStart.toInt()
        val cdLimit = cdEnd.toInt()
        repeat(totalEntries) {
            require(cursor + 46 <= cdLimit) { "Truncated ZIP central directory header." }
            require(bytes.u32LE(cursor) == CENTRAL_DIR_HEADER_SIG) {
                "Invalid ZIP central directory signature."
            }
            val gpbf = bytes.u16LE(cursor + 8)
            val method = bytes.u16LE(cursor + 10)
            val crc = bytes.u32LE(cursor + 16)
            val compSize = bytes.u32LE(cursor + 20)
            val uncompSize = bytes.u32LE(cursor + 24)
            val nameLen = bytes.u16LE(cursor + 28)
            val extraLen = bytes.u16LE(cursor + 30)
            val commentLen = bytes.u16LE(cursor + 32)
            val localOffset = bytes.u32LE(cursor + 42)

            require((gpbf and FLAG_ENCRYPTED) == 0) { "Encrypted ZIP entries are not supported." }
            require(compSize != 0xffffffffu && uncompSize != 0xffffffffu && localOffset != 0xffffffffu) {
                "ZIP64 entries are not supported."
            }

            val nameStart = cursor + 46
            val nextCursor = nameStart + nameLen + extraLen + commentLen
            require(nextCursor <= cdLimit) { "Truncated ZIP central directory entry." }
            val name = bytes.decodeToString(
                startIndex = nameStart,
                endIndex = nameStart + nameLen,
                throwOnInvalidSequence = (gpbf and FLAG_UTF8) != 0,
            )

            val lfhOffset = localOffset.toInt()
            require(localOffset.toLong() <= cdStart - 30L) { "Truncated ZIP local file header." }
            require(bytes.u32LE(lfhOffset) == LOCAL_FILE_HEADER_SIG) {
                "Invalid ZIP local file header signature for $name."
            }
            val lfhMethod = bytes.u16LE(lfhOffset + 8)
            if ((gpbf and FLAG_DATA_DESCRIPTOR) == 0) {
                require(lfhMethod == method) { "Mismatched ZIP compression method for $name." }
            }
            val lfhNameLen = bytes.u16LE(lfhOffset + 26)
            val lfhExtraLen = bytes.u16LE(lfhOffset + 28)
            val dataStart = lfhOffset.toLong() + 30L + lfhNameLen.toLong() + lfhExtraLen.toLong()
            val dataEnd = dataStart + compSize.toLong()
            require(dataStart >= 0L && dataEnd <= cdStart) {
                "Corrupt ZIP entry bounds for $name."
            }

            val plain = decompressEntry(bytes, dataStart.toInt(), compSize.toInt(), uncompSize.toInt(), method, name)
            require(crc32(plain) == crc) { "ZIP CRC-32 mismatch for $name." }

            if (!(name.endsWith("/") && uncompSize == 0u)) {
                entries[name] = plain
            }
            cursor = nextCursor
        }
        return entries
    }

    private fun findEocdOffset(bytes: ByteArray): Int {
        require(bytes.size >= 22) { "Invalid ZIP archive: file too small." }
        val minOffset = maxOf(0, bytes.size - 22 - 0xffff)
        var offset = bytes.size - 22
        while (offset >= minOffset) {
            if (bytes.u32LE(offset) == EOCD_SIG) {
                val commentLen = bytes.u16LE(offset + 20)
                if (offset + 22 + commentLen == bytes.size) {
                    return offset
                }
            }
            offset--
        }
        throw IllegalArgumentException("Invalid ZIP archive: end of central directory not found.")
    }

    private fun decompressEntry(
        bytes: ByteArray,
        offset: Int,
        compressedSize: Int,
        uncompressedSize: Int,
        method: Int,
        name: String,
    ): ByteArray = when (method) {
        METHOD_STORED -> {
            require(compressedSize == uncompressedSize) {
                "Mismatched STORED sizes for ZIP entry $name."
            }
            bytes.copyOfRange(offset, offset + compressedSize)
        }
        METHOD_DEFLATE -> {
            val inflated = inflate(bytes, offset, compressedSize, uncompressedSize)
            require(inflated.size == uncompressedSize) {
                "DEFLATE output size mismatch for ZIP entry $name."
            }
            inflated
        }
        else -> throw IllegalArgumentException("Unsupported ZIP compression method $method for $name.")
    }

    private fun inflate(input: ByteArray, start: Int, length: Int, expectedSize: Int): ByteArray {
        val reader = BitReader(input, start, start + length)
        var out = ByteArray(minOf(maxOf(expectedSize, 64), 1024 * 1024))
        var outSize = 0

        fun ensureCapacity(required: Int) {
            if (required <= out.size) return
            var nextSize = out.size
            while (nextSize < required) {
                nextSize = maxOf(nextSize * 2, required)
            }
            out = out.copyOf(nextSize)
        }

        fun emitByte(value: Int) {
            ensureCapacity(outSize + 1)
            out[outSize++] = value.toByte()
        }

        var isFinal = false
        while (!isFinal) {
            isFinal = reader.readBits(1) == 1
            when (val blockType = reader.readBits(2)) {
                0 -> {
                    reader.alignToByte()
                    val len = reader.readAlignedU16LE()
                    val nlen = reader.readAlignedU16LE()
                    require((len xor 0xffff) == nlen) { "Invalid stored block length in DEFLATE stream." }
                    ensureCapacity(outSize + len)
                    reader.copyAlignedBytes(out, outSize, len)
                    outSize += len
                }
                1, 2 -> {
                    val litTree: HuffmanTree
                    val distTree: HuffmanTree
                    if (blockType == 1) {
                        litTree = FIXED_LIT_TREE
                        distTree = FIXED_DIST_TREE
                    } else {
                        val hlit = reader.readBits(5) + 257
                        val hdist = reader.readBits(5) + 1
                        val hclen = reader.readBits(4) + 4
                        require(hlit <= 286 && hdist <= 32) { "Invalid DEFLATE dynamic Huffman header." }
                        val clLengths = IntArray(19)
                        for (i in 0 until hclen) {
                            clLengths[CODE_LENGTH_ORDER[i]] = reader.readBits(3)
                        }
                        val clTree = buildHuffmanTree(clLengths)
                        val total = hlit + hdist
                        val lengths = IntArray(total)
                        var idx = 0
                        while (idx < total) {
                            val symbol = clTree.decode(reader)
                            when {
                                symbol < 16 -> lengths[idx++] = symbol
                                symbol == 16 -> {
                                    require(idx > 0) { "Invalid DEFLATE code length repeat." }
                                    val repeat = 3 + reader.readBits(2)
                                    require(idx + repeat <= total) { "DEFLATE code length overflow." }
                                    val prev = lengths[idx - 1]
                                    repeat(repeat) { lengths[idx++] = prev }
                                }
                                symbol == 17 -> {
                                    val repeat = 3 + reader.readBits(3)
                                    require(idx + repeat <= total) { "DEFLATE code length overflow." }
                                    idx += repeat
                                }
                                symbol == 18 -> {
                                    val repeat = 11 + reader.readBits(7)
                                    require(idx + repeat <= total) { "DEFLATE code length overflow." }
                                    idx += repeat
                                }
                                else -> throw IllegalArgumentException("Invalid DEFLATE code length symbol: $symbol")
                            }
                        }
                        litTree = buildHuffmanTree(lengths.copyOfRange(0, hlit))
                        distTree = buildHuffmanTree(lengths.copyOfRange(hlit, total))
                    }

                    while (true) {
                        val symbol = litTree.decode(reader)
                        if (symbol < 256) {
                            emitByte(symbol)
                        } else if (symbol == 256) {
                            break
                        } else {
                            require(symbol <= 285) { "Invalid DEFLATE length symbol: $symbol" }
                            val lenIndex = symbol - 257
                            val matchLen = LENGTH_BASE[lenIndex] + reader.readBits(LENGTH_EXTRA[lenIndex])
                            val distSym = distTree.decode(reader)
                            require(distSym < 30) { "Invalid DEFLATE distance symbol: $distSym" }
                            val distance = DIST_BASE[distSym] + reader.readBits(DIST_EXTRA[distSym])
                            require(distance in 1..outSize) {
                                "DEFLATE back-reference distance $distance exceeds output size $outSize."
                            }
                            ensureCapacity(outSize + matchLen)
                            for (k in 0 until matchLen) {
                                out[outSize] = out[outSize - distance]
                                outSize++
                            }
                        }
                    }
                }
                else -> throw IllegalArgumentException("Reserved DEFLATE block type: $blockType")
            }
        }
        return out.copyOf(outSize)
    }

    private fun buildHuffmanTree(lengths: IntArray): HuffmanTree {
        val counts = IntArray(MAX_HUFFMAN_BITS + 1)
        for (len in lengths) {
            require(len in 0..MAX_HUFFMAN_BITS) { "Invalid Huffman code length: $len" }
            if (len > 0) counts[len]++
        }
        var left = 1
        for (len in 1..MAX_HUFFMAN_BITS) {
            left = (left shl 1) - counts[len]
            require(left >= 0) { "Oversubscribed Huffman tree in DEFLATE stream." }
        }
        val offsets = IntArray(MAX_HUFFMAN_BITS + 1)
        var total = 0
        for (len in 1..MAX_HUFFMAN_BITS) {
            offsets[len] = total
            total += counts[len]
        }
        val symbols = IntArray(total)
        for (sym in lengths.indices) {
            val len = lengths[sym]
            if (len > 0) {
                symbols[offsets[len]++] = sym
            }
        }
        return HuffmanTree(counts, symbols)
    }

    private class HuffmanTree(
        private val counts: IntArray,
        private val symbols: IntArray,
    ) {
        fun decode(reader: BitReader): Int {
            var code = 0
            var first = 0
            var index = 0
            for (len in 1..MAX_HUFFMAN_BITS) {
                code = code or reader.readBits(1)
                val count = counts[len]
                if (code - count < first) {
                    return symbols[index + (code - first)]
                }
                index += count
                first = (first + count) shl 1
                code = code shl 1
            }
            throw IllegalArgumentException("Invalid Huffman code in DEFLATE stream.")
        }
    }

    private class BitReader(
        private val bytes: ByteArray,
        private var pos: Int,
        private val end: Int,
    ) {
        private var bitBuf = 0L
        private var bitCount = 0

        fun readBits(count: Int): Int {
            if (count == 0) return 0
            while (bitCount < count) {
                require(pos < end) { "Truncated DEFLATE stream." }
                bitBuf = bitBuf or ((bytes[pos++].toLong() and 0xffL) shl bitCount)
                bitCount += 8
            }
            val mask = (1L shl count) - 1L
            val result = (bitBuf and mask).toInt()
            bitBuf = bitBuf ushr count
            bitCount -= count
            return result
        }

        fun alignToByte() {
            pos -= bitCount / 8
            bitBuf = 0L
            bitCount = 0
        }

        fun readAlignedU16LE(): Int {
            require(pos + 2 <= end) { "Truncated stored block header in DEFLATE stream." }
            val value = (bytes[pos].toInt() and 0xff) or ((bytes[pos + 1].toInt() and 0xff) shl 8)
            pos += 2
            return value
        }

        fun copyAlignedBytes(dest: ByteArray, destOffset: Int, count: Int) {
            require(pos + count <= end) { "Truncated stored block data in DEFLATE stream." }
            bytes.copyInto(dest, destOffset, pos, pos + count)
            pos += count
        }
    }

    private class ZipWriteRecord(
        val nameBytes: ByteArray,
        val crc: UInt,
        val size: Int,
        val localOffset: Int,
    )

    private class ByteWriter {
        private var buf = ByteArray(256)
        var size = 0
            private set

        private fun ensure(extra: Int) {
            val required = size + extra
            if (required <= buf.size) return
            var next = buf.size
            while (next < required) {
                next = maxOf(next * 2, required)
            }
            buf = buf.copyOf(next)
        }

        fun writeU16LE(value: Int) {
            ensure(2)
            buf[size++] = (value and 0xff).toByte()
            buf[size++] = ((value ushr 8) and 0xff).toByte()
        }

        fun writeU32LE(value: UInt) {
            val raw = value.toInt()
            ensure(4)
            buf[size++] = (raw and 0xff).toByte()
            buf[size++] = ((raw ushr 8) and 0xff).toByte()
            buf[size++] = ((raw ushr 16) and 0xff).toByte()
            buf[size++] = ((raw ushr 24) and 0xff).toByte()
        }

        fun writeBytes(data: ByteArray) {
            ensure(data.size)
            data.copyInto(buf, size)
            size += data.size
        }

        fun toByteArray(): ByteArray = buf.copyOf(size)
    }

    private fun ByteArray.u16LE(offset: Int): Int =
        (this[offset].toInt() and 0xff) or ((this[offset + 1].toInt() and 0xff) shl 8)

    private fun ByteArray.u32LE(offset: Int): UInt =
        ((this[offset].toUInt() and 0xffu)) or
            ((this[offset + 1].toUInt() and 0xffu) shl 8) or
            ((this[offset + 2].toUInt() and 0xffu) shl 16) or
            ((this[offset + 3].toUInt() and 0xffu) shl 24)
}
