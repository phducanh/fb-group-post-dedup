package vn.daugia.tracker

import org.json.JSONObject

/**
 * Ghi nhận phiên Facebook có vấn đề để giao diện hiện cảnh báo, dừng quét và báo người dùng
 * (không quá 1 lần mỗi 6 giờ) — port của handleSessionProblem / handleSessionOk trong desktop/main.js.
 */
class SessionTracker(private val core: AppCore, private val now: () -> Long = System::currentTimeMillis) {
    fun onProblem(problem: SessionProblem) {
        val previous = read()
        val shouldNotify = previous == null || previous.optString("status") != problem.key ||
            now() - previous.optLong("notifiedAt", 0L) > NOTIFY_GAP_MS
        val notifiedAt = if (shouldNotify) now() else previous?.optLong("notifiedAt") ?: 0L
        core.storage.set("local", JSONObject().put(KEY, JSONObject().put("status", problem.key).put("at", now()).put("notifiedAt", notifiedAt)))
        core.engine.dispatchInternal(JSONObject().put("type", "stopAuctionSweep"))
        if (shouldNotify) core.notifier.show("session", problem.title, problem.body)
    }

    fun onOk() {
        if (read() != null) core.storage.remove("local", KEY)
    }

    private fun read(): JSONObject? = core.storage.get("local", KEY).optJSONObject(KEY)

    private companion object {
        const val KEY = "desktopSession"
        const val NOTIFY_GAP_MS = 6 * 60 * 60 * 1000L
    }
}
