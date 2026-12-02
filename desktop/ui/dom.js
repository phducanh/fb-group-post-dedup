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
      else if (['value', 'checked', 'disabled', 'hidden', 'open'].includes(name)) node[name] = value;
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

  // Mỗi biểu tượng là danh sách phần tử SVG con: [tag, thuộc tính].
  const ICONS = {
    bolt: [['path', { d: 'M13 3 5 14h6l-1 7 8-11h-6z' }]],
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
    plus: [['path', { d: 'M12 5v14M5 12h14' }]],
    eyeOff: [['path', { d: 'M3 3l18 18M10.6 6.2A9 9 0 0 1 12 6c5 0 8.5 4.3 9.5 6a14 14 0 0 1-3 3.5M6.6 7.6A14 14 0 0 0 2.5 12c1 1.7 4.5 6 9.5 6 1.2 0 2.3-.3 3.3-.7' }]],
    tray: [['path', { d: 'M4 13l2.5-7h11L20 13M4 13v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5M4 13h5a3 3 0 0 0 6 0h5' }]],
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

  root.AppDom = { h, icon };
})(globalThis);
