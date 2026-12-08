'use strict';

// Dựng DOM bằng hàm (không dùng innerHTML) và bộ biểu tượng nét đơn giản kiểu SF Symbols.
(function (root) {
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // h('div', { class: 'a', onClick: fn, dataset: { key: 1 } }, 'text', childNode, [nodes])
  function h(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([name, value]) => {
      if (value === null || value === undefined || value === false) return;
      if (name === 'class') node.className = value;
      else if (name === 'text') node.textContent = value;
      else if (name === 'dataset') Object.assign(node.dataset, value);
      else if (name.startsWith('on')) node.addEventListener(name.slice(2).toLowerCase(), value);
      else if (['value', 'checked', 'disabled', 'hidden', 'open'].includes(name)) {
        node[name] = value;
        // Ghi cả thuộc tính để swapIfChanged thấy khác biệt khi giá trị đổi.
        if (name === 'checked' || name === 'disabled') node.toggleAttribute(name, Boolean(value));
        else if (name === 'value') node.setAttribute('value', String(value));
      }
      else node.setAttribute(name, value === true ? '' : value);
    });
    const append = (child) => {
      if (child === null || child === undefined || child === false) return;
      if (Array.isArray(child)) child.forEach(append);
      else node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    };
    children.forEach(append);
    return node;
  }

  /**
   * Thay nội dung của `container` bằng `nodes` chỉ khi HTML kết quả khác lần trước; giống hệt thì giữ nguyên
   * các phần tử đang có. Dữ liệu đổi liên tục (lượt quét ghi storage) mà vẽ lại cả danh sách thì phần tử người
   * dùng đang nhấn bị thay giữa lúc nhấn và nhả, cú nhấn mất. Trả về true nếu đã thay.
   */
  function swapIfChanged(container, nodes) {
    const holder = document.createElement('div');
    holder.append(...nodes);
    const signature = holder.innerHTML;
    if (container.dataset.signature === signature) return false;
    container.dataset.signature = signature;
    container.replaceChildren(...holder.childNodes);
    return true;
  }

  // Trạng thái "đang chọn" đổi tại chỗ (để CSS transition chạy), mọi khác biệt khác thì thay phần tử.
  const VOLATILE_ATTRIBUTES = ['aria-selected', 'aria-current'];
  const VOLATILE_PATTERN = / aria-(?:selected|current)="[^"]*"/g;

  /**
   * Cập nhật `container` theo danh sách `nodes` có khoá (data-key): phần tử cũ giống hệt (không kể trạng thái
   * chọn) được giữ nguyên và chỉ đồng bộ aria-selected/aria-current, nên hover, focus và hiệu ứng mờ dần khi chọn
   * không bị cắt; phần tử khác thì thay bằng bản mới. Trả về các phần tử mới thêm vào (để chạy hiệu ứng xuất hiện).
   */
  function reconcile(container, nodes) {
    const existing = new Map();
    [...container.children].forEach((child) => {
      if (child.dataset.key !== undefined) existing.set(child.dataset.key, child);
    });
    const added = [];
    const result = nodes.map((node) => {
      const base = node.outerHTML.replace(VOLATILE_PATTERN, '');
      const old = existing.get(node.dataset.key);
      if (old && old.__base === base) {
        VOLATILE_ATTRIBUTES.forEach((name) => {
          const value = node.getAttribute(name);
          if (value === null) old.removeAttribute(name);
          else if (old.getAttribute(name) !== value) old.setAttribute(name, value);
        });
        return old;
      }
      node.__base = base;
      added.push(node);
      return node;
    });
    let cursor = container.firstChild;
    result.forEach((node) => {
      if (node === cursor) cursor = cursor.nextSibling;
      else container.insertBefore(node, cursor);
    });
    while (cursor) {
      const next = cursor.nextSibling;
      container.removeChild(cursor);
      cursor = next;
    }
    return added;
  }

  const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Hiệu ứng xuất hiện: mờ vào + trượt nhẹ (Web Animations API); bỏ qua khi người dùng bật "Giảm chuyển động". */
  function enter(element, { x = 0, y = 6, duration = 240, delay = 0 } = {}) {
    if (!element || !element.animate || reducedMotion()) return;
    element.animate(
      [{ opacity: 0, transform: `translate(${x}px, ${y}px)` }, { opacity: 1, transform: 'translate(0, 0)' }],
      { duration, delay, easing: EASE_OUT, fill: 'backwards' }
    );
  }

  /**
   * Thuộc tính sự kiện cho mục bấm được: kích hoạt ngay khi nhấn chuột xuống (như mục trong Finder/Mail, không
   * phụ thuộc phần tử còn nguyên đến lúc nhả chuột), khi dùng bàn phím (click không có chuột, detail = 0) và khi
   * chạm màn hình cảm ứng (kích hoạt lúc nhấc tay để vuốt cuộn không bấm nhầm).
   */
  function activate(handler) {
    return {
      onPointerdown: (event) => {
        if (event.button === 0 && !event.ctrlKey && event.pointerType !== 'touch') handler(event);
      },
      onClick: (event) => {
        if (event.detail === 0 || event.pointerType === 'touch') handler(event);
      },
    };
  }

  // Mỗi biểu tượng là danh sách phần tử SVG con: [tag, thuộc tính].
  const ICONS = {
    bolt: [['path', { d: 'M13 3 5 14h6l-1 7 8-11h-6z' }]],
    hourglass: [['path', { d: 'M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9' }]],
    clock: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 7v5l3 2' }]],
    star: [['path', { d: 'm12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z' }]],
    help: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M9.6 9.4a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1.1.9-1.1 1.8M12 17h.01' }]],
    done: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'm8.5 12.5 2.5 2.5 4.5-5' }]],
    list: [['path', { d: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01' }]],
    group: [['circle', { cx: 9, cy: 8, r: 3 }], ['path', { d: 'M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5.2a3 3 0 0 1 0 5.6M21 20c0-2.5-1.4-4.6-3.5-5.5' }]],
    chart: [['path', { d: 'M4 20V11M10 20V4M16 20v-7M22 20H2' }]],
    sliders: [['path', { d: 'M4 7h9M19 7h1M4 17h1M11 17h9' }], ['circle', { cx: 16, cy: 7, r: 2 }], ['circle', { cx: 8, cy: 17, r: 2 }]],
    search: [['circle', { cx: 11, cy: 11, r: 6.5 }], ['path', { d: 'm16 16 4.5 4.5' }]],
    refresh: [['path', { d: 'M20 12a8 8 0 1 1-2.4-5.7M20 4v4h-4' }]],
    stop: [['rect', { x: 7, y: 7, width: 10, height: 10, rx: 2 }]],
    more: [['circle', { cx: 5, cy: 12, r: 1.3 }], ['circle', { cx: 12, cy: 12, r: 1.3 }], ['circle', { cx: 19, cy: 12, r: 1.3 }]],
    external: [['path', { d: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5' }]],
    pencil: [['path', { d: 'm4 20 1-4L16.5 4.5a2 2 0 0 1 3 3L8 19zM14 7l3 3' }]],
    trash: [['path', { d: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6' }]],
    close: [['path', { d: 'm6 6 12 12M18 6 6 18' }]],
    chevronLeft: [['path', { d: 'm15 5-7 7 7 7' }]],
    chevronRight: [['path', { d: 'm9 5 7 7-7 7' }]],
    plus: [['path', { d: 'M12 5v14M5 12h14' }]],
    eyeOff: [['path', { d: 'M3 3l18 18M10.6 6.2A9 9 0 0 1 12 6c5 0 8.5 4.3 9.5 6a14 14 0 0 1-3 3.5M6.6 7.6A14 14 0 0 0 2.5 12c1 1.7 4.5 6 9.5 6 1.2 0 2.3-.3 3.3-.7' }]],
    tray: [['path', { d: 'M4 13l2.5-7h11L20 13M4 13v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5M4 13h5a3 3 0 0 0 6 0h5' }]],
    tag: [['path', { d: 'M3 12V4h8l10 10-8 8z' }], ['path', { d: 'M7.5 8.5h.01' }]],
    bell: [['path', { d: 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0' }]],
    person: [['circle', { cx: 12, cy: 8, r: 4 }], ['path', { d: 'M4 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5' }]],
  };

  function icon(name, size = 16) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('icon', `icon-${name}`);
    (ICONS[name] || []).forEach(([tag, attrs]) => {
      const part = document.createElementNS(SVG_NS, tag);
      Object.entries(attrs).forEach(([key, value]) => part.setAttribute(key, value));
      svg.append(part);
    });
    return svg;
  }

  // Biểu đồ bậc thang nhỏ của giá theo thời gian (giá giữ nguyên tới khi có người trả cao hơn).
  function sparkline(points, { width = 300, height = 72, pad = 4 } = {}) {
    const times = points.map((point) => point[0]);
    const prices = points.map((point) => point[1]);
    const [t0, t1] = [Math.min(...times), Math.max(...times)];
    const [p0, p1] = [Math.min(...prices), Math.max(...prices)];
    const x = (time) => pad + ((time - t0) / Math.max(1, t1 - t0)) * (width - 2 * pad);
    const y = (price) => height - pad - ((price - p0) / Math.max(1, p1 - p0)) * (height - 2 * pad);
    let d = `M ${x(points[0][0]).toFixed(1)} ${y(points[0][1]).toFixed(1)}`;
    points.slice(1).forEach(([time, price]) => {
      d += ` H ${x(time).toFixed(1)} V ${y(price).toFixed(1)}`;
    });
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('class', 'sparkline');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Giá từ ${p0} đến ${p1}`);
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('d', d);
    const last = document.createElementNS(SVG_NS, 'circle');
    last.setAttribute('cx', x(points[points.length - 1][0]).toFixed(1));
    last.setAttribute('cy', y(points[points.length - 1][1]).toFixed(1));
    last.setAttribute('r', '3');
    svg.append(line, last);
    return svg;
  }

  root.AppDom = { h, icon, sparkline, swapIfChanged, reconcile, enter, reducedMotion, activate };
})(globalThis);
