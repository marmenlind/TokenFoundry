package com.lindstruct.foundry.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

@Serializable
data class RepositoryPin(
    val repository: String,
    val root: String = "",
    val revision: String = "",
    val branch: String? = null,
    val pullRequest: String? = null,
    val files: List<Source> = emptyList(),
) {
    fun withoutBranch(): RepositoryPin = copy(branch = null, pullRequest = null)
}

@Serializable
data class GitHubSessionInfo(
    val state: String = "signed-out",
    val login: String = "",
    val repositories: List<String> = emptyList(),
    val appInstallUrl: String? = null,
)

@Serializable
data class CloudDeviceGrant(
    val id: String,
    val name: String = "Device",
    val acknowledged: Boolean = false,
    val baseline: String = "",
)

@Serializable
data class CloudDocument(
    val id: String,
    val name: String = "",
    val role: String = "library",
    val expires: Long = 0L,
    val acknowledged: Boolean = false,
    val baseline: String = "",
    val connections: List<CloudDeviceGrant> = emptyList(),
)

@Serializable
data class CloudIncomingEntry(
    val id: String = "",
    val document: String,
    val replica: String? = null,
    val proposal: JsonObject = JsonObject(emptyMap()),
)

@Serializable
data class CloudDraftSnapshot(
    val revision: String = "",
    val files: List<Source> = emptyList(),
)

@Serializable
data class CloudWorkspace(
    val id: String,
    val name: String = "",
    val updated: Long = 0L,
    val draft: CloudDraftSnapshot = CloudDraftSnapshot(),
    val baseline: CloudDraftSnapshot = CloudDraftSnapshot(),
    val repository: RepositoryPin? = null,
    val documents: List<CloudDocument> = emptyList(),
    val incoming: List<CloudIncomingEntry> = emptyList(),
)

@Serializable
data class ConflictSourceInfo(
    val file: String = "",
    val parts: List<String> = emptyList(),
)

@Serializable
data class ConflictItem(
    val id: String = "",
    val path: String = "",
    val file: String = "",
    val parts: List<String> = emptyList(),
    val kind: String = "",
    val before: JsonElement? = null,
    val draft: JsonElement? = null,
    val repository: JsonElement? = null,
    val local: JsonElement? = null,
    val remote: JsonElement? = null,
    val source: ConflictSourceInfo? = null,
)

@Serializable
data class SourceRenameQuestion(
    val id: String,
    val from: String,
    val separate: Boolean = false,
    val candidates: List<String> = emptyList(),
)

@Serializable
data class ConflictRequest(
    val operation: String,
    val args: JsonObject,
    val revision: String,
    val conflicts: List<ConflictItem>,
    val repository: JsonObject? = null,
    val cloud: JsonObject? = null,
    val destination: String? = null,
    val active: Boolean = true,
    val renames: List<SourceRenameQuestion> = emptyList(),
    val folderReview: Boolean = false,
)

@Serializable
data class IncomingReviewState(
    val document: String,
    val replica: String? = null,
    val draftRevision: String = "",
    val localRevision: String = "",
    val proposal: JsonElement = JsonNull,
    val conflicts: List<ConflictItem> = emptyList(),
    val current: JsonObject? = null,
) {
    val formKey: String
        get() = "incoming:$document:${replica ?: "null"}:$draftRevision:$proposal"
}

@Serializable
data class PairingInfo(
    val pair: String,
    val secret: String,
    val document: String,
    val name: String,
    val role: String = "library",
    val seed: Boolean = false,
)

fun parsePairingUrl(text: String): PairingInfo {
    val fragment = text.substringAfter('#', text).removePrefix("#")
    val values = fragment.split('&').mapNotNull { item ->
        val parts = item.split('=', limit = 2)
        if (parts.size == 2) parts[0] to decodeUrlPart(parts[1]) else null
    }.toMap()
    val pair = values["pair"].orEmpty()
    val secret = values["secret"].orEmpty()
    val document = values["document"].orEmpty()
    val name = values["name"].orEmpty()
    require(pair.isNotEmpty() && secret.isNotEmpty() && document.isNotEmpty() && name.isNotEmpty()) {
        "Paste the complete pairing URL from the Figma plugin."
    }
    return PairingInfo(
        pair = pair,
        secret = secret,
        document = document,
        name = name,
        role = values["role"]?.takeIf { it.isNotBlank() } ?: "library",
        seed = values["seed"] == "1",
    )
}

private fun decodeUrlPart(value: String): String {
    val bytes = mutableListOf<Byte>()
    var index = 0
    while (index < value.length) {
        if (value[index] == '%' && index + 2 < value.length) {
            bytes += value.substring(index + 1, index + 3).toInt(16).toByte()
            index += 3
        } else {
            bytes += (if (value[index] == '+') ' ' else value[index]).toString().encodeToByteArray().toList()
            index++
        }
    }
    return bytes.toByteArray().decodeToString()
}
