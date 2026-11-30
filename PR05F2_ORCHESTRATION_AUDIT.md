# PR-05F2 orchestration audit

| Workflow | Durable identity | States, retry and stale handling |
| --- | --- | --- |
| Inbound capture | Unique provider message ID and fingerprint, media SHA-256, document/submission/revision IDs. | Duplicate deliveries return the prior outcome. Changed payload with the same key is rejected. The second upload transaction rechecks actor, factory and revision before linking media. |
| OCR | One job per revision, one attempt record per job/attempt, request UUID also used as extraction attempt ID. | QUEUED → PROCESSING → COMPLETED or FAILED. One claim token can finalize its lease. Up to three provider calls, with backoff for retryable failures. A superseded response is retained as an attempt without posting a current result. |
| Clarification | Revision ID, open question ID, provider receipt and operator message ID. | A reply must match the current task and authorized chat. Each accepted correction creates a new revision. Confirmation creates one pending review task. |
| WhatsApp notice | Revision, notice ID and lease claim token. | QUEUED → SENDING → SENT, CANCELLED or FAILED. Five attempts per cycle. Missing receipts now record retry immediately. Explicit operator retry can reopen eligible delivery after failure. |
| FCM | Installation registration, user, review task and claim ID. | Up to three sends. Rechecks current revision, memberships, registration and unread state. FCM acknowledgement does not prove notification delivery on a device. |
| Owner query | Scoped session and response correlation ID. | Short-lived pairing and scoped read. Classification is synchronous with an optional bounded fallback. There is no new durable row for each intent classification. |
| Report | Report ID and caller/operation idempotency key, scoped frozen snapshot and claim token. | QUEUED → PROCESSING → READY or FAILED. The worker and separate delivery notice each have a three-attempt budget. Reads never accept unpublished artifacts. |

The 429, invalid JSON and contract errors persist distinct OCR failure codes. A terminal 4xx request rejection stops after one call. The audit now joins retry and final records to the job and the specific attempt. The native worker waits for a child-ready handshake before sending image data. Startup and inference share the same timeout budget. A lost terminal acknowledgement can still cause an external transport to deliver the same notification twice. The persisted claim fences state updates, while external delivery remains at least once.

There is no supported general cancel endpoint. Revision supersession and notification cancellation are existing domain actions. Manual operator retry is an explicit user event, bounded by normal intake rate limits and job budgets. Intent output consists of strictly validated enums and cannot call either itself or a runtime business tool.

[Queue worker](apps/api/src/documents/processing.ts) · [Intake and revisions](apps/api/src/documents/intake.ts) · [Notice claims](apps/api/src/documents/notices.ts) · [Report worker](apps/api/src/production/report-exports.ts)
