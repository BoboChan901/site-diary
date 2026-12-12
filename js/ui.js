// 畫面小工具：建立元素、對話框、簽名板、檔案下載分享
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function toast(msg, kind = 'info') {
  const t = h('div', { class: `toast toast-${kind}` }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, kind === 'error' ? 5000 : 2500);
}

export function modal(title, body, actions) {
  return new Promise((resolve) => {
    const close = (val) => { back.remove(); resolve(val); };
    const btns = actions.map((a) => h('button', { class: `btn ${a.class || ''}`, onclick: async () => {
      if (a.validate) { const ok = await a.validate(); if (!ok) return; }
      close(a.value);
    } }, a.label));
    const back = h('div', { class: 'modal-back' },
      h('div', { class: 'modal' },
        h('h3', {}, title),
        h('div', { class: 'modal-body' }, body),
        h('div', { class: 'modal-actions' }, btns)));
    document.body.append(back);
  });
}

export async function confirmBox(title, msg, okLabel = '確定') {
  return modal(title, h('p', {}, msg), [
    { label: '取消', value: false },
    { label: okLabel, value: true, class: 'btn-primary' },
  ]);
}

export async function promptBox(title, label, { type = 'text', placeholder = '' } = {}) {
  const input = h('input', { type, placeholder, class: 'input', inputmode: type === 'password' ? 'numeric' : undefined });
  const body = h('div', {}, h('label', {}, label), input);
  setTimeout(() => input.focus(), 50);
  const ok = await modal(title, body, [
    { label: '取消', value: false },
    { label: '確定', value: true, class: 'btn-primary' },
  ]);
  return ok ? input.value : null;
}

// 手寫簽名：每次重簽，不儲存重複使用
export function signaturePad(title, note) {
  return new Promise((resolve) => {
    const canvas = h('canvas', { class: 'sigpad' });
    let drawing = false;
    let strokes = 0;
    let ctx;
    const pos = (e) => {
      const r = canvas.getBoundingClientRect();
      const p = e.touches ? e.touches[0] : e;
      return [(p.clientX - r.left) * (canvas.width / r.width), (p.clientY - r.top) * (canvas.height / r.height)];
    };
    const start = (e) => { e.preventDefault(); drawing = true; strokes++; const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); };
    const move = (e) => { if (!drawing) return; e.preventDefault(); const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); };
    const end = () => { drawing = false; };
    canvas.addEventListener('pointerdown', start);
    canvas.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    const clear = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); strokes = 0; };
    const back = h('div', { class: 'modal-back' },
      h('div', { class: 'modal modal-wide' },
        h('h3', {}, title),
        note ? h('p', { class: 'muted' }, note) : null,
        canvas,
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn', onclick: () => { back.remove(); resolve(null); } }, '取消'),
          h('button', { class: 'btn', onclick: clear }, '清除重簽'),
          h('button', { class: 'btn btn-primary', onclick: () => {
            if (strokes < 1) { toast('請先簽名', 'error'); return; }
            const url = canvas.toDataURL('image/png');
            window.removeEventListener('pointerup', end);
            back.remove();
            resolve(url);
          } }, '確認簽名'))));
    document.body.append(back);
    const w = Math.min(window.innerWidth - 48, 640);
    canvas.width = w * 2;
    canvas.height = Math.round(w * 0.45) * 2;
    canvas.style.width = w + 'px';
    canvas.style.height = Math.round(w * 0.45) + 'px';
    ctx = canvas.getContext('2d');
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111';
  });
}

// 分享（手機）或下載（電腦）
export async function shareOrDownload(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
    }
  }
  window.__lastDownloadName = name; // 測試用
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return 'downloaded';
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, style: { display: 'none' } });
    input.addEventListener('change', () => { resolve(input.files[0] || null); input.remove(); });
    input.addEventListener('cancel', () => { resolve(null); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

export function statusChip(status, label) {
  return h('span', { class: `chip chip-${status}` }, label);
}
