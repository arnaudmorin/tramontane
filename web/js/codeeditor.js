// YAML editor on top of CodeMirror 5 (web/vendor/codemirror, loaded as classic scripts).
import { h } from './ui.js';
import { yaqlSupport } from './yamlyaql.js';

const CM = window.CodeMirror;

// YAML with <% %> and {{ }} expressions highlighted on top.
if (CM && !CM.modes['yaml-mistral']) {
  CM.defineMode('yaml-mistral', config => CM.overlayMode(CM.getMode(config, 'yaml'), {
    token(stream) {
      if (stream.match('<%')) { while (!stream.eol() && !stream.match('%>', true)) stream.next(); return 'yaql'; }
      if (stream.match('{{')) { while (!stream.eol() && !stream.match('}}', true)) stream.next(); return 'yaql'; }
      while (stream.next() != null && !stream.match(/^(<%|\{\{)/, false)) { /* skip */ }
      return null;
    },
  }));
}

// opts.yaql: { getDoc: () => parsed document, getSample: () => SampleStore } enables YAQL help.
export function codeEditor({ value = '', onChange, fill = false, readOnly = false, minLines = 6, yaql = null } = {}) {
  const root = h('div', { class: 'code-editor' + (fill ? ' fill' : '') });
  const cm = CM(root, {
    value,
    mode: 'yaml-mistral',
    lineNumbers: true,
    readOnly,
    indentUnit: 2,
    tabSize: 2,
    smartIndent: true,
    lineWrapping: false,
    matchBrackets: true,
    styleActiveLine: !readOnly,
    viewportMargin: fill ? 10 : Infinity,
    gutters: yaql ? ['CodeMirror-linenumbers', 'CodeMirror-lint-markers'] : ['CodeMirror-linenumbers'],
    extraKeys: {
      Tab: c => (c.somethingSelected() ? c.indentSelection('add') : c.replaceSelection('  ', 'end')),
      'Shift-Tab': c => c.indentSelection('subtract'),
      'Ctrl-/': c => c.toggleComment(),
      'Cmd-/': c => c.toggleComment(),
      Enter: c => {
        const cur = c.getCursor();
        const line = c.getLine(cur.line).slice(0, cur.ch);
        let ind = line.match(/^\s*/)[0];
        if (/:\s*([|>][-+]?)?\s*$/.test(line) || /^\s*-\s*$/.test(line)) ind += '  ';
        c.replaceSelection('\n' + ind, 'end');
      },
    },
  });
  if (!fill) root.style.setProperty('--cm-min-height', `${minLines * 19 + 20}px`);
  let errLine = null;
  let silent = false;
  cm.on('change', () => {
    if (errLine !== null) { cm.removeLineClass(errLine, 'background', 'cm-err-line'); errLine = null; }
    if (!silent && onChange) onChange(cm.getValue());
  });
  if (yaql && !readOnly) yaqlSupport(cm, yaql);
  // CodeMirror measures itself: refresh when the element is shown or resized.
  const ro = new ResizeObserver(() => cm.refresh());
  ro.observe(root);

  return {
    el: root,
    cm,
    get value() { return cm.getValue(); },
    set value(v) {
      if (v === cm.getValue()) return;
      silent = true;
      const scroll = cm.getScrollInfo();
      cm.setValue(v);
      cm.scrollTo(scroll.left, scroll.top);
      silent = false;
    },
    setError(line) {
      if (errLine !== null) cm.removeLineClass(errLine, 'background', 'cm-err-line');
      errLine = null;
      if (line > 0 && line <= cm.lineCount()) {
        errLine = cm.addLineClass(line - 1, 'background', 'cm-err-line');
        cm.scrollIntoView({ line: line - 1, ch: 0 }, 80);
      }
    },
    focus() { cm.focus(); },
  };
}
