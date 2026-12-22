package com.bilingo.radio.stt

/**
 * 語音辨識額度與備援的判斷規則（純函式，不碰 Android，方便單獨測試）。
 *
 * Groq 回 429 不等於「今天用完」：每分鐘次數、每小時音訊秒數等短期限制也會回 429，
 * 這時 x-ratelimit-remaining-requests（每日剩餘次數）仍大於 0。
 */
object SttQuotaPolicy {
    /** Groq 免費方案每個語音模型的上限（2026-12-22 於 console.groq.com/settings/limits 核對）。 */
    const val REQUESTS_PER_MINUTE = 10
    const val DEFAULT_DAILY_LIMIT = 100

    const val MIN_COOLDOWN_MS = 8_000L
    const val MAX_COOLDOWN_MS = 15 * 60_000L
    /** 今日額度真的用完、官方又沒說多久後再試時，隔這麼久才再試一次。 */
    const val EXHAUSTED_RETRY_MS = 10 * 60_000L

    data class RateLimit(val exhausted: Boolean, val cooldownMs: Long)

    fun onRateLimited(remaining: Int?, retryAfterSec: Double?, limitReason: String?, requestsToday: Int, dailyLimit: Int): RateLimit {
        val exhausted = when {
            limitReason?.contains("per day", ignoreCase = true) == true -> true
            remaining != null -> remaining <= 0
            else -> requestsToday >= dailyLimit
        }
        val fallback = if (exhausted) EXHAUSTED_RETRY_MS else MIN_COOLDOWN_MS
        val wait = retryAfterSec?.takeIf { it > 0 }?.let { Math.ceil(it * 1000).toLong() } ?: fallback
        return RateLimit(exhausted, wait.coerceIn(MIN_COOLDOWN_MS, MAX_COOLDOWN_MS))
    }

    /** 從錯誤訊息只取出限制種類（例如 "seconds of audio per hour (ASPH)"），不保留組織代號等其他內容。 */
    fun limitReason(body: String): String? =
        Regex("\\bon ([a-z ]{3,40}(?: \\([A-Z]{2,6}\\))?)\\s*:", RegexOption.IGNORE_CASE).find(body)?.groupValues?.get(1)?.trim()

    /** 備援連線失敗後多久內不再試。金鑰或餘額被拒時重試沒有意義，隔久一點。 */
    fun backupRetryMs(failures: Int, httpCode: Int?): Long =
        if (httpCode == 401 || httpCode == 402 || httpCode == 403) 30 * 60_000L
        else (30_000L shl (failures - 1).coerceIn(0, 4)).coerceAtMost(8 * 60_000L)
}
