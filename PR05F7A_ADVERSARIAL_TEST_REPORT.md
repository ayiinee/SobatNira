# PR-05F7A adversarial tests

All database claims and transactions in this report used disposable PostgreSQL 17.12 on loopback, two synthetic factory scopes, and the existing signed runtime role setup. The harness loaded the legacy claim and completion SQL from the release commit and ran them with the restricted application login. Provider calls used local stubs.

| No. | Scenario | Status | Observation |
| --- | --- | --- | --- |
| 1 | Legacy claims an expired undispatched record | PASS | PostgreSQL denied direct legacy update. The existing eligible unmarked row remained available to the current claimer. |
| 2 | Legacy selects an expired dispatched record | PASS | The update was denied. The current claim function quarantined the marked row. |
| 3 | Legacy and protocol-2 workers claim concurrently | PASS | Legacy received SQLSTATE 42501. Only one of two current calls received the delivery. |
| 4 | Stale legacy completion | PASS | The original direct completion and the stale installation deletion were denied. The old UUID was also rejected by the current functions. |
| 5 | Matching late receipt | PASS | Same task, installation, registration and original dispatch claim reconciled `UNKNOWN_DELIVERY` to `SENT`. |
| 6 | Conflicting receipt | PASS | A changed receipt or registration was rejected. |
| 7 | Duplicate receipt | PASS | Two concurrent copies returned success with one durable terminal transition. |
| 8 | Worker restart during dispatch | PASS | A newly started NestJS process quarantined the expired legacy claim. Its stub was configured to fail if called. |
| 9 | Unknown delivery on lease expiry | PASS | Marked and legacy active rows moved to `UNKNOWN_DELIVERY` on expiry. A protocol-1 queued retry with a prior attempt also stayed out of dispatch. |
| 10 | Concurrent claim across two factories | PASS | Two current calls claimed distinct factory tasks. An ordinary factory user and an unsigned runtime session were denied worker transitions. |
| 11 | Missing process inventory | PASS for rejection | The CLI returned exit 2 even with a passing database snapshot. Missing approval and missing pinned trust also blocked. |
| 12 | Incorrect process inventory | PASS for rejection | Wrong cohort or database, stale and partial inventory, wrong key and a running legacy worker were blocked. |
| 13 | Verified single-cohort cutover | PASS in the fixture | A trusted inventory with a stopped legacy worker and one current worker, matching signed approval and database isolation produced exit 0. Keys and approvals were synthetic. |
| 14 | Rollback and recovery | PASS | Rolling back a real claim transaction discarded that token. Later claims succeeded; a column-level grant drift triggered the isolation gate. |
| 15 | Duplicate dispatch after restart | PASS | Repeated polls made zero provider calls for expired ambiguous work. |
| 16 | Terminal state preservation | PASS | Negative, missing or conflicting outcomes could not overwrite the recorded receipt. |

The draft-only fixture left all 27 guarded official tables unchanged. The separate native regression starts with its prior explicit human-approved synthetic intake baseline and adds no official rows during the agent journey.

## Existing suite regression

- NestJS build passed. The top-level NestJS run passed 145 tests with three database-dependent skips.
- The disposable PostgreSQL suite passed 91 tests with no skips. The database tests cover the previous migration compatibility and cutover paths, scoped document flow, worker and adapter contracts, FCM and WhatsApp notifications, and reporting.
- The database authority harness passed 13 scenario groups. The PR-05F6 recovery harness verified rollback, retry and ledger persistence with provider stubs.
- The locked offline Python suite passed 117 tests, including FastAPI, local OCR and Gemini fixture regressions. OpenRouter and Langflow used synthetic responses in the existing harness.
- The first native run returned `OCR_UNAVAILABLE` on the expected success attempt. After the parallel database suites finished, an isolated rerun passed the native PaddleOCR workflow and all ten browser assertions. The original failure log was retained.

[Fault fixture](tools/pr05f7a/verify-claim-isolation.cjs) · [Adversarial result](.tmp/pr05f7a/latest-claims/draft-safety-result.json) · [Blocked gate](.tmp/pr05f7a/latest-claims/gate-missing.json) · [Verified synthetic gate](.tmp/pr05f7a/latest-claims/gate-verified.json) · [PostgreSQL](.tmp/pr05f7a/final-postgres/api-tests.log) · [Python](.tmp/pr05f7a/python.log) · [Native rerun](.tmp/pr05f7a/native-final/native-e2e-result.json) · [Browser](.tmp/pr05f7a/native-final/browser-verification.txt)
