# Benchmarks

## Ten-client local benchmark · 2026-12-20

Run `npm.cmd run db:test:up` followed by `npm.cmd run bench`. This resets the disposable
test database. Run separately from integration and browser suites. The harness
starts Redis through Docker Compose, then launches local backend processes.

Windows 10.0.26300, i7-1355U (12 logical processors), 31.65 GiB RAM, Node 24.21,
PostgreSQL 17 and Redis 7 in Docker Desktop. All processes use one computer.
Ten authenticated WebSocket clients share one account and one initially empty
private file. With two workers, five clients connect directly to each. Each round
inserts one character per client concurrently. After one warmup round, 20 rounds
are measured. Each round ends when all ten clients see identical text and all
ten save receipts arrive. Restart time covers killing the first process, starting
its replacement, opening a new connection and synchronizing the document.

| Run | Workers | Edits/s | Median round ms | p95 round ms | Worker RSS MiB | Restart ms |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| Initial | 1 | 86.0 | 114.3 | 137.4 | 121.5 | 3047 |
| Revised | 1 | 84.4 | 113.6 | 147.8 | 111.8 | 1441 |
| Initial | 2 | 64.1 | 86.9 | 504.9 | 155.1 + 166.4 | 3128 |
| Revised | 2 | 96.4 | 101.9 | 122.9 | 157.3 + 167.7 | 3047 |

The revised relay schedules another pass when a notification arrives during an
active query. Standalone startup now skips loading Redis. The two-worker p95
fell while its median rose. Standalone throughput was slightly lower. Each row
is one short synthetic run. RSS is a single post-load sample for each backend.
These observations cannot establish maximum capacity, causal effects or typical
latency for individual keystrokes. Browser rendering is excluded.

## Functional checks

Presence now has functional tests for cursor/selection propagation, join/leave,
renaming, heartbeat cleanup and WebSocket reconnection with queued edits. No presence
latency or capacity benchmark has been run. The 30-second heartbeat interval is a
configured timer; tests shorten it to verify silent-client cleanup, not to claim
production recovery speed. Browser network interruption is not a backend crash test.

## Persistence correctness evidence

The PostgreSQL milestone adds functional backend-process kill/restart tests with
all client documents discarded. Saved insertion, deletion and empty-document state
are recovered from PostgreSQL. Duplicate replay, single-writer rejection and injected
write failure without acknowledgment/broadcast are also checked. This establishes
those defined correctness cases, not a measured recovery-time SLA, disk-loss recovery,
maximum capacity or general distributed fault tolerance. Native PostgreSQL 17 was used on Windows.
Both Docker PostgreSQL containers have now been exercised with application tests.
A native-to-Docker development-data transfer preserved 42 update records and the
reconstructed document across a container restart. This is a correctness check,
not a throughput, capacity or recovery-time measurement.


## Accounts correctness evidence

Functional tests cover password salt/verification, normalized accounts, persistent
sessions across backend restart, token rotation, rejected credentials, origin/header
checks, anonymous/revoked/expired socket denial, logout across active sockets and a
logout/admission race. Browser tests exercise real signup, reload and cross-tab logout.
These are security/correctness checks, not a penetration test or capacity measurement.
The two-job scrypt cap, 60-attempt limiter and seven-day session duration are configured
limits, not measured throughput or availability claims. Each queued collaboration frame
now reads session state from PostgreSQL; measure this cost before optimizing/caching.

Runner limits in README are configured bounds. Local correctness checks exercise
parallel execution, timeout, output truncation, cancellation and isolation.

## Planned methodology

Record hardware, OS, container limits, software versions, network conditions, commit,
document size, active documents, users/workspace, edit rate, warmup, duration and
load-generator placement. Local services sharing a machine are not independent hosts.

Use k6 for protocol load and real-browser tests for editor behavior. Generate valid
Yjs updates rather than treating arbitrary WebSocket frames as collaborative edits.
Measure remote edit visibility independently from durable-save acknowledgment.

| Metric | Initial hypothesis (not achieved) |
| --- | --- |
| Remote edit visibility | p95 below 200 ms at 25 active clients under documented conditions |
| Durable save acknowledgment | p95 below 500 ms under the same workload |
| Backend-failure recovery | Within 10 seconds in a controlled local test |
| Durability | Zero acknowledged edits lost in defined failure scenarios |
| Overload behavior | Bounded queues; explicit rejection or reconnection instead of unbounded growth |

Test 10, 25, 50 and 100 clients; compare one vs. two backends under equal and increased
resource budgets. Report throughput, p50/p95/p99 latency, errors, CPU, memory,
database connections and recovery time. Repeat runs and report variability.

Choose optimizations from observed bottlenecks. Document before/after conditions,
raw results and trade-offs, including unsuccessful changes. Synthetic load results
must not be described as real-user adoption.
