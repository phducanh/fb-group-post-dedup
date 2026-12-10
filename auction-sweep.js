'use strict';

// Quét tự động bài đấu giá (chạy trong service worker). Mở một cửa sổ nhỏ, lần lượt mở
// từng nhóm theo dõi (auction.js tự cuộn để lấy bài), rồi từng bài còn hạn (auction.js mở
// hết bình luận để lấy giá cao nhất), xong thì đóng cửa sổ. Cửa sổ phải hiện trên màn hình:
// tab nền hay cửa sổ thu nhỏ bị Chrome ngừng vẽ nên Facebook không tải thêm bài.
// Trạng thái giữ trong storage.session vì service worker có thể bị dừng giữa chừng.
(function (root) {
  const STATE_KEY = 'auctionSweep';
  const STATUS_KEY = 'auctionSweepStatus';
  const AUCTIONS_KEY = 'auctions';
  const GROUPS_KEY = 'auctionGroups';
  const GROUPS_OFFERED_KEY = 'auctionGroupsOffered';
  const SETTINGS_KEYS = ['auctionMaxAgeDays', 'auctionSkipLocked'];
  const { DEFAULT_GROUPS } = globalThis.AuctionCore;
  const WATCHDOG_ALARM = 'auctionSweepWatchdog';
  const STEP_TIMEOUT_MIN = { group: 15, post: 4, search: 3 };
  const SAMPLES_KEY = 'auctionSamples';
  const WATCH_KEY = 'auctionWatch';
  // Lịch sử các lượt quét nhóm (số bài thấy / số bài nhận) để dò bộ đọc bị hỏng.
  const HEALTH_KEY = 'auctionHealth';
  // Quét riêng bài đang theo dõi: bài đã đọc trong chừng này thì không mở lại.
  const WATCHED_FRESH_MS = 90 * 1000;
  // Bài đã xong (hết hạn và đã đọc, mua đứt, bị xoá, đánh dấu xong): { khoá: lúc xong }.
  // Giữ lâu hơn danh sách bài để quét nhóm gặp lại bài cũ cũng không đọc lại.
  const FINISHED_KEY = 'auctionFinished';
  const FINISHED_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
  const MAX_FINISHED = 5000;
  // Bài chưa có id: tối đa chừng này lượt tìm link trong một lượt quét.
  const MAX_SEARCHES_PER_SWEEP = 10;
  const MAX_POSTS_PER_SWEEP = 40;
  // Bài đã kết thúc mở lại để lấy giá chốt: ít hơn trong lượt quét thường, nhiều hơn khi người dùng bấm quét riêng.
  const MAX_FINALS_PER_SWEEP = 20;
  const MAX_FINALS_ON_DEMAND = 60;
  // Mở danh sách lại trong khoảng này thì dùng kết quả vừa quét, không quét lại.
  const FRESH_MS = 10 * 60 * 1000;
  const ENDED_GRACE_MS = 30 * 60 * 1000;
  // Bài đã mở link mà vẫn không đọc được hạn, hoặc đã tìm link mà không ra: mở lại chẳng thêm được gì,
  // chỉ thử lại sau chừng này (có thể Facebook đổi giao diện hoặc bài được sửa).
  const INCOMPLETE_RETRY_MS = 6 * 60 * 60 * 1000;
  const SEND_RETRIES = 5;
  const SEND_RETRY_MS = 2000;
  // Nhật ký từng bước (nhóm nào, thấy bao nhiêu bài, dừng vì sao) để biết vì sao lượt quét ít bài.
  const MAX_LOG_ENTRIES = 100;
  const NO_REPLY_REASON = 'hết giờ chờ, không có phản hồi';
  const NOT_REACHED_REASON = 'không gửi được lệnh tới trang (extension chưa chạy trên trang này)';
  const LOAD_FAILED_REASON = 'trang không tải được';
  // Mất mạng giữa lượt quét: tạm dừng ở bước đang dở, cứ chừng này kiểm tra mạng một lần; có mạng lại
  // thì mở lại đúng bước đó. Mất mạng quá lâu thì dừng hẳn (kết quả 'offline').
  const OFFLINE_ALARM = 'auctionSweepOffline';
  const OFFLINE_CHECK_MIN = 0.5;
  const MAX_OFFLINE_MS = 15 * 60 * 1000;
  // Mạng chập chờn: một bước bị mất mạng quá chừng này lần thì bỏ qua để lượt quét không kẹt mãi.
  const MAX_OFFLINE_RETRIES = 3;
  const PROBE_URL = 'https://www.facebook.com/favicon.ico';
  const PROBE_TIMEOUT_MS = 8000;
  const OFFLINE_PHASE = 'Mất mạng — chờ có mạng lại để quét tiếp…';
  const OFFLINE_REASON = 'mất mạng, chờ có mạng lại để quét lại bước này';
  const OFFLINE_SKIP_REASON = 'mạng chập chờn, bỏ qua bước này';
  const OFFLINE_GIVE_UP_REASON = 'mất mạng quá lâu, dừng quét';

  async function readState() {
    const stored = await chrome.storage.session.get(STATE_KEY);
    return stored[STATE_KEY] || null;
  }

  async function writeState(state) {
    if (state) await chrome.storage.session.set({ [STATE_KEY]: state });
    else await chrome.storage.session.remove(STATE_KEY);
  }

  async function readStatus() {
    const stored = await chrome.storage.local.get(STATUS_KEY);
    return stored[STATUS_KEY] || {};
  }

  async function setStatus(status) {
    await chrome.storage.local.set({ [STATUS_KEY]: { ...status, updatedAt: Date.now() } });
  }

  function logEntry(step, report = {}) {
    const entry = { mode: step.mode, group: step.group, ...report };
    if (step.kind) entry.kind = step.kind;
    if (step.postId) entry.postId = step.postId;
    if (step.anonymous) entry.anonymous = true;
    return entry;
  }

  // Ghi thêm một dòng nhật ký cho bước đang chạy (ghi cả vào trạng thái để trang danh sách đọc được).
  async function logCurrentStep(report) {
    const state = await readState();
    if (!state || !state.running) return;
    const step = state.steps[state.index];
    if (!step) return;
    const log = [...(state.log || []), logEntry(step, report)].slice(-MAX_LOG_ENTRIES);
    await writeState({ ...state, log });
    await setStatus({ running: true, phase: describe(state), progress: progressOf(state), startedAt: state.startedAt, log });
  }

  // Nhóm mặc định mới (vd. nhóm mô hình anime) được thêm một lần vào danh sách nhóm người dùng đã lưu
  // (chạy khi background khởi động).
  async function offerNewGroups() {
    const stored = await chrome.storage.sync.get([GROUPS_KEY, GROUPS_OFFERED_KEY]);
    const offer = root.AuctionCore.offerDefaultGroups(stored[GROUPS_KEY], stored[GROUPS_OFFERED_KEY]);
    if (!offer) return;
    await chrome.storage.sync.set({ [GROUPS_OFFERED_KEY]: offer.offered, ...(offer.groups ? { [GROUPS_KEY]: offer.groups } : {}) });
  }

  async function readGroups() {
    const stored = await chrome.storage.sync.get(GROUPS_KEY);
    const groups = stored[GROUPS_KEY];
    return Array.isArray(groups) && groups.length > 0 ? groups.map(String) : DEFAULT_GROUPS;
  }

  function groupStep(group) {
    return {
      mode: 'group',
      group,
      url: `https://www.facebook.com/groups/${encodeURIComponent(group)}/?sorting_setting=CHRONOLOGICAL`,
    };
  }

  // Bài đang diễn ra (hoặc chưa đọc được hạn): đọc lại nếu lần đọc kỹ gần nhất đã cũ.
  // Bài đã kết thúc: chỉ đọc nếu chưa từng mở qua link lần nào.
  function needsDeepScan(record, now, freshMs = FRESH_MS) {
    const deep = record.deepScannedAt || 0;
    if (record.deadlineAt && record.deadlineAt < now - ENDED_GRACE_MS) return !deep;
    if (!record.deadlineAt && deep) return deep < now - INCOMPLETE_RETRY_MS;
    return deep < now - freshMs;
  }

  function priority(record, now) {
    if (!record.deadlineAt) return [1, -record.updatedAt];
    if (record.deadlineAt < now - ENDED_GRACE_MS) return [2, -record.deadlineAt];
    return [0, record.deadlineAt];
  }

  // Bài không cần mở: chưa có id (chỉ có link tìm kiếm), đã có người mua đứt, đã bị xoá, hoặc bị bỏ qua
  // theo cài đặt (khoá bình luận, đăng quá số ngày tối đa).
  function isWorthOpening(record, groups, settings, now, records, freshMs) {
    if (!record.postId || !groups.includes(record.groupKey)) return false;
    if (root.AuctionCore.isFinished(record, now)) return false;
    return !root.AuctionCore.isExcluded(record, settings, now, records) && needsDeepScan(record, now, freshMs);
  }

  // Ghi thêm các bài vừa xong vào danh sách đã xong, bỏ mục quá cũ. Bài được bỏ đánh dấu
  // xong bằng tay đã được trang danh sách gỡ khỏi đây.
  async function rememberFinished(records, now) {
    const stored = (await chrome.storage.local.get(FINISHED_KEY))[FINISHED_KEY] || {};
    const finished = { ...stored };
    records.forEach((record) => {
      if (!finished[record.key] && root.AuctionCore.isFinished(record, now)) finished[record.key] = now;
    });
    const kept = Object.entries(finished)
      .filter(([, at]) => at >= now - FINISHED_KEEP_MS)
      .sort(([, a], [, b]) => b - a)
      .slice(0, MAX_FINISHED);
    const next = Object.fromEntries(kept);
    if (JSON.stringify(next) !== JSON.stringify(stored)) await chrome.storage.local.set({ [FINISHED_KEY]: next });
    return next;
  }

  // Đọc danh sách, gộp các bản ghi trùng của cùng một bài, và đọc lại mẫu nội dung đã lưu
  // của bài còn thiếu thông tin bằng bộ đọc hiện tại (ghi lại nếu có thay đổi). Bản trả về
  // đã phủ thông tin nhập tay (không ghi phần phủ xuống).
  async function readRecords() {
    const stored = await chrome.storage.local.get([AUCTIONS_KEY, SAMPLES_KEY]);
    const records = stored[AUCTIONS_KEY] || {};
    const samples = stored[SAMPLES_KEY] || {};
    const { dedupeRecords, reparseFromSample, applyManual } = root.AuctionCore;
    const updated = Object.fromEntries(
      Object.entries(records).map(([key, record]) => [key, reparseFromSample(record, samples[key])])
    );
    const deduped = dedupeRecords(updated);
    if (JSON.stringify(deduped) !== JSON.stringify(records)) {
      await chrome.storage.local.set({ [AUCTIONS_KEY]: deduped });
    }
    const view = Object.values(deduped).map(applyManual);
    await rememberFinished(view, Date.now());
    return Object.fromEntries(view.map((record) => [record.key, record]));
  }

  async function readFinished() {
    return (await chrome.storage.local.get(FINISHED_KEY))[FINISHED_KEY] || {};
  }

  // Bài chưa có id (chỉ có link tìm kiếm trong nhóm): mở trang tìm kiếm để lấy link thật.
  async function searchSteps(groups, now) {
    const settings = root.AuctionCore.readSettings(await chrome.storage.sync.get(SETTINGS_KEYS));
    const records = Object.values(await readRecords());
    return records
      .filter(
        (record) =>
          !record.postId &&
          (record.searchedAt || 0) < now - INCOMPLETE_RETRY_MS &&
          groups.includes(record.groupKey) &&
          !root.AuctionCore.isFinished(record, now) &&
          !root.AuctionCore.isExcluded(record, settings, now, records)
      )
      .slice(0, MAX_SEARCHES_PER_SWEEP)
      .map((record) => ({ mode: 'search', kind: 'search', key: record.key, group: record.groupKey, url: record.url }));
  }

  // kind: 'known' = bài đã có trong danh sách, mở link để cập nhật trạng thái mới nhất;
  // 'new' = bài vừa tìm thấy khi quét nhóm. skipKeys: bài đã mở trong lượt quét này.
  async function postSteps(groups, now, kind, skipKeys = [], { onlyKeys = null, freshMs, unreadOnly = false } = {}) {
    const settings = root.AuctionCore.readSettings(await chrome.storage.sync.get(SETTINGS_KEYS));
    const records = Object.values(await readRecords());
    const finished = await readFinished();
    return records
      .filter(
        (record) =>
          !skipKeys.includes(record.key) &&
          !finished[record.key] &&
          (!onlyKeys || onlyKeys.includes(record.key)) &&
          !(unreadOnly && record.deepScannedAt) &&
          isWorthOpening(record, groups, settings, now, records, freshMs)
      )
      .sort((a, b) => {
        const [rankA, keyA] = priority(a, now);
        const [rankB, keyB] = priority(b, now);
        return rankA - rankB || keyA - keyB;
      })
      .slice(0, MAX_POSTS_PER_SWEEP)
      .map((record) => ({
        mode: 'post',
        kind,
        key: record.key,
        group: record.groupKey,
        postId: record.postId,
        url: record.url,
      }));
  }

  // Bài đã kết thúc mà giá đọc trước hạn: mở lại để lấy giá chốt, bài kết thúc lâu nhất trước (sắp bị dọn
  // khỏi danh sách). Không áp cài đặt bỏ qua của lượt quét: người bán hay khoá bình luận khi phiên đã xong.
  // retryFailed: người dùng bấm quét riêng thì thử lại cả bài vừa mở mà không đọc được.
  async function finalSteps(groups, now, { skipKeys = [], limit = MAX_FINALS_PER_SWEEP, retryFailed = false } = {}) {
    const records = Object.values(await readRecords());
    return records
      .filter(
        (record) =>
          !skipKeys.includes(record.key) &&
          groups.includes(record.groupKey) &&
          (retryFailed || (record.finalTriedAt || 0) < now - INCOMPLETE_RETRY_MS) &&
          root.AuctionCore.needsFinalScan(record, now)
      )
      .sort((a, b) => a.deadlineAt - b.deadlineAt)
      .slice(0, limit)
      .map((record) => ({
        mode: 'post',
        kind: 'final',
        key: record.key,
        group: record.groupKey,
        postId: record.postId,
        url: record.url,
      }));
  }

  // Bước quét nhóm mang theo id các bài đã có (kể cả bài đã xong mà đã bị xoá khỏi danh
  // sách) để auction.js bỏ qua và biết lúc thôi cuộn.
  async function groupSteps(groups) {
    const records = Object.values(await readRecords());
    const finishedKeys = Object.keys(await readFinished());
    return groups.map((group) => ({
      ...groupStep(group),
      knownIds: [
        ...new Set([
          ...records
            .filter((record) => record.groupKey === group && /^\d+$/.test(record.postId || ''))
            .map((record) => record.postId),
          ...finishedKeys
            .filter((key) => key.startsWith(`${group}:`))
            .map((key) => key.slice(group.length + 1))
            .filter((postId) => /^\d+$/.test(postId)),
        ]),
      ],
    }));
  }

  const PHASES = {
    known: 'Đang làm mới bài cũ',
    final: 'Đang lấy giá chốt',
    search: 'Đang bổ sung link thiếu',
    group: 'Đang cuộn nhóm tìm bài mới',
    new: 'Đang đọc chi tiết bài mới',
  };

  const PROGRESS_LABELS = {
    known: 'Làm mới bài cũ',
    final: 'Lấy giá chốt',
    search: 'Bổ sung link thiếu',
    group: 'Cuộn nhóm tìm bài mới',
    new: 'Đọc chi tiết bài mới',
  };

  const kindOf = (step) => (step.mode === 'group' ? 'group' : step.kind);

  // Tiến độ chi tiết cho popup trạng thái: bước hiện tại và mỗi loại bước đã xong bao nhiêu.
  function progressOf(state) {
    const step = state.steps[state.index];
    const kinds = [...new Set(state.steps.map(kindOf))];
    const byKind = kinds.map((kind) => ({
      kind,
      label: PROGRESS_LABELS[kind] || kind,
      done: state.steps.slice(0, state.index).filter((item) => kindOf(item) === kind).length,
      total: state.steps.filter((item) => kindOf(item) === kind).length,
    }));
    const current = step
      ? { mode: step.mode, kind: kindOf(step), group: step.group, postId: step.postId || null, url: step.url }
      : null;
    return { index: state.index, total: state.steps.length, current, byKind };
  }

  function describe(state) {
    const step = state.steps[state.index];
    const kind = step.mode === 'group' ? 'group' : step.kind;
    const sameKind = state.steps.filter((item) => (item.mode === 'group' ? 'group' : item.kind) === kind);
    return `${PHASES[kind]} ${sameKind.indexOf(step) + 1}/${sameKind.length}`;
  }

  async function readWatchedKeys() {
    const watch = (await chrome.storage.local.get(WATCH_KEY))[WATCH_KEY] || {};
    return Object.keys(watch);
  }

  // Loại bước người dùng chọn chạy được; kinds = null là chạy đủ mọi loại.
  const wants = (kinds, kind) => !kinds || kinds.includes(kind);

  // Chọn đủ mọi loại bước thì là lượt quét thường (null).
  function pickKinds(requested) {
    const picked = Object.keys(PHASES).filter((kind) => requested.includes(kind));
    return picked.length === Object.keys(PHASES).length ? null : picked;
  }

  // Các bước của một lượt quét. watchedOnly: chỉ mở lại bài đang theo dõi (nhanh, dùng khi
  // sắp hết hạn); ngược lại cập nhật bài đã có, lấy giá chốt bài vừa xong, tìm link, rồi quét nhóm.
  async function buildSteps(groups, watchedOnly, kinds) {
    const now = Date.now();
    if (watchedOnly) {
      return postSteps(groups, now, 'known', [], { onlyKeys: await readWatchedKeys(), freshMs: WATCHED_FRESH_MS });
    }
    // Cập nhật bài đã có qua link trước, rồi mới quét nhóm để tìm bài mới.
    const known = wants(kinds, 'known') ? await postSteps(groups, now, 'known') : [];
    const finals = wants(kinds, 'final') ? await finalSteps(groups, now, { skipKeys: known.map((step) => step.key) }) : [];
    const searches = wants(kinds, 'search') ? await searchSteps(groups, now) : [];
    const feeds = wants(kinds, 'group') ? await groupSteps(groups) : [];
    return [...known, ...finals, ...searches, ...feeds];
  }

  // Bài mới cần đọc kỹ. Không chọn cập nhật bài đã có thì chỉ đọc bài chưa mở lần nào.
  function newSteps(groups, now, skipKeys, kinds) {
    return postSteps(groups, now, 'new', skipKeys, { unreadOnly: !wants(kinds, 'known') });
  }

  // Mở cửa sổ quét và bắt đầu chạy các bước. watchedOnly: lượt quét riêng vài bài, không có bước
  // tìm bài mới sau đó. single: người dùng tải lại đúng một bài. partial: chỉ quét các nhóm trong `groups`
  // hoặc các loại bước trong `kinds` (người dùng chọn), hoặc chỉ lấy giá chốt. Cả single lẫn partial đều không tính là một lượt quét đủ.
  // App desktop mở được cửa sổ phiên trống (không đăng nhập) để đọc bài mà không dùng tài khoản.
  const canAnonymous = () => Boolean(chrome.windows.supportsAnonymous);

  const prepareStep = (step, streak) => (canAnonymous() ? root.AuctionAnon.prepare(step, streak) : step);

  // Mở trang của bước hiện tại. Đổi giữa ẩn danh và tài khoản thì phải đổi cửa sổ: mở cửa sổ mới và
  // ghi lại trước khi đóng cửa sổ cũ, để việc đóng không bị hiểu là người dùng dừng quét.
  async function openStep(state) {
    const step = state.steps[state.index];
    const anonymous = Boolean(step.anonymous);
    try {
      if (anonymous === Boolean(state.anonymous)) {
        await writeState({ ...state, stepStarted: false });
        await chrome.tabs.update(state.tabId, { url: step.url });
        return;
      }
      const win = await root.AuctionSweepWindow.open(step.url, { anonymous, focused: false });
      const current = await readState();
      if (!current || !current.running) return root.AuctionSweepWindow.close(win.id);
      await writeState({ ...current, windowId: win.id, tabId: win.tabs[0].id, anonymous, stepStarted: false });
      await root.AuctionSweepWindow.close(state.windowId);
    } catch (_error) {
      await finish('stopped');
    }
  }

  // Đọc ẩn danh không được: mở lại đúng bước đó bằng tài khoản.
  async function retryWithAccount(outcome, reason) {
    const state = await readState();
    if (!state || !state.running) return;
    await chrome.alarms.clear(WATCHDOG_ALARM);
    await root.AuctionAnon.remember(state.steps[state.index].group, outcome);
    const log = withLogLine(state, `ẩn danh: ${reason}, đọc lại bằng tài khoản`);
    const steps = state.steps.map((step, index) => (index === state.index ? { ...step, anonymous: false } : step));
    // stepStarted giữ true trong lúc nghỉ để trang ẩn danh tải lại không làm bước chạy trên cửa sổ cũ.
    await writeState({ ...state, steps, log, stepStarted: true, anonStreak: (state.anonStreak || 0) + 1 });
    await pauseBetweenSteps();
    const current = await readState();
    if (!current || !current.running) return;
    if (!(await isOnline())) return pauseOffline();
    await openStep(current);
  }

  async function launch(steps, { auto = false, watchedOnly = false, single = false, groups = null, kinds = null, finalOnly = false, postsAdded = watchedOnly } = {}) {
    if (canAnonymous()) root.AuctionAnon.checkAccess();
    const first = await prepareStep(steps[0], 0);
    const anonymous = Boolean(first.anonymous);
    const win = await root.AuctionSweepWindow.open(first.url, { anonymous, focused: !auto });
    const state = {
      running: true,
      windowId: win.id,
      tabId: win.tabs[0].id,
      anonymous,
      steps: [first, ...steps.slice(1)],
      index: 0,
      watchedOnly,
      single,
      partial: Boolean(groups) || Boolean(kinds) || finalOnly,
      groups,
      kinds,
      postsAdded,
      stepStarted: false,
      startedAt: Date.now(),
      log: [],
    };
    await writeState(state);
    await setStatus({ running: true, phase: 'Đang mở Facebook…', progress: progressOf(state), single, startedAt: state.startedAt, log: [] });
    return { ok: true, running: true };
  }

  // Các nhóm được chọn còn nằm trong danh sách theo dõi (giữ thứ tự của danh sách).
  // Chọn đủ mọi nhóm thì là lượt quét thường (null).
  function pickGroups(tracked, requested) {
    const picked = tracked.filter((group) => requested.includes(group));
    return picked.length === tracked.length ? null : picked;
  }

  // auto: do extension tự bắt đầu (quét nền) nên không giành focus của người dùng.
  // groups: chỉ quét các nhóm này; không truyền thì quét mọi nhóm theo dõi.
  // kinds: chỉ chạy các loại bước này (xem PHASES); không truyền thì chạy đủ.
  async function start({ force = false, auto = false, watchedOnly = false, groups: requested = null, kinds: requestedKinds = null } = {}) {
    const current = await readState();
    if (current && current.running) return requested || requestedKinds ? { ok: false, reason: 'busy' } : { ok: true, running: true };
    const status = await readStatus();
    const isFresh = status.result !== 'offline' && status.finishedAt > Date.now() - FRESH_MS;
    if (!force && !status.single && !status.partial && isFresh) return { ok: true, skipped: true };
    // Quét nền lúc mất mạng chỉ mở cửa sổ để chờ: bỏ qua, lần kiểm tra sau tự thử lại.
    if (auto && !(await isOnline())) return { ok: true, skipped: true, reason: 'offline' };

    const tracked = await readGroups();
    const chosen = requested ? pickGroups(tracked, requested) : null;
    if (chosen && chosen.length === 0) return { ok: false, reason: 'no-group' };
    const kinds = requestedKinds && !watchedOnly ? pickKinds(requestedKinds) : null;
    if (kinds && kinds.length === 0) return { ok: false, reason: 'no-step' };
    const groups = chosen || tracked;
    const planned = await buildSteps(groups, watchedOnly, kinds);
    // Không có bước nào chạy trước thì đọc bài mới ngay; còn không advance() thêm ở cuối lượt.
    const readNow = planned.length === 0 && !watchedOnly && wants(kinds, 'new');
    const steps = readNow ? await newSteps(groups, Date.now(), [], kinds) : planned;
    if (steps.length === 0) return { ok: true, skipped: true };
    const postsAdded = watchedOnly || readNow || !wants(kinds, 'new');
    return launch(steps, { auto, watchedOnly, groups: chosen, kinds, postsAdded });
  }

  // Tải lại đúng một bài theo yêu cầu của người dùng: mở link bài và đọc lại giá, hạn, bình luận.
  // Bỏ qua mọi bộ lọc của lượt quét (đã đọc gần đây, đã xong, khoá bình luận, quá số ngày) vì
  // người dùng chủ động chọn bài này. Đang có lượt quét khác thì từ chối thay vì chen vào.
  async function reloadPost(key) {
    const current = await readState();
    if (current && current.running) return { ok: false, reason: 'busy' };
    const record = (await readRecords())[key];
    if (!record) return { ok: false, reason: 'unknown' };
    if (!record.postId || !record.url) return { ok: false, reason: 'no-link' };
    const step = { mode: 'post', kind: 'known', key: record.key, group: record.groupKey, postId: record.postId, url: record.url };
    return launch([step], { watchedOnly: true, single: true });
  }

  // Quét riêng giá chốt của các bài đã kết thúc (nút ở trang Lịch sử giá).
  async function startFinal() {
    const current = await readState();
    if (current && current.running) return { ok: false, reason: 'busy' };
    const steps = await finalSteps(await readGroups(), Date.now(), { limit: MAX_FINALS_ON_DEMAND, retryFailed: true });
    if (steps.length === 0) return { ok: true, skipped: true };
    return launch(steps, { watchedOnly: true, finalOnly: true });
  }

  // Ghi số bài thấy / số bài nhận của cả lượt quét nhóm để dò bộ đọc bị hỏng.
  async function recordHealth(state) {
    const groupLog = (state.log || []).filter((entry) => entry.mode === 'group' && entry.postRoots !== undefined);
    if (state.watchedOnly || state.partial || groupLog.length === 0) return;
    const roots = groupLog.reduce((sum, entry) => sum + entry.postRoots, 0);
    const seen = groupLog.reduce((sum, entry) => sum + entry.seen, 0);
    const stored = (await chrome.storage.local.get(HEALTH_KEY))[HEALTH_KEY] || [];
    const next = root.AuctionAlerts.recordSweepHealth(stored, { roots, seen, at: Date.now() });
    await chrome.storage.local.set({ [HEALTH_KEY]: next });
  }

  async function finish(result) {
    const state = await readState();
    if (state && result === 'done') await recordHealth(state);
    await writeState(null);
    await clearAlarms();
    if (state) await root.AuctionSweepWindow.close(state.windowId);
    await setStatus({
      running: false,
      result,
      single: Boolean(state && state.single),
      partial: Boolean(state && state.partial),
      startedAt: state ? state.startedAt : undefined,
      // Xong trọn lượt thì mọi bước đều đã chạy; dừng giữa chừng thì giữ bước đang dở.
      progress: state ? progressOf(result === 'done' ? { ...state, index: state.steps.length } : state) : undefined,
      finishedAt: Date.now(),
      log: state ? state.log || [] : [],
    });
  }

  async function sendRun(state) {
    const step = state.steps[state.index];
    for (let attempt = 0; attempt < SEND_RETRIES; attempt += 1) {
      try {
        await chrome.tabs.sendMessage(state.tabId, { type: 'auctionSweepRun', ...step });
        return true;
      } catch (_error) {
        // Content script chưa sẵn sàng (trang vừa tải xong): thử lại sau chút.
        await new Promise((resolve) => setTimeout(resolve, SEND_RETRY_MS));
      }
    }
    return false;
  }

  async function runStep(state) {
    const step = state.steps[state.index];
    await writeState({ ...state, stepStarted: true });
    await chrome.alarms.create(WATCHDOG_ALARM, { delayInMinutes: STEP_TIMEOUT_MIN[step.mode] });
    // currentKey: bài đang được mở/quét lại, để giao diện đánh dấu đúng dòng trong danh sách.
    await setStatus({
      running: true,
      phase: describe(state),
      progress: progressOf(state),
      currentKey: step.mode === 'group' ? null : step.key,
      startedAt: state.startedAt,
      log: state.log || [],
    });
    if (!(await sendRun(state))) await skipOrPause(NOT_REACHED_REASON);
  }

  async function clearAlarms() {
    await chrome.alarms.clear(WATCHDOG_ALARM);
    await chrome.alarms.clear(OFFLINE_ALARM);
  }

  // Có mạng tới Facebook không. navigator.onLine báo sai khi còn Wi-Fi mà mất internet, nên thử tải
  // một tệp nhỏ của Facebook (no-cors: chỉ cần kết nối được, không đọc nội dung). Môi trường không
  // có fetch thì coi như có mạng để không chặn quét.
  async function isOnline() {
    if (root.navigator && root.navigator.onLine === false) return false;
    if (typeof root.fetch !== 'function') return true;
    const signal = root.AbortSignal && root.AbortSignal.timeout ? root.AbortSignal.timeout(PROBE_TIMEOUT_MS) : undefined;
    try {
      await root.fetch(PROBE_URL, { method: 'HEAD', mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal });
      return true;
    } catch (_error) {
      // Lỗi mạng hoặc quá giờ chờ: chính là dấu hiệu mất mạng.
      return false;
    }
  }

  // Bước không chạy được hoặc không trọn vẹn: nếu do mất mạng thì tạm dừng chờ mạng để quét lại
  // bước này, còn mạng thì ghi lý do rồi sang bước sau như trước.
  async function skipOrPause(reason) {
    if (!(await isOnline())) return pauseOffline();
    const state = await readState();
    if (state && state.running && state.steps[state.index].anonymous) return retryWithAccount('incomplete', reason);
    await logCurrentStep({ reason });
    return advance();
  }

  function withLogLine(state, reason) {
    const line = logEntry(state.steps[state.index], { reason });
    return [...(state.log || []), line].slice(-MAX_LOG_ENTRIES);
  }

  // Giữ nguyên bước đang dở, hẹn kiểm tra lại mạng. stepStarted = true để trang lỗi tải xong
  // trong lúc chờ không làm bước chạy.
  async function pauseOffline() {
    const state = await readState();
    if (!state || !state.running) return;
    const retries = (state.offlineRetries || 0) + 1;
    if (retries > MAX_OFFLINE_RETRIES) {
      await logCurrentStep({ reason: OFFLINE_SKIP_REASON });
      return advance();
    }
    const log = state.paused ? state.log || [] : withLogLine(state, OFFLINE_REASON);
    const offlineSince = state.offlineSince || Date.now();
    await writeState({ ...state, paused: true, stepStarted: true, offlineSince, offlineRetries: retries, log });
    await chrome.alarms.clear(WATCHDOG_ALARM);
    await chrome.alarms.create(OFFLINE_ALARM, { delayInMinutes: OFFLINE_CHECK_MIN });
    await setStatus({
      running: true,
      phase: OFFLINE_PHASE,
      offline: true,
      offlineSince,
      progress: progressOf(state),
      startedAt: state.startedAt,
      log,
    });
  }

  async function resumeAfterOffline(state) {
    await writeState({ ...state, paused: false, offlineSince: null, stepStarted: false });
    await setStatus({
      running: true,
      phase: describe(state),
      progress: progressOf(state),
      startedAt: state.startedAt,
      log: state.log || [],
    });
    try {
      await chrome.tabs.update(state.tabId, { url: state.steps[state.index].url });
    } catch (_error) {
      // Cửa sổ quét đã bị đóng trong lúc chờ mạng.
      await finish('stopped');
    }
  }

  async function checkConnection() {
    const state = await readState();
    if (!state || !state.running || !state.paused) return;
    if (await isOnline()) return resumeAfterOffline(state);
    if (Date.now() - state.offlineSince >= MAX_OFFLINE_MS) {
      await writeState({ ...state, log: withLogLine(state, OFFLINE_GIVE_UP_REASON) });
      return finish('offline');
    }
    await chrome.alarms.create(OFFLINE_ALARM, { delayInMinutes: OFFLINE_CHECK_MIN });
  }

  // Nghỉ ngẫu nhiên giữa hai bước theo "tốc độ quét" (auctionPace) để không mở trang dồn dập;
  // mặc định 'fast' = không nghỉ (như trước đây).
  async function pauseBetweenSteps() {
    const { auctionPace } = await chrome.storage.sync.get('auctionPace');
    const ms = root.AuctionAlerts.stepDelayMs(auctionPace);
    if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function advance() {
    const state = await readState();
    if (!state || !state.running) return;
    await chrome.alarms.clear(WATCHDOG_ALARM);

    const steps = [...state.steps];
    let { postsAdded } = state;
    const index = state.index + 1;
    // Quét xong các nhóm mới biết bài mới nào cần đọc kỹ; bài đã mở ở đầu lượt thì bỏ qua.
    if (index >= steps.length && !postsAdded) {
      const opened = steps.filter((step) => step.mode === 'post').map((step) => step.key);
      steps.push(...(await newSteps(state.groups || (await readGroups()), Date.now(), opened, state.kinds)));
      postsAdded = true;
    }
    if (index >= steps.length) return finish('done');

    steps[index] = await prepareStep(steps[index], state.anonStreak || 0);
    await writeState({ ...state, steps, index, postsAdded, stepStarted: false, offlineRetries: 0 });
    await pauseBetweenSteps();
    // Người dùng có thể đã dừng quét trong lúc nghỉ.
    const current = await readState();
    if (!current || !current.running) return;
    // Mất mạng thì khỏi mở trang (chỉ ra trang lỗi): chờ có mạng rồi mới mở.
    if (!(await isOnline())) return pauseOffline();
    await openStep(current);
  }

  async function onTabUpdated(tabId, info) {
    if (info.status === 'loading' && root.AuctionSweepWindow.canZoom()) {
      const loading = await readState();
      if (loading && loading.running && loading.tabId === tabId) await root.AuctionSweepWindow.zoom(tabId);
      return;
    }
    if (info.status !== 'complete') return;
    const state = await readState();
    if (!state || !state.running || state.tabId !== tabId) return;
    // Cửa sổ ẩn danh bị đưa về trang đăng nhập, có thể cả sau khi bước đã chạy.
    if (info.loginWall) {
      if (state.paused || !state.steps[state.index].anonymous) return;
      return retryWithAccount('blocked', 'bị đòi đăng nhập');
    }
    // Chưa đổi sang cửa sổ đúng cho bước này (đang nghỉ giữa hai bước): không chạy trên cửa sổ cũ.
    if (state.stepStarted || Boolean(state.steps[state.index].anonymous) !== Boolean(state.anonymous)) return;
    // loadFailed: app desktop báo trang không tải được (Chrome thì hiện trang lỗi, gửi lệnh sẽ thất bại).
    if (info.loadFailed) {
      await writeState({ ...state, stepStarted: true });
      return skipOrPause(LOAD_FAILED_REASON);
    }
    await runStep(state);
  }

  // Link bài báo "nội dung không hiển thị": bài đã bị xoá hoặc ẩn, coi như đã kết thúc.
  async function markUnavailable(key) {
    const stored = (await chrome.storage.local.get(AUCTIONS_KEY))[AUCTIONS_KEY] || {};
    if (!stored[key]) return;
    const now = Date.now();
    const record = { ...stored[key], unavailable: true, deepScannedAt: now, updatedAt: now };
    await chrome.storage.local.set({ [AUCTIONS_KEY]: { ...stored, [key]: record } });
  }

  // Đã mở trang tìm kiếm cho bài này: nếu vẫn chưa có link thì chưa tìm lại ngay.
  // Bản tạm đã được thay bằng bản có link thật thì khoá cũ không còn, bỏ qua.
  async function markSearched(key) {
    const stored = (await chrome.storage.local.get(AUCTIONS_KEY))[AUCTIONS_KEY] || {};
    if (!stored[key]) return;
    const record = { ...stored[key], searchedAt: Date.now() };
    await chrome.storage.local.set({ [AUCTIONS_KEY]: { ...stored, [key]: record } });
  }

  // Đã mở bài để lấy giá chốt: nếu không đọc được thì chưa mở lại ngay.
  async function markFinalTried(key) {
    const stored = (await chrome.storage.local.get(AUCTIONS_KEY))[AUCTIONS_KEY] || {};
    if (!stored[key]) return;
    const record = { ...stored[key], finalTriedAt: Date.now() };
    await chrome.storage.local.set({ [AUCTIONS_KEY]: { ...stored, [key]: record } });
  }

  // Chỉ tab quét do extension mở mới được báo xong bước.
  async function onStepDone(sender, message = {}) {
    const state = await readState();
    if (!state || !sender.tab || sender.tab.id !== state.tabId) return { ok: false };
    // Đang chờ mạng thì bước này sẽ được quét lại: bỏ qua báo cáo đến muộn.
    if (state.paused) return { ok: true };
    // Mất mạng giữa bước (trang tải dở, không cuộn thêm được): không tin kết quả, quét lại bước này
    // khi có mạng, và không đánh dấu bài bị xoá / đã tìm link.
    if (!(await isOnline())) {
      await pauseOffline();
      return { ok: true };
    }
    const step = state.steps[state.index];
    // Đang đổi cửa sổ để đọc lại bằng tài khoản: báo cáo muộn của cửa sổ ẩn danh không tính.
    if (step && Boolean(step.anonymous) !== Boolean(state.anonymous)) return { ok: true };
    if (step && step.anonymous) {
      // Người chưa đăng nhập không thấy bài chưa chắc là bài đã bị xoá: không đánh dấu, đọc lại.
      const problem = message.unavailable ? { kind: 'blocked', reason: 'không thấy bài' } : message.anonymousProblem;
      if (problem) {
        await retryWithAccount(problem.kind, problem.reason);
        return { ok: true };
      }
      await root.AuctionAnon.remember(step.group, 'ok');
      await writeState({ ...state, anonStreak: 0 });
    }
    if (message.unavailable && step && step.mode === 'post') await markUnavailable(step.key);
    if (step && step.mode === 'search') await markSearched(step.key);
    if (step && step.kind === 'final') await markFinalTried(step.key);
    await logCurrentStep(message.report || {});
    await advance();
    return { ok: true };
  }

  async function onWindowRemoved(windowId) {
    const state = await readState();
    if (!state || state.windowId !== windowId) return;
    await writeState(null);
    await clearAlarms();
    await setStatus({
      running: false,
      result: 'stopped',
      startedAt: state.startedAt,
      finishedAt: Date.now(),
      log: state.log || [],
    });
  }

  async function onAlarm(alarm) {
    if (alarm.name === OFFLINE_ALARM) return checkConnection();
    if (alarm.name !== WATCHDOG_ALARM) return;
    await skipOrPause(NO_REPLY_REASON);
  }

  // Trạng thái đang quét nằm trong bộ nhớ (storage.session) còn cờ "đang quét" nằm trên đĩa: nếu app
  // thoát hoặc trình duyệt khởi động lại giữa chừng thì cờ kẹt ở "đang quét" mãi, giao diện báo quét
  // dở và quét nền không bao giờ chạy. Gọi lúc khởi động: có cờ mà không còn trạng thái thì đóng cờ lại.
  async function recoverInterrupted() {
    const state = await readState();
    if (state && state.running) return;
    const status = await readStatus();
    if (!status.running) return;
    await chrome.storage.local.set({
      [STATUS_KEY]: { ...status, running: false, result: 'stopped', finishedAt: status.updatedAt || Date.now() },
    });
  }

  async function stop() {
    await finish('stopped');
    return { ok: true };
  }

  root.AuctionSweep = { offerNewGroups, start, startFinal, reloadPost, stop, recoverInterrupted, onStepDone, onTabUpdated, onWindowRemoved, onAlarm, needsDeepScan };
})(globalThis);
