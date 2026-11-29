# CodeSync

A collaborative code editor built one working milestone at a time. The long-term
goal is shared editing, persistent workspaces, distributed synchronization and
isolated code execution. **Currently implemented: a local, single-file editor and
a frontend/backend connection with health status. Shared editing comes next.**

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

1. Edit `main.ts` in the browser. TypeScript highlighting and suggestions use Monaco,
   the editor component from VS Code. Press Ctrl+Space to request suggestions.
2. Use **Download file** to keep a copy of the current text.
3. Use **Reset sample** to discard changes after confirmation.
4. With both services running, the footer shows **Backend connected**.
5. Stop the backend with Ctrl+C. Within a few seconds the footer shows
   **Backend unavailable · retrying**, while local editing keeps working.
6. Restart it with `npm run dev:server`. The label recovers automatically.

You can also open **http://127.0.0.1:3001/api/health** to see the backend's JSON
response. This endpoint only reports that the server is running.

Changes exist only in this tab. Closing or reloading discards them. The application
requests a browser warning for modified text; browsers may suppress that warning.
Downloading a file does not create a server save. There is no collaboration,
authentication, automatic saving, multi-file management or code execution yet.

## How this part works

React manages the workspace interface. Monaco handles text editing and reports
changes to React, which updates the unsaved status and supplies the download content.
Vite runs the local development server and builds browser assets. TypeScript checks
for inconsistent types before a build. Vite forwards browser requests for `/api/health`
to the new Express backend; React uses its responses to update the connection label.
Express is a Node.js framework for handling HTTP requests. Editor text is not sent
to the backend yet. No user code is executed by the application.

## Verify

```powershell
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

- Jest checks edit status, reset confirmation and the leave-page warning using a
  lightweight substitute for Monaco, plus timeout/retry behavior for backend health.
- Backend integration tests exercise the Express routes over real local HTTP.
- The build includes TypeScript checking and builds both frontend and backend.
- Playwright opens real Chromium in desktop and mobile sizes, edits Monaco,
  verifies a downloaded file and resets the sample. It also tests the real API via
  Vite's proxy and simulates a browser network outage followed by recovery.
- Playwright starts both services automatically if they are not already running.
- GitHub Actions runs these checks on pushes and pull requests. It does not deploy.

Verified locally on Windows with Node.js 24: 7 Jest tests, 6 Playwright checks
(desktop/mobile Chromium), TypeScript checks and both production builds passed.
The GitHub Actions workflow has not yet been run remotely. In a restricted Windows
execution environment, Playwright may require permission to terminate its own
browser/server process trees during cleanup.

The first Playwright run needs a browser download. On Linux, use
`npx playwright install --with-deps chromium` if system libraries are missing.

## Known limitations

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
apps/server/          Local Express API and HTTP integration tests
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
