package vn.daugia.tracker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent

/** Thông báo Android: nhắc giờ/báo giá (có thể bấm để mở bài) và thông báo cố định của dịch vụ nền. */
class Notifier(private val context: Context) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    init {
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ALERTS, "Nhắc giờ và báo giá", NotificationManager.IMPORTANCE_HIGH),
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_SERVICE, "Đang theo dõi nền", NotificationManager.IMPORTANCE_LOW),
        )
    }

    fun show(id: String, title: String, message: String) {
        val notification = Notification.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(message)
            .setStyle(Notification.BigTextStyle().bigText(message))
            .setAutoCancel(true)
            .setContentIntent(openAppIntent(id))
            .build()
        manager.notify(notificationId(id), notification)
    }

    fun clear(id: String) = manager.cancel(notificationId(id))

    fun serviceNotification(): Notification =
        Notification.Builder(context, CHANNEL_SERVICE)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Đang theo dõi đấu giá")
            .setContentText("Nhắc giờ và báo giá khi app chạy nền")
            .setOngoing(true)
            .setContentIntent(openAppIntent(null))
            .build()

    fun areEnabled(): Boolean = manager.areNotificationsEnabled()

    private fun openAppIntent(notificationKey: String?): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (notificationKey != null) intent.putExtra(EXTRA_NOTIFICATION_ID, notificationKey)
        return PendingIntent.getActivity(
            context,
            notificationKey?.let(::notificationId) ?: 0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    companion object {
        const val CHANNEL_ALERTS = "alerts"
        const val CHANNEL_SERVICE = "service"
        const val EXTRA_NOTIFICATION_ID = "notificationId"
        const val SERVICE_NOTIFICATION_ID = 1

        // id của background.js là chuỗi (chứa link bài); Android cần số, tránh trùng id của dịch vụ.
        fun notificationId(id: String): Int = (id.hashCode() and 0x3fffffff) + 1000
    }
}
