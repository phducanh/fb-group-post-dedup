package vn.daugia.tracker

import org.json.JSONObject

/** Tuỳ chọn của app (khoá `desktopPrefs` trong vùng local, cùng tên với app macOS). */
class PrefsStore(private val storage: StorageStore) {
    fun showSweepWindow(): Boolean = read().optBoolean(SHOW_SWEEP_WINDOW, false)

    fun runInBackground(): Boolean = read().optBoolean(RUN_IN_BACKGROUND, true)

    fun set(name: String, value: Boolean) {
        require(name in SETTABLE) { "Không có tuỳ chọn $name" }
        storage.set("local", JSONObject().put(KEY, read().put(name, value)))
    }

    private fun read(): JSONObject = storage.get("local", KEY).optJSONObject(KEY) ?: JSONObject()

    companion object {
        const val KEY = "desktopPrefs"
        const val SHOW_SWEEP_WINDOW = "showSweepWindow"
        const val RUN_IN_BACKGROUND = "runInBackground"
        val SETTABLE = setOf(SHOW_SWEEP_WINDOW, RUN_IN_BACKGROUND)
    }
}
