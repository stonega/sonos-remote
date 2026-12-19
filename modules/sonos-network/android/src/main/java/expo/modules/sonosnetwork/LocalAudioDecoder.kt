package expo.modules.sonosnetwork

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import java.io.ByteArrayOutputStream
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Decodes local Android MediaStore audio files (MP3, FLAC, M4A/AAC, WAV, OGG) into
 * 44.1 kHz, 16-bit big-endian stereo PCM frames for AirPlay 2 streaming.
 */
class LocalAudioDecoder(
  context: Context,
  uri: Uri,
) : AirPlayPcmSource {
  companion object {
    private const val TARGET_RATE = 44_100
  }

  private val extractor = MediaExtractor()
  private val codec: MediaCodec
  private val bufferInfo = MediaCodec.BufferInfo()
  private val closed = AtomicBoolean(false)

  private var sourceRate = TARGET_RATE
  private var sourceChannels = 2
  private var inputEof = false
  private var outputEof = false

  private val pcmQueue = ByteArrayOutputStream()
  private var queueBytes = ByteArray(0)
  private var queuePos = 0

  init {
    extractor.setDataSource(context, uri, null)
    var trackIndex = -1
    var trackFormat: MediaFormat? = null
    for (i in 0 until extractor.trackCount) {
      val format = extractor.getTrackFormat(i)
      val mime = format.getString(MediaFormat.KEY_MIME).orEmpty()
      if (mime.startsWith("audio/")) {
        trackIndex = i
        trackFormat = format
        break
      }
    }
    if (trackIndex < 0 || trackFormat == null) {
      extractor.release()
      error("No audio track found in the selected file.")
    }
    extractor.selectTrack(trackIndex)
    sourceRate = trackFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
    sourceChannels = trackFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceAtLeast(1)
    val mime = trackFormat.getString(MediaFormat.KEY_MIME)!!
    codec = MediaCodec.createDecoderByType(mime)
    codec.configure(trackFormat, null, null, 0)
    codec.start()
  }

  override fun readPacketBe(out1408Be: ByteArray): Boolean {
    if (closed.get()) return false
    var filled = 0
    while (filled < out1408Be.size && !closed.get()) {
      if (queuePos < queueBytes.size) {
        val avail = queueBytes.size - queuePos
        val copy = minOf(avail, out1408Be.size - filled)
        System.arraycopy(queueBytes, queuePos, out1408Be, filled, copy)
        queuePos += copy
        filled += copy
      } else {
        if (outputEof) break
        decodeMore()
      }
    }
    if (filled == 0) return false
    if (filled < out1408Be.size) {
      out1408Be.fill(0, filled, out1408Be.size)
    }
    return true
  }

  private fun decodeMore() {
    pcmQueue.reset()
    var attempts = 0
    while (pcmQueue.size() < 4096 && !outputEof && !closed.get() && attempts < 32) {
      attempts++
      if (!inputEof) {
        val inIdx = codec.dequeueInputBuffer(10_000)
        if (inIdx >= 0) {
          val inputBuf = codec.getInputBuffer(inIdx)
          if (inputBuf != null) {
            val size = extractor.readSampleData(inputBuf, 0)
            if (size < 0) {
              codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputEof = true
            } else {
              codec.queueInputBuffer(inIdx, 0, size, extractor.sampleTime, 0)
              extractor.advance()
            }
          }
        }
      }

      val outIdx = codec.dequeueOutputBuffer(bufferInfo, 10_000)
      when {
        outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
          val fmt = codec.outputFormat
          if (fmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
            sourceRate = fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
          }
          if (fmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
            sourceChannels = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceAtLeast(1)
          }
        }
        outIdx >= 0 -> {
          val outBuf = codec.getOutputBuffer(outIdx)
          if (outBuf != null && bufferInfo.size > 0) {
            outBuf.position(bufferInfo.offset)
            outBuf.limit(bufferInfo.offset + bufferInfo.size)
            val shortCount = bufferInfo.size / 2
            val samples = ShortArray(shortCount)
            outBuf.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(samples)
            writeConvertedBe(samples)
          }
          codec.releaseOutputBuffer(outIdx, false)
          if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
            outputEof = true
          }
        }
      }
    }
    queueBytes = pcmQueue.toByteArray()
    queuePos = 0
  }

  private fun writeConvertedBe(samples: ShortArray) {
    val inFrames = samples.size / sourceChannels
    if (inFrames <= 0) return

    if (sourceRate == TARGET_RATE && sourceChannels == 2) {
      val out = ByteArray(inFrames * 4)
      var o = 0
      for (i in 0 until inFrames * 2) {
        val v = samples[i].toInt()
        out[o++] = ((v ushr 8) and 0xFF).toByte()
        out[o++] = (v and 0xFF).toByte()
      }
      pcmQueue.write(out)
      return
    }

    val outFrames = ((inFrames.toLong() * TARGET_RATE.toLong()) / sourceRate.toLong()).toInt().coerceAtLeast(1)
    val out = ByteArray(outFrames * 4)
    val step = inFrames.toDouble() / outFrames.toDouble()
    var o = 0
    for (f in 0 until outFrames) {
      val pos = f * step
      val idx0 = pos.toInt().coerceIn(0, inFrames - 1)
      val idx1 = (idx0 + 1).coerceAtMost(inFrames - 1)
      val frac = pos - idx0

      val l0 = samples[idx0 * sourceChannels].toInt()
      val r0 = if (sourceChannels >= 2) samples[idx0 * sourceChannels + 1].toInt() else l0
      val l1 = samples[idx1 * sourceChannels].toInt()
      val r1 = if (sourceChannels >= 2) samples[idx1 * sourceChannels + 1].toInt() else l1

      val left = (l0 + (l1 - l0) * frac).toInt().coerceIn(-32768, 32767)
      val right = (r0 + (r1 - r0) * frac).toInt().coerceIn(-32768, 32767)
      out[o++] = ((left ushr 8) and 0xFF).toByte()
      out[o++] = (left and 0xFF).toByte()
      out[o++] = ((right ushr 8) and 0xFF).toByte()
      out[o++] = (right and 0xFF).toByte()
    }
    pcmQueue.write(out)
  }

  override fun close() {
    if (!closed.compareAndSet(false, true)) return
    runCatching { codec.stop() }
    runCatching { codec.release() }
    runCatching { extractor.release() }
  }
}
