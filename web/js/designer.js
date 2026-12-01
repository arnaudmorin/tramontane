import { h, icon, btn, clear, toast, errMsg, field, debounce, fuzzyFilter, highlight } from './ui.js';
import { api, yamlSnippet } from './api.js';
import { GraphView, legend } from './graph.js';
import * as M from './wfmodel.js';
import { kvEditor, inputListEditor, section, parseSpec, parseActionRef, workflowVariables, parseDoc, docText } from './kveditor.js';
import { SampleStore, sampleButton, exprField, exprInline, statusLine, conditionBuilder, parseCondition, negateCondition, loopEditor, pickFromResult } from './exprfield.js';
import { buildScope, loadDocs } from './yaql/mistral.js';
import { InspectorPanel } from './inspector.js';
import { testRunAction } from './testrun.js';

const STORE = 'tramontane:pos:';
let actionCache = null;
let workflowCache = null;

export async function loadActions() {
  if (!actionCache) actionCache = api.list('actions', { fields: 'name,input,description', sort_keys: 'name' }, 5000).catch(() => []);
  return actionCache;
}

export async function loadWorkflowNames() {
  if (!workflowCache) workflowCache = api.list('workflows', { fields: 'name,namespace,input', sort_keys: 'name' }, 5000).catch(() => []);
  return workflowCache;
}

export function invalidateCaches() { actionCache = null; workflowCache = null; }

function loadPositions(key) {
  try { return JSON.parse(localStorage.getItem(STORE + key) || localStorage.getItem('mistral-ui:pos:' + key) || '{}'); } catch { return {}; }
}

function savePositions(key, pos) {
  try { localStorage.setItem(STORE + key, JSON.stringify(pos)); } catch {}
}

function scalar(v) {
  const s = String(v).trim();
  if (s === '') return undefined;
  if (/^-?\d+$/.test(s)) return Number(s);
  if (s === 'true') return true;
  if (s === 'false') return false;
  return s;
}

function inputSkeleton(spec) {
  const out = {};
  if (!spec) return out;
  for (const part of String(spec).split(',')) {
    const p = part.trim();
    if (p && !p.includes('=') && !p.startsWith('*')) out[p] = '';
  }
  return out;
}

// Name fields turn spaces into "_" while typing: Mistral cannot use names with spaces.
function noSpaces(input) {
  input.addEventListener('input', () => {
    const v = input.value.replace(/[\s=]/g, '_');
    if (v === input.value) return;
    const p = input.selectionStart;
    input.value = v;
    input.setSelectionRange(p, p);
  });
  return input;
}

// Action docstring: summary always visible, the rest folded.
function refDoc(doc) {
  if (!doc.summary) return [];
  const more = [...doc.details.map(d => h('p', null, ...docText(d))), doc.returns ? h('p', null, h('b', null, 'Returns: '), ...docText(doc.returns)) : null].filter(Boolean);
  return [h('div', null, ...docText(doc.summary)), more.length ? h('details', { class: 'ref-more' }, h('summary', null, 'More'), ...more) : null];
}

export class Designer {
  constructor({ doc, wfName, editable = false, storageKey = '', lockName = false, onChange, states, readOnlyReason }) {
    this.doc = doc;
    this.editable = editable;
    this.storageKey = storageKey;
    this.lockName = lockName;
    this.onChange = onChange || (() => {});
    this.states = states;
    this.readOnlyReason = readOnlyReason;
    this.undoStack = [];
    this.redoStack = [];
    this.sample = new SampleStore();
    loadDocs();
    const wfs = M.listWorkflows(doc);
    this.wfName = wfName && wfs.some(w => w.name === wfName) ? wfName : (wfs[0] && wfs[0].name);
    this.graph = new GraphView({
      editable,
      onSelect: sel => this.renderInspector(sel),
      onConnect: (s, t, kind) => this.mutate(() => M.connect(this.wf, s, t, kind)),
      onDelete: sel => this.deleteSelection(sel),
      onMove: pos => savePositions(this.posKey(), pos),
      onDrop: (data, p) => this.addTaskFrom(data, p),
    });
    this.palette = h('div', { class: 'palette' });
    this.panel = new InspectorPanel();
    this.canvas = h('div', { class: 'canvas' });
    this.el = h('div', { class: 'designer' }, this.palette, this.canvas, this.panel.el);
    this.buildCanvas();
    this.buildPalette();
    this.refresh(true);
    this.renderInspector(null);
    this.sample.on(() => this.renderInspector(this.graph.selected));
    this.keyHandler = e => this.onKey(e);
    document.addEventListener('keydown', this.keyHandler);
  }

  destroy() { document.removeEventListener('keydown', this.keyHandler); }

  get wfPath() {
    const w = M.listWorkflows(this.doc).find(x => x.name === this.wfName);
    return w ? w.path : null;
  }

  get wf() { const p = this.wfPath; return p ? M.getAt(this.doc, p) : null; }

  posKey() { return `${this.storageKey}:${this.wfName}`; }

  execWfName() {
    const p = this.wfPath;
    return p && p.length > 1 && this.doc.name ? `${this.doc.name}.${this.wfName}` : this.wfName;
  }

  exprCtx(task, where) {
    return { scope: () => buildScope(this.wf, task, where), sample: this.sample, task: task || null, wfName: () => this.execWfName() };
  }

  get isReverse() { return M.wfType(this.wf) === 'reverse'; }

  setEditable(v) {
    this.editable = v;
    this.graph.setEditable(v);
    this.palette.style.display = v ? '' : 'none';
    this.renderInspector(this.graph.selected);
  }

  setDoc(doc, { keepHistory = false } = {}) {
    this.doc = doc;
    if (!keepHistory) { this.undoStack = []; this.redoStack = []; }
    const wfs = M.listWorkflows(doc);
    if (!wfs.some(w => w.name === this.wfName)) this.wfName = wfs[0] && wfs[0].name;
    this.buildCanvasHeader();
    this.refresh();
    this.renderInspector(this.graph.selected);
  }

  setStates(states) {
    this.states = states;
    this.refresh();
  }

  selectWorkflow(name) {
    this.wfName = name;
    this.graph.selected = null;
    this.refresh(true);
    this.renderInspector(null);
  }

  buildCanvas() {
    this.canvasHead = h('div');
    this.legendEl = legend([['var(--success)', 'on-success'], ['var(--error)', 'on-error'], ['var(--info)', 'on-complete']]);
    this.hint = h('div', { class: 'graph-hint' });
    this.canvas.append(this.graph.el);
    this.graph.el.append(this.canvasHead, this.legendEl, this.hint);
    this.buildCanvasHeader();
  }

  buildCanvasHeader() {
    const wfs = M.listWorkflows(this.doc);
    const extra = [];
    if (wfs.length > 1) {
      extra.push(h('select', { style: { width: 'auto', boxShadow: 'var(--shadow)' }, onchange: e => this.selectWorkflow(e.target.value) },
        wfs.map(w => h('option', { value: w.name, selected: w.name === this.wfName }, w.name))));
    }
    this.undoBtn = btn('', () => this.undo(), { icon: 'undo', iconOnly: true, title: 'Undo (Ctrl+Z)' });
    this.redoBtn = btn('', () => this.redo(), { icon: 'redo', iconOnly: true, title: 'Redo (Ctrl+Shift+Z)' });
    const ur = h('div', { class: 'btn-group editable-only' }, this.undoBtn, this.redoBtn);
    extra.push(ur, btn('Workflow', () => this.openSettings(), { icon: 'sliders', title: 'Workflow settings: input, output, vars' }), sampleButton(this.sample, () => this.execWfName()));
    const tb = this.graph.toolbar(extra);
    this.canvasHead.replaceChildren(tb);
    this.updateUndoButtons();
  }

  updateUndoButtons() {
    if (!this.undoBtn) return;
    this.undoBtn.disabled = !this.undoStack.length;
    this.redoBtn.disabled = !this.redoStack.length;
    this.undoBtn.parentElement.style.display = this.editable ? '' : 'none';
  }

  refresh(fit = false) {
    const wf = this.wf;
    const g = wf ? M.buildGraph(wf, { states: this.states || {} }) : { nodes: [], edges: [] };
    if (this.pendingDrop) {
      const n = g.nodes.find(x => x.id === this.pendingDrop.id);
      if (n) n.drop = this.pendingDrop.p;
      this.pendingDrop = null;
    }
    this.graph.opts.ports = this.isReverse ? ['requires'] : ['success', 'error', 'complete'];
    const positions = fit ? loadPositions(this.posKey()) : {};
    if (fit) this.graph.nodes.clear();
    this.graph.setData(g, { positions });
    if (fit) requestAnimationFrame(() => this.graph.fit());
    this.legendEl.style.display = this.isReverse ? 'none' : '';
    this.hint.textContent = this.editable
      ? (this.isReverse ? 'Drag a node port onto another task to add a requirement · Del removes selection' : 'Drag a colored port onto a task to connect · Del removes selection · Ctrl+Z undo')
      : (this.readOnlyReason || 'Click a task for details · drag to move · scroll to zoom');
    this.updateUndoButtons();
    savePositions(this.posKey(), this.graph.positions());
  }

  mutate(fn, { rerenderInspector = true } = {}) {
    const before = JSON.stringify(this.doc);
    try { fn(); } catch (e) { toast(errMsg(e), 'error'); return; }
    if (JSON.stringify(this.doc) === before) return;
    this.undoStack.push(before);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.refresh();
    if (rerenderInspector) this.renderInspector(this.graph.selected);
    this.onChange(this.doc);
  }

  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(this.undoStack.pop());
    this.afterHistory();
  }

  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(this.redoStack.pop());
    this.afterHistory();
  }

  afterHistory() {
    if (!this.wf) this.wfName = (M.listWorkflows(this.doc)[0] || {}).name;
    this.buildCanvasHeader();
    this.refresh();
    this.renderInspector(this.graph.selected);
    this.onChange(this.doc);
  }

  onKey(e) {
    if (!this.el.isConnected) return;
    const inField = e.target.closest && e.target.closest('input, textarea, select');
    if (inField) return;
    if (!this.editable) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.shiftKey ? this.redo() : this.undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      this.redo();
    }
  }

  deleteSelection(sel) {
    if (!sel || !this.editable) return;
    if (sel.type === 'node') {
      if (!this.wf.tasks || !this.wf.tasks[sel.id]) {
        const edge = this.graph.edges.find(e => e.data.target === sel.id);
        if (edge) this.mutate(() => M.deleteEdge(this.wf, edge.data.id));
        return;
      }
      this.graph.selected = null;
      this.mutate(() => M.deleteTask(this.wf, sel.id));
    } else {
      this.graph.selected = null;
      this.mutate(() => M.deleteEdge(this.wf, sel.id));
    }
  }

  addTaskFrom(data, p) {
    if (!this.wf) return;
    const name = M.uniqueTaskName(this.wf, data.name || data.kind || 'task');
    let task;
    if (data.kind === 'workflow') task = { workflow: data.ref || 'my_subworkflow' };
    else if (data.kind === 'noop') task = { action: 'std.noop' };
    else if (data.kind === 'join') task = { action: 'std.noop', join: 'all' };
    else {
      task = { action: data.ref || 'std.echo output="hello"' };
      const inp = inputSkeleton(data.input);
      if (Object.keys(inp).length) task.input = inp;
    }
    if (!p) {
      const r = this.graph.el.getBoundingClientRect();
      const c = this.graph.toWorld(r.left + r.width / 2, r.top + r.height / 2);
      p = { x: Math.round(c.x - 105), y: Math.round(c.y - 27) };
    }
    this.pendingDrop = { id: name, p };
    this.graph.selected = { type: 'node', id: name };
    this.mutate(() => M.addTask(this.wf, name, task));
  }

  async buildPalette() {
    const pal = this.palette;
    pal.style.display = this.editable ? '' : 'none';
    const item = (label, color, data, title) => {
      const el = h('div', { class: 'item', draggable: 'true', title: title || 'Drag onto the canvas, or click to add' },
        h('span', { class: 'sw', style: { background: color } }), label);
      el.addEventListener('dragstart', e => e.dataTransfer.setData('application/x-mistral-task', JSON.stringify(data)));
      el.addEventListener('click', () => this.addTaskFrom(data));
      return el;
    };
    pal.append(h('div', { class: 'group' }, h('h3', null, 'Add task'),
      item('Action task', 'var(--accent-2)', { kind: 'action', name: 'task' }),
      item('Sub-workflow task', 'var(--purple)', { kind: 'workflow', name: 'subworkflow' }),
      item('No-op task', 'var(--fg-3)', { kind: 'noop', name: 'noop' }),
      item('Join task', 'var(--fg-3)', { kind: 'join', name: 'join' }, 'A no-op task that waits for all its inbound transitions')));

    const list = h('div', { class: 'list' });
    let mode = 'actions';
    let filter = '';
    const modeBtns = h('div', { class: 'btn-group' });
    const draw = async () => {
      clear(list).append(h('div', { class: 'muted small' }, 'Loading…'));
      const all = mode === 'actions' ? await loadActions() : await loadWorkflowNames();
      clear(list);
      const matched = fuzzyFilter(all, filter, a => [[a.name, 1], [a.description || '', 0.3]]).slice(0, 300);
      for (const { item: a, pos } of matched) {
        list.append(item(highlight(a.name, pos), mode === 'actions' ? 'var(--accent-2)' : 'var(--purple)',
          mode === 'actions'
            ? { kind: 'action', ref: a.name, input: a.input, name: a.name.split('.').pop() }
            : { kind: 'workflow', ref: a.name, name: a.name.split('.').pop() },
          [a.name, parseDoc(a.description).summary].filter(Boolean).join('\n')));
      }
      if (!matched.length) list.append(h('div', { class: 'muted small' }, 'No match'));
    };
    for (const [m, label] of [['actions', 'Actions'], ['workflows', 'Workflows']]) {
      modeBtns.append(h('button', { class: 'sm' + (m === mode ? ' on' : ''), onclick: e => {
        mode = m;
        modeBtns.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget));
        draw();
      } }, label));
    }
    pal.append(h('div', { class: 'group', style: { borderBottom: 0 } }, modeBtns,
      h('div', { class: 'search' }, icon('search'), h('input', { placeholder: 'Search…', oninput: debounce(e => { filter = e.target.value; draw(); }, 150) }))), list);
    draw();
  }

  renderInspector(sel) {
    const wf = this.wf;
    let view;
    if (!wf) view = { kind: 'none', key: 'none', title: 'Workflow', body: [h('div', { class: 'ins-body muted' }, 'No workflow in this definition')] };
    else if (sel && sel.type === 'node' && wf.tasks && wf.tasks[sel.id]) view = this.taskInspector(sel.id);
    else if (sel && sel.type === 'edge') view = this.edgeInspector(sel.id);
    else if (sel && sel.type === 'node') view = this.extraNodeInspector(sel.id);
    else view = this.workflowInspector();
    this.panel.show(view);
  }

  openSettings() {
    this.graph.select(null, false);
    this.renderInspector(null);
  }

  fs(...children) {
    return h('fieldset', { disabled: !this.editable, class: 'ins-body' }, children);
  }

  yamlField(label, obj, key, { hint, rows = 4, onSet } = {}) {
    const ta = h('textarea', { rows, placeholder: this.editable ? 'YAML' : '' });
    const err = h('div', { class: 'field-error' });
    const lab = h('label', { class: 'field' }, h('span', null, label, hint ? h('span', { class: 'hint' }, ' — ' + hint) : null), ta, err);
    yamlSnippet(obj[key]).then(v => { ta.value = v; });
    ta.addEventListener('change', async () => {
      const text = ta.value;
      let val;
      if (text.trim() === '') val = undefined;
      else {
        try { val = await api.toJSON(text); } catch (e) { err.textContent = errMsg(e); lab.classList.add('error'); return; }
      }
      err.textContent = ''; lab.classList.remove('error');
      this.mutate(() => {
        if (onSet) onSet(val);
        else if (val === undefined || val === null) delete obj[key];
        else obj[key] = val;
      }, { rerenderInspector: false });
    });
    return lab;
  }

  textField(label, obj, key, { hint, placeholder, list, parse = v => (v.trim() === '' ? undefined : v), mono, rerender = false } = {}) {
    const input = h('input', { value: obj[key] == null ? '' : String(obj[key]), placeholder: placeholder || '', list: list || null, style: mono ? { fontFamily: 'var(--mono)', fontSize: '12.5px' } : null });
    input.addEventListener('change', () => {
      const v = parse(input.value);
      this.mutate(() => { if (v === undefined) delete obj[key]; else obj[key] = v; }, { rerenderInspector: rerender });
    });
    return field(label, input, hint);
  }

  workflowInspector() {
    const wf = this.wf;
    const name = this.wfName;
    const nameInput = noSpaces(h('input', { value: name, disabled: this.lockName, spellcheck: 'false' }));
    nameInput.addEventListener('change', () => {
      const nn = M.cleanName(nameInput.value);
      if (!nn || nn === name) return;
      const path = this.wfPath;
      const parent = path.length > 1 ? M.getAt(this.doc, path.slice(0, -1)) : this.doc;
      if (parent[nn]) { toast(`"${nn}" already exists`, 'error'); nameInput.value = name; return; }
      this.mutate(() => { M.renameKey(parent, name, nn); this.wfName = nn; });
      this.buildCanvasHeader();
    });
    const tasks = Object.keys(wf.tasks || {}).length;
    const type = h('select', { onchange: e => this.mutate(() => { wf.type = e.target.value; }) },
      ['direct', 'reverse'].map(t => h('option', { value: t, selected: M.wfType(wf) === t }, t)));
    const tags = h('input', { value: (wf.tags || []).join(', '), placeholder: 'tag1, tag2' });
    tags.addEventListener('change', () => this.mutate(() => {
      const t = tags.value.split(',').map(x => x.trim()).filter(Boolean);
      if (t.length) wf.tags = t; else delete wf.tags;
    }, { rerenderInspector: false }));
    const count = v => (Array.isArray(v) ? v.length : (M.isObj(v) ? Object.keys(v).length : 0)) || null;
    const adv = ['vars', 'output-on-error', 'task-defaults'].filter(k => wf[k] !== undefined).length || null;
    return {
      kind: 'workflow',
      key: 'wf:' + name,
      title: name,
      sub: `${M.wfType(wf)} workflow · ${tasks} task${tasks === 1 ? '' : 's'}`,
      tabs: [
        { key: 'general', label: 'General', render: () => this.fs(
          this.badNamesWarning(),
          field('Name', nameInput, this.lockName ? 'rename by creating a new workflow' : 'no spaces'),
          this.textField('Description', wf, 'description'),
          h('div', { class: 'field-grid' }, field('Type', type), field('Tags', tags)),
          !this.editable ? null : h('div', { class: 'tip' }, icon('alert'), h('span', null, 'Drag tasks from the left palette, connect them with the colored ports, then click a task to configure it.'))) },
        { key: 'input', label: 'Input', badge: count(wf.input), render: () => this.fs(this.workflowInputSection(wf)) },
        { key: 'output', label: 'Output', badge: count(wf.output), render: () => this.fs(this.workflowOutputSection(wf)) },
        { key: 'advanced', label: 'Advanced', badge: adv, render: () => this.fs(
          this.yamlField('Vars', wf, 'vars', { rows: 4, hint: 'variables available as $.name' }),
          this.yamlField('Output on error', wf, 'output-on-error', { rows: 3 }),
          this.yamlField('Task defaults', wf, 'task-defaults', { rows: 5, hint: 'retry, timeout, on-error… for every task' })) },
      ],
    };
  }

  extraNodeInspector(id) {
    const edge = this.graph.edges.find(e => e.data.target === id);
    const node = this.graph.nodes.get(id);
    const missing = node && node.data.missing;
    const body = [];
    if (missing) {
      body.push(h('div', { class: 'error-box' }, `Task "${id}" is referenced but not defined.`));
      if (this.editable) body.push(btn('Create this task', () => this.mutate(() => M.addTask(this.wf, id, { action: 'std.noop' })), { icon: 'plus', cls: 'primary' }));
    } else {
      body.push(h('div', { class: 'muted' }, 'Engine commands (fail, succeed, pause, noop) end or pause the workflow when reached.'));
    }
    if (edge) body.push(btn('Edit transition', () => this.graph.select({ type: 'edge', id: edge.data.id }), { icon: 'link' }));
    return { kind: 'extra', key: 'x:' + id, title: node ? node.data.label : id, sub: missing ? 'Undefined task' : 'Engine command', body: [h('div', { class: 'ins-body' }, body)] };
  }

  edgeInspector(id) {
    const wf = this.wf;
    const info = M.edgeInfo(wf, id);
    if (!info) return this.workflowInspector();
    const del = this.editable ? btn('', () => this.deleteSelection({ type: 'edge', id }), { icon: 'trash', iconOnly: true, cls: 'danger sm ghost', title: 'Delete transition' }) : null;
    if (info.clause === 'requires') {
      return { kind: 'edge', key: 'e:' + id, title: 'Requirement', sub: `${info.target} → ${info.source}`, actions: [del],
        body: [h('div', { class: 'ins-body' }, h('div', { class: 'muted' }, `"${info.source}" requires "${info.target}" to complete first.`))] };
    }
    const VERB = { 'on-success': 'succeeds', 'on-error': 'fails', 'on-complete': 'finishes', 'on-skip': 'is skipped' };
    const clauseSel = h('select', { class: 'tr-clause', disabled: !this.editable }, M.CLAUSES.map(c => h('option', { value: c, selected: c === info.clause, title: c }, VERB[c] || c)));
    clauseSel.addEventListener('change', () => {
      let newId;
      this.mutate(() => { newId = M.updateEdge(wf, id, { clause: clauseSel.value }); });
      this.graph.select({ type: 'edge', id: newId });
    });
    const target = h('input', { value: info.raw, class: 'mono tr-target', list: this.taskDatalistId(), disabled: !this.editable, title: 'Next task, or fail / succeed / pause' });
    target.addEventListener('change', () => this.mutate(() => M.updateEdge(wf, id, { raw: target.value.trim() }), { rerenderInspector: false }));
    let cur = info.condition || '';
    const otherwise = h('div', { class: 'tr-else' });
    const norm = c => String(c || '').replace(/\s+/g, ' ').trim();
    const drawElse = () => {
      otherwise.replaceChildren();
      const neg = negateCondition(cur);
      if (!neg) return;
      const entries = M.clauseEntries(wf.tasks[info.source][info.clause]);
      const found = entries.findIndex((e, j) => j !== info.index && norm(e.condition) === norm(neg));
      if (found >= 0) {
        otherwise.append(icon('branch'), h('span', null, 'Otherwise, go to '),
          h('a', { href: '#', class: 'mono', onclick: e => { e.preventDefault(); this.graph.select({ type: 'edge', id: `${info.source}|${info.clause}|${found}` }); } }, M.parseTarget(entries[found].raw).name));
        return;
      }
      if (!this.editable) return;
      const names = Object.keys(wf.tasks || {}).filter(n => n !== info.source && n !== M.parseTarget(info.raw).name);
      const sel = h('select', { class: 'tr-else-sel' }, h('option', { value: '' }, 'Otherwise, go to…'),
        names.length ? h('optgroup', { label: 'Tasks' }, names.map(n => h('option', { value: n }, n))) : null,
        h('optgroup', { label: 'Or' }, [['fail', 'fail the workflow'], ['succeed', 'end the workflow successfully'], ['pause', 'pause the workflow']].map(([v, l]) => h('option', { value: v }, l))));
      sel.addEventListener('change', () => {
        if (!sel.value) return;
        const at = info.index + 1;
        this.mutate(() => {
          const task = wf.tasks[info.source];
          const list = M.clauseEntries(task[info.clause]);
          list.splice(at, 0, { raw: sel.value, condition: neg });
          M.setClauseEntries(task, info.clause, list);
        });
        toast(`Added: when the condition is false, go to ${sel.value}`, 'success', 3000);
        this.graph.select({ type: 'edge', id: `${info.source}|${info.clause}|${at}` });
      });
      otherwise.append(icon('branch'), sel);
    };
    const cond = this.conditionField('Only if', cur, v => { cur = v; this.mutate(() => M.updateEdge(wf, id, { condition: v.trim() }), { rerenderInspector: false }); drawElse(); },
      this.exprCtx(info.source, 'transition'), 'leave empty to always go', true, { suggest: true });
    drawElse();
    return {
      kind: 'edge',
      key: 'e:' + id,
      title: 'Transition',
      sub: `${info.source} → ${M.parseTarget(info.raw).name}`,
      actions: [btn('', () => this.graph.select({ type: 'node', id: info.source }), { icon: 'link', iconOnly: true, cls: 'ghost sm', title: `Open ${info.source}` }), del],
      body: [this.fs(
        h('div', { class: 'tr-sentence' }, h('span', null, 'When'), h('b', { class: 'mono' }, info.source), clauseSel, h('span', null, 'go to'), target),
        cond,
        otherwise,
        h('div', { class: 'muted small' }, `Every transition of ${info.source} whose condition is true is taken, not only the first one.`),
        this.datalist())],
    };
  }

  badNamesWarning() {
    const bad = Object.keys(this.wf.tasks || {}).filter(n => M.BAD_NAME_CHARS.test(n));
    if (!bad.length) return null;
    return h('div', { class: 'tr-warn' }, icon('alert'), h('span', null,
      h('b', null, `${bad.length === 1 ? 'A task name has' : `${bad.length} task names have`} spaces. `),
      `Transitions cannot reach ${bad.map(n => `"${n}"`).join(', ')}. `,
      this.editable ? h('button', { type: 'button', class: 'link-btn', onclick: () => { for (const n of bad) this.renameTaskTo(n, M.cleanName(n)); this.graph.select(null); } }, 'Replace spaces with _') : null));
  }

  // Renames a task and the transitions to it. Returns false when the name is refused.
  renameTaskTo(name, value) {
    const wf = this.wf;
    const nn = M.cleanName(value);
    if (!nn || nn === name) return false;
    if (wf.tasks[nn] || M.ENGINE_COMMANDS.includes(nn)) { toast(`"${nn}" is not available`, 'error'); return false; }
    const pos = loadPositions(this.posKey());
    if (pos[name]) { pos[nn] = pos[name]; delete pos[name]; savePositions(this.posKey(), pos); }
    const p = this.graph.nodes.get(name);
    if (p) this.graph.nodes.set(nn, p);
    this.graph.selected = { type: 'node', id: nn };
    this.mutate(() => M.renameTask(wf, name, nn));
    return true;
  }

  taskDatalistId() { return 'dl-tasks-' + this.graph.uid; }

  datalist() {
    return h('datalist', { id: this.taskDatalistId() }, [...Object.keys(this.wf.tasks || {}), ...M.ENGINE_COMMANDS].map(n => h('option', { value: n })));
  }

  taskInspector(name) {
    const wf = this.wf;
    const task = wf.tasks[name];
    const kind = M.taskKind(task);
    const actionsList = 'dl-actions-' + this.graph.uid;
    const wfList = 'dl-wfs-' + this.graph.uid;

    const nameInput = noSpaces(h('input', { value: name, spellcheck: 'false' }));
    nameInput.addEventListener('change', () => { if (!this.renameTaskTo(name, nameInput.value)) nameInput.value = name; });
    const badName = M.BAD_NAME_CHARS.test(name)
      ? h('div', { class: 'tr-warn' }, icon('alert'), h('span', null, h('b', null, 'Spaces break this task. '), `Transitions read "${name}" as task "${name.split(/[\s=]/)[0]}" with input. `,
        this.editable ? h('button', { type: 'button', class: 'link-btn', onclick: () => this.renameTaskTo(name, M.cleanName(name)) }, `Rename to ${M.cleanName(name)}`) : null))
      : null;

    const typeSel = h('select', null, [['action', 'Action'], ['workflow', 'Sub-workflow'], ['noop', 'No-op']].map(([v, l]) => h('option', { value: v, selected: v === kind }, l)));
    typeSel.addEventListener('change', () => this.mutate(() => {
      const v = typeSel.value;
      const tmp = { ...task };
      for (const k of Object.keys(task)) delete task[k];
      if (v === 'workflow') task.workflow = tmp.workflow || 'my_subworkflow';
      else if (v === 'action') task.action = tmp.action && !/^std\.noop/.test(tmp.action) ? tmp.action : 'std.echo output="hello"';
      else task.action = 'std.noop';
      for (const [k, val] of Object.entries(tmp)) if (k !== 'action' && k !== 'workflow') task[k] = val;
    }));

    const del = this.editable ? btn('', () => this.deleteSelection({ type: 'node', id: name }), { icon: 'trash', iconOnly: true, cls: 'danger sm ghost', title: 'Delete task' }) : null;
    const parseNum = v => scalar(v);

    const general = () => {
      const desc = h('div', { class: 'muted small ref-desc' });
      const out = [badName, h('div', { class: 'field-grid' }, field('Name', nameInput, 'no spaces'), field('Type', typeSel))];
      if (kind === 'action') out.push(this.textField('Action', task, 'action', { list: actionsList, mono: true, rerender: true }), desc);
      if (kind === 'workflow') out.push(this.textField('Workflow', task, 'workflow', { list: wfList, mono: true, rerender: true }), desc);
      out.push(this.textField('Description', task, 'description'));
      if (kind !== 'noop') out.push(this.taskInputSection(name, task, kind, desc));
      const lists = [h('datalist', { id: actionsList }), h('datalist', { id: wfList })];
      loadActions().then(list => { const d = document.getElementById(actionsList); if (d) d.append(...list.map(a => h('option', { value: a.name }))); });
      loadWorkflowNames().then(list => { const d = document.getElementById(wfList); if (d) d.append(...list.map(a => h('option', { value: a.name }))); });
      return this.fs(...out, ...lists);
    };

    const flow = () => this.fs(
      this.isReverse ? this.requiresField(task) : this.transitionsEditor(name, task),
      h('div', { class: 'ins-sep' }),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Loop', h('span', { class: 'hint' }, ' — with-items')),
        loopEditor({ task, ctx: this.exprCtx(name, 'loop'), disabled: !this.editable, onChange: v => this.mutate(() => { if (v === undefined) delete task['with-items']; else task['with-items'] = v; }) })),
      h('div', { class: 'field-grid' },
        this.textField('Concurrency', task, 'concurrency', { parse: parseNum, placeholder: 'unlimited', hint: 'parallel items' }),
        this.isReverse ? null : this.textField('Join', task, 'join', { hint: 'all, one or a number', parse: parseNum, placeholder: 'none' })),
      this.datalist());

    const publish = () => this.fs(
      this.publishSection(name, task),
      this.yamlField('Publish on error', task, 'publish-on-error', { rows: 2 }));

    const policies = () => this.fs(
      this.retryFields(task, name),
      h('div', { class: 'ins-sep' }),
      h('div', { class: 'field-grid' },
        this.textField('Timeout (s)', task, 'timeout', { parse: parseNum }),
        this.textField('Pause before', task, 'pause-before', { parse: parseNum, placeholder: 'false' })),
      h('div', { class: 'field-grid' },
        this.textField('Wait before (s)', task, 'wait-before', { parse: parseNum }),
        this.textField('Wait after (s)', task, 'wait-after', { parse: parseNum })),
      this.conditionField('Fail on', task['fail-on'] == null ? '' : String(task['fail-on']), v => this.mutate(() => { if (v.trim()) task['fail-on'] = v.trim(); else delete task['fail-on']; }, { rerenderInspector: false }),
        this.exprCtx(name, 'transition'), 'fail the task when true', false),
      h('div', { class: 'field-grid' },
        this.textField('Keep result', task, 'keep-result', { parse: parseNum, placeholder: 'true' }),
        this.textField('Safe rerun', task, 'safe-rerun', { parse: parseNum, placeholder: 'false' })),
      this.textField('Target', task, 'target', { hint: 'executor to run the action on' }));

    const nTrans = this.isReverse ? M.requiresList(task).length : M.CLAUSES.reduce((n, c) => n + M.clauseEntries(task[c]).length, 0);
    const flowBadge = [nTrans || null, task['with-items'] ? '∀' : null].filter(Boolean).join(' ') || null;
    const nPub = M.isObj(task.publish) ? Object.keys(task.publish).length : (task.publish ? 1 : 0);
    const nPol = ['retry', 'timeout', 'pause-before', 'wait-before', 'wait-after', 'fail-on', 'keep-result', 'safe-rerun', 'target'].filter(k => task[k] !== undefined).length;
    return {
      kind: 'task',
      key: 't:' + name,
      title: name,
      sub: kind === 'workflow' ? `Sub-workflow · ${task.workflow}` : kind === 'action' ? `Action · ${String(task.action).split(/\s/)[0]}` : 'No-op task',
      actions: [del],
      tabs: [
        { key: 'general', label: 'Task', render: general },
        { key: 'flow', label: 'Flow', icon: 'branch', badge: flowBadge, badgeCls: 'accent', render: flow },
        { key: 'publish', label: 'Publish', badge: nPub || null, render: publish },
        { key: 'policies', label: 'Policies', badge: nPol || null, render: policies },
        { key: 'yaml', label: 'YAML', render: () => this.rawTaskEditor(name, task) },
      ],
    };
  }

  varChips(exceptTask) {
    return workflowVariables(this.wf, exceptTask).map(v => [`$.${v}`, `<% $.${v} %>`]);
  }

  taskInputSection(name, task, kind, descEl) {
    const ref = kind === 'workflow' ? task.workflow : task.action;
    const { name: refName, inline } = parseActionRef(ref);
    const hasInline = inline && Object.keys(inline).length > 0;
    const structured = task.input === undefined || M.isObj(task.input);
    const value = () => ({ ...(inline || {}), ...(M.isObj(task.input) ? task.input : {}) });
    const holder = h('div');
    const set = v => this.mutate(() => {
      if (hasInline) task[kind] = refName;
      if (v === undefined || v === null) delete task.input; else task.input = v;
    }, { rerenderInspector: hasInline });
    const build = meta => {
      const testRun = kind === 'action' && refName ? (override = {}) => testRunAction({
        action: refName, input: { ...value(), ...override }, params: meta.params, taskName: name, task, sample: this.sample,
        scope: buildScope(this.wf, name, 'input'), publishScope: buildScope(this.wf, name, 'publish'),
      }) : null;
      holder.replaceChildren(section({
        title: 'Input',
        hint: meta.params.length ? `${meta.params.filter(p => p.required).length} required` : null,
        disabled: !this.editable,
        startRaw: !structured,
        value: () => task.input,
        onRaw: v => this.mutate(() => { if (v === undefined) delete task.input; else task.input = v; }),
        extra: testRun ? [h('button', { type: 'button', class: 'ghost sm tr-btn', title: 'Run this action once with test input and see its result', onclick: () => testRun() }, icon('play'), 'Test')] : [],
        render: () => kvEditor({
          value: value(),
          params: meta.params,
          allowExtra: meta.extra || !meta.known,
          keyPlaceholder: 'parameter',
          disabled: !this.editable,
          chips: this.varChips(),
          emptyText: meta.known ? 'This action takes no parameters' : 'Add the parameters to pass',
          expr: { ...this.exprCtx(name, 'input'), testRun, onLoop: this.editable ? (key, value) => this.loopOver(name, task, kind, key, value) : null },
          onChange: set,
        }),
      }));
    };
    build({ params: [], extra: true, known: false });
    const lookup = kind === 'workflow' ? loadWorkflowNames() : loadActions();
    lookup.then(list => {
      const found = list.find(a => a.name === refName);
      if (!found) return;
      const spec = parseSpec(found.input);
      const doc = parseDoc(found.description);
      for (const p of spec.params) p.description = doc.params[p.name];
      if (descEl) descEl.replaceChildren(...refDoc(doc));
      build({ ...spec, known: true });
    });
    return holder;
  }

  // Turns a list-valued parameter into a with-items loop over it.
  loopOver(name, task, kind, key, value) {
    const inner = value.trim().replace(/^<%\s*/, '').replace(/\s*%>$/, '').trim();
    this.mutate(() => {
      const { name: refName, inline } = parseActionRef(task[kind]);
      const input = { ...(inline || {}), ...(M.isObj(task.input) ? task.input : {}) };
      if (inline && Object.keys(inline).length) task[kind] = refName;
      const items = task['with-items'] === undefined ? [] : [].concat(task['with-items']);
      items.push(`${key} in <% ${inner} %>`);
      task['with-items'] = items.length === 1 ? items[0] : items;
      input[key] = `<% $.${key} %>`;
      task.input = input;
    });
    toast(`${name} now runs once per item of ${inner}. Its result becomes a list, one entry per item.`, 'success', 6000);
  }

  publishSection(name, task) {
    const chips = [['result', '<% task().result %>', 'The whole result of this task'], ['state_info', '<% task().state_info %>'], ...this.varChips(name)];
    return section({
      title: 'Publish',
      hint: 'variables for the next tasks',
      disabled: !this.editable,
      startRaw: task.publish !== undefined && !M.isObj(task.publish),
      extra: this.editable ? [btn('From result', () => pickFromResult({
        ctx: this.exprCtx(name, 'publish'),
        taskName: name,
        onPick: (k, e) => this.mutate(() => { task.publish = { ...(M.isObj(task.publish) ? task.publish : {}), [k]: e }; }),
      }), { icon: 'eye', cls: 'ghost sm', title: 'Pick a value from the result of a past execution' })] : [],
      value: () => task.publish,
      onRaw: v => this.mutate(() => { if (v === undefined) delete task.publish; else task.publish = v; }),
      render: () => kvEditor({
        value: task.publish,
        keyPlaceholder: 'variable',
        valuePlaceholder: '<% task().result %>',
        disabled: !this.editable,
        chips,
        emptyText: 'Nothing published yet. Add a variable to expose part of the result, e.g. id → <% task().result.id %>',
        expr: this.exprCtx(name, 'publish'),
        onChange: v => this.mutate(() => { if (v === undefined) delete task.publish; else task.publish = v; }, { rerenderInspector: false }),
      }),
    });
  }

  workflowInputSection(wf) {
    return section({
      title: 'Input',
      hint: 'leave the default empty to make it required',
      disabled: !this.editable,
      startRaw: wf.input !== undefined && !Array.isArray(wf.input),
      value: () => wf.input,
      onRaw: v => this.mutate(() => { if (v === undefined) delete wf.input; else wf.input = v; }),
      render: () => inputListEditor({
        value: wf.input,
        disabled: !this.editable,
        onChange: v => this.mutate(() => { if (v === undefined) delete wf.input; else wf.input = v; }, { rerenderInspector: false }),
      }),
    });
  }

  workflowOutputSection(wf) {
    return section({
      title: 'Output',
      hint: 'what the workflow returns',
      disabled: !this.editable,
      startRaw: wf.output !== undefined && !M.isObj(wf.output),
      value: () => wf.output,
      onRaw: v => this.mutate(() => { if (v === undefined) delete wf.output; else wf.output = v; }),
      render: () => kvEditor({
        value: wf.output,
        keyPlaceholder: 'key',
        valuePlaceholder: '<% $.variable %>',
        disabled: !this.editable,
        chips: this.varChips(),
        emptyText: 'No output defined',
        expr: this.exprCtx(null, 'output'),
        onChange: v => this.mutate(() => { if (v === undefined) delete wf.output; else wf.output = v; }, { rerenderInspector: false }),
      }),
    });
  }

  requiresField(task) {
    const input = h('input', { value: M.requiresList(task).join(', '), placeholder: 'task_a, task_b' });
    input.addEventListener('change', () => this.mutate(() => {
      const l = input.value.split(',').map(s => s.trim()).filter(Boolean);
      if (l.length) task.requires = l; else delete task.requires;
    }));
    return field('Requires', input);
  }

  retryFields(task, name) {
    const r = M.isObj(task.retry) ? task.retry : {};
    const set = (k, v) => this.mutate(() => {
      const cur = M.isObj(task.retry) ? task.retry : {};
      if (v === undefined) delete cur[k]; else cur[k] = v;
      if (Object.keys(cur).length) task.retry = cur; else delete task.retry;
    }, { rerenderInspector: false });
    const inp = (k, ph) => {
      const i = h('input', { value: r[k] == null ? '' : String(r[k]), placeholder: ph || '' });
      i.addEventListener('change', () => set(k, scalar(i.value)));
      return i;
    };
    const ctx = this.exprCtx(name, 'transition');
    const cond = (label, k, hint) => this.conditionField(label, r[k] == null ? '' : String(r[k]), v => set(k, v.trim() || undefined), ctx, hint, false);
    return h('div', null,
      h('div', { class: 'field-grid' }, field('Retry count', inp('count')), field('Retry delay (s)', inp('delay'))),
      cond('Break on', 'break-on', 'stop retrying when true'),
      cond('Continue on', 'continue-on', 'keep retrying while true'));
  }

  transitionsEditor(name, task) {
    const wrap = h('div', { class: 'trans' });
    const targets = [...Object.keys(this.wf.tasks || {}), ...M.ENGINE_COMMANDS];
    let count = 0;
    for (const clause of M.CLAUSES) {
      M.clauseEntries(task[clause]).forEach((e, i) => {
        count++;
        const id = `${name}|${clause}|${i}`;
        const tgt = h('input', { value: e.raw, list: this.taskDatalistId(), style: { fontFamily: 'var(--mono)' } });
        tgt.addEventListener('change', () => this.mutate(() => M.updateEdge(this.wf, id, { raw: tgt.value.trim() })));
        const cond = h('input', { value: e.condition || '', placeholder: 'always' });
        cond.addEventListener('change', () => this.mutate(() => M.updateEdge(this.wf, id, { condition: cond.value.trim() }), { rerenderInspector: false }));
        const status = h('div', { class: 'expr-status' });
        const { fx } = exprInline(cond, { ctx: this.exprCtx(name, 'transition'), mode: 'condition', title: `Condition ${name} → ${M.parseTarget(e.raw).name}`, onState: s => statusLine(status, s) });
        wrap.append(h('div', { class: 'trans-row' },
          h('span', { class: 'kind ' + M.CLAUSE_KIND[clause], title: clause }),
          h('div', { style: { flex: '1 1 40%', minWidth: 0 } }, tgt),
          h('div', { class: 'kv-valwrap', style: { flex: '1 1 60%', minWidth: 0 } }, cond, fx),
          this.editable ? btn('', () => this.mutate(() => M.deleteEdge(this.wf, id)), { icon: 'x', iconOnly: true, cls: 'ghost sm', title: 'Remove' }) : null), status);
      });
    }
    if (!count) wrap.append(h('div', { class: 'muted small' }, 'No outgoing transitions.'));
    if (this.editable) {
      const clauseSel = h('select', { style: { width: '120px' } }, M.CLAUSES.map(c => h('option', { value: c }, c)));
      const tgtSel = h('select', null, h('option', { value: '' }, 'next task…'), targets.filter(t => t !== name).map(t => h('option', { value: t }, t)));
      wrap.append(h('div', { class: 'trans-row' }, clauseSel, tgtSel,
        btn('', () => {
          if (!tgtSel.value) return;
          this.mutate(() => {
            const entries = M.clauseEntries(task[clauseSel.value]);
            entries.push({ raw: tgtSel.value, condition: '' });
            M.setClauseEntries(task, clauseSel.value, entries);
          });
        }, { icon: 'plus', iconOnly: true, cls: 'sm', title: 'Add transition' })));
    }
    return h('div', { class: 'field' }, h('label', { class: 'field' }, 'Transitions'), wrap);
  }

  // Condition with a builder / expression switch.
  conditionField(label, value, onChange, ctx, hint, preferBuilder = true, { suggest = false } = {}) {
    let cur = value;
    const parsed = parseCondition(cur);
    let useBuilder = preferBuilder && !!parsed && (cur === '' || parsed.rows.length > 0);
    const holder = h('div');
    const seg = h('div', { class: 'seg mini' });
    const set = v => { cur = v; onChange(v); };
    const draw = () => {
      holder.replaceChildren();
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.k === 'b') === useBuilder));
      if (useBuilder) holder.append(conditionBuilder({ value: cur, ctx, disabled: !this.editable, onChange: set, suggest }).el);
      else holder.append(exprField({ label: '', value: cur, ctx, mode: 'condition', placeholder: '<% $.status = \'ok\' %>', disabled: !this.editable, onChange: v => { set(v); } }));
    };
    for (const [k, l] of [['b', 'Builder'], ['e', 'Expression']]) {
      seg.append(h('button', { type: 'button', dataset: { k }, onclick: () => {
        if (k === 'b' && !parseCondition(cur)) { toast('This condition is too complex for the builder', 'error'); return; }
        useBuilder = k === 'b'; draw();
      } }, l));
    }
    draw();
    return h('div', { class: 'field cond-field' }, h('div', { class: 'expr-label' }, h('span', null, label, hint ? h('span', { class: 'hint' }, ' — ' + hint) : null), h('div', { class: 'spacer' }), seg), holder);
  }

  rawTaskEditor(name, task) {
    const ta = h('textarea', { rows: 18, class: 'yaml-ta', disabled: !this.editable });
    const err = h('div', { class: 'field-error' });
    yamlSnippet(task).then(v => { ta.value = v; });
    ta.addEventListener('change', async () => {
      let v;
      try { v = await api.toJSON(ta.value); } catch (e) { err.textContent = errMsg(e); return; }
      if (!M.isObj(v)) { err.textContent = 'A task must be a mapping'; return; }
      err.textContent = '';
      this.mutate(() => { this.wf.tasks[name] = v; });
    });
    return h('div', { class: 'ins-body' }, ta, err,
      this.editable ? h('div', { class: 'muted small' }, 'Changes apply when the field loses focus.') : null);
  }
}
