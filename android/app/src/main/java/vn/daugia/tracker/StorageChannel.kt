package vn.daugia.tracker

import org.json.JSONArray
import org.json.JSONObject

/** Kênh `chrome:storage` (area, op, arg) cho mọi nguồn, có kiểm tra quyền theo StoragePolicy. */
fun BridgeRouter.registerStorage(store: StorageStore) {
    on("chrome:storage", Source.UI, Source.ENGINE, Source.SCANNER) { args, call ->
        val area = args.getString(0)
        val op = args.getString(1)
        val argument: Any? = if (args.length() > 2) args.get(2) else null
        require(StoragePolicy.canUseArea(call.source, area)) { "Không được dùng vùng $area" }
        when (op) {
            "get" -> {
                requireKeysAllowed(call.source, area, argument, allowAll = false, canAccess = StoragePolicy::canRead)
                call.resolve(store.get(area, argument))
            }
            "set" -> {
                val values = argument as? JSONObject ?: throw IllegalArgumentException("Thiếu dữ liệu để ghi")
                requireKeysAllowed(call.source, area, values.keys().asSequence().toList(), allowAll = true, canAccess = StoragePolicy::canWrite)
                store.set(area, values)
                call.resolve()
            }
            "remove" -> {
                requireKeysAllowed(call.source, area, argument, allowAll = false, canAccess = StoragePolicy::canWrite)
                store.remove(area, argument)
                call.resolve()
            }
            else -> throw IllegalArgumentException("Không có thao tác $op")
        }
    }
}

private fun requireKeysAllowed(
    source: Source,
    area: String,
    keys: Any?,
    allowAll: Boolean,
    canAccess: (Source, String, String) -> Boolean,
) {
    if (source != Source.SCANNER) return
    val names = when (keys) {
        is String -> listOf(keys)
        is JSONArray -> List(keys.length()) { keys.getString(it) }
        is List<*> -> keys.map { it.toString() }
        else -> if (allowAll) emptyList() else throw SecurityException("Trang quét phải nêu rõ khoá cần dùng")
    }
    names.firstOrNull { !canAccess(source, area, it) }?.let { throw SecurityException("Trang quét không được dùng khoá $it") }
}
