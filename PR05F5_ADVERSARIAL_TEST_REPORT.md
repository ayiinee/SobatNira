# PR-05F5 adversarial verification

The test harness connected actual application, OCR, reporting and catalog-reader logins to PostgreSQL 17.12 on literal loopback. The synthetic cluster location was verified before any fixture operation. The HTTP provider stub served distinct users; PostgreSQL transactions independently enforced the signed database identity.

| Requested case | Result | Evidence |
| --- | --- | --- |
| 1. Factory A own reads | PASS | HTTP and signed SQL returned the assigned factory and its own documents and assets. |
| 2. Factory A cannot read Factory B | PASS | HTTP returned 403 for another factory. RLS filtered foreign records in signed application and reporting connections. |
| 3. Factory A cannot modify Factory B | PASS | HTTP returned 403 for a foreign update. SQL matched zero foreign rows and the original state persisted. |
| 4. Forged actor | PASS | A valid signed transaction could not supply a different actor to the batch function. Altering the transported actor also failed MAC verification. |
| 5. Forged factory | PASS | A valid signed transaction could not provide a different factory to the batch function. A proof for an unassigned factory read zero rows. |
| 6. Unauthorized reporting | PASS | Raw reporting read zero protected factory or ledger rows. It could not assume the worker service mode. |
| 7. Assigned multi-factory owner | PASS | The owner gained only two explicitly assigned factories and lost access after membership revocation. |
| 8. Assigned central administrator | PASS | Two administrator assignments allowed access to those factories. The unassigned third factory returned 403. |
| 9. Cross-factory download | PASS | A request for the other factory's PDF returned 404, while authorized PDF and XLSX downloads passed. |
| 10. Cross-factory OCR and review media | PASS | A foreign review task or asset returned 404. OCR claim used with another factory's object, with an invalid claim, after expiry or without a claim returned 404. |
| 11. Raw SQL bypass | PASS | Attempts to forge settings, replay a valid proof in another transaction, reuse it on another login, or disable RLS failed. |
| 12. Batch and correction | PASS | Authorized creation, reservations, approval and correction passed. Wrong evidence, duplicates and invalid rows could not change data. |
| 13. Historical grades | PASS | A legacy approved multi-grade fixture remained readable and prior correction history remained intact. |
| 14. Concurrent request scope | PASS | All 24 interleaved owner requests returned their requested authorized factory. |
| 15. Unauthorized definer invocation | PASS | Restricted roles could not invoke private helpers. Raw application calls to the collector and forged actor calls to the batch path failed. |

[Adversarial assertions](tools/pr05f5/assertions.cjs) · [Strict results](.tmp/pr05f5/final/security-results.json) · [Acceptance results](.tmp/pr05f5/final/native-e2e-result.json)
