# PR-05F1 business contract audit

Verified locally on 27 November 2026 in the `fix/pr05f1-business-contract-hardening` worktree. The Git base is `c071e545ba19896acb457229d105975677b24348`. The runtime baseline also includes the 72 verified PR-05F artifact and source paths, including the preceding OCR, lab and migration overlays. The private decision register was unavailable in this checkout. The PR-05F1 brief confirms one grade per production batch.

| Surface | Before PR-05F1 | Local change |
| --- | --- | --- |
| FastAPI/PaddleOCR | Layout-first already used a local table transform and emitted original-frame boxes; the response carried no physical row boundaries for the backend. | Emit optional GRADE and HASIL cell quadrilaterals bounded by two observed rules. Retain competing grade reads as unselected alternatives. |
| NestJS extraction and revisions | Accepted same-asset evidence independently, and progressive merging could carry a field from an older capture. | Require current-capture geometry and both fields for automatic row clearance. Keep inherited values and evidence visible for clarification. |
| Operator and reviewer | The existing confirmation and validation flows could pass independently read output fields. | Require explicit review of both output fields when geometry cannot prove the pair. Keep review, correction and factory authorization in their existing paths. |
| Official production write | Accepted distinct grade codes in one batch. A mismatched grade total could reach draft persistence. | Require one selected grade with the same kg value as the batch, atomically, through creation, approval and correction. Note-linked writes also check the source row and revision. |
| Flutter official forms | New drafts could add grades; official corrections edited weight and grade separately. | New drafts use one weighing and one grade. An official correction submits the revised pair together. |
| PostgreSQL and reports | Migration 017 keys official results by `(batch_id, code)`. Historical storage and reports support multiple grade results. The older B1 table already has a unique `batch_id`. | Keep both SQL migration sequences and the historical read model intact. NestJS enforces the new business write contract transactionally. |

The existing source row identity includes document, block and stable row reference; photo revisions retain a separate revision identity. The cooking pan number remains a display and matching clue. It can recur across separate batch IDs. Document review can still book ready milling data while an output row is entirely unfilled. Posting a production batch remains an explicit authorized business action.

### Repository verification

- The PR-05F source worktree and prior overlays stayed registered on their existing branches and commits. PR-05F inputs were copied by manifest into a new branch and verified against the source.
- The business and OCR migration paths have no Git diff against the release tree. Canonically normalized SHA-256 values were compared independently. The earlier migration runner and preflight code remains the verified PR-05E/E1 overlay.
- Tests used a dedicated PostgreSQL 17.12 process bound to loopback, synthetic accounts, fake WhatsApp and provider fixtures, and private media. Production credentials, hosts and operational AI were outside this work.
- Work is local and uncommitted. No merge, cherry-pick, push or deployment occurred.

[Repository and worktree inventory](.tmp/pr05f1/worktrees-final.txt) · [Migration SHA-256 verification](.tmp/pr05f1/migration-checksums.txt) · [PR-05F1 manifest](PR05F1_SHA256SUMS.txt)
