import { h, modal, field, toast, errMsg } from './ui.js';
import { api, yamlSnippet } from './api.js';
import { navigate } from './nav.js';
import { inputParams, listWorkflows, getAt, isObj } from './wfmodel.js';
import { codeEditor } from './codeeditor.js';

// Guesses a value typed in a plain text field: numbers, booleans, null, JSON lists and maps.
function infer(t) {
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === 'true';
  if (/^(null|none|~)$/i.test(t)) return null;
  if (/^[[{]/.test(t) && !/^\{\{/.test(t)) { try { return JSON.parse(t); } catch {} }
  return t;
}

function kindOf(p) {
  if (!p.hasDefault || p.default === null) return 'auto';
  if (typeof p.default === 'boolean') return 'bool';
  if (typeof p.default === 'number') return 'number';
  if (typeof p.default === 'string') return 'text';
  return 'yaml';
}

const KIND_LABEL = { auto: 'any', bool: 'boolean', number: 'number', text: 'string', yaml: 'list / map' };

async function inputRow(p, initial) {
  const kind = kindOf(p);
  const req = !p.hasDefault;
  let el, get, set;
  if (kind === 'bool') {
    const cb = h('input', { type: 'checkbox' });
    el = h('label', { class: 'row small' }, cb, h('span', { class: 'muted' }, 'true'));
    get = async () => cb.checked;
    set = v => { cb.checked = !!v; };
  } else if (kind === 'yaml') {
    const ta = h('textarea', { class: 'mono', rows: 3, spellcheck: 'false', placeholder: 'YAML or JSON' });
    el = ta;
    get = async () => (ta.value.trim() ? api.toJSON(ta.value) : undefined);
    set = async v => { ta.value = v === undefined ? '' : (await yamlSnippet(v)).trimEnd(); };
  } else {
    const inp = h('input', { type: kind === 'number' ? 'number' : 'text', step: 'any', spellcheck: 'false', placeholder: req ? 'required' : `default: ${JSON.stringify(p.default)}` });
    el = inp;
    get = async () => {
      const t = inp.value.trim();
      if (t === '') return undefined;
      if (kind === 'number') return Number(t);
      if (kind === 'text') return inp.value;
      if (/^[[{]/.test(t)) { try { return JSON.parse(t); } catch { return api.toJSON(t); } }
      return infer(t);
    };
    set = v => { inp.value = v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v); };
  }
  await set(initial !== undefined ? initial : p.hasDefault ? p.default : undefined);
  const row = h('div', { class: 'run-row' },
    h('div', { class: 'run-key' }, h('span', { class: 'mono' }, p.name), req ? h('span', { class: 'req', title: 'required' }, '*') : null, h('span', { class: 'run-type' }, KIND_LABEL[kind])),
    el);
  return { p, row, get, set };
}

export async function openRunDialog({ workflowId, workflowName, namespace = '', definition, initialInput, initialParams }) {
  let params = [];
  let wf = null;
  try {
    const doc = await api.toJSON(definition || '');
    const found = listWorkflows(doc).find(w => w.name === workflowName || workflowName.endsWith('.' + w.name)) || listWorkflows(doc)[0];
    if (found) { wf = getAt(doc, found.path); params = inputParams(wf); }
  } catch {}
  const reverse = !!wf && wf.type === 'reverse';
  const known = new Set(params.map(p => p.name));
  const extra = isObj(initialInput) ? Object.fromEntries(Object.entries(initialInput).filter(([k]) => !known.has(k))) : {};
  const p0 = isObj(initialParams) ? { ...initialParams } : {};
  const pEnv = p0.env;
  const pTask = p0.task_name;
  const pEval = p0.evaluate_env;
  for (const k of ['namespace', 'env', 'task_name', 'evaluate_env']) delete p0[k];

  // Input: a typed form, or the whole input as YAML.
  const rows = await Promise.all(params.map(p => inputRow(p, initialInput ? initialInput[p.name] : undefined)));
  const form = h('div', { class: 'run-form' }, rows.map(r => r.row));
  if (!params.length) form.append(h('div', { class: 'muted' }, 'This workflow declares no input.'));
  const extraTa = h('textarea', { class: 'mono', rows: 2, spellcheck: 'false', placeholder: 'other_param: value' });
  if (Object.keys(extra).length) extraTa.value = (await yamlSnippet(extra)).trimEnd();
  const formBox = h('div', null, form, h('details', { class: 'run-extra', open: Object.keys(extra).length > 0 }, h('summary', null, 'Other input'), extraTa));
  const yamlEd = codeEditor({ value: '', minLines: 8 });
  const yamlBox = h('div', { hidden: true }, yamlEd.el);
  let mode = 'form';

  async function collect() {
    if (mode === 'yaml') {
      const v = yamlEd.value.trim() ? await api.toJSON(yamlEd.value) : {};
      if (!isObj(v)) throw new Error('Input must be a YAML mapping');
      return v;
    }
    const input = {};
    for (const r of rows) {
      const v = await r.get();
      if (v === undefined) continue;
      if (r.p.hasDefault && JSON.stringify(v) === JSON.stringify(r.p.default)) continue;
      input[r.p.name] = v;
    }
    if (extraTa.value.trim()) Object.assign(input, await api.toJSON(extraTa.value));
    return input;
  }
  const modeSel = h('div', { class: 'btn-group' });
  for (const [k, label] of [['form', 'Form'], ['yaml', 'YAML']]) {
    modeSel.append(h('button', { type: 'button', class: k === mode ? 'on' : '', dataset: { k }, onclick: async () => {
      if (k === mode) return;
      try {
        if (k === 'yaml') {
          const v = await collect();
          yamlEd.value = Object.keys(v).length ? await yamlSnippet(v) : '';
        } else {
          const v = yamlEd.value.trim() ? await api.toJSON(yamlEd.value) : {};
          if (!isObj(v)) throw new Error('Input must be a YAML mapping');
          for (const r of rows) await r.set(v[r.p.name] !== undefined ? v[r.p.name] : r.p.hasDefault ? r.p.default : undefined);
          const rest = Object.fromEntries(Object.entries(v).filter(([n]) => !known.has(n)));
          extraTa.value = Object.keys(rest).length ? (await yamlSnippet(rest)).trimEnd() : '';
        }
      } catch (e) { toast(errMsg(e), 'error'); return; }
      mode = k;
      formBox.hidden = mode !== 'form';
      yamlBox.hidden = mode !== 'yaml';
      modeSel.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === mode));
    } }, label));
  }

  // Environment: none, a stored one, or custom variables.
  const envSel = h('select', null, h('option', { value: '' }, 'None'), h('option', { value: '__custom' }, 'Custom variables…'));
  const envEd = codeEditor({ value: isObj(pEnv) ? await yamlSnippet(pEnv) : 'key: value\n', minLines: 4 });
  const envBox = h('div', { hidden: !isObj(pEnv) }, envEd.el);
  if (isObj(pEnv)) envSel.value = '__custom';
  api.list('environments', { fields: 'name' }).then(envs => {
    if (envs.length) envSel.append(h('optgroup', { label: 'Stored environments' }, envs.map(e => h('option', { value: e.name }, e.name))));
    if (typeof pEnv === 'string') envSel.value = pEnv;
  }).catch(() => {});
  const evalEnv = h('input', { type: 'checkbox', checked: pEval !== false });
  envSel.addEventListener('change', () => { envBox.hidden = envSel.value !== '__custom'; });

  const taskSel = reverse ? h('select', null, h('option', { value: '' }, 'Pick the target task'),
    Object.keys(isObj(wf.tasks) ? wf.tasks : {}).map(t => h('option', { value: t, selected: t === pTask }, t))) : null;
  const desc = h('input', { placeholder: 'Optional description' });
  const paramsTa = h('textarea', { class: 'mono', rows: 2, spellcheck: 'false', placeholder: 'notify: [...]' });
  if (Object.keys(p0).length) paramsTa.value = (await yamlSnippet(p0)).trimEnd();

  modal({
    title: `Run ${workflowName}`,
    wide: true,
    body: [
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Input'), modeSel), formBox, yamlBox,
      taskSel ? field('Target task', taskSel, 'reverse workflow: runs this task and the tasks it requires') : null,
      h('div', { class: 'field-grid' }, field('Environment', envSel, 'read with env()'),
        h('label', { class: 'row small muted run-eval' }, evalEnv, 'Evaluate expressions in the environment')),
      envBox,
      h('details', null, h('summary', { class: 'run-adv' }, 'Advanced'),
        h('div', { class: 'run-form' }, field('Description', desc), field('Other execution params', paramsTa, 'YAML mapping')))],
    actions: [
      { label: 'Cancel' },
      { label: 'Run workflow', cls: 'primary', icon: 'play', run: async () => {
        const input = await collect();
        const missing = params.filter(p => !p.hasDefault && input[p.name] === undefined);
        if (missing.length) throw new Error(`Required input: ${missing.map(p => p.name).join(', ')}`);
        const execParams = paramsTa.value.trim() ? await api.toJSON(paramsTa.value) : {};
        if (namespace) execParams.namespace = namespace;
        if (envSel.value === '__custom') execParams.env = envEd.value.trim() ? await api.toJSON(envEd.value) : {};
        else if (envSel.value) execParams.env = envSel.value;
        if (execParams.env && !evalEnv.checked) execParams.evaluate_env = false;
        if (taskSel) {
          if (!taskSel.value) throw new Error('Pick the target task of this reverse workflow');
          execParams.task_name = taskSel.value;
        }
        const body = { input: JSON.stringify(input), params: JSON.stringify(execParams) };
        if (workflowId) body.workflow_id = workflowId; else body.workflow_name = workflowName;
        if (namespace) body.workflow_namespace = namespace;
        if (desc.value.trim()) body.description = desc.value.trim();
        const ex = await api.post('executions', body);
        toast('Execution started', 'success');
        navigate(`/executions/${ex.id}`);
      } },
    ],
  });
}
