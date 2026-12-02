package vn.daugia.tracker

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

/** Đánh thức máy đúng lúc báo thức sớm nhất (kể cả khi máy ngủ), rồi cho AlarmScheduler chạy các báo thức đã tới hạn. */
class AlarmWake(private val context: Context) {
    private val manager = context.getSystemService(AlarmManager::class.java)

    /** Có quyền "Báo thức & lời nhắc" (Android 12+ có thể tắt; từ Android 13 mặc định tắt) nên mới báo đúng giờ khi máy ngủ. */
    fun canScheduleExact(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms()

    fun schedule(timeMs: Long?) {
        val intent = PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, AlarmWakeReceiver::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        when {
            timeMs == null -> manager.cancel(intent)
            // Báo giờ chính xác cần người dùng cấp quyền "Báo thức & lời nhắc"; chưa có thì chấp nhận trễ trong Doze.
            !canScheduleExact() ->
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, timeMs, intent)
            else -> manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, timeMs, intent)
        }
    }
}

class AlarmWakeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        (context.applicationContext as DauGiaApp).core.alarms.checkDue()
    }
}
