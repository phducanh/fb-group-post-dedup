package vn.daugia.tracker

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.CookieManager
import java.io.File
import org.json.JSONObject

private val FACEBOOK_URL = Regex("^https://(?:www|web|m)\\.facebook\\.com/.*")

/** Trang món / người bán của các chợ Săn robo được mở ra ngoài (cùng danh sách với desktop/lib/external-links.js). */
private val SHOP_URLS = listOf(
    Regex("^https://(?:page\\.)?auctions\\.yahoo\\.co\\.jp/(?:jp/auction|seller)/.*"),
    Regex("^https://jp\\.mercari\\.com/(?:item|shops/product|user/profile)/.*"),
    Regex("^https://buyee\\.jp/mercari/item/.*"),
    Regex("^https://netmall\\.hardoff\\.co\\.jp/product/.*"),
    Regex("^https://www\\.suruga-ya\\.jp/product/detail/.*"),
    Regex("^https://www\\.daangn\\.com/kr/buy-sell/.*"),
    Regex("^https://www\\.ruten\\.com\\.tw/item/show\\?.*"),
    Regex("^https://www\\.carousell\\.com\\.hk/p/.*"),
)

fun isOpenableUrl(url: String): Boolean = FACEBOOK_URL.matches(url) || SHOP_URLS.any { it.matches(url) }

/** Các kênh `app:*` và `chrome:openUrl` của giao diện (tương đương ipcMain.handle trong desktop/main.js). */
fun BridgeRouter.registerApp(core: AppCore) {
    val context = core.context
    on("bridge:hello", Source.UI, Source.ENGINE, Source.SCANNER, Source.BLOCKER) { _, call -> call.resolve() }

    on("chrome:openUrl", Source.UI, Source.ENGINE) { args, call ->
        val url = args.getString(0)
        when {
            url.startsWith("app://") -> openApp(core)
            isOpenableUrl(url) -> context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            else -> throw IllegalArgumentException("Bỏ qua link không hợp lệ")
        }
        call.resolve()
    }

    on("app:get-state", Source.UI) { _, call ->
        call.resolve(
            JSONObject()
                .put("platform", "android")
                .put("loggedIn", isFacebookLoggedIn())
                .put("accent", "")
                .put("lastBackupAt", core.backups.latestAt() ?: JSONObject.NULL)
                .put("backupDir", "")
                .put("openAtLogin", false)
                .put("showSweepWindow", core.prefs.showSweepWindow())
                .put("runInBackground", core.prefs.runInBackground())
                .put("notificationsEnabled", core.notifier.areEnabled())
                .put("exactAlarmsAllowed", core.wake.canScheduleExact())
                // Tính năng của app macOS chưa có trên Android: giao diện ẩn các nút tương ứng.
                .put(
                    "capabilities",
                    JSONObject()
                        .put("comment", false)
                        .put("sweepWindow", false)
                        .put("openAtLogin", false)
                        .put("backupFolder", false)
                        .put("systemSettingsMac", false)
                        // Săn robo không có cửa sổ trình duyệt thật cho Mercari / Surugaya.
                        .put("browserShops", false),
                )
                .put("dataFile", File(context.filesDir, AppCore.DATA_FILE_NAME).path),
        )
    }

    on("app:set-pref", Source.UI) { args, call ->
        core.prefs.set(args.getString(0), args.getBoolean(1))
        if (args.getString(0) == PrefsStore.RUN_IN_BACKGROUND) {
            if (args.getBoolean(1)) EngineService.start(context) else EngineService.stop(context)
        }
        core.ports.emit("app:state-changed", emptyList(), listOf(Source.UI))
        call.resolve()
    }

    on("app:test-notification", Source.UI) { _, call ->
        core.notifier.show("test", "Thông báo thử", "Nếu bạn thấy thông báo này thì Android đã cho phép app gửi thông báo.")
        call.resolve()
    }

    on("app:open-alarm-settings", Source.UI) { _, call ->
        // Chỉ có từ Android 12; máy cũ hơn mặc định đã được phép.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
        }
        call.resolve()
    }

    on("app:open-notification-settings", Source.UI) { _, call ->
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        call.resolve()
    }
}

/** Đã đăng nhập Facebook khi trong kho cookie của WebView có c_user (cùng cách kiểm tra của app macOS). */
fun isFacebookLoggedIn(): Boolean =
    CookieManager.getInstance().getCookie("https://www.facebook.com")?.contains("c_user=") == true

fun openApp(core: AppCore) {
    val intent = Intent(core.context, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    core.context.startActivity(intent)
}
