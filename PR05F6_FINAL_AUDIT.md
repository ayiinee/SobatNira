# PR-05F6 final audit

**PASS for local synthetic engineering acceptance. Operational activation remains unverified.**

| Acceptance gate | Status | Evidence |
| --- | --- | --- |
| P0 durable execution and worker recovery | PASS | Photo intake committed before acknowledgement. Duplicate ingress produced one job. Expired claims recovered, and stale claims could not complete active work. A live worker recovered after a database connection terminated in mid-transaction. |
| P0 poison-event isolation | PASS | Invalid events were quarantined and transient failures exhausted at three attempts. Other events committed. Controlled replay recovered a remediated item once. |
| P1 provider reliability | PASS | Local stubs covered bounded retries, fallback, classified failure and receipt uncertainty. A lost report completion response resulted in one adapter send. Gemini's attempt survived loss of the outer response. |
| P1 execution-journal integrity | PASS | A conflicting event ID preserved the original outcome. Late start events did not reopen completed attempts. Signed factory scope and read-only dashboard behavior were verified. |
| Automatic remote receipt lookup | NOT_IMPLEMENTED | Current adapters have no verified receipt lookup. Pending evidence stays visible as `UNKNOWN_DELIVERY`. |
| WhatsApp upstream replay, live provider acknowledgement semantics and deployment configuration | NOT_RUN | Synthetic fixtures verified the NestJS durable intake boundary and the persisted delivery queues. Upstream replay before that boundary requires a separately authorized environment. |

The starting branch was created from `c071e545ba19896acb457229d105975677b24348` and the verified PR-05F5 overlay was copied into it. All 24 registered worktree records stayed the same after creation of the PR-05F6 worktree. The original PR-05F4 and PR-05F5 manifests verified 47 and 49 entries respectively, and all 53 inherited SQL migration files retained their original bytes. No new changes appeared under Flutter compared with PR-05F5. The index is unstaged on `feat/pr05f6-agent-reliability`.

The tests used disposable PostgreSQL 17.12, two isolated factory scopes, synthetic identities and loopback providers. All 27 protected tables stayed unchanged in the draft-only acceptance. The separate native journey preserved its explicit synthetic human-approved intake baseline. Local verification stopped after recording results, checking artifacts and stopping the dedicated services.

The verified rollout behavior requires the business and OCR migration ledgers and the updated worker and adapter together. Existing in-flight protocol-1 leases can become uncertain after expiry, which preserves evidence without triggering a resend. Operators can reconcile a valid matching late receipt through the existing service boundary. A separate operational gate would need to establish authorized provider receipt evidence and coordinate mixed-version cutover.

[Architecture audit](PR05F6_RELIABILITY_AUDIT.md) · [Recovery design](PR05F6_EXECUTION_RECOVERY_DESIGN.md) · [Retry policy](PR05F6_RETRY_POLICY.md) · [Provider reliability](PR05F6_PROVIDER_RELIABILITY.md) · [Poison-event evidence](PR05F6_POISON_EVENT_REPORT.md) · [Agent regressions](PR05F6_AGENT_REGRESSION.md) · [Performance](PR05F6_PERFORMANCE_REPORT.md) · [Machine-readable results](PR05F6_CAPABILITY_MATRIX.json) · [Repository verification](.tmp/pr05f6/repository-verification.txt) · [Cleanup](.tmp/pr05f6/cleanup.txt) · [SHA-256 manifest](PR05F6_SHA256SUMS.txt)
