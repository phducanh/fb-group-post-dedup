package vn.daugia.tracker

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class StorageChannelTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun setup(): Pair<BridgeRouter, StorageStore> {
        val store = StorageStore(File(folder.root, "data.json"), { _, _ -> {} })
        val router = BridgeRouter().apply { registerStorage(store) }
        return router to store
    }

    private fun call(router: BridgeRouter, source: Source, args: String): JSONObject {
        var reply: JSONObject? = null
        router.dispatch(source, JSONObject("""{"id":1,"channel":"chrome:storage","args":$args}""")) { reply = it }
        return requireNotNull(reply)
    }

    @Test
    fun `ui can set get and remove any key`() {
        val (router, store) = setup()
        assertTrue(call(router, Source.UI, """["sync","set",{"geminiApiKey":"k"}]""").getBoolean("ok"))
        assertEquals("k", store.get("sync", "geminiApiKey").getString("geminiApiKey"))
        assertEquals("k", call(router, Source.UI, """["sync","get",null]""").getJSONObject("result").getString("geminiApiKey"))
        call(router, Source.UI, """["sync","remove","geminiApiKey"]""")
        assertEquals(0, store.get("sync", null).length())
    }

    @Test
    fun `scanner cannot read the gemini key or read everything`() {
        val (router, store) = setup()
        store.set("sync", JSONObject("""{"geminiApiKey":"secret","auctionMaxAgeDays":5}"""))
        assertFalse(call(router, Source.SCANNER, """["sync","get","geminiApiKey"]""").getBoolean("ok"))
        assertFalse(call(router, Source.SCANNER, """["sync","get",null]""").getBoolean("ok"))
        assertFalse(call(router, Source.SCANNER, """["sync","get",["auctionMaxAgeDays","geminiApiKey"]]""").getBoolean("ok"))
        val allowed = call(router, Source.SCANNER, """["sync","get",["auctionMaxAgeDays"]]""")
        assertEquals(5, allowed.getJSONObject("result").getInt("auctionMaxAgeDays"))
    }

    @Test
    fun `scanner can only write whitelisted keys`() {
        val (router, store) = setup()
        assertTrue(call(router, Source.SCANNER, """["local","set",{"auctions":[]}]""").getBoolean("ok"))
        assertFalse(call(router, Source.SCANNER, """["local","set",{"auctions":[],"auctionWatch":{}}]""").getBoolean("ok"))
        assertFalse(store.get("local", null).has("auctionWatch"))
        assertFalse(call(router, Source.SCANNER, """["local","remove","auctionFinished"]""").getBoolean("ok"))
    }

    @Test
    fun `session area is rejected for ui and scanner but open to engine`() {
        val (router, _) = setup()
        assertFalse(call(router, Source.UI, """["session","get",null]""").getBoolean("ok"))
        assertFalse(call(router, Source.SCANNER, """["session","get","x"]""").getBoolean("ok"))
        assertTrue(call(router, Source.ENGINE, """["session","set",{"blockTabs":{}}]""").getBoolean("ok"))
    }

    @Test
    fun `unknown operation is rejected`() {
        val (router, _) = setup()
        assertFalse(call(router, Source.UI, """["local","clear"]""").getBoolean("ok"))
    }
}
