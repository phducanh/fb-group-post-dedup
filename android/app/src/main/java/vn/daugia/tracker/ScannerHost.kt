package vn.daugia.tracker

import android.annotation.SuppressLint
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Cửa sổ quét Facebook (tương đương BrowserWindow ẩn của app macOS): một WebView dùng chung cookie với màn
 * hình đăng nhập, nạp content script (auction.js) rồi nhận lệnh từ background.js qua engine.
 * Cửa sổ nằm dưới giao diện khi app đang mở để Chromium vẫn vẽ và chạy timer bình thường.
 */
class ScannerHost(private val core: AppCore) {
    private val context = core.context
    private var webView: WebView? = null
    private var container: ViewGroup? = null
    private var windowId = NO_WINDOW
    private var nextWindowId = FIRST_WINDOW_ID
    private val replies = PendingReplies(core.scheduler, REPLY_TIMEOUT_MS)
    /** Chỉ bản debug đặt (DebugHooks): trả trang giả thay cho Facebook khi kiểm thử. */
    var requestInterceptor: ((WebResourceRequest) -> WebResourceResponse?)? = null

    /** Báo khi có/không còn cửa sổ quét đang chạy (giao diện dùng để giữ màn hình sáng). */
    var onActiveChanged: ((Boolean) -> Unit)? = null

    private val isDebuggable = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0

    fun attach(target: ViewGroup) {
        container = target
        webView?.let(::placeInContainer)
    }

    fun detach() {
        webView?.let { (it.parent as? ViewGroup)?.removeView(it) }
        container = null
    }

    fun create(url: String): JSONObject {
        requireAllowed(url)
        val view = ensureWebView()
        windowId = nextWindowId++
        onActiveChanged?.invoke(true)
        view.loadUrl(url)
        return JSONObject().put("id", windowId).put("tabs", JSONArray().put(JSONObject().put("id", windowId)))
    }

    fun navigate(id: Int, url: String) {
        requireWindow(id)
        requireAllowed(url)
        webView?.loadUrl(url)
    }

    fun remove(id: Int) {
        if (id != windowId) return
        windowId = NO_WINDOW
        onActiveChanged?.invoke(false)
        webView?.loadUrl("about:blank")
        core.scheduler.post(0) { core.engine.emit("engine:window-removed", id) }
    }

    /** Gửi lệnh cho content script và chờ nó trả lời (như sendToTab của host-electron.js). */
    fun send(id: Int, message: JSONObject, call: Call) {
        if (webView == null || id != windowId) return call.reject("Không còn cửa sổ $id")
        val requestId = replies.open(call)
        core.ports.emit("chrome:message", listOf(requestId, message), listOf(Source.SCANNER))
    }

    fun completeReply(requestId: String, response: Any?) {
        if (response is JSONObject && response.optBoolean("__noReceiver")) replies.fail(requestId, "Trang chưa sẵn sàng nhận lệnh")
        else replies.complete(requestId, response)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebView(): WebView {
        webView?.let { return it }
        val view = WebView(context).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.userAgentString = WebViewUserAgent.desktop()
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.mediaPlaybackRequiresUserGesture = true
            webViewClient = ScannerClient()
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)
        val origins = if (isDebuggable) FACEBOOK_ORIGINS + APP_ORIGIN else FACEBOOK_ORIGINS
        WebBridge.attach(view, core, Source.SCANNER, "scanner", origins) { windowId }
        WebViewCompat.addDocumentStartJavaScript(view, PageScripts.scanner(context), origins)
        webView = view
        placeInContainer(view)
        return view
    }

    private fun placeInContainer(view: WebView) {
        (view.parent as? ViewGroup)?.removeView(view)
        // Dưới cùng: giao diện nằm trên, nhưng WebView này vẫn được coi là đang hiển thị.
        container?.addView(view, 0, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun requireWindow(id: Int) = require(id == windowId && webView != null) { "Không còn cửa sổ $id" }

    private fun requireAllowed(url: String) = require(isAllowedUrl(url)) { "Không mở link ngoài Facebook: $url" }

    private fun isAllowedUrl(url: String): Boolean =
        FACEBOOK_URL.matches(url) || (isDebuggable && url.startsWith("$APP_ORIGIN/assets/web/mock/"))

    /** Phiên hết hạn / bị checkpoint thì không bắt đầu bước: báo ngay thay vì quét ra 0 bài. */
    private fun onPageFinished(url: String) {
        val id = windowId
        if (id == NO_WINDOW || url == "about:blank") return
        val problem = if (FACEBOOK_URL.matches(url)) SessionCheck.problem(url, isFacebookLoggedIn()) else null
        if (problem != null) {
            core.session.onProblem(problem)
        } else {
            core.session.onOk()
            core.engine.emit("engine:tab-updated", id, JSONObject().put("status", "complete"))
        }
    }

    private inner class ScannerClient : AppWebViewClient(context) {
        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) = Unit

        override fun onPageFinished(view: WebView, url: String) = this@ScannerHost.onPageFinished(url)

        // Trang chính không tải được (thường do mất mạng): báo ngay để lượt quét chờ mạng thay vì đợi hết giờ chờ bước.
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            val id = windowId
            if (!request.isForMainFrame || id == NO_WINDOW) return
            core.engine.emit("engine:tab-updated", id, JSONObject().put("status", "complete").put("loadFailed", true))
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            requestInterceptor?.invoke(request) ?: super.shouldInterceptRequest(view, request)

        // Cửa sổ quét chỉ ở trong Facebook: chặn mọi điều hướng ra ngoài.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = !isAllowedUrl(request.url.toString())

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            val id = windowId
            windowId = NO_WINDOW
            onActiveChanged?.invoke(false)
            (view.parent as? ViewGroup)?.removeView(view)
            view.destroy()
            webView = null
            if (id != NO_WINDOW) core.engine.emit("engine:window-removed", id)
            return true
        }
    }

    private companion object {
        const val NO_WINDOW = 0
        const val FIRST_WINDOW_ID = 100
        const val REPLY_TIMEOUT_MS = 5_000L
        val FACEBOOK_ORIGINS = setOf("https://www.facebook.com", "https://web.facebook.com", "https://m.facebook.com")
        val FACEBOOK_URL = Regex("^https://(?:www|web|m)\\.facebook\\.com/.*")
    }
}
