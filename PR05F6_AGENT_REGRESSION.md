# AI agent regression

| Suite | Status | Result |
| --- | --- | --- |
| NestJS build and existing top-level tests | PASS | Build succeeded. 141 tests passed, with three database-dependent skips during the no-database run. |
| Targeted PostgreSQL | PASS | 84 tests passed with zero skips. The three database-dependent top-level tests ran here. Coverage included document flow, PR-05F1 evidence and batch contracts, migration compatibility, report pagination and database pools. |
| Locked Python and PR-05D2 annotation | PASS | 115 tests passed against the existing locked environment. The run used cached local dependencies and offline model fixtures. |
| Connected native synthetic journey | PASS | Actual FastAPI and cached PaddleOCR CPU inference, six production rows, source digest verification, clarification, pending review, scoped history and private PDF/XLSX artifacts. |
| Faults and process recovery | PASS | The collector and OCR workers recovered in replacement processes. A backend disconnect rolled back in flight and recovered on a replacement database connection. |
| PostgreSQL role and tenant security | PASS | 13 scenario groups, including runtime DDL denial, duplicate official write fencing, historical readability, signed factory scope and cross-factory denials. |
| Dashboard | PASS | 16 browser assertions. The owner saw 39 persisted fixture executions, retry and review details, an uncertainty filter and a scoped quarantine counter. A non-owner received HTTP 403. Read requests used GET. |
| Flutter | NOT_RUN | No PR-05F6 Flutter changes. |
| Staging and live services | NOT_RUN | The release fixture used loopback HTTP, private local media, synthetic identities and disposable PostgreSQL 17.12. |

The draft-only continuity run kept the 27 protected production tables unchanged. The native fixture separately exercises a predefined synthetic human approval before the agent journey. Its three resulting ledger, intake and stock rows form that fixture's starting baseline. The guarded native journey added no official rows.

A fresh signed-ledger recheck verified that redelivery of deterministic OpenClaw help keeps the first timing sample, while a conflicting provider observation with the same ID returns HTTP 409 before or after collection.

Earlier runs uncovered a memory-constrained smoke attempt, a missing column grant for the separated OCR role, obsolete fixture assertions that expected automatic resend, and an unhandled driver error on a terminated checked-out connection. The final results use the corrected role, dispatch contracts and connection pool behavior. The locked Python suite was rerun with bounded CPU threading.

[NestJS log](.tmp/pr05f6/nest-serial.log) · [PostgreSQL log](.tmp/pr05f6/postgres/api-tests.log) · [Python log](.tmp/pr05f6/python-final.log) · [Native journey](.tmp/pr05f6/recheck/native-e2e-result.json) · [Fault fixture](.tmp/pr05f6/continuity/draft-safety-result.json) · [Security results](.tmp/pr05f6/security/security-results.json) · [Browser](.tmp/pr05f6/final/browser-verification.txt) · [Ledger recheck](.tmp/pr05f6/ledger-recheck/draft-safety-result.json)
