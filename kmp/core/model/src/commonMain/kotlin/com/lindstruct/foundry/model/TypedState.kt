package com.lindstruct.foundry.model

import kotlinx.serialization.Serializable

enum class WorkspaceRoute(
    val routeKey: String,
    val label: String,
    val icon: String,
    val keyTip: String,
) {
    Tokens("Tokens", "Tokens", "token", "T"),
    Variants("Variants", "Variants", "tune", "V"),
    Workspace("Workspace", "Project", "desktop_cloud", "W"),
    Changes("Changes", "Changes", "compare_arrows", "4"),
    Figma("Figma", "Figma", "figma", "5"),
}

@Serializable
enum class AddSourceAction {
    Merge,
    Skip,
    Rename,
}

sealed interface DialogState {
    data object OpenProject : DialogState
    data object RecentFolders : DialogState
    data object NewProject : DialogState
    data object RenameProject : DialogState
    data object NewToken : DialogState
    data object NewGroup : DialogState
    data class EditToken(val path: String) : DialogState
    data class EditSource(val file: String, val largeFileConfirmed: Boolean = false) : DialogState
    data object AddSources : DialogState
    data object ImportChanges : DialogState
    data object Metadata : DialogState
    data class BulkEdit(val kind: String) : DialogState
    data class MoveSelection(val operation: String) : DialogState
    data object DeleteSelection : DialogState
    data object PasteTokens : DialogState
    data object ReferencePicker : DialogState
    data object NewSource : DialogState
    data object SourcePath : DialogState
    data object DeleteSource : DialogState
    data object NewResolver : DialogState
    data object ResolverEntry : DialogState
    data object ResolverOrder : DialogState
    data object SetPath : DialogState
    data object CompareContexts : DialogState
    data object GitHubOpen : DialogState
    data object PairFigma : DialogState
    data object FigmaInvite : DialogState
    data object CombineCopies : DialogState
    data object WorkspaceIssues : DialogState
    data object Shortcuts : DialogState
    data object TokenContextMenu : DialogState
    data object DisconnectFolder : DialogState
    data object DiscardChanges : DialogState
    data object DiscardProposal : DialogState
    data object DeleteCloud : DialogState
    data object ForgetCopy : DialogState
    data object ForgetCopies : DialogState
    data object CloudAction : DialogState
    data object RemoveSavedInput : DialogState
    data object RemoveIncoming : DialogState
}
