package vn.daugia.tracker

import java.net.URI

/** Vấn đề của phiên Facebook trong app. */
enum class SessionProblem(val key: String, val title: String, val body: String) {
    LOGIN("login", "Cần đăng nhập lại Facebook", "Phiên đăng nhập trong app đã hết hạn nên việc quét tạm dừng. Mở app để đăng nhập lại."),
    CHECKPOINT("checkpoint", "Facebook đang yêu cầu xác minh", "Facebook chặn tạm thời phiên của app. Mở app, hoàn tất xác minh rồi quét lại."),
}

/** Nhận ra phiên hết hạn / bị checkpoint để báo ngay thay vì quét ra 0 bài (port của desktop/lib/facebook-session.js). */
object SessionCheck {
    private val checkpointPath =
        Regex("^/(?:checkpoint|two_step_verification|two_factor|confirmemail|login/checkpoint|login/identify)")
    private val loginPath = Regex("^/(?:login(?:\\.php)?|recover)(?:/|$)")
    private val facebookHost = Regex("(^|\\.)facebook\\.com$")

    /** LOGIN (bị đưa về trang đăng nhập), CHECKPOINT (đòi xác minh) hoặc null (bình thường / không phải Facebook). */
    fun classifyUrl(url: String): SessionProblem? {
        val uri = try {
            URI(url)
        } catch (_: java.net.URISyntaxException) {
            return null
        }
        val host = uri.host ?: return null
        if (!facebookHost.containsMatchIn(host)) return null
        val path = uri.path ?: ""
        return when {
            checkpointPath.containsMatchIn(path) -> SessionProblem.CHECKPOINT
            loginPath.containsMatchIn(path) -> SessionProblem.LOGIN
            else -> null
        }
    }

    /** Mất cookie đăng nhập (c_user) coi như hết hạn, còn lại xét theo địa chỉ trang. */
    fun problem(url: String, hasLoginCookie: Boolean): SessionProblem? =
        if (!hasLoginCookie) SessionProblem.LOGIN else classifyUrl(url)
}
