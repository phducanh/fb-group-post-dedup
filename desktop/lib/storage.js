'use strict';

// Kho dữ liệu thay chrome.storage: hai vùng bền (local, sync) lưu chung một file JSON,
// vùng session chỉ nằm trong bộ nhớ. Mọi giá trị đọc ra/ghi vào đều được sao chép để bên
// ngoài không giữ tham chiếu tới dữ liệu bên trong.
const fs = require('node:fs');
const path = require('node:path');

const PERSISTENT_AREAS = ['local', 'sync'];
const SAVE_DELAY_MS = 300;

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function readFile(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.fromEntries(PERSISTENT_AREAS.map((name) => [name, data && typeof data[name] === 'object' ? data[name] : {}]));
  } catch (error) {
    if (error.code === 'ENOENT') return { local: {}, sync: {} };
    // File hỏng: giữ lại bản cũ để cứu dữ liệu rồi bắt đầu lại, không ghi đè im lặng.
    fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
    return { local: {}, sync: {} };
  }
}

function createStorage({ file, onChanged = () => {}, schedule = setTimeout, cancel = clearTimeout }) {
  const data = { ...readFile(file), session: {} };
  let timer = null;

  function writeNow() {
    timer = null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ local: data.local, sync: data.sync }));
    fs.renameSync(temp, file);
  }

  function markDirty(area) {
    if (!PERSISTENT_AREAS.includes(area) || timer !== null) return;
    timer = schedule(writeNow, SAVE_DELAY_MS);
  }

  function flush() {
    if (timer === null) return;
    cancel(timer);
    writeNow();
  }

  function pick(bucket, keys) {
    if (keys === null || keys === undefined) return clone(bucket);
    if (typeof keys === 'string') return keys in bucket ? { [keys]: clone(bucket[keys]) } : {};
    if (Array.isArray(keys)) return Object.fromEntries(keys.filter((key) => key in bucket).map((key) => [key, clone(bucket[key])]));
    // Object: khoá + giá trị mặc định khi chưa có.
    return Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [key, key in bucket ? clone(bucket[key]) : clone(fallback)]));
  }

  function area(name) {
    const bucket = data[name];
    return {
      get: (keys) => pick(bucket, keys),
      set(values) {
        const changes = {};
        Object.entries(values).forEach(([key, value]) => {
          changes[key] = { oldValue: clone(bucket[key]), newValue: clone(value) };
          bucket[key] = clone(value);
        });
        markDirty(name);
        if (Object.keys(changes).length > 0) onChanged(changes, name);
      },
      remove(keys) {
        const changes = {};
        [].concat(keys).forEach((key) => {
          if (!(key in bucket)) return;
          changes[key] = { oldValue: clone(bucket[key]) };
          delete bucket[key];
        });
        markDirty(name);
        if (Object.keys(changes).length > 0) onChanged(changes, name);
      },
    };
  }

  return { area, flush };
}

module.exports = { createStorage };
