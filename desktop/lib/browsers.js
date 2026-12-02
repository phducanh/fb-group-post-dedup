'use strict';

// Danh sách trình duyệt có trên máy (macOS) và mở link bằng trình duyệt được chọn.
// Trình duyệt = app khai báo xử lý link http/https trong Info.plist (CFBundleURLTypes), nên nhận
// được cả trình duyệt ít gặp mà không cần liệt kê tên từng cái.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);
const WEB_SCHEMES = ['http', 'https'];
const APP_SUFFIX = '.app';
const READ_CONCURRENCY = 8;
const PLUTIL_TIMEOUT_MS = 5000;
const OPEN_TIMEOUT_MS = 10000;

const defaultDirs = () => ['/Applications', '/System/Applications', path.join(os.homedir(), 'Applications')];

async function defaultReadInfo(appPath) {
  const { stdout } = await run('plutil', ['-convert', 'json', '-o', '-', path.join(appPath, 'Contents', 'Info.plist')], {
    timeout: PLUTIL_TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

// Trình duyệt mở được cả file HTML; app khác (vd. trợ lý, ứng dụng chat) chỉ nhận link http(s) của riêng nó.
function opensHtml(info) {
  const types = Array.isArray(info && info.CFBundleDocumentTypes) ? info.CFBundleDocumentTypes : [];
  return types.some((type) => {
    const extensions = [].concat((type && type.CFBundleTypeExtensions) || []).map((item) => String(item).toLowerCase());
    const contentTypes = [].concat((type && type.LSItemContentTypes) || []);
    return extensions.includes('html') || contentTypes.includes('public.html');
  });
}

function handlesWebLinks(info) {
  const types = Array.isArray(info && info.CFBundleURLTypes) ? info.CFBundleURLTypes : [];
  const handlesScheme = types.some((type) =>
    (Array.isArray(type && type.CFBundleURLSchemes) ? type.CFBundleURLSchemes : []).some((scheme) =>
      WEB_SCHEMES.includes(String(scheme).toLowerCase())
    )
  );
  return handlesScheme && opensHtml(info);
}

function nameOf(info, appPath) {
  return String(info.CFBundleDisplayName || info.CFBundleName || path.basename(appPath, APP_SUFFIX));
}

// Chạy `task` cho từng phần tử, tối đa `limit` việc cùng lúc.
async function mapLimited(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function createBrowsers({ dirs = defaultDirs(), readdir = fs.readdir, readInfo = defaultReadInfo, run: runCommand = (command, args) => run(command, args, { timeout: OPEN_TIMEOUT_MS }) } = {}) {
  let cached = null;

  async function appsIn(dir) {
    try {
      return (await readdir(dir)).filter((entry) => entry.endsWith(APP_SUFFIX)).map((entry) => path.join(dir, entry));
    } catch (_error) {
      return [];
    }
  }

  async function describe(appPath) {
    try {
      const info = await readInfo(appPath);
      return handlesWebLinks(info) ? { name: nameOf(info, appPath), path: appPath } : null;
    } catch (_error) {
      return null;
    }
  }

  async function scan() {
    const apps = (await Promise.all(dirs.map(appsIn))).flat();
    const found = (await mapLimited(apps, READ_CONCURRENCY, describe)).filter(Boolean);
    return found.sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.path.localeCompare(b.path));
  }

  // Quét lần đầu mất vài trăm ms nên giữ kết quả; refresh: true để quét lại (vừa cài thêm trình duyệt).
  function list({ refresh = false } = {}) {
    if (!cached || refresh) {
      const pending = scan();
      cached = pending;
      pending.catch(() => {
        if (cached === pending) cached = null;
      });
    }
    return cached;
  }

  // '' = trình duyệt mặc định của hệ thống.
  async function isKnown(browserPath) {
    if (browserPath === '') return true;
    if (typeof browserPath !== 'string') return false;
    return (await list()).some((item) => item.path === browserPath);
  }

  async function open(browserPath, url) {
    if (!(await isKnown(browserPath)) || browserPath === '') throw new Error('Trình duyệt không có trong danh sách');
    await runCommand('open', ['-a', browserPath, String(url)]);
  }

  return { list, isKnown, open };
}

module.exports = { createBrowsers, WEB_SCHEMES };
