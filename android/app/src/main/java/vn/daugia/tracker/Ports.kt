package vn.daugia.tracker

import androidx.webkit.JavaScriptReplyProxy
import org.json.JSONArray
import org.json.JSONObject

/** Đầu gửi tin từ native tới một trang (giữ kênh trả lời của WebMessageListener). */
class Port(private val proxy: JavaScriptReplyProxy) {
    fun post(message: JSONObject): Boolean = try {
        proxy.postMessage(message.toString())
        true
    } catch (_: IllegalStateException) {
        false // Trang đã bị đóng hoặc chuyển đi: bỏ kênh này.
    }
}

/** Các trang đang kết nối, theo nguồn. Mỗi trang tải lại sẽ thay kênh cũ bằng kênh mới. */
class PortRegistry {
    private val ports = mutableMapOf<Source, MutableMap<String, Port>>()

    fun put(source: Source, slot: String, port: Port) {
        ports.getOrPut(source) { mutableMapOf() }[slot] = port
    }

    fun remove(source: Source, slot: String) {
        ports[source]?.remove(slot)
    }

    fun portsOf(source: Source): List<Port> = ports[source]?.values?.toList().orEmpty()

    /** Gửi sự kiện `{ event, args }` tới mọi trang của các nguồn đã chọn; bỏ kênh nào gửi lỗi. */
    fun emit(event: String, args: List<Any?>, sources: Collection<Source> = Source.entries) {
        val message = JSONObject().put("event", event).put("args", JSONArray(args))
        sources.forEach { source ->
            ports[source]?.entries?.toList()?.forEach { (slot, port) -> if (!port.post(message)) ports[source]?.remove(slot) }
        }
    }
}
