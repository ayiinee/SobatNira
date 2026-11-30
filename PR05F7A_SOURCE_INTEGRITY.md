# PR-05F7A source integrity

The release base is `c071e545ba19896acb457229d105975677b24348`. The branch `fix/pr05f7a-legacy-worker-isolation` carries the actual uncommitted PR-05F7 overlay in a separate Git worktree. The transfer verified 770 paths byte for byte. Earlier ignored evidence listed in manifests came from its original worktree.

| Check | Result |
| --- | --- |
| Original PR-05F7 manifest | PASS, 55 entries |
| Original PR-05F6, PR-05F5 and PR-05F4 manifests | PASS, 60, 49 and 47 entries respectively |
| Inherited business and OCR SQL | PASS, all 56 hashes unchanged |
| Previously registered worktrees | PASS, 25 prior records retained |
| Working index and Flutter | PASS, index unstaged and no PR-05F7A Flutter delta |

PR-05F7A adds OCR migration 014 for FCM claim authority. It updates the existing grants, startup check, ReviewPush worker, read-only preflight, and synthetic verification tools. The business migrations, queue table, official write authority and ledger schema retain their existing contracts.

[Repository verification](.tmp/pr05f7a/repository-verification.txt) · [Inherited SQL SHA-256](.tmp/pr05f7a/historical-migration-sha256.txt)
