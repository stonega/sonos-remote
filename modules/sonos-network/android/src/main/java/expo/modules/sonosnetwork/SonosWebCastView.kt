package expo.modules.sonosnetwork

import android.content.Context
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

class SonosWebCastView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout: Boolean = true
  private var initialUrl: String = WebAudioCastManager.DEFAULT_URL

  fun setInitialUrl(url: String) {
    if (url.isNotBlank()) {
      initialUrl = url
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    WebAudioCastManager.attachTo(this, initialUrl)
  }

  override fun onDetachedFromWindow() {
    WebAudioCastManager.detachFrom(this)
    super.onDetachedFromWindow()
  }
}
