// YAQL lexer, parser and evaluator, following yaql's grammar and standard library.

export class YaqlError extends Error {
  constructor(message, pos = null, kind = 'eval', end = null) {
    super(message);
    this.pos = pos;
    this.end = end;
    this.kind = kind;
  }
}

// ---------------------------------------------------------------- lexer

const SYMBOLS = ['=>', '->', '?.', '!=', '!~', '=~', '>=', '<=', '.', '+', '-', '*', '/', '>', '<', '=', '(', ')', '[', ']', '{', '}', ','];
const WORD_OPS = new Set(['and', 'or', 'not', 'in', 'mod']);
const CONSTS = { true: true, false: false, null: null };

function decodeEscapes(s) {
  return s.replace(/\\(U[0-9a-fA-F]{8}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[0-7]{1,3}|[\\'"abfnrtv])/g, (m, e) => {
    const c = e[0];
    if (c === 'U' || c === 'u' || c === 'x') return String.fromCodePoint(parseInt(e.slice(1), 16));
    if (/[0-7]/.test(c)) return String.fromCharCode(parseInt(e, 8));
    return { a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }[c] ?? c;
  });
}

// Tokens: {type, value, pos, end}. type: num, str, const, kw, func, dollar, op, punct, err
export function tokenize(src, { tolerant = false } = {}) {
  const out = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const rest = src.slice(i);
    let m;
    if ((m = /^\$\w*/.exec(rest))) { out.push({ type: 'dollar', value: m[0], pos: i, end: i + m[0].length }); i += m[0].length; continue; }
    if ((m = /^\d+(\.\d+)?\b/.exec(rest)) && !/\w/.test(src[i - 1] || '')) {
      out.push({ type: 'num', value: Number(m[0]), float: !!m[1], pos: i, end: i + m[0].length }); i += m[0].length; continue;
    }
    if ((m = /^[A-Za-z_][\w]*\(/.exec(rest)) && !/\w/.test(src[i - 1] || '')) {
      out.push({ type: 'func', value: m[0].slice(0, -1), pos: i, end: i + m[0].length - 1 });
      out.push({ type: 'punct', value: '(', pos: i + m[0].length - 1, end: i + m[0].length });
      i += m[0].length; continue;
    }
    if ((m = /^[A-Za-z_]\w*/.exec(rest))) {
      const w = m[0];
      const t = { pos: i, end: i + w.length, value: w };
      if (WORD_OPS.has(w)) t.type = 'op';
      else if (w in CONSTS) { t.type = 'const'; t.value = CONSTS[w]; t.text = w; }
      else if (w.startsWith('__')) t.type = 'err';
      else t.type = 'kw';
      if (t.type === 'err' && !tolerant) throw new YaqlError(`Unexpected "${w}"`, i, 'syntax', i + w.length);
      out.push(t); i += w.length; continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < n && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      if (j >= n) {
        if (!tolerant) throw new YaqlError('Unterminated string', i, 'syntax', n);
        out.push({ type: 'str', value: src.slice(i + 1), pos: i, end: n, open: true }); i = n; continue;
      }
      const raw = src.slice(i + 1, j);
      out.push({ type: 'str', value: c === '`' ? raw.replace(/\\`/g, '`') : decodeEscapes(raw), pos: i, end: j + 1 });
      i = j + 1; continue;
    }
    const sym = SYMBOLS.find(s => src.startsWith(s, i));
    if (sym) { out.push({ type: '()[]{},'.includes(sym) ? 'punct' : 'op', value: sym, pos: i, end: i + sym.length }); i += sym.length; continue; }
    if (!tolerant) throw new YaqlError(`Unexpected character "${c}"`, i, 'syntax', i + 1);
    out.push({ type: 'err', value: c, pos: i, end: i + 1 }); i++;
  }
  return out;
}

// ---------------------------------------------------------------- parser

const BINARY = {
  '->': [5, true], or: [10], and: [20],
  '>': [40], '<': [40], '>=': [40], '<=': [40], '!=': [40], '=': [40], in: [40],
  '+': [50], '-': [50], '*': [60], '/': [60], mod: [60], '=~': [70], '!~': [70],
  '.': [100], '?.': [100],
};
const INDEX_BP = 90;
const UNARY_BP = { '-': 80, '+': 80, not: 30 };

export function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const fail = (msg, t) => {
    if (!t) throw new YaqlError(msg || 'Unexpected end of expression', src.length, 'syntax', src.length);
    throw new YaqlError(msg || `Unexpected "${src.slice(t.pos, t.end)}"`, t.pos, 'syntax', t.end);
  };
  const isP = (t, v) => t && t.type === 'punct' && t.value === v;
  const expectP = v => { const t = toks[p]; if (!isP(t, v)) fail(t ? `Expected "${v}" but found "${src.slice(t.pos, t.end)}"` : `Missing "${v}"`, t); p++; return t; };

  function args(close) {
    const list = [];
    if (isP(peek(), close)) { p++; return list; }
    for (;;) {
      if (isP(peek(), ',')) { list.push({ t: 'novalue', pos: peek().pos, end: peek().pos }); p++; continue; }
      const e = expr(0);
      const nt = peek();
      if (nt && nt.type === 'op' && nt.value === '=>') {
        p++;
        const v = expr(0);
        list.push({ t: 'rule', k: e, v, pos: e.pos, end: v.end });
      } else list.push(e);
      const t = peek();
      if (isP(t, ',')) { p++; if (isP(peek(), close)) { list.push({ t: 'novalue', pos: peek().pos, end: peek().pos }); p++; return list; } continue; }
      if (isP(t, close)) { p++; return list; }
      fail(t ? undefined : `Missing "${close}"`, t);
    }
  }

  function nud() {
    const t = toks[p++];
    if (!t) fail();
    switch (t.type) {
      case 'num': return { t: 'const', v: t.value, float: t.float, pos: t.pos, end: t.end };
      case 'str': return { t: 'const', v: t.value, pos: t.pos, end: t.end };
      case 'const': return { t: 'const', v: t.value, pos: t.pos, end: t.end };
      case 'kw': return { t: 'kw', v: t.value, pos: t.pos, end: t.end };
      case 'dollar': return { t: 'var', name: t.value, pos: t.pos, end: t.end };
      case 'func': {
        p++;
        const a = args(')');
        return { t: 'call', name: t.value, args: a, pos: t.pos, end: toks[p - 1].end, nameEnd: t.end };
      }
      case 'punct':
        if (t.value === '(') { const e = expr(0); const c = expectP(')'); return { t: 'wrap', e, pos: t.pos, end: c.end }; }
        if (t.value === '[') { const a = args(']'); return { t: 'list', items: a, pos: t.pos, end: toks[p - 1].end }; }
        if (t.value === '{') { const a = args('}'); return { t: 'map', items: a, pos: t.pos, end: toks[p - 1].end }; }
        break;
      case 'op':
        if (UNARY_BP[t.value] !== undefined) {
          const e = expr(UNARY_BP[t.value]);
          return { t: 'un', op: t.value, e, pos: t.pos, end: e.end };
        }
        break;
      default: break;
    }
    p--;
    fail(undefined, t);
  }

  function expr(rbp) {
    let left = nud();
    for (;;) {
      const t = peek();
      if (!t) break;
      if (isP(t, '[') && INDEX_BP > rbp) {
        p++;
        const a = args(']');
        left = { t: 'idx', e: left, args: a, pos: left.pos, end: toks[p - 1].end };
        continue;
      }
      if (t.type !== 'op' || !BINARY[t.value]) break;
      const [bp, right] = BINARY[t.value];
      if (bp <= rbp) break;
      p++;
      const r = expr(right ? bp - 1 : bp);
      if ((t.value === '.' || t.value === '?.') && r.t === 'call') r.method = true;
      left = { t: 'bin', op: t.value, l: left, r, pos: left.pos, end: r.end, opPos: t.pos };
    }
    return left;
  }

  if (!toks.length) throw new YaqlError('Empty expression', 0, 'syntax', 0);
  const e = expr(0);
  if (p < toks.length) fail(undefined, toks[p]);
  return e;
}

// ---------------------------------------------------------------- values

class Regex { constructor(re, src) { this.re = re; this.src = src; } }
class Timespan { constructor(ms) { this.ms = ms; } }
class Ctx {
  constructor(parent, vars = {}) { this.parent = parent; this.vars = vars; this.root = parent ? parent.root : this; }
  get(name) { for (let c = this; c; c = c.parent) if (name in c.vars) return c.vars[name]; return null; }
  child(vars) { return new Ctx(this, vars); }
}
class CtxValue { constructor(ctx) { this.ctx = ctx; } }

const isList = v => Array.isArray(v);
const isDict = v => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const isStr = v => typeof v === 'string';
const isNum = v => typeof v === 'number';
const isDate = v => v instanceof Date;
const mkSet = l => { const o = distinct(l); Object.defineProperty(o, '_set', { value: true }); return o; };
const needSet = (v, name) => { if (isList(v) && v._set) return v; err(`${name}() works on sets: convert first with .toSet()`); };

export function typeName(v) {
  if (v === null || v === undefined) return 'null';
  if (isList(v)) return 'list';
  if (isDict(v)) return 'dict';
  if (isStr(v)) return 'string';
  if (typeof v === 'boolean') return 'boolean';
  if (isNum(v)) return Number.isInteger(v) ? 'integer' : 'number';
  if (isDate(v)) return 'datetime';
  if (v instanceof Timespan) return 'timespan';
  if (v instanceof Regex) return 'regex';
  return typeof v;
}

export function truthy(v) {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (isList(v)) return v.length > 0;
  if (isDict(v)) return Object.keys(v).length > 0;
  return true;
}

function eq(a, b) {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    if ((isNum(a) || typeof a === 'boolean') && (isNum(b) || typeof b === 'boolean')) return Number(a) === Number(b);
    return false;
  }
  if (isList(a) && isList(b)) return a.length === b.length && a.every((x, i) => eq(x, b[i]));
  if (isDict(a) && isDict(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every(k => k in b && eq(a[k], b[k]));
  }
  if (isDate(a) && isDate(b)) return a.getTime() === b.getTime();
  if (a instanceof Timespan && b instanceof Timespan) return a.ms === b.ms;
  return false;
}

export function pyRepr(v, top = true, tuples = true) {
  if (v === null || v === undefined) return top ? 'null' : 'None';
  if (v === true) return top ? 'true' : 'True';
  if (v === false) return top ? 'false' : 'False';
  if (isStr(v)) return top ? v : `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (isNum(v)) return String(v);
  if (isList(v)) {
    const inner = v.map(x => pyRepr(x, false, tuples)).join(', ');
    return tuples ? '(' + inner + (v.length === 1 ? ',)' : ')') : '[' + inner + ']';
  }
  if (isDict(v)) return '{' + Object.entries(v).map(([k, x]) => `'${k}': ${pyRepr(x, false, tuples)}`).join(', ') + '}';
  if (isDate(v)) return v.toISOString().replace('T', ' ').replace('Z', '+00:00');
  if (v instanceof Timespan) return `${v.ms / 1000}s`;
  if (v instanceof Regex) return `regex(${v.src})`;
  return String(v);
}

const short = v => { const s = pyRepr(v, false); return s.length > 60 ? s.slice(0, 57) + '…' : s; };

function err(msg) { throw new YaqlError(msg); }

function needList(v, what = 'collection') {
  if (isList(v)) return v;
  err(`Expected a list for ${what}, got ${typeName(v)} ${short(v)}`);
}
function needStr(v, what = 'value') {
  if (isStr(v)) return v;
  err(`Expected a string for ${what}, got ${typeName(v)} ${short(v)}`);
}
function needNum(v, what = 'value') {
  if (isNum(v) || typeof v === 'boolean') return Number(v);
  err(`Expected a number for ${what}, got ${typeName(v)} ${short(v)}`);
}
function needDict(v, what = 'value') {
  if (isDict(v)) return v;
  err(`Expected a dict for ${what}, got ${typeName(v)} ${short(v)}`);
}

function compare(a, b, op) {
  if (a === null || b === null || a === undefined || b === undefined) {
    const an = a == null, bn = b == null;
    const lt = an && !bn, gt = !an && bn, same = an && bn;
    return { '<': lt, '<=': lt || same, '>': gt, '>=': gt || same }[op];
  }
  let x = a, y = b;
  if ((isNum(a) || typeof a === 'boolean') && (isNum(b) || typeof b === 'boolean')) { x = Number(a); y = Number(b); }
  else if (isStr(a) && isStr(b)) { /* lexicographic */ }
  else if (isDate(a) && isDate(b)) { x = a.getTime(); y = b.getTime(); }
  else if (a instanceof Timespan && b instanceof Timespan) { x = a.ms; y = b.ms; }
  else if (isList(a) && isList(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (!eq(a[i], b[i])) return compare(a[i], b[i], op);
    }
    x = a.length; y = b.length;
  } else err(`Cannot compare ${typeName(a)} ${short(a)} and ${typeName(b)} ${short(b)} with "${op}"`);
  return { '<': x < y, '<=': x <= y, '>': x > y, '>=': x >= y }[op];
}

function plus(a, b) {
  if ((isNum(a) || typeof a === 'boolean') && (isNum(b) || typeof b === 'boolean')) return Number(a) + Number(b);
  if (isStr(a) && isStr(b)) return a + b;
  if (isList(a) && isList(b)) return [...a, ...b];
  if (isDict(a) && isDict(b)) return { ...a, ...b };
  if (isDate(a) && b instanceof Timespan) return new Date(a.getTime() + b.ms);
  if (a instanceof Timespan && isDate(b)) return new Date(b.getTime() + a.ms);
  if (a instanceof Timespan && b instanceof Timespan) return new Timespan(a.ms + b.ms);
  if (isStr(a) || isStr(b)) err(`Cannot add ${typeName(a)} ${short(a)} and ${typeName(b)} ${short(b)}: convert with str() first`);
  err(`Cannot add ${typeName(a)} ${short(a)} and ${typeName(b)} ${short(b)}`);
}

function minus(a, b) {
  if ((isNum(a) || typeof a === 'boolean') && (isNum(b) || typeof b === 'boolean')) return Number(a) - Number(b);
  if (isDate(a) && b instanceof Timespan) return new Date(a.getTime() - b.ms);
  if (isDate(a) && isDate(b)) return new Timespan(a.getTime() - b.getTime());
  if (a instanceof Timespan && b instanceof Timespan) return new Timespan(a.ms - b.ms);
  err(`Cannot subtract ${typeName(b)} ${short(b)} from ${typeName(a)} ${short(a)}`);
}

function times(a, b) {
  if ((isNum(a) || typeof a === 'boolean') && (isNum(b) || typeof b === 'boolean')) return Number(a) * Number(b);
  const rep = (s, k) => { if (!Number.isInteger(k)) err('Repeat count must be an integer'); return k; };
  if (isStr(a) && isNum(b)) return a.repeat(Math.max(0, rep(a, b)));
  if (isNum(a) && isStr(b)) return b.repeat(Math.max(0, rep(b, a)));
  if (isList(a) && isNum(b)) { const out = []; for (let i = 0; i < rep(a, b); i++) out.push(...a); return out; }
  if (isNum(a) && isList(b)) return times(b, a);
  if (a instanceof Timespan && isNum(b)) return new Timespan(a.ms * b);
  if (isNum(a) && b instanceof Timespan) return new Timespan(b.ms * a);
  err(`Cannot multiply ${typeName(a)} ${short(a)} by ${typeName(b)} ${short(b)}`);
}

function divide(a, b, intDiv) {
  if (a instanceof Timespan && b instanceof Timespan) return a.ms / b.ms;
  if (a instanceof Timespan && isNum(b)) return new Timespan(a.ms / b);
  const x = needNum(a), y = needNum(b);
  if (y === 0) err('Division by zero');
  return intDiv ? Math.floor(x / y) : x / y;
}

function modulo(a, b) {
  const x = needNum(a), y = needNum(b);
  if (y === 0) err('Modulo by zero');
  return ((x % y) + y) % y;
}

export function yaqlStr(v) {
  if (v === null || v === undefined) return 'null';
  if (v === true) return 'true';
  if (v === false) return 'false';
  if (isStr(v)) return v;
  if (isNum(v)) return String(v);
  return pyRepr(v, false);
}

function replaceStr(s, old, nw, cnt) {
  const parts = s.split(old);
  if (cnt < 0 || parts.length - 1 <= cnt) return parts.join(nw);
  return parts.slice(0, cnt + 1).join(nw) + old + parts.slice(cnt + 1).join(old);
}

function pyRound(x, nd = 0) {
  const f = 10 ** nd;
  const v = x * f;
  const r = Math.round(v);
  const res = Math.abs(v % 1) === 0.5 ? (r % 2 === 0 ? r : r - 1) : r;
  return res / f;
}

function pySplit(s, sep, max = -1) {
  if (sep === null || sep === undefined) {
    const parts = [];
    let rest = s.replace(/^\s+/, '');
    while (rest) {
      if (max >= 0 && parts.length === max) { parts.push(rest.replace(/\s+$/, '')); break; }
      const m = /\s+/.exec(rest);
      if (!m) { parts.push(rest); break; }
      parts.push(rest.slice(0, m.index));
      rest = rest.slice(m.index + m[0].length);
    }
    return parts;
  }
  if (sep === '') err('Empty separator');
  const parts = s.split(sep);
  if (max >= 0 && parts.length > max + 1) return [...parts.slice(0, max), parts.slice(max).join(sep)];
  return parts;
}

function pyRSplit(s, sep, max = -1) {
  if (max < 0) return pySplit(s, sep);
  if (sep == null) {
    const parts = [];
    let rest = s.replace(/\s+$/, '');
    while (rest) {
      if (parts.length === max) { parts.unshift(rest.replace(/^\s+/, '')); break; }
      const m = /\s+(\S*)$/.exec(rest);
      if (!m) { parts.unshift(rest); break; }
      parts.unshift(m[1]);
      rest = rest.slice(0, m.index);
    }
    return parts;
  }
  const parts = sep == null ? pySplit(s, null) : s.split(sep);
  if (parts.length <= max + 1) return parts;
  const j = sep == null ? ' ' : sep;
  return [parts.slice(0, parts.length - max).join(j), ...parts.slice(parts.length - max)];
}

function toRegex(p, flags = '') {
  if (p instanceof Regex) return p.re;
  const src = needStr(p, 'regex').replace(/\(\?P<(\w+)>/g, '(?<$1>').replace(/\(\?P=(\w+)\)/g, '\\k<$1>');
  try { return new RegExp(src, flags); } catch (e) { err(`Invalid regex ${short(p)}: ${e.message}`); }
}

function matchVars(m) {
  const rec = (v, start) => ({ value: v === undefined ? null : v, start: v === undefined ? -1 : start, end: v === undefined ? -1 : start + v.length });
  const vars = {};
  vars.$ = vars.$1 = rec(m[0], m.index);
  let off = m.index;
  for (let i = 1; i < m.length; i++) {
    const at = m[i] === undefined ? -1 : m[0].indexOf(m[i]) + m.index;
    vars['$' + (i + 1)] = rec(m[i], at);
    off = at;
  }
  for (const [k, v] of Object.entries(m.groups || {})) vars['$' + k] = rec(v, m[0].indexOf(v) + m.index);
  return vars;
}

function flattenDeep(v) {
  const out = [];
  const walk = x => { if (isList(x)) x.forEach(walk); else out.push(x); };
  needList(v).forEach(walk);
  return out;
}

function distinct(list, key) {
  const out = [];
  const seen = [];
  for (const x of list) {
    const k = key ? key(x) : x;
    if (!seen.some(s => eq(s, k))) { seen.push(k); out.push(x); }
  }
  return out;
}

function sortBy(src, keys) {
  const idx = src.map((x, i) => i);
  idx.sort((i, j) => {
    for (const [f, desc] of keys) {
      const a = f(src[i]), b = f(src[j]);
      if (eq(a, b)) continue;
      const lt = compare(a, b, '<');
      return (lt ? -1 : 1) * (desc ? -1 : 1);
    }
    return i - j;
  });
  const out = idx.map(i => src[i]);
  Object.defineProperty(out, '_order', { value: { src, keys } });
  return out;
}

function mergeDeep(a, b) {
  if (isDict(a) && isDict(b)) {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = k in out ? mergeDeep(out[k], v) : v;
    return out;
  }
  if (isList(a) && isList(b)) return distinct([...a, ...b]);
  return b;
}

// ---------------------------------------------------------------- dates

function parseDate(s) {
  const t = needStr(s, 'datetime');
  const norm = t.trim().replace(' ', 'T');
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(norm) ? norm : norm + 'Z');
  if (isNaN(d)) err(`Cannot parse datetime "${t}"`);
  return d;
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function strftime(d, fmt) {
  return fmt.replace(/%([a-zA-Z%])/g, (m, c) => ({
    Y: d.getUTCFullYear(), y: pad(d.getUTCFullYear() % 100), m: pad(d.getUTCMonth() + 1), d: pad(d.getUTCDate()),
    H: pad(d.getUTCHours()), M: pad(d.getUTCMinutes()), S: pad(d.getUTCSeconds()), f: pad(d.getUTCMilliseconds() * 1000, 6),
    I: pad(((d.getUTCHours() + 11) % 12) + 1), p: d.getUTCHours() < 12 ? 'AM' : 'PM',
    a: DAYS[d.getUTCDay()].slice(0, 3), A: DAYS[d.getUTCDay()], b: MONTHS[d.getUTCMonth()].slice(0, 3), B: MONTHS[d.getUTCMonth()],
    j: pad(Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5) + 1, 3), z: '+0000', Z: 'UTC', '%': '%',
  }[c] ?? m));
}

const DATE_PROPS = {
  year: d => d.getUTCFullYear(), month: d => d.getUTCMonth() + 1, day: d => d.getUTCDate(), hour: d => d.getUTCHours(),
  minute: d => d.getUTCMinutes(), second: d => d.getUTCSeconds(), microsecond: d => d.getUTCMilliseconds() * 1000,
  weekday: d => (d.getUTCDay() + 6) % 7, timestamp: d => d.getTime() / 1000, utc: d => d,
  date: d => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())),
  time: d => new Timespan(d.getTime() % 864e5), offset: () => new Timespan(0),
};
const SPAN_PROPS = {
  days: t => Math.floor(t.ms / 864e5), seconds: t => Math.floor((t.ms % 864e5) / 1000), microseconds: t => (t.ms % 1000) * 1000,
  totalDays: t => t.ms / 864e5, totalHours: t => t.ms / 36e5, totalMinutes: t => t.ms / 6e4, totalSeconds: t => t.ms / 1000,
  totalMilliseconds: t => t.ms, totalMicroseconds: t => t.ms * 1000,
};

// ---------------------------------------------------------------- functions

// Call styles: f = function, m = method, fm = both.
const FN = {};
function def(names, style, impl, lambdas = []) {
  for (const n of names.split(' ')) FN[n] = { f: style.includes('f'), m: style.includes('m'), impl, lambdas };
}

def('bool', 'f', a => truthy(a.v(0)));
def('isBoolean', 'f', a => typeof a.v(0) === 'boolean');

def('switch', 'f', a => {
  for (const r of a.rules) if (truthy(a.evalNode(r.k))) return a.evalNode(r.v);
  return null;
});
def('selectCase', 'f', a => { for (let i = 0; i < a.n; i++) if (truthy(a.v(i))) return i; return a.n; });
def('selectAllCases', 'f', a => { const o = []; for (let i = 0; i < a.n; i++) if (truthy(a.v(i))) o.push(i); return o; });
def('examine', 'f', a => { const o = []; for (let i = 0; i < a.n; i++) o.push(truthy(a.v(i))); return o; });
def('switchCase', 'm', a => { const c = needNum(a.v(0)); return c >= 0 && c < a.n - 1 ? a.v(c + 1) : (a.n > 1 ? a.v(a.n - 1) : null); });
def('coalesce', 'f', a => { for (let i = 0; i < a.n; i++) { const v = a.v(i); if (v !== null && v !== undefined) return v; } return null; });

def('list', 'f', a => { const o = []; for (let i = 0; i < a.n; i++) { const v = a.v(i); if (isList(v)) o.push(...v); else o.push(v); } return o; });
def('flatten', 'm', a => flattenDeep(a.v(0)));
def('toList', 'm', a => [...needList(a.v(0))]);
def('dict', 'f', a => {
  if (a.rules.length) { const o = {}; for (const r of a.rules) o[a.ruleKey(r)] = a.evalNode(r.v); return o; }
  if (a.n === 1 && isList(a.v(0))) return Object.fromEntries(a.v(0).map(p => [yaqlStr(needList(p)[0]), p[1]]));
  return {};
});
def('toDict', 'm', a => {
  const o = {};
  const ks = a.fn(1), vs = a.has(2) ? a.fn(2) : x => x;
  for (const x of needList(a.v(0))) o[yaqlStr(ks(x))] = vs(x);
  return o;
}, [1, 2]);
def('get', 'm', a => { const d = needDict(a.v(0)); const k = a.v(1); return k in d ? d[k] : (a.has(2) ? a.v(2) : null); });
def('set', 'fm', a => {
  if (a.isMethod && isDict(a.v(0))) {
    const d = { ...a.v(0) };
    if (a.rules.length) for (const r of a.rules) d[a.ruleKey(r)] = a.evalNode(r.v);
    else if (a.n === 2 && isDict(a.v(1))) Object.assign(d, a.v(1));
    else d[a.v(1)] = a.v(2);
    return d;
  }
  const o = []; for (let i = 0; i < a.n; i++) o.push(a.v(i)); return mkSet(o);
});
def('keys', 'm', a => Object.keys(needDict(a.v(0))));
def('values', 'm', a => Object.values(needDict(a.v(0))));
def('items', 'm', a => Object.entries(needDict(a.v(0))));
def('contains', 'm', a => needList(a.v(0)).some(x => eq(x, a.v(1))));
def('containsKey', 'm', a => a.v(1) in needDict(a.v(0)));
def('containsValue', 'm', a => Object.values(needDict(a.v(0))).some(x => eq(x, a.v(1))));
def('len', 'fm', a => {
  const v = a.v(0);
  if (isStr(v) || isList(v)) return v.length;
  if (isDict(v)) return Object.keys(v).length;
  err(`len() needs a string, list or dict, got ${typeName(v)} ${short(v)}`);
});
def('count', 'm', a => (a.has(1) ? needList(a.v(0)).filter(x => truthy(a.fn(1)(x))).length : needList(a.v(0)).length), [1]);
def('delete', 'm', a => {
  const v = a.v(0);
  if (isDict(v)) { const d = { ...v }; for (let i = 1; i < a.n; i++) delete d[a.v(i)]; return d; }
  const l = [...needList(v)];
  const pos = needNum(a.v(1)), cnt = a.has(2) ? needNum(a.v(2)) : 1;
  l.splice(pos, cnt < 0 ? l.length : cnt);
  return l;
});
def('deleteAll', 'm', a => { const d = { ...needDict(a.v(0)) }; for (const k of needList(a.v(1))) delete d[k]; return d; });
def('replace', 'm', a => {
  const v = a.v(0);
  if (isStr(v)) {
    const old = a.v(1);
    if (isDict(old)) {
      const c = a.has(2) ? needNum(a.v(2)) : num(a.named('count'), -1);
      return Object.entries(old).reduce((s, [k, x]) => replaceStr(s, k, needStr(yaqlStr(x)), c), v);
    }
    const cnt = a.has(3) ? needNum(a.v(3)) : num(a.named('count'), -1);
    if (old instanceof Regex) return regexReplace(old.re, v, a.v(2), cnt);
    return replaceStr(v, needStr(old), needStr(a.v(2)), cnt);
  }
  if (v instanceof Regex) return regexReplace(v.re, needStr(a.v(1)), a.v(2), a.has(3) ? needNum(a.v(3)) : num(a.named('count'), -1));
  const l = [...needList(v)];
  const pos = needNum(a.v(1)), cnt = a.has(3) ? needNum(a.v(3)) : 1;
  l.splice(pos, cnt < 0 ? l.length : cnt, a.v(2));
  return l;
});
def('replaceMany', 'm', a => {
  const l = [...needList(a.v(0))];
  const pos = needNum(a.v(1)), cnt = a.has(3) ? needNum(a.v(3)) : 1;
  l.splice(pos, cnt < 0 ? l.length : cnt, ...needList(a.v(2)));
  return l;
});
def('insert', 'm', a => { const l = [...needList(a.v(0))]; l.splice(needNum(a.v(1)), 0, a.v(2)); return l; });
def('insertMany', 'm', a => { const l = [...needList(a.v(0))]; l.splice(needNum(a.v(1)), 0, ...needList(a.v(2))); return l; });
def('isList', 'f', a => isList(a.v(0)));
def('isDict', 'f', a => isDict(a.v(0)));
def('isSet', 'f', a => isList(a.v(0)) && !!a.v(0)._set);
def('toSet', 'm', a => mkSet(needList(a.v(0))));
def('union', 'm', a => { let o = [...needSet(a.v(0), 'union')]; for (let i = 1; i < a.n; i++) o = o.concat(needSet(a.v(i), 'union')); return mkSet(o); });
def('intersect', 'm', a => { let o = needSet(a.v(0), 'intersect'); for (let i = 1; i < a.n; i++) o = o.filter(x => needSet(a.v(i), 'intersect').some(y => eq(x, y))); return mkSet(o); });
def('difference', 'm', a => { let o = needSet(a.v(0), 'difference'); for (let i = 1; i < a.n; i++) o = o.filter(x => !needSet(a.v(i), 'difference').some(y => eq(x, y))); return mkSet(o); });
def('symmetricDifference', 'm', a => {
  const x = needSet(a.v(0), 'symmetricDifference'), y = needSet(a.v(1), 'symmetricDifference');
  return mkSet([...x.filter(i => !y.some(j => eq(i, j))), ...y.filter(i => !x.some(j => eq(i, j)))]);
});
def('add', 'm', a => { const o = [...needSet(a.v(0), 'add')]; for (let i = 1; i < a.n; i++) o.push(a.v(i)); return mkSet(o); });
def('remove', 'm', a => { let o = [...needSet(a.v(0), 'remove')]; for (let i = 1; i < a.n; i++) o = o.filter(x => !eq(x, a.v(i))); return mkSet(o); });

def('abs', 'f', a => Math.abs(needNum(a.v(0))));
def('int', 'f', a => {
  const v = a.v(0);
  if (v === null) return 0;
  if (isStr(v)) { if (!/^\s*[-+]?\d+\s*$/.test(v)) err(`invalid literal for int(): '${v}'`); return parseInt(v, 10); }
  return Math.trunc(needNum(v));
});
def('float', 'f', a => {
  const v = a.v(0);
  if (v === null) return 0;
  if (isStr(v)) { const x = Number(v.trim()); if (v.trim() === '' || isNaN(x)) err(`could not convert string to float: '${v}'`); return x; }
  return needNum(v);
});
def('random', 'f', a => (a.n === 2 ? needNum(a.v(0)) + Math.floor(Math.random() * (needNum(a.v(1)) - needNum(a.v(0)) + 1)) : Math.random()));
def('pow', 'f', a => (a.has(2) ? (needNum(a.v(0)) ** needNum(a.v(1))) % needNum(a.v(2)) : needNum(a.v(0)) ** needNum(a.v(1))));
def('sign', 'f', a => Math.sign(needNum(a.v(0))));
def('round', 'f', a => pyRound(needNum(a.v(0)), a.has(1) ? needNum(a.v(1)) : 0));
def('isInteger', 'f', a => Number.isInteger(a.v(0)));
def('isNumber', 'f', a => isNum(a.v(0)));
def('bitwiseAnd', 'f', a => needNum(a.v(0)) & needNum(a.v(1)));
def('bitwiseOr', 'f', a => needNum(a.v(0)) | needNum(a.v(1)));
def('bitwiseXor', 'f', a => needNum(a.v(0)) ^ needNum(a.v(1)));
def('bitwiseNot', 'f', a => ~needNum(a.v(0)));
def('shiftBitsLeft', 'f', a => needNum(a.v(0)) * 2 ** needNum(a.v(1)));
def('shiftBitsRight', 'f', a => Math.floor(needNum(a.v(0)) / 2 ** needNum(a.v(1))));

function extremum(a, op) {
  if (!a.isMethod) {
    const x = a.v(0), y = a.v(1);
    return compare(x, y, op) ? x : y;
  }
  const l = needList(a.v(0));
  if (!l.length) { if (a.has(1)) return a.v(1); err(`${op === '>' ? 'max' : 'min'}() of an empty list`); }
  return l.reduce((best, x) => (compare(x, best, op) ? x : best));
}
def('max', 'fm', a => extremum(a, '>'));
def('min', 'fm', a => extremum(a, '<'));

def('where filter', 'm', a => needList(a.v(0)).filter(x => truthy(a.fn(1)(x))), [1]);
def('select map', 'm', a => needList(a.v(0)).map(x => a.fn(1)(x)), [1]);
def('skip', 'm', a => needList(a.v(0)).slice(needNum(a.v(1))));
def('limit take', 'm', a => needList(a.v(0)).slice(0, Math.max(0, needNum(a.v(1)))));
def('append', 'fm', a => { const o = [...needList(a.v(0))]; for (let i = 1; i < a.n; i++) o.push(a.v(i)); return o; });
def('distinct', 'fm', a => distinct(needList(a.v(0)), a.has(1) ? a.fn(1) : null), [1]);
def('enumerate', 'fm', a => { const s = a.has(1) ? needNum(a.v(1)) : 0; return needList(a.v(0)).map((x, i) => [i + s, x]); });
def('any', 'fm', a => (a.has(1) ? needList(a.v(0)).some(x => truthy(a.fn(1)(x))) : needList(a.v(0)).length > 0), [1]);
def('all', 'fm', a => needList(a.v(0)).every(x => truthy(a.has(1) ? a.fn(1)(x) : x)), [1]);
def('concat', 'fm', a => {
  const first = a.v(0);
  if (isStr(first)) { let s = ''; for (let i = 0; i < a.n; i++) s += needStr(a.v(i)); return s; }
  let o = []; for (let i = 0; i < a.n; i++) o = o.concat(needList(a.v(i))); return o;
});
def('memorize', 'm', a => needList(a.v(0)));
def('sum', 'm', a => {
  const l = needList(a.v(0));
  if (a.has(1)) return l.reduce((s, x) => plus(s, x), a.v(1));
  if (!l.length) return 0;
  return l.slice(1).reduce((s, x) => plus(s, x), l[0]);
});
def('first', 'm', a => { const l = needList(a.v(0)); const d = a.v(1); if (l.length) return l[0]; if (a.has(1)) return d; err('first() of an empty collection'); });
def('last', 'm', a => { const l = needList(a.v(0)); const d = a.v(1); if (l.length) return l[l.length - 1]; if (a.has(1)) return d; err('last() of an empty collection'); });
def('single', 'm', a => { const l = needList(a.v(0)); if (l.length === 1) return l[0]; err(l.length ? 'Collection contains more than one item' : 'Collection is empty'); });
def('selectMany', 'm', a => needList(a.v(0)).flatMap(x => { const r = a.fn(1)(x); return isList(r) ? r : [r]; }), [1]);
def('range', 'f', a => {
  let start = 0, stop, step = 1;
  if (a.n === 1) stop = needNum(a.v(0)); else { start = needNum(a.v(0)); stop = needNum(a.v(1)); if (a.has(2)) step = needNum(a.v(2)); }
  if (!step) err('range() step must not be zero');
  const o = [];
  for (let i = start; step > 0 ? i < stop : i > stop; i += step) { o.push(i); if (o.length > 100000) err('range too large'); }
  return o;
});
def('orderBy', 'm', a => sortBy(needList(a.v(0)), [[a.fn(1), false]]), [1]);
def('orderByDescending', 'm', a => sortBy(needList(a.v(0)), [[a.fn(1), true]]), [1]);
function thenBy(a, desc) {
  const l = needList(a.v(0));
  if (!l._order) err('thenBy() must follow orderBy()');
  return sortBy(l._order.src, [...l._order.keys, [a.fn(1), desc]]);
}
def('thenBy', 'm', a => thenBy(a, false), [1]);
def('thenByDescending', 'm', a => thenBy(a, true), [1]);
def('groupBy', 'm', a => {
  const groups = [];
  const vs = a.has(2) ? a.fn(2) : x => x;
  for (const x of needList(a.v(0))) {
    const k = a.fn(1)(x);
    let g = groups.find(e => eq(e[0], k));
    if (!g) { g = [k, []]; groups.push(g); }
    g[1].push(vs(x));
  }
  if (a.has(3)) return groups.map(([k, v]) => [k, a.fn(3)(v)]);
  return groups;
}, [1, 2, 3]);
def('zip', 'm', a => {
  const ls = []; for (let i = 0; i < a.n; i++) ls.push(needList(a.v(i)));
  const n = Math.min(...ls.map(l => l.length));
  return Array.from({ length: n }, (_, i) => ls.map(l => l[i]));
});
def('zipLongest', 'm', a => {
  const ls = []; for (let i = 0; i < a.n; i++) ls.push(needList(a.v(i)));
  const d = a.named('default') ?? null;
  const n = Math.max(...ls.map(l => l.length));
  return Array.from({ length: n }, (_, i) => ls.map(l => (i < l.length ? l[i] : d)));
});
def('repeat', 'm', a => { const k = a.has(1) ? needNum(a.v(1)) : -1; if (k < 0) err('Infinite repeat() is not supported in preview'); return Array(k).fill(a.v(0)); });
def('takeWhile', 'm', a => { const o = []; for (const x of needList(a.v(0))) { if (!truthy(a.fn(1)(x))) break; o.push(x); } return o; }, [1]);
def('skipWhile', 'm', a => { const l = needList(a.v(0)); let i = 0; while (i < l.length && truthy(a.fn(1)(l[i]))) i++; return l.slice(i); }, [1]);
def('indexOf', 'm', a => {
  const v = a.v(0);
  if (isStr(v)) return v.indexOf(needStr(a.v(1)), a.has(2) ? needNum(a.v(2)) : 0);
  return needList(v).findIndex(x => eq(x, a.v(1)));
});
def('lastIndexOf', 'm', a => {
  const v = a.v(0);
  if (isStr(v)) return v.lastIndexOf(needStr(a.v(1)));
  const l = needList(v);
  for (let i = l.length - 1; i >= 0; i--) if (eq(l[i], a.v(1))) return i;
  return -1;
});
def('indexWhere', 'm', a => needList(a.v(0)).findIndex(x => truthy(a.fn(1)(x))), [1]);
def('lastIndexWhere', 'm', a => { const l = needList(a.v(0)); for (let i = l.length - 1; i >= 0; i--) if (truthy(a.fn(1)(l[i]))) return i; return -1; }, [1]);
def('slice', 'm', a => { const l = needList(a.v(0)), k = needNum(a.v(1)); const o = []; for (let i = 0; i < l.length; i += k) o.push(l.slice(i, i + k)); return o; });
def('splitWhere', 'm', a => {
  const o = [[]];
  for (const x of needList(a.v(0))) { if (truthy(a.fn(1)(x))) o.push([]); else o[o.length - 1].push(x); }
  return o;
}, [1]);
def('sliceWhere', 'm', a => {
  const o = [];
  let prev;
  for (const x of needList(a.v(0))) {
    const k = truthy(a.fn(1)(x));
    if (!o.length || k !== prev) o.push([]);
    o[o.length - 1].push(x);
    prev = k;
  }
  return o;
}, [1]);
def('splitAt', 'm', a => { const l = needList(a.v(0)), i = needNum(a.v(1)); return [l.slice(0, i), l.slice(i)]; });
def('aggregate reduce', 'm', a => {
  const l = needList(a.v(0));
  const f = a.fn(1);
  if (a.has(2)) return l.reduce((acc, x) => f(acc, x), a.v(2));
  if (!l.length) err('aggregate() of an empty collection');
  return l.slice(1).reduce((acc, x) => f(acc, x), l[0]);
}, [1]);
def('accumulate', 'm', a => {
  const l = needList(a.v(0));
  const f = a.fn(1);
  let acc = a.has(2) ? a.v(2) : l[0];
  const o = [acc];
  for (const x of a.has(2) ? l : l.slice(1)) { acc = f(acc, x); o.push(acc); }
  return o;
}, [1]);
def('reverse', 'm', a => [...needList(a.v(0))].reverse());
def('mergeWith', 'm', a => mergeDeep(needDict(a.v(0)), needDict(a.v(1))));
def('isIterable', 'f', a => isList(a.v(0)));
def('defaultIfEmpty', 'm', a => { const l = needList(a.v(0)); return l.length ? l : a.v(1); });
def('join', 'm', a => {
  const r = a.v(0);
  if (isStr(r) && a.n === 2) return needList(a.v(1)).map(yaqlStr).join(r);
  if (isList(r) && a.n === 2 && isStr(a.v(1))) return r.map(yaqlStr).join(a.v(1));
  const l2 = needList(a.v(1));
  const pred = a.fn(2), sel = a.fn(3);
  const o = [];
  for (const x of needList(r)) for (const y of l2) if (truthy(pred(x, y))) o.push(sel(x, y));
  return o;
}, [2, 3]);

def('regex', 'f', a => {
  let flags = '';
  if (truthy(a.named('ignoreCase'))) flags += 'i';
  if (truthy(a.named('multiLine'))) flags += 'm';
  if (truthy(a.named('dotAll'))) flags += 's';
  return new Regex(toRegex(a.v(0), flags), a.v(0));
});
def('matches', 'm', a => {
  const r = a.v(0);
  if (r instanceof Regex) return r.re.test(needStr(a.v(1)));
  return toRegex(a.v(1)).test(needStr(r));
});
def('search', 'm', a => {
  const r = a.v(0);
  if (!(r instanceof Regex)) err('search() is a regex method: regex(pattern).search(string)');
  const m = r.re.exec(needStr(a.v(1)));
  if (!m) return null;
  return a.has(2) ? a.fnVars(2)(matchVars(m)) : m[0];
}, [2]);
def('searchAll', 'm', a => {
  const r = a.v(0);
  if (!(r instanceof Regex)) err('searchAll() is a regex method: regex(pattern).searchAll(string)');
  const re = new RegExp(r.re.source, r.re.flags.replace('g', '') + 'g');
  return [...needStr(a.v(1)).matchAll(re)].map(m => (a.has(2) ? a.fnVars(2)(matchVars(m)) : m[0]));
}, [2]);
const num = (v, d) => (v === undefined || v === null ? d : needNum(v));
function regexSplit(re, s, max) {
  if (max < 0) return s.split(new RegExp(re.source, re.flags.replace('g', '')));
  const out = [];
  const g = new RegExp(re.source, re.flags.replace('g', '') + 'g');
  let last = 0, m;
  while (out.length < max && (m = g.exec(s))) { out.push(s.slice(last, m.index)); last = m.index + m[0].length; if (!m[0].length) g.lastIndex++; }
  out.push(s.slice(last));
  return out;
}
function regexReplace(re, s, repl, cnt) {
  let k = 0;
  const g = new RegExp(re.source, re.flags.replace('g', '') + 'g');
  return s.replace(g, (...m) => {
    if (cnt >= 0 && k >= cnt) return m[0];
    k++;
    return typeof repl === 'function' ? yaqlStr(repl(m)) : needStr(repl).replace(/\\(\d)/g, (x, i) => m[Number(i)] ?? '');
  });
}
def('replaceBy', 'm', a => {
  const r = a.v(0);
  const re = r instanceof Regex ? r.re : toRegex(a.v(1));
  const s = r instanceof Regex ? needStr(a.v(1)) : needStr(r);
  const f = a.fnVars(2);
  return regexReplace(re, s, m => {
    const hasGroups = typeof m[m.length - 1] === 'object';
    const idx = m[m.length - (hasGroups ? 3 : 2)];
    const arr = Object.assign(m.slice(0, m.length - (hasGroups ? 3 : 2)), { index: idx, groups: hasGroups ? m[m.length - 1] : undefined });
    return f(matchVars(arr));
  }, a.has(3) ? needNum(a.v(3)) : num(a.named('count'), -1));
}, [2]);
def('escapeRegex', 'f', a => needStr(a.v(0)).replace(/[.*+?^${}()|[\]\\\-]/g, '\\$&'));
def('isRegex', 'f', a => a.v(0) instanceof Regex);

def('toUpper', 'm', a => needStr(a.v(0)).toUpperCase());
def('toLower', 'm', a => needStr(a.v(0)).toLowerCase());
def('split', 'm', a => {
  const r = a.v(0);
  if (r instanceof Regex) return regexSplit(r.re, needStr(a.v(1)), a.has(2) ? needNum(a.v(2)) : num(a.named('maxSplit'), -1));
  const s = needStr(r);
  if (a.v(1) instanceof Regex) return regexSplit(a.v(1).re, s, a.has(2) ? needNum(a.v(2)) : num(a.named('maxSplit'), -1));
  return pySplit(s, a.has(1) ? a.v(1) : null, a.has(2) ? needNum(a.v(2)) : num(a.named('maxSplits'), -1));
});
def('rightSplit', 'm', a => pyRSplit(needStr(a.v(0)), a.has(1) ? a.v(1) : null, a.has(2) ? needNum(a.v(2)) : num(a.named('maxSplits'), -1)));
def('str', 'f', a => yaqlStr(a.v(0)));
const stripChars = (s, chars, l, r) => {
  const set = chars == null ? null : needStr(chars);
  const inSet = c => (set == null ? /\s/.test(c) : set.includes(c));
  let i = 0, j = s.length;
  if (l) while (i < j && inSet(s[i])) i++;
  if (r) while (j > i && inSet(s[j - 1])) j--;
  return s.slice(i, j);
};
def('trim', 'm', a => stripChars(needStr(a.v(0)), a.has(1) ? a.v(1) : null, true, true));
def('trimLeft', 'm', a => stripChars(needStr(a.v(0)), a.has(1) ? a.v(1) : null, true, false));
def('trimRight', 'm', a => stripChars(needStr(a.v(0)), a.has(1) ? a.v(1) : null, false, true));
def('norm', 'fm', a => { const v = a.v(0); if (v === null) return null; const s = stripChars(needStr(v), a.has(1) ? a.v(1) : (a.named('chars') ?? null), true, true); return s === '' ? null : s; });
def('isEmpty', 'fm', a => {
  const v = a.v(0);
  if (v === null) return true;
  const trim = a.has(1) ? truthy(a.v(1)) : (a.named('trimSpaces') ?? true);
  const s = trim ? stripChars(needStr(v), a.has(2) ? a.v(2) : (a.named('chars') ?? null), true, true) : needStr(v);
  return s === '';
});
def('substring', 'm', a => {
  const s = needStr(a.v(0));
  let start = needNum(a.v(1));
  if (start < 0) start += s.length;
  const len = a.has(2) ? needNum(a.v(2)) : -1;
  return len < 0 ? s.slice(start) : s.slice(start, start + len);
});
def('toCharArray', 'm', a => [...needStr(a.v(0))]);
def('isString', 'f', a => isStr(a.v(0)));
def('startsWith', 'm', a => { const s = needStr(a.v(0)); for (let i = 1; i < a.n; i++) if (s.startsWith(needStr(a.v(i)))) return true; return false; });
def('endsWith', 'm', a => { const s = needStr(a.v(0)); for (let i = 1; i < a.n; i++) if (s.endsWith(needStr(a.v(i)))) return true; return false; });
def('hex', 'f', a => { const n = needNum(a.v(0)); return (n < 0 ? '-0x' : '0x') + Math.abs(n).toString(16); });
def('characters', 'f', () => err('characters() is not supported in preview'));

def('now', 'f', () => new Date());
def('localtz utctz', 'f', () => new Timespan(0));
def('datetime', 'f', a => {
  const v = a.v(0);
  if (isStr(v)) return parseDate(v);
  if (a.n === 1 && isNum(v)) return new Date(v * 1000);
  const p = ['year', 'month', 'day', 'hour', 'minute', 'second', 'microsecond'].map((k, i) => (a.has(i) ? needNum(a.v(i)) : (a.named(k) ?? (i < 3 ? 1 : 0))));
  return new Date(Date.UTC(p[0], p[1] - 1, p[2], p[3], p[4], p[5], p[6] / 1000));
});
def('timespan', 'f', a => {
  const u = { days: 864e5, hours: 36e5, minutes: 6e4, seconds: 1e3, milliseconds: 1, microseconds: 1e-3 };
  let ms = 0;
  for (const [k, f] of Object.entries(u)) ms += (a.named(k) ?? 0) * f;
  return new Timespan(ms);
});
def('format', 'm', a => { const d = a.v(0); if (!isDate(d)) err('format() is a datetime method: now().format("%Y-%m-%d")'); return strftime(d, needStr(a.v(1))); });
def('isDatetime', 'f', a => isDate(a.v(0)));
def('isTimespan', 'f', a => a.v(0) instanceof Timespan);

def('let', 'f', a => {
  const vars = {};
  for (let i = 0; i < a.n; i++) vars['$' + (i + 1)] = a.v(i);
  if (a.n) vars.$ = a.v(0);
  for (const r of a.rules) vars['$' + a.ruleKey(r)] = a.evalNode(r.v);
  return new CtxValue(a.ctx.child(vars));
});
def('with', 'f', a => {
  const vars = {};
  for (let i = 0; i < a.n; i++) vars['$' + (i + 1)] = a.v(i);
  if (a.n) vars.$ = a.v(0);
  return new CtxValue(a.ctx.child(vars));
});
def('unpack', 'm', a => {
  const l = needList(a.v(0));
  const vars = { $: l };
  l.forEach((x, i) => { vars['$' + (i + 1)] = x; });
  for (let i = 1; i < a.n; i++) vars['$' + a.v(i)] = l[i - 1];
  return new CtxValue(a.ctx.child(vars));
});
def('assert', 'm', a => { const v = a.v(0); if (!truthy(a.has(1) ? a.fn(1)(v) : v)) err(a.has(2) ? yaqlStr(a.v(2)) : 'Assertion failed'); return v; }, [1]);
def('def lambda call getContextData generate generateMany sequence cycle', 'fm', (a, name) => err(`${name}() is not supported in preview`));

// Mistral functions; data comes from options.mistral.
const mistral = (key, fallback) => a => {
  const m = a.ctx.root.mistral || {};
  if (typeof m[key] !== 'function') return fallback ? fallback(a) : err(`${key}() is not available in this preview`);
  const args = []; for (let i = 0; i < a.n; i++) args.push(a.v(i));
  const named = {}; for (const r of a.rules) named[a.ruleKey(r)] = a.evalNode(r.v);
  return m[key](args, named);
};
def('task', 'f', mistral('task'));
def('tasks', 'f', mistral('tasks'));
def('execution', 'f', mistral('execution'));
def('executions', 'f', mistral('executions'));
def('env', 'f', mistral('env', () => ({})));
def('global', 'f', mistral('global'));
def('uuid', 'f', () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
def('json_dump', 'f', a => JSON.stringify(toOutput(a.v(0))));
def('json_parse', 'f', a => { try { return JSON.parse(needStr(a.v(0))); } catch (e) { err('Invalid JSON: ' + e.message); } });
def('yaml_dump', 'f', a => yamlDump(toOutput(a.v(0))));
def('yaml_parse', 'f', a => { const s = needStr(a.v(0)); try { return JSON.parse(s); } catch { err('yaml_parse() only handles JSON-compatible YAML in preview'); } });

function yamlDump(v, ind = '') {
  if (isList(v)) return v.length ? v.map(x => `${ind}- ${isList(x) || isDict(x) ? '\n' + yamlDump(x, ind + '  ') : yamlScalar(x)}`).join('\n') : '[]';
  if (isDict(v)) return Object.keys(v).length ? Object.entries(v).map(([k, x]) => `${ind}${k}:${(isList(x) && x.length) || (isDict(x) && Object.keys(x).length) ? '\n' + yamlDump(x, ind + '  ') : ' ' + yamlScalar(x)}`).join('\n') : '{}';
  return yamlScalar(v);
}
function yamlScalar(v) {
  if (v === null) return 'null';
  if (isList(v)) return '[]';
  if (isDict(v)) return '{}';
  if (isStr(v)) return /^[\w./-][\w ./:-]*$/.test(v) && !/^(true|false|null|yes|no|~|\d.*)$/i.test(v) ? v : JSON.stringify(v);
  return String(v);
}

export const FUNCTION_NAMES = Object.keys(FN);
export function functionStyle(name) { const f = FN[name]; return f ? { f: f.f, m: f.m, lambdas: f.lambdas } : null; }

// ---------------------------------------------------------------- evaluator

class Args {
  constructor(ev, ctx, nodes, receiver, isMethod) {
    this.ev = ev;
    this.ctx = ctx;
    this.isMethod = isMethod;
    this.pos = [];
    this.rules = [];
    if (isMethod) this.pos.push({ value: receiver, done: true });
    for (const n of nodes) {
      if (n.t === 'rule') this.rules.push(n);
      else this.pos.push(n.t === 'novalue' ? { missing: true } : { node: n });
    }
    this.n = this.pos.length;
  }
  has(i) { return i < this.n && !this.pos[i].missing; }
  v(i) {
    const p = this.pos[i];
    if (!p || p.missing) return null;
    if (!p.done) { p.value = this.ev(p.node, this.ctx); p.done = true; }
    return p.value;
  }
  fnVars(i) {
    const p = this.pos[i];
    return vars => this.ev(p.node, this.ctx.child(vars));
  }
  fn(i) {
    const p = this.pos[i];
    if (!p || p.missing) return null;
    if (p.done) return () => p.value;
    return (...xs) => {
      const vars = {};
      xs.forEach((x, k) => { vars['$' + (k + 1)] = x; });
      if (xs.length) vars.$ = xs[0];
      return this.ev(p.node, this.ctx.child(vars));
    };
  }
  evalNode(n) { return this.ev(n, this.ctx); }
  ruleKey(r) { return r.k.t === 'kw' ? r.k.v : yaqlStr(this.ev(r.k, this.ctx)); }
  named(name) { const r = this.rules.find(x => x.k.t === 'kw' && x.k.v === name); return r ? this.ev(r.v, this.ctx) : undefined; }
}

function attr(obj, name, node) {
  if (isDict(obj)) {
    if (!(name in obj)) throw new YaqlError(`Key "${name}" not found. Available: ${Object.keys(obj).slice(0, 12).join(', ') || 'none'}`, node.pos, 'eval', node.end);
    return obj[name];
  }
  if (isList(obj)) return obj.map(x => attr(x, name, node));
  if (isDate(obj) && DATE_PROPS[name]) return DATE_PROPS[name](obj);
  if (obj instanceof Timespan && SPAN_PROPS[name]) return SPAN_PROPS[name](obj);
  if (obj === null || obj === undefined) throw new YaqlError(`Cannot read "${name}" of null (use ?. to allow null)`, node.pos, 'eval', node.end);
  throw new YaqlError(`Cannot read "${name}" of ${typeName(obj)} ${short(obj)}`, node.pos, 'eval', node.end);
}

function index(obj, args, node) {
  const k = args.v(1);
  if (isList(obj)) {
    const i = needNum(k, 'index');
    const j = i < 0 ? obj.length + i : i;
    if (j < 0 || j >= obj.length) throw new YaqlError(`Index ${i} out of range (length ${obj.length})`, node.pos, 'eval', node.end);
    return obj[j];
  }
  if (isDict(obj)) {
    if (k in obj) return obj[k];
    if (args.has(2)) return args.v(2);
    throw new YaqlError(`Key ${short(k)} not found`, node.pos, 'eval', node.end);
  }
  throw new YaqlError(`Cannot index ${typeName(obj)} ${short(obj)}`, node.pos, 'eval', node.end);
}

function callFn(name, node, ctx, receiver, isMethod) {
  const f = FN[name];
  const at = (msg) => new YaqlError(msg, node.pos, 'eval', node.nameEnd || node.end);
  if (!f) throw at(`Unknown function "${name}"`);
  if (isMethod && !f.m) throw at(`"${name}" is not a method: write ${name}(${short(receiver)}) instead`);
  if (!isMethod && !f.f) throw at(`"${name}" must be called as a method, e.g. $.list.${name}(…)`);
  const a = new Args(evaluateNode, ctx, node.args, receiver, isMethod);
  try { return f.impl(a, name); } catch (e) {
    if (e instanceof YaqlError && e.pos === null) { e.pos = node.pos; e.end = node.end; }
    throw e;
  }
}

function evaluateNode(node, ctx) {
  switch (node.t) {
    case 'const': return node.v;
    case 'kw': return node.v;
    case 'var': return ctx.get(node.name);
    case 'wrap': return evaluateNode(node.e, ctx);
    case 'list': return node.items.filter(i => i.t !== 'novalue').map(i => (i.t === 'rule' ? err('"=>" is not allowed in a list') : evaluateNode(i, ctx)));
    case 'map': {
      const o = {};
      for (const i of node.items) {
        if (i.t !== 'rule') throw new YaqlError('Use key => value inside {}', i.pos, 'eval', i.end);
        o[i.k.t === 'kw' ? i.k.v : yaqlStr(evaluateNode(i.k, ctx))] = evaluateNode(i.v, ctx);
      }
      return o;
    }
    case 'call': return callFn(node.name, node, ctx, null, false);
    case 'idx': {
      const obj = evaluateNode(node.e, ctx);
      const a = new Args(evaluateNode, ctx, node.args, obj, true);
      return index(obj, a, node);
    }
    case 'un': {
      if (node.op === 'not') return !truthy(evaluateNode(node.e, ctx));
      const v = evaluateNode(node.e, ctx);
      if (v instanceof Timespan) return new Timespan(node.op === '-' ? -v.ms : v.ms);
      return node.op === '-' ? -needNum(v) : needNum(v);
    }
    case 'bin': return wrapPos(() => binary(node, ctx), node);
    case 'rule': throw new YaqlError('"=>" is only allowed in function arguments', node.pos, 'eval', node.end);
    default: throw new YaqlError('Unsupported expression', node.pos, 'eval', node.end);
  }
}

function wrapPos(fn, node) {
  try { return fn(); } catch (e) {
    if (e instanceof YaqlError && e.pos === null) { e.pos = node.opPos ?? node.pos; e.end = node.end; }
    throw e;
  }
}

function binary(node, ctx) {
  const { op } = node;
  if (op === 'and') { const l = evaluateNode(node.l, ctx); return truthy(l) ? evaluateNode(node.r, ctx) : l; }
  if (op === 'or') { const l = evaluateNode(node.l, ctx); return truthy(l) ? l : evaluateNode(node.r, ctx); }
  if (op === '.' || op === '?.') {
    const obj = evaluateNode(node.l, ctx);
    if (op === '?.' && (obj === null || obj === undefined)) return null;
    const r = node.r;
    if (r.t === 'call') return callFn(r.name, r, ctx, obj, true);
    if (r.t === 'kw') return attr(obj, r.v, r);
    return evaluateNode(r, ctx.child({ $: obj, $1: obj }));
  }
  if (op === '->') {
    const l = evaluateNode(node.l, ctx);
    if (l instanceof CtxValue) return evaluateNode(node.r, l.ctx);
    return evaluateNode(node.r, ctx.child({ $: l, $1: l }));
  }
  const a = evaluateNode(node.l, ctx);
  const b = evaluateNode(node.r, ctx);
  switch (op) {
    case '=': return eq(a, b);
    case '!=': return !eq(a, b);
    case '<': case '<=': case '>': case '>=': return compare(a, b, op);
    case '+': return plus(a, b);
    case '-': return minus(a, b);
    case '*': return times(a, b);
    case '/': return divide(a, b, Number.isInteger(a) && Number.isInteger(b) && !node.l.float && !node.r.float);
    case 'mod': return modulo(a, b);
    case 'in':
      if (isStr(b)) return b.includes(needStr(a, 'left side of "in"'));
      if (isList(b)) return b.some(x => eq(x, a));
      err(`"in" needs a list or a string on the right, got ${typeName(b)} ${short(b)}`);
      break;
    case '=~': return toRegex(b).test(needStr(a));
    case '!~': return !toRegex(b).test(needStr(a));
    default: break;
  }
  err(`Unknown operator ${op}`);
}

export function toOutput(v) {
  if (v instanceof CtxValue) err('Expression returns a context; add "-> expression"');
  if (isDate(v)) return pyRepr(v);
  if (v instanceof Timespan) return pyRepr(v);
  if (v instanceof Regex) return pyRepr(v);
  if (isList(v)) return v.map(toOutput);
  if (isDict(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toOutput(x)]));
  return v === undefined ? null : v;
}

// Evaluates a YAQL expression (without <% %>). data is bound to $.
export function evaluate(src, data, { mistral } = {}) {
  const ast = typeof src === 'string' ? parse(src) : src;
  const root = new Ctx(null, { $: data, $1: data });
  root.mistral = mistral;
  return toOutput(evaluateNode(ast, root));
}

// Walks the AST; visit(node, {lambda}) where lambda tells if $ is rebound.
export function walk(node, visit, lambda = false) {
  if (!node) return;
  visit(node, lambda);
  switch (node.t) {
    case 'wrap': walk(node.e, visit, lambda); break;
    case 'list': case 'map': node.items.forEach(i => walk(i, visit, lambda)); break;
    case 'rule': walk(node.k, visit, lambda); walk(node.v, visit, lambda); break;
    case 'idx': walk(node.e, visit, lambda); node.args.forEach(i => walk(i, visit, lambda)); break;
    case 'un': walk(node.e, visit, lambda); break;
    case 'call': {
      const st = FN[node.name];
      node.args.forEach((x, i) => walk(x, visit, lambda || !!(st && st.lambdas.includes(i))));
      break;
    }
    case 'bin':
      walk(node.l, visit, lambda);
      if ((node.op === '.' || node.op === '?.') && node.r.t === 'call') {
        const st = FN[node.r.name];
        visit(node.r, lambda);
        node.r.args.forEach((x, i) => walk(x, visit, lambda || !!(st && st.lambdas.includes(i + 1))));
      } else if ((node.op === '.' || node.op === '?.') && node.r.t !== 'kw') walk(node.r, visit, true);
      else if (node.op === '->') walk(node.r, visit, true);
      else walk(node.r, visit, lambda);
      break;
    default: break;
  }
}
