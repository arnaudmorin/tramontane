import { h, btn, table, searchBox, loading, errorBox, fmtDate, ago, toast, errMsg, confirmDialog, clear, fuzzyFilter, highlight } from '../ui.js';
import { api } from '../api.js';
import { navigate } from '../nav.js';
import { definitionEditor } from '../defeditor.js';
import { invalidateCaches } from '../designer.js';
import { openRunDialog } from '../run.js';
import { listWorkflows } from '../wfmodel.js';

const TEMPLATE = {
  version: '2.0',
  name: 'my_workbook',
  description: 'A new workbook',
  workflows: {
    main: {
      type: 'direct',
      tasks: {
        start: { action: 'std.echo output="start"', 'on-success': ['call_sub'] },
        call_sub: { workflow: 'helper' },
      },
    },
    helper: {
      type: 'direct',
      tasks: { work: { action: 'std.noop' } },
    },
  },
};

export async function renderList({ main }) {
  let filter = '';
  const body = h('div', { class: 'card' }, loading());
  main.append(h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', { class: 'title' }, h('h1', null, 'Workbooks'), h('div', { class: 'muted small' }, 'Bundles of workflows and actions defined together')),
      h('div', { class: 'spacer' }),
      h('div', { style: { width: '260px' } }, searchBox('Filter…', v => { filter = v; draw(); })),
      btn('New workbook', () => navigate('/workbooks/new'), { icon: 'plus', cls: 'primary' })),
    body));
  let items = [];
  const load = async () => {
    try { items = await api.list('workbooks', { fields: 'name,namespace,tags,scope,created_at,updated_at' }); draw(); }
    catch (e) { clear(body).append(errorBox(e)); }
  };
  function draw() {
    clear(body).append(table([
      { label: 'Name', render: w => h('a', { href: `#/workbooks/${encodeURIComponent(w.name)}${w.namespace ? '?namespace=' + encodeURIComponent(w.namespace) : ''}` }, h('b', null, highlight(w.name, w._pos))) },
      { label: 'Namespace', render: w => w.namespace || '—' },
      { label: 'Tags', render: w => h('div', { class: 'chips' }, (w.tags || []).map(t => h('span', { class: 'badge tag' }, t))) },
      { label: 'Scope', render: w => h('span', { class: 'badge' }, w.scope) },
      { label: 'Updated', render: w => h('span', { title: fmtDate(w.updated_at || w.created_at) }, ago(w.updated_at || w.created_at)) },
      { label: '', cls: 'actions', render: w => btn('', async () => {
        if (!await confirmDialog('Delete workbook', `Delete workbook "${w.name}" and all its workflows/actions?`)) return;
        try { await api.del(`workbooks/${encodeURIComponent(w.name)}`, { namespace: w.namespace || undefined }); toast('Workbook deleted', 'success'); invalidateCaches(); load(); } catch (e) { toast(errMsg(e), 'error'); }
      }, { icon: 'trash', iconOnly: true, cls: 'sm danger' }) },
    ], fuzzyFilter(items, filter, w => [[w.name, 1], [w.namespace || '', 0.6], [(w.tags || []).join(' '), 0.6]]).map(r => ({ ...r.item, _pos: r.pos })), {
      onRow: w => navigate(`/workbooks/${encodeURIComponent(w.name)}${w.namespace ? '?namespace=' + encodeURIComponent(w.namespace) : ''}`),
      empty: 'No workbooks',
    }));
  }
  load();
}

export async function renderDetail({ main, name, isNew, query }) {
  main.append(loading());
  const namespace = query.namespace || '';
  let wb;
  let yaml;
  if (isNew) {
    wb = { name: TEMPLATE.name, namespace };
    yaml = await api.toYAML(TEMPLATE);
  } else {
    try { wb = await api.get(`workbooks/${encodeURIComponent(name)}`, { namespace: namespace || undefined }); }
    catch (e) { clear(main).append(h('div', { class: 'page' }, errorBox(e))); return; }
    yaml = wb.definition;
  }

  const actions = [];
  if (!isNew) {
    actions.push(btn('Run', async () => {
      const doc = editor.getDoc();
      const wfs = listWorkflows(doc || {});
      const current = editor.designer && editor.designer.wfName;
      const wfName = current || (wfs[0] && wfs[0].name);
      if (!wfName) return toast('No workflow in this workbook', 'error');
      openRunDialog({ workflowName: `${wb.name}.${wfName}`, namespace: wb.namespace, definition: await editor.currentYAML() });
    }, { icon: 'play', title: 'Run the workflow shown in the designer' }));
    actions.push(btn('', async () => {
      if (!await confirmDialog('Delete workbook', `Delete workbook "${wb.name}"?`)) return;
      try {
        await api.del(`workbooks/${encodeURIComponent(wb.name)}`, { namespace: wb.namespace || undefined });
        invalidateCaches();
        editor.destroy();
        toast('Workbook deleted', 'success');
        navigate('/workbooks');
      } catch (e) { toast(errMsg(e), 'error'); }
    }, { icon: 'trash', iconOnly: true, cls: 'danger' }));
  }

  const editor = await definitionEditor({
    yaml,
    storageKey: 'wb:' + (isNew ? 'new' : wb.name),
    editable: !!isNew,
    validatePath: 'workbooks/validate',
    crumbs: [h('a', { href: '#/workbooks' }, 'Workbooks'), wb.namespace ? ` / ${wb.namespace}` : ''],
    title: isNew ? 'New workbook' : wb.name,
    actions,
    onSave: async text => {
      const ns = { namespace: wb.namespace || namespace || undefined };
      if (isNew) {
        const res = await api.postText('workbooks', text, ns);
        invalidateCaches();
        setTimeout(() => navigate(`/workbooks/${encodeURIComponent(res.name)}${ns.namespace ? '?namespace=' + encodeURIComponent(ns.namespace) : ''}`), 0);
      } else {
        await api.putText('workbooks', text, ns);
        invalidateCaches();
      }
    },
  });
  clear(main).append(editor.el);
  return () => editor.destroy();
}
