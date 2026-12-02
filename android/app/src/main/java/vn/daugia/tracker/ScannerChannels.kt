package vn.daugia.tracker

import android.content.Intent

/** Kênh giữa engine và cửa sổ quét Facebook, cùng màn hình đăng nhập. */
fun BridgeRouter.registerScanner(core: AppCore) {
    on("engine:window-create", Source.ENGINE) { args, call ->
        call.resolve(core.scanner.create(args.getJSONObject(0).getString("url")))
    }
    on("engine:window-remove", Source.ENGINE) { args, call ->
        core.scanner.remove(args.getInt(0))
        call.resolve()
    }
    on("engine:tab-navigate", Source.ENGINE) { args, call ->
        core.scanner.navigate(args.getInt(0), args.getString(1))
        call.resolve()
    }
    on("engine:tab-send", Source.ENGINE) { args, call -> core.scanner.send(args.getInt(0), args.getJSONObject(1), call) }

    // Content script trả lời lệnh của background.js.
    on("chrome:reply", Source.SCANNER) { args, call ->
        core.scanner.completeReply(args.getString(0), args.opt(1))
        call.resolve()
    }

    on("app:open-login", Source.UI) { _, call ->
        core.context.startActivity(Intent(core.context, LoginActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }
}
