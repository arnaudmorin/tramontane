// Server-side list of a Mistral collection: search, filters, paging, auto-refresh and bulk delete.
import { h, btn, table, loading, errorBox, stateLabel, toast, errMsg, confirmDialog, clear, searchBox } from '../ui.js';
import { api } from '../api.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// opts: {
//   collection, fields, sort = 'created_at', columns, onRow, empty,
//   states: [..] (state filter chips), searches: [{key, label}] (server-side "has:" search fields),
//   byId: true (a pasted UUID opens that item), baseQuery, auto: false (auto-refresh by default),
//   remove: item => Promise (enables row and bulk delete), removeLabel: item => string, limit = 50,
// }
export function listView(container, opts) {
  const { collection, columns, states = [], searches = [], limit = 50 } = opts;
  let state = '';
  let search = '';
  let field = searches[0] ? searches[0].key : null;
  let marker = null;
  const markers = [];
  let timer = null;
  let auto = !!opts.auto;
  let gen = 0;
  const selected = new Set();
  const body = h('div', { class: 'card' }, loading());
  const pager = h('div', { class: 'pager' });
  const bulk = h('div', { class: 'row bulk-bar', hidden: true });
  const bar = h('div', { class: 'row wrap' });

  if (states.length) {
    const chips = h('div', { class: 'chips' });
    for (const s of ['', ...states]) {
      chips.append(h('button', { class: 'chip' + (s === state ? ' on' : ''), dataset: { s }, onclick: () => {
        state = s;
        chips.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.s === s));
        reset();
      } }, s ? stateLabel(s) : 'All'));
    }
    bar.append(chips);
  }
  bar.append(h('div', { class: 'spacer' }));
  if (opts.autoToggle !== false) {
    bar.append(h('label', { class: 'row small muted' }, h('input', { type: 'checkbox', checked: auto, onchange: e => { auto = e.target.checked; schedule(); } }), 'Auto-refresh'));
  }
  if (searches.length > 1) {
    bar.append(h('select', { class: 'sm', onchange: e => { field = e.target.value; if (search) reset(); } },
      searches.map(s => h('option', { value: s.key }, s.label))));
  }
  if (searches.length || opts.byId) {
    const ph = [searches.length ? `Search ${searches.find(s => s.key === field).label.toLowerCase()}` : null, opts.byId ? 'or paste an ID' : null].filter(Boolean).join(', ');
    bar.append(h('div', { class: 'list-search' }, searchBox(ph + '…', v => { search = v.trim(); reset(); })));
  }
  bar.append(btn('', () => load(), { icon: 'refresh', iconOnly: true, title: 'Refresh' }));
  container.append(bar, bulk, body);

  function reset() { marker = null; markers.length = 0; selected.clear(); load(); }

  function schedule() {
    clearTimeout(timer);
    if (auto && container.isConnected) timer = setTimeout(() => load(true), 5000);
  }

  async function load(silent = false) {
    clearTimeout(timer);
    if (silent && !container.isConnected) return;
    const my = ++gen;
    if (!silent) clear(body).append(loading());
    try {
      let items, next = null;
      if (opts.byId && UUID.test(search)) {
        items = [await api.get(`${collection}/${search}`)];
      } else {
        const q = { limit, sort_keys: opts.sort || 'created_at', sort_dirs: 'desc', marker, ...(opts.baseQuery || {}) };
        if (opts.fields) q.fields = opts.fields;
        if (state) q.state = state;
        if (search && field) q[field] = 'has:' + search;
        const res = await api.page(collection, q);
        items = res.items;
        next = res.marker;
      }
      if (my !== gen) return;
      draw(items, next);
    } catch (e) {
      if (my !== gen) return;
      if (!silent) clear(body).append(errorBox(e));
    }
    schedule();
  }

  function drawBulk(items) {
    bulk.hidden = !selected.size;
    if (!selected.size) return;
    bulk.replaceChildren(h('b', null, `${selected.size} selected`), h('div', { class: 'spacer' }),
      btn('Clear', () => { selected.clear(); draw(items, lastNext); }, { cls: 'sm ghost' }),
      btn('Delete', async () => {
        const list = items.filter(i => selected.has(i.id || i.name));
        if (!await confirmDialog('Delete', `Delete ${list.length} item${list.length > 1 ? 's' : ''}?`)) return;
        const res = await Promise.allSettled(list.map(i => opts.remove(i)));
        const bad = res.filter(r => r.status === 'rejected');
        if (bad.length) toast(`${bad.length} not deleted: ${errMsg(bad[0].reason)}`, 'error', 6000);
        else toast(`${list.length} deleted`, 'success');
        selected.clear();
        load();
      }, { icon: 'trash', cls: 'sm danger' }));
  }

  let lastNext = null;
  function draw(items, next) {
    lastNext = next;
    const key = i => i.id || i.name;
    const cols = [...columns];
    if (opts.remove) {
      const all = h('input', { type: 'checkbox', checked: items.length > 0 && items.every(i => selected.has(key(i))), onchange: e => {
        items.forEach(i => (e.target.checked ? selected.add(key(i)) : selected.delete(key(i))));
        draw(items, next);
      } });
      cols.unshift({ label: all, cls: 'check', render: i => h('input', { type: 'checkbox', checked: selected.has(key(i)), onchange: e => {
        if (e.target.checked) selected.add(key(i)); else selected.delete(key(i));
        drawBulk(items);
        all.checked = items.every(x => selected.has(key(x)));
      } }) });
      cols.push({ label: '', cls: 'actions', render: i => btn('', async () => {
        if (!await confirmDialog('Delete', `Delete ${opts.removeLabel ? opts.removeLabel(i) : key(i)}?`)) return;
        try { await opts.remove(i); toast('Deleted', 'success'); load(); } catch (e) { toast(errMsg(e), 'error'); }
      }, { icon: 'trash', iconOnly: true, cls: 'sm danger', title: 'Delete' }) });
    }
    clear(body).append(table(cols, items, { onRow: opts.onRow, empty: search || state ? 'No match' : (opts.empty || 'Nothing here yet') }));
    clear(pager);
    if (markers.length || next) {
      pager.append(
        btn('Newer', () => { marker = markers.pop() || null; load(); }, { disabled: !markers.length && !marker }),
        btn('Older', () => { markers.push(marker); marker = next; load(); }, { disabled: !next }));
      body.append(pager);
    }
    drawBulk(items);
  }

  load();
  return { reload: () => load(), stop: () => clearTimeout(timer) };
}

export function pageHead(main, { title, subtitle, crumbs, actions = [] }) {
  const page = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', { class: 'title' }, crumbs ? h('div', { class: 'crumbs' }, crumbs) : null, h('h1', null, title), subtitle ? h('div', { class: 'muted small' }, subtitle) : null),
      h('div', { class: 'spacer' }), actions));
  main.append(page);
  return page;
}
