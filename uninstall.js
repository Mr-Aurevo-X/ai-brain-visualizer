'use strict';
// Removes the visualizer hooks (Claude Code) and MCP server entry (Claude Desktop). Idempotent.
const fs = require('fs'), path = require('path'), os = require('os');

const DIR = __dirname.split(path.sep).join('/');
const isOurs = (c = '') => c.includes(DIR + '/hook.js') || c.includes('ai-brain-visualizer') || c.includes('claude-brain-visualizer');
function load(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function save(file, obj) {
  fs.copyFileSync(file, file + '.bak');
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
  console.log('updated', file);
}

// --- Claude Code hooks
const settingsFile = path.join(os.homedir(), '.claude', 'settings.json');
const s = load(settingsFile);
if (s && s.hooks) {
  for (const ev of Object.keys(s.hooks)) {
    const list = s.hooks[ev] || [];
    for (const m of list) m.hooks = (m.hooks || []).filter((h) => !isOurs(h.command));
    s.hooks[ev] = list.filter((m) => m.hooks.length);
    if (!s.hooks[ev].length) delete s.hooks[ev];
  }
  save(settingsFile, s);
}

// --- Claude Desktop MCP
const appdata = process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support')
  : process.platform === 'win32' ? process.env.APPDATA : path.join(os.homedir(), '.config');
const desktopFile = path.join(appdata, 'Claude', 'claude_desktop_config.json');
const d = load(desktopFile);
if (d && d.mcpServers && d.mcpServers['brain-visualizer']) { delete d.mcpServers['brain-visualizer']; save(desktopFile, d); }

console.log('Done. Restart Claude Code / Claude Desktop sessions to apply.');
