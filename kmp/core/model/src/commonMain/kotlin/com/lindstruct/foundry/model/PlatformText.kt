package com.lindstruct.foundry.model

/** User-facing storage terms follow the platform; persisted project data stays portable. */
class PlatformText(private val isWeb: Boolean) {
    val localCopy = if (isWeb) "browser copy" else "local draft"
    val localCopies = if (isWeb) "browser copies" else "local drafts"
    val localCopyTitle = localCopy.replaceFirstChar { it.uppercase() }
    val localOnly = "$localCopyTitle only"
    val exportVerb = if (isWeb) "Download" else "Save"
    val recoveryAction = "$exportVerb recovery copy"
    val projectArchiveAction = if (isWeb) "Download project" else "Save project archive"
    val copyExportAction = if (isWeb) "Download browser copy" else recoveryAction
    val sessionLocation = if (isWeb) "this browser's sign-in" else "this device's session"
}
