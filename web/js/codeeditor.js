import { h } from './ui.js';

function esc(s) { return s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

function hlValue(v) {
  if (!v) return '';
  const parts = v.split(/(<%.*?%>|\{\{.*?\}\})/g);
  return parts.map((p, i) => {
    if (i % 2) return `<span class="tok-expr">${esc(p)}</span>`;
    const t = p.trim();
    if (/^(['"]).*\1$/.test(t)) return `<span class="tok-str">${esc(p)}</span>`;
    if (/^-?\d+(\.\d+)?$|^(true|false|null|~)$/i.test(t)) return `<span class="tok-num">${esc(p)}</span>`;
    return esc(p);
  }).join('');
}

function hlLine(line) {
  const m = line.match(/^(\s*)(.*)$/);
  let [, ind, rest] = m;
  let out = esc(ind);
  let comment = '';
  const ci = rest.search(/(^|\s)#/);
  if (ci >= 0) { comment = rest.slice(ci); rest = rest.slice(0, ci); }
  const dash = rest.match(/^(-\s+)(.*)$/);
  if (dash) { out += `<span class="tok-punc">${esc(dash[1])}</span>`; rest = dash[2]; }
  const kv = rest.match(/^((?:"[^"]*"|'[^']*'|[^\s:#'"][^:#]*?))(\s*:)(\s|$)(.*)$/);
  if (kv && !rest.startsWith('<%')) {
    out += `<span class="tok-key">${esc(kv[1])}</span><span class="tok-punc">${esc(kv[2])}</span>${kv[3]}${hlValue(kv[4])}`;
  } else {
    out += hlValue(rest);
  }
  if (comment) out += `<span class="tok-com">${esc(comment)}</span>`;
  return out;
}

export function codeEditor({ value = '', onChange, fill = false, readOnly = false, minLines = 6 } = {}) {
  const gutter = h('div', { class: 'gutter' });
  const pre = h('pre');
  const ta = h('textarea', { spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', readOnly });
  const scroller = h('div', { class: 'scroller' }, pre, ta);
  const root = h('div', { class: 'code-editor' + (fill ? ' fill' : '') }, gutter, scroller);
  let errLine = -1;

  function render() {
    const text = ta.value;
    const lines = text.split('\n');
    pre.innerHTML = lines.map(hlLine).join('\n') + '\n';
    const n = Math.max(lines.length, minLines);
    let g = '';
    for (let i = 1; i <= n; i++) g += (i === errLine ? `<span class="err">${i}</span>` : i) + '\n';
    gutter.innerHTML = g;
    ta.style.height = '0';
    ta.style.height = Math.max(ta.scrollHeight, n * 19 + 20) + 'px';
    ta.style.width = '0';
    ta.style.width = Math.max(ta.scrollWidth, scroller.clientWidth) + 'px';
  }

  scroller.addEventListener('scroll', () => { gutter.scrollTop = scroller.scrollTop; });
  ta.addEventListener('input', () => { render(); onChange && onChange(ta.value); });
  ta.addEventListener('keydown', e => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = ta.selectionStart, en = ta.selectionEnd;
      if (s === en && !e.shiftKey) {
        ta.setRangeText('  ', s, en, 'end');
      } else {
        const v = ta.value;
        const ls = v.lastIndexOf('\n', s - 1) + 1;
        const block = v.slice(ls, en);
        const nb = e.shiftKey ? block.replace(/^ {1,2}/gm, '') : block.replace(/^/gm, '  ');
        ta.setRangeText(nb, ls, en, 'select');
      }
      ta.dispatchEvent(new Event('input'));
    } else if (e.key === 'Enter') {
      const s = ta.selectionStart;
      const v = ta.value;
      const ls = v.lastIndexOf('\n', s - 1) + 1;
      const line = v.slice(ls, s);
      let ind = line.match(/^\s*/)[0];
      if (/:\s*$/.test(line) || /:\s*[|>][-+]?\s*$/.test(line)) ind += '  ';
      else if (/^\s*-\s*$/.test(line)) ind += '  ';
      e.preventDefault();
      ta.setRangeText('\n' + ind, s, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  });
  const ro = new ResizeObserver(() => render());
  ro.observe(scroller);

  ta.value = value;
  render();

  return {
    el: root,
    get value() { return ta.value; },
    set value(v) { ta.value = v; render(); },
    setError(line) { errLine = line; render(); },
    focus() { ta.focus(); },
  };
}
