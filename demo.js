'use strict';
// Choreographed demo on the watched project:  node demo.js [seconds] [agents]
const http = require('http');
const { ensureServer, post, PORT } = require('./ensure');
const DUR = (Number(process.argv[2]) || 60) * 1000;
const NAG = Math.max(1, Math.min(20, Number(process.argv[3]) || 4));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getState = () => new Promise((res) => http.get('http://127.0.0.1:' + PORT + '/state', (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(JSON.parse(b))); }));

(async () => {
  await ensureServer({ open: 'ifNoClient' });
  const st = await getState();
  const root = st.root.replace(/\\/g, '/');
  const files = st.tree.filter((n) => !n.d && n.id.split('/').length >= 2).map((n) => n.id);
  const dirs = st.tree.filter((n) => n.d && n.id).map((n) => n.id);
  // each session works mostly inside one project
  // work areas = second-level folders (more variety than the few top-level ones), biggest first
  const areaCount = new Map(); for (const f of files) { const p = f.split('/'); if (p.length >= 3) { const a = p[0] + '/' + p[1]; areaCount.set(a, (areaCount.get(a) || 0) + 1); } }
  const tops = [...areaCount.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]).slice(0, 30).sort(() => Math.random() - 0.5);
  if (!tops.length) tops.push(...new Set(files.map((f) => f.split('/')[0])));
  const sessions = Array.from({ length: NAG }, (_, i) => ({ id: 'demo-agent' + String(i + 1).padStart(2, '0') + '-' + Math.random().toString(36).slice(2, 6), top: tops[i % tops.length] }));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const fileOf = (s) => { const own = files.filter((f) => f.startsWith(s.top + '/')); return pick(own.length && Math.random() < 0.8 ? own : files); };
  const cmds = ['git status', 'npm test', 'npm run build', 'git diff --stat', 'pytest -q', 'node scripts/check.js', 'ls'];
  const send = (s, ev) => post('/event', { ...ev, demo: true, session: s.id, cwd: root + '/' + s.top, timestamp: Date.now() });
  console.log(`demo: ${DUR / 1000}s on ${root} (${files.length} files, sessions in: ${sessions.map((s) => s.top).join(', ')})`);
  const end = Date.now() + DUR;
  await Promise.all(sessions.map(async (s, i) => {
    await sleep(i < 5 ? i * 700 : 4000 + (i - 5) * 3500); // 5 agents start, the others join one by one
    while (Date.now() < end) {
      const r = Math.random();
      if (r < 0.42) await send(s, { type: 'read', tool: pick(['Read', 'Read', 'Grep']), file: root + '/' + fileOf(s) });
      else if (r < 0.66) {
        const f = root + '/' + fileOf(s), tool = Math.random() < 0.25 ? 'Write' : 'Edit';
        await send(s, { type: 'write', tool, file: f, phase: 'pre' });
        await sleep(700);
        await send(s, { type: 'write', tool, file: f, phase: 'post' });
      } else if (r < 0.86) {
        const d = Math.random() < 0.5 ? pick(dirs.filter((x) => x.startsWith(s.top)) .concat([s.top])) : s.top;
        await post('/event', { type: 'bash', tool: 'Bash', detail: pick(cmds), demo: true, session: s.id, cwd: root + '/' + d, timestamp: Date.now() });
      } else if (r < 0.92) {
        // long-running command (build / tests / full scan): shows in "running" + periodic beams
        const tuid = 'demo-' + s.id + '-' + Date.now(), long = Math.random() < 0.4;
        const ev = { type: 'bash', tool: 'Bash', detail: long ? 'find . -name "*.gradle*"' : pick(['npm run build', 'pytest -q', './gradlew assembleDebug']), demo: true, session: s.id, tuid, cwd: long ? root : root + '/' + s.top };
        await post('/event', { ...ev, phase: 'pre', timestamp: Date.now() });
        await sleep(4000 + Math.random() * 4000);
        await post('/event', { ...ev, phase: 'post', timestamp: Date.now() });
      } else await send(s, { type: 'think', tool: pick(['Agent', 'WebSearch', 'TodoWrite']), detail: 'planning' });
      await sleep(900 + Math.random() * 1500);
    }
  }));
  console.log('demo done');
})();
