'use strict';

// Đồng bộ dữ liệu đấu giá giữa các máy qua một file JSON trong repo GitHub private. File chính là file sao lưu
// (auction-backup.js) nên tải về cũng khôi phục được. Mỗi lần chạy: lấy file trên GitHub, gộp 3 chiều với dữ liệu
// máy này (auction-sync-merge.js, "bản gốc" là blob lần đồng bộ trước), ghi phần mới về storage rồi đẩy bản gộp
// lên kèm sha để không đè commit của máy kia. Token chỉ nằm trong storage.local của máy này: storage.sync của
// extension Chrome được đẩy lên tài khoản Google, nên token cũ còn ở đó được chuyển sang local ở lần chạy sau.
(function (root) {
  const ALARM = 'auctionGhSyncTick';
  const PERIOD_MIN = 15;
  const CONFIG_KEY = 'auctionGhSync';
  const TOKEN_KEY = 'auctionGhToken';
  const STATUS_KEY = 'auctionGhSyncStatus';
  const API_ROOT = 'https://api.github.com';
  const API_VERSION = '2022-11-28';
  const DEFAULT_BRANCH = 'main';
  const DEFAULT_PATH = 'dau-gia-sync.json';
  const MAX_ATTEMPTS = 3;
  const REQUEST_TIMEOUT_MS = 30000;
  const BASE64_CHUNK = 0x8000;
  // Lượt quét Yahoo cập nhật trạng thái liên tục; quá lâu không đổi nghĩa là nó đã chết dở.
  const SCAN_STALE_MS = 10 * 60 * 1000;
  const REPO_PATTERN = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
  const BRANCH_PATTERN = /^(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;
  const PATH_PATTERN = /^(?!\/)(?!.*\.\.)[A-Za-z0-9_.\-/]{1,200}$/;
  const SHA_PATTERN = /^[0-9a-f]{40}$/;

  class SyncError extends Error {
    constructor(message, { conflict = false } = {}) {
      super(message);
      this.conflict = conflict;
    }
  }

  // Mọi lần đồng bộ chạy lần lượt (báo thức, nút bấm và lúc mở app có thể trùng nhau).
  let queue = Promise.resolve();

  function enqueue(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const text = (value) => (typeof value === 'string' ? value.trim() : '');

  /** Cấu hình từ storage.sync -> { enabled, repo, branch, path, token, problem } (problem rỗng nếu dùng được). */
  function readConfig(source) {
    const stored = isObject(source && source[CONFIG_KEY]) ? source[CONFIG_KEY] : {};
    const config = {
      enabled: stored.enabled === true,
      repo: text(stored.repo),
      branch: text(stored.branch) || DEFAULT_BRANCH,
      path: text(stored.path) || DEFAULT_PATH,
      token: text(source && source[TOKEN_KEY]),
      problem: '',
    };
    if (!REPO_PATTERN.test(config.repo)) config.problem = 'Repo phải có dạng tên-người-dùng/tên-repo.';
    else if (!config.token) config.problem = 'Chưa dán token GitHub.';
    else if (!BRANCH_PATTERN.test(config.branch)) config.problem = 'Tên nhánh không hợp lệ.';
    else if (!PATH_PATTERN.test(config.path)) config.problem = 'Đường dẫn file không hợp lệ.';
    return config;
  }

  function encodeBase64(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = '';
    for (let i = 0; i < bytes.length; i += BASE64_CHUNK) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + BASE64_CHUNK));
    return btoa(binary);
  }

  function decodeBase64(value) {
    const binary = atob(value.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  }

  function failureFor(status) {
    if (status === 401) return new SyncError('Token GitHub không đúng hoặc đã hết hạn.');
    if (status === 403) return new SyncError('GitHub từ chối (403): token cần quyền Contents: Read and write cho repo này, hoặc đã vượt giới hạn gọi API.');
    if (status === 404) return new SyncError('Không tìm thấy repo hoặc nhánh trên GitHub. Kiểm tra tên repo, nhánh và quyền của token.');
    if (status >= 500) return new SyncError(`GitHub đang lỗi (${status}). Thử lại sau.`);
    return new SyncError(`GitHub trả về lỗi ${status}.`);
  }

  function friendly(error) {
    if (error instanceof SyncError) return error.message;
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'GitHub phản hồi quá lâu. Thử lại sau.';
    if (error && error.name === 'TypeError') return 'Không kết nối được tới GitHub. Kiểm tra mạng rồi thử lại.';
    return 'Đồng bộ không thành công.';
  }

  function github(config, fetchImpl) {
    const [owner, name] = config.repo.split('/');
    const repoPath = `/repos/${owner}/${name}`;
    const filePath = `${repoPath}/contents/${config.path.split('/').map(encodeURIComponent).join('/')}`;

    function call(method, apiPath, { body, raw = false } = {}) {
      const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) } : {};
      return fetchImpl(`${API_ROOT}${apiPath}`, {
        method,
        headers: {
          Authorization: `Bearer ${config.token}`,
          Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          'X-GitHub-Api-Version': API_VERSION,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        // GitHub cho trình duyệt giữ cache 60 giây: đọc lại ngay sau khi máy kia đẩy sẽ ra bản cũ.
        cache: 'no-store',
        ...signal,
      });
    }

    async function blobText(sha) {
      const response = await call('GET', `${repoPath}/git/blobs/${sha}`, { raw: true });
      if (!response.ok) throw failureFor(response.status);
      return response.text();
    }

    /** File hiện tại -> { sha, text }, hoặc null nếu repo có nhưng chưa có file. */
    async function readFile() {
      const response = await call('GET', `${filePath}?ref=${encodeURIComponent(config.branch)}`);
      if (response.status === 404) {
        const repo = await call('GET', repoPath);
        if (!repo.ok) throw failureFor(repo.status);
        return null;
      }
      if (!response.ok) throw failureFor(response.status);
      const info = await response.json();
      if (!isObject(info) || typeof info.sha !== 'string') throw new SyncError('Đường dẫn file trên GitHub là một thư mục.');
      const inline = info.encoding === 'base64' && typeof info.content === 'string' && info.content !== '';
      return { sha: info.sha, text: inline ? decodeBase64(info.content) : await blobText(info.sha) };
    }

    /** Bản đồng bộ lần trước (để gộp 3 chiều); null nếu GitHub không còn blob đó. */
    async function readBase(sha) {
      const response = await call('GET', `${repoPath}/git/blobs/${sha}`, { raw: true });
      if (response.status === 404) return null;
      if (!response.ok) throw failureFor(response.status);
      return response.text();
    }

    async function writeFile({ content, sha, message }) {
      const response = await call('PUT', filePath, {
        body: { message, content: encodeBase64(content), branch: config.branch, ...(sha ? { sha } : {}) },
      });
      if (response.status === 409 || response.status === 422) throw new SyncError('Máy khác vừa đẩy dữ liệu lên GitHub.', { conflict: true });
      if (!response.ok) throw failureFor(response.status);
      const result = await response.json();
      return result && result.content && result.content.sha;
    }

    return { readFile, readBase, writeFile };
  }

  const exclusive = (task) => (root.AuctionMonitor && root.AuctionMonitor.exclusive ? root.AuctionMonitor.exclusive(task) : task());

  async function readLocalData(now) {
    const { LOCAL_KEYS, SYNC_KEYS, buildBackup } = root.AuctionBackup;
    const [local, sync] = await Promise.all([chrome.storage.local.get(LOCAL_KEYS), chrome.storage.sync.get(SYNC_KEYS)]);
    const backup = buildBackup(local, sync, now);
    return { local: backup.local, sync: backup.sync };
  }

  // Bộ quét Yahoo giữ danh sách trong bộ nhớ rồi ghi đè: lấy dữ liệu về giữa chừng sẽ mất, và lần sau bị coi là đã xoá.
  async function assertNoYahooScan(now) {
    const { yahooScanStatus: scan } = await chrome.storage.local.get('yahooScanStatus');
    if (scan && scan.running && now - scan.updatedAt < SCAN_STALE_MS) {
      throw new SyncError('Đang quét Yahoo Auction, hãy đồng bộ lại khi quét xong.');
    }
  }

  /** Ghi vào storage đúng những khoá mà bản gộp khác bản đang có. */
  async function applyMerged(before, after) {
    const { sameValue } = root.AuctionSyncMerge;
    await Promise.all(
      ['local', 'sync'].map((area) => {
        const keys = new Set([...Object.keys(before[area]), ...Object.keys(after[area])]);
        const changed = {};
        const removed = [];
        keys.forEach((key) => {
          if (!(key in after[area])) removed.push(key);
          else if (!sameValue(before[area][key], after[area][key])) changed[key] = after[area][key];
        });
        return Promise.all([
          Object.keys(changed).length > 0 ? chrome.storage[area].set(changed) : undefined,
          removed.length > 0 ? chrome.storage[area].remove(removed) : undefined,
        ]);
      })
    );
  }

  async function setStatus(patch) {
    const stored = await chrome.storage.local.get(STATUS_KEY);
    await chrome.storage.local.set({ [STATUS_KEY]: { ...(stored[STATUS_KEY] || {}), ...patch } });
  }

  const hasData = (data) => Object.keys(data.local).length + Object.keys(data.sync).length > 0;

  function parseRemote(file, path) {
    const parsed = root.AuctionBackup.parseBackup(file.text);
    if (!parsed.ok) throw new SyncError(`File ${path} trên GitHub không dùng được (${parsed.error}). App không ghi đè file này.`);
    return { local: parsed.local, sync: parsed.sync };
  }

  function parseBase(baseText) {
    const parsed = baseText ? root.AuctionBackup.parseBackup(baseText) : { ok: false };
    return parsed.ok ? { local: parsed.local, sync: parsed.sync } : null;
  }

  /**
   * Một vòng đồng bộ -> { sha, pushed }; pullOnly thì dừng sau khi ghi bản gộp vào máy, không đẩy lên.
   * Ném SyncError (conflict = true nếu thua cuộc đua với máy khác).
   */
  async function attempt(config, fetchImpl, now, pullOnly) {
    const api = github(config, fetchImpl);
    const { mergeBackups, sameData } = root.AuctionSyncMerge;
    const remote = await api.readFile();
    if (!remote && pullOnly) throw new SyncError('Trên GitHub chưa có dữ liệu để lấy về.');
    const status = (await chrome.storage.local.get(STATUS_KEY))[STATUS_KEY] || {};
    const lastSha = SHA_PATTERN.test(status.lastBlobSha || '') ? status.lastBlobSha : '';

    const remoteData = remote ? parseRemote(remote, config.path) : null;
    // Remote không đổi từ lần trước thì chính nó là bản gốc; ngược lại tải bản gốc cũ về (null nếu mất).
    let base = null;
    if (remote && lastSha) base = remote.sha === lastSha ? remoteData : parseBase(await api.readBase(lastSha));

    // Đọc storage rồi ghi bản gộp liền nhau (sau mọi lần chờ mạng) để không đè lên lần quét đang ghi dở.
    const merged = await exclusive(async () => {
      await assertNoYahooScan(now);
      const localData = await readLocalData(now);
      const result = remoteData ? mergeBackups(base, localData, remoteData) : localData;
      await applyMerged(localData, result);
      return result;
    });

    // Bản vừa lấy thành "bản gốc": phần chỉ máy này có vẫn được đẩy ở lần đồng bộ sau.
    if (pullOnly) return { sha: remote.sha, pushed: false };
    if (remoteData && sameData(merged, remoteData)) return { sha: remote.sha, pushed: false };
    if (!hasData(merged)) return { sha: lastSha, pushed: false };
    const content = JSON.stringify(root.AuctionBackup.buildBackup(merged.local, merged.sync, now), null, 2);
    // File lớn quá giới hạn thì lần sau không đọc lại được: dừng trước khi đẩy.
    if (content.length > root.AuctionBackup.MAX_BACKUP_CHARS) throw new SyncError('Dữ liệu quá lớn để đồng bộ. Dọn bớt dữ liệu cũ rồi thử lại.');
    const sha = await api.writeFile({ content, sha: remote ? remote.sha : undefined, message: `sync: ${new Date(now).toISOString()}` });
    return { sha: SHA_PATTERN.test(sha || '') ? sha : '', pushed: true };
  }

  // Bản cũ lưu token ở storage.sync: chuyển sang storage.local (token ở local được giữ nếu đã có).
  async function moveTokenToLocal() {
    const legacy = text((await chrome.storage.sync.get(TOKEN_KEY))[TOKEN_KEY]);
    if (!legacy) return;
    const current = text((await chrome.storage.local.get(TOKEN_KEY))[TOKEN_KEY]);
    if (!current) await chrome.storage.local.set({ [TOKEN_KEY]: legacy });
    await chrome.storage.sync.remove(TOKEN_KEY);
  }

  async function execute({ fetchImpl = (...args) => root.fetch(...args), now = Date.now(), pullOnly = false } = {}) {
    await moveTokenToLocal();
    const [stored, local] = await Promise.all([chrome.storage.sync.get(CONFIG_KEY), chrome.storage.local.get(TOKEN_KEY)]);
    const config = readConfig({ ...stored, [TOKEN_KEY]: local[TOKEN_KEY] });
    // Bấm lấy về là việc chủ động, chạy được cả khi đã tắt tự đồng bộ.
    if (!config.enabled && !pullOnly) return { ok: true, skipped: true };
    if (config.problem) {
      await setStatus({ lastError: config.problem, runningSince: 0 });
      return { ok: false, error: config.problem };
    }
    await setStatus({ runningSince: now });
    try {
      let outcome;
      for (let tries = 1; !outcome; tries += 1) {
        try {
          outcome = await attempt(config, fetchImpl, now, pullOnly);
        } catch (error) {
          if (!(error instanceof SyncError && error.conflict) || tries >= MAX_ATTEMPTS) throw error;
        }
      }
      await setStatus({ lastBlobSha: outcome.sha, lastSyncAt: now, lastError: '', runningSince: 0 });
      return { ok: true, pushed: outcome.pushed };
    } catch (error) {
      const message = friendly(error);
      await setStatus({ lastError: message, runningSince: 0 });
      return { ok: false, error: message };
    }
  }

  const runSync = (options) => enqueue(() => execute(options));
  const runPull = (options) => enqueue(() => execute({ ...options, pullOnly: true }));

  function ensureAlarm() {
    return chrome.alarms.get(ALARM).then((alarm) => {
      if (!alarm) return chrome.alarms.create(ALARM, { periodInMinutes: PERIOD_MIN });
      return undefined;
    });
  }

  function onAlarm(alarm) {
    return alarm.name === ALARM ? runSync() : Promise.resolve();
  }

  root.AuctionGhSync = { runSync, runPull, ensureAlarm, onAlarm, readConfig, ALARM };
})(globalThis);
