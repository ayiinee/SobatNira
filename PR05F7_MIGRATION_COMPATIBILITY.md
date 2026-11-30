# Migration compatibility

All database scenarios used PostgreSQL 17.12 on an isolated loopback cluster. The actual QA SQL was read from `ff87f0ebe7849cb2db70839941d3db3b97b9719b`. That commit had 27 business and eight OCR files. The current business runner compares canonical SHA-256 after CRLF normalization and records changes under its transaction-level lock. The OCR runner has a separate ledger and lock. Each runner commits or rolls back its own work.

| Starting state | Status | Observed result |
| --- | --- | --- |
| Fresh release | PASS | Pending business and OCR migrations applied in order. Replay preserved both histories with no new records. |
| Existing release with business 024 recorded | PASS | The prior timestamp, checksum, and index were preserved. |
| Real QA business history | PASS | Running the release 024 SQL unconditionally reproduced `42P07`. The repaired runner adopted the existing matching index, retained its OID and filenode, and preserved the original QA and shared ledger rows. |
| Real QA OCR history before checksums | BLOCKED by default | The QA OCR ledger never had a checksum column. The ordinary runner rejected it and rolled back the attempted schema change. |
| Real QA OCR history after reviewed baseline | PASS in the fixture | All eight legacy sources were compared with release canonical hashes. The existing reviewed-baseline path added the missing checksums, preserved each original timestamp, and applied pending migrations. No recorded value was rewritten. |
| Conflicting same-name index, invalid index or non-index relation | PASS for safe rejection | Preflight blocked the conflicting object. The repaired runner rejected conflict cases without changing the prior ledger rows. |
| Interrupted business migration | PASS | Cancelling a PostgreSQL statement at release 024 rolled back an earlier pending business migration in the same transaction. A new attempt converged. |
| Interrupted OCR migration | PASS | Cancelling after the reviewed-baseline updates and after an earlier pending OCR migration removed those uncommitted changes. The retry converged and replay was a no-op. |

QA `023_production_snapshot_lot_lookup.sql` canonical SHA-256 is `4a4fb169cf96ae4287418a5ba425ad5525af17b4af09dbe1f8d3bd4d4f37d7da`. Release `024_production_snapshot_lot_lookup.sql` remains `4c815e0e56ef9e7c47dc754ca09e8a32cf5d200642b450be8d3490963569d344`. Both definitions use the same tenant, factory, synthetic flag, lot, and descending approval date and ID keys. The old filename and checksum stay in the QA history. The release history records 024 with its own checksum. No corrective migration was necessary.

The cutover preflight checks both ledger inventories, the index, and queue counts in the same read-only repeatable-read snapshot. It classifies missing or pending migrations, hard conflicts, unavailable queue schemas, and active leases as database cutover blockers. The original migration preflight still reports verified QA provenance as `WARN`. Once both ledgers have converged, known QA provenance by itself does not block the aggregate database check.

[Focused tests](.tmp/pr05f7/targeted.log) · [Final targeted PostgreSQL regression](.tmp/pr05f7/postgres/api-tests.log) · [Actual QA test source](apps/api/test/integration/cutover-migrations-database.test.cjs)
