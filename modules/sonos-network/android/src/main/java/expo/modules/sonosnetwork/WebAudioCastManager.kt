package expo.modules.sonosnetwork

import android.annotation.SuppressLint
import android.content.Context
import android.content.MutableContextWrapper
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

class BackgroundWebView(context: Context) : WebView(context) {
  @Volatile var keepAliveInBackground: Boolean = false

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(if (keepAliveInBackground) View.VISIBLE else visibility)
  }

  override fun dispatchWindowVisibilityChanged(visibility: Int) {
    super.dispatchWindowVisibilityChanged(if (keepAliveInBackground) View.VISIBLE else visibility)
  }
}

object WebAudioCastManager {
  private const val TAG = "WebAudioCast"
  private const val TARGET_RATE = AudioCaptureEngine.SAMPLE_RATE // 44100
  private const val SUBSCRIBER_QUEUE_CAPACITY = 90
  const val DEFAULT_URL = "https://m.youtube.com"

  private const val CHROME_MOBILE_UA =
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

  private val mainHandler = Handler(Looper.getMainLooper())
  private val artExecutor = Executors.newSingleThreadExecutor()
  private val subscribers = CopyOnWriteArrayList<ArrayBlockingQueue<ByteArray>>()
  private val casting = AtomicBoolean(false)
  private val lastAudioNanos = AtomicLong(0L)
  private val keepAliveRunnable = object : Runnable {
    override fun run() {
      if (!casting.get()) return
      val view = webView
      if (view != null) {
        view.onResume()
        view.resumeTimers()
        view.evaluateJavascript(
          "if(window.__sonosKeepAliveTick)window.__sonosKeepAliveTick();",
          null,
        )
      }
      mainHandler.postDelayed(this, 12_000L)
    }
  }

  @Volatile private var webView: BackgroundWebView? = null
  @Volatile private var contextWrapper: MutableContextWrapper? = null
  @Volatile private var currentUrl: String = DEFAULT_URL
  @Volatile private var currentTitle: String = ""
  @Volatile private var currentArtist: String = ""
  @Volatile private var currentArtwork: String = ""
  @Volatile private var lastFetchedArtworkUrl: String = ""
  @Volatile private var mediaPlaying: Boolean = false
  @Volatile private var mediaPositionSec: Double = 0.0
  @Volatile private var mediaDurationSec: Double = 0.0
  @Volatile private var mediaUpdatedAtMs: Long = 0L
  @Volatile private var canGoBackState: Boolean = false
  @Volatile private var canGoForwardState: Boolean = false
  @Volatile var onMetadataChanged: ((artworkJpeg: ByteArray?) -> Unit)? = null

  val isCasting: Boolean
    get() = casting.get()

  val hasRecentAudio: Boolean
    get() = System.nanoTime() - lastAudioNanos.get() < 3_000_000_000L

  val listenerCount: Int
    get() = subscribers.size

  val isPlaying: Boolean
    get() = mediaPlaying

  val title: String
    get() = currentTitle

  val artist: String
    get() = currentArtist

  val artwork: String
    get() = currentArtwork

  val positionSec: Long
    get() = mediaPositionSec.toLong().coerceAtLeast(0L)

  val durationSec: Long
    get() = mediaDurationSec.toLong().coerceAtLeast(0L)

  fun subscribe(): ArrayBlockingQueue<ByteArray> {
    val queue = ArrayBlockingQueue<ByteArray>(SUBSCRIBER_QUEUE_CAPACITY)
    subscribers.add(queue)
    return queue
  }

  fun unsubscribe(queue: ArrayBlockingQueue<ByteArray>) {
    subscribers.remove(queue)
  }

  fun stateMap(): Map<String, Any> = mapOf(
    "casting" to casting.get(),
    "url" to currentUrl,
    "title" to currentTitle,
    "artist" to currentArtist,
    "artwork" to currentArtwork,
    "playing" to mediaPlaying,
    "position" to mediaPositionSec,
    "duration" to mediaDurationSec,
    "updatedAt" to mediaUpdatedAtMs,
    "canGoBack" to canGoBackState,
    "canGoForward" to canGoForwardState,
    "hasAudio" to hasRecentAudio,
    "listeners" to subscribers.size,
  )

  fun attachTo(container: ViewGroup, initialUrl: String?) {
    mainHandler.post {
      val view = ensureWebView(container.context)
      contextWrapper?.baseContext = container.context
      val existingParent = view.parent as? ViewGroup
      if (existingParent !== container) {
        existingParent?.removeView(view)
        container.removeAllViews()
        container.addView(
          view,
          ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
          ),
        )
      }
      if (!initialUrl.isNullOrBlank() && view.url.isNullOrBlank()) {
        currentUrl = initialUrl
        view.loadUrl(initialUrl)
      }
      view.onResume()
      view.resumeTimers()
    }
  }

  fun detachFrom(container: ViewGroup) {
    mainHandler.post {
      val view = webView ?: return@post
      if (view.parent === container) {
        container.removeView(view)
        contextWrapper?.baseContext = container.context.applicationContext
      }
    }
  }

  fun loadUrl(context: Context, rawUrl: String) {
    val normalized = normalizeUrl(rawUrl)
    currentUrl = normalized
    mainHandler.post {
      val view = ensureWebView(context)
      view.loadUrl(normalized)
    }
  }

  fun goBack() {
    mainHandler.post {
      val view = webView ?: return@post
      if (view.canGoBack()) view.goBack()
      syncNavState(view)
    }
  }

  fun goForward() {
    mainHandler.post {
      val view = webView ?: return@post
      if (view.canGoForward()) view.goForward()
      syncNavState(view)
    }
  }

  fun reload() {
    mainHandler.post {
      val view = webView ?: return@post
      view.reload()
    }
  }

  fun controlTransport(action: String) {
    mainHandler.post {
      val view = webView ?: return@post
      when (action) {
        "Play" -> {
          mediaPlaying = true
          mediaUpdatedAtMs = System.currentTimeMillis()
          view.evaluateJavascript("if(window.__sonosMediaCmd)window.__sonosMediaCmd('play');", null)
        }
        "Pause" -> {
          mediaPlaying = false
          mediaUpdatedAtMs = System.currentTimeMillis()
          view.evaluateJavascript("if(window.__sonosMediaCmd)window.__sonosMediaCmd('pause');", null)
        }
        "Next" -> {
          mediaPositionSec = 0.0
          mediaUpdatedAtMs = System.currentTimeMillis()
          view.evaluateJavascript("if(window.__sonosMediaCmd)window.__sonosMediaCmd('next');", null)
        }
        "Previous" -> {
          mediaPositionSec = 0.0
          mediaUpdatedAtMs = System.currentTimeMillis()
          view.evaluateJavascript("if(window.__sonosMediaCmd)window.__sonosMediaCmd('previous');", null)
        }
      }
    }
  }

  fun seekTo(seconds: Double) {
    val target = seconds.coerceAtLeast(0.0)
    mediaPositionSec = target
    mediaUpdatedAtMs = System.currentTimeMillis()
    mainHandler.post {
      val view = webView ?: return@post
      view.evaluateJavascript("if(window.__sonosSeekTo)window.__sonosSeekTo($target);", null)
    }
  }

  fun setCasting(context: Context, enabled: Boolean, pauseOnStop: Boolean = false) {
    casting.set(enabled)
    mainHandler.post {
      mainHandler.removeCallbacks(keepAliveRunnable)
      val view = if (enabled) ensureWebView(context) else webView
      if (view != null) {
        view.keepAliveInBackground = enabled
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          // Keep Chromium's sandboxed WebView renderer bound at IMPORTANT priority even when not visible
          // so Android's Cached App Freezer does not freeze YouTube audio in the background.
          view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, !enabled)
        }
        view.onResume()
        view.resumeTimers()
        val js = buildString {
          append("window.__sonosCastActive = ")
          append(if (enabled) "true" else "false")
          append("; window.__sonosKeepAlive = ")
          append(if (enabled) "true" else "false")
          append("; if (window.__sonosUpdateCastState) window.__sonosUpdateCastState(")
          append(if (enabled) "true" else "false")
          append(", ")
          append(if (!enabled && pauseOnStop) "true" else "false")
          append(");")
        }
        view.evaluateJavascript(js, null)
        if (enabled) {
          mainHandler.postDelayed(keepAliveRunnable, 12_000L)
        }
      }
    }
    if (!enabled) {
      val sentinel = ByteArray(0)
      for (queue in subscribers) {
        queue.clear()
        queue.offer(sentinel)
      }
    }
  }

  fun stopAll() {
    setCasting(
      context = contextWrapper ?: return,
      enabled = false,
      pauseOnStop = true,
    )
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun ensureWebView(context: Context): BackgroundWebView {
    webView?.let { return it }
    val wrapper = MutableContextWrapper(context.applicationContext)
    contextWrapper = wrapper
    val view = BackgroundWebView(wrapper).apply {
      settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        databaseEnabled = true
        mediaPlaybackRequiresUserGesture = false
        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        userAgentString = CHROME_MOBILE_UA
        useWideViewPort = true
        loadWithOverviewMode = true
        setSupportZoom(true)
        builtInZoomControls = true
        displayZoomControls = false
      }
      val cookies = CookieManager.getInstance()
      cookies.setAcceptCookie(true)
      cookies.setAcceptThirdPartyCookies(this, true)
      addJavascriptInterface(JsBridge(), "__sonosWebBridge")
      webChromeClient = object : WebChromeClient() {
        override fun onReceivedTitle(v: WebView?, title: String?) {
          if (!title.isNullOrBlank()) {
            currentTitle = cleanTitle(title)
          }
        }
      }
      webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(v: WebView?, request: WebResourceRequest?): Boolean {
          val scheme = request?.url?.scheme?.lowercase() ?: return false
          // Keep http/https navigation inside our WebView; block intent:// redirects to external YouTube app.
          return scheme != "http" && scheme != "https"
        }

        override fun onPageFinished(v: WebView?, url: String?) {
          if (v == null) return
          if (!url.isNullOrBlank()) currentUrl = url
          syncNavState(v)
          injectAudioHook(v)
        }

        override fun doUpdateVisitedHistory(v: WebView?, url: String?, isReload: Boolean) {
          if (v == null) return
          if (!url.isNullOrBlank()) currentUrl = url
          syncNavState(v)
          injectAudioHook(v)
        }
      }
      keepAliveInBackground = casting.get()
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, !casting.get())
      }
    }
    webView = view
    return view
  }

  private fun syncNavState(view: WebView) {
    canGoBackState = view.canGoBack()
    canGoForwardState = view.canGoForward()
  }

  private fun injectAudioHook(view: WebView) {
    val active = if (casting.get()) "true" else "false"
    view.evaluateJavascript(
      "window.__sonosCastActive=$active;window.__sonosKeepAlive=$active;$HOOK_JS",
      null,
    )
  }

  private fun normalizeUrl(raw: String): String {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return DEFAULT_URL
    return if (trimmed.startsWith("http://", ignoreCase = true) ||
      trimmed.startsWith("https://", ignoreCase = true)
    ) {
      trimmed
    } else if (trimmed.contains('.') && !trimmed.contains(' ')) {
      "https://$trimmed"
    } else {
      "https://m.youtube.com/results?search_query=${java.net.URLEncoder.encode(trimmed, "UTF-8")}"
    }
  }

  private fun cleanTitle(raw: String): String =
    raw.trim()
      .replace(Regex("^\\(\\d+\\)\\s*"), "")
      .removeSuffix(" - YouTube")
      .removeSuffix(" - YouTube Music")
      .removeSuffix("_哔哩哔哩_bilibili")
      .trim()

  fun fetchCurrentArtworkJpeg(): ByteArray? {
    val artUrl = currentArtwork.trim()
    if (!artUrl.startsWith("https://", ignoreCase = true) && !artUrl.startsWith("http://", ignoreCase = true)) {
      return null
    }
    return downloadJpeg(artUrl)
  }

  private fun downloadJpeg(urlText: String): ByteArray? = runCatching {
    val conn = (URL(urlText).openConnection() as HttpURLConnection).apply {
      connectTimeout = 2500
      readTimeout = 2500
      instanceFollowRedirects = true
    }
    try {
      if (conn.responseCode !in 200..299) return null
      val raw = conn.inputStream.use { it.readBytes() }
      if (raw.isEmpty() || raw.size > 4 * 1024 * 1024) return null
      val decoded = BitmapFactory.decodeByteArray(raw, 0, raw.size) ?: return null
      val width = decoded.width
      val height = decoded.height
      if (width <= 0 || height <= 0) {
        decoded.recycle()
        return null
      }
      val maxDim = 600
      val scale = if (maxOf(width, height) > maxDim) {
        maxDim.toFloat() / maxOf(width, height).toFloat()
      } else {
        1f
      }
      val target = if (scale < 1f) {
        Bitmap.createScaledBitmap(
          decoded,
          (width * scale).toInt().coerceAtLeast(1),
          (height * scale).toInt().coerceAtLeast(1),
          true,
        )
      } else {
        decoded
      }
      val out = ByteArrayOutputStream(16 * 1024)
      target.compress(Bitmap.CompressFormat.JPEG, 85, out)
      if (target !== decoded) target.recycle()
      decoded.recycle()
      out.toByteArray().takeIf { it.isNotEmpty() }
    } finally {
      conn.disconnect()
    }
  }.getOrNull()

  private class JsBridge {
    @JavascriptInterface
    fun pushPcmBase64(b64: String, sampleRate: Int) {
      if (!casting.get() || b64.isEmpty()) return
      val decoded = runCatching { Base64.decode(b64, Base64.DEFAULT) }.getOrNull() ?: return
      if (decoded.size < 4) return
      val pcm = if (sampleRate > 0 && sampleRate != TARGET_RATE) {
        resampleStereo16Le(decoded, sampleRate, TARGET_RATE)
      } else {
        decoded
      }
      lastAudioNanos.set(System.nanoTime())
      if (subscribers.isEmpty()) return
      for (queue in subscribers) {
        while (!queue.offer(pcm)) {
          queue.poll()
        }
      }
    }

    @JavascriptInterface
    fun updateMetadata(
      url: String,
      title: String,
      artist: String,
      artwork: String,
      playing: Boolean,
      positionSec: Double,
      durationSec: Double,
    ) {
      if (url.isNotBlank()) currentUrl = url
      if (title.isNotBlank()) currentTitle = cleanTitle(title)
      if (artist.isNotBlank()) currentArtist = artist.trim()
      val cleanArt = artwork.trim()
      val artChanged = cleanArt.isNotEmpty() && cleanArt != currentArtwork
      if (cleanArt.isNotEmpty()) currentArtwork = cleanArt
      mediaPlaying = playing
      mediaPositionSec = if (positionSec.isFinite() && positionSec >= 0.0) positionSec else 0.0
      mediaDurationSec = if (durationSec.isFinite() && durationSec > 0.0) durationSec else 0.0
      mediaUpdatedAtMs = System.currentTimeMillis()

      if (casting.get() && artChanged && cleanArt != lastFetchedArtworkUrl) {
        lastFetchedArtworkUrl = cleanArt
        artExecutor.execute {
          val jpeg = downloadJpeg(cleanArt)
          onMetadataChanged?.invoke(jpeg)
        }
      }
    }

    @JavascriptInterface
    fun logDebug(message: String) {
      Log.i(TAG, message)
    }
  }

  private fun resampleStereo16Le(input: ByteArray, srcRate: Int, dstRate: Int): ByteArray {
    val inFrames = input.size / 4
    if (inFrames <= 1) return input
    val outFrames = ((inFrames.toLong() * dstRate.toLong()) / srcRate.toLong()).toInt().coerceAtLeast(1)
    val out = ByteArray(outFrames * 4)
    val step = inFrames.toDouble() / outFrames.toDouble()

    fun sampleAt(frameIdx: Int, channel: Int): Int {
      val off = frameIdx * 4 + channel * 2
      val lo = input[off].toInt() and 0xFF
      val hi = input[off + 1].toInt()
      return (hi shl 8) or lo
    }

    var o = 0
    for (f in 0 until outFrames) {
      val pos = f * step
      val i0 = pos.toInt().coerceIn(0, inFrames - 1)
      val i1 = (i0 + 1).coerceAtMost(inFrames - 1)
      val frac = pos - i0
      val l = (sampleAt(i0, 0) + (sampleAt(i1, 0) - sampleAt(i0, 0)) * frac).toInt().coerceIn(-32768, 32767)
      val r = (sampleAt(i0, 1) + (sampleAt(i1, 1) - sampleAt(i0, 1)) * frac).toInt().coerceIn(-32768, 32767)
      out[o++] = (l and 0xFF).toByte()
      out[o++] = ((l ushr 8) and 0xFF).toByte()
      out[o++] = (r and 0xFF).toByte()
      out[o++] = ((r ushr 8) and 0xFF).toByte()
    }
    return out
  }

  private val HOOK_JS = """
    (function() {
      if (window.__sonosHookInstalled) {
        if (window.__sonosUpdateCastState) {
          window.__sonosUpdateCastState(!!window.__sonosCastActive, false);
        }
        return;
      }
      window.__sonosHookInstalled = true;

      try {
        Object.defineProperty(document, 'hidden', {
          configurable: true,
          get: function() { return false; }
        });
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: function() { return 'visible'; }
        });
        document.addEventListener('visibilitychange', function(e) {
          if (window.__sonosKeepAlive) {
            e.stopImmediatePropagation();
          }
        }, true);
      } catch (_) {}

      var ctx = null;
      var outGain = null;
      var processor = null;
      var hooked = new WeakMap();
      var userPaused = false;
      var hadStartedPlayback = false;

      function primaryMedia() {
        var list = document.querySelectorAll('video, audio');
        var fallback = null;
        for (var i = 0; i < list.length; i++) {
          var el = list[i];
          if (!el.paused && !el.ended && el.readyState >= 2) return el;
          if (!fallback && el.readyState >= 1) fallback = el;
        }
        return fallback || list[0] || null;
      }

      function ensureAudioGraph() {
        if (!ctx) {
          var AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return false;
          try {
            ctx = new AC({ sampleRate: 44100 });
          } catch (_) {
            ctx = new AC();
          }
          // 2048 frames (~46ms at 44.1kHz) keeps control latency low while staying light on CPU.
          processor = ctx.createScriptProcessor(2048, 2, 2);
          outGain = ctx.createGain();
          outGain.gain.value = window.__sonosCastActive ? 0 : 1;
          processor.connect(outGain);
          outGain.connect(ctx.destination);

          var loggedFirst = false;
          processor.onaudioprocess = function(ev) {
            var inBuf = ev.inputBuffer;
            var outBuf = ev.outputBuffer;
            var ch0 = inBuf.getChannelData(0);
            var ch1 = inBuf.numberOfChannels > 1 ? inBuf.getChannelData(1) : ch0;
            outBuf.getChannelData(0).set(ch0);
            if (outBuf.numberOfChannels > 1) outBuf.getChannelData(1).set(ch1);

            if (!window.__sonosCastActive || !window.__sonosWebBridge) return;
            var frames = ch0.length;
            var bytes = new Uint8Array(frames * 4);
            var nonZero = false;
            var o = 0;
            for (var i = 0; i < frames; i++) {
              var l = ch0[i];
              var r = ch1[i];
              if (l > 1) l = 1; else if (l < -1) l = -1;
              if (r > 1) r = 1; else if (r < -1) r = -1;
              var il = (l < 0 ? l * 32768 : l * 32767) | 0;
              var ir = (r < 0 ? r * 32768 : r * 32767) | 0;
              if (!nonZero && (il !== 0 || ir !== 0)) nonZero = true;
              bytes[o++] = il & 255;
              bytes[o++] = (il >> 8) & 255;
              bytes[o++] = ir & 255;
              bytes[o++] = (ir >> 8) & 255;
            }
            if (!nonZero) return;
            if (!loggedFirst) {
              loggedFirst = true;
              try {
                window.__sonosWebBridge.logDebug('Captured non-zero WebAudio PCM at ' + ctx.sampleRate + 'Hz');
              } catch (_) {}
            }
            var bin = '';
            for (var j = 0; j < bytes.length; j += 8192) {
              bin += String.fromCharCode.apply(null, bytes.subarray(j, j + 8192));
            }
            try {
              window.__sonosWebBridge.pushPcmBase64(btoa(bin), ctx.sampleRate | 0);
            } catch (_) {}
          };
        }
        if (ctx && ctx.state === 'suspended') {
          ctx.resume().catch(function() {});
        }
        if (outGain) {
          outGain.gain.value = window.__sonosCastActive ? 0 : 1;
        }
        return true;
      }

      function hookMediaElement(el) {
        if (!el || hooked.has(el)) return;
        if (!ensureAudioGraph()) return;
        try {
          var src = ctx.createMediaElementSource(el);
          src.connect(processor);
          hooked.set(el, src);
        } catch (err) {
          try {
            window.__sonosWebBridge.logDebug('Hook error: ' + String(err));
          } catch (_) {}
        }
      }

      function scanElements() {
        var list = document.querySelectorAll('video, audio');
        for (var i = 0; i < list.length; i++) {
          var el = list[i];
          if (!hooked.has(el) && (!el.paused || el.readyState > 0)) {
            hookMediaElement(el);
          }
        }
      }

      function dismissIdlePrompts() {
        if (!window.__sonosCastActive) return;
        try {
          var btn = document.querySelector('yt-confirm-dialog-renderer #confirm-button button, .yt-confirm-dialog-renderer button[aria-label="Yes"]');
          if (btn && btn.offsetParent !== null) btn.click();
        } catch (_) {}
      }

      window.__sonosUpdateCastState = function(active, pauseMedia) {
        window.__sonosCastActive = !!active;
        window.__sonosKeepAlive = !!active;
        if (active) {
          ensureAudioGraph();
          scanElements();
        }
        if (outGain) {
          outGain.gain.value = active ? 0 : 1;
        }
        if (pauseMedia) {
          var list = document.querySelectorAll('video, audio');
          for (var i = 0; i < list.length; i++) {
            try { list[i].pause(); } catch (_) {}
          }
        }
        reportMetadata();
      };

      window.__sonosMediaCmd = function(cmd) {
        var el = primaryMedia();
        if (cmd === 'play') {
          userPaused = false;
          ensureAudioGraph();
          if (el) {
            hookMediaElement(el);
            el.play().catch(function() {});
          }
        } else if (cmd === 'pause') {
          userPaused = true;
          if (el) el.pause();
        } else if (cmd === 'next') {
          userPaused = false;
          var nextBtn = document.querySelector(
            '.ytp-next-button, button[aria-label*="Next"], button[aria-label*="下一个"], .next-button, .bpx-player-ctrl-next'
          );
          if (nextBtn) {
            nextBtn.click();
          } else if (el && isFinite(el.duration) && el.duration > 0) {
            el.currentTime = Math.max(0, el.duration - 0.5);
          }
        } else if (cmd === 'previous') {
          userPaused = false;
          if (el && el.currentTime > 4) {
            el.currentTime = 0;
          } else {
            var prevBtn = document.querySelector(
              '.ytp-prev-button, button[aria-label*="Previous"], button[aria-label*="上一个"], .previous-button'
            );
            if (prevBtn) prevBtn.click();
            else history.back();
          }
        }
        setTimeout(reportMetadata, 120);
      };

      window.__sonosKeepAliveTick = function() {
        if (!window.__sonosCastActive) return;
        ensureAudioGraph();
        scanElements();
        dismissIdlePrompts();
        if (ctx && ctx.state === 'suspended') {
          ctx.resume().catch(function() {});
        }
        var el = primaryMedia();
        if (el && hadStartedPlayback && !userPaused && el.paused && !el.ended && el.readyState >= 2) {
          el.play().catch(function() {});
        }
        reportMetadata();
      };

      window.__sonosSeekTo = function(sec) {
        var el = primaryMedia();
        if (!el || typeof sec !== 'number' || !isFinite(sec)) return;
        var max = isFinite(el.duration) && el.duration > 0 ? el.duration : sec;
        el.currentTime = Math.max(0, Math.min(max, sec));
        setTimeout(reportMetadata, 120);
      };

      document.addEventListener('play', function(e) {
        if (e.target && (e.target.tagName === 'VIDEO' || e.target.tagName === 'AUDIO')) {
          userPaused = false;
          hadStartedPlayback = true;
          hookMediaElement(e.target);
          reportMetadata();
        }
      }, true);

      document.addEventListener('playing', function(e) {
        if (e.target && (e.target.tagName === 'VIDEO' || e.target.tagName === 'AUDIO')) {
          userPaused = false;
          hadStartedPlayback = true;
          ensureAudioGraph();
          hookMediaElement(e.target);
          reportMetadata();
        }
      }, true);

      document.addEventListener('pause', function(e) {
        if (e.target && (e.target.tagName === 'VIDEO' || e.target.tagName === 'AUDIO')) {
          if (document.hasFocus()) userPaused = true;
          reportMetadata();
        }
      }, true);

      function unlockAudio() {
        if (window.__sonosCastActive) ensureAudioGraph();
        if (ctx && ctx.state === 'suspended') ctx.resume().catch(function() {});
      }
      document.addEventListener('click', unlockAudio, true);
      document.addEventListener('touchstart', unlockAudio, true);
      document.addEventListener('pointerdown', unlockAudio, true);

      function ytVideoId(u) {
        try {
          var parsed = new URL(u);
          var v = parsed.searchParams.get('v');
          if (v) return v;
          var m = /\/shorts\/([a-zA-Z0-9_-]{6,})/.exec(parsed.pathname);
          if (m) return m[1];
          if (parsed.hostname === 'youtu.be') {
            var seg = parsed.pathname.replace(/^\//, '').split('/')[0];
            if (seg) return seg;
          }
        } catch (_) {}
        return '';
      }

      function reportMetadata() {
        if (!window.__sonosWebBridge) return;
        var url = location.href || '';
        var ms = navigator.mediaSession && navigator.mediaSession.metadata;
        var title = (ms && ms.title) || document.title || '';
        var artist = (ms && ms.artist) || '';
        var artwork = '';
        if (ms && ms.artwork && ms.artwork.length > 0) {
          artwork = ms.artwork[ms.artwork.length - 1].src || '';
        }
        if (!artwork) {
          var vid = ytVideoId(url);
          if (vid) artwork = 'https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg';
        }
        if (!artwork) {
          var og = document.querySelector('meta[property="og:image"]');
          if (og && og.content) artwork = og.content;
        }
        if (!artist) {
          var ch = document.querySelector('.slim-owner-icon-and-title, ytm-slim-owner-renderer .slim-owner-channel-name, #channel-name');
          if (ch && ch.textContent) artist = ch.textContent.trim();
        }
        var el = primaryMedia();
        var playing = !!(el && !el.paused && !el.ended && el.readyState >= 2);
        var pos = el && isFinite(el.currentTime) ? el.currentTime : 0;
        var dur = el && isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
        try {
          window.__sonosWebBridge.updateMetadata(url, title, artist, artwork, playing, pos, dur);
        } catch (_) {}
      }

      setInterval(function() {
        if (window.__sonosCastActive) {
          scanElements();
          dismissIdlePrompts();
        }
        reportMetadata();
      }, 1500);
      scanElements();
      reportMetadata();
    })();
  """.trimIndent()
}
