package vn.daugia.tracker

import android.content.Intent

/** Bản phát hành không có công cụ kiểm thử nào. */
object DebugHooks {
    @Suppress("UNUSED_PARAMETER")
    fun onLaunch(core: AppCore, intent: Intent?) = Unit
}
