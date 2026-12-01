import { h, btn, table, loading, errorBox, stateBadge, stateLabel, ago, fmtDate, duration, shortId, toast, errMsg, confirmDialog, clear, searchBox, icon, fuzzyFilter } from '../ui.js';
import { loadWorkflowNames } from '../designer.js';
import { api } from '../api.js';
import { navigate } from '../nav.js';

const STATES = ['RUNNING', 'SUCCESS', 'ERROR', 'PAUSED', 'CANCELLED', 'IDLE'];
const FIELDS = 'workflow_name,workflow_id,workflow_namespace,state,state_info,description,created_at,updated_at,task_execution_id,root_execution_id';

export function executionsTable(container, baseFilter = {}, { showFilters = true, auto = true } = {}) {
  let state = '';
  let search = '';
  let marker = null;
  let markers = [];
  let timer = null;
  let autoRefresh = auto;
  let rootsOnly = !baseFilter.workflow_id;
  const body = h('div', { class: 'card' }, loading());
  const pager = h('div', { class: 'pager' });
  const chips = h('div', { class: 'chips' });
  const filters = h('div', { class: 'row wrap' });

  const autoChk = h('input', { type: 'checkbox', checked: autoRefresh, onchange: e => { autoRefresh = e.target.checked; schedule(); } });
  const rootChk = h('input', { type: 'checkbox', checked: rootsOnly, onchange: e => { rootsOnly = e.target.checked; reset(); } });
  if (showFilters) {
    for (const s of ['', ...STATES]) {
      chips.append(h('button', { class: 'chip' + (s === state ? ' on' : ''), dataset: { s }, onclick: () => {
        state = s;
        chips.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.s === s));
        reset();
      } }, s ? stateLabel(s) : 'All'));
    }
    filters.append(chips, h('div', { class: 'spacer' }),
      h('label', { class: 'row small muted' }, rootChk, 'Hide sub-workflows'),
      h('label', { class: 'row small muted' }, autoChk, 'Auto-refresh'),
      h('div', { style: { width: '260px' } }, searchBox('Execution ID or workflow name…', v => { search = v.trim(); reset(); })),
      btn('', () => load(), { icon: 'refresh', iconOnly: true, title: 'Refresh' }));
    container.append(filters);
  }
  container.append(body);

  function reset() { marker = null; markers = []; load(); }

  function schedule() {
    clearTimeout(timer);
    if (autoRefresh && container.isConnected) timer = setTimeout(() => load(true), 5000);
  }

  async function load(silent = false) {
    if (!container.isConnected && silent) return;
    if (!silent) clear(body).append(loading());
    try {
      let items;
      let next = null;
      if (/^[0-9a-f-]{36}$/i.test(search)) {
        items = [await api.get(`executions/${search}`)];
      } else {
        const q = { limit: 50, fields: FIELDS, sort_keys: 'created_at', sort_dirs: 'desc', marker, ...baseFilter };
        if (state) q.state = state;
        if (search) {
          const names = [...new Set(fuzzyFilter(await loadWorkflowNames(), search, w => [[w.name, 1]]).slice(0, 40).map(r => r.item.name))];
          if (!names.length) { draw([], null); schedule(); return; }
          q.workflow_name = 'in:' + names.join(',');
        }
        if (rootsOnly) q.nulls = 'task_execution_id';
        let res;
        try { res = await api.page('executions', q); } catch (e) {
          if (!rootsOnly) throw e;
          delete q.nulls;
          res = await api.page('executions', q);
        }
        items = res.items;
        next = res.marker;
      }
      draw(items, next);
    } catch (e) {
      clear(body).append(errorBox(e));
    }
    schedule();
  }

  function draw(items, next) {
    clear(body).append(table([
      { label: 'State', render: e => stateBadge(e.state) },
      { label: 'Workflow', render: e => h('div', null,
        h('b', null, e.workflow_name),
        e.task_execution_id ? h('span', { class: 'badge', style: { marginLeft: '6px' } }, 'sub') : null,
        e.description ? h('div', { class: 'muted small ellipsis', style: { maxWidth: '360px' } }, e.description) : null) },
      { label: 'ID', render: e => h('a', { href: `#/executions/${e.id}`, class: 'mono', title: e.id }, shortId(e.id)) },
      { label: 'Started', render: e => h('span', { title: fmtDate(e.created_at) }, ago(e.created_at)) },
      { label: 'Duration', render: e => duration(e.created_at, ['RUNNING', 'PAUSED', 'IDLE'].includes(e.state) ? null : e.updated_at) },
      { label: '', cls: 'actions', render: e => btn('', async () => {
        if (!await confirmDialog('Delete execution', `Delete execution ${e.id}?`)) return;
        try { await api.del(`executions/${e.id}`, { force: e.state === 'RUNNING' ? true : undefined }); toast('Execution deleted', 'success'); load(); } catch (err) { toast(errMsg(err), 'error'); }
      }, { icon: 'trash', iconOnly: true, cls: 'sm danger', title: 'Delete' }) },
    ], items, { onRow: e => navigate(`/executions/${e.id}`), empty: 'No executions' }));
    clear(pager);
    if (markers.length || next) {
      pager.append(
        btn('Newer', () => { marker = markers.pop() || null; load(); }, { disabled: !markers.length && !marker }),
        btn('Older', () => { markers.push(marker); marker = next; load(); }, { disabled: !next }));
      body.append(pager);
    }
  }

  load();
  return () => clearTimeout(timer);
}

export async function render({ main, query }) {
  const page = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', { class: 'title' }, h('h1', null, 'Executions'), h('div', { class: 'muted small' }, 'Follow and control workflow runs'))));
  main.append(page);
  const filter = {};
  if (query.workflow_id) filter.workflow_id = query.workflow_id;
  return executionsTable(page, filter);
}
