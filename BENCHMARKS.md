# Benchmarks

No performance benchmarks have been run. Functional tests and build duration are
not capacity or synchronization measurements. Shared editing now runs through a
single local backend, with functional convergence tests but no measured latency or
capacity. The health endpoint's browser poll interval (3 seconds
after a request completes) and request timeout (2.5 seconds) are configuration values,
not measured recovery or collaboration latency. Simulated connection-failure tests
are functional checks, not server-failure benchmarks.
The Windows line-ending/reload regression is a correctness check, not a latency
measurement. Browser-test ports 5174/3002 are separate from the development session.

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
load capacity or distributed fault tolerance. Native PostgreSQL 17 was used on Windows.
Both Docker PostgreSQL containers have now been exercised with application tests.
A native-to-Docker development-data transfer preserved 42 update records and the
reconstructed document across a container restart. This is a correctness check,
not a throughput, capacity or recovery-time measurement.
No performance numbers are claimed.

## Accounts correctness evidence

Functional tests cover password salt/verification, normalized accounts, persistent
sessions across backend restart, token rotation, rejected credentials, origin/header
checks, anonymous/revoked/expired socket denial, logout across active sockets and a
logout/admission race. Browser tests exercise real signup, reload and cross-tab logout.
These are security/correctness checks, not a penetration test or capacity measurement.
The two-job scrypt cap, 60-attempt limiter and seven-day session duration are configured
limits, not measured throughput or availability claims. Each queued collaboration frame
now reads session state from PostgreSQL; measure this cost before optimizing/caching.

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
