import { h, icon, btn, table, searchBox, loading, errorBox, fmtDate, toast, errMsg, confirmDialog, clear, modal, fuzzyFilter, highlight } from '../ui.js';
import { kvEditor, parseSpec, parseDoc, docText, docNotes } from '../kveditor.js';
import { executeAction, resultView, READ_ONLY } from '../testrun.js';
import { isObj } from '../wfmodel.js';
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
      { label: 'Name', render: a => h('div', null, h('b', { class: 'mono' }, highlight(a.name, a._pos)), a.description ? h('div', { class: 'muted small ellipsis', style: { maxWidth: '520px' } }, parseDoc(a.description).summary) : null) },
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

// Runs an action on its own. The form comes from its signature and docstring.
export function runAction(a, preset) {
  const spec = parseSpec(a.input);
  const doc = parseDoc(a.description);
  for (const p of spec.params) p.description = doc.params[p.name];
  let value = isObj(preset) ? { ...preset } : undefined;
  const result = h('div', { class: 'tr-out' });
  const readOnly = READ_ONLY.test(a.name);
  modal({
    title: `Run ${a.name}`,
    wide: true,
    body: [
      doc.summary ? h('div', { class: 'muted small' }, ...docText(doc.summary)) : null,
      readOnly ? null : h('div', { class: 'tr-warn' }, icon('alert'), h('span', null, h('b', null, 'This really runs the action. '), 'It may create, change or delete resources.')),
      h('div', { class: 'field' }, h('span', null, 'Input'), kvEditor({
        value, params: spec.params, allowExtra: spec.extra || !spec.params.length, keyPlaceholder: 'parameter',
        valuePlaceholder: 'value, JSON for lists and maps', emptyText: 'This action takes no parameters', onChange: v => { value = v; },
      })),
      result],
    actions: [
      { label: 'Close' },
      { label: 'Run', cls: 'primary', icon: 'play', run: async () => {
        const inp = value || {};
        const missing = spec.params.filter(p => p.required && (inp[p.name] === undefined || inp[p.name] === ''));
        if (missing.length) { result.replaceChildren(errorBox(`Missing required input: ${missing.map(p => p.name).join(', ')}`)); return false; }
        result.replaceChildren(loading('Running…'));
        try {
          const r = await executeAction(a.name, inp, { alive: () => result.isConnected, onWait: secs => result.replaceChildren(loading(`Waiting for the result… ${secs}s`)) });
          result.replaceChildren(...resultView(r));
        } catch (e) { result.replaceChildren(errorBox(e)); }
        return false;
      } },
    ],
  });
}

function paramTable(spec, doc) {
  if (!spec.params.length) return h('div', { class: 'muted' }, spec.extra ? 'Takes any parameter.' : 'This action takes no parameters.');
  const rows = spec.params.map(p => {
    const { text, notes } = docNotes(doc.params[p.name]);
    return h('tr', null,
      h('td', null, h('span', { class: 'mono' }, p.name), p.required ? h('span', { class: 'req-star', title: 'required' }, '*') : null),
      h('td', { class: 'mono small' }, p.required ? h('span', { class: 'badge ERROR' }, 'required') : (p.default === '' ? '""' : p.default)),
      h('td', { class: 'pdoc' }, text ? docText(text) : h('span', { class: 'muted' }, '—'), notes.map(n => h('span', { class: 'kv-note' }, n))));
  });
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table param-table' },
    h('thead', null, h('tr', null, h('th', null, 'Parameter'), h('th', null, 'Default'), h('th', null, 'Description'))), h('tbody', null, rows)),
    spec.extra ? h('div', { class: 'muted small', style: { padding: '8px 12px' } }, 'Also accepts other parameters.') : null);
}

function taskExample(a, spec) {
  const req = spec.params.filter(p => p.required);
  const lines = ['my_task:', `  action: ${a.name}`];
  if (req.length) lines.push('  input:', ...req.map(p => `    ${p.name}: <% $.${p.name} %>`));
  lines.push('  publish:', '    result: <% task().result %>');
  return lines.join('\n') + '\n';
}

export async function renderDetail({ main, id }) {
  main.append(loading());
  let a;
  try { a = await api.get(`actions/${encodeURIComponent(id)}`); } catch (e) { clear(main).append(h('div', { class: 'page' }, errorBox(e))); return; }
  const spec = parseSpec(a.input);
  const doc = parseDoc(a.description);
  const more = [...doc.details.map(d => h('p', null, ...docText(d))), doc.returns ? h('p', null, h('b', null, 'Returns: '), ...docText(doc.returns)) : null].filter(Boolean);
  const page = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', { class: 'title' }, h('div', { class: 'crumbs' }, h('a', { href: '#/actions' }, 'Actions')), h('h1', { class: 'mono' }, a.name),
        doc.summary ? h('div', { class: 'muted' }, ...docText(doc.summary)) : null),
      h('div', { class: 'spacer' }),
      btn('Run', () => runAction(a), { icon: 'play', cls: 'primary' }),
      !a.is_system ? btn('Edit', () => createAction(() => navigate(`/actions/${encodeURIComponent(a.name)}?t=${Date.now()}`), a.definition, a), { icon: 'edit' }) : null,
      !a.is_system ? btn('', async () => {
        if (!await confirmDialog('Delete action', `Delete action "${a.name}"?`)) return;
        try { await api.del(`actions/${encodeURIComponent(a.name)}`, { namespace: a.namespace || undefined }); invalidateCaches(); toast('Deleted', 'success'); navigate('/actions'); } catch (e) { toast(errMsg(e), 'error'); }
      }, { icon: 'trash', iconOnly: true, cls: 'danger' }) : null),
    more.length ? h('div', { class: 'card card-body ref-desc' }, more) : null,
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Parameters'), h('span', { class: 'muted small' }, `${spec.params.filter(p => p.required).length} required, ${spec.params.length} in all`)), paramTable(spec, doc)),
    h('div', { class: 'grid-2' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Use it in a task')), codeEditor({ value: taskExample(a, spec), readOnly: true, minLines: 4 }).el),
      h('div', { class: 'card card-body' }, h('dl', { class: 'kv' },
        h('dt', null, 'Type'), h('dd', null, a.is_system ? 'System action' : 'Ad-hoc action'),
        h('dt', null, 'Namespace'), h('dd', null, a.namespace || '—'),
        h('dt', null, 'Scope'), h('dd', null, a.scope || '—'),
        h('dt', null, 'Tags'), h('dd', null, (a.tags || []).join(', ') || '—'),
        h('dt', null, 'Created'), h('dd', null, fmtDate(a.created_at)),
        h('dt', null, 'Updated'), h('dd', null, fmtDate(a.updated_at))))),
    a.definition ? h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Definition')), codeEditor({ value: a.definition, readOnly: true }).el) : null);
  clear(main).append(page);
}
