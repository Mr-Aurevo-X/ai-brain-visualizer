'use strict';
// Claude Code hook (PreToolUse / PostToolUse): forwards the current tool action to the visualizer.
// Must never block or alter Claude: prints nothing, always exits 0.
const { ensureServer, post } = require('./ensure');

const killer = setTimeout(() => process.exit(0), 4500);
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => main().catch(() => {}).finally(() => { clearTimeout(killer); process.exit(0); }));

const READ = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);
const WRITE = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const BASH = new Set(['Bash', 'PowerShell', 'BashOutput', 'KillShell', 'Monitor']);

function mapTool(j) {
  const tool = j.tool_name || 'unknown';
  const ti = j.tool_input || {};
  const file = ti.file_path || ti.notebook_path || ti.path || null;
  if (READ.has(tool)) return { type: 'read', file: file || j.cwd, detail: ti.pattern || ti.query || null };
  if (WRITE.has(tool)) return { type: 'write', file, detail: tool === 'Write' ? 'create/overwrite' : 'edit' };
  if (BASH.has(tool)) return { type: 'bash', file: null, detail: ti.command || ti.description || null };
  return { type: 'think', file: null, detail: ti.description || ti.prompt || ti.url || ti.query || null };
}

async function main() {
  let j = {};
  try { j = JSON.parse(raw || '{}'); } catch {}
  const ev = mapTool(j);
  const phase = j.hook_event_name === 'PostToolUse' ? 'post' : 'pre';
  await ensureServer({ open: 'ifStarted', root: j.cwd || null });
  await post('/event', {
    ...ev,
    tool: j.tool_name,
    phase,
    cwd: j.cwd || null,
    session: j.session_id || null,
    tuid: j.tool_use_id || null,
    timestamp: Date.now(),
  });
}
