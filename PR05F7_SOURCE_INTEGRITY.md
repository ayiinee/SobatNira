# PR-05F7 source integrity

The release base and cached `origin/main` are `c071e545ba19896acb457229d105975677b24348`. The PR-05F6 worktree held the verified implementation as an uncommitted overlay. Its Git index was unstaged. The PR-05F7 branch `feat/pr05f7-controlled-cutover` was created at the release base, and source was copied from the verified overlay. Older ignored evidence files were copied by digest from their original worktrees when needed. No source was reconstructed.

| Check | Result |
| --- | --- |
| Earlier manifests in their original worktrees | PASS. PR-05F4 47 entries, PR-05F5 49 entries, PR-05F6 60 entries. |
| Overlay copied before edits | PASS. 724 tracked, untracked, or manifest-referenced paths were copied and checked byte for byte. |
| Existing branches and registered worktrees | PASS. The 24 previously registered worktree records remained unchanged. |
| Business and OCR history | PASS. Every inherited SQL file retained its original SHA-256. No migration was added. |
| Flutter | PASS. The PR-05F7 delta contains no Flutter changes. |

PR-05F7 changes the OpenClaw dispatch handshake and the NestJS claim routes. It adds a read-only preflight using the existing migration inventory and an aggregate read-only section in the current research dashboard. It adds protocol, migration, and receipt regression fixtures. Execution journal schemas, historical migration files, draft and posting contracts stay on their existing dependencies.

[Repository verification](.tmp/pr05f7/repository-verification.txt) · [Historical SQL hashes](.tmp/pr05f7/historical-migration-sha256.txt)
