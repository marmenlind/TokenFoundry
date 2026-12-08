package com.lindstruct.foundry.model

import kotlinx.serialization.Serializable

enum class WorkspaceRoute(
    val routeKey: String,
    val pathSegment: String,
    val label: String,
    val icon: String,
    val keyTip: String,
) {
    Tokens("Tokens", "tokens", "Tokens", "token", "T"),
    Variants("Variants", "variants", "Variants", "tune", "V"),
    Workspace("Workspace", "project", "Project", "desktop_cloud", "W"),
    Changes("Changes", "changes", "Changes", "compare_arrows", "4"),
    Figma("Figma", "figma", "Figma", "figma", "5"),
}

fun workspaceRouteFromPathSegment(segment: String): WorkspaceRoute? =
    WorkspaceRoute.entries.find {
        it.pathSegment.equals(segment, ignoreCase = true) ||
            it.routeKey.equals(segment, ignoreCase = true)
    }

sealed interface AppLocation {
    data object Projects : AppLocation
    data class Project(val projectId: String, val route: WorkspaceRoute = WorkspaceRoute.Tokens) : AppLocation
}

fun formatAppPath(location: AppLocation): String = when (location) {
    AppLocation.Projects -> "/"
    is AppLocation.Project -> "/projects/${location.projectId}/${location.route.pathSegment}"
}

fun parseAppPath(pathname: String): AppLocation? {
    val clean = pathname.substringBefore('?').substringBefore('#').trim('/')
    if (clean.isEmpty() || clean == "index.html") return AppLocation.Projects
    val parts = clean.split('/').filter { it.isNotEmpty() }
    if (parts.firstOrNull() != "projects" || parts.size < 2 || parts.size > 3) return null
    val projectId = parts[1]
    if (projectId.isEmpty()) return null
    val route = if (parts.size == 2) {
        WorkspaceRoute.Tokens
    } else {
        workspaceRouteFromPathSegment(parts[2]) ?: WorkspaceRoute.Tokens
    }
    return AppLocation.Project(projectId, route)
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
    data object Settings : DialogState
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
