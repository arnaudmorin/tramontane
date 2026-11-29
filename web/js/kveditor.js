import { h, icon } from './ui.js';
import { api, yamlSnippet } from './api.js';
import { isObj } from './wfmodel.js';
import { exprInline, statusLine } from './exprfield.js';

function splitTop(s, sep) {
  const out = [];
  let depth = 0, quote = null, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      cur += c;
      if (c === '\\') { cur += s[++i] || ''; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (s.startsWith('<%', i) || s.startsWith('{{', i)) { depth++; cur += s.slice(i, i + 2); i++; continue; }
    if (s.startsWith('%>', i) || s.startsWith('}}', i)) { depth--; cur += s.slice(i, i + 2); i++; continue; }
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (depth <= 0 && sep.test(c)) { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function unquote(v) {
  const t = v.trim();
  if (/^(['"]).*\1$/s.test(t)) return t.slice(1, -1);
  return t;
}

// "a, b=1, c=\"x\", **kwargs" -> params
export function parseSpec(spec) {
  const params = [];
  let extra = false;
  for (const part of splitTop(String(spec || ''), /,/)) {
    if (part.startsWith('*')) { extra = true; continue; }
    const i = part.indexOf('=');
    if (i < 0) params.push({ name: part, required: true });
    else params.push({ name: part.slice(0, i).trim(), required: false, default: unquote(part.slice(i + 1)) });
  }
  return { params, extra };
}

// "std.echo output=\"hi\" x=1" -> { name, inline }
export function parseActionRef(ref) {
  const tokens = splitTop(String(ref || ''), /\s/);
  const name = tokens.shift() || '';
  const inline = {};
  let ok = true;
  for (const t of tokens) {
    const i = t.indexOf('=');
    if (i <= 0) { ok = false; break; }
    inline[t.slice(0, i)] = toValue(unquote(t.slice(i + 1)), /^['"]/.test(t.slice(i + 1)));
  }
  return { name, inline: ok ? inline : null };
}

function toValue(s, quoted = false) {
  if (quoted) return s;
  if (/^-?\d+$/.test(s)) return Number(s);
  if (/^-?\d+\.\d+$/.test(s)) return Number(s);
  if (s === 'true' || s === 'True') return true;
  if (s === 'false' || s === 'False') return false;
  if (s === 'null' || s === 'None') return null;
  return s;
}

export function displayValue(v) {
  if (v === undefined) return '';
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}

async function parseValue(text) {
  const t = text.trim();
  if (t === '') return undefined;
  if (/^[[{]/.test(t) && !/^\{\{/.test(t)) {
    try { return JSON.parse(t); } catch {}
    try { return await api.toJSON(t); } catch {}
  }
  return toValue(t);
}

export function insertAtCursor(input, text) {
  const s = input.selectionStart ?? input.value.length;
  const e = input.selectionEnd ?? input.value.length;
  input.setRangeText(text, s, e, 'end');
  input.focus();
  input.dispatchEvent(new Event('input'));
}

// Variables usable in expressions within a workflow.
export function workflowVariables(wf, exceptTask) {
  const vars = new Set();
  const add = o => { if (isObj(o)) Object.keys(o).forEach(k => vars.add(k)); };
  for (const p of Array.isArray(wf.input) ? wf.input : []) vars.add(isObj(p) ? Object.keys(p)[0] : String(p));
  add(wf.vars);
  for (const [name, t] of Object.entries(wf.tasks || {})) {
    if (!isObj(t) || name === exceptTask) continue;
    add(t.publish);
    add(t['publish-on-error']);
    for (const c of ['on-success', 'on-error', 'on-complete']) if (isObj(t[c])) add(t[c].publish);
  }
  return [...vars];
}

export function chipBar(label, chips, getTarget) {
  if (!chips.length) return null;
  return h('div', { class: 'var-chips' }, h('span', { class: 'muted' }, label),
    chips.map(([text, insert, title]) => h('button', {
      type: 'button', class: 'chip-var', title: title || `Insert ${insert}`,
      onmousedown: e => e.preventDefault(),
      onclick: () => { const t = getTarget(); if (t) insertAtCursor(t, insert); },
    }, text)));
}

// Key/value rows. params: [{name, required, default, description}] shown first.
export function kvEditor({ value, params = [], allowExtra = true, keyPlaceholder = 'name', valuePlaceholder = 'value or <% expression %>', onChange, disabled = false, chips = [], emptyText, expr }) {
  const obj = isObj(value) ? { ...value } : {};
  const known = new Set(params.map(p => p.name));
  const rows = h('div', { class: 'kv-rows' });
  let lastFocus = null;
  const err = h('div', { class: 'field-error' });
  const statusBox = h('div', { class: 'kv-status' });
  const states = new Map();
  let focusedKey = null;
  const singular = k => !/(s|list|items|set)$/i.test(k);
  const drawStatus = () => {
    statusBox.replaceChildren();
    for (const [inp, st] of states) {
      if (!inp.isConnected) continue;
      const k = st.key();
      const whole = /^\s*<%[\s\S]*%>\s*$/.test(inp.value) && inp.value.split('<%').length === 2;
      const sampleList = st.preview && st.preview.ok && Array.isArray(st.preview.value);
      const listy = whole && !!k && (st.diags.some(d => d.code === 'list-attr') || (sampleList && singular(k)));
      const show = st.diags.length || (k === focusedKey && st.preview) || listy;
      if (!show) continue;
      const line = h('div', { class: 'expr-status' });
      statusLine(line, st, d => { inp.value = inp.value.slice(0, d.pos) + d.fix + inp.value.slice(d.end); inp.dispatchEvent(new Event('input')); inp.dispatchEvent(new Event('change')); });
      if (listy && !st.diags.length) {
        line.className = 'expr-status warning';
        line.replaceChildren(icon('alert'), h('span', null, `gets a list of ${st.preview.value.length} values`));
      }
      if (listy && expr.onLoop) {
        line.append(h('button', { type: 'button', class: 'link-btn', onclick: () => expr.onLoop(k, inp.value) }, 'Run the task once per item'));
      }
      line.prepend(h('b', { class: 'mono' }, k || '?'));
      statusBox.append(line);
    }
  };
  const enhance = (inp, key) => {
    if (!expr) return inp;
    const { fx } = exprInline(inp, { ctx: expr, title: () => key(), onState: s => { states.set(inp, { ...s, key }); drawStatus(); } });
    inp.addEventListener('focus', () => { focusedKey = key(); drawStatus(); });
    inp.addEventListener('blur', () => setTimeout(() => { if (focusedKey === key()) { focusedKey = null; drawStatus(); } }, 150));
    return h('div', { class: 'kv-valwrap' }, inp, fx);
  };

  const commit = () => {
    const out = {};
    for (const p of params) if (obj[p.name] !== undefined) out[p.name] = obj[p.name];
    for (const [k, v] of Object.entries(obj)) if (!known.has(k) && k) out[k] = v;
    onChange(Object.keys(out).length ? out : undefined);
  };

  const valueInput = (key, initial, placeholder) => {
    const inp = h('input', { class: 'kv-val', value: displayValue(initial), placeholder: placeholder || valuePlaceholder, disabled, spellcheck: 'false' });
    inp.addEventListener('focus', () => { lastFocus = inp; });
    inp.addEventListener('change', async () => {
      const v = await parseValue(inp.value);
      if (v === undefined) delete obj[key()]; else obj[key()] = v;
      commit();
    });
    return inp;
  };

  for (const p of params) {
    const val = valueInput(() => p.name, obj[p.name], p.required ? 'required' : (p.default !== undefined && p.default !== '' && p.default !== 'null' ? `default: ${p.default}` : 'optional'));
    rows.append(h('div', { class: 'kv-row' + (p.required && obj[p.name] === undefined ? ' missing' : '') },
      h('div', { class: 'kv-key fixed', title: p.description || p.name }, p.name, p.required ? h('span', { class: 'req', title: 'required' }, '*') : null),
      enhance(val, () => p.name), h('span')));
  }

  const addRow = (k, v, focus) => {
    let key = k;
    const keyIn = h('input', { class: 'kv-key', value: k, placeholder: keyPlaceholder, disabled, spellcheck: 'false' });
    keyIn.addEventListener('change', () => {
      const nk = keyIn.value.trim();
      if (nk === key) return;
      const cur = obj[key];
      delete obj[key];
      key = nk;
      if (nk && cur !== undefined) obj[nk] = cur;
      commit();
    });
    const val = valueInput(() => key, v);
    const row = h('div', { class: 'kv-row' }, keyIn, enhance(val, () => key),
      disabled ? h('span') : h('button', { type: 'button', class: 'ghost sm icon-only kv-del', title: 'Remove', onclick: () => { delete obj[key]; row.remove(); commit(); } }, icon('x')));
    rows.append(row);
    if (focus) keyIn.focus();
  };
  for (const [k, v] of Object.entries(obj)) if (!known.has(k)) addRow(k, v);

  const el = h('div', { class: 'kv-ed' }, rows);
  if (!params.length && !Object.keys(obj).length && emptyText) rows.append(h('div', { class: 'muted small kv-empty' }, emptyText));
  if (allowExtra && !disabled) {
    el.append(h('button', { type: 'button', class: 'ghost sm kv-add', onclick: () => { el.querySelector('.kv-empty')?.remove(); addRow('', undefined, true); } }, icon('plus'), params.length ? 'Add other parameter' : 'Add'));
  }
  el.append(statusBox);
  if (!disabled) el.append(chipBar('Insert', chips, () => lastFocus || el.querySelector('.kv-val')));
  el.append(err);
  return el;
}

// Workflow input list: [name, {name: default}]
export function inputListEditor({ value, onChange, disabled = false }) {
  const items = (Array.isArray(value) ? value : []).map(p => (isObj(p) ? { name: Object.keys(p)[0], def: Object.values(p)[0], hasDef: true } : { name: String(p), hasDef: false }));
  const rows = h('div', { class: 'kv-rows' });
  const commit = () => {
    const out = items.filter(i => i.name).map(i => (i.hasDef ? { [i.name]: i.def } : i.name));
    onChange(out.length ? out : undefined);
  };
  const addRow = (item, focus) => {
    const name = h('input', { class: 'kv-key', value: item.name, placeholder: 'parameter', disabled, spellcheck: 'false' });
    const def = h('input', { class: 'kv-val', value: item.hasDef ? displayValue(item.def) : '', placeholder: 'required (no default)', disabled, spellcheck: 'false' });
    name.addEventListener('change', () => { item.name = name.value.trim(); commit(); });
    def.addEventListener('change', async () => {
      const v = await parseValue(def.value);
      item.hasDef = v !== undefined;
      item.def = v === undefined ? undefined : v;
      if (def.value.trim() === '""' || def.value.trim() === "''") { item.hasDef = true; item.def = ''; }
      commit();
    });
    const row = h('div', { class: 'kv-row' }, name, def,
      disabled ? h('span') : h('button', { type: 'button', class: 'ghost sm icon-only kv-del', title: 'Remove', onclick: () => { items.splice(items.indexOf(item), 1); row.remove(); commit(); } }, icon('x')));
    rows.append(row);
    if (focus) name.focus();
  };
  items.forEach(i => addRow(i));
  const el = h('div', { class: 'kv-ed' }, rows);
  if (!items.length) rows.append(h('div', { class: 'muted small kv-empty' }, 'No input parameters'));
  if (!disabled) el.append(h('button', { type: 'button', class: 'ghost sm kv-add', onclick: () => { el.querySelector('.kv-empty')?.remove(); const it = { name: '', hasDef: false }; items.push(it); addRow(it, true); } }, icon('plus'), 'Add parameter'));
  return el;
}

// Section with a "YAML" toggle falling back to a raw editor for nested values.
export function section({ title, hint, render, value, onRaw, disabled, startRaw = false, extra = [] }) {
  let raw = startRaw;
  const body = h('div');
  const toggle = h('button', { type: 'button', class: 'ghost sm', title: 'Edit as YAML' }, icon('code'));
  const draw = async () => {
    body.replaceChildren();
    toggle.classList.toggle('on', raw);
    if (!raw) { body.append(render()); return; }
    const ta = h('textarea', { rows: 5, disabled, spellcheck: 'false' });
    const err = h('div', { class: 'field-error' });
    ta.value = await yamlSnippet(value());
    ta.addEventListener('change', async () => {
      let v;
      try { v = ta.value.trim() ? await api.toJSON(ta.value) : undefined; } catch (e) { err.textContent = e.message; return; }
      err.textContent = '';
      onRaw(v);
    });
    body.append(ta, err);
  };
  toggle.addEventListener('click', () => { raw = !raw; draw(); });
  draw();
  return h('div', { class: 'ins-section' },
    h('div', { class: 'ins-section-head' }, h('span', null, title), hint ? h('span', { class: 'hint' }, hint) : null, h('div', { class: 'spacer' }), ...extra, toggle),
    body);
}

