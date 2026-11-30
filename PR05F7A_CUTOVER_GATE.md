# Fail-closed cutover gate

## Acceptance rule

The read-only preflight exits 0 only when the database check, FCM role isolation, independent process inventory and independently signed approval all pass. Missing or unverifiable evidence fails closed with exit 2. A failed database inspection exits 3. The output reports its database status separately from rollout status.

The database snapshot reports pending migrations, queue state, active legacy claims, expired ambiguous FCM deliveries, and receipts awaiting reconciliation. Protocol-1 retries with prior attempts are included in the reconciliation count because their outcome may be ambiguous. The snapshot also reports aggregate active application sessions. Sessions support diagnosis and cannot attest shutdown. Role checks verify the installed functions, active factory isolation, configured application login roster and lack of direct queue update or installation deletion authority, including effective column grants. Keep the audit identity able to read all relevant queues and execute the existing boolean factory-isolation check.

## Controlled sequence

1. Independently stop every legacy FCM poller and prevent old replicas from restarting. Drain the provider activity and collect shutdown evidence. Agree on the exact new artifact and database target in the trust policy. Retain original receipt evidence for ambiguous sends.
2. Run the existing migration preflight, apply the additive OCR migration using migration authority, and verify the current runtime grants. Keep the claiming cohort paused during this interval. The migration changes database authority but cannot recall a provider request already authorized by an old process.
3. Collect a fresh process inventory from the deployment control plane and a separately signed approval for its exact digest. Run `node apps/api/dist/database/cutover-preflight.js --target fixture --json <new-file> --trust <trusted-policy> --inventory <signed-inventory> --approval <signed-approval>` for a disposable rehearsal. Keep the carried forward staging option for a later separately authorized deployment only.
4. Resume one current cohort only after the gate passes. Observe first polls and verify expired ambiguous rows are held. Reconcile matching evidence through the existing trusted worker path. There is no remote lookup or post-restart operator FCM settlement endpoint.
5. On interruption, leave the ledger and ACL intact, stop the claiming cohort and collect fresh evidence before retrying. Do not restore legacy direct table grants to bring up a previous binary. A rollback that cannot retain the FCM authority boundary stays blocked with FCM delivery paused.

No real environment supplied inventory, approval or runtime roster in this task. Staging and production remain `NOT_RUN`.

[Inventory contract](PR05F7A_PROCESS_INVENTORY.md) · [Prior rollback boundaries](PR05F7_ROLLBACK_PLAN.md) · [Cutover CLI](apps/api/src/database/cutover-preflight.ts)
