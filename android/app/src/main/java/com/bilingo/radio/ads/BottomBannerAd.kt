package com.bilingo.radio.ads

import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.util.Log
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.google.android.gms.ads.AdListener
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.LoadAdError
import kotlinx.coroutines.delay

private const val TAG = "LiveBilingoBanner"

/**
 * 橫幅上方的留白：和網頁底部工具列的按鍵（最佳閱讀畫面、回歸即時）保持約一顆按鈕高，避免誤按到廣告
 * （AdMob 版位規範）。2026-12-21 Eden 在 S25、Tab S8+ 實測後決定：原本 8dp 太近，改 40dp。
 */
private val GAP_ABOVE_BANNER = 40.dp

/**
 * 雲端模擬器沒有實體 GPU，廣告內部的 WebView 用硬體加速會出現 glRasterCHROMIUM 錯誤
 * （和主畫面 WebView 同一個問題，見 docs/WEBVIEW_BLACKSCREEN_AND_API_ROOTCAUSE.md）。
 * 判斷方式與 MainScreen.kt 相同；實體手機維持硬體加速。
 */
private val isEmulator: Boolean by lazy {
    Build.FINGERPRINT.startsWith("generic") ||
        Build.FINGERPRINT.startsWith("unknown") ||
        Build.MODEL.contains("google_sdk") ||
        Build.MODEL.contains("Emulator") ||
        Build.MODEL.contains("Android SDK built for x86") ||
        Build.HARDWARE.contains("goldfish") ||
        Build.HARDWARE.contains("ranchu") ||
        Build.PRODUCT.contains("sdk") ||
        Build.PRODUCT.contains("emulator")
}

/** VIP 免廣告到期時間由網頁與原生端都寫在這裡（WebAppInterface.savePersistentData / showRewardedAd）。 */
private fun isVipAdFree(context: Context): Boolean = try {
    val prefs = context.getSharedPreferences("bilingo_persistent_data", Context.MODE_PRIVATE)
    val expiry = prefs.getString("bilingo_vip_expiry_ts", "0")?.toLongOrNull() ?: 0L
    System.currentTimeMillis() < expiry
} catch (_: Exception) {
    false
}

/**
 * 固定在畫面最下方的自適應橫幅。
 * - 取得廣告同意、SDK 初始化後才出現；上架版沒填正式廣告單元 ID 時不出現。
 * - VIP 免廣告期間、影片全螢幕、手機橫放時整條收起（不佔空間）。
 * - 鍵盤打開時保留空間但隱藏並暫停廣告，避免畫面跳動，也避免廣告靠近輸入框被誤按。
 * - App 進背景時暫停、回前景時恢復；離開畫面時銷毀。
 */
@Composable
fun BottomBannerAd() {
    val unitId = AdManager.bannerAdUnitId ?: return
    val context = LocalContext.current
    val configuration = LocalConfiguration.current

    var vipActive by remember { mutableStateOf(isVipAdFree(context)) }
    LaunchedEffect(Unit) {
        while (true) {
            vipActive = isVipAdFree(context)
            delay(15_000)
        }
    }

    val isPhoneLandscape = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE &&
        configuration.screenHeightDp < 480
    val collapsed = !AdManager.isAdsSdkReady || AdManager.isVideoFullscreen || isPhoneLandscape || vipActive
    if (collapsed) return

    val imeVisible = WindowInsets.ime.getBottom(LocalDensity.current) > 0

    val widthDp = configuration.screenWidthDp
    val adSize = remember(widthDp) {
        AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(context, widthDp)
    }

    val adView = remember(unitId, adSize) {
        AdView(context).apply {
            if (isEmulator) setLayerType(View.LAYER_TYPE_SOFTWARE, null)
            setAdSize(adSize)
            adUnitId = unitId
            adListener = object : AdListener() {
                override fun onAdLoaded() {
                    Log.i(TAG, "Banner loaded (${adSize.width}x${adSize.height}dp).")
                }

                override fun onAdFailedToLoad(error: LoadAdError) {
                    Log.w(TAG, "Banner failed to load: ${error.message} (code: ${error.code})")
                }
            }
            Log.i(TAG, "Requesting banner with unit ID: $unitId")
            loadAd(AdRequest.Builder().build())
        }
    }

    // App 進背景暫停橫幅（停止自動輪替），回前景恢復；離開畫面時銷毀
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner, adView) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE -> adView.pause()
                Lifecycle.Event.ON_RESUME -> adView.resume()
                else -> {}
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            adView.destroy()
        }
    }

    // 鍵盤打開時隱藏並暫停，關閉後恢復
    DisposableEffect(adView, imeVisible) {
        if (imeVisible) {
            adView.pause()
            adView.visibility = View.INVISIBLE
        } else {
            adView.visibility = View.VISIBLE
            adView.resume()
        }
        onDispose {}
    }

    Column(modifier = Modifier.fillMaxWidth().background(Color(0xFF0B0F19))) {
        Box(modifier = Modifier.fillMaxWidth().height(GAP_ABOVE_BANNER))
        Box(
            modifier = Modifier.fillMaxWidth().height(adSize.height.dp),
            contentAlignment = Alignment.Center
        ) {
            AndroidView(
                factory = { adView },
                modifier = Modifier.width(adSize.width.dp).height(adSize.height.dp)
            )
        }
    }
}
