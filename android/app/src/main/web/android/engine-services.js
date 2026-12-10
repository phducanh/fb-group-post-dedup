'use strict';

// Dịch vụ của engine Android ngoài background.js: quét Săn robo (Yahoo và các chợ) và sao lưu tự động mỗi ngày.
// Dùng nguyên mã của app macOS (desktop/lib/yahoo-scanner.js…, nạp bằng bộ nạp CommonJS nhỏ bên dưới); chỉ
// thay phần phụ thuộc Electron: tải trang đi qua native (trang của engine không đọc được trang ngoài vì CORS),
// không có cửa sổ trình duyệt cho Mercari/Surugaya (shop-sources.js tự bỏ qua), kho dữ liệu đọc đồng bộ từ bản nhớ đệm.

const EngineServices = (function () {
  const SCANNER_MODULE = '../lib/yahoo-scanner.js';
  // Mọi module mà yahoo-scanner.js kéo theo (đường dẫn tính từ engine.html). Thiếu file nào thì require báo lỗi rõ.
  const YAHOO_MODULES = [
    '../lib/yahoo-scanner.js',
    '../lib/yahoo-parse.js',
    '../lib/shop-sources.js',
    '../lib/shop-parse.js',
    '../lib/item-reader.js',
    '../lib/item-parse.js',
    '../yahoo/yahoo-catalog.js',
    '../yahoo/yahoo-assess.js',
    '../yahoo/yahoo-market.js',
  ];
  const YAHOO_KEYS = ['yahooAuctions', 'yahooScanStatus', 'yahooMarket'];
  const BACKUP_CHECK_MS = 60 * 60 * 1000;
  const BACKUP_FIRST_DELAY_MS = 5000;

  /**
   * Bộ nạp CommonJS tối thiểu: tải trước nguồn của các file (fetchSource(url) → text), rồi `require` chạy đồng bộ
   * như Node. Đường dẫn tương đối tính theo file đang require.
   */
  function createModuleLoader({ base, fetchSource }) {
    const sources = new Map();
    const cache = new Map();
    const resolve = (spec, from) => new URL(spec, from).href;

    async function preload(specs) {
      await Promise.all(
        specs.map(async (spec) => {
          const url = resolve(spec, base);
          if (!sources.has(url)) sources.set(url, await fetchSource(url));
        })
      );
    }

    function load(url) {
      if (cache.has(url)) return cache.get(url).exports;
      if (!sources.has(url)) throw new Error(`Chưa nạp module ${url}`);
      const module = { exports: {} };
      cache.set(url, module);
      const localRequire = (spec) => load(resolve(spec, url));
      // eslint-disable-next-line no-new-func
      new Function('module', 'exports', 'require', `${sources.get(url)}\n//# sourceURL=${url}`)(module, module.exports, localRequire);
      return module.exports;
    }

    return { preload, require: (spec) => load(resolve(spec, base)) };
  }

  /**
   * Kho `storage.area('local')` đọc đồng bộ như desktop/lib/storage.js, trên chrome.storage bất đồng bộ của engine:
   * refresh() nạp các khoá vào bộ nhớ đệm trước mỗi lượt; set() ghi vào bộ đệm ngay và ghi xuống kho ở nền.
   */
  function createCachedStorage({ area, keys, onError = () => {} }) {
    const cache = {};
    const local = {
      get(key) {
        const list = Array.isArray(key) ? key : [key];
        return Object.fromEntries(list.filter((name) => cache[name] !== undefined).map((name) => [name, cache[name]]));
      },
      set(values) {
        Object.assign(cache, values);
        Promise.resolve(area.set(values)).catch(onError);
      },
      remove(key) {
        (Array.isArray(key) ? key : [key]).forEach((name) => delete cache[name]);
        Promise.resolve(area.remove(key)).catch(onError);
      },
    };
    return {
      storage: { area: () => local },
      async refresh() {
        const stored = await area.get(keys);
        keys.forEach((key) => delete cache[key]);
        Object.assign(cache, stored);
      },
    };
  }

  /** fetch() kiểu tối thiểu mà yahoo-scanner.js cần ({ ok, status, text() }), tải qua native. */
  function createNativeFetch(call) {
    return async (url, options = {}) => {
      const reply = await call('engine:fetch-text', String(url), options.headers || {});
      const status = Number(reply && reply.status) || 0;
      return { ok: status >= 200 && status < 300, status, text: async () => String((reply && reply.text) || '') };
    };
  }

  /** Quét Săn robo trong engine: nạp module khi cần lần đầu, mỗi lượt đọc lại dữ liệu đã lưu. */
  function createYahooService({ loader, cached, fetchImpl, userAgent, log = () => {} }) {
    let scanner = null;

    async function ensureScanner() {
      if (scanner) return scanner;
      await loader.preload(YAHOO_MODULES);
      const { createYahooScanner } = loader.require(SCANNER_MODULE);
      // Không có cửa sổ trình duyệt: các chợ cần trình duyệt thật (Mercari, Surugaya) được bỏ qua.
      scanner = createYahooScanner({ storage: cached.storage, fetchImpl, userAgent, log, browser: null });
      return scanner;
    }

    return {
      async scan() {
        const instance = await ensureScanner();
        if (instance.isRunning()) return { ok: false, reason: 'busy' };
        await cached.refresh();
        const { ok, reason } = instance.start();
        return { ok, reason };
      },
      async stop() {
        return scanner ? scanner.stop() : { ok: true };
      },
      // Engine bị tắt giữa lượt quét: gỡ trạng thái "đang quét" còn lưu lại.
      async recover() {
        await cached.refresh();
        const stored = cached.storage.area('local').get('yahooScanStatus').yahooScanStatus;
        if (!stored || !stored.running) return;
        const instance = await ensureScanner();
        instance.recover();
      },
    };
  }

  /** Sao lưu tự động: native quyết định đã tới hạn chưa và giữ 7 bản; engine dựng nội dung giống nút Sao lưu. */
  function createBackupService({ call, chromeStorage, backup, now = Date.now }) {
    return {
      async runDaily() {
        if (!(await call('engine:backup-due'))) return { wrote: false };
        const [local, sync] = await Promise.all([chromeStorage.local.get(backup.LOCAL_KEYS), chromeStorage.sync.get(backup.SYNC_KEYS)]);
        const name = await call('engine:backup-write', JSON.stringify(backup.buildBackup(local, sync, now())));
        return { wrote: true, name };
      },
    };
  }

  // Trong engine.html: gắn các dịch vụ vào lệnh của giao diện (engine-host.js chuyển các lệnh này tới đây thay vì background.js).
  if (typeof window !== 'undefined' && globalThis.__engineIpc && globalThis.__engineHandlers) {
    const ipc = globalThis.__engineIpc;
    const call = (channel, ...args) => ipc.invoke(channel, ...args);
    const log = (message) => console.error(`[yahoo] ${message}`);
    const loader = createModuleLoader({
      base: location.href,
      fetchSource: async (url) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Không nạp được ${url}`);
        return response.text();
      },
    });
    const cached = createCachedStorage({ area: chrome.storage.local, keys: YAHOO_KEYS, onError: (error) => log(error.message) });
    // Native tự đặt UA Chrome máy tính (UA của WebView có "wv"/"Mobile" thì các chợ trả bản di động khác hẳn).
    const yahoo = createYahooService({ loader, cached, fetchImpl: createNativeFetch(call), userAgent: '', log });
    const backups = createBackupService({ call, chromeStorage: chrome.storage, backup: globalThis.AuctionBackup });

    Object.assign(globalThis.__engineHandlers, {
      yahooScan: () => yahoo.scan(),
      yahooStop: () => yahoo.stop(),
    });
    yahoo.recover().catch((error) => log(`Không khôi phục được trạng thái quét: ${error.message}`));

    const runBackup = () => backups.runDaily().catch((error) => console.error(`[backup] ${error.message}`));
    setTimeout(runBackup, BACKUP_FIRST_DELAY_MS);
    setInterval(runBackup, BACKUP_CHECK_MS);
  }

  return { createModuleLoader, createCachedStorage, createNativeFetch, createYahooService, createBackupService, YAHOO_MODULES, YAHOO_KEYS };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = EngineServices;
