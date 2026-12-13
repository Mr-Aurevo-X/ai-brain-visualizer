'use strict';
// Ultra-light MCP server (stdio, JSON-RPC, no deps). Claude Desktop starts it at launch:
// it makes sure the visualizer is running and opens it in the default browser.
const { ensureServer, openBrowser, URL_UI } = require('./ensure');

const log = (...a) => process.stderr.write('[brain-mcp] ' + a.join(' ') + '\n');
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

ensureServer({ open: 'ifNoClient' })
  .then((r) => log('visualizer', r.ok ? 'up' : 'DOWN', r.opened ? '(browser opened)' : ''))
  .catch((e) => log('ensure error', e.message));

const TOOLS = [{
  name: 'open_brain_visualizer',
  description: 'Start (if needed) and open the Claude Brain 3D visualizer at ' + URL_UI,
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
}];

async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined || id === null) return; // notification
  switch (method) {
    case 'initialize':
      return send({ jsonrpc: '2.0', id, result: {
        protocolVersion: (params && params.protocolVersion) || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'brain-visualizer', version: '1.0.0' },
      } });
    case 'ping':
      return send({ jsonrpc: '2.0', id, result: {} });
    case 'tools/list':
      return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    case 'tools/call': {
      const r = await ensureServer({ open: 'never' });
      if (r.ok) openBrowser();
      return send({ jsonrpc: '2.0', id, result: {
        content: [{ type: 'text', text: r.ok ? `Brain visualizer running at ${URL_UI} (opened in browser).` : 'Could not start the visualizer.' }],
        isError: !r.ok,
      } });
    }
    case 'resources/list': return send({ jsonrpc: '2.0', id, result: { resources: [] } });
    case 'prompts/list': return send({ jsonrpc: '2.0', id, result: { prompts: [] } });
    default:
      return send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } });
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    handle(msg).catch((e) => log('error', e.message));
  }
});
process.stdin.on('end', () => process.exit(0));
