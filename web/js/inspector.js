// Inspector docked on the right of the designer, with tabs and a resizable width.
import { h, icon } from './ui.js';

const STORE = 'tramontane:inspector';

function load() {
  try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { return {}; }
}
function save(v) {
  try { localStorage.setItem(STORE, JSON.stringify(v)); } catch {}
}

// view: {kind, key, title, sub, actions, tabs: [{key, label, icon, badge, badgeCls, render}], body}
export class InspectorPanel {
  constructor() {
    const st = load();
    this.state = { w: typeof st.w === 'number' ? st.w : 400, tabs: st.tabs || {} };
    this.titleEl = h('div', { class: 'ip-title' });
    this.actionsEl = h('div', { class: 'ip-actions' });
    this.head = h('div', { class: 'ip-head' }, this.titleEl, this.actionsEl);
    this.tabsEl = h('div', { class: 'ip-tabs' });
    this.body = h('div', { class: 'ip-body' });
    this.handle = h('div', { class: 'ip-resize', title: 'Drag to resize' });
    this.el = h('div', { class: 'inspector' }, this.handle, this.head, this.tabsEl, this.body);
    this.el.style.width = this.state.w + 'px';
    this.view = null;
    this.resizable();
  }

  persist() { save({ w: this.state.w, tabs: this.state.tabs }); }

  resizable() {
    this.handle.addEventListener('mousedown', e => {
      e.preventDefault();
      const sx = e.clientX, w0 = this.el.offsetWidth;
      document.body.classList.add('resizing');
      const move = ev => {
        this.state.w = Math.max(320, Math.min(window.innerWidth * 0.6, w0 + sx - ev.clientX));
        this.el.style.width = this.state.w + 'px';
      };
      const up = () => {
        document.body.classList.remove('resizing');
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        this.persist();
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
    this.handle.addEventListener('dblclick', () => { this.state.w = 400; this.el.style.width = '400px'; this.persist(); });
  }

  show(view) {
    const sameView = this.view && this.view.key === view.key;
    const scroll = sameView ? this.body.scrollTop : 0;
    this.view = view;
    this.titleEl.replaceChildren(h('div', { class: 'ip-name ellipsis' }, view.title), view.sub ? h('div', { class: 'ip-sub ellipsis' }, view.sub) : null);
    this.actionsEl.replaceChildren(...(view.actions || []).filter(Boolean));
    this.tabsEl.replaceChildren();
    this.body.replaceChildren();
    if (view.tabs && view.tabs.length) {
      let active = this.state.tabs[view.kind];
      if (!view.tabs.some(t => t.key === active)) active = view.tabs[0].key;
      const draw = key => {
        this.tabsEl.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === key));
        const tab = view.tabs.find(t => t.key === key);
        this.body.replaceChildren(...[].concat(tab.render()).filter(Boolean));
      };
      for (const t of view.tabs) {
        this.tabsEl.append(h('button', { type: 'button', dataset: { k: t.key }, onclick: () => { this.state.tabs[view.kind] = t.key; this.persist(); draw(t.key); this.body.scrollTop = 0; } },
          t.icon ? icon(t.icon) : null, t.label, t.badge ? h('span', { class: 'ip-badge' + (t.badgeCls ? ' ' + t.badgeCls : '') }, t.badge) : null));
      }
      this.tabsEl.style.display = '';
      draw(active);
    } else {
      this.tabsEl.style.display = 'none';
      this.body.append(...[].concat(view.body || []).filter(Boolean));
    }
    if (sameView) this.body.scrollTop = scroll;
  }
}
