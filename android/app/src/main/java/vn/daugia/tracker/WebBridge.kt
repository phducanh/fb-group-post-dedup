package vn.daugia.tracker

import android.webkit.WebView
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONException
import org.json.JSONObject

/** Gắn kênh `nativeBridge` vào một WebView. Nguồn (UI/ENGINE/SCANNER) do native quyết định, không do trang khai. */
object WebBridge {
    fun attach(webView: WebView, core: AppCore, source: Source, slot: String, allowedOrigins: Set<String>, senderId: () -> Int = { 0 }) {
        check(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) { "WebView quá cũ: cần cập nhật Android System WebView" }
        WebViewCompat.addWebMessageListener(webView, "nativeBridge", allowedOrigins) { _, message: WebMessageCompat, _, isMainFrame, replyProxy ->
            // Chỉ khung chính được dùng cầu nối, iframe (quảng cáo, nhúng) thì không.
            if (!isMainFrame) return@addWebMessageListener
            val request = parse(message.data) ?: return@addWebMessageListener
            val port = Port(replyProxy)
            core.ports.put(source, slot, port)
            core.router.dispatch(source, request, senderId()) { reply -> port.post(reply) }
        }
    }

    private fun parse(data: String?): JSONObject? = try {
        data?.let(::JSONObject)
    } catch (_: JSONException) {
        null
    }
}
