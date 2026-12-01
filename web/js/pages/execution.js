import { h, btn, loading, errorBox, stateBadge, fmtDate, duration, toast, errMsg, confirmDialog, clear, jsonBlock, icon, copy, parseMaybeJSON, shortId, stateInfo, stateInfoSummary } from '../ui.js';
import { api, yamlSnippet } from '../api.js';
import { navigate } from '../nav.js';
import { GraphView, legend } from '../graph.js';
import { buildGraph, listWorkflows, getAt } from '../wfmodel.js';
import { openRunDialog } from '../run.js';

const ACTIVE = new Set(['RUNNING', 'RUNNING_DELAYED', 'WAITING', 'IDLE']);
const EVENT_KIND = { 'on-success': 'success', 'on-error': 'error', 'on-complete': 'complete', 'on-skip': 'skip' };
const TASK_FIELDS = 'id,name,state,state_info,type,runtime_context,created_at,updated_at,started_at,finished_at,workflow_execution_id,processed';

export async function render({ main, id, query = {} }) {
  main.append(loading());
  let ex;
  try { ex = await api.get(`executions/${id}`); } catch (e) { clear(main).append(h('div', { class: 'page' }, errorBox(e))); return; }

  let tasks = [];
  let wfDoc = null;
  let view = 'flow';
  let tab = 'graph';
  let selectedTask = null;
  let timer = null;
  let alive = true;
  let nodeCount = -1;
  let failing = false;

  const graph = new GraphView({ trace: true, onSelect: sel => selectTask(sel && sel.type === 'node' ? sel.id : null) });
  const side = h('div', { class: 'side' });
  const title = h('h1');
  const crumbs = h('div', { class: 'crumbs' });
  const actionsBar = h('div', { class: 'row' });
  const content = h('div', { class: 'vfill' });
  const tabBar = h('div', { class: 'tabs' });
  const viewToggle = h('div', { class: 'btn-group' });
  for (const [k, label] of [['flow', 'Execution flow'], ['definition', 'Definition']]) {
    viewToggle.append(h('button', { class: k === view ? 'on' : '', dataset: { v: k }, onclick: () => {
      view = k;
      viewToggle.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === k));
      nodeCount = -1;
      selectTask(null);
      drawGraph(true);
    } }, label));
  }
  graph.el.append(graph.toolbar([viewToggle]),
    legend([['var(--success)', 'on-success'], ['var(--error)', 'on-error'], ['var(--info)', 'on-complete']]),
    h('div', { class: 'graph-hint' }, 'Click a task to inspect it and highlight its path'));

  for (const [k, label, ic] of [['graph', 'Graph', 'workflow'], ['tasks', 'Tasks', 'list'], ['overview', 'Input & output', 'file']]) {
    tabBar.append(h('button', { class: k === tab ? 'on' : '', dataset: { k }, onclick: () => {
      tab = k;
      tabBar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
      drawTab();
    } }, icon(ic), label));
  }

  const page = h('div', { class: 'page full' },
    h('div', { class: 'topbar' }, h('div', { class: 'title' }, crumbs, title), h('div', { class: 'spacer' }), actionsBar),
    tabBar, content);
  clear(main).append(page);

  function drawHeader() {
    clear(crumbs).append(h('a', { href: '#/executions' }, 'Executions'), ' / ', h('span', { class: 'mono', title: ex.id }, shortId(ex.id)));
    if (ex.task_execution_id) {
      const link = h('a', { href: '#' }, ' · parent execution');
      api.get(`tasks/${ex.task_execution_id}`).then(t => { link.href = `#/executions/${t.workflow_execution_id}`; }).catch(() => link.remove());
      crumbs.append(link);
    }
    clear(title).append(h('a', { href: `#/workflows/${ex.workflow_id}`, style: { color: 'inherit' } }, ex.workflow_name), stateBadge(ex.state),
      h('span', { class: 'muted small', style: { fontWeight: 400 } }, duration(ex.created_at, ACTIVE.has(ex.state) || ex.state === 'PAUSED' ? null : ex.updated_at)));
    clear(actionsBar);
    const setState = (state, label) => btn(label, async () => {
      try { ex = await api.put(`executions/${ex.id}`, { state }); toast(`Execution ${state.toLowerCase()}`, 'success'); refresh(); } catch (e) { toast(errMsg(e), 'error'); }
    }, { icon: { PAUSED: 'pause', RUNNING: 'play', CANCELLED: 'stop', ERROR: 'x' }[state] });
    if (ex.state === 'RUNNING') actionsBar.append(setState('PAUSED', 'Pause'), setState('CANCELLED', 'Cancel'));
    if (ex.state === 'PAUSED') actionsBar.append(setState('RUNNING', 'Resume'), setState('CANCELLED', 'Cancel'));
    actionsBar.append(btn('Run again', async () => {
      let def = '';
      try { def = (await api.get(`workflows/${ex.workflow_id}`)).definition; } catch {}
      openRunDialog({ workflowId: ex.workflow_id, workflowName: ex.workflow_name, namespace: ex.workflow_namespace, definition: def, initialInput: parseMaybeJSON(ex.input), initialParams: parseMaybeJSON(ex.params) });
    }, { icon: 'rerun' }));
    actionsBar.append(btn('', async () => {
      if (!await confirmDialog('Delete execution', `Delete execution ${ex.id}?`)) return;
      try { await api.del(`executions/${ex.id}`, { force: ACTIVE.has(ex.state) ? true : undefined }); toast('Deleted', 'success'); navigate('/executions'); } catch (e) { toast(errMsg(e), 'error'); }
    }, { icon: 'trash', iconOnly: true, cls: 'danger', title: 'Delete execution' }));
  }

  function flowGraph() {
    const nodes = tasks.map(t => {
      const rc = parseMaybeJSON(t.runtime_context) || {};
      const badges = [];
      if (rc.with_items) badges.push({ text: `∀ ${rc.with_items.count ?? ''}`.trim(), title: 'with-items' });
      const retry = rc.retry_task_policy && rc.retry_task_policy.retry_no;
      if (retry) badges.push({ text: `↻ ${retry}`, title: `retried ${retry} time(s)` });
      return {
        id: t.id, label: t.name, kind: t.type === 'WORKFLOW' ? 'workflow' : 'action', icon: t.type === 'WORKFLOW' ? 'layers' : null,
        state: t.state, sub: duration(t.started_at || t.created_at, ACTIVE.has(t.state) ? null : (t.finished_at || t.updated_at)),
        badges, connectable: false, title: stateInfoSummary(t.state_info),
      };
    });
    const ids = new Set(tasks.map(t => t.id));
    const edges = [];
    for (const t of tasks) {
      const rc = parseMaybeJSON(t.runtime_context) || {};
      (rc.triggered_by || []).forEach((tr, i) => {
        if (!ids.has(tr.task_id)) return;
        edges.push({ id: `${t.id}:${i}`, source: tr.task_id, target: t.id, kind: EVENT_KIND[tr.event] || 'plain', title: `${tr.event || ''}` });
      });
    }
    return { nodes, edges };
  }

  function definitionGraph() {
    if (!wfDoc) return { nodes: [], edges: [] };
    const wfs = listWorkflows(wfDoc);
    const w = wfs.find(x => x.name === ex.workflow_name || ex.workflow_name.endsWith('.' + x.name)) || wfs[0];
    if (!w) return { nodes: [], edges: [] };
    const states = {};
    for (const t of tasks) {
      const prev = states[t.name];
      if (!prev || (t.created_at || '') >= prev.at) {
        const runs = (prev ? prev.runs : 0) + 1;
        states[t.name] = { state: t.state, at: t.created_at || '', runs, meta: runs > 1 ? `${runs} runs` : null, id: t.id };
      } else prev.runs++;
    }
    const g = buildGraph(getAt(wfDoc, w.path), { states });
    for (const n of g.nodes) { n.connectable = false; n.taskId = states[n.id] && states[n.id].id; }
    const ran = new Set(Object.keys(states));
    for (const e of g.edges) e.cls = ran.has(e.source) && (ran.has(e.target) || e.target.startsWith('cmd:')) ? 'taken' : 'untaken';
    return g;
  }

  function drawGraph(fit = false) {
    const g = view === 'flow' ? flowGraph() : definitionGraph();
    const changed = g.nodes.length !== nodeCount;
    nodeCount = g.nodes.length;
    graph.setData(g, { relayout: changed });
    if (fit || changed) requestAnimationFrame(() => graph.fit());
    if (selectedTask) {
      const nid = view === 'flow' ? selectedTask : (tasks.find(t => t.id === selectedTask) || {}).name;
      graph.select(nid ? { type: 'node', id: nid } : null, false);
    }
  }

  function selectTask(nodeId) {
    let t = null;
    if (nodeId) {
      if (view === 'flow') t = tasks.find(x => x.id === nodeId);
      else {
        const n = graph.nodes.get(nodeId);
        t = n && n.data.taskId ? tasks.find(x => x.id === n.data.taskId) : null;
        if (!t) { selectedTask = null; drawSideDefinitionOnly(nodeId); return; }
      }
    }
    selectedTask = t ? t.id : null;
    drawSide(t);
  }

  async function drawSideDefinitionOnly(name) {
    clear(side).append(h('div', { class: 'side-body' }, h('h2', null, name), h('div', { class: 'muted' }, 'This task has not run in this execution.'), await taskDefinition(name)));
  }

  async function taskDefinition(name) {
    if (!wfDoc) return null;
    const w = listWorkflows(wfDoc).find(x => x.name === ex.workflow_name || ex.workflow_name.endsWith('.' + x.name)) || listWorkflows(wfDoc)[0];
    const def = w && getAt(wfDoc, [...w.path, 'tasks', name]);
    if (!def) return null;
    return h('details', null, h('summary', { style: { cursor: 'pointer', fontWeight: 600 } }, 'Task definition'), h('pre', { class: 'json', style: { marginTop: '8px' } }, await yamlSnippet(def)));
  }

  function overviewSide() {
    const counts = {};
    for (const t of tasks) counts[t.state] = (counts[t.state] || 0) + 1;
    return h('div', { class: 'side-body' },
      h('h2', null, 'Execution'),
      h('dl', { class: 'kv' },
        h('dt', null, 'ID'), h('dd', { class: 'mono small' }, ex.id),
        h('dt', null, 'State'), h('dd', null, stateBadge(ex.state)),
        h('dt', null, 'Started'), h('dd', null, fmtDate(ex.created_at)),
        h('dt', null, 'Updated'), h('dd', null, fmtDate(ex.updated_at)),
        h('dt', null, 'Tasks'), h('dd', null, h('div', { class: 'chips' }, Object.entries(counts).map(([s, c]) => h('span', { class: 'badge ' + s }, `${c} ${s}`))))),
      ex.description ? h('div', { class: 'muted' }, ex.description) : null,
      ex.state_info ? [h('h3', null, 'State info'), stateInfo(ex.state_info)] : null,
      h('h3', null, 'Input'), jsonBlock(ex.input, 'Input'),
      ex.output && ex.output !== '{}' ? [h('h3', null, 'Output'), jsonBlock(ex.output, 'Output')] : null,
      h('div', { class: 'muted small' }, 'Select a task in the graph to see its details.'));
  }

  async function drawSide(t) {
    if (!t) { clear(side).append(overviewSide()); return; }
    const body = h('div', { class: 'side-body' });
    clear(side).append(body);
    const rerun = t.state === 'ERROR' ? btn('Rerun', async () => {
      try {
        await api.put(`tasks/${t.id}`, { id: t.id, state: 'RUNNING', reset: true });
        toast('Task rerun requested', 'success');
        refresh();
      } catch (e) { toast(errMsg(e), 'error'); }
    }, { icon: 'rerun', cls: 'sm', title: 'Rerun this failed task' }) : null;
    const skip = t.state === 'ERROR' ? btn('Skip', async () => {
      try { await api.put(`tasks/${t.id}`, { id: t.id, state: 'SKIPPED' }); toast('Task skipped', 'success'); refresh(); } catch (e) { toast(errMsg(e), 'error'); }
    }, { cls: 'sm', title: 'Mark as skipped and continue with on-skip' }) : null;
    body.append(
      h('div', { class: 'row' }, h('h2', { class: 'grow ellipsis' }, t.name), rerun, skip, btn('', () => graph.select(null), { icon: 'x', iconOnly: true, cls: 'ghost sm' })),
      h('dl', { class: 'kv' },
        h('dt', null, 'State'), h('dd', null, stateBadge(t.state)),
        h('dt', null, 'Type'), h('dd', null, t.type),
        h('dt', null, 'Task ID'), h('dd', { class: 'mono small' }, t.id, ' ', btn('', () => copy(t.id), { icon: 'copy', iconOnly: true, cls: 'ghost sm' })),
        h('dt', null, 'Started'), h('dd', null, fmtDate(t.started_at || t.created_at)),
        h('dt', null, 'Finished'), h('dd', null, fmtDate(t.finished_at)),
        h('dt', null, 'Duration'), h('dd', null, duration(t.started_at || t.created_at, ACTIVE.has(t.state) ? null : (t.finished_at || t.updated_at)))));
    if (t.state_info) body.append(h('h3', null, 'State info'), stateInfo(t.state_info));
    const details = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, loading());
    body.append(details);
    try {
      const [full, aexs, subs, def] = await Promise.all([
        api.get(`tasks/${t.id}`),
        t.type === 'WORKFLOW' ? Promise.resolve([]) : api.get(`tasks/${t.id}/action_executions`, { fields: 'name,state,created_at,updated_at,state_info' }).then(r => r.action_executions || []),
        t.type === 'WORKFLOW' ? api.get('executions', { task_execution_id: t.id, fields: 'workflow_name,state,created_at,updated_at' }).then(r => r.executions || []) : Promise.resolve([]),
        taskDefinition(t.name),
      ]);
      if (selectedTask !== t.id) return;
      clear(details);
      if (subs.length) {
        details.append(h('h3', null, 'Sub-workflow executions'));
        for (const s of subs) details.append(h('a', { href: `#/executions/${s.id}`, class: 'row card', style: { padding: '8px 10px' } }, icon('layers'), h('span', { class: 'grow' }, s.workflow_name), stateBadge(s.state)));
      }
      const published = parseMaybeJSON(full.published);
      if (published && Object.keys(published).length) details.append(h('h3', null, 'Published'), jsonBlock(published, `${t.name} published`));
      details.append(h('h3', null, 'Result'), jsonBlock(full.result, `${t.name} result`));
      if (aexs.length) {
        details.append(h('h3', null, `Action executions (${aexs.length})`));
        for (const a of aexs) {
          const inner = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px 0' } });
          const d = h('details', { class: 'card', style: { padding: '6px 10px' } },
            h('summary', { class: 'row', style: { cursor: 'pointer' } }, h('span', { class: 'mono small grow ellipsis' }, a.name), stateBadge(a.state), h('span', { class: 'muted small' }, duration(a.created_at, a.updated_at))), inner);
          d.addEventListener('toggle', async () => {
            if (!d.open || inner.childElementCount) return;
            inner.append(loading());
            try {
              const full = await api.get(`action_executions/${a.id}`);
              clear(inner).append(h('div', { class: 'mono small muted' }, a.id), h('b', null, 'Input'), jsonBlock(full.input, `${a.name} input`), h('b', null, 'Output'), jsonBlock(full.output, `${a.name} output`));
              if (full.state_info) inner.append(stateInfo(full.state_info));
            } catch (e) { clear(inner).append(errorBox(e)); }
          });
          details.append(d);
        }
      }
      if (def) details.append(def);
    } catch (e) { clear(details).append(errorBox(e)); }
  }

  function drawTab() {
    clear(content);
    if (tab === 'graph') {
      content.append(h('div', { class: 'split' }, h('div', { class: 'vfill' }, graph.el), side));
      drawGraph(true);
      if (!selectedTask) drawSide(null);
    } else if (tab === 'tasks') {
      const sorted = [...tasks].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
      const rows = h('tbody');
      for (const t of sorted) {
        rows.append(h('tr', { class: 'clickable', onclick: () => {
          selectedTask = t.id;
          view = 'flow';
          tab = 'graph';
          viewToggle.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === 'flow'));
          tabBar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === 'graph'));
          nodeCount = -1;
          drawTab();
          drawSide(t);
          requestAnimationFrame(() => graph.centerOn(t.id));
        } },
          h('td', null, stateBadge(t.state)),
          h('td', null, h('b', null, t.name), t.state_info ? h('div', { class: 'muted small ellipsis', style: { maxWidth: '520px' }, title: t.state_info }, stateInfoSummary(t.state_info)) : null),
          h('td', null, t.type),
          h('td', null, fmtDate(t.started_at || t.created_at)),
          h('td', null, duration(t.started_at || t.created_at, ACTIVE.has(t.state) ? null : (t.finished_at || t.updated_at)))));
      }
      if (!sorted.length) rows.append(h('tr', null, h('td', { class: 'empty', colspan: 5 }, 'No tasks yet')));
      content.append(h('div', { class: 'scroll' }, h('div', { class: 'page' }, h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, ['State', 'Task', 'Type', 'Started', 'Duration'].map(c => h('th', null, c)))), rows))))));
    } else {
      content.append(h('div', { class: 'scroll' }, h('div', { class: 'page' },
        h('div', { class: 'card card-body' }, h('dl', { class: 'kv' },
          h('dt', null, 'ID'), h('dd', { class: 'mono' }, ex.id),
          h('dt', null, 'Workflow'), h('dd', null, h('a', { href: `#/workflows/${ex.workflow_id}` }, ex.workflow_name)),
          h('dt', null, 'Namespace'), h('dd', null, ex.workflow_namespace || '—'),
          h('dt', null, 'State'), h('dd', null, stateBadge(ex.state)),
          h('dt', null, 'Description'), h('dd', null, ex.description || '—'),
          h('dt', null, 'Created'), h('dd', null, fmtDate(ex.created_at)),
          h('dt', null, 'Updated'), h('dd', null, fmtDate(ex.updated_at)),
          h('dt', null, 'Root execution'), h('dd', null, ex.root_execution_id ? h('a', { href: `#/executions/${ex.root_execution_id}`, class: 'mono' }, ex.root_execution_id) : '—'))),
        ex.state_info ? stateInfo(ex.state_info) : null,
        h('div', { class: 'grid-2' },
          h('div', { class: 'card card-body' }, h('h3', { class: 'section-title' }, 'Input'), jsonBlock(ex.input, 'Input')),
          h('div', { class: 'card card-body' }, h('h3', { class: 'section-title' }, 'Output'), jsonBlock(ex.output, 'Output'))),
        h('div', { class: 'grid-2' },
          h('div', { class: 'card card-body' }, h('h3', { class: 'section-title' }, 'Params'), jsonBlock(ex.params)),
          h('div', { class: 'card card-body' }, h('h3', { class: 'section-title' }, 'Published global'), jsonBlock(ex.published_global))))));
    }
  }

  async function loadTasks() {
    const res = await api.get(`executions/${ex.id}/tasks`, { fields: TASK_FIELDS });
    tasks = res.tasks || [];
  }

  async function refresh() {
    clearTimeout(timer);
    try {
      const prevState = ex.state;
      const prevSig = tasks.map(t => t.id + t.state).join();
      [ex] = await Promise.all([api.get(`executions/${ex.id}`), loadTasks()]);
      drawHeader();
      const sig = tasks.map(t => t.id + t.state).join();
      if (sig !== prevSig || prevState !== ex.state) {
        if (tab === 'graph') {
          drawGraph();
          if (!selectedTask) drawSide(null);
          else drawSide(tasks.find(t => t.id === selectedTask));
        } else drawTab();
      }
      failing = false;
    } catch (e) {
      if (!failing) toast(`Refresh failed: ${errMsg(e)}`, 'error');
      failing = true;
    }
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    const active = ACTIVE.has(ex.state) || ex.state === 'PAUSED' || tasks.some(t => ACTIVE.has(t.state));
    if (alive && active) timer = setTimeout(refresh, 3000);
  }

  drawHeader();
  try { await loadTasks(); } catch (e) { toast(errMsg(e), 'error'); }
  api.get(`workflows/${ex.workflow_id}`).then(w => api.toJSON(w.definition)).then(d => { wfDoc = d; if (view === 'definition') drawGraph(true); }).catch(() => {});
  drawTab();
  if (query.task && tasks.some(t => t.id === query.task)) {
    graph.select({ type: 'node', id: query.task });
    requestAnimationFrame(() => graph.centerOn(query.task));
  }
  schedule();
  return () => { alive = false; clearTimeout(timer); };
}
