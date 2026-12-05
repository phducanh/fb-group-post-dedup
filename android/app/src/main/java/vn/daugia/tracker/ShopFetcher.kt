package vn.daugia.tracker

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.Charset
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Tải trang công khai cho Săn robo (fetchText của desktop/lib/yahoo-scanner.js): engine là trang của app nên không
 * đọc được trang ngoài (CORS), native tải thay. Chỉ nhận đúng các máy chủ mà bộ quét đọc, chạy ngoài luồng chính.
 */
class ShopFetcher(private val userAgent: String, private val executor: ExecutorService = Executors.newFixedThreadPool(THREADS)) {
    data class Result(val status: Int, val text: String)

    fun fetch(url: String, onDone: (Result?, Exception?) -> Unit) {
        require(isAllowed(url)) { "Không tải link ngoài danh sách chợ: $url" }
        executor.execute {
            try {
                onDone(load(url), null)
            } catch (error: Exception) {
                onDone(null, error)
            }
        }
    }

    private fun load(url: String): Result {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            connection.instanceFollowRedirects = true
            connection.setRequestProperty("User-Agent", userAgent)
            connection.setRequestProperty("Accept-Language", "ja,en;q=0.8")
            val status = connection.responseCode
            // Chuyển hướng sang máy chủ khác (trang đăng nhập, quảng cáo…) thì không đọc.
            require(isAllowed(connection.url.toString())) { "Bị chuyển sang trang ngoài: ${connection.url.host}" }
            val stream = (if (status >= 400) connection.errorStream else connection.inputStream) ?: return Result(status, "")
            val bytes = stream.use { input ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(BUFFER_SIZE)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    out.write(buffer, 0, read)
                    check(out.size() <= MAX_BYTES) { "Trang quá lớn" }
                }
                out.toByteArray()
            }
            return Result(status, String(bytes, charsetOf(connection.contentType)))
        } finally {
            connection.disconnect()
        }
    }

    companion object {
        private const val THREADS = 4
        private const val TIMEOUT_MS = 20_000
        private const val BUFFER_SIZE = 16 * 1024
        private const val MAX_BYTES = 8 * 1024 * 1024
        private val HOSTS = setOf(
            "auctions.yahoo.co.jp",
            "page.auctions.yahoo.co.jp",
            "netmall.hardoff.co.jp",
            "www.daangn.com",
            "www.carousell.com.hk",
            "rtapi.ruten.com.tw",
        )

        fun isAllowed(url: String): Boolean {
            val parsed = try {
                URL(url)
            } catch (_: Exception) {
                return false
            }
            return parsed.protocol == "https" && parsed.host in HOSTS && (parsed.port == -1 || parsed.port == 443)
        }

        fun charsetOf(contentType: String?): Charset {
            val name = contentType?.split(';')?.map { it.trim() }?.firstOrNull { it.startsWith("charset=", ignoreCase = true) }
                ?.substringAfter('=')?.trim('"', ' ')
            return try {
                if (name.isNullOrEmpty()) Charsets.UTF_8 else Charset.forName(name)
            } catch (_: Exception) {
                Charsets.UTF_8
            }
        }
    }
}
