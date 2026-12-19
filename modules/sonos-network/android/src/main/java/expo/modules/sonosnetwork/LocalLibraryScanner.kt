package expo.modules.sonosnetwork

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Size
import java.io.ByteArrayOutputStream

data class LocalAudioTrack(
  val id: String,
  val title: String,
  val artist: String,
  val album: String,
  val duration: Double,
  val mimeType: String,
  val ext: String,
  val size: Long,
  val albumId: Long,
) {
  fun toMap(): Map<String, Any> = mapOf(
    "id" to id,
    "title" to title,
    "artist" to artist,
    "album" to album,
    "duration" to duration,
    "mimeType" to mimeType,
    "ext" to ext,
    "size" to size,
  )
}

object LocalLibraryScanner {
  private val extensionByMime = mapOf(
    "audio/mpeg" to "mp3",
    "audio/mp3" to "mp3",
    "audio/flac" to "flac",
    "audio/x-flac" to "flac",
    "audio/mp4" to "m4a",
    "audio/m4a" to "m4a",
    "audio/x-m4a" to "m4a",
    "audio/aac" to "aac",
    "audio/wav" to "wav",
    "audio/x-wav" to "wav",
    "audio/wave" to "wav",
    "audio/ogg" to "ogg",
    "application/ogg" to "ogg",
    "audio/x-ms-wma" to "wma",
  )

  private val mimeByExtension = mapOf(
    "mp3" to "audio/mpeg",
    "flac" to "audio/flac",
    "m4a" to "audio/mp4",
    "mp4" to "audio/mp4",
    "aac" to "audio/aac",
    "wav" to "audio/wav",
    "ogg" to "audio/ogg",
    "wma" to "audio/x-ms-wma",
  )

  private val canonicalMime = mapOf(
    "mp3" to "audio/mpeg",
    "flac" to "audio/flac",
    "m4a" to "audio/mp4",
    "aac" to "audio/aac",
    "wav" to "audio/wav",
    "ogg" to "audio/ogg",
    "wma" to "audio/x-ms-wma",
  )

  fun scan(context: Context): List<LocalAudioTrack> {
    val resolver = context.contentResolver
    val projection = arrayOf(
      MediaStore.Audio.Media._ID,
      MediaStore.Audio.Media.TITLE,
      MediaStore.Audio.Media.DISPLAY_NAME,
      MediaStore.Audio.Media.ARTIST,
      MediaStore.Audio.Media.ALBUM,
      MediaStore.Audio.Media.ALBUM_ID,
      MediaStore.Audio.Media.DURATION,
      MediaStore.Audio.Media.MIME_TYPE,
      MediaStore.Audio.Media.SIZE,
    )
    val selection = "${MediaStore.Audio.Media.DURATION} >= 5000 AND " +
      "${MediaStore.Audio.Media.SIZE} > 0 AND " +
      "(${MediaStore.Audio.Media.IS_MUSIC} != 0 OR ${MediaStore.Audio.Media.IS_PODCAST} != 0)"
    val sortOrder = "${MediaStore.Audio.Media.DATE_ADDED} DESC"
    val results = mutableListOf<LocalAudioTrack>()
    resolver.query(
      MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
      projection,
      selection,
      null,
      sortOrder,
    )?.use { cursor ->
      val idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
      val titleCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
      val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
      val artistCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
      val albumCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
      val albumIdCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID)
      val durationCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
      val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE)
      val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)

      while (cursor.moveToNext()) {
        val displayName = cursor.getString(nameCol).orEmpty()
        val rawMime = cursor.getString(mimeCol)?.lowercase().orEmpty()
        val fileExt = displayName.substringAfterLast('.', "").lowercase()
        val ext = extensionByMime[rawMime] ?: if (fileExt in mimeByExtension) fileExt else continue
        val mime = canonicalMime[ext] ?: mimeByExtension[ext] ?: continue
        val rawTitle = cursor.getString(titleCol).orEmpty().trim()
        val fallbackTitle = displayName.substringBeforeLast('.').trim()
        val title = rawTitle.ifEmpty { fallbackTitle }.ifEmpty { "Untitled" }
        val artist = normalizeTag(cursor.getString(artistCol))
        val album = normalizeTag(cursor.getString(albumCol))
        val durationMs = cursor.getLong(durationCol).coerceAtLeast(0L)
        val size = cursor.getLong(sizeCol).coerceAtLeast(0L)
        val id = cursor.getLong(idCol)
        val albumId = cursor.getLong(albumIdCol)
        results.add(
          LocalAudioTrack(
            id = id.toString(),
            title = title,
            artist = artist,
            album = album,
            duration = durationMs / 1000.0,
            mimeType = mime,
            ext = ext,
            size = size,
            albumId = albumId,
          ),
        )
      }
    }
    return results
  }

  fun trackUri(id: Long): Uri =
    ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id)

  fun findMetadata(context: Context, id: Long): Pair<String, Long>? {
    val projection = arrayOf(
      MediaStore.Audio.Media.MIME_TYPE,
      MediaStore.Audio.Media.DISPLAY_NAME,
      MediaStore.Audio.Media.SIZE,
    )
    context.contentResolver.query(trackUri(id), projection, null, null, null)?.use { cursor ->
      if (!cursor.moveToFirst()) return null
      val rawMime = cursor.getString(0)?.lowercase().orEmpty()
      val displayName = cursor.getString(1).orEmpty()
      val size = cursor.getLong(2).coerceAtLeast(0L)
      val ext = extensionByMime[rawMime] ?: displayName.substringAfterLast('.', "").lowercase()
      val mime = canonicalMime[ext] ?: mimeByExtension[ext] ?: "audio/mpeg"
      return mime to size
    }
    return null
  }

  fun loadArtworkJpeg(context: Context, id: Long): ByteArray? {
    val uri = trackUri(id)
    // Prefer embedded track artwork (ID3/FLAC/MP4) first so loose tracks in the same folder
    // don't share a mismatched album thumbnail from MediaStore.
    val embedded = extractEmbeddedArtwork(context, uri)
    if (embedded != null) {
      return normalizeArtworkToJpeg(embedded, maxSize = 600)
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val bitmap = runCatching {
        context.contentResolver.loadThumbnail(uri, Size(512, 512), null)
      }.getOrNull()
      if (bitmap != null) {
        return compressBitmapToJpeg(bitmap)
      }
    }
    return null
  }

  private fun extractEmbeddedArtwork(context: Context, uri: Uri): ByteArray? {
    val retriever = MediaMetadataRetriever()
    return try {
      retriever.setDataSource(context, uri)
      retriever.embeddedPicture
    } catch (_: Throwable) {
      null
    } finally {
      runCatching { retriever.release() }
    }
  }

  private fun normalizeArtworkToJpeg(bytes: ByteArray, maxSize: Int): ByteArray? {
    if (bytes.isEmpty()) return null
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
    while (maxDim / sample > maxSize * 2) {
      sample *= 2
    }
    val decoded = BitmapFactory.decodeByteArray(
      bytes,
      0,
      bytes.size,
      BitmapFactory.Options().apply { inSampleSize = sample },
    ) ?: return null
    val scaled = if (maxOf(decoded.width, decoded.height) > maxSize) {
      val ratio = maxSize.toFloat() / maxOf(decoded.width, decoded.height).toFloat()
      val targetW = (decoded.width * ratio).toInt().coerceAtLeast(1)
      val targetH = (decoded.height * ratio).toInt().coerceAtLeast(1)
      Bitmap.createScaledBitmap(decoded, targetW, targetH, true).also {
        if (it !== decoded) decoded.recycle()
      }
    } else {
      decoded
    }
    return compressBitmapToJpeg(scaled)
  }

  private fun compressBitmapToJpeg(bitmap: Bitmap): ByteArray {
    return try {
      val output = ByteArrayOutputStream()
      bitmap.compress(Bitmap.CompressFormat.JPEG, 88, output)
      output.toByteArray()
    } finally {
      bitmap.recycle()
    }
  }

  private fun normalizeTag(raw: String?): String {
    val value = raw?.trim().orEmpty()
    return if (value.equals("<unknown>", ignoreCase = true)) "" else value
  }
}
