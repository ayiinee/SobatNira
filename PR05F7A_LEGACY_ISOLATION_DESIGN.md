# Legacy worker isolation design

## Authority

OCR migration 014 puts claims, dispatch and completion behind narrow database functions and removes direct queue updates from the existing application role. It also removes direct installation deletion. A stale legacy `UNREGISTERED` callback otherwise could delete the installation and cascade-delete the replacement claim. The existing user revocation route uses an actor-scoped function, and current provider cleanup requires the matching live marked claim. The grants script revokes historical broad access and then grants only SELECT and INSERT of the existing enqueue identity columns on the queue. The NestJS runtime authority check rejects elevated access, including column grants and accessible SET ROLE paths. Existing rows, statuses and checksums stay intact.

When signed factory isolation is active, function calls require the transaction-bound `push` service identity. An ordinary factory user or an unsigned runtime connection cannot invoke a transition. The worker remains a trusted service across factories. Before sending, the marker function requires the exact installation, task, user, registration and claim and verifies current revision, factory, active reviewer and unread state. Its update commits before the provider call.

## Transitions

| Existing delivery | Allowed transition |
| --- | --- |
| Ready queued item or expired unmarked protocol-2 claim | The current worker takes one new UUID under `FOR UPDATE SKIP LOCKED`. |
| Expired protocol-1 or marked claim | The claim function quarantines it as `UNKNOWN_DELIVERY` and preserves its original dispatch identity where known. It never becomes a send candidate from expiry. |
| Protocol-1 queued retry with prior attempts | Held as unknown. The old worker could requeue an ambiguous network result without recording a marker or a receipt. |
| Live current unmarked claim | One successful begin commits the marker and increments the provider attempt number. |
| Current marked claim or unknown dispatch | A matching provider acceptance with an exact registration and claim can move it to `SENT`. |
| Established terminal receipt | An exact replay confirms success idempotently. A conflicting receipt, expired unmarked claim or stale token leaves it unchanged. |
| Known pre-dispatch failure or provider rejection | Bounded retry or terminal handling remains with the original live claim. Unknown delivery remains held without positive acceptance evidence. |

The functions retain the connection and trigger architecture from PR-05F6. The original queue and OCR outbox continue publishing to the execution journal. The bounded expiry sweep processes at most 100 matching rows per poll. Remaining expired marked rows are already excluded from new selection and stay visible in preflight.

## Boundary

The previous application binary cannot write the delivery table under the separated runtime role. An owner, superuser, or legacy credential outside the audited role profile can bypass ordinary ACLs. A process that passed its old pre-send SQL before the ACL changed may still call its provider. Independently verified shutdown is therefore required before any deployment and checked again in preflight. Rollback retains the ACL and current functions.

[Migration](apps/api/migrations/ocr/014_review_push_claim_authority.sql) · [Worker](apps/api/src/documents/review-push.ts) · [Cutover gate](PR05F7A_CUTOVER_GATE.md)
