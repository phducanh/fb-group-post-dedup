package vn.daugia.tracker

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import org.json.JSONObject

/**
 * Cửa sổ ẩn để chặn người trả giá cao nhất qua trang cá nhân (tương đương createBlockWindow của host-electron.js):
 * background.js mở trang cá nhân kèm #dedup-block, profile-block.js của extension tự bấm "..." > Chặn > Xác nhận
 * rồi báo kết quả. Trang này chạy cùng JS của Facebook nên chỉ được gửi hai lệnh chặn, không đọc được kho dữ liệu.
 * Chặn không được thì mở trang cá nhân bằng app Facebook / trình duyệt để người dùng chặn thủ công.
 */
class BlockHost(private val core: AppCore) {
    private val context = core.context
    private val views = mutableMapOf<Int, WebView>()
    private val urls = mutableMapOf<Int, String>()
    private val timers = mutableMapOf<Int, () -> Unit>()
    private var container: ViewGroup? = null
    private var nextId = FIRST_ID

    fun owns(id: Int): Boolean = id in views

    fun attach(target: ViewGroup) {
        container = target
        views.values.forEach(::placeInContainer)
    }

    fun detach() {
        views.values.forEach { (it.parent as? ViewGroup)?.removeView(it) }
        container = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun create(url: String): JSONObject {
        require(isBlockUrl(url)) { "Chỉ mở trang cá nhân Facebook để chặn" }
        val id = nextId++
        val view = WebView(context).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.userAgentString = WebViewUserAgent.desktop()
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.mediaPlaybackRequiresUserGesture = true
            webViewClient = BlockClient(id)
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)
        WebBridge.attach(view, core, Source.BLOCKER, "blocker-$id", FACEBOOK_ORIGINS) { id }
        WebViewCompat.addDocumentStartJavaScript(view, PageScripts.blocker(context), FACEBOOK_ORIGINS)
        views[id] = view
        urls[id] = url.substringBefore('#')
        // profile-block.js luôn báo kết quả; trang treo (mất mạng, Facebook đổi giao diện) thì tự đóng.
        timers[id] = core.scheduler.post(MAX_LIFETIME_MS) { remove(id) }
        placeInContainer(view)
        view.loadUrl(url)
        return JSONObject().put("id", id)
    }

    fun remove(id: Int) {
        val view = views.remove(id) ?: return
        urls.remove(id)
        timers.remove(id)?.invoke()
        core.ports.remove(Source.BLOCKER, "blocker-$id")
        (view.parent as? ViewGroup)?.removeView(view)
        view.destroy()
        core.engine.emit("engine:tab-removed", id)
    }

    /** background.js đưa tab lên trước khi chặn thất bại: mở trang cá nhân ra ngoài để chặn thủ công. */
    fun show(id: Int) {
        val url = urls[id] ?: return
        remove(id)
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    private fun placeInContainer(view: WebView) {
        (view.parent as? ViewGroup)?.removeView(view)
        // Dưới giao diện như cửa sổ quét: vẫn được coi là đang hiển thị nên Facebook vẽ menu và hộp thoại.
        container?.addView(view, 0, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private inner class BlockClient(private val id: Int) : AppWebViewClient(context) {
        // Chỉ ở trong Facebook.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            !FACEBOOK_URL.matches(request.url.toString())

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            remove(id)
            return true
        }
    }

    companion object {
        private const val FIRST_ID = 1000
        private const val MAX_LIFETIME_MS = 90_000L
        private val FACEBOOK_ORIGINS = setOf("https://www.facebook.com", "https://web.facebook.com", "https://m.facebook.com")
        private val FACEBOOK_URL = Regex("^https://(?:www|web|m)\\.facebook\\.com/.*")

        fun isBlockUrl(url: String): Boolean = FACEBOOK_URL.matches(url) && url.endsWith("#dedup-block")
    }
}
