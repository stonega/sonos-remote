package expo.modules.sonosnetwork

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.LruCache
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.FileInputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class LocalMediaServer(
  private val context: Context,
  private val captureEngine: AudioCaptureEngine,
) {
  private val running = AtomicBoolean(false)
  private val executor = Executors.newCachedThreadPool()
  private val artworkCache = LruCache<Long, ByteArray>(64)
  @Volatile private var serverSocket: ServerSocket? = null
  @Volatile private var acceptThread: Thread? = null
  @Volatile private var token: String = ""
  @Volatile private var liveArtworkJpeg: ByteArray? = null
  @Volatile private var liveArtworkVersion: Int = 0

  val isRunning: Boolean
    get() = running.get()

  val port: Int
    get() = serverSocket?.localPort ?: 0

  val sessionToken: String
    get() = token

  fun loopbackBaseUrl(): String {
    val boundPort = port
    if (boundPort <= 0) error("Local media server is not running.")
    return "http://127.0.0.1:$boundPort/s/$token"
  }

  fun baseUrl(): String {
    val host = resolveLanIpv4(context)
      ?: error("Connect your phone to the same home Wi-Fi as Sonos.")
    val boundPort = port
    if (boundPort <= 0) error("Local media server is not running.")
    return "http://$host:$boundPort/s/$token"
  }

  fun liveStreamUrl(): String = "${baseUrl()}/live.wav"

  fun webStreamUrl(): String = "${baseUrl()}/web.wav"

  fun setLiveArtwork(jpeg: ByteArray?) {
    liveArtworkJpeg = jpeg?.takeIf { it.isNotEmpty() }
    liveArtworkVersion++
  }

  fun liveArtworkUrl(): String {
    if (liveArtworkJpeg == null || !isRunning) return ""
    return "${baseUrl()}/live-art.jpg?v=$liveArtworkVersion"
  }

  @Synchronized
  fun ensureStarted(): String {
    if (!running.get() || serverSocket?.isClosed != false) {
      token = randomHexToken()
      val socket = ServerSocket(0)
      socket.reuseAddress = true
      serverSocket = socket
      running.set(true)
      val thread = Thread({
        while (running.get() && !socket.isClosed) {
          val client = try {
            socket.accept()
          } catch (_: Throwable) {
            break
          }
          executor.execute {
            runCatching { handleClient(client) }
          }
        }
      }, "sonos-media-http")
      thread.isDaemon = true
      acceptThread = thread
      thread.start()
    }
    return loopbackBaseUrl()
  }

  @Synchronized
  fun start(): String {
    ensureStarted()
    return baseUrl()
  }

  @Synchronized
  fun stop() {
    running.set(false)
    val socket = serverSocket
    serverSocket = null
    runCatching { socket?.close() }
    acceptThread?.interrupt()
    acceptThread = null
    artworkCache.evictAll()
  }

  private fun handleClient(socket: Socket) {
    try {
      socket.use { client ->
        client.soTimeout = 15_000
        client.tcpNoDelay = true
        if (!isPrivateIpv4(client.inetAddress)) return

        val input = BufferedInputStream(client.getInputStream())
        val output = BufferedOutputStream(client.getOutputStream(), 32 * 1024)
        val requestLine = readAsciiLine(input) ?: return
        val parts = requestLine.split(' ')
        if (parts.size < 2) return
        val method = parts[0].uppercase()
        val rawPath = parts[1].substringBefore('?')

        val headers = mutableMapOf<String, String>()
        while (true) {
          val line = readAsciiLine(input) ?: break
          if (line.isEmpty()) break
          val idx = line.indexOf(':')
          if (idx > 0) {
            headers[line.substring(0, idx).trim().lowercase()] = line.substring(idx + 1).trim()
          }
        }

        if (method != "GET" && method != "HEAD") {
          writeSimpleResponse(output, "405 Method Not Allowed", "text/plain", "Method not allowed")
          return
        }

        val prefix = "/s/$token/"
        if (!rawPath.startsWith(prefix)) {
          writeSimpleResponse(output, "404 Not Found", "text/plain", "Not found")
          return
        }
        val route = rawPath.removePrefix(prefix)

        when {
          route == "live.wav" -> serveLiveWav(method, output)
          route == "web.wav" -> serveWebWav(method, output)
          route == "live-art.jpg" -> serveLiveArt(method, output)
          route.startsWith("track/") -> serveTrack(route.removePrefix("track/"), method, headers["range"], output)
          route.startsWith("art/") -> serveArt(route.removePrefix("art/"), method, output)
          else -> writeSimpleResponse(output, "404 Not Found", "text/plain", "Not found")
        }
      }
    } catch (_: Throwable) {
      // Sonos frequently probes and closes HTTP sockets mid-stream (Broken pipe / reset); ignore cleanly.
    }
  }

  private fun serveTrack(segment: String, method: String, rangeHeader: String?, output: OutputStream) {
    val idText = segment.substringBefore('.')
    val id = idText.toLongOrNull()
    if (id == null || id < 0) {
      writeSimpleResponse(output, "400 Bad Request", "text/plain", "Invalid track ID")
      return
    }
    val meta = LocalLibraryScanner.findMetadata(context, id)
    if (meta == null) {
      writeSimpleResponse(output, "404 Not Found", "text/plain", "Track not found")
      return
    }
    val (mimeType, reportedSize) = meta
    val uri = LocalLibraryScanner.trackUri(id)
    val afd = runCatching { context.contentResolver.openAssetFileDescriptor(uri, "r") }.getOrNull()
    if (afd == null) {
      writeSimpleResponse(output, "404 Not Found", "text/plain", "Track unavailable")
      return
    }
    afd.use { descriptor ->
      val fileSize = when {
        descriptor.length > 0 -> descriptor.length
        reportedSize > 0 -> reportedSize
        else -> descriptor.parcelFileDescriptor.statSize.coerceAtLeast(0L)
      }
      if (fileSize <= 0L) {
        writeSimpleResponse(output, "404 Not Found", "text/plain", "Empty track")
        return
      }

      val range = parseRange(rangeHeader, fileSize)
      if (rangeHeader != null && range == null) {
        val header = "HTTP/1.1 416 Range Not Satisfiable\r\n" +
          "Content-Range: bytes */$fileSize\r\n" +
          "Connection: close\r\n\r\n"
        output.write(header.toByteArray(Charsets.US_ASCII))
        output.flush()
        return
      }

      val start = range?.first ?: 0L
      val end = range?.second ?: (fileSize - 1L)
      val contentLength = end - start + 1L
      val status = if (range != null) "206 Partial Content" else "200 OK"
      val header = buildString {
        append("HTTP/1.1 $status\r\n")
        append("Content-Type: $mimeType\r\n")
        append("Content-Length: $contentLength\r\n")
        append("Accept-Ranges: bytes\r\n")
        if (range != null) {
          append("Content-Range: bytes $start-$end/$fileSize\r\n")
        }
        append("TransferMode.dlna.org: Streaming\r\n")
        append("Connection: close\r\n\r\n")
      }
      output.write(header.toByteArray(Charsets.US_ASCII))
      output.flush()
      if (method == "HEAD") return

      FileInputStream(descriptor.fileDescriptor).use { fis ->
        if (start > 0L) {
          fis.channel.position(descriptor.startOffset + start)
        } else if (descriptor.startOffset > 0L) {
          fis.channel.position(descriptor.startOffset)
        }
        val buffer = ByteArray(32 * 1024)
        var remaining = contentLength
        while (remaining > 0L && running.get()) {
          val toRead = minOf(buffer.size.toLong(), remaining).toInt()
          val read = fis.read(buffer, 0, toRead)
          if (read <= 0) break
          output.write(buffer, 0, read)
          remaining -= read
        }
        output.flush()
      }
    }
  }

  private fun serveLiveArt(method: String, output: OutputStream) {
    val bytes = liveArtworkJpeg
    if (bytes == null || bytes.isEmpty()) {
      writeSimpleResponse(output, "404 Not Found", "text/plain", "No artwork")
      return
    }
    val header = "HTTP/1.1 200 OK\r\n" +
      "Content-Type: image/jpeg\r\n" +
      "Content-Length: ${bytes.size}\r\n" +
      "Cache-Control: no-cache\r\n" +
      "Connection: close\r\n\r\n"
    output.write(header.toByteArray(Charsets.US_ASCII))
    if (method != "HEAD") {
      output.write(bytes)
    }
    output.flush()
  }

  private fun serveArt(segment: String, method: String, output: OutputStream) {
    val id = segment.substringBefore('.').toLongOrNull()
    if (id == null || id < 0) {
      writeSimpleResponse(output, "404 Not Found", "text/plain", "Not found")
      return
    }
    val bytes = artworkCache.get(id) ?: LocalLibraryScanner.loadArtworkJpeg(context, id)?.also {
      artworkCache.put(id, it)
    }
    if (bytes == null || bytes.isEmpty()) {
      writeSimpleResponse(output, "404 Not Found", "text/plain", "No artwork")
      return
    }
    val header = "HTTP/1.1 200 OK\r\n" +
      "Content-Type: image/jpeg\r\n" +
      "Content-Length: ${bytes.size}\r\n" +
      "Cache-Control: public, max-age=3600\r\n" +
      "Connection: close\r\n\r\n"
    output.write(header.toByteArray(Charsets.US_ASCII))
    if (method != "HEAD") {
      output.write(bytes)
    }
    output.flush()
  }

  private fun serveWebWav(method: String, output: OutputStream) {
    if (!WebAudioCastManager.isCasting) {
      writeSimpleResponse(output, "503 Service Unavailable", "text/plain", "Web audio cast is not active")
      return
    }
    if (method == "HEAD") {
      val header = "HTTP/1.1 200 OK\r\n" +
        "Content-Type: audio/wav\r\n" +
        "Accept-Ranges: none\r\n" +
        "TransferMode.dlna.org: Streaming\r\n" +
        "Cache-Control: no-store\r\n" +
        "Connection: close\r\n\r\n"
      output.write(header.toByteArray(Charsets.US_ASCII))
      output.flush()
      return
    }

    val header = "HTTP/1.1 200 OK\r\n" +
      "Content-Type: audio/wav\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "Accept-Ranges: none\r\n" +
      "TransferMode.dlna.org: Streaming\r\n" +
      "Cache-Control: no-store\r\n" +
      "Connection: close\r\n\r\n"
    output.write(header.toByteArray(Charsets.US_ASCII))
    writeChunk(output, AudioCaptureEngine.createStreamingWavHeader())
    output.flush()

    val queue = WebAudioCastManager.subscribe()
    // Maintain exact 1.0x real-time PCM pacing during idle/browsing gaps so Sonos never starves & drops the WAV stream.
    var lastSentNanos = System.nanoTime()
    try {
      while (running.get() && WebAudioCastManager.isCasting) {
        val chunk = queue.poll(60, TimeUnit.MILLISECONDS)
        if (chunk == null) {
          val nowNanos = System.nanoTime()
          val elapsedMs = ((nowNanos - lastSentNanos) / 1_000_000L).coerceIn(45L, 120L)
          val frames = ((elapsedMs * AudioCaptureEngine.SAMPLE_RATE) / 1000L).toInt().coerceAtLeast(1)
          val silence = ByteArray(frames * 4)
          writeChunk(output, silence)
          output.flush()
          lastSentNanos = nowNanos
          continue
        }
        if (chunk.isEmpty()) break
        writeChunk(output, chunk)
        output.flush()
        lastSentNanos = System.nanoTime()
      }
      output.write("0\r\n\r\n".toByteArray(Charsets.US_ASCII))
      output.flush()
    } catch (_: Throwable) {
      // Client disconnected (e.g. Sonos stopped playback).
    } finally {
      WebAudioCastManager.unsubscribe(queue)
    }
  }

  private fun serveLiveWav(method: String, output: OutputStream) {
    if (!captureEngine.isRunning) {
      writeSimpleResponse(output, "503 Service Unavailable", "text/plain", "Live audio cast is not active")
      return
    }
    if (method == "HEAD") {
      val header = "HTTP/1.1 200 OK\r\n" +
        "Content-Type: audio/wav\r\n" +
        "Accept-Ranges: none\r\n" +
        "TransferMode.dlna.org: Streaming\r\n" +
        "Cache-Control: no-store\r\n" +
        "Connection: close\r\n\r\n"
      output.write(header.toByteArray(Charsets.US_ASCII))
      output.flush()
      return
    }

    val header = "HTTP/1.1 200 OK\r\n" +
      "Content-Type: audio/wav\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "Accept-Ranges: none\r\n" +
      "TransferMode.dlna.org: Streaming\r\n" +
      "Cache-Control: no-store\r\n" +
      "Connection: close\r\n\r\n"
    output.write(header.toByteArray(Charsets.US_ASCII))
    writeChunk(output, AudioCaptureEngine.createStreamingWavHeader())
    output.flush()

    val queue = captureEngine.subscribe()
    val silence = ByteArray(3528)
    try {
      while (running.get() && captureEngine.isRunning) {
        val chunk = queue.poll(50, TimeUnit.MILLISECONDS)
        if (chunk != null) {
          if (chunk.isEmpty()) break
          writeChunk(output, chunk)
          output.flush()
        } else if (captureEngine.isRunning) {
          // Keep Sonos fed with silence if capture pauses momentarily so it never times out.
          writeChunk(output, silence)
          output.flush()
        }
      }
      runCatching {
        output.write("0\r\n\r\n".toByteArray(Charsets.US_ASCII))
        output.flush()
      }
    } catch (_: Throwable) {
      // Client disconnected (e.g. Sonos stopped or switched source).
    } finally {
      captureEngine.unsubscribe(queue)
    }
  }

  private fun writeChunk(output: OutputStream, bytes: ByteArray) {
    val prefix = "${bytes.size.toString(16)}\r\n".toByteArray(Charsets.US_ASCII)
    output.write(prefix)
    output.write(bytes)
    output.write(CRLF)
  }

  private fun writeSimpleResponse(output: OutputStream, status: String, contentType: String, body: String) {
    val payload = body.toByteArray(Charsets.UTF_8)
    val header = "HTTP/1.1 $status\r\n" +
      "Content-Type: $contentType; charset=utf-8\r\n" +
      "Content-Length: ${payload.size}\r\n" +
      "Connection: close\r\n\r\n"
    output.write(header.toByteArray(Charsets.US_ASCII))
    output.write(payload)
    output.flush()
  }

  companion object {
    private val CRLF = byteArrayOf('\r'.code.toByte(), '\n'.code.toByte())

    private fun readAsciiLine(input: BufferedInputStream): String? {
      val builder = StringBuilder(128)
      var prev = -1
      while (true) {
        val next = input.read()
        if (next == -1) return if (builder.isEmpty()) null else builder.toString()
        if (next == '\n'.code) {
          if (prev == '\r'.code && builder.isNotEmpty()) {
            builder.deleteCharAt(builder.length - 1)
          }
          return builder.toString()
        }
        builder.append(next.toChar())
        prev = next
        if (builder.length > 8192) return null
      }
    }

    private fun parseRange(header: String?, fileSize: Long): Pair<Long, Long>? {
      if (header == null || !header.startsWith("bytes=", ignoreCase = true)) return null
      val spec = header.substring(6).substringBefore(',').trim()
      val dash = spec.indexOf('-')
      if (dash < 0) return null
      val startStr = spec.substring(0, dash).trim()
      val endStr = spec.substring(dash + 1).trim()
      if (startStr.isEmpty()) {
        val suffix = endStr.toLongOrNull() ?: return null
        if (suffix <= 0) return null
        val start = (fileSize - suffix).coerceAtLeast(0L)
        return start to (fileSize - 1L)
      }
      val start = startStr.toLongOrNull() ?: return null
      if (start < 0 || start >= fileSize) return null
      val end = if (endStr.isEmpty()) {
        fileSize - 1L
      } else {
        (endStr.toLongOrNull() ?: return null).coerceAtMost(fileSize - 1L)
      }
      if (end < start) return null
      return start to end
    }

    private fun randomHexToken(): String {
      val bytes = ByteArray(16)
      SecureRandom().nextBytes(bytes)
      return bytes.joinToString("") { "%02x".format(it) }
    }

    fun isPrivateIpv4(address: InetAddress?): Boolean {
      if (address !is Inet4Address) return false
      val b = address.address
      val a = b[0].toInt() and 0xFF
      val c = b[1].toInt() and 0xFF
      return a == 10 ||
        a == 127 ||
        (a == 192 && c == 168) ||
        (a == 172 && c in 16..31) ||
        (a == 169 && c == 254)
    }

    fun resolveLanIpv4(context: Context): String? {
      val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      if (connectivity != null) {
        @Suppress("DEPRECATION")
        val wifiNetworks = connectivity.allNetworks.filter {
          connectivity.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        }
        val preferred = wifiNetworks.firstOrNull {
          connectivity.getNetworkCapabilities(it)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) == true
        } ?: wifiNetworks.firstOrNull()
        val wifiAddr = preferred
          ?.let { connectivity.getLinkProperties(it) }
          ?.linkAddresses
          ?.map { it.address }
          ?.firstOrNull { it is Inet4Address && !it.isLoopbackAddress && isPrivateIpv4(it) }
        if (wifiAddr != null) return wifiAddr.hostAddress
      }
      val fallback = runCatching {
        NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
          .filter { it.isUp && !it.isLoopback }
          .flatMap { it.inetAddresses.toList() }
          .firstOrNull { it is Inet4Address && !it.isLoopbackAddress && isPrivateIpv4(it) }
          ?.hostAddress
      }.getOrNull()
      return fallback
    }
  }
}
