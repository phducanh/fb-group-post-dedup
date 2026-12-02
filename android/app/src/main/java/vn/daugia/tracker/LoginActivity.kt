package vn.daugia.tracker

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

private const val LOGIN_URL = "https://www.facebook.com/login"
private val FACEBOOK_URL = Regex("^https://(?:www|web|m)\\.facebook\\.com/.*")

/** Màn hình đăng nhập Facebook: cùng kho cookie với cửa sổ quét nên đăng nhập một lần là đủ. */
class LoginActivity : Activity() {
    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.userAgentString = WebViewUserAgent.desktop()
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            webViewClient = object : WebViewClient() {
                // Link ra ngoài Facebook không mở trong màn hình đăng nhập.
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !FACEBOOK_URL.matches(request.url.toString())
            }
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(32, 8, 16, 8)
            setBackgroundColor(Color.WHITE)
            addView(TextView(context).apply { text = "Đăng nhập Facebook"; textSize = 17f; setTextColor(Color.BLACK) }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(Button(context).apply { text = "Xong"; setOnClickListener { finish() } })
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
            addView(bar)
            addView(webView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        }
        setContentView(root)
        applySystemBarInsets(root)
        webView.loadUrl(LOGIN_URL)
    }

    override fun onStop() {
        // Ghi cookie ra đĩa rồi báo giao diện kiểm tra lại trạng thái đăng nhập.
        CookieManager.getInstance().flush()
        (application as DauGiaApp).core.ports.emit("app:state-changed", emptyList(), listOf(Source.UI))
        super.onStop()
    }
}
