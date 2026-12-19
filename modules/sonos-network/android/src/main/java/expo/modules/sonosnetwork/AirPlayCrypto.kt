package expo.modules.sonosnetwork

import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

object HapTlv8 {
  const val TAG_METHOD = 0x00
  const val TAG_IDENTIFIER = 0x01
  const val TAG_SALT = 0x02
  const val TAG_PUBLIC_KEY = 0x03
  const val TAG_PROOF = 0x04
  const val TAG_ENCRYPTED_DATA = 0x05
  const val TAG_SEQ_NO = 0x06
  const val TAG_ERROR = 0x07
  const val TAG_FLAGS = 0x13

  const val FLAG_TRANSIENT_PAIRING = 0x10

  fun write(entries: List<Pair<Int, ByteArray>>): ByteArray {
    val out = ByteArrayOutputStream()
    for ((tag, value) in entries) {
      if (value.isEmpty()) {
        out.write(tag and 0xFF)
        out.write(0)
        continue
      }
      var offset = 0
      while (offset < value.size) {
        val len = minOf(255, value.size - offset)
        out.write(tag and 0xFF)
        out.write(len)
        out.write(value, offset, len)
        offset += len
      }
    }
    return out.toByteArray()
  }

  fun read(data: ByteArray): Map<Int, ByteArray> {
    val chunks = LinkedHashMap<Int, ByteArrayOutputStream>()
    var pos = 0
    while (pos + 2 <= data.size) {
      val tag = data[pos].toInt() and 0xFF
      val len = data[pos + 1].toInt() and 0xFF
      pos += 2
      if (pos + len > data.size) break
      chunks.getOrPut(tag) { ByteArrayOutputStream() }.write(data, pos, len)
      pos += len
    }
    return chunks.mapValues { it.value.toByteArray() }
  }
}

object HkdfSha512 {
  fun expand(salt: String, info: String, ikm: ByteArray, length: Int = 32): ByteArray {
    val prk = hmacSha512(salt.toByteArray(Charsets.UTF_8), ikm)
    val infoBytes = info.toByteArray(Charsets.UTF_8)
    val okm = ByteArrayOutputStream()
    var prev = ByteArray(0)
    var counter = 1
    while (okm.size() < length) {
      val mac = Mac.getInstance("HmacSHA512")
      mac.init(SecretKeySpec(prk, "HmacSHA512"))
      mac.update(prev)
      mac.update(infoBytes)
      mac.update(counter.toByte())
      prev = mac.doFinal()
      okm.write(prev)
      counter++
    }
    return okm.toByteArray().copyOf(length)
  }

  private fun hmacSha512(key: ByteArray, data: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA512")
    mac.init(SecretKeySpec(key, "HmacSHA512"))
    return mac.doFinal(data)
  }
}

/**
 * RFC 5054 / HomeKit Accessory Protocol SRP-6a client (3072-bit prime, g=5, SHA-512)
 * matching Apple HAP transient pairing ("Pair-Setup" / "3939").
 */
class Srp6aClient(
  private val username: String = "Pair-Setup",
  private val password: String = "3939",
) {
  companion object {
    private const val PRIME_3072_HEX =
      "FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA6" +
        "3B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245" +
        "E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F2411" +
        "7C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F" +
        "83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08" +
        "CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9" +
        "DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D" +
        "04507A33A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7" +
        "ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864D8760273" +
        "3EC86A64521F2B18177B200CBBE117577A615D6C770988C0BAD946E208E24FA074E5AB31" +
        "43DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF"

    private val N = BigInteger(PRIME_3072_HEX, 16)
    private val G = BigInteger.valueOf(5)
    private const val PAD_LEN = 384

    private fun sha512(vararg parts: ByteArray): ByteArray {
      val digest = MessageDigest.getInstance("SHA-512")
      for (part in parts) digest.update(part)
      return digest.digest()
    }

    private fun toUnsignedBytes(value: BigInteger): ByteArray {
      val raw = value.toByteArray()
      return if (raw.size > 1 && raw[0] == 0.toByte()) {
        raw.copyOfRange(1, raw.size)
      } else {
        raw
      }
    }

    private fun pad(value: BigInteger): ByteArray {
      val unsigned = toUnsignedBytes(value)
      if (unsigned.size >= PAD_LEN) return unsigned
      val padded = ByteArray(PAD_LEN)
      System.arraycopy(unsigned, 0, padded, PAD_LEN - unsigned.size, unsigned.size)
      return padded
    }

    private fun fromUnsigned(bytes: ByteArray): BigInteger = BigInteger(1, bytes)
  }

  private val clientPrivate: BigInteger = BigInteger(256, SecureRandom()).setBit(255)
  private val clientPublic: BigInteger = G.modPow(clientPrivate, N)
  var sessionKey: ByteArray = ByteArray(0)
    private set

  data class Step2Result(val clientPublic: ByteArray, val clientProof: ByteArray)

  fun computeStep2(serverPublicBytes: ByteArray, salt: ByteArray): Step2Result {
    val b = fromUnsigned(serverPublicBytes)
    if (b.mod(N) == BigInteger.ZERO) error("Invalid SRP server public key.")

    val k = fromUnsigned(sha512(toUnsignedBytes(N), pad(G)))
    val u = fromUnsigned(sha512(pad(clientPublic), pad(b)))
    if (u == BigInteger.ZERO) error("Invalid SRP scrambling parameter.")

    val inner = sha512("$username:$password".toByteArray(Charsets.UTF_8))
    val x = fromUnsigned(sha512(salt, inner))
    val v = G.modPow(x, N)

    val base = b.subtract(k.multiply(v)).mod(N)
    val exp = clientPrivate.add(u.multiply(x))
    val s = base.modPow(exp, N)
    val key = sha512(toUnsignedBytes(s))
    sessionKey = key

    val hN = sha512(toUnsignedBytes(N))
    val hG = sha512(toUnsignedBytes(G))
    val hNXorG = ByteArray(hN.size) { idx -> (hN[idx].toInt() xor hG[idx].toInt()).toByte() }
    val hUser = sha512(username.toByteArray(Charsets.UTF_8))

    val m1 = sha512(
      hNXorG,
      hUser,
      salt,
      toUnsignedBytes(clientPublic),
      toUnsignedBytes(b),
      key,
    )
    return Step2Result(
      clientPublic = toUnsignedBytes(clientPublic),
      clientProof = m1,
    )
  }
}

class HapChaCha20(
  private val outKey: ByteArray,
  private val inKey: ByteArray,
) {
  companion object {
    const val HAP_FRAME_LENGTH = 1024
    const val AUTH_TAG_LENGTH = 16

    fun nonce12(counter: Long): ByteArray {
      val buf = ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN)
      buf.putInt(0)
      buf.putLong(counter)
      return buf.array()
    }
  }

  private var outCounter = 0L
  private var inCounter = 0L
  private val outSpec = SecretKeySpec(outKey, "ChaCha20")
  private val inSpec = SecretKeySpec(inKey, "ChaCha20")

  @Synchronized
  fun encryptRaw(plaintext: ByteArray, aad: ByteArray? = null): Pair<ByteArray, ByteArray> {
    val nonce = nonce12(outCounter++)
    val cipher = Cipher.getInstance("ChaCha20-Poly1305")
    cipher.init(Cipher.ENCRYPT_MODE, outSpec, IvParameterSpec(nonce))
    if (aad != null && aad.isNotEmpty()) cipher.updateAAD(aad)
    return cipher.doFinal(plaintext) to nonce
  }

  @Synchronized
  fun decryptRaw(ciphertextWithTag: ByteArray, aad: ByteArray? = null): ByteArray {
    val nonce = nonce12(inCounter++)
    val cipher = Cipher.getInstance("ChaCha20-Poly1305")
    cipher.init(Cipher.DECRYPT_MODE, inSpec, IvParameterSpec(nonce))
    if (aad != null && aad.isNotEmpty()) cipher.updateAAD(aad)
    return cipher.doFinal(ciphertextWithTag)
  }

  @Synchronized
  fun encryptHapFrames(data: ByteArray): ByteArray {
    val out = ByteArrayOutputStream(data.size + 64)
    var offset = 0
    while (offset < data.size) {
      val len = minOf(HAP_FRAME_LENGTH, data.size - offset)
      val frame = data.copyOfRange(offset, offset + len)
      val lenBytes = byteArrayOf((len and 0xFF).toByte(), ((len ushr 8) and 0xFF).toByte())
      val (encrypted, _) = encryptRaw(frame, aad = lenBytes)
      out.write(lenBytes)
      out.write(encrypted)
      offset += len
    }
    return out.toByteArray()
  }
}

/**
 * Minimal Apple binary property list (bplist00) encoder and decoder for AirPlay 2 RTSP payloads.
 */
object BinaryPlist {
  private val MAGIC = "bplist00".toByteArray(Charsets.US_ASCII)

  fun encode(root: Any): ByteArray {
    val objects = mutableListOf<Any>()
    fun collect(value: Any): Int {
      val idx = objects.size
      objects.add(value)
      when (value) {
        is Map<*, *> -> {
          for (k in value.keys) collect(k as Any)
          for (v in value.values) collect(v as Any)
        }
        is List<*> -> {
          for (item in value) collect(item as Any)
        }
      }
      return idx
    }
    // Map each distinct object instance by identity/index in DFS order.
    val indexByNode = ArrayList<Any>()
    val childIndices = ArrayList<List<Int>>()
    fun flatten(value: Any): Int {
      val myIdx = indexByNode.size
      indexByNode.add(value)
      childIndices.add(emptyList())
      when (value) {
        is Map<*, *> -> {
          val keys = value.keys.map { flatten(it as Any) }
          val vals = value.values.map { flatten(it as Any) }
          childIndices[myIdx] = keys + vals
        }
        is List<*> -> {
          childIndices[myIdx] = value.map { flatten(it as Any) }
        }
      }
      return myIdx
    }
    flatten(root)

    val objCount = indexByNode.size
    val refSize = when {
      objCount < 256 -> 1
      objCount < 65536 -> 2
      else -> 4
    }

    val out = ByteArrayOutputStream()
    out.write(MAGIC)
    val offsets = IntArray(objCount)

    fun writeRef(idx: Int) {
      when (refSize) {
        1 -> out.write(idx and 0xFF)
        2 -> {
          out.write((idx ushr 8) and 0xFF)
          out.write(idx and 0xFF)
        }
        else -> {
          out.write((idx ushr 24) and 0xFF)
          out.write((idx ushr 16) and 0xFF)
          out.write((idx ushr 8) and 0xFF)
          out.write(idx and 0xFF)
        }
      }
    }

    fun writeIntObject(n: Long) {
      when {
        n in 0..0xFF -> {
          out.write(0x10)
          out.write(n.toInt())
        }
        n in 0..0xFFFF -> {
          out.write(0x11)
          out.write((n ushr 8).toInt() and 0xFF)
          out.write(n.toInt() and 0xFF)
        }
        n in 0..0xFFFFFFFFL -> {
          out.write(0x12)
          for (shift in 24 downTo 0 step 8) out.write((n ushr shift).toInt() and 0xFF)
        }
        else -> {
          out.write(0x13)
          for (shift in 56 downTo 0 step 8) out.write((n ushr shift).toInt() and 0xFF)
        }
      }
    }

    fun writeMarkerWithSize(highNibble: Int, count: Int) {
      if (count < 15) {
        out.write((highNibble shl 4) or count)
      } else {
        out.write((highNibble shl 4) or 0x0F)
        writeIntObject(count.toLong())
      }
    }

    for (i in 0 until objCount) {
      offsets[i] = out.size()
      when (val obj = indexByNode[i]) {
        is Boolean -> out.write(if (obj) 0x09 else 0x08)
        is Int -> writeIntObject(obj.toLong())
        is Long -> writeIntObject(obj)
        is Double -> {
          out.write(0x23)
          val bits = java.lang.Double.doubleToRawLongBits(obj)
          for (shift in 56 downTo 0 step 8) out.write((bits ushr shift).toInt() and 0xFF)
        }
        is Float -> {
          out.write(0x23)
          val bits = java.lang.Double.doubleToRawLongBits(obj.toDouble())
          for (shift in 56 downTo 0 step 8) out.write((bits ushr shift).toInt() and 0xFF)
        }
        is ByteArray -> {
          writeMarkerWithSize(0x4, obj.size)
          out.write(obj)
        }
        is String -> {
          val isAscii = obj.all { it.code in 0..127 }
          if (isAscii) {
            val bytes = obj.toByteArray(Charsets.US_ASCII)
            writeMarkerWithSize(0x5, bytes.size)
            out.write(bytes)
          } else {
            val bytes = obj.toByteArray(Charsets.UTF_16BE)
            writeMarkerWithSize(0x6, obj.length)
            out.write(bytes)
          }
        }
        is List<*> -> {
          val kids = childIndices[i]
          writeMarkerWithSize(0xA, kids.size)
          for (kid in kids) writeRef(kid)
        }
        is Map<*, *> -> {
          val kids = childIndices[i]
          val count = kids.size / 2
          writeMarkerWithSize(0xD, count)
          for (kid in kids) writeRef(kid)
        }
        else -> out.write(0x00)
      }
    }

    val offsetTableStart = out.size()
    val offsetIntSize = when {
      offsetTableStart < 256 -> 1
      offsetTableStart < 65536 -> 2
      else -> 4
    }
    for (off in offsets) {
      when (offsetIntSize) {
        1 -> out.write(off and 0xFF)
        2 -> {
          out.write((off ushr 8) and 0xFF)
          out.write(off and 0xFF)
        }
        else -> {
          out.write((off ushr 24) and 0xFF)
          out.write((off ushr 16) and 0xFF)
          out.write((off ushr 8) and 0xFF)
          out.write(off and 0xFF)
        }
      }
    }

    // 32-byte bplist trailer
    val trailer = ByteBuffer.allocate(32).order(ByteOrder.BIG_ENDIAN)
    trailer.put(ByteArray(6)) // unused
    trailer.put(offsetIntSize.toByte())
    trailer.put(refSize.toByte())
    trailer.putLong(objCount.toLong())
    trailer.putLong(0L) // top object index
    trailer.putLong(offsetTableStart.toLong())
    out.write(trailer.array())
    return out.toByteArray()
  }

  fun decode(data: ByteArray): Any? {
    if (data.size < 40) return null
    for (i in MAGIC.indices) {
      if (data[i] != MAGIC[i]) return null
    }
    val trailer = ByteBuffer.wrap(data, data.size - 32, 32).order(ByteOrder.BIG_ENDIAN)
    trailer.position(6)
    val offsetIntSize = trailer.get().toInt() and 0xFF
    val refSize = trailer.get().toInt() and 0xFF
    val numObjects = trailer.long.toInt()
    val topObject = trailer.long.toInt()
    val offsetTableOffset = trailer.long.toInt()
    if (numObjects <= 0 || offsetTableOffset < 8 || offsetTableOffset >= data.size - 32) return null

    fun readUInt(pos: Int, size: Int): Long {
      var v = 0L
      for (i in 0 until size) {
        v = (v shl 8) or (data[pos + i].toLong() and 0xFF)
      }
      return v
    }

    val offsets = IntArray(numObjects) { i ->
      readUInt(offsetTableOffset + i * offsetIntSize, offsetIntSize).toInt()
    }

    fun readLength(pos: Int, info: Int): Pair<Int, Int> {
      if (info != 0x0F) return info to pos
      val intMarker = data[pos].toInt() and 0xFF
      val byteCount = 1 shl (intMarker and 0x0F)
      return readUInt(pos + 1, byteCount).toInt() to (pos + 1 + byteCount)
    }

    fun parseObject(index: Int, depth: Int = 0): Any? {
      if (depth > 32 || index !in offsets.indices) return null
      val pos = offsets[index]
      val marker = data[pos].toInt() and 0xFF
      val type = (marker ushr 4) and 0x0F
      val info = marker and 0x0F
      return when (type) {
        0x0 -> when (info) {
          0x8 -> false
          0x9 -> true
          else -> null
        }
        0x1 -> {
          val byteCount = 1 shl info
          readUInt(pos + 1, byteCount)
        }
        0x2 -> {
          val byteCount = 1 shl info
          val raw = readUInt(pos + 1, byteCount)
          if (byteCount == 4) java.lang.Float.intBitsToFloat(raw.toInt()).toDouble()
          else java.lang.Double.longBitsToDouble(raw)
        }
        0x4 -> {
          val (len, start) = readLength(pos + 1, info)
          data.copyOfRange(start, (start + len).coerceAtMost(data.size))
        }
        0x5 -> {
          val (len, start) = readLength(pos + 1, info)
          String(data, start, len.coerceAtMost(data.size - start), Charsets.US_ASCII)
        }
        0x6 -> {
          val (charCount, start) = readLength(pos + 1, info)
          String(data, start, (charCount * 2).coerceAtMost(data.size - start), Charsets.UTF_16BE)
        }
        0xA -> {
          val (count, start) = readLength(pos + 1, info)
          List(count) { i ->
            val ref = readUInt(start + i * refSize, refSize).toInt()
            parseObject(ref, depth + 1)
          }
        }
        0xD -> {
          val (count, start) = readLength(pos + 1, info)
          val map = LinkedHashMap<String, Any?>()
          for (i in 0 until count) {
            val kRef = readUInt(start + i * refSize, refSize).toInt()
            val vRef = readUInt(start + (count + i) * refSize, refSize).toInt()
            val key = parseObject(kRef, depth + 1)?.toString() ?: continue
            map[key] = parseObject(vRef, depth + 1)
          }
          map
        }
        else -> null
      }
    }

    return parseObject(topObject)
  }
}
