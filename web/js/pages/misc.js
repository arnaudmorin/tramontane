import { h, btn, loading, errorBox, fmtDate, ago, toast, errMsg, confirmDialog, clear, modal, field, jsonBlock, stateBadge, duration, shortId, parseMaybeJSON, copy, stateInfo, stateInfoSummary } from '../ui.js';
import { api, yamlSnippet } from '../api.js';
import { codeEditor } from '../codeeditor.js';
import { loadWorkflowNames } from '../designer.js';
import { navigate } from '../nav.js';
import { listView, pageHead } from './listview.js';
import { runAction } from './actions.js';

const RUN_STATES = ['RUNNING', 'SUCCESS', 'ERROR', 'CANCELLED', 'IDLE'];
const enc = encodeURIComponent;
const ACTIVE = new Set(['RUNNING', 'IDLE', 'WAITING', 'RUNNING_DELAYED']);

function detailError(main, e) { clear(main).append(h('div', { class: 'page' }, errorBox(e))); }

function kv(rows) {
  return h('div', { class: 'card card-body' }, h('dl', { class: 'kv' }, rows.filter(Boolean).map(([k, v]) => [h('dt', null, k), h('dd', null, v ?? '—')])));
}

function idCell(id) {
  return h('span', { class: 'mono small' }, id, ' ', btn('', () => copy(id), { icon: 'copy', iconOnly: true, cls: 'ghost sm', title: 'Copy' }));
}

function block(title, v) {
  return h('div', { class: 'card card-body' }, h('h3', { class: 'section-title' }, title), jsonBlock(v, title));
}

// ---------------------------------------------------------------- tasks

export async function renderTasks({ main, query }) {
  const page = pageHead(main, { title: 'Tasks', subtitle: 'Task executions across all workflow executions' });
  const lv = listView(page, {
    collection: 'tasks',
    fields: 'name,state,state_info,type,workflow_name,workflow_execution_id,created_at,updated_at,started_at,finished_at',
    states: [...RUN_STATES, 'SKIPPED'],
    searches: [{ key: 'name', label: 'Task name' }, { key: 'workflow_name', label: 'Workflow name' }],
    byId: true,
    auto: true,
    baseQuery: query.workflow_execution_id ? { workflow_execution_id: query.workflow_execution_id } : {},
    columns: [
      { label: 'State', render: t => stateBadge(t.state) },
      { label: 'Task', render: t => h('div', null, h('b', null, t.name), t.state_info ? h('div', { class: 'muted small ellipsis cell-wide', title: t.state_info }, stateInfoSummary(t.state_info)) : null) },
      { label: 'Workflow', render: t => h('a', { href: `#/executions/${t.workflow_execution_id}` }, t.workflow_name) },
      { label: 'Type', render: t => h('span', { class: 'badge' }, t.type) },
      { label: 'Started', render: t => h('span', { title: fmtDate(t.started_at || t.created_at) }, ago(t.started_at || t.created_at)) },
      { label: 'Duration', render: t => duration(t.started_at || t.created_at, ACTIVE.has(t.state) ? null : (t.finished_at || t.updated_at)) },
    ],
    onRow: t => navigate(`/executions/${t.workflow_execution_id}?task=${t.id}`),
    empty: 'No tasks',
  });
  return lv.stop;
}

// A task is shown inside its execution, where its graph context is.
export async function renderTask({ main, id }) {
  main.append(loading());
  try {
    const t = await api.get(`tasks/${id}`);
    location.replace(`#/executions/${t.workflow_execution_id}?task=${t.id}`);
  } catch (e) { detailError(main, e); }
}

// ------------------------------------------------------ action executions

export async function renderActionExecutions({ main }) {
  const page = pageHead(main, { title: 'Action executions', subtitle: 'Individual action runs, including ad-hoc runs outside workflows' });
  const lv = listView(page, {
    collection: 'action_executions',
    fields: 'name,state,state_info,workflow_name,task_name,task_execution_id,created_at,updated_at',
    states: RUN_STATES,
    searches: [{ key: 'name', label: 'Action name' }, { key: 'workflow_name', label: 'Workflow name' }, { key: 'task_name', label: 'Task name' }],
    byId: true,
    columns: [
      { label: 'State', render: a => stateBadge(a.state) },
      { label: 'Action', render: a => h('div', null, h('b', { class: 'mono' }, a.name), a.state_info ? h('div', { class: 'muted small ellipsis cell-wide', title: a.state_info }, stateInfoSummary(a.state_info)) : null) },
      { label: 'Workflow / task', render: a => (a.task_execution_id ? h('a', { href: `#/tasks/${a.task_execution_id}` }, `${a.workflow_name} · ${a.task_name}`) : h('span', { class: 'muted' }, 'standalone')) },
      { label: 'ID', render: a => h('span', { class: 'mono', title: a.id }, shortId(a.id)) },
      { label: 'Started', render: a => h('span', { title: fmtDate(a.created_at) }, ago(a.created_at)) },
      { label: 'Duration', render: a => duration(a.created_at, ACTIVE.has(a.state) ? null : a.updated_at) },
    ],
    remove: a => api.del(`action_executions/${a.id}`),
    removeLabel: a => `action execution ${shortId(a.id)}`,
    onRow: a => navigate(`/action-executions/${a.id}`),
    empty: 'No action executions',
  });
  return lv.stop;
}

export async function renderActionExecution({ main, id }) {
  main.append(loading());
  let a;
  try { a = await api.get(`action_executions/${id}`); } catch (e) { detailError(main, e); return; }
  clear(main);
  const page = pageHead(main, {
    title: a.name,
    crumbs: h('a', { href: '#/action-executions' }, 'Action executions'),
    actions: [
      btn('Run again', async () => {
        const act = await api.get(`actions/${enc(a.name)}`).catch(() => ({ name: a.name, input: '' }));
        runAction(act, parseMaybeJSON(a.input));
      }, { icon: 'play' }),
      btn('', async () => {
        if (!await confirmDialog('Delete action execution', `Delete action execution ${a.id}?`)) return;
        try { await api.del(`action_executions/${a.id}`); toast('Deleted', 'success'); navigate('/action-executions'); } catch (e) { toast(errMsg(e), 'error'); }
      }, { icon: 'trash', iconOnly: true, cls: 'danger', title: 'Delete' }),
    ],
  });
  page.append(
    kv([
      ['ID', idCell(a.id)],
      ['State', stateBadge(a.state)],
      ['Action', h('a', { href: `#/actions/${enc(a.name)}`, class: 'mono' }, a.name)],
      ['Workflow', a.workflow_name || 'standalone'],
      ['Task', a.task_execution_id ? h('a', { href: `#/tasks/${a.task_execution_id}` }, a.task_name) : '—'],
      ['Created', fmtDate(a.created_at)],
      ['Duration', duration(a.created_at, ACTIVE.has(a.state) ? null : a.updated_at)],
    ]),
    a.state_info ? stateInfo(a.state_info) : null,
    h('div', { class: 'grid-2' }, block('Input', a.input), block('Output', a.output)));
}

// ----------------------------------------------------------- cron triggers

export async function renderCronTriggers({ main }) {
  const page = pageHead(main, { title: 'Cron triggers', subtitle: 'Run workflows on a schedule',
    actions: [btn('New cron trigger', () => createCron(() => lv.reload()), { icon: 'plus', cls: 'primary' })] });
  const lv = listView(page, {
    collection: 'cron_triggers',
    sort: 'name',
    searches: [{ key: 'name', label: 'Name' }, { key: 'workflow_name', label: 'Workflow name' }],
    autoToggle: false,
    columns: [
      { label: 'Name', render: c => h('b', null, c.name) },
      { label: 'Workflow', render: c => h('a', { href: `#/workflows/${c.workflow_id}` }, c.workflow_name) },
      { label: 'Pattern', render: c => h('code', null, c.pattern || '—') },
      { label: 'Next run', render: c => h('span', { title: fmtDate(c.next_execution_time) }, fmtDate(c.next_execution_time)) },
      { label: 'Remaining', render: c => c.remaining_executions ?? '∞' },
    ],
    remove: c => api.del(`cron_triggers/${enc(c.name)}`),
    removeLabel: c => `cron trigger "${c.name}"`,
    onRow: c => navigate(`/cron-triggers/${enc(c.name)}`),
    empty: 'No cron triggers',
  });
  return lv.stop;
}

export async function renderCronTrigger({ main, name }) {
  main.append(loading());
  let c;
  try { c = await api.get(`cron_triggers/${enc(name)}`); } catch (e) { detailError(main, e); return; }
  clear(main);
  const page = pageHead(main, {
    title: c.name,
    crumbs: h('a', { href: '#/cron-triggers' }, 'Cron triggers'),
    actions: [btn('', async () => {
      if (!await confirmDialog('Delete cron trigger', `Delete cron trigger "${c.name}"?`)) return;
      try { await api.del(`cron_triggers/${enc(c.name)}`); toast('Deleted', 'success'); navigate('/cron-triggers'); } catch (e) { toast(errMsg(e), 'error'); }
    }, { icon: 'trash', iconOnly: true, cls: 'danger', title: 'Delete' })],
  });
  page.append(
    kv([
      ['Workflow', h('a', { href: `#/workflows/${c.workflow_id}` }, c.workflow_name)],
      ['Pattern', h('code', null, c.pattern || '—')],
      ['First execution', fmtDate(c.first_execution_time)],
      ['Next execution', fmtDate(c.next_execution_time)],
      ['Remaining', c.remaining_executions ?? '∞'],
      ['Scope', c.scope],
      ['Created', fmtDate(c.created_at)],
      ['Executions', h('a', { href: `#/executions?workflow_id=${c.workflow_id}` }, `Executions of ${c.workflow_name}`)],
    ]),
    h('div', { class: 'grid-2' }, block('Workflow input', c.workflow_input), block('Workflow params', c.workflow_params)));
}

async function createCron(onDone) {
  const wfs = await loadWorkflowNames();
  const f = {
    name: h('input', { placeholder: 'nightly_cleanup' }),
    workflow: h('select', null, wfs.map(w => h('option', { value: w.name }, w.name + (w.namespace ? ` (${w.namespace})` : '')))),
    pattern: h('input', { placeholder: '*/5 * * * *', value: '0 * * * *' }),
    first: h('input', { type: 'datetime-local' }),
    count: h('input', { type: 'number', min: 1, placeholder: 'unlimited' }),
    input: h('textarea', { rows: 4, placeholder: 'param: value' }),
  };
  modal({ title: 'New cron trigger', body: [
    field('Name', f.name), field('Workflow', f.workflow),
    h('div', { class: 'field-grid' }, field('Pattern', f.pattern, 'cron syntax'), field('Max executions', f.count)),
    field('First execution (UTC)', f.first, 'optional'),
    field('Workflow input', f.input, 'YAML mapping')],
  actions: [{ label: 'Cancel' }, { label: 'Create', cls: 'primary', run: async () => {
    const body = { name: f.name.value.trim(), workflow_name: f.workflow.value, pattern: f.pattern.value.trim() || undefined };
    if (!body.name) throw new Error('Name is required');
    const wf = wfs.find(w => w.name === f.workflow.value);
    if (wf && wf.namespace) body.workflow_params = JSON.stringify({ namespace: wf.namespace });
    if (f.first.value) body.first_execution_time = f.first.value.replace('T', ' ');
    if (f.count.value) body.remaining_executions = Number(f.count.value);
    body.workflow_input = JSON.stringify(f.input.value.trim() ? await api.toJSON(f.input.value) : {});
    await api.post('cron_triggers', body);
    toast('Cron trigger created', 'success');
    onDone && onDone();
  } }] });
}

// ------------------------------------------------------------ environments

export async function renderEnvironments({ main }) {
  const page = pageHead(main, { title: 'Environments', subtitle: 'Named sets of variables available to executions as env()',
    actions: [btn('New environment', () => navigate('/environments/new'), { icon: 'plus', cls: 'primary' })] });
  const lv = listView(page, {
    collection: 'environments',
    sort: 'name',
    searches: [{ key: 'name', label: 'Name' }, { key: 'description', label: 'Description' }],
    autoToggle: false,
    columns: [
      { label: 'Name', render: e => h('b', null, e.name) },
      { label: 'Description', render: e => e.description || '—' },
      { label: 'Scope', render: e => h('span', { class: 'badge' }, e.scope) },
      { label: 'Updated', render: e => ago(e.updated_at || e.created_at) },
    ],
    remove: e => api.del(`environments/${enc(e.name)}`),
    removeLabel: e => `environment "${e.name}"`,
    onRow: e => navigate(`/environments/${enc(e.name)}`),
    empty: 'No environments',
  });
  return lv.stop;
}

export async function renderEnvironment({ main, name, isNew }) {
  main.append(loading());
  let env = null;
  if (!isNew) { try { env = await api.get(`environments/${enc(name)}`); } catch (e) { detailError(main, e); return; } }
  const nameIn = h('input', { value: env ? env.name : '', disabled: !!env, placeholder: 'production' });
  const desc = h('input', { value: env ? env.description || '' : '' });
  const scope = h('select', null, ['private', 'public'].map(s => h('option', { value: s, selected: env && env.scope === s }, s)));
  const vars = codeEditor({ value: env ? await yamlSnippet(parseMaybeJSON(env.variables) || {}) : 'endpoint: https://example.org\nretries: 3\n', minLines: 14 });
  clear(main);
  const save = btn(env ? 'Save' : 'Create', async () => {
    try {
      const variables = await api.toJSON(vars.value || '{}');
      const payload = { name: nameIn.value.trim(), description: desc.value, scope: scope.value, variables: JSON.stringify(variables || {}) };
      if (!payload.name) throw new Error('Name is required');
      if (env) await api.put('environments', payload); else await api.post('environments', payload);
      toast('Environment saved', 'success');
      if (!env) navigate(`/environments/${enc(payload.name)}`);
    } catch (e) { toast(errMsg(e), 'error'); }
  }, { icon: 'check', cls: 'primary' });
  const page = pageHead(main, {
    title: env ? env.name : 'New environment',
    crumbs: h('a', { href: '#/environments' }, 'Environments'),
    actions: [save, env ? btn('', async () => {
      if (!await confirmDialog('Delete environment', `Delete environment "${env.name}"?`)) return;
      try { await api.del(`environments/${enc(env.name)}`); toast('Deleted', 'success'); navigate('/environments'); } catch (e) { toast(errMsg(e), 'error'); }
    }, { icon: 'trash', iconOnly: true, cls: 'danger', title: 'Delete' }) : null],
  });
  page.append(h('div', { class: 'card card-body' },
    h('div', { class: 'field-grid' }, field('Name', nameIn), field('Scope', scope)),
    field('Description', desc),
    h('div', { class: 'field' }, h('span', null, 'Variables', h('span', { class: 'hint' }, ' — YAML, read in workflows with env()')), vars.el),
    env ? h('div', { class: 'muted small' }, `Created ${fmtDate(env.created_at)}${env.updated_at ? ', updated ' + fmtDate(env.updated_at) : ''}`) : null));
}
