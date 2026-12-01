// Expression editing: autocomplete, lint, live preview, builders and reference.
import { h, icon, btn, modal, toast, errMsg, stateBadge, ago, shortId, debounce, fuzzyFilter, highlight, jsonHTML } from './ui.js';
import { api } from './api.js';
import { parse, evaluate } from './yaql/yaql.js';
import {
  complete, lintValue, lintExpression, evaluateTemplate, evaluateDeep, sampleContext, hasExpression,
  loadDocs, getDocs, functionsList, methodsFor, loopVars, preview as previewText,
} from './yaql/mistral.js';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// ------------------------------------------------------------- sample data

export class SampleStore {
  constructor() { this.sample = null; this.mocks = new Map(); this.listeners = new Set(); }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { this.listeners.forEach(fn => fn(this.sample)); }
  clear() { this.sample = null; this.mocks.clear(); this.emit(); }
  async load(id) {
    const execution = await api.get(`executions/${id}`);
    const tasks = await api.list('tasks', { workflow_execution_id: id }, 500);
    const need = tasks.filter(t => t.result === undefined).slice(0, 80);
    await Promise.all(need.map(async t => { try { Object.assign(t, await api.get(`tasks/${t.id}`)); } catch {} }));
    this.sample = { execution, tasks };
    this.applyMocks();
    this.emit();
  }
  // Uses a test-run (or typed) result as the result of a task, on top of the picked execution if any.
  mock(taskName, result) {
    this.mocks.set(taskName, { result });
    this.applyMocks();
    this.emit();
  }
  applyMocks() {
    if (!this.mocks.size) return;
    const now = new Date().toISOString().replace('Z', '');
    if (!this.sample) this.sample = { execution: { id: 'test-run', workflow_name: '', input: '{}', params: '{}', created_at: now }, tasks: [], synthetic: true };
    const s = this.sample;
    s.mocked = [...this.mocks.keys()];
    for (const [taskName, { result }] of this.mocks) {
      const t = s.tasks.filter(x => x.name === taskName).pop();
      const fields = { state: 'SUCCESS', state_info: null, result: JSON.stringify(result === undefined ? null : result) };
      if (t) Object.assign(t, fields);
      else s.tasks.push({ id: 'test-' + taskName, name: taskName, type: 'ACTION', published: '{}', created_at: now, updated_at: now, ...fields });
    }
  }
  // Tested tasks publish what their current definition says, so edits to publish show up at once.
  publishMocks(scope) {
    if (!this.mocks.size || !this.sample || !scope || !isObj(scope.specs)) return;
    for (const name of this.mocks.keys()) {
      const t = this.sample.tasks.filter(x => x.name === name).pop();
      const spec = scope.specs[name];
      if (!t || !isObj(spec)) continue;
      const pub = isObj(spec.publish) ? spec.publish : {};
      const c = sampleContext(this.sample, name, { where: 'publish', loop: [] });
      const out = {};
      for (const [k, v] of Object.entries(pub)) {
        try { out[k] = evaluateDeep(v, c.data, c); } catch {}
      }
      t.published = JSON.stringify(out);
    }
  }
  context(task, scope) {
    this.publishMocks(scope);
    return sampleContext(this.sample, task, scope);
  }
  evalValue(str, task, scope) {
    const c = this.context(task, scope);
    return evaluateTemplate(str, c.data, c);
  }
  evalExpr(expr, task, scope) {
    const c = this.context(task, scope);
    return evaluate(expr, c.data, c);
  }
}

export function sampleButton(store, getWfName) {
  const b = h('button', { type: 'button', class: 'sample-btn', title: 'Preview expressions with the data of a past execution' });
  const draw = () => {
    const s = store.sample;
    const label = !s ? 'Preview data' : s.synthetic ? null : shortId(s.execution.id);
    const mocked = s && s.mocked && s.mocked.length ? `test result${s.mocked.length > 1 ? 's' : ''}: ${s.mocked.join(', ')}` : null;
    b.replaceChildren(icon('eye'), !s ? h('span', null, label) : h('span', null, 'Data: ', label ? h('b', { class: 'mono' }, label) : null, label && mocked ? ' + ' : null, mocked));
    b.classList.toggle('on', !!s);
  };
  b.addEventListener('click', () => pickSample(store, getWfName()));
  const off = store.on(() => { if (!b.isConnected) { off(); return; } draw(); });
  draw();
  return b;
}

export function pickSample(store, wfName) {
  return new Promise(resolve => {
    const list = h('div', { class: 'sample-list' }, h('div', { class: 'muted small' }, 'Loading executions…'));
    const idIn = h('input', { placeholder: 'or paste an execution ID', spellcheck: 'false' });
    let m;
    const choose = async id => {
      try {
        list.replaceChildren(h('div', { class: 'muted small' }, 'Loading execution data…'));
        await store.load(id);
        m.close();
        toast('Expressions now preview with this execution', 'success', 2500);
        resolve(true);
      } catch (e) { toast(errMsg(e), 'error'); list.replaceChildren(h('div', { class: 'field-error' }, errMsg(e))); }
    };
    m = modal({
      title: 'Preview data',
      body: [
        h('div', { class: 'muted' }, 'Pick a past execution of this workflow. Expressions are then evaluated with its real input, published variables and task results.'),
        list,
        h('div', { class: 'row' }, idIn, btn('Use', () => idIn.value.trim() && choose(idIn.value.trim()), { cls: 'sm' })),
      ],
      actions: store.sample ? [{ label: 'Stop previewing', run: () => { store.clear(); resolve(false); } }] : [],
      onClose: () => resolve(!!store.sample),
    });
    const q = { limit: 30, sort_keys: 'created_at', sort_dirs: 'desc', fields: 'id,workflow_name,state,created_at' };
    const fetchList = async () => {
      let res = await api.get('executions', { ...q, workflow_name: wfName });
      if (!(res.executions || []).length) res = await api.get('executions', { ...q, workflow_name: 'has:' + wfName });
      return res.executions || [];
    };
    fetchList().then(items => {
      list.replaceChildren();
      if (!items.length) { list.append(h('div', { class: 'muted small' }, `No execution of ${wfName} yet. Run it once to get preview data.`)); return; }
      for (const e of items) {
        list.append(h('button', { type: 'button', class: 'sample-item' + (store.sample && store.sample.execution.id === e.id ? ' on' : ''), onclick: () => choose(e.id) },
          stateBadge(e.state), h('span', { class: 'mono' }, shortId(e.id)), h('span', { class: 'muted' }, e.workflow_name), h('span', { class: 'spacer' }), h('span', { class: 'muted small' }, ago(e.created_at))));
      }
    }).catch(e => list.replaceChildren(h('div', { class: 'field-error' }, errMsg(e))));
  });
}

// ------------------------------------------------------------- autocomplete

let menuEl = null;
let measureCtx = null;

function caretX(input) {
  if (input.tagName !== 'INPUT') return 8;
  measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
  const cs = getComputedStyle(input);
  measureCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const w = measureCtx.measureText(input.value.slice(0, input.selectionStart)).width;
  return Math.min(input.clientWidth - 40, parseFloat(cs.paddingLeft) + w - input.scrollLeft);
}

export const KIND = { var: '$', 'var-maybe': '$', field: '·', key: '·', method: 'ƒ', function: 'ƒ', keyword: 'k', task: 'T', snippet: '⋯' };

// Attaches autocomplete, lint and preview to an input or textarea.
// opts: {scope: () => scope, sample, task, bare, onState({diags, preview})}
export function attachExpr(input, opts) {
  loadDocs();
  const st = { items: [], sel: 0, from: 0, to: 0, open: false, suppress: false, v0: input.value, changed: false };
  input.classList.add('expr-input');
  input.spellcheck = false;
  input.autocomplete = 'off';

  const close = () => {
    st.open = false;
    if (menuEl && menuEl.owner === input) { menuEl.remove(); menuEl = null; }
  };
  const render = () => {
    if (!menuEl) { menuEl = h('div', { class: 'ac-menu' }); document.body.append(menuEl); }
    menuEl.owner = input;
    const list = h('div', { class: 'ac-list' });
    st.items.forEach((it, i) => {
      const row = h('div', { class: 'ac-item' + (i === st.sel ? ' sel' : ''), onmousedown: e => { e.preventDefault(); st.sel = i; accept(); } },
        h('span', { class: 'ac-kind k-' + it.kind }, KIND[it.kind] || '·'),
        h('span', { class: 'ac-label' }, it.label),
        h('span', { class: 'ac-detail' }, it.detail || ''));
      list.append(row);
    });
    const cur = st.items[st.sel];
    menuEl.replaceChildren(list, cur && cur.doc ? h('div', { class: 'ac-doc' }, cur.doc) : null);
    const r = input.getBoundingClientRect();
    const x = Math.max(8, Math.min(window.innerWidth - 380, r.left + caretX(input)));
    const below = r.bottom + 4;
    menuEl.style.left = x + 'px';
    if (below + 260 > window.innerHeight && r.top > 280) { menuEl.style.top = ''; menuEl.style.bottom = (window.innerHeight - r.top + 4) + 'px'; }
    else { menuEl.style.bottom = ''; menuEl.style.top = below + 'px'; }
    const selEl = list.children[st.sel];
    if (selEl) selEl.scrollIntoView({ block: 'nearest' });
  };
  const run = () => {
    if (input.disabled || input.readOnly) return close();
    const off = opts.bare ? 3 : 0;
    const text = (opts.bare ? '<% ' : '') + input.value;
    const cur = (input.selectionStart ?? input.value.length) + off;
    const sample = opts.sample && opts.sample.sample ? { evaluate: e => opts.sample.evalExpr(e, opts.task, opts.scope()) } : null;
    let r = null;
    try { r = complete(text, cur, opts.scope(), sample); } catch { r = null; }
    if (!r || !r.items.length) return close();
    st.items = r.items; st.sel = 0; st.from = r.from - off; st.to = r.to - off; st.open = true;
    render();
  };
  const accept = () => {
    const it = st.items[st.sel];
    if (!it) return close();
    const v = input.value;
    input.value = v.slice(0, st.from) + it.insert + v.slice(st.to);
    const caret = st.from + it.insert.length;
    input.setSelectionRange(caret, caret);
    close();
    st.suppress = !it.insert.endsWith('(') && !it.insert.endsWith('.');
    input.dispatchEvent(new Event('input'));
    input.focus();
  };

  const validate = () => {
    const v = input.value;
    const scope = opts.scope();
    let diags = [];
    let pv = null;
    try { diags = opts.bare ? (v.trim() ? lintExpression(v, scope) : []) : lintValue(v, scope); } catch (e) { diags = []; }
    const errors = diags.filter(d => d.severity === 'error');
    input.classList.toggle('expr-error', errors.length > 0);
    input.classList.toggle('expr-warn', !errors.length && diags.some(d => d.severity === 'warning'));
    input.title = diags.map(d => d.message).join('\n');
    if (opts.sample && opts.sample.sample && !errors.length && (opts.bare ? v.trim() : hasExpression(v))) {
      try {
        const value = opts.bare ? opts.sample.evalExpr(v.trim(), opts.task, scope) : opts.sample.evalValue(v, opts.task, scope);
        pv = { ok: true, value };
      } catch (e) { pv = { ok: false, error: e.message }; }
    }
    if (opts.onState) opts.onState({ diags, preview: pv, value: v });
  };
  const validateSoon = debounce(validate, 180);

  input.addEventListener('input', e => {
    if (e.inputType === 'insertText' && e.data === '%' && !opts.bare) {
      const p = input.selectionStart;
      const v = input.value;
      if (v.slice(p - 2, p) === '<%' && v.indexOf('%>', p) < 0) {
        input.value = v.slice(0, p) + '  %>' + v.slice(p);
        input.setSelectionRange(p + 1, p + 1);
      }
    }
    if (st.suppress) st.suppress = false;
    else run();
    validateSoon();
  });
  input.addEventListener('keydown', e => {
    if (e.key === ' ' && e.ctrlKey) { e.preventDefault(); run(); return; }
    if (!st.open) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      st.sel = (st.sel + (e.key === 'ArrowDown' ? 1 : -1) + st.items.length) % st.items.length;
      render();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault(); e.stopPropagation(); accept();
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation(); close();
    }
  });
  input.addEventListener('focus', () => { st.v0 = input.value; st.changed = false; });
  input.addEventListener('change', () => { st.changed = true; });
  input.addEventListener('blur', () => {
    setTimeout(close, 100);
    if (!st.changed && input.value !== st.v0) { st.changed = true; input.dispatchEvent(new Event('change')); }
  });
  input.addEventListener('click', () => { if (st.open) run(); });
  setTimeout(validate, 0);
  let unsub = null;
  if (opts.sample) unsub = opts.sample.on(() => { if (!input.isConnected) { unsub(); return; } validate(); });
  return {
    validate,
    destroy: () => { unsub && unsub(); close(); },
    setValue(v) { input.value = v; validate(); },
  };
}

// Small status line: first diagnostic, or the preview value.
export function statusLine(el, { diags, preview }, onFix) {
  el.replaceChildren();
  const order = { error: 0, warning: 1, info: 2 };
  const d = [...diags].sort((a, b) => order[a.severity] - order[b.severity])[0];
  if (d) {
    el.className = 'expr-status ' + d.severity;
    el.append(icon('alert'), h('span', null, d.message));
    if (d.fix !== undefined && onFix) el.append(h('button', { type: 'button', class: 'link-btn', onclick: () => onFix(d) }, d.code === 'list-attr' ? 'Use the first item only' : `Use ${d.fix.trim()}`));
    return;
  }
  if (preview) {
    el.className = 'expr-status ' + (preview.ok ? 'preview' : 'warning');
    if (preview.ok) el.append(h('span', { class: 'arrow' }, '→'), h('code', null, previewText(preview.value, 120)));
    else el.append(icon('alert'), h('span', null, 'With the sample data: ' + preview.error));
    return;
  }
  el.className = 'expr-status';
}

function applyFix(input, d) {
  const v = input.value;
  input.value = v.slice(0, d.pos) + d.fix + v.slice(d.end);
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('change'));
}

// A labelled expression input with ƒx editor, lint and preview.
export function exprField({ label, hint, value, onChange, ctx, placeholder, mode = 'value', disabled = false, multiline = false, rows = 2 }) {
  const input = multiline
    ? h('textarea', { rows, placeholder: placeholder || '', disabled })
    : h('input', { value: value == null ? '' : String(value), placeholder: placeholder || '', disabled });
  if (multiline) input.value = value == null ? '' : String(value);
  const status = h('div', { class: 'expr-status' });
  const ax = attachExpr(input, { ...ctx, onState: s => statusLine(status, s, d => applyFix(input, d)) });
  input.addEventListener('change', () => onChange(input.value));
  const fx = fxButton(() => openExprEditor({
    value: input.value, ctx, mode, title: label, editable: !disabled,
    onApply: v => { input.value = v; input.dispatchEvent(new Event('change')); ax.validate(); },
  }));
  const el = h('div', { class: 'field expr-field' },
    h('div', { class: 'expr-label' }, h('span', null, label, hint ? h('span', { class: 'hint' }, ' — ' + hint) : null), h('div', { class: 'spacer' }), fx),
    input, status);
  return el;
}

export function fxButton(onClick, title = 'Open the expression editor') {
  return h('button', { type: 'button', class: 'fx-btn', title, onmousedown: e => e.preventDefault(), onclick: onClick }, h('i', null, 'ƒx'));
}

// Inline input (e.g. a table cell) with autocomplete and ƒx; status is reported via onState.
export function exprInline(input, { ctx, mode = 'value', onState, title }) {
  const ax = attachExpr(input, { ...ctx, onState });
  const fx = fxButton(() => openExprEditor({
    value: input.value, ctx, mode, title: typeof title === 'function' ? title() : title, editable: !input.disabled,
    onApply: v => { input.value = v; input.dispatchEvent(new Event('change')); ax.validate(); },
  }));
  return { ax, fx };
}

// ------------------------------------------------------------- data tree

const keyPath = k => (/^[A-Za-z_]\w*$/.test(k) ? '.' + k : `['${String(k).replace(/'/g, "\\'")}']`);

// segs: [{k}|{i}|{each:true}] -> expression text
export function pathExpr(base, segs) {
  let out = base;
  for (let n = 0; n < segs.length; n++) {
    const s = segs[n];
    if (s.each) {
      const rest = segs.slice(n + 1).filter(x => !x.each);
      if (!rest.length) return out;
      return out + '.select($' + rest.map(r => (r.k !== undefined ? keyPath(r.k) : `[${r.i}]`)).join('') + ')';
    }
    out += s.k !== undefined ? keyPath(s.k) : `[${s.i}]`;
  }
  return out;
}

function typeLabel(v) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `list · ${v.length}`;
  if (isObj(v)) return `dict · ${Object.keys(v).length}`;
  return typeof v;
}

// onPick(exprText, value, key)
export function dataTree(value, { base = '$', onPick, open = 1, label }) {
  const root = h('div', { class: 'tree' });
  const node = (key, v, segs, depth) => {
    const container = Array.isArray(v) || isObj(v);
    const row = h('div', { class: 'tree-row', style: { paddingLeft: (depth * 14 + 4) + 'px' } });
    const kids = h('div', { class: 'tree-kids' });
    let expanded = depth < open;
    const caret = h('span', { class: 'tree-caret' + (container ? '' : ' leaf') }, container ? '›' : '');
    const leafVal = container ? h('span', { class: 'tree-type' }, typeLabel(v)) : h('span', { class: 'tree-val json', html: jsonHTML(v === undefined ? null : v) });
    const expr = pathExpr(base, segs);
    row.append(caret, h('span', { class: 'tree-key' }, key), leafVal,
      onPick ? h('button', { type: 'button', class: 'tree-use', title: expr, onclick: e => { e.stopPropagation(); onPick(expr, v, key); } }, 'Use') : null);
    const fill = () => {
      kids.replaceChildren();
      if (Array.isArray(v)) {
        if (v.length && v.some(x => isObj(x))) {
          const sampleItem = v.find(x => isObj(x));
          const each = h('div', { class: 'tree-each' });
          each.append(node('[each item]', sampleItem, [...segs, { each: true }], depth + 1));
          kids.append(each);
        }
        v.slice(0, 25).forEach((x, i) => kids.append(node(`[${i}]`, x, [...segs, { i }], depth + 1)));
        if (v.length > 25) kids.append(h('div', { class: 'muted small', style: { paddingLeft: ((depth + 1) * 14 + 22) + 'px' } }, `… ${v.length - 25} more`));
      } else if (isObj(v)) {
        Object.entries(v).forEach(([k, x]) => {
          const inEach = segs.some(s => s.each);
          kids.append(node(k, x, [...segs, { k }], depth + 1, inEach));
        });
      }
    };
    const toggle = () => {
      if (!container) return;
      expanded = !expanded;
      caret.classList.toggle('open', expanded);
      kids.style.display = expanded ? '' : 'none';
      if (expanded && !kids.childNodes.length) fill();
    };
    row.addEventListener('click', () => { if (container) toggle(); else if (onPick) onPick(expr, v, key); });
    if (expanded && container) { caret.classList.add('open'); fill(); } else kids.style.display = 'none';
    return h('div', null, row, kids);
  };
  root.append(node(label || base, value, [], 0));
  return root;
}

// ------------------------------------------------------------- condition builder

// Operators by type of the left value. Unary ones take no right value.
const OPS = {
  any: [['=', 'equals'], ['!=', 'is not'], ['>', 'is greater than'], ['>=', 'is at least'], ['<', 'is less than'], ['<=', 'is at most'],
    ['in', 'is one of'], ['contains', 'contains'], ['=~', 'matches regex'], ['notempty', 'has items'], ['empty', 'is empty'],
    ['true', 'is true / not empty'], ['false', 'is false / empty'], ['null', 'is null'], ['notnull', 'is not null']],
  list: [['notempty', 'has items'], ['empty', 'is empty'], ['lengt', 'has more items than'], ['lenlt', 'has fewer items than'],
    ['contains', 'contains'], ['null', 'is null'], ['notnull', 'is not null']],
  dict: [['notempty', 'is not empty'], ['empty', 'is empty'], ['contains', 'has the key'], ['null', 'is null'], ['notnull', 'is not null']],
  string: [['=', 'equals'], ['!=', 'is not'], ['contains', 'contains'], ['starts', 'starts with'], ['ends', 'ends with'], ['=~', 'matches regex'],
    ['in', 'is one of'], ['true', 'is not empty'], ['false', 'is empty'], ['null', 'is null'], ['notnull', 'is not null']],
  number: [['=', 'equals'], ['!=', 'is not'], ['>', 'is greater than'], ['>=', 'is at least'], ['<', 'is less than'], ['<=', 'is at most'],
    ['in', 'is one of'], ['null', 'is null'], ['notnull', 'is not null']],
  boolean: [['true', 'is true'], ['false', 'is false'], ['null', 'is null']],
  null: [['null', 'is null'], ['notnull', 'is not null'], ['=', 'equals']],
};
export const COND_OPS = OPS.any;
const UNARY_OPS = new Set(['true', 'false', 'null', 'notnull', 'notempty', 'empty']);

function rightLiteral(text) {
  const t = text.trim();
  if (t === '') return "''";
  if (/^-?\d+(\.\d+)?$/.test(t) || /^(true|false|null)$/.test(t)) return t;
  if (/^[$'"`[{(]/.test(t) || /\w\(/.test(t)) return t;
  return `'${t.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function rowExpr(r) {
  const L = r.left.trim();
  switch (r.op) {
    case 'true': return L;
    case 'false': return `not ${L}`;
    case 'null': return `${L} = null`;
    case 'notnull': return `${L} != null`;
    case 'notempty': return `${L}.len() > 0`;
    case 'empty': return `${L}.len() = 0`;
    case 'lengt': return `${L}.len() > ${rightLiteral(r.right)}`;
    case 'lenlt': return `${L}.len() < ${rightLiteral(r.right)}`;
    case 'starts': return `${L}.startsWith(${rightLiteral(r.right)})`;
    case 'ends': return `${L}.endsWith(${rightLiteral(r.right)})`;
    case 'contains': return `${rightLiteral(r.right)} in ${L}`;
    default: return `${L} ${r.op} ${rightLiteral(r.right)}`;
  }
}

export function buildCondition({ join, rows }) {
  const parts = rows.filter(r => r.left.trim()).map(rowExpr);
  if (!parts.length) return '';
  const wrap = p => (join === 'or' && / and /.test(p) ? `(${p})` : p);
  return `<% ${parts.map(wrap).join(` ${join} `)} %>`;
}

// "<% not (x) %>" for "<% x %>", used for "otherwise" branches.
export function negateCondition(str) {
  const m = /^\s*<%([\s\S]*)%>\s*$/.exec(String(str || ''));
  if (!m) return '';
  const body = m[1].trim();
  const inner = /^not \(([\s\S]*)\)$/.exec(body);
  return inner ? `<% ${inner[1]} %>` : `<% not (${body}) %>`;
}

export function parseCondition(str) {
  const s = String(str || '').trim();
  if (!s) return { join: 'and', rows: [] };
  const m = /^<%([\s\S]*)%>$/.exec(s);
  if (!m || /%>[\s\S]*<%/.test(s)) return null;
  const body = m[1];
  let ast;
  try { ast = parse(body.trim()); } catch { return null; }
  const off = body.length - body.trimStart().length;
  const text = n => body.slice(n.pos + off, n.end + off).trim();
  const unq = R => (/^'[^'\\]*'$/.test(R) ? R.slice(1, -1) : R);
  const method = (n, name, nargs) => n && n.t === 'bin' && n.op === '.' && n.r.t === 'call' && n.r.name === name && n.r.args.length === nargs;
  const terms = [];
  let join = null;
  const flat = n => {
    if (n.t === 'bin' && (n.op === 'and' || n.op === 'or')) {
      if (join && join !== n.op) throw new Error('mixed');
      join = n.op;
      flat(n.l); flat(n.r);
    } else terms.push(n);
  };
  try { flat(ast); } catch { return null; }
  const rows = [];
  for (const n0 of terms) {
    const n = n0.t === 'wrap' ? n0.e : n0;
    if (n.t === 'bin' && ['=', '!=', '>', '>=', '<', '<=', 'in', '=~'].includes(n.op)) {
      const R = text(n.r);
      if (method(n.l, 'len', 0)) {
        const L = text(n.l.l);
        if (n.op === '>' && R === '0') { rows.push({ left: L, op: 'notempty', right: '' }); continue; }
        if (n.op === '=' && R === '0') { rows.push({ left: L, op: 'empty', right: '' }); continue; }
        if (n.op === '>') { rows.push({ left: L, op: 'lengt', right: R }); continue; }
        if (n.op === '<') { rows.push({ left: L, op: 'lenlt', right: R }); continue; }
      }
      if ((n.op === '=' || n.op === '!=') && R === 'null') { rows.push({ left: text(n.l), op: n.op === '=' ? 'null' : 'notnull', right: '' }); continue; }
      if (n.op === 'in' && n.l.t === 'const' && n.r.t !== 'list') { rows.push({ left: R, op: 'contains', right: unq(text(n.l)) }); continue; }
      rows.push({ left: text(n.l), op: n.op, right: unq(R) });
      continue;
    }
    if (method(n, 'startsWith', 1) || method(n, 'endsWith', 1)) {
      rows.push({ left: text(n.l), op: n.r.name === 'startsWith' ? 'starts' : 'ends', right: unq(text(n.r.args[0])) });
      continue;
    }
    if (n.t === 'un' && n.op === 'not') { rows.push({ left: text(n.e), op: 'false', right: '' }); continue; }
    if (n.t === 'call' && n.name === 'bool' && n.args.length === 1) { rows.push({ left: text(n.args[0]), op: 'true', right: '' }); continue; }
    if (n.t === 'bin' && (n.op === '.' || n.op === '?.') || n.t === 'var' || n.t === 'call' || n.t === 'idx') { rows.push({ left: text(n), op: 'true', right: '' }); continue; }
    return null;
  }
  return { join: join || 'and', rows };
}

// Values a condition can test: variables in scope, and the task's own result and error.
function conditionSubjects(ctx) {
  const scope = ctx.scope();
  const out = [];
  const store = ctx.sample;
  const val = expr => {
    if (!store || !store.sample) return { ok: false };
    try { return { ok: true, v: store.evalExpr(expr, ctx.task, scope) }; } catch { return { ok: false }; }
  };
  const push = (expr, label, detail, own) => out.push({ expr, label, detail, own, ...val(expr) });
  if (ctx.task && scope.inTask) {
    const own = isObj(scope.specs) && isObj(scope.specs[ctx.task]) ? scope.specs[ctx.task] : {};
    for (const k of isObj(own.publish) ? Object.keys(own.publish) : []) push(`$.${k}`, k, `published by ${ctx.task}`, true);
    push('task().result', 'result', `result of ${ctx.task}`, true);
    const res = val('task().result');
    if (res.ok && isObj(res.v)) for (const k of Object.keys(res.v).slice(0, 12)) push(`task().result.${k}`, `result.${k}`, `field of the result`, true);
    if (scope.where === 'transition') push('task().state_info', 'error message', `why ${ctx.task} failed`, true);
  }
  for (const [name, info] of scope.vars) {
    if (out.some(o => o.expr === `$.${name}`)) continue;
    push(`$.${name}`, name, info.detail || info.source, false);
  }
  return out;
}

function kindOf(subject, left, scope) {
  if (subject && subject.ok) {
    const v = subject.v;
    if (Array.isArray(v)) return 'list';
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'boolean') return 'boolean';
    if (typeof v === 'number') return 'number';
    if (typeof v === 'string') return 'string';
    if (isObj(v)) return 'dict';
  }
  const m = /^\$\.(\w+)$/.exec(left.trim());
  if (m && scope.listVars && scope.listVars.has(m[1])) return 'list';
  if (/\.len\(\)$|\.count\(\)$/.test(left.trim())) return 'number';
  if (left.trim() === 'task().state_info') return 'string';
  return 'any';
}

function describe(v) {
  if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? '' : 's'}`;
  if (isObj(v)) return `${Object.keys(v).length} key${Object.keys(v).length === 1 ? '' : 's'}`;
  return previewText(v, 30);
}

// Builds "all/any of these are true" conditions row by row.
// opts.suggest: show one-click conditions from what is available when empty.
export function conditionBuilder({ value, ctx, onChange, disabled = false, suggest = false }) {
  let model = parseCondition(value);
  const el = h('div', { class: 'cond' });
  const emit = () => onChange(buildCondition(model));
  const subjects = () => { try { return conditionSubjects(ctx); } catch { return []; } };

  const addRow = (row, focus) => {
    model.rows.push(row);
    emit();
    draw();
    if (focus) { const ins = el.querySelectorAll('.cond-left'); if (ins.length) ins[ins.length - 1].focus(); }
  };

  const draw = () => {
    el.replaceChildren();
    if (!model) {
      el.append(h('div', { class: 'muted small' }, 'This condition is too complex for the builder. Edit it as an expression.'));
      return;
    }
    const subs = subjects();
    const scope = ctx.scope();
    const joinSel = h('select', { class: 'cond-join', disabled }, h('option', { value: 'and', selected: model.join === 'and' }, 'all of these are true'), h('option', { value: 'or', selected: model.join === 'or' }, 'any of these is true'));
    joinSel.addEventListener('change', () => { model.join = joinSel.value; emit(); });
    if (model.rows.length > 1) el.append(h('div', { class: 'cond-head' }, 'Only when ', joinSel));
    if (!model.rows.length) el.append(h('div', { class: 'muted small' }, 'No condition: always taken.'));
    model.rows.forEach((r, i) => {
      const subject = () => subs.find(s => s.expr === r.left.trim()) || (r.left.trim() && ctx.sample && ctx.sample.sample ? (() => { try { return { ok: true, v: ctx.sample.evalExpr(r.left, ctx.task, scope) }; } catch { return { ok: false }; } })() : null);
      const left = h('input', { value: r.left, placeholder: 'pick a value…', disabled, class: 'cond-left' });
      const pickBtn = h('button', { type: 'button', class: 'ghost sm icon-only cond-pick-btn', title: 'Pick a value', disabled }, icon('chevron'));
      const op = h('select', { disabled, class: 'cond-op' });
      const right = h('input', { value: r.right, placeholder: 'value', disabled, class: 'cond-right' });
      const live = h('div', { class: 'cond-live' });
      const status = h('div', { class: 'expr-status' });
      const pick = h('div', { class: 'cond-pick', hidden: true });

      const fillOps = () => {
        const kind = kindOf(subject(), r.left, scope);
        let ops = OPS[kind] || OPS.any;
        if (!ops.some(([v]) => v === r.op)) {
          const def = ops[0][0];
          const keep = OPS.any.find(([v]) => v === r.op);
          if (r.left.trim() && keep && kind === 'any') ops = [...ops];
          else if (keep && r.op !== '=') ops = [...ops, keep];
          else r.op = def;
        }
        op.replaceChildren(...ops.map(([v, l]) => h('option', { value: v, selected: v === r.op }, l)));
        right.style.visibility = UNARY_OPS.has(r.op) ? 'hidden' : '';
        right.placeholder = r.op === 'lengt' || r.op === 'lenlt' ? 'number' : r.op === 'in' ? "['a', 'b']" : r.op === '=~' ? 'regex' : 'value';
      };
      const drawLive = () => {
        live.replaceChildren();
        if (!r.left.trim() || !ctx.sample || !ctx.sample.sample) return;
        const s = subject();
        let res;
        try { res = ctx.sample.evalExpr(rowExpr(r), ctx.task, scope); } catch (e) { live.append(h('span', { class: 'cond-res err' }, errMsg(e))); return; }
        live.append(h('span', { class: 'cond-res ' + (res ? 'yes' : 'no') }, res ? '✓ true' : '✗ false'),
          s && s.ok ? h('span', { class: 'muted' }, ` · ${r.left.trim()} = ${describe(s.v)}`) : null);
      };
      const choose = s => {
        r.left = s.expr; left.value = s.expr; pick.hidden = true;
        fillOps(); emit(); drawLive();
        if (!UNARY_OPS.has(r.op)) right.focus();
      };
      const drawPick = () => {
        pick.replaceChildren();
        if (!subs.length) { pick.append(h('div', { class: 'muted small cond-pick-empty' }, 'No variable available yet: publish one from an earlier task, or type an expression.')); return; }
        let lastGroup = null;
        for (const s of subs) {
          const group = s.own ? `From ${ctx.task}` : 'Variables';
          if (group !== lastGroup) { pick.append(h('div', { class: 'cond-pick-group' }, group)); lastGroup = group; }
          pick.append(h('button', { type: 'button', class: 'cond-pick-item', onmousedown: e => e.preventDefault(), onclick: () => choose(s) },
            h('span', { class: 'mono' }, s.label), h('span', { class: 'muted small' }, s.detail),
            s.ok ? h('span', { class: 'cond-pick-val mono' }, describe(s.v)) : null));
        }
      };
      pickBtn.addEventListener('click', () => { pick.hidden = !pick.hidden; if (!pick.hidden) drawPick(); });
      left.addEventListener('focus', () => { if (!left.value.trim()) { drawPick(); pick.hidden = false; } });
      left.addEventListener('input', () => { if (left.value.trim()) pick.hidden = true; });
      left.addEventListener('blur', () => setTimeout(() => { if (!el.contains(document.activeElement)) pick.hidden = true; }, 150));
      attachExpr(left, { ...ctx, bare: true, onState: s => statusLine(status, s, d => applyFix(left, d)) });
      left.addEventListener('change', () => { r.left = left.value; fillOps(); emit(); drawLive(); });
      op.addEventListener('change', () => { r.op = op.value; fillOps(); emit(); drawLive(); if (!UNARY_OPS.has(r.op)) right.focus(); });
      right.addEventListener('change', () => { r.right = right.value; emit(); drawLive(); });
      fillOps();
      drawLive();
      el.append(h('div', { class: 'cond-row' }, h('div', { class: 'cond-leftwrap' }, left, pickBtn), op, right,
        disabled ? h('span') : h('button', { type: 'button', class: 'ghost sm icon-only', title: 'Remove', onclick: () => { model.rows.splice(i, 1); emit(); draw(); } }, icon('x'))),
      pick, status, live);
    });
    if (disabled) return;
    const foot = h('div', { class: 'row wrap' },
      h('button', { type: 'button', class: 'ghost sm kv-add', onclick: () => addRow({ left: '', op: '=', right: '' }, true) }, icon('plus'), model.rows.length ? 'And another condition' : 'Add a condition'),
      model.rows.some(r => !UNARY_OPS.has(r.op)) ? h('span', { class: 'muted small' }, 'Text values are quoted for you.') : null);
    el.append(foot);
    if (suggest && !model.rows.length) {
      const ideas = [];
      for (const s of subs) {
        if (ideas.length >= 4) break;
        const kind = kindOf(s, s.expr, scope);
        if (s.expr === 'task().state_info') continue;
        if (kind === 'list' || kind === 'dict') ideas.push({ left: s.expr, op: 'notempty', right: '', text: `${s.label} ${kind === 'list' ? 'has items' : 'is not empty'}` });
        else if (kind === 'boolean') ideas.push({ left: s.expr, op: 'true', right: '', text: `${s.label} is true` });
        else if (s.own || kind !== 'any') ideas.push({ left: s.expr, op: 'true', right: '', text: `${s.label} is not empty` });
      }
      if (ideas.length) {
        el.append(h('div', { class: 'cond-ideas' }, h('span', { class: 'muted small' }, 'Quick:'),
          ideas.map(it => h('button', { type: 'button', class: 'chip-var', onclick: () => addRow({ left: it.left, op: it.op, right: it.right }) }, it.text))));
      }
    }
  };
  draw();
  return { el, set(v) { model = parseCondition(v); draw(); }, get ok() { return !!model; } };
}

// ------------------------------------------------------------- loop editor

export function loopEditor({ task, ctx, onChange, disabled = false }) {
  const raw = task['with-items'];
  const parsed = loopVars(task);
  const count = raw === undefined ? 0 : (Array.isArray(raw) ? raw.length : 1);
  const el = h('div', { class: 'loop' });
  if (parsed.length !== count) {
    el.append(h('div', { class: 'muted small' }, 'This with-items value uses a custom format. Edit it in the task YAML.'));
    return el;
  }
  const rows = parsed.map(p => ({ ...p }));
  const emit = () => {
    const items = rows.filter(r => r.name.trim() && r.expr.trim()).map(r => `${r.name.trim()} in ${r.expr.trim()}`);
    onChange(items.length === 0 ? undefined : (items.length === 1 ? items[0] : items));
  };
  const draw = () => {
    el.replaceChildren();
    if (!rows.length) {
      el.append(h('div', { class: 'muted small' }, 'Run this task once for each item of a list.'));
      if (!disabled) el.append(h('button', { type: 'button', class: 'ghost sm kv-add', onclick: () => { rows.push({ name: 'item', expr: '<% $. %>' }); draw(); const i = el.querySelector('.loop-expr'); if (i) { i.focus(); i.setSelectionRange(5, 5); } } }, icon('repeat'), 'Loop over a list'));
      return;
    }
    rows.forEach((r, i) => {
      const name = h('input', { value: r.name, placeholder: 'item', disabled, class: 'loop-name' });
      const expr = h('input', { value: r.expr, placeholder: '<% $.list %>', disabled, class: 'loop-expr' });
      const status = h('div', { class: 'expr-status' });
      attachExpr(expr, { ...ctx, onState: s => {
        statusLine(status, s, d => applyFix(expr, d));
        if (!s.diags.length && s.preview && s.preview.ok) {
          const v = s.preview.value;
          status.replaceChildren(h('span', { class: 'arrow' }, '→'), Array.isArray(v) ? h('span', null, `${v.length} item${v.length === 1 ? '' : 's'}, first: `, h('code', null, previewText(v[0], 80))) : h('span', { class: 'field-error' }, 'not a list: ' + previewText(v, 60)));
        }
      } });
      name.addEventListener('change', () => { r.name = name.value.replace(/\W/g, ''); emit(); });
      expr.addEventListener('change', () => { r.expr = expr.value; emit(); });
      el.append(h('div', { class: 'loop-row' }, h('span', { class: 'muted' }, 'for each'), name, h('span', { class: 'muted' }, 'in'), expr,
        disabled ? h('span') : h('button', { type: 'button', class: 'ghost sm icon-only', title: 'Remove', onclick: () => { rows.splice(i, 1); emit(); draw(); } }, icon('x'))), status);
    });
    const names = rows.map(r => r.name).filter(Boolean);
    el.append(h('div', { class: 'muted small' }, 'Use ', names.map((n, i) => [i ? ', ' : '', h('code', null, `<% $.${n} %>`)]), ' in the task input. The task result is a list with one entry per item.',
      rows.length > 1 ? ' Several lists are walked together, item by item.' : ''));
    if (!disabled) el.append(h('button', { type: 'button', class: 'ghost sm kv-add', onclick: () => { rows.push({ name: 'item' + (rows.length + 1), expr: '' }); draw(); } }, icon('plus'), 'Walk another list in parallel'));
  };
  draw();
  return el;
}

// ------------------------------------------------------------- result picker

export async function pickFromResult({ ctx, taskName, onPick }) {
  const store = ctx.sample;
  if (!store.sample && !(await pickSample(store, ctx.wfName()))) return;
  const ran = store.sample.tasks.filter(t => t.name === taskName).pop();
  let result;
  try { result = ran ? JSON.parse(ran.result) : undefined; } catch { result = ran ? ran.result : undefined; }
  const name = h('input', { placeholder: 'variable name', spellcheck: 'false' });
  const expr = h('input', { placeholder: '<% task().result… %>', spellcheck: 'false', class: 'expr-input' });
  const pv = h('div', { class: 'expr-status' });
  const show = () => {
    try { pv.className = 'expr-status preview'; pv.replaceChildren(h('span', { class: 'arrow' }, '→'), h('code', null, previewText(store.evalValue(expr.value, taskName, ctx.scope()), 160))); } catch (e) { pv.className = 'expr-status warning'; pv.replaceChildren(e.message); }
  };
  attachExpr(expr, { ...ctx, onState: s => statusLine(pv, s) });
  const body = [];
  if (!ran) body.push(h('div', { class: 'error-box' }, `Task "${taskName}" did not run in execution ${shortId(store.sample.execution.id)}. Pick another execution with the "Preview data" button.`));
  else {
    body.push(h('div', { class: 'muted' }, 'Click a value to publish it. Under "[each item]", picking a field publishes that field for every item of the list.'));
    body.push(h('div', { class: 'tree-box' }, dataTree(result, {
      base: 'task().result', label: 'result', open: 2,
      onPick: (e, v, key) => {
        const k = String(key).replace(/^\[|\]$/g, '').replace(/\W+/g, '_').replace(/^_+|_+$/g, '');
        if (!name.value || name.dataset.auto) { name.value = k && !/^\d+$/.test(k) && k !== 'each_item' ? k : 'value'; name.dataset.auto = '1'; }
        expr.value = `<% ${e} %>`;
        show();
      },
    })));
  }
  body.push(h('div', { class: 'pick-row' }, name, h('span', { class: 'muted' }, '='), expr), pv);
  name.addEventListener('input', () => { delete name.dataset.auto; });
  modal({
    title: `Publish from ${taskName}`,
    wide: true,
    body,
    actions: [{ label: 'Cancel' }, { label: 'Publish', cls: 'primary', icon: 'plus', run: () => {
      const n = name.value.trim();
      if (!/^[A-Za-z_]\w*$/.test(n)) throw new Error('Choose a variable name (letters, digits, _)');
      if (!expr.value.trim()) throw new Error('Pick a value first');
      onPick(n, expr.value.trim());
    } }],
  });
}

// ------------------------------------------------------------- expression editor

export const RECIPES = [
  ['Lists', [
    ['Keep matching items', "$.items.where($.status = 'ACTIVE')"],
    ['One field of each item', '$.items.select($.id)'],
    ['Several fields of each item', '$.items.select(dict(id => $.id, name => $.name))'],
    ['First item (or null)', '$.items.first(null)'],
    ['Count items', 'len($.items)'],
    ['Count matching items', "$.items.where($.status = 'ERROR').len()"],
    ['Is there any match?', "$.items.any($.name = 'web')"],
    ['Do all items match?', "$.items.all($.status = 'ACTIVE')"],
    ['Sort by a field', '$.items.orderBy($.name)'],
    ['Unique values', '$.items.select($.zone).distinct()'],
    ['List to dict', '$.items.toDict($.name, $.id)'],
    ['Flatten nested lists', '$.items.selectMany($.ports)'],
    ['Numbers 1..n', 'range(1, $.count + 1)'],
    ['Sum of a field', '$.items.select($.size).sum()'],
  ]],
  ['Values', [
    ['Default when null', "coalesce($.value, 'default')"],
    ['Optional dict key', "$.data.get('key', 'default')"],
    ['Safe access when null', '$.server?.name'],
    ['If / else', "switch($.size > 10 => 'big', true => 'small')"],
    ['Merge two dicts', '$.defaults + $.overrides'],
  ]],
  ['Text', [
    ['Build a string', "'vm-' + str($.index)"],
    ['Join a list', "$.names.join(', ')"],
    ['Split a string', "$.csv.split(',')"],
    ['Regex match', "$.name =~ '^web-[0-9]+$'"],
    ['Replace text', "$.name.replace('-', '_')"],
    ['Lower / upper case', '$.name.toLower()'],
    ['Parse JSON text', 'json_parse($.body)'],
    ['To JSON text', 'json_dump($.data)'],
  ]],
  ['Mistral', [
    ['Result of this task', 'task().result'],
    ['Result of another task', "task('task_name').result"],
    ['Error of this task', 'task().state_info'],
    ['Environment value', 'env().key'],
    ['Execution id', 'execution().id'],
    ['Failed tasks', "tasks(execution().id, state => 'ERROR').name"],
    ['Current date', "now().format('%Y-%m-%d')"],
  ]],
];

function insertExpr(ta, text) {
  const v = ta.value;
  const p = ta.selectionStart ?? v.length;
  const before = v.slice(0, p);
  const inside = before.lastIndexOf('<%') > before.lastIndexOf('%>');
  let ins = text;
  if (!inside) {
    if (text.startsWith('.')) ins = text;
    else if (!v.trim()) { ta.value = `<% ${text} %>`; ta.setSelectionRange(3 + text.length, 3 + text.length); ta.dispatchEvent(new Event('input')); ta.focus(); return; }
    else ins = `<% ${text} %>`;
  }
  ta.setRangeText(ins, p, ta.selectionEnd ?? p, 'end');
  ta.dispatchEvent(new Event('input'));
  ta.focus();
}

export function openExprEditor({ value, ctx, mode = 'value', title, onApply, editable = true }) {
  loadDocs();
  const ta = h('textarea', { class: 'xe-input', rows: 4, disabled: !editable, placeholder: mode === 'condition' ? '<% $.status = \'ok\' %>' : '<% $.variable %>' });
  ta.value = value || '';
  const diagBox = h('div', { class: 'xe-diags' });
  const result = h('div', { class: 'xe-result' });
  let builder = null;

  const renderState = ({ diags, preview }) => {
    diagBox.replaceChildren(...diags.map(d => h('div', { class: 'expr-status ' + d.severity }, icon('alert'), h('span', null, d.message),
      d.fix !== undefined && editable ? h('button', { type: 'button', class: 'link-btn', onclick: () => applyFix(ta, d) }, `Use ${d.fix.trim()}`) : null)));
    result.replaceChildren();
    if (!ctx.sample.sample) {
      result.append(h('div', { class: 'xe-result-empty' }, icon('eye'), h('span', null, 'Pick an execution with "Preview data" above to see what this expression returns.')));
      return;
    }
    const c = ctx.sample.context(ctx.task, ctx.scope());
    const note = ctx.task && !c.ran ? h('div', { class: 'muted small' }, `"${ctx.task}" did not run in this execution: task() is not available.`) : null;
    if (!preview) {
      result.append(h('div', { class: 'xe-result-empty' }, h('span', null, hasExpression(ta.value) ? 'Fix the errors to see the result.' : 'Plain value (no expression).')), note);
      return;
    }
    if (preview.ok) {
      const v = preview.value;
      result.append(h('div', { class: 'xe-result-head' }, h('span', null, 'Result'), h('span', { class: 'badge' }, typeLabel(v)),
        mode === 'condition' ? h('span', { class: 'badge ' + (v ? 'SUCCESS' : 'ERROR') }, v ? 'transition taken' : 'not taken') : null),
        h('pre', { class: 'json', html: jsonHTML(v === undefined ? null : v) }), note);
    } else {
      result.append(h('div', { class: 'xe-result-head' }, h('span', null, 'Result')), h('div', { class: 'error-box' }, preview.error), note);
    }
  };
  const ax = attachExpr(ta, { ...ctx, onState: s => { renderState(s); if (builder && document.activeElement === ta) builder.set(ta.value); } });
  const unsub = ctx.sample.on(() => { side.refresh(); ax.validate(); });

  const top = h('div', { class: 'xe-top' }, h('span', { class: 'muted small' }, ctx.task ? `In task ${ctx.task}` : 'Workflow level'), h('div', { class: 'spacer' }),
    ctx.testRun ? h('button', { type: 'button', class: 'sample-btn', title: 'Run this action once with this value as input and see its result', onclick: () => ctx.testRun(ta.value) }, icon('play'), h('span', null, 'Test action')) : null,
    sampleButton(ctx.sample, ctx.wfName));
  const main = h('div', { class: 'xe-main' }, top);
  if (mode === 'condition') {
    const holder = h('div');
    builder = conditionBuilder({ value: ta.value, ctx, disabled: !editable, onChange: v => { ta.value = v; ax.validate(); } });
    holder.append(builder.el);
    main.append(h('div', { class: 'xe-section' }, h('div', { class: 'xe-label' }, 'Condition'), holder), h('div', { class: 'xe-label' }, 'Expression'));
  }
  main.append(ta, diagBox, result);
  const side = sidePanel(ctx, text => insertExpr(ta, text), editable);
  const m = modal({
    title: title ? `${title}` : 'Expression',
    wide: true,
    body: h('div', { class: 'xe' }, main, side.el),
    onClose: () => { unsub(); ax.destroy(); },
    actions: editable ? [{ label: 'Cancel' }, { label: 'Apply', cls: 'primary', icon: 'check', run: () => { onApply(ta.value); } }] : [{ label: 'Close' }],
  });
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 50);
  return m;
}

function sidePanel(ctx, insert, editable) {
  const el = h('div', { class: 'xe-side' });
  const body = h('div', { class: 'xe-side-body' });
  let tab = 'vars';
  const bar = h('div', { class: 'seg' });
  const tabsDef = [['vars', 'Variables'], ['fns', 'Functions'], ['recipes', 'Recipes']];
  for (const [k, l] of tabsDef) bar.append(h('button', { type: 'button', class: k === tab ? 'on' : '', dataset: { k }, onclick: () => { tab = k; bar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k)); draw(); } }, l));
  const pick = text => { if (editable) insert(text); };
  const draw = () => {
    body.replaceChildren();
    if (tab === 'vars') drawVars(body, ctx, pick);
    else if (tab === 'fns') drawFns(body, pick);
    else drawRecipes(body, pick);
  };
  el.append(bar, body);
  loadDocs().then(draw);
  draw();
  return { el, refresh: draw };
}

function drawVars(body, ctx, pick) {
  const scope = ctx.scope();
  const sample = ctx.sample.sample;
  const c = sample ? ctx.sample.context(ctx.task, scope) : null;
  body.append(h('div', { class: 'xe-group' }, 'Variables ($)'));
  if (!scope.vars.size) body.append(h('div', { class: 'muted small' }, 'No variable yet: add workflow input or publish from an earlier task.'));
  for (const [n, info] of scope.vars) {
    const val = c && n in c.data ? c.data[n] : undefined;
    const row = h('div', { class: 'xe-item', onclick: () => pick('$.' + n) }, h('code', null, '$.' + n), h('span', { class: 'muted small' }, info.detail));
    body.append(row);
    if (val !== undefined && (Array.isArray(val) || isObj(val))) {
      body.append(h('div', { class: 'xe-subtree' }, dataTree(val, { base: '$.' + n, label: n, open: 0, onPick: e => pick(e) })));
    } else if (val !== undefined) row.append(h('span', { class: 'xe-val' }, previewText(val, 30)));
  }
  if (scope.maybe.size) {
    body.append(h('div', { class: 'xe-group' }, 'Maybe not set yet'));
    for (const [n, t] of scope.maybe) body.append(h('div', { class: 'xe-item dim', onclick: () => pick('$.' + n) }, h('code', null, '$.' + n), h('span', { class: 'muted small' }, `published by ${t}`)));
  }
  body.append(h('div', { class: 'xe-group' }, 'Tasks'));
  if (scope.inTask) body.append(h('div', { class: 'xe-item', onclick: () => pick('task().result') }, h('code', null, 'task().result'), h('span', { class: 'muted small' }, 'result of this task')));
  for (const t of scope.tasks) {
    const ran = sample && sample.tasks.filter(x => x.name === t).pop();
    body.append(h('div', { class: 'xe-item', onclick: () => pick(`task('${t}').result`) }, h('code', null, `task('${t}').result`), ran ? stateBadge(ran.state) : null));
    if (ran) {
      let r; try { r = JSON.parse(ran.result); } catch { r = ran.result; }
      if (Array.isArray(r) || isObj(r)) body.append(h('div', { class: 'xe-subtree' }, dataTree(r, { base: t === ctx.task ? 'task().result' : `task('${t}').result`, label: 'result', open: 0, onPick: e => pick(e) })));
    }
  }
  body.append(h('div', { class: 'xe-group' }, 'Other'));
  [['env()', 'environment of the execution'], ['execution().id', 'execution id'], ['execution().input', 'workflow input'], ['task().state_info', 'error message of this task']]
    .forEach(([e, d]) => body.append(h('div', { class: 'xe-item', onclick: () => pick(e) }, h('code', null, e), h('span', { class: 'muted small' }, d))));
  if (!sample) body.append(h('div', { class: 'muted small', style: { marginTop: '8px' } }, 'Tip: with preview data, you can browse real values and task results here.'));
}

function drawFns(body, pick) {
  const search = h('input', { placeholder: 'Search functions… (e.g. filter, join, sort)', spellcheck: 'false' });
  const list = h('div');
  const docs = getDocs();
  const items = [];
  const seen = new Set();
  for (const d of [...functionsList(), ...methodsFor(null)]) {
    const key = d.sig;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(d);
  }
  for (const d of docs) if (!seen.has(d.sig) && d.mod === 'mistral') { seen.add(d.sig); items.unshift(d); }
  const ALIASES = { where: 'filter', select: 'map', orderBy: 'sort', len: 'length count size', join: 'concat implode', split: 'explode', coalesce: 'default', switch: 'if else case', toDict: 'map dict', selectMany: 'flatmap flatten', distinct: 'unique', first: 'head', get: 'default key' };
  const draw = () => {
    list.replaceChildren();
    const res = fuzzyFilter(items, search.value, d => [[d.name, 3], [ALIASES[d.name] || '', 2], [d.desc, 0.5]]).slice(0, 60);
    for (const { item: d, pos } of res) {
      const ins = d.method ? '.' + d.name + '(' + ')' : d.name + '(' + ')';
      list.append(h('div', { class: 'xe-fn', onclick: () => pick(ins) },
        h('div', { class: 'xe-fn-head' }, h('code', null, highlight(d.name, pos)), h('span', { class: 'muted small mono' }, d.sig), d.mod === 'mistral' ? h('span', { class: 'badge tag' }, 'mistral') : null),
        d.desc ? h('div', { class: 'small' }, d.desc) : null,
        d.ex && d.ex[0] ? h('div', { class: 'xe-ex' }, h('code', null, d.ex[0][0]), h('span', { class: 'muted' }, ' → '), h('code', null, d.ex[0][1])) : null));
    }
    if (!res.length) list.append(h('div', { class: 'muted small' }, 'No function matches.'));
  };
  search.addEventListener('input', debounce(draw, 120));
  body.append(h('div', { class: 'search' }, icon('search'), search), list);
  draw();
}

function drawRecipes(body, pick) {
  body.append(h('div', { class: 'muted small' }, 'Click a recipe to insert it, then replace the names with yours.'));
  for (const [group, list] of RECIPES) {
    body.append(h('div', { class: 'xe-group' }, group));
    for (const [label, expr] of list) body.append(h('div', { class: 'xe-item recipe', onclick: () => pick(expr) }, h('span', null, label), h('code', null, expr)));
  }
}
