'use strict';
// Shared helpers: health-check, background start, browser open (with lock), event post.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = Number(process.env.BRAIN_PORT) || 3333;
const URL_UI = `http://localhost:${PORT}`;
const DIR = __dirname;
const SPAWN_LOCK = path.join(DIR, '.spawn.lock');
const OPEN_LOCK = path.join(DIR, '.open.lock');

function request(method, p, body, timeout = 600) {
  return new Promise((resolve) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: p, method, timeout,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
    }, (res) => {
      let buf = '';
      res.on('data', (c) => (buf += c));
      res.on('end', () => { try { resolve(JSON.parse(buf)); } catch { resolve(null); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    if (data) req.write(data);
    req.end();
  });
}

const health = () => request('GET', '/health', null, 500);
const post = (p, body) => request('POST', p, body, 1500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Atomically take a lock file unless a fresh one exists (age < ttl ms).
function takeLock(file, ttl) {
  try {
    const age = Date.now() - fs.statSync(file).mtimeMs;
    if (age < ttl) return false;
    fs.unlinkSync(file);
  } catch {}
  try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); return true; } catch { return false; }
}

function startServer(root) {
  const args = [path.join(DIR, 'server.js')];
  if (root) args.push(root);
  const out = fs.openSync(path.join(DIR, 'server.log'), 'a');
  const child = spawn(process.execPath, args, {
    cwd: DIR, detached: true, windowsHide: true, stdio: ['ignore', out, out],
  });
  child.unref();
}

function openBrowser() {
  let cmd, args;
  if (process.platform === 'win32') { cmd = 'rundll32.exe'; args = ['url.dll,FileProtocolHandler', URL_UI]; }
  else if (process.platform === 'darwin') { cmd = 'open'; args = [URL_UI]; }
  else { cmd = 'xdg-open'; args = [URL_UI]; }
  try { spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch {}
}

/**
 * Make sure the visualizer is running.
 * open: 'never' | 'ifStarted' (only if we just launched it) | 'ifNoClient' (no browser tab connected)
 */
async function ensureServer({ open = 'ifStarted', root = null } = {}) {
  let h = await health();
  let started = false;
  if (!h) {
    if (takeLock(SPAWN_LOCK, 6000)) { startServer(root); started = true; }
    for (let i = 0; i < 30 && !h; i++) { await sleep(150); h = await health(); }
  }
  if (!h) return { ok: false };
  const want = (open === 'ifStarted' && started) || (open === 'ifNoClient' && h.clients === 0) || open === 'always';
  let opened = false;
  if (want && takeLock(OPEN_LOCK, open === 'always' ? 3000 : 20000)) { openBrowser(); opened = true; }
  return { ok: true, started, opened, health: h };
}

module.exports = { ensureServer, health, post, openBrowser, URL_UI, PORT };
