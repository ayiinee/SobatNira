# PR-05F4 business integrity

| Rule | Enforced and verified boundary |
| --- | --- |
| Exactly one selected grade per new batch | The application login cannot insert batch or grade rows directly. The create function inserts one grade atomically. Approval recounts persisted grades and rejects zero or multiple. Correction accepts exactly one selected grade before replacement. |
| Selected grade weight equals physical HASIL | Database numeric equality is checked on create, approve and correction. A failing grade check leaves no batch or event from that attempt. |
| Source document, revision and row must agree | Create and approval verify factory and lot, the milling document and block, the latest approved revision, exactly one selected logical row, and its exact normalized GRADE and HASIL. Cross-row, stale-revision and wrong-document cases failed in PostgreSQL. |
| Physical same-row geometry and image provenance | PR-05F1 NestJS remains responsible for the original image, revision binding and geometric validation. PostgreSQL verifies the persisted approved logical row evidence. Independent geometry enforcement in PostgreSQL is **BLOCKED**. |
| Duplicate official posting | The existing unique active note-row index was preserved. Concurrent identical API requests replayed one draft, different IDs competing for the same source produced one conflict, and the database rejected a duplicate directly. Pan number remains a label. |
| Historical multi-grade data and corrections | The existing grade key remains in place. The migration rewrites no batch or grade rows. Historical multi-grade detail remained readable. A new correction validates its pair and preserves before/after data. A new trigger rejects mutation to finalized correction rows. |

The batch function checks an active database membership corresponding to the existing actor role. Approvals also verify consumed reservations and an open lot. The NestJS transaction still coordinates inventory, rework, financial snapshots and operational authorization. Manual batch creation keeps its existing source-optional contract. A human-authorized correction can legitimately change a selected grade or weight without replacing or reinterpreting the original note; audit records preserve the distinction.

**BLOCKED for operational activation.** The shared application login cannot present independent proof of the verified end user when it calls SQL. It retains supporting business writes required by existing application flows. A compromised application login can invoke an allowed fixed function using an active actor ID and has authorized SQL paths for supporting tables. The role profile does not turn PostgreSQL into the end-user authorization service. No broad uniqueness constraint was introduced.

[Batch database functions](apps/api/migrations/035_production_batch_authority.sql) · [Source row index](apps/api/migrations/028_batch_note_sources.sql) · [PR-05F1 validation](PR05F1_EVIDENCE_VALIDATION.md) · [Strict-role tests](tools/pr05f4/run-security.cjs)
