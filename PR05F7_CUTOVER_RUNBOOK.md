# Controlled cutover runbook

The tested sequence uses one claiming cohort at a time. This runbook records the actions for a separately authorized rollout. It was exercised with disposable PostgreSQL and local stubs only.

## Before the maintenance window

1. Pin the exact API, OCR, OpenClaw and dashboard artifacts and verify their build and migration inventory SHA-256. Retain the verified F6 bundle for coordinated rollback.
2. Assign an owner for routing and process inventory, schema authority, and receipt reconciliation. Record a tested recovery point, expected baseline, explicit target approval and scheduled maintenance window.
3. Run the existing migration and authority preflights and the cutover preflight. Resolve conflicts, missing history, mismatched checksums and unavailable queue evidence before proceeding. A known QA-only baseline requires the reviewed OCR procedure below.
4. Pause upstream intake and scheduled producers as the approved topology permits. Record what was accepted and how pending upstream events will be recovered. This release does not establish WhatsApp redelivery behavior before NestJS durable intake.

## Drain and migrate

1. Remove legacy targets from traffic and stop old OpenClaw notice claimers, report exporters, OCR and FCM pollers, and old collector processes as one cohort. Observe graceful stop completion. Changing a startup environment flag alone does not stop an already running timer.
2. Allow in-flight receipts to settle through the existing authenticated result routes. Check counts after waiting for actual process shutdown. An active lease or a running legacy process blocks cutover. Record any expired legacy or marked dispatch for quarantine and later reconciliation.
3. Run the business runner first with the migration authority, then the separate OCR runner. Reapply or verify the existing runtime grant and factory isolation bootstrap for the exact deployed profile. Keep legacy claiming processes stopped between steps. The database transactions are independent; keep a partial business-only success paused until OCR converges.
4. For a proven QA pre-checksum OCR ledger only, obtain explicit review of exact path, canonical source, schema, and prior ledger timestamps. The existing opt-in invocation is `npm run db:migrate:ocr -- --baseline-reviewed` with `OCR_MIGRATION_BASELINE_REVIEWED=true`. Use it after review, then run preflight again. Preserve known QA records and all previously recorded digests.

## Resume one current cohort

1. Re-run the read-only preflight against the intended target and confirm no pending migrations, a matching index, reliable row visibility, and no active legacy claim. Independently verify the process inventory and routing have no legacy workers. Record retained uncertain rows as reconciliation cases.
2. Start the current API and verify the authenticated `GET /internal/v1/whatsapp/notices/protocol` returns version 2. The probe establishes transport protocol support. Existing API health and both migration ledgers establish dependency readiness.
3. Resume one current worker cohort and one protocol-2 adapter canary. Verify the first polls quarantine expired ambiguous deliveries, reclaim eligible work with a new token, and leave prior terminal outcomes intact. If using an API-only pause, coordinate the existing worker and report-export feature switches with process restarts. Disabling report export also disables its notice service.
4. Verify queue counts, read-only scoped execution history, stale completion rejection, no official writes in draft paths, and the approved read workflows. Expand only after those checks have been signed off. Keep rate-limited retries bounded and separate any unresolved receipt incident.

## Read-only preflight invocation

Build NestJS, then run `node apps/api/dist/database/cutover-preflight.js --target fixture --json <new-file>` in a disposable rehearsal with its explicit `SOBATNIRA_PREFLIGHT_DATABASE_URL`. The existing connection allowlist also supports a separately authorized staging target. Use the separately verified audit identity with complete read visibility. A runtime role with factory-filtered rows cannot attest a global drain.

The JSON contains aggregate counts and canonical inventory evidence. Database `PASS` still leaves process inventory and operational approval `NOT_RUN`. Use the environment's deployment inventory rather than database session names alone to establish which binaries are still able to claim.

The preflight exit code reports readiness only. It may be repeated and never authorizes activation.

## One-time activation (PR-05F7B)

1. The deployment owner enrolls the trust policy for the target, environment, cohort and database fingerprint as a row in `sobatnira_control.cutover_trust_enrollments`. The activation runner cannot write this table. A trust file or pin supplied by the runner alone is not trusted.
2. The approval signer issues a version 2 approval. It adds `approvalId` (UUID), `artifact` (the pinned current version) and `trustSha256` to the version 1 fields.
3. A login in `sobatnira_cutover_authority` runs `node apps/api/dist/database/cutover-activate.js consume --target <t> --json <new-file> --activation-id <uuid> --runner <label> --trust <file> --inventory <file> --approval <file>` with `SOBATNIRA_CUTOVER_AUTHORITY_DATABASE_URL`. Exit 0 means the approval was consumed for this activation. Any other use of the same approval, and any second open activation for the cohort, exits 2.
4. Start the cohort, then run `cutover-activate.js confirm` with the same activation ID and runner. If the runner crashes, repeat the same command with the same activation ID and runner; both steps are idempotent. An activation that is not confirmed before its evidence expires (15 minutes from the oldest observation) becomes `ABANDONED` and needs a new approval.
5. Worker start is not yet gated on the activation record. Until the deployment owner adds that enforcement, the record is the authority of record, and migration 014 remains the database guard against legacy claimers.

Apply `apps/api/scripts/database-authority-bootstrap.sql` and `database-runtime-grants.sql` again after migration 040, so the `sobatnira_cutover_authority` group exists and holds only EXECUTE on the two transitions.

## Fixture identity

Fixture preflights and activations accept a connection only with `SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR`, written by `tools/pr05f7b/fixture-cluster.cjs` when it starts the disposable cluster. The server must report the descriptor's random `cluster_name` and port, and its data directory must record the same values. A forwarded port, a foreign descriptor or a missing descriptor exits 2 before inspection. Staging identity still requires an owner-approved server identity, which is not implemented here.

[Migration and protocol matrices](PR05F7_PROTOCOL_COMPATIBILITY.md) · [Rollback](PR05F7_ROLLBACK_PLAN.md) · [Receipt reconciliation](PR05F7_RECEIPT_RECONCILIATION.md)
