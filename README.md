# AI Brain Visualizer

**A real-time 3D view of what your AI coding agents are doing.**
Every file read, every edit, every shell command, from every agent session running on your machine, is drawn live as a signal travelling through a glowing map of your projects.

> **Claude Code is used here as the example agent**: it gets a ready-made integration (hooks + installer), and the screenshots show it at work. Any other agent or tool can feed the visualizer through a simple HTTP endpoint, see [Use it with other AI tools](#use-it-with-other-ai-tools).

![Brain style](docs/brain.png)

| Galaxy | Neural |
|---|---|
| ![Galaxy style](docs/galaxy.png) | ![Neural style](docs/neural.png) |

It is an *agent observability dashboard* with a twist: instead of tables of traces, your codebase becomes a living brain (or a neural network, or a galaxy) and you watch your agents think.

> Unofficial fan project. Not affiliated with or endorsed by Anthropic.

> **Screenshots predate the latest update.** Since they were taken:
> - the root folder is no longer a bright core but an **antimatter heart**: a black void with a swirling violet rim and particles spiralling into it;
> - **each level of the tree has its own colour**: amber for the folders right under the root, then magenta, cyan, green and violet deeper down; files take their folder's colour, dimmer, and a legend at the bottom lists the layers;
> - **size follows depth**: each level is half the size of the one above, files are smaller than the folders of their level, and folders holding more files are a little bigger than their neighbours;
> - **links** between a folder and its children are drawn in the child's layer colour;
> - in Brain and Neural, **each folder owns its own region**, so sibling files sit together instead of being scattered;
> - the **City** and **Circuit** styles were removed.

---

## Features

- **Live, multi-session**: run 1 or 10 agent sessions at once; each gets its own colour in the activity stream.
- **3 visual styles**, switch with the **STYLE** button or the **G** key:
  - **Brain** (default): the agent (the Claude mascot in the example setup) sits at the base of the brainstem, signals climb to your root folder at the centre of the brain and fan out to folders, sub-folders and files on the cortex.
  - **Neural**: a spherical neural network around a pulsing core.
  - **Galaxy**: a spiral galaxy where each arm is a project.
- **Tree at a glance**: your root folder is an antimatter heart; each level of the tree is half the size of the one above and has its own colour (legend at the bottom), with folders holding more files a little bigger than their neighbours.
- **Side panels**: live action stream, telemetry (reads / writes / commands / thinking), currently running tools with timers, project scan (folders, files, lines of code, disk size, languages) and a **thermal map** of the most edited files (kept on disk, resettable).
- **Long-running commands** keep pulsing while they run; commands on the whole root sweep across all projects.
- **Zero cloud**: everything runs on `127.0.0.1`. Nothing leaves your machine.
- Double-click the scene for fullscreen.

## How it works (example: Claude Code)

```
Claude Code session(s)                       your browser
   │  PreToolUse / PostToolUse hooks            ▲
   ▼                                            │ WebSocket
 hook.js ──POST /event──▶ server.js (127.0.0.1:3333) ── watches your projects folder
                              │
 Claude Desktop ──▶ mcp.js ───┘ (starts the server and opens the page at launch)
```

- `hook.js` is called by Claude Code before and after every tool call. It forwards *what* the tool does (tool name, file path or command) to the local server, starts the server if needed, prints nothing and always exits 0, so it can never block or change Claude.
- `server.js` scans the watched folder, watches it for changes, keeps counters, and pushes everything to the page over WebSocket.
- `public/index.html` is the whole UI (no build step). Three.js is loaded from `public/vendor/three/` if you put a copy there (works offline and in browsers that block CDNs), otherwise from the jsDelivr CDN.
- `mcp.js` is an optional tiny MCP server for Claude Desktop: it makes sure the visualizer is running and opens it when Claude Desktop starts. It also exposes one tool, `open_brain_visualizer`.

## Requirements (example setup)

- [Node.js](https://nodejs.org) 18 or newer
- [Claude Code](https://docs.claude.com/en/docs/claude-code) (CLI, desktop app or IDE extension)
- A modern browser with WebGL
- Windows, macOS or Linux

## Install (Claude Code example)

```bash
git clone https://github.com/Mr-Aurevo-X/ai-brain-visualizer.git
cd ai-brain-visualizer
npm install
node install.js
```

`install.js` does two things, and backs up each file first (`*.bak`):

1. Adds a `PreToolUse` and a `PostToolUse` hook (matcher `*`) to `~/.claude/settings.json` that run `node <this folder>/hook.js`.
2. Registers the `brain-visualizer` MCP server in Claude Desktop's `claude_desktop_config.json` (optional, harmless if you don't use Claude Desktop).

Then **start a new Claude Code session** (sessions that were already open may not pick up new hooks). The first tool Claude uses starts the server and opens **http://localhost:3333** in your browser.

> Keep the folder where it is after installing: the hooks point to it. If you move it, run `node install.js` again.

## Choose which folder to watch (optional)

By default the visualizer follows the working directory of your Claude sessions. To always show one folder (for example the folder that contains all your projects), copy `config.example.json` to `config.json`:

```json
{
  "root": "C:\\path\\to\\your\\projects",
  "pin": true,
  "ignore": ["backups"]
}
```

- `root`: the folder to map.
- `pin`: `true` keeps that folder even when a session works elsewhere.
- `ignore`: extra folder names to skip (on top of `node_modules`, `.git`, `build`, `dist`, `target`, `.venv`…).
- `roots` (optional): one folder per OS, used instead of `root` on that OS. Handy when the same projects folder is shared by Windows and Linux (dual boot, external drive): `"roots": { "win32": "D:\\Dev", "linux": "/mnt/data/Dev" }`.

Restart the server after changing it (see *Commands* below).

## Usage

- Open **http://localhost:3333** (it opens by itself on the first tool call).
- **G** or the **STYLE** button: cycle Brain → Neural → Galaxy (your choice is remembered).
- Mouse: drag to orbit, wheel to zoom. Double-click: fullscreen.
- **⟲** next to *THERMAL MAP*: reset the most-edited-files list.

### Commands

```bash
npm start                 # start the server manually (normally automatic)
node demo.js 60 6         # demo: 60 seconds, 6 simulated agents on your real folder tree
node uninstall.js         # remove the hooks and the MCP entry
```

Stop the server: `curl -X POST http://127.0.0.1:3333/shutdown` (or end the `node server.js` process). Port: set the `BRAIN_PORT` environment variable (default `3333`); the hooks must see the same value.

Demo events are drawn but never counted in the telemetry or the thermal map.

## Ask your AI to set it up

Paste this to Claude Code (or any coding agent that can run shell commands):

> Clone https://github.com/Mr-Aurevo-X/ai-brain-visualizer into a permanent folder, run `npm install` and `node install.js` there, then tell me to start a new session and open http://localhost:3333. If I want it to always show one folder, create `config.json` from `config.example.json` with that folder as `root`.

[AGENTS.md](AGENTS.md) contains step-by-step instructions written for AI agents.

## Use it with other AI tools

Anything that can send an HTTP request can light up the brain. Send one `POST` per action to `http://127.0.0.1:3333/event` with a JSON body:

```json
{
  "type": "write",
  "phase": "pre",
  "tool": "Edit",
  "file": "C:/path/to/projects/web-shop/src/api/router.ts",
  "detail": "edit",
  "cwd": "C:/path/to/projects/web-shop",
  "session": "my-agent-1",
  "tuid": "call-42",
  "timestamp": 1765650000000
}
```

| Field | Meaning |
|---|---|
| `type` | `read`, `write`, `bash` (shell command) or `think` (anything else) |
| `phase` | `pre` (action starts) or `post` (action finished). Writes are counted on `post`. Optional. |
| `tool` | label shown in the stream |
| `file` | absolute path of the file or folder touched (optional) |
| `detail` | for `bash`, the command line; otherwise free text (optional) |
| `cwd` | the agent's working directory (optional) |
| `session` | any id; each session gets its own colour |
| `tuid` | id shared by the `pre` and `post` of one call, used to show running tools (optional) |
| `demo` | `true` to animate without counting |

Example with curl:

```bash
curl -X POST http://127.0.0.1:3333/event -H "Content-Type: application/json" \
  -d '{"type":"read","file":"/home/me/projects/app/README.md","session":"cursor"}'
```

Requests with a browser `Origin` other than localhost are rejected, and the server only listens on `127.0.0.1`.

## Privacy and security

- The server binds to `127.0.0.1` only; WebSocket and POST requests from non-local web origins are refused.
- What is sent: tool name, file path, command line, working directory and session id. File contents are never read or sent by the hooks. The project scan reads file sizes and counts lines locally.
- Data kept on disk, inside this folder only: `last-root.json` (last folder shown), `hot.json` (thermal map), `server.log`. All git-ignored.

## Limitations

- Only actions reported by the agent are visible (with Claude Code: actions done through its tools). A file changed by a shell command (`sed`, a script, `cp`…) shows as a command, not as an edit.
- Very large folders are capped at 3,000 nodes on screen; actions on files that are not drawn light up their nearest drawn folder.
- On Linux, Node's recursive `fs.watch` stops at the first unreadable entry (for example a Windows junction on an NTFS drive), so the server watches each kept folder on its own instead, up to 30,000 folders. Line counts are cached in `loc-cache.json` so rescans of slow or external drives only read changed files.

## Uninstall

```bash
node uninstall.js
```

Then delete the folder.

## License

[GPL-3.0-or-later](LICENSE). Copyright (C) 2026 Mr-Aurevo-X.
Versions published before this change remain available under the MIT license.
