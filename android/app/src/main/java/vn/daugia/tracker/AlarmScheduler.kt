package vn.daugia.tracker

data class AlarmInfo(val name: String, val scheduledTime: Long, val periodInMinutes: Double?)

/**
 * Thay chrome.alarms (port của desktop/lib/alarms.js): hẹn một lần (delayInMinutes) hoặc lặp (periodInMinutes).
 * `onNextWake` báo thời điểm sớm nhất còn lại để lớp ngoài đặt AlarmManager đánh thức máy; khi đó gọi
 * [checkDue] để chạy các báo thức đã tới hạn mà timer thường chưa kịp chạy (máy ngủ).
 */
class AlarmScheduler(
    private val now: () -> Long,
    private val scheduler: Scheduler,
    private val onFire: (AlarmInfo) -> Unit,
    private val onNextWake: (Long?) -> Unit = {},
) {
    private class Entry(val cancel: () -> Unit, val scheduledTime: Long, val periodInMinutes: Double?)

    private val alarms = linkedMapOf<String, Entry>()

    fun create(name: String, delayInMinutes: Double?, periodInMinutes: Double?) {
        val period = periodInMinutes?.takeIf { it > 0 }
        val delayMinutes = delayInMinutes ?: period ?: 0.0
        arm(name, (delayMinutes * MINUTE_MS).toLong(), period)
        publishNextWake()
    }

    fun get(name: String): AlarmInfo? = alarms[name]?.let { AlarmInfo(name, it.scheduledTime, it.periodInMinutes) }

    fun clear(name: String): Boolean {
        val entry = alarms.remove(name) ?: return false
        entry.cancel()
        publishNextWake()
        return true
    }

    /** Chạy mọi báo thức đã tới hạn. */
    fun checkDue() {
        alarms.filterValues { it.scheduledTime <= now() }.keys.toList().forEach(::fire)
    }

    private fun arm(name: String, delayMs: Long, periodInMinutes: Double?) {
        alarms[name]?.cancel?.invoke()
        val cancel = scheduler.post(delayMs) { fire(name) }
        alarms[name] = Entry(cancel, now() + delayMs, periodInMinutes)
    }

    private fun fire(name: String) {
        val entry = alarms[name] ?: return
        val info = AlarmInfo(name, entry.scheduledTime, entry.periodInMinutes)
        entry.cancel()
        if (entry.periodInMinutes != null) arm(name, (entry.periodInMinutes * MINUTE_MS).toLong(), entry.periodInMinutes) else alarms.remove(name)
        publishNextWake()
        onFire(info)
    }

    private fun publishNextWake() = onNextWake(alarms.values.minOfOrNull { it.scheduledTime })

    private companion object {
        const val MINUTE_MS = 60_000L
    }
}
