import { h, btn, loading, errorBox, fmtDate, toast, errMsg, confirmDialog, clear, jsonBlock } from '../ui.js';
import { api } from '../api.js';
import { navigate } from '../nav.js';
import { definitionEditor } from '../defeditor.js';
import { invalidateCaches } from '../designer.js';
import { openRunDialog } from '../run.js';
import { newWorkflowDoc } from '../wfmodel.js';
import { executionsTable } from './executions.js';
import { copyWorkflow } from '../copy.js';

export async function render({ main, id, isNew, query }) {
  main.append(loading());
  let wf;
  let yaml;
  const namespace = query.namespace || '';
  if (isNew) {
    yaml = await api.toYAML(newWorkflowDoc());
    wf = { name: 'my_workflow', namespace };
  } else {
    try { wf = await api.get(`workflows/${id}`); } catch (e) { clear(main).append(h('div', { class: 'page' }, errorBox(e))); return; }
    yaml = wf.definition;
  }

  const run = async () => {
    if (isNew) return toast('Save the workflow first', 'error');
    openRunDialog({ workflowId: wf.id, workflowName: wf.name, namespace: wf.namespace, definition: await editor.currentYAML() });
  };

  const actions = [];
  if (!isNew) {
    actions.push(btn('Copy', () => copyWorkflow(wf), { icon: 'copy', title: 'Copy into my project' }));
    actions.push(btn('Run', run, { icon: 'play' }));
    actions.push(btn('', async () => {
      if (!await confirmDialog('Delete workflow', `Delete workflow "${wf.name}"? This cannot be undone.`)) return;
      try {
        await api.del(`workflows/${wf.id}`, { namespace: wf.namespace });
        invalidateCaches();
        editor.destroy();
        toast('Workflow deleted', 'success');
        navigate('/workflows');
      } catch (e) { toast(errMsg(e), 'error'); }
    }, { icon: 'trash', iconOnly: true, cls: 'danger', title: 'Delete workflow' }));
  }

  const extraTabs = isNew ? [] : [
    { key: 'executions', label: 'Executions', icon: 'play', render: c => {
      const box = h('div', { class: 'page' }, h('div', { class: 'page-head' }, h('h2', null, 'Executions of ' + wf.name), h('div', { class: 'spacer' }), btn('Run', run, { icon: 'play', cls: 'primary' })));
      c.append(h('div', { class: 'scroll' }, box));
      executionsTable(box, { workflow_id: wf.id });
    } },
    { key: 'details', label: 'Details', icon: 'file', render: c => {
      c.append(h('div', { class: 'scroll' }, h('div', { class: 'page' }, h('div', { class: 'card card-body' }, h('dl', { class: 'kv' },
        h('dt', null, 'ID'), h('dd', { class: 'mono' }, wf.id),
        h('dt', null, 'Name'), h('dd', null, wf.name),
        h('dt', null, 'Namespace'), h('dd', null, wf.namespace || '—'),
        h('dt', null, 'Scope'), h('dd', null, wf.scope),
        h('dt', null, 'Project'), h('dd', { class: 'mono' }, wf.project_id || '—'),
        h('dt', null, 'Tags'), h('dd', null, (wf.tags || []).join(', ') || '—'),
        h('dt', null, 'Checksum'), h('dd', { class: 'mono' }, wf.checksum || '—'),
        h('dt', null, 'Created'), h('dd', null, fmtDate(wf.created_at)),
        h('dt', null, 'Updated'), h('dd', null, fmtDate(wf.updated_at)))),
        h('div', { class: 'card card-body' }, h('h3', { style: { marginBottom: '8px' } }, 'Interface'), jsonBlock(wf.interface || { input: wf.input })))));
    } },
  ];

  const editor = await definitionEditor({
    yaml,
    storageKey: isNew ? 'new' : wf.id,
    lockName: !isNew,
    editable: !!isNew,
    validatePath: 'workflows/validate',
    crumbs: [h('a', { href: '#/workflows' }, 'Workflows'), wf.namespace ? ` / ${wf.namespace}` : ''],
    title: isNew ? 'New workflow' : wf.name,
    actions,
    extraTabs,
    onSave: async text => {
      const ns = { namespace: wf.namespace || namespace || undefined };
      if (isNew) {
        const res = await api.postText('workflows', text, ns);
        invalidateCaches();
        const created = (res.workflows || [])[0];
        if (created) setTimeout(() => navigate(`/workflows/${created.id}`), 0);
      } else {
        const res = await api.putText('workflows', text, ns);
        invalidateCaches();
        const updated = (res.workflows || []).find(w => w.id === wf.id) || (res.workflows || [])[0];
        if (updated) Object.assign(wf, updated);
      }
    },
  });
  clear(main).append(editor.el);
  if (query.run && !isNew) run();
  return () => editor.destroy();
}
