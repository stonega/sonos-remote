package expo.modules.sonosnetwork

import android.os.Process
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.SecureRandom
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

interface AirPlayPcmSource {
  /**
   * Fills [out1408Be] with 352 stereo 16-bit big-endian PCM frames (44.1 kHz).
   * Returns false when a finite track has finished.
   */
  fun readPacketBe(out1408Be: ByteArray): Boolean
  fun close() {}
}

class LiveCaptureAirPlaySource(
  private val captureEngine: AudioCaptureEngine,
) : AirPlayPcmSource {
  private val queue = captureEngine.subscribe()
  private var leftover = ByteArray(0)
  private var leftoverOffset = 0
  private val closed = AtomicBoolean(false)

  override fun readPacketBe(out1408Be: ByteArray): Boolean {
    if (closed.get() || !captureEngine.isRunning) return false
    var filled = 0
    while (filled < out1408Be.size && !closed.get() && captureEngine.isRunning) {
      if (leftoverOffset < leftover.size) {
        val avail = leftover.size - leftoverOffset
        val copy = minOf(avail, out1408Be.size - filled)
        System.arraycopy(leftover, leftoverOffset, out1408Be, filled, copy)
        leftoverOffset += copy
        filled += copy
      } else {
        val next = queue.poll(25, TimeUnit.MILLISECONDS)
        if (next == null) {
          // Fill remaining bytes with silence so AirPlay clock never stalls on quiet gaps.
          out1408Be.fill(0, filled, out1408Be.size)
          filled = out1408Be.size
        } else if (next.isEmpty()) {
          return false
        } else {
          leftover = next
          leftoverOffset = 0
        }
      }
    }
    if (filled < out1408Be.size) return false
    // Android AudioRecord yields little-endian s16le; AirPlay 2 ct=1 expects big-endian s16be.
    swapBytes16InPlace(out1408Be)
    return true
  }

  override fun close() {
    if (closed.compareAndSet(false, true)) {
      captureEngine.unsubscribe(queue)
    }
  }

  companion object {
    fun swapBytes16InPlace(buf: ByteArray) {
      var i = 0
      while (i + 1 < buf.size) {
        val lo = buf[i]
        buf[i] = buf[i + 1]
        buf[i + 1] = lo
        i += 2
      }
    }
  }
}

class AirPlay2Client(
  private val remoteHost: String,
  private val remotePort: Int = 7000,
  private val localHost: String,
) {
  companion object {
    private const val SAMPLE_RATE = 44_100
    private const val FRAMES_PER_PACKET = 352
    private const val PACKET_BYTES = FRAMES_PER_PACKET * 4 // 1408 bytes
    private const val LATENCY_FRAMES = 22_050 + SAMPLE_RATE // 66150 frames (~1.5s)
    private const val BACKLOG_SIZE = 1000
    private const val USER_AGENT_PAIR = "AirPlay/320.20"
    private const val USER_AGENT_RTSP = "AirPlay/550.10"

    private const val CONTROL_SALT = "Control-Salt"
    private const val CONTROL_WRITE_INFO = "Control-Write-Encryption-Key"
    private const val CONTROL_READ_INFO = "Control-Read-Encryption-Key"
    private const val EVENTS_SALT = "Events-Salt"
    private const val EVENTS_WRITE_INFO = "Events-Write-Encryption-Key"
    private const val EVENTS_READ_INFO = "Events-Read-Encryption-Key"

    fun ntpNow(): Long {
      val nowNs = System.currentTimeMillis() * 1_000_000L
      val sec = nowNs / 1_000_000_000L
      val remUs = (nowNs % 1_000_000_000L) / 1000L
      val ntpSec = (sec + 0x83AA7E80L) and 0xFFFFFFFFL
      val ntpFrac = ((remUs shl 32) / 1_000_000L) and 0xFFFFFFFFL
      return (ntpSec shl 32) or ntpFrac
    }

    fun ntpToTs(ntp: Long, rate: Int = SAMPLE_RATE): Long =
      (((ntp ushr 16) * rate.toLong()) ushr 16) and 0xFFFFFFFFL

    fun tsToNtp(ts: Long, rate: Int = SAMPLE_RATE): Long =
      (((ts shl 16) / rate.toLong()) shl 16)

    fun pctToDbfs(pct: Int): Double {
      val clamped = pct.coerceIn(0, 100)
      if (clamped == 0) return -144.0
      return -30.0 + (clamped.toDouble() / 100.0) * 30.0
    }
  }

  private val random = SecureRandom()
  private val sessionId: Long = (random.nextInt() and 0x7FFFFFFF).toLong().coerceAtLeast(1L)
  private val dacpId: String = "%016X".format(Locale.US, random.nextLong())
  private val activeRemote: Long = (random.nextInt() and 0x7FFFFFFF).toLong()
  private val rtspUri: String = "rtsp://$localHost/$sessionId"
  private val cseq = AtomicInteger(0)

  private val running = AtomicBoolean(false)
  private val paused = AtomicBoolean(false)
  private val rtspLock = Any()

  @Volatile private var tcpSocket: Socket? = null
  @Volatile private var tcpIn: BufferedInputStream? = null
  @Volatile private var tcpOut: OutputStream? = null
  @Volatile private var hapCipher: HapChaCha20? = null
  private var decryptedChunk = ByteArray(0)
  private var decryptedPos = 0

  @Volatile private var eventSocket: Socket? = null
  @Volatile private var timingSocket: DatagramSocket? = null
  @Volatile private var controlSocket: DatagramSocket? = null
  @Volatile private var audioSocket: DatagramSocket? = null
  @Volatile private var audioCipher: HapChaCha20? = null

  @Volatile private var serverDataPort = 0
  @Volatile private var serverControlPort = 0
  @Volatile private var rtspSessionHeader = "1"

  private val rtpSeq = AtomicInteger(random.nextInt(65536))
  private val startTs = AtomicLong(0L)
  private val headTs = AtomicLong(0L)
  private val backlog = ConcurrentHashMap<Int, ByteArray>()

  private val threads = mutableListOf<Thread>()
  @Volatile private var activeSource: AirPlayPcmSource? = null

  val isRunning: Boolean
    get() = running.get()

  val isPaused: Boolean
    get() = paused.get()

  val positionSeconds: Long
    get() {
      val elapsedFrames = (headTs.get() - startTs.get()).coerceAtLeast(0L)
      return elapsedFrames / SAMPLE_RATE.toLong()
    }

  private data class HttpResponse(
    val code: Int,
    val headers: Map<String, String>,
    val body: ByteArray,
  )

  fun connect() {
    val socket = Socket()
    socket.tcpNoDelay = true
    socket.soTimeout = 6000
    socket.connect(InetSocketAddress(remoteHost, remotePort), 5000)
    tcpSocket = socket
    tcpIn = BufferedInputStream(socket.getInputStream(), 16 * 1024)
    tcpOut = socket.getOutputStream()

    // 1. HAP Transient Pairing (PIN 3939, no user PIN required on Sonos One).
    val sharedSecret = performTransientPairing()
    val ctrlOutKey = HkdfSha512.expand(CONTROL_SALT, CONTROL_WRITE_INFO, sharedSecret, 32)
    val ctrlInKey = HkdfSha512.expand(CONTROL_SALT, CONTROL_READ_INFO, sharedSecret, 32)
    hapCipher = HapChaCha20(outKey = ctrlOutKey, inKey = ctrlInKey)

    // 2. Start local TimingServer & ControlClient UDP sockets.
    val localAddr = InetAddress.getByName(localHost)
    val tSock = DatagramSocket(InetSocketAddress(localAddr, 0))
    tSock.soTimeout = 400
    timingSocket = tSock

    val cSock = DatagramSocket(InetSocketAddress(localAddr, 0))
    cSock.soTimeout = 400
    controlSocket = cSock

    running.set(true)
    startTimingThread(tSock)

    // 3. RTSP SETUP #1 (base session -> eventPort).
    val setup1Body = linkedMapOf<String, Any>(
      "deviceID" to "AA:BB:CC:DD:EE:FF",
      "sessionUUID" to UUID.randomUUID().toString().uppercase(Locale.US),
      "timingPort" to tSock.localPort,
      "timingProtocol" to "NTP",
      "isMultiSelectAirPlay" to true,
      "groupContainsGroupLeader" to false,
      "macAddress" to "AA:BB:CC:DD:EE:FF",
      "model" to "iPhone14,3",
      "name" to "Sonos Remote",
      "osBuildVersion" to "20F66",
      "osName" to "iPhone OS",
      "osVersion" to "16.5",
      "senderSupportsRelay" to false,
      "sourceVersion" to "690.7.1",
      "statsCollectionEnabled" to false,
    )
    val resp1 = exchangeRtsp("SETUP", body = BinaryPlist.encode(setup1Body), contentType = "application/x-apple-binary-plist")
    if (resp1.code !in 200..299) error("AirPlay SETUP failed (HTTP ${resp1.code}).")
    resp1.headers["session"]?.let { rtspSessionHeader = it }
    @Suppress("UNCHECKED_CAST")
    val plist1 = BinaryPlist.decode(resp1.body) as? Map<String, Any?> ?: emptyMap()
    val eventPort = (plist1["eventPort"] as? Number)?.toInt() ?: 0

    // 4. Open encrypted EventChannel so Sonos doesn't drop the session.
    if (eventPort > 0) {
      val evOutKey = HkdfSha512.expand(EVENTS_SALT, EVENTS_READ_INFO, sharedSecret, 32)
      val evInKey = HkdfSha512.expand(EVENTS_SALT, EVENTS_WRITE_INFO, sharedSecret, 32)
      openEventChannel(eventPort, HapChaCha20(outKey = evOutKey, inKey = evInKey))
    }

    // 5. RTSP SETUP #2 (audio stream: raw 44.1kHz stereo 16-bit PCM, ct=1).
    val streamKey = HkdfSha512.expand(EVENTS_SALT, EVENTS_WRITE_INFO, sharedSecret, 32)
    val streamDesc = linkedMapOf<String, Any>(
      "audioFormat" to 0x800,
      "audioMode" to "default",
      "controlPort" to cSock.localPort,
      "ct" to 1,
      "isMedia" to true,
      "latencyMax" to 88_200,
      "latencyMin" to 11_025,
      "shk" to streamKey,
      "spf" to FRAMES_PER_PACKET,
      "sr" to SAMPLE_RATE,
      "type" to 0x60,
      "supportsDynamicStreamID" to false,
      "streamConnectionID" to sessionId,
    )
    val setup2Body = linkedMapOf<String, Any>("streams" to listOf(streamDesc))
    val resp2 = exchangeRtsp("SETUP", body = BinaryPlist.encode(setup2Body), contentType = "application/x-apple-binary-plist")
    if (resp2.code !in 200..299) error("AirPlay audio stream SETUP failed (HTTP ${resp2.code}).")
    @Suppress("UNCHECKED_CAST")
    val plist2 = BinaryPlist.decode(resp2.body) as? Map<String, Any?> ?: emptyMap()
    @Suppress("UNCHECKED_CAST")
    val streams = plist2["streams"] as? List<Map<String, Any?>>
    val streamInfo = streams?.firstOrNull() ?: error("AirPlay speaker returned no audio stream ports.")
    serverDataPort = (streamInfo["dataPort"] as? Number)?.toInt()
      ?: error("AirPlay speaker returned no dataPort.")
    serverControlPort = (streamInfo["controlPort"] as? Number)?.toInt() ?: 0
    audioCipher = HapChaCha20(outKey = streamKey, inKey = streamKey)
  }

  fun startStreaming(
    source: AirPlayPcmSource,
    title: String,
    artist: String,
    album: String,
    artworkJpeg: ByteArray? = null,
    durationSec: Long = 0L,
    onEnded: (() -> Unit)? = null,
  ) {
    activeSource = source
    paused.set(false)
    val nowTs = ntpToTs(ntpNow(), SAMPLE_RATE)
    startTs.set(nowTs)
    headTs.set(nowTs)
    backlog.clear()

    val remoteAddr = InetAddress.getByName(remoteHost)
    val aSock = DatagramSocket()
    aSock.connect(InetSocketAddress(remoteAddr, serverDataPort))
    audioSocket = aSock

    val cSock = controlSocket
    if (cSock != null && serverControlPort > 0) {
      startControlThreads(cSock, remoteAddr, serverControlPort)
    }

    // Best-effort metadata, artwork, progress.
    val rtpTime = currentRtpTime()
    val seq = rtpSeq.get()
    if (durationSec > 0L) {
      val endTs = rtpTime + durationSec * SAMPLE_RATE.toLong()
      runCatching {
        exchangeRtsp(
          "SET_PARAMETER",
          contentType = "text/parameters",
          headers = mapOf("Session" to rtspSessionHeader),
          body = "progress: $rtpTime/$rtpTime/$endTs\r\n".toByteArray(Charsets.UTF_8),
        )
      }
    }
    if (title.isNotBlank() || artist.isNotBlank() || album.isNotBlank()) {
      runCatching {
        exchangeRtsp(
          "SET_PARAMETER",
          contentType = "application/x-dmap-tagged",
          headers = mapOf(
            "Session" to rtspSessionHeader,
            "RTP-Info" to "seq=$seq;rtptime=$rtpTime",
          ),
          body = encodeDmapMetadata(title, artist, album),
        )
      }
    }
    if (artworkJpeg != null && artworkJpeg.isNotEmpty()) {
      runCatching {
        exchangeRtsp(
          "SET_PARAMETER",
          contentType = "image/jpeg",
          headers = mapOf(
            "Session" to rtspSessionHeader,
            "RTP-Info" to "seq=$seq;rtptime=$rtpTime",
          ),
          body = artworkJpeg,
        )
      }
    }

    startFeedbackThread()

    val recResp = exchangeRtsp("RECORD", headers = mapOf("Session" to rtspSessionHeader))
    if (recResp.code !in 200..299) error("AirPlay RECORD failed (HTTP ${recResp.code}).")

    runCatching {
      exchangeRtsp(
        "FLUSH",
        headers = mapOf(
          "Range" to "npt=0-",
          "Session" to rtspSessionHeader,
          "RTP-Info" to "seq=${rtpSeq.get()};rtptime=${currentRtpTime()}",
        ),
      )
    }

    val audioThread = Thread({
      runCatching {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        val pcm = ByteArray(PACKET_BYTES)
        val silence = ByteArray(PACKET_BYTES)
        val startNanos = System.nanoTime()
        var totalFrames = 0L
        var firstPacket = true

        var paddingFrames = 0
        while (running.get()) {
          val payload = if (paused.get()) {
            silence
          } else {
            val ok = source.readPacketBe(pcm)
            if (ok) {
              pcm
            } else {
              // Flush Sonos's AirPlay audio buffer with silence so the end of the track isn't cut off.
              if (paddingFrames >= LATENCY_FRAMES) break
              paddingFrames += FRAMES_PER_PACKET
              silence
            }
          }

          sendAudioPacket(aSock, payload, firstPacket)
          firstPacket = false
          totalFrames += FRAMES_PER_PACKET

          val expectedElapsedNs = (totalFrames * 1_000_000_000L) / SAMPLE_RATE.toLong()
          val actualElapsedNs = System.nanoTime() - startNanos
          val sleepNs = expectedElapsedNs - actualElapsedNs
          if (sleepNs > 500_000L) {
            val ms = sleepNs / 1_000_000L
            val ns = (sleepNs % 1_000_000L).toInt()
            try {
              Thread.sleep(ms, ns)
            } catch (_: InterruptedException) {
              break
            }
          }
        }
      }
      if (running.get()) {
        onEnded?.invoke()
      }
    }, "sonos-airplay-audio")
    audioThread.isDaemon = true
    synchronized(threads) { threads.add(audioThread) }
    audioThread.start()
  }

  fun setVolume(pct: Int) {
    if (!running.get()) return
    val dbfs = String.format(Locale.US, "%.6f", pctToDbfs(pct))
    runCatching {
      exchangeRtsp(
        "SET_PARAMETER",
        contentType = "text/parameters",
        headers = mapOf("Session" to rtspSessionHeader),
        body = "volume: $dbfs\r\n".toByteArray(Charsets.UTF_8),
      )
    }
  }

  fun setPaused(pause: Boolean) {
    paused.set(pause)
  }

  fun stop() {
    val wasRunning = running.getAndSet(false)
    runCatching { activeSource?.close() }
    activeSource = null

    if (wasRunning && tcpSocket != null) {
      runCatching {
        exchangeRtsp("TEARDOWN", headers = mapOf("Session" to rtspSessionHeader))
      }
    }

    synchronized(threads) {
      for (t in threads) t.interrupt()
      threads.clear()
    }
    runCatching { audioSocket?.close() }
    runCatching { controlSocket?.close() }
    runCatching { timingSocket?.close() }
    runCatching { eventSocket?.close() }
    runCatching { tcpSocket?.close() }
    audioSocket = null
    controlSocket = null
    timingSocket = null
    eventSocket = null
    tcpSocket = null
    backlog.clear()
  }

  private fun currentRtpTime(): Long =
    (headTs.get() - (startTs.get() - LATENCY_FRAMES)) and 0xFFFFFFFFL

  private fun sendAudioPacket(socket: DatagramSocket, pcmBe: ByteArray, first: Boolean) {
    val seq = rtpSeq.getAndUpdate { (it + 1) and 0xFFFF }
    val rtpTime = currentRtpTime()

    val header = ByteBuffer.allocate(12).order(ByteOrder.BIG_ENDIAN)
    header.put(0x80.toByte())
    header.put((if (first) 0xE0 else 0x60).toByte())
    header.putShort(seq.toShort())
    header.putInt(rtpTime.toInt())
    header.putInt(sessionId.toInt())
    val headerBytes = header.array()

    val cipher = audioCipher ?: return
    val aad = headerBytes.copyOfRange(4, 12)
    val (encrypted, nonce12) = cipher.encryptRaw(pcmBe, aad = aad)

    val packet = ByteArray(12 + encrypted.size + 8)
    System.arraycopy(headerBytes, 0, packet, 0, 12)
    System.arraycopy(encrypted, 0, packet, 12, encrypted.size)
    System.arraycopy(nonce12, 4, packet, 12 + encrypted.size, 8)

    socket.send(DatagramPacket(packet, packet.size))
    backlog[seq] = packet
    if (backlog.size > BACKLOG_SIZE) {
      val oldKey = (seq - BACKLOG_SIZE) and 0xFFFF
      backlog.remove(oldKey)
    }
    headTs.addAndGet(FRAMES_PER_PACKET.toLong())
  }

  private fun performTransientPairing(): ByteArray {
    val pairHeaders = mapOf(
      "Connection" to "keep-alive",
      "X-Apple-HKP" to "4",
      "Content-Type" to "application/octet-stream",
    )
    // Some AirPlay 2 speakers respond 200 or 404 to /pair-pin-start; ignore non-fatal errors.
    runCatching {
      exchangeRaw("POST", "/pair-pin-start", "HTTP/1.1", USER_AGENT_PAIR, pairHeaders, ByteArray(0))
    }

    val m1 = HapTlv8.write(
      listOf(
        HapTlv8.TAG_METHOD to byteArrayOf(0x00),
        HapTlv8.TAG_SEQ_NO to byteArrayOf(0x01),
        HapTlv8.TAG_FLAGS to byteArrayOf(HapTlv8.FLAG_TRANSIENT_PAIRING.toByte()),
      ),
    )
    val respM2 = exchangeRaw("POST", "/pair-setup", "HTTP/1.1", USER_AGENT_PAIR, pairHeaders, m1)
    if (respM2.code !in 200..299) {
      error("AirPlay pairing step 1 failed (HTTP ${respM2.code}).")
    }
    val tlv2 = HapTlv8.read(respM2.body)
    if (tlv2.containsKey(HapTlv8.TAG_ERROR)) {
      val errCode = tlv2[HapTlv8.TAG_ERROR]?.firstOrNull()?.toInt() ?: -1
      error("AirPlay speaker rejected transient pairing (HAP error $errCode). Check speaker AirPlay settings.")
    }
    val salt = tlv2[HapTlv8.TAG_SALT] ?: error("AirPlay pairing response missing salt.")
    val serverPub = tlv2[HapTlv8.TAG_PUBLIC_KEY] ?: error("AirPlay pairing response missing public key.")

    val srp = Srp6aClient("Pair-Setup", "3939")
    val step2 = srp.computeStep2(serverPub, salt)
    val m3 = HapTlv8.write(
      listOf(
        HapTlv8.TAG_SEQ_NO to byteArrayOf(0x03),
        HapTlv8.TAG_PUBLIC_KEY to step2.clientPublic,
        HapTlv8.TAG_PROOF to step2.clientProof,
      ),
    )
    val respM4 = exchangeRaw("POST", "/pair-setup", "HTTP/1.1", USER_AGENT_PAIR, pairHeaders, m3)
    if (respM4.code !in 200..299) {
      error("AirPlay pairing step 2 failed (HTTP ${respM4.code}).")
    }
    val tlv4 = HapTlv8.read(respM4.body)
    if (tlv4.containsKey(HapTlv8.TAG_ERROR)) {
      val errCode = tlv4[HapTlv8.TAG_ERROR]?.firstOrNull()?.toInt() ?: -1
      error("AirPlay pairing verification failed (HAP error $errCode).")
    }
    return srp.sessionKey
  }

  private fun openEventChannel(port: Int, cipher: HapChaCha20) {
    var connected: Socket? = null
    var lastError: Throwable? = null
    for (attempt in 0 until 5) {
      try {
        val sock = Socket()
        sock.soTimeout = 1000
        sock.connect(InetSocketAddress(remoteHost, port), 2500)
        connected = sock
        break
      } catch (err: Throwable) {
        lastError = err
        Thread.sleep(250)
      }
    }
    val sock = connected ?: throw (lastError ?: IllegalStateException("Could not open AirPlay event channel."))
    eventSocket = sock
    val thread = Thread({
      runCatching {
        val input = BufferedInputStream(sock.getInputStream())
        val output = sock.getOutputStream()
        val pending = ByteArrayOutputStream()
        while (running.get() && !sock.isClosed) {
          val lenBytes = ByteArray(2)
          try {
            readFully(input, lenBytes)
          } catch (_: SocketTimeoutException) {
            continue
          }
          val plainLen = (lenBytes[0].toInt() and 0xFF) or ((lenBytes[1].toInt() and 0xFF) shl 8)
          if (plainLen <= 0 || plainLen > 65535) break
          val frame = ByteArray(plainLen + HapChaCha20.AUTH_TAG_LENGTH)
          readFully(input, frame)
          val plain = cipher.decryptRaw(frame, aad = lenBytes)
          pending.write(plain)
          val text = pending.toString(Charsets.ISO_8859_1.name())
          val headerEnd = text.indexOf("\r\n\r\n")
          if (headerEnd >= 0) {
            val headerPart = text.substring(0, headerEnd)
            val contentLen = headerPart.lineSequence()
              .firstOrNull { it.startsWith("Content-Length:", ignoreCase = true) }
              ?.substringAfter(':')?.trim()?.toIntOrNull() ?: 0
            val totalNeeded = headerEnd + 4 + contentLen
            val bytes = pending.toByteArray()
            if (bytes.size >= totalNeeded) {
              val reqCseq = headerPart.lineSequence()
                .firstOrNull { it.startsWith("CSeq:", ignoreCase = true) }
                ?.substringAfter(':')?.trim() ?: "0"
              val reply = "RTSP/1.0 200 OK\r\nContent-Length: 0\r\nCSeq: $reqCseq\r\n\r\n"
                .toByteArray(Charsets.US_ASCII)
              output.write(cipher.encryptHapFrames(reply))
              output.flush()
              pending.reset()
              if (bytes.size > totalNeeded) {
                pending.write(bytes, totalNeeded, bytes.size - totalNeeded)
              }
            }
          }
        }
      }
    }, "sonos-airplay-events")
    thread.isDaemon = true
    synchronized(threads) { threads.add(thread) }
    thread.start()
  }

  private fun startTimingThread(socket: DatagramSocket) {
    val thread = Thread({
      val buf = ByteArray(128)
      while (running.get() && !socket.isClosed) {
        try {
          val pkt = DatagramPacket(buf, buf.size)
          socket.receive(pkt)
          if (pkt.length < 32) continue
          val recvNtp = ntpNow()
          val recvSec = (recvNtp ushr 32).toInt()
          val recvFrac = (recvNtp and 0xFFFFFFFFL).toInt()
          val resp = ByteBuffer.allocate(32).order(ByteOrder.BIG_ENDIAN)
          resp.put(buf[0]) // proto
          resp.put((0x53 or 0x80).toByte()) // timing response
          resp.putShort(7)
          resp.putInt(0)
          resp.put(buf, 24, 8) // echo client's send time as reference time
          resp.putInt(recvSec)
          resp.putInt(recvFrac)
          resp.putInt(recvSec)
          resp.putInt(recvFrac)
          val bytes = resp.array()
          socket.send(DatagramPacket(bytes, bytes.size, pkt.address, pkt.port))
        } catch (_: SocketTimeoutException) {
          // Loop and check running flag.
        } catch (_: Throwable) {
          break
        }
      }
    }, "sonos-airplay-timing")
    thread.isDaemon = true
    synchronized(threads) { threads.add(thread) }
    thread.start()
  }

  private fun startControlThreads(socket: DatagramSocket, remoteAddr: InetAddress, remotePort: Int) {
    val syncThread = Thread({
      var first = true
      while (running.get() && !socket.isClosed) {
        runCatching {
          val head = headTs.get()
          val rtpTime = currentRtpTime()
          val ntp = tsToNtp(head, SAMPLE_RATE)
          val sec = (ntp ushr 32).toInt()
          val frac = (ntp and 0xFFFFFFFFL).toInt()
          val pkt = ByteBuffer.allocate(20).order(ByteOrder.BIG_ENDIAN)
          pkt.put((if (first) 0x90 else 0x80).toByte())
          pkt.put(0xD4.toByte())
          pkt.putShort(7)
          pkt.putInt((rtpTime - LATENCY_FRAMES).toInt())
          pkt.putInt(sec)
          pkt.putInt(frac)
          pkt.putInt(rtpTime.toInt())
          first = false
          val bytes = pkt.array()
          socket.send(DatagramPacket(bytes, bytes.size, remoteAddr, remotePort))
        }
        try {
          Thread.sleep(1000)
        } catch (_: InterruptedException) {
          break
        }
      }
    }, "sonos-airplay-sync")
    syncThread.isDaemon = true

    val retransmitThread = Thread({
      val buf = ByteArray(128)
      while (running.get() && !socket.isClosed) {
        try {
          val pkt = DatagramPacket(buf, buf.size)
          socket.receive(pkt)
          if (pkt.length >= 8 && (buf[1].toInt() and 0x7F) == 0x55) {
            val bb = ByteBuffer.wrap(buf, 4, 4).order(ByteOrder.BIG_ENDIAN)
            val lostSeq = bb.short.toInt() and 0xFFFF
            val lostCount = bb.short.toInt() and 0xFFFF
            for (i in 0 until lostCount.coerceAtMost(32)) {
              val seqKey = (lostSeq + i) and 0xFFFF
              val original = backlog[seqKey] ?: continue
              val resp = ByteArray(4 + original.size)
              resp[0] = 0x80.toByte()
              resp[1] = 0xD6.toByte()
              resp[2] = original[2]
              resp[3] = original[3]
              System.arraycopy(original, 0, resp, 4, original.size)
              socket.send(DatagramPacket(resp, resp.size, pkt.address, pkt.port))
            }
          }
        } catch (_: SocketTimeoutException) {
          // Recheck running.
        } catch (_: Throwable) {
          break
        }
      }
    }, "sonos-airplay-retransmit")
    retransmitThread.isDaemon = true

    synchronized(threads) {
      threads.add(syncThread)
      threads.add(retransmitThread)
    }
    syncThread.start()
    retransmitThread.start()
  }

  private fun startFeedbackThread() {
    val thread = Thread({
      while (running.get()) {
        try {
          Thread.sleep(2000)
        } catch (_: InterruptedException) {
          break
        }
        if (!running.get()) break
        runCatching {
          exchangeRtsp("POST", uri = "/feedback")
        }
      }
    }, "sonos-airplay-feedback")
    thread.isDaemon = true
    synchronized(threads) { threads.add(thread) }
    thread.start()
  }

  private fun exchangeRtsp(
    method: String,
    uri: String = rtspUri,
    contentType: String? = null,
    headers: Map<String, String> = emptyMap(),
    body: ByteArray = ByteArray(0),
  ): HttpResponse {
    val allHeaders = LinkedHashMap<String, String>()
    allHeaders["CSeq"] = cseq.getAndIncrement().toString()
    allHeaders["DACP-ID"] = dacpId
    allHeaders["Active-Remote"] = activeRemote.toString()
    allHeaders["Client-Instance"] = dacpId
    if (contentType != null) allHeaders["Content-Type"] = contentType
    allHeaders.putAll(headers)
    return exchangeRaw(method, uri, "RTSP/1.0", USER_AGENT_RTSP, allHeaders, body)
  }

  private fun exchangeRaw(
    method: String,
    uri: String,
    protocol: String,
    userAgent: String,
    headers: Map<String, String>,
    body: ByteArray,
  ): HttpResponse = synchronized(rtspLock) {
    val out = tcpOut ?: error("AirPlay TCP socket is closed.")
    val req = ByteArrayOutputStream()
    val head = buildString {
      append("$method $uri $protocol\r\n")
      append("User-Agent: $userAgent\r\n")
      for ((k, v) in headers) {
        append("$k: $v\r\n")
      }
      if (body.isNotEmpty() || headers.keys.none { it.equals("Content-Length", ignoreCase = true) }) {
        append("Content-Length: ${body.size}\r\n")
      }
      append("\r\n")
    }
    req.write(head.toByteArray(Charsets.US_ASCII))
    if (body.isNotEmpty()) req.write(body)

    val raw = req.toByteArray()
    val cipher = hapCipher
    if (cipher != null) {
      out.write(cipher.encryptHapFrames(raw))
    } else {
      out.write(raw)
    }
    out.flush()
    readResponse()
  }

  private fun readResponse(): HttpResponse {
    val statusLine = readPlainLine()
    val parts = statusLine.split(' ')
    val code = parts.getOrNull(1)?.toIntOrNull()
      ?: error("Invalid AirPlay response: $statusLine")
    val headers = LinkedHashMap<String, String>()
    while (true) {
      val line = readPlainLine()
      if (line.isEmpty()) break
      val idx = line.indexOf(':')
      if (idx > 0) {
        headers[line.substring(0, idx).trim().lowercase(Locale.US)] = line.substring(idx + 1).trim()
      }
    }
    val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
    val body = if (contentLength > 0) readPlainBytes(contentLength) else ByteArray(0)
    return HttpResponse(code, headers, body)
  }

  private fun readPlainLine(): String {
    val line = ByteArrayOutputStream()
    while (true) {
      val b = readPlainByte()
      if (b == '\n'.code) {
        val arr = line.toByteArray()
        val end = if (arr.isNotEmpty() && arr.last() == '\r'.code.toByte()) arr.size - 1 else arr.size
        return String(arr, 0, end, Charsets.ISO_8859_1)
      }
      line.write(b)
    }
  }

  private fun readPlainBytes(count: Int): ByteArray {
    val result = ByteArray(count)
    for (i in 0 until count) {
      result[i] = readPlainByte().toByte()
    }
    return result
  }

  private fun readPlainByte(): Int {
    val input = tcpIn ?: throw EOFException("Socket closed")
    val cipher = hapCipher
    if (cipher == null) {
      val b = input.read()
      if (b < 0) throw EOFException("AirPlay connection closed")
      return b
    }
    if (decryptedPos >= decryptedChunk.size) {
      val lenBytes = ByteArray(2)
      readFully(input, lenBytes)
      val plainLen = (lenBytes[0].toInt() and 0xFF) or ((lenBytes[1].toInt() and 0xFF) shl 8)
      if (plainLen <= 0 || plainLen > 65535) throw EOFException("Invalid HAP frame length $plainLen")
      val encrypted = ByteArray(plainLen + HapChaCha20.AUTH_TAG_LENGTH)
      readFully(input, encrypted)
      decryptedChunk = cipher.decryptRaw(encrypted, aad = lenBytes)
      decryptedPos = 0
    }
    return decryptedChunk[decryptedPos++].toInt() and 0xFF
  }

  private fun readFully(input: InputStream, dest: ByteArray) {
    var off = 0
    while (off < dest.size) {
      val n = input.read(dest, off, dest.size - off)
      if (n < 0) throw EOFException("Unexpected EOF from AirPlay speaker")
      off += n
    }
  }

  private fun encodeDmapMetadata(title: String, artist: String, album: String): ByteArray {
    val inner = ByteArrayOutputStream()
    fun writeTag(tag: String, value: String) {
      if (value.isBlank()) return
      val bytes = value.toByteArray(Charsets.UTF_8)
      inner.write(tag.toByteArray(Charsets.US_ASCII))
      inner.write(
        ByteBuffer.allocate(4).order(ByteOrder.BIG_ENDIAN).putInt(bytes.size).array(),
      )
      inner.write(bytes)
    }
    writeTag("minm", title)
    writeTag("asar", artist)
    writeTag("asal", album)
    val payload = inner.toByteArray()
    val container = ByteArrayOutputStream(8 + payload.size)
    container.write("mlit".toByteArray(Charsets.US_ASCII))
    container.write(ByteBuffer.allocate(4).order(ByteOrder.BIG_ENDIAN).putInt(payload.size).array())
    container.write(payload)
    return container.toByteArray()
  }
}
