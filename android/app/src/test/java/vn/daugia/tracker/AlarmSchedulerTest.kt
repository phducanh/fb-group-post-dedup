package vn.daugia.tracker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Đồng hồ + bộ hẹn giờ giả: advance() chạy các việc tới hạn theo thứ tự. */
class FakeClock : Scheduler {
    var time = 1_000_000L
    private class Item(val due: Long, val task: () -> Unit)
    private val items = mutableListOf<Item>()

    override fun post(delayMs: Long, task: () -> Unit): () -> Unit {
        val item = Item(time + delayMs, task)
        items += item
        return { items.remove(item) }
    }

    fun advance(ms: Long) {
        val target = time + ms
        while (true) {
            val next = items.filter { it.due <= target }.minByOrNull { it.due } ?: break
            items.remove(next)
            time = next.due
            next.task()
        }
        time = target
    }
}

class AlarmSchedulerTest {
    private val clock = FakeClock()
    private val fired = mutableListOf<AlarmInfo>()
    private val wakes = mutableListOf<Long?>()
    private val alarms = AlarmScheduler(now = { clock.time }, scheduler = clock, onFire = { fired += it }, onNextWake = { wakes += it })

    @Test
    fun `one shot alarm fires once after the delay and is removed`() {
        alarms.create("a", delayInMinutes = 2.0, periodInMinutes = null)
        clock.advance(119_000)
        assertTrue(fired.isEmpty())
        clock.advance(1_000)
        assertEquals(listOf("a"), fired.map { it.name })
        assertNull(alarms.get("a"))
        clock.advance(600_000)
        assertEquals(1, fired.size)
    }

    @Test
    fun `periodic alarm repeats and defaults its first delay to the period`() {
        alarms.create("tick", delayInMinutes = null, periodInMinutes = 1.0)
        clock.advance(60_000)
        clock.advance(60_000)
        assertEquals(2, fired.size)
        assertEquals(1.0, alarms.get("tick")?.periodInMinutes)
    }

    @Test
    fun `creating an alarm with the same name replaces the old one`() {
        alarms.create("a", 1.0, null)
        alarms.create("a", 5.0, null)
        clock.advance(60_000)
        assertTrue(fired.isEmpty())
        clock.advance(240_000)
        assertEquals(1, fired.size)
    }

    @Test
    fun `clear cancels the alarm and reports whether it existed`() {
        alarms.create("a", 1.0, null)
        assertTrue(alarms.clear("a"))
        assertEquals(false, alarms.clear("a"))
        clock.advance(120_000)
        assertTrue(fired.isEmpty())
    }

    @Test
    fun `get reports the scheduled time`() {
        alarms.create("a", 3.0, null)
        assertEquals(clock.time + 180_000, alarms.get("a")?.scheduledTime)
    }

    @Test
    fun `checkDue fires overdue alarms that the timer missed`() {
        alarms.create("a", 1.0, null)
        clock.time += 90_000 // máy ngủ: thời gian trôi nhưng timer chưa chạy
        assertTrue(fired.isEmpty())
        alarms.checkDue()
        assertEquals(listOf("a"), fired.map { it.name })
    }

    @Test
    fun `next wake tracks the earliest alarm`() {
        alarms.create("late", 10.0, null)
        alarms.create("soon", 2.0, null)
        assertEquals(clock.time + 120_000, wakes.last())
        alarms.clear("soon")
        assertEquals(clock.time + 600_000, wakes.last())
        alarms.clear("late")
        assertNull(wakes.last())
    }
}
