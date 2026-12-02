package vn.daugia.tracker

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PendingRepliesTest {
    private val clock = FakeClock()
    private val replies = PendingReplies(clock, timeoutMs = 5_000)
    private val sent = mutableListOf<JSONObject>()

    private fun call() = Call(Source.UI, 1, 1) { sent += it }

    @Test
    fun `complete resolves the waiting call`() {
        val id = replies.open(call())
        replies.complete(id, JSONObject().put("ok", true))
        assertTrue(sent.single().getBoolean("ok"))
        assertTrue(sent.single().getJSONObject("result").getBoolean("ok"))
    }

    @Test
    fun `json null from the page becomes a null result`() {
        val id = replies.open(call())
        replies.complete(id, JSONObject.NULL)
        assertTrue(sent.single().isNull("result"))
    }

    @Test
    fun `no reply before the timeout rejects the call`() {
        replies.open(call())
        clock.advance(5_000)
        assertFalse(sent.single().getBoolean("ok"))
    }

    @Test
    fun `late reply after completion is ignored`() {
        val id = replies.open(call())
        replies.complete(id, "first")
        replies.complete(id, "second")
        clock.advance(10_000)
        assertEquals(1, sent.size)
    }

    @Test
    fun `fail rejects immediately and stops the timer`() {
        val id = replies.open(call())
        replies.fail(id, "Không còn cửa sổ")
        clock.advance(10_000)
        assertEquals("Không còn cửa sổ", sent.single().getString("error"))
        assertEquals(1, sent.size)
    }
}
