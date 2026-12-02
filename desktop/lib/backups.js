'use strict';

// Sao lưu tự động: mỗi ngày một file JSON trong thư mục backups (giữ 7 bản gần nhất), và bản
// "trước khi khôi phục" để lỡ khôi phục nhầm vẫn quay lại được.
const fs = require('node:fs');
const path = require('node:path');
const { requireExt } = require('./ext.js');

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_DAILY = 7;
const KEEP_SAFETY = 3;
const DAILY_PATTERN = /^dau-gia-\d{4}-\d{2}-\d{2}\.json$/;
const SAFETY_PATTERN = /^dau-gia-truoc-khoi-phuc-\d+\.json$/;

function dateKey(ms) {
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Có cần sao lưu lúc này không, và file nào cần xoá? files: [{ name, mtimeMs }] các bản sao lưu
 * hằng ngày đang có. Trả về { shouldWrite, name, remove } (remove tính cả khi bản mới được ghi).
 */
function planBackup({ now, files, intervalMs = DAY_MS, keep = KEEP_DAILY }) {
  const daily = files.filter((file) => DAILY_PATTERN.test(file.name));
  const latest = daily.reduce((max, file) => Math.max(max, file.mtimeMs), 0);
  const shouldWrite = !latest || now - latest >= intervalMs;
  const name = `dau-gia-${dateKey(now)}.json`;
  const after = shouldWrite ? [...daily.filter((file) => file.name !== name), { name, mtimeMs: now }] : daily;
  const remove = [...after].sort((a, b) => b.mtimeMs - a.mtimeMs).slice(keep).map((file) => file.name);
  return { shouldWrite, name, remove };
}

function createBackups({ dir, storage, now = Date.now }) {
  const { buildBackup, LOCAL_KEYS, SYNC_KEYS } = requireExt('auction-backup.js');

  function list() {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((name) => DAILY_PATTERN.test(name) || SAFETY_PATTERN.test(name))
      .map((name) => ({ name, mtimeMs: fs.statSync(path.join(dir, name)).mtimeMs }));
  }

  function write(name) {
    fs.mkdirSync(dir, { recursive: true });
    const data = buildBackup(storage.area('local').get(LOCAL_KEYS), storage.area('sync').get(SYNC_KEYS), now());
    const target = path.join(dir, name);
    fs.writeFileSync(`${target}.tmp`, JSON.stringify(data));
    fs.renameSync(`${target}.tmp`, target);
  }

  /** Sao lưu hằng ngày nếu đã quá 24 giờ kể từ bản gần nhất. */
  function runDaily() {
    const plan = planBackup({ now: now(), files: list() });
    if (plan.shouldWrite) write(plan.name);
    plan.remove.forEach((name) => fs.rmSync(path.join(dir, name), { force: true }));
    return { wrote: plan.shouldWrite, name: plan.name };
  }

  /** Bản an toàn ngay trước khi khôi phục dữ liệu từ file. */
  function writeSafety() {
    const name = `dau-gia-truoc-khoi-phuc-${now()}.json`;
    write(name);
    const safety = list().filter((file) => SAFETY_PATTERN.test(file.name)).sort((a, b) => b.mtimeMs - a.mtimeMs);
    safety.slice(KEEP_SAFETY).forEach((file) => fs.rmSync(path.join(dir, file.name), { force: true }));
    return name;
  }

  function latestAt() {
    return list().reduce((max, file) => Math.max(max, file.mtimeMs), 0) || null;
  }

  return { runDaily, writeSafety, latestAt, list, dir };
}

module.exports = { planBackup, createBackups };
