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

const ENCRYPTED_MARK = '__enc';

// Khoá bí mật chỉ được mã hoá ở lớp file: trong bộ nhớ vẫn là chữ rõ nên phần còn lại của app không đổi.
function isEncrypted(value) {
  return Boolean(value) && typeof value === 'object' && typeof value[ENCRYPTED_MARK] === 'string';
}

function decryptBucket(bucket, secrets) {
  const entries = Object.entries(bucket).flatMap(([key, value]) => {
    if (!isEncrypted(value)) return [[key, value]];
    if (!secrets) return [];
    try {
      return [[key, secrets.decrypt(value[ENCRYPTED_MARK])]];
    } catch {
      // Không giải mã được (đổi máy/khoá hệ thống): bỏ riêng khoá này, giữ phần dữ liệu còn lại.
      return [];
    }
  });
  return Object.fromEntries(entries);
}

function encryptBucket(bucket, secrets) {
  if (!secrets) return bucket;
  const secretKeys = new Set(secrets.keys);
  return Object.fromEntries(
    Object.entries(bucket).map(([key, value]) => [key, secretKeys.has(key) && typeof value === 'string' && value ? { [ENCRYPTED_MARK]: secrets.encrypt(value) } : value])
  );
}

function readFile(file, secrets) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.fromEntries(
      PERSISTENT_AREAS.map((name) => [name, data && data[name] && typeof data[name] === 'object' ? decryptBucket(data[name], secrets) : {}])
    );
  } catch (error) {
    if (error.code === 'ENOENT') return { local: {}, sync: {} };
    // File hỏng: giữ lại bản cũ để cứu dữ liệu rồi bắt đầu lại, không ghi đè im lặng.
    fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
    return { local: {}, sync: {} };
  }
}

/**
 * secrets (tuỳ chọn): { keys, encrypt(text) -> chuỗi, decrypt(chuỗi) -> text }. Các khoá trong `keys` được mã hoá khi
 * ghi file; file cũ lưu chữ rõ vẫn đọc được và được mã hoá ở lần ghi kế tiếp. Bỏ qua thì giữ chữ rõ như trước.
 */
function createStorage({ file, secrets = null, onChanged = () => {}, schedule = setTimeout, cancel = clearTimeout }) {
  const data = { ...readFile(file, secrets), session: {} };
  let timer = null;

  function writeNow() {
    timer = null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ local: encryptBucket(data.local, secrets), sync: encryptBucket(data.sync, secrets) }));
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
