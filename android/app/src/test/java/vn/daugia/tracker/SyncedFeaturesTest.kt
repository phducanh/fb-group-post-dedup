package vn.daugia.tracker

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Các tính năng đồng bộ từ app macOS: sao lưu tự động, trang chặn, tải trang Săn robo. */
class SyncedFeaturesTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val day = Backups.DAY_MS
    // 2026-12-05 12:00 UTC: giữa ngày nên tên file không đổi theo múi giờ của máy chạy test (±11 giờ).
    private val noon = 1_796_472_000_000L

    @Test
    fun `daily backup is due with no backups and after 24 hours`() {
        assertTrue(Backups.planDaily(noon, emptyList()).shouldWrite)
        val recent = listOf(Backups.Entry("dau-gia-2026-12-05.json", noon - 60_000))
        assertFalse(Backups.planDaily(noon, recent).shouldWrite)
        val old = listOf(Backups.Entry("dau-gia-2026-12-04.json", noon - day))
        assertTrue(Backups.planDaily(noon, old).shouldWrite)
        // Bản "trước khi khôi phục" không tính là bản hằng ngày.
        assertTrue(Backups.planDaily(noon, listOf(Backups.Entry("dau-gia-truoc-khoi-phuc-20261205-110000.json", noon))).shouldWrite)
    }

    @Test
    fun `daily backup keeps the seven newest`() {
        val files = (1..7).map { Backups.Entry("dau-gia-2026-11-%02d.json".format(it), noon - (10 - it) * day) }
        val plan = Backups.planDaily(noon, files)
        assertTrue(plan.shouldWrite)
        assertEquals(listOf("dau-gia-2026-11-01.json"), plan.remove)
    }

    @Test
    fun `writeDaily writes the engine text and lists it as latest`() {
        val dir = File(folder.root, "backups")
        val backups = Backups(dir, File(folder.root, "data.json")) { noon }
        val name = backups.writeDaily("""{"version":1}""")
        assertEquals("""{"version":1}""", File(dir, name).readText())
        assertTrue(Backups.DAILY.matches(name))
        assertFalse(backups.isDailyDue())
        assertTrue(backups.latestAt() != null)
    }

    @Test
    fun `writeSafety copies data json and keeps three`() {
        val data = File(folder.root, "data.json").apply { writeText("{}") }
        val dir = File(folder.root, "backups")
        var now = noon
        val backups = Backups(dir, data) { now }
        repeat(5) {
            backups.writeSafety()
            now += 1_000
        }
        assertEquals(3, backups.list().count { Backups.SAFETY.matches(it.name) })
    }

    @Test
    fun `block page cannot touch storage or hear storage changes`() {
        assertFalse(StoragePolicy.canRead(Source.BLOCKER, "local", "auctions"))
        assertFalse(StoragePolicy.canWrite(Source.BLOCKER, "local", "auctions"))
        assertFalse(StoragePolicy.canUseArea(Source.BLOCKER, "local"))
        assertNull(StoragePolicy.visibleChanges(Source.BLOCKER, "local", JSONObject("""{"auctions":{"newValue":[]}}""")))
    }

    @Test
    fun `block window only opens Facebook profiles marked for blocking`() {
        assertTrue(BlockHost.isBlockUrl("https://www.facebook.com/profile.php?id=1#dedup-block"))
        assertFalse(BlockHost.isBlockUrl("https://www.facebook.com/profile.php?id=1"))
        assertFalse(BlockHost.isBlockUrl("https://evil.example/#dedup-block"))
    }

    @Test
    fun `shop fetcher only reads the marketplaces the scanner uses`() {
        assertTrue(ShopFetcher.isAllowed("https://auctions.yahoo.co.jp/search/search?p=x"))
        assertTrue(ShopFetcher.isAllowed("https://rtapi.ruten.com.tw/api/prod/v2/index.php/prod?id=1"))
        assertFalse(ShopFetcher.isAllowed("http://auctions.yahoo.co.jp/search/search"))
        assertFalse(ShopFetcher.isAllowed("https://auctions.yahoo.co.jp.evil.example/"))
        assertFalse(ShopFetcher.isAllowed("https://www.facebook.com/"))
        assertFalse(ShopFetcher.isAllowed("not a url"))
    }

    @Test
    fun `shop fetcher decodes the declared charset`() {
        assertEquals(Charsets.UTF_8, ShopFetcher.charsetOf(null))
        assertEquals(Charsets.UTF_8, ShopFetcher.charsetOf("text/html"))
        assertEquals(charset("EUC-JP"), ShopFetcher.charsetOf("text/html; charset=EUC-JP"))
        assertEquals(Charsets.UTF_8, ShopFetcher.charsetOf("text/html; charset=bogus-x"))
    }

    @Test
    fun `marketplace item links open outside the app`() {
        assertTrue(isOpenableUrl("https://page.auctions.yahoo.co.jp/jp/auction/x1"))
        assertTrue(isOpenableUrl("https://www.facebook.com/groups/1"))
        assertFalse(isOpenableUrl("https://example.com/"))
    }
}
