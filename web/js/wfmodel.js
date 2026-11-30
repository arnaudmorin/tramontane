export const CLAUSES = ['on-success', 'on-error', 'on-complete', 'on-skip'];
export const CLAUSE_KIND = { 'on-success': 'success', 'on-error': 'error', 'on-complete': 'complete', 'on-skip': 'skip' };
export const KIND_CLAUSE = { success: 'on-success', error: 'on-error', complete: 'on-complete', skip: 'on-skip' };
export const ENGINE_COMMANDS = ['fail', 'succeed', 'pause', 'noop'];
const RESERVED = new Set(['version', 'name', 'description', 'tags', 'workflows', 'actions']);

export const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function listWorkflows(doc) {
  if (!isObj(doc)) return [];
  if (isObj(doc.workflows)) return Object.keys(doc.workflows).map(name => ({ name, path: ['workflows', name] }));
  return Object.keys(doc).filter(k => !RESERVED.has(k) && isObj(doc[k])).map(name => ({ name, path: [name] }));
}

export function getAt(doc, path) {
  return path.reduce((o, k) => (o == null ? undefined : o[k]), doc);
}

export function renameKey(obj, oldKey, newKey) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k === oldKey ? newKey : k] = v;
  for (const k of Object.keys(obj)) delete obj[k];
  Object.assign(obj, out);
}

export function insertKeyAfter(obj, after, key, value) {
  const entries = Object.entries(obj);
  const i = entries.findIndex(([k]) => k === after);
  entries.splice(i < 0 ? entries.length : i + 1, 0, [key, value]);
  for (const k of Object.keys(obj)) delete obj[k];
  for (const [k, v] of entries) obj[k] = v;
}

export function wfType(wf) { return (wf && wf.type) || 'direct'; }

function isAdvanced(c) {
  return isObj(c) && Object.keys(c).length > 0 && Object.keys(c).every(k => k === 'next' || k === 'publish');
}

export function parseTarget(raw) {
  const s = String(raw).trim();
  const m = s.match(/^([^\s(]+)/);
  const name = m ? m[1] : s;
  return { name, params: s.slice(name.length).trim() };
}

export function clauseEntries(c) {
  if (c == null) return [];
  let next = isAdvanced(c) ? c.next : c;
  if (next == null) return [];
  if (!Array.isArray(next)) next = [next];
  return next.map(item => {
    if (isObj(item)) {
      const [raw, cond] = Object.entries(item)[0] || ['', ''];
      return { raw, condition: cond == null ? '' : String(cond) };
    }
    return { raw: String(item), condition: '' };
  });
}

export function setClauseEntries(task, clause, entries) {
  const items = entries.map(e => (e.condition ? { [e.raw]: e.condition } : e.raw));
  const old = task[clause];
  if (isAdvanced(old)) {
    if (items.length) old.next = items; else delete old.next;
    if (!Object.keys(old).length) delete task[clause];
    return;
  }
  if (items.length) task[clause] = items;
  else delete task[clause];
}

export function clausePublish(task, clause) {
  const c = task[clause];
  return isAdvanced(c) ? c.publish : undefined;
}

export function setClausePublish(task, clause, publish) {
  const c = task[clause];
  if (publish === undefined || publish === null || (isObj(publish) && !Object.keys(publish).length)) {
    if (isAdvanced(c)) {
      delete c.publish;
      if (!Object.keys(c).length) delete task[clause];
      else if (Object.keys(c).length === 1 && c.next !== undefined) task[clause] = c.next;
    }
    return;
  }
  if (isAdvanced(c)) { c.publish = publish; return; }
  const entries = clauseEntries(c);
  const adv = { publish };
  if (entries.length) adv.next = entries.map(e => (e.condition ? { [e.raw]: e.condition } : e.raw));
  task[clause] = adv;
}

export function requiresList(task) {
  const r = task && task.requires;
  if (r == null) return [];
  return Array.isArray(r) ? r.map(String) : [String(r)];
}

function setRequires(task, list) {
  if (!list.length) delete task.requires;
  else task.requires = list;
}

export function taskKind(task) {
  if (!task) return 'noop';
  if (task.workflow) return 'workflow';
  if (task.action && !/^std\.noop\b/.test(task.action)) return 'action';
  return 'noop';
}

function actionName(s) { return String(s || '').trim().split(/\s+/)[0]; }

function badgesFor(task) {
  const b = [];
  if (task['with-items']) b.push({ text: '∀ items', title: 'with-items: ' + JSON.stringify(task['with-items']) });
  if (task.retry) b.push({ text: '↻ retry', title: 'retry: ' + JSON.stringify(task.retry) });
  if (task.join !== undefined) b.push({ text: 'join ' + task.join, title: 'join: ' + task.join });
  if (task.timeout) b.push({ text: '⏱', title: 'timeout: ' + task.timeout });
  if (task['wait-before'] || task['wait-after']) b.push({ text: '⏸ wait', title: `wait-before: ${task['wait-before'] || 0}, wait-after: ${task['wait-after'] || 0}` });
  if (task['pause-before']) b.push({ text: '⏯', title: 'pause-before' });
  return b;
}

export function buildGraph(wf, { states = {} } = {}) {
  const tasks = (wf && isObj(wf.tasks)) ? wf.tasks : {};
  const nodes = [];
  const edges = [];
  const extra = new Map();
  const reverse = wfType(wf) === 'reverse';
  const incoming = new Set();

  for (const [name, task] of Object.entries(tasks)) {
    if (reverse) {
      requiresList(task).forEach((req, i) => {
        if (!tasks[req]) addMissing(req);
        edges.push({ id: `${name}|requires|${i}`, source: req, target: name, kind: 'requires' });
        incoming.add(name);
      });
      continue;
    }
    if (!isObj(task)) continue;
    for (const clause of CLAUSES) {
      clauseEntries(task[clause]).forEach((entry, i) => {
        const { name: target, params } = parseTarget(entry.raw);
        let tid = target;
        if (!tasks[target]) {
          if (ENGINE_COMMANDS.includes(target)) {
            tid = `cmd:${name}:${clause}:${i}`;
            extra.set(tid, { id: tid, label: target, simple: true, cls: 'cmd cmd-' + target, w: 92, h: 30, title: entry.raw, connectable: false, command: true });
          } else {
            addMissing(target);
          }
        }
        incoming.add(tid);
        let label = entry.condition || '';
        if (params && ENGINE_COMMANDS.includes(target)) label = label || params;
        edges.push({ id: `${name}|${clause}|${i}`, source: name, target: tid, kind: CLAUSE_KIND[clause], label: shorten(label), title: `${name} —${clause}→ ${entry.raw}${entry.condition ? '\nwhen ' + entry.condition : ''}` });
      });
    }
  }

  function addMissing(name) {
    const id = name;
    if (!extra.has(id)) extra.set(id, { id, label: name + ' ?', simple: true, cls: 'cmd missing', w: 150, h: 32, title: `Task "${name}" is not defined`, connectable: false, missing: true });
  }

  for (const [name, task] of Object.entries(tasks)) {
    const t = isObj(task) ? task : {};
    const kind = taskKind(t);
    const st = states[name];
    nodes.push({
      id: name,
      label: name,
      sub: kind === 'workflow' ? '↳ ' + actionName(t.workflow) : kind === 'action' ? actionName(t.action) : 'std.noop',
      kind,
      icon: kind === 'workflow' ? 'layers' : null,
      start: !reverse && !incoming.has(name),
      badges: badgesFor(t),
      title: t.description || '',
      state: st ? st.state : (Object.keys(states).length ? null : undefined),
      meta: st && st.meta,
    });
  }
  for (const n of extra.values()) nodes.push(n);
  return { nodes, edges };
}

function shorten(s) {
  s = String(s || '').replace(/^<%\s*|\s*%>$/g, '').replace(/^\{\{\s*|\s*\}\}$/g, '');
  return s.length > 34 ? s.slice(0, 32) + '…' : s;
}

export function parseEdgeId(id) {
  const [source, clause, idx] = id.split('|');
  return { source, clause, index: Number(idx) };
}

// Task and workflow names cannot hold spaces: Mistral reads "- my task" in a
// transition as task "my" with input "task". "=" breaks it the same way.
export const BAD_NAME_CHARS = /[\s=]/;
export function cleanName(s) {
  return String(s || '').trim().replace(/[\s=]+/g, '_');
}

export function uniqueTaskName(wf, base = 'task') {
  const tasks = wf.tasks || {};
  base = base.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'task';
  if (!tasks[base]) return base;
  for (let i = 2; ; i++) if (!tasks[`${base}_${i}`]) return `${base}_${i}`;
}

export function addTask(wf, name, task) {
  if (!isObj(wf.tasks)) wf.tasks = {};
  wf.tasks[name] = task;
}

export function connect(wf, src, tgt, kind) {
  const tasks = wf.tasks;
  if (wfType(wf) === 'reverse' || kind === 'requires') {
    const t = tasks[tgt];
    const r = requiresList(t);
    if (!r.includes(src) && src !== tgt) setRequires(t, [...r, src]);
    return;
  }
  const clause = KIND_CLAUSE[kind] || 'on-success';
  const task = tasks[src];
  const entries = clauseEntries(task[clause]);
  if (entries.some(e => parseTarget(e.raw).name === tgt && !e.condition)) return;
  entries.push({ raw: tgt, condition: '' });
  setClauseEntries(task, clause, entries);
}

export function deleteTask(wf, name) {
  const tasks = wf.tasks;
  delete tasks[name];
  for (const task of Object.values(tasks)) {
    if (!isObj(task)) continue;
    for (const clause of CLAUSES) {
      if (task[clause] == null) continue;
      const entries = clauseEntries(task[clause]);
      const kept = entries.filter(e => parseTarget(e.raw).name !== name);
      if (kept.length !== entries.length) setClauseEntries(task, clause, kept);
    }
    const r = requiresList(task);
    if (r.includes(name)) setRequires(task, r.filter(x => x !== name));
  }
}

export function renameTask(wf, oldName, newName) {
  const tasks = wf.tasks;
  renameKey(tasks, oldName, newName);
  for (const task of Object.values(tasks)) {
    if (!isObj(task)) continue;
    for (const clause of CLAUSES) {
      if (task[clause] == null) continue;
      const entries = clauseEntries(task[clause]);
      let changed = false;
      for (const e of entries) {
        const { name, params } = parseTarget(e.raw);
        if (e.raw.trim() === oldName) { e.raw = newName; changed = true; }
        else if (name === oldName) { e.raw = newName + (params ? (params.startsWith('(') ? '' : ' ') + params : ''); changed = true; }
      }
      if (changed) setClauseEntries(task, clause, entries);
    }
    const r = requiresList(task);
    if (r.includes(oldName)) setRequires(task, r.map(x => (x === oldName ? newName : x)));
  }
}

export function deleteEdge(wf, edgeId) {
  const { source, clause, index } = parseEdgeId(edgeId);
  if (clause === 'requires') {
    const t = wf.tasks[source];
    const r = requiresList(t);
    r.splice(index, 1);
    setRequires(t, r);
    return;
  }
  const task = wf.tasks[source];
  const entries = clauseEntries(task[clause]);
  entries.splice(index, 1);
  setClauseEntries(task, clause, entries);
}

export function edgeInfo(wf, edgeId) {
  const { source, clause, index } = parseEdgeId(edgeId);
  const task = wf.tasks[source];
  if (clause === 'requires') return { source, clause, index, target: requiresList(task)[index] };
  const e = clauseEntries(task[clause])[index];
  return e ? { source, clause, index, ...e } : null;
}

export function updateEdge(wf, edgeId, { clause: newClause, raw, condition }) {
  const { source, clause, index } = parseEdgeId(edgeId);
  const task = wf.tasks[source];
  const entries = clauseEntries(task[clause]);
  const e = entries[index];
  if (!e) return edgeId;
  if (raw !== undefined) e.raw = raw;
  if (condition !== undefined) e.condition = condition;
  if (newClause && newClause !== clause) {
    entries.splice(index, 1);
    setClauseEntries(task, clause, entries);
    const target = clauseEntries(task[newClause]);
    target.push(e);
    setClauseEntries(task, newClause, target);
    return `${source}|${newClause}|${target.length - 1}`;
  }
  setClauseEntries(task, clause, entries);
  return edgeId;
}

export function inputParams(wf) {
  const inp = wf && wf.input;
  if (!Array.isArray(inp)) return [];
  return inp.map(p => (isObj(p) ? { name: Object.keys(p)[0], default: Object.values(p)[0], hasDefault: true } : { name: String(p), hasDefault: false }));
}

export function newWorkflowDoc(name = 'my_workflow') {
  return {
    version: '2.0',
    [name]: {
      description: 'A new workflow',
      type: 'direct',
      input: [{ message: 'Hello from Mistral' }],
      tasks: {
        say_hello: { action: 'std.echo output=<% $.message %>', publish: { result: '<% task().result %>' }, 'on-success': ['done'] },
        done: { action: 'std.noop' },
      },
    },
  };
}
