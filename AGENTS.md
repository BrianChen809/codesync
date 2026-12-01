# CodeSync project instructions

## Purpose

Build a real-time collaborative code editor as a first-year computer engineering
student's learning and internship portfolio project. Deliver small, working parts;
do not generate the whole system at once.

## Communication and collaboration

- Explain complete processes and component interactions in plain language.
- Briefly define unfamiliar tools and technical terms when introducing them.
- Avoid explanations of every variable, method, or incidental implementation detail.
- Explain what changed, how parts interact, how to try it, and what was verified.
- Stop at meaningful milestone boundaries so the user can understand the work.
- At appropriate commit points, provide exact Git staging and commit commands with
  a descriptive commit message. Stage relevant paths, avoiding unrelated changes.
- The user runs commits; do not commit or push unless explicitly asked.

## Six required engineering objectives

1. Cloud infrastructure: Docker, cloud deployment, database and object storage,
   load balancing, horizontal scaling, infrastructure configuration.
2. Distributed systems: independent backend instances, Redis Pub/Sub,
   cross-instance synchronization, failure recovery, document consistency.
3. Concurrency: Yjs CRDT editing, prevention of lost updates, Java execution
   coordinator with bounded thread pools, resource management and isolation.
4. Testing and CI/CD: Jest, integration tests, Playwright, JUnit, GitHub Actions,
   and test-gated deployment when cloud hosting is introduced.
5. Performance: k6 load tests, synchronization latency, throughput, capacity,
   memory and recovery measurements; document actual improvements.
6. Architecture: modular responsibilities, REST and events, explicit trade-offs,
   structured logging, errors, and monitoring.

## Development principles

- Local development first, with zero cloud spending. Cloud deployment is near the
  end; provider selection is deferred. AWS was the original target, but free
  alternatives may be reviewed. Do not provision paid resources without approval.
- Prefer React/TypeScript, Monaco, Node/Express/TypeScript, WebSockets, Yjs,
  PostgreSQL, Redis, Java, Docker, GitHub Actions, Jest/JUnit/Playwright, k6,
  Prometheus and Grafana. Explain a proposed technology change before making it.
- Use a modular Node backend initially; isolate code execution in a separate service.
- Prioritize security, reliability, readability and maintainability. Avoid unused
  frameworks, speculative services and unnecessary dependencies.
- Add meaningful tests with each behavior. Never fabricate features, test results,
  deployment status, benchmarks, or resume accomplishments.
- Never expose arbitrary code execution publicly before adequate isolation and
  resource limits have been established and verified.
- Redis Pub/Sub is not durable storage. Saved edits require durable acknowledgment;
  cross-instance recovery needs a durable log/outbox and reconciliation.
- Keep README.md, ARCHITECTURE.md, ROADMAP.md, AGENTS.md and BENCHMARKS.md current.

## Current milestone and commands

Milestone 2, part 3: one temporary Yjs shared document plus Awareness-backed names,
colors, cursors, selections and connected-user roster through a Node WebSocket
service, y-websocket and y-monaco. HTTP health polling remains separate. No database,
accounts or durable saves yet. Profiles are unverified tab-local labels.
Use Node.js 24 and npm workspaces. Run commands from the repository root:

```powershell
npm ci
npm run dev
npm run dev:server
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Run the frontend and backend dev commands in separate terminals. Both bind to
127.0.0.1 (frontend 5173, backend 3001). On Windows, use npm.cmd/npx.cmd if PowerShell
blocks npm.ps1; do not change system execution policy just to run project commands.

Build includes TypeScript checking and builds both workspaces. Node.js 24 runs the
backend TypeScript directly during development, with type checking done separately.
Jest tests workspace behavior with a substitute editor, backend connection recovery
with simulated requests, and the Express API over real local HTTP. Playwright starts
both services and tests real Monaco, the proxy/API path and simulated transport
failure in desktop and mobile Chromium. Additional tests cover independent-browser
convergence, local-user undo, shared reset, reload and real WebSocket protocol flow.
They do not establish full process-failure recovery or durability. Browser tests run
serially because all use the same fixed room. Disable BroadcastChannel so tests and
the product actually exercise the server. Use one shared template in packages/protocol.
Version the reserved seed identity in collaboration.ts if changing the template.
Never seed each browser independently. Keep initial loading read-only and never
remount a new document to implement reset; reset is a transaction for all clients.

Force Monaco's model to LF before attaching y-monaco. Yjs text and editor offsets
must count the same characters; Windows CRLF defaults otherwise shift middle-of-file
edits. Regression tests must edit inside a later line and verify exact text after
reloading each browser, not only test inserts at file boundaries.

Browser tests own isolated frontend/backend ports 5174/3002 and must not reuse
development sessions on 5173/3001: resets in tests affect the whole shared room.

Keep Awareness separate from document content and persistence. Pass the provider's
awareness instance to the Monaco binding, publish profile changes without remounting
the document, validate profiles/colors and clear presence on socket close/expiry.
Store labels in sessionStorage with a fallback; do not equate a name with identity.
Server presence ownership is one client ID per socket, not an authorization system.
Browser tests cover a simulated WebSocket interruption, offline edit merging and
presence recovery; do not claim full process-crash recovery from those tests.
