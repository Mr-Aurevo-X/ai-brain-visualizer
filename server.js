'use strict';
// Claude Brain Visualizer — local server (HTTP + WebSocket + recursive fs watcher)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.BRAIN_PORT) || 3333;
const HOST = '127.0.0.1';
const DIR = __dirname;
const STATE_FILE = path.join(DIR, 'last-root.json');
const CONFIG_FILE = path.join(DIR, 'config.json'); // optional, see config.example.json
let CONFIG = {};
try { CONFIG = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch {}
const PINNED = !!(CONFIG.pin && CONFIG.root);
const MAX_EXTRA = 600;
const MAX_NODES = 2500;
const MAX_DEPTH = 10;
const IGNORE = new Set([
  'node_modules', '.git', '.svn', '.hg', '.next', '.nuxt', '.cache', '__pycache__',
  '.venv', 'venv', '.pytest_cache', '.mypy_cache', '.idea', '.vs', '.gradle',
  'DerivedDataCache', 'Intermediate', '$RECYCLE.BIN', 'System Volume Information',
  'build', 'dist', 'out', 'bin', 'obj', 'target', 'Binaries', 'Saved', '.turbo', '.expo',
  '.dart_tool', 'coverage', '.parcel-cache', '.svelte-kit', '.angular', 'Pods',
  ...(CONFIG.ignore || []),
]);
const isWin = process.platform === 'win32';

// ---------------------------------------------------------------- state
let root = null;
let tree = [];               // [{ id, p, d }]
let idIndex = new Map();     // lowercased id -> id
let watcher = null;
let rescanTimer = null;
const mtimes = new Map();    // lowercased id -> last seen mtime (filters last-access noise)
const fileStats = new Map(); // id -> { r, w }
const extra = new Map();     // ids touched by Claude beyond the scan cap: id -> isDir
const counters = { total: 0, read: 0, write: 0, bash: 0, think: 0 };
const log = [];              // recent events (for late joiners)

// ---------------------------------------------------------------- thermal map: real files written, per root, kept on disk
const HOT_FILE = path.join(DIR, 'hot.json');
let hotAll = {}; try { hotAll = JSON.parse(fs.readFileSync(HOT_FILE, 'utf8')) || {}; } catch {}
let hotSaveTimer = null;
const hotOf = () => (root ? (hotAll[key(root)] ||= {}) : {});
function hotList() {
  return Object.entries(hotOf()).map(([p, v]) => ({ p, w: v.w, t: v.t })).sort((a, b) => b.w - a.w || b.t - a.t).slice(0, 40);
}
function hotAdd(rel) {
  const H = hotOf(), v = H[rel] || { w: 0, t: 0 }; v.w++; v.t = Date.now(); H[rel] = v;
  const keys = Object.keys(H); if (keys.length > 400) keys.sort((a, b) => H[a].t - H[b].t).slice(0, keys.length - 400).forEach((k) => delete H[k]);
  clearTimeout(hotSaveTimer); hotSaveTimer = setTimeout(() => { try { fs.writeFileSync(HOT_FILE, JSON.stringify(hotAll)); } catch {} }, 1500);
}

function norm(p) { return p.split(path.sep).join('/'); }
function key(id) { return isWin ? id.toLowerCase() : id; }

function relId(p) {
  if (!root || !p || typeof p !== 'string') return null;
  const abs = path.resolve(root, p);
  const r = path.relative(root, abs);
  if (r.startsWith('..') || path.isAbsolute(r)) return null;
  const id = norm(r);
  return idIndex.get(key(id)) || id;
}

function isIgnored(relPath) {
  return relPath.split(/[\\/]/).some((seg) => IGNORE.has(seg));
}

// ---------------------------------------------------------------- scan
function scan() {
  if (!root) { tree = []; idIndex = new Map(); return; }
  const out = [{ id: '', p: null, d: 1 }];
  const idx = new Map([['', '']]);
  const queue = [{ abs: root, id: '', depth: 0 }];
  while (queue.length && out.length < MAX_NODES) {
    const { abs, id, depth } = queue.shift();
    let ents;
    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch { continue; }
    ents.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of ents) {
      if (out.length >= MAX_NODES) break;
      if (IGNORE.has(e.name) || e.isSymbolicLink()) continue;
      const cid = id ? id + '/' + e.name : e.name;
      const dir = e.isDirectory();
      out.push({ id: cid, p: id, d: dir ? 1 : 0 });
      idx.set(key(cid), cid);
      if (dir && depth + 1 < MAX_DEPTH) queue.push({ abs: path.join(abs, e.name), id: cid, depth: depth + 1 });
    }
  }
  for (const [eid, isDir] of extra) {
    if (idx.has(key(eid))) continue;
    if (!fs.existsSync(path.join(root, eid))) { extra.delete(eid); continue; }
    pushPath(out, idx, eid, isDir);
  }
  tree = out;
  idIndex = idx;
}

// Insert id (and any missing ancestors) into a tree list.
function pushPath(out, idx, id, isDir) {
  const parts = id.split('/');
  let parent = '';
  for (let i = 0; i < parts.length; i++) {
    const cid = parts.slice(0, i + 1).join('/');
    if (!idx.has(key(cid))) {
      out.push({ id: cid, p: parent, d: i < parts.length - 1 || isDir ? 1 : 0 });
      idx.set(key(cid), cid);
    }
    parent = idx.get(key(cid));
  }
}

function addPath(id) {
  if (!id || idIndex.has(key(id))) return false;
  let isDir = false;
  try { isDir = fs.statSync(path.join(root, id)).isDirectory(); } catch {}
  extra.set(id, isDir);
  if (extra.size > MAX_EXTRA) extra.delete(extra.keys().next().value);
  pushPath(tree, idIndex, id, isDir);
  return true;
}

function scheduleRescan(delay = PINNED ? 1500 : 350) {
  clearTimeout(rescanTimer);
  rescanTimer = setTimeout(() => {
    scan();
    broadcast({ kind: 'tree', root, tree, files: Object.fromEntries(fileStats) });
  }, delay);
}

// ---------------------------------------------------------------- watcher
function startWatcher() {
  if (watcher) { try { watcher.close(); } catch {} watcher = null; }
  if (!root) return;
  try {
    watcher = fs.watch(root, { recursive: true }, (evt, filename) => {
      if (!filename) return;
      const f = filename.toString();
      if (isIgnored(f)) return;
      const id = norm(f);
      let st = null;
      try { st = fs.statSync(path.join(root, f)); } catch {}
      if (evt === 'change') {
        // Directory "change" = attribute/last-access noise (our own scans trigger it on Windows): ignore.
        if (!st || st.isDirectory()) return;
        // File "change" without a new mtime = last-access update from a read: ignore.
        const k = key(id), m = st.mtimeMs, prev = mtimes.get(k);
        mtimes.set(k, m);
        if (prev !== undefined && prev === m) return;
        if (prev === undefined && Date.now() - m > 5000) return;
        if (mtimes.size > 5000) mtimes.delete(mtimes.keys().next().value);
        broadcast({ kind: 'fs', evt, id: idIndex.get(k) || id, timestamp: Date.now() });
        scheduleStats();
        return; // content change only: no tree rescan needed
      }
      broadcast({ kind: 'fs', evt: st ? 'add' : 'remove', id: idIndex.get(key(id)) || id, timestamp: Date.now() });
      scheduleRescan();
      scheduleStats();
    });
    watcher.on('error', () => {});
  } catch (e) {
    console.error('[brain] watch failed:', e.message);
  }
}

function setRoot(newRoot) {
  if (!newRoot) return false;
  let abs;
  try {
    abs = path.resolve(newRoot);
    if (!fs.statSync(abs).isDirectory()) return false;
  } catch { return false; }
  if (root && key(abs) === key(root)) return false;
  root = abs;
  fileStats.clear();
  extra.clear();
  scan();
  startWatcher();
  try { fs.writeFileSync(STATE_FILE, JSON.stringify({ root })); } catch {}
  broadcast({ kind: 'tree', root, tree, files: {}, hot: hotList() });
  console.log('[brain] watching', root);
  pstats = null; pstatsLast = 0;
  setTimeout(() => computeStats().catch(() => {}), 500);
  return true;
}

// ---------------------------------------------------------------- events
const sessionsSeen = new Map(); // session -> last seen ms
function trackSession(id) {
  const now = Date.now();
  if (id) sessionsSeen.set(String(id).slice(0, 8), now);
  for (const [k, t] of sessionsSeen) if (now - t > 10 * 60 * 1000) sessionsSeen.delete(k);
  return sessionsSeen.size;
}
function nearestShown(id) {
  const parts = id.split('/');
  while (parts.length) { parts.pop(); const p = parts.join('/'); if (idIndex.has(key(p))) return idIndex.get(key(p)); }
  return '';
}

// Find the most specific existing path inside the root mentioned in a shell command.
function commandTarget(cmd, cwd) {
  const base = cwd && relId(cwd) !== null ? path.resolve(cwd) : null;
  let best = null;
  if (cmd && typeof cmd === 'string') {
    const toks = cmd.match(/"[^"]+"|'[^']+'|[^\s;|&<>()]+/g) || [];
    let cd = base;
    for (let raw of toks.slice(0, 60)) {
      const t = raw.replace(/^["']|["']$/g, '').replace(/^~(?=[\\/])/, require('os').homedir());
      if (t.length < 2 || /^-/.test(t) || !/[\\/.]/.test(t) || /^[a-z]+:\/\//i.test(t)) continue;
      let p = t.replace(/^\/([a-zA-Z])\//, '$1:/'); // git-bash /d/Dev -> d:/Dev
      const abs = path.resolve(cd || root, p);
      if (relId(abs) === null) continue;
      try { fs.statSync(abs); } catch { continue; }
      if (!best || abs.length > best.length) best = abs;
    }
  }
  return best || base;
}

const TYPES = new Set(['read', 'write', 'bash', 'think']);

function handleEvent(ev) {
  const type = TYPES.has(ev.type) ? ev.type : 'think';
  const phase = ev.phase === 'pre' || ev.phase === 'post' ? ev.phase : null;

  // Dynamic project detection: follow the session's cwd unless the file already lives in the current root.
  if (ev.cwd && !PINNED) {
    const inside = ev.file && relId(ev.file) !== null;
    if (!root || !inside) setRoot(ev.cwd);
  }
  if (!root && ev.file && !PINNED) {
    try { setRoot(path.dirname(path.resolve(ev.file))); } catch {}
  }

  // Shell commands: target the path mentioned in the command, else the session's working dir.
  let file = ev.file;
  if (type === 'bash' && !file) file = commandTarget(ev.detail, ev.cwd);

  let id = file ? relId(file) : null;
  let via = null; // set when the signal lands on a folder standing in for a non-displayed file
  if (id !== null && !idIndex.has(key(id))) {
    if (type === 'write' && tree.length < MAX_NODES) {
      // New file in a project that still fits on screen: graft it.
      addPath(id);
      broadcast({ kind: 'tree', root, tree, files: Object.fromEntries(fileStats) });
      id = idIndex.get(key(id)) || id;
    } else {
      // Not displayed: bring the signal back to the nearest displayed folder.
      via = id;
      id = nearestShown(id);
    }
  }

  const demo = !!ev.demo; // demo events animate but don't pollute counters / heat map
  if (phase !== 'post' && !demo) {
    counters.total++;
    counters[type]++;
  }
  if (id !== null && !demo) {
    const s = fileStats.get(id) || { r: 0, w: 0 };
    if (type === 'read' && phase !== 'post') s.r++;
    if (type === 'write' && phase !== 'pre') s.w++;
    fileStats.set(id, s);
  }
  // thermal map counts the real file (even when the scene only shows its folder)
  let hotChanged = false;
  if (type === 'write' && phase !== 'pre' && !demo && file) { const rel = relId(file); if (rel) { hotAdd(rel); hotChanged = true; } }

  const msg = {
    kind: 'event',
    type, phase,
    tool: String(ev.tool || type).slice(0, 80),
    file: file ? String(file) : null,
    id,
    via,
    detail: ev.detail ? String(ev.detail).slice(0, 300) : null,
    timestamp: Number(ev.timestamp) || Date.now(),
    session: ev.session ? String(ev.session).slice(0, 8) : null,
    tuid: ev.tuid ? String(ev.tuid).slice(0, 64) : null,
    sessions: trackSession(ev.session),
    counters,
    stat: id !== null ? fileStats.get(id) : null,
    hot: hotChanged ? hotList() : undefined,
  };
  log.push(msg);
  if (log.length > 120) log.shift();
  broadcast(msg);
}

// ---------------------------------------------------------------- project stats (full async scan)
const fsp = fs.promises;
const LANGS = {
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript',
  py: 'Python', cs: 'C#', cpp: 'C++', cc: 'C++', cxx: 'C++', c: 'C', h: 'C/C++ header', hpp: 'C/C++ header',
  java: 'Java', kt: 'Kotlin', kts: 'Kotlin', go: 'Go', rs: 'Rust', rb: 'Ruby', php: 'PHP', lua: 'Lua', swift: 'Swift',
  dart: 'Dart', ps1: 'PowerShell', psm1: 'PowerShell', sh: 'Shell', bash: 'Shell', bat: 'Batch', cmd: 'Batch',
  html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'CSS', less: 'CSS', vue: 'Vue', svelte: 'Svelte',
  sql: 'SQL', gd: 'GDScript', glsl: 'Shader', hlsl: 'Shader', usf: 'Shader', ush: 'Shader', xaml: 'XAML',
};
const MAX_LOC_FILE = 2 * 1024 * 1024;
let pstats = null, pstatsRun = 0, pstatsTimer = null, pstatsLast = 0;

function countLines(buf) { let n = 0, i = 0; while ((i = buf.indexOf(10, i) + 1) > 0) n++; if (buf.length && buf[buf.length - 1] !== 10) n++; return n; }

async function computeStats() {
  if (!root) return;
  const run = ++pstatsRun, r0 = root, t0 = Date.now();
  const st = { root: r0, dirs: 0, files: 0, bytes: 0, loc: 0, codeFiles: 0, langs: {}, exts: 0, ignBytes: 0, ignDone: false, done: false, started: t0, ms: 0 };
  const ignStack = []; // ignored folders (deps, builds, .git): counted for disk size only
  const extSet = new Set();
  const stack = [r0];
  let lastSend = 0;
  while (stack.length) {
    if (run !== pstatsRun || root !== r0) return; // superseded
    const d = stack.pop();
    let ents;
    try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { continue; }
    const jobs = [];
    for (const e of ents) {
      if (e.isSymbolicLink()) continue;
      const p = path.join(d, e.name);
      if (IGNORE.has(e.name)) { if (e.isDirectory()) ignStack.push(p); continue; }
      if (e.isDirectory()) { st.dirs++; stack.push(p); continue; }
      if (!e.isFile()) continue;
      st.files++;
      const ext = e.name.includes('.') ? e.name.split('.').pop().toLowerCase() : '';
      if (ext) extSet.add(ext);
      const lang = LANGS[ext];
      jobs.push((async () => {
        try {
          const { size } = await fsp.stat(p);
          st.bytes += size;
          if (lang && size <= MAX_LOC_FILE) {
            const n = countLines(await fsp.readFile(p));
            st.loc += n; st.codeFiles++;
            const L = (st.langs[lang] = st.langs[lang] || { loc: 0, files: 0 }); L.loc += n; L.files++;
          }
        } catch {}
      })());
      if (jobs.length >= 48) { await Promise.all(jobs); jobs.length = 0; }
    }
    await Promise.all(jobs);
    st.exts = extSet.size;
    if (Date.now() - lastSend > 1000) { lastSend = Date.now(); st.ms = lastSend - t0; pstats = { ...st }; broadcast({ kind: 'pstats', stats: pstats }); }
  }
  st.done = true; st.ms = Date.now() - t0; st.exts = extSet.size;
  pstats = { ...st }; broadcast({ kind: 'pstats', stats: pstats });
  // second pass: disk size of ignored folders (node_modules, build, .git…)
  while (ignStack.length) {
    if (run !== pstatsRun || root !== r0) return;
    const d = ignStack.pop();
    let ents;
    try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { continue; }
    const jobs = [];
    for (const e of ents) {
      if (e.isSymbolicLink()) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) ignStack.push(p);
      else if (e.isFile()) jobs.push(fsp.stat(p).then((x) => { st.ignBytes += x.size; }, () => {}));
      if (jobs.length >= 64) { await Promise.all(jobs); jobs.length = 0; }
    }
    await Promise.all(jobs);
    if (Date.now() - lastSend > 1000) { lastSend = Date.now(); pstats = { ...st }; broadcast({ kind: 'pstats', stats: pstats }); }
  }
  st.ignDone = true;
  pstats = st; pstatsLast = Date.now();
  broadcast({ kind: 'pstats', stats: pstats });
  console.log('[brain] disk size: ' + (st.bytes / 1073741824).toFixed(2) + ' GB projects + ' + (st.ignBytes / 1073741824).toFixed(2) + ' GB deps/builds');
  console.log(`[brain] stats: ${st.dirs} dirs, ${st.files} files, ${st.loc} LOC in ${st.ms} ms`);
}

// Re-run after disk activity settles (at most once a minute).
function scheduleStats(delay = 20000) {
  clearTimeout(pstatsTimer);
  const wait = Math.max(delay, 60000 - (Date.now() - pstatsLast));
  pstatsTimer = setTimeout(() => computeStats().catch(() => {}), wait);
}

// ---------------------------------------------------------------- http
const INDEX = path.join(DIR, 'public', 'index.html');

function readBody(req, cb) {
  let body = '';
  req.on('data', (c) => {
    body += c;
    if (body.length > 1e6) req.destroy();
  });
  req.on('end', () => {
    try { cb(null, body ? JSON.parse(body) : {}); } catch (e) { cb(e); }
  });
}

function localOrigin(origin) {
  if (!origin) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin);
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/previews.html')) {
    fs.readFile(url.pathname === '/previews.html' ? path.join(DIR, 'public', 'previews.html') : INDEX, (err, buf) => {
      if (err) { res.writeHead(500); return res.end('index.html missing'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/health') {
    return json(res, 200, { ok: true, app: 'claude-brain-visualizer', pid: process.pid, clients: wss.clients.size, root, nodes: tree.length });
  }
  if (req.method === 'GET' && url.pathname === '/state') {
    return json(res, 200, { root, tree, counters, files: Object.fromEntries(fileStats), hot: hotList() });
  }
  if (req.method === 'POST' && (url.pathname === '/event' || url.pathname === '/root')) {
    if (!localOrigin(req.headers.origin)) return json(res, 403, { ok: false, error: 'origin' });
    return readBody(req, (err, data) => {
      if (err || typeof data !== 'object' || !data) return json(res, 400, { ok: false });
      if (url.pathname === '/root') return json(res, 200, { ok: true, changed: PINNED ? false : setRoot(data.root), root, pinned: PINNED });
      handleEvent(data);
      json(res, 200, { ok: true });
    });
  }
  if (req.method === 'POST' && url.pathname === '/hot/clear') {
    if (!localOrigin(req.headers.origin)) return json(res, 403, { ok: false });
    if (root) delete hotAll[key(root)];
    try { fs.writeFileSync(HOT_FILE, JSON.stringify(hotAll)); } catch {}
    broadcast({ kind: 'hot', hot: hotList() });
    return json(res, 200, { ok: true });
  }
  if (req.method === 'POST' && url.pathname === '/shutdown') {
    if (!localOrigin(req.headers.origin)) return json(res, 403, { ok: false });
    json(res, 200, { ok: true });
    setTimeout(() => process.exit(0), 50);
    return;
  }
  res.writeHead(404); res.end('not found');
});

// ---------------------------------------------------------------- websocket
const wss = new WebSocketServer({
  server,
  verifyClient: (info) => localOrigin(info.origin),
});

function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const c of wss.clients) if (c.readyState === 1) c.send(s);
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ kind: 'hello', root, tree, counters, files: Object.fromEntries(fileStats), log, pstats, hot: hotList() }));
});

// ---------------------------------------------------------------- boot
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.error('[brain] port', PORT, 'already in use — another instance is running.'); process.exit(0); }
  console.error(e); process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[brain] http://localhost:${PORT}  (pid ${process.pid})`);
  let initial = PINNED ? CONFIG.root : process.argv[2];
  if (!initial) { try { initial = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')).root; } catch {} }
  if (initial) setRoot(initial);
});
