package vn.daugia.tracker

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class StorageStoreTest {
    @get:Rule
    val folder = TemporaryFolder()

    private class ManualScheduler : Scheduler {
        val tasks = mutableListOf<() -> Unit>()
        override fun post(delayMs: Long, task: () -> Unit): () -> Unit {
            tasks += task
            return { tasks -= task }
        }
        fun runAll() = tasks.toList().also { tasks.clear() }.forEach { it() }
    }

    private fun newStore(
        scheduler: Scheduler = ManualScheduler(),
        file: File = File(folder.root, "data.json"),
        changes: MutableList<Pair<JSONObject, String>> = mutableListOf(),
    ) = StorageStore(file, scheduler) { change, area -> changes += change to area }

    @Test
    fun `get with null returns every key`() {
        val store = newStore()
        store.set("local", JSONObject("""{"a":1,"b":"x"}"""))
        assertEquals(setOf("a", "b"), store.get("local", null).keys().asSequence().toSet())
    }

    @Test
    fun `get with string returns only that key and skips missing keys`() {
        val store = newStore()
        store.set("local", JSONObject("""{"a":1}"""))
        assertEquals(1, store.get("local", "a").getInt("a"))
        assertEquals(0, store.get("local", "missing").length())
    }

    @Test
    fun `get with array returns only existing keys`() {
        val store = newStore()
        store.set("local", JSONObject("""{"a":1,"b":2}"""))
        val result = store.get("local", JSONArray("""["a","zzz"]"""))
        assertEquals(1, result.length())
        assertEquals(1, result.getInt("a"))
    }

    @Test
    fun `get with object falls back to the default for missing keys`() {
        val store = newStore()
        store.set("sync", JSONObject("""{"a":1}"""))
        val result = store.get("sync", JSONObject("""{"a":9,"b":7}"""))
        assertEquals(1, result.getInt("a"))
        assertEquals(7, result.getInt("b"))
    }

    @Test
    fun `values are cloned on the way in and out`() {
        val store = newStore()
        val input = JSONObject("""{"list":{"n":1}}""")
        store.set("local", input)
        input.getJSONObject("list").put("n", 99)
        val first = store.get("local", "list").getJSONObject("list")
        assertEquals(1, first.getInt("n"))
        first.put("n", 50)
        val second = store.get("local", "list").getJSONObject("list")
        assertEquals(1, second.getInt("n"))
        assertNotSame(first, second)
    }

    @Test
    fun `set and remove report old and new values to onChanged`() {
        val changes = mutableListOf<Pair<JSONObject, String>>()
        val store = newStore(changes = changes)
        store.set("local", JSONObject("""{"a":1}"""))
        store.set("local", JSONObject("""{"a":2}"""))
        store.remove("local", "a")
        store.remove("local", "a")
        assertEquals(3, changes.size)
        assertFalse(changes[0].first.getJSONObject("a").has("oldValue"))
        assertEquals(1, changes[1].first.getJSONObject("a").getInt("oldValue"))
        assertEquals(2, changes[1].first.getJSONObject("a").getInt("newValue"))
        assertEquals(2, changes[2].first.getJSONObject("a").getInt("oldValue"))
        assertFalse(changes[2].first.getJSONObject("a").has("newValue"))
        assertEquals("local", changes[0].second)
    }

    @Test
    fun `persistent areas are saved after the delay and reloaded`() {
        val scheduler = ManualScheduler()
        val file = File(folder.root, "data.json")
        val store = newStore(scheduler, file)
        store.set("local", JSONObject("""{"auctions":[1,2]}"""))
        store.set("sync", JSONObject("""{"groups":"g"}"""))
        assertFalse(file.exists())
        assertEquals(1, scheduler.tasks.size)
        scheduler.runAll()
        val reloaded = newStore(file = file)
        assertEquals(2, reloaded.get("local", "auctions").getJSONArray("auctions").length())
        assertEquals("g", reloaded.get("sync", "groups").getString("groups"))
    }

    @Test
    fun `session area is memory only and never scheduled`() {
        val scheduler = ManualScheduler()
        val file = File(folder.root, "data.json")
        val store = newStore(scheduler, file)
        store.set("session", JSONObject("""{"tabs":1}"""))
        assertTrue(scheduler.tasks.isEmpty())
        store.flush()
        assertFalse(file.exists())
        assertEquals(0, newStore(file = file).get("session", null).length())
    }

    @Test
    fun `flush writes pending changes immediately`() {
        val file = File(folder.root, "data.json")
        val store = newStore(file = file)
        store.set("local", JSONObject("""{"a":1}"""))
        store.flush()
        assertTrue(file.exists())
    }

    @Test
    fun `corrupt file is kept aside and storage starts empty`() {
        val file = File(folder.root, "data.json")
        file.writeText("{not json")
        val store = newStore(file = file)
        assertEquals(0, store.get("local", null).length())
        assertFalse(file.exists())
        assertTrue(folder.root.listFiles().orEmpty().any { it.name.startsWith("data.json.corrupt-") })
    }

    @Test
    fun `desktop data file format loads unchanged`() {
        val file = File(folder.root, "data.json")
        file.writeText("""{"local":{"auctions":[{"key":"k"}]},"sync":{"auctionGroups":[]}}""")
        val store = newStore(file = file)
        assertEquals("k", store.get("local", "auctions").getJSONArray("auctions").getJSONObject(0).getString("key"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun `unknown area is rejected`() {
        newStore().get("managed", null)
    }
}
