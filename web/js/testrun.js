// Runs a single action from the designer with test input, and feeds its result to the previews.
import { h, icon, modal, loading, errorBox, jsonBlock, stateBadge, toast, errMsg, jsonHTML } from './ui.js';
import { api } from './api.js';
import { isObj } from './wfmodel.js';
import { hasExpression, evaluateDeep, evaluateTemplate } from './yaql/mistral.js';

export const READ_ONLY = /^std\.(echo|noop|js|javascript|sleep)$|\.(\w+_)?(list|get|show|find|search|describe|query)(_\w+)?$/;

const deepHasExpr = v => (typeof v === 'string' ? hasExpression(v) : Array.isArray(v) ? v.some(deepHasExpr) : isObj(v) ? Object.values(v).some(deepHasExpr) : false);
const yamlKey = k => (/^[A-Za-z_][\w-]*$/.test(k) ? k : JSON.stringify(k));

// Input of the task with expressions replaced by preview values, as editable YAML.
function prefill({ input, params, sample, taskName, scope }) {
  const lines = [];
  const ctx = sample.sample ? sample.context(taskName, scope) : null;
  const keys = [...new Set([...params.filter(p => p.required).map(p => p.name), ...Object.keys(input)])];
  for (const k of keys) {
    const v = input[k];
    if (v === undefined) { lines.push(`# required`, `${yamlKey(k)}: `); continue; }
    if (!deepHasExpr(v)) { lines.push(`${yamlKey(k)}: ${JSON.stringify(v)}`); continue; }
    const src = typeof v === 'string' ? v : JSON.stringify(v);
    try {
      if (!ctx) throw new Error('no preview data');
      const r = evaluateDeep(v, ctx.data, ctx);
      lines.push(`# ${src}`, `${yamlKey(k)}: ${JSON.stringify(r === undefined ? null : r)}`);
    } catch (e) {
      lines.push(`# ${src}  ->  ${ctx ? errMsg(e) : 'no preview data'}: put a test value`, `${yamlKey(k)}: `);
    }
  }
  return lines.join('\n');
}

const parseOut = v => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };

// Runs an action outside any workflow and waits for its result, polling when Mistral does not wait.
export async function executeAction(name, input, { alive = () => true, onWait } = {}) {
  const t0 = Date.now();
  let r = await api.post('action_executions', { name, input: JSON.stringify(input || {}), params: JSON.stringify({ run_sync: true, save_result: true }) });
  while (['RUNNING', 'IDLE', 'PAUSED'].includes(r.state) && alive() && Date.now() - t0 < 10 * 60000) {
    onWait && onWait(Math.round((Date.now() - t0) / 1000));
    await new Promise(res => setTimeout(res, 2000));
    r = await api.get(`action_executions/${r.id}`);
  }
  const o = parseOut(r.output);
  return { ...r, raw: o, result: isObj(o) && 'result' in o ? o.result : o, secs: ((Date.now() - t0) / 1000).toFixed(1) };
}

export function resultView(r) {
  return [
    h('div', { class: 'row' }, h('b', null, 'Result'), stateBadge(r.state), h('span', { class: 'muted small' }, `${r.secs}s`), h('span', { class: 'spacer' }),
      h('a', { href: `#/action-executions/${r.id}`, class: 'mono small muted' }, r.id)),
    r.state === 'SUCCESS' ? jsonBlock(r.result) : h('div', { class: 'error-box' }, r.state_info || JSON.stringify(r.raw)),
  ];
}

export function testRunAction({ action, input = {}, params = [], taskName, task, sample, scope, publishScope }) {
  const readOnly = READ_ONLY.test(action);
  const inputTa = h('textarea', { class: 'yaml-ta tr-input', rows: 10, spellcheck: 'false' });
  inputTa.value = prefill({ input, params, sample, taskName, scope });
  const fakeTa = h('textarea', { class: 'yaml-ta', rows: 8, spellcheck: 'false', placeholder: '{"id": "abc", "name": "my-server"}' });
  const out = h('div', { class: 'tr-out' });
  const pubBox = h('div', { class: 'tr-pub' });

  const showPublish = () => {
    const pub = isObj(task.publish) ? task.publish : null;
    pubBox.replaceChildren();
    if (!pub || !Object.keys(pub).length) return null;
    const c = sample.context(taskName, publishScope);
    const values = {};
    const rows = Object.entries(pub).map(([k, v]) => {
      let val, err;
      try { val = hasExpression(v) ? evaluateTemplate(String(v), c.data, c) : v; values[k] = val; } catch (e) { err = errMsg(e); }
      return h('div', { class: 'tr-pub-row' }, h('b', { class: 'mono' }, k),
        err ? h('div', { class: 'error-box' }, err) : h('pre', { class: 'json', html: jsonHTML(val === undefined ? null : val) }));
    });
    pubBox.append(h('h4', null, 'Publish with this result'), ...rows);
    return values;
  };
  const useResult = (result, how) => {
    sample.mock(taskName, result);
    const published = showPublish();
    if (published) sample.mock(taskName, result, published);
    toast(`Previews now use this ${how} as the result of ${taskName}`, 'success', 3000);
  };

  const run = async () => {
    let inp = {};
    try { inp = inputTa.value.trim() ? await api.toJSON(inputTa.value) : {}; } catch (e) { out.replaceChildren(errorBox(`Input is not valid YAML: ${errMsg(e)}`)); return; }
    const missing = params.filter(p => p.required && (inp == null || inp[p.name] === undefined || inp[p.name] === null || inp[p.name] === ''));
    if (missing.length) { out.replaceChildren(errorBox(`Missing required input: ${missing.map(p => p.name).join(', ')}`)); return; }
    out.replaceChildren(loading(`Running ${action}…`));
    pubBox.replaceChildren();
    try {
      const r = await executeAction(action, inp, { alive: () => out.isConnected, onWait: secs => out.replaceChildren(loading(`Waiting for ${action}… ${secs}s`)) });
      out.replaceChildren(...resultView(r));
      if (r.state === 'SUCCESS') useResult(r.result, 'test result');
    } catch (e) { out.replaceChildren(errorBox(e)); }
  };

  const fake = h('details', { class: 'tr-fake' }, h('summary', null, 'Or type a fake result, without running anything'),
    h('div', { class: 'muted small' }, 'JSON or YAML. It becomes task().result in the previews.'), fakeTa,
    h('button', { type: 'button', class: 'sm', onclick: async () => {
      try { useResult(fakeTa.value.trim() ? await api.toJSON(fakeTa.value) : null, 'fake result'); out.replaceChildren(); } catch (e) { toast(`Not valid JSON or YAML: ${errMsg(e)}`, 'error'); }
    } }, 'Use as result'));

  modal({
    title: `Test ${action}`,
    wide: true,
    body: [
      readOnly
        ? h('div', { class: 'muted small' }, 'Runs the action once on its own, outside any workflow, with the input below.')
        : h('div', { class: 'tr-warn' }, icon('alert'), h('span', null, h('b', null, 'This really runs the action. '), 'It may create, change or delete resources. Use test values, or type a fake result below instead.')),
      h('label', { class: 'field' }, h('span', null, 'Input', h('span', { class: 'hint' }, ' — YAML, expressions resolved with the preview data')), inputTa),
      out, pubBox, fake,
    ],
    actions: [{ label: 'Close' }, { label: 'Run', cls: 'primary', icon: 'play', run: async () => { await run(); return false; } }],
  });
}
