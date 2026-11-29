import { h, btn, table, searchBox, loading, errorBox, fmtDate, toast, errMsg, confirmDialog, clear, modal, field, jsonBlock, stateBadge, fuzzyFilter, highlight } from '../ui.js';
import { api } from '../api.js';
import { navigate } from '../nav.js';
import { codeEditor } from '../codeeditor.js';
import { invalidateCaches } from '../designer.js';

const ADHOC_TEMPLATE = `---
version: '2.0'

my_greeting:
  description: Ad-hoc action built on top of std.echo
  base: std.echo
  base-input:
    output: "Hello, <% $.name %>!"
  input:
    - name
  output: <% $ %>
`;

export async function renderList({ main }) {
  let filter = '';
  let kind = 'all';
  const body = h('div', { class: 'card' }, loading());
  const kindSel = h('div', { class: 'btn-group' });
  for (const [k, l] of [['all', 'All'], ['adhoc', 'Ad-hoc'], ['system', 'System']]) {
    kindSel.append(h('button', { class: k === kind ? 'on' : '', dataset: { k }, onclick: () => {
      kind = k;
      kindSel.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
      draw();
    } }, l));
  }
  main.append(h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', { class: 'title' }, h('h1', null, 'Actions'), h('div', { class: 'muted small' }, 'Building blocks your tasks call')),
      h('div', { class: 'spacer' }), kindSel,
      h('div', { style: { width: '260px' } }, searchBox('Filter actions…', v => { filter = v; draw(); })),
      btn('New ad-hoc action', () => createAction(load), { icon: 'plus', cls: 'primary' })),
    body));

  let items = [];
  async function load() {
    try { items = await api.list('actions', { fields: 'name,is_system,input,description,scope,namespace,tags', sort_keys: 'name' }, 10000); draw(); }
    catch (e) { clear(body).append(errorBox(e)); }
  }
  function draw() {
    const rows = fuzzyFilter(items.filter(a => kind === 'all' || (kind === 'system') === !!a.is_system), filter,
      a => [[a.name, 1], [a.description || '', 0.3]]).slice(0, 500).map(r => ({ ...r.item, _pos: r.pos }));
    clear(body).append(table([
      { label: 'Name', render: a => h('div', null, h('b', { class: 'mono' }, highlight(a.name, a._pos)), a.description ? h('div', { class: 'muted small ellipsis', style: { maxWidth: '520px' } }, a.description) : null) },
      { label: 'Input', render: a => h('span', { class: 'mono small muted ellipsis', style: { maxWidth: '360px', display: 'inline-block' }, title: a.input || '' }, a.input || '—') },
      { label: 'Type', render: a => h('span', { class: 'badge' + (a.is_system ? '' : ' tag') }, a.is_system ? 'system' : 'ad-hoc') },
      { label: '', cls: 'actions', render: a => btn('', () => runAction(a), { icon: 'play', iconOnly: true, cls: 'sm', title: 'Run action' }) },
    ], rows, { onRow: a => navigate(`/actions/${encodeURIComponent(a.name)}`), empty: 'No actions match' }));
  }
  load();
}

function createAction(onDone, initial = ADHOC_TEMPLATE, existing = null) {
  const ed = codeEditor({ value: initial, minLines: 16 });
  modal({
    title: existing ? `Edit ${existing.name}` : 'New ad-hoc action',
    wide: true,
    body: [h('div', { class: 'muted small' }, 'Ad-hoc actions wrap an existing action with preset inputs and output transformation.'), ed.el],
    actions: [
      { label: 'Cancel' },
      { label: 'Validate', run: async () => {
        const r = await api.postText('actions/validate', ed.value);
        if (r.valid) toast('Valid definition', 'success'); else toast(r.error, 'error', 8000);
        return false;
      } },
      { label: existing ? 'Save' : 'Create', cls: 'primary', run: async () => {
        if (existing) await api.putText('actions', ed.value, { namespace: existing.namespace || undefined });
        else await api.postText('actions', ed.value);
        invalidateCaches();
        toast('Action saved', 'success');
        onDone && onDone();
      } },
    ],
  });
}

export function runAction(a) {
  const input = h('textarea', { rows: 6, placeholder: 'param: value' });
  const params = (a.input || '').split(',').map(s => s.trim()).filter(s => s && !s.startsWith('*'));
  input.value = params.map(p => p.includes('=') ? `# ${p.replace('=', ': ')}` : `${p}: `).join('\n');
  const sync = h('input', { type: 'checkbox', checked: true });
  const result = h('div');
  modal({
    title: `Run ${a.name}`,
    wide: true,
    body: [field('Input', input, 'YAML mapping'), h('label', { class: 'row small' }, sync, 'Wait for the result (run_sync)'), result],
    actions: [
      { label: 'Close' },
      { label: 'Run', cls: 'primary', icon: 'play', run: async () => {
        const inp = input.value.trim() ? await api.toJSON(input.value) : {};
        clear(result).append(loading('Running…'));
        try {
          const r = await api.post('action_executions', { name: a.name, input: JSON.stringify(inp || {}), params: JSON.stringify({ run_sync: sync.checked, save_result: true }) });
          clear(result).append(h('div', { class: 'row' }, h('h3', null, 'Result'), stateBadge(r.state), h('span', { class: 'mono small muted' }, r.id)), jsonBlock(r.output), r.state_info ? h('div', { class: 'state-info' }, r.state_info) : null);
        } catch (e) { clear(result).append(errorBox(e)); }
        return false;
      } },
    ],
  });
}

export async function renderDetail({ main, id }) {
  main.append(loading());
  let a;
  try { a = await api.get(`actions/${encodeURIComponent(id)}`); } catch (e) { clear(main).append(h('div', { class: 'page' }, errorBox(e))); return; }
  const page = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', { class: 'title' }, h('div', { class: 'crumbs' }, h('a', { href: '#/actions' }, 'Actions')), h('h1', { class: 'mono' }, a.name)),
      h('div', { class: 'spacer' }),
      btn('Run', () => runAction(a), { icon: 'play', cls: 'primary' }),
      !a.is_system ? btn('Edit', () => createAction(() => navigate(`/actions/${encodeURIComponent(a.name)}?t=${Date.now()}`), a.definition, a), { icon: 'edit' }) : null,
      !a.is_system ? btn('', async () => {
        if (!await confirmDialog('Delete action', `Delete action "${a.name}"?`)) return;
        try { await api.del(`actions/${encodeURIComponent(a.name)}`, { namespace: a.namespace || undefined }); invalidateCaches(); toast('Deleted', 'success'); navigate('/actions'); } catch (e) { toast(errMsg(e), 'error'); }
      }, { icon: 'trash', iconOnly: true, cls: 'danger' }) : null),
    h('div', { class: 'card card-body' }, h('dl', { class: 'kv' },
      h('dt', null, 'Type'), h('dd', null, a.is_system ? 'System action' : 'Ad-hoc action'),
      h('dt', null, 'Description'), h('dd', null, a.description || '—'),
      h('dt', null, 'Input'), h('dd', { class: 'mono' }, a.input || '—'),
      h('dt', null, 'Namespace'), h('dd', null, a.namespace || '—'),
      h('dt', null, 'Scope'), h('dd', null, a.scope || '—'),
      h('dt', null, 'Tags'), h('dd', null, (a.tags || []).join(', ') || '—'),
      h('dt', null, 'Created'), h('dd', null, fmtDate(a.created_at)),
      h('dt', null, 'Updated'), h('dd', null, fmtDate(a.updated_at)))),
    a.definition ? h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Definition')), codeEditor({ value: a.definition, readOnly: true }).el) : null);
  clear(main).append(page);
}
