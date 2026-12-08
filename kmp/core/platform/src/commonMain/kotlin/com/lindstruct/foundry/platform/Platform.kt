package com.lindstruct.foundry.platform

import com.lindstruct.foundry.model.FileChange
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.UiPreferences
import com.lindstruct.foundry.model.obj
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

@Serializable
data class OpenedFiles(
    val name: String,
    val files: List<Source>,
    val destination: String? = null,
    val archive: List<Int>? = null,
)

@Serializable
data class RecoveryEnvelope(
    val revision: Long = 0,
    val payload: String = "",
)

class RecoveryConflict :
    Exception(
        "A newer local copy exists. Your draft is retained. Export a recovery copy before reviewing the newer copy.",
    )

class DiskConflict(val latest: List<Source>) :
    Exception("Files changed on disk. Review the latest files before saving.")

data class ApiResponse(
    val status: Int,
    val body: String,
)

interface Platform {
    val online: Boolean get() = true
    val isForeground: Boolean get() = true
    val isWeb: Boolean
    val monitorsFolders: Boolean get() = false
    val revealsFolders: Boolean get() = false
    val opensExternalFiles: Boolean get() = false
    val defaultApiBase: String get() = ""
    val testStateEnabled: Boolean get() = false

    fun folderIdentity(destination: String): String = destination
    fun destinationChanges(destination: String): Flow<Unit> = emptyFlow()
    suspend fun revealFolder(destination: String) {
        error("Opening folders is unavailable on this platform.")
    }

    suspend fun openExternalFile(destination: String, relativePath: String) {
        error("Opening files in an external editor is unavailable on this platform.")
    }

    fun newId(): String
    suspend fun openFiles(folder: Boolean = false): OpenedFiles?
    suspend fun readDestination(destination: String): List<Source>
    suspend fun saveFiles(destination: String, expected: List<Source>, changes: List<FileChange>)
    suspend fun chooseDestination(): String?
    suspend fun download(name: String, bytes: ByteArray, mediaType: String = "application/octet-stream")
    suspend fun readClipboard(): String
    suspend fun writeClipboard(text: String)
    suspend fun loadRecovery(): RecoveryEnvelope
    suspend fun saveRecovery(expectedRevision: Long, payload: String): RecoveryEnvelope
    suspend fun loadPreferences(): UiPreferences = UiPreferences()
    suspend fun savePreferences(preferences: UiPreferences) {}
    suspend fun request(
        base: String,
        path: String,
        method: String = "GET",
        body: String? = null,
        bearer: String? = null,
    ): ApiResponse

    fun cancelSignIn() {}
    suspend fun signIn(base: String): String?
    suspend fun loadSession(base: String): String? = null
    suspend fun saveSession(base: String, token: String?) {}
    suspend fun takeLaunchInput(): JsonObject = obj()
    fun currentLocation(): String? = null
    fun navigateLocation(path: String, replace: Boolean = false) {}
    fun bindLocationChanges(handler: (String) -> Unit) {}
    fun bindKeyTips(handler: () -> Unit, key: (String, Boolean, Boolean) -> Boolean) {}
    fun bindListKeys(handler: (String, Boolean, Boolean, Boolean, Boolean) -> Boolean) {}
    fun bindPaste(handler: (String) -> Unit) {}
    fun gridClipboard(active: Boolean) {}
    fun openUrl(url: String)
    fun publishTestState(state: String) {}
}

expect fun createPlatform(): Platform
