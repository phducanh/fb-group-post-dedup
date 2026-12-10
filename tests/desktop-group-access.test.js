'use strict';

// App desktop đọc trang giới thiệu của nhóm bằng cửa sổ ẩn, không đăng nhập: công khai hay riêng tư.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGroupAccess, privacyOf } = require('../desktop/lib/group-access.js');
const { createChrome } = require('../desktop/lib/chrome-shim.js');

function fakeElectron({ labels = [], loadError, loadFailures = Infinity } = {}) {
  const seen = { urls: [], partitions: [], destroyed: 0, cleared: 0 };
  class BrowserWindow {
    constructor(options) {
      seen.options = options;
      this.webContents = {
        setUserAgent: () => {},
        setWindowOpenHandler: () => {},
        executeJavaScript: async () => labels.shift() || '',
      };
    }
    async loadURL(url) {
      seen.urls.push(url);
      if (loadError && seen.urls.length <= loadFailures) throw new Error(loadError);
    }
    isDestroyed() {
      return false;
    }
    destroy() {
      seen.destroyed += 1;
    }
  }
  const session = {
    fromPartition: (name) => {
      seen.partitions.push(name);
      return {
        setUserAgent: () => {},
        setPermissionRequestHandler: () => {},
        clearStorageData: async () => { seen.cleared += 1; },
      };
    },
  };
  return { electron: { BrowserWindow, session }, seen };
}

const quick = { userAgent: 'UA', log: () => {}, wait: async () => {} };

test('privacyOf reads the Vietnamese and English group header labels', () => {
  assert.equal(privacyOf('Nhóm Công khai'), 'public');
  assert.equal(privacyOf('Nhóm Riêng tư'), 'private');
  assert.equal(privacyOf('Public group'), 'public');
  assert.equal(privacyOf('Private group'), 'private');
  assert.equal(privacyOf(''), '');
});

test('read opens the about page in an empty hidden session and waits for the label', async () => {
  const { electron, seen } = fakeElectron({ labels: ['', 'Nhóm Riêng tư'] });
  const access = createGroupAccess({ electron, ...quick });

  assert.equal(await access.read('316605308060947'), 'private');
  assert.deepEqual(seen.urls, ['https://www.facebook.com/groups/316605308060947/about/']);
  assert.equal(seen.options.show, false);
  assert.equal(seen.options.webPreferences.partition, 'facebook-access');
  assert.equal(seen.cleared, 1);
  assert.equal(seen.destroyed, 1);
});

test('read gives no answer when the page cannot be loaded or shows no label', async () => {
  const failed = fakeElectron({ loadError: 'ERR_INTERNET_DISCONNECTED' });
  assert.equal(await createGroupAccess({ electron: failed.electron, ...quick }).read('1'), '');
  assert.equal(failed.seen.destroyed, 2, 'thử lại một lần');

  const silent = fakeElectron();
  assert.equal(await createGroupAccess({ electron: silent.electron, ...quick }).read('1'), '');
});

test('chrome.groupAccess exists only when the host can read group privacy', async () => {
  const storage = { area: () => ({}) };
  const alarms = { onAlarm: () => {} };
  assert.equal(createChrome({ storage, alarms, host: {} }).chrome.groupAccess, undefined);

  const host = { readGroupPrivacy: async (group) => (group === '1' ? 'public' : '') };
  const { chrome } = createChrome({ storage, alarms, host });
  assert.equal(await chrome.groupAccess.read('1'), 'public');
});

test('a passing network error is retried', async () => {
  const { electron, seen } = fakeElectron({ labels: ['Public group'], loadError: 'ERR_QUIC_PROTOCOL_ERROR', loadFailures: 1 });

  assert.equal(await createGroupAccess({ electron, ...quick }).read('1'), 'public');
  assert.equal(seen.urls.length, 2);
});
