const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  workflow: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v3a3 3 0 0 0 3 3h6"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14z"/><path d="M6.5 17A2.5 2.5 0 0 0 4 19.5 2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  box: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.3 7 12 12l8.7-5M12 22V12"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M8 11h6"/>',
  fit: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  layout: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  pause: '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  rerun: '<path d="M1 4v6h6"/><path d="M3.5 15a9 9 0 1 0 2.1-9.4L1 10"/>',
  branch: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="12" r="3"/><path d="M6 9v6M9 6h3a3 3 0 0 1 3 3v0"/>',
  check2: '<path d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/><path d="M22 4 12 14l-3-3"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>',
  redo: '<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 15-6.7L21 13"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  repeat: '<path d="m17 1 4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
};

export function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'icon ' + cls);
  s.innerHTML = ICONS[name] || '';
  return s;
}

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : String(c));
  }
}

export function btn(label, onClick, opts = {}) {
  const b = h('button', { class: opts.cls || '', title: opts.title || (typeof label === 'string' && !opts.icon ? null : label), onclick: onClick, disabled: opts.disabled, type: 'button' });
  if (opts.icon) b.append(icon(opts.icon));
  if (label && !opts.iconOnly) b.append(label);
  if (opts.iconOnly) b.classList.add('icon-only');
  return b;
}

export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }

export function toast(msg, kind = 'info', ms = 4000) {
  const t = h('div', { class: 'toast ' + kind }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), kind === 'error' ? ms * 2 : ms);
}

export function modal({ title, body, actions = [], wide = false, onClose }) {
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = e => { if (e.key === 'Escape' && [...document.querySelectorAll('.modal-bg')].pop() === bg) close(); };
  const foot = h('div', { class: 'modal-foot' });
  const bg = h('div', { class: 'modal-bg', onmousedown: e => { if (e.target === bg) close(); } },
    h('div', { class: 'modal' + (wide ? ' wide' : '') },
      h('div', { class: 'modal-head' }, h('h2', null, title), h('div', { class: 'spacer' }), btn('', close, { icon: 'x', iconOnly: true, cls: 'ghost sm' })),
      h('div', { class: 'modal-body' }, body),
      foot));
  for (const a of actions) {
    const b = btn(a.label, async () => {
      if (!a.run) return close();
      b.disabled = true;
      try { if ((await a.run()) !== false) close(); } catch (e) { toast(errMsg(e), 'error'); } finally { b.disabled = false; }
    }, { cls: a.cls, icon: a.icon });
    foot.append(b);
  }
  if (!actions.length) foot.remove();
  document.addEventListener('keydown', onKey);
  document.body.append(bg);
  const f = bg.querySelector('input, textarea, select');
  if (f) setTimeout(() => f.focus(), 30);
  return { close };
}

export function confirmDialog(title, message, label = 'Delete', cls = 'danger') {
  return new Promise(resolve => {
    let done = false;
    modal({
      title, body: h('div', null, message),
      onClose: () => { if (!done) resolve(false); },
      actions: [
        { label: 'Cancel' },
        { label, cls: cls === 'danger' ? 'primary danger-solid' : 'primary', run: () => { done = true; resolve(true); } },
      ],
    });
  });
}

export function errMsg(e) {
  if (!e) return 'Unknown error';
  return e.message || String(e);
}

export function loading(text = 'Loading…') {
  return h('div', { class: 'loading' }, h('div', { class: 'spinner' }), text);
}

export function errorBox(e) {
  return h('div', { class: 'error-box' }, errMsg(e));
}

export function stateLabel(state) {
  const s = String(state || '').replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function stateBadge(state) {
  if (!state) return h('span', { class: 'badge' }, '—');
  return h('span', { class: 'badge ' + state, title: state }, h('span', { class: 'dot' }), stateLabel(state));
}

export function stateCount(state, count) {
  return h('span', { class: 'badge ' + state, title: state }, h('span', { class: 'dot' }), `${count} ${stateLabel(state).toLowerCase()}`);
}

export function parseDate(s) {
  if (!s) return null;
  const d = new Date(s.includes('T') || s.endsWith('Z') ? s : s.replace(' ', 'T') + 'Z');
  return isNaN(d) ? null : d;
}

export function fmtDate(s) {
  const d = parseDate(s);
  if (!d) return '—';
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function ago(s) {
  const d = parseDate(s);
  if (!d) return '—';
  const sec = Math.round((Date.now() - d) / 1000);
  if (sec < 60) return sec + 's ago';
  if (sec < 3600) return Math.round(sec / 60) + 'm ago';
  if (sec < 86400) return Math.round(sec / 3600) + 'h ago';
  return Math.round(sec / 86400) + 'd ago';
}

export function duration(start, end) {
  const a = parseDate(start);
  if (!a) return '—';
  const b = parseDate(end) || new Date();
  let s = Math.max(0, Math.round((b - a) / 1000));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60); s %= 60;
  if (m < 60) return `${m}m ${s}s`;
  const hh = Math.floor(m / 60);
  if (hh < 48) return `${hh}h ${m % 60}m`;
  return `${Math.floor(hh / 24)}d ${hh % 24}h`;
}

export function shortId(id) { return id ? id.slice(0, 8) : '—'; }

function esc(s) { return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

export function parseMaybeJSON(v) {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if (!t || !'{["'.includes(t[0])) return v;
  try { return JSON.parse(t); } catch { return v; }
}

export function jsonHTML(v) {
  const txt = typeof v === 'string' ? v : JSON.stringify(v, null, 2);
  if (typeof v === 'string') return esc(txt);
  return esc(txt).replace(/("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi, (m, str, colon, bool) => {
    if (str) return colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`;
    if (bool) return `<span class="b">${m}</span>`;
    if (m === 'null') return `<span class="z">${m}</span>`;
    return `<span class="n">${m}</span>`;
  });
}

export function jsonBlock(v, title = 'Value') {
  v = parseMaybeJSON(v);
  const text = typeof v === 'string' ? v : JSON.stringify(v, null, 2);
  const pre = () => h('pre', { class: 'json', html: v == null ? '<span class="z">null</span>' : jsonHTML(v) });
  return h('div', { class: 'block' }, pre(),
    h('div', { class: 'copy' },
      btn('', () => showFull(title, pre(), text), { icon: 'fit', iconOnly: true, cls: 'sm', title: 'Open full size' }),
      btn('', () => copy(text), { icon: 'copy', iconOnly: true, cls: 'sm', title: 'Copy' })));
}

function showFull(title, content, text) {
  modal({ title, wide: true, body: h('div', { class: 'full-view' }, content),
    actions: [{ label: 'Copy', icon: 'copy', run: () => { copy(text); return false; } }, { label: 'Close' }] });
}

function bracketEnd(s, i) {
  for (let d = 0; i < s.length; i++) {
    if (s[i] === '[') d++;
    else if (s[i] === ']' && --d === 0) return i;
  }
  return -1;
}

function splitFields(s) {
  const out = [];
  let d = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if ('[({'.includes(c)) d++;
    else if (')]}'.includes(c)) d--;
    else if (c === ',' && d === 0 && /^\s*\w+=/.test(s.slice(i + 1))) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out.map(p => { const k = p.indexOf('='); return [p.slice(0, k).trim(), p.slice(k + 1).trim()]; });
}

// Mistral errors look like "msg [k=v, error=inner msg [k=v, error=...]]"; nested errors are flattened.
function parseMsg(s) {
  const fields = [];
  const i = s.indexOf('[');
  const end = i < 0 ? -1 : bracketEnd(s, i);
  if (end < 0 || !/^\s*\w+=/.test(s.slice(i + 1))) return { msg: s.trim(), fields };
  for (const [k, v] of splitFields(s.slice(i + 1, end))) {
    const sub = parseMsg(v);
    const same = sub.fields.findIndex(f => f[0] === k);
    if (same >= 0) sub.msg = `${sub.msg}: ${sub.fields.splice(same, 1)[0][1]}`;
    fields.push([k, sub.msg], ...sub.fields);
  }
  return { msg: (s.slice(0, i) + s.slice(end + 1)).trim().replace(/:$/, '').trim(), fields };
}

export function parseStateInfo(text) {
  const tb = text.search(/\n\s*Traceback \(most recent call last\):/);
  const head = (tb < 0 ? text : text.slice(0, tb)).trim();
  return { ...parseMsg(head), trace: tb < 0 ? '' : text.slice(tb).trim() };
}

export function stateInfoSummary(text) {
  if (!text) return '';
  const { msg, fields } = parseStateInfo(text);
  const err = fields.find(f => f[0] === 'error');
  return err ? err[1] : msg;
}

export function stateInfo(text) {
  const { msg, fields, trace } = parseStateInfo(text);
  const view = open => [
    h('div', { class: 'si-msg' }, msg || 'Error'),
    fields.length ? h('dl', { class: 'si-fields' }, fields.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])) : null,
    trace ? h('details', { class: 'si-trace', open }, h('summary', null, `Traceback (${trace.split('\n').length} lines)`), h('pre', null, trace)) : null,
  ];
  return h('div', { class: 'state-info' },
    h('div', { class: 'si-actions' },
      btn('', () => showFull('State info', h('div', { class: 'state-info full' }, view(true)), text),
        { icon: 'fit', iconOnly: true, cls: 'ghost sm', title: 'Open full size' }),
      btn('', () => copy(text), { icon: 'copy', iconOnly: true, cls: 'ghost sm', title: 'Copy' })),
    view(false));
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard', 'success', 1500); }
  catch { toast('Copy failed', 'error'); }
}

export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', null, label, hint ? h('span', { class: 'hint' }, ' — ' + hint) : null), input);
}

export function tabs(items, active, onChange) {
  const bar = h('div', { class: 'tabs' });
  for (const [key, label] of items) {
    bar.append(h('button', { class: key === active ? 'on' : '', onclick: () => {
      bar.querySelectorAll('button').forEach(b => b.classList.remove('on'));
      bar.querySelector(`[data-k="${key}"]`).classList.add('on');
      onChange(key);
    }, dataset: { k: key } }, label));
  }
  return bar;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function searchBox(placeholder, onInput, value = '') {
  return h('div', { class: 'search' }, icon('search'), h('input', { placeholder, value, oninput: debounce(e => onInput(e.target.value), 200) }));
}

export function table(columns, rows, { onRow, empty = 'Nothing here yet' } = {}) {
  const tbody = h('tbody');
  if (!rows.length) tbody.append(h('tr', null, h('td', { class: 'empty', colspan: columns.length }, empty)));
  for (const r of rows) {
    const tr = h('tr', { class: onRow ? 'clickable' : '' });
    if (onRow) tr.addEventListener('click', e => { if (!e.target.closest('button, a, input, label, select')) onRow(r, e); });
    for (const c of columns) tr.append(h('td', { class: c.cls || '' }, c.render ? c.render(r) : (r[c.key] ?? '—')));
    tbody.append(tr);
  }
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', null, h('tr', null, columns.map(c => h('th', { class: c.cls || '' }, c.label)))), tbody));
}

const BOUNDARY = /[\s._\-/:]/;

function matchToken(q, t) {
  const sub = t.indexOf(q);
  if (sub >= 0) {
    const boundary = sub === 0 || BOUNDARY.test(t[sub - 1]);
    return { score: 1000 + q.length * 10 + (boundary ? 200 : 0) - sub, pos: Array.from(q, (_, i) => sub + i) };
  }
  let best = null;
  let start = t.indexOf(q[0]);
  for (let tries = 0; start >= 0 && tries < 30; tries++) {
    const pos = [start];
    let score = start === 0 || BOUNDARY.test(t[start - 1]) ? 10 : 1;
    let ti = start + 1;
    for (let qi = 1; qi < q.length; qi++) {
      const idx = t.indexOf(q[qi], ti);
      if (idx < 0) { score = null; break; }
      const prev = pos[pos.length - 1];
      score += 1;
      if (idx === prev + 1) score += 6;
      else score -= Math.min(5, (idx - prev - 1) * 0.3);
      if (BOUNDARY.test(t[idx - 1])) score += 8;
      pos.push(idx);
      ti = idx + 1;
    }
    if (score === null) break;
    score -= start * 0.05;
    if (!best || score > best.score) best = { score, pos };
    start = t.indexOf(q[0], start + 1);
  }
  return best;
}

export function fuzzyMatch(query, text) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return { score: 0, pos: [] };
  const t = String(text || '').toLowerCase();
  let score = 0;
  const pos = new Set();
  for (const tok of q.split(/\s+/)) {
    const r = matchToken(tok, t);
    if (!r) return null;
    score += r.score;
    r.pos.forEach(p => pos.add(p));
  }
  return { score, pos: [...pos].sort((a, b) => a - b) };
}

// fields: item => [[text, weight], ...]; the first field is highlighted.
export function fuzzyFilter(items, query, fields) {
  if (!String(query || '').trim()) return items.map(item => ({ item, pos: [] }));
  const out = [];
  items.forEach((item, i) => {
    let best = null;
    let pos = [];
    fields(item).forEach(([text, weight = 1], fi) => {
      const m = fuzzyMatch(query, text);
      if (!m) return;
      const s = m.score * weight;
      if (best === null || s > best) best = s;
      if (fi === 0) pos = m.pos;
    });
    if (best !== null) out.push({ item, score: best, pos, i });
  });
  return out.sort((a, b) => b.score - a.score || a.i - b.i);
}

export function highlight(text, pos) {
  text = String(text ?? '');
  if (!pos || !pos.length) return text;
  const frag = document.createDocumentFragment();
  const set = new Set(pos);
  let buf = '';
  let inMark = false;
  const flush = () => {
    if (!buf) return;
    frag.append(inMark ? h('mark', null, buf) : buf);
    buf = '';
  };
  for (let i = 0; i < text.length; i++) {
    const m = set.has(i);
    if (m !== inMark) { flush(); inMark = m; }
    buf += text[i];
  }
  flush();
  return frag;
}
