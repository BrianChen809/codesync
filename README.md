# CodeSync

CodeSync is a local collaborative TypeScript and JavaScript editor. Sign in,
create a private workspace, share it with registered accounts and work together
with live cursors, autosave, history and a local Run console.

## Run locally

Use Node.js 24, JDK 21 and Docker Desktop with Linux containers. Run commands from the repository root.
If PowerShell blocks npm.ps1, use npm.cmd / npx.cmd; no policy change is needed.

```powershell
npm.cmd ci
```

Open Docker Desktop and wait for its engine to start. Then prepare the database:

```powershell
npm.cmd run setup
npm.cmd start
```

Open http://127.0.0.1:5173. To demonstrate two backend processes, use
`npm.cmd run start:cluster` in place of `npm.cmd start`. This starts local Redis
on 56379, workers on 3011 and 3012 and a connection balancer on 3001.
Stop the servers before switching modes. Setup also downloads node:24-alpine for Run.
Use Ctrl+C to stop both app servers. The commands below are alternatives.

Setup starts the development PostgreSQL container, waits until it is healthy, and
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

- Register with an email and a password of at least 12 characters. The shared
  playground retains the original main.ts and is open to every signed-in user.
- Use + Workspace for private work. On narrow screens open Files first. Add
  .ts or .js files with paths such as src/math.ts, or import an existing local file. Rename / move preserves
  file identity and history. Deleted files can be recovered from Trash.
- Share grants viewer or editor access by registered email. Use a separate
  browser profile for the second account. Select the same workspace and file.
  Presence labels are customizable and independent of login identity.
- Wait for Saved to database before closing. Offline edits stay in the current
  tab until reconnect. Download a copy before leaving if saving is interrupted.
  History previews recent versions. Restoring edits the file for everyone.
- Run executes the active buffer in a fresh local container with Node 24.
  Use self-contained programs with erasable TypeScript syntax or JavaScript.
  Imports from other workspace files, dependency installation and interactive
  stdin are outside the runner. Only run code you trust on this local machine.

## Verify

Start a separate test database using **one** option:

```powershell
npm.cmd run db:test:up       # Docker (recommended)
npm.cmd run db:local:test    # Native alternative
```

Then run these checks sequentially:

```powershell
npm.cmd test
npm.cmd run test:runner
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
Run `npm.cmd run bench` with the disposable Docker test DB to compare one and
two local workers. This also resets the test database. Run it separately from
all other test suites. Worker endpoints expose Prometheus text metrics at
`/metrics` on their backend ports.

Stop the native test cluster with `npm.cmd run db:local:test:stop` when finished.

## Local limits

By default one backend owns the database. Each open file has an independent Yjs room
with a 16-connection limit and 512 KiB incoming frames. Keep files small.
History groups rapid edits and displays up to 50 versions. The database retains
the full update log. Saved data still needs independent backups.

The runner accepts up to 64 KiB of source, two active jobs and four waiting.
Each job has a five-second program timeout, 128 MiB of memory, half a CPU,
24 processes and 32 KiB of output. Jobs are temporary. Keep the app on
loopback. Containers alone are insufficient isolation for public hostile code.
This local app does not implement email verification, MFA or password reset.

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
