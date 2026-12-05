# PR-05F3 local performance report

Two PostgreSQL connections inserted 10,000 synthetic events for 5,000 concurrent execution identities in one fixture factory. The consumer stayed paused for 350 ms and retained the entire backlog. A single NestJS consumer then drained it in bounded transactions. The separate owner read fixture contained 5,001 execution heads, including the recovered execution.

| Observed operation | Result |
| --- | ---: |
| Concurrent event production and commit | 187.11 ms |
| Drain 10,000 events | 1,875.24 ms |
| Effective drain throughput | 5,333 events/s |
| Transactions per drain / events per transaction | 40 / 250 |
| Drain batch median / maximum | 39.77 ms / 251.29 ms |
| Scoped first HTTP page, 100 items with exact counts | 48.67 ms |
| Scoped second HTTP page, 100 different items | 29.79 ms |
| Scoped HTTP timeline, two events | 11.14 ms |
| NestJS process RSS before / after | 152.46 MiB / 153.16 MiB |
| NestJS process peak RSS before / after the load window | 242.98 MiB / 242.98 MiB |

The test verified a sink failure left the source event queued, a newly started NestJS process consumed it, and duplicate delivery left one immutable central event. The scheduled collector also drained a committed event. Both pages were disjoint.

Measurements come from one Windows run against disposable PostgreSQL 17.12 over loopback. The database regression suite ran concurrently in another fixture database on the same cluster. Production throughput, saturation, long-duration resource use, PostgreSQL RSS and competing factory loads were **NOT_RUN**. The throughput window covers draining already-committed events. It excludes the paused window, provider work and browser rendering. RSS covers the Node test/API process.

[Native journey measurements](.tmp/pr05f3/followup/native-e2e-result.json) · [Measurement harness](tools/pr05f3/verify-ledger.cjs)
