package com.lindstruct.foundry.platform

import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.StandardWatchEventKinds
import java.nio.file.WatchKey
import java.nio.file.attribute.BasicFileAttributes
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.isActive

internal val ignoredProjectDirectories = setOf(".git", "node_modules", "dist", "build", ".gradle", ".idea")

/** Events invalidate a snapshot; they never describe edits to apply to a project. */
fun desktopFolderChanges(root: Path): Flow<Unit> = flow {
    root.fileSystem.newWatchService().use { service ->
        val registered = mutableMapOf<Path, WatchKey>()
        fun registerTree() {
            Files.walkFileTree(
                root,
                object : SimpleFileVisitor<Path>() {
                    override fun preVisitDirectory(dir: Path, attrs: BasicFileAttributes): FileVisitResult {
                        if (dir != root && dir.fileName.toString() in ignoredProjectDirectories) {
                            return FileVisitResult.SKIP_SUBTREE
                        }
                        if (dir !in registered) {
                            check(registered.size < 4096) {
                                "This folder contains too many directories to monitor. Check for updates manually."
                            }
                            registered[dir] = dir.register(
                                service,
                                StandardWatchEventKinds.ENTRY_CREATE,
                                StandardWatchEventKinds.ENTRY_DELETE,
                                StandardWatchEventKinds.ENTRY_MODIFY,
                            )
                        }
                        return FileVisitResult.CONTINUE
                    }
                },
            )
        }
        registerTree()
        emit(Unit)
        var lastCheck = System.nanoTime()
        while (currentCoroutineContext().isActive) {
            val key = service.poll(250, TimeUnit.MILLISECONDS)
            currentCoroutineContext().ensureActive()
            var changed = false
            if (key != null) {
                val directory = registered.entries.find { it.value == key }?.key
                for (event in key.pollEvents()) {
                    if (event.kind() == StandardWatchEventKinds.OVERFLOW) {
                        changed = true
                        continue
                    }
                    val relative = event.context() as? Path ?: continue
                    if (relative.fileName.toString() in ignoredProjectDirectories) continue
                    val path = directory?.resolve(relative)
                    if (path != null && Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) {
                        registerTree()
                        changed = true
                    }
                    val name = relative.toString()
                    if (name.endsWith(".json", true) ||
                        name.endsWith(".tokens", true) ||
                        event.kind() == StandardWatchEventKinds.ENTRY_DELETE
                    ) {
                        changed = true
                    }
                }
                if (!key.reset()) {
                    registered.entries.removeAll { it.value == key }
                    if (directory == root) throw NoSuchFileException(root.toString())
                    changed = true
                }
            }
            // Reconcile missed/coalesced events and filesystems with weak notification support.
            if (System.nanoTime() - lastCheck > TimeUnit.SECONDS.toNanos(5)) {
                registerTree()
                changed = true
            }
            if (changed) {
                lastCheck = System.nanoTime()
                emit(Unit)
            }
        }
    }
}.flowOn(Dispatchers.IO)
