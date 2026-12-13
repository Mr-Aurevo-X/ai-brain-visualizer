# Instructions for AI agents

These steps install and run AI Brain Visualizer for the user, using the ready-made Claude Code integration (the example setup). For another agent, skip step 3 and have it POST events to http://127.0.0.1:3333/event as described in the README. Follow them in order and report the result of each step.

## 1. Check prerequisites

- `node --version` must print v18 or newer. If Node.js is missing, stop and ask the user to install it from https://nodejs.org.
- `git --version` should work (otherwise download the repository as a ZIP).

## 2. Get the code into a permanent folder

The hooks will point to this folder, so do not use a temporary directory.

```bash
git clone https://github.com/Mr-Aurevo-X/ai-brain-visualizer.git
cd ai-brain-visualizer
npm install
```

## 3. Register the hooks

```bash
node install.js
```

This edits `~/.claude/settings.json` (adds `PreToolUse` and `PostToolUse` hooks that run `node <folder>/hook.js`) and Claude Desktop's `claude_desktop_config.json` (adds the `brain-visualizer` MCP server). Each file is backed up as `*.bak` first. Tell the user which files were changed.

If the user already has other hooks, they are kept. Running `install.js` again is safe.

## 4. Optional: pin a folder

Ask the user which folder to map. If they name one, create `config.json` next to `server.js`:

```json
{ "root": "<absolute path, with escaped backslashes on Windows>", "pin": true, "ignore": [] }
```

If the server is already running, restart it:

```bash
curl -X POST http://127.0.0.1:3333/shutdown
node -e "require('./ensure').ensureServer({ open: 'always' })"
```

## 5. Verify

```bash
node -e "require('./ensure').ensureServer({ open: 'always' }).then(r => console.log(JSON.stringify(r)))"
```

The output must contain `"ok":true`. It opens http://localhost:3333 in the browser. Optionally run `node demo.js 30 4` to show a 30-second demo with 4 simulated agents.

## 6. Tell the user

- Start a **new** Claude Code session: hooks are loaded when a session starts.
- The page is http://localhost:3333. Press **G** to change style.
- To remove everything: `node uninstall.js`, then delete the folder.

## Rules

- Never edit the user's settings files by hand when `install.js` / `uninstall.js` can do it.
- Do not change the port or bind address; the server must stay on `127.0.0.1`.
- Do not commit `config.json`, `hot.json`, `last-root.json` or `server.log`: they are local state and may contain the user's paths.
