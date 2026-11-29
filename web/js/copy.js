import { h, modal, field, toast } from './ui.js';
import { api } from './api.js';
import { navigate } from './nav.js';
import { listWorkflows, renameKey } from './wfmodel.js';
import { invalidateCaches } from './designer.js';

export async function copyWorkflow(wf) {
  const full = wf.definition ? wf : await api.get(`workflows/${wf.id}`);
  const base = full.name.split('.').pop();
  const name = h('input', { value: `${base}_copy`, spellcheck: 'false' });
  const ns = h('input', { value: full.namespace || '', placeholder: 'default namespace' });
  modal({
    title: `Copy ${full.name}`,
    body: [
      h('div', { class: 'muted' }, 'Creates a private copy in your project, which you can then edit freely.'),
      field('New name', name),
      field('Namespace', ns, 'optional'),
    ],
    actions: [
      { label: 'Cancel' },
      { label: 'Create copy', cls: 'primary', icon: 'copy', run: async () => {
        const newName = name.value.trim();
        if (!/^[\w.-]+$/.test(newName)) throw new Error('Use letters, digits, ".", "_" or "-" for the name');
        const doc = await api.toJSON(full.definition);
        const w = listWorkflows(doc).find(x => x.name === full.name || full.name.endsWith('.' + x.name)) || listWorkflows(doc)[0];
        if (!w) throw new Error('Cannot find the workflow in its definition');
        if (w.path.length === 1) {
          renameKey(doc, w.name, newName);
          for (const k of Object.keys(doc)) if (k !== 'version' && k !== newName) delete doc[k];
        } else {
          const def = doc.workflows[w.name];
          for (const k of Object.keys(doc)) delete doc[k];
          Object.assign(doc, { version: '2.0', [newName]: def });
        }
        const res = await api.postText('workflows', await api.toYAML(doc), { namespace: ns.value.trim() || undefined, scope: 'private' });
        invalidateCaches();
        toast(`Copied to ${newName}`, 'success');
        const created = (res.workflows || [])[0];
        if (created) navigate(`/workflows/${created.id}`);
      } },
    ],
  });
}
