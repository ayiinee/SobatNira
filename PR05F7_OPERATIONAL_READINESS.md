# Operational readiness

## Database deployment preflight

The cutover CLI combines the existing migration inventory with aggregate queue counts. It runs under a read-only repeatable-read transaction, checks the intended database identity, and refuses a role whose RLS view could hide work. It reports active and expired leases, protocol-1 claims, expired dispatch markers, missing deadlines, and uncertain delivery across OCR, report generation and the three notification queues.

| Fixture | Database result | Meaning |
| --- | --- | --- |
| Active pre-cutover claims | BLOCKED | The WhatsApp OCR notice and report notice each had a live protocol-1 lease. |
| Old process drain with expired claims retained | PASS | Both old leases were expired and visible. The current workers quarantined them on their next poll. |
| Unconfirmed external delivery retained | PASS | Two uncertain deliveries were visible. The database could proceed with the current cohort under a separate process and approval gate. |
| Matched late receipts accepted | PASS | Both matching WhatsApp receipts settled idempotently and the FCM worker recorded one matching acceptance. |
| Filtered runtime role | FAIL for inspection | The global queue inspection rejected a role with RLS-filtered visibility. |

The core API negotiates only new protocol-2 sends. Global process inventory, cohort shutdown, routing, receipt evidence and formal authorization are separate gates. The CLI always reports process inventory and operational approval as `NOT_RUN`. A stage or production preflight was not run. The procedure used synthetic identities and private local media throughout.

## Research dashboard

The existing local research dashboard loads a supplied synthetic preflight snapshot and shows its timestamp, migration status, queue counts and uncertainty. It accepts only fixture evidence and projects a fixed list of aggregate fields. No database address, receipt, recipient, raw provider result or deployment credential is rendered. Readiness has no write endpoints or controls. The existing owner execution ledger remains separately bearer-authenticated and factory-scoped.

Chrome passed ten Playwright assertions after the new asset was added to the existing lab allowlist. The browser verified five queue families, the held WhatsApp and report notices, migration and index evidence, GET-only reads, and no rollout controls. It also verified that the owner could read 39 persisted fixture executions and filter uncertainty. The non-owner remained denied.

## AI capability regression

| Capability / suite | Status | Evidence |
| --- | --- | --- |
| OpenClaw and local Baileys contract | PASS | Current and verified F6 protocol-2 bridge, legacy claim rejection, matching receipt replay. |
| Document Processor and FastAPI/PaddleOCR | PASS | Worker restarts, fenced OCR retry, and native offline CPU journey through FastAPI. |
| Gemini, OpenRouter and Langflow | PASS | Synthetic lost response, bounded fallback and local execution journal regressions. |
| Clarification, human review, FCM | PASS | Native review flow, receipt uncertainty, late acknowledgement and no duplicate dispatch. |
| Owner Assistant, Traceability, Analytics, Production Data | PASS | Current scoped read contracts and access denial. |
| Reporting | PASS | Private local PDF/XLSX verification after restart and idempotent report notice. |
| Ledger and factory isolation | PASS | Append-only state and recovery over two factories; a filtered role could not certify a global drain. |
| NestJS | PASS | 145 tests passed and three database-dependent tests skipped in the no-database run. |
| Disposable PostgreSQL | PASS | 91 tests passed with zero skips; all three database-dependent tests ran. The separate authority harness passed 13 scenario groups. |
| Locked Python and annotation lab | PASS | 117 tests passed. |
| Flutter | NOT_RUN | No PR-05F7 Flutter changes. |
| Staging, production and live providers | NOT_RUN | Local verification only. |

Draft-only tests left all 27 protected official tables unchanged. The native regression uses an explicit synthetic human-approved intake before its draft journey and asserts that journey adds no official rows to that baseline.

[Blocked snapshot](.tmp/pr05f7/lease-final/preflight-blocked.json) · [Drained snapshot](.tmp/pr05f7/lease-final/preflight-drained.json) · [Uncertain snapshot](.tmp/pr05f7/lease-final/preflight-uncertain.json) · [Settled snapshot](.tmp/pr05f7/lease-final/preflight-settled.json) · [NestJS](.tmp/pr05f7/nest.log) · [PostgreSQL](.tmp/pr05f7/postgres/api-tests.log) · [Python](.tmp/pr05f7/python.log) · [Browser](.tmp/pr05f7/native/browser-verification.txt)
