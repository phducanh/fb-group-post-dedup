package vn.daugia.tracker

import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private const val MAX_MENU_ITEMS = 16
private const val KEEP_SAFETY_BACKUPS = 3

/** Kênh dành riêng cho giao diện: menu chọn, lưu file, bản sao trước khi khôi phục, và các tính năng chưa có trên Android. */
fun BridgeRouter.registerUi(core: AppCore) {
    on("app:context-menu", Source.UI) { args, call ->
        val items = args.getJSONArray(0)
        require(items.length() <= MAX_MENU_ITEMS) { "Menu không hợp lệ" }
        val entries = (0 until items.length()).map { items.getJSONObject(it) }
            .filter { !it.optBoolean("separator") && it.optBoolean("enabled", true) }
            .map { MenuEntry(it.getString("id"), it.getString("label")) }
        val ui = core.activityUi
        if (ui == null) call.resolve() else ui.showMenu(entries) { id -> call.resolve(id) }
    }

    on("app:save-file", Source.UI) { args, call ->
        val ui = core.activityUi ?: throw IllegalStateException("App đang ở nền, mở app rồi thử lại")
        ui.saveFile(args.getString(0), args.getString(1)) { saved -> call.resolve(saved) }
    }

    // Giữ lại bản dữ liệu hiện tại trước khi khôi phục từ file (cùng ý với backups.writeSafety của app macOS).
    on("app:backup-before-restore", Source.UI) { _, call ->
        core.storage.flush()
        val source = File(core.context.filesDir, AppCore.DATA_FILE_NAME)
        val dir = File(core.context.filesDir, "backups").apply { mkdirs() }
        if (source.exists()) {
            val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
            source.copyTo(File(dir, "dau-gia-truoc-khoi-phuc-$stamp.json"), overwrite = true)
            dir.listFiles().orEmpty().sortedByDescending { it.name }.drop(KEEP_SAFETY_BACKUPS).forEach { it.delete() }
        }
        call.resolve()
    }

    on("app:post-comment", Source.UI) { _, call ->
        call.resolve(org.json.JSONObject().put("ok", false).put("reason", "unsupported").put("message", "Gửi bình luận tự động chưa có trên Android"))
    }
    on("app:open-backups", Source.UI) { _, call -> call.reject("Chưa hỗ trợ trên Android") }
}
