import { h, icon } from './ui.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const PORT_OFFSETS = { success: -24, error: 0, complete: 24, skip: 0, requires: 0 };

function svg(tag, attrs = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

export function layeredLayout(nodes, edges, { nodeSep = 36, rankSep = 64 } = {}) {
  const ids = nodes.map(n => n.id);
  const size = new Map(nodes.map(n => [n.id, { w: n.w, h: n.h }]));
  const out = new Map(ids.map(id => [id, []]));
  const indeg = new Map(ids.map(id => [id, 0]));
  for (const e of edges) {
    if (e.source === e.target || !out.has(e.source) || !out.has(e.target)) continue;
    out.get(e.source).push(e.target);
    indeg.set(e.target, indeg.get(e.target) + 1);
  }

  const state = new Map();
  const dag = [];
  const discovery = [];
  const visit = u => {
    state.set(u, 1);
    discovery.push(u);
    for (const v of out.get(u)) {
      if (state.get(v) === 1) dag.push([v, u]);
      else {
        dag.push([u, v]);
        if (!state.has(v)) visit(v);
      }
    }
    state.set(u, 2);
  };
  for (const id of ids) if (indeg.get(id) === 0 && !state.has(id)) visit(id);
  for (const id of ids) if (!state.has(id)) visit(id);

  const dagOut = new Map(ids.map(id => [id, []]));
  const dagIn = new Map(ids.map(id => [id, 0]));
  for (const [u, v] of dag) { dagOut.get(u).push(v); dagIn.set(v, dagIn.get(v) + 1); }
  const rank = new Map(ids.map(id => [id, 0]));
  const queue = ids.filter(id => dagIn.get(id) === 0);
  const remaining = new Map(dagIn);
  while (queue.length) {
    const u = queue.shift();
    for (const v of dagOut.get(u)) {
      rank.set(v, Math.max(rank.get(v), rank.get(u) + 1));
      remaining.set(v, remaining.get(v) - 1);
      if (remaining.get(v) === 0) queue.push(v);
    }
  }

  const L = new Map();
  for (const id of ids) L.set(id, { id, rank: rank.get(id), w: size.get(id).w, h: size.get(id).h, preds: [], succs: [] });
  let dummyN = 0;
  for (const [u, v] of dag) {
    let prev = L.get(u);
    const target = L.get(v);
    for (let r = prev.rank + 1; r < target.rank; r++) {
      const d = { id: '__d' + (dummyN++), rank: r, w: 12, h: 1, preds: [], succs: [], dummy: true };
      L.set(d.id, d);
      prev.succs.push(d); d.preds.push(prev);
      prev = d;
    }
    prev.succs.push(target); target.preds.push(prev);
  }

  const maxRank = Math.max(0, ...[...L.values()].map(n => n.rank));
  const layers = Array.from({ length: maxRank + 1 }, () => []);
  const disc = new Map(discovery.map((id, i) => [id, i]));
  const all = [...L.values()].sort((a, b) => (disc.get(a.id) ?? 1e9) - (disc.get(b.id) ?? 1e9));
  for (const n of all) layers[n.rank].push(n);
  const reindex = () => layers.forEach(l => l.forEach((n, i) => { n.pos = i; }));
  reindex();

  for (let it = 0; it < 16; it++) {
    const down = it % 2 === 0;
    const order = down ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const layer of order) {
      for (const n of layer) {
        const nb = down ? n.preds : n.succs;
        n.bary = nb.length ? nb.reduce((s, m) => s + m.pos, 0) / nb.length : n.pos;
      }
      layer.sort((a, b) => a.bary - b.bary || a.pos - b.pos);
      layer.forEach((n, i) => { n.pos = i; });
    }
  }

  const gap = (a, b) => (a.w + b.w) / 2 + (a.dummy || b.dummy ? nodeSep / 2 : nodeSep);
  for (const layer of layers) {
    let x = 0;
    layer.forEach((n, i) => { if (i) x += gap(layer[i - 1], n); n.x = x; });
    const shift = x / 2;
    layer.forEach(n => { n.x -= shift; });
  }
  const place = (layer, desired) => {
    const l = desired.slice();
    for (let i = 1; i < layer.length; i++) l[i] = Math.max(l[i], l[i - 1] + gap(layer[i - 1], layer[i]));
    const r = desired.slice();
    for (let i = layer.length - 2; i >= 0; i--) r[i] = Math.min(r[i], r[i + 1] - gap(layer[i], layer[i + 1]));
    const m = l.map((v, i) => (v + r[i]) / 2);
    for (let i = 1; i < layer.length; i++) m[i] = Math.max(m[i], m[i - 1] + gap(layer[i - 1], layer[i]));
    layer.forEach((n, i) => { n.x = m[i]; });
  };
  for (let it = 0; it < 8; it++) {
    const down = it % 2 === 0;
    const order = down ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const layer of order) {
      const desired = layer.map(n => {
        const nb = down ? n.preds : n.succs;
        return nb.length ? nb.reduce((s, m) => s + m.x, 0) / nb.length : n.x;
      });
      place(layer, desired);
    }
  }

  const pos = new Map();
  let y = 0;
  let minX = Infinity;
  for (const n of L.values()) minX = Math.min(minX, n.x - n.w / 2);
  for (const layer of layers) {
    const lh = Math.max(1, ...layer.filter(n => !n.dummy).map(n => n.h));
    for (const n of layer) if (!n.dummy) pos.set(n.id, { x: Math.round(n.x - n.w / 2 - minX), y: Math.round(y + (lh - n.h) / 2) });
    y += lh + rankSep;
  }
  return pos;
}

export class GraphView {
  constructor(opts = {}) {
    this.opts = { editable: false, trace: false, ports: ['success', 'error', 'complete'], ...opts };
    this.el = h('div', { class: 'graph' + (this.opts.editable ? ' editable' : ''), tabindex: '0' });
    this.world = h('div', { class: 'world' });
    this.svg = svg('svg', { class: 'edges' });
    this.defs = svg('defs');
    for (const k of ['plain', 'success', 'error', 'complete', 'skip', 'requires', 'selected']) {
      const m = svg('marker', { id: `arrow-${k}-${GraphView.uid}`, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
      const color = { plain: 'var(--fg-3)', success: 'var(--success)', error: 'var(--error)', complete: 'var(--info)', skip: 'var(--muted)', requires: 'var(--accent)', selected: 'var(--accent)' }[k];
      m.append(svg('path', { d: 'M0,0 L10,5 L0,10 z', style: `fill:${color}` }));
      this.defs.append(m);
    }
    this.uid = GraphView.uid++;
    this.svg.append(this.defs);
    this.edgeLayer = svg('g');
    this.ghost = svg('path', { class: 'ghost', style: 'display:none' });
    this.svg.append(this.edgeLayer, this.ghost);
    this.labelLayer = h('div');
    this.nodeLayer = h('div');
    this.world.append(this.svg, this.labelLayer, this.nodeLayer);
    this.el.append(this.world);
    this.tx = 40; this.ty = 40; this.k = 1;
    this.nodes = new Map();
    this.edges = [];
    this.selected = null;
    this._bind();
  }

  setEditable(v) {
    this.opts.editable = v;
    this.el.classList.toggle('editable', v);
  }

  setData({ nodes, edges }, { positions = {}, relayout = false } = {}) {
    const old = new Map([...this.nodes].map(([id, n]) => [id, { x: n.x, y: n.y }]));
    this.nodes.clear();
    this.nodeLayer.textContent = '';
    for (const d of nodes) {
      const n = { data: d, w: d.w || 210, h: d.h || 54, x: 0, y: 0 };
      n.el = this._renderNode(n);
      this.nodes.set(d.id, n);
      this.nodeLayer.append(n.el);
    }
    this.edges = edges.filter(e => this.nodes.has(e.source) && this.nodes.has(e.target)).map(d => ({ data: d }));
    const auto = layeredLayout([...this.nodes.values()].map(n => ({ id: n.data.id, w: n.w, h: n.h })), edges);
    for (const [id, n] of this.nodes) {
      const p = (!relayout && (positions[id] || old.get(id))) || auto.get(id) || { x: 0, y: 0 };
      n.x = p.x; n.y = p.y;
    }
    if (!relayout) this._placeNew(old, positions, auto);
    this._renderEdges();
    this._positionAll();
    if (this.selected && !this._exists(this.selected)) this.selected = null;
    this._applySelection();
  }

  _placeNew(old, positions, auto) {
    const fresh = [...this.nodes.values()].filter(n => !positions[n.data.id] && !old.has(n.data.id));
    if (!fresh.length || fresh.length === this.nodes.size) return;
    for (const n of fresh) {
      const pred = this.edges.find(e => e.data.target === n.data.id && !fresh.some(f => f.data.id === e.data.source));
      if (pred) {
        const p = this.nodes.get(pred.data.source);
        const siblings = this.edges.filter(e => e.data.source === pred.data.source).length;
        n.x = p.x + (siblings - 1) * 60;
        n.y = p.y + p.h + 70;
      } else if (n.data.drop) {
        n.x = n.data.drop.x; n.y = n.data.drop.y;
      } else {
        const a = auto.get(n.data.id);
        n.x = a.x; n.y = a.y;
      }
    }
  }

  _exists(sel) {
    return sel.type === 'node' ? this.nodes.has(sel.id) : this.edges.some(e => e.data.id === sel.id);
  }

  relayout() {
    const auto = layeredLayout([...this.nodes.values()].map(n => ({ id: n.data.id, w: n.w, h: n.h })), this.edges.map(e => e.data));
    for (const [id, n] of this.nodes) { const p = auto.get(id); n.x = p.x; n.y = p.y; }
    this._positionAll();
    this.fit();
    this.opts.onMove && this.opts.onMove(this.positions());
  }

  positions() {
    const p = {};
    for (const [id, n] of this.nodes) p[id] = { x: Math.round(n.x), y: Math.round(n.y) };
    return p;
  }

  _renderNode(n) {
    const d = n.data;
    const cls = ['node'];
    if (d.kind) cls.push('kind-' + d.kind);
    if (d.cls) cls.push(d.cls);
    if (d.state !== undefined) cls.push('st-' + (d.state || 'none'));
    if (d.start) cls.push('start');
    const el = h('div', { class: cls.join(' '), title: d.title || '', dataset: { id: d.id } });
    el.style.width = n.w + 'px';
    el.style.height = n.h + 'px';
    if (d.simple) {
      el.append(d.label);
    } else {
      el.append(h('div', { class: 'stripe' }), h('div', { class: 'content' },
        h('div', { class: 'label' }, d.icon ? icon(d.icon) : null, h('span', { class: 'ellipsis' }, d.label)),
        d.sub ? h('div', { class: 'sub' }, d.sub) : null,
        d.meta ? h('div', { class: 'meta' }, d.meta) : null));
    }
    if (d.badges && d.badges.length) el.append(h('div', { class: 'badges' }, d.badges.map(b => h('span', { title: b.title || '' }, b.text || b))));
    if (d.connectable !== false && !d.simple) {
      el.append(h('div', { class: 'ports' }, this.opts.ports.map(p => h('div', { class: 'port ' + p, title: `Drag to connect (${p})`, dataset: { port: p } }))));
    }
    return el;
  }

  _renderEdges() {
    this.edgeLayer.textContent = '';
    this.labelLayer.textContent = '';
    const backCount = new Map();
    for (const e of this.edges) {
      const kind = e.data.kind || 'plain';
      const g = svg('g', { class: `edge ${kind} ${e.data.cls || ''}` });
      e.line = svg('path', { class: 'line', 'marker-end': `url(#arrow-${kind}-${this.uid})` });
      e.hit = svg('path', { class: 'hit' });
      const t = svg('title');
      t.textContent = e.data.title || `${e.data.source} → ${e.data.target}${e.data.label ? ' if ' + e.data.label : ''}`;
      g.append(t, e.line, e.hit);
      g.addEventListener('mousedown', ev => ev.stopPropagation());
      g.addEventListener('click', ev => { ev.stopPropagation(); this.select({ type: 'edge', id: e.data.id }); });
      e.g = g;
      this.edgeLayer.append(g);
      if (e.data.label) {
        e.labelEl = h('div', { class: 'edge-label', title: e.data.label }, e.data.label);
        e.labelEl.addEventListener('mousedown', ev => ev.stopPropagation());
        e.labelEl.addEventListener('click', ev => { ev.stopPropagation(); this.select({ type: 'edge', id: e.data.id }); });
        this.labelLayer.append(e.labelEl);
      }
      const key = e.data.source;
      e.backIndex = backCount.get(key) || 0;
      backCount.set(key, e.backIndex + 1);
    }
  }

  _edgePath(e) {
    const s = this.nodes.get(e.data.source);
    const t = this.nodes.get(e.data.target);
    const kind = e.data.kind || 'plain';
    const off = (PORT_OFFSETS[kind] || 0) * Math.min(1, s.w / 210);
    const sx = s.x + s.w / 2 + off, sy = s.y + s.h;
    const tx = t.x + t.w / 2, ty = t.y;
    if (ty > sy + 12) {
      const dy = Math.max(30, (ty - sy) / 2);
      return { d: `M${sx},${sy} C${sx},${sy + dy} ${tx},${ty - dy} ${tx},${ty}`, p: bez([sx, sy], [sx, sy + dy], [tx, ty - dy], [tx, ty]) };
    }
    const sameRow = Math.abs((s.y + s.h / 2) - (t.y + t.h / 2)) < Math.max(s.h, t.h) && s !== t;
    if (sameRow) {
      const right = t.x > s.x;
      const x1 = right ? s.x + s.w : s.x, y1 = s.y + s.h / 2;
      const x2 = right ? t.x : t.x + t.w, y2 = t.y + t.h / 2;
      const dx = Math.max(30, Math.abs(x2 - x1) / 2) * (right ? 1 : -1);
      return { d: `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`, p: bez([x1, y1], [x1 + dx, y1], [x2 - dx, y2], [x2, y2]) };
    }
    const x1 = s.x + s.w, y1 = s.y + s.h / 2 + 8;
    const x2 = t.x + t.w, y2 = t.y + t.h / 2 - 8;
    const bulge = 60 + e.backIndex * 18 + (s === t ? 0 : Math.abs(y1 - y2) * 0.08);
    const bx = Math.max(x1, x2) + bulge;
    return { d: `M${x1},${y1} C${bx},${y1} ${bx},${y2} ${x2},${y2}`, p: bez([x1, y1], [bx, y1], [bx, y2], [x2, y2]) };
  }

  _positionEdge(e) {
    const { d, p } = this._edgePath(e);
    e.line.setAttribute('d', d);
    e.hit.setAttribute('d', d);
    if (e.labelEl) { e.labelEl.style.left = p[0] + 'px'; e.labelEl.style.top = p[1] + 'px'; }
  }

  _positionAll() {
    for (const n of this.nodes.values()) { n.el.style.left = n.x + 'px'; n.el.style.top = n.y + 'px'; }
    for (const e of this.edges) this._positionEdge(e);
  }

  _applyTransform() {
    this.world.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.k})`;
  }

  fit(pad = 50) {
    if (!this.nodes.size) { this.tx = 40; this.ty = 40; this.k = 1; return this._applyTransform(); }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of this.nodes.values()) {
      x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y - 12);
      x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + n.h);
    }
    if (this.edges.some(e => this.nodes.get(e.data.target).y <= this.nodes.get(e.data.source).y)) x1 += 80;
    const W = this.el.clientWidth || 800, H = this.el.clientHeight || 600;
    this.k = Math.min(1.2, Math.max(0.15, Math.min((W - pad * 2) / (x1 - x0), (H - pad * 2) / (y1 - y0))));
    this.tx = (W - (x1 - x0) * this.k) / 2 - x0 * this.k;
    this.ty = Math.max(pad, (H - (y1 - y0) * this.k) / 2) - y0 * this.k;
    this._applyTransform();
  }

  zoom(f, cx, cy) {
    const W = this.el.clientWidth, H = this.el.clientHeight;
    cx ??= W / 2; cy ??= H / 2;
    const k = Math.min(2.5, Math.max(0.1, this.k * f));
    this.tx = cx - (cx - this.tx) * (k / this.k);
    this.ty = cy - (cy - this.ty) * (k / this.k);
    this.k = k;
    this._applyTransform();
  }

  toWorld(clientX, clientY) {
    const r = this.el.getBoundingClientRect();
    return { x: (clientX - r.left - this.tx) / this.k, y: (clientY - r.top - this.ty) / this.k };
  }

  centerOn(id) {
    const n = this.nodes.get(id);
    if (!n) return;
    this.tx = this.el.clientWidth / 2 - (n.x + n.w / 2) * this.k;
    this.ty = this.el.clientHeight / 2 - (n.y + n.h / 2) * this.k;
    this._applyTransform();
  }

  select(sel, notify = true) {
    this.selected = sel;
    this._applySelection();
    if (notify && this.opts.onSelect) this.opts.onSelect(sel);
  }

  _applySelection() {
    const sel = this.selected;
    for (const [id, n] of this.nodes) n.el.classList.toggle('selected', !!sel && sel.type === 'node' && sel.id === id);
    for (const e of this.edges) {
      const on = !!sel && sel.type === 'edge' && sel.id === e.data.id;
      e.g.classList.toggle('selected', on);
      e.line.setAttribute('marker-end', `url(#arrow-${on ? 'selected' : (e.data.kind || 'plain')}-${this.uid})`);
    }
    let keep = null;
    if (this.opts.trace && sel && sel.type === 'node') keep = this._trace(sel.id);
    for (const [id, n] of this.nodes) n.el.classList.toggle('dimmed', !!keep && !keep.nodes.has(id));
    for (const e of this.edges) {
      const dim = !!keep && !keep.edges.has(e);
      e.g.classList.toggle('dimmed', dim);
      e.labelEl && e.labelEl.classList.toggle('dimmed', dim);
    }
  }

  _trace(id) {
    const nodes = new Set([id]);
    const edges = new Set();
    const walk = (start, dir) => {
      const stack = [start];
      const seen = new Set([start]);
      while (stack.length) {
        const cur = stack.pop();
        for (const e of this.edges) {
          const [from, to] = dir === 'down' ? [e.data.source, e.data.target] : [e.data.target, e.data.source];
          if (from !== cur) continue;
          edges.add(e);
          nodes.add(to);
          if (!seen.has(to)) { seen.add(to); stack.push(to); }
        }
      }
    };
    walk(id, 'down');
    walk(id, 'up');
    return { nodes, edges };
  }

  _bind() {
    const el = this.el;
    el.addEventListener('wheel', e => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX) * 2 && !e.shiftKey && Math.abs(e.deltaY) >= 40) {
        this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
      } else {
        this.tx -= e.deltaX; this.ty -= e.deltaY;
        this._applyTransform();
      }
    }, { passive: false });

    el.addEventListener('mousedown', e => {
      if (e.button !== 0 || e.target.closest('.graph-toolbar, .graph-legend, .graph-hint')) return;
      el.focus({ preventScroll: true });
      const port = e.target.closest('.port');
      const nodeEl = e.target.closest('.node');
      if (port && this.opts.editable) return this._startConnect(e, nodeEl.dataset.id, port.dataset.port);
      if (nodeEl) return this._startDrag(e, nodeEl.dataset.id);
      this._startPan(e);
    });

    el.addEventListener('keydown', e => {
      if (!this.opts.editable || !this.selected) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        this.opts.onDelete && this.opts.onDelete(this.selected);
      }
    });

    el.addEventListener('dblclick', e => {
      const nodeEl = e.target.closest('.node');
      if (nodeEl && this.opts.onOpen) this.opts.onOpen(nodeEl.dataset.id);
    });

    el.addEventListener('dragover', e => {
      if (this.opts.editable && e.dataTransfer.types.includes('application/x-mistral-task')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    el.addEventListener('drop', e => {
      const raw = e.dataTransfer.getData('application/x-mistral-task');
      if (!raw || !this.opts.onDrop) return;
      e.preventDefault();
      const p = this.toWorld(e.clientX, e.clientY);
      this.opts.onDrop(JSON.parse(raw), { x: p.x - 105, y: p.y - 27 });
    });
  }

  _track(onMove, onUp) {
    const mm = e => onMove(e);
    const mu = e => { window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); onUp(e); };
    window.addEventListener('mousemove', mm);
    window.addEventListener('mouseup', mu);
  }

  _startPan(e) {
    const sx = e.clientX, sy = e.clientY, tx = this.tx, ty = this.ty;
    let moved = false;
    this.el.classList.add('panning');
    this._track(ev => {
      if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) moved = true;
      this.tx = tx + ev.clientX - sx; this.ty = ty + ev.clientY - sy;
      this._applyTransform();
    }, () => {
      this.el.classList.remove('panning');
      if (!moved) this.select(null);
    });
  }

  _startDrag(e, id) {
    const n = this.nodes.get(id);
    const sx = e.clientX, sy = e.clientY, x0 = n.x, y0 = n.y;
    let moved = false;
    const related = this.edges.filter(ed => ed.data.source === id || ed.data.target === id);
    this._track(ev => {
      const dx = (ev.clientX - sx) / this.k, dy = (ev.clientY - sy) / this.k;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      moved = true;
      n.x = Math.round((x0 + dx) / 2) * 2; n.y = Math.round((y0 + dy) / 2) * 2;
      n.el.style.left = n.x + 'px'; n.el.style.top = n.y + 'px';
      related.forEach(ed => this._positionEdge(ed));
    }, () => {
      if (moved) this.opts.onMove && this.opts.onMove(this.positions());
      else this.select({ type: 'node', id });
    });
  }

  _startConnect(e, src, kind) {
    e.stopPropagation();
    const s = this.nodes.get(src);
    const off = (PORT_OFFSETS[kind] || 0) * Math.min(1, s.w / 210);
    const sx = s.x + s.w / 2 + off, sy = s.y + s.h;
    this.el.classList.add('connecting');
    this.ghost.style.display = '';
    this.ghost.setAttribute('class', 'ghost');
    this.ghost.style.stroke = `var(--${kind === 'complete' ? 'info' : kind === 'requires' ? 'accent' : kind})`;
    let over = null;
    this._track(ev => {
      const p = this.toWorld(ev.clientX, ev.clientY);
      const dy = Math.max(30, Math.abs(p.y - sy) / 2);
      this.ghost.setAttribute('d', `M${sx},${sy} C${sx},${sy + dy} ${p.x},${p.y - dy} ${p.x},${p.y}`);
      const t = document.elementFromPoint(ev.clientX, ev.clientY);
      const nodeEl = t && t.closest && t.closest('.graph .node');
      if (over && over !== nodeEl) over.classList.remove('drop-target');
      over = nodeEl && this.el.contains(nodeEl) ? nodeEl : null;
      if (over) over.classList.add('drop-target');
    }, () => {
      this.el.classList.remove('connecting');
      this.ghost.style.display = 'none';
      if (over) {
        over.classList.remove('drop-target');
        const n = this.nodes.get(over.dataset.id);
        if (n && n.data.connectable !== false && !n.data.simple) this.opts.onConnect && this.opts.onConnect(src, over.dataset.id, kind);
      }
    });
  }

  toolbar(extra = []) {
    return h('div', { class: 'graph-toolbar' },
      h('div', { class: 'btn-group' },
        h('button', { class: 'icon-only', title: 'Zoom in', onclick: () => this.zoom(1.2) }, icon('zoomIn')),
        h('button', { class: 'icon-only', title: 'Zoom out', onclick: () => this.zoom(1 / 1.2) }, icon('zoomOut')),
        h('button', { class: 'icon-only', title: 'Fit to screen', onclick: () => this.fit() }, icon('fit')),
        h('button', { class: 'icon-only', title: 'Auto layout', onclick: () => this.relayout() }, icon('layout'))),
      extra);
  }
}
GraphView.uid = 0;

function bez(p0, p1, p2, p3, t = 0.5) {
  const u = 1 - t;
  return [0, 1].map(i => u * u * u * p0[i] + 3 * u * u * t * p1[i] + 3 * u * t * t * p2[i] + t * t * t * p3[i]);
}

export function legend(items) {
  return h('div', { class: 'graph-legend' }, items.map(([color, label]) => h('span', null, h('i', { style: { background: color } }), label)));
}
