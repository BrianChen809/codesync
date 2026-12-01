# CodeSync

A collaborative code editor built one working milestone at a time. The long-term
goal is shared editing, persistent workspaces, distributed synchronization and
isolated code execution. **Currently implemented: a local, single-file editor with
real-time shared text, live cursors/selections and user presence through one backend.
Storage is temporary and in memory.**

## Run locally

Install [Node.js 24 LTS](https://nodejs.org/) (includes npm). From the repository root:

```powershell
npm ci
```

Start the frontend in one terminal:

```powershell
npm run dev
```

Start the backend in a second terminal, also from the repository root:

```powershell
npm run dev:server
```

Open **http://127.0.0.1:5173**. Stop each process with Ctrl+C. No cloud account,
database, Docker installation or environment variables are needed for this milestone.
The initial dependency installation requires internet access; editor assets and
language workers are served locally afterward.

If PowerShell blocks `npm.ps1`, use `npm.cmd` instead of `npm` (and `npx.cmd`
instead of `npx`). There is no need to change your system execution policy.

The frontend uses port 5173 and the backend uses port 3001, both accessible only
on this computer. If either port is occupied, stop the existing process you started
or use the already-running matching service. Do not expose this prototype publicly.

## Try the current part

1. With both services running, open **http://127.0.0.1:5173** in two tabs.
   Wait for **Shared session connected**; first-time loading is read-only until synchronized.
2. Edit `main.ts` in either tab and watch the other update. TypeScript highlighting and suggestions use Monaco,
   the editor component from VS Code. Press Ctrl+Space to request suggestions.
3. Use **Download file** to keep a copy of the shared text.
4. **Reset sample** replaces the document for everyone after confirmation.
5. Closing/reloading one tab recovers the current document from the running server.
6. The HTTP health label (**Backend connected**) and WebSocket session label are
   separate: a healthy HTTP endpoint does not prove the editor is synchronized.
7. Enter a different **Display name** and **Cursor color** in each tab, then click
   **Update profile**. Both names appear in **People in this session**.
8. Move the caret or select text in one editor. The other shows its colored cursor,
   name label and selection. Close a tab and its presence disappears.

Names/colors are remembered only for the lifetime of that browser tab using
sessionStorage. They are self-selected labels, not verified accounts, and names
can be duplicated. A disconnected tab shows no connected-user roster until it rejoins.

You can also open **http://127.0.0.1:3001/api/health** to see the backend's JSON
response. This endpoint only reports that the server is running.

The server retains one shared document even when every tab closes, until that server
stops. Browsers also keep their own in-memory replicas. After initial synchronization,
disconnected tabs can keep editing and retry their connection, but closing such a tab
can lose unsent changes. There is no durable save acknowledgment or database.
If all replicas are gone, the edits are gone. The app requests a browser warning for
modified text, but browsers may suppress it. Download a copy before stopping services.
There is no authentication, multi-file management or code execution yet.

## How this part works

React manages the workspace interface; Monaco handles editing. A Yjs document holds
shared text and `y-monaco` binds it to Monaco. `y-websocket` sends binary updates
through Vite's WebSocket proxy to the Node backend, which applies and broadcasts them.
Yjs merges concurrent edits. Cross-tab BroadcastChannel synchronization is disabled,
so updates really go through the server. Each user's undo tracks their own changes.

Express still handles HTTP requests such as `/api/health`; `ws` handles WebSocket
connections on that same HTTP server. `y-protocols` implements Yjs's synchronization
protocol. The starter text is defined once in `packages/protocol/` and seeded by the
server. No user code is executed by the application.

Yjs Awareness carries temporary user/selection state through the same WebSocket.
It stays separate from document text and is not written into the document or a
database. `y-monaco` handles relative cursor positions; CSS colors and labels the
decorations, while React renders profile controls and the roster. The server removes
a socket's presence on close; ping/pong heartbeats detect connections that disappear
without closing. The browser provider reconnects and merges queued document edits.

## Verify

```powershell
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

- Jest checks edit status, reset confirmation and the leave-page warning using a
  lightweight substitute for Monaco, plus timeout/retry behavior for backend health.
- Backend integration tests exercise HTTP, concurrent edits over real WebSockets,
  late joiners, retaining text with zero clients, seed identity after server-state
  recreation, malformed frames and origin rejection.
  Presence tests cover late joiners, renaming, removal on close, silent connections,
  invalid profile rejection and blocking another socket's presence overwrite.
- The build includes TypeScript checking and builds both frontend and backend.
- Playwright opens real Chromium in desktop and mobile sizes, edits Monaco,
  verifies a downloaded file and resets the sample. It also tests the real API via
  Vite's proxy and simulates an HTTP request outage followed by recovery. Independent
  browser contexts verify shared edits, user-specific undo, reset and reload.
- Playwright starts its own services on 5174/3002 and refuses to reuse existing
  servers. This prevents shared resets in tests from changing your development document.
- A reload regression edits inside the `name` string and compares the exact contents
  of both browsers before and after reloading each one, including on Windows.
- Presence browser tests verify names, colors, moving cursors, selections, departure,
  simulated WebSocket interruption/reconnection, queued concurrent edits and profile
  retention after reload. These are not backend-process crash tests.
- GitHub Actions runs these checks on pushes and pull requests. It does not deploy.

Verified locally on Windows with Node.js 24: 18 Jest tests, 14 Playwright checks
(desktop/mobile Chromium), TypeScript checks and both production builds passed.
The GitHub Actions workflow has not yet been run remotely. In a restricted Windows
execution environment, Playwright may require permission to terminate its own
browser/server process trees during cleanup.

The first Playwright run needs a browser download. On Linux, use
`npx playwright install --with-deps chromium` if system libraries are missing.

## Known limitations

This is one unauthenticated local demo room, not user workspaces. The prototype
accepts at most 16 WebSocket connections and 64 KiB per incoming message; large
pastes or long-running documents may exceed these limits and disconnect. No total
document quota, per-user rate limits or production abuse protection exists yet.
Keep experiments small. Initial sync and an open connection are not durability guarantees.
Full backend-process failure/recovery testing and durable storage remain future work.
Presence is best-effort: a clean disconnect is removed when its close is observed;
an unresponsive connection requires heartbeat/awareness expiry (tens of seconds).
The normal heartbeat interval is 30 seconds; this is configuration, not a recovery SLA.
Cursor traffic currently uses the standard awareness provider without additional
application throttling; load testing and optimization remain later milestones.

Monaco makes the initial browser bundle large; optimization will follow measurement.
The initial online dependency audit reported 2 low-severity advisories through
Monaco's DOMPurify dependency and 18 moderate entries through Jest's tooling.
These are dependency findings, not evidence of an exploit in this application.
Review compatible fixes before accepting untrusted collaborators or deployment;
do not use forced major-version audit fixes without checking behavior. The current
application is for local use only. An offline audit is not a substitute for an
online advisory check.

## Repository

```text
apps/web/             React interface and Monaco editor
apps/server/          Express API, in-memory Yjs/WebSocket service and integration tests
packages/protocol/    Shared starter text, document name and profile/color validation
tests/                Test setup and real-browser smoke tests
.github/workflows/    Continuous integration checks
```

Database, Docker and Java directories will be added when their milestones
begin. npm workspaces manage the JavaScript/TypeScript applications in this repository.

## Project documents

- [Architecture](ARCHITECTURE.md): current and planned component interactions.
- [Roadmap](ROADMAP.md): milestone scope and acceptance criteria.
- [Agent instructions](AGENTS.md): objectives and development/teaching agreements.
- [Benchmarks](BENCHMARKS.md): measurement plan; no performance results yet.

Local development comes first. Cloud deployment is a later, optional milestone,
with provider and spending decisions deferred. Execution stays private until
adequate isolation and resource limits are verified.
