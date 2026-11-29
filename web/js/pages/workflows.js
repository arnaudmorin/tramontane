import { h, btn, table, searchBox, loading, errorBox, fmtDate, ago, toast, errMsg, confirmDialog, clear, fuzzyFilter, highlight } from '../ui.js';
import { api } from '../api.js';
import { navigate } from '../nav.js';
import { invalidateCaches } from '../designer.js';
import { copyWorkflow } from '../copy.js';

export async function render({ main, query }) {
  let filter = query.q || '';
  let scope = '';
  const body = h('div', { class: 'card' }, loading());
  const page = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', { class: 'title' }, h('h1', null, 'Workflows'), h('div', { class: 'muted small' }, 'Design, version and run your workflow definitions')),
      h('div', { class: 'spacer' }),
      h('div', { style: { width: '280px' } }, searchBox('Filter by name, tag or namespace…', v => { filter = v; draw(); }, filter)),
      h('select', { style: { width: '120px' }, onchange: e => { scope = e.target.value; draw(); } },
        h('option', { value: '' }, 'All scopes'), h('option', { value: 'private' }, 'Private'), h('option', { value: 'public' }, 'Public')),
      btn('New workflow', () => navigate('/workflows/new'), { icon: 'plus', cls: 'primary' })),
    body);
  main.append(page);

  let items = [];
  const load = async () => {
    try {
      items = await api.list('workflows', { fields: 'name,namespace,tags,scope,input,created_at,updated_at,project_id', sort_keys: 'name' }, 5000);
      draw();
    } catch (e) { clear(body).append(errorBox(e)); }
  };

  function draw() {
    const rows = fuzzyFilter(items.filter(w => !scope || w.scope === scope), filter,
      w => [[w.name, 1], [w.namespace || '', 0.6], [(w.tags || []).join(' '), 0.6]]).map(r => ({ ...r.item, _pos: r.pos }));
    clear(body).append(table([
      { label: 'Name', render: w => h('div', null, h('a', { href: `#/workflows/${w.id}` }, h('b', null, highlight(w.name, w._pos))), w.namespace ? h('div', { class: 'muted small' }, 'ns: ' + w.namespace) : null) },
      { label: 'Input', render: w => h('span', { class: 'mono small muted ellipsis', style: { maxWidth: '320px', display: 'inline-block' }, title: w.input || '' }, w.input || '—') },
      { label: 'Tags', render: w => h('div', { class: 'chips' }, (w.tags || []).map(t => h('span', { class: 'badge tag' }, t))) },
      { label: 'Scope', render: w => h('span', { class: 'badge' }, w.scope) },
      { label: 'Updated', render: w => h('span', { title: fmtDate(w.updated_at || w.created_at) }, ago(w.updated_at || w.created_at)) },
      { label: '', cls: 'actions', render: w => h('div', { class: 'row' },
        btn('', () => navigate(`/workflows/${w.id}?run=1`), { icon: 'play', iconOnly: true, cls: 'sm', title: 'Run' }),
        btn('', () => copyWorkflow(w).catch(e => toast(errMsg(e), 'error')), { icon: 'copy', iconOnly: true, cls: 'sm', title: 'Copy into my project' }),
        btn('', async () => {
          if (!await confirmDialog('Delete workflow', `Delete workflow "${w.name}"? This cannot be undone.`)) return;
          try { await api.del(`workflows/${w.id}`); toast('Workflow deleted', 'success'); invalidateCaches(); load(); } catch (e) { toast(errMsg(e), 'error'); }
        }, { icon: 'trash', iconOnly: true, cls: 'sm danger', title: 'Delete' })) },
    ], rows, { onRow: w => navigate(`/workflows/${w.id}`), empty: items.length ? 'No workflow matches the filter' : 'No workflows yet — create your first one' }));
  }
  load();
}
