package com.bilingo.radio

import android.Manifest
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.OrientationEventListener
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import com.bilingo.radio.service.RadioForegroundService
import com.bilingo.radio.ui.screens.MainScreen
import com.bilingo.radio.ui.theme.LiveBilingoRadioTheme

class MainActivity : ComponentActivity() {

    companion object {
        @Volatile
        var isAppInForeground: Boolean = false
        @Volatile
        var currentInstance: MainActivity? = null

        fun isForeground(): Boolean = isAppInForeground

        // 從其他 App（例如 YouTube）分享進來、尚未被前端取走的影片網址
        @Volatile
        var pendingSharedYouTubeUrl: String? = null
        @Volatile
        var pendingSharedYouTubeTitle: String? = null
        // 「日月記得」帶的標記：這一支直接全螢幕播放。只用一次，沒有標記就維持原本流程
        @Volatile
        var pendingSharedFullscreen: Boolean = false
        const val EXTRA_FULLSCREEN = "com.bilingo.radio.extra.FULLSCREEN"

        private val SHARED_YOUTUBE_URL_REGEX =
            Regex("""https?://[^\s]*(youtube\.com|youtu\.be)[^\s]*""", RegexOption.IGNORE_CASE)
    }

    /** 若 intent 是分享進來的 YouTube 網址，暫存起來等前端取用；回傳是否有取到。 */
    private fun captureSharedYouTubeUrl(intent: Intent?): Boolean {
        try {
            if (intent?.action != Intent.ACTION_SEND) return false
            val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return false
            val match = SHARED_YOUTUBE_URL_REGEX.find(text) ?: return false
            pendingSharedYouTubeUrl = match.value.trimEnd(')', ']', '.', ',', '"', '\'')
            pendingSharedYouTubeTitle = intent.getStringExtra(Intent.EXTRA_SUBJECT)
            pendingSharedFullscreen = intent.getBooleanExtra(EXTRA_FULLSCREEN, false)
            // 已處理，避免旋轉或重建時重複載入
            intent.action = Intent.ACTION_MAIN
            return true
        } catch (e: Exception) {
            android.util.Log.e("MainActivity", "Failed to read shared YouTube URL", e)
            return false
        }
    }

    private var appUpdateManager: AppUpdateManager? = null
    private var installStateUpdatedListener: InstallStateUpdatedListener? = null
    var activeWebView: WebView? = null
    var activeWebAppInterface: com.bilingo.radio.ui.screens.WebAppInterface? = null

    // 影片全螢幕：播放頁允許隨手機旋轉；按鈕進入時強制橫向
    private var isVideoRotationAllowed = false
    private var isVideoFullscreen = false
    private var isFullscreenForcedLandscape = false
    // 手機仍打橫時離開全螢幕，先鎖直向，直到手機轉回直立才恢復自動旋轉，避免立刻又進入全螢幕
    private var isPortraitLockedUntilUpright = false
    private var uprightOrientationListener: OrientationEventListener? = null

    // 網頁有彈出視窗開著時才啟用（見 src/utils/backHandler.ts）：返回鍵只關視窗，不離開 App
    private val webBackCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            val webView = activeWebView
            if (webView == null) {
                passBackToSystem()
                return
            }
            webView.evaluateJavascript(
                "!!(window.__bilingoHandleBack && window.__bilingoHandleBack());"
            ) { handled ->
                // 網頁沒有東西可關（例如剛重新載入），照系統預設處理，避免返回鍵失效
                if (handled != "true") passBackToSystem()
            }
        }

        private fun passBackToSystem() {
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
        }
    }

    fun setWebBackEnabled(enabled: Boolean) {
        webBackCallback.isEnabled = enabled
    }

    private val fullscreenBackCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            activeWebView?.evaluateJavascript(
                "window.__bilingoExitFullscreen && window.__bilingoExitFullscreen();",
                null
            )
        }
    }

    private var connectivityManager: android.net.ConnectivityManager? = null
    private var networkCallback: android.net.ConnectivityManager.NetworkCallback? = null

    val requestNotificationPermissionLauncher: ActivityResultLauncher<String> =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { isGranted ->
            android.util.Log.d("MainActivity", "Notification permission granted: $isGranted")
            notifyWebViewOfPermission(isGranted)
        }

    private val updateActivityResultLauncher: ActivityResultLauncher<IntentSenderRequest> =
        registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
            if (result.resultCode != RESULT_OK) {
                android.util.Log.w("MainActivity", "In-App Update cancelled or failed: ${result.resultCode}")
            }
        }

    private var pendingFileContentToSave: String? = null

    val saveFileLauncher: ActivityResultLauncher<String> =
        registerForActivityResult(ActivityResultContracts.CreateDocument("text/plain")) { uri ->
            uri?.let { destUri ->
                try {
                    contentResolver.openOutputStream(destUri)?.use { outputStream ->
                        outputStream.write((pendingFileContentToSave ?: "").toByteArray(Charsets.UTF_8))
                    }
                    runOnUiThread {
                        Toast.makeText(this, "雙語筆記已成功儲存至所選目錄！", Toast.LENGTH_SHORT).show()
                        activeWebView?.evaluateJavascript(
                            "window.postMessage({ type: 'ON_FILE_SAVED_SUCCESS' }, '*');",
                            null
                        )
                    }
                } catch (e: Exception) {
                    android.util.Log.e("MainActivity", "Failed to write file to URI: ${e.message}")
                } finally {
                    pendingFileContentToSave = null
                }
            }
        }

    fun promptSaveFileWithPicker(filename: String, content: String) {
        pendingFileContentToSave = content
        runOnUiThread {
            try {
                saveFileLauncher.launch(filename)
            } catch (e: Exception) {
                android.util.Log.e("MainActivity", "Launch CreateDocument failed: ${e.message}")
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        currentInstance = this
        captureSharedYouTubeUrl(intent)

        try {
            requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        } catch (e: Exception) {
            e.printStackTrace()
        }

        try {
            enableEdgeToEdge(
                statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
                navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
            )
        } catch (e: Exception) {
            e.printStackTrace()
        }

        // 後加入的優先：全螢幕時先離開全螢幕
        onBackPressedDispatcher.addCallback(this, webBackCallback)
        onBackPressedDispatcher.addCallback(this, fullscreenBackCallback)

        try {
            setupGoogleInAppUpdate()
        } catch (e: Exception) {
            android.util.Log.e("MainActivity", "In-app update init note: ${e.message}")
        }

        try {
            setupNetworkMonitoring()
        } catch (e: Exception) {
            android.util.Log.e("MainActivity", "Network monitoring init note: ${e.message}")
        }

        try {
            com.bilingo.radio.ads.AdManager.initialize(this) { notifyWebViewOfPrivacyOptions() }
        } catch (e: Exception) {
            android.util.Log.e("MainActivity", "AdManager init note: ${e.message}")
        }

        setContent {
            LiveBilingoRadioTheme {
                MainScreen()
            }
        }
        if (pendingSharedFullscreen) coverUntilFullscreen()
        val openedWithVideo = pendingSharedYouTubeUrl != null
        InstallSource.check(this) { id ->
            // 這次已經帶著別的影片進來，或使用者已經分享了一支：以那支為準
            if (openedWithVideo || pendingSharedYouTubeUrl != null) return@check
            pendingSharedYouTubeTitle = null
            pendingSharedFullscreen = true
            pendingSharedYouTubeUrl = "https://www.youtube.com/watch?v=$id"
            coverUntilFullscreen()
            notifySharedVideo()
        }
    }

    /** 網頁已經載入時請它來取影片；還沒載入時它啟動後會自己取。 */
    private fun notifySharedVideo() {
        try {
            activeWebView?.evaluateJavascript(
                "(function(){ try { window.postMessage({ type: 'SHARED_YOUTUBE_URL_AVAILABLE' }, '*'); } catch(e){} })();",
                null
            )
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun isNotificationPermissionGranted(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            NotificationManagerCompat.from(this).areNotificationsEnabled()
        }
    }

    fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestNotificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            openNotificationSettings()
        }
    }

    fun openNotificationSettings() {
        try {
            val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            startActivity(intent)
        } catch (e: Exception) {
            try {
                val intent = Intent(Settings.ACTION_SETTINGS).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                startActivity(intent)
            } catch (err: Exception) {
                err.printStackTrace()
            }
        }
    }

    /** 同意狀態更新後，通知網頁是否要顯示「廣告隱私設定」。 */
    fun notifyWebViewOfPrivacyOptions() {
        val required = com.bilingo.radio.ads.AdManager.isPrivacyOptionsRequired()
        runOnUiThread {
            try {
                activeWebView?.evaluateJavascript(
                    "window.postMessage({ type: 'AD_PRIVACY_OPTIONS', required: $required }, '*');",
                    null
                )
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    fun notifyWebViewOfPermission(isGranted: Boolean) {
        runOnUiThread {
            try {
                activeWebView?.evaluateJavascript(
                    "window.postMessage({ type: 'NOTIFICATION_PERMISSION_RESULT', granted: $isGranted }, '*');",
                    null
                )
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    /**
     * Checks Google Play Store for available app updates.
     * Triggers Google Play native In-App Update flow automatically.
     */
    fun checkForAppUpdate(isManualCheck: Boolean = false) {
        try {
            val manager = appUpdateManager ?: AppUpdateManagerFactory.create(this).also { appUpdateManager = it }
            val appUpdateInfoTask = manager.appUpdateInfo

            appUpdateInfoTask.addOnSuccessListener { appUpdateInfo: AppUpdateInfo ->
                if (appUpdateInfo.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE) {
                    val isFlexibleAllowed = appUpdateInfo.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE)
                    val isImmediateAllowed = appUpdateInfo.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)

                    if (isFlexibleAllowed) {
                        try {
                            manager.startUpdateFlowForResult(
                                appUpdateInfo,
                                updateActivityResultLauncher,
                                AppUpdateOptions.newBuilder(AppUpdateType.FLEXIBLE).build()
                            )
                        } catch (e: Exception) {
                            android.util.Log.e("MainActivity", "Failed to start flexible update flow", e)
                        }
                    } else if (isImmediateAllowed) {
                        try {
                            manager.startUpdateFlowForResult(
                                appUpdateInfo,
                                updateActivityResultLauncher,
                                AppUpdateOptions.newBuilder(AppUpdateType.IMMEDIATE).build()
                            )
                        } catch (e: Exception) {
                            android.util.Log.e("MainActivity", "Failed to start immediate update flow", e)
                        }
                    }
                } else if (appUpdateInfo.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS) {
                    try {
                        manager.startUpdateFlowForResult(
                            appUpdateInfo,
                            updateActivityResultLauncher,
                            AppUpdateOptions.newBuilder(AppUpdateType.IMMEDIATE).build()
                        )
                    } catch (e: Exception) {
                        android.util.Log.e("MainActivity", "Failed to resume update flow", e)
                    }
                } else {
                    if (isManualCheck) {
                        Toast.makeText(this, "目前已是最新版本 (v${BuildConfig.VERSION_NAME})", Toast.LENGTH_SHORT).show()
                    }
                }
            }.addOnFailureListener { e ->
                android.util.Log.i("MainActivity", "Play Store in-app update check note: ${e.message}")
                if (isManualCheck) {
                    Toast.makeText(this, "已是最新版本或未在 Google Play 環境", Toast.LENGTH_SHORT).show()
                }
            }
        } catch (e: Exception) {
            android.util.Log.e("MainActivity", "Error during checkForAppUpdate", e)
        }
    }

    /**
     * Google Play In-App Review Flow
     * Launches the official bottom sheet for ratings without leaving the app.
     */
    fun requestInAppReview(onComplete: ((Boolean) -> Unit)? = null) {
        try {
            val reviewManager = com.google.android.play.core.review.ReviewManagerFactory.create(this)
            val request = reviewManager.requestReviewFlow()
            request.addOnCompleteListener { task ->
                if (task.isSuccessful) {
                    val reviewInfo = task.result
                    val flow = reviewManager.launchReviewFlow(this, reviewInfo)
                    flow.addOnCompleteListener { _ ->
                        android.util.Log.i("MainActivity", "Google Play In-App Review flow finished.")
                        onComplete?.invoke(true)
                    }
                } else {
                    android.util.Log.w("MainActivity", "In-App Review request failed: ${task.exception?.message}")
                    onComplete?.invoke(false)
                }
            }
        } catch (e: Exception) {
            android.util.Log.e("MainActivity", "Error in requestInAppReview: ${e.message}")
            onComplete?.invoke(false)
        }
    }

    /**
     * Opens Google Play Store page directly for writing reviews.
     */
    fun openPlayStoreForReview() {
        try {
            val uri = android.net.Uri.parse("market://details?id=$packageName")
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            startActivity(intent)
        } catch (e: Exception) {
            try {
                val webUri = android.net.Uri.parse("https://play.google.com/store/apps/details?id=$packageName")
                val webIntent = Intent(Intent.ACTION_VIEW, webUri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(webIntent)
            } catch (err: Exception) {
                android.util.Log.e("MainActivity", "Failed to open Play Store: ${err.message}")
            }
        }
    }

    private fun setupGoogleInAppUpdate() {
        try {
            val manager = AppUpdateManagerFactory.create(this)
            appUpdateManager = manager

            installStateUpdatedListener = InstallStateUpdatedListener { state ->
                if (state.installStatus() == InstallStatus.DOWNLOADED) {
                    // 不要在看影片時直接重啟：先詢問；使用者選「稍後」就等 App 切到背景時再安裝
                    isUpdateDownloaded = true
                    showUpdateReadyDialog()
                }
            }
            installStateUpdatedListener?.let { manager.registerListener(it) }

            checkForAppUpdate(isManualCheck = false)
        } catch (e: Exception) {
            android.util.Log.e("MainActivity", "Failed to setup Google In-App Update", e)
        }
    }

    private fun setupNetworkMonitoring() {
        try {
            connectivityManager = getSystemService(android.content.Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager
            val request = android.net.NetworkRequest.Builder()
                .addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()

            networkCallback = object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: android.net.Network) {
                    runOnUiThread {
                        try {
                            activeWebAppInterface?.onNetworkRestoredInternal()
                            activeWebView?.evaluateJavascript(
                                "window.dispatchEvent(new Event('online')); window.postMessage({ type: 'NETWORK_RESTORED' }, '*');",
                                null
                            )
                        } catch (e: Exception) {
                            e.printStackTrace()
                        }
                    }
                }

                override fun onLost(network: android.net.Network) {
                    runOnUiThread {
                        try {
                            activeWebView?.evaluateJavascript(
                                "window.dispatchEvent(new Event('offline')); window.postMessage({ type: 'NETWORK_LOST' }, '*');",
                                null
                            )
                        } catch (e: Exception) {
                            e.printStackTrace()
                        }
                    }
                }
            }
            networkCallback?.let { connectivityManager?.registerNetworkCallback(request, it) }
        } catch (e: Exception) {
            android.util.Log.e("MainActivity", "Failed to setup network monitoring", e)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (captureSharedYouTubeUrl(intent)) {
            if (pendingSharedFullscreen) coverUntilFullscreen()
            notifySharedVideo()
        }
        try {
            activeWebView?.resumeTimers()
            activeWebView?.onResume()
            val fromWidgetAutoPlay = intent.getBooleanExtra("EXTRA_AUTO_PLAY_FROM_WIDGET", false)
            val prefs = getSharedPreferences("bilingo_widget_prefs", android.content.Context.MODE_PRIVATE)
            val isNativePlaying = RadioForegroundService.isNativePlaying()
            val isPlaying = isNativePlaying || prefs.getBoolean("widget_is_playing", false) || fromWidgetAutoPlay
            if (fromWidgetAutoPlay) {
                prefs.edit().putBoolean("widget_is_playing", true).apply()
            }
            val stationName = (if (isNativePlaying) RadioForegroundService.currentStationName else (prefs.getString("widget_station_name", "美西公共時事談話") ?: "美西公共時事談話")).replace("'", "\\'")
            val sleepMinutes = if (RadioForegroundService.lastSleepMinutes > 0) RadioForegroundService.lastSleepMinutes else prefs.getInt("widget_sleep_minutes", 0)
            activeWebView?.evaluateJavascript(
                "(function(){ try { window.postMessage({ type: 'SYNC_WIDGET_PLAYBACK', isPlaying: $isPlaying, stationName: '$stationName', sleepMinutes: $sleepMinutes }, '*'); } catch(e){} })();",
                null
            )
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    override fun onResume() {
        super.onResume()
        isAppInForeground = true
        currentInstance = this
        // 主畫面回到前景就代表廣告已關閉；避免旗標殘留，讓背景省電失效
        com.bilingo.radio.ads.AdManager.isFullScreenAdShowing = false
        try {
            activeWebView?.resumeTimers()
            activeWebView?.onResume()
            activeWebAppInterface?.onAppForeground()
            
            val prefs = getSharedPreferences("bilingo_widget_prefs", android.content.Context.MODE_PRIVATE)
            val isNativePlaying = RadioForegroundService.isNativePlaying()
            if (isNativePlaying) {
                RadioForegroundService.stopNativePlayer()
            }
            val isPlaying = isNativePlaying || prefs.getBoolean("widget_is_playing", false)
            val stationName = (if (isNativePlaying) RadioForegroundService.currentStationName else (prefs.getString("widget_station_name", "美西公共時事談話") ?: "美西公共時事談話")).replace("'", "\\'")
            val streamUrl = (if (isNativePlaying) RadioForegroundService.currentStreamUrl else (prefs.getString("widget_stream_url", "") ?: "")).replace("'", "\\'")
            val sleepMinutes = if (RadioForegroundService.lastSleepMinutes > 0) RadioForegroundService.lastSleepMinutes else prefs.getInt("widget_sleep_minutes", 0)

            activeWebView?.evaluateJavascript(
                "(function(){ try { window.postMessage({ type: 'SYNC_WIDGET_PLAYBACK', isPlaying: $isPlaying, stationName: '$stationName', streamUrl: '$streamUrl', sleepMinutes: $sleepMinutes }, '*'); if (window.onAndroidAppForeground) window.onAndroidAppForeground(); } catch(e){} })();",
                null
            )
        } catch (e: Exception) {
            e.printStackTrace()
        }

        appUpdateManager?.appUpdateInfo?.addOnSuccessListener { appUpdateInfo ->
            if (appUpdateInfo.installStatus() == InstallStatus.DOWNLOADED) {
                isUpdateDownloaded = true
                showUpdateReadyDialog()
            }
        }
    }

    // ---- 應用程式內更新：下載完成後詢問，不在使用中直接重啟（2026-11-21）----
    private var isUpdateDownloaded = false
    private var updateDialog: android.app.AlertDialog? = null

    private fun showUpdateReadyDialog() {
        if (isFinishing || isDestroyed) return
        if (updateDialog?.isShowing == true) return
        try {
            updateDialog = android.app.AlertDialog.Builder(this)
                .setTitle("新版本已下載完成")
                .setMessage("要現在重新啟動套用更新嗎？選「稍後」會在你離開 App 時自動安裝。")
                .setPositiveButton("重新啟動") { _, _ -> appUpdateManager?.completeUpdate() }
                .setNegativeButton("稍後", null)
                .show()
        } catch (e: Exception) {
            android.util.Log.w("MainActivity", "Update dialog failed: ${e.message}")
        }
    }

    override fun onStop() {
        super.onStop()
        // 已下載但使用者選了「稍後」：App 在背景時安裝，不會打斷正在看的影片
        if (isUpdateDownloaded && !isBackgroundAudioActive()) {
            try {
                appUpdateManager?.completeUpdate()
            } catch (e: Exception) {
                android.util.Log.w("MainActivity", "completeUpdate in background failed: ${e.message}")
            }
        }
    }

    override fun onPause() {
        super.onPause()
        isAppInForeground = false
        try {
            activeWebAppInterface?.onAppBackground()
            val webView = activeWebView
            webView?.evaluateJavascript(
                "(function(){ try { if (window.onAndroidAppBackground) window.onAndroidAppBackground(); } catch(e){} })();"
            ) {
                // 網頁的背景處理跑完後再暫停 WebView，避免 YouTube 影片、每 250ms 的播放輪詢等在背景持續耗電
                // （也避免影片在背景繼續播放）。但桌面小工具正在播放廣播時不暫停：
                // 小工具／通知的播放控制需要 WebView 的 JS 持續運作。
                if (!isAppInForeground && !isBackgroundAudioActive()) {
                    try {
                        webView.onPause()
                        // pauseTimers() 會停掉整個 App 的 WebView，包含正在播放的全螢幕廣告
                        if (!com.bilingo.radio.ads.AdManager.isFullScreenAdShowing) {
                            webView.pauseTimers()
                        }
                    } catch (e: Exception) {
                        e.printStackTrace()
                    }
                }
            }
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    private fun isBackgroundAudioActive(): Boolean {
        return try {
            val prefs = getSharedPreferences("bilingo_widget_prefs", android.content.Context.MODE_PRIVATE)
            RadioForegroundService.isNativePlaying() || prefs.getBoolean("widget_is_playing", false)
        } catch (e: Exception) {
            true // 判斷不了時保守處理：不暫停
        }
    }

    fun dispatchMediaControl(action: String) {
        runOnUiThread {
            try {
                val wv = activeWebView ?: return@runOnUiThread
                val js = when (action) {
                    RadioForegroundService.ACTION_TOGGLE_PLAY -> {
                        """
                        (function() {
                            try {
                                if (window.radioControl && typeof window.radioControl.toggle === 'function') {
                                    window.radioControl.toggle();
                                    return;
                                }
                                var a = document.querySelector('audio');
                                if (a) {
                                    if (!a.paused) a.pause(); else a.play();
                                    return;
                                }
                                window.postMessage({ type: 'ANDROID_MEDIA_CONTROL', action: '$action' }, '*');
                            } catch (e) {
                                console.error('[dispatchMediaControl] error:', e);
                            }
                        })();
                        """.trimIndent()
                    }
                    RadioForegroundService.ACTION_PAUSE, RadioForegroundService.ACTION_STOP -> {
                        """
                        (function() {
                            try {
                                if (window.radioControl && typeof window.radioControl.pause === 'function') {
                                    window.radioControl.pause();
                                    return;
                                }
                                var a = document.querySelector('audio');
                                if (a) {
                                    a.pause();
                                    return;
                                }
                                window.postMessage({ type: 'ANDROID_MEDIA_CONTROL', action: '$action' }, '*');
                            } catch (e) {
                                console.error('[dispatchMediaControl] error:', e);
                            }
                        })();
                        """.trimIndent()
                    }
                    RadioForegroundService.ACTION_PLAY -> {
                        """
                        (function() {
                            try {
                                if (window.radioControl && typeof window.radioControl.play === 'function') {
                                    window.radioControl.play();
                                    return;
                                }
                                var a = document.querySelector('audio');
                                if (a && a.paused) {
                                    a.play();
                                    return;
                                }
                                window.postMessage({ type: 'ANDROID_MEDIA_CONTROL', action: '$action' }, '*');
                            } catch (e) {
                                console.error('[dispatchMediaControl] error:', e);
                            }
                        })();
                        """.trimIndent()
                    }
                    RadioForegroundService.ACTION_PREV_STATION -> {
                        """
                        (function() {
                            try {
                                if (window.radioControl && typeof window.radioControl.prevStation === 'function') {
                                    window.radioControl.prevStation();
                                    return;
                                }
                                window.postMessage({ type: 'ANDROID_MEDIA_CONTROL', action: '$action' }, '*');
                            } catch (e) {}
                        })();
                        """.trimIndent()
                    }
                    RadioForegroundService.ACTION_NEXT_STATION -> {
                        """
                        (function() {
                            try {
                                if (window.radioControl && typeof window.radioControl.nextStation === 'function') {
                                    window.radioControl.nextStation();
                                    return;
                                }
                                window.postMessage({ type: 'ANDROID_MEDIA_CONTROL', action: '$action' }, '*');
                            } catch (e) {}
                        })();
                        """.trimIndent()
                    }
                    RadioForegroundService.ACTION_SLEEP_TIMER -> {
                        """
                        (function() {
                            try {
                                if (window.radioControl && typeof window.radioControl.cycleSleepTimer === 'function') {
                                    window.radioControl.cycleSleepTimer();
                                    return;
                                }
                                window.postMessage({ type: 'ANDROID_MEDIA_CONTROL', action: '$action' }, '*');
                            } catch (e) {}
                        })();
                        """.trimIndent()
                    }
                    else -> {
                        "(function(){ try { window.postMessage({ type: 'ANDROID_MEDIA_CONTROL', action: '$action' }, '*'); } catch(e){} })();"
                    }
                }
                wv.evaluateJavascript(js, null)
            } catch (e: Exception) {
                android.util.Log.e("MainActivity", "dispatchMediaControl failed: $action", e)
            }
        }
    }

    /** 播放頁顯示時允許隨手機旋轉（遵守系統自動旋轉開關），離開時恢復直向。 */
    fun setVideoRotationAllowed(allowed: Boolean) {
        isVideoRotationAllowed = allowed
        applyVideoOrientation()
    }

    private var fullscreenCover: android.view.View? = null
    private val removeFullscreenCover = Runnable {
        (fullscreenCover?.parent as? android.view.ViewGroup)?.removeView(fullscreenCover)
        fullscreenCover = null
    }

    /** 從「日月記得」進來到全螢幕就緒之前，用黑畫面蓋住直式介面；網頁沒有回應時最多蓋 12 秒。 */
    private fun coverUntilFullscreen() {
        if (fullscreenCover == null) {
            val cover = android.widget.FrameLayout(this).apply {
                setBackgroundColor(android.graphics.Color.BLACK)
                isClickable = true
                addView(
                    android.widget.ProgressBar(context),
                    android.widget.FrameLayout.LayoutParams(-2, -2, android.view.Gravity.CENTER)
                )
            }
            addContentView(cover, android.view.ViewGroup.LayoutParams(-1, -1))
            fullscreenCover = cover
        }
        window.decorView.removeCallbacks(removeFullscreenCover)
        window.decorView.postDelayed(removeFullscreenCover, 12_000)
    }

    /** 進入或離開影片全螢幕：隱藏系統列、攔截返回鍵；forceLandscape 為按鈕進入時強制橫向。 */
    fun setVideoFullscreen(enabled: Boolean, forceLandscape: Boolean) {
        val wasLandscape = resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        isVideoFullscreen = enabled
        com.bilingo.radio.ads.AdManager.isVideoFullscreen = enabled
        isFullscreenForcedLandscape = enabled && forceLandscape
        fullscreenBackCallback.isEnabled = enabled
        if (fullscreenCover != null && enabled && forceLandscape) {
            // 等畫面轉成橫向再掀開，不讓旋轉過程露出來
            window.decorView.removeCallbacks(removeFullscreenCover)
            window.decorView.postDelayed(removeFullscreenCover, 700)
        }

        try {
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            if (enabled) {
                controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(WindowInsetsCompat.Type.systemBars())
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars())
            }
        } catch (e: Exception) {
            e.printStackTrace()
        }

        // 平板（最短邊 ≥ 600dp）原本就常橫放，離開全螢幕時不鎖直向；
        // 否則舊版 Android 會把橫放的平板轉成直向，又因方向偵測立即解鎖而轉回橫向、再次進入全螢幕
        if (!enabled && wasLandscape && !isLargeScreen()) {
            lockPortraitUntilUpright()
        }
        applyVideoOrientation()
    }

    private fun isLargeScreen(): Boolean = resources.configuration.smallestScreenWidthDp >= 600

    private fun lockPortraitUntilUpright() {
        isPortraitLockedUntilUpright = true
        if (uprightOrientationListener == null) {
            uprightOrientationListener = object : OrientationEventListener(this) {
                override fun onOrientationChanged(degrees: Int) {
                    if (degrees == OrientationEventListener.ORIENTATION_UNKNOWN) return
                    if (degrees <= 30 || degrees >= 330) {
                        isPortraitLockedUntilUpright = false
                        disable()
                        applyVideoOrientation()
                    }
                }
            }
        }
        uprightOrientationListener?.let {
            if (it.canDetectOrientation()) it.enable() else isPortraitLockedUntilUpright = false
        }
    }

    private fun applyVideoOrientation() {
        try {
            requestedOrientation = when {
                isFullscreenForcedLandscape -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                isPortraitLockedUntilUpright -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                isVideoRotationAllowed || isVideoFullscreen -> ActivityInfo.SCREEN_ORIENTATION_USER
                else -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            }
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    override fun onDestroy() {
        uprightOrientationListener?.disable()
        uprightOrientationListener = null
        super.onDestroy()
        isAppInForeground = false
        if (currentInstance == this) {
            currentInstance = null
        }
        installStateUpdatedListener?.let { appUpdateManager?.unregisterListener(it) }
        try {
            networkCallback?.let { connectivityManager?.unregisterNetworkCallback(it) }
        } catch (e: Exception) {
            e.printStackTrace()
        }
        try {
            activeWebAppInterface?.destroy()
            activeWebAppInterface = null
        } catch (e: Exception) {
            e.printStackTrace()
        }
        try {
            activeWebView?.apply {
                (parent as? android.view.ViewGroup)?.removeView(this)
                stopLoading()
                destroy()
            }
            activeWebView = null
        } catch (e: Exception) {
            e.printStackTrace()
        }
        try {
            val prefs = getSharedPreferences("bilingo_widget_prefs", android.content.Context.MODE_PRIVATE)
            val isPlaying = prefs.getBoolean("widget_is_playing", false) || RadioForegroundService.isNativePlaying()
            if (!isPlaying) {
                RadioForegroundService.stopService(this)
            }
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }
}
