package vn.daugia.tracker

import android.app.Application
import android.content.pm.ApplicationInfo
import android.webkit.WebView

class DauGiaApp : Application() {
    val core: AppCore by lazy { AppCore(this) }

    override fun onCreate() {
        super.onCreate()
        // Bản debug cho phép soi WebView bằng chrome://inspect.
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
    }
}
