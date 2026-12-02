'use strict';

// Hai thao tác lên tài khoản Facebook của bạn, luôn hỏi xác nhận trước: chặn người trả giá cao nhất, và gửi
// bình luận trả giá nhanh vào bài. Việc thực hiện nằm ở tiến trình chính (profile-block.js / comment-poster.js).
(function (root) {
  const { h } = root.AppDom;
  const { parseAmount } = root.AuctionCore;
  const { formatBidComment, cleanBidComment } = root.AppActions;
  const { AppSheets: sheets } = root;
  const BLOCK_TIMEOUT_MS = 70 * 1000;
  const COMMENT_MAX_LENGTH = 100;

  const pendingBlocks = new Map();
  let posting = false;

  // Kết quả chặn do background.js gửi về (blockResult) sau khi cửa sổ ẩn chặn xong hoặc thất bại.
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== 'blockResult') return;
    const pending = pendingBlocks.get(message.requestId);
    if (!pending) return;
    pendingBlocks.delete(message.requestId);
    clearTimeout(pending.timer);
    sheets.toast(message.ok ? `Đã chặn ${pending.name}` : message.message || 'Chặn thất bại, hãy chặn thủ công trên Facebook.');
  });

  async function blockBidder(record) {
    const bidder = record.highestBidder;
    if (!bidder || !bidder.profileUrl) return;
    const confirmed = await sheets.confirmSheet({
      title: `Chặn ${bidder.name}?`,
      message: 'App sẽ mở trang cá nhân của họ trong cửa sổ ẩn và chặn qua Facebook. Họ sẽ không xem được hồ sơ của bạn và ngược lại. Bỏ chặn được trong Cài đặt Facebook > Chặn.',
      confirmLabel: 'Chặn',
      danger: true,
    });
    if (!confirmed) return;
    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => {
      pendingBlocks.delete(requestId);
      sheets.toast('Chưa nhận được kết quả chặn. Hãy kiểm tra trên Facebook.');
    }, BLOCK_TIMEOUT_MS);
    pendingBlocks.set(requestId, { name: bidder.name, timer });
    const reply = await chrome.runtime.sendMessage({ type: 'startProfileBlock', url: bidder.profileUrl, requestId });
    if (reply && reply.ok) sheets.toast(`Đang chặn ${bidder.name}…`);
    else {
      pendingBlocks.delete(requestId);
      clearTimeout(timer);
      sheets.toast('Không mở được trang cá nhân để chặn.');
    }
  }

  // Nền tảng không tự gửi bình luận được (Android): chép nội dung (sửa được) vào clipboard rồi mở bài trên Facebook.
  function copyBid(record, amount) {
    const input = h('input', { type: 'text', maxlength: COMMENT_MAX_LENGTH, autocomplete: 'off', 'aria-label': 'Nội dung bình luận', value: formatBidComment(amount) });
    const error = h('p', { class: 'form-error', role: 'alert' });
    const copyAndOpen = async () => {
      const text = cleanBidComment(input.value);
      if (!text) {
        error.textContent = 'Nhập nội dung bình luận.';
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
      } catch (_error) {
        error.textContent = 'Không chép được. Hãy tự gõ nội dung vào bài.';
        return;
      }
      sheets.close();
      sheets.toast(`Đã chép "${text}". Dán vào ô bình luận trên Facebook rồi gửi.`);
      root.desktopApp.openExternal(record.url);
    };
    sheets.open(
      h(
        'form',
        { class: 'sheet-body form', onSubmit: (event) => { event.preventDefault(); copyAndOpen(); } },
        h('h2', { text: 'Trả giá trên Facebook' }),
        h('p', { class: 'secondary', text: root.AppList.titleOf(record) }),
        h('label', { class: 'form-row' }, h('span', { class: 'form-label', text: 'Nội dung bình luận (sửa được)' }), input),
        h('p', { class: 'hint', text: 'App chép nội dung này rồi mở bài trên Facebook. Bạn dán vào ô bình luận và gửi. Gửi xong, vào chi tiết bài bấm "Tôi đang đấu bài này" để app báo khi bị vượt giá.' }),
        error,
        h(
          'div',
          { class: 'sheet-actions' },
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onClick: () => sheets.close() }, 'Huỷ'),
          h('button', { type: 'submit', class: 'btn primary' }, 'Chép và mở bài')
        )
      )
    );
    input.focus();
    input.select();
  }

  // Hỏi lại nội dung (sửa được) rồi mới gửi. Gửi xong thì ghi nhận là bài mình đang đấu.
  function quickBid(record, amount, { store }) {
    if (!store.can('comment')) return copyBid(record, amount);
    const input = h('input', { type: 'text', maxlength: COMMENT_MAX_LENGTH, autocomplete: 'off', 'aria-label': 'Nội dung bình luận', value: formatBidComment(amount) });
    const error = h('p', { class: 'form-error', role: 'alert' });

    const send = async () => {
      const text = cleanBidComment(input.value);
      if (!text) {
        error.textContent = 'Nhập nội dung bình luận.';
        return;
      }
      if (posting) return;
      posting = true;
      sheets.close();
      sheets.toast('Đang gửi bình luận… (vài giây)');
      try {
        const result = await root.desktopApp.postComment({ url: record.url, text });
        if (!result.ok) {
          sheets.toast(result.message);
          return;
        }
        const paid = parseAmount(text);
        if (paid) await store.setMyBid(record, { amount: paid });
        sheets.toast(`Đã gửi "${text}". App sẽ báo khi có người trả cao hơn bạn.`);
      } catch (failure) {
        sheets.toast(`Không gửi được: ${failure.message}`);
      } finally {
        posting = false;
      }
    };

    sheets.open(
      h(
        'form',
        { class: 'sheet-body form', onSubmit: (event) => { event.preventDefault(); send(); } },
        h('h2', { text: 'Gửi bình luận trả giá?' }),
        h('p', { class: 'secondary', text: root.AppList.titleOf(record) }),
        h('label', { class: 'form-row' }, h('span', { class: 'form-label', text: 'Nội dung bình luận (sửa được)' }), input),
        h('p', { class: 'hint', text: 'Bình luận được đăng bằng tài khoản Facebook của bạn, ngay trong bài này. Kiểm tra kỹ số tiền và cách viết mà bài yêu cầu.' }),
        error,
        h(
          'div',
          { class: 'sheet-actions' },
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onClick: () => sheets.close() }, 'Huỷ'),
          h('button', { type: 'submit', class: 'btn primary' }, 'Gửi bình luận')
        )
      )
    );
    input.focus();
    input.select();
  }

  root.AppSocial = { blockBidder, quickBid };
})(globalThis);
