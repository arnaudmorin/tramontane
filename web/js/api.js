export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

function extractError(status, text) {
  try {
    const j = JSON.parse(text);
    let m = j.faultstring || j.error || j.message || j.title || text;
    if (typeof m === 'object') m = JSON.stringify(m);
    return m;
  } catch {
    return text || `HTTP ${status}`;
  }
}

async function request(method, path, { body, query, text = false, raw = false } = {}) {
  let url = path;
  if (query) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
    const s = q.toString();
    if (s) url += (url.includes('?') ? '&' : '?') + s;
  }
  const headers = { Accept: 'application/json', 'X-Requested-With': 'tramontane' };
  let payload;
  if (body !== undefined) {
    if (text) {
      headers['Content-Type'] = 'text/plain';
      headers.Accept = 'application/json, text/plain;q=0.9';
      payload = body;
    }
    else { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  }
  const resp = await fetch(url, { method, headers, body: payload, credentials: 'same-origin', cache: 'no-store' });
  const out = await resp.text();
  if (resp.status === 401 && url.startsWith('/api/')) onUnauthorized();
  if (!resp.ok) throw new ApiError(resp.status, extractError(resp.status, out));
  if (raw) return out;
  if (!out) return null;
  try { return JSON.parse(out); } catch { return out; }
}

const v2 = p => '/api/' + p.replace(/^\//, '');

export const api = {
  get: (p, query) => request('GET', v2(p), { query }),
  post: (p, body, query) => request('POST', v2(p), { body, query }),
  put: (p, body, query) => request('PUT', v2(p), { body, query }),
  del: (p, query) => request('DELETE', v2(p), { query }),
  postText: (p, body, query) => request('POST', v2(p), { body, query, text: true }),
  putText: (p, body, query) => request('PUT', v2(p), { body, query, text: true }),

  config: () => request('GET', '/ui/config'),
  login: creds => request('POST', '/ui/login', { body: creds }),
  logout: () => request('POST', '/ui/logout'),

  async toJSON(yamlText) {
    return request('POST', '/ui/yaml2json', { body: yamlText, text: true });
  },
  async toYAML(value) {
    return request('POST', '/ui/json2yaml', { body: value, raw: true });
  },

  async list(collection, query = {}, max = 1000) {
    const out = [];
    let marker;
    while (out.length < max) {
      const res = await api.get(collection, { limit: Math.min(500, max - out.length), ...query, marker });
      const items = res[collection.replace(/-/g, '_')] || [];
      out.push(...items);
      if (!res.next || !items.length) break;
      marker = new URL(res.next, location.origin).searchParams.get('marker');
      if (!marker) break;
    }
    return out;
  },

  async page(collection, query = {}) {
    const res = await api.get(collection, query);
    let marker = null;
    if (res.next) marker = new URL(res.next, location.origin).searchParams.get('marker');
    return { items: res[collection] || [], marker };
  },
};

export async function yamlSnippet(value) {
  if (value === undefined || value === null) return '';
  const y = await api.toYAML(value);
  return y.replace(/\n$/, '');
}
