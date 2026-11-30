# PR-05F4 security test report

The strict-role tests ran on a loopback PostgreSQL 17.12 cluster with a verified disposable data directory, separate login sessions and two synthetic factories.

| Check | Result | Observed behavior |
| --- | --- | --- |
| Deployment and migration replay | PASS | Non-superuser deployment applied the business and OCR ledgers and replayed the grant script. |
| DDL, permission escalation and SQL migration writes | PASS | Restricted logins could not create schemas, tables or temporary tables, modify protected schemas or migrations, assume deployment identity, or truncate execution history. Startup rejected a superuser and an unexpected explicit protected-column grant. |
| Direct business and ledger writes | PASS | Direct batch, grade, finalized correction status, central ledger and outbox deletion operations returned SQLSTATE `42501`. Raw report/OCR logins could not run the collector. OCR could not create a validated task, confirm a revision, write approvals, or post stock. |
| Identity authority | PASS | Owner invitation used the scoped lookup, existing admin deactivation worked, raw Auth table access failed, and direct owner promotion or deactivation was rejected. |
| Grade correctness, source integrity and rollback | PASS | Unequal weight, different logical row, stale revision and wrong document were rejected. A failing price constraint rolled back batch and event insertion. A malformed two-grade correction was rejected before canonical modification. |
| Concurrent and replay behavior | PASS | Identical concurrent submissions returned success with one create event. Different IDs competing for one note row resulted in one success and one conflict. The existing index also rejected the duplicate on the SQL boundary. |
| Legitimate application workflows and historical records | PASS | Scoped NestJS intake/milling, batch creation, reservation, approval, report and correction worked. A historical multi-grade batch remained readable. Approved correction data was immutable. |
| API factory scope | PASS | A disallowed factory route returned HTTP 403. A fixed batch function rejected a factory lacking an active admin actor. |
| Raw shared identity scope | BLOCKED | A raw reporting login read both synthetic factory rows. An application login invoking an allowed function still supplies the actor ID. Deployment needs an independent trust decision for service credentials and factory scope. |

[Strict-role assertions](tools/pr05f4/run-security.cjs) · [Structured security results](.tmp/pr05f4/final/security-results.json) · [Fixture run log](.tmp/pr05f4/final/security.log)
