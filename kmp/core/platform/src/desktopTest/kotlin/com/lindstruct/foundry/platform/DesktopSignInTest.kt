package com.lindstruct.foundry.platform

import java.net.URI
import java.net.URLDecoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

class DesktopSignInTest {
    private fun callback(url: String): URI {
        val uri = URI.create(url)
        assertEquals("/git/sign-in", uri.path)
        val query = uri.rawQuery.split('&').associate {
            val parts = it.split('=', limit = 2)
            parts[0] to URLDecoder.decode(parts[1], Charsets.UTF_8)
        }
        assertEquals("native", query["mode"])
        return URI.create(query.getValue("redirect_uri")).also {
            assertEquals("127.0.0.1", it.host)
            assertTrue(it.path.startsWith("/callback/"))
        }
    }

    @Test
    fun nativeSignInUsesASystemBrowserAndConsumesTheExistingWorkerCallback() = runBlocking {
        val directory = Files.createTempDirectory("foundry-auth")
        try {
            val opened = CompletableDeferred<String>()
            val platform = DesktopPlatform(directory, browser = { opened.complete(it) })
            val pending = async { platform.signIn("https://foundry.example") }
            val uri = withTimeout(5000) { callback(opened.await()) }
            val client = HttpClient.newHttpClient()
            val html = withContext(Dispatchers.IO) {
                client.send(HttpRequest.newBuilder(uri).GET().build(), HttpResponse.BodyHandlers.ofString())
            }
            assertEquals(200, html.statusCode())
            assertContains(html.body(), "history.replaceState")
            assertEquals("no-store", html.headers().firstValue("Cache-Control").orElse(""))
            withContext(Dispatchers.IO) {
                client.send(
                    HttpRequest.newBuilder(uri).POST(HttpRequest.BodyPublishers.ofString("invalid")).build(),
                    HttpResponse.BodyHandlers.discarding(),
                )
            }
            assertTrue(pending.isActive)
            val token = "header.key.iv.payload.tag"
            withContext(Dispatchers.IO) {
                client.send(
                    HttpRequest.newBuilder(uri).POST(HttpRequest.BodyPublishers.ofString(token)).build(),
                    HttpResponse.BodyHandlers.discarding(),
                )
            }
            assertEquals(token, withTimeout(5000) { pending.await() })
            platform.saveSession("https://foundry.example", token)
            assertEquals(token, platform.loadSession("https://foundry.example"))
            assertNull(platform.loadSession("https://another.example"))
        } finally {
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun cancellingNativeSignInStopsTheLoopbackListener() = runBlocking {
        val directory = Files.createTempDirectory("foundry-auth-cancel")
        try {
            val opened = CompletableDeferred<String>()
            val platform = DesktopPlatform(directory, browser = { opened.complete(it) })
            val pending = async { platform.signIn("https://foundry.example") }
            val uri = withTimeout(5000) { callback(opened.await()) }
            pending.cancelAndJoin()
            val result = runCatching {
                HttpClient.newHttpClient().send(
                    HttpRequest.newBuilder(uri).GET().build(),
                    HttpResponse.BodyHandlers.discarding(),
                )
            }
            assertTrue(result.isFailure)
        } finally {
            directory.toFile().deleteRecursively()
        }
    }
}
