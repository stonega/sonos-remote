package expo.modules.sonosnetwork

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.net.ConnectivityManager
import android.net.LinkAddress
import android.net.Network
import android.net.NetworkCapabilities
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.DatagramPacket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.SocketTimeoutException
import java.net.URI
import java.util.Collections
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

class SonosNetworkModule : Module() {
  companion object {
    private const val REQUEST_MEDIA_PROJECTION = 4102
  }

  private var pendingCastPromise: Promise? = null
  private var pendingCastLabel: String = "Casting phone audio to Sonos"
  private var pendingCastAirPlayHost: String? = null

  override fun definition() = ModuleDefinition {
    Name("SonosNetwork")

    Function("requiresLocalNetworkPermission") {
      val context = appContext.reactContext ?: return@Function false
      Build.VERSION.SDK_INT >= 37 && context.applicationInfo.targetSdkVersion >= 37
    }

    Function("supportsLiveAudioCast") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
    }

    AsyncFunction("discover") { requestedTimeout: Int ->
      val context = appContext.reactContext ?: error("Android context is unavailable.")
      val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
      val network = resolveWifiNetwork(connectivity)
        ?: error("Connect your phone to the same home Wi-Fi as Sonos.")
      val linkProperties = connectivity.getLinkProperties(network)
      val ipv4Link = linkProperties?.linkAddresses?.firstOrNull { link ->
        val addr = link.address
        addr is Inet4Address && !addr.isLoopbackAddress
      }
      val wifiIpv4 = ipv4Link?.address as? Inet4Address
      val wifiBroadcast = ipv4Link?.let { subnetBroadcast(it) }
      val wifiInterface = linkProperties?.interfaceName?.let {
        runCatching { NetworkInterface.getByName(it) }.getOrNull()
      } ?: wifiIpv4?.let {
        runCatching { NetworkInterface.getByInetAddress(it) }.getOrNull()
      }

      val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
      val lock = wifi.createMulticastLock("sonos-remote-discovery")
      lock.setReferenceCounted(false)
      val timeout = requestedTimeout.coerceIn(1000, 10000)
      val locations = Collections.synchronizedSet(linkedSetOf<String>())
      val lastDiscoveryNanos = AtomicLong(0L)
      val recordLocation: (String) -> Unit = { location ->
        if (locations.add(location)) {
          lastDiscoveryNanos.set(System.nanoTime())
        }
      }

      val nsdManager = context.applicationContext.getSystemService(Context.NSD_SERVICE) as? NsdManager
      val discoveryActive = AtomicBoolean(true)
      // Run NSD callbacks directly without a short-lived ExecutorService:
      // NsdManager dispatches onServiceInfoCallbackUnregistered() asynchronously after unregister.
      val nsdExecutor = Executor { command ->
        runCatching { command.run() }
      }
      val nsdCleanups = Collections.synchronizedList(mutableListOf<() -> Unit>())
      var nsdDiscoveryListener: NsdManager.DiscoveryListener? = null
      var nsdStarted = false

      try {
        lock.acquire()

        if (nsdManager != null) {
          val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {}
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onServiceLost(serviceInfo: NsdServiceInfo) {}
            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
              if (!discoveryActive.get()) return
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val callback = object : NsdManager.ServiceInfoCallback {
                  override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) {}
                  override fun onServiceLost() {}
                  override fun onServiceInfoCallbackUnregistered() {}
                  override fun onServiceUpdated(resolved: NsdServiceInfo) {
                    if (!discoveryActive.get()) return
                    val hosts = resolved.hostAddresses
                      .filterIsInstance<Inet4Address>()
                      .filter { !it.isLoopbackAddress }
                      .mapNotNull { it.hostAddress }
                      .toSet()
                    extractMdnsLocation(resolved.attributes, hosts)?.let(recordLocation)
                  }
                }
                val registered = runCatching {
                  nsdManager.registerServiceInfoCallback(serviceInfo, nsdExecutor, callback)
                  true
                }.getOrDefault(false)
                if (registered) {
                  nsdCleanups.add {
                    runCatching { nsdManager.unregisterServiceInfoCallback(callback) }
                  }
                }
              } else {
                @Suppress("DEPRECATION")
                runCatching {
                  nsdManager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {}
                    override fun onServiceResolved(resolved: NsdServiceInfo) {
                      if (!discoveryActive.get()) return
                      val host = (resolved.host as? Inet4Address)?.hostAddress ?: return
                      extractMdnsLocation(resolved.attributes, setOf(host))?.let(recordLocation)
                    }
                  })
                }
              }
            }
          }
          nsdDiscoveryListener = listener
          nsdStarted = runCatching {
            nsdManager.discoverServices("_sonos._tcp.", NsdManager.PROTOCOL_DNS_SD, listener)
            true
          }.getOrDefault(false)
        }

        MulticastSocket(null).use { socket ->
          socket.reuseAddress = true
          socket.bind(if (wifiIpv4 != null) InetSocketAddress(wifiIpv4, 0) else InetSocketAddress(0))
          network.bindSocket(socket)
          if (wifiInterface != null) {
            runCatching { socket.networkInterface = wifiInterface }
          }
          runCatching { socket.timeToLive = 4 }
          runCatching { socket.broadcast = true }
          socket.soTimeout = 250

          val multicastAddress = InetAddress.getByName("239.255.255.250")
          val query = (
            "M-SEARCH * HTTP/1.1\r\n" +
              "HOST: 239.255.255.250:1900\r\n" +
              "MAN: \"ssdp:discover\"\r\n" +
              "MX: 2\r\n" +
              "ST: urn:schemas-upnp-org:device:ZonePlayer:1\r\n\r\n"
            ).toByteArray(Charsets.UTF_8)

          val sendProbe = {
            runCatching {
              socket.send(DatagramPacket(query, query.size, multicastAddress, 1900))
            }
            if (wifiBroadcast != null) {
              runCatching {
                socket.send(DatagramPacket(query, query.size, wifiBroadcast, 1900))
              }
            }
          }

          sendProbe()
          val startNanos = System.nanoTime()
          val deadline = startNanos + timeout * 1_000_000L
          val settleNanos = 900_000_000L
          var resent = false

          while (System.nanoTime() < deadline) {
            val now = System.nanoTime()
            if (!resent && now - startNanos >= 750_000_000L) {
              resent = true
              sendProbe()
            }
            val foundAt = lastDiscoveryNanos.get()
            if (foundAt > 0L && now - foundAt >= settleNanos) {
              break
            }
            try {
              val reply = DatagramPacket(ByteArray(8192), 8192)
              socket.receive(reply)
              val message = String(reply.data, reply.offset, reply.length, Charsets.UTF_8)
              if (!message.startsWith("HTTP/1.1 200", ignoreCase = true)) continue
              if (!isSonosSsdpResponse(message)) continue
              val location = message.lineSequence()
                .firstOrNull { it.startsWith("location:", ignoreCase = true) }
                ?.substringAfter(':')?.trim() ?: continue
              val uri = runCatching { URI(location) }.getOrNull() ?: continue
              if (uri.scheme == "http" && uri.host == reply.address.hostAddress && uri.userInfo == null) {
                recordLocation(location)
              }
            } catch (_: SocketTimeoutException) {
              // Recheck deadline; a discovery timeout is an empty result, not an exception.
            }
          }
        }
      } finally {
        discoveryActive.set(false)
        synchronized(nsdCleanups) {
          for (cleanup in nsdCleanups) {
            cleanup()
          }
          nsdCleanups.clear()
        }
        if (nsdManager != null && nsdStarted && nsdDiscoveryListener != null) {
          runCatching { nsdManager.stopServiceDiscovery(nsdDiscoveryListener) }
        }
        if (lock.isHeld) lock.release()
      }
      synchronized(locations) { locations.toList() }
    }

    AsyncFunction("scanLocalMusic") {
      val context = appContext.reactContext ?: error("Android context is unavailable.")
      LocalLibraryScanner.scan(context).map { it.toMap() }
    }

    AsyncFunction("getArtworkPreviewBaseUrl") {
      val context = appContext.reactContext ?: error("Android context is unavailable.")
      SonosCastController.ensureArtworkPreviewBaseUrl(context)
    }

    AsyncFunction("startMediaServer") { label: String ->
      val context = appContext.reactContext ?: error("Android context is unavailable.")
      SonosCastController.startLocalMedia(context, label.ifBlank { "Serving local music to Sonos" })
    }

    AsyncFunction("startLiveAudioCast") { label: String, promise: Promise ->
      val context = appContext.reactContext
      val activity = appContext.currentActivity
      if (context == null || activity == null) {
        promise.reject("E_ACTIVITY", "Open Sonos Remote in the foreground to start audio casting.", null)
        return@AsyncFunction
      }
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        promise.reject("E_UNSUPPORTED", "System audio casting requires Android 10 or newer.", null)
        return@AsyncFunction
      }
      if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        promise.reject("E_PERMISSION", "Allow audio capture permission to cast phone audio.", null)
        return@AsyncFunction
      }
      if (LocalMediaServer.resolveLanIpv4(context) == null) {
        promise.reject("E_NETWORK", "Connect your phone to the same home Wi-Fi as Sonos.", null)
        return@AsyncFunction
      }
      pendingCastPromise?.reject("E_CANCELLED", "Replaced by a newer cast request.", null)
      pendingCastPromise = promise
      pendingCastLabel = label.ifBlank { "Casting phone audio to Sonos" }
      pendingCastAirPlayHost = null

      val projectionManager = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        projectionManager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
      } else {
        projectionManager.createScreenCaptureIntent()
      }
      activity.runOnUiThread {
        try {
          @Suppress("DEPRECATION")
          activity.startActivityForResult(intent, REQUEST_MEDIA_PROJECTION)
        } catch (error: Throwable) {
          pendingCastPromise = null
          promise.reject("E_CAST_START", error.message ?: "Could not open Android capture prompt.", error)
        }
      }
    }

    AsyncFunction("startAirPlayLiveCast") { host: String, label: String, promise: Promise ->
      val context = appContext.reactContext
      val activity = appContext.currentActivity
      if (context == null || activity == null) {
        promise.reject("E_ACTIVITY", "Open Sonos Remote in the foreground to start AirPlay casting.", null)
        return@AsyncFunction
      }
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        promise.reject("E_UNSUPPORTED", "System audio casting requires Android 10 or newer.", null)
        return@AsyncFunction
      }
      if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        promise.reject("E_PERMISSION", "Allow audio capture permission to cast phone audio.", null)
        return@AsyncFunction
      }
      if (LocalMediaServer.resolveLanIpv4(context) == null) {
        promise.reject("E_NETWORK", "Connect your phone to the same home Wi-Fi as Sonos.", null)
        return@AsyncFunction
      }
      val cleanHost = host.trim()
      if (cleanHost.isEmpty()) {
        promise.reject("E_HOST", "Connect a Sonos speaker before starting AirPlay.", null)
        return@AsyncFunction
      }
      pendingCastPromise?.reject("E_CANCELLED", "Replaced by a newer cast request.", null)
      pendingCastPromise = promise
      pendingCastLabel = label.ifBlank { "AirPlay 2 · Phone audio" }
      pendingCastAirPlayHost = cleanHost

      val projectionManager = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        projectionManager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
      } else {
        projectionManager.createScreenCaptureIntent()
      }
      activity.runOnUiThread {
        try {
          @Suppress("DEPRECATION")
          activity.startActivityForResult(intent, REQUEST_MEDIA_PROJECTION)
        } catch (error: Throwable) {
          pendingCastPromise = null
          pendingCastAirPlayHost = null
          promise.reject("E_CAST_START", error.message ?: "Could not open Android capture prompt.", error)
        }
      }
    }

    AsyncFunction("playLocalAirPlay") { host: String, tracks: List<Map<String, Any?>>, startIndex: Int, label: String ->
      val context = appContext.reactContext ?: error("Android context is unavailable.")
      val entries = tracks.mapNotNull { item ->
        val id = (item["id"] as? String)?.toLongOrNull() ?: return@mapNotNull null
        AirPlayQueueEntry(
          id = id,
          title = (item["title"] as? String).orEmpty().ifBlank { "Untitled" },
          artist = (item["artist"] as? String).orEmpty(),
          album = (item["album"] as? String).orEmpty(),
          durationSec = ((item["duration"] as? Number)?.toLong() ?: 0L).coerceAtLeast(0L),
        )
      }
      SonosCastController.playLocalAirPlay(
        context = context,
        host = host.trim(),
        entries = entries,
        startIndex = startIndex,
        label = label.ifBlank { "AirPlay 2 · Local music" },
      )
    }

    AsyncFunction("stopAirPlay") {
      val context = appContext.reactContext ?: error("Android context is unavailable.")
      SonosCastController.stopAirPlay(context)
    }

    AsyncFunction("stopLiveAudioCast") {
      val context = appContext.reactContext ?: error("Android context is unavailable.")
      SonosCastController.stopLiveCast(context)
    }

    AsyncFunction("stopMediaService") {
      val context = appContext.reactContext ?: error("Android context is unavailable.")
      SonosCastController.stopAll(context)
    }

    AsyncFunction("getMediaStatus") {
      SonosCastController.status()
    }

    AsyncFunction("updateMediaNotification") { payload: Map<String, Any?> ->
      val context = appContext.reactContext ?: return@AsyncFunction
      val rawActions = (payload["actions"] as? List<*>)
        ?.mapNotNull { it as? String }
        ?.toSet()
        .orEmpty()
      val state = MediaNotificationState(
        title = (payload["title"] as? String).orEmpty(),
        artist = (payload["artist"] as? String).orEmpty(),
        album = (payload["album"] as? String).orEmpty(),
        speakerName = (payload["speakerName"] as? String).orEmpty(),
        artworkUrl = (payload["artworkUrl"] as? String)?.takeIf { it.isNotBlank() },
        playbackState = (payload["playbackState"] as? String).orEmpty(),
        durationSec = ((payload["duration"] as? Number)?.toLong() ?: 0L).coerceAtLeast(0L),
        positionSec = ((payload["position"] as? Number)?.toLong() ?: 0L).coerceAtLeast(0L),
        updatedAtMs = (payload["updatedAt"] as? Number)?.toLong() ?: System.currentTimeMillis(),
        volume = ((payload["volume"] as? Number)?.toInt() ?: 0).coerceIn(0, 100),
        muted = payload["muted"] as? Boolean ?: false,
        actions = rawActions,
        transportUrl = (payload["transportUrl"] as? String)?.takeIf { it.isNotBlank() },
        renderingUrl = (payload["renderingUrl"] as? String)?.takeIf { it.isNotBlank() },
        groupRenderingUrl = (payload["groupRenderingUrl"] as? String)?.takeIf { it.isNotBlank() },
        useGroupRendering = payload["useGroupRendering"] as? Boolean ?: false,
        origin = (payload["origin"] as? String)?.takeIf { it.isNotBlank() },
      )
      val allowStart = payload["allowStartService"] as? Boolean ?: false
      SonosCastController.updateMediaNotification(context, state, allowStart)
    }

    AsyncFunction("clearMediaNotification") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      SonosCastController.clearMediaNotification(context)
      null
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != REQUEST_MEDIA_PROJECTION) return@OnActivityResult
      val promise = pendingCastPromise ?: return@OnActivityResult
      pendingCastPromise = null
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("E_CONTEXT", "Android context is unavailable.", null)
        return@OnActivityResult
      }
      val data = payload.data
      if (payload.resultCode != Activity.RESULT_OK || data == null) {
        promise.reject("E_CANCELLED", "Audio casting was cancelled.", null)
        return@OnActivityResult
      }
      SonosCastController.startLiveCastAsync(
        context = context,
        resultCode = payload.resultCode,
        data = data,
        label = pendingCastLabel,
        airPlayHost = pendingCastAirPlayHost,
      ) { result ->
        result.fold(
          onSuccess = { status -> promise.resolve(status) },
          onFailure = { error ->
            promise.reject("E_CAST_FAILED", error.message ?: "Could not start live audio cast.", error)
          },
        )
      }
    }
  }

  private fun resolveWifiNetwork(connectivity: ConnectivityManager): Network? {
    val active = connectivity.activeNetwork
    val activeCaps = active?.let { connectivity.getNetworkCapabilities(it) }
    if (active != null && activeCaps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true &&
      activeCaps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
    ) {
      return active
    }
    @Suppress("DEPRECATION")
    val wifiNetworks = connectivity.allNetworks.filter { candidate ->
      connectivity.getNetworkCapabilities(candidate)
        ?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
    }
    return wifiNetworks.firstOrNull { candidate ->
      val caps = connectivity.getNetworkCapabilities(candidate)
      val hasIpv4 = connectivity.getLinkProperties(candidate)?.linkAddresses?.any {
        it.address is Inet4Address && !it.address.isLoopbackAddress
      } == true
      caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) == true && hasIpv4
    } ?: wifiNetworks.firstOrNull()
  }

  private fun subnetBroadcast(link: LinkAddress): InetAddress? {
    val address = link.address as? Inet4Address ?: return null
    val prefix = link.prefixLength
    if (prefix !in 1..30) return null
    val bytes = address.address
    val ipInt = ((bytes[0].toInt() and 0xFF) shl 24) or
      ((bytes[1].toInt() and 0xFF) shl 16) or
      ((bytes[2].toInt() and 0xFF) shl 8) or
      (bytes[3].toInt() and 0xFF)
    val mask = -1 shl (32 - prefix)
    val broadcast = ipInt or mask.inv()
    val result = byteArrayOf(
      ((broadcast ushr 24) and 0xFF).toByte(),
      ((broadcast ushr 16) and 0xFF).toByte(),
      ((broadcast ushr 8) and 0xFF).toByte(),
      (broadcast and 0xFF).toByte(),
    )
    return runCatching { InetAddress.getByAddress(result) }.getOrNull()
  }

  private fun isSonosSsdpResponse(message: String): Boolean {
    return message.lineSequence().any { line ->
      (line.startsWith("st:", ignoreCase = true) ||
        line.startsWith("usn:", ignoreCase = true) ||
        line.startsWith("server:", ignoreCase = true)) &&
        (line.contains("ZonePlayer", ignoreCase = true) || line.contains("Sonos", ignoreCase = true))
    }
  }

  private fun extractMdnsLocation(
    attributes: Map<String, ByteArray?>?,
    ipv4Hosts: Set<String>,
  ): String? {
    if (ipv4Hosts.isEmpty()) return null
    val rawLocation = attributes?.entries
      ?.firstOrNull { it.key.equals("location", ignoreCase = true) }
      ?.value
      ?.toString(Charsets.UTF_8)
      ?.trim()
    if (!rawLocation.isNullOrEmpty()) {
      val uri = runCatching { URI(rawLocation) }.getOrNull()
      if (uri != null && uri.scheme == "http" && uri.userInfo == null && uri.host in ipv4Hosts) {
        return rawLocation
      }
    }
    val host = ipv4Hosts.first()
    return "http://$host:1400/xml/device_description.xml"
  }
}
