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
- Install required local development tools as their milestones need them; the user
  authorizes this, including Docker Desktop and its prerequisites. Explain any
  remaining administrator, firmware or restart steps. Do not restart the computer
  automatically or provision paid services under this authorization.

## Current milestone and commands

The original shared playground remains open to registered users. Private projects
have owner/editor/viewer access, file paths, trash, history and isolated Yjs rooms.
Enforce permissions in REST, WebSockets and transactionally at write time.
Run uses Java 21 and a local disposable Node Docker container per job. Keep it
loopback-only. Use npm run setup then npm start for the combined local app,
and npm run test:runner for container checks. The individual commands follow.

Use Node.js 24 and npm workspaces. Run commands from the repository root:

```powershell
npm ci
npm run setup # Docker Desktop running; starts database and applies migrations
# Native alternative: npm run db:local then npm run db:migrate
npm run dev
npm run dev:server
npm test
npm run db:test:up # native alternative: db:local:test
npm run test:integration
npm run bench # optional, uses Docker Redis and clears the same _test DB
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
Separate PostgreSQL integration tests establish defined process-restart durability
with no surviving clients, not disk-loss or backup recovery. Browser tests run
serially because many use the shared playground. Disable BroadcastChannel so tests and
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

Persistence rules: preserve binary Yjs history and deletion sets. Never acknowledge
before commit or infer durable deletion from state vectors alone. Checkpoint types
4/5 are shared protocol constants. Preserve ordered frame processing and stale-ACK
rejection. Storage errors must fail closed; no production in-memory fallback.
The document ownership connection holds a session advisory lock; retain single-writer
restriction outside the optional Redis cluster. Cluster workers take shared advisory locks and serialize document commits with PostgreSQL row locks. Add new numbered SQL
migrations rather than changing an applied one. Current log has no compaction.

Default development DB is 55432/codesync; tests use 55433/codesync_test. Database test
commands migrate and clear documents/users/sessions only in a name ending in _test. Run integration and browser
suites sequentially, never against valuable data. npm run test:e2e prepares the DB
before starting Playwright servers; direct Playwright commands bypass that setup.
Native clusters stay in ignored .local/; never touch the installed system PostgreSQL
service. Docker PostgreSQL development/test containers and complete test suites are
verified. Development uses a persistent named volume and unless-stopped restart
policy; test storage is temporary. npm run setup waits for Docker DB health then
migrates, refusing an occupied port from another DB. The original native development
cluster is stopped and preserved. A private pre-transfer dump is under .local/backups;
The update count (42) and reconstructed document matched after a container restart.
Native and Docker copies do not mirror subsequent writes; never switch back without
preserving newer data. DATABASE_URL
and TEST_DATABASE_URL are process env vars; .env is not automatically loaded.

Auth rules: keep passwords out of logs/storage except versioned salted hashes. Use
Node scrypt (N=32768,r=8,p=3), bounded to two active jobs. Tokens are random 32 bytes,
DB stores SHA-256 only; cookies are HttpOnly/SameSite=Strict and Secure in production.
Seven-day sessions rotate on login. Preserve origin/custom-header checks, 4 KiB JSON
bounds, login throttling and generic credential errors. Do not expose public hosting
as safe merely because login exists. No email verification/reset/MFA is implemented.

Production index must pass auth to HTTP and collaboration, with no auth-disable env
flag. Protocol-only unit fixtures may omit auth; real process/browser tests sign in
through actual endpoints. Recheck sessions for every queued socket frame, close on
logout/expiry, and preserve the revocation generation check for in-flight admissions.
Retain an in-memory recovery download if forced logout interrupts unconfirmed edits.
Do not confuse tab presence labels with account identity or login with workspace roles.
