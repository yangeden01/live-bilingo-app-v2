package com.bilingo.radio.stt

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 使用者自己貼上的語音辨識金鑰。只加密存在這支手機，程式碼、APK 與網頁層都不含金鑰。
 * 加密用的主鑰留在 Android Keystore，不會離開手機，所以系統備份搬到別支手機後要重新貼上。
 */
object SpeechKeys {
    enum class Service(val prefKey: String) { GROQ("groq"), DEEPGRAM("deepgram") }

    private const val PREFS = "bilingo_speech_keys"
    private const val ALIAS = "bilingo_speech_keys_v1"
    private val cache = java.util.concurrent.ConcurrentHashMap<Service, String>()

    /** 沒設定或解不開都回傳空字串。 */
    fun get(context: Context?, service: Service): String {
        cache[service]?.let { return it }
        val ctx = context ?: return ""
        val stored = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(service.prefKey, null)
        val value = if (stored == null) "" else try { decrypt(stored) } catch (_: Exception) { "" }
        cache[service] = value
        return value
    }

    fun has(context: Context?, service: Service): Boolean = get(context, service).isNotEmpty()

    /** 傳空字串就是刪除。存不進去會丟例外，由畫面告訴使用者。 */
    fun set(context: Context, service: Service, key: String) {
        val value = clean(key)
        val edit = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (value.isEmpty()) edit.remove(service.prefKey) else edit.putString(service.prefKey, encrypt(value))
        if (!edit.commit()) throw java.io.IOException("commit failed")
        cache[service] = value
    }

    /** 貼上時常會帶到空白或換行；金鑰本身只有可見的 ASCII 字元。 */
    fun clean(key: String): String = key.filter { it in '!'..'~' }

    private fun secret(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build()
            )
        }.generateKey()
    }

    private fun encrypt(text: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, secret()) }
        return Base64.encodeToString(cipher.iv + cipher.doFinal(text.toByteArray()), Base64.NO_WRAP)
    }

    private fun decrypt(text: String): String {
        val raw = Base64.decode(text, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secret(), GCMParameterSpec(128, raw, 0, 12))
        return String(cipher.doFinal(raw, 12, raw.size - 12))
    }
}
