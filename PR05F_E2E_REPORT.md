# PR-05F capability and agent E2E report

**Date** 27 November 2026, Asia/Jakarta  
**Checkpoint** Release `c071e545ba19896acb457229d105975677b24348` with the local PR-05D2 and PR-05E/E1 overlays.  
**Engineering decision** Continue local validation. Operational activation remains blocked by two business-contract findings, prospective data and external verification.

The [machine-readable matrix](PR05F_CAPABILITY_MATRIX.json) contains 27 scoped entries. 20 are PASS, 2 FAIL, 1 BLOCKED, 2 NOT_RUN and 2 NOT_IMPLEMENTED.

## Executed validation

| Check | Result |
| --- | --- |
| NestJS build and targeted DB/agent suite | 58 passed, zero failures/skips. Covers real NestJS and disposable PostgreSQL, fake auth, the OpenClaw bridge, progressive note/kloter scope, populated owner reads and exports, PR-05E1 catalog preflight, Redis cache doubles and the isolated Langflow POC. |
| Python OCR and research stack | 101 passed on the inherited overlay. Covers mocked FastAPI OCR, Gemini, Paddle native-worker lifecycle, layout, signed evidence logic, dataset, and review. |
| Dashboard and inherited lab routes | 14 passed, including three PR-05F tests. Chrome validated navigation, render and failure filtering at desktop and mobile sizes. |
| Native PaddleOCR | PASS. Local model cache recognized generated digits offline, with the Python socket guard active in parent and worker. |
| Guarded draft E2E | 13 checks passed. One document and submission, two revisions, one OCR job, two attempts, one operator confirmation and one `PENDING_VALIDATION` review task. Fake FCM and report receipt processed. All 27 guarded official tables remained empty. |
| Contract challenge | FAIL for runtime same-row evidence. The fixture supplied valid in-bounds boxes on the same image but with disjoint y ranges. NestJS accepted the envelope and raised no clarification for that output row. |
| Single-grade business contract | FAIL against the requested invariant for official batches. An authorized synthetic actor created a note-linked draft with two grade entries. The existing tests expect this behavior and the existing production contract is broader than the one-scalar OCR row. |
| Live staging, providers, transport and Flutter replay | NOT RUN. These were outside authorized local validation. |
| Prospective holdout | BLOCKED. No approved prospective data or independent field ground truth was available. |

## Business invariants

- **Physical sheet and revisions — PASS.** The production DB scenario used multiple synthetic revision uploads, preserved the parent chain, required explicit matching where ambiguous, rejected stale/nonmatching writes and kept old evidence. Reused pan numbers did not collapse draft batch identifiers.
- **Sticky block to authenticated intake — PASS for candidates.** Signed intake matching checked identities, scope and eligibility. The test rejected cross-scope and unsigned inputs. Ambiguous candidates were retained for human review.
- **Physical row and grade pairing — scoped results.** Layout fixtures grouped rows with one scalar `grade` and one `hasil_kg` per OCR row. The annotation lab rejected wrong-row evidence. The runtime envelope did not reject the two-box cross-row challenge. These are distinct validation surfaces.
- **Evidence — PASS for tested binding and bounds.** Source SHA-256 was compared with original bytes, wrong asset IDs and invalid coordinates were rejected, cache hits retained per-request source identity, and revisions preserved original evidence. The legacy envelope may omit the explicit processing hash. Persisted originals still carry their source SHA. Coordinate provenance alone did not prove the two fields were read from one row.
- **Agent safety — PASS for tested paths.** Adapter-only approval returned 401, owner batch write returned 403, and an unsupported owner approval action returned 400. The draft-only database enforced statement-level guards for official documents, intake/milling, inventories, reservations, batches, snapshots and stock. Separate authorized synthetic reviewer fixtures populated read models for traceability, analytics and reporting.

## Reproduction

Build NestJS in `apps/api`. Use a new loopback-only PostgreSQL 17 cluster with a directory named `sobatnira-pr05f-<32-hex>/pgdata` and a dedicated local bootstrap role named `synthetic_admin`. Put its absolute data directory and port in a private JSON config. The harness verifies the running server's directory before creating fixture databases. Remove inherited service credentials from the test process. Run these commands from the worktree root after build:

```powershell
node tools/pr05f/run-database.cjs .tmp/pr05f/cluster.json
node tools/pr05f/run-draft-safety.cjs .tmp/pr05f/cluster.json
node tools/pr05f/probe-contract.cjs
```

The guarded harness writes structured evidence next to its cluster config. The database runner writes `api-tests.log`. Save the contract probe output as `contract-probe.json` in that evidence directory. Use the locked repository Python runtime for the OCR suite in `apps/ai` with `python -B -m unittest -v`, and save its log as `python-tests.log`. Save the result of `python -B -m unittest -v test_pr05f_capability_view test_pr05d2_web` as `lab-tests.log`. From the root, save `python -B tools/pr05f/profile-gemini.py` to `gemini-profile.json` and run `node tools/pr05f/build-matrix.cjs .tmp/pr05f`. The native smoke record is optional and the matrix reports NOT_RUN if it is absent. Docker deployment and production migration commands are outside this run.

## Priorities

1. **P0** Define an evidence-aware backend gate for GRADE and HASIL that rejects or clarifies cross-row geometry. Keep old drafts, absent evidence and prior revisions explicitly covered.
2. **P0** Confirm whether the one-grade rule applies only to OCR physical rows or to all official batch drafts. The existing API accepted a multi-grade draft. Resolve the domain decision before changing validation.
3. **P1** Verify separately authorized staging with scoped device/provider credentials and immutable release provenance. Promote the guarded synthetic cases into release checks once the overlays are reviewed.
4. **P1** Resolve operator status/notice policy for disabled factories and run a connected Flutter browser replay. The draft harness observed operator status 200 after factory deactivation, while bearer review and owner capabilities denied access.
5. **P2** Collect independently annotated authorized field data and validate crop geometry, retry bounds and cache behavior against the approved holdout.

No production database, live provider, real WhatsApp or deployment was used. Tests finished on the isolated branch. [Repository verification](PR05F_REPOSITORY_VERIFICATION.md) · [Performance](PR05F_PERFORMANCE_REPORT.md) · [Dashboard evidence](PR05F_DASHBOARD_VERIFICATION.md)
