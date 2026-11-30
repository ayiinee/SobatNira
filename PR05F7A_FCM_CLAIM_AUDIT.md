# FCM claim audit

| Path | Verified behavior at PR-05F7 |
| --- | --- |
| Legacy release poller | Selects ready `QUEUED` or `SENDING` rows, locks one row, and replaces its claim UUID. It does not inspect or record a dispatch marker. Its eligibility update increments attempts before calling the provider. |
| PR-05F6 and PR-05F7 poller | Holds expired legacy and marked claims as `UNKNOWN_DELIVERY`. Reclaims only expired protocol-2 work with no dispatch marker. Separately commits a one-use marker after checking current reviewer, installation, task, revision and factory. |
| Completion | Legacy checks the claim UUID, so it cannot finish a replacement token. It can replace an expired token before that point. The current worker counts an accepted provider response only with a receipt, can reconcile the original unknown dispatch, and leaves unrelated receipts ineffective. |
| Retry and ambiguity | Current FCM retries an explicit 429 or pre-dispatch credential failure. Network uncertainty, missing success receipt and ambiguous provider errors do not requeue. |
| Delivery identity | Existing installation, user and review task uniqueness suppress duplicate enqueues. Each claim uses a new UUID, and registration identity separates re-registered installations. |
| Factory and journal | Signed service principal `push` can poll authorized work across factories. The current eligibility query joins task factory, current revision and active reviewer. Ledger triggers project delivery state through the existing OCR outbox. |

The root cause is shared direct table update authority. A legacy poller can acquire an expired protocol-2 row with a marker before the current sweeper quarantines it. PostgreSQL locking serializes the claim updates but does not add the missing predicate to the old worker. The legacy completion token check therefore does not protect the earlier provider call. PR-05F7's HTTP negotiation fences WhatsApp adapters. FCM workers write directly to PostgreSQL and never negotiate that HTTP protocol.

The source audit found one active NestJS FCM sender, one enqueue path and the historical poller in Git. There is no independent provider callback or operator receipt endpoint. The existing notification lifecycle and evidence are sufficient for an original in-flight worker that retains the matching response.

[Current FCM service](apps/api/src/documents/review-push.ts) · [Existing authority grants](apps/api/scripts/database-runtime-grants.sql) · [PR-05F7 protocol audit](PR05F7_PROTOCOL_COMPATIBILITY.md)
