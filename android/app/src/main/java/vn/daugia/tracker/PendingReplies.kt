package vn.daugia.tracker

import org.json.JSONObject

/**
 * Các lời gọi đang chờ trang trả lời (như pendingReplies của host-electron.js): native gửi sự kiện kèm
 * requestId, trang trả lời qua `chrome:reply` / `engine:reply`. Quá hạn thì báo lỗi để bên gọi không treo.
 */
class PendingReplies(private val scheduler: Scheduler, private val timeoutMs: Long) {
    private class Entry(val call: Call, val cancelTimer: () -> Unit)

    private val pending = mutableMapOf<String, Entry>()
    private var counter = 0

    fun open(call: Call): String {
        val id = "r${++counter}"
        val cancelTimer = scheduler.post(timeoutMs) { pending.remove(id)?.call?.reject("Hết giờ chờ phản hồi từ trang") }
        pending[id] = Entry(call, cancelTimer)
        return id
    }

    fun complete(id: String, value: Any?) {
        val entry = pending.remove(id) ?: return
        entry.cancelTimer()
        entry.call.resolve(if (value == JSONObject.NULL) null else value)
    }

    fun fail(id: String, message: String) {
        val entry = pending.remove(id) ?: return
        entry.cancelTimer()
        entry.call.reject(message)
    }
}
