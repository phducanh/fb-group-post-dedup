'use strict';

// Danh sách trình duyệt có trên máy và mở link bằng trình duyệt được chọn.
// - macOS: trình duyệt = app khai báo xử lý link http/https trong Info.plist (CFBundleURLTypes), nên nhận
//   được cả trình duyệt ít gặp mà không cần liệt kê tên từng cái.
// - Windows: trình duyệt = mục đăng ký trong registry Clients\StartMenuInternet (chỗ Windows đọc khi chọn
//   "trình duyệt mặc định"), có URLAssociations cho http/https và lệnh mở là một file .exe.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);
const WEB_SCHEMES = ['http', 'https'];
const APP_SUFFIX = '.app';
const READ_CONCURRENCY = 8;
const PLUTIL_TIMEOUT_MS = 5000;
const OPEN_TIMEOUT_MS = 10000;
const REGISTRY_TIMEOUT_MS = 15000;

// --- macOS ---

const mac = path.posix;
const defaultDirs = () => ['/Applications', '/System/Applications', mac.join(os.homedir(), 'Applications')];

async function defaultReadInfo(appPath) {
  const { stdout } = await run('plutil', ['-convert', 'json', '-o', '-', mac.join(appPath, 'Contents', 'Info.plist')], {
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
  return String(info.CFBundleDisplayName || info.CFBundleName || mac.basename(appPath, APP_SUFFIX));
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

function macScanner({ dirs = defaultDirs(), readdir = fs.readdir, readInfo = defaultReadInfo }) {
  async function appsIn(dir) {
    try {
      return (await readdir(dir)).filter((entry) => entry.endsWith(APP_SUFFIX)).map((entry) => mac.join(dir, entry));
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

  return async () => {
    const apps = (await Promise.all(dirs.map(appsIn))).flat();
    return (await mapLimited(apps, READ_CONCURRENCY, describe)).filter(Boolean);
  };
}

// --- Windows ---

// Đọc registry bằng PowerShell và trả JSON UTF-8: reg.exe in theo code page của console nên hỏng tên có dấu
// (vd. "Cốc Cốc"). HKCU trước (trình duyệt cài riêng cho người dùng), rồi HKLM và nhánh 32-bit.
const REGISTRY_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$roots = 'HKCU:\\SOFTWARE\\Clients\\StartMenuInternet', 'HKLM:\\SOFTWARE\\Clients\\StartMenuInternet', 'HKLM:\\SOFTWARE\\WOW6432Node\\Clients\\StartMenuInternet'
$out = @()
foreach ($root in $roots) {
  foreach ($key in (Get-ChildItem -LiteralPath $root)) {
    $p = $key.PSPath
    $caps = Get-ItemProperty -LiteralPath "$p\\Capabilities"
    $urls = Get-ItemProperty -LiteralPath "$p\\Capabilities\\URLAssociations"
    $out += [pscustomobject]@{
      key = $key.PSChildName
      label = (Get-ItemProperty -LiteralPath $p).'(default)'
      appName = $caps.ApplicationName
      command = (Get-ItemProperty -LiteralPath "$p\\shell\\open\\command").'(default)'
      http = [bool]($urls.http -or $urls.https)
    }
  }
}
ConvertTo-Json -InputObject @($out) -Compress
`;

async function defaultReadRegistry() {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', REGISTRY_SCRIPT], {
    timeout: REGISTRY_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  const parsed = JSON.parse(stdout.trim() || '[]');
  return Array.isArray(parsed) ? parsed : [parsed];
}

// Lệnh mở dạng `"C:\...\chrome.exe" --flag` hoặc `C:\...\chrome.exe`: chỉ lấy đường dẫn file .exe.
function exeOf(command) {
  const text = String(command || '').trim();
  const quoted = /^"([^"]+\.exe)"/i.exec(text);
  if (quoted) return quoted[1];
  const bare = /^(.+?\.exe)(?:\s|$)/i.exec(text);
  return bare ? bare[1] : '';
}

// ApplicationName dạng "@C:\...\x.dll,-123" là chuỗi tài nguyên, không đọc được ở đây: dùng tên khác.
function readableName(...values) {
  const found = values.find((value) => typeof value === 'string' && value.trim() && !value.trim().startsWith('@'));
  return found ? found.trim() : '';
}

function windowsScanner({ readRegistry = defaultReadRegistry, access = fs.access }) {
  return async () => {
    const entries = await readRegistry();
    const seen = new Set();
    const found = [];
    for (const entry of entries || []) {
      const exe = entry && entry.http ? exeOf(entry.command) : '';
      if (!exe || seen.has(exe.toLowerCase())) continue;
      try {
        await access(exe);
      } catch (_error) {
        continue;
      }
      seen.add(exe.toLowerCase());
      found.push({ name: readableName(entry.appName, entry.label, entry.key) || path.win32.basename(exe, '.exe'), path: exe });
    }
    return found;
  };
}

// Trình duyệt Windows chạy mãi sau khi mở link: tách tiến trình ra, không chờ nó thoát.
function defaultLaunch(exe, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

// --- Chung ---

function createBrowsers({
  platform = process.platform,
  dirs,
  readdir,
  readInfo,
  readRegistry,
  access,
  run: runCommand = (command, args) => run(command, args, { timeout: OPEN_TIMEOUT_MS }),
  launch = defaultLaunch,
} = {}) {
  const isWindows = platform === 'win32';
  const scanApps = isWindows ? windowsScanner({ readRegistry, access }) : macScanner({ dirs, readdir, readInfo });
  let cached = null;

  async function scan() {
    const found = await scanApps();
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

  // '' = trình duyệt mặc định của hệ thống. Đường dẫn Windows không phân biệt hoa thường.
  const samePath = (a, b) => (isWindows ? a.toLowerCase() === b.toLowerCase() : a === b);

  async function isKnown(browserPath) {
    if (browserPath === '') return true;
    if (typeof browserPath !== 'string') return false;
    return (await list()).some((item) => samePath(item.path, browserPath));
  }

  async function open(browserPath, url) {
    if (!(await isKnown(browserPath)) || browserPath === '') throw new Error('Trình duyệt không có trong danh sách');
    // Chỉ link web: trên Windows link được truyền thẳng làm tham số của .exe, chuỗi "--..." sẽ thành cờ dòng lệnh.
    if (!/^https?:\/\//i.test(String(url))) throw new Error('Chỉ mở được link http(s)');
    if (isWindows) await launch(browserPath, [String(url)]);
    else await runCommand('open', ['-a', browserPath, String(url)]);
  }

  return { list, isKnown, open };
}

module.exports = { createBrowsers, WEB_SCHEMES, exeOf };
