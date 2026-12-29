package com.bilingo.radio.ui.screens

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Vibrator
import android.os.VibratorManager
import android.os.VibrationEffect
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import android.content.BroadcastReceiver
import android.content.Intent
import android.content.IntentFilter
import com.bilingo.radio.MainActivity
import com.bilingo.radio.service.RadioForegroundService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.launch

fun Context.findMainActivity(): MainActivity? {
    var ctx: Context? = this
    while (ctx != null) {
        if (ctx is MainActivity) return ctx
        if (ctx is android.content.ContextWrapper) {
            ctx = ctx.baseContext
        } else {
            break
        }
    }
    return null
}

class WebAppInterface(
    private val context: Context,
    private val getWebView: () -> WebView?,
    private val onRetry: () -> Unit,
    private val onAppLoaded: () -> Unit
) {
    @Volatile
    var isDestroyed = false

    private var tts: android.speech.tts.TextToSpeech? = null
    private var isTtsReady = false
    private var isTtsInitializing = false
    val sttManager = com.bilingo.radio.stt.RadioStreamSttManager().apply {
        appContext = context.applicationContext
    }
    private val youtubeTranscriptManager = com.bilingo.radio.youtube.YouTubeTranscriptManager()
    private val youtubeNewsManager = com.bilingo.radio.youtube.YouTubeNewsManager(context = context.applicationContext)
    private val translationRepo = com.bilingo.radio.translation.GeminiTranslationRepository(context.applicationContext)

    init {
        try {
            sttManager.sanitizeAndValidateStats(context)
        } catch (_: Exception) {}

        sttManager.onSubtitleListener = { subtitle ->
            if (!isDestroyed && currentPlayingStreamUrl.isNotBlank()) {
                Handler(Looper.getMainLooper()).post {
                    if (isDestroyed || currentPlayingStreamUrl.isBlank()) return@post
                    try {
                        val webView = getWebView() ?: context.findMainActivity()?.activeWebView ?: return@post
                        val escapedEn = org.json.JSONObject.quote(subtitle.english)
                        val escapedZh = org.json.JSONObject.quote(subtitle.traditionalChinese)
                        val jsCode = """
                            (function() {
                                const sub = {
                                    id: '${subtitle.id}',
                                    timestamp: '${subtitle.timestamp}',
                                    createdAt: ${subtitle.createdAt},
                                    english: $escapedEn,
                                    traditionalChinese: $escapedZh,
                                    isFinal: true,
                                    isNative: true
                                };
                                if (window.handleNativeSubtitle) {
                                    window.handleNativeSubtitle(sub);
                                }
                                window.dispatchEvent(new CustomEvent('native-subtitle', { detail: sub }));
                                window.dispatchEvent(new CustomEvent('new-subtitle', { detail: sub }));
                                window.postMessage({ type: 'NEW_SUBTITLE', data: sub }, '*');
                            })();
                        """.trimIndent()
                        webView.evaluateJavascript(jsCode, null)
                    } catch (e: Throwable) {
                        android.util.Log.w("WebAppInterface", "Error sending subtitle to WebView: ${e.message}")
                    }
                }
            }
        }

        sttManager.onConnectionStateListener = { connected ->
            if (!isDestroyed) {
                Handler(Looper.getMainLooper()).post {
                    if (isDestroyed) return@post
                    try {
                        val webView = getWebView() ?: context.findMainActivity()?.activeWebView ?: return@post
                        webView.evaluateJavascript(
                            "window.postMessage({ type: 'STT_CONNECTION_STATE', connected: $connected }, '*');",
                            null
                        )
                    } catch (_: Throwable) {}
                }
            }
        }
    }

    fun destroy() {
        isDestroyed = true
        try {
            sttManager.stop()
        } catch (_: Exception) {}
        try {
            tts?.stop()
            tts?.shutdown()
            tts = null
            isTtsReady = false
        } catch (_: Exception) {}
    }

    private fun ensureTtsInitialized(onReady: (() -> Unit)? = null) {
        if (isTtsReady && tts != null) {
            onReady?.invoke()
            return
        }
        if (isTtsInitializing) return
        isTtsInitializing = true
        try {
            tts = android.speech.tts.TextToSpeech(context.applicationContext) { status ->
                isTtsInitializing = false
                if (status == android.speech.tts.TextToSpeech.SUCCESS) {
                    val result = tts?.setLanguage(java.util.Locale.US)
                    if (result != android.speech.tts.TextToSpeech.LANG_MISSING_DATA &&
                        result != android.speech.tts.TextToSpeech.LANG_NOT_SUPPORTED
                    ) {
                        isTtsReady = true
                        tts?.setSpeechRate(0.95f)
                        onReady?.invoke()
                    }
                }
            }
        } catch (e: Exception) {
            isTtsInitializing = false
            android.util.Log.w("WebAppInterface", "TTS init exception: ${e.message}")
        }
    }

    private var backgroundSleepHandler: Handler? = null
    private var backgroundSleepRunnable: Runnable? = null
    private var isBackgroundSleeping = false
    private var currentPlayingStreamUrl: String = ""
    private var lastKnownStationName: String = "YouTube 英語影音頻道"
    private var currentContentMode: String = "youtube"

    fun onAppBackground() {
        Handler(Looper.getMainLooper()).post {
            try {
                android.util.Log.i("WebAppInterface", "[Lifecycle] Screen-off/background detected. Starting 5-minute native STT sleep timer...")
                if (backgroundSleepHandler == null) {
                    backgroundSleepHandler = Handler(Looper.getMainLooper())
                }
                backgroundSleepRunnable?.let { backgroundSleepHandler?.removeCallbacks(it) }
                val runnable = Runnable {
                    android.util.Log.i("WebAppInterface", "[Background Saver 🌙] 5 minutes in background reached. Stopping native STT ($0/hr, 0 RPM). Radio continues playing.")
                    isBackgroundSleeping = true
                    sttManager.stop()
                }
                backgroundSleepRunnable = runnable
                backgroundSleepHandler?.postDelayed(runnable, 5 * 60 * 1000L)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    fun onAppForeground() {
        Handler(Looper.getMainLooper()).post {
            try {
                android.util.Log.i("WebAppInterface", "[Lifecycle] App returned to foreground/screen-on.")
                backgroundSleepRunnable?.let { backgroundSleepHandler?.removeCallbacks(it) }
                backgroundSleepRunnable = null
                if (currentContentMode != "radio") {
                    android.util.Log.i("WebAppInterface", "Foreground wakeup: current content mode is '$currentContentMode' (not radio), keeping radio STT stopped.")
                    sttManager.stop()
                    return@post
                }
                if (isBackgroundSleeping) {
                    isBackgroundSleeping = false
                    if (currentPlayingStreamUrl.isNotBlank()) {
                        android.util.Log.i("WebAppInterface", "[Foreground Wakeup ⚡] Waking up native STT streaming...")
                        sttManager.start(currentPlayingStreamUrl)
                    } else {
                        android.util.Log.i("WebAppInterface", "Foreground wakeup: radio not playing, keeping STT stopped.")
                        sttManager.stop()
                    }
                }
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    fun onNetworkRestoredInternal() {
        Handler(Looper.getMainLooper()).post {
            try {
                if (currentPlayingStreamUrl.isNotBlank()) {
                    android.util.Log.i("NativeAudioSTT", "Network restored with active playback: checking STT...")
                    sttManager.onNetworkRestored()
                } else {
                    android.util.Log.i("NativeAudioSTT", "Network restored but radio is not playing; keeping STT stopped.")
                    sttManager.stop()
                }
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun onNetworkRestored() {
        onNetworkRestoredInternal()
    }

    /** 取出（並清除）從 YouTube 分享進來的網址；沒有時回傳空字串。 */
    @JavascriptInterface
    fun consumeSharedYouTubeUrl(): String {
        val url = MainActivity.pendingSharedYouTubeUrl ?: return ""
        val title = MainActivity.pendingSharedYouTubeTitle ?: ""
        MainActivity.pendingSharedYouTubeUrl = null
        MainActivity.pendingSharedYouTubeTitle = null
        val fullscreen = MainActivity.pendingSharedFullscreen
        MainActivity.pendingSharedFullscreen = false
        return try {
            org.json.JSONObject().put("url", url).put("title", title).put("fullscreen", fullscreen).toString()
        } catch (e: Exception) {
            url
        }
    }

    /** 網頁有彈出視窗開著時為 true：返回鍵改成關閉視窗。 */
    @JavascriptInterface
    fun setWebBackEnabled(enabled: Boolean) {
        Handler(Looper.getMainLooper()).post {
            MainActivity.currentInstance?.setWebBackEnabled(enabled)
        }
    }

    /** 影片播放頁顯示時呼叫，允許手機打橫自動進入全螢幕。 */
    @JavascriptInterface
    fun setVideoRotationAllowed(allowed: Boolean) {
        Handler(Looper.getMainLooper()).post {
            MainActivity.currentInstance?.setVideoRotationAllowed(allowed)
        }
    }

    /** 影片全螢幕切換；forceLandscape 為 true 時強制橫向（按鈕進入）。 */
    @JavascriptInterface
    fun setVideoFullscreen(enabled: Boolean, forceLandscape: Boolean) {
        Handler(Looper.getMainLooper()).post {
            MainActivity.currentInstance?.setVideoFullscreen(enabled, forceLandscape)
        }
    }

    @JavascriptInterface
    fun setContentMode(mode: String) {
        Handler(Looper.getMainLooper()).post {
            try {
                val cleanMode = (mode ?: "radio").trim().lowercase()
                currentContentMode = cleanMode
                android.util.Log.i("WebAppInterface", "Content mode changed to: $currentContentMode")
                if (currentContentMode == "youtube") {
                    currentPlayingStreamUrl = ""
                    isBackgroundSleeping = false
                    sttManager.stop()
                    RadioForegroundService.stopNativePlayer()
                    RadioForegroundService.updateNotificationInfo(context, lastKnownStationName, false)
                    com.bilingo.radio.widget.RadioAppWidgetProvider.updateWidget(
                        context,
                        lastKnownStationName,
                        false,
                        playbackState = com.bilingo.radio.widget.RadioAppWidgetProvider.STATE_PAUSED
                    )
                } else if (currentContentMode == "live-video") {
                    // Prevent audio overlap: Stop native radio audio playback immediately
                    RadioForegroundService.stopNativePlayer()
                    // Note: sttManager stays active so live news subtitles continue streaming in background
                }
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun startLiveVideoStt(streamUrl: String, channelName: String) {
        Handler(Looper.getMainLooper()).post {
            try {
                currentContentMode = "live-video"
                val targetUrl = if (streamUrl.isNotBlank()) streamUrl else currentPlayingStreamUrl
                val name = if (channelName.isNotBlank()) channelName else lastKnownStationName
                android.util.Log.i("WebAppInterface", "startLiveVideoStt called for $name ($targetUrl)")

                // 1. Critical: Stop native speaker audio so radio sound never overlaps with video
                RadioForegroundService.stopNativePlayer()

                // 2. Start STT streaming silently in background for the active live video channel
                if (targetUrl.isNotBlank()) {
                    currentPlayingStreamUrl = targetUrl
                    lastKnownStationName = name
                    isBackgroundSleeping = false
                    sttManager.start(targetUrl, forceRestart = true)
                    RadioForegroundService.updateNotificationInfo(context, "$name (即時雙語字幕)", true)
                    com.bilingo.radio.widget.RadioAppWidgetProvider.updateWidget(
                        context,
                        name,
                        true,
                        playbackState = com.bilingo.radio.widget.RadioAppWidgetProvider.STATE_PLAYING
                    )
                }
            } catch (e: Exception) {
                android.util.Log.w("WebAppInterface", "startLiveVideoStt error: ${e.message}")
            }
        }
    }

    @JavascriptInterface
    fun onStationPlaybackChanged(streamUrl: String, stationName: String, isPlaying: Boolean) {
        Handler(Looper.getMainLooper()).post {
            try {
                if (stationName.isNotBlank()) {
                    lastKnownStationName = stationName
                }
                val displayName = if (stationName.isNotBlank()) stationName else lastKnownStationName
                if (isPlaying) {
                    if (streamUrl.isNotBlank()) {
                        currentPlayingStreamUrl = streamUrl
                    }
                    isBackgroundSleeping = false
                    android.util.Log.i("NativeAudioSTT", "Station playback active for $displayName: starting native STT stream.")
                    if (currentPlayingStreamUrl.isNotBlank()) {
                        sttManager.start(currentPlayingStreamUrl, forceRestart = true)
                    }
                    RadioForegroundService.onWebViewStartedPlayback(context, displayName)
                    RadioForegroundService.updateNotificationInfo(context, displayName, true)
                    com.bilingo.radio.widget.RadioAppWidgetProvider.updateWidget(
                        context,
                        displayName,
                        true,
                        playbackState = com.bilingo.radio.widget.RadioAppWidgetProvider.STATE_PLAYING
                    )
                } else {
                    currentPlayingStreamUrl = ""
                    isBackgroundSleeping = false
                    android.util.Log.i("NativeAudioSTT", "Station playback paused: stopping native STT.")
                    sttManager.stop()
                    RadioForegroundService.updateNotificationInfo(context, displayName, false)
                    com.bilingo.radio.widget.RadioAppWidgetProvider.updateWidget(
                        context,
                        displayName,
                        false,
                        playbackState = com.bilingo.radio.widget.RadioAppWidgetProvider.STATE_PAUSED
                    )
                }
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun startBackupStt(streamUrl: String) {
        Handler(Looper.getMainLooper()).post {
            try {
                android.util.Log.w("NativeAudioSTT", "Primary Groq stream unavailable. Activating Deepgram paid backup STT: $streamUrl")
                sttManager.start(streamUrl)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun stopBackupStt() {
        Handler(Looper.getMainLooper()).post {
            try {
                android.util.Log.i("NativeAudioSTT", "Stopping Deepgram backup STT, returning to standby.")
                sttManager.stop()
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun speak(text: String) {
        speakWithRate(text, 1.0f)
    }

    @JavascriptInterface
    fun speak(text: String, rate: Double) {
        speakWithRate(text, rate.toFloat())
    }

    @JavascriptInterface
    fun speakWithRate(text: String, rate: Float) {
        Handler(Looper.getMainLooper()).post {
            try {
                if (text.isBlank()) return@post
                ensureTtsInitialized {
                    try {
                        tts?.stop()
                        val safeRate = rate.coerceIn(0.4f, 2.0f)
                        tts?.setSpeechRate(safeRate)
                        tts?.setPitch(1.0f) // Keep normal natural pitch, no deep voice
                        tts?.speak(text, android.speech.tts.TextToSpeech.QUEUE_FLUSH, null, "bilingo_tts_${System.currentTimeMillis()}")
                    } catch (e: Exception) {
                        e.printStackTrace()
                    }
                }
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun stopSpeak() {
        Handler(Looper.getMainLooper()).post {
            try {
                tts?.stop()
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun logMessage(msg: String) {
        android.util.Log.d("BilingoJS", msg)
    }

    @JavascriptInterface
    fun retryConnection() {
        Handler(Looper.getMainLooper()).post {
            try {
                onRetry()
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun onPageReady() {
        Handler(Looper.getMainLooper()).post {
            try {
                onAppLoaded()
                val prefs = context.getSharedPreferences("bilingo_widget_prefs", Context.MODE_PRIVATE)
                val isPlaying = prefs.getBoolean("widget_is_playing", false)
                val stationName = (prefs.getString("widget_station_name", "NHK World Radio Japan") ?: "NHK World Radio Japan").replace("'", "\\'")
                val sleepMinutes = prefs.getInt("widget_sleep_minutes", 0)
                if (isPlaying) {
                    val webView = getWebView() ?: context.findMainActivity()?.activeWebView
                    webView?.evaluateJavascript(
                        "window.postMessage({ type: 'SYNC_WIDGET_PLAYBACK', isPlaying: true, stationName: '$stationName', sleepMinutes: $sleepMinutes }, '*');",
                        null
                    )
                }
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun getWidgetPlaybackState(): String {
        return try {
            val prefs = context.getSharedPreferences("bilingo_widget_prefs", Context.MODE_PRIVATE)
            val isPlaying = prefs.getBoolean("widget_is_playing", false)
            val stationName = prefs.getString("widget_station_name", "NHK World Radio Japan") ?: "NHK World Radio Japan"
            val sleepMinutes = prefs.getInt("widget_sleep_minutes", 0)
            org.json.JSONObject().apply {
                put("isPlaying", isPlaying)
                put("stationName", stationName)
                put("sleepMinutes", sleepMinutes)
            }.toString()
        } catch (e: Exception) {
            "{}"
        }
    }

    @JavascriptInterface
    fun updatePlayerNotification(stationName: String, isPlaying: Boolean) {
        Handler(Looper.getMainLooper()).post {
            try {
                if (isPlaying) {
                    RadioForegroundService.onWebViewStartedPlayback(context, stationName)
                }
                RadioForegroundService.updateNotificationInfo(context, stationName, isPlaying)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun updateWidgetState(stationName: String, isPlaying: Boolean, sleepMinutes: Int) {
        Handler(Looper.getMainLooper()).post {
            try {
                com.bilingo.radio.widget.RadioAppWidgetProvider.updateWidget(context, stationName, isPlaying, sleepMinutes)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun updateWidgetPlaybackStatus(stationName: String, isPlaying: Boolean, sleepMinutes: Int, status: String) {
        Handler(Looper.getMainLooper()).post {
            try {
                if (stationName.isNotBlank()) {
                    lastKnownStationName = stationName
                }
                val displayName = if (stationName.isNotBlank()) stationName else lastKnownStationName
                RadioForegroundService.updateNotificationInfo(context, displayName, isPlaying, sleepMinutes)
                com.bilingo.radio.widget.RadioAppWidgetProvider.updateWidget(
                    context,
                    displayName,
                    isPlaying,
                    sleepMinutes,
                    playbackState = status
                )
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun updateSleepTimer(sleepMinutes: Int) {
        Handler(Looper.getMainLooper()).post {
            try {
                RadioForegroundService.updateSleepTimer(context, sleepMinutes)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun isNotificationPermissionGranted(): Boolean {
        return context.findMainActivity()?.isNotificationPermissionGranted() ?: true
    }

    @JavascriptInterface
    fun requestNotificationPermission() {
        Handler(Looper.getMainLooper()).post {
            try {
                context.findMainActivity()?.requestNotificationPermission()
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun openNotificationSettings() {
        Handler(Looper.getMainLooper()).post {
            try {
                context.findMainActivity()?.openNotificationSettings()
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun stopNotificationService() {
        Handler(Looper.getMainLooper()).post {
            try {
                RadioForegroundService.stopService(context)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun vibrate(durationMs: Long) {
        Handler(Looper.getMainLooper()).post {
            try {
                val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vibratorManager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                    vibratorManager?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                }
                if (vibrator?.hasVibrator() == true) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        vibrator.vibrate(VibrationEffect.createOneShot(durationMs.coerceIn(20, 1000), VibrationEffect.DEFAULT_AMPLITUDE))
                    } else {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(durationMs.coerceIn(20, 1000))
                    }
                }
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun checkForAppUpdate() {
        Handler(Looper.getMainLooper()).post {
            try {
                context.findMainActivity()?.checkForAppUpdate(isManualCheck = true)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    @JavascriptInterface
    fun savePersistentData(key: String, value: String) {
        try {
            val prefs = context.getSharedPreferences("bilingo_persistent_data", Context.MODE_PRIVATE)
            prefs.edit().putString(key, value).apply()
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    @JavascriptInterface
    fun getPersistentData(key: String): String {
        return try {
            val prefs = context.getSharedPreferences("bilingo_persistent_data", Context.MODE_PRIVATE)
            prefs.getString(key, "") ?: ""
        } catch (e: Exception) {
            ""
        }
    }

    @JavascriptInterface
    fun getNativeSttUsage(): String {
        return try {
            sttManager.getUsageStatsJson(context)
        } catch (e: Exception) {
            "{}"
        }
    }

    @JavascriptInterface
    fun setActiveStationsCount(count: Int): Boolean {
        return try {
            sttManager.activeStationsCount = count
            true
        } catch (e: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun resetSttUsage(): Boolean {
        return try {
            sttManager.resetUsageStats(context)
            true
        } catch (e: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun exitApp(clearCache: Boolean) {
        Handler(Looper.getMainLooper()).post {
            try {
                sttManager.stop()
                tts?.stop()
                RadioForegroundService.stopService(context)

                if (clearCache) {
                    try {
                        // Only clear temporary web cache if explicitly asked, but NEVER delete WebStorage / LocalStorage / SharedPreferences
                        getWebView()?.clearCache(true)
                    } catch (e: Exception) {
                        e.printStackTrace()
                    }
                }

                (context.findMainActivity() ?: context as? android.app.Activity)?.finishAffinity()
            } catch (e: Exception) {
                e.printStackTrace()
                (context.findMainActivity() ?: context as? android.app.Activity)?.finish()
            }
        }
    }

    @JavascriptInterface
    fun fetchYouTubeTranscript(videoId: String, callbackId: String) {
        CoroutineScope(Dispatchers.IO).launch {
            val resultJson = youtubeTranscriptManager.fetchTranscript(videoId)
            Handler(Looper.getMainLooper()).post {
                if (isDestroyed) return@post
                try {
                    val webView = getWebView() ?: context.findMainActivity()?.activeWebView ?: return@post
                    val escapedJson = org.json.JSONObject.quote(resultJson)
                    val jsCode = """
                        (function() {
                            if (window.__yt_callbacks && typeof window.__yt_callbacks['$callbackId'] === 'function') {
                                try {
                                    window.__yt_callbacks['$callbackId'](JSON.parse($escapedJson));
                                } catch (e) {
                                    console.error('[AndroidBridge] Error invoking YouTube callback:', e);
                                }
                                delete window.__yt_callbacks['$callbackId'];
                            }
                        })();
                    """.trimIndent()
                    webView.evaluateJavascript(jsCode, null)
                } catch (e: Exception) {
                    e.printStackTrace()
                }
            }
        }
    }

    @JavascriptInterface
    fun fetchYouTubeNews(forceRefresh: Boolean, callbackId: String) {
        CoroutineScope(Dispatchers.IO).launch {
            val resultJson = youtubeNewsManager.fetchRecentNews(forceRefresh)
            Handler(Looper.getMainLooper()).post {
                if (isDestroyed) return@post
                try {
                    val webView = getWebView() ?: context.findMainActivity()?.activeWebView ?: return@post
                    val escapedJson = org.json.JSONObject.quote(resultJson)
                    val jsCode = """
                        (function() {
                            if (window.__yt_news_callbacks && typeof window.__yt_news_callbacks['$callbackId'] === 'function') {
                                try {
                                    window.__yt_news_callbacks['$callbackId'](JSON.parse($escapedJson));
                                } catch (e) {
                                    console.error('[AndroidBridge] Error invoking YouTube news callback:', e);
                                }
                                delete window.__yt_news_callbacks['$callbackId'];
                            }
                        })();
                    """.trimIndent()
                    webView.evaluateJavascript(jsCode, null)
                } catch (e: Exception) {
                    e.printStackTrace()
                }
            }
        }
    }

    @JavascriptInterface
    fun batchTranslate(itemsJson: String, callbackId: String) {
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val jsonArray = org.json.JSONArray(itemsJson)
                val resultsArray = org.json.JSONArray()
                val deferredList = (0 until jsonArray.length()).map { i ->
                    async {
                        val obj = jsonArray.getJSONObject(i)
                        val id = obj.optString("id", "")
                        val text = obj.optString("text", "")
                        val translation = translationRepo.translateToTraditionalChinese(text)
                        org.json.JSONObject().apply {
                            put("id", id)
                            put("traditionalChinese", translation)
                        }
                    }
                }
                val results = deferredList.awaitAll()
                for (r in results) {
                    resultsArray.put(r)
                }
                val resultObj = org.json.JSONObject().apply {
                    put("success", true)
                    put("translations", resultsArray)
                }
                val resultJson = resultObj.toString()
                Handler(Looper.getMainLooper()).post {
                    if (isDestroyed) return@post
                    try {
                        val webView = getWebView() ?: context.findMainActivity()?.activeWebView ?: return@post
                        val escapedJson = org.json.JSONObject.quote(resultJson)
                        val jsCode = """
                            (function() {
                                if (window.__yt_translate_callbacks && typeof window.__yt_translate_callbacks['$callbackId'] === 'function') {
                                    try {
                                        window.__yt_translate_callbacks['$callbackId'](JSON.parse($escapedJson));
                                    } catch (e) {
                                        console.error('[AndroidBridge] Error invoking translate callback:', e);
                                    }
                                    delete window.__yt_translate_callbacks['$callbackId'];
                                }
                            })();
                        """.trimIndent()
                        webView.evaluateJavascript(jsCode, null)
                    } catch (e: Exception) {
                        e.printStackTrace()
                    }
                }
            } catch (e: Exception) {
                android.util.Log.e("WebAppInterface", "batchTranslate error: ${e.message}")
                Handler(Looper.getMainLooper()).post {
                    if (isDestroyed) return@post
                    try {
                        val webView = getWebView() ?: context.findMainActivity()?.activeWebView ?: return@post
                        val errorJson = org.json.JSONObject().apply {
                            put("success", false)
                            put("translations", org.json.JSONArray())
                        }.toString()
                        val escapedJson = org.json.JSONObject.quote(errorJson)
                        val jsCode = """
                            (function() {
                                if (window.__yt_translate_callbacks && typeof window.__yt_translate_callbacks['$callbackId'] === 'function') {
                                    try {
                                        window.__yt_translate_callbacks['$callbackId'](JSON.parse($escapedJson));
                                    } catch (_: Exception) {}
                                    delete window.__yt_translate_callbacks['$callbackId'];
                                }
                            })();
                        """.trimIndent()
                        webView.evaluateJavascript(jsCode, null)
                    } catch (_: Exception) {}
                }
            }
        }
    }

    @JavascriptInterface
    fun showInterstitialAd(isVip: Boolean) {
        val activity = context.findMainActivity() ?: (context as? android.app.Activity) ?: MainActivity.currentInstance ?: return
        android.util.Log.i("WebAppInterface", "showInterstitialAd requested from web (isVip=$isVip)")
        com.bilingo.radio.ads.AdManager.showInterstitialAd(activity, isVip) {
            Handler(Looper.getMainLooper()).post {
                val webView = getWebView() ?: context.findMainActivity()?.activeWebView ?: MainActivity.currentInstance?.activeWebView
                webView?.evaluateJavascript(
                    "window.postMessage({ type: 'ON_INTERSTITIAL_AD_CLOSED' }, '*');",
                    null
                )
            }
        }
    }

    @JavascriptInterface
    fun showRewardedAd(rewardType: String, callbackId: String) {
        val activity = context.findMainActivity() ?: (context as? android.app.Activity) ?: MainActivity.currentInstance ?: return
        android.util.Log.i("WebAppInterface", "showRewardedAd requested from web (rewardType=$rewardType, callbackId=$callbackId)")
        com.bilingo.radio.ads.AdManager.showRewardedAd(
            activity,
            rewardType,
            onUserEarnedReward = { type ->
                // 1. Immediately persist reward directly into native SharedPreferences
                try {
                    val prefs = context.getSharedPreferences("bilingo_persistent_data", Context.MODE_PRIVATE)
                    val now = System.currentTimeMillis()
                    when (type) {
                        "vip_pass" -> {
                            val expiry = now + 2 * 60 * 60 * 1000L
                            prefs.edit().putString("bilingo_vip_expiry_ts", expiry.toString()).apply()
                            android.util.Log.i("WebAppInterface", "Natively saved VIP pass expiry: $expiry")
                        }
                        "export_notes" -> {
                            val expiry = now + 24 * 60 * 60 * 1000L
                            prefs.edit().putString("bilingo_export_expiry_ts", expiry.toString()).apply()
                        }
                        "unlimited_tts" -> {
                            val expiry = now + 24 * 60 * 60 * 1000L
                            prefs.edit().putString("bilingo_tts_expiry_ts", expiry.toString()).apply()
                        }
                        "ai_analysis" -> {
                            val curr = prefs.getString("bilingo_ai_analysis_credits", "3")?.toIntOrNull() ?: 3
                            prefs.edit().putString("bilingo_ai_analysis_credits", (curr + 10).toString()).apply()
                        }
                    }
                } catch (e: Exception) {
                    android.util.Log.e("WebAppInterface", "Error saving reward to native SharedPreferences: ${e.message}")
                }

                // 2. Dispatch to WebView via activeWebView reference
                Handler(Looper.getMainLooper()).post {
                    val webView = getWebView() ?: context.findMainActivity()?.activeWebView ?: MainActivity.currentInstance?.activeWebView
                    val escapedType = org.json.JSONObject.quote(type)
                    val jsCode = """
                        (function() {
                            try {
                                if (window.AdManager && typeof window.AdManager.grantReward === 'function') {
                                    window.AdManager.grantReward($escapedType);
                                }
                            } catch (e) {}
                            window.postMessage({ type: 'ON_AD_REWARD_EARNED', rewardType: $escapedType }, '*');
                            if (window.__ad_callbacks && typeof window.__ad_callbacks['$callbackId'] === 'function') {
                                try {
                                    window.__ad_callbacks['$callbackId']({ success: true, rewardType: $escapedType });
                                } catch (e) {
                                    console.error('[AndroidBridge] Error in ad callback:', e);
                                }
                                delete window.__ad_callbacks['$callbackId'];
                            }
                        })();
                    """.trimIndent()
                    webView?.evaluateJavascript(jsCode, null)
                }
            },
            onAdClosed = { earnedReward ->
                Handler(Looper.getMainLooper()).post {
                    val webView = getWebView() ?: context.findMainActivity()?.activeWebView ?: MainActivity.currentInstance?.activeWebView
                    val escapedType = org.json.JSONObject.quote(rewardType)
                    val jsCode = """
                        (function() {
                            window.postMessage({ type: 'ON_REWARDED_AD_CLOSED', earnedReward: $earnedReward, rewardType: $escapedType }, '*');
                            if (!${earnedReward} && window.__ad_callbacks && typeof window.__ad_callbacks['$callbackId'] === 'function') {
                                try {
                                    window.__ad_callbacks['$callbackId']({ success: false, rewardType: $escapedType });
                                } catch (e) {
                                    console.error('[AndroidBridge] Error in ad callback:', e);
                                }
                                delete window.__ad_callbacks['$callbackId'];
                            }
                        })();
                    """.trimIndent()
                    webView?.evaluateJavascript(jsCode, null)
                }
            }
        )
    }

    @JavascriptInterface
    fun shareText(title: String, text: String) {
        try {
            val sendIntent = android.content.Intent().apply {
                action = android.content.Intent.ACTION_SEND
                putExtra(android.content.Intent.EXTRA_TEXT, text)
                putExtra(android.content.Intent.EXTRA_TITLE, title)
                type = "text/plain"
            }
            val chooser = android.content.Intent.createChooser(sendIntent, title)
            chooser.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(chooser)
        } catch (e: Exception) {
            android.util.Log.e("WebAppInterface", "shareText error: ${e.message}")
        }
    }

    @JavascriptInterface
    fun saveFileWithPicker(filename: String, content: String) {
        val activity = context.findMainActivity() ?: MainActivity.currentInstance
        activity?.promptSaveFileWithPicker(filename, content)
    }

    @JavascriptInterface
    fun isRewardedAdReady(): Boolean {
        return com.bilingo.radio.ads.AdManager.isRewardedAdReady()
    }

    /** 背景載入廣告（不顯示）。尚未取得同意時不會要求廣告。 */
    @JavascriptInterface
    fun preloadAds() {
        Handler(Looper.getMainLooper()).post {
            com.bilingo.radio.ads.AdManager.preloadAds(context)
        }
    }

    @JavascriptInterface
    fun isAdPrivacyOptionsRequired(): Boolean {
        return com.bilingo.radio.ads.AdManager.isPrivacyOptionsRequired()
    }

    @JavascriptInterface
    fun showAdPrivacyOptions() {
        val activity = context.findMainActivity() ?: MainActivity.currentInstance ?: return
        com.bilingo.radio.ads.AdManager.showPrivacyOptions(activity) {
            activity.notifyWebViewOfPrivacyOptions()
        }
    }

    @JavascriptInterface
    fun isInterstitialAdReady(): Boolean {
        return com.bilingo.radio.ads.AdManager.isInterstitialAdReady()
    }

    @JavascriptInterface
    fun requestInAppReview() {
        val activity = context.findMainActivity() ?: (context as? android.app.Activity) ?: MainActivity.currentInstance ?: return
        Handler(Looper.getMainLooper()).post {
            try {
                (activity as? MainActivity)?.requestInAppReview { success ->
                    val webView = getWebView() ?: context.findMainActivity()?.activeWebView ?: MainActivity.currentInstance?.activeWebView
                    webView?.evaluateJavascript(
                        "window.postMessage({ type: 'ON_IN_APP_REVIEW_FINISHED', success: $success }, '*');",
                        null
                    )
                }
            } catch (e: Exception) {
                android.util.Log.e("WebAppInterface", "requestInAppReview error: ${e.message}")
            }
        }
    }

    /** 「相關 App 連結」：打開 App，沒裝就開商店頁。只接受清單內的套件；referrer 不含使用者資料。 */
    @JavascriptInterface
    fun openOwnApp(id: String) {
        if (id !in setOf("com.edenyang.videojot", "com.screenmegaphone.ledbanner", "com.edenyang.engtools")) return
        val activity = context.findMainActivity() ?: MainActivity.currentInstance ?: return
        val page = "details?id=$id&referrer=utm_source%3Dbilingo%26utm_medium%3Dsettings"
        Handler(Looper.getMainLooper()).post {
            listOfNotNull(
                activity.packageManager.getLaunchIntentForPackage(id),
                Intent(Intent.ACTION_VIEW, android.net.Uri.parse("market://$page")).setPackage("com.android.vending"),
                Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://play.google.com/store/apps/$page"))
            ).any { way ->
                runCatching { activity.startActivity(way) }
                    .onFailure { android.util.Log.w("WebAppInterface", "openOwnApp $id: ${it.message}") }.isSuccess
            }
        }
    }

    /** 打開郵件 App 並填好內容，寄不寄由使用者決定；沒有郵件 App 就複製信箱。 */
    @JavascriptInterface
    fun openFeedback(subject: String, body: String, copied: String) {
        val activity = context.findMainActivity() ?: MainActivity.currentInstance ?: return
        val email = "harrelson.yang@gmail.com"
        fun fill(text: String) = text
            .replace("{version}", com.bilingo.radio.BuildConfig.VERSION_NAME)
            .replace("{phone}", "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}")
            .replace("{android}", android.os.Build.VERSION.RELEASE)
            .replace("{email}", email)
        val mail = "mailto:$email?subject=${android.net.Uri.encode(fill(subject))}&body=${android.net.Uri.encode(fill(body))}"
        Handler(Looper.getMainLooper()).post {
            if (runCatching { activity.startActivity(Intent(Intent.ACTION_SENDTO, android.net.Uri.parse(mail))) }.isFailure) {
                activity.getSystemService(android.content.ClipboardManager::class.java)
                    .setPrimaryClip(android.content.ClipData.newPlainText(email, email))
                android.widget.Toast.makeText(activity, fill(copied), android.widget.Toast.LENGTH_LONG).show()
            }
        }
    }

    @JavascriptInterface
    fun openPlayStoreReview() {
        val activity = context.findMainActivity() ?: (context as? android.app.Activity) ?: MainActivity.currentInstance ?: return
        Handler(Looper.getMainLooper()).post {
            try {
                (activity as? MainActivity)?.openPlayStoreForReview()
            } catch (e: Exception) {
                android.util.Log.e("WebAppInterface", "openPlayStoreReview error: ${e.message}")
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun MainScreen() {
    val context = LocalContext.current
    var webViewInstance by remember { mutableStateOf<WebView?>(null) }
    val localAppUrl = "https://appassets.android.com/assets/index.html"

    val assetLoader = remember(context) {
        androidx.webkit.WebViewAssetLoader.Builder()
            .setDomain("appassets.android.com")
            .addPathHandler("/assets/", androidx.webkit.WebViewAssetLoader.AssetsPathHandler(context))
            .addPathHandler("/res/", androidx.webkit.WebViewAssetLoader.ResourcesPathHandler(context))
            .build()
    }

    DisposableEffect(context) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                val action = intent?.getStringExtra("action") ?: return
                if (action == RadioForegroundService.ACTION_PAUSE || action == RadioForegroundService.ACTION_STOP) {
                    try {
                        (ctx ?: context).findMainActivity()?.activeWebAppInterface?.let { bridge ->
                            bridge.onStationPlaybackChanged("", "", false)
                        }
                    } catch (e: Exception) {
                        e.printStackTrace()
                    }
                }
                val mainActivity = (ctx ?: context).findMainActivity()
                mainActivity?.dispatchMediaControl(action) ?: run {
                    webViewInstance?.post {
                        try {
                            webViewInstance?.evaluateJavascript(
                                "window.postMessage({ type: 'ANDROID_MEDIA_CONTROL', action: '$action' }, '*');",
                                null
                            )
                        } catch (e: Exception) {
                            e.printStackTrace()
                        }
                    }
                }
            }
        }
        try {
            val filter = IntentFilter(RadioForegroundService.BROADCAST_MEDIA_ACTION)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                context.registerReceiver(receiver, filter)
            }
        } catch (e: Exception) {
            android.util.Log.e("MainScreen", "Error registering media broadcast receiver", e)
        }

        onDispose {
            try {
                context.unregisterReceiver(receiver)
            } catch (_: Exception) {}
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(Color(0xFF0B0F19))) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
        ) {
        Box(modifier = Modifier.fillMaxWidth().weight(1f)) {
            AndroidView(
            factory = { ctx ->
                try {
                    WebView(ctx).apply {
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                        
                        setBackgroundColor(android.graphics.Color.parseColor("#0B0F19"))
                        
                        val isEmulator = Build.FINGERPRINT.startsWith("generic") ||
                                Build.FINGERPRINT.startsWith("unknown") ||
                                Build.MODEL.contains("google_sdk") ||
                                Build.MODEL.contains("Emulator") ||
                                Build.MODEL.contains("Android SDK built for x86") ||
                                Build.HARDWARE.contains("goldfish") ||
                                Build.HARDWARE.contains("ranchu") ||
                                Build.PRODUCT.contains("sdk") ||
                                Build.PRODUCT.contains("emulator")

                        if (isEmulator) {
                            android.util.Log.i("MainScreen", "Emulator detected: setting WebView LAYER_TYPE_SOFTWARE")
                            setLayerType(android.view.View.LAYER_TYPE_SOFTWARE, null)
                        } else {
                            setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null)
                        }
                        
                        webChromeClient = object : WebChromeClient() {
                            override fun onConsoleMessage(consoleMessage: android.webkit.ConsoleMessage?): Boolean {
                                android.util.Log.d("WebViewConsole", "${consoleMessage?.message()} -- line ${consoleMessage?.lineNumber()} of ${consoleMessage?.sourceId()}")
                                return true
                            }
                        }

                        settings.apply {
                            javaScriptEnabled = true
                            domStorageEnabled = true
                            databaseEnabled = true
                            // 一般檔案與 content:// 存取不需要（網頁從 assetLoader 的 https 網域載入；
                            // allowFileAccess 不影響 file:///android_asset）。
                            allowFileAccess = false
                            allowContentAccess = false
                            // 下面兩項保留：黑屏時的備援會改載 file:///android_asset/index.html，需要它們才能載入腳本
                            // （見 docs/WEBVIEW_BLACKSCREEN_AND_API_ROOTCAUSE.md）。外部網頁已由 shouldOverrideUrlLoading 擋在 App 外。
                            allowFileAccessFromFileURLs = true
                            allowUniversalAccessFromFileURLs = true
                            mediaPlaybackRequiresUserGesture = false
                            // 不允許 https 頁面載入 http 腳本；圖片等被動內容仍可顯示
                            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                            useWideViewPort = true
                            loadWithOverviewMode = true
                            setSupportZoom(false)
                            textZoom = 100
                            val defaultUa = try { userAgentString } catch (_: Exception) { "" } ?: ""
                            if (!defaultUa.contains("AndroidApp")) {
                                userAgentString = "$defaultUa AndroidApp/${com.bilingo.radio.BuildConfig.VERSION_NAME}"
                            }
                            // 一般快取：App 自己的網頁由攔截器回傳 no-cache 標頭，不會讀到舊版；縮圖等外部資源可正常快取
                            cacheMode = WebSettings.LOAD_DEFAULT
                        }

                        val webInterface = WebAppInterface(
                            context = ctx,
                            getWebView = { this },
                            onRetry = {
                                try {
                                    loadUrl(localAppUrl)
                                } catch (e: Exception) {
                                    e.printStackTrace()
                                }
                            },
                            onAppLoaded = {}
                        )
                        ctx.findMainActivity()?.activeWebAppInterface = webInterface
                        ctx.findMainActivity()?.activeWebView = this
                        addJavascriptInterface(webInterface, "AndroidBridge")
                        addJavascriptInterface(webInterface, "Android")

                        webViewClient = object : WebViewClient() {
                            // 主畫面只能是 App 自己的網頁。其他網址（例如廣告、評分視窗的 Play 商店連結、
                            // window.open 開的網頁）一律交給外部瀏覽器／App 開啟，避免外部網頁取得 AndroidBridge。
                            override fun shouldOverrideUrlLoading(
                                view: WebView?,
                                request: WebResourceRequest?
                            ): Boolean {
                                val uri = request?.url ?: return false
                                if (!request.isForMainFrame) return false
                                val scheme = uri.scheme?.lowercase()
                                if (scheme == "https" && uri.host == "appassets.android.com") return false
                                if (scheme == "file" || scheme == "about" || scheme == "data" || scheme == "blob" || scheme == "javascript") return false
                                try {
                                    ctx.startActivity(
                                        android.content.Intent(android.content.Intent.ACTION_VIEW, uri)
                                            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                                    )
                                } catch (e: Exception) {
                                    android.util.Log.w("WebViewNav", "No app to open $uri: ${e.message}")
                                }
                                return true
                            }

                            override fun shouldInterceptRequest(
                                view: WebView?,
                                request: WebResourceRequest?
                            ): WebResourceResponse? {
                                val url = request?.url ?: return super.shouldInterceptRequest(view, request)
                                try {
                                    val standardResponse = assetLoader.shouldInterceptRequest(url)
                                    if (standardResponse != null) return standardResponse
                                } catch (e: Exception) {
                                    android.util.Log.w("WebViewAsset", "assetLoader error for $url: ${e.message}")
                                }

                                val path = url.path?.trimStart('/') ?: ""
                                val cleanPath = path.substringBefore('?').substringBefore('#')

                                val noCacheHeaders = mapOf(
                                    "Cache-Control" to "no-cache, no-store, must-revalidate",
                                    "Pragma" to "no-cache",
                                    "Expires" to "0",
                                    "Access-Control-Allow-Origin" to "*",
                                    "Access-Control-Allow-Methods" to "GET, POST, OPTIONS",
                                    "Access-Control-Allow-Headers" to "*"
                                )

                                // Intercept local STT telemetry and system endpoints to guarantee real-time updates without depending on external network cookies
                                if (cleanPath.endsWith("api/stt-status") || path.endsWith("api/stt-status")) {
                                    val statusJson = webInterface.sttManager.getFullSttStatusJson(ctx)
                                    return WebResourceResponse(
                                        "application/json",
                                        "UTF-8",
                                        200,
                                        "OK",
                                        noCacheHeaders,
                                        java.io.ByteArrayInputStream(statusJson.toByteArray(Charsets.UTF_8))
                                    )
                                }

                                if (cleanPath.endsWith("api/reset-stt-usage") || path.endsWith("api/reset-stt-usage")) {
                                    webInterface.resetSttUsage()
                                    return WebResourceResponse(
                                        "application/json",
                                        "UTF-8",
                                        200,
                                        "OK",
                                        noCacheHeaders,
                                        java.io.ByteArrayInputStream("""{"success":true}""".toByteArray(Charsets.UTF_8))
                                    )
                                }

                                if (cleanPath.endsWith("api/version") || path.endsWith("api/version")) {
                                    return WebResourceResponse(
                                        "application/json",
                                        "UTF-8",
                                        200,
                                        "OK",
                                        noCacheHeaders,
                                        java.io.ByteArrayInputStream("""{"version":"${com.bilingo.radio.BuildConfig.VERSION_NAME}","status":"ok"}""".toByteArray(Charsets.UTF_8))
                                    )
                                }

                                if (url.host == "appassets.android.com" || url.scheme == "file") {
                                    val candidates = listOf(
                                        cleanPath,
                                        cleanPath.removePrefix("assets/"),
                                        "assets/$cleanPath",
                                        "www/$cleanPath",
                                        "www/${cleanPath.removePrefix("assets/")}"
                                    ).filter { it.isNotEmpty() }.distinct()

                                    for (assetPath in candidates) {
                                        try {
                                            val inputStream = ctx.assets.open(assetPath)
                                            val mimeType = when {
                                                assetPath.endsWith(".html", ignoreCase = true) -> "text/html"
                                                assetPath.endsWith(".js", ignoreCase = true) || assetPath.endsWith(".mjs", ignoreCase = true) -> "text/javascript"
                                                assetPath.endsWith(".css", ignoreCase = true) -> "text/css"
                                                assetPath.endsWith(".png", ignoreCase = true) -> "image/png"
                                                assetPath.endsWith(".jpg", ignoreCase = true) || assetPath.endsWith(".jpeg", ignoreCase = true) -> "image/jpeg"
                                                assetPath.endsWith(".svg", ignoreCase = true) -> "image/svg+xml"
                                                assetPath.endsWith(".json", ignoreCase = true) -> "application/json"
                                                assetPath.endsWith(".woff2", ignoreCase = true) -> "font/woff2"
                                                assetPath.endsWith(".woff", ignoreCase = true) -> "font/woff"
                                                assetPath.endsWith(".ttf", ignoreCase = true) -> "font/ttf"
                                                else -> "application/octet-stream"
                                            }
                                            val encoding = if (mimeType.startsWith("text/") || mimeType == "application/json" || mimeType == "text/javascript") "UTF-8" else null
                                            return WebResourceResponse(
                                                mimeType,
                                                encoding,
                                                200,
                                                "OK",
                                                noCacheHeaders,
                                                inputStream
                                            )
                                        } catch (_: Exception) {}
                                    }
                                }

                                return super.shouldInterceptRequest(view, request)
                            }

                            override fun onReceivedError(
                                view: WebView?,
                                request: WebResourceRequest?,
                                error: WebResourceError?
                            ) {
                                super.onReceivedError(view, request, error)
                                android.util.Log.e("WebViewError", "Error loading ${request?.url}: ${error?.description}")
                                if (request?.isForMainFrame == true) {
                                    android.util.Log.w("WebViewError", "Main frame fallback to file:///android_asset/index.html")
                                    view?.post {
                                        try {
                                            view.loadUrl("file:///android_asset/index.html")
                                        } catch (e: Exception) {
                                            e.printStackTrace()
                                        }
                                    }
                                }
                            }

                            override fun onReceivedHttpError(
                                view: WebView?,
                                request: WebResourceRequest?,
                                errorResponse: WebResourceResponse?
                            ) {
                                super.onReceivedHttpError(view, request, errorResponse)
                                android.util.Log.e("WebViewHttpError", "HTTP ${errorResponse?.statusCode} loading ${request?.url}")
                                if (request?.isForMainFrame == true && errorResponse?.statusCode != 200) {
                                    android.util.Log.w("WebViewHttpError", "Main frame HTTP error fallback to file:///android_asset/index.html")
                                    view?.post {
                                        try {
                                            view.loadUrl("file:///android_asset/index.html")
                                        } catch (e: Exception) {
                                            e.printStackTrace()
                                        }
                                    }
                                }
                            }

                            override fun onRenderProcessGone(
                                view: WebView?,
                                detail: android.webkit.RenderProcessGoneDetail?
                            ): Boolean {
                                android.util.Log.w("WebViewClient", "onRenderProcessGone detected. Recreating WebView...")
                                // 渲染程序死掉後這個 WebView 不能再用（再 loadUrl 只會黑屏）。
                                // 移除並銷毀它，再重建 Activity，讓 Compose 建立新的 WebView。
                                try {
                                    (view?.parent as? android.view.ViewGroup)?.removeView(view)
                                    view?.destroy()
                                } catch (e: Exception) {
                                    e.printStackTrace()
                                }
                                ctx.findMainActivity()?.let { activity ->
                                    if (activity.activeWebView === view) {
                                        activity.activeWebView = null
                                        activity.activeWebAppInterface = null
                                    }
                                    try {
                                        activity.recreate()
                                    } catch (e: Exception) {
                                        e.printStackTrace()
                                    }
                                }
                                return true
                            }
                            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                                super.onPageStarted(view, url, favicon)
                                try {
                                    view?.resumeTimers()
                                } catch (_: Exception) {}
                            }

                            override fun onPageFinished(view: WebView?, url: String?) {
                                super.onPageFinished(view, url)
                                try {
                                    view?.resumeTimers()
                                } catch (_: Exception) {}
                            }
                        }

                        webViewInstance = this
                        (ctx as? MainActivity)?.activeWebView = this
                        try {
                            resumeTimers()
                            onResume()
                        } catch (_: Exception) {}
                        loadUrl(localAppUrl)
                    }
                } catch (e: Exception) {
                    android.util.Log.e("MainScreen", "Critical error creating WebView", e)
                    WebView(ctx)
                }
            },
            modifier = Modifier.fillMaxSize()
        )
        }
        // 底部橫幅廣告：放在網頁下方，不蓋住字幕與底部工具列
        com.bilingo.radio.ads.BottomBannerAd()
        }
    }
}
