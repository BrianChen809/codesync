# Roadmap

Work in manageable parts. After each part: explain the process, show how to try it,
report verification, and provide Git commands at a sensible commit boundary.

## 0. Design and working agreements

- [x] Review architecture and development principles.
- [x] Choose local-first development with cloud hosting deferred.
- [x] Record learning preferences and commit guidance in AGENTS.md.

## 1. Local editor — complete

- [x] React/TypeScript workspace with one Monaco document.
- [x] Highlighting and TypeScript suggestions using local editor workers.
- [x] Reset sample and download current text; explicit unsaved status.
- [x] Responsive layout, Jest tests, Playwright smoke test and CI configuration.
- [x] Establish the five required project documents.

Acceptance: edit real Monaco text, download those edits, confirm reset, and pass
type checking, tests and build. CI must run remotely before claiming a green workflow.

## 2. Single-server collaboration

- [x] Part 1: add local Node/Express/TypeScript server, health endpoint, frontend
  proxy, connection status, timeout/retry behavior and automated tests.
- [x] Part 2: Yjs/WebSocket synchronization for one temporary shared document,
  initial sync, shared reset, local-user undo, independent-browser convergence tests.
- [x] Normalize Monaco to LF to keep shared character offsets consistent on Windows;
  add a middle-of-file edit/reload regression and isolate browser-test sessions.
- [x] Part 3: names/colors, live cursors and selections, connected-user roster,
  close/heartbeat cleanup and simulated WebSocket reconnection with offline edits.
- [x] Single-server collaboration and presence complete; durability follows in milestone 3.
- Until authorization exists, bind services to localhost and use local testing only.
- Acceptance: two browser contexts edit concurrently and converge; reconnect tested.

## 3. Persistent workspaces

- [x] Part 1: PostgreSQL 17, versioned migration, binary Yjs update log, pooled
  connections, database-confirmed saving and restoration before serving connections.
- [x] Provide local Docker Compose and an isolated native PostgreSQL helper.
  Both native and Docker paths tested. Added health-gated setup and service commands.
- [x] Preserve native data through backup/transactional restore into Docker; verify
  saved content and update records after a container restart.
- [x] Test actual backend-process termination/restart without surviving client state,
  deletion/empty-document durability, duplicate replay, writer ownership and failed writes.
- [x] Keep one backend writer using a database lock until distributed synchronization.
- [x] Part 2: registration/login/logout, salted scrypt password hashes, PostgreSQL
  sessions, cookie rotation/expiry, bounded login work and basic request defenses.
- [x] Gate WebSocket admission/frames and revoke active connections on logout;
  test session persistence, unauthenticated denial and a logout/admission race.
- Next: workspace ownership, invitations/memberships and editor/viewer permissions.
  Current access is all registered users sharing the same existing document.
- Later: workspaces, folders and files.
- Add integration tests for persistence, authorization and file-operation races.
- Reassess dependency advisories and update compatible packages before shared
  untrusted content or any deployment.
- Acceptance: saved edits survive server restart; unauthorized access is denied.

## 4. Distributed collaboration

- Run two independent backends with Redis Pub/Sub and a local load balancer.
- Add transactional outbox, duplicate-safe forwarding and reconciliation.
- Add bounded queues, cursor throttling and file/membership event handling.
- Acceptance: cross-instance convergence; backend/Redis interruptions recover all
  acknowledged edits; local processes and Docker Compose reproduce the setup.

## 5. Private code execution

- Introduce Java coordinator, bounded thread pool and durable job lifecycle.
- Start with one language and fixed toolchain, without arbitrary dependencies.
- Establish isolation, resource limits, cancellation, recovery and cleanup.
- Acceptance: timeout/output/memory/process/queue limits and worker failure tested;
  never expose execution publicly before a documented security review.

## 6. History and recovery

- Add immutable snapshots, tested compaction and history restore as a new edit.
- Add backup/restore procedures and tests with active collaborators.
- Acceptance: reconstruct current and historical state without losing concurrent edits.

## 7. Performance and reliability

- Add k6 workloads, structured logs, Prometheus and Grafana.
- Measure 10/25/50/100 clients, one vs. two backends, CPU/memory/throughput/recovery.
- Record reproducible before/after improvements in BENCHMARKS.md.
- Acceptance: measured results and limitations, no invented accomplishments.

## 8. Optional cloud deployment — near the end

- Review free tiers/student credits and choose a provider before provisioning.
- Add infrastructure as code, cloud database/object storage, load balancing and
  test-gated deployment of immutable images; verify rollback and restoration.
- Define budget and availability trade-offs. No cloud spending without approval.
- Acceptance: verified cloud deployment and recovery; document which objectives
  remain local if budget or provider limits prevent the complete topology.

## Final objective evidence

| Objective | Required evidence |
| --- | --- |
| Cloud | Reproducible deployment, containers, load balancer, cloud data/storage, teardown |
| Distributed systems | Cross-instance editing and controlled failure recovery |
| Concurrency | Randomized CRDT convergence and bounded Java scheduling/isolation tests |
| CI/CD | Jest/integration/JUnit/Playwright checks; failed checks block deployment |
| Performance | Reproducible benchmarks and measured improvement from a baseline |
| Architecture | Updated component contracts, trade-offs, correlated logs and restore runbook |
