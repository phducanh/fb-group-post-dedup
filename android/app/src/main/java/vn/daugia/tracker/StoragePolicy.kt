package vn.daugia.tracker

import org.json.JSONObject

/** Nơi gọi một lệnh từ trang: giao diện, engine (background.js), trang Facebook đang quét, hay trang cá nhân đang chặn. */
enum class Source { UI, ENGINE, SCANNER, BLOCKER }

/**
 * Quyền truy cập kho dữ liệu theo nguồn. Content script chạy chung "world" với JS của Facebook nên
 * trang quét chỉ được đụng vào đúng những khoá auction.js cần, không bao giờ thấy khoá Gemini hay dữ liệu khác.
 * Trang chặn (profile-block.js) không cần kho dữ liệu nên không được đọc, ghi hay nghe thay đổi khoá nào.
 */
object StoragePolicy {
    private val scannerRead = mapOf(
        "local" to setOf("auctions", "auctionSamples", "auctionSkipped", "auctionFinished", "saleListings"),
        "sync" to setOf("auctionGroups", "auctionMaxAgeDays", "auctionSkipLocked"),
    )
    private val scannerWrite = mapOf("local" to setOf("auctions", "auctionSamples", "auctionSkipped", "saleListings"))

    fun canRead(source: Source, area: String, key: String): Boolean = when (source) {
        Source.BLOCKER -> false
        Source.SCANNER -> scannerRead[area]?.contains(key) == true
        else -> true
    }

    fun canWrite(source: Source, area: String, key: String): Boolean = when (source) {
        Source.BLOCKER -> false
        Source.SCANNER -> scannerWrite[area]?.contains(key) == true
        else -> true
    }

    /** Vùng session chỉ engine dùng; trang chặn không dùng vùng nào. */
    fun canUseArea(source: Source, area: String): Boolean =
        source != Source.BLOCKER && (area != StorageStore.SESSION || source == Source.ENGINE)

    /** Bản sao của `changes` chỉ gồm khoá mà nguồn được đọc; null nếu không còn khoá nào. */
    fun visibleChanges(source: Source, area: String, changes: JSONObject): JSONObject? {
        if (source == Source.BLOCKER) return null
        if (source != Source.SCANNER) return changes
        val visible = JSONObject()
        changes.keys().asSequence().filter { canRead(source, area, it) }.forEach { visible.put(it, changes.get(it)) }
        return if (visible.length() > 0) visible else null
    }
}
