// Mistral-aware helpers around the YAQL engine: scopes, lint, completion, preview.
import { parse, tokenize, evaluate, walk, YaqlError, FUNCTION_NAMES, functionStyle, pyRepr, typeName } from './yaql.js';
import { fuzzyMatch } from '../ui.js';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const CLAUSES = ['on-success', 'on-error', 'on-complete', 'on-skip'];
const ENGINE = ['fail', 'succeed', 'pause', 'noop'];

let docs = null;
let docsPromise = null;
export function loadDocs() {
  if (!docsPromise) docsPromise = fetch('js/yaql/functions.json').then(r => r.json()).then(d => { docs = d; return d; }).catch(() => (docs = []));
  return docsPromise;
}
export function getDocs() { return docs || []; }

export const TASK_FIELDS = [
  ['result', 'Result of the action or sub-workflow'],
  ['published', 'Variables published by the task'],
  ['state', 'SUCCESS, ERROR, RUNNING…'],
  ['state_info', 'Error message or state details'],
  ['id', 'Task execution id'],
  ['name', 'Task name'],
  ['type', 'ACTION or WORKFLOW'],
  ['workflow_execution_id', 'Parent execution id'],
  ['created_at', ''], ['updated_at', ''],
];
export const EXECUTION_FIELDS = [
  ['id', 'Execution id'], ['name', 'Workflow name'], ['input', 'Workflow input'], ['params', 'Execution params (env, …)'],
  ['created_at', ''], ['updated_at', ''], ['root_execution_id', ''], ['spec', 'Workflow definition'],
];
export const KEYWORDS = ['and', 'or', 'not', 'in', 'mod', 'true', 'false', 'null'];

// ------------------------------------------------------------- templates

// Splits a value into text and expression parts.
export function segments(str) {
  const out = [];
  const re = /<%([\s\S]*?)%>|\{\{([\s\S]*?)\}\}/g;
  let last = 0, m;
  while ((m = re.exec(str))) {
    if (m.index > last) out.push({ type: 'text', text: str.slice(last, m.index) });
    const yaql = m[1] !== undefined;
    out.push({ type: yaql ? 'yaql' : 'jinja', body: yaql ? m[1] : m[2], start: m.index, bodyStart: m.index + 2, end: m.index + m[0].length });
    last = m.index + m[0].length;
  }
  if (last < str.length) out.push({ type: 'text', text: str.slice(last) });
  return out;
}

export function hasExpression(v) { return typeof v === 'string' && /<%|\{\{/.test(v); }

// Evaluates a Mistral value: a single <% %> returns the raw value, mixed text is interpolated.
export function evaluateTemplate(str, data, opts) {
  const segs = segments(str);
  const exprs = segs.filter(s => s.type !== 'text');
  if (exprs.some(s => s.type === 'jinja')) throw new YaqlError('Jinja preview is not supported');
  if (exprs.length === 1 && segs.length === 1) return evaluate(exprs[0].body.trim(), data, opts);
  if (exprs.length === 1 && segs.every(s => s.type !== 'text' || !s.text.trim())) return evaluate(exprs[0].body.trim(), data, opts);
  return segs.map(s => {
    if (s.type === 'text') return s.text;
    const v = evaluate(s.body.trim(), data, opts);
    return typeof v === 'string' ? v : pyRepr(v, false, false);
  }).join('');
}

// Evaluates any YAML value (strings, lists, dicts) like Mistral does.
export function evaluateDeep(v, data, opts) {
  if (typeof v === 'string') return hasExpression(v) ? evaluateTemplate(v, data, opts) : v;
  if (Array.isArray(v)) return v.map(x => evaluateDeep(x, data, opts));
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, evaluateDeep(x, data, opts)]));
  return v;
}

// ------------------------------------------------------------- scope

export function publishKeys(task) {
  const keys = new Set();
  const add = p => {
    if (!isObj(p)) return;
    for (const [k, v] of Object.entries(p)) {
      if ((k === 'branch' || k === 'global' || k === 'atomic') && isObj(v)) Object.keys(v).forEach(x => keys.add(x));
      else keys.add(k);
    }
  };
  if (!isObj(task)) return [];
  add(task.publish);
  add(task['publish-on-error']);
  for (const c of CLAUSES) if (isObj(task[c])) add(task[c].publish);
  return [...keys];
}

function targetsOf(task, defaults) {
  const out = new Set();
  const addClause = c => {
    if (!c) return;
    const list = isObj(c) ? (c.next === undefined ? [] : (Array.isArray(c.next) ? c.next : [c.next])) : (Array.isArray(c) ? c : [c]);
    for (const e of list) {
      const raw = isObj(e) ? Object.keys(e)[0] : String(e);
      const name = String(raw).trim().split(/\s+/)[0];
      if (name && !ENGINE.includes(name)) out.add(name);
    }
  };
  for (const c of CLAUSES) { addClause(task && task[c]); addClause(defaults && defaults[c]); }
  return out;
}

export function loopVars(task) {
  const wi = task && task['with-items'];
  const list = Array.isArray(wi) ? wi : (wi ? [wi] : []);
  const out = [];
  for (const item of list) {
    const m = /^\s*(\w+)\s+in\s+([\s\S]+)$/.exec(String(item));
    if (m) out.push({ name: m[1], expr: m[2].trim() });
  }
  return out;
}

// where: 'input' | 'publish' | 'transition' | 'output' | 'loop' | 'policy'
export function buildScope(wf, taskName, where = 'input') {
  const tasks = isObj(wf && wf.tasks) ? wf.tasks : {};
  const vars = new Map();
  const add = (name, info) => { if (!vars.has(name)) vars.set(name, info); };
  for (const p of Array.isArray(wf && wf.input) ? wf.input : []) add(isObj(p) ? Object.keys(p)[0] : String(p), { source: 'input', detail: 'workflow input' });
  if (isObj(wf && wf.vars)) Object.keys(wf.vars).forEach(k => add(k, { source: 'vars', detail: 'workflow var' }));

  const preds = new Map();
  const defaults = wf && wf['task-defaults'];
  for (const [n, t] of Object.entries(tasks)) {
    for (const tgt of targetsOf(t, defaults)) { if (!preds.has(tgt)) preds.set(tgt, new Set()); preds.get(tgt).add(n); }
    if (t && t.requires) for (const r of [].concat(t.requires)) { if (!preds.has(n)) preds.set(n, new Set()); preds.get(n).add(r); }
  }
  const upstream = new Set();
  if (taskName && where !== 'output') {
    const stack = [...(preds.get(taskName) || [])];
    while (stack.length) {
      const n = stack.pop();
      if (upstream.has(n)) continue;
      upstream.add(n);
      stack.push(...(preds.get(n) || []));
    }
  }
  const ownPublish = where === 'transition' || where === 'output';
  for (const [n, t] of Object.entries(tasks)) {
    const known = where === 'output' || upstream.has(n) || (ownPublish && n === taskName);
    for (const k of publishKeys(t)) {
      if (known) add(k, { source: 'publish', task: n, detail: `published by ${n}` });
    }
  }
  const maybe = new Map();
  for (const [n, t] of Object.entries(tasks)) {
    for (const k of publishKeys(t)) if (!vars.has(k) && !maybe.has(k)) maybe.set(k, n);
  }
  const listVars = new Map();
  for (const p of Array.isArray(wf && wf.input) ? wf.input : []) if (isObj(p) && Array.isArray(Object.values(p)[0])) listVars.set(Object.keys(p)[0], 'a list input');
  for (const [n, t] of Object.entries(tasks)) {
    if (!isObj(t)) continue;
    const action = String(t.action || t.workflow || '').split(/\s/)[0];
    const pubs = [t.publish, ...CLAUSES.map(c => isObj(t[c]) && t[c].publish)].filter(isObj);
    for (const pub of pubs) {
      for (const [k, v] of Object.entries(pub)) {
        if (typeof v !== 'string') { if (Array.isArray(v)) listVars.set(k, 'a list'); continue; }
        const body = v.trim().replace(/^<%\s*/, '').replace(/\s*%>$/, '').trim();
        if (/^task\(\)\.result$/.test(body) && (t['with-items'] || /list/i.test(action))) listVars.set(k, t['with-items'] ? `the results of ${n}, one per item` : `the result of ${action}`);
        else if (/\.(where|select|selectMany|distinct|toList|flatten|orderBy|orderByDescending|take|skip|limit)\([^()]*(\([^()]*\)[^()]*)*\)$/.test(body) || /^range\(/.test(body)) listVars.set(k, 'a list');
      }
    }
  }
  const loop = taskName && where !== 'loop' ? loopVars(tasks[taskName]) : [];
  for (const l of loop) vars.set(l.name, { source: 'loop', detail: `current item of ${l.expr}` });
  return {
    vars, maybe, loop, where, listVars,
    task: taskName || null,
    tasks: Object.keys(tasks),
    specs: tasks,
    inTask: !!taskName && where !== 'output',
  };
}

// ------------------------------------------------------------- lint

function closest(name, list) {
  let best = null, bestScore = -1;
  for (const c of list) {
    const m = fuzzyMatch(name, c) || fuzzyMatch(c, name);
    const score = m ? m.score : -1;
    if (score > bestScore) { best = c; bestScore = score; }
  }
  return best;
}

// Returns [{severity, message, pos, end, fix?}] relative to the expression body.
export function lintExpression(body, scope) {
  const diags = [];
  const push = (severity, message, pos, end, fix, code) => diags.push({ severity, message, pos, end: end ?? pos + 1, fix, code });
  const scan = body.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`/g, m => ' '.repeat(m.length));
  const op = (re, msg, fix) => { let m; const r = new RegExp(re, 'g'); while ((m = r.exec(scan))) push('error', msg, m.index, m.index + m[0].length, fix); };
  op('==', 'YAQL uses a single "=" for equality', '=');
  op('&&', 'YAQL uses "and"', 'and');
  op('\\|\\|', 'YAQL uses "or"', 'or');
  op('!(?![=~])', 'YAQL uses "not" for negation', 'not ');
  if (diags.length) return diags;

  let ast;
  try { ast = parse(body); } catch (e) {
    const pos = e.pos ?? 0;
    push('error', e.message, Math.min(pos, body.length), e.end ?? pos + 1);
    return diags;
  }
  for (const t of tokenize(body, { tolerant: true })) {
    if (t.type === 'kw' && /^(True|False|None)$/.test(t.value)) {
      const fix = { True: 'true', False: 'false', None: 'null' }[t.value];
      push('warning', `"${t.value}" is read as the string '${t.value}': use ${fix}`, t.pos, t.end, fix);
    }
  }
  const usesContext = /->/.test(body);
  walk(ast, (node, lambda) => {
    if (node.t === 'bin' && (node.op === '.' || node.op === '?.') && node.l.t === 'var' && node.l.name === '$' && node.r.t === 'kw' && !lambda && scope) {
      const name = node.r.v;
      if (!scope.vars.has(name)) {
        if (scope.maybe.has(name)) push('info', `"${name}" is published by ${scope.maybe.get(name)}, which may not have run before this point`, node.r.pos, node.r.end);
        else {
          const s = closest(name, [...scope.vars.keys()]);
          push('warning', `Unknown variable "${name}"${s ? `. Did you mean "${s}"?` : ''}`, node.r.pos, node.r.end, s || undefined);
        }
      }
    }
    if (node.t === 'bin' && node.op === '.' && node.r.t === 'kw' && !lambda && scope && scope.listVars
      && node.l.t === 'bin' && node.l.op === '.' && node.l.l.t === 'var' && node.l.l.name === '$' && node.l.r.t === 'kw' && scope.listVars.has(node.l.r.v)) {
      const v = node.l.r.v, k = node.r.v;
      push('info', `$.${v} is ${scope.listVars.get(v)}: $.${v}.${k} is a list with the ${k} of every item`, node.pos, node.end, `$.${v}.first().${k}`, 'list-attr');
    }
    if (node.t === 'var' && node.name !== '$' && !/^\$\d+$/.test(node.name) && !lambda && !usesContext) {
      push('warning', `${node.name} is not defined. Workflow variables are read with $.${node.name.slice(1)}`, node.pos, node.end, '$.' + node.name.slice(1));
    }
    if (node.t === 'call') {
      const st = functionStyle(node.name);
      const isMethod = !!node.method;
      if (!st) {
        const s = closest(node.name, FUNCTION_NAMES);
        push('error', `Unknown function "${node.name}"${s ? `. Did you mean "${s}"?` : ''}`, node.pos, node.nameEnd, s || undefined);
      } else if (isMethod && !st.m) push('error', `"${node.name}" is not a method: write ${node.name}(value)`, node.pos, node.nameEnd);
      else if (!isMethod && !st.f) push('error', `"${node.name}" is a method: write value.${node.name}(…)`, node.pos, node.nameEnd);
      if (node.name === 'task' && scope) {
        const a = node.args[0];
        if (!a && !scope.inTask) push('warning', 'task() without a name only works inside a task', node.pos, node.end);
        if (a && (a.t === 'const' || a.t === 'kw') && typeof a.v === 'string' && !scope.tasks.includes(a.v)) {
          const s = closest(a.v, scope.tasks);
          push('error', `No task named "${a.v}"${s ? `. Did you mean "${s}"?` : ''}`, a.pos, a.end, s ? `'${s}'` : undefined);
        }
      }
    }
  });
  return diags;
}

export function lintValue(str, scope) {
  if (typeof str !== 'string') return [];
  const out = [];
  if (/<%/.test(str) && !/<%[\s\S]*?%>/.test(str)) out.push({ severity: 'error', message: 'Missing closing %>', pos: str.indexOf('<%'), end: str.length });
  for (const s of segments(str)) {
    if (s.type !== 'yaql') continue;
    if (!s.body.trim()) { out.push({ severity: 'error', message: 'Empty expression', pos: s.start, end: s.end }); continue; }
    for (const d of lintExpression(s.body, scope)) out.push({ ...d, pos: d.pos + s.bodyStart, end: d.end + s.bodyStart, seg: s });
  }
  return out;
}

// ------------------------------------------------------------- completion

const METHOD_TYPES = { iterable: 'list', sequence: 'list', string: 'string', dictionary: 'dict', mapping: 'dict', set: 'list', 'regex object': 'regex', 'datetime object': 'datetime' };
const POPULAR = {
  list: 'where select len first last count join distinct orderBy orderByDescending sum max min contains any all skip take groupBy toDict selectMany flatten indexOf reverse'.split(' '),
  string: 'len split replace toLower toUpper trim startsWith endsWith substring indexOf matches'.split(' '),
  dict: 'get keys values items containsKey set delete len'.split(' '),
};

function docFor(name, method) {
  const all = getDocs().filter(d => d.name === name);
  return all.find(d => d.method === method) || all[0] || { name, sig: name + '(…)', desc: '', args: [] };
}

export function methodsFor(type) {
  const typed = [], generic = [];
  for (const name of FUNCTION_NAMES) {
    const st = functionStyle(name);
    if (!st.m) continue;
    const ds = getDocs().filter(d => d.name === name && d.method);
    if (!ds.length) continue;
    const types = new Set(ds.map(d => METHOD_TYPES[(d.args[0] || [])[2]] || 'any'));
    if (type && types.has(type)) typed.push(ds.find(d => METHOD_TYPES[(d.args[0] || [])[2]] === type));
    else if (!type || types.has('any')) generic.push(ds[0]);
  }
  const pop = POPULAR[type] || [];
  const rank = d => { const i = pop.indexOf(d.name); return i < 0 ? 999 : i; };
  typed.sort((a, b) => rank(a) - rank(b));
  return [...typed, ...generic];
}

export function functionsList() {
  return FUNCTION_NAMES.filter(n => functionStyle(n).f).map(n => docFor(n, false)).filter(d => d.desc || ['task', 'env', 'execution'].includes(d.name));
}

const CHAIN = new Set(['var', 'kw', 'const', 'call', 'idx', 'wrap', 'list', 'map']);

// Text of the receiver chain ending just before body[end].
export function receiverText(body, end) {
  const toks = tokenize(body.slice(0, end), { tolerant: true });
  for (const t of toks) {
    const text = body.slice(t.pos, end).trim();
    if (!text) continue;
    try {
      const ast = parse(text);
      if (CHAIN.has(ast.t) || (ast.t === 'bin' && (ast.op === '.' || ast.op === '?.'))) return text;
    } catch {}
  }
  return '';
}

// Returns {from, to, items: [{label, insert, detail, kind, caret?}]} or null.
// sample: optional {evaluate(exprText)} to inspect receivers.
export function complete(text, cursor, scope, sample) {
  const before = text.slice(0, cursor);
  const open = before.lastIndexOf('<%');
  if (open < 0 || before.indexOf('%>', open) >= 0) return null;
  const bodyStart = open + 2;
  const body = before.slice(bodyStart);
  const toks = tokenize(body, { tolerant: true });
  const last = toks[toks.length - 1];
  const atEnd = last && last.end === body.length;
  const partial = atEnd && (last.type === 'kw' || (last.type === 'op' && /^[a-z]+$/.test(last.value)) || last.type === 'const') ? last : null;
  const prefix = partial ? body.slice(partial.pos) : '';
  const from = bodyStart + (partial ? partial.pos : body.length);
  const prevIdx = partial ? toks.length - 2 : toks.length - 1;
  const prev = toks[prevIdx];
  const filter = items => {
    if (!prefix) return items.slice(0, 80);
    const scored = [];
    for (const it of items) { const m = fuzzyMatch(prefix, it.label); if (m) scored.push([m.score + (it.label.startsWith(prefix) ? 100 : 0), it]); }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.map(s => s[1]).slice(0, 80);
  };

  // task('… / global('…
  if (last && last.type === 'str' && last.open && atEnd) {
    const fnTok = toks[toks.length - 3];
    if (fnTok && fnTok.type === 'func' && (fnTok.value === 'task' || fnTok.value === 'global')) {
      const q = last.value;
      const quote = body[last.pos];
      const list = fnTok.value === 'task' ? scope.tasks : [...scope.vars.keys()];
      const items = list.filter(n => !q || fuzzyMatch(q, n)).map(n => ({ label: n, insert: `${quote}${n}${quote})`, kind: 'task', detail: fnTok.value === 'task' ? 'task' : 'variable' }));
      return { from: bodyStart + last.pos, to: cursor, items };
    }
    return null;
  }

  if (prev && prev.type === 'op' && (prev.value === '.' || prev.value === '?.') && (!partial || partial.type === 'kw')) {
    const recvText = receiverText(body, prev.pos);
    const items = [];
    let recvType = null;
    if (recvText === '$') {
      for (const [n, info] of scope.vars) items.push({ label: n, insert: n, kind: 'var', detail: info.detail });
      for (const [n, t] of scope.maybe) items.push({ label: n, insert: n, kind: 'var-maybe', detail: `published by ${t} (may not be set)` });
    } else if (/^task\((['"]?\w*['"]?)?\)$/.test(recvText)) {
      TASK_FIELDS.forEach(([n, d]) => items.push({ label: n, insert: n, kind: 'field', detail: d }));
      recvType = 'dict';
    } else if (recvText === 'execution()') {
      EXECUTION_FIELDS.forEach(([n, d]) => items.push({ label: n, insert: n, kind: 'field', detail: d }));
      recvType = 'dict';
    }
    if (sample && recvText) {
      try {
        const v = sample.evaluate(recvText);
        recvType = typeName(v);
        if (recvType === 'integer' || recvType === 'number' || recvType === 'boolean' || recvType === 'null') recvType = recvType === 'null' ? null : 'scalar';
        const keysOf = o => Object.keys(o).filter(k => !items.some(i => i.label === k));
        if (isObj(v)) keysOf(v).forEach(k => items.push({ label: k, insert: /^[A-Za-z_]\w*$/.test(k) ? k : null, kind: 'key', detail: typeName(v[k]) + ' ' + preview(v[k]) }));
        if (Array.isArray(v) && isObj(v[0])) keysOf(v[0]).forEach(k => items.push({ label: k, insert: k, kind: 'key', detail: 'of each item' }));
      } catch {}
    }
    if (recvText !== '$') {
      for (const d of methodsFor(recvType === 'scalar' ? 'none' : recvType)) {
        const noArgs = /\(\)$/.test(d.sig);
        items.push({ label: d.name, insert: d.name + (noArgs ? '()' : '('), caret: noArgs ? 0 : 0, kind: 'method', detail: d.sig, doc: d.desc });
      }
    }
    return { from, to: cursor, items: filter(items.filter(i => i.insert)) };
  }

  if (last && last.type === 'dollar' && last.value === '$' && atEnd) {
    const items = [...scope.vars].map(([n, info]) => ({ label: '$.' + n, insert: '$.' + n, kind: 'var', detail: info.detail }));
    return { from: bodyStart + last.pos, to: cursor, items: items.slice(0, 80) };
  }

  const startOk = !prev || (prev.type === 'op') || (prev.type === 'punct' && '([{,'.includes(prev.value));
  if (startOk) {
    const items = [];
    if (!prefix) {
      for (const [n, info] of scope.vars) items.push({ label: '$.' + n, insert: '$.' + n, kind: 'var', detail: info.detail });
    }
    if (scope.inTask) items.push({ label: 'task().result', insert: 'task().result', kind: 'snippet', detail: 'result of this task' });
    for (const t of scope.tasks) items.push({ label: `task(${t})`, insert: `task('${t}')`, kind: 'task', detail: 'another task' });
    for (const d of functionsList()) items.push({ label: d.name, insert: d.name + (/\(\)$/.test(d.sig) ? '()' : '('), kind: 'function', detail: d.sig, doc: d.desc });
    for (const k of KEYWORDS) items.push({ label: k, insert: k, kind: 'keyword', detail: '' });
    if (!prefix) return { from, to: cursor, items: items.slice(0, 80) };
    return { from, to: cursor, items: filter(items) };
  }
  return null;
}

export function preview(v, max = 40) {
  let s;
  try { s = JSON.stringify(v); } catch { s = String(v); }
  if (s === undefined) s = 'null';
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

// ------------------------------------------------------------- sample data

const parseJ = v => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };

// Builds a preview context from a past execution: {execution, tasks}.
export function sampleContext(sample, taskName, scope) {
  const ex = sample.execution;
  const tasks = sample.tasks;
  const own = taskName ? tasks.filter(t => t.name === taskName).pop() : null;
  const where = scope ? scope.where : 'input';
  const all = where === 'output' || !own;
  const includeOwn = where === 'transition' || where === 'output';
  const data = { ...(parseJ(ex.input) || {}) };
  const when = t => String(t.updated_at || t.created_at || '');
  const sorted = [...tasks].sort((a, b) => when(a).localeCompare(when(b)));
  for (const t of sorted) {
    if (t === own) { if (includeOwn) Object.assign(data, parseJ(t.published) || {}); continue; }
    if (!all && when(t) > String(own.created_at)) continue;
    Object.assign(data, parseJ(t.published) || {});
  }
  const params = parseJ(ex.params) || {};
  const taskModel = t => t && ({
    id: t.id, name: t.name, state: t.state, state_info: t.state_info, result: parseJ(t.result), published: parseJ(t.published) || {},
    type: t.type, workflow_execution_id: t.workflow_execution_id, created_at: t.created_at, updated_at: t.updated_at,
  });
  const mistral = {
    task: ([name]) => {
      if (!name) { if (!own) throw new YaqlError(taskName ? `Task "${taskName}" did not run in this execution` : 'task() needs a task name here'); return taskModel(own); }
      const t = tasks.filter(x => x.name === name).pop();
      if (!t) return null;
      return taskModel(t);
    },
    tasks: (args, named) => {
      const state = named.state ?? args[2] ?? null;
      return tasks.filter(t => !state || t.state === state).map(taskModel);
    },
    execution: () => ({ id: ex.id, name: ex.workflow_name, input: parseJ(ex.input), params, created_at: ex.created_at, updated_at: ex.updated_at, root_execution_id: ex.root_execution_id, spec: {} }),
    env: () => params.env || {},
    global: ([name]) => { for (const t of tasks) { const p = parseJ(t.published_global); if (p && name in p) return p[name]; } return null; },
  };
  if (scope && scope.loop && scope.loop.length) {
    for (const l of scope.loop) {
      try {
        const items = l.expr.startsWith('<%') ? evaluateTemplate(l.expr, data, { mistral }) : JSON.parse(l.expr.replace(/'/g, '"'));
        if (Array.isArray(items) && items.length) data[l.name] = items[0];
      } catch {}
    }
  }
  return { data, mistral, ran: !!own };
}
