# PR-05F repository and worktree verification

**Branch** `feat/pr05f-ai-capability-e2e`  
**Git base** `c071e545ba19896acb457229d105975677b24348`  
**Integration input** The PR-05D2 local source overlay, with non-overlapping PR-05E/E1 source dependencies. GitHub `refs/heads/main` matched the cached `origin/main` at the same SHA.

All existing registered worktrees were inspected with read-only Git status before creating this branch. That inspection found the QA branch at `ff87f0e`, several older baselines, the dirty OCR integration and research branches, the release acceptance checkout, and uncommitted PR-05E/E1 changes. The main QA branch's two prior untracked files were preserved. Source worktrees stayed in place and no Git histories were integrated.

| Previous work | Verification and disposition |
| --- | --- |
| PR-04 and PR-04A | Read the source audits and confirmed uncommitted integration code at `D:/Dev/SobatNira-ocr-backend-integration`. The descendant PR-05D2 overlay carries the layout-first, original-source, scoped candidate and progressive-row behavior; those regressions ran here. |
| PR-05BC | Read the repository and dataset reports and verified 52 SHA-256 entries in its source worktree. Descendant dataset/preprocessing Python code and tests ran here. |
| PR-05C1 | Read the source final decision and structural/evidence limits. Evaluator, synthetic fixture and performance helper modules were in the descendant overlay. Tests ran with no field-accuracy claim. |
| PR-05D and field controls | Read the final audit and verified the descendant dataset, intake, annotation and preprocessing code. Field data authorization and ACL staging were outside this validation. |
| PR-05D2 | Verified 13 SHA-256 entries in its original worktree. Used this descendant as the runtime integration input because it contains the cumulative OCR and isolated dashboard code. |
| PR-05E/E1 | Reviewed the standalone local reports and preserved both worktrees. Copied only 11 API source/test paths from E1, including the E compatibility prerequisite. The source sets did not overlap with the D2 overlay. |

45 PR-05D2 code, UI or test paths were copied byte-for-byte at initialization. After implementation, only `apps/ai/pr05d2_web.py` and `apps/ai/pr05d2_ui/index.html` differed from that source manifest. All 11 PR-05E/E1 paths remained byte-identical to their source. No research data, credentials, private photos, configuration overlays, or production integration changes were copied. New paths add PR-05F evidence, test runners and the isolated lab view.

The local branch is based on the release commit with the verified overlay present as worktree changes. Reproducing from the bare release commit alone would omit those inputs. The manifest includes applied source paths and PR-05F deliverables. The saved Git inventory includes branch names, HEADs and paths. No files were staged, committed, merged, cherry-picked, pushed or deployed.

[PR-05D2 source manifest](.tmp/pr05f/pr05d2-overlay.txt) · [PR-05E/E1 source manifest](.tmp/pr05f/pr05e1-overlay.txt) · [Worktree inventory](.tmp/pr05f/worktrees-final.txt) · [Final SHA-256 manifest](PR05F_SHA256SUMS.txt)
