package com.lindstruct.foundry.engine

import com.lindstruct.foundry.model.BulkOptionsResult
import com.lindstruct.foundry.model.ColorInfo
import com.lindstruct.foundry.model.DomainFailure
import com.lindstruct.foundry.model.MoveTargetGroup
import com.lindstruct.foundry.model.ReferenceChoicesResult
import com.lindstruct.foundry.model.Review
import com.lindstruct.foundry.model.ReviewImpactItem
import com.lindstruct.foundry.model.Snapshot
import com.lindstruct.foundry.model.SourceChoiceItem
import com.lindstruct.foundry.model.TokenDetails
import com.lindstruct.foundry.model.WorkspaceChanges
import com.lindstruct.foundry.model.WorkspaceView
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.wireJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

interface EngineRuntime : AutoCloseable {
    fun invoke(request: String): String
    suspend fun invokeAsync(request: String): String = invoke(request)
    override fun close() {}
}

fun createEngine(): EngineRuntime = com.lindstruct.foundry.engine.runtime.KotlinEngineRuntime()

class DomainEngine(private val runtime: EngineRuntime) : AutoCloseable {
    suspend fun callAsync(operation: String, snapshot: Snapshot): JsonElement {
        val payload = obj(
            "operation" to operation.j(),
            "snapshot" to wireJson.encodeToJsonElement(Snapshot.serializer(), snapshot),
        ).toString()
        val result = wireJson.parseToJsonElement(runtime.invokeAsync(payload)).jsonObject
        if (result["ok"]?.jsonPrimitive?.boolean != true) {
            throw DomainFailure(result.string("message"))
        }
        return result["value"] ?: JsonNull
    }

    fun call(
        operation: String,
        snapshot: Snapshot? = null,
        args: JsonObject = obj(),
        resolver: String? = null,
        contexts: Map<String, String> = emptyMap(),
        layer: String = "",
        revision: String? = null,
    ): JsonElement {
        val request = obj(
            "operation" to operation.j(),
            "snapshot" to snapshot?.let { wireJson.encodeToJsonElement(Snapshot.serializer(), it) },
            "revision" to revision?.j(),
            "args" to args,
            "resolver" to resolver?.j(),
            "contexts" to JsonObject(contexts.mapValues { it.value.j() }),
            "layer" to layer.takeIf { it.isNotEmpty() }?.j(),
        )
        val response = wireJson.parseToJsonElement(runtime.invoke(request.toString())).jsonObject
        if (response["ok"]?.jsonPrimitive?.boolean != true) {
            throw DomainFailure(
                message = response.string("message"),
                conflicts = response["conflicts"]?.jsonArray ?: JsonArray(emptyList()),
                renames = response["renames"]?.jsonArray ?: JsonArray(emptyList()),
            )
        }
        return response["value"] ?: JsonNull
    }

    fun inspect(
        snapshot: Snapshot,
        resolver: String? = null,
        contexts: Map<String, String> = emptyMap(),
        layer: String = "",
    ): WorkspaceView =
        wireJson.decodeFromJsonElement(
            call("inspect", snapshot, resolver = resolver, contexts = contexts, layer = layer),
        )

    fun inspectToken(
        snapshot: Snapshot,
        path: String,
        resolver: String? = null,
        contexts: Map<String, String> = emptyMap(),
        layer: String = "",
        revision: String? = null,
    ): TokenDetails? {
        val result = call(
            operation = "inspectToken",
            snapshot = if (revision == null) snapshot else null,
            args = obj("path" to path.j()),
            resolver = resolver,
            contexts = contexts,
            layer = layer,
            revision = revision,
        )
        return if (result == JsonNull) null else wireJson.decodeFromJsonElement(result)
    }

    fun workspaceChanges(snapshot: Snapshot, revision: String? = null): WorkspaceChanges =
        wireJson.decodeFromJsonElement(
            call(
                operation = "workspaceChanges",
                snapshot = if (revision == null) snapshot else null,
                revision = revision,
            ),
        )

    fun review(
        operation: String,
        snapshot: Snapshot,
        args: JsonObject = obj(),
        resolver: String? = null,
        contexts: Map<String, String> = emptyMap(),
        layer: String = "",
    ): Review =
        wireJson.decodeFromJsonElement(
            call(operation, snapshot, args, resolver, contexts, layer),
        )

    fun colorInfo(value: JsonObject): ColorInfo =
        wireJson.decodeFromJsonElement(call("colorInfo", args = obj("value" to value)))

    fun referenceChoices(
        snapshot: Snapshot,
        source: String,
        type: String,
        sourceField: List<String>,
        sources: List<String>,
        resolver: String? = null,
        contexts: Map<String, String> = emptyMap(),
        layer: String = "",
    ): ReferenceChoicesResult =
        wireJson.decodeFromJsonElement(
            call(
                operation = "referenceChoices",
                snapshot = snapshot,
                args = obj(
                    "source" to source.j(),
                    "type" to type.j(),
                    "sourceField" to sourceField.j(),
                    "sources" to sources.j(),
                ),
                resolver = resolver,
                contexts = contexts,
                layer = layer,
            ),
        )

    fun moveTargets(
        snapshot: Snapshot,
        layer: String,
        paths: List<String>,
        resolver: String? = null,
        contexts: Map<String, String> = emptyMap(),
    ): List<MoveTargetGroup> =
        wireJson.decodeFromJsonElement(
            call(
                operation = "moveTargets",
                snapshot = snapshot,
                args = obj("layer" to layer.j(), "paths" to paths.j()),
                resolver = resolver,
                contexts = contexts,
            ),
        )

    fun bulkOptions(
        snapshot: Snapshot,
        paths: List<String>,
        action: String,
        pointer: String,
        type: String,
        resolver: String? = null,
        contexts: Map<String, String> = emptyMap(),
        layer: String = "",
    ): BulkOptionsResult =
        wireJson.decodeFromJsonElement(
            call(
                operation = "bulkOptions",
                snapshot = snapshot,
                args = obj(
                    "paths" to paths.j(),
                    "action" to action.j(),
                    "pointer" to pointer.j(),
                    "type" to type.j(),
                ),
                resolver = resolver,
                contexts = contexts,
                layer = layer,
            ),
        )

    fun sourceChoices(snapshot: Snapshot, file: String): List<SourceChoiceItem> =
        wireJson.decodeFromJsonElement(call("sourceChoices", snapshot, obj("file" to file.j())))

    fun compare(
        snapshot: Snapshot,
        contextsToCompare: Map<String, String>,
        resolver: String? = null,
        contexts: Map<String, String> = emptyMap(),
    ): List<ReviewImpactItem> =
        wireJson.decodeFromJsonElement(
            call(
                operation = "compare",
                snapshot = snapshot,
                args = obj("contexts" to JsonObject(contextsToCompare.mapValues { it.value.j() })),
                resolver = resolver,
                contexts = contexts,
            ),
        )

    override fun close() = runtime.close()
}
