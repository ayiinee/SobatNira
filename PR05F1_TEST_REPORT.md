# PR-05F1 local verification

Date of verification 27 November 2026, Asia/Jakarta. Tests used the verified PR-05F overlay on `c071e545ba19896acb457229d105975677b24348` and a dedicated, disposable PostgreSQL 17.12 instance.

Both P0 items **PASS** in local synthetic verification. The same-row gate requires visible physical proof or explicit human verification. Production batch writes enforce one selected grade with the same HASIL as the batch, inside the existing transaction.

## Business contract matrix

| Case | Result | Observable assertion |
| --- | --- | --- |
| A. Same-row GRADE and HASIL | PASS | The worker retained source asset, capture revision and SHA-256 when all evidence was inside the assigned pair of cells. |
| B. Correct values from different rows | PASS | NestJS stored the attempted evidence, returned clarification, and refused operator confirmation until both fields were explicitly checked. |
| C. Same image with different row coordinates | PASS | Adjacent rows, straddling boxes, repeated polygons and cells with different row-rule geometry could not clear the gate. |
| D. Perspective and rotation | PASS | The synthetic raster tests projected observed row rules back to the source. The backend tests also checked a projective transform and a 90° coordinate rotation. |
| E. Partial crop and missing rule | PASS | The extractor withheld proof for a missing ruled edge or out-of-frame mapped corners. The backend required clarification when proof was absent. |
| F. Multiple grade candidates | PASS | OCR retained AP and BP as unselected alternatives. Explicit correction selected one and preserved the alternatives and original evidence. |
| G. Multiple official grades | PASS | Create and correction rejected multiple grades. Create also rejected empty grades, unequal kg, and source-row value mismatches. |
| H. Missing evidence and legacy drafts | PASS | Pending records stayed readable. Legacy output lacking proof exposed field issues and could not be validated without explicit correction. |
| I. Concurrent delivery and rollback | PASS | Simultaneous duplicate submissions shared a revision. A forced grade insert failure rolled back the parent batch and event; retry succeeded. The snapshot rollback regression remained intact. |
| J. Reused pan numbers | PASS | Separate rows retained separate draft and official identities. Photo retakes and stale replays preserved the expected row IDs. |
| K. Incorrect revision or stale evidence | PASS | Wrong revision and foreign asset tests failed closed. A previously approved batch source revision could not be substituted for the latest. |
| L. Human clarification and correction | PASS | Cross-row OCR required both operator answers. The reviewer regression also required both edits before an existing pending note reached authorized validation. |

## Suite results

| Suite | Result |
| --- | --- |
| NestJS `npm test` without a database | 125 passed and 3 fixture-dependent cases skipped. The PostgreSQL intake/review test with the first two skipped cases ran through the database suite. |
| Targeted PostgreSQL and backend contract suite | 51 passed, zero skipped. Includes source and correction contracts, rollback, 101 cumulative report grades, business preflight and OCR ledger replay and drift. |
| FastAPI/OCR and dashboard `uv run --locked --no-sync python -B -m unittest -v` | 107 passed, including PR-05D2 annotation and PR-05F dashboard API tests. A loopback-only socket guard allowed the Windows async self-pipe during the successful run. |
| PR-05F draft safety | 13 passed. All 27 guarded official tables remained empty under agent traffic. |
| Focused PostgreSQL review follow-up | 22 passed after adding field-level diagnostics for legacy pending review. These overlap the targeted suite. |
| Flutter | 3 passed. The connected widget test saved a draft and a correction through the local NestJS API and read back one grade with the exact kg value from PostgreSQL. Weight and reservation regressions passed. Targeted `flutter analyze` reported zero issues. |
| Staging, real photos, live AI providers, WhatsApp and production | NOT_RUN. These checks were outside the local synthetic run. |

The canonical checksums of all 36 business and 10 OCR migrations matched the release files. The original PR-05F manifest still verifies all 88 entries. No migration file changed. The standalone staged-upload fixture was skipped in the no-database run. Concurrent intake and idempotency were exercised in the targeted PostgreSQL run.

[NestJS log](.tmp/pr05f1/nestjs-test.log) · [PostgreSQL log](.tmp/pr05f1/api-tests.log) · [Focused review log](.tmp/pr05f1/final-review/api-tests.log) · [Python log](.tmp/pr05f1/python-final.log) · [Draft-safety results](.tmp/pr05f1/draft-safety-result.json) · [Flutter test log](.tmp/pr05f1/flutter-final.log) · [Flutter analysis](.tmp/pr05f1/flutter-analyze-final.log) · [Disposable database teardown](.tmp/pr05f1/cleanup.txt)
