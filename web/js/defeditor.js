import { h, btn, clear, toast, errMsg, icon, debounce } from './ui.js';
import { api } from './api.js';
import { codeEditor } from './codeeditor.js';
import { Designer } from './designer.js';
import { setLeaveGuard } from './nav.js';

export async function definitionEditor({ yaml, storageKey, lockName = false, editable = false, validatePath, onSave, crumbs, title, actions = [], extraTabs = [], wfName }) {
  let savedText = yaml;
  let text = yaml;
  let doc = await api.toJSON(yaml).catch(() => null);
  let docChanged = false;
  let dirty = false;
  let mode = doc ? 'designer' : 'yaml';

  const dirtyDot = h('span', { class: 'dirty-dot', title: 'Unsaved changes', style: { display: 'none' } });
  const setDirty = v => {
    dirty = v;
    dirtyDot.style.display = v ? '' : 'none';
    saveBtn.disabled = !v;
  };

  const makeDesigner = () => new Designer({ doc, editable, storageKey, lockName, wfName, onChange: d => { doc = d; docChanged = true; setDirty(true); } });
  let designer = doc ? makeDesigner() : null;
  // Parsed copy of the YAML being typed, for the YAQL help in the editor.
  let liveDoc = doc;
  const reparse = debounce(() => api.toJSON(text).then(d => { liveDoc = d; }).catch(() => {}), 600);
  const code = codeEditor({
    value: yaml, fill: true,
    yaql: { getDoc: () => liveDoc, getSample: () => designer && designer.sample },
    onChange: v => { text = v; setDirty(text !== savedText || docChanged); code.setError(-1); errEl.textContent = ''; reparse(); },
  });
  const errEl = h('div', { class: 'field-error', style: { padding: '0 20px' } });

  const content = h('div', { class: 'vfill' });
  const yamlPane = h('div', { class: 'vfill' }, errEl, code.el);

  async function currentYAML() {
    if (mode === 'yaml') return text;
    if (docChanged) {
      text = await api.toYAML(doc);
      docChanged = false;
      code.value = text;
      liveDoc = doc;
    }
    return text;
  }

  async function switchMode(m) {
    if (m === mode) return true;
    if (mode === 'yaml' && m === 'designer') {
      try {
        doc = await api.toJSON(text);
      } catch (e) {
        const line = (errMsg(e).match(/line (\d+)/) || [])[1];
        code.setError(line ? Number(line) : -1);
        errEl.textContent = errMsg(e);
        toast('Fix the YAML before switching to the designer', 'error');
        return false;
      }
      if (designer) designer.setDoc(doc, { keepHistory: true });
      else designer = makeDesigner();
    } else if (mode === 'designer') {
      await currentYAML();
    }
    mode = m;
    show();
    return true;
  }

  const editBtn = btn(editable ? 'Editing' : 'Edit', () => setEditable(!editable), { icon: 'edit' });
  const validateBtn = btn('Validate', async () => {
    try {
      const res = await api.postText(validatePath, await currentYAML());
      if (res.valid) toast('Definition is valid', 'success');
      else { toast(res.error || 'Invalid definition', 'error', 8000); }
    } catch (e) { toast(errMsg(e), 'error'); }
  }, { icon: 'check2' });
  const saveBtn = btn('Save', save, { icon: 'save', cls: 'primary', disabled: true, title: 'Save (Ctrl+S)' });

  function setEditable(v) {
    editable = v;
    editBtn.classList.toggle('on', v);
    editBtn.lastChild.textContent = v ? 'Editing' : 'Edit';
    editBtn.style.cssText = v ? 'background:var(--accent-soft);color:var(--accent);border-color:var(--accent)' : '';
    if (designer) designer.setEditable(v);
  }

  async function save() {
    saveBtn.disabled = true;
    try {
      const y = await currentYAML();
      await onSave(y);
      savedText = y;
      text = y;
      code.value = y;
      setDirty(false);
      toast('Saved', 'success');
    } catch (e) {
      toast(errMsg(e), 'error', 8000);
      saveBtn.disabled = false;
    }
  }

  const tabBar = h('div', { class: 'tabs' });
  const tabs = [['designer', 'Designer', 'workflow'], ['yaml', 'YAML', 'code'], ...extraTabs.map(t => [t.key, t.label, t.icon])];
  function show() {
    tabBar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === mode));
    clear(content);
    const isDef = mode === 'designer' || mode === 'yaml';
    for (const b of [editBtn, validateBtn]) b.style.display = isDef ? '' : 'none';
    editBtn.style.display = mode === 'designer' && designer ? '' : 'none';
    if (mode === 'designer') {
      if (designer) { content.append(designer.el); requestAnimationFrame(() => designer.graph.fit()); }
      else content.append(h('div', { class: 'empty-state' }, 'The definition cannot be parsed, fix it in the YAML tab.'));
    } else if (mode === 'yaml') {
      content.append(yamlPane);
      requestAnimationFrame(() => { code.cm.refresh(); code.focus(); });
    } else {
      const t = extraTabs.find(x => x.key === mode);
      t.render(content);
    }
  }
  for (const [k, label, ic] of tabs) {
    tabBar.append(h('button', { dataset: { k }, onclick: () => switchMode(k) }, icon(ic), label));
  }

  const el = h('div', { class: 'page full' },
    h('div', { class: 'topbar' },
      h('div', { class: 'title' }, h('div', { class: 'crumbs' }, crumbs), h('h1', null, title, dirtyDot)),
      h('div', { class: 'spacer' }),
      editBtn, validateBtn, saveBtn, actions),
    tabBar, content);

  setEditable(editable);
  show();
  if (yaml !== savedText) setDirty(true);

  const onKey = e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && el.isConnected) {
      e.preventDefault();
      if (dirty) save();
    }
  };
  document.addEventListener('keydown', onKey);
  setLeaveGuard(silent => {
    if (!dirty) return true;
    if (silent) return false;
    return confirm('You have unsaved changes. Leave anyway?');
  });

  return {
    el,
    get designer() { return designer; },
    getDoc: () => doc,
    currentYAML,
    switchMode,
    markDirty: () => setDirty(true),
    destroy() { document.removeEventListener('keydown', onKey); designer && designer.destroy(); },
  };
}
