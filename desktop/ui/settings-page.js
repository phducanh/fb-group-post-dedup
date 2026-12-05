'use strict';

// Trang "Cài đặt" dạng nhóm bo góc như Cài đặt hệ thống macOS: tài khoản, quét, thông báo, từ khoá,
// nhóm theo dõi, người bán đã ẩn, dữ liệu.
(function (root) {
  const { h, icon, swapIfChanged } = root.AppDom;
  const { parseBackup } = root.AuctionBackup;
  const MAX_AGE_RANGE = { min: 1, max: 60 };

  function row(label, control, hint) {
    return h('div', { class: 'prefs-row' }, h('div', { class: 'prefs-text' }, h('span', { class: 'prefs-label', text: label }), hint ? h('small', { class: 'hint', text: hint }) : null), h('div', { class: 'prefs-control' }, control));
  }

  function group(title, rows, footnote) {
    return h('section', { class: 'prefs-group' }, h('h2', { text: title }), h('div', { class: 'prefs-card' }, rows), footnote ? h('p', { class: 'footnote', text: footnote }) : null);
  }

  function toggle(checked, onChange, label) {
    return h('input', { type: 'checkbox', class: 'switch', checked, 'aria-label': label, onChange: (event) => onChange(event.target.checked) });
  }

  function select(options, value, onChange, label) {
    const node = h('select', { class: 'popup-button', 'aria-label': label, onChange: (event) => onChange(event.target.value) }, options.map(([id, text]) => h('option', { value: id, text })));
    node.value = value;
    return node;
  }

  // Danh sách trình duyệt trên máy (chỉ app desktop có): đọc một lần ở nền, xong thì vẽ lại ngay
  // (trang chỉ tự vẽ lại mỗi 30 giây).
  let browserList = null;
  let browserLoading = false;

  function loadBrowsers(ctx) {
    if (browserList || browserLoading || !root.desktopApp.listBrowsers) return;
    browserLoading = true;
    root.desktopApp.listBrowsers().then((list) => { browserList = list; }, () => { browserList = []; }).finally(() => {
      browserLoading = false;
      ctx.patch({});
    });
  }

  function browserRow(app, ctx) {
    if (typeof app.browserPath !== 'string' || !root.desktopApp.listBrowsers) return [];
    loadBrowsers(ctx);
    const system = app.platform === 'win32' ? 'Windows' : 'macOS';
    const options = [['', `Trình duyệt mặc định của ${system}`], ...(browserList || []).map((item) => [item.path, item.name])];
    // Trình duyệt đã chọn mà không còn trên máy: vẫn hiện để biết app sẽ quay về mặc định.
    // Windows lưu đường dẫn .exe (không phân biệt hoa thường), macOS lưu đường dẫn .app.
    const sameBrowser = (id) => (app.platform === 'win32' ? id.toLowerCase() === app.browserPath.toLowerCase() : id === app.browserPath);
    const selected = (options.find(([id]) => id && sameBrowser(id)) || [app.browserPath])[0];
    if (app.browserPath && !options.some(([id]) => id && sameBrowser(id))) options.push([app.browserPath, `${app.browserPath.split(/[\\/]/).pop().replace(/\.(app|exe)$/i, '')} (không tìm thấy)`]);
    const choose = (value) => root.desktopApp.setPref('browserPath', value).catch(() => ctx.sheets.toast('Không chọn được trình duyệt này'));
    return [row('Mở link Facebook bằng', select(options, selected, choose, 'Trình duyệt mở link'), 'Áp dụng cho nút Mở trên Facebook và link trong app. Không tìm thấy hoặc mở lỗi thì dùng trình duyệt mặc định.')];
  }

  function chips(items, onRemove, emptyText) {
    if (items.length === 0) return h('span', { class: 'secondary small', text: emptyText });
    return h('div', { class: 'chips' }, items.map((item) => h('button', { type: 'button', class: 'chip-btn', title: 'Bỏ', onClick: () => onRemove(item) }, item, icon('close', 11))));
  }

  function addField(placeholder, buttonLabel, onAdd) {
    const input = h('input', { type: 'text', placeholder, autocomplete: 'off', 'aria-label': placeholder });
    const submit = () => {
      if (!input.value.trim()) return;
      onAdd(input.value.trim());
      input.value = '';
    };
    input.addEventListener('keydown', (event) => event.key === 'Enter' && submit());
    return h('div', { class: 'add-field' }, input, h('button', { type: 'button', class: 'btn', onClick: submit }, buttonLabel));
  }

  // Săn kèo rẻ: từ khoá + giá trần (+ tên khác, vd viết tắt / viết lái). Bài khớp và giá không quá trần sẽ được báo.
  function dealsBlock(ctx) {
    const { store, sheets, state } = ctx;
    const { deals } = state.alertSettings;
    const field = (placeholder, className) => h('input', { type: 'text', class: className, placeholder, autocomplete: 'off', 'aria-label': placeholder });
    const keyword = field('Từ khoá, vd: gạo gấu', 'deal-keyword');
    const price = field('Giá trần, vd: 300k', 'deal-price');
    const aliases = field('Tên khác, cách nhau dấu phẩy (tuỳ chọn)', 'deal-aliases');
    const submit = () => {
      const deal = root.AuctionAlerts.buildDeal({ keyword: keyword.value, price: price.value, aliases: aliases.value });
      if (!deal) return sheets.toast('Nhập từ khoá và giá trần hợp lệ, ví dụ 300k hoặc 8tr.');
      store.saveDeals([...deals.filter((item) => item.keyword !== deal.keyword), deal]);
      [keyword, price, aliases].forEach((input) => { input.value = ''; });
      return undefined;
    };
    [keyword, price, aliases].forEach((input) => input.addEventListener('keydown', (event) => event.key === 'Enter' && submit()));
    const money = new Intl.NumberFormat('vi-VN');
    const list = deals.length === 0
      ? h('span', { class: 'secondary small', text: 'Chưa có mục nào' })
      : h('div', { class: 'chips' }, deals.map((deal) => h('button', { type: 'button', class: 'chip-btn', title: deal.aliases.length ? `Tên khác: ${deal.aliases.join(', ')}` : 'Bỏ', onClick: () => store.saveDeals(deals.filter((item) => item !== deal)) }, `${deal.keyword} ≤ ${money.format(deal.maxPrice)} ₫`, icon('close', 11))));
    return h('div', { class: 'prefs-row stack' }, h('div', { class: 'prefs-text' }, h('span', { class: 'prefs-label', text: 'Săn kèo rẻ' }), h('small', { class: 'hint', text: 'Báo khi bài còn đấu được khớp từ khoá (hoặc tên khác) và giá hiện tại hoặc giá mua đứt không quá giá trần.' })), list, h('div', { class: 'deal-form' }, keyword, price, aliases, h('button', { type: 'button', class: 'btn', onClick: submit }, 'Thêm')));
  }

  // Gemini: nhận ra bài bán món trong "Săn kèo rẻ" dù tên viết tắt / viết lái. Mặc định tắt; khoá chỉ nằm trong máy.
  function aiGroup(ctx) {
    const { store, sheets, state } = ctx;
    const { ai } = state.alertSettings;
    const { dayOf, DAILY_LIMIT } = root.AuctionAiMatch;
    const keyInput = h('input', { type: 'password', class: 'ai-key', placeholder: ai.apiKey ? 'Đã lưu khoá (dán khoá mới để thay)' : 'Dán khoá API Gemini', autocomplete: 'off', spellcheck: false, 'aria-label': 'Khoá API Gemini' });
    const saveKey = async () => {
      if (!keyInput.value.trim()) return;
      await store.saveAiKey(keyInput.value);
      keyInput.value = '';
      sheets.toast('Đã lưu khoá Gemini');
    };
    keyInput.addEventListener('keydown', (event) => event.key === 'Enter' && saveKey());
    const model = h('input', { type: 'text', class: 'ai-model', value: ai.model, autocomplete: 'off', spellcheck: false, 'aria-label': 'Tên model Gemini' });
    model.addEventListener('change', () => store.saveAi({ model: model.value.trim() }));
    const used = state.aiUsage.day === dayOf(Date.now()) ? state.aiUsage.count : 0;
    const status = state.aiStatus;
    const statusText = !status ? 'Chưa gọi lần nào.' : status.ok ? `Lần gần nhất: thành công, ${root.AppFormat.formatAgo(Date.now() - status.at)} trước.` : `Lần gần nhất lỗi: ${status.error}.`;
    return group(
      'Gemini (tên viết tắt, viết lái)',
      [
        row('Nhờ Gemini nhận ra món', toggle(ai.enabled, (enabled) => store.saveAi({ enabled }), 'Nhờ Gemini nhận ra món'), 'Chỉ hỏi bài còn đấu được, giá không quá giá trần và chưa khớp bằng từ khoá. Gửi tên món và đoạn đầu bài tới Google, không gửi tên người bán.'),
        row('Khoá API', h('span', { class: 'inline' }, keyInput, h('button', { type: 'button', class: 'btn', onClick: saveKey }, 'Lưu'), ai.apiKey ? h('button', { type: 'button', class: 'btn danger-text', onClick: () => store.saveAiKey('') }, 'Xoá') : null), 'Lấy miễn phí ở Google AI Studio. Khoá chỉ lưu trong máy này và không nằm trong file sao lưu.'),
        row('Model', model, 'Mặc định luôn trỏ tới bản Flash-Lite mới nhất.'),
        row('Hôm nay', h('span', { class: 'secondary', text: `${used}/${DAILY_LIMIT} lượt` }), statusText),
      ],
      'Mỗi cặp (bài, món) chỉ hỏi một lần. Lỗi hoặc hết hạn mức thì app tạm nghỉ rồi tự thử lại.'
    );
  }

  // Đồng bộ qua GitHub: một file JSON trong repo private của người dùng, dùng chung giữa máy tính và điện thoại.
  function syncGroup(ctx) {
    const { store, sheets, state } = ctx;
    const { ghSync, ghSyncStatus: status } = state;
    const SYNC_STALE_MS = 2 * 60 * 1000;
    const repoInput = h('input', { type: 'text', class: 'ai-model', value: ghSync.repo, placeholder: 'ten-ban/dau-gia-data', autocomplete: 'off', spellcheck: false, 'aria-label': 'Repo GitHub' });
    repoInput.addEventListener('change', () => store.saveGhSync({ repo: repoInput.value.trim() }));
    const tokenInput = h('input', { type: 'password', class: 'ai-key', placeholder: ghSync.hasToken ? 'Đã lưu token (dán token mới để thay)' : 'Dán token GitHub', autocomplete: 'off', spellcheck: false, 'aria-label': 'Token GitHub' });
    const saveToken = async () => {
      if (!tokenInput.value.trim()) return;
      await store.saveGhToken(tokenInput.value);
      tokenInput.value = '';
      sheets.toast('Đã lưu token GitHub');
    };
    tokenInput.addEventListener('keydown', (event) => event.key === 'Enter' && saveToken());
    const isRunning = Boolean(status.runningSince) && Date.now() - status.runningSince < SYNC_STALE_MS;
    const syncNow = async (button) => {
      button.disabled = true;
      const result = await store.syncNow();
      sheets.toast(result && result.ok ? 'Đã đồng bộ' : (result && result.error) || 'Đồng bộ không thành công');
    };
    const statusText = isRunning ? 'Đang đồng bộ…' : status.lastError ? `Lỗi: ${status.lastError}` : status.lastSyncAt ? `Gần nhất: ${root.AppFormat.formatAgo(Date.now() - status.lastSyncAt)} trước.` : 'Chưa đồng bộ lần nào.';
    const syncButton = h('button', { type: 'button', class: 'btn', disabled: isRunning, onClick: (event) => syncNow(event.currentTarget) }, 'Đồng bộ ngay');
    return group(
      'Đồng bộ GitHub',
      [
        row('Đồng bộ giữa các máy', toggle(ghSync.enabled, async (enabled) => { await store.saveGhSync({ enabled }); if (enabled) store.syncNow(); }, 'Đồng bộ giữa các máy'), 'Giữ danh sách bài, theo dõi, lịch sử giá và cài đặt giống nhau giữa máy tính và điện thoại. Tự đồng bộ khi mở app và mỗi 15 phút.'),
        row('Repo', repoInput, 'Một repo private trống của bạn, vd. ten-ban/dau-gia-data. Đừng dùng repo chứa code.'),
        row('Token', h('span', { class: 'inline' }, tokenInput, h('button', { type: 'button', class: 'btn', onClick: saveToken }, 'Lưu'), ghSync.hasToken ? h('button', { type: 'button', class: 'btn danger-text', onClick: () => store.saveGhToken('') }, 'Xoá') : null), 'Tạo Fine-grained token ở GitHub → Settings → Developer settings, chỉ cấp cho đúng repo trên, quyền Contents: Read and write. Token chỉ lưu trong máy này và không nằm trong file sao lưu.'),
        row('Trạng thái', h('span', { class: 'inline' }, syncButton), statusText),
      ],
      'Cùng một repo và token trên mọi máy. Xoá bài, bỏ theo dõi hay đổi cài đặt ở máy này sẽ áp sang máy kia ở lần đồng bộ sau; lịch sử commit của repo là bản sao lưu.'
    );
  }

  // Giờ yên lặng: trong khoảng này app không tự quét nền (nhắc giờ và thông báo vẫn hoạt động).
  function quietRow(ctx) {
    const quiet = ctx.state.alertSettings.quietHours;
    const save = (patch) => ctx.store.saveSetting('auctionQuietHours', { ...quiet, ...patch });
    const time = (value, key, label) => h('input', { type: 'time', value, 'aria-label': label, onChange: (event) => event.target.value && save({ [key]: event.target.value }) });
    return row(
      'Giờ yên lặng',
      h('span', { class: 'inline' }, toggle(quiet.enabled, (enabled) => save({ enabled }), 'Bật giờ yên lặng'), time(quiet.from, 'from', 'Từ giờ'), h('span', { text: 'đến' }), time(quiet.to, 'to', 'Đến giờ')),
      'Không tự quét nền trong khoảng này. Nhắc giờ và thông báo vẫn hoạt động.'
    );
  }

  function groupName(state, key) {
    const known = state.records.find((record) => record.groupKey === key && record.groupName);
    return known ? known.groupName : '';
  }

  // Trả về false nếu người dùng huỷ (Android hỏi nơi lưu file).
  async function download(text, filename, type = 'application/json') {
    if (root.desktopApp.saveFile) return root.desktopApp.saveFile(filename, text);
    const link = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: filename });
    link.click();
    URL.revokeObjectURL(link.href);
    return true;
  }

  async function importFile(file, ctx) {
    const text = await file.text();
    const preview = parseBackup(text);
    if (!preview.ok) return ctx.sheets.toast(`Không khôi phục được: ${preview.error}`);
    const names = [...Object.keys(preview.local), ...Object.keys(preview.sync)].join(', ');
    const ok = await ctx.sheets.confirmSheet({ title: 'Khôi phục dữ liệu?', message: `Sẽ ghi đè các mục: ${names}.`, confirmLabel: 'Khôi phục' });
    if (!ok) return;
    await ctx.store.importBackupText(text);
    ctx.sheets.toast(preview.problems.length ? `Đã khôi phục (bỏ qua ${preview.problems.length} mục không hợp lệ)` : 'Đã khôi phục dữ liệu');
  }

  function notificationHint(app, store) {
    if (store.can('systemSettingsMac')) return 'Không thấy thông báo thử thì bật quyền cho app trong Cài đặt hệ thống > Thông báo.';
    if (app.platform === 'extension') return 'Không thấy thông báo thử thì cho phép Chrome gửi thông báo trong cài đặt của Chrome và của hệ điều hành.';
    return 'Không thấy thông báo thử thì bật quyền thông báo cho app trong cài đặt của điện thoại.';
  }

  // Bài chưa đọc được hết thông tin: copy báo cáo (toàn văn bài + comment chưa hiểu) để gửi bổ sung kiểu viết cho bộ đọc.
  function samplesRow(ctx) {
    const { state, store, sheets } = ctx;
    const count = state.samples.length;
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(root.AppExports.sampleReport(state.samples, state.recordsByKey));
        sheets.toast(`Đã copy ${count} bài`);
      } catch (_error) {
        sheets.toast('Không copy được, hãy mở từng bài và copy tay.');
      }
    };
    const clear = async () => {
      const ok = await sheets.confirmSheet({ title: 'Xoá mẫu nội dung?', message: 'Xoá nội dung đã lưu của các bài chưa đọc được. Lượt quét sau sẽ lưu lại nếu bài vẫn thiếu thông tin.', confirmLabel: 'Xoá', danger: true });
      if (ok) await store.clearSamples();
    };
    const control = count ? h('span', { class: 'inline' }, h('button', { type: 'button', class: 'btn', onClick: copy }, 'Copy báo cáo'), h('button', { type: 'button', class: 'btn danger-text', onClick: clear }, 'Xoá')) : null;
    return row(`Bài chưa đọc được: ${count}`, control, count ? 'Gồm toàn văn bài và các comment có số chưa hiểu, để gửi bổ sung kiểu viết.' : 'Mọi bài đã quét đều đọc được đủ thông tin.');
  }

  function render(container, ctx) {
    const { state, store, sheets } = ctx;
    const { app, scanSettings, alertSettings } = state;
    const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onChange: (event) => { const [file] = event.target.files; event.target.value = ''; if (file) importFile(file, ctx); } });

    const age = h('input', { type: 'number', class: 'stepper', min: MAX_AGE_RANGE.min, max: MAX_AGE_RANGE.max, step: 1, value: scanSettings.maxAgeDays, 'aria-label': 'Số ngày' });
    age.addEventListener('change', () => {
      const days = Math.round(Number(age.value));
      if (days >= MAX_AGE_RANGE.min && days <= MAX_AGE_RANGE.max) store.saveSetting('auctionMaxAgeDays', days);
      else age.value = scanSettings.maxAgeDays;
    });

    const page = h(
      'div',
      { class: 'page-scroll' },
      h(
        'div',
        { class: 'page-inner' },
        // Extension dùng phiên Facebook của Chrome nên không có mục đăng nhập riêng.
        !store.can('facebookLogin') ? null : group('Tài khoản Facebook', [
          state.session ? row(state.session.status === 'checkpoint' ? 'Facebook đang yêu cầu xác minh' : 'Phiên đăng nhập đã hết hạn', h('button', { type: 'button', class: 'btn primary', onClick: () => root.desktopApp.openLogin() }, 'Xử lý'), 'Quét đang tạm dừng. Hoàn tất trong cửa sổ Facebook, app sẽ tự quét lại.') : null,
          row(app.loggedIn ? 'Đã đăng nhập' : 'Chưa đăng nhập', h('button', { type: 'button', class: `btn ${app.loggedIn ? '' : 'primary'}`, onClick: () => root.desktopApp.openLogin() }, app.loggedIn ? 'Mở cửa sổ Facebook' : 'Đăng nhập'), 'App có phiên đăng nhập riêng, không dùng chung với Chrome và không lưu mật khẩu.'),
        ]),
        group(
          'Quét',
          [
            row('Chỉ quét bài đăng trong', h('span', { class: 'inline' }, age, h('span', { text: 'ngày gần nhất' }))),
            row('Bỏ qua bài đã khoá bình luận', toggle(scanSettings.skipLockedComments, (value) => store.saveSetting('auctionSkipLocked', value), 'Bỏ qua bài đã khoá bình luận')),
            row('Tự quét nền', select([['off', 'Tắt'], ['watched', 'Bài theo dõi sắp hết hạn'], ['all', 'Thêm quét đủ mỗi giờ']], alertSettings.backgroundSweep, (value) => store.saveSetting('auctionBackgroundSweep', value), 'Tự quét nền'), 'Quét bài đang theo dõi mỗi 2 phút khi còn dưới 15 phút.'),
            row('Tốc độ quét', select([['fast', 'Nhanh'], ['normal', 'Bình thường (khuyên dùng)'], ['careful', 'Cẩn thận']], alertSettings.pace, (value) => store.saveSetting('auctionPace', value), 'Tốc độ quét'), 'Nghỉ ngẫu nhiên giữa các lần mở trang và giới hạn số lượt tự quét mỗi giờ, để không dồn dập tài khoản Facebook.'),
            quietRow(ctx),
            ...(store.can('sweepWindow') ? [row('Hiện cửa sổ quét', toggle(app.showSweepWindow, (value) => root.desktopApp.setPref('showSweepWindow', value), 'Hiện cửa sổ quét'), 'Bật để xem Facebook đang hiện gì khi quét không ra bài.')] : []),
            ...browserRow(app, ctx),
            ...(store.can('openAtLogin') ? [row('Mở app khi đăng nhập macOS', toggle(app.openAtLogin, (value) => root.desktopApp.setPref('openAtLogin', value), 'Mở app khi đăng nhập macOS'))] : []),
            ...(app.platform === 'android' ? [row('Chạy nền để nhắc giờ', toggle(app.runInBackground, (value) => root.desktopApp.setPref('runInBackground', value), 'Chạy nền để nhắc giờ'), 'Hiện một thông báo cố định để Android không tắt app. Quét Facebook chỉ chạy khi app đang mở.')] : []),
          ],
          'Đừng chạy extension Chrome và app cùng lúc trên một tài khoản: hai bên cùng quét sẽ gấp đôi số lần mở trang.'
        ),
        group(
          'Thông báo',
          [
            row('Nhắc trước giờ kết thúc', select([['watched', 'Bài đang theo dõi'], ['all', 'Mọi bài còn hạn'], ['off', 'Tắt']], alertSettings.reminders, (value) => store.saveSetting('auctionReminders', value), 'Nhắc trước giờ kết thúc'), 'Nhắc khi còn 30, 10 và 2 phút.'),
            ...(app.platform === 'android' ? [row('Báo giờ chính xác', app.exactAlarmsAllowed ? h('span', { class: 'secondary', text: 'Đã bật' }) : h('button', { type: 'button', class: 'btn primary', onClick: () => root.desktopApp.openAlarmSettings() }, 'Cho phép…'), app.exactAlarmsAllowed ? 'Nhắc 30, 10 và 2 phút sẽ đúng giờ kể cả khi màn hình tắt.' : 'Android cần quyền "Báo thức & lời nhắc" thì nhắc giờ mới đúng giây khi màn hình tắt. Chưa cấp thì có thể trễ vài phút.')] : []),
            row('Kiểm tra thông báo', h('span', { class: 'inline' }, h('button', { type: 'button', class: 'btn', onClick: () => root.desktopApp.testNotification() }, 'Gửi thử'), h('button', { type: 'button', class: 'btn', onClick: () => root.desktopApp.openNotificationSettings() }, store.can('systemSettingsMac') ? 'Cài đặt macOS…' : 'Cài đặt thông báo…')), notificationHint(app, store)),
            h('div', { class: 'prefs-row stack' }, h('div', { class: 'prefs-text' }, h('span', { class: 'prefs-label', text: 'Từ khoá theo dõi' }), h('small', { class: 'hint', text: 'Báo khi có bài mới chứa tất cả các từ.' })), chips(alertSettings.keywords, (keyword) => store.saveKeywords(alertSettings.keywords.filter((item) => item !== keyword)), 'Chưa có từ khoá'), addField('Thêm từ khoá, vd: sony a7', 'Thêm', (value) => store.saveKeywords([...alertSettings.keywords, value]))),
            dealsBlock(ctx),
          ]
        ),
        aiGroup(ctx),
        syncGroup(ctx),
        group('Nhóm theo dõi', [
          ...state.groups.map((key) => row(groupName(state, key) || key, h('button', { type: 'button', class: 'btn danger-text', onClick: () => store.saveGroups(state.groups.filter((item) => item !== key)) }, 'Bỏ'), groupName(state, key) ? key : '')),
          h('div', { class: 'prefs-row stack' }, addField('Dán link nhóm hoặc id', 'Thêm nhóm', (value) => store.addGroup(value))),
        ]),
        group('Người bán đã ẩn', [h('div', { class: 'prefs-row stack' }, chips(state.hiddenAuthors, (name) => store.showAuthor(name), 'Chưa ẩn ai'))], 'Bấm tên để hiện lại bài của người đó.'),
        group(
          'Dữ liệu',
          [
            row('Sao lưu', h('button', { type: 'button', class: 'btn', onClick: async () => { if (await download(await store.exportBackupJson(), `dau-gia-sao-luu-${new Date().toISOString().slice(0, 10)}.json`)) sheets.toast('Đã tạo file sao lưu'); } }, 'Tải file…'), 'Danh sách bài, lịch sử giá, bài theo dõi, người bán đã ẩn và cài đặt.'),
            // Android sao lưu tự động nhưng không mở được thư mục: chỉ hiện trạng thái.
            ...(store.can('autoBackup') ? [row('Sao lưu tự động', store.can('backupFolder') ? h('button', { type: 'button', class: 'btn', onClick: () => root.desktopApp.openBackups() }, 'Mở thư mục') : null, app.lastBackupAt ? `Mỗi ngày một bản, giữ 7 bản. Gần nhất: ${root.AppFormat.formatAgo(Date.now() - app.lastBackupAt)}.` : 'Mỗi ngày một bản, giữ 7 bản. Chưa có bản nào.')] : []),
            row('Khôi phục', h('button', { type: 'button', class: 'btn', onClick: () => fileInput.click() }, 'Chọn file…'), 'Dùng được cho file sao lưu của extension.'),
            row('Xuất danh sách bài', h('button', { type: 'button', class: 'btn', onClick: async () => { if (await download(root.AppExports.buildCsv(state.records), `dau-gia-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv')) sheets.toast('Đã xuất file CSV'); } }, 'Tải CSV…'), 'Mở được bằng Excel: hạn, giá, lượt trả giá, sản phẩm, người đăng, nhóm, link.'),
            samplesRow(ctx),
            row('Xoá dữ liệu quét', h('button', { type: 'button', class: 'btn danger-text', onClick: async () => { const ok = await sheets.confirmSheet({ title: 'Xoá dữ liệu quét?', message: 'Xoá danh sách bài, mẫu nội dung và danh sách bài đã xong. Lịch sử giá, bài theo dõi và người bán đã ẩn được giữ lại.', confirmLabel: 'Xoá', danger: true }); if (ok) { await store.clearScanData(); sheets.toast('Đã xoá dữ liệu quét'); } } }, 'Xoá…')),
          ],
          app.dataFile ? `Dữ liệu lưu tại ${app.dataFile}` : ''
        ),
        fileInput
      )
    );
    const scroller = container.querySelector('.page-scroll');
    const scrollTop = scroller ? scroller.scrollTop : 0;
    if (swapIfChanged(container, [page]) && scrollTop) container.querySelector('.page-scroll').scrollTop = scrollTop;
  }

  root.AppSettings = { render };
})(globalThis);
