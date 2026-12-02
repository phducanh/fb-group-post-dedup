package vn.daugia.tracker

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader

const val APP_ORIGIN = "https://appassets.androidplatform.net"

/** Phục vụ file trong assets/ của app ở https://appassets.androidplatform.net/assets/… (origin https thật cho fetch, storage). */
open class AppWebViewClient(context: Context) : WebViewClient() {
    private val loader = WebViewAssetLoader.Builder()
        .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
        .build()

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
        loader.shouldInterceptRequest(request.url)
}
