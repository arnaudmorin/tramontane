import { h, modal, field, toast, errMsg } from './ui.js';
import { api, yamlSnippet } from './api.js';
import { navigate } from './nav.js';
import { inputParams, listWorkflows, getAt } from './wfmodel.js';

export async function openRunDialog({ workflowId, workflowName, namespace = '', definition, initialInput, initialParams }) {
  let params = [];
  try {
    const doc = await api.toJSON(definition || '');
    const wf = listWorkflows(doc).find(w => w.name === workflowName || workflowName.endsWith('.' + w.name)) || listWorkflows(doc)[0];
    if (wf) params = inputParams(getAt(doc, wf.path));
  } catch {}

  const rows = [];
  const form = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
  for (const p of params) {
    const initial = initialInput && p.name in initialInput ? initialInput[p.name] : p.hasDefault ? p.default : undefined;
    const ta = h('textarea', { rows: 1, placeholder: p.hasDefault ? 'default' : 'required', style: { minHeight: '34px' } });
    if (initial !== undefined) ta.value = await yamlSnippet(initial);
    rows.push({ p, ta });
    form.append(field(p.name, ta, p.hasDefault ? 'optional' : 'required'));
  }
  if (!params.length) form.append(h('div', { class: 'muted' }, 'This workflow takes no input.'));

  const extraInput = h('textarea', { rows: 3, placeholder: 'other_param: value' });
  const desc = h('input', { placeholder: 'Optional description' });
  const envSel = h('select', null, h('option', { value: '' }, 'No environment'));
  api.list('environments', { fields: 'name' }).then(envs => envs.forEach(e => envSel.append(h('option', { value: e.name }, e.name)))).catch(() => {});
  const paramsTa = h('textarea', { rows: 3, placeholder: 'task_name: my_target_task  # reverse workflows\nnotify: [...]' });
  if (initialParams) {
    const p = { ...initialParams };
    delete p.namespace;
    if (typeof p.env === 'string') { envSel.value = p.env; delete p.env; }
    if (Object.keys(p).length) paramsTa.value = await yamlSnippet(p);
  }

  modal({
    title: `Run ${workflowName}`,
    wide: true,
    body: [
      h('h3', null, 'Input'), form,
      h('details', null, h('summary', { style: { cursor: 'pointer', fontWeight: 600 } }, 'Advanced'),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px' } },
          field('Description', desc),
          field('Environment', envSel),
          field('Extra input', extraInput, 'YAML mapping merged into input'),
          field('Execution params', paramsTa, 'YAML mapping')))],
    actions: [
      { label: 'Cancel' },
      { label: 'Run workflow', cls: 'primary', icon: 'play', run: async () => {
        const input = {};
        for (const { p, ta } of rows) {
          if (ta.value.trim() === '') {
            if (!p.hasDefault) throw new Error(`Input "${p.name}" is required`);
            continue;
          }
          input[p.name] = await api.toJSON(ta.value);
        }
        if (extraInput.value.trim()) Object.assign(input, await api.toJSON(extraInput.value));
        const execParams = paramsTa.value.trim() ? await api.toJSON(paramsTa.value) : {};
        if (namespace) execParams.namespace = namespace;
        if (envSel.value) execParams.env = envSel.value;
        const body = { input: JSON.stringify(input), params: JSON.stringify(execParams) };
        if (workflowId) body.workflow_id = workflowId; else body.workflow_name = workflowName;
        if (namespace) body.workflow_namespace = namespace;
        if (desc.value.trim()) body.description = desc.value.trim();
        try {
          const ex = await api.post('executions', body);
          toast('Execution started', 'success');
          navigate(`/executions/${ex.id}`);
        } catch (e) { throw new Error(errMsg(e)); }
      } },
    ],
  });
}
