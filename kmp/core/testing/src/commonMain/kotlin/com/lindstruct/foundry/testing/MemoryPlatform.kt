package com.lindstruct.foundry.testing

import com.lindstruct.foundry.model.FileChange
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.UiPreferences
import com.lindstruct.foundry.model.wireJson
import com.lindstruct.foundry.platform.ApiResponse
import com.lindstruct.foundry.platform.OpenedFiles
import com.lindstruct.foundry.platform.Platform
import com.lindstruct.foundry.platform.RecoveryConflict
import com.lindstruct.foundry.platform.RecoveryEnvelope
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

open class MemoryPlatform : Platform {
    override val isWeb: Boolean = false
    override val defaultApiBase: String = "https://foundry.lindstruct.com"
    var recovery: RecoveryEnvelope = RecoveryEnvelope()
    var preferences: UiPreferences = UiPreferences()
    var storageFails: Boolean = false
    var delayWrite: Long = 0L
    var number: Int = 0
    val requests = mutableListOf<Triple<String, String, JsonObject?>>()
    var respond: (String, String, JsonObject?) -> ApiResponse = { _, _, _ ->
        ApiResponse(503, "{\"message\":\"Unavailable\"}")
    }
    var beforeResponse: suspend (String, String) -> Unit = { _, _ -> }

    override fun newId(): String = "project-${++number}"
    override suspend fun openFiles(folder: Boolean): OpenedFiles? = null
    override suspend fun readDestination(destination: String): List<Source> = emptyList()
    override suspend fun chooseDestination(): String? = null
    override suspend fun saveFiles(destination: String, expected: List<Source>, changes: List<FileChange>) {}
    override suspend fun download(name: String, bytes: ByteArray, mediaType: String) {}

    var clipboard: String = ""
    override suspend fun readClipboard(): String = clipboard
    override suspend fun writeClipboard(text: String) {
        clipboard = text
    }

    override suspend fun loadRecovery(): RecoveryEnvelope = recovery

    override suspend fun saveRecovery(expectedRevision: Long, payload: String): RecoveryEnvelope {
        delay(delayWrite)
        if (storageFails) error("Storage unavailable")
        if (expectedRevision != recovery.revision) throw RecoveryConflict()
        recovery = RecoveryEnvelope(recovery.revision + 1, payload)
        return recovery
    }

    override suspend fun loadPreferences(): UiPreferences = preferences

    override suspend fun savePreferences(preferences: UiPreferences) {
        this.preferences = preferences
    }

    override suspend fun request(
        base: String,
        path: String,
        method: String,
        body: String?,
        bearer: String?,
    ): ApiResponse {
        val data = body?.let { wireJson.parseToJsonElement(it).jsonObject }
        requests += Triple(path, method, data)
        beforeResponse(path, method)
        return respond(path, method, data)
    }

    var initialLocation: String? = null
    val history = mutableListOf<String>()
    var historyIndex: Int = -1
    private var locationHandler: ((String) -> Unit)? = null

    override fun currentLocation(): String? {
        if (history.isEmpty() && initialLocation != null) {
            history += initialLocation!!
            historyIndex = 0
        }
        return history.getOrNull(historyIndex) ?: initialLocation
    }

    override fun navigateLocation(path: String, replace: Boolean) {
        if (currentLocation() == null) return
        if (history.getOrNull(historyIndex) == path) return
        if (replace) {
            if (historyIndex in history.indices) {
                history[historyIndex] = path
            } else {
                history += path
                historyIndex = history.lastIndex
            }
        } else {
            while (history.size > historyIndex + 1) {
                history.removeAt(history.lastIndex)
            }
            history += path
            historyIndex = history.lastIndex
        }
    }

    override fun bindLocationChanges(handler: (String) -> Unit) {
        locationHandler = handler
    }

    fun back(): Boolean {
        if (historyIndex <= 0) return false
        historyIndex--
        locationHandler?.invoke(history[historyIndex])
        return true
    }

    fun forward(): Boolean {
        if (historyIndex < 0 || historyIndex >= history.lastIndex) return false
        historyIndex++
        locationHandler?.invoke(history[historyIndex])
        return true
    }

    override suspend fun signIn(base: String): String? = "native-session"
    override fun openUrl(url: String) {}
}
