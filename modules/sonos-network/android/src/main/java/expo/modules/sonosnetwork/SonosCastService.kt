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
import android.media.projection.MediaProjectionManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.CompletableFuture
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

  @Synchronized
  fun ensureInitialized(context: Context) {
    val appContext = context.applicationContext
    if (capture == null) {
      capture = AudioCaptureEngine {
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
    capture?.stop()
    WebAudioCastManager.setCasting(context, enabled = true, pauseOnStop = false)
    // Fetch YouTube/web artwork on the phone so Sonos can load it from local LAN without external internet access.
    val artJpeg = runCatching { WebAudioCastManager.fetchCurrentArtworkJpeg() }.getOrNull()
    server?.setLiveArtwork(artJpeg)
    val result = startLocalMedia(context, label.ifBlank { "Casting web audio to Sonos" })
    activeMode = "web-cast"
    return result
  }

  fun stopWebAudioCast(context: Context): Map<String, Any> {
    WebAudioCastManager.setCasting(context, enabled = false, pauseOnStop = true)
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
    WebAudioCastManager.stopAll()
    capture?.stop()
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

      server!!.start()
      server!!.setLiveArtwork(null)
      capture!!.start(projection, excludedUid = service.applicationInfo.uid)
      activeMode = "cast"
      refreshNotification(service)
      completePending(status())
    } catch (error: Throwable) {
      capture?.stop()
      completePendingError(error)
    }
  }

  internal fun failPendingFromService(error: Throwable) {
    completePendingError(error)
  }

  internal fun onServiceDestroyed() {
    serviceRunning = false
    WebAudioCastManager.stopAll()
    capture?.stop()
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
    releaseWifiLock()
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
    if (wifiLock?.isHeld == true) return
    val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return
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

  private fun releaseWifiLock() {
    runCatching {
      if (wifiLock?.isHeld == true) wifiLock?.release()
    }
    wifiLock = null
  }
}
