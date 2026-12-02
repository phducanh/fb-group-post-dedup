package vn.daugia.tracker

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeRouterTest {
    private fun dispatch(router: BridgeRouter, source: Source, json: String): List<JSONObject> {
        val replies = mutableListOf<JSONObject>()
        router.dispatch(source, JSONObject(json)) { replies += it }
        return replies
    }

    @Test
    fun `resolves with the handler result`() {
        val router = BridgeRouter()
        router.on("echo", Source.UI) { args, call -> call.resolve(args.getString(0)) }
        val reply = dispatch(router, Source.UI, """{"id":1,"channel":"echo","args":["hi"]}""").single()
        assertTrue(reply.getBoolean("ok"))
        assertEquals("hi", reply.getString("result"))
        assertEquals(1, reply.getInt("id"))
    }

    @Test
    fun `handler can answer later`() {
        val router = BridgeRouter()
        var saved: Call? = null
        router.on("later", Source.UI) { _, call -> saved = call }
        val replies = mutableListOf<JSONObject>()
        router.dispatch(Source.UI, JSONObject("""{"id":7,"channel":"later"}""")) { replies += it }
        assertTrue(replies.isEmpty())
        saved?.resolve(JSONObject().put("done", true))
        assertTrue(replies.single().getJSONObject("result").getBoolean("done"))
    }

    @Test
    fun `unknown channel is rejected`() {
        val reply = dispatch(BridgeRouter(), Source.UI, """{"id":1,"channel":"nope"}""").single()
        assertFalse(reply.getBoolean("ok"))
    }

    @Test
    fun `source outside the allowed set is rejected without running the handler`() {
        val router = BridgeRouter()
        var ran = false
        router.on("alarms", Source.ENGINE) { _, call -> ran = true; call.resolve() }
        val reply = dispatch(router, Source.SCANNER, """{"id":1,"channel":"alarms"}""").single()
        assertFalse(reply.getBoolean("ok"))
        assertFalse(ran)
    }

    @Test
    fun `handler exception becomes a rejection`() {
        val router = BridgeRouter()
        router.on("boom", Source.UI) { _, _ -> error("hỏng rồi") }
        val reply = dispatch(router, Source.UI, """{"id":1,"channel":"boom"}""").single()
        assertFalse(reply.getBoolean("ok"))
        assertEquals("hỏng rồi", reply.getString("error"))
    }

    @Test
    fun `request without id gets no reply`() {
        val router = BridgeRouter()
        router.on("send", Source.UI) { _, call -> call.resolve("x") }
        assertTrue(dispatch(router, Source.UI, """{"channel":"send","args":[]}""").isEmpty())
        assertTrue(dispatch(router, Source.UI, """{"channel":"missing"}""").isEmpty())
    }

    @Test
    fun `null result is sent as json null`() {
        val router = BridgeRouter()
        router.on("void", Source.UI) { _, call -> call.resolve() }
        val reply = dispatch(router, Source.UI, """{"id":2,"channel":"void"}""").single()
        assertTrue(reply.isNull("result"))
        assertNull(reply.opt("error"))
    }

    @Test
    fun `scanner can only touch whitelisted storage keys`() {
        assertTrue(StoragePolicy.canRead(Source.SCANNER, "local", "auctions"))
        assertTrue(StoragePolicy.canRead(Source.SCANNER, "sync", "auctionGroups"))
        assertFalse(StoragePolicy.canRead(Source.SCANNER, "sync", "geminiApiKey"))
        assertFalse(StoragePolicy.canRead(Source.SCANNER, "local", "desktopSession"))
        assertTrue(StoragePolicy.canWrite(Source.SCANNER, "local", "auctionSamples"))
        assertFalse(StoragePolicy.canWrite(Source.SCANNER, "local", "auctionFinished"))
        assertFalse(StoragePolicy.canWrite(Source.SCANNER, "sync", "auctionGroups"))
        assertTrue(StoragePolicy.canWrite(Source.UI, "sync", "anything"))
    }

    @Test
    fun `session area is engine only`() {
        assertTrue(StoragePolicy.canUseArea(Source.ENGINE, "session"))
        assertFalse(StoragePolicy.canUseArea(Source.UI, "session"))
        assertFalse(StoragePolicy.canUseArea(Source.SCANNER, "session"))
        assertTrue(StoragePolicy.canUseArea(Source.SCANNER, "local"))
    }

    @Test
    fun `scanner only sees readable keys in storage changes`() {
        val changes = JSONObject("""{"auctions":{"newValue":[]},"geminiApiKey":{"newValue":"secret"}}""")
        val visible = StoragePolicy.visibleChanges(Source.SCANNER, "local", changes)
        assertTrue(visible?.has("auctions") == true)
        assertFalse(visible?.has("geminiApiKey") == true)
        assertNull(StoragePolicy.visibleChanges(Source.SCANNER, "sync", JSONObject("""{"geminiApiKey":{}}""")))
        assertEquals(changes, StoragePolicy.visibleChanges(Source.UI, "sync", changes))
        assertEquals(0, JSONArray().length())
    }
}
