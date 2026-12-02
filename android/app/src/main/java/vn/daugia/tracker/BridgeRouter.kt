package vn.daugia.tracker

import org.json.JSONArray
import org.json.JSONObject

/** Một lời gọi từ trang. Không có `id` nghĩa là bên gọi không chờ trả lời (như ipcRenderer.send). */
class Call internal constructor(
    val source: Source,
    val senderId: Int,
    private val id: Any?,
    private val respond: (JSONObject) -> Unit,
) {
    fun resolve(result: Any? = null) {
        if (id == null) return
        respond(JSONObject().put("id", id).put("ok", true).put("result", result ?: JSONObject.NULL))
    }

    fun reject(message: String) {
        if (id == null) return
        respond(JSONObject().put("id", id).put("ok", false).put("error", message))
    }
}

/**
 * Định tuyến lệnh JSON `{ id?, channel, args }` từ các trang tới bộ xử lý theo kênh. Giữ nguyên tên kênh
 * của app macOS (`chrome:storage`, `chrome:sendMessage`, `app:*`…) nên dùng chung renderer-chrome.js.
 * Nguồn do native quyết định (WebView nào gửi), không do trang tự khai.
 */
class BridgeRouter {
    private class Route(val allowed: Set<Source>, val handler: (JSONArray, Call) -> Unit)

    private val routes = mutableMapOf<String, Route>()

    fun on(channel: String, vararg allowed: Source, handler: (args: JSONArray, call: Call) -> Unit) {
        require(allowed.isNotEmpty()) { "Kênh $channel phải có ít nhất một nguồn được phép" }
        routes[channel] = Route(allowed.toSet(), handler)
    }

    /** `senderId` nhận diện trang gửi (vd. cửa sổ quét nào); engine dùng nó làm `sender.tab.id`. */
    fun dispatch(source: Source, request: JSONObject, senderId: Int = 0, respond: (JSONObject) -> Unit) {
        val call = Call(source, senderId, request.opt("id"), respond)
        val channel = request.optString("channel")
        val route = routes[channel]
        when {
            route == null -> call.reject("Không có kênh $channel")
            source !in route.allowed -> call.reject("Kênh $channel không dành cho nguồn này")
            else -> try {
                route.handler(request.optJSONArray("args") ?: JSONArray(), call)
            } catch (error: Exception) {
                call.reject(error.message ?: error.javaClass.simpleName)
            }
        }
    }
}
