# PR-05F4 final audit

The database role profile and protected production write paths passed local verification on PostgreSQL 17.12. **Operational activation remains blocked**. Deployment ownership and grants are unverified, and the shared service identities do not provide independent end-user identity or database-level factory isolation.

## Checkpoint and implementation

- Base `c071e545ba19896acb457229d105975677b24348` on `fix/pr05f4-database-authority`. The isolated worktree carries the verified PR-05F3 overlay. All 21 previously registered worktrees were retained.
- All 39 PR-05F3 manifest entries verified in the original worktree. The 46 release migration checksums and three prior ledger migration files matched. The additive migrations are business `035` and `036` and OCR `012`.
- Startup checks verify the authority of the selected application, OCR and reporting logins. SQL grants, column permissions and RLS contain those roles. The ledger collector and batch mutation functions have fixed scope and restricted execution grants.
- The role-separated profile is opt-in. Existing database ownership is deliberately preserved. Hosted ownership and ACL adoption require separate verification. The disposable lab and cluster were shut down after testing.

## Verification decision

| Status | Result |
| --- | --- |
| PASS | Seven strict-role security scenarios, 21 E2E checkpoints, 14 Chrome checks, 82 targeted PostgreSQL tests and 114 offline FastAPI/OCR tests. The NestJS suite had 139 passes and three database-gated skips. |
| PASS | Restricted logins denied DDL and protected DML. Authorized batch approval and correction, legacy reads, the one-grade/HASIL pair, approved logical row and revision checks, and concurrent duplicate protection passed. |
| BLOCKED | Independently enforcing image geometry in SQL. The checked database boundary uses an approved logical row. NestJS remains the source of physical-row and image-provenance validation. |
| BLOCKED | Raw service identity isolation and deployed grants. The read-only role saw both synthetic factories through direct SQL. The application role can still supply an actor to authorized SQL functions and use the supporting data writes it needs. |
| NOT_IMPLEMENTED | Automatic transfer of existing ownership or hosted ACLs. |
| NOT_RUN | Staging and production verification, real WhatsApp, live providers and R2, full Langflow runtime, and Flutter. No Flutter source changed. |

The final runs had zero `FAIL` results. An earlier OCR migration assumed the public schema. The final implementation preserves the original schema selection and passed independent OCR fixture runs.

The local audit inspected only fixture role metadata and configuration references. No commit, merge, cherry-pick, push, deployment, production access or production credential inspection occurred.

[Authority audit](PR05F4_DATABASE_AUTHORITY_AUDIT.md) · [Runtime privileges](PR05F4_RUNTIME_PRIVILEGES.md) · [Business integrity](PR05F4_BUSINESS_INTEGRITY.md) · [Security tests](PR05F4_SECURITY_TEST_REPORT.md) · [Agent regression](PR05F4_AGENT_REGRESSION.md) · [Capability matrix](PR05F4_CAPABILITY_MATRIX.json) · [SHA-256 manifest](PR05F4_SHA256SUMS.txt)

[NestJS](.tmp/pr05f4/final/nestjs.log) · [PostgreSQL](.tmp/pr05f4/final/api-tests.log) · [FastAPI](.tmp/pr05f4/final/python.log) · [Repository verification](.tmp/pr05f4/final/repository-verification.txt) · [Disposable cleanup](.tmp/pr05f4/final/cleanup.txt)
