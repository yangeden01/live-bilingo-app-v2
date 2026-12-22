package com.bilingo.radio.ui.components

import android.app.Activity
import android.app.AlertDialog
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.bilingo.radio.stt.SpeechKeys
import com.bilingo.radio.stt.SpeechKeys.Service
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** 貼上語音辨識金鑰的原生視窗。先向服務確認金鑰可用才儲存；金鑰不經過網頁層，也不寫進紀錄。 */
object SpeechKeyDialog {
    private var showing: AlertDialog? = null

    fun show(activity: Activity, onSaved: () -> Unit) {
        if (activity.isFinishing || showing?.isShowing == true) return
        val pad = (20 * activity.resources.displayMetrics.density).toInt()

        fun label(text: String) = TextView(activity).apply { this.text = text; setPadding(0, pad / 2, 0, 0) }
        fun field(service: Service, id: String) = EditText(activity).apply {
            hint = if (SpeechKeys.has(activity, service)) "已設定（留空＝不變）" else "貼上金鑰"
            contentDescription = id
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            importantForAutofill()
            setSingleLine()
        }

        val groq = field(Service.GROQ, "Groq 金鑰")
        val deepgram = field(Service.DEEPGRAM, "Deepgram 金鑰")
        val message = TextView(activity).apply { setPadding(0, pad / 2, 0, 0); visibility = View.GONE }
        val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
            addView(TextView(activity).apply {
                text = "廣播的即時字幕需要你自己的金鑰。金鑰只會加密存在這支手機；沒有金鑰仍可收聽廣播。"
            })
            addView(label("Groq 金鑰（字幕必須，在 console.groq.com 建立）"))
            addView(groq)
            addView(label("Deepgram 金鑰（付費備援，可不填）"))
            addView(deepgram)
            addView(message)
        }
        val dialog = AlertDialog.Builder(activity)
            .setTitle("設定字幕金鑰")
            .setView(ScrollView(activity).apply { addView(box) })
            .setPositiveButton("檢查並儲存", null)
            .setNegativeButton("取消", null)
            .create()
        // 螢幕截圖與最近使用畫面不顯示這個視窗
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.setOnDismissListener { if (showing === dialog) showing = null }
        dialog.show()
        showing = dialog

        val save = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
        fun say(text: String) { message.text = text; message.visibility = View.VISIBLE }
        save.setOnClickListener {
            val entered = listOf(Service.GROQ to groq, Service.DEEPGRAM to deepgram)
                .map { (service, view) -> service to SpeechKeys.clean(view.text.toString()) }
                .filter { it.second.isNotEmpty() }
            if (entered.isEmpty()) { say("請先貼上金鑰。"); return@setOnClickListener }
            save.isEnabled = false
            say("檢查中，請稍候…")
            thread {
                val problem = entered.firstNotNullOfOrNull { (service, key) -> check(service, key) }
                activity.runOnUiThread {
                    if (!dialog.isShowing) return@runOnUiThread
                    save.isEnabled = true
                    if (problem != null) { say(problem); return@runOnUiThread }
                    try {
                        entered.forEach { (service, key) -> SpeechKeys.set(activity, service, key) }
                    } catch (_: Exception) {
                        say("手機無法儲存金鑰，沒有變更。")
                        return@runOnUiThread
                    }
                    dialog.dismiss()
                    android.widget.Toast.makeText(activity, "金鑰可用，已儲存", android.widget.Toast.LENGTH_SHORT).show()
                    onSaved()
                }
            }
        }
    }

    private fun EditText.importantForAutofill() {
        if (android.os.Build.VERSION.SDK_INT >= 26) importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
    }

    /** 可用回傳 null，否則回傳給使用者看的原因。只讀清單，不耗辨識額度。 */
    private fun check(service: Service, key: String): String? {
        val (name, url, scheme) = when (service) {
            Service.GROQ -> Triple("Groq", "https://api.groq.com/openai/v1/models", "Bearer")
            Service.DEEPGRAM -> Triple("Deepgram", "https://api.deepgram.com/v1/projects", "Token")
        }
        return try {
            val client = OkHttpClient.Builder().callTimeout(15, TimeUnit.SECONDS).build()
            val request = Request.Builder().url(url).addHeader("Authorization", "$scheme $key").build()
            client.newCall(request).execute().use {
                when (it.code) {
                    in 200..299 -> null
                    401, 403 -> "$name 不接受這把金鑰，請確認有完整複製。"
                    else -> "$name 暫時無法確認（HTTP ${it.code}），請稍後再試，沒有變更。"
                }
            }
        } catch (_: Exception) {
            "連不上 $name，請檢查網路後再試，沒有變更。"
        }
    }
}
