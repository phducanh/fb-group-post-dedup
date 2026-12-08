'use strict';

// Trang Facebook giả cho smoke test (không bao giờ dùng khi chạy thật): chặn mọi yêu cầu https tới facebook.com
// trong phân vùng Facebook của app và trả về trang giả, nên kiểm tra được luồng chặn và gửi bình luận mà không
// chạm vào Facebook thật. Máy chủ giả đếm số lần chặn và ghi lại nguyên văn các bình luận nhận được.
const PROFILE = `<!doctype html><meta charset="utf-8"><title>Hồ sơ giả</title>
<div role="button" aria-label="Xem thêm lựa chọn" tabindex="0" id="more">…</div>
<div id="menuHost"></div><div id="dialogHost"></div>
<script>
document.getElementById('more').addEventListener('click', () => {
  document.getElementById('menuHost').innerHTML = '<div role="menu"><div role="menuitem">Nhắn tin</div><div role="menuitem" id="block">Chặn</div></div>';
  document.getElementById('block').addEventListener('click', () => {
    document.getElementById('dialogHost').innerHTML = '<div role="dialog">Chặn Người Bán Giả?<div role="button" id="confirm">Xác nhận</div></div>';
    document.getElementById('confirm').addEventListener('click', () => fetch('/__blocked'));
  });
});
</script>`;

const POST = `<!doctype html><meta charset="utf-8"><title>Bài giả</title>
<div role="main"><div role="article">Bid máy ảnh Sony, bước giá 20k</div>
<div id="comments"><div class="comment">An: 100k</div></div>
<div role="textbox" contenteditable="true" aria-label="Viết bình luận…" id="box" style="border:1px solid #888;min-height:32px;padding:4px"></div></div>
<script>
const box = document.getElementById('box');
box.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey) return;
  event.preventDefault();
  const text = box.innerText.trim();
  if (!text) return;
  const item = document.createElement('div');
  item.className = 'comment';
  item.textContent = 'Tôi: ' + text;
  document.getElementById('comments').append(item);
  box.innerHTML = '';
  fetch('/__comment', { method: 'POST', body: text });
});
</script>`;

// Bài mà Enter không gửi được gì (để kiểm tra app không báo thành công giả và không tự gửi lại).
const POST_STUCK = `<!doctype html><meta charset="utf-8"><title>Bài kẹt</title>
<div role="main"><div role="article">Bài không nhận bình luận</div><div id="comments"></div>
<div role="textbox" contenteditable="true" aria-label="Write a comment…" id="box" style="border:1px solid #888;min-height:32px;padding:4px"></div></div>
<script>
document.getElementById('box').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); fetch('/__enter'); }
});
</script>`;

// Trang nhóm có một bài bán giá cố định và một bài tán gẫu (kiểm tra bộ đọc giữ đúng bài bán khi quét).
const GROUP_SALE = `<!doctype html><meta charset="utf-8"><title>Nhóm giả</title>
<div role="main"><div role="feed">
<div role="article"><h3><strong><a href="/groups/316605308060947/user/1/">Người Bán Giả</a></strong></h3>
<a href="/groups/316605308060947/posts/555001/">1 giờ</a>
<div data-ad-rendering-role="story_message">Pass đai Decadriver like new, giá 450k</div></div>
<div role="article"><h3><strong><a href="/groups/316605308060947/user/2/">Người Khác</a></strong></h3>
<a href="/groups/316605308060947/posts/555002/">2 giờ</a>
<div data-ad-rendering-role="story_message">Mọi người cho hỏi con này của hãng nào ạ</div></div>
</div></div>`;

const html = (body) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });

function installMockFacebook(session) {
  const stats = { blocked: 0, comments: [], enters: 0 };
  session.protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    if (!/(^|\.)facebook\.com$/.test(url.hostname)) return new Response('', { status: 404 });
    if (url.pathname === '/__blocked') {
      stats.blocked += 1;
      return new Response('ok');
    }
    if (url.pathname === '/__enter') {
      stats.enters += 1;
      return new Response('ok');
    }
    if (url.pathname === '/__comment') {
      stats.comments.push(await request.text());
      return new Response('ok');
    }
    if (url.pathname === '/profile.php') return html(PROFILE);
    if (/^\/groups\/[^/]+\/search\//.test(url.pathname)) return html(GROUP_SALE);
    if (/^\/groups\/[^/]+\/posts\/stuck/.test(url.pathname)) return html(POST_STUCK);
    if (/^\/groups\/[^/]+\/posts\//.test(url.pathname)) return html(POST);
    return html('<title>mock</title>');
  });
  return stats;
}

module.exports = { installMockFacebook };
