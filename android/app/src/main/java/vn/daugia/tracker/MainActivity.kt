package vn.daugia.tracker

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.webkit.WebViewCompat

private const val UI_URL = "$APP_ORIGIN/assets/web/ui/index.html"
private const val NOTIFICATION_PERMISSION_REQUEST = 1
private const val REQUEST_PICK_FILE = 10
private const val REQUEST_SAVE_FILE = 11

class MainActivity : Activity(), ActivityUi {
    private lateinit var uiWebView: WebView
    private val core get() = (application as DauGiaApp).core
    private var fileChooser: ValueCallback<Array<Uri>>? = null
    private var pendingSave: Pair<String, (Boolean) -> Unit>? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        uiWebView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            webViewClient = AppWebViewClient(this@MainActivity)
            webChromeClient = object : WebChromeClient() {
                // <input type=file> của trang cài đặt (Khôi phục từ file sao lưu).
                override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                    fileChooser?.onReceiveValue(null)
                    fileChooser = callback
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    startActivityForResult(intent, REQUEST_PICK_FILE)
                    return true
                }
            }
        }
        WebBridge.attach(uiWebView, core, Source.UI, "ui", setOf(APP_ORIGIN)) { UI_SENDER_ID }
        WebViewCompat.addDocumentStartJavaScript(uiWebView, PageScripts.ui(this), setOf(APP_ORIGIN))
        // Cửa sổ quét Facebook nằm dưới giao diện (cùng khung) để Chromium coi là đang hiển thị.
        val root = FrameLayout(this)
        root.addView(uiWebView, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        core.scanner.attach(root)
        core.blocker.attach(root)
        // Đang quét thì giữ màn hình sáng: màn hình tắt là trang quét ngừng vẽ.
        core.scanner.onActiveChanged = { active ->
            runOnUiThread {
                if (active) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
        core.activityUi = this
        setContentView(root)
        applySystemBarInsets(root)
        uiWebView.loadUrl(UI_URL)

        DebugHooks.onLaunch(core, intent)
        core.engine.start()
        if (core.prefs.runInBackground()) EngineService.start(this)
        requestNotificationPermission()
        handleNotificationIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        DebugHooks.onLaunch(core, intent)
        handleNotificationIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        core.isForeground = true
    }

    override fun onStop() {
        core.isForeground = false
        core.storage.flush()
        super.onStop()
    }

    override fun onDestroy() {
        if (core.activityUi === this) core.activityUi = null
        core.scanner.onActiveChanged = null
        core.scanner.detach()
        core.blocker.detach()
        super.onDestroy()
    }

    // Phím Back: để giao diện đóng lớp trên cùng (hộp thoại, ngăn kéo, chi tiết…); không còn gì để đóng thì ẩn app.
    @Deprecated("Dùng cùng android:enableOnBackInvokedCallback=false trong manifest")
    override fun onBackPressed() {
        uiWebView.evaluateJavascript("(window.AppBack && window.AppBack()) === true") { handled ->
            if (handled != "true") moveTaskToBack(true)
        }
    }

    override fun showMenu(entries: List<MenuEntry>, onResult: (String?) -> Unit) {
        AlertDialog.Builder(this)
            .setItems(entries.map { it.label }.toTypedArray()) { _, index -> onResult(entries[index].id) }
            .setOnCancelListener { onResult(null) }
            .show()
    }

    override fun saveFile(filename: String, text: String, onResult: (Boolean) -> Unit) {
        pendingSave?.second?.invoke(false)
        pendingSave = text to onResult
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(if (filename.endsWith(".csv")) "text/csv" else "application/json")
            .putExtra(Intent.EXTRA_TITLE, filename)
        startActivityForResult(intent, REQUEST_SAVE_FILE)
    }

    @Deprecated("Activity thuần không có Activity Result API")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data.takeIf { resultCode == RESULT_OK }
        when (requestCode) {
            REQUEST_PICK_FILE -> {
                fileChooser?.onReceiveValue(uri?.let { arrayOf(it) })
                fileChooser = null
            }
            REQUEST_SAVE_FILE -> {
                val (text, callback) = pendingSave ?: return
                pendingSave = null
                callback(uri != null && writeText(uri, text))
            }
        }
    }

    private fun writeText(uri: Uri, text: String): Boolean = try {
        contentResolver.openOutputStream(uri, "wt")?.use { it.write(text.toByteArray(Charsets.UTF_8)) } != null
    } catch (_: java.io.IOException) {
        false
    }

    private fun handleNotificationIntent(intent: Intent?) {
        intent?.getStringExtra(Notifier.EXTRA_NOTIFICATION_ID)?.let(core.engine::notificationClicked)
    }

    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATION_PERMISSION_REQUEST)
        }
    }
}
