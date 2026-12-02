package vn.daugia.tracker

import android.content.Context
import android.content.Intent
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream

/**
 * Chỉ có trong bản debug: chạy với `--ez mockFacebook true` thì cửa sổ quét nhận trang nhóm giả thay cho Facebook
 * (chặn mọi request tới facebook.com, giống mock-facebook.js của app macOS) để kiểm thử mà không chạm Facebook thật.
 */
object DebugHooks {
    fun onLaunch(core: AppCore, intent: Intent?) {
        if (intent?.getBooleanExtra("mockFacebook", false) != true) return
        CookieManager.getInstance().setCookie("https://www.facebook.com", "c_user=1; Domain=.facebook.com; Path=/")
        core.scanner.requestInterceptor = { request -> mockResponse(core.context, request) }
    }

    private fun mockResponse(context: Context, request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (url.host?.endsWith("facebook.com") != true) return null
        if (request.isForMainFrame && url.path.orEmpty().startsWith("/groups/")) {
            val page = context.assets.open("web/mock/group.html").readBytes()
            return WebResourceResponse("text/html", "utf-8", ByteArrayInputStream(page))
        }
        return WebResourceResponse("text/plain", "utf-8", 204, "No Content", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }
}
