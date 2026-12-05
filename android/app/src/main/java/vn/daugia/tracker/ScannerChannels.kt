package vn.daugia.tracker

import android.content.Intent

/** Kênh giữa engine và cửa sổ quét Facebook, cùng màn hình đăng nhập. */
fun BridgeRouter.registerScanner(core: AppCore) {
    on("engine:window-create", Source.ENGINE) { args, call ->
        call.resolve(core.scanner.create(args.getJSONObject(0).getString("url")))
    }
    // Cùng kênh cho cửa sổ quét và cửa sổ chặn (chrome.windows.remove / chrome.tabs.remove): tìm theo id.
    on("engine:window-remove", Source.ENGINE) { args, call ->
        val id = args.getInt(0)
        if (core.blocker.owns(id)) core.blocker.remove(id) else core.scanner.remove(id)
        call.resolve()
    }
    on("engine:block-create", Source.ENGINE) { args, call -> call.resolve(core.blocker.create(args.getString(0))) }
    on("engine:tab-show", Source.ENGINE) { args, call ->
        val id = args.getInt(0)
        if (core.blocker.owns(id)) core.blocker.show(id)
        call.resolve()
    }
    on("engine:tab-navigate", Source.ENGINE) { args, call ->
        core.scanner.navigate(args.getInt(0), args.getString(1))
        call.resolve()
    }
    // chrome.tabs.sendMessage: tới cửa sổ quét, hoặc tới giao diện (kết quả chặn `blockResult` gửi về tab đã yêu cầu).
    on("engine:tab-send", Source.ENGINE) { args, call ->
        val id = args.getInt(0)
        if (id == UI_SENDER_ID) core.uiMessages.send(args.getJSONObject(1), call)
        else core.scanner.send(id, args.getJSONObject(1), call)
    }

    // Trang trả lời lệnh của background.js (renderer-chrome.js gửi `chrome:reply`).
    on("chrome:reply", Source.SCANNER, Source.UI) { args, call ->
        if (call.source == Source.UI) core.uiMessages.completeReply(args.getString(0), args.opt(1))
        else core.scanner.completeReply(args.getString(0), args.opt(1))
        call.resolve()
    }

    on("app:open-login", Source.UI) { _, call ->
        core.context.startActivity(Intent(core.context, LoginActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }
}
