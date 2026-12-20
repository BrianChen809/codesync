# Architecture

## Local application

Vite serves React and Monaco, forwarding /api and /collaboration to Express.
The shared playground uses the original main document. Each private file has
an immutable UUID and a separate Yjs document, presence roster and ordered
frame queue. Concurrent first connections share one pending room load.
Idle private rooms are evicted after their queues drain.

The projects router lists memberships, files and owner-only access settings.
Metadata mutations lock the workspace row. File writes acquire a shared lock
and recheck write permission before committing. Role changes and trash
operations close affected sockets. Viewers can receive text and publish
presence. Updates from viewer sockets never enter the log. Metadata refreshes
on focus and every 3.5 seconds. Paths model folders and remain unique among
active files in the same workspace.

History reconstructs text from durable updates, groups typing bursts and
returns up to 50 versions. Restore runs as a new undoable Yjs transaction.
The Run endpoint accepts the active buffer from an authenticated editor.
A Java 21 process receives job IDs and Base64 source over a pipe, schedules
two workers with a four-job queue and returns bounded output. Each job runs
in a disposable, unprivileged Node container with no mounts or external
network. Stop cancels the request. Jobs are transient. See README for limits.

### Optional local cluster

The launch script balances local TCP connections across two workers, removing
exited workers from rotation. Shared advisory locks exclude single-server mode.
Each database append acquires the file row lock before allocating a log ID. The
committed row doubles as an outbox entry until a Redis publish succeeds. Pub/Sub
wakes other workers to replay the durable file log. Every second each worker
checks open rooms for missed rows and revalidates sessions and file permissions.
Yjs merges duplicates. Redis also carries disposable cursor updates. Redis
outages delay edits and interrupt cross-worker presence until reconnection.
This mode uses one PostgreSQL instance and one local balancer.

### Accounts and session boundary

The app root checks GET /api/auth/session before mounting Workspace/Monaco. Signup,
login and logout use REST JSON; React handles pending/error/retry states. Successful
registration or login sets an HttpOnly, SameSite=Strict, host-only cookie with a
seven-day absolute expiry. Secure is enabled in production; local loopback HTTP uses
an ordinary cookie. No auth secrets are stored in browser storage or API response bodies.
Tabs on the same host share cookies (including across ports), so independent accounts
need independent browser contexts. Presence labels stay separate from identity.

Migration 002 adds users and sessions without changing migration 001 or document data.
Migrations are discovered by numbered filenames and applied transactionally. Emails are
trimmed/lowercased, unique, and unverified identifiers. Passwords are 12-128 UTF-16 units.
Node crypto.scrypt uses N=32768,r=8,p=3, a random 16-byte salt and a 64-byte hash,
versioned as scrypt-v1. At most two asynchronous derivations run concurrently; excess
requests get 503 with Retry-After. Compare derived keys with timingSafeEqual. Missing
accounts also derive a dummy hash; wrong/missing login uses the same 401 message.
This uses Node's existing implementation rather than another hashing dependency.

Session tokens contain 32 random bytes; PostgreSQL stores only their SHA-256 hashes
and user/expiry references. Registration and session creation are one transaction.
Login rotates the presented previous token transactionally, revoking its sockets.
The pool used for document storage also serves auth queries (five total connections,
one reserved for writer ownership). Expired session rows are removed on new session
creation. No JWT, client-trusted user ID or automatic memory fallback exists.

Mutating auth routes require X-CodeSync-Request: 1, a matching allowed Origin if sent,
and bounded JSON parsing (4 KiB). Browser cross-site forms cannot send that custom
header, and the app exposes no permissive CORS. SameSite adds defense in depth.
The prototype limiter permits 60 attempts per address/10 minutes, retaining at most
1000 address entries with opportunistic expiry. This is per-process, not distributed
brute-force prevention. Duplicate signup returns 409; this can reveal account existence.
Logs/error responses must never contain passwords, cookies, hashes or source text.

Production startup always supplies auth to both HTTP and collaboration. An authenticated
WebSocket handshake resolves the server-side session before room admission; an auth
revocation generation closes the asynchronous lookup/logout race. Any concurrent
revocation conservatively rejects an in-flight admission; a still-valid client retries. Each queued frame
rechecks the stored session before processing, including synchronization reads. Logout
commits session deletion then closes all matching sockets with code 4001. Expiry timers
close idle sockets; new and expired/revoked connections are rejected. A frame admitted
before logout may already be committing; later queued frames are rejected. Other sessions
remain valid. Broadcasts skip closing sockets. No-auth collaboration is only a protocol
test fixture, with no environment switch to bypass production checks.

The browser returns to login on code 4001, rechecks session on focus/connection failure,
and keeps local text when transport checks fail. Unconfirmed text is retained as an
in-memory recovery download when a session ends; it is lost on reload unless downloaded.
Revocation cannot erase already delivered text. Registered accounts share
the playground. Only members and owners can open private documents.

### Persistence and ordering

1. Startup acquires a PostgreSQL session advisory lock for the fixed document, then
   loads its complete update log before listening. A new document and its stable
   starter update are created in one transaction. Existing empty documents stay empty.
2. A browser edits its local Yjs replica immediately. The provider sends the binary
   update, followed by an application save checkpoint with a monotonically increasing ID.
3. The backend serializes incoming frames through a bounded queue. It validates each
   update against a disposable document, inserts it with a parameterized SQL query,
   then applies it to the live document and broadcasts it. There is no success response
   or remote document broadcast before PostgreSQL confirms the commit.
4. A checkpoint acknowledgment follows all preceding commits on that connection.
   The browser shows Saved only for its latest checkpoint. Older acknowledgments cannot
   mark newer edits saved. Disconnect invalidates a pending receipt; reconnect merges
   the tab's retained edits and requests another checkpoint.
5. Restart reconstructs Yjs from committed binary updates, including deletion sets.
   This preserves CRDT identity and prevents plain-text snapshot overwrites/lost edits.

Wire extensions in packages/protocol are message 4 (checkpoint plus varUint ID) and
message 5 (saved plus matching ID); standard sync=0, Awareness=1 and query=3 remain.
WebSocket ordered delivery plus server-side serialization makes these barriers cover
insertions AND deletions. A Yjs state vector tracks inserted structures and alone is
insufficient evidence that deletion-only edits were stored. Remote updates come from
committed state and do not make the local browser dirty.

The schema has documents and document_updates, indexed by document and log ID.
SHA-256 update hashes and a unique constraint make identical retries duplicate-safe;
Yjs itself also makes replay idempotent. IDs order replay within this single serialized
writer; they are not a general distributed commit-order mechanism. The log is append-only
for now: there is no snapshot compaction or pruning.

The pg pool has at most five connections, one reserved for the document ownership
lock. Connection/query timeouts bound database waits. Session/pool errors trigger
fail-closed shutdown. Failed/uncertain writes do not produce a saved receipt; a commit
that succeeded before a lost response is safe to replay after restart. Restart the
backend after restoring PostgreSQL. Keep unsaved tabs open, or download their text.
No automatic process supervisor or browser-durable offline outbox exists yet.

The lifetime database lock intentionally rejects a second writer. Merely sharing a
database is insufficient: independent memory replicas could silently diverge. Redis,
a durable outbox and reconciliation replace this restriction in the distributed milestone.

Migrations are explicit, versioned SQL under database/migrations, applied transactionally
with a migration advisory lock and schema_migrations table. New migrations must receive
new versions; do not edit applied migrations. The server does not silently fall back
to memory on storage failure. In-memory collaboration is only a test fixture option.

### Editing, presence and lifecycle

Monaco's model is forced to LF before y-monaco attaches. Windows CRLF would otherwise
make shared offsets differ and move middle-line edits after reload. Browsers start
empty and read-only until synchronized. The immutable starter has reserved Yjs ID
2147483646; version that identity if changing the template. Each live document uses
a separate random identity. Reset edits the existing shared document transactionally;
it never remounts/seeds independent browser documents. Undo tracks local editor/reset
origins, preserving other users' edits.

Awareness carries temporary labels, colors and relative selection anchors, not durable
text. The server has no local presence and stores no presence in PostgreSQL. Profiles
have trimmed 1-24-unit names, no control characters, and palette-only colors. They live
in tab sessionStorage with a fallback, and are not authentication. Server ownership
validation allows one presence ID per socket, ignores echoed remote records, and
prevents another socket from overwriting that presence. Cursor shape/size checks and
CSS quoting limit malformed input. React roster/CSS updates are cached so cursor-only
movement does not continually rerender the roster.

Close removes presence; 30-second ping/pong and Awareness expiry clean silent sockets.
The browser clears the roster while disconnected and republishes its profile on return.
Cleanup releases provider, awareness, binding, undo manager, editor/model and styles.
Profile changes do not recreate the document. Offline edits merge on reconnect, but
closing an unsaved tab can still discard them. Leave-page warnings are best-effort.

### Local topology and limits

Development uses loopback frontend 5173, backend 3001 and PostgreSQL 55432. Vite forwards
relative API/WebSocket paths; it is not a production load balancer. HTTP health polling
uses a 2.5-second timeout and retries three seconds after each completed request;
unmount aborts work. Health proves a running HTTP server, not per-edit durability.
Startup, shutdown and storage failures use JSON logs without database URLs/source text.

PostgreSQL 17 can run through compose.yaml (persistent development volume, temporary
test storage) or an existing native installation. The native helper creates only
ignored project clusters; it does not alter the installed service. Default credentials
are local-only. DATABASE_URL is a process environment variable; no automatic .env loader.
Docker Desktop, Compose and WSL are verified, including both project PostgreSQL
containers. npm run setup starts the development container, waits for health and
migrates it; another process on 55432 blocks setup to avoid an accidental data switch.
A persistent named volume and unless-stopped policy retain development data. Test
storage is temporary. The native-to-Docker transfer used a custom-format backup and
transactional restore into an empty target, then compared the saved update count (42) and
the reconstructed document after a container restart. The original native cluster
and private dump remain as pre-transfer recovery copies, not live replicas.

The authenticated prototype remains loopback-only: 16 sockets per room,
512 KiB incoming messages, 128 pending frames, and a 1 MiB broadcast-buffer threshold.
These bounds are not complete rate limiting or production security. Validation/replay
costs and log size grow; large documents can exceed the current sync-frame limit.
A commit is local durability under PostgreSQL defaults, not an independent backup.

Node 24 runs TypeScript directly in development without checking types. Build commands
check types and generate frontend/backend JavaScript. npm workspaces share the protocol
package (plain ESM plus declarations) without a separate build pipeline. Monaco workers
are bundled locally. The Vite alias keeps y-monaco and the app on one Monaco API.

### Verification boundaries

Jest covers UI, save receipts, simulated HTTP failures and real WebSocket/presence flow.
PostgreSQL integration tests start/kill their own backend processes, discard all clients,
and verify saved insertion/deletion/empty-document recovery. They also cover duplicate
replay, writer ownership and injected persistence failure without acknowledgment or
broadcast. These are functional process-failure checks, not disk-loss/backup tests.

Browser tests run real Monaco in independent contexts on desktop/mobile Chromium,
including exact middle-line reloads and offline presence/edit recovery. They use
5174/3002 and test PostgreSQL on 55433. Test setup runs before backend startup, migrates
and clears only a database whose name ends in _test. Run DB-dependent suites sequentially.
CI provisions PostgreSQL and runs tests/builds; remote execution has not been verified.

## Target architecture (planned, not implemented)

```text
Browser: React + Monaco + Yjs
  | HTTPS REST / authenticated WebSocket
Load balancer
  |                         |
Node backend A         Node backend B
  |                         |
  +------ Redis Pub/Sub ----+
  +------ PostgreSQL -------+
  +------ Object storage ---+
               |
     Durable execution jobs
               |
    Java execution coordinator
               |
       Isolated per-job runner
```

### Responsibilities and communication

- React: workspace UI, file tree, editor, presence and execution output.
- Node modular backend: authentication, workspace permissions, file metadata,
  collaboration, persistence and execution request admission. Keep these as modules
  in one deployment until separation solves a demonstrated problem.
- REST: registration, sessions, workspace membership, file operations and job submission.
- WebSockets: binary Yjs updates, acknowledgments, awareness and job notifications.
- PostgreSQL: users, sessions, memberships, files, durable document updates,
  snapshot metadata, outbox events and execution jobs.
- Redis: cross-server update notifications, temporary presence and rate limiting.
- Object storage: immutable history snapshots, exports and bounded artifacts.
- Java: bounded thread pool coordinates jobs and isolated runners. Threads do not
  isolate untrusted programs. Start with one language and no dependency downloads.

### Document consistency

Each text file has a Yjs document, identified by an immutable file ID. Rename does
not change its identity. Concurrent text edits merge through Yjs; file metadata
uses database transactions and constraints instead of CRDTs.

Clients apply edits locally. Servers validate permissions and size/rate limits,
commit an update plus an outbox event transactionally, then acknowledge durability.
The UI must distinguish local edits, syncing and saved state.

Redis Pub/Sub can lose messages. An outbox relay retries publication; duplicate
updates are safe to reapply. Reconnection and periodic reconciliation recover missing
state from durable storage. Do not promise exactly-once delivery.

Snapshot compaction needs a consistent cutoff and verified upload before update
pruning. Recovery should apply historical content as a new current edit, accounting
for active collaborators. Define transactional ordering and recovery details in the
relevant milestone rather than assuming a database sequence proves commit order.

### Security boundaries

Authorize both REST actions and WebSocket room access/updates. Membership revocation
must invalidate existing connections. Use secure session cookies and CSRF defenses.
Enforce limits on message sizes, documents, connection queues and job submissions.

Execution remains private until isolation has been verified: non-root runners,
no credentials, no outbound network, immutable toolchains, bounded CPU/memory/disk/
process count/output/time, full process-tree termination and reliable cleanup.
Ordinary Docker containers alone are not an adequate public hostile-code boundary.

### Deployment and cost

Build and test locally first. Docker Compose will run multiple backends, Redis,
PostgreSQL and a proxy. Cloud deployment follows local feature and failure testing.
Provider selection is deferred to keep development at zero cloud spending.

Original AWS mapping: CloudFront/S3 frontend, ALB, ECS Fargate backends, RDS,
ElastiCache, private S3 artifacts, isolated execution infrastructure and Terraform.
Other providers can fulfill general cloud objectives but do not establish AWS experience.

### Observability

Later milestones add structured logs with request/document/job correlation, excluding
credentials and source text. Measure durable acknowledgment and remote visibility
separately. Prometheus/Grafana track resource use, failures and recovery. Configure
bounded log retention and document restore/deployment procedures.

## Decisions made

- npm workspaces keep related TypeScript projects in one repository; Java runs from
  a single source file with JDK 21. No monorepo orchestration framework is needed yet.
- Vite provides local development and browser builds; it is not the application backend.
- Integrate Monaco directly to avoid an additional editor wrapper and CDN loader.
- Keep only one file and one tab in milestone 1. Do not add fake presence, saving,
  execution, or sharing controls before their behavior exists.
- Jest checks workspace interactions; Playwright checks actual browser/editor behavior.
- Run npm audit when updating dependencies. Review compatible
  upgrades before public deployment or shared untrusted content; do not equate a
  working local prototype with a completed security review.

## References

- [Vite guide](https://vite.dev/guide/)
- [Monaco integration](https://github.com/microsoft/monaco-editor/blob/main/docs/integrate-esm.md)
- [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [OWASP sessions](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [Node crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html)
- [Yjs document updates](https://docs.yjs.dev/api/document-updates)
- [Redis delivery semantics](https://redis.io/docs/latest/develop/pubsub/)
