package com.lindstruct.foundry.feature.changes

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj

@Composable
fun ImportChangesDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val formKey = "importChanges"
    val fields = session.repo.form(formKey)
    val format = fields["format"] ?: "json"
    val text = fields["text"].orEmpty()

    Modal(
        title = "Import token changes",
        close = onDismiss,
        confirmLabel = "Review changes",
        enabled = !session.repo.busy,
        onConfirm = {
            session.reviews.prepare(
                operation = "proposal",
                args = obj("text" to text.j(), "format" to format.j()),
            )
        },
    ) {
        ActionButton(
            label = "Choose JSON or patch file",
            icon = "file_open",
            outlined = true,
            action = { session.openFiles(proposal = true) },
        )
        SelectField(
            label = "Format",
            value = format,
            options = listOf("json" to "JSON changes", "patch" to "Patch"),
            change = { session.repo.setField(formKey, "format", it) },
        )
        Field(
            label = "Changes",
            value = text,
            change = { session.repo.setField(formKey, "text", it) },
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 160.dp, max = 420.dp)
                .testTag("form-text"),
            singleLine = false,
        )
    }
}

@Composable
fun DiscardChangesDialog(session: FoundrySession, onDismiss: () -> Unit) {
    Modal(
        title = "Discard source changes?",
        close = onDismiss,
        confirmLabel = "Discard changes",
        enabled = !session.repo.busy,
        onConfirm = { session.reviews.discard() },
    ) {
        Text("Discard all source changes since the last save? You can undo this action while the project remains open.")
    }
}

@Composable
fun DiscardProposalDialog(session: FoundrySession, onDismiss: () -> Unit) {
    Modal(
        title = "Discard pending proposal?",
        close = onDismiss,
        confirmLabel = "Discard proposal",
        enabled = !session.repo.busy,
        onConfirm = {
            session.reviews.discardLaunchProposal()
            onDismiss()
        },
    ) {
        Text("Remove the pending proposal? Your workspace sources stay as they are.")
    }
}

@Composable
fun RemoveSavedInputDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val inputKey = session.repo.form("removeSavedInput")["key"].orEmpty()
    Modal(
        title = "Remove unfinished input?",
        close = onDismiss,
        confirmLabel = "Remove input",
        enabled = !session.repo.busy,
        onConfirm = {
            if (inputKey.isNotEmpty()) {
                session.removeForm(inputKey)
            }
            onDismiss()
        },
    ) {
        Text("Remove this unfinished input? Applied token and source changes stay in the project.")
    }
}

@Composable
fun RemoveIncomingDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val inputKey = session.repo.form("removeIncoming")["key"].orEmpty()
    Modal(
        title = "Remove saved input?",
        close = onDismiss,
        confirmLabel = "Remove input",
        enabled = !session.repo.busy,
        onConfirm = {
            if (inputKey.isNotEmpty()) {
                session.sync.removeIncomingInput(inputKey)
            }
            onDismiss()
        },
    ) {
        Text("Remove this earlier Figma conflict input? The current source and incoming changes stay available.")
    }
}
