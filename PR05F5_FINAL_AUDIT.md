# PR-05F5 final audit

**Local factory isolation passed. Operational activation remains blocked pending authorized staging verification.** The PR-05F4 raw reporting finding was reproduced as a regression and closed under the new isolated profile. The reporting login now sees zero protected factory records without a valid signed transaction.

## Verified boundaries

| Layer | Verified result |
| --- | --- |
| Application authorization | Existing Supabase bearer verification and active factory membership authorize requests. Foreign factory routes returned 403. Foreign document, media and private report references returned 404. Multi-factory owners and central administrators retained only explicit active assignments. |
| Database-enforced isolation | PostgreSQL verified signed subject, factory, login, backend PID and transaction ID. RLS filtered reads and writes under actual restricted service logins. Raw SQL, tampered assertions, replay, forged function arguments and unauthorized definer calls failed. |
| Staging | **NOT_RUN.** The metadata preflight passed on PostgreSQL 17.12 with a separate disposable reader. It detected an unexpected direct grant to a reporting login. No actual staging credentials or target were used. |

## Decisions

| Status | Result |
| --- | --- |
| PASS | All 15 requested adversarial cases, represented by 13 strict security scenarios and the cross-factory export check in the native journey. All 24 overlapping owner requests kept their scope. |
| PASS | 21 synthetic native E2E checkpoints, 18 verified ledger capability keys and 14 Chrome checks. Existing official batch, correction and historical data regressions passed. |
| PASS | 82 targeted PostgreSQL tests, 114 offline FastAPI/OCR tests, and 139 NestJS passes with three database-gated skips. |
| BLOCKED | Activation on an existing database remains gated on staging role and ownership review, signer provisioning and authorized verification. |
| NOT_RUN | Staging, production, live integrations, full Langflow runtime, and Flutter. |
| NOT_IMPLEMENTED | An implicit global reporting identity or automated hosted ownership or ACL adoption. |

There were zero final FAIL results. Early fixture runs exposed a transaction-order error for read-only review and an incomplete synthetic auth setup. Both were corrected and rerun.

The implementation uses an opt-in isolation profile. The app signer remains trusted infrastructure. Signed internal workflow identities can process assigned jobs across factories, and human approval remains separate. Physical row geometry is validated by NestJS while PostgreSQL verifies the approved logical row and batch rules.

## Repository and cleanup

The isolated worktree is on `fix/pr05f5-factory-isolation` at `c071e545ba19896acb457229d105975677b24348`, with the verified PR-05F4 overlay. All 22 prior registered worktrees and all 47 original PR-05F4 digests were preserved. The 52 prior migration files remain unchanged. Business migration `037_signed_factory_scope.sql` is additive. All fixture databases were dropped and the test cluster stopped.

No deployment, commit, push, merge, cherry-pick, production connection or credential inspection occurred.

[Identity audit](PR05F5_IDENTITY_AUTHORITY_AUDIT.md) · [Isolation design](PR05F5_FACTORY_ISOLATION_DESIGN.md) · [Database security](PR05F5_DATABASE_SECURITY.md) · [Reporting](PR05F5_REPORTING_SECURITY.md) · [Preflight](PR05F5_DEPLOYMENT_PREFLIGHT.md) · [Adversarial tests](PR05F5_ADVERSARIAL_TEST_REPORT.md) · [Agent regression](PR05F5_AGENT_REGRESSION.md) · [Capability matrix](PR05F5_CAPABILITY_MATRIX.json) · [SHA-256 manifest](PR05F5_SHA256SUMS.txt)

[NestJS](.tmp/pr05f5/final/nestjs.log) · [PostgreSQL](.tmp/pr05f5/final/api-tests.log) · [FastAPI](.tmp/pr05f5/final/python.log) · [Repository verification](.tmp/pr05f5/final/repository-verification.txt) · [Cleanup](.tmp/pr05f5/final/cleanup.txt)
