'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStorage } = require('../desktop/lib/storage.js');

const SECRET_KEYS = ['auctionAiKey', 'auctionGhToken'];
const cipher = {
  encrypt: (text) => Buffer.from(`enc:${text}`).toString('base64'),
  decrypt: (data) => {
    const text = Buffer.from(data, 'base64').toString();
    if (!text.startsWith('enc:')) throw new Error('bad data');
    return text.slice(4);
  },
};

function tempFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'storage-secrets-')), 'data.json');
}

// Chạy ngay và trả null để cờ "đang chờ ghi" của storage được nhả.
const immediate = (fn) => {
  fn();
  return null;
};

function open(file, secrets = { keys: SECRET_KEYS, ...cipher }) {
  return createStorage({ file, secrets, schedule: immediate, cancel: () => {} });
}

test('khoá bí mật không nằm dạng chữ rõ trong file trên đĩa', () => {
  const file = tempFile();
  const storage = open(file);

  storage.area('local').set({ auctionAiKey: 'AIza-secret', auctions: { a: 1 } });

  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes('AIza-secret'), false);
  assert.deepEqual(JSON.parse(raw).local.auctions, { a: 1 });
});

test('đọc lại file thì giải mã được khoá', () => {
  const file = tempFile();
  open(file).area('local').set({ auctionGhToken: 'ghp_abc' });

  const reopened = open(file);

  assert.equal(reopened.area('local').get('auctionGhToken').auctionGhToken, 'ghp_abc');
});

test('giá trị trong bộ nhớ luôn là chữ rõ để phần còn lại của app không đổi', () => {
  const storage = open(tempFile());

  storage.area('sync').set({ auctionAiKey: 'k1' });

  assert.equal(storage.area('sync').get('auctionAiKey').auctionAiKey, 'k1');
});

test('file cũ lưu chữ rõ vẫn đọc được và được mã hoá ở lần ghi sau', () => {
  const file = tempFile();
  fs.writeFileSync(file, JSON.stringify({ local: { auctionAiKey: 'plain-key' }, sync: {} }));
  const storage = open(file);

  assert.equal(storage.area('local').get('auctionAiKey').auctionAiKey, 'plain-key');
  storage.area('local').set({ other: 1 });

  assert.equal(fs.readFileSync(file, 'utf8').includes('plain-key'), false);
});

test('không giải mã được thì bỏ khoá đó nhưng giữ phần dữ liệu còn lại', () => {
  const file = tempFile();
  fs.writeFileSync(file, JSON.stringify({ local: { auctionAiKey: { __enc: 'Zm9v' }, auctions: { a: 1 } }, sync: {} }));

  const storage = open(file);

  assert.deepEqual(storage.area('local').get(['auctionAiKey', 'auctions']), { auctions: { a: 1 } });
});

test('máy không hỗ trợ mã hoá thì giữ nguyên hành vi cũ (chữ rõ)', () => {
  const file = tempFile();
  const storage = createStorage({ file, schedule: immediate, cancel: () => {} });

  storage.area('local').set({ auctionAiKey: 'k' });

  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).local.auctionAiKey, 'k');
});

test('khoá bị xoá thì không còn trong file', () => {
  const file = tempFile();
  const storage = open(file);
  storage.area('local').set({ auctionAiKey: 'k' });

  storage.area('local').remove('auctionAiKey');

  assert.equal('auctionAiKey' in JSON.parse(fs.readFileSync(file, 'utf8')).local, false);
});
