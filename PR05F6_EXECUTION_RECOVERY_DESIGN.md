# Execution recovery design

## Durable work

WhatsApp photo acceptance still commits the inbound fingerprint, submission, revision and job before replying. The existing transaction and idempotency key remain the source of truth. A reused key with different content returns a conflict. Jobs and report rows remain authoritative for their workflows. The execution journal projects their lifecycle without promoting a draft.

An OCR claim now persists its extraction request UUID in the same transaction as the lease and claim token. A completion must match the lease while it is valid, and the transaction checks the current document revision before changing draft state. The Gemini callback checks the exact job, request, claim, document and revision. The report worker also checks its unexpired lease when publishing artifacts. Report bytes are verified after immutable storage writes, and the saved snapshot and deterministic artifact keys allow a new process to recover the same files.

## Delivery checkpoints

The updated WhatsApp bridge uses protocol 2. NestJS issues the claim, the bridge validates the recipient and reads the current status, and a separate begin request records a one-use dispatch marker before the bridge sends. An expired unmarked claim is eligible for a bounded retry. A marked claim can only move to `UNKNOWN_DELIVERY` when no durable receipt is available. An old protocol claim is treated conservatively as potentially dispatched. Repeating the same matching receipt is idempotent, and a different claim or receipt cannot overwrite a recorded success. On a lost HTTP completion response the bridge repeats only the same local acknowledgement.

FCM uses the same separation in the existing delivery table. Only a confirmed provider message name permits `SENT`. Explicit throttling can schedule another attempt. Ambiguity after dispatch remains visible. The worker revalidates the notification, registration and reviewer membership before dispatch. The reporter can see sanitized execution status, evidence identifiers and quarantine counts within its signed factory scope. Recovery remains unavailable through the dashboard.

## Journal and schema

| Runner | New migration | Responsibility |
| --- | --- | --- |
| Business | `038_execution_ingest_recovery.sql` | Isolate failed outbox events, preserve failure history and control replay. |
| Business | `039_report_delivery_continuity.sql` | Extend status contracts, protect report notice dispatch and expose a scoped OCR observation routine. |
| OCR | `013_delivery_and_provider_continuity.sql` | Add delivery checkpoints and a lease-bound Gemini attempt writer. |

The collector reuses the existing transaction, source outboxes, ordered sequences and single-writer advisory lock. Valid event insertion, projection and outbox deletion are atomic. Duplicate content can be consumed once. Conflicting content remains available for review. Journal observations hold normalized codes, scoped identifiers and timing; they omit provider responses, prompt text, phone numbers and tokens. Business and OCR migrations preserve historical bytes and checksums. The authority bootstrap and new migration grants give the OCR worker access only to the added claim column and preserve the reporting role's read-only scope.

The existing shared database pools now handle driver error events while connections are checked out. A disconnected backend rejects the in-flight query, rolls back server-side and is discarded. The next operation can use a replacement connection; ambiguous writes still rely on the workflow's durable idempotency key or dispatch marker when retried.

[Ingest migration](apps/api/migrations/038_execution_ingest_recovery.sql) · [Report migration](apps/api/migrations/039_report_delivery_continuity.sql) · [OCR migration](apps/api/migrations/ocr/013_delivery_and_provider_continuity.sql) · [Runtime grants](apps/api/scripts/database-runtime-grants.sql)
