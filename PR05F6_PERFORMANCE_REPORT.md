# Local performance measurements

The native regression used PostgreSQL 17.12 on loopback under the signed role profile. Two independent fixture producers enqueued 10,000 events for 5,000 executions. The collector then drained the backlog in batches of 250. Measurements are from one observed run on a shared Windows host.

| Measurement | Result |
| --- | --- |
| Enqueue 10,000 events | 163.22 ms |
| Drain 10,000 events | 2,409.37 ms across 40 batches |
| Drain throughput | 4,150.46 events/s |
| Drain batch median and maximum | 54.86 ms and 113.92 ms |
| Owner list first and second pages | 775.62 ms and 888.31 ms |
| Two-event timeline request | 14.02 ms |
| Execution event relation, including indexes | 106,496 to 3,776,512 bytes |
| Execution head relation, including indexes | 98,304 to 3,211,264 bytes |
| Node working-set RSS before and after volume test | 157,306,880 to 158,244,864 bytes |
| Node process high-water RSS at both samples | 274,032 KiB |

A separate focused fault run measured wall time end to end under real database concurrency. Lease expiry and due time were advanced explicitly, so the readings exclude configured waiting periods.

| Focused fault | Result |
| --- | --- |
| Two concurrent drains, one collector and four selected events | 159.23 ms |
| Due retries of one poisoned event | 2.91 ms and 3.67 ms |
| Duplicate append and suppression | 12.12 ms |
| Recovery drain after backend termination | 20.93 ms |
| Reclaim an expired, unmarked WhatsApp notice with two concurrent claimants | 63.47 ms |
| Restart collector and commit released event | 4,355.51 ms |
| Restart OCR worker from an expired claim and after the lost-response retry | 3,774.53 ms and 3,915.88 ms |
| Restart exporter and verify private report artifacts | 4,253.22 ms |
| Ingestion issue relation after accumulating test failures | 24,576 to 49,152 bytes including indexes |

These readings describe the local fixtures. A PR-05F3 or PR-05F4 comparison was **NOT_RUN** because those measurements used different database authority profiles and the host conditions were uncontrolled. No production throughput or availability target was evaluated.

[Native measurements](.tmp/pr05f6/recheck/native-e2e-result.json) · [Focused fault measurements](.tmp/pr05f6/continuity/draft-safety-result.json)
