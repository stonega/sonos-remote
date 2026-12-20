package expo.modules.sonosnetwork

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.media.projection.MediaProjectionManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URI
import java.net.URL
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

object SonosCastController {
  @Volatile private var server: LocalMediaServer? = null
  @Volatile private var capture: AudioCaptureEngine? = null
  @Volatile private var mediaNotification: MediaNotificationManager? = null
  @Volatile private var serviceRunning = false
  @Volatile private var pendingResultCode: Int = Activity.RESULT_CANCELED
  @Volatile private var pendingResultData: Intent? = null
  @Volatile private var pendingFuture: CompletableFuture<Map<String, Any>>? = null
  @Volatile private var activeMode: String = "idle"
  @Volatile private var activeLabel: String = ""
  @Volatile private var appContextRef: Context? = null
  @Volatile private var savedPhoneMusicVolume: Int? = null
  @Volatile private var castTransportUrl: String? = null
  @Volatile private var castTitle: String = "Phone Audio"
  @Volatile private var castArtist: String = "YouTube & Apps"
  @Volatile private var castArtworkUrl: String? = null
  private val watchdogExecutor = Executors.newSingleThreadScheduledExecutor { runnable ->
    Thread(runnable, "sonos-cast-watchdog").apply { isDaemon = true }
  }
  @Volatile private var watchdogFuture: ScheduledFuture<*>? = null
  @Volatile private var zeroListenersSinceMs: Long = 0L
  @Volatile private var lastReattachAttemptMs: Long = 0L
  @Volatile private var reattachAttempts: Int = 0
  @Volatile private var initialBindGraceUntilMs: Long = 0L

  fun setCastTarget(
    transportUrl: String?,
    title: String?,
    artist: String?,
    artworkUrl: String?,
  ) {
    val safeUrl = transportUrl?.takeIf { isPrivateLanHttpUrl(it) }
    castTransportUrl = safeUrl
    if (!title.isNullOrBlank()) castTitle = title
    if (!artist.isNullOrBlank()) castArtist = artist
    castArtworkUrl = artworkUrl?.takeIf { it.isNotBlank() }
    initialBindGraceUntilMs = SystemClock.elapsedRealtime() + 4_500L
    zeroListenersSinceMs = 0L
    reattachAttempts = 0
  }

  private fun startWatchdog() {
    synchronized(this) {
      if (watchdogFuture?.isCancelled == false && watchdogFuture?.isDone == false) return
      zeroListenersSinceMs = 0L
      reattachAttempts = 0
      initialBindGraceUntilMs = SystemClock.elapsedRealtime() + 4_500L
      watchdogFuture = watchdogExecutor.scheduleWithFixedDelay(
        { runCatching { checkLiveStreamHealth() } },
        2_500L,
        2_500L,
        TimeUnit.MILLISECONDS,
      )
    }
  }

  private fun stopWatchdog() {
    synchronized(this) {
      watchdogFuture?.cancel(false)
      watchdogFuture = null
      zeroListenersSinceMs = 0L
      reattachAttempts = 0
    }
  }

  private fun checkLiveStreamHealth() {
    val cap = capture
    val srv = server
    val liveCast = cap?.isRunning == true
    val webCast = !liveCast && WebAudioCastManager.isCasting
    if (!liveCast && !webCast) {
      stopWatchdog()
      return
    }

    // Force-close any half-open zombie TCP socket whose write has stalled for > 6 seconds.
    srv?.closeStalledLiveSockets(6_000L)

    val listeners = if (liveCast) cap!!.listenerCount else WebAudioCastManager.listenerCount
    val now = SystemClock.elapsedRealtime()
    if (listeners > 0) {
      zeroListenersSinceMs = 0L
      reattachAttempts = 0
      return
    }
    if (webCast && !(WebAudioCastManager.hasRecentAudio || WebAudioCastManager.isPlaying)) {
      zeroListenersSinceMs = 0L
      return
    }
    if (now < initialBindGraceUntilMs) return
    if (zeroListenersSinceMs == 0L) {
      zeroListenersSinceMs = now
      return
    }
    if (now - zeroListenersSinceMs < 2_400L) return

    val backoffMs = minOf(12_000L, 3_000L + reattachAttempts * 2_000L)
    if (now - lastReattachAttemptMs < backoffMs) return

    val transportUrl = castTransportUrl ?: mediaNotification?.transportUrl
    if (transportUrl.isNullOrBlank() || !isPrivateLanHttpUrl(transportUrl)) return
    val streamUrl = runCatching {
      if (liveCast) srv?.liveStreamUrl() else srv?.webStreamUrl()
    }.getOrNull()
    if (streamUrl.isNullOrBlank()) return

    lastReattachAttemptMs = now
    reattachAttempts = (reattachAttempts + 1).coerceAtMost(10)

    // Check Sonos state first so we never hijack Sonos if the user switched to another source.
    val transportXml = postAvTransportSoap(
      transportUrl,
      "GetTransportInfo",
      mapOf("InstanceID" to "0"),
    ) ?: return
    val state = extractXmlTag(transportXml, "CurrentTransportState")
    val posXml = postAvTransportSoap(
      transportUrl,
      "GetPositionInfo",
      mapOf("InstanceID" to "0"),
    )
    val trackUri = posXml?.let { extractXmlTag(it, "TrackURI") }.orEmpty()
    if (state == "PLAYING" && trackUri.isNotBlank() && !trackUri.contains("/s/")) {
      return
    }
    // Re-check active state after network I/O so we never reattach right after user clicks Stop.
    if (liveCast && capture?.isRunning != true) return
    if (webCast && !WebAudioCastManager.isCasting) return

    val artwork = if (webCast) {
      runCatching { srv?.liveArtworkUrl() }.getOrNull()?.takeIf { it.isNotBlank() } ?: castArtworkUrl
    } else {
      null
    }
    val didl = buildLiveStreamDidl(
      uri = streamUrl,
      title = castTitle.ifBlank { if (webCast) "YouTube" else "Phone Audio" },
      artist = castArtist.ifBlank { if (webCast) "Web audio" else "YouTube & Apps" },
      artwork = artwork,
    )
    val setOk = postAvTransportSoap(
      transportUrl,
      "SetAVTransportURI",
      mapOf(
        "InstanceID" to "0",
        "CurrentURI" to streamUrl,
        "CurrentURIMetaData" to didl,
      ),
    ) != null
    if (setOk) {
      postAvTransportSoap(
        transportUrl,
        "Play",
        mapOf("InstanceID" to "0", "Speed" to "1"),
      )
      zeroListenersSinceMs = 0L
    }
  }

  private fun isPrivateLanHttpUrl(rawUrl: String): Boolean {
    return runCatching {
      val uri = URI(rawUrl)
      if (uri.scheme != "http" || uri.host.isNullOrBlank()) return false
      val addr = InetAddress.getByName(uri.host)
      LocalMediaServer.isPrivateIpv4(addr)
    }.getOrDefault(false)
  }

  private fun postAvTransportSoap(
    endpoint: String,
    action: String,
    args: Map<String, String>,
  ): String? {
    val service = "urn:schemas-upnp-org:service:AVTransport:1"
    val body = buildString {
      append("<?xml version=\"1.0\" encoding=\"utf-8\"?>")
      append("<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">")
      append("<s:Body><u:$action xmlns:u=\"$service\">")
      for ((key, value) in args) {
        append("<$key>${escapeSoapXml(value)}</$key>")
      }
      append("</u:$action></s:Body></s:Envelope>")
    }.toByteArray(Charsets.UTF_8)
    val connection = (URL(endpoint).openConnection() as? HttpURLConnection) ?: return null
    return try {
      connection.requestMethod = "POST"
      connection.connectTimeout = 2_500
      connection.readTimeout = 2_500
      connection.doOutput = true
      connection.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"")
      connection.setRequestProperty("SOAPACTION", "\"$service#$action\"")
      connection.outputStream.use { it.write(body) }
      val code = connection.responseCode
      val stream = if (code in 200..299) connection.inputStream else connection.errorStream
      val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
      if (code in 200..299) text else null
    } catch (_: Throwable) {
      null
    } finally {
      connection.disconnect()
    }
  }

  private fun buildLiveStreamDidl(
    uri: String,
    title: String,
    artist: String,
    artwork: String?,
  ): String {
    val protocolInfo =
      "http-get:*:audio/wav:DLNA.ORG_PN=WAV;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000"
    val artTag = if (!artwork.isNullOrBlank()) {
      "<upnp:albumArtURI>${escapeSoapXml(artwork)}</upnp:albumArtURI>"
    } else {
      ""
    }
    return "<DIDL-Lite xmlns:dc=\"http://purl.org/dc/elements/1.1/\" " +
      "xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\" " +
      "xmlns:r=\"urn:schemas-rinconnetworks-com:metadata-1-0/\" " +
      "xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\">" +
      "<item id=\"phone-live-cast\" parentID=\"-1\" restricted=\"true\">" +
      "<dc:title>${escapeSoapXml(title)}</dc:title>" +
      "<dc:creator>${escapeSoapXml(artist)}</dc:creator>" +
      artTag +
      "<upnp:class>object.item.audioItem.musicTrack</upnp:class>" +
      "<res protocolInfo=\"$protocolInfo\">${escapeSoapXml(uri)}</res>" +
      "</item></DIDL-Lite>"
  }

  private fun escapeSoapXml(value: String): String {
    return buildString(value.length + 16) {
      for (ch in value) {
        when (ch) {
          '&' -> append("&amp;")
          '<' -> append("&lt;")
          '>' -> append("&gt;")
          '"' -> append("&quot;")
          '\'' -> append("&apos;")
          else -> append(ch)
        }
      }
    }
  }

  private fun extractXmlTag(xml: String, tag: String): String {
    val open = "<$tag>"
    val close = "</$tag>"
    val start = xml.indexOf(open)
    if (start < 0) return ""
    val end = xml.indexOf(close, start + open.length)
    if (end < 0) return ""
    return xml.substring(start + open.length, end).trim()
  }

  private fun silencePhoneMediaVolume(context: Context) {
    runCatching {
      val audioManager = context.applicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        ?: return
      val current = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
      if (savedPhoneMusicVolume == null && current > 0) {
        savedPhoneMusicVolume = current
      }
      if (current > 0) {
        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, 0, 0)
      }
    }
  }

  private fun restorePhoneMediaVolume(context: Context? = null) {
    val saved = savedPhoneMusicVolume ?: return
    savedPhoneMusicVolume = null
    val ctx = context?.applicationContext ?: appContextRef ?: return
    runCatching {
      val audioManager = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
      // Only restore if the phone is still at 0 so manual volume changes during casting are respected.
      if (audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) == 0) {
        val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, saved.coerceIn(0, max), 0)
      }
    }
  }

  @Synchronized
  fun ensureInitialized(context: Context) {
    val appContext = context.applicationContext
    appContextRef = appContext
    if (capture == null) {
      capture = AudioCaptureEngine {
        restorePhoneMediaVolume(appContext)
        if (!WebAudioCastManager.isCasting) {
          stopWatchdog()
        }
        activeMode = if (server?.isRunning == true) "local" else "idle"
        if (activeMode == "idle" && mediaNotification?.hasState != true) {
          appContext.stopService(Intent(appContext, SonosCastService::class.java))
        } else if (serviceRunning) {
          refreshNotification(appContext)
        }
      }
    }
    if (server == null) {
      server = LocalMediaServer(appContext, capture!!)
    }
    WebAudioCastManager.onMetadataChanged = { artworkJpeg ->
      server?.setLiveArtwork(artworkJpeg)
    }
    if (mediaNotification == null) {
      mediaNotification = MediaNotificationManager(
        context = appContext,
        onNotificationUpdated = {
          if (serviceRunning) {
            refreshNotification(appContext)
          }
        },
        onStopRequested = {
          if (server?.isRunning != true &&
            capture?.isRunning != true &&
            !WebAudioCastManager.isCasting
          ) {
            clearMediaNotification(appContext)
          }
        },
      )
    }
  }

  fun ensureArtworkPreviewBaseUrl(context: Context): String {
    ensureInitialized(context)
    return server!!.ensureStarted()
  }

  fun startLocalMedia(context: Context, label: String): Map<String, Any> {
    ensureInitialized(context)
    // Mutual exclusion: starting local music stops web casting and live system audio casting.
    if (WebAudioCastManager.isCasting) {
      WebAudioCastManager.setCasting(context, enabled = false, pauseOnStop = true)
    }
    if (capture?.isRunning == true) {
      capture?.stop()
      restorePhoneMediaVolume(context)
    }
    stopWatchdog()
    return startLocalMediaInternal(context, label)
  }

  private fun startLocalMediaInternal(context: Context, label: String): Map<String, Any> {
    ensureInitialized(context)
    val future = CompletableFuture<Map<String, Any>>()
    synchronized(this) {
      pendingFuture?.completeExceptionally(IllegalStateException("Superseded by a newer request."))
      pendingFuture = future
      activeLabel = label
    }
    val intent = Intent(context.applicationContext, SonosCastService::class.java).apply {
      action = SonosCastService.ACTION_START_LOCAL
      putExtra(SonosCastService.EXTRA_LABEL, label)
    }
    ContextCompat.startForegroundService(context.applicationContext, intent)
    return future.get(8, TimeUnit.SECONDS)
  }

  fun startLiveCastAsync(
    context: Context,
    resultCode: Int,
    data: Intent,
    label: String,
    onResult: (Result<Map<String, Any>>) -> Unit,
  ) {
    ensureInitialized(context)
    val future = CompletableFuture<Map<String, Any>>()
    future.whenComplete { value, error ->
      if (error != null) {
        val cause = error.cause ?: error
        onResult(Result.failure(cause))
      } else {
        onResult(Result.success(value))
      }
    }
    synchronized(this) {
      pendingFuture?.completeExceptionally(IllegalStateException("Superseded by a newer request."))
      pendingFuture = future
      pendingResultCode = resultCode
      pendingResultData = data
      activeLabel = label
    }
    val intent = Intent(context.applicationContext, SonosCastService::class.java).apply {
      action = SonosCastService.ACTION_START_CAST
      putExtra(SonosCastService.EXTRA_LABEL, label)
    }
    try {
      ContextCompat.startForegroundService(context.applicationContext, intent)
    } catch (error: Throwable) {
      completePendingError(error)
    }
  }

  fun stopLiveCast(context: Context): Map<String, Any> {
    capture?.stop()
    restorePhoneMediaVolume(context)
    if (!WebAudioCastManager.isCasting) {
      stopWatchdog()
    }
    if (activeMode == "cast") {
      activeMode = if (server?.isRunning == true) "local" else "idle"
    }
    if (server?.isRunning == true || mediaNotification?.hasState == true) {
      val intent = Intent(context.applicationContext, SonosCastService::class.java).apply {
        action = SonosCastService.ACTION_DOWNGRADE_LOCAL
      }
      runCatching { ContextCompat.startForegroundService(context.applicationContext, intent) }
    } else {
      stopAll(context)
    }
    return status()
  }

  fun startWebAudioCast(context: Context, label: String): Map<String, Any> {
    ensureInitialized(context)
    if (capture?.isRunning == true) {
      capture?.stop()
      restorePhoneMediaVolume(context)
    }
    WebAudioCastManager.setCasting(context, enabled = true, pauseOnStop = false)
    // Fetch YouTube/web artwork on the phone so Sonos can load it from local LAN without external internet access.
    val artJpeg = runCatching { WebAudioCastManager.fetchCurrentArtworkJpeg() }.getOrNull()
    server?.setLiveArtwork(artJpeg)
    val result = startLocalMediaInternal(context, label.ifBlank { "Casting web audio to Sonos" })
    activeMode = "web-cast"
    startWatchdog()
    return result
  }

  fun stopWebAudioCast(context: Context): Map<String, Any> {
    WebAudioCastManager.setCasting(context, enabled = false, pauseOnStop = true)
    if (capture?.isRunning != true) {
      stopWatchdog()
    }
    if (activeMode == "web-cast") {
      activeMode = if (server?.isRunning == true) "local" else "idle"
    }
    if (server?.isRunning == true || mediaNotification?.hasState == true) {
      if (serviceRunning) refreshNotification(context.applicationContext)
    } else {
      stopAll(context)
    }
    return status()
  }

  fun stopAll(context: Context) {
    stopWatchdog()
    WebAudioCastManager.stopAll()
    capture?.stop()
    restorePhoneMediaVolume(context)
    server?.stop()
    mediaNotification?.clear()
    activeMode = "idle"
    activeLabel = ""
    synchronized(this) {
      pendingResultData = null
      pendingResultCode = Activity.RESULT_CANCELED
    }
    context.applicationContext.stopService(Intent(context.applicationContext, SonosCastService::class.java))
  }

  fun updateMediaNotification(
    context: Context,
    state: MediaNotificationState,
    allowStartService: Boolean,
  ) {
    val appContext = context.applicationContext
    ensureInitialized(appContext)
    if (!state.transportUrl.isNullOrBlank() && isPrivateLanHttpUrl(state.transportUrl)) {
      castTransportUrl = state.transportUrl
    }
    val castingLive = capture?.isRunning == true
    mediaNotification!!.update(state, castingLive)
    if (serviceRunning) {
      refreshNotification(appContext)
    } else if (allowStartService) {
      val intent = Intent(appContext, SonosCastService::class.java).apply {
        action = SonosCastService.ACTION_START_MEDIA_CONTROLS
      }
      runCatching { ContextCompat.startForegroundService(appContext, intent) }
    }
  }

  fun clearMediaNotification(context: Context) {
    val appContext = context.applicationContext
    mediaNotification?.clear()
    if (server?.isRunning != true &&
      capture?.isRunning != true &&
      !WebAudioCastManager.isCasting
    ) {
      appContext.stopService(Intent(appContext, SonosCastService::class.java))
    } else if (serviceRunning) {
      refreshNotification(appContext)
    }
  }

  fun handleMediaAction(action: String) {
    mediaNotification?.handleAction(action)
  }

  fun status(): Map<String, Any> {
    val srv = server
    val cap = capture
    val webCasting = WebAudioCastManager.isCasting
    val running = srv?.isRunning == true || webCasting
    val casting = cap?.isRunning == true
    val baseUrl = if (srv?.isRunning == true) runCatching { srv.baseUrl() }.getOrDefault("") else ""
    val streamUrl = if (srv?.isRunning == true && casting) {
      runCatching { srv.liveStreamUrl() }.getOrDefault("")
    } else {
      ""
    }
    val webStreamUrl = if (srv?.isRunning == true && webCasting) {
      runCatching { srv.webStreamUrl() }.getOrDefault("")
    } else {
      ""
    }
    val liveArtUrl = if (srv?.isRunning == true && (casting || webCasting)) {
      runCatching { srv.liveArtworkUrl() }.getOrDefault("")
    } else {
      ""
    }
    return mapOf(
      "running" to running,
      "casting" to casting,
      "webCasting" to webCasting,
      "mode" to if (casting) "cast" else if (webCasting) "web" else if (running) "local" else "idle",
      "baseUrl" to baseUrl,
      "streamUrl" to streamUrl,
      "webStreamUrl" to webStreamUrl,
      "liveArtUrl" to liveArtUrl,
      "listeners" to (cap?.listenerCount ?: 0),
      "captureSupported" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q),
    )
  }

  internal fun buildActiveNotification(context: Context, fallbackText: String): Notification {
    ensureInitialized(context)
    val castingLive = capture?.isRunning == true
    val servingLocal = server?.isRunning == true
    val manager = mediaNotification
    if (manager != null && manager.hasState) {
      return manager.buildNotification(
        channelId = SonosCastService.CHANNEL_ID,
        castingLive = castingLive,
        servingLocal = servingLocal,
      )
    }
    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(
        context,
        0,
        it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }
    val stopIntent = PendingIntent.getService(
      context,
      1,
      Intent(context, SonosCastService::class.java).apply { action = SonosCastService.ACTION_STOP },
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    return NotificationCompat.Builder(context, SonosCastService.CHANNEL_ID)
      .setSmallIcon(android.R.drawable.stat_sys_headset)
      .setContentTitle("Sonos Remote")
      .setContentText(fallbackText)
      .setOngoing(true)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .apply { if (contentIntent != null) setContentIntent(contentIntent) }
      .addAction(android.R.drawable.ic_media_pause, "Stop", stopIntent)
      .build()
  }

  private fun refreshNotification(context: Context) {
    runCatching {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val label = activeLabel.ifBlank { "Connected to Sonos" }
      manager.notify(SonosCastService.NOTIFICATION_ID, buildActiveNotification(context, label))
    }
  }

  internal fun markServiceRunning(running: Boolean) {
    serviceRunning = running
  }

  internal fun handleStartLocal(service: SonosCastService) {
    try {
      ensureInitialized(service)
      server!!.start()
      if (!capture!!.isRunning) {
        activeMode = "local"
      }
      refreshNotification(service)
      completePending(status())
    } catch (error: Throwable) {
      completePendingError(error)
    }
  }

  internal fun handleStartCast(service: SonosCastService) {
    try {
      ensureInitialized(service)
      val data = synchronized(this) {
        val d = pendingResultData
        pendingResultData = null
        d
      }
      if (data == null) error("Missing screen/audio capture permission grant.")
      val code = pendingResultCode
      val manager = service.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val projection = manager.getMediaProjection(code, data)
        ?: error("Android denied media projection session.")

      // Mutual exclusion: starting system audio capture stops any active web audio cast.
      if (WebAudioCastManager.isCasting) {
        WebAudioCastManager.setCasting(service, enabled = false, pauseOnStop = true)
      }
      server!!.start()
      server!!.setLiveArtwork(null)
      capture!!.start(projection, excludedUid = service.applicationInfo.uid)
      silencePhoneMediaVolume(service)
      activeMode = "cast"
      startWatchdog()
      refreshNotification(service)
      completePending(status())
    } catch (error: Throwable) {
      capture?.stop()
      restorePhoneMediaVolume(service)
      completePendingError(error)
    }
  }

  internal fun failPendingFromService(error: Throwable) {
    completePendingError(error)
  }

  internal fun onServiceDestroyed() {
    serviceRunning = false
    stopWatchdog()
    WebAudioCastManager.stopAll()
    capture?.stop()
    restorePhoneMediaVolume(appContextRef)
    server?.stop()
    mediaNotification?.clear()
    activeMode = "idle"
  }

  private fun completePending(result: Map<String, Any>) {
    val future = synchronized(this) {
      val f = pendingFuture
      pendingFuture = null
      f
    }
    future?.complete(result)
  }

  private fun completePendingError(error: Throwable) {
    val future = synchronized(this) {
      val f = pendingFuture
      pendingFuture = null
      f
    }
    future?.completeExceptionally(error)
  }
}

class SonosCastService : Service() {
  companion object {
    const val CHANNEL_ID = "sonos_remote_cast_channel"
    const val NOTIFICATION_ID = 4101
    const val ACTION_START_LOCAL = "expo.modules.sonosnetwork.ACTION_START_LOCAL"
    const val ACTION_START_CAST = "expo.modules.sonosnetwork.ACTION_START_CAST"
    const val ACTION_START_MEDIA_CONTROLS = "expo.modules.sonosnetwork.ACTION_START_MEDIA_CONTROLS"
    const val ACTION_DOWNGRADE_LOCAL = "expo.modules.sonosnetwork.ACTION_DOWNGRADE_LOCAL"
    const val ACTION_STOP = "expo.modules.sonosnetwork.ACTION_STOP"
    const val EXTRA_LABEL = "label"
  }

  private var wifiLock: WifiManager.WifiLock? = null
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    SonosCastController.markServiceRunning(true)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        SonosCastController.stopAll(this)
        stopSelf()
        return START_NOT_STICKY
      }
      MediaNotificationManager.ACTION_PREVIOUS,
      MediaNotificationManager.ACTION_PLAY_PAUSE,
      MediaNotificationManager.ACTION_NEXT,
      -> {
        SonosCastController.handleMediaAction(intent.action!!)
        return START_NOT_STICKY
      }
      ACTION_START_CAST -> {
        val label = intent.getStringExtra(EXTRA_LABEL).orEmpty().ifEmpty { "Casting phone audio to Sonos" }
        try {
          enterForeground(label, includeProjection = true)
          acquireWifiLock()
          // MediaProjection must be created only AFTER startForeground with MEDIA_PROJECTION type.
          SonosCastController.handleStartCast(this)
        } catch (error: Throwable) {
          SonosCastController.failPendingFromService(error)
          stopSelf()
        }
        return START_NOT_STICKY
      }
      ACTION_DOWNGRADE_LOCAL -> {
        runCatching { enterForeground("Serving local music to Sonos", includeProjection = false) }
        return START_NOT_STICKY
      }
      ACTION_START_MEDIA_CONTROLS -> {
        val st = SonosCastController.status()
        val keepProjection = st["casting"] == true
        try {
          enterForeground("Sonos Remote", includeProjection = keepProjection)
        } catch (_: Throwable) {
          stopSelf()
        }
        return START_NOT_STICKY
      }
      else -> {
        val label = intent?.getStringExtra(EXTRA_LABEL).orEmpty().ifEmpty { "Serving local music to Sonos" }
        try {
          val keepProjection = SonosCastController.status()["casting"] == true
          enterForeground(label, includeProjection = keepProjection)
          acquireWifiLock()
          SonosCastController.handleStartLocal(this)
        } catch (error: Throwable) {
          SonosCastController.failPendingFromService(error)
          stopSelf()
        }
        return START_NOT_STICKY
      }
    }
  }

  override fun onDestroy() {
    releaseLocks()
    SonosCastController.onServiceDestroyed()
    super.onDestroy()
  }

  private fun enterForeground(text: String, includeProjection: Boolean) {
    ensureChannel()
    val notification = SonosCastController.buildActiveNotification(this, text)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val type = if (includeProjection) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
      } else {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      }
      startForeground(NOTIFICATION_ID, notification, type)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Sonos media controls",
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      description = "Shows Sonos playback controls, progress, and background audio streaming."
      setShowBadge(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    manager.createNotificationChannel(channel)
  }

  private fun acquireWifiLock() {
    if (wifiLock?.isHeld != true) {
      val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
      if (wifi != null) {
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          WifiManager.WIFI_MODE_FULL_LOW_LATENCY
        } else {
          @Suppress("DEPRECATION")
          WifiManager.WIFI_MODE_FULL_HIGH_PERF
        }
        wifiLock = wifi.createWifiLock(mode, "sonos-remote:media-stream").apply {
          setReferenceCounted(false)
          acquire()
        }
      }
    }
    if (wakeLock?.isHeld != true) {
      val pm = applicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
      if (pm != null) {
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sonos-remote:audio-cast").apply {
          setReferenceCounted(false)
          acquire()
        }
      }
    }
  }

  private fun releaseLocks() {
    runCatching {
      if (wifiLock?.isHeld == true) wifiLock?.release()
    }
    wifiLock = null
    runCatching {
      if (wakeLock?.isHeld == true) wakeLock?.release()
    }
    wakeLock = null
  }
}
