package vn.daugia.tracker

import android.content.Context

/** Dựng đoạn JS chạy ở đầu trang: nạp các module CommonJS dùng chung với app macOS rồi chạy phần khởi tạo. */
object PageScripts {
    private const val WEB_DIR = "web/android"

    private fun asset(context: Context, name: String): String =
        context.assets.open("$WEB_DIR/$name").bufferedReader(Charsets.UTF_8).use { it.readText() }

    private fun module(variable: String, source: String) =
        "var $variable={exports:{}};(function(module,exports){$source\n})($variable,$variable.exports);"

    /** Trang giao diện: `chrome` (renderer-chrome.js) và `desktopApp` (ui-bootstrap.js). */
    fun ui(context: Context): String = buildString {
        append("(function(){")
        append(module("bridge", asset(context, "chrome-bridge.js")))
        append(module("renderer", asset(context, "renderer-chrome.js")))
        append("var ipc=bridge.exports.createIpc(window.nativeBridge);")
        append("var createRendererChrome=renderer.exports.createRendererChrome;")
        append(asset(context, "ui-bootstrap.js"))
        append("})();")
    }

    private val contentScripts = listOf("core.js", "auction-core.js", "auction-records.js", "auction-wait.js", "auction-sale.js", "auction-guard.js", "auction.js")
    private val blockScripts = listOf("core.js", "profile-block.js")

    /**
     * Trang Facebook: `chrome` (cầu nối hẹp, chỉ cục bộ trong hàm) rồi bộ đọc bài đấu giá y như content script
     * của extension. Chỉ chạy ở khung chính, sau khi body đã có.
     */
    fun scanner(context: Context): String = facebookPage(context, contentScripts)

    /** Cửa sổ chặn qua trang cá nhân: chỉ core.js + profile-block.js (như mode 'block' của preload-facebook.js). */
    fun blocker(context: Context): String = facebookPage(context, blockScripts)

    private fun facebookPage(context: Context, scripts: List<String>): String = buildString {
        append("(function(){if(window.top!==window)return;")
        append(module("bridge", asset(context, "chrome-bridge.js")))
        append(module("renderer", asset(context, "renderer-chrome.js")))
        append("var ipc=bridge.exports.createIpc(window.nativeBridge);")
        append("var chrome=renderer.exports.createRendererChrome(ipc);")
        append("function run(){")
        scripts.forEach { append(context.assets.open("web/ext/$it").bufferedReader(Charsets.UTF_8).use { reader -> reader.readText() }).append("\n;") }
        append("}")
        append("if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',run,{once:true});else run();")
        append("})();")
    }
}
