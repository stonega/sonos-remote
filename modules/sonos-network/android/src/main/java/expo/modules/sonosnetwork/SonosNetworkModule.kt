package expo.modules.sonosnetwork

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.SocketTimeoutException
import java.net.URI

class SonosNetworkModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SonosNetwork")

    Function("requiresLocalNetworkPermission") {
      val context = appContext.reactContext ?: return@Function false
      Build.VERSION.SDK_INT >= 37 && context.applicationInfo.targetSdkVersion >= 37
    }

    AsyncFunction("discover") { requestedTimeout: Int ->
      val context = appContext.reactContext ?: error("Android context is unavailable.")
      val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
      val network = connectivity.allNetworks.firstOrNull {
        connectivity.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
      } ?: error("Connect your phone to the same home Wi-Fi as Sonos.")
      val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
      val lock = wifi.createMulticastLock("sonos-remote-discovery")
      lock.setReferenceCounted(false)
      val timeout = requestedTimeout.coerceIn(1000, 10000)
      val locations = linkedSetOf<String>()
      try {
        lock.acquire()
        DatagramSocket(null).use { socket ->
          socket.reuseAddress = true
          socket.bind(InetSocketAddress(0))
          network.bindSocket(socket)
          socket.soTimeout = 400
          val address = InetAddress.getByName("239.255.255.250")
          val query = ("M-SEARCH * HTTP/1.1\r\n" +
            "HOST: 239.255.255.250:1900\r\n" +
            "MAN: \"ssdp:discover\"\r\n" +
            "MX: 2\r\n" +
            "ST: urn:schemas-upnp-org:device:ZonePlayer:1\r\n\r\n").toByteArray(Charsets.UTF_8)
          val packet = DatagramPacket(query, query.size, address, 1900)
          socket.send(packet)
          // A second request tolerates one dropped multicast packet.
          socket.send(packet)
          val deadline = System.nanoTime() + timeout * 1_000_000L
          while (System.nanoTime() < deadline) {
            try {
              val reply = DatagramPacket(ByteArray(8192), 8192)
              socket.receive(reply)
              val message = String(reply.data, reply.offset, reply.length, Charsets.UTF_8)
              if (!message.startsWith("HTTP/1.1 200", ignoreCase = true)) continue
              val location = message.lineSequence()
                .firstOrNull { it.startsWith("location:", ignoreCase = true) }
                ?.substringAfter(':')?.trim() ?: continue
              val uri = runCatching { URI(location) }.getOrNull() ?: continue
              if (uri.scheme == "http" && uri.host == reply.address.hostAddress && uri.userInfo == null) {
                locations.add(location)
              }
            } catch (_: SocketTimeoutException) {
              // Recheck deadline; a discovery timeout is an empty result, not an exception.
            }
          }
        }
      } finally {
        if (lock.isHeld) lock.release()
      }
      locations.toList()
    }
  }
}
