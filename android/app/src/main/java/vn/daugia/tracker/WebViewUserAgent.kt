package vn.daugia.tracker

import android.webkit.WebView

/**
 * UA của Chrome trên máy tính. auction.js đọc DOM bản desktop của Facebook; UA của WebView di động có chữ "wv"
 * và "Mobile" nên Facebook sẽ trả bản m.facebook.com với DOM khác hẳn.
 */
object WebViewUserAgent {
    private const val FALLBACK_MAJOR = "130"

    fun desktop(): String {
        val major = WebView.getCurrentWebViewPackage()?.versionName?.substringBefore('.')?.takeIf { it.all(Char::isDigit) } ?: FALLBACK_MAJOR
        return "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$major.0.0.0 Safari/537.36"
    }
}
