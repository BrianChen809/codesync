# Architecture

## Current: milestone 2, part 3 — live presence and reconnection

Vite serves the frontend locally. React displays the
workspace and manages its current text; Monaco handles editing and suggestions.
Editor language workers are bundled locally, with no runtime CDN dependency.

```text
Browser
  React workspace <--> Monaco <--> Yjs text + temporary Awareness
         |
         +--> Download current text as main.ts
         |
         +--> GET /api/health (Vite proxy on 127.0.0.1:5173)
                          |
                Express on 127.0.0.1:3001
         |
         +--> WebSocket /collaboration/main (Vite proxy)
                          |
                Yjs document + ws on the same backend
```

One Yjs document exists in backend memory, with a replica in each tab. There is no
database, authentication, execution or permanent saving. Reloading a tab restores the
document from the running backend; closing all tabs does not delete the server copy.
If all in-memory copies disappear, edits are lost. Download keeps an explicit copy.

The HTTP backend exposes `GET /api/health`, returning
`{ "status": "ok", "service": "codesync-server" }` with caching disabled. Unknown
routes return JSON 404 responses. Startup, shutdown and listener failures use JSON
logs. Editor contents never go to this endpoint.

During development, Vite forwards `/api` requests to Express. This is a development
proxy, not the future deployment/load-balancing configuration. The browser uses a
relative URL so it does not need to know the backend address or use permissive CORS.

The frontend checks immediately, aborts requests after 2.5 seconds, and checks again
3 seconds after each request completes. Failed HTTP responses, invalid payloads,
network errors and timeouts show unavailable; a later valid response restores the
connected label. Requests never overlap and unmount cancels pending work. This is
periodic HTTP polling, not a persistent WebSocket connection or proof of saved edits.

### Shared document flow

The backend also accepts WebSocket upgrades at `/collaboration/main`. `ws` handles
the connection; `y-protocols` and `lib0` handle the standard Yjs binary synchronization
frames. `y-websocket` is the browser provider; `y-monaco` binds the document's `code`
text to Monaco. The backend applies updates and broadcasts them to other clients.
Client replicas merge concurrent changes; ordinary edits do not replace the whole file.

Monaco's model is explicitly set to LF line endings before binding. On Windows,
its default CRLF line endings otherwise make offsets differ from the LF shared
text by one character per preceding line. A local edit may appear correct in
Monaco while being recorded at a different shared position, exposed by reload.
Regression coverage checks an exact edit inside `name` and reloads both sessions.

The server supplies the initial template and clients begin empty and read-only until
their initial sync completes. The immutable template update has a reserved stable Yjs
client identity (2147483646), so surviving clients do not merge duplicate starter text
after a server restart. This identity is only for constructing the seed; all live
documents have their own random client IDs. If the template changes, version its seed
identity. This is bootstrapping, not persistent storage or a server-recovery guarantee.

BroadcastChannel is disabled, ensuring tab-to-tab synchronization uses the server.
A Yjs UndoManager tracks local
binding/reset origins, so keyboard undo does not erase another user's changes.
Reset is a shared transaction and warns that it affects everyone.

### Presence and live cursors

`y-protocols/awareness` stores temporary user and selection state separately from
document contents. The server has no local presence state of its own. Each browser
publishes its chosen name/color and Yjs-relative selection anchors; y-monaco binds
the awareness instance to the editor to draw remote cursors/selections. Dynamic
CSS uses validated palette colors, numeric client IDs and quoted text labels.
React displays an accessible roster and a profile form on both desktop and mobile.
Roster/style updates are cached by participant metadata, so cursor-only movement
does not rerender the React roster or replace its color/label stylesheet.

Profiles have trimmed names of 1–24 UTF-16 units with control characters rejected,
and colors from a fixed palette. The profile is stored in sessionStorage (with an
in-memory fallback) so reloading a tab keeps its label. A session's Yjs client ID
still changes on a fresh page load. Names may duplicate; these are not accounts.

Awareness frames are bounded/validated. A connection can own one presence ID and
cannot overwrite/remove another connected socket's presence. Echoed remote records
from the provider are ignored. Unknown extra user data is discarded, selection
shapes are checked, and oversized/invalid records close the connection. This is
input validation, not authentication or complete abuse protection.

New connections receive the current awareness snapshot; subsequent updates are
broadcast, including to the origin so a lone provider receives its heartbeats.
Socket close removes owned presence and broadcasts the removal. The existing
ping/pong timer terminates silent sockets, while Awareness also expires stale state.
These timers provide best-effort cleanup, not an immediate presence guarantee.

The browser clears the roster while disconnected and republishes its profile on
reconnection, advancing its awareness clock. This lets a returning user appear again
after server-side removal. Existing Yjs synchronization merges edits queued in the
offline tab with edits from still-connected users. Browser tests interrupt a real
WebSocket through Playwright, restore it, compare full texts and reload the returning
tab. They do not establish recovery from a backend process crash or loss of all replicas.

Cleanup releases awareness listeners, provider, binding, editor/model and dynamic
styles. Profile changes publish metadata without remounting the editor/document.
Cursor updates are not application-throttled yet; measure their load before optimizing.

Provider status is separate from HTTP health. The browser retries connections and
keeps edits in its current replica after an initial sync, but has no durable outbox.
No edit is labeled permanently saved; synchronization state is not a save receipt.
Closing an offline tab can discard changes. Retained browser state may repopulate a
restarted server, but must not substitute for the later database/recovery design.

The service accepts one fixed path, browser origins for the local frontend, 16 active
connections and 64 KiB incoming frames. Slow-client buffers are bounded at broadcast;
ping/pong heartbeats clean up dead connections. Protocol errors close the connection.
These initial limits do not provide per-user quotas or production security. Keep it
on loopback and use small documents. Shutdown terminates WebSockets and releases the doc.

`packages/protocol/` exports shared constants as plain ES-module JavaScript with
TypeScript declarations, so both browser and Node can consume them without another
package build pipeline. Vite aliases y-monaco's legacy Monaco import to the current
Monaco API export. Both refer to the same Monaco implementation.

The two development processes run in separate terminals. Backend source runs with
Node.js 24's built-in TypeScript support, which does not check types. `npm run build`
checks types and generates JavaScript for both workspaces. Both services listen on
loopback only. These services have no authentication and must remain local.

Browser tests start their own servers on 5174/3002, never reusing a development
session or its document. The test configuration sets `PORT`, `FRONTEND_ORIGIN`,
and `CODESYNC_BACKEND_URL`; default developer commands still use 5173/3001.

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

- npm workspaces keep related TypeScript projects in one repository; Java will use
  its own build tool. No monorepo orchestration framework is needed yet.
- Vite provides local development and browser builds; it is not the application backend.
- Integrate Monaco directly to avoid an additional editor wrapper and CDN loader.
- Keep only one file and one tab in milestone 1. Do not add fake presence, saving,
  execution, or sharing controls before their behavior exists.
- Jest checks workspace interactions; Playwright checks actual browser/editor behavior.
- Current dependency advisories are recorded in README.md. Review compatible
  upgrades before public deployment or shared untrusted content; do not equate a
  working local prototype with a completed security review.

## References

- [Vite guide](https://vite.dev/guide/)
- [Monaco integration](https://github.com/microsoft/monaco-editor/blob/main/docs/integrate-esm.md)
- [Yjs document updates](https://docs.yjs.dev/api/document-updates)
- [Redis delivery semantics](https://redis.io/docs/latest/develop/pubsub/)
