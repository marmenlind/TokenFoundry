package com.lindstruct.foundry.model

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull

val wireJson = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
}

val prettyJson = Json(wireJson) {
    prettyPrint = true
}

fun obj(vararg pairs: Pair<String, JsonElement?>): JsonObject =
    JsonObject(pairs.filter { it.second != null }.associate { it.first to it.second!! })

fun String.j(): JsonPrimitive = JsonPrimitive(this)

fun Boolean.j(): JsonPrimitive = JsonPrimitive(this)

fun Int.j(): JsonPrimitive = JsonPrimitive(this)

fun List<String>.j(): JsonArray = JsonArray(map { it.j() })

fun JsonElement.text(): String = (this as? JsonPrimitive)?.contentOrNull ?: toString()

fun JsonObject.string(key: String, default: String = ""): String =
    (this[key] as? JsonPrimitive)?.contentOrNull ?: default

fun JsonObject.bool(key: String, default: Boolean = false): Boolean =
    (this[key] as? JsonPrimitive)?.booleanOrNull ?: default

fun JsonObject.int(key: String, default: Int = 0): Int =
    (this[key] as? JsonPrimitive)?.intOrNull ?: default

fun JsonObject.long(key: String, default: Long = 0L): Long =
    (this[key] as? JsonPrimitive)?.longOrNull ?: default

fun JsonObject.double(key: String): Double? =
    (this[key] as? JsonPrimitive)?.doubleOrNull

fun urlEncode(value: String): String =
    value.encodeToByteArray().joinToString("") { byte ->
        val code = byte.toInt() and 255
        if (code in 65..90 || code in 97..122 || code in 48..57 || code.toChar() in "-._~") {
            code.toChar().toString()
        } else {
            "%" + code.toString(16).padStart(2, '0')
        }
    }
