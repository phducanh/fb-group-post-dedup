'use strict';

// Gộp 3 chiều dữ liệu đồng bộ giữa hai máy: `base` là bản đồng bộ lần trước, `local` là bản trên máy này,
// `remote` là bản trên GitHub. Chỉ bên nào đổi so với base thì mới được áp (kể cả xoá); cả hai cùng đổi một
// mục thì giữ bản local. Hàm thuần: không đọc storage, không sửa đầu vào.
(function (root) {
  // Khoá dạng bản đồ { id: bản ghi }: gộp theo từng id.
  const MAP_KEYS = new Set([
    'auctions', 'auctionFinished', 'auctionWatch', 'auctionHistory', 'auctionMyBids',
    'saleListings', 'saleAnalyses', 'auctionSamples', 'auctionSkipped', 'auctionAiCache', 'yahooAuctions',
  ]);
  // Khoá dạng bản đồ { id: [điểm giá] }: cùng quy tắc, nhưng cùng đổi thì hợp các điểm.
  const POINT_LOG_KEYS = new Set(['auctionPriceLog']);
  // Khoá dạng danh sách: gộp như tập hợp, thêm/bớt của mỗi bên đều được áp.
  const LIST_KEYS = new Set(['auctionHiddenAuthors', 'auctionGroups', 'auctionKeywords', 'auctionDeals', 'authorAllowlist']);

  // Các mốc "đã báo rồi" { loại: { id: lúc báo } }: gộp theo từng id để máy kia không báo lại.
  const ALERT_STATE_KEY = 'auctionAlertState';
  // Chỉ bản app mới ghi các khoá này: file thiếu chúng (máy chưa cập nhật đẩy lên) không có nghĩa là đã xoá.
  const KEEP_KEYS = new Set([
    'auctionAiUsage', 'auctionAiStatus', 'auctionHealth', 'auctionAutoSweepLog', 'auctionAi',
    'auctionsHideEnded', 'auctionsSort', 'auctionsAutoSweep',
    'enabled', 'mode', 'threshold', 'sameAuthorOnly', 'rememberSeen', 'showBlockButton', 'blockWithoutConfirm', 'logBlocked',
  ]);
  // Công tắc bật đồng bộ là của riêng từng máy.
  const GH_SYNC_KEY = 'auctionGhSync';

  function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') {
      return `{${Object.keys(value)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
        .join(',')}}`;
    }
    return JSON.stringify(value) ?? 'undefined';
  }

  const same = (a, b) => canonical(a) === canonical(b);
  // Dữ liệu là JSON thuần; không dùng structuredClone vì vm của app desktop không có.
  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

  /** Bên nào đổi so với base thì lấy; cả hai đổi thì lấy bên `onConflict` (mặc định local). */
  function pick(base, local, remote, onConflict) {
    if (same(local, remote)) return local;
    if (same(local, base)) return remote;
    if (same(remote, base)) return local;
    return onConflict(local, remote);
  }

  // Cả hai cùng đổi mà một bên là xoá: giữ bản còn dữ liệu thay vì làm mất.
  const preferLocal = (local, remote) => (local === undefined ? remote : local);

  function mergePointLists(local, remote) {
    if (local === undefined || remote === undefined) return preferLocal(local, remote);
    const seen = new Set();
    return [...local, ...remote]
      .filter((point) => {
        const id = canonical(point);
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .sort((a, b) => a[0] - b[0]);
  }

  function mergeMap(base, local, remote, onConflict) {
    const ids = new Set([...Object.keys(local || {}), ...Object.keys(remote || {})]);
    const result = {};
    ids.forEach((id) => {
      const value = pick((base || {})[id], (local || {})[id], (remote || {})[id], onConflict);
      if (value !== undefined) result[id] = clone(value);
    });
    return result;
  }

  function mergeList(base, local, remote, identity = canonical) {
    const inBase = new Set((base || []).map(identity));
    const inLocal = new Set((local || []).map(identity));
    const inRemote = new Set((remote || []).map(identity));
    const removed = (id) => inBase.has(id) && (!inLocal.has(id) || !inRemote.has(id));
    const seen = new Set();
    return [...(local || []), ...(remote || [])]
      .filter((item) => {
        const id = identity(item);
        if (removed(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .map(clone);
  }

  // Nhật ký: gộp theo danh tính từng mục, xếp theo thời gian và giữ giới hạn như nơi ghi ra
  // (auction-alerts.js, core.js: appendBlocked và PERSIST_DEFAULTS).
  const LOG_RULES = {
    auctionNotifications: { identity: canonical, arrange: (list) => list.sort((a, b) => b.at - a.at).slice(0, 200) },
    blockedLog: { identity: (item) => item.profileUrl || item.name, arrange: (list) => list.sort((a, b) => b.at - a.at).slice(0, 200) },
    seenPosts: { identity: (item) => item.identity, arrange: (list) => list.sort((a, b) => a.seenAt - b.seenAt).slice(-500) },
  };

  // Bộ đếm trong ngày { date: 'yyyy-mm-dd', hidden }: lấy ngày mới hơn, cùng ngày thì lấy số lớn hơn.
  function mergeDaily(local, remote) {
    if (local.date !== remote.date) return local.date > remote.date ? local : remote;
    return local.hidden >= remote.hidden ? local : remote;
  }

  // Kho giá đã bán { samples: { id: mẫu }, fetchedAt: { từ khoá: lúc tra } }.
  function mergeMarket(base, local, remote) {
    const newest = (a, b) => (a === undefined || b === undefined ? preferLocal(a, b) : Math.max(a, b));
    return {
      samples: mergeMap(base && base.samples, local.samples, remote.samples, preferLocal),
      fetchedAt: mergeMap(base && base.fetchedAt, local.fetchedAt, remote.fetchedAt, newest),
    };
  }

  const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

  function mergeAlertState(base, local, remote) {
    const names = new Set([...Object.keys(local), ...Object.keys(remote)]);
    const result = {};
    names.forEach((name) => {
      const before = (base || {})[name];
      const isNested = isPlainObject(local[name]) && isPlainObject(remote[name]);
      const value = isNested ? mergeMap(before, local[name], remote[name], preferLocal) : pick(before, local[name], remote[name], preferLocal);
      if (value !== undefined) result[name] = clone(value);
    });
    return result;
  }

  function mergeGhSync(base, local, remote) {
    if (local === undefined || remote === undefined) return clone(preferLocal(local, remote));
    const merged = clone(pick(base, local, remote, preferLocal));
    return { ...merged, enabled: local.enabled === true };
  }

  function mergeValue(key, base, local, remote) {
    if (key === GH_SYNC_KEY) return mergeGhSync(base, local, remote);
    if (key === ALERT_STATE_KEY) {
      if (local === undefined || remote === undefined) return clone(preferLocal(local, remote));
      return mergeAlertState(base, local, remote);
    }
    if (LOG_RULES[key]) {
      if (local === undefined || remote === undefined) return clone(preferLocal(local, remote));
      const { identity, arrange } = LOG_RULES[key];
      return arrange(mergeList(base, local, remote, identity));
    }
    if (key === 'yahooMarket') {
      if (local === undefined || remote === undefined) return clone(preferLocal(local, remote));
      return mergeMarket(base, local, remote);
    }
    if (key === 'dedupDaily') {
      if (local === undefined || remote === undefined) return clone(preferLocal(local, remote));
      return clone(mergeDaily(local, remote));
    }
    if (KEEP_KEYS.has(key) && (local === undefined || remote === undefined)) return clone(preferLocal(local, remote));
    if (MAP_KEYS.has(key)) {
      if (local === undefined || remote === undefined) return clone(preferLocal(local, remote));
      return mergeMap(base, local, remote, preferLocal);
    }
    if (POINT_LOG_KEYS.has(key)) {
      if (local === undefined || remote === undefined) return clone(preferLocal(local, remote));
      return mergeMap(base, local, remote, mergePointLists);
    }
    if (LIST_KEYS.has(key)) {
      if (local === undefined || remote === undefined) return clone(preferLocal(local, remote));
      return mergeList(base, local, remote);
    }
    return clone(pick(base, local, remote, preferLocal));
  }

  function mergeArea(base, local, remote) {
    const keys = new Set([...Object.keys(local || {}), ...Object.keys(remote || {})]);
    const result = {};
    keys.forEach((key) => {
      const value = mergeValue(key, (base || {})[key], (local || {})[key], (remote || {})[key]);
      if (value !== undefined) result[key] = value;
    });
    return result;
  }

  /** Gộp ba bản { local, sync }; `base` có thể null (máy này chưa đồng bộ lần nào). */
  function mergeBackups(base, local, remote) {
    return {
      local: mergeArea(base && base.local, local.local, remote.local),
      sync: mergeArea(base && base.sync, local.sync, remote.sync),
    };
  }

  /** Hai bản { local, sync } có cùng dữ liệu không (bỏ qua thứ tự khoá). */
  function sameData(a, b) {
    return same({ local: a.local || {}, sync: a.sync || {} }, { local: b.local || {}, sync: b.sync || {} });
  }

  const api = { mergeBackups, sameData, sameValue: same };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.AuctionSyncMerge = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
