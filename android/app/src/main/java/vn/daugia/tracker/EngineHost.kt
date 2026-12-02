package vn.daugia.tracker

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.WebView
import org.json.JSONObject

/**
 * Engine: một WebView ẩn chạy background.js của extension (qua engine.html). Native chỉ làm cầu: chuyển
 * tin nhắn của giao diện/trang quét tới background.js, đẩy báo thức và sự kiện cửa sổ/thông báo.
 */
class EngineHost(private val context: Context, private val core: AppCore) {
    private var webView: WebView? = null
    private val pendingClicks = mutableListOf<String>()
    private val replies = PendingReplies(core.scheduler, REPLY_TIMEOUT_MS)

    var isReady = false
        private set

    @SuppressLint("SetJavaScriptEnabled")
    fun start() {
        if (webView != null) return
        val view = WebView(context.applicationContext).apply {
            settings.javaScriptEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            webViewClient = AppWebViewClient(context)
        }
        WebBridge.attach(view, core, Source.ENGINE, "engine", setOf(APP_ORIGIN))
        view.loadUrl(ENGINE_URL)
        webView = view
    }

    fun markReady() {
        isReady = true
        pendingClicks.toList().also { pendingClicks.clear() }.forEach(::notificationClicked)
    }

    fun emit(event: String, vararg args: Any?): Boolean {
        if (!isReady) return false
        core.ports.emit(event, args.toList(), listOf(Source.ENGINE))
        return true
    }

    /** Chuyển tin nhắn tới background.js và chờ nó trả lời (như dispatch.message của app macOS). */
    fun sendMessage(message: JSONObject, senderId: Int, call: Call) {
        if (!isReady) return call.reject("Engine chưa sẵn sàng, thử lại sau giây lát")
        val requestId = replies.open(call)
        val sender = JSONObject().put("tab", JSONObject().put("id", senderId))
        emit("engine:message", requestId, message, sender)
    }

    /** Gửi lệnh cho background.js mà không chờ trả lời (vd. dừng quét khi phiên hết hạn). */
    fun dispatchInternal(message: JSONObject) {
        emit("engine:message", "internal", message, JSONObject().put("tab", JSONObject().put("id", 0)))
    }

    fun completeReply(requestId: String, response: Any?) = replies.complete(requestId, response)

    /** Người dùng bấm thông báo: nếu engine chưa chạy xong (tiến trình vừa khởi động) thì giữ lại gửi sau. */
    fun notificationClicked(id: String) {
        if (!emit("engine:notification-clicked", id)) pendingClicks += id
    }

    private companion object {
        const val ENGINE_URL = "$APP_ORIGIN/assets/web/android/engine.html"
        const val REPLY_TIMEOUT_MS = 120_000L
    }
}
