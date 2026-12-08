@file:OptIn(kotlin.js.ExperimentalWasmJsInterop::class)

package com.lindstruct.foundry.platform

import com.lindstruct.foundry.model.FileChange
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.UiPreferences
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import com.lindstruct.foundry.model.wireJson
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

@JsFun("(request, done, failed) => globalThis.FoundryPlatform.call(request).then(done, e => failed(String(e)))")
private external fun platformInvoke(request: String, done: (String) -> Unit, failed: (String) -> Unit)

@JsFun("() => navigator.onLine")
private external fun isOnline(): Boolean

@JsFun("() => typeof document === 'undefined' || !document.hidden")
private external fun isDocumentVisible(): Boolean

@JsFun("() => crypto.randomUUID()")
private external fun randomId(): String

@JsFun("url => window.open(url, '_blank', 'noopener')")
private external fun openWebUrl(url: String)

@JsFun("() => new URLSearchParams(location.search).has('test')")
private external fun hasTestQuery(): Boolean

@JsFun("state => { globalThis.FoundryPlatform.state = JSON.parse(state); }")
private external fun publishState(state: String)

@JsFun("() => globalThis.FoundryPlatform.currentLocation()")
private external fun currentWebLocation(): String

@JsFun("(path, replace) => globalThis.FoundryPlatform.navigateLocation(path, replace)")
private external fun navigateWebLocation(path: String, replace: Boolean)

@JsFun("handler => globalThis.FoundryPlatform.bindLocationChanges(handler)")
private external fun bindWebLocationChanges(handler: (String) -> Unit)

@JsFun("(handler, key) => globalThis.FoundryPlatform.bindKeyTips(handler, key)")
private external fun bindWebKeyTips(handler: () -> Unit, key: (String, Boolean, Boolean) -> Boolean)

@JsFun("handler => globalThis.FoundryPlatform.bindListKeys(handler)")
private external fun bindWebListKeys(handler: (String, Boolean, Boolean, Boolean, Boolean) -> Boolean)

@JsFun("handler => globalThis.FoundryPlatform.bindPaste(handler)")
private external fun bindWebPaste(handler: (String) -> Unit)

@JsFun("active => globalThis.FoundryPlatform.gridClipboard(active)")
private external fun webGridClipboard(active: Boolean)

@JsFun("() => globalThis.FoundryPlatform.cancelSignIn()")
private external fun cancelWebSignIn()

@JsFun("() => globalThis.localStorage.getItem('token-foundry-kmp-prefs') || ''")
private external fun loadWebPrefs(): String

@JsFun("payload => { try { globalThis.localStorage.setItem('token-foundry-kmp-prefs', payload); } catch (_) {} }")
private external fun saveWebPrefs(payload: String)

actual fun createPlatform(): Platform = WebPlatform()

class WebPlatform : Platform {
    override val online: Boolean get() = isOnline()
    override val isForeground: Boolean get() = isDocumentVisible()
    override val isWeb: Boolean = true
    override val testStateEnabled: Boolean = hasTestQuery()

    override fun newId(): String = randomId()

    private suspend fun call(operation: String, args: JsonObject = obj()): JsonElement {
        val result = suspendCoroutine { continuation ->
            platformInvoke(
                obj("operation" to operation.j(), "args" to args).toString(),
                { continuation.resume(it) },
                { continuation.resumeWithException(Exception(it)) },
            )
        }
        val envelope = wireJson.parseToJsonElement(result).jsonObject
        if (envelope["ok"]?.jsonPrimitive?.boolean != true) {
            if (envelope["latest"] != null) {
                throw DiskConflict(wireJson.decodeFromJsonElement(envelope.getValue("latest")))
            }
            if (envelope.string("message") == "RECOVERY_CONFLICT") throw RecoveryConflict()
            throw Exception(envelope.string("message"))
        }
        return envelope["value"] ?: JsonNull
    }

    override suspend fun openFiles(folder: Boolean): OpenedFiles? =
        call("open", obj("folder" to folder.j())).let {
            if (it == JsonNull) null else wireJson.decodeFromJsonElement(it)
        }

    override suspend fun readDestination(destination: String): List<Source> =
        wireJson.decodeFromJsonElement(call("readDestination", obj("destination" to destination.j())))

    override suspend fun chooseDestination(): String? =
        call("chooseDestination").let { if (it == JsonNull) null else it.text() }

    override suspend fun saveFiles(destination: String, expected: List<Source>, changes: List<FileChange>) {
        call(
            "saveFiles",
            obj(
                "destination" to destination.j(),
                "expected" to wireJson.encodeToJsonElement(
                    kotlinx.serialization.builtins.ListSerializer(Source.serializer()),
                    expected,
                ),
                "changes" to wireJson.encodeToJsonElement(
                    kotlinx.serialization.builtins.ListSerializer(FileChange.serializer()),
                    changes,
                ),
            ),
        )
    }

    override suspend fun download(name: String, bytes: ByteArray, mediaType: String) {
        call(
            "download",
            obj(
                "name" to name.j(),
                "bytes" to JsonArray(bytes.map { JsonPrimitive(it.toInt() and 255) }),
                "mediaType" to mediaType.j(),
            ),
        )
    }

    override suspend fun readClipboard(): String = call("readClipboard").text()

    override suspend fun writeClipboard(text: String) {
        call("writeClipboard", obj("text" to text.j()))
    }

    override suspend fun loadRecovery(): RecoveryEnvelope =
        wireJson.decodeFromJsonElement(call("loadRecovery"))

    override suspend fun saveRecovery(expectedRevision: Long, payload: String): RecoveryEnvelope =
        wireJson.decodeFromJsonElement(
            call(
                "saveRecovery",
                obj("expectedRevision" to JsonPrimitive(expectedRevision), "payload" to payload.j()),
            ),
        )

    override suspend fun loadPreferences(): UiPreferences {
        val raw = loadWebPrefs()
        if (raw.isEmpty()) return UiPreferences()
        return runCatching { wireJson.decodeFromString<UiPreferences>(raw) }.getOrDefault(UiPreferences())
    }

    override suspend fun savePreferences(preferences: UiPreferences) {
        saveWebPrefs(wireJson.encodeToString(preferences))
    }

    override suspend fun request(
        base: String,
        path: String,
        method: String,
        body: String?,
        bearer: String?,
    ): ApiResponse {
        val value = call(
            "request",
            obj(
                "base" to base.j(),
                "path" to path.j(),
                "method" to method.j(),
                "body" to body?.j(),
                "bearer" to bearer?.j(),
            ),
        ).jsonObject
        return ApiResponse(value.getValue("status").jsonPrimitive.int, value.string("body"))
    }

    override fun cancelSignIn() = cancelWebSignIn()

    override suspend fun signIn(base: String): String? {
        call("signIn", obj("base" to base.j()))
        return null
    }

    override suspend fun takeLaunchInput(): JsonObject = call("launchInput").jsonObject

    override fun currentLocation(): String = currentWebLocation()

    override fun navigateLocation(path: String, replace: Boolean) = navigateWebLocation(path, replace)

    override fun bindLocationChanges(handler: (String) -> Unit) = bindWebLocationChanges(handler)

    override fun bindKeyTips(handler: () -> Unit, key: (String, Boolean, Boolean) -> Boolean) =
        bindWebKeyTips(handler, key)

    override fun bindListKeys(handler: (String, Boolean, Boolean, Boolean, Boolean) -> Boolean) =
        bindWebListKeys(handler)

    override fun bindPaste(handler: (String) -> Unit) = bindWebPaste(handler)

    override fun gridClipboard(active: Boolean) = webGridClipboard(active)

    override fun openUrl(url: String) = openWebUrl(url)

    override fun publishTestState(state: String) = publishState(state)
}
