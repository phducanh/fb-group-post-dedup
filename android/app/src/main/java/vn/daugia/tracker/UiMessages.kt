package vn.daugia.tracker

import org.json.JSONObject

/** `sender.tab.id` của giao diện khi nó gửi tin cho background.js; background.js dùng id này để báo lại (vd. kết quả chặn). */
const val UI_SENDER_ID = 1

/** Lệnh của background.js gửi tới giao diện (chrome.tabs.sendMessage tới UI_SENDER_ID), chờ trang trả lời qua `chrome:reply`. */
class UiMessages(private val core: AppCore) {
    private val replies = PendingReplies(core.scheduler, REPLY_TIMEOUT_MS)

    fun send(message: JSONObject, call: Call) {
        if (core.ports.portsOf(Source.UI).isEmpty()) return call.reject("Giao diện đang đóng")
        val requestId = replies.open(call)
        core.ports.emit("chrome:message", listOf(requestId, message), listOf(Source.UI))
    }

    fun completeReply(requestId: String, response: Any?) {
        if (response is JSONObject && response.optBoolean("__noReceiver")) replies.fail(requestId, "Giao diện chưa sẵn sàng nhận lệnh")
        else replies.complete(requestId, response)
    }

    private companion object {
        const val REPLY_TIMEOUT_MS = 5_000L
    }
}
