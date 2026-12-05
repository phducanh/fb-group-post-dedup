package vn.daugia.tracker

import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Sao lưu trong thư mục riêng của app (port của desktop/lib/backups.js): mỗi ngày một file `dau-gia-YYYY-MM-DD.json`
 * (giữ 7 bản, nội dung do engine dựng giống nút Sao lưu nên khôi phục được), và bản `dau-gia-truoc-khoi-phuc-*.json`
 * chép từ data.json ngay trước khi khôi phục (giữ 3 bản).
 */
class Backups(private val dir: File, private val dataFile: File, private val now: () -> Long = System::currentTimeMillis) {
    data class Entry(val name: String, val mtimeMs: Long)

    fun list(): List<Entry> =
        dir.listFiles().orEmpty()
            .filter { DAILY.matches(it.name) || SAFETY.matches(it.name) }
            .map { Entry(it.name, it.lastModified()) }

    /** Đã quá 24 giờ kể từ bản hằng ngày gần nhất (hoặc chưa có bản nào). */
    fun isDailyDue(): Boolean = planDaily(now(), list()).shouldWrite

    /** Ghi bản hằng ngày với nội dung engine đã dựng, rồi bỏ các bản cũ quá 7. Trả về tên file. */
    fun writeDaily(text: String): String {
        val plan = planDaily(now(), list())
        dir.mkdirs()
        val target = File(dir, plan.name)
        val temp = File(dir, "${plan.name}.tmp")
        temp.writeText(text, Charsets.UTF_8)
        if (!temp.renameTo(target)) {
            target.delete()
            check(temp.renameTo(target)) { "Không ghi được ${plan.name}" }
        }
        target.setLastModified(now())
        plan.remove.forEach { File(dir, it).delete() }
        return plan.name
    }

    /** Bản an toàn ngay trước khi khôi phục từ file: chép nguyên data.json. */
    fun writeSafety() {
        if (!dataFile.exists()) return
        dir.mkdirs()
        val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date(now()))
        dataFile.copyTo(File(dir, "dau-gia-truoc-khoi-phuc-$stamp.json"), overwrite = true)
        list().filter { SAFETY.matches(it.name) }.sortedByDescending { it.name }.drop(KEEP_SAFETY).forEach { File(dir, it.name).delete() }
    }

    fun latestAt(): Long? = list().maxOfOrNull { it.mtimeMs }?.takeIf { it > 0 }

    data class Plan(val shouldWrite: Boolean, val name: String, val remove: List<String>)

    companion object {
        const val DAY_MS = 24 * 60 * 60 * 1000L
        const val KEEP_DAILY = 7
        const val KEEP_SAFETY = 3
        val DAILY = Regex("^dau-gia-\\d{4}-\\d{2}-\\d{2}\\.json$")
        val SAFETY = Regex("^dau-gia-truoc-khoi-phuc-[\\d-]+\\.json$")

        /** Giống planBackup của app macOS: có cần ghi bản hôm nay không, và các bản nào cần xoá sau khi ghi. */
        fun planDaily(now: Long, files: List<Entry>, keep: Int = KEEP_DAILY): Plan {
            val daily = files.filter { DAILY.matches(it.name) }
            val latest = daily.maxOfOrNull { it.mtimeMs } ?: 0L
            val shouldWrite = latest == 0L || now - latest >= DAY_MS
            val name = "dau-gia-${SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(now))}.json"
            val after = if (shouldWrite) daily.filter { it.name != name } + Entry(name, now) else daily
            val remove = after.sortedByDescending { it.mtimeMs }.drop(keep).map { it.name }
            return Plan(shouldWrite, name, remove)
        }
    }
}
