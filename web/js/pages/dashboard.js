import { h, loading, errorBox, stateBadge, stateCount, stateLabel, ago, duration, parseDate, btn, stateInfoSummary } from '../ui.js';
import { api } from '../api.js';
import { navigate } from '../nav.js';

// Success is the normal case, so it stays quiet and errors and running work lead the chart.
const COLORS = { SUCCESS: 'color-mix(in srgb, var(--success) 40%, var(--panel))', ERROR: 'var(--error)', RUNNING: 'var(--info)', PAUSED: 'var(--warning)', CANCELLED: 'var(--border-strong)', IDLE: 'var(--border-strong)' };
const fmt = n => n.toLocaleString('en-US');

function stat(label, value, href) {
  return h('a', { class: 'card stat', href, style: { color: 'inherit', textDecoration: 'none' } },
    h('div', { class: 'label' }, label), h('div', { class: 'value' }, value));
}

export async function render({ main }) {
  const page = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', { class: 'title' }, h('h1', null, 'Dashboard'), h('div', { class: 'muted small' }, 'Activity of the last 24 hours and recent executions')),
      h('div', { class: 'spacer' }),
      btn('New workflow', () => navigate('/workflows/new'), { icon: 'plus', cls: 'primary' })),
    loading());
  main.append(page);

  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 19);
  let wfs, wbs, crons, recent, day;
  try {
    [wfs, wbs, crons, recent, day] = await Promise.all([
      api.list('workflows', { fields: 'name' }, 5000),
      api.list('workbooks', { fields: 'name' }, 2000).catch(() => []),
      api.list('cron_triggers', { fields: 'name' }, 2000).catch(() => []),
      api.get('executions', { limit: 12, sort_keys: 'created_at', sort_dirs: 'desc', fields: 'workflow_name,state,created_at,updated_at,state_info' }).then(r => r.executions),
      api.list('executions', { fields: 'state,created_at,workflow_name', created_at: `gte:${since}`, sort_keys: 'created_at', sort_dirs: 'desc' }, 5000),
    ]);
  } catch (e) {
    page.lastChild.replaceWith(errorBox(e));
    return;
  }

  const byState = {};
  for (const e of day) byState[e.state] = (byState[e.state] || 0) + 1;
  const running = byState.RUNNING || 0;
  const done = (byState.SUCCESS || 0) + (byState.ERROR || 0);
  const successRate = done ? Math.round(100 * (byState.SUCCESS || 0) / done) + '%' : '—';

  const buckets = Array.from({ length: 24 }, () => ({}));
  const now = Date.now();
  for (const e of day) {
    const d = parseDate(e.created_at);
    if (!d) continue;
    const i = 23 - Math.floor((now - d) / 3600000);
    if (i >= 0 && i < 24) buckets[i][e.state] = (buckets[i][e.state] || 0) + 1;
  }
  const max = Math.max(1, ...buckets.map(b => Object.values(b).reduce((a, c) => a + c, 0)));
  const bars = h('div', { class: 'sparkbars' }, buckets.map((b, i) => {
    const total = Object.values(b).reduce((a, c) => a + c, 0);
    const hour = new Date(now - (23 - i) * 3600000);
    const bar = h('div', { class: 'bar', title: `${hour.getHours()}:00 — ${total} execution(s)\n` + Object.entries(b).map(([s, c]) => `${stateLabel(s)}: ${c}`).join('\n'), style: { height: Math.max(2, 100 * total / max) + '%' } });
    for (const s of ['SUCCESS', 'ERROR', 'RUNNING', 'PAUSED', 'CANCELLED', 'IDLE']) {
      if (b[s]) bar.append(h('div', { style: { height: (100 * b[s] / total) + '%', background: COLORS[s] } }));
    }
    return bar;
  }));

  const top = {};
  for (const e of day) {
    const t = top[e.workflow_name] || (top[e.workflow_name] = { total: 0, error: 0 });
    t.total++;
    if (e.state === 'ERROR') t.error++;
  }
  const topList = Object.entries(top).sort((a, b) => b[1].total - a[1].total).slice(0, 6);

  const stateBar = h('div', { class: 'statebar' }, Object.entries(byState).map(([s, c]) => h('div', { title: `${stateLabel(s)}: ${c}`, style: { width: (100 * c / day.length) + '%', background: COLORS[s] || 'var(--fg-3)' } })));

  page.lastChild.replaceWith(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '20px' } },
    h('div', { class: 'cards' },
      stat('Workflows', fmt(wfs.length), '#/workflows'),
      stat('Workbooks', fmt(wbs.length), '#/workbooks'),
      stat('Cron triggers', fmt(crons.length), '#/cron-triggers'),
      stat('Running now', fmt(running), '#/executions'),
      stat('Executions, 24h', day.length >= 5000 ? '5,000+' : fmt(day.length), '#/executions'),
      stat('Success rate, 24h', successRate, '#/executions')),
    h('div', { class: 'grid-2' },
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', null, 'Executions per hour'), h('div', { class: 'spacer' }),
          h('div', { class: 'legend-row' }, ['SUCCESS', 'ERROR', 'RUNNING'].map(s => h('span', null, h('i', { style: { background: COLORS[s] } }), stateLabel(s))))),
        h('div', { class: 'card-body', style: { display: 'flex', flexDirection: 'column', gap: '16px', padding: '20px' } },
          h('div', null, bars, h('div', { class: 'spark-axis' }, h('span', null, '24h ago'), h('span', null, '12h ago'), h('span', null, 'Now'))),
          day.length ? stateBar : h('div', { class: 'muted small' }, 'No executions in the last 24 hours'),
          h('div', { class: 'chips' }, Object.entries(byState).sort((a, b) => b[1] - a[1]).map(([s, c]) => stateCount(s, c))))),
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', null, 'Most active workflows, 24h')),
        h('div', { class: 'card-body', style: { display: 'flex', flexDirection: 'column', gap: '12px', padding: '20px' } },
          topList.length ? topList.map(([name, t]) => h('div', { class: 'row' },
            h('span', { class: 'grow ellipsis' }, name),
            t.error ? h('span', { class: 'badge ERROR' }, `${t.error} failed`) : null,
            h('span', { style: { fontWeight: 500, fontVariantNumeric: 'tabular-nums', minWidth: '32px', textAlign: 'right' } }, fmt(t.total)))) : h('div', { class: 'muted small' }, 'Nothing yet')))),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', null, 'Recent executions'), h('div', { class: 'spacer' }), h('a', { href: '#/executions', class: 'small' }, 'View all')),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('tbody', null, recent.length ? recent.map(e => h('tr', { class: 'clickable', onclick: () => navigate(`/executions/${e.id}`) },
          h('td', { style: { width: '120px' } }, stateBadge(e.state)),
          h('td', null, h('span', { style: { fontWeight: 500 } }, e.workflow_name), e.state_info && e.state === 'ERROR' ? h('div', { class: 'muted small ellipsis', style: { maxWidth: '600px' }, title: e.state_info }, stateInfoSummary(e.state_info)) : null),
          h('td', { class: 'muted' }, ago(e.created_at)),
          h('td', { class: 'muted' }, duration(e.created_at, e.state === 'RUNNING' ? null : e.updated_at)))) :
          h('tr', null, h('td', { class: 'empty' }, 'No executions yet'))))))));
}
