import { h, icon, clear, toast, errMsg, btn, loading } from './ui.js';
import { api, setUnauthorizedHandler } from './api.js';
import { setLeaveGuard, getLeaveGuard } from './nav.js';
import * as dashboard from './pages/dashboard.js';
import * as workflows from './pages/workflows.js';
import * as workflow from './pages/workflow.js';
import * as workbooks from './pages/workbooks.js';
import * as executions from './pages/executions.js';
import * as execution from './pages/execution.js';
import * as actions from './pages/actions.js';
import * as misc from './pages/misc.js';

const NAV = [
  ['Overview'],
  ['#/', 'Dashboard', 'dashboard'],
  ['Design'],
  ['#/workflows', 'Workflows', 'workflow'],
  ['#/workbooks', 'Workbooks', 'book'],
  ['#/actions', 'Actions', 'bolt'],
  ['Runtime'],
  ['#/executions', 'Executions', 'play'],
  ['#/tasks', 'Tasks', 'layers'],
  ['#/action-executions', 'Action executions', 'list'],
  ['#/cron-triggers', 'Cron triggers', 'clock'],
  ['#/environments', 'Environments', 'globe'],
];

const ROUTES = [
  [/^\/$/, dashboard.render],
  [/^\/workflows$/, workflows.render],
  [/^\/workflows\/new$/, p => workflow.render({ ...p, isNew: true })],
  [/^\/workflows\/(?<id>[^/]+)$/, workflow.render],
  [/^\/workbooks$/, workbooks.renderList],
  [/^\/workbooks\/new$/, p => workbooks.renderDetail({ ...p, isNew: true })],
  [/^\/workbooks\/(?<name>[^/]+)$/, workbooks.renderDetail],
  [/^\/executions$/, executions.render],
  [/^\/executions\/(?<id>[^/]+)$/, execution.render],
  [/^\/actions$/, actions.renderList],
  [/^\/actions\/(?<id>[^/]+)$/, actions.renderDetail],
  [/^\/tasks$/, misc.renderTasks],
  [/^\/tasks\/(?<id>[^/]+)$/, misc.renderTask],
  [/^\/action-executions$/, misc.renderActionExecutions],
  [/^\/action-executions\/(?<id>[^/]+)$/, misc.renderActionExecution],
  [/^\/cron-triggers$/, misc.renderCronTriggers],
  [/^\/cron-triggers\/(?<name>[^/]+)$/, misc.renderCronTrigger],
  [/^\/environments$/, misc.renderEnvironments],
  [/^\/environments\/new$/, p => misc.renderEnvironment({ ...p, isNew: true })],
  [/^\/environments\/(?<name>[^/]+)$/, misc.renderEnvironment],
];

let cleanup = null;
let currentHash = location.hash;

function renderNav(path) {
  const nav = clear(document.getElementById('nav'));
  for (const [href, label, ic] of NAV) {
    if (!label) { nav.append(h('div', { class: 'section' }, href)); continue; }
    const target = href.slice(1);
    const active = target === '/' ? path === '/' : path === target || path.startsWith(target + '/');
    nav.append(h('a', { href, class: active ? 'active' : '' }, icon(ic), label));
  }
}

function renderFoot(cfg) {
  const foot = clear(document.getElementById('sidebar-foot'));
  const theme = () => document.documentElement.dataset.theme
    || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const themeBtn = btn('', () => {
    const t = theme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('theme', t); } catch {}
    themeBtn.replaceChildren(icon(t === 'dark' ? 'sun' : 'moon'));
  }, { icon: theme() === 'dark' ? 'sun' : 'moon', iconOnly: true, cls: 'sm', title: 'Toggle theme' });
  const row = h('div', { class: 'row' }, themeBtn);
  if (cfg.auth_mode === 'keystone' && cfg.authenticated) {
    row.append(btn('Sign out', async () => {
      const g = getLeaveGuard();
      if (g && !g()) return;
      setLeaveGuard(null);
      await api.logout();
      if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
      loginPage(cfg);
    }, { icon: 'logout', cls: 'sm' }));
  }
  if (cfg.user) foot.append(h('div', { class: 'who', title: cfg.mistral_url || '' }, `${cfg.user}${cfg.project ? ' · ' + cfg.project : ''}`));
  else if (cfg.mistral_url) foot.append(h('div', { class: 'who', title: cfg.mistral_url }, cfg.mistral_url.replace(/^https?:\/\//, '')));
  foot.append(row);
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

async function route() {
  const { path, query } = parseHash();
  const guard = getLeaveGuard();
  if (guard && location.hash !== currentHash) {
    if (!guard()) { history.replaceState(null, '', currentHash || '#/'); return; }
  }
  setLeaveGuard(null);
  currentHash = location.hash;
  renderNav(path);
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  const main = clear(document.getElementById('main'));
  for (const [re, fn] of ROUTES) {
    const m = path.match(re);
    if (!m) continue;
    const params = Object.fromEntries(Object.entries(m.groups || {}).map(([k, v]) => [k, decodeURIComponent(v)]));
    try {
      const r = await fn({ main, query, ...params });
      if (typeof r === 'function') cleanup = r;
    } catch (e) {
      console.error(e);
      main.append(h('div', { class: 'page' }, h('div', { class: 'error-box' }, errMsg(e))));
    }
    return;
  }
  main.append(h('div', { class: 'page' }, h('div', { class: 'empty-state' }, 'Page not found')));
}

function loginPage(cfg) {
  document.querySelector('.sidebar').style.display = 'none';
  const main = clear(document.getElementById('main'));
  const err = h('div', { class: 'field-error' });
  const f = {
    username: h('input', { autocomplete: 'username', required: true }),
    password: h('input', { type: 'password', autocomplete: 'current-password', required: true }),
    project: h('input', { required: true }),
    user_domain: h('input', { value: 'Default' }),
    project_domain: h('input', { value: 'Default' }),
  };
  const submit = async e => {
    e.preventDefault();
    err.textContent = '';
    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in…';
    try {
      await api.login(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.value.trim()])));
      const next = await api.config();
      if (!next.authenticated) throw new Error('Sign-in did not create a session, please retry');
      document.querySelector('.sidebar').style.display = '';
      start(next);
    } catch (ex) {
      err.textContent = errMsg(ex);
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign in';
    }
  };
  const submitBtn = h('button', { class: 'primary', type: 'submit', style: { justifyContent: 'center' } }, 'Sign in');
  main.append(h('form', { class: 'card login', onsubmit: submit },
    h('div', { class: 'row' }, h('img', { src: '/img/logo.svg' }), h('div', null, h('h1', null, 'Tramontane'), h('div', { class: 'muted small' }, 'Mistral workflows. Sign in with your OpenStack credentials'))),
    h('label', { class: 'field' }, 'Username', f.username),
    h('label', { class: 'field' }, 'Password', f.password),
    h('label', { class: 'field' }, 'Project', f.project),
    h('div', { class: 'field-grid' }, h('label', { class: 'field' }, 'User domain', f.user_domain), h('label', { class: 'field' }, 'Project domain', f.project_domain)),
    err,
    submitBtn));
  f.username.focus();
}

async function boot() {
  const main = document.getElementById('main');
  main.append(loading('Connecting…'));
  let cfg;
  try { cfg = await api.config(); } catch (e) { clear(main).append(h('div', { class: 'page' }, h('div', { class: 'error-box' }, errMsg(e)))); return; }
  if (cfg.auth_mode === 'keystone' && !cfg.authenticated) return loginPage(cfg);
  start(cfg);
}

let started = false;
let expired = false;

function start(cfg) {
  expired = false;
  setUnauthorizedHandler(() => {
    if (cfg.auth_mode !== 'keystone' || expired) return;
    expired = true;
    setLeaveGuard(null);
    if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
    toast('Session expired, please sign in again', 'error');
    loginPage(cfg);
  });
  renderFoot(cfg);
  if (!started) {
    started = true;
    window.addEventListener('hashchange', route);
    window.addEventListener('beforeunload', e => { const g = getLeaveGuard(); if (g && !g(true)) { e.preventDefault(); e.returnValue = ''; } });
  }
  route();
}

boot();
