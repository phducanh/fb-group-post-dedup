package vn.daugia.tracker

import android.content.Context
import java.io.File
import org.json.JSONObject

/**
 * Lõi dùng chung của app: kho dữ liệu, bộ định tuyến lệnh, danh sách trang đang kết nối, engine và báo thức.
 * Sống theo tiến trình (Application) nên engine/dịch vụ nền và giao diện thấy cùng một dữ liệu.
 */
class AppCore(val context: Context) {
    val ports = PortRegistry()
    val router = BridgeRouter()
    val scheduler: Scheduler = HandlerScheduler()
    val storage = StorageStore(File(context.filesDir, DATA_FILE_NAME), scheduler, ::broadcastStorageChange)
    val prefs = PrefsStore(storage)
    val notifier = Notifier(context)
    val engine = EngineHost(context, this)
    val scanner = ScannerHost(this)
    val blocker = BlockHost(this)
    val uiMessages = UiMessages(this)
    val backups = Backups(File(context.filesDir, "backups"), File(context.filesDir, DATA_FILE_NAME))
    val shopFetcher = ShopFetcher(WebViewUserAgent.desktop())
    val session = SessionTracker(this)
    val wake = AlarmWake(context)

    /** Giao diện đang hiện trước mặt người dùng (cửa sổ quét chỉ vẽ được khi đó). */
    @Volatile
    var isForeground = false

    /** Activity đang hiện (null khi app ở nền). */
    var activityUi: ActivityUi? = null
    val alarms = AlarmScheduler(
        now = System::currentTimeMillis,
        scheduler = scheduler,
        onFire = { info -> engine.emit("engine:alarm", info.toJson()) },
        onNextWake = wake::schedule,
    )

    init {
        // Lần chạy đầu: tốc độ quét "Bình thường" (nghỉ ngẫu nhiên giữa các lần mở trang) để an toàn cho tài khoản Facebook.
        if (!storage.get("sync", "auctionPace").has("auctionPace")) storage.set("sync", JSONObject().put("auctionPace", "normal"))
        router.registerStorage(storage)
        router.registerApp(this)
        router.registerEngine(this)
        router.registerScanner(this)
        router.registerUi(this)
        router.registerServices(this)
    }

    private fun broadcastStorageChange(changes: JSONObject, area: String) {
        Source.entries.forEach { source ->
            if (!StoragePolicy.canUseArea(source, area)) return@forEach
            StoragePolicy.visibleChanges(source, area, changes)?.let { ports.emit("chrome:storage-changed", listOf(it, area), listOf(source)) }
        }
    }

    companion object {
        const val DATA_FILE_NAME = "data.json"
    }
}

fun AlarmInfo.toJson(): JSONObject = JSONObject()
    .put("name", name)
    .put("scheduledTime", scheduledTime)
    .also { json -> periodInMinutes?.let { json.put("periodInMinutes", it) } }
