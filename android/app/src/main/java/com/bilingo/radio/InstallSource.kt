package com.bilingo.radio

import android.app.Activity
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener
import java.io.File

/**
 * 從「日月記得」的商店連結裝好後，第一次打開直接全螢幕播那支影片。
 * 只在全新安裝（不是更新）、24 小時內、第一次打開時讀一次 Google Play 的安裝來源；其他人完全不受影響。
 */
object InstallSource {
    private const val FRESH_MS = 24 * 60 * 60 * 1000L
    private val VIDEO_ID = Regex("[A-Za-z0-9_-]{11}")

    /** 安裝來源裡的影片編號；不是日月記得的備忘連結就是 null。 */
    fun videoId(referrer: String?): String? {
        val values = referrer.orEmpty().split('&').associate { it.substringBefore('=') to it.substringAfter('=', "") }
        if (values["utm_source"] != "solumemo" || values["utm_medium"] != "memo") return null
        return values["yt"]?.takeIf { VIDEO_ID.matches(it) }
    }

    fun isFreshInstall(firstInstall: Long, lastUpdate: Long, now: Long) =
        firstInstall == lastUpdate && now - firstInstall in 0..FRESH_MS

    /** 每次安裝最多問一次。標記放在不會被系統備份帶走的資料夾，重新安裝才會再問。 */
    fun check(activity: Activity, onVideo: (String) -> Unit) {
        try {
            val done = File(activity.noBackupFilesDir, "install_source_checked")
            if (!done.createNewFile()) return
            val info = activity.packageManager.getPackageInfo(activity.packageName, 0)
            if (!isFreshInstall(info.firstInstallTime, info.lastUpdateTime, System.currentTimeMillis())) return

            fun deliver(referrer: String?) {
                val id = videoId(referrer) ?: return
                activity.runOnUiThread { if (!activity.isFinishing && !activity.isDestroyed) onVideo(id) }
            }
            // 測試版不是從 Play 安裝的，讀不到來源：改讀測試檔
            val fake = File(activity.filesDir, "test_referrer")
            if (BuildConfig.DEBUG && fake.exists()) return deliver(fake.readText().trim())

            val client = InstallReferrerClient.newBuilder(activity.applicationContext).build()
            client.startConnection(object : InstallReferrerStateListener {
                override fun onInstallReferrerSetupFinished(code: Int) {
                    try {
                        if (code == InstallReferrerClient.InstallReferrerResponse.OK) deliver(client.installReferrer.installReferrer)
                    } catch (e: Exception) {
                        android.util.Log.w("InstallSource", "Cannot read the install source: ${e.message}")
                    } finally {
                        try { client.endConnection() } catch (_: Exception) {}
                    }
                }

                override fun onInstallReferrerServiceDisconnected() {}
            })
        } catch (e: Exception) {
            android.util.Log.w("InstallSource", "Install source check skipped: ${e.message}")
        }
    }
}
