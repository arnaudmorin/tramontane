import { h, btn, table, loading, errorBox, fmtDate, ago, toast, errMsg, confirmDialog, clear, modal, field, jsonBlock, stateBadge, duration, shortId, parseMaybeJSON } from '../ui.js';
import { api, yamlSnippet } from '../api.js';
import { codeEditor } from '../codeeditor.js';
import { loadWorkflowNames } from '../designer.js';

function listPage(main, { title, subtitle, actions = [] }) {
  const body = h('div', { class: 'card' }, loading());
  main.append(h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', { class: 'title' }, h('h1', null, title), h('div', { class: 'muted small' }, subtitle)),
      h('div', { class: 'spacer' }), actions),
    body));
  return body;
}

export async function renderActionExecutions({ main }) {
  const body = listPage(main, { title: 'Action executions', subtitle: 'Individual action runs, including ad-hoc runs outside workflows',
    actions: [btn('', () => load(), { icon: 'refresh', iconOnly: true, title: 'Refresh' })] });
  async function load() {
    clear(body).append(loading());
    try {
      const res = await api.get('action_executions', { limit: 100, sort_keys: 'created_at', sort_dirs: 'desc', fields: 'name,state,workflow_name,task_name,task_execution_id,created_at,updated_at,state_info' });
      clear(body).append(table([
        { label: 'State', render: a => stateBadge(a.state) },
        { label: 'Action', render: a => h('b', { class: 'mono' }, a.name) },
        { label: 'Workflow / task', render: a => a.workflow_name ? `${a.workflow_name} · ${a.task_name}` : h('span', { class: 'muted' }, 'standalone') },
        { label: 'ID', render: a => h('span', { class: 'mono', title: a.id }, shortId(a.id)) },
        { label: 'Started', render: a => h('span', { title: fmtDate(a.created_at) }, ago(a.created_at)) },
        { label: 'Duration', render: a => duration(a.created_at, a.state === 'RUNNING' ? null : a.updated_at) },
      ], res.action_executions || [], { onRow: a => showActionExecution(a.id), empty: 'No action executions' }));
    } catch (e) { clear(body).append(errorBox(e)); }
  }
  load();
}

async function showActionExecution(id) {
  const box = h('div', null, loading());
  modal({ title: 'Action execution', wide: true, body: box });
  try {
    const a = await api.get(`action_executions/${id}`);
    clear(box).append(
      h('dl', { class: 'kv' },
        h('dt', null, 'ID'), h('dd', { class: 'mono' }, a.id),
        h('dt', null, 'Action'), h('dd', { class: 'mono' }, a.name),
        h('dt', null, 'State'), h('dd', null, stateBadge(a.state)),
        h('dt', null, 'Workflow'), h('dd', null, a.workflow_name || '—'),
        h('dt', null, 'Task'), h('dd', null, a.task_name || '—'),
        h('dt', null, 'Created'), h('dd', null, fmtDate(a.created_at))),
      a.state_info ? h('div', { class: 'state-info', style: { marginTop: '10px' } }, a.state_info) : null,
      h('h3', { class: 'section-title', style: { marginTop: '14px' } }, 'Input'), jsonBlock(a.input),
      h('h3', { class: 'section-title' }, 'Output'), jsonBlock(a.output));
  } catch (e) { clear(box).append(errorBox(e)); }
}

export async function renderCronTriggers({ main }) {
  const body = listPage(main, { title: 'Cron triggers', subtitle: 'Run workflows on a schedule',
    actions: [btn('New cron trigger', () => createCron(), { icon: 'plus', cls: 'primary' })] });
  async function load() {
    try {
      const items = await api.list('cron_triggers', {});
      clear(body).append(table([
        { label: 'Name', render: c => h('b', null, c.name) },
        { label: 'Workflow', render: c => h('a', { href: `#/workflows/${c.workflow_id}` }, c.workflow_name) },
        { label: 'Pattern', render: c => h('code', null, c.pattern || '—') },
        { label: 'Next run', render: c => h('span', { title: fmtDate(c.next_execution_time) }, fmtDate(c.next_execution_time)) },
        { label: 'Remaining', render: c => c.remaining_executions ?? '∞' },
        { label: '', cls: 'actions', render: c => btn('', async () => {
          if (!await confirmDialog('Delete cron trigger', `Delete cron trigger "${c.name}"?`)) return;
          try { await api.del(`cron_triggers/${encodeURIComponent(c.name)}`); toast('Deleted', 'success'); load(); } catch (e) { toast(errMsg(e), 'error'); }
        }, { icon: 'trash', iconOnly: true, cls: 'sm danger' }) },
      ], items, { onRow: c => showCron(c), empty: 'No cron triggers' }));
    } catch (e) { clear(body).append(errorBox(e)); }
  }

  function showCron(c) {
    modal({ title: c.name, wide: true, body: [
      h('dl', { class: 'kv' },
        h('dt', null, 'Workflow'), h('dd', null, c.workflow_name),
        h('dt', null, 'Pattern'), h('dd', { class: 'mono' }, c.pattern || '—'),
        h('dt', null, 'First execution'), h('dd', null, fmtDate(c.first_execution_time)),
        h('dt', null, 'Next execution'), h('dd', null, fmtDate(c.next_execution_time)),
        h('dt', null, 'Remaining'), h('dd', null, c.remaining_executions ?? '∞'),
        h('dt', null, 'Scope'), h('dd', null, c.scope)),
      h('h3', null, 'Workflow input'), jsonBlock(c.workflow_input),
      h('h3', null, 'Workflow params'), jsonBlock(c.workflow_params)] });
  }

  async function createCron() {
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
      load();
    } }] });
  }
  load();
}

export async function renderEnvironments({ main }) {
  const body = listPage(main, { title: 'Environments', subtitle: 'Named sets of variables available to executions as env()',
    actions: [btn('New environment', () => edit(null), { icon: 'plus', cls: 'primary' })] });
  async function load() {
    try {
      const items = await api.list('environments', {});
      clear(body).append(table([
        { label: 'Name', render: e => h('b', null, e.name) },
        { label: 'Description', render: e => e.description || '—' },
        { label: 'Scope', render: e => h('span', { class: 'badge' }, e.scope) },
        { label: 'Updated', render: e => ago(e.updated_at || e.created_at) },
        { label: '', cls: 'actions', render: e => btn('', async () => {
          if (!await confirmDialog('Delete environment', `Delete environment "${e.name}"?`)) return;
          try { await api.del(`environments/${encodeURIComponent(e.name)}`); toast('Deleted', 'success'); load(); } catch (err) { toast(errMsg(err), 'error'); }
        }, { icon: 'trash', iconOnly: true, cls: 'sm danger' }) },
      ], items, { onRow: e => edit(e), empty: 'No environments' }));
    } catch (e) { clear(body).append(errorBox(e)); }
  }

  async function edit(env) {
    const name = h('input', { value: env ? env.name : '', disabled: !!env });
    const desc = h('input', { value: env ? env.description || '' : '' });
    const scope = h('select', null, ['private', 'public'].map(s => h('option', { value: s, selected: env && env.scope === s }, s)));
    const vars = codeEditor({ value: env ? await yamlSnippet(parseMaybeJSON(env.variables) || {}) : 'endpoint: https://example.org\nretries: 3\n', minLines: 10 });
    modal({ title: env ? `Environment ${env.name}` : 'New environment', wide: true,
      body: [h('div', { class: 'field-grid' }, field('Name', name), field('Scope', scope)), field('Description', desc), h('label', { class: 'field' }, 'Variables (YAML)', vars.el)],
      actions: [{ label: 'Cancel' }, { label: env ? 'Save' : 'Create', cls: 'primary', run: async () => {
        const variables = await api.toJSON(vars.value || '{}');
        const payload = { name: name.value.trim(), description: desc.value, scope: scope.value, variables: JSON.stringify(variables || {}) };
        if (!payload.name) throw new Error('Name is required');
        if (env) await api.put('environments', payload); else await api.post('environments', payload);
        toast('Environment saved', 'success');
        load();
      } }] });
  }
  load();
}
