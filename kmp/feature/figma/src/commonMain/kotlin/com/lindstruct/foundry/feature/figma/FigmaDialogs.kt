package com.lindstruct.foundry.feature.figma

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.lindstruct.foundry.designsystem.ActionButton
import com.lindstruct.foundry.designsystem.Choice
import com.lindstruct.foundry.designsystem.CodeText
import com.lindstruct.foundry.designsystem.Field
import com.lindstruct.foundry.designsystem.Modal
import com.lindstruct.foundry.designsystem.SelectField
import com.lindstruct.foundry.engine.FoundrySession
import com.lindstruct.foundry.engine.incomingFormKey
import com.lindstruct.foundry.model.j
import com.lindstruct.foundry.model.obj
import com.lindstruct.foundry.model.parsePairingUrl
import com.lindstruct.foundry.model.string
import com.lindstruct.foundry.model.text
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

@Composable
fun IncomingFigmaDialog(session: FoundrySession) {
    val incoming = session.sync.incomingReview ?: return
    val kind = incomingFormKey(incoming)
    val fields = session.repo.form(kind)
    val conflicts = (incoming["conflicts"] as? JsonArray) ?: JsonArray(emptyList())
    val docId = incoming.string("document")
    val docName = (session.repo.project?.cloud?.get("documents") as? JsonArray)
        ?.mapNotNull { it as? JsonObject }
        ?.firstOrNull { it.string("id") == docId }
        ?.string("name")
        ?.ifEmpty { docId }
        ?: docId
    val changeCount = ((incoming["proposal"] as? JsonObject)?.get("changes") as? JsonArray)?.size

    val allResolved = conflicts.all { item ->
        val conflict = item as? JsonObject ?: return@all false
        val path = conflict.string("path")
        val selected = fields["keep:$path"]
        selected != null && (
            selected !in listOf("Custom", "Alias") ||
                (fields["custom:$path"] ?: conflict["remote"]?.text().orEmpty()).isNotBlank()
            )
    }

    Modal(
        title = "Review Figma changes",
        close = session::dismissDialog,
        confirmLabel = "Apply choices",
        enabled = !session.repo.busy && allResolved,
        onConfirm = {
            session.repo.safe {
                val choices = buildIncomingChoices(session, incoming, conflicts, fields)
                session.sync.resolveIncoming(choices)
            }
        },
        wide = true,
    ) {
        val summaryParts = buildList {
            if (docName.isNotEmpty()) add("Document: $docName")
            if (changeCount != null) add("$changeCount proposed ${if (changeCount == 1) "change" else "changes"}")
            add("${conflicts.size} conflicting ${if (conflicts.size == 1) "definition" else "definitions"}")
        }
        Text(summaryParts.joinToString(" · "), fontWeight = FontWeight.Medium)
        if (conflicts.isEmpty()) {
            CodeText(incoming["proposal"]?.toString().orEmpty())
        }
        conflicts.forEach { item ->
            val conflict = item as? JsonObject ?: return@forEach
            val path = conflict.string("path")
            val selected = fields["keep:$path"].orEmpty()
            val resolutionOptions = listOf(
                "" to "Choose a value…",
                "Source" to "Use Foundry value",
                "Figma" to "Keep submitted Figma value",
                "Custom" to "Enter another value",
            ) + if (conflict["source"] == null) listOf("Alias" to "Reference another token") else emptyList()

            OutlinedCard(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    val heading = (conflict["source"] as? JsonObject)?.let {
                        "${it.string("file")} · ${it["parts"]}"
                    } ?: path
                    Text(heading, fontWeight = FontWeight.Medium)
                    Text("Before", style = MaterialTheme.typography.labelMedium)
                    CodeText(conflict["before"]?.text().orEmpty())
                    Text("Foundry", style = MaterialTheme.typography.labelMedium)
                    CodeText(conflict["remote"]?.text().orEmpty())
                    Text("Submitted Figma", style = MaterialTheme.typography.labelMedium)
                    CodeText(conflict["local"]?.text().orEmpty())
                    SelectField(
                        label = "Resolution",
                        value = selected,
                        options = resolutionOptions,
                        change = { choice ->
                            if (choice.isNotBlank()) session.repo.setField(kind, "keep:$path", choice)
                        },
                        modifier = Modifier.testTag("incoming-resolution-$path"),
                    )
                    EarlierIncomingInputs(
                        session = session,
                        incoming = incoming,
                        currentKind = kind,
                        path = path,
                    )
                    if (selected in listOf("Custom", "Alias")) {
                        val customValue = fields["custom:$path"] ?: conflict["remote"]?.text().orEmpty()
                        val fieldLabel = when {
                            selected == "Alias" -> "Target token path"
                            conflict["source"] != null -> "Definition (JSON)"
                            else -> "Value"
                        }
                        Field(
                            label = fieldLabel,
                            value = customValue,
                            change = { session.repo.setField(kind, "custom:$path", it) },
                            modifier = Modifier.fillMaxWidth().testTag("incoming-custom-$path"),
                            singleLine = false,
                            error = customValue.isBlank(),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun EarlierIncomingInputs(
    session: FoundrySession,
    incoming: JsonObject,
    currentKind: String,
    path: String,
) {
    session.repo.project?.incomingReviews?.filter { (key, earlier) ->
        key != currentKind &&
            earlier.string("document") == incoming.string("document") &&
            earlier["replica"] == incoming["replica"]
    }?.forEach { (key, _) ->
        session.repo.form(key)["custom:$path"]?.let { text ->
            Text("Earlier input", style = MaterialTheme.typography.labelLarge)
            CodeText(text)
            ActionButton(
                label = "Use earlier input",
                action = {
                    session.repo.setField(currentKind, "custom:$path", text)
                    session.repo.setField(currentKind, "keep:$path", "Custom")
                },
            )
        }
    }
}

private fun buildIncomingChoices(
    session: FoundrySession,
    incoming: JsonObject,
    conflicts: JsonArray,
    fields: Map<String, String>,
): JsonArray = JsonArray(
    conflicts.mapNotNull { item ->
        val conflict = item as? JsonObject ?: return@mapNotNull null
        val path = conflict.string("path")
        val selected = fields["keep:$path"]
        val resolved = when (selected) {
            "Source", "Draft" -> conflict["remote"] ?: JsonNull
            "Figma" -> conflict["local"] ?: JsonNull
            else -> {
                val customText = fields["custom:$path"] ?: conflict["remote"]?.text().orEmpty()
                require(customText.isNotBlank()) { "Enter a custom value for $path." }
                val row = ((incoming["current"] as? JsonObject)?.get("variables") as? JsonArray)
                    ?.mapNotNull { it as? JsonObject }
                    ?.firstOrNull { it.string("path") == path }
                session.engine.call(
                    "figmaConflictInput",
                    args = obj(
                        "text" to customText.j(),
                        "alias" to (selected == "Alias").j(),
                        "source" to (conflict["source"] != null).j(),
                        "row" to row,
                    ),
                )
            }
        }
        obj("path" to path.j(), "value" to resolved)
    },
)

@Composable
fun PairFigmaDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("pair")
    val pairing = fields["pairing"].orEmpty()
    val parsed = remember(pairing) { runCatching { parsePairingUrl(pairing) }.getOrNull() }
    var seedPayload by remember(parsed?.pair, parsed?.secret) { mutableStateOf<JsonObject?>(null) }
    var seedChecked by remember(parsed?.pair, parsed?.secret) { mutableStateOf(false) }

    LaunchedEffect(parsed?.pair, parsed?.secret, parsed?.seed) {
        if (parsed != null && parsed.seed) {
            seedChecked = false
            seedPayload = runCatching { session.sync.inspectPairingSeed(parsed.pair, parsed.secret) }.getOrNull()
            seedChecked = true
        } else {
            seedPayload = null
            seedChecked = false
        }
    }

    val hasProject = session.repo.project != null
    val hasSeed = seedPayload != null
    val selectedMode = fields["mode"]?.takeIf {
        (it == "create" && hasSeed) || (it == "existing" && hasProject)
    } ?: if (hasSeed) "create" else "existing"
    val defaultSeedName = seedPayload?.string("name").orEmpty().ifEmpty { parsed?.name.orEmpty() }
    val projectName = fields["projectName"] ?: defaultSeedName
    val seedFileCount = (seedPayload?.get("files") as? JsonArray)?.size ?: 0
    val canConfirm = !session.repo.busy &&
        parsed != null &&
        when {
            parsed.seed && selectedMode == "create" -> hasSeed && projectName.isNotBlank()
            else -> hasProject
        }

    Modal(
        title = "Pair Figma file",
        close = onDismiss,
        confirmLabel = if (parsed?.seed == true && selectedMode == "create" && hasSeed) {
            "Create project & pair"
        } else {
            "Pair file"
        },
        enabled = canConfirm,
        onConfirm = {
            session.repo.safe {
                val info = parsePairingUrl(pairing)
                if (info.seed && selectedMode == "create" && hasSeed) {
                    session.sync.createProjectFromFigmaPairing(
                        pair = info.pair,
                        secret = info.secret,
                        document = info.document,
                        name = info.name,
                        role = info.role,
                        projectName = projectName,
                    )
                } else {
                    session.sync.pairFigma(
                        pair = info.pair,
                        secret = info.secret,
                        document = info.document,
                        name = info.name,
                        role = info.role,
                    )
                }
            }
        },
    ) {
        Field(
            label = "Pairing URL from the Figma plugin",
            value = pairing,
            change = { session.repo.setField("pair", "pairing", it) },
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 120.dp, max = 320.dp)
                .testTag("form-pairing"),
            singleLine = false,
            linkHighlight = true,
        )
        if (parsed != null && parsed.seed && hasSeed) {
            if (hasProject) {
                SelectField(
                    label = "Destination",
                    value = selectedMode,
                    options = listOf(
                        "create" to "Create new Foundry project ($defaultSeedName)",
                        "existing" to "Pair with current project (" +
                            "${session.repo.project?.history?.current?.name.orEmpty()})",
                    ),
                    change = { session.repo.setField("pair", "mode", it) },
                )
            }
            if (selectedMode == "create") {
                Field(
                    label = "Project name",
                    value = projectName,
                    change = { session.repo.setField("pair", "projectName", it) },
                    modifier = Modifier.fillMaxWidth().testTag("form-pairing-project-name"),
                )
                val fileWord = if (seedFileCount == 1) "file" else "files"
                Text(
                    "Creates a new Foundry project from $seedFileCount token $fileWord " +
                        "and connects \"${parsed.name}\".",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        } else if (parsed != null && parsed.seed && !seedChecked) {
            Text(
                "Checking Figma snapshot attached to this pairing request…",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else if (!hasProject) {
            Text(
                if (parsed?.seed == true) {
                    "The attached Figma snapshot expired. Start pairing again from the plugin, " +
                        "or open an existing project first."
                } else {
                    "Open or create a Foundry project first, " +
                        "or pair from a Figma file that already has a local snapshot."
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            Text(
                "Open the existing plugin, connect a workspace, then paste its pairing request here.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
fun FigmaInviteDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("invite")
    val role = fields["role"] ?: "library"
    val inviteCode = session.sync.inviteCode
    Modal(
        title = "Connect Figma",
        close = onDismiss,
        confirmLabel = null,
    ) {
        Text("Connect this workspace in the existing Figma plugin.")
        Choice(
            label = "Role",
            selected = role,
            choices = listOf("library", "concept"),
            change = { session.repo.setField("invite", "role", it) },
        )
        Button(
            onClick = { session.sync.createFigmaInvite(role) },
            enabled = !session.repo.busy,
        ) {
            Text("Create one-time pairing code")
        }
        if (inviteCode.isNotEmpty()) {
            OutlinedTextField(
                value = inviteCode,
                onValueChange = {},
                readOnly = true,
                label = { Text("One-time pairing code") },
                modifier = Modifier.fillMaxWidth().testTag("invite-code"),
            )
            TextButton(onClick = { session.sync.copyInvite() }) {
                Text("Copy code")
            }
        }
    }
}

@Composable
fun CloudActionDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("cloudAction")
    val action = fields["action"].orEmpty().ifEmpty { "unlink" }
    val document = fields["document"].orEmpty()
    val name = fields["name"].orEmpty().ifEmpty { document }
    Modal(
        title = "Disconnect Figma file?",
        close = onDismiss,
        confirmLabel = "Disconnect",
        enabled = !session.repo.busy && document.isNotEmpty(),
        onConfirm = {
            session.sync.cloudAction(action, obj("document" to document.j()))
            onDismiss()
        },
    ) {
        Text("Disconnect $name? Source files stay in this project.")
    }
}

@Composable
fun DeleteCloudDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("deleteCloud")
    val id = fields["id"].orEmpty()
    val name = fields["name"].orEmpty().ifEmpty { id }
    Modal(
        title = "Delete cloud copy?",
        close = onDismiss,
        confirmLabel = "Delete",
        enabled = !session.repo.busy && id.isNotEmpty(),
        onConfirm = {
            session.sync.deleteCloud(id)
        },
    ) {
        Text(
            "Delete the cloud copy of $name? Local copies remain. " +
                "Linked Figma files lose sync access.",
        )
    }
}

@Composable
fun RemoveIncomingDialog(session: FoundrySession, onDismiss: () -> Unit) {
    val fields = session.repo.form("removeIncoming")
    val key = fields["key"].orEmpty()
    Modal(
        title = "Remove saved input?",
        close = onDismiss,
        confirmLabel = "Remove input",
        enabled = key.isNotEmpty(),
        onConfirm = {
            session.sync.removeIncomingInput(key)
            onDismiss()
        },
    ) {
        Text(
            "Remove this earlier Figma conflict input? " +
                "The current source and incoming changes stay available.",
        )
    }
}
