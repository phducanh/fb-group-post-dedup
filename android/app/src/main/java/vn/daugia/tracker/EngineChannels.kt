package vn.daugia.tracker

import org.json.JSONObject

/** Các kênh giữa native và engine (background.js): tin nhắn, báo thức, thông báo. */
fun BridgeRouter.registerEngine(core: AppCore) {
    on("engine:ready", Source.ENGINE) { _, call ->
        core.engine.markReady()
        call.resolve()
    }

    // background.js trả lời một tin nhắn mà giao diện/trang quét đã gửi qua `chrome:sendMessage`.
    on("engine:reply", Source.ENGINE) { args, call ->
        core.engine.completeReply(args.getString(0), args.opt(1))
        call.resolve()
    }

    on("chrome:sendMessage", Source.UI, Source.SCANNER, Source.BLOCKER) { args, call ->
        val message = args.getJSONObject(0)
        val type = message.optString("type")
        require(call.source != Source.SCANNER || type in SCANNER_MESSAGE_TYPES) { "Trang quét không được gửi lệnh này" }
        require(call.source != Source.BLOCKER || type in BLOCKER_MESSAGE_TYPES) { "Trang chặn không được gửi lệnh này" }
        core.engine.sendMessage(message, call.senderId, call)
    }

    on("engine:is-foreground", Source.ENGINE) { _, call -> call.resolve(core.isForeground) }

    on("engine:alarm-create", Source.ENGINE) { args, call ->
        val info = args.optJSONObject(1) ?: JSONObject()
        core.alarms.create(args.getString(0), info.optDoubleOrNull("delayInMinutes"), info.optDoubleOrNull("periodInMinutes"))
        call.resolve()
    }
    on("engine:alarm-get", Source.ENGINE) { args, call -> call.resolve(core.alarms.get(args.getString(0))?.toJson()) }
    on("engine:alarm-clear", Source.ENGINE) { args, call -> call.resolve(core.alarms.clear(args.getString(0))) }

    on("engine:notify", Source.ENGINE) { args, call ->
        val options = args.getJSONObject(1)
        core.notifier.show(args.getString(0), options.optString("title"), options.optString("message"))
        call.resolve()
    }
    on("engine:notify-clear", Source.ENGINE) { args, call ->
        core.notifier.clear(args.getString(0))
        call.resolve()
    }
}

/** Lệnh mà content script (trang Facebook) được phép gửi tới background.js. */
private val SCANNER_MESSAGE_TYPES = setOf("auctionSweepStepDone", "auctionAccountWarning", "openAuctions")

/** Lệnh mà profile-block.js (trang cá nhân đang chặn) được phép gửi. */
private val BLOCKER_MESSAGE_TYPES = setOf("profileBlockHello", "profileBlockDone")

private fun JSONObject.optDoubleOrNull(name: String): Double? = if (has(name) && !isNull(name)) getDouble(name) else null
