package expo.modules.sonosnetwork

import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.VolumeProvider
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.os.SystemClock
import android.util.LruCache
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

data class MediaNotificationState(
  val title: String,
  val artist: String,
  val album: String,
  val speakerName: String,
  val artworkUrl: String?,
  val playbackState: String,
  val durationSec: Long,
  val positionSec: Long,
  val updatedAtMs: Long,
  val volume: Int,
  val muted: Boolean,
  val actions: Set<String>,
  val transportUrl: String?,
  val renderingUrl: String?,
  val groupRenderingUrl: String?,
  val useGroupRendering: Boolean,
  val origin: String?,
)

class MediaNotificationManager(
  private val context: Context,
  private val onNotificationUpdated: () -> Unit,
  private val onStopRequested: () -> Unit,
) {
  companion object {
    const val ACTION_PREVIOUS = "expo.modules.sonosnetwork.ACTION_MEDIA_PREVIOUS"
    const val ACTION_PLAY_PAUSE = "expo.modules.sonosnetwork.ACTION_MEDIA_PLAY_PAUSE"
    const val ACTION_NEXT = "expo.modules.sonosnetwork.ACTION_MEDIA_NEXT"

    private const val AV_TRANSPORT = "urn:schemas-upnp-org:service:AVTransport:1"
    private const val RENDERING = "urn:schemas-upnp-org:service:RenderingControl:1"
    private const val GROUP_RENDERING = "urn:schemas-upnp-org:service:GroupRenderingControl:1"
  }

  private val ioExecutor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
  private val mainHandler = Handler(Looper.getMainLooper())
  private val artCache = LruCache<String, Bitmap>(8)
  @Volatile private var pendingArtUrl: String? = null
  @Volatile private var currentState: MediaNotificationState? = null
  @Volatile private var session: MediaSession? = null
  @Volatile private var volumeProvider: VolumeProvider? = null
  @Volatile private var remoteVolumeAttached = false

  val hasState: Boolean
    get() = currentState != null

  val transportUrl: String?
    get() = currentState?.transportUrl

  fun update(state: MediaNotificationState, castingLive: Boolean) {
    currentState = state
    ensureSession()
    syncRemoteVolume(state.volume, enableRemote = !castingLive)
    applyToSession(state)
    if (!state.artworkUrl.isNullOrBlank() && artCache.get(state.artworkUrl) == null) {
      fetchArtworkAsync(state.artworkUrl)
    }
    onNotificationUpdated()
  }

  fun clear() {
    currentState = null
    pendingArtUrl = null
    releaseSession()
  }

  fun handleAction(action: String) {
    val state = currentState ?: return
    when (action) {
      ACTION_PREVIOUS -> sendTransport("Previous")
      ACTION_NEXT -> sendTransport("Next")
      ACTION_PLAY_PAUSE -> {
        if (state.playbackState == "PLAYING") {
          val pauseAction = if ("Pause" in state.actions) "Pause" else "Stop"
          sendTransport(pauseAction)
        } else {
          sendTransport("Play")
        }
      }
    }
  }

  fun buildNotification(
    channelId: String,
    castingLive: Boolean,
    servingLocal: Boolean,
  ): Notification {
    val state = currentState
    ensureSession()
    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(
        context,
        10,
        it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }

    val title = when {
      state != null && state.title.isNotBlank() -> state.title
      castingLive -> "Casting phone audio"
      servingLocal -> "Local music"
      state != null -> state.speakerName.ifBlank { "Sonos Remote" }
      else -> "Sonos Remote"
    }
    val subtitle = when {
      castingLive && state != null -> "${state.speakerName} · Live cast"
      castingLive -> "Casting phone audio to Sonos"
      state != null && state.artist.isNotBlank() -> state.artist
      state != null && state.speakerName.isNotBlank() -> state.speakerName
      servingLocal -> "Serving local music to Sonos"
      else -> "Connected to Sonos"
    }

    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(context, channelId)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(context)
    }

    builder
      .setSmallIcon(android.R.drawable.stat_sys_headset)
      .setContentTitle(title)
      .setContentText(subtitle)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setCategory(Notification.CATEGORY_TRANSPORT)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(castingLive || servingLocal || state?.playbackState == "PLAYING")
      .apply {
        if (contentIntent != null) setContentIntent(contentIntent)
        val art = state?.artworkUrl?.let { artCache.get(it) }
        if (art != null) setLargeIcon(art)
      }

    if (state != null && !state.speakerName.isBlank()) {
      builder.setSubText(state.speakerName)
    }

    val isPlaying = state?.playbackState == "PLAYING"
    val canPrev = state != null && "Previous" in state.actions
    val canNext = state != null && "Next" in state.actions

    val compactIndices = mutableListOf<Int>()
    var actionIndex = 0

    if (canPrev) {
      builder.addAction(
        Notification.Action.Builder(
          Icon.createWithResource(context, android.R.drawable.ic_media_previous),
          "Previous",
          servicePendingIntent(ACTION_PREVIOUS, 21),
        ).build(),
      )
      compactIndices.add(actionIndex++)
    }

    if (state != null) {
      val playPauseIcon = if (isPlaying) {
        android.R.drawable.ic_media_pause
      } else {
        android.R.drawable.ic_media_play
      }
      val playPauseLabel = if (isPlaying) "Pause" else "Play"
      builder.addAction(
        Notification.Action.Builder(
          Icon.createWithResource(context, playPauseIcon),
          playPauseLabel,
          servicePendingIntent(ACTION_PLAY_PAUSE, 22),
        ).build(),
      )
      compactIndices.add(actionIndex++)
    }

    if (canNext) {
      builder.addAction(
        Notification.Action.Builder(
          Icon.createWithResource(context, android.R.drawable.ic_media_next),
          "Next",
          servicePendingIntent(ACTION_NEXT, 23),
        ).build(),
      )
      compactIndices.add(actionIndex++)
    }

    if (castingLive || servingLocal) {
      builder.addAction(
        Notification.Action.Builder(
          Icon.createWithResource(context, android.R.drawable.ic_menu_close_clear_cancel),
          "Stop",
          servicePendingIntent(SonosCastService.ACTION_STOP, 24),
        ).build(),
      )
      if (compactIndices.size < 3) {
        compactIndices.add(actionIndex)
      }
    }

    val currentSession = session
    if (currentSession != null) {
      val style = Notification.MediaStyle().setMediaSession(currentSession.sessionToken)
      if (compactIndices.isNotEmpty()) {
        style.setShowActionsInCompactView(*compactIndices.take(3).toIntArray())
      }
      builder.style = style
    }

    return builder.build()
  }

  private fun servicePendingIntent(action: String, requestCode: Int): PendingIntent {
    val intent = Intent(context, SonosCastService::class.java).apply { this.action = action }
    return PendingIntent.getService(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  @Synchronized
  private fun ensureSession() {
    if (session != null) return
    val mediaSession = MediaSession(context, "SonosRemoteSession")
    mediaSession.setCallback(
      object : MediaSession.Callback() {
        override fun onPlay() {
          sendTransport("Play")
        }

        override fun onPause() {
          val state = currentState
          val pauseAction = if (state != null && "Pause" in state.actions) "Pause" else "Stop"
          sendTransport(pauseAction)
        }

        override fun onStop() {
          sendTransport("Stop")
          onStopRequested()
        }

        override fun onSkipToNext() {
          sendTransport("Next")
        }

        override fun onSkipToPrevious() {
          sendTransport("Previous")
        }

        override fun onSeekTo(pos: Long) {
          sendSeek((pos / 1000L).coerceAtLeast(0L))
        }
      },
      mainHandler,
    )
    mediaSession.isActive = true
    session = mediaSession
  }

  @Synchronized
  private fun releaseSession() {
    remoteVolumeAttached = false
    volumeProvider = null
    val active = session
    session = null
    if (active != null) {
      runCatching { active.isActive = false }
      runCatching { active.release() }
    }
  }

  private fun syncRemoteVolume(volume: Int, enableRemote: Boolean) {
    val active = session ?: return
    val clamped = volume.coerceIn(0, 100)
    if (!enableRemote) {
      if (remoteVolumeAttached) {
        remoteVolumeAttached = false
        volumeProvider = null
      }
      return
    }
    val existing = volumeProvider
    if (existing != null && remoteVolumeAttached) {
      if (existing.currentVolume != clamped) {
        runCatching { existing.currentVolume = clamped }
      }
      return
    }
    val provider = object : VolumeProvider(VOLUME_CONTROL_ABSOLUTE, 100, clamped) {
      override fun onSetVolumeTo(newVolume: Int) {
        val target = newVolume.coerceIn(0, 100)
        currentVolume = target
        sendVolume(target)
      }

      override fun onAdjustVolume(direction: Int) {
        if (direction == 0) return
        val step = if (direction > 0) 4 else -4
        val target = (currentVolume + step).coerceIn(0, 100)
        currentVolume = target
        sendVolume(target)
      }
    }
    volumeProvider = provider
    remoteVolumeAttached = true
    runCatching { active.setPlaybackToRemote(provider) }
  }

  private fun applyToSession(state: MediaNotificationState) {
    val active = session ?: return
    val metaBuilder = MediaMetadata.Builder()
      .putString(
        MediaMetadata.METADATA_KEY_TITLE,
        state.title.ifBlank { state.speakerName.ifBlank { "Sonos Remote" } },
      )
      .putString(
        MediaMetadata.METADATA_KEY_ARTIST,
        state.artist.ifBlank { state.speakerName },
      )
      .putString(
        MediaMetadata.METADATA_KEY_ALBUM,
        state.album.ifBlank { state.speakerName },
      )
    if (state.durationSec > 0L) {
      metaBuilder.putLong(MediaMetadata.METADATA_KEY_DURATION, state.durationSec * 1000L)
    }
    val cachedArt = state.artworkUrl?.let { artCache.get(it) }
    if (cachedArt != null) {
      metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, cachedArt)
    }
    active.setMetadata(metaBuilder.build())

    val pbState = when (state.playbackState) {
      "PLAYING" -> PlaybackState.STATE_PLAYING
      "PAUSED_PLAYBACK" -> PlaybackState.STATE_PAUSED
      "TRANSITIONING" -> PlaybackState.STATE_BUFFERING
      "STOPPED" -> PlaybackState.STATE_STOPPED
      else -> PlaybackState.STATE_PAUSED
    }
    val speed = if (pbState == PlaybackState.STATE_PLAYING) 1.0f else 0.0f
    var actions = PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP
    if ("Play" in state.actions || pbState != PlaybackState.STATE_PLAYING) {
      actions = actions or PlaybackState.ACTION_PLAY
    }
    if ("Pause" in state.actions || "Stop" in state.actions) {
      actions = actions or PlaybackState.ACTION_PAUSE
    }
    if ("Previous" in state.actions) {
      actions = actions or PlaybackState.ACTION_SKIP_TO_PREVIOUS
    }
    if ("Next" in state.actions) {
      actions = actions or PlaybackState.ACTION_SKIP_TO_NEXT
    }
    if (state.durationSec > 0L && ("Seek" in state.actions || "X_DLNA_SeekTime" in state.actions)) {
      actions = actions or PlaybackState.ACTION_SEEK_TO
    }

    val ageMs = (System.currentTimeMillis() - state.updatedAtMs).coerceIn(0L, 10_000L)
    val updateTime = (SystemClock.elapsedRealtime() - ageMs).coerceAtLeast(0L)
    val playbackState = PlaybackState.Builder()
      .setActions(actions)
      .setState(pbState, state.positionSec * 1000L, speed, updateTime)
      .build()
    active.setPlaybackState(playbackState)
  }

  private fun fetchArtworkAsync(artUrl: String) {
    if (pendingArtUrl == artUrl) return
    pendingArtUrl = artUrl
    ioExecutor.execute {
      try {
        val bytes = if (artUrl.startsWith("data:image/", ignoreCase = true)) {
          val base64Part = artUrl.substringAfter("base64,", "")
          if (base64Part.isEmpty()) return@execute
          Base64.decode(base64Part, Base64.DEFAULT)
        } else {
          val uri = URI(artUrl)
          if (uri.scheme != "http" && uri.scheme != "https") return@execute
          val connection = (URL(artUrl).openConnection() as HttpURLConnection).apply {
            connectTimeout = 3500
            readTimeout = 3500
            instanceFollowRedirects = true
          }
          try {
            if (connection.responseCode !in 200..299) return@execute
            val raw = ByteArrayOutputStream()
            connection.inputStream.use { input ->
              val buf = ByteArray(16 * 1024)
              var total = 0
              while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                total += read
                if (total > 4 * 1024 * 1024) return@execute
                raw.write(buf, 0, read)
              }
            }
            raw.toByteArray()
          } finally {
            connection.disconnect()
          }
        }
        val bitmap = decodeScaledBitmap(bytes, 512) ?: return@execute
        artCache.put(artUrl, bitmap)
        mainHandler.post {
          val latest = currentState
          if (latest != null && latest.artworkUrl == artUrl) {
            applyToSession(latest)
            onNotificationUpdated()
          }
        }
      } catch (_: Throwable) {
        // Artwork is optional; keep notification responsive without it.
      } finally {
        if (pendingArtUrl == artUrl) pendingArtUrl = null
      }
    }
  }

  private fun decodeScaledBitmap(bytes: ByteArray, maxSize: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
    while (maxDim / sample > maxSize * 2) {
      sample *= 2
    }
    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
  }

  private fun sendTransport(action: String) {
    val state = currentState ?: return
    val optimistic = when (action) {
      "Play" -> state.copy(playbackState = "PLAYING", updatedAtMs = System.currentTimeMillis())
      "Pause" -> state.copy(playbackState = "PAUSED_PLAYBACK", updatedAtMs = System.currentTimeMillis())
      "Stop" -> state.copy(playbackState = "STOPPED", updatedAtMs = System.currentTimeMillis())
      "Next", "Previous" -> state.copy(positionSec = 0L, updatedAtMs = System.currentTimeMillis())
      else -> state
    }
    currentState = optimistic
    applyToSession(optimistic)
    onNotificationUpdated()

    if (WebAudioCastManager.isCasting && action != "Stop") {
      WebAudioCastManager.controlTransport(action)
      return
    }

    val url = state.transportUrl ?: return
    val args = if (action == "Play") {
      mapOf("InstanceID" to "0", "Speed" to "1")
    } else {
      mapOf("InstanceID" to "0")
    }
    ioExecutor.execute {
      runCatching { postSoap(url, AV_TRANSPORT, action, args) }
      scheduleBackgroundRefresh(if (action == "Next" || action == "Previous") 450L else 280L)
    }
  }

  private fun sendSeek(seconds: Long) {
    val state = currentState ?: return
    val clamped = if (state.durationSec > 0L) seconds.coerceIn(0L, state.durationSec) else seconds.coerceAtLeast(0L)
    val optimistic = state.copy(positionSec = clamped, updatedAtMs = System.currentTimeMillis())
    currentState = optimistic
    applyToSession(optimistic)
    onNotificationUpdated()

    if (WebAudioCastManager.isCasting) {
      WebAudioCastManager.seekTo(clamped.toDouble())
      return
    }

    val url = state.transportUrl ?: return
    val target = formatClock(clamped)
    ioExecutor.execute {
      runCatching {
        postSoap(
          url,
          AV_TRANSPORT,
          "Seek",
          mapOf("InstanceID" to "0", "Unit" to "REL_TIME", "Target" to target),
        )
      }
      scheduleBackgroundRefresh(350L)
    }
  }

  private fun sendVolume(volume: Int) {
    val state = currentState ?: return
    val clamped = volume.coerceIn(0, 100)
    currentState = state.copy(volume = clamped)
    ioExecutor.execute {
      runCatching {
        if (state.useGroupRendering && !state.groupRenderingUrl.isNullOrBlank()) {
          postSoap(
            state.groupRenderingUrl,
            GROUP_RENDERING,
            "SetGroupVolume",
            mapOf("InstanceID" to "0", "DesiredVolume" to clamped.toString()),
          )
        } else if (!state.renderingUrl.isNullOrBlank()) {
          postSoap(
            state.renderingUrl,
            RENDERING,
            "SetVolume",
            mapOf("InstanceID" to "0", "Channel" to "Master", "DesiredVolume" to clamped.toString()),
          )
        }
      }
    }
  }

  private fun scheduleBackgroundRefresh(delayMs: Long) {
    ioExecutor.schedule({
      val state = currentState ?: return@schedule
      val transportUrl = state.transportUrl ?: return@schedule
      runCatching {
        val transportXml = postSoap(transportUrl, AV_TRANSPORT, "GetTransportInfo", mapOf("InstanceID" to "0"))
        val posXml = postSoap(transportUrl, AV_TRANSPORT, "GetPositionInfo", mapOf("InstanceID" to "0"))
        val nextPb = extractTag(transportXml, "CurrentTransportState").ifBlank { state.playbackState }
        val relSec = parseClock(extractTag(posXml, "RelTime"))
        val durSec = parseClock(extractTag(posXml, "TrackDuration"))
        val rawMeta = unescapeXml(extractTag(posXml, "TrackMetaData"))
        val trackUri = extractTag(posXml, "TrackURI")
        val nextTitle = extractTag(rawMeta, "dc:title").ifBlank { state.title }
        val nextArtist = extractTag(rawMeta, "dc:creator")
          .ifBlank { extractTag(rawMeta, "upnp:artist") }
          .ifBlank { state.artist }
        val nextAlbum = extractTag(rawMeta, "upnp:album").ifBlank { state.album }
        val rawArt = extractTag(rawMeta, "upnp:albumArtURI")
        val resolvedArt = deriveLocalTrackArtwork(trackUri)
          ?: resolveArtwork(rawArt, state.origin)
          ?: state.artworkUrl
        val didlDuration = parseResDuration(rawMeta)
        val updated = state.copy(
          title = nextTitle,
          artist = nextArtist,
          album = nextAlbum,
          artworkUrl = resolvedArt,
          playbackState = nextPb,
          positionSec = relSec,
          durationSec = if (durSec > 0L) durSec else if (didlDuration > 0L) didlDuration else state.durationSec,
          updatedAtMs = System.currentTimeMillis(),
        )
        mainHandler.post {
          if (currentState != null) {
            currentState = updated
            applyToSession(updated)
            if (!resolvedArt.isNullOrBlank() && artCache.get(resolvedArt) == null) {
              fetchArtworkAsync(resolvedArt)
            }
            onNotificationUpdated()
          }
        }
      }
    }, delayMs, TimeUnit.MILLISECONDS)
  }

  private fun postSoap(
    endpoint: String,
    service: String,
    action: String,
    args: Map<String, String>,
  ): String {
    val body = buildString {
      append("<?xml version=\"1.0\" encoding=\"utf-8\"?>")
      append("<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" ")
      append("s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body>")
      append("<u:$action xmlns:u=\"$service\">")
      for ((k, v) in args) {
        append("<$k>${escapeXml(v)}</$k>")
      }
      append("</u:$action></s:Body></s:Envelope>")
    }.toByteArray(Charsets.UTF_8)

    val connection = (URL(endpoint).openConnection() as HttpURLConnection).apply {
      requestMethod = "POST"
      connectTimeout = 3500
      readTimeout = 3500
      doOutput = true
      setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"")
      setRequestProperty("SOAPACTION", "\"$service#$action\"")
    }
    return try {
      connection.outputStream.use { it.write(body) }
      val stream = if (connection.responseCode in 200..299) connection.inputStream else connection.errorStream
      stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
    } finally {
      connection.disconnect()
    }
  }

  private fun escapeXml(value: String): String = value
    .replace("&", "&amp;")
    .replace("<", "&lt;")
    .replace(">", "&gt;")
    .replace("\"", "&quot;")
    .replace("'", "&apos;")

  private fun unescapeXml(value: String): String = value
    .replace("&lt;", "<")
    .replace("&gt;", ">")
    .replace("&quot;", "\"")
    .replace("&apos;", "'")
    .replace("&amp;", "&")

  private fun extractTag(xml: String, tag: String): String {
    val startTag = "<$tag"
    val startIdx = xml.indexOf(startTag)
    if (startIdx < 0) return ""
    val contentStart = xml.indexOf('>', startIdx)
    if (contentStart < 0) return ""
    val endIdx = xml.indexOf("</$tag>", contentStart + 1)
    if (endIdx < 0) return ""
    return unescapeXml(xml.substring(contentStart + 1, endIdx).trim())
  }

  private fun parseResDuration(didl: String): Long {
    val match = Regex("duration=\"([^\"]+)\"").find(didl) ?: return 0L
    return parseClock(match.groupValues[1])
  }

  private fun parseClock(value: String): Long {
    val match = Regex("^(\\d+):([0-5]\\d):([0-5]\\d)(?:\\.\\d+)?$").find(value.trim()) ?: return 0L
    return match.groupValues[1].toLong() * 3600L +
      match.groupValues[2].toLong() * 60L +
      match.groupValues[3].toLong()
  }

  private fun formatClock(seconds: Long): String {
    val s = seconds.coerceAtLeast(0L)
    return "%02d:%02d:%02d".format(s / 3600L, (s / 60L) % 60L, s % 60L)
  }

  private fun deriveLocalTrackArtwork(trackUri: String): String? {
    if (trackUri.isBlank()) return null
    val uri = runCatching { URI(trackUri) }.getOrNull() ?: return null
    if (uri.scheme != "http" || uri.host.isNullOrBlank()) return null
    val match = Regex("^(/s/[a-f0-9]+)/track/(\\d+)\\.[a-z0-9]+$", RegexOption.IGNORE_CASE)
      .matchEntire(uri.path.orEmpty()) ?: return null
    val portPart = if (uri.port > 0) ":${uri.port}" else ""
    return "http://${uri.host}$portPart${match.groupValues[1]}/art/${match.groupValues[2]}.jpg"
  }

  private fun resolveArtwork(raw: String, origin: String?): String? {
    if (raw.isBlank()) return null
    return runCatching {
      val resolved = if (raw.startsWith("http://") || raw.startsWith("https://")) {
        URI(raw)
      } else if (!origin.isNullOrBlank()) {
        URI(origin).resolve(raw)
      } else {
        return null
      }
      resolved.toString()
    }.getOrNull()
  }
}
