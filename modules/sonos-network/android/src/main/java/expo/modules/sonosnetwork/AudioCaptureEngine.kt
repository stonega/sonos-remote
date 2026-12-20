package expo.modules.sonosnetwork

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean

class AudioCaptureEngine(
  private val onStoppedExternally: () -> Unit,
) {
  companion object {
    const val SAMPLE_RATE = 44_100
    const val CHANNELS = 2
    const val BITS_PER_SAMPLE = 16
    // ~40ms of stereo 16-bit PCM at 44.1kHz (44100 * 2 * 2 / 25 = 7056 bytes).
    private const val CHUNK_BYTES = 7056
    private const val SUBSCRIBER_QUEUE_CAPACITY = 90
    private const val MAX_RECOVER_ATTEMPTS = 5

    /**
     * Standard 44-byte RIFF/WAVE header with maximum 32-bit chunk sizes so Sonos
     * treats the HTTP response as an unbounded live PCM stream.
     */
    fun createStreamingWavHeader(): ByteArray {
      val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
      val byteRate = SAMPLE_RATE * CHANNELS * (BITS_PER_SAMPLE / 8)
      val blockAlign = (CHANNELS * (BITS_PER_SAMPLE / 8)).toShort()
      header.put("RIFF".toByteArray(Charsets.US_ASCII))
      header.putInt(-1) // 0xFFFFFFFF
      header.put("WAVE".toByteArray(Charsets.US_ASCII))
      header.put("fmt ".toByteArray(Charsets.US_ASCII))
      header.putInt(16) // PCM fmt chunk size
      header.putShort(1) // AudioFormat = 1 (Linear PCM)
      header.putShort(CHANNELS.toShort())
      header.putInt(SAMPLE_RATE)
      header.putInt(byteRate)
      header.putShort(blockAlign)
      header.putShort(BITS_PER_SAMPLE.toShort())
      header.put("data".toByteArray(Charsets.US_ASCII))
      header.putInt(-37) // 0xFFFFFFFF - 36
      return header.array()
    }
  }

  private val running = AtomicBoolean(false)
  private val subscribers = CopyOnWriteArrayList<ArrayBlockingQueue<ByteArray>>()
  private val recordLock = Any()
  @Volatile private var projection: MediaProjection? = null
  @Volatile private var audioRecord: AudioRecord? = null
  @Volatile private var worker: Thread? = null
  @Volatile private var activeExcludedUid: Int? = null

  private val projectionCallback = object : MediaProjection.Callback() {
    override fun onStop() {
      val wasRunning = running.get()
      stop()
      if (wasRunning) {
        onStoppedExternally()
      }
    }
  }

  val isRunning: Boolean
    get() = running.get()

  val listenerCount: Int
    get() = subscribers.size

  fun subscribe(): ArrayBlockingQueue<ByteArray> {
    val queue = ArrayBlockingQueue<ByteArray>(SUBSCRIBER_QUEUE_CAPACITY)
    subscribers.add(queue)
    return queue
  }

  fun unsubscribe(queue: ArrayBlockingQueue<ByteArray>) {
    subscribers.remove(queue)
  }

  @SuppressLint("MissingPermission")
  fun start(
    mediaProjection: MediaProjection,
    excludedUid: Int? = null,
  ) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      error("System audio casting requires Android 10 or newer.")
    }
    stop()

    mediaProjection.registerCallback(projectionCallback, Handler(Looper.getMainLooper()))
    val record = try {
      createAudioRecord(mediaProjection, excludedUid)
    } catch (err: Throwable) {
      runCatching { mediaProjection.unregisterCallback(projectionCallback) }
      runCatching { mediaProjection.stop() }
      throw err
    }

    synchronized(recordLock) {
      projection = mediaProjection
      activeExcludedUid = excludedUid
      audioRecord = record
      running.set(true)
      startReaderThread(record)
    }
  }

  @SuppressLint("MissingPermission")
  private fun createAudioRecord(
    mediaProjection: MediaProjection,
    excludedUid: Int?,
  ): AudioRecord {
    val configBuilder = AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
      .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
      .addMatchingUsage(AudioAttributes.USAGE_GAME)
      .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
    if (excludedUid != null) {
      configBuilder.excludeUid(excludedUid)
    }
    val config = configBuilder.build()

    val format = AudioFormat.Builder()
      .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
      .setSampleRate(SAMPLE_RATE)
      .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
      .build()

    val minBuffer = AudioRecord.getMinBufferSize(
      SAMPLE_RATE,
      AudioFormat.CHANNEL_IN_STEREO,
      AudioFormat.ENCODING_PCM_16BIT,
    ).coerceAtLeast(CHUNK_BYTES * 2)

    val record = AudioRecord.Builder()
      .setAudioFormat(format)
      .setBufferSizeInBytes(minBuffer * 4)
      .setAudioPlaybackCaptureConfig(config)
      .build()

    if (record.state != AudioRecord.STATE_INITIALIZED) {
      record.release()
      error("Could not initialize Android audio playback capture.")
    }
    return record
  }

  private fun startReaderThread(initialRecord: AudioRecord) {
    initialRecord.startRecording()
    val thread = Thread({
      var currentRecord = initialRecord
      var recoverAttempts = 0
      var fatalFailure = false
      runCatching {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        val buffer = ByteArray(CHUNK_BYTES)
        while (running.get() && audioRecord === currentRecord) {
          // Non-blocking read prevents stalling inside AHAL_StreamRemoteSubmix when the
          // playing app pauses and Android puts REMOTE_SUBMIX into threadLoop_standby.
          // LocalMediaServer handles exact 1.000x real-time silence pacing during standby gaps.
          val read = try {
            currentRecord.read(buffer, 0, buffer.size, AudioRecord.READ_NON_BLOCKING)
          } catch (_: Throwable) {
            AudioRecord.ERROR_DEAD_OBJECT
          }
          if (!running.get() || audioRecord !== currentRecord) break
          when {
            read > 0 -> {
              recoverAttempts = 0
              if (subscribers.isEmpty()) continue
              val payload = buffer.copyOf(read)
              for (queue in subscribers) {
                while (!queue.offer(payload)) {
                  queue.poll()
                }
              }
            }
            read == 0 -> {
              try {
                Thread.sleep(8)
              } catch (_: InterruptedException) {
                break
              }
            }
            else -> {
              // Attempt automatic AudioRecord recreation on transient HAL/AudioFlinger resets.
              recoverAttempts++
              if (recoverAttempts > MAX_RECOVER_ATTEMPTS) {
                fatalFailure = true
                break
              }
              try {
                Thread.sleep(250L * recoverAttempts)
              } catch (_: InterruptedException) {
                break
              }
              val replacement = recreateAudioRecord(currentRecord)
              if (replacement == null) {
                fatalFailure = true
                break
              }
              currentRecord = replacement
            }
          }
        }
      }
      if (fatalFailure && running.get()) {
        stop()
        onStoppedExternally()
      }
    }, "sonos-audio-capture")
    thread.isDaemon = true
    worker = thread
    thread.start()
  }

  private fun recreateAudioRecord(failedRecord: AudioRecord): AudioRecord? {
    synchronized(recordLock) {
      if (!running.get() || audioRecord !== failedRecord) return null
      val proj = projection ?: return null
      runCatching { failedRecord.stop() }
      runCatching { failedRecord.release() }
      val next = runCatching {
        createAudioRecord(proj, activeExcludedUid).also { it.startRecording() }
      }.getOrNull()
      audioRecord = next
      return next
    }
  }

  fun stop() {
    running.set(false)
    synchronized(recordLock) {
      val currentWorker = worker
      worker = null
      currentWorker?.interrupt()

      val currentRecord = audioRecord
      audioRecord = null
      if (currentRecord != null) {
        runCatching { currentRecord.stop() }
        runCatching { currentRecord.release() }
      }

      val currentProjection = projection
      projection = null
      activeExcludedUid = null
      if (currentProjection != null) {
        runCatching { currentProjection.unregisterCallback(projectionCallback) }
        runCatching { currentProjection.stop() }
      }
    }

    // Wake blocked HTTP writers with a zero-length sentinel so they close promptly.
    val sentinel = ByteArray(0)
    for (queue in subscribers) {
      queue.clear()
      queue.offer(sentinel)
    }
  }
}
