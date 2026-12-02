package vn.daugia.tracker

import org.json.JSONObject

/** Nơi gọi một lệnh từ trang: giao diện, engine (background.js) hay trang Facebook đang quét. */
enum class Source { UI, ENGINE, SCANNER }

/**
 * Quyền truy cập kho dữ liệu theo nguồn. Content script chạy chung "world" với JS của Facebook nên
 * trang quét chỉ được đụng vào đúng những khoá auction.js cần, không bao giờ thấy khoá Gemini hay dữ liệu khác.
 */
object StoragePolicy {
    private val scannerRead = mapOf(
        "local" to setOf("auctions", "auctionSamples", "auctionFinished"),
        "sync" to setOf("auctionGroups", "auctionMaxAgeDays", "auctionSkipLocked"),
    )
    private val scannerWrite = mapOf("local" to setOf("auctions", "auctionSamples"))

    fun canRead(source: Source, area: String, key: String): Boolean =
        source != Source.SCANNER || scannerRead[area]?.contains(key) == true

    fun canWrite(source: Source, area: String, key: String): Boolean =
        source != Source.SCANNER || scannerWrite[area]?.contains(key) == true

    /** Vùng session chỉ engine dùng. */
    fun canUseArea(source: Source, area: String): Boolean = area != StorageStore.SESSION || source == Source.ENGINE

    /** Bản sao của `changes` chỉ gồm khoá mà nguồn được đọc; null nếu không còn khoá nào. */
    fun visibleChanges(source: Source, area: String, changes: JSONObject): JSONObject? {
        if (source != Source.SCANNER) return changes
        val visible = JSONObject()
        changes.keys().asSequence().filter { canRead(source, area, it) }.forEach { visible.put(it, changes.get(it)) }
        return if (visible.length() > 0) visible else null
    }
}
