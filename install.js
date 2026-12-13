'use strict';
// Merges the hooks (Claude Code) and the MCP server (Claude Desktop) into the user's configs. Idempotent.
const fs = require('fs'), path = require('path'), os = require('os');
const DIR = __dirname.split(path.sep).join('/');
const NODE = process.execPath;
const HOOK_CMD = `node "${DIR}/hook.js"`;
const isOurs = (c = '') => c.includes(DIR + '/hook.js') || c.includes('ai-brain-visualizer') || c.includes('claude-brain-visualizer');

function load(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } }
function save(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
  console.log('updated', file);
}

// --- Claude Code hooks
const settingsFile = path.join(os.homedir(), '.claude', 'settings.json');
const s = load(settingsFile);
s.hooks = s.hooks || {};
function addHook(event, matcher) {
  const list = (s.hooks[event] = s.hooks[event] || []);
  for (const m of list) m.hooks = (m.hooks || []).filter((h) => !isOurs(h.command));
  for (let i = list.length - 1; i >= 0; i--) if (!list[i].hooks.length) list.splice(i, 1);
  list.push({ matcher, hooks: [{ type: 'command', command: HOOK_CMD, timeout: 6 }] });
}
addHook('PreToolUse', '*');
addHook('PostToolUse', '*');
save(settingsFile, s);

// --- Claude Desktop MCP
const appdata = process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support')
  : process.platform === 'win32' ? process.env.APPDATA : path.join(os.homedir(), '.config');
const desktopFile = path.join(appdata, 'Claude', 'claude_desktop_config.json');
const d = load(desktopFile);
d.mcpServers = d.mcpServers || {};
d.mcpServers['brain-visualizer'] = { command: NODE, args: [`${DIR}/mcp.js`] };
save(desktopFile, d);
