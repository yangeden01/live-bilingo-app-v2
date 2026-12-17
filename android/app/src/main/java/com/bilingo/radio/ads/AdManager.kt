package com.bilingo.radio.ads

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.bilingo.radio.BuildConfig
import com.google.android.gms.ads.AdError
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.FullScreenContentCallback
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import com.google.android.gms.ads.RequestConfiguration
import com.google.android.gms.ads.interstitial.InterstitialAd
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback
import com.google.android.gms.ads.rewarded.RewardedAd
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback
import com.google.android.ump.ConsentDebugSettings
import com.google.android.ump.ConsentInformation
import com.google.android.ump.ConsentRequestParameters
import com.google.android.ump.UserMessagingPlatform
import java.util.concurrent.atomic.AtomicBoolean

/**
 * AdManager handles Google AdMob Interstitial and Rewarded Ads.
 * Designed for High-Yield Monetization (Option C: Feature Reward + Interstitial).
 *
 * 廣告單元選擇（避免開發者自己點到正式廣告）：
 * - debug 建置（BuildConfig.DEBUG = true）→ 一律使用 Google 官方測試廣告單元
 * - release 建置且 BuildConfig.USE_TEST_ADS = true（Gradle 參數 -PuseTestAds=true，
 *   給 CI 模擬器測試用）→ 使用 Google 官方測試廣告單元
 * - 其他 release 建置（上架 Play 的 AAB）→ 使用正式廣告單元
 *
 * 另外 MY_TEST_DEVICE_IDS 內的裝置，即使安裝正式版、載入正式廣告單元，
 * AdMob 也只會回傳測試廣告（廣告上有 "Test Ad" 標籤），不會計入正式曝光與點擊。
 *
 * 同意聲明（UMP）：每次啟動先更新同意狀態，需要時顯示同意視窗；canRequestAds() 為 true 之後
 * 才初始化廣告 SDK 並載入廣告。AdMob 後台「隱私權與訊息」要先建立並發布歐洲法規訊息。
 *
 * 正式廣告單元：
 * - Interstitial: ca-app-pub-7732369001198376/1373559240
 * - Rewarded:     ca-app-pub-7732369001198376/1362695815
 * - Banner:       ca-app-pub-7732369001198376/8530309826（AdMob 名稱 bottom_banner）
 * Google 官方測試廣告單元：
 * - Interstitial: ca-app-pub-3940256099942544/1033173712
 * - Rewarded:     ca-app-pub-3940256099942544/5224354917
 * - Banner:       ca-app-pub-3940256099942544/9214589741（自適應橫幅）
 *
 * 底部橫幅（BottomBannerAd.kt）：插頁只在影片自然播完才出現，大多數使用者看不到廣告，
 * 所以 2026-12-17 加上固定在畫面最下方的橫幅。VIP 免廣告期間、影片全螢幕、手機橫放時不顯示。
 */
object AdManager {
    private const val TAG = "LiveBilingoAdManager"

    // 正式廣告單元（只給上架版 release 使用）
    private const val PROD_INTERSTITIAL_ID = "ca-app-pub-7732369001198376/1373559240"
    private const val PROD_REWARDED_ID = "ca-app-pub-7732369001198376/1362695815"

    // Google 官方測試廣告單元（debug 與 CI 模擬器使用）
    private const val TEST_INTERSTITIAL_ID = "ca-app-pub-3940256099942544/1033173712"
    private const val TEST_REWARDED_ID = "ca-app-pub-3940256099942544/5224354917"

    /**
     * 測試裝置清單：清單中的裝置一律收到測試廣告，即使安裝的是上架正式版。
     *
     * 取得方式：在自己的平板／手機上開啟 App 一次，於 logcat 搜尋 "setTestDeviceIds"，
     * 會看到類似這行：
     *   Use RequestConfiguration.Builder().setTestDeviceIds(Arrays.asList("33BE2250B43518CCDA7DE426D04EE231"))
     * 把引號內的 hashed device ID 貼到下面清單（可放多台裝置）。
     * 模擬器會自動被視為測試裝置，不需要加入。
     */
    private val MY_TEST_DEVICE_IDS: List<String> = listOf(
        "9A3921A4E2DFD93008D68E373DF8BD9B", // 開發者手機（由 Play 版取得）
        "7C221A0ABACE8385FCCA8C965EF7F355", // 開發者平板 Tab S8+（由 Play 版 2.8.3 取得，2026-12-17）
    )

    // 只用於模擬歐洲測試同意視窗（-PumpDebugEea=true）。裝置代碼會隨簽署金鑰改變，這兩組是 debug 版的
    private val UMP_DEBUG_DEVICE_IDS: List<String> = listOf(
        "8949BC91C64BF08A78469070E4A68768", // 開發者手機 S25
        "931102A7EB5EC144A613C7D98C3E6406", // 開發者平板 Tab S8+
    )

    /** true = 使用 Google 測試廣告單元；false = 使用正式廣告單元 */
    private val useTestAdUnits: Boolean = BuildConfig.DEBUG || BuildConfig.USE_TEST_ADS

    private val interstitialAdUnitId: String =
        if (useTestAdUnits) TEST_INTERSTITIAL_ID else PROD_INTERSTITIAL_ID
    private val rewardedAdUnitId: String =
        if (useTestAdUnits) TEST_REWARDED_ID else PROD_REWARDED_ID

    // 橫幅正式廣告單元（AdMob「bottom_banner」）。
    // 空白時上架版不顯示橫幅（不會拿測試 ID 或別的版位頂替）。
    private const val PROD_BANNER_ID = "ca-app-pub-7732369001198376/8530309826"
    private const val TEST_BANNER_ID = "ca-app-pub-3940256099942544/9214589741"

    /** 橫幅廣告單元；上架版還沒填正式 ID 時為 null（不顯示橫幅）。 */
    val bannerAdUnitId: String? =
        if (useTestAdUnits) TEST_BANNER_ID else PROD_BANNER_ID.ifBlank { null }

    /** 廣告 SDK 已初始化（已取得同意）。Compose 狀態：變成 true 時底部橫幅才出現。 */
    var isAdsSdkReady by mutableStateOf(false)
        private set

    /** 影片全螢幕中（MainActivity.setVideoFullscreen 設定）：全螢幕時不顯示橫幅。 */
    var isVideoFullscreen by mutableStateOf(false)

    // Frequency Capping: minimum 120 seconds (2 mins) between interstitials
    private const val MIN_INTERSTITIAL_INTERVAL_MS = 120_000L
    private var lastInterstitialTimeMs: Long = 0L

    private var interstitialAd: InterstitialAd? = null
    private var isInterstitialLoading: Boolean = false

    private var rewardedAd: RewardedAd? = null
    private var isRewardedLoading: Boolean = false

    /**
     * 全螢幕廣告顯示中。廣告也是用 WebView 播放，這段期間不可呼叫 WebView.pauseTimers()
     * （會停掉整個 App 所有 WebView 的計時器），否則廣告會凍結、沒有關閉鈕也不發獎勵。
     */
    @Volatile
    var isFullScreenAdShowing: Boolean = false

    private var consentInformation: ConsentInformation? = null
    private val sdkInitStarted = AtomicBoolean(false)

    /**
     * 先取得同意，再啟動廣告。每次建立 Activity 時呼叫。
     * @param onConsentUpdated 同意狀態更新後呼叫（用來通知網頁是否要顯示「廣告隱私設定」入口）
     */
    fun initialize(activity: Activity, onConsentUpdated: () -> Unit = {}) {
        val info = UserMessagingPlatform.getConsentInformation(activity)
        consentInformation = info

        val params = ConsentRequestParameters.Builder()
        if (useTestAdUnits && BuildConfig.UMP_DEBUG_EEA) {
            val debugSettings = ConsentDebugSettings.Builder(activity)
                .setDebugGeography(ConsentDebugSettings.DebugGeography.DEBUG_GEOGRAPHY_EEA)
            (MY_TEST_DEVICE_IDS + UMP_DEBUG_DEVICE_IDS).forEach { debugSettings.addTestDeviceHashedId(it) }
            params.setConsentDebugSettings(debugSettings.build())
        }

        info.requestConsentInfoUpdate(
            activity,
            params.build(),
            {
                if (activity.isFinishing || activity.isDestroyed) return@requestConsentInfoUpdate
                UserMessagingPlatform.loadAndShowConsentFormIfRequired(activity) { formError ->
                    if (formError != null) {
                        Log.w(TAG, "Consent form error ${formError.errorCode}: ${formError.message}")
                    }
                    startAdsIfAllowed(activity.applicationContext)
                    onConsentUpdated()
                }
            },
            { requestError ->
                // 離線時沿用先前的同意狀態。注意：AdMob 後台還沒發布同意訊息時也會走到這裡，
                // 但 canRequestAds() 會是 true、照常放廣告，所以上架前一定要先發布訊息
                Log.w(TAG, "Consent info update error ${requestError.errorCode}: ${requestError.message}")
                startAdsIfAllowed(activity.applicationContext)
                onConsentUpdated()
            }
        )

        // 先前已取得同意時不必等網路回應
        startAdsIfAllowed(activity.applicationContext)
    }

    private fun canRequestAds(): Boolean = consentInformation?.canRequestAds() == true

    /** 使用者所在地區是否必須提供「廣告隱私設定」入口，讓使用者隨時更改同意。 */
    fun isPrivacyOptionsRequired(): Boolean =
        consentInformation?.privacyOptionsRequirementStatus ==
            ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED

    fun showPrivacyOptions(activity: Activity, onClosed: () -> Unit = {}) {
        Handler(Looper.getMainLooper()).post {
            UserMessagingPlatform.showPrivacyOptionsForm(activity) { formError ->
                if (formError != null) {
                    Log.w(TAG, "Privacy options error ${formError.errorCode}: ${formError.message}")
                }
                startAdsIfAllowed(activity.applicationContext)
                onClosed()
            }
        }
    }

    private fun startAdsIfAllowed(context: Context) {
        if (!canRequestAds()) {
            Log.i(TAG, "Ads not started: consent not available yet.")
            return
        }
        if (!sdkInitStarted.compareAndSet(false, true)) return
        Log.i(
            TAG,
            "Ad mode: ${if (useTestAdUnits) "TEST" else "PRODUCTION"} " +
                "(DEBUG=${BuildConfig.DEBUG}, USE_TEST_ADS=${BuildConfig.USE_TEST_ADS}, " +
                "interstitial=$interstitialAdUnitId, rewarded=$rewardedAdUnitId, " +
                "testDevices=${MY_TEST_DEVICE_IDS.size})"
        )
        try {
            // 必須在 MobileAds.initialize 之前設定，測試裝置才會一律收到測試廣告
            val requestConfiguration = RequestConfiguration.Builder()
                .setTestDeviceIds(MY_TEST_DEVICE_IDS)
                .build()
            MobileAds.setRequestConfiguration(requestConfiguration)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to set test device IDs: ${e.message}", e)
        }
        try {
            MobileAds.initialize(context) { initializationStatus ->
                Log.i(TAG, "Google Mobile Ads initialized successfully: $initializationStatus")
                isAdsSdkReady = true
                preloadAds(context.applicationContext)
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to initialize MobileAds: ${e.message}", e)
        }
    }

    fun preloadAds(context: Context) {
        val appContext = context.applicationContext
        loadInterstitialAd(appContext)
        loadRewardedAd(appContext)
    }

    /**
     * Preloads Interstitial Ad
     */
    fun loadInterstitialAd(context: Context) {
        if (!canRequestAds() || interstitialAd != null || isInterstitialLoading) return
        isInterstitialLoading = true
        val appContext = context.applicationContext
        val adRequest = AdRequest.Builder().build()
        Log.i(TAG, "Requesting AdMob Interstitial Ad with unit ID: $interstitialAdUnitId")
        InterstitialAd.load(
            appContext,
            interstitialAdUnitId,
            adRequest,
            object : InterstitialAdLoadCallback() {
                override fun onAdLoaded(ad: InterstitialAd) {
                    interstitialAd = ad
                    isInterstitialLoading = false
                    Log.i(TAG, "Interstitial ad loaded successfully and ready to display.")
                }

                override fun onAdFailedToLoad(loadAdError: LoadAdError) {
                    interstitialAd = null
                    isInterstitialLoading = false
                    Log.w(TAG, "Interstitial ad failed to load: ${loadAdError.message} (code: ${loadAdError.code})")
                }
            }
        )
    }

    /**
     * Shows Interstitial Ad with frequency cap check.
     */
    fun showInterstitialAd(
        activity: Activity,
        isVipAdFree: Boolean = false,
        onAdClosed: () -> Unit = {}
    ) {
        if (isVipAdFree) {
            Log.i(TAG, "User has active VIP Ad-Free pass. Skipping interstitial.")
            onAdClosed()
            return
        }

        val now = System.currentTimeMillis()
        if (now - lastInterstitialTimeMs < MIN_INTERSTITIAL_INTERVAL_MS) {
            val remainSeconds = (MIN_INTERSTITIAL_INTERVAL_MS - (now - lastInterstitialTimeMs)) / 1000
            Log.i(TAG, "Interstitial frequency cap active ($remainSeconds s left). Skipping.")
            onAdClosed()
            return
        }

        Handler(Looper.getMainLooper()).post {
            val ad = interstitialAd
            if (ad != null) {
                ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                    override fun onAdDismissedFullScreenContent() {
                        isFullScreenAdShowing = false
                        interstitialAd = null
                        lastInterstitialTimeMs = System.currentTimeMillis()
                        Log.i(TAG, "Interstitial ad dismissed by user.")
                        loadInterstitialAd(activity.applicationContext)
                        onAdClosed()
                    }

                    override fun onAdFailedToShowFullScreenContent(adError: AdError) {
                        isFullScreenAdShowing = false
                        interstitialAd = null
                        Log.w(TAG, "Interstitial ad failed to show: ${adError.message}")
                        loadInterstitialAd(activity.applicationContext)
                        onAdClosed()
                    }

                    override fun onAdShowedFullScreenContent() {
                        Log.i(TAG, "Interstitial ad successfully showed full screen! Counted impression in AdMob.")
                    }
                }
                Log.i(TAG, "Calling ad.show(activity) for Interstitial Ad...")
                isFullScreenAdShowing = true
                ad.show(activity)
            } else {
                Log.i(TAG, "Interstitial ad not ready, preloading now for next trigger.")
                loadInterstitialAd(activity.applicationContext)
                onAdClosed()
            }
        }
    }

    /**
     * Preloads Rewarded Ad
     */
    fun loadRewardedAd(context: Context) {
        if (!canRequestAds() || rewardedAd != null || isRewardedLoading) return
        isRewardedLoading = true
        val appContext = context.applicationContext
        val adRequest = AdRequest.Builder().build()
        Log.i(TAG, "Requesting AdMob Rewarded Ad with unit ID: $rewardedAdUnitId")
        RewardedAd.load(
            appContext,
            rewardedAdUnitId,
            adRequest,
            object : RewardedAdLoadCallback() {
                override fun onAdLoaded(ad: RewardedAd) {
                    rewardedAd = ad
                    isRewardedLoading = false
                    Log.i(TAG, "Rewarded video ad loaded successfully and ready.")
                }

                override fun onAdFailedToLoad(loadAdError: LoadAdError) {
                    rewardedAd = null
                    isRewardedLoading = false
                    Log.w(TAG, "Rewarded ad failed to load: ${loadAdError.message} (code: ${loadAdError.code})")
                }
            }
        )
    }

    /**
     * Shows Rewarded Ad for feature unlock (Option C).
     */
    fun showRewardedAd(
        activity: Activity,
        rewardType: String,
        onUserEarnedReward: (rewardType: String) -> Unit,
        onAdClosed: (earnedReward: Boolean) -> Unit
    ) {
        Handler(Looper.getMainLooper()).post {
            val ad = rewardedAd
            if (ad != null) {
                var userEarnedReward = false
                ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                    override fun onAdDismissedFullScreenContent() {
                        isFullScreenAdShowing = false
                        rewardedAd = null
                        Log.i(TAG, "Rewarded ad dismissed by user. Earned reward: $userEarnedReward")
                        loadRewardedAd(activity.applicationContext)
                        onAdClosed(userEarnedReward)
                    }

                    override fun onAdFailedToShowFullScreenContent(adError: AdError) {
                        isFullScreenAdShowing = false
                        rewardedAd = null
                        Log.w(TAG, "Rewarded ad failed to show: ${adError.message}")
                        loadRewardedAd(activity.applicationContext)
                        onAdClosed(false)
                    }

                    override fun onAdShowedFullScreenContent() {
                        Log.i(TAG, "Rewarded ad showing full screen! Counted impression in AdMob.")
                    }
                }

                Log.i(TAG, "Calling ad.show(activity) for Rewarded Ad ($rewardType)...")
                isFullScreenAdShowing = true
                ad.show(activity) { rewardItem ->
                    userEarnedReward = true
                    Log.i(TAG, "User earned reward: ${rewardItem.type} (${rewardItem.amount}) for $rewardType")
                    onUserEarnedReward(rewardType)
                }
            } else {
                Log.w(TAG, "Rewarded ad not ready yet. Preloading now...")
                loadRewardedAd(activity.applicationContext)
                onAdClosed(false)
            }
        }
    }

    fun isRewardedAdReady(): Boolean = rewardedAd != null
    fun isInterstitialAdReady(): Boolean = interstitialAd != null
}
