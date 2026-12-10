# CodeSync

A local collaborative code editor built one working milestone at a time.
**Implemented: one shared TypeScript document, simultaneous editing, live cursors,
user presence, PostgreSQL saving, registration/login/logout and database-backed
sessions. Signed-out users cannot connect to the editor.**
All signed-in users share one document. Workspace memberships, multiple files,
distributed servers and code execution come later.

## Run locally

Use Node.js 24 (includes npm). Run commands from the repository root.
If PowerShell blocks npm.ps1, use npm.cmd / npx.cmd; no policy change is needed.

```powershell
npm.cmd ci
```

Open Docker Desktop and wait for its engine to start. Then prepare the database:

```powershell
npm.cmd run setup
```

This starts the development PostgreSQL container, waits until it is healthy, and
applies database migrations to the default Compose database on 55432. For a custom
DATABASE_URL, run db:migrate directly instead. Setup can be repeated without clearing saved data. If
another database already occupies port 55432, setup stops with guidance rather than
silently switching your document to a different database.

For separate commands or the native alternative, choose **one** option:

```powershell
# Docker Desktop installed and running:
npm.cmd run db:up

# Alternative: existing local PostgreSQL 17 binaries (available on this computer):
npm.cmd run db:local
```

The native helper creates an isolated project cluster in ignored `.local/postgres/`
on port **55432**. It does not modify your installed PostgreSQL service or databases.
On Windows it defaults to `C:/Program Files/PostgreSQL/17/bin`; set `POSTGRES_BIN`
for another installation. On other platforms PostgreSQL binaries must be on PATH
or POSTGRES_BIN must point to their directory. Docker and native clusters use the
same development port, so do not start both alternatives together.

Create/update the database tables, then start the backend:

```powershell
npm.cmd run db:migrate
npm.cmd run dev:server
```

In another terminal:

```powershell
npm.cmd run dev
```

Open **http://127.0.0.1:5173**. Both application services bind to this computer only
(frontend 5173, backend 3001). Stop each terminal process with Ctrl+C.
The native database stays running until `npm.cmd run db:local:stop` or reboot;
start it again with db:local. Its files remain. For Docker, `npm.cmd run db:down`
stops only the development database; run setup to start it again. Its named volume
keeps saved data. The development container restarts with the Docker engine unless
you explicitly stop it. `docker compose down` also preserves its named volume. **Do not use down -v unless
you intend to delete saved development data.**

Default local database credentials are in `.env.example`. They are for this local
prototype only. The server reads DATABASE_URL from the process environment and uses
the local default otherwise; `.env` is not loaded automatically. To override it:

```powershell
$env:DATABASE_URL = 'postgresql://user:password@127.0.0.1:port/database'
npm.cmd run db:migrate
npm.cmd run dev:server
```

No cloud account or spending is required. Docker Desktop, Compose and WSL are
installed and both project PostgreSQL containers have been verified. The complete
application test suites have run against containerized PostgreSQL 17.

## Existing native database and recovery

Native PostgreSQL and Docker use separate data directories, even though they use the
same host port. Starting Docker alone does not import a native document. Keep both
alternatives from running on port 55432 together. Do not delete either copy to fix a
port conflict.

On this computer, the existing development database was backed up to ignored
`.local/backups/before-docker-20261209.dump`, restored transactionally into an empty
Docker database, and compared after restarting the container. The saved update count
(42) and the reconstructed document fingerprint matched. The original native
cluster remains in `.local/postgres/data`, stopped. It is now a pre-transfer fallback,
not a mirror of subsequent Docker edits. The dump contains source text; keep it private.

For a future transfer: stop backend writers first, use PostgreSQL 17's pg_dump to
create a custom-format backup, stop only the project native cluster, and start the
Docker database. Confirm the target has no public tables before using pg_restore
with --single-transaction --no-owner --no-privileges. Never restore over a nonempty
target without a separate reviewed recovery plan. Check the full reconstructed text
and update count before treating the transfer as successful. Back up current Docker
data before switching back; the original native copy will not contain newer edits.

Check services with `npm.cmd run db:status`. Stop the test database separately with
`npm.cmd run db:test:down`; it uses temporary storage and may be cleared/recreated.
The development volume persists through a normal container restart.

## Try it

1. Open the page, choose **Create an account**, and enter an email and a unique
   12-128-character password. The email is an identifier; no verification mail is sent.
   Registration signs you in. Existing users can use **Sign in**.
2. Open a second tab and wait for **Shared session connected** and **Saved to database**.
   Tabs in one browser share the same login cookie. For different accounts, use
   separate browser profiles or a private browsing context.
3. Edit in either tab. Both tabs converge. Monaco provides highlighting and suggestions;
   Ctrl+Space requests suggestions. Each user's undo preserves the other user's edits.
4. Set different names/colors, move cursors and select text to see live presence.
5. Edit, wait for **Saved to database**, then close every tab and stop the backend.
   Start the backend again and open the page: the saved text returns from PostgreSQL.
6. **Reset sample** replaces the document for everyone, with confirmation, and is saved.
7. **Download file** exports the current text; this is also useful while offline.

The browser distinguishes saving, saved and offline states. The WebSocket connection
label and HTTP health label are separate from durable saving. GET /api/health only
reports that the backend is running; it does not prove that a particular edit is saved.

Choose **Sign out** to revoke the current session and close its editor connections,
including other tabs using the same cookie. A new login creates a fresh session.
Sessions survive reloads and backend restarts, and expire after seven days.
Other independently signed-in sessions stay active. Password reset and email
verification are not implemented; use local development accounts for now.

Names/colors remain self-selected labels in sessionStorage for that tab; they do
not change the signed-in account shown in the header. A display name is not verified.
Presence and cursor positions are temporary and never stored in the document log.
Offline edits remain only in that open tab until reconnection. Closing/reloading it
before saving can lose edits; the app requests a leave-page warning, but browsers
may suppress warnings. Download before leaving if saving is not confirmed.

If a session ends while text is not confirmed saved, the page retains a recovery
copy in memory and offers a download. It is not a durable offline cache: download
before closing or reloading. Signing out cannot erase text already downloaded or
retained by someone who was previously authorized.

## How the parts interact

React manages the interface; Monaco handles editing; Yjs merges simultaneous changes.
y-monaco connects Monaco to Yjs. y-websocket sends changes through Vite's development
proxy to the Node/Express backend. BroadcastChannel is disabled, so separate tabs
really communicate through the server.

React first checks /api/auth/session, showing the editor only after a valid session.
Signup/login forms send JSON to Express with a custom security header. Node's built-in
scrypt creates a salted, slow password hash; plaintext passwords are not stored.
PostgreSQL stores users and hashed random session tokens. The browser receives an
HttpOnly, SameSite=Strict cookie (Secure when NODE_ENV=production), not a token in
localStorage. Authentication uses the existing PostgreSQL pool; no new framework.

WebSocket admission checks the session before sending document state, then each
queued frame is checked again. Logout closes every socket with that session, and an
expiry timer ends open connections at their session deadline. A revocation generation
check blocks logout racing an in-flight admission. Mutation requests require the
custom header and an allowed Origin when present; CORS is not opened to other sites.

The backend validates an update, commits it to PostgreSQL using the `pg` driver,
then applies and broadcasts it. A save checkpoint travels after the browser's edit
frames; its reply is sent only after earlier commits finish. This includes deletions,
which cannot be acknowledged safely using a Yjs state vector alone.

PostgreSQL stores a replayable binary Yjs update log. Startup reconstructs the document
before accepting connections. An existing empty document stays empty; only a new
document receives the starter template. Migrations are versioned database setup SQL.
A small connection pool reuses database connections. A database session lock rejects
a second backend writer until distributed synchronization is implemented.

## Verify

Start a separate test database using **one** option:

```powershell
npm.cmd run db:test:up       # Docker (recommended)
npm.cmd run db:local:test    # Native alternative
```

Then run these checks sequentially:

```powershell
npm.cmd test
npm.cmd run test:integration
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd run test:e2e
```

- Jest checks workspace behavior, save acknowledgment ordering, deletion/offline states,
  health recovery, HTTP and real WebSocket synchronization/presence. Auth tests cover
  form errors, login/logout rendering, restored sessions and salted password checks.
- PostgreSQL integration tests kill and restart actual backend child processes,
  discard all client documents, and check insertion/deletion/empty-document recovery.
  They also check duplicate-safe replay, single-writer enforcement and injected write
  failure without an acknowledgment or uncommitted broadcast. Auth integration tests
  exercise real PostgreSQL sessions, cookie rotation, logout/expiry, malformed requests,
  cross-origin denial, basic throttling and the admission/logout race.
- Playwright checks real Monaco, downloads, reset, concurrent editing, exact middle-line
  reload behavior, cursors and offline-edit reconnection in desktop/mobile Chromium.
  New browser flows register, reload, reject wrong credentials, log out across tabs
  and download an unconfirmed recovery copy.
- Type checking and production builds cover both applications.
- GitHub Actions includes a PostgreSQL service and runs all checks on pushes and PRs.
  It does not deploy; remote workflow execution has not been verified here.

Database tests use **55433/codesync_test**, never the development database. Set
TEST_DATABASE_URL to override; its database name must end with `_test`.
**Integration and browser test commands clear documents, users and sessions in their test database. Do not run them
concurrently or point them at valuable data.** Browser services use isolated ports
5174/3002 and refuse to reuse development servers. Use npm run test:e2e rather than
invoking Playwright directly so database setup happens before server startup.
Stop the native test cluster with `npm.cmd run db:local:test:stop` when finished.

Locally verified: 23 Jest tests, 11 PostgreSQL persistence/authentication integration
tests, 20 desktop/mobile Chromium checks, type checking and both builds passed.
These are functional results, not performance measurements.

## Limits

This is one shared local room available to all registered users, with one backend, at most 16 connected
sockets, 64 KiB incoming frames, a 128-message pending queue and bounded slow-client
broadcast buffers. Keep documents small. No per-user quotas or production abuse
protection exist yet. Do not expose it publicly.

Saved means PostgreSQL confirmed the commit with its normal durability settings,
not that the data has an off-machine backup. Database/disk loss and public-hosting
security have not been addressed. On storage failure the backend stops accepting
edits and exits rather than claiming success; restore PostgreSQL and restart the
backend while keeping unsaved tabs open to retry. The log currently grows without
compaction, and replay/validation costs grow with document size/history. History UI,
backups, Redis, multiple servers, workspace memberships and execution remain future work.

Monaco makes the browser bundle large; optimization follows measurement.
The last recorded full npm audit reported 20 findings (1 low, 18 moderate, 1 high),
through Monaco/DOMPurify and Jest's glob/minimatch tooling. A compatible cross-spawn
update removed a separately reported critical Windows command-injection finding.
Remaining suggested fixes change dependency ranges; review and test those separately
before deployment. Do not use audit fix --force without reviewing the resulting changes.
These are dependency advisories, not evidence that the app has been exploited.

Authentication is a local foundation, not deployment readiness. Signup/login attempts
are limited to 60 per remote address per 10 minutes per backend, with at most two
simultaneous scrypt jobs. These limits use process memory and are not distributed;
Redis-backed admission limits and stronger abuse protection remain future work.
There is no MFA, password recovery, email verification, per-workspace membership or
viewer role. Cookie authentication requires HTTPS and a deployment review before
public use. The development and test apps share a host: cookies are not isolated by
port, so avoid signing into the disposable test app manually in your normal browser.

## Repository and documents

```text
apps/web/             React interface and Monaco/Yjs editor
apps/server/          Express, WebSocket collaboration, PostgreSQL storage and tests
packages/protocol/    Shared template, profile rules and wire-message constants
database/migrations/ Versioned PostgreSQL schema
scripts/             Local database and isolated test setup commands
compose.yaml         Local development/test PostgreSQL containers
tests/               Browser tests and shared test setup
.github/workflows/   CI checks
```

[ARCHITECTURE.md](ARCHITECTURE.md) explains interactions and trade-offs.
[ROADMAP.md](ROADMAP.md) tracks milestones. [AGENTS.md](AGENTS.md) preserves project
agreements. [BENCHMARKS.md](BENCHMARKS.md) records measurement plans and evidence;
functional tests are not performance benchmarks. Cloud deployment is near the end,
with provider and spending decisions deferred.
