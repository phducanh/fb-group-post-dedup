package vn.daugia.tracker

import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** Hẹn giờ chạy một việc; trả về hàm huỷ. Tách ra để kiểm thử không cần Looper. */
fun interface Scheduler {
    fun post(delayMs: Long, task: () -> Unit): () -> Unit
}

/**
 * Kho dữ liệu thay chrome.storage (port của desktop/lib/storage.js): hai vùng bền (local, sync) lưu chung
 * một file JSON cùng định dạng với data.json của app macOS, vùng session chỉ nằm trong bộ nhớ.
 * Giá trị vào/ra đều được sao chép sâu nên bên ngoài không giữ tham chiếu tới dữ liệu bên trong.
 * Mọi lời gọi phải ở cùng một luồng (luồng chính).
 */
class StorageStore(
    private val file: File,
    private val scheduler: Scheduler,
    private val onChanged: (changes: JSONObject, area: String) -> Unit = { _, _ -> },
) {
    private val data: Map<String, JSONObject> = loadFile() + (SESSION to JSONObject())
    private var cancelSave: (() -> Unit)? = null

    fun get(area: String, keys: Any?): JSONObject {
        val bucket = bucket(area)
        val result = JSONObject()
        when (keys) {
            null, JSONObject.NULL -> bucket.keys().forEach { result.put(it, clone(bucket.get(it))) }
            is String -> if (bucket.has(keys)) result.put(keys, clone(bucket.get(keys)))
            is JSONArray -> for (index in 0 until keys.length()) {
                val key = keys.getString(index)
                if (bucket.has(key)) result.put(key, clone(bucket.get(key)))
            }
            // Object: khoá + giá trị mặc định khi chưa có.
            is JSONObject -> keys.keys().forEach { key ->
                result.put(key, clone(if (bucket.has(key)) bucket.get(key) else keys.get(key)))
            }
            else -> throw IllegalArgumentException("keys không hợp lệ")
        }
        return result
    }

    fun set(area: String, values: JSONObject) {
        val bucket = bucket(area)
        val changes = JSONObject()
        values.keys().forEach { key ->
            changes.put(key, change(bucket, key, newValue = clone(values.get(key))))
            bucket.put(key, clone(values.get(key)))
        }
        finishWrite(area, changes)
    }

    fun remove(area: String, keys: Any?) {
        val bucket = bucket(area)
        val changes = JSONObject()
        val names = when (keys) {
            is String -> listOf(keys)
            is JSONArray -> List(keys.length()) { keys.getString(it) }
            else -> throw IllegalArgumentException("keys không hợp lệ")
        }
        names.filter { bucket.has(it) }.forEach { key ->
            changes.put(key, change(bucket, key, newValue = null))
            bucket.remove(key)
        }
        finishWrite(area, changes)
    }

    /** Ghi ngay nếu đang chờ ghi (gọi khi app sắp dừng). */
    fun flush() {
        if (cancelSave == null) return
        cancelSave?.invoke()
        writeNow()
    }

    private fun bucket(area: String): JSONObject = data[area] ?: throw IllegalArgumentException("Không có vùng $area")

    private fun change(bucket: JSONObject, key: String, newValue: Any?): JSONObject {
        val entry = JSONObject()
        if (bucket.has(key)) entry.put("oldValue", clone(bucket.get(key)))
        if (newValue != null) entry.put("newValue", newValue)
        return entry
    }

    private fun finishWrite(area: String, changes: JSONObject) {
        if (area in PERSISTENT_AREAS && cancelSave == null) cancelSave = scheduler.post(SAVE_DELAY_MS) { writeNow() }
        if (changes.length() > 0) onChanged(changes, area)
    }

    private fun writeNow() {
        cancelSave = null
        file.parentFile?.mkdirs()
        val temp = File(file.path + ".tmp")
        val snapshot = JSONObject().put("local", data.getValue("local")).put("sync", data.getValue("sync"))
        temp.writeText(snapshot.toString())
        check(temp.renameTo(file)) { "Không ghi được ${file.name}" }
    }

    private fun loadFile(): Map<String, JSONObject> {
        val empty = PERSISTENT_AREAS.associateWith { JSONObject() }
        if (!file.exists()) return empty
        return try {
            val parsed = JSONObject(file.readText())
            PERSISTENT_AREAS.associateWith { parsed.optJSONObject(it) ?: JSONObject() }
        } catch (_: org.json.JSONException) {
            // File hỏng: giữ lại bản cũ để cứu dữ liệu rồi bắt đầu lại, không ghi đè im lặng.
            file.renameTo(File("${file.path}.corrupt-${System.currentTimeMillis()}"))
            empty
        }
    }

    private fun clone(value: Any?): Any? = when (value) {
        is JSONObject -> JSONObject(value.toString())
        is JSONArray -> JSONArray(value.toString())
        else -> value
    }

    companion object {
        const val SESSION = "session"
        val PERSISTENT_AREAS = listOf("local", "sync")
        const val SAVE_DELAY_MS = 300L
    }
}
