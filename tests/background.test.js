'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ORIGIN_TAB = 7;
const PROFILE = 'https://web.facebook.com/profile.php?id=123';

const { loadBackground, plain } = require('./helpers/load-background');

async function startedBlock() {
  const env = loadBackground();
  await env.send({ type: 'startProfileBlock', url: PROFILE, requestId: 'req-1' }, ORIGIN_TAB);
  return { ...env, blockTab: 101 };
}

test('startProfileBlock opens an inactive tab on the clean profile url', async () => {
  const { state, send } = loadBackground();
  const reply = await send(
    { type: 'startProfileBlock', url: `${PROFILE}&__cft__=x`, requestId: 'req-1' },
    ORIGIN_TAB
  );

  assert.equal(reply.ok, true);
  assert.deepEqual(plain(state.created), [{ url: `${PROFILE}#dedup-block`, active: false }]);
});

test('startProfileBlock refuses non-facebook urls and missing sender tabs', async () => {
  const { state, send } = loadBackground();
  const external = await send(
    { type: 'startProfileBlock', url: 'https://evil.example.com/x', requestId: 'r' },
    ORIGIN_TAB
  );
  const noTab = await send({ type: 'startProfileBlock', url: PROFILE, requestId: 'r' });

  assert.equal(external.ok, false);
  assert.equal(noTab.ok, false);
  assert.equal(state.created.length, 0);
});

test('profileBlockHello says run only for the tab the extension opened', async () => {
  const { send, blockTab } = await startedBlock();

  assert.equal((await send({ type: 'profileBlockHello' }, blockTab)).run, true);
  assert.equal((await send({ type: 'profileBlockHello' }, 999)).run, false);
  assert.equal((await send({ type: 'profileBlockHello' })).run, false);
});

test('profileBlockDone success reports to the origin tab and closes the block tab', async () => {
  const { state, send, blockTab } = await startedBlock();
  const reply = await send({ type: 'profileBlockDone', ok: true, message: 'Đã chặn' }, blockTab);

  assert.equal(reply.ok, true);
  assert.deepEqual(plain(state.sent), [
    [ORIGIN_TAB, { type: 'blockResult', requestId: 'req-1', ok: true, message: 'Đã chặn' }],
  ]);
  assert.deepEqual(plain(state.removed), [blockTab]);
  assert.equal((await send({ type: 'profileBlockHello' }, blockTab)).run, false);
});

test('profileBlockDone reports to the extension dashboard through runtime.sendMessage', async () => {
  // Bảng điều khiển là trang của extension: tabs.sendMessage không tới được, kết quả đi qua runtime.sendMessage.
  const runtimeMessages = [];
  const { state, send } = loadBackground({ unreachableTabs: [ORIGIN_TAB], runtimeMessages });
  await send({ type: 'startProfileBlock', url: PROFILE, requestId: 'req-1' }, ORIGIN_TAB);
  await send({ type: 'profileBlockDone', ok: true, message: 'Đã chặn' }, 101);

  assert.deepEqual(plain(runtimeMessages), [{ type: 'blockResult', requestId: 'req-1', ok: true, message: 'Đã chặn' }]);
  assert.deepEqual(plain(state.removed), [101]);
});

test('profileBlockDone with an unreachable origin and no runtime.sendMessage (desktop host) still closes the tab', async () => {
  const { state, send } = loadBackground({ unreachableTabs: [ORIGIN_TAB] });
  await send({ type: 'startProfileBlock', url: PROFILE, requestId: 'req-1' }, ORIGIN_TAB);
  const reply = await send({ type: 'profileBlockDone', ok: true, message: 'Đã chặn' }, 101);

  assert.equal(reply.ok, true);
  assert.deepEqual(plain(state.removed), [101]);
});

test('profileBlockDone failure keeps the tab and brings it to the front', async () => {
  const { state, send, blockTab } = await startedBlock();
  await send({ type: 'profileBlockDone', ok: false, message: 'Không thấy menu' }, blockTab);

  assert.equal(state.sent[0][1].ok, false);
  assert.deepEqual(plain(state.removed), []);
  assert.deepEqual(plain(state.updated), [[blockTab, { active: true }]]);
});

test('profileBlockDone from an unknown tab is ignored', async () => {
  const { state, send } = await startedBlock();
  const reply = await send({ type: 'profileBlockDone', ok: true, message: 'x' }, 999);

  assert.equal(reply.ok, false);
  assert.equal(state.sent.length, 0);
  assert.equal(state.removed.length, 0);
});

test('closing the block tab forgets the pending request', async () => {
  const { state, send, blockTab } = await startedBlock();
  await state.onRemoved(blockTab);

  assert.equal((await send({ type: 'profileBlockHello' }, blockTab)).run, false);
});

const SWEEP_TAB = 501;
const GROUP_A = '316605308060947';
const GROUP_B = '426208205081';

function auction(postId, overrides) {
  return {
    key: `${GROUP_A}:${postId}`,
    groupKey: GROUP_A,
    postId,
    url: `https://www.facebook.com/groups/${GROUP_A}/posts/${postId}/`,
    updatedAt: Date.now(),
    deadlineAt: Date.now() + 60 * 60 * 1000,
    ...overrides,
  };
}

async function stepDone(env) {
  await env.send({ type: 'auctionSweepStepDone' }, SWEEP_TAB);
}

async function pageLoaded(env) {
  await env.state.onUpdated(SWEEP_TAB, { status: 'complete' });
}

test('startAuctionSweep opens one window on the first tracked group, sorted by newest', async () => {
  const env = loadBackground();
  const reply = await env.send({ type: 'startAuctionSweep' });

  assert.equal(reply.running, true);
  assert.equal(env.state.windows.length, 1);
  assert.equal(env.state.windows[0].url, `https://www.facebook.com/groups/${GROUP_A}/?sorting_setting=CHRONOLOGICAL`);
  assert.equal(env.state.local.auctionSweepStatus.running, true);

  await env.send({ type: 'startAuctionSweep' });
  assert.equal(env.state.windows.length, 1);
});

test('a recent finished sweep is reused unless forced', async () => {
  const env = loadBackground();
  env.state.local.auctionSweepStatus = { running: false, finishedAt: Date.now() - 60 * 1000 };

  assert.equal((await env.send({ type: 'startAuctionSweep' })).skipped, true);
  assert.equal(env.state.windows.length, 0);
  await env.send({ type: 'startAuctionSweep', force: true });
  assert.equal(env.state.windows.length, 1);
});

test('in Chrome the sweep window is small and its tab alone is zoomed out, again after every navigation', async () => {
  const env = loadBackground({ zoom: true });
  await env.send({ type: 'startAuctionSweep', force: true });
  assert.equal(env.state.windows[0].width, 380);
  assert.equal(env.state.windows[0].height, 560);
  assert.deepEqual(env.state.zooms.map((entry) => [...entry]), [[SWEEP_TAB, 'settings', 'per-tab'], [SWEEP_TAB, 'zoom', 0.67]]);

  await env.state.onUpdated(SWEEP_TAB, { status: 'loading' });
  await env.state.onUpdated(999, { status: 'loading' });
  assert.equal(env.state.zooms.length, 4);
  assert.deepEqual([...env.state.zooms[3]], [SWEEP_TAB, 'zoom', 0.67]);
});

test('without tab zoom (desktop / Android app) the sweep window keeps its normal size', async () => {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep', force: true });
  assert.equal(env.state.windows[0].width, 520);
  assert.equal(env.state.zooms.length, 0);
});

test('without a saved list, the sweep visits all six default groups, the anime figure group last', async () => {
  const env = loadBackground();
  delete env.state.sync.auctionGroups;
  await env.send({ type: 'startAuctionSweep' });

  const visited = [];
  for (let step = 0; step < 6; step += 1) {
    const url = step === 0 ? env.state.windows[0].url : env.state.updated.at(-1)[1].url;
    visited.push(url.match(/\/groups\/(\d+)\//)[1]);
    await pageLoaded(env);
    await stepDone(env);
  }

  assert.deepEqual(visited, [
    '316605308060947',
    '426208205081',
    '345439196133641',
    '1707439593022578',
    '640737300538643',
    '260430875710824',
  ]);
});

test('on startup the anime figure group is added once to a saved group list, and stays removed if the user removes it', async () => {
  const env = loadBackground();
  env.state.sync.auctionGroups = ['316605308060947'];
  delete env.state.sync.auctionGroupsOffered;
  await env.context.AuctionSweep.offerNewGroups();
  assert.deepEqual([...env.state.sync.auctionGroups], ['316605308060947', '260430875710824']);
  assert.deepEqual([...env.state.sync.auctionGroupsOffered], ['260430875710824']);

  env.state.sync.auctionGroups = ['316605308060947'];
  await env.context.AuctionSweep.offerNewGroups();
  assert.deepEqual([...env.state.sync.auctionGroups], ['316605308060947']);
});

function byKey(...records) {
  return Object.fromEntries(records.map((record) => [record.key, record]));
}

test('sweep refreshes known auctions by link, then finds new posts in each group, then reads only the new ones', async () => {
  const env = loadBackground();
  const now = Date.now();
  env.state.local.auctions = byKey(
    auction('1', { deadlineAt: now + 60 * 1000 }),
    auction('2', { deadlineAt: now + 5 * 60 * 60 * 1000 }),
    auction('3', { deepScannedAt: now - 60 * 1000 }),
    auction('4', { deadlineAt: now - 2 * 60 * 60 * 1000, deepScannedAt: now - 60 * 1000 }),
    { ...auction('5'), groupKey: 'someone-else' },
    auction('6', { boughtOut: true }),
    auction('7', { commentsLocked: true }),
    auction('0', { postedAt: now - 6 * 24 * 60 * 60 * 1000 }),
    auction('8', { unavailable: true })
  );
  await env.send({ type: 'startAuctionSweep' });

  // 1) Bài đã có, mở thẳng link: hạn gần nhất trước.
  assert.equal(env.state.windows[0].url, auction('1').url);
  await pageLoaded(env);
  assert.equal(env.state.sent.at(-1)[1].kind, 'known');
  assert.equal(env.state.local.auctionSweepStatus.currentKey, auction('1').key);
  await pageLoaded(env);
  assert.equal(env.state.sent.length, 1);
  await stepDone(env);
  assert.equal(env.state.updated.at(-1)[1].url, auction('2').url);
  await pageLoaded(env);
  await stepDone(env);

  // 2) Quét nhóm tìm bài mới, kèm id các bài đã có để bỏ qua.
  assert.match(env.state.updated.at(-1)[1].url, new RegExp(`/groups/${GROUP_A}/`));
  await pageLoaded(env);
  assert.equal(env.state.local.auctionSweepStatus.currentKey, null);
  const groupRun = plain(env.state.sent.at(-1)[1]);
  assert.equal(groupRun.mode, 'group');
  assert.deepEqual([...groupRun.knownIds].sort(), ['0', '1', '2', '3', '4', '6', '7', '8']);
  env.state.local.auctions[auction('9').key] = auction('9');
  await stepDone(env);
  assert.match(env.state.updated.at(-1)[1].url, new RegExp(`/groups/${GROUP_B}/`));
  await pageLoaded(env);
  await stepDone(env);

  // 3) Chỉ mở bài mới tìm thấy; bài đã mở ở bước 1 không mở lại.
  assert.equal(env.state.updated.at(-1)[1].url, auction('9').url);
  await pageLoaded(env);
  assert.equal(env.state.sent.at(-1)[1].kind, 'new');
  await stepDone(env);

  assert.deepEqual(plain(env.state.removedWindows), [500]);
  assert.equal(env.state.local.auctionSweepStatus.running, false);
  assert.equal(env.state.local.auctionSweepStatus.result, 'done');
  assert.equal(env.state.local.auctionSweepStatus.currentKey, undefined);
});

test('each finished step leaves a report line in the sweep status, kept after the sweep ends', async () => {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  const report = { reason: 'đã tới bài cũ', seen: 3 };
  await env.send({ type: 'auctionSweepStepDone', report }, SWEEP_TAB);

  const running = env.state.local.auctionSweepStatus;
  assert.equal(running.log.length, 1);
  assert.equal(running.log[0].mode, 'group');
  assert.equal(running.log[0].group, GROUP_A);
  assert.equal(running.log[0].reason, 'đã tới bài cũ');
  assert.equal(running.log[0].seen, 3);

  await env.send({ type: 'stopAuctionSweep' });
  assert.equal(env.state.local.auctionSweepStatus.log.length, 1);
});

test('a step that never reports (timeout) is logged as such', async () => {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  await env.state.onAlarm({ name: 'auctionSweepWatchdog' });
  assert.equal(env.state.local.auctionSweepStatus.log[0].reason, 'hết giờ chờ, không có phản hồi');
});

test('a post whose link shows "content unavailable" is marked unavailable', async () => {
  const env = loadBackground();
  env.state.local.auctions = byKey(auction('1'));
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  await env.send({ type: 'auctionSweepStepDone', unavailable: true }, SWEEP_TAB);

  assert.equal(env.state.local.auctions[auction('1').key].unavailable, true);
});

test('posts without a link are looked up with the group search before scanning groups', async () => {
  const env = loadBackground();
  const searchUrl = `https://www.facebook.com/groups/${GROUP_A}/search/?q=abc`;
  env.state.local.auctions = byKey({ ...auction('', { textKey: 'abc' }), key: `${GROUP_A}:tabc`, url: searchUrl });
  await env.send({ type: 'startAuctionSweep' });

  assert.equal(env.state.windows[0].url, searchUrl);
  await pageLoaded(env);
  assert.equal(env.state.sent.at(-1)[1].mode, 'search');
  await stepDone(env);
  assert.match(env.state.updated.at(-1)[1].url, new RegExp(`/groups/${GROUP_A}/\\?sorting`));
});

test('saved content samples are re-read with the current parser when a sweep starts', async () => {
  const env = loadBackground();
  const record = auction('1', { deadlineAt: null, firstSeenAt: Date.now() });
  env.state.local.auctions = byKey(record);
  env.state.local.auctionSamples = {
    [record.key]: { key: record.key, text: 'Bid gậy\nEnd 22h 2/11', unreadComments: ['S1 20'], capturedAt: Date.now() },
  };
  await env.send({ type: 'startAuctionSweep' });

  assert.ok(env.state.local.auctions[record.key].deadlineAt > 0);
});

test('duplicate records of the same post are merged when a sweep starts', async () => {
  const env = loadBackground();
  env.state.local.auctions = byKey(
    { ...auction('', { textKey: 'abc', highestBid: 900000 }), key: `${GROUP_A}:tabc` },
    auction('1', { textKey: 'abc', highestBid: 500000 })
  );
  await env.send({ type: 'startAuctionSweep' });

  assert.deepEqual(Object.keys(env.state.local.auctions), [auction('1').key]);
  assert.equal(env.state.local.auctions[auction('1').key].highestBid, 900000);
});

test('step reports from other tabs are ignored', async () => {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);

  assert.equal((await env.send({ type: 'auctionSweepStepDone' }, 999)).ok, false);
  assert.equal(env.state.updated.length, 0);
});

test('closing the sweep window stops the sweep', async () => {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep' });
  await env.state.onWindowRemoved(500);

  assert.equal(env.state.local.auctionSweepStatus.result, 'stopped');
  assert.equal((await env.send({ type: 'startAuctionSweep', force: true })).running, true);
  assert.equal(env.state.windows.length, 2);
});

test('the watchdog alarm skips a stuck step', async () => {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  await env.state.onAlarm({ name: 'auctionSweepWatchdog' });

  assert.match(env.state.updated.at(-1)[1].url, new RegExp(`/groups/${GROUP_B}/`));
});

test('finished posts are remembered and never reopened, even after leaving the list', async () => {
  const env = loadBackground();
  const now = Date.now();
  const ended = now - 2 * 60 * 60 * 1000;
  const finalRead = ended + 40 * 60 * 1000;
  env.state.local.auctions = byKey(
    auction('1', { deadlineAt: ended, deepScannedAt: finalRead }),
    auction('2', { deadlineAt: ended }),
    auction('3', { manual: { done: true } }),
    auction('4', { deadlineAt: null, manual: { deadlineAt: ended }, deepScannedAt: finalRead })
  );
  env.state.local.auctionFinished = { [`${GROUP_A}:99`]: now - 1000 };
  await env.send({ type: 'startAuctionSweep' });

  // Chỉ bài đã hết hạn mà chưa từng mở qua link được mở (một lần).
  assert.equal(env.state.windows[0].url, auction('2').url);
  assert.deepEqual(Object.keys(plain(env.state.local.auctionFinished)).sort(), [
    `${GROUP_A}:1`,
    `${GROUP_A}:3`,
    `${GROUP_A}:4`,
    `${GROUP_A}:99`,
  ]);
  await pageLoaded(env);
  env.state.local.auctions[auction('2').key].deepScannedAt = Date.now();
  await stepDone(env);
  assert.match(env.state.updated.at(-1)[1].url, new RegExp(`/groups/${GROUP_A}/`));
  await pageLoaded(env);
  // Bài đã xong mà không còn trong danh sách vẫn được báo là đã biết khi quét nhóm.
  assert.ok(plain(env.state.sent.at(-1)[1]).knownIds.includes('99'));
  await stepDone(env);
  await pageLoaded(env);
  await stepDone(env);

  // Bài hết hạn vừa được đọc giờ cũng đã xong; không bài nào phải mở thêm.
  assert.equal(env.state.local.auctionSweepStatus.result, 'done');
  assert.ok(env.state.local.auctionFinished[`${GROUP_A}:2`] > 0);
});

const HOUR = 60 * 60 * 1000;

test('a post whose deadline could not be read is not reopened every sweep', async () => {
  const env = loadBackground();
  const now = Date.now();
  env.state.local.auctions = byKey(auction('1', { deadlineAt: null, deepScannedAt: now - 20 * 60 * 1000 }));
  await env.send({ type: 'startAuctionSweep' });

  assert.match(env.state.windows[0].url, new RegExp(`/groups/${GROUP_A}/\\?sorting`));
});

test('a post without a readable deadline is checked again after the back-off', async () => {
  const env = loadBackground();
  env.state.local.auctions = byKey(auction('1', { deadlineAt: null, deepScannedAt: Date.now() - 7 * HOUR }));
  await env.send({ type: 'startAuctionSweep' });

  assert.equal(env.state.windows[0].url, auction('1').url);
});

test('a post with a hand-entered past deadline is not reopened', async () => {
  const env = loadBackground();
  const now = Date.now();
  env.state.local.auctions = byKey(
    auction('1', { deadlineAt: null, deepScannedAt: now - HOUR, manual: { deadlineAt: now - 3 * HOUR } })
  );
  await env.send({ type: 'startAuctionSweep' });

  assert.match(env.state.windows[0].url, new RegExp(`/groups/${GROUP_A}/\\?sorting`));
});

test('a post whose link was already searched without success is not searched again right away', async () => {
  const env = loadBackground();
  const searchUrl = `https://www.facebook.com/groups/${GROUP_A}/search/?q=abc`;
  env.state.local.auctions = byKey({
    ...auction('', { textKey: 'abc', searchedAt: Date.now() - 20 * 60 * 1000 }),
    key: `${GROUP_A}:tabc`,
    url: searchUrl,
  });
  await env.send({ type: 'startAuctionSweep' });

  assert.match(env.state.windows[0].url, new RegExp(`/groups/${GROUP_A}/\\?sorting`));
});

test('finishing a search step stamps the record so it is not searched again soon', async () => {
  const env = loadBackground();
  const searchUrl = `https://www.facebook.com/groups/${GROUP_A}/search/?q=abc`;
  const key = `${GROUP_A}:tabc`;
  env.state.local.auctions = byKey({ ...auction('', { textKey: 'abc' }), key, url: searchUrl });
  await env.send({ type: 'startAuctionSweep' });
  await pageLoaded(env);
  await stepDone(env);

  assert.ok(env.state.local.auctions[key].searchedAt > 0);
});

const MINUTE = 60 * 1000;

async function tick(env) {
  await env.state.onAlarm({ name: 'auctionMonitorTick' });
}

test('the monitor alarm is created once, repeating every minute', async () => {
  const env = loadBackground();
  await Promise.resolve();

  const monitor = env.state.alarms.filter(([name]) => name === 'auctionMonitorTick');
  assert.equal(monitor.length, 1);
  assert.equal(monitor[0][1].periodInMinutes, 1);
});

test('a watched auction near its end triggers one reminder notification, not one per tick', async () => {
  const env = loadBackground();
  env.state.local.auctions = {
    [`${GROUP_A}:1`]: auction('1', { product: 'Sony A7', deadlineAt: Date.now() + 9 * MINUTE }),
  };
  env.state.local.auctionWatch = { [`${GROUP_A}:1`]: { addedAt: Date.now() } };

  await tick(env);
  await tick(env);

  assert.equal(env.state.notifications.length, 1);
  assert.match(env.state.notifications[0].title, /Còn \d+ phút/);
  assert.equal(env.state.notifications[0].message, 'Sony A7');
});

test('every notification sent is kept in the notification log for the app to show again', async () => {
  const env = loadBackground();
  const key = `${GROUP_A}:1`;
  env.state.local.auctions = { [key]: auction('1', { product: 'Sony A7', deadlineAt: Date.now() + 9 * MINUTE }) };
  env.state.local.auctionWatch = { [key]: { addedAt: Date.now() } };
  env.state.local.auctionNotifications = [{ id: 'old', at: Date.now() - MINUTE, kind: 'price', title: 'Giá tăng', message: 'Lens' }];

  await tick(env);
  await tick(env);

  const log = plain(env.state.local.auctionNotifications);
  assert.equal(log.length, 2, 'không ghi lại khi không gửi thêm thông báo');
  assert.equal(log[0].kind, 'reminder');
  assert.equal(log[0].title, env.state.notifications[0].title);
  assert.equal(log[0].message, 'Sony A7');
  assert.equal(log[0].key, key);
  assert.equal(log[0].url, auction('1').url);
  assert.equal(log[1].id, 'old');
});

test('an unwatched auction is not reminded unless reminders are set to all', async () => {
  const env = loadBackground();
  env.state.local.auctions = { [`${GROUP_A}:1`]: auction('1', { deadlineAt: Date.now() + 5 * MINUTE }) };
  await tick(env);
  assert.equal(env.state.notifications.length, 0);

  env.state.sync.auctionReminders = 'all';
  await tick(env);
  assert.equal(env.state.notifications.length, 1);
});

test('a higher bid on a watched post is announced once', async () => {
  const env = loadBackground();
  const key = `${GROUP_A}:1`;
  env.state.local.auctions = { [key]: auction('1', { highestBid: 100000 }) };
  env.state.local.auctionWatch = { [key]: { addedAt: 1 } };
  await tick(env);
  assert.equal(env.state.notifications.length, 0);
  assert.equal(env.state.local.auctionWatch[key].lastPrice, 100000);

  env.state.local.auctions = { [key]: auction('1', { highestBid: 200000 }) };
  await tick(env);
  await tick(env);
  assert.equal(env.state.notifications.length, 1);
  assert.match(env.state.notifications[0].title, /trả giá cao hơn/);
});

test('a fresh post matching a keyword is announced', async () => {
  const env = loadBackground();
  env.state.sync.auctionKeywords = ['leica'];
  env.state.local.auctions = {
    [`${GROUP_A}:1`]: auction('1', { product: 'Máy ảnh Leica M6', firstSeenAt: Date.now() }),
    [`${GROUP_A}:2`]: auction('2', { product: 'Giày Nike', firstSeenAt: Date.now() }),
  };
  await tick(env);

  assert.equal(env.state.notifications.length, 1);
  assert.match(env.state.notifications[0].title, /leica/);
});

test('a live post under the deal ceiling is announced once, a pricier one is not', async () => {
  const env = loadBackground();
  env.state.sync.auctionDeals = [{ keyword: 'leica', maxPrice: 5000000, aliases: [] }];
  env.state.local.auctions = {
    [`${GROUP_A}:1`]: auction('1', { product: 'Máy ảnh Leica M6', currentPrice: 4000000 }),
    [`${GROUP_A}:2`]: auction('2', { product: 'Leica M3', currentPrice: 9000000 }),
  };
  await tick(env);
  await tick(env);

  assert.equal(env.state.notifications.length, 1);
  assert.match(env.state.notifications[0].title, /Kèo rẻ/);
});

test('finished sessions with a price are written to the price history', async () => {
  const env = loadBackground();
  const key = `${GROUP_A}:1`;
  env.state.local.auctions = {
    [key]: auction('1', {
      product: 'Sony A7',
      highestBid: 5000000,
      deadlineAt: Date.now() - 2 * 60 * MINUTE,
      deepScannedAt: Date.now() - 60 * MINUTE,
    }),
  };
  await tick(env);

  assert.equal(env.state.local.auctionHistory[key].price, 5000000);
});

test('clicking a notification opens only facebook links', async () => {
  const env = loadBackground();
  await env.state.onNotificationClicked('auction:123:https://www.facebook.com/groups/1/posts/2/');
  await env.state.onNotificationClicked('auction:123:https://evil.example.com/x');
  await env.state.onNotificationClicked('other:123:https://www.facebook.com/groups/1/posts/2/');

  assert.deepEqual(plain(env.state.created), [{ url: 'https://www.facebook.com/groups/1/posts/2/' }]);
});

test('background sweep is off by default and starts a watched-only sweep when a watched post is near its end', async () => {
  const env = loadBackground();
  const key = `${GROUP_A}:1`;
  env.state.local.auctions = { [key]: auction('1', { deadlineAt: Date.now() + 10 * MINUTE }) };
  env.state.local.auctionWatch = { [key]: { addedAt: 1 } };

  await tick(env);
  assert.equal(env.state.windows.length, 0);

  env.state.sync.auctionBackgroundSweep = 'watched';
  await tick(env);
  assert.equal(env.state.windows.length, 1);
  assert.equal(env.state.windows[0].url, auction('1').url);
  assert.equal(env.state.windows[0].focused, false);
});

test('a manual sweep still takes focus and a watched-only sweep with nothing to open does nothing', async () => {
  const env = loadBackground();
  await env.send({ type: 'startAuctionSweep', force: true });
  assert.equal(env.state.windows[0].focused, true);

  const quiet = loadBackground();
  const reply = await quiet.send({ type: 'startAuctionSweep', force: true, watchedOnly: true });
  assert.equal(reply.running, undefined);
});

test('a finished full sweep records the group scan health and a sudden drop raises one warning', async () => {
  const env = loadBackground();
  env.state.local.auctionHealth = [8, 9, 10, 8].map((seen, index) => ({ roots: 30, seen, at: index + 1 }));
  env.state.sync.auctionGroups = [GROUP_A];
  await env.send({ type: 'startAuctionSweep', force: true });
  await pageLoaded(env);
  await env.send(
    { type: 'auctionSweepStepDone', report: { postRoots: 30, seen: 0, detectedGroup: GROUP_A, reason: 'xong' } },
    SWEEP_TAB
  );

  const health = env.state.local.auctionHealth;
  assert.equal(health[health.length - 1].seen, 0);

  await tick(env);
  await tick(env);
  const warnings = env.state.notifications.filter((item) => /hỏng/.test(item.title));
  assert.equal(warnings.length, 1);
});

test('being outbid on a post I am bidding on is announced once, and the post is reminded like a watched one', async () => {
  const env = loadBackground();
  const key = `${GROUP_A}:1`;
  env.state.local.auctions = { [key]: auction('1', { product: 'Sony A7', highestBid: 120000, deadlineAt: Date.now() + 5 * MINUTE }) };
  env.state.local.auctionMyBids = { [key]: { amount: 100000 } };

  await tick(env);
  await tick(env);

  const titles = env.state.notifications.map((item) => item.title);
  assert.equal(titles.filter((title) => /vượt giá/.test(title)).length, 1);
  assert.equal(titles.filter((title) => /Còn \d+ phút/.test(title)).length, 1);
  assert.equal(env.state.local.auctionMyBids[key].lastAlertPrice, 120000);
});

test('the price of a post is logged only when it changes', async () => {
  const env = loadBackground();
  const key = `${GROUP_A}:1`;
  env.state.local.auctions = { [key]: auction('1', { highestBid: 100000 }) };
  await tick(env);
  await tick(env);
  env.state.local.auctions = { [key]: auction('1', { highestBid: 130000 }) };
  await tick(env);

  assert.deepEqual(plain(env.state.local.auctionPriceLog[key]).map(([, price]) => price), [100000, 130000]);
});

test('automatic sweeps respect quiet hours and the hourly cap, and each one is logged', async () => {
  const key = `${GROUP_A}:1`;
  const seed = (env) => {
    env.state.local.auctions = { [key]: auction('1', { deadlineAt: Date.now() + 10 * MINUTE }) };
    env.state.local.auctionWatch = { [key]: { addedAt: 1 } };
    env.state.sync.auctionBackgroundSweep = 'watched';
  };

  const quiet = loadBackground();
  seed(quiet);
  quiet.state.sync.auctionQuietHours = { enabled: true, from: '00:00', to: '23:59' };
  await tick(quiet);
  assert.equal(quiet.state.windows.length, 0);

  const capped = loadBackground();
  seed(capped);
  capped.state.sync.auctionPace = 'careful';
  capped.state.local.auctionAutoSweepLog = Array.from({ length: 8 }, (_, index) => Date.now() - (index + 1) * MINUTE);
  await tick(capped);
  assert.equal(capped.state.windows.length, 0);

  const allowed = loadBackground();
  seed(allowed);
  await tick(allowed);
  assert.equal(allowed.state.windows.length, 1);
  assert.equal(allowed.state.local.auctionAutoSweepLog.length, 1);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a sweep status left "running" by a previous run is cleared when the app starts again', async () => {
  const interrupted = { running: true, phase: 'Đang đọc chi tiết bài mới 5/25', startedAt: 1000, updatedAt: 2000, log: [{ mode: 'group' }] };
  const env = loadBackground({ local: { auctionSweepStatus: interrupted } });
  await settle();

  const status = env.state.local.auctionSweepStatus;
  assert.equal(status.running, false);
  assert.equal(status.result, 'stopped');
  assert.equal(status.finishedAt, 2000);
  assert.equal(status.log.length, 1);
});

test('after an interrupted sweep a new sweep can start straight away', async () => {
  const env = loadBackground({ local: { auctionSweepStatus: { running: true, phase: 'Đang đọc chi tiết bài mới 5/25', updatedAt: Date.now() - 60 * 60 * 1000 } } });
  await settle();

  assert.equal((await env.send({ type: 'startAuctionSweep' })).running, true);
  assert.equal(env.state.windows.length, 1);
});

test('a finished sweep status is left as it was when the app starts', async () => {
  const done = { running: false, result: 'done', finishedAt: 5000, updatedAt: 5000, log: [] };
  const env = loadBackground({ local: { auctionSweepStatus: done } });
  await settle();

  assert.deepEqual(plain(env.state.local.auctionSweepStatus), done);
});

test('reloading one post opens only that post, even if it was read a moment ago', async () => {
  const env = loadBackground();
  const now = Date.now();
  env.state.local.auctions = byKey(
    auction('1', { deepScannedAt: now - 1000 }),
    auction('2', { deepScannedAt: now - 1000 })
  );
  const reply = await env.send({ type: 'reloadAuctionPost', key: auction('1').key });

  assert.equal(reply.ok, true);
  assert.equal(env.state.windows.length, 1);
  assert.equal(env.state.windows[0].url, auction('1').url);
  await pageLoaded(env);
  assert.equal(env.state.sent.at(-1)[1].postId, '1');
  assert.equal(env.state.local.auctionSweepStatus.currentKey, auction('1').key);
  await stepDone(env);

  assert.deepEqual(plain(env.state.removedWindows), [500]);
  assert.equal(env.state.local.auctionSweepStatus.running, false);
  assert.equal(env.state.windows.length, 1);
});

test('reloading a post that is ended or locked still opens it', async () => {
  const env = loadBackground();
  env.state.local.auctions = byKey(auction('1', { boughtOut: true, commentsLocked: true }));
  const reply = await env.send({ type: 'reloadAuctionPost', key: auction('1').key });
  assert.equal(reply.ok, true);
  assert.equal(env.state.windows[0].url, auction('1').url);
});

test('reloading refuses while a sweep runs, and for unknown posts or posts without a link', async () => {
  const env = loadBackground();
  env.state.local.auctions = byKey(auction('1'), auction('2', { postId: '', url: '' }));

  assert.deepEqual(plain(await env.send({ type: 'reloadAuctionPost', key: 'nope' })), { ok: false, reason: 'unknown' });
  assert.deepEqual(plain(await env.send({ type: 'reloadAuctionPost', key: auction('2').key })), { ok: false, reason: 'no-link' });
  assert.equal(env.state.windows.length, 0);

  await env.send({ type: 'startAuctionSweep', force: true });
  const busy = await env.send({ type: 'reloadAuctionPost', key: auction('1').key });
  assert.deepEqual(plain(busy), { ok: false, reason: 'busy' });
  assert.equal(env.state.windows.length, 1);
});

test('reloading one post does not make the next full sweep look fresh', async () => {
  const env = loadBackground();
  env.state.local.auctions = byKey(auction('1'));
  await env.send({ type: 'reloadAuctionPost', key: auction('1').key });
  await pageLoaded(env);
  await stepDone(env);

  const reply = await env.send({ type: 'startAuctionSweep' });
  assert.equal(reply.skipped, undefined);
  assert.equal(env.state.windows.length, 2);
});

test('a post that turns out to be deleted is marked unavailable when reloaded', async () => {
  const env = loadBackground();
  env.state.local.auctions = byKey(auction('1'));
  await env.send({ type: 'reloadAuctionPost', key: auction('1').key });
  await pageLoaded(env);
  await env.send({ type: 'auctionSweepStepDone', unavailable: true }, SWEEP_TAB);
  assert.equal(env.state.local.auctions[auction('1').key].unavailable, true);
});


test('a full sweep reopens an ended post once to read its final price', async () => {
  const env = loadBackground();
  const ended = Date.now() - 2 * HOUR;
  env.state.local.auctions = byKey(auction('1', { deadlineAt: ended, deepScannedAt: ended - 60 * 1000 }));
  await env.send({ type: 'startAuctionSweep' });

  assert.equal(env.state.windows[0].url, auction('1').url);
  await pageLoaded(env);
  assert.equal(plain(env.state.sent.at(-1)[1]).kind, 'final');
  await stepDone(env);
  assert.ok(env.state.local.auctions[auction('1').key].finalTriedAt);
});

test('the final price scan can be started on its own and does not scan groups', async () => {
  const env = loadBackground();
  const ended = Date.now() - 2 * HOUR;
  env.state.local.auctions = byKey(auction('1', { deadlineAt: ended, deepScannedAt: ended - 1, finalTriedAt: Date.now() }));

  assert.equal((await env.send({ type: 'startFinalScan' })).running, true);
  await pageLoaded(env);
  await stepDone(env);

  assert.equal(env.state.updated.length, 0);
  assert.equal(env.state.local.auctionSweepStatus.partial, true);
});

test('the final price scan reports when there is nothing to read', async () => {
  const env = loadBackground();

  assert.equal((await env.send({ type: 'startFinalScan' })).skipped, true);
  assert.equal(env.state.windows.length, 0);
});
