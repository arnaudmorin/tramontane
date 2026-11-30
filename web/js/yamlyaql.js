// YAQL completion and checks inside the YAML editor (CodeMirror).
import { h } from './ui.js';
import { isObj } from './wfmodel.js';
import { buildScope, complete, lintValue, loadDocs } from './yaql/mistral.js';
import { KIND } from './exprfield.js';

const CM = window.CodeMirror;
const KEY = /^(\s*)((?:-\s+)*)(?:"([^"]+)"|'([^']+)'|([^\s#'"][^:#]*?))\s*:(?:\s|$)/;

function lineInfo(text) {
  if (!text.trim() || /^\s*#/.test(text)) return null;
  const m = text.match(KEY);
  const indent = text.match(/^\s*/)[0].length;
  const dash = /^\s*-(\s|$)/.test(text);
  return { indent, dash, keyCol: m ? m[1].length + m[2].length : indent, key: m ? (m[3] ?? m[4] ?? m[5]).trim() : null };
}

// Keys from the document root down to the given line, from the indentation.
export function yamlPath(getLine, lineNo) {
  const own = lineInfo(getLine(lineNo));
  if (!own) return [];
  const path = own.key ? [own.key] : [];
  let cur = own.indent;
  let curDash = own.dash;
  for (let i = lineNo - 1; i >= 0 && cur > 0; i--) {
    const l = lineInfo(getLine(i));
    if (!l) continue;
    if (l.indent < cur || (curDash && !l.dash && l.indent === cur)) {
      // "- a: 1" followed by "  b: 2": b is a sibling of a in the same list item.
      if (l.key && !(l.dash && l.keyCol === cur && !curDash)) path.unshift(l.key);
      cur = l.indent;
      curDash = l.dash;
    }
  }
  return path;
}

const WHERE = {
  input: 'input', publish: 'publish', 'publish-on-error': 'publish', 'publish-on-skip': 'publish',
  'on-success': 'transition', 'on-error': 'transition', 'on-complete': 'transition', 'on-skip': 'transition',
  'with-items': 'loop', retry: 'policy', timeout: 'policy', 'wait-before': 'policy', 'wait-after': 'policy',
  'pause-before': 'policy', concurrency: 'policy', 'fail-on': 'policy', 'safe-rerun': 'policy', 'keep-result': 'policy',
};

// Workflow, task and kind of field an expression at this path belongs to.
export function exprContext(doc, path) {
  if (!isObj(doc)) return null;
  let p = path;
  let wfs = doc;
  if (p[0] === 'workflows' && isObj(doc.workflows)) { wfs = doc.workflows; p = p.slice(1); }
  const wf = wfs[p[0]];
  if (!isObj(wf) || ['version', 'name', 'description', 'tags', 'actions'].includes(p[0])) return null;
  if (p[1] === 'tasks' && p[2]) {
    const where = p.includes('publish') ? 'publish' : (WHERE[p[3]] || 'input');
    return { wf, task: p[2], where };
  }
  if (p[1] === 'task-defaults') return { wf, task: null, where: WHERE[p[2]] || 'input' };
  if (p[1] === 'output' || p[1] === 'output-on-error') return { wf, task: null, where: 'output' };
  return { wf, task: null, where: 'input' };
}

export function yaqlSupport(cm, { getDoc, getSample }) {
  loadDocs();
  const getLine = i => cm.getLine(i) || '';
  const ctxAt = line => {
    const c = exprContext(getDoc(), yamlPath(getLine, line));
    return c ? { ...c, scope: buildScope(c.wf, c.task, c.where) } : null;
  };
  const inExpr = (line, ch) => {
    const before = getLine(line).slice(0, ch);
    const open = before.lastIndexOf('<%');
    return open >= 0 && before.indexOf('%>', open) < 0;
  };

  const hint = c => {
    const cur = c.getCursor();
    if (!inExpr(cur.line, cur.ch)) return null;
    const ctx = ctxAt(cur.line);
    if (!ctx) return null;
    const store = getSample && getSample();
    const sample = store && store.sample ? { evaluate: e => store.evalExpr(e, ctx.task, ctx.scope) } : null;
    let r = null;
    try { r = complete(getLine(cur.line), cur.ch, ctx.scope, sample); } catch { r = null; }
    if (!r || !r.items.length) return null;
    const list = r.items.map(it => ({
      text: it.insert,
      item: it,
      render: el => el.append(h('span', { class: 'ac-kind k-' + it.kind }, KIND[it.kind] || '·'), h('span', { class: 'ac-label' }, it.label), h('span', { class: 'ac-detail' }, it.detail || '')),
    }));
    const res = { list, from: CM.Pos(cur.line, r.from), to: CM.Pos(cur.line, r.to) };
    CM.on(res, 'select', (sel, el) => {
      const hints = el.closest('.CodeMirror-hints');
      let docEl = hints && hints.nextElementSibling && hints.nextElementSibling.classList.contains('cm-hint-doc') ? hints.nextElementSibling : null;
      if (!sel.item.doc) { docEl && docEl.remove(); return; }
      if (!docEl && hints) { docEl = h('div', { class: 'cm-hint-doc ac-doc' }); hints.after(docEl); }
      if (docEl) {
        docEl.textContent = sel.item.doc;
        const r2 = hints.getBoundingClientRect();
        docEl.style.left = Math.min(r2.right + 4, window.innerWidth - 320) + 'px';
        docEl.style.top = r2.top + 'px';
      }
    });
    CM.on(res, 'close', () => document.querySelectorAll('.cm-hint-doc').forEach(e => e.remove()));
    return res;
  };
  const showHint = () => cm.showHint({ hint, completeSingle: false, closeCharacters: /[\s()[\]{};>,]/ });

  cm.addKeyMap({ 'Ctrl-Space': showHint });
  cm.on('inputRead', (c, change) => {
    const typed = change.text.join('');
    const cur = c.getCursor();
    // "<%" gets its closing "%>".
    if (typed === '%' && getLine(cur.line).slice(cur.ch - 2, cur.ch) === '<%' && !getLine(cur.line).slice(cur.ch).trimStart().startsWith('%>')) {
      c.replaceRange('  %>', cur);
      c.setCursor(CM.Pos(cur.line, cur.ch + 1));
      return;
    }
    if (c.state.completionActive) return;
    if (/^[\w$.('"]$/.test(typed) && inExpr(cur.line, cur.ch)) showHint();
  });

  cm.setOption('lint', {
    delay: 400,
    getAnnotations: text => {
      const out = [];
      const lines = text.split('\n');
      const doc = getDoc();
      if (!doc) return out;
      const scopes = new Map();
      lines.forEach((line, i) => {
        // Task and workflow names with spaces or "=" cannot be used in transitions.
        const k = lineInfo(line);
        if (k && k.key && /[\s=]/.test(k.key) && /:\s*(#.*)?$/.test(line)) {
          const p = yamlPath(n => lines[n] || '', i);
          const q = p[0] === 'workflows' ? p.slice(1) : p;
          const topLevel = p[0] === 'workflows' ? p.length === 2 : p.length === 1;
          const what = q.length === 3 && q[1] === 'tasks' ? 'Task' : topLevel && !['version', 'name', 'description', 'tags', 'workflows', 'actions'].includes(q[0]) ? 'Workflow' : null;
          if (what) {
            out.push({
              from: CM.Pos(i, k.keyCol), to: CM.Pos(i, k.keyCol + k.key.length), severity: 'error',
              message: `${what} names cannot contain spaces: Mistral would read "${k.key}" as "${k.key.split(/[\s=]/)[0]}" with input. Use ${k.key.replace(/[\s=]+/g, '_')}`,
            });
          }
        }
        if (line.indexOf('<%') < 0 || line.split('<%').length !== line.split('%>').length) return;
        if (!scopes.has(i)) {
          const c = exprContext(doc, yamlPath(n => lines[n] || '', i));
          scopes.set(i, c ? buildScope(c.wf, c.task, c.where) : null);
        }
        const scope = scopes.get(i);
        if (!scope) return;
        let diags = [];
        try { diags = lintValue(line, scope); } catch { diags = []; }
        for (const d of diags) {
          out.push({
            from: CM.Pos(i, d.pos), to: CM.Pos(i, Math.max(d.end, d.pos + 1)),
            severity: d.severity === 'error' ? 'error' : 'warning',
            message: d.fix !== undefined ? `${d.message} (use ${d.fix.trim()})` : d.message,
          });
        }
      });
      return out;
    },
  });
}
