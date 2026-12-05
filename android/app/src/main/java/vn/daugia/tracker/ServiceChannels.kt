package vn.daugia.tracker

import org.json.JSONObject

/** Kênh của các dịch vụ trong engine ngoài background.js (engine-services.js): tải trang Săn robo, sao lưu tự động. */
fun BridgeRouter.registerServices(core: AppCore) {
    on("engine:fetch-text", Source.ENGINE) { args, call ->
        core.shopFetcher.fetch(args.getString(0)) { result, error ->
            // Trả lời trên luồng chính như mọi kênh khác.
            core.scheduler.post(0) {
                if (result != null) call.resolve(JSONObject().put("status", result.status).put("text", result.text))
                else call.reject(error?.message ?: "Không tải được trang")
            }
        }
    }

    on("engine:backup-due", Source.ENGINE) { _, call -> call.resolve(core.backups.isDailyDue()) }

    on("engine:backup-write", Source.ENGINE) { args, call ->
        val name = core.backups.writeDaily(args.getString(0))
        core.ports.emit("app:state-changed", emptyList(), listOf(Source.UI))
        call.resolve(name)
    }
}
