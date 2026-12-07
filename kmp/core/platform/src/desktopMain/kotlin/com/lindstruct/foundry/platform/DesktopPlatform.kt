package com.lindstruct.foundry.platform

import com.lindstruct.foundry.model.FileChange
import com.lindstruct.foundry.model.Source
import com.lindstruct.foundry.model.UiPreferences
import com.lindstruct.foundry.model.wireJson
import com.sun.net.httpserver.HttpServer
import java.awt.Desktop
import java.awt.Dialog
import java.awt.Toolkit
import java.awt.Window
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.StringSelection
import java.io.File
import java.net.InetSocketAddress
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.channels.FileChannel
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.AclEntry
import java.nio.file.attribute.AclEntryPermission
import java.nio.file.attribute.AclEntryType
import java.nio.file.attribute.AclFileAttributeView
import java.nio.file.attribute.BasicFileAttributes
import java.nio.file.attribute.PosixFilePermissions
import java.time.Duration
import java.util.UUID
import javax.swing.JFileChooser
import javax.swing.JOptionPane
import javax.swing.filechooser.FileNameExtensionFilter
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.swing.Swing
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.encodeToString

actual fun createPlatform(): Platform = DesktopPlatform()

class DesktopPlatform(
    private val dataDirectory: Path = Path.of(
        System.getProperty("foundry.dataDir")
            ?: ((System.getenv("APPDATA") ?: System.getProperty("user.home")) + "/TokenFoundry/KMP"),
    ),
    private val browser: (String) -> Unit = { Desktop.getDesktop().browse(URI.create(it)) },
) : Platform {
    override val isWeb = false
    override val monitorsFolders = true
    override val revealsFolders: Boolean
        get() = Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.OPEN)
    override val opensExternalFiles: Boolean
        get() = revealsFolders
    override val defaultApiBase: String
        get() = System.getProperty("foundry.apiBase")
            ?: System.getenv("FOUNDRY_API_BASE")
            ?: "https://foundry.lindstruct.com"

    @Volatile
    var windowOwner: Window? = null

    override fun folderIdentity(destination: String): String =
        folder(destination).toString().let {
            if (System.getProperty("os.name").startsWith("Windows")) it.lowercase() else it
        }

    override fun destinationChanges(destination: String) = desktopFolderChanges(folder(destination))

    override suspend fun revealFolder(destination: String) {
        withContext(Dispatchers.IO) {
            val root = folder(destination)
            require(Files.isDirectory(root)) { "The project folder is unavailable: $root" }
            check(revealsFolders) { "Opening folders is unavailable. Copy the folder path instead." }
            Desktop.getDesktop().open(root.toFile())
        }
    }

    override suspend fun openExternalFile(destination: String, relativePath: String) {
        withContext(Dispatchers.IO) {
            val root = folder(destination)
            val file = safePath(root, relativePath)
            require(Files.isRegularFile(file)) { "The file does not exist on disk yet: $file" }
            check(opensExternalFiles) { "Opening files externally is unavailable on this platform." }
            Desktop.getDesktop().open(file.toFile())
        }
    }

    private val client = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(15))
        .followRedirects(HttpClient.Redirect.NEVER)
        .build()

    override fun newId(): String = UUID.randomUUID().toString()

    private fun folder(id: String): Path = Path.of(id).toAbsolutePath().normalize()

    private fun safePath(root: Path, relative: String): Path {
        val valid = relative.isNotEmpty() &&
            !relative.contains('\\') &&
            !relative.contains(':') &&
            relative.split('/').none { it.isBlank() || it == "." || it == ".." }
        require(valid) { "Invalid source path: $relative" }
        val path = root.resolve(relative).normalize()
        require(path.startsWith(root) && path != root) { "Source path is outside the chosen folder." }
        var ancestor: Path? = path
        while (ancestor != null && ancestor.startsWith(root)) {
            require(!Files.isSymbolicLink(ancestor)) { "Choose a source folder without symbolic links." }
            ancestor = ancestor.parent
        }
        return path
    }

    private fun dialogOwner(): Window? {
        var owner = windowOwner
        while (true) {
            val modal = owner?.ownedWindows?.lastOrNull { it.isShowing && it is Dialog && it.isModal }
            if (modal == null) return owner
            owner = modal
        }
    }

    /** Let Compose dispose its modal before Swing enters a blocking modal event loop. */
    private suspend fun awaitEditorDialogDismissal() {
        withTimeout(5_000) {
            while (withContext(Dispatchers.Swing) {
                    windowOwner?.ownedWindows?.any { it.isShowing && it is Dialog && it.isModal } == true
                }
            ) {
                delay(16)
            }
        }
    }

    override suspend fun openFiles(folder: Boolean): OpenedFiles? = withContext(Dispatchers.IO) {
        awaitEditorDialogDismissal()
        val chooser = withContext(Dispatchers.Swing) {
            JFileChooser().apply {
                dialogTitle = if (folder) "Open token folder" else "Open project or token files"
                fileSelectionMode = if (folder) JFileChooser.DIRECTORIES_ONLY else JFileChooser.FILES_ONLY
                isMultiSelectionEnabled = !folder
                if (!folder) {
                    fileFilter = FileNameExtensionFilter(
                        "Token sources, projects and changes",
                        "json",
                        "tokens",
                        "zip",
                        "patch",
                    )
                }
            }
        }
        val selected = withContext(Dispatchers.Swing) {
            chooser.showOpenDialog(windowOwner) == JFileChooser.APPROVE_OPTION
        }
        if (!selected) return@withContext null
        if (folder) {
            val root = chooser.selectedFile.toPath().toAbsolutePath().normalize()
            OpenedFiles(root.fileName.toString(), readDestination(root.toString()), root.toString())
        } else {
            val files = chooser.selectedFiles.toList().ifEmpty { listOf(chooser.selectedFile) }
            if (files.size == 1 && files.first().extension.equals("zip", true)) {
                val file = files.first()
                require(file.length() <= 32 * 1024 * 1024) { "This archive is too large." }
                OpenedFiles(
                    file.nameWithoutExtension,
                    emptyList(),
                    archive = file.readBytes().map { it.toInt() and 255 },
                )
            } else {
                require(files.sumOf { it.length() } <= 8 * 1024 * 1024) { "This project exceeds 8 MiB." }
                OpenedFiles(
                    files.first().parentFile.name,
                    files.map { Source(it.name, Files.readString(it.toPath())) },
                )
            }
        }
    }

    override suspend fun chooseDestination(): String? = withContext(Dispatchers.Swing) {
        val chooser = JFileChooser().apply {
            dialogTitle = "Choose save folder"
            fileSelectionMode = JFileChooser.DIRECTORIES_ONLY
        }
        if (chooser.showSaveDialog(dialogOwner()) == JFileChooser.APPROVE_OPTION) {
            chooser.selectedFile.absolutePath
        } else {
            null
        }
    }

    override suspend fun readDestination(destination: String): List<Source> = withContext(Dispatchers.IO) {
        val root = folder(destination)
        val result = mutableListOf<Source>()
        var size = 0L
        Files.walkFileTree(
            root,
            object : SimpleFileVisitor<Path>() {
                override fun preVisitDirectory(dir: Path, attrs: BasicFileAttributes): FileVisitResult =
                    if (dir != root && dir.fileName.toString() in ignoredProjectDirectories) {
                        FileVisitResult.SKIP_SUBTREE
                    } else {
                        FileVisitResult.CONTINUE
                    }

                override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
                    val name = file.toString()
                    if (!attrs.isRegularFile || !(name.endsWith(".json", true) || name.endsWith(".tokens", true))) {
                        return FileVisitResult.CONTINUE
                    }
                    size += attrs.size()
                    require(size <= 8 * 1024 * 1024 && result.size < 200) {
                        "The source folder exceeds 200 JSON files or 8 MiB. Choose a smaller project folder."
                    }
                    result += Source(root.relativize(file).toString().replace('\\', '/'), Files.readString(file))
                    return FileVisitResult.CONTINUE
                }
            },
        )
        result.sortedBy { it.path }
    }

    override suspend fun saveFiles(destination: String, expected: List<Source>, changes: List<FileChange>) {
        withContext(Dispatchers.IO) {
            val root = folder(destination)
            val observed = expected.associate { it.path to it.text }
            val paths = (expected.map { it.path } + changes.map { it.path }).distinct()
            val latest = paths.mapNotNull { relative ->
                val path = safePath(root, relative)
                if (Files.exists(path)) Source(relative, Files.readString(path)) else null
            }
            val current = latest.associate { it.path to it.text }
            if (paths.any { current[it] != observed[it] }) throw DiskConflict(latest)
            // Check every preimage before the first write. Each file replacement is atomic.
            for (change in changes) {
                val path = safePath(root, change.path)
                if (change.after == null) {
                    Files.deleteIfExists(path)
                } else {
                    Files.createDirectories(path.parent)
                    val temporary = Files.createTempFile(path.parent, ".foundry-", ".tmp")
                    try {
                        Files.writeString(temporary, change.after)
                        try {
                            Files.move(
                                temporary,
                                path,
                                StandardCopyOption.REPLACE_EXISTING,
                                StandardCopyOption.ATOMIC_MOVE,
                            )
                        } catch (_: AtomicMoveNotSupportedException) {
                            Files.move(temporary, path, StandardCopyOption.REPLACE_EXISTING)
                        }
                    } finally {
                        Files.deleteIfExists(temporary)
                    }
                }
            }
        }
    }

    override suspend fun download(name: String, bytes: ByteArray, mediaType: String) {
        withContext(Dispatchers.IO) {
            val chooser = withContext(Dispatchers.Swing) {
                JFileChooser().apply {
                    selectedFile = File(name)
                    dialogTitle = "Save $name"
                }
            }
            val approved = withContext(Dispatchers.Swing) {
                chooser.showSaveDialog(dialogOwner()) == JFileChooser.APPROVE_OPTION
            }
            if (approved) {
                val path = chooser.selectedFile.toPath()
                val overwrite = !Files.exists(path) || withContext(Dispatchers.Swing) {
                    JOptionPane.showConfirmDialog(
                        dialogOwner(),
                        "Replace ${path.fileName}?",
                        "Replace file",
                        JOptionPane.YES_NO_OPTION,
                    ) == JOptionPane.YES_OPTION
                }
                if (overwrite) Files.write(path, bytes)
            }
        }
    }

    override suspend fun readClipboard(): String = withContext(Dispatchers.Swing) {
        (Toolkit.getDefaultToolkit().systemClipboard.getData(DataFlavor.stringFlavor) as? String).orEmpty()
    }

    override suspend fun writeClipboard(text: String) {
        withContext(Dispatchers.Swing) {
            Toolkit.getDefaultToolkit().systemClipboard.setContents(StringSelection(text), null)
        }
    }

    private fun readRecovery(): RecoveryEnvelope {
        val file = dataDirectory.resolve("recovery.json")
        return if (!Files.exists(file)) RecoveryEnvelope() else wireJson.decodeFromString(Files.readString(file))
    }

    override suspend fun loadRecovery(): RecoveryEnvelope = withContext(Dispatchers.IO) { readRecovery() }

    override suspend fun saveRecovery(expectedRevision: Long, payload: String): RecoveryEnvelope =
        withContext(Dispatchers.IO) {
            Files.createDirectories(dataDirectory)
            FileChannel.open(
                dataDirectory.resolve("recovery.lock"),
                StandardOpenOption.CREATE,
                StandardOpenOption.WRITE,
            ).use { channel ->
                channel.lock().use {
                    val current = readRecovery()
                    if (current.revision != expectedRevision) throw RecoveryConflict()
                    val next = RecoveryEnvelope(current.revision + 1, payload)
                    val temporary = Files.createTempFile(dataDirectory, "recovery-", ".tmp")
                    try {
                        Files.writeString(temporary, wireJson.encodeToString(next))
                        Files.move(
                            temporary,
                            dataDirectory.resolve("recovery.json"),
                            StandardCopyOption.ATOMIC_MOVE,
                            StandardCopyOption.REPLACE_EXISTING,
                        )
                    } finally {
                        Files.deleteIfExists(temporary)
                    }
                    next
                }
            }
        }

    override suspend fun loadPreferences(): UiPreferences = withContext(Dispatchers.IO) {
        val file = dataDirectory.resolve("preferences.json")
        if (!Files.exists(file)) {
            UiPreferences()
        } else {
            runCatching { wireJson.decodeFromString<UiPreferences>(Files.readString(file)) }
                .getOrDefault(UiPreferences())
        }
    }

    override suspend fun savePreferences(preferences: UiPreferences) {
        withContext(Dispatchers.IO) {
            Files.createDirectories(dataDirectory)
            val file = dataDirectory.resolve("preferences.json")
            val temporary = Files.createTempFile(dataDirectory, "prefs-", ".tmp")
            try {
                Files.writeString(temporary, wireJson.encodeToString(preferences))
                Files.move(
                    temporary,
                    file,
                    StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING,
                )
            } finally {
                Files.deleteIfExists(temporary)
            }
        }
    }

    override suspend fun request(
        base: String,
        path: String,
        method: String,
        body: String?,
        bearer: String?,
    ): ApiResponse = withContext(Dispatchers.IO) {
        val builder = HttpRequest.newBuilder(URI.create(base.trimEnd('/') + path))
            .timeout(Duration.ofSeconds(30))
            .header("Accept", "application/json")
        if (bearer != null) builder.header("Authorization", "Bearer $bearer")
        if (body != null) builder.header("Content-Type", "application/json")
        val publisher = body?.let(HttpRequest.BodyPublishers::ofString) ?: HttpRequest.BodyPublishers.noBody()
        val response = client.send(builder.method(method, publisher).build(), HttpResponse.BodyHandlers.ofString())
        ApiResponse(response.statusCode(), response.body())
    }

    override suspend fun loadSession(base: String): String? = withContext(Dispatchers.IO) {
        val file = dataDirectory.resolve("sessions.json")
        if (!Files.exists(file)) null else wireJson.decodeFromString<Map<String, String>>(Files.readString(file))[base]
    }

    override suspend fun saveSession(base: String, token: String?) {
        withContext(Dispatchers.IO) {
            Files.createDirectories(dataDirectory)
            val file = dataDirectory.resolve("sessions.json")
            val sessions = if (Files.exists(file)) {
                wireJson.decodeFromString<Map<String, String>>(Files.readString(file)).toMutableMap()
            } else {
                mutableMapOf()
            }
            if (token == null) sessions.remove(base) else sessions[base] = token
            val temporary = Files.createTempFile(dataDirectory, "sessions-", ".tmp")
            try {
                // Restrict credentials to the current OS user before writing the token.
                val acl = Files.getFileAttributeView(temporary, AclFileAttributeView::class.java)
                if (acl != null) {
                    acl.acl = listOf(
                        AclEntry.newBuilder()
                            .setType(AclEntryType.ALLOW)
                            .setPrincipal(Files.getOwner(temporary))
                            .setPermissions(AclEntryPermission.entries.toSet())
                            .build(),
                    )
                } else {
                    Files.setPosixFilePermissions(temporary, PosixFilePermissions.fromString("rw-------"))
                }
                Files.writeString(temporary, wireJson.encodeToString(sessions))
                Files.move(
                    temporary,
                    file,
                    StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING,
                )
            } finally {
                Files.deleteIfExists(temporary)
            }
        }
    }

    override suspend fun signIn(base: String): String? {
        val deferred = CompletableDeferred<String>()
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val callback = "/callback/" + newId()
        server.createContext(callback) { exchange ->
            if (exchange.requestMethod == "POST") {
                val token = exchange.requestBody.readNBytes(16385).toString(Charsets.UTF_8)
                if (token.length <= 16384 && token.count { it == '.' } == 4) deferred.complete(token)
                exchange.sendResponseHeaders(204, -1)
            } else {
                val html = (
                    "<!doctype html><meta charset=utf-8><title>TokenFoundry</title>" +
                        "<p>You can return to TokenFoundry.</p>" +
                        "<script>const token=new URLSearchParams(location.hash.slice(1)).get('token');" +
                        "history.replaceState(null,'',location.pathname);" +
                        "if(token)fetch(location.pathname,{method:'POST',body:token});</script>"
                    ).toByteArray()
                exchange.responseHeaders.set("Content-Type", "text/html; charset=utf-8")
                exchange.responseHeaders.set("Cache-Control", "no-store")
                exchange.sendResponseHeaders(200, html.size.toLong())
                exchange.responseBody.use { it.write(html) }
            }
            exchange.close()
        }
        server.start()
        try {
            val redirect = "http://127.0.0.1:${server.address.port}$callback"
            openUrl(
                base.trimEnd('/') +
                    "/git/sign-in?mode=native&redirect_uri=" +
                    URLEncoder.encode(redirect, Charsets.UTF_8),
            )
            return withTimeout(120_000) { deferred.await() }
        } finally {
            server.stop(0)
        }
    }

    override fun openUrl(url: String) = browser(url)
}
