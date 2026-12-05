# Worker and adapter compatibility

| Combination or state | Status | Verified behavior or release gate |
| --- | --- | --- |
| F7 bridge → F7 API | PASS | Protected GET advertises version 2. Claim requires the version-2 header and returns an explicit version-2 lease. A one-use begin marker authorizes dispatch. |
| Verified F6 bridge → F7 API | PASS | The existing F6 bridge sends the version-2 header and validates begin. A verified source import sent one report notice in the fixture. |
| F7 bridge → API without the version probe | BLOCKED | The bridge makes no claim or send. This includes the standalone F6 API even though F6 can issue version-2 claims to its paired adapter. |
| F7 probe followed by a version-1 claim response | BLOCKED | The bridge checks the claim response separately and suppresses transport. Runbooks keep only one API cohort behind the routing target. |
| Original protocol-1 adapter → F7 claim routes | BLOCKED | Requests without a version-2 header return HTTP 426. Active leases issued before cutover still have their original completion route. |
| Active protocol-1 lease | PASS for drain | Competing version-2 claimers left the row alone. An original matching receipt completed each WhatsApp queue. Active leases made preflight report `BLOCKED`. |
| Expired protocol-1 lease | PASS for safe recovery | It moved to `UNKNOWN_DELIVERY` under the new worker, remained out of the send queue, and accepted a matching late receipt. |
| Expired protocol-2 lease with no dispatch marker | PASS | The current queue reclaims it once. Stale holders cannot begin or complete against the new lease. |
| Expired protocol-2 lease with dispatch marker | PASS for safe recovery | Current consumers retain uncertainty. Two concurrent FCM pollers made zero new sends. The original waiting worker captured one late accepted response. |
| Parallel legacy and current direct PostgreSQL workers | BLOCKED | Legacy selection predicates can select a potentially dispatched row. An actual disposable row matched the old FCM predicate. Stop and attest the entire old cohort before starting its replacement. |
| Process-control or routing configuration on a deployment target | NOT_RUN | A database snapshot and local tests do not establish which process images can claim in an external environment. |

The current OCR and report workers also fence late completions using the original claim and its expiry. Restart tests exercised accepted OCR work and verified the original PDF and XLSX digests. All 27 guarded tables stayed unchanged in draft-only tests. Separate authority tests confirmed duplicate official submissions are rejected and an authorized business transaction remains atomic. Keep NestJS and PostgreSQL as the business authority throughout rollout.

[Protocol tests](apps/api/test/cutover-protocol.test.cjs) · [Cutover experiment](.tmp/pr05f7/lease-final/draft-safety-result.json) · [Recovery experiment](.tmp/pr05f7/continuity/draft-safety-result.json)
