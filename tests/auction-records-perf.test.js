'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { reparseFromSample, isOlderThan } = require('../auction-records.js');

const SEEN_AT = new Date(2026, 11, 7, 10, 0).getTime();

function storedPost(patch = {}) {
  const text = 'Tên SP: Mô hình Gundam RX-78\nTình trạng: mới 99%\nGiá khởi điểm: 100k';
  return { key: 'g:1', groupKey: 'g', postId: '1', firstSeenAt: SEEN_AT, text, textLength: text.length, ...patch };
}

test('reparseFromSample reuses the result for an unchanged record read again from storage', () => {
  const first = reparseFromSample(storedPost(), undefined);

  const second = reparseFromSample(structuredClone(storedPost()), undefined);

  assert.equal(second, first);
});

test('reparseFromSample reads the record again when its content changes', () => {
  reparseFromSample(storedPost(), undefined);
  const text = 'Tên SP: Mô hình Zaku II\nGiá khởi điểm: 200k';

  const result = reparseFromSample(storedPost({ text, textLength: text.length }), undefined);

  assert.equal(result.product, 'Mô hình Zaku II');
  assert.equal(result.startPrice, 200000);
});

test('reparseFromSample reads the record again when its sample changes', () => {
  const record = storedPost({ key: 'g:2', text: '', textLength: 0 });
  reparseFromSample(record, { text: 'Tên SP: Zaku', capturedAt: SEEN_AT, unreadComments: [] });

  const result = reparseFromSample(record, { text: 'Tên SP: Dom', capturedAt: SEEN_AT, unreadComments: [] });

  assert.equal(result.product, 'Dom');
});

test('reparseFromSample returns the passed record itself when nothing needs rereading', () => {
  const normalized = structuredClone(reparseFromSample(storedPost({ key: 'g:3' }), undefined));
  reparseFromSample(normalized, undefined);
  const again = structuredClone(normalized);

  assert.equal(reparseFromSample(again, undefined), again);
});

test('isOlderThan uses the earliest posting date among later ids of the same series', () => {
  const anchors = [
    { groupKey: 'g', postId: '900', postedAt: 5000 },
    { groupKey: 'g', postId: '500', postedAt: 3000 },
    { groupKey: 'g', postId: '700', postedAt: 2000 },
    { groupKey: 'g', postId: '300', postedAt: 10 },
    { groupKey: 'other', postId: '800', postedAt: 10 },
    { groupKey: 'g', postId: '8000', postedAt: 10 },
  ];
  const post = (postId) => ({ groupKey: 'g', postId, firstSeenAt: 9000 });

  assert.equal(isOlderThan(post('400'), 2001, anchors), true);
  assert.equal(isOlderThan(post('400'), 2000, anchors), false);
  assert.equal(isOlderThan(post('700'), 5001, anchors), true);
  assert.equal(isOlderThan(post('700'), 5000, anchors), false);
  assert.equal(isOlderThan(post('900'), 9000, anchors), false);
});

test('isOlderThan indexes a list of anchors once instead of scanning it for every post', () => {
  let reads = 0;
  const anchors = Array.from({ length: 200 }, (_, index) => ({
    groupKey: 'g',
    postedAt: 1000 + index,
    get postId() {
      reads += 1;
      return String(1000 + index);
    },
  }));

  anchors.forEach((_, index) => isOlderThan({ groupKey: 'g', postId: String(1000 + index), firstSeenAt: 9000 }, 500, anchors));

  assert.ok(reads <= anchors.length * 4, `anchor ids were read ${reads} times`);
});
