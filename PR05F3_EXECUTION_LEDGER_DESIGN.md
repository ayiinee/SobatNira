# PR-05F3 execution ledger design

NestJS uses two PostgreSQL pools and two separately versioned migration runners. Both pools point to the configured PostgreSQL database. OCR keeps intake, revision and review records in its own migration namespace. The business runner owns the `sobatnira` schema, including report jobs and authority for tenant and factory access. The annotations lab uses its existing local SQLite workspace for research notes.

| Boundary | Addition | Reliability |
| --- | --- | --- |
| OCR migration 011 | Sanitized outbox entries captured from committed intake, jobs, attempts, questions, review and delivery transitions. | Same transaction as source event. OCR migrations can still run independently. |
| Business migration 033 | Business outbox, immutable execution events and indexed latest-state projection. | Report transitions and their journal commit together. Transient observations enqueue through scoped NestJS code. |
| Business migration 034 | Allowlisted `openclaw_help` and `langflow` capability keys. | No existing rows or migration hashes are rewritten. Both the outbox and central event checks retain the earlier capability values. |
| Consumer | Opt-in NestJS adaptive poller. Reads at most 250 rows per queue per poll, in source sequence order, under a transaction-scoped advisory lock. | Insert central event and remove its outbox row in the same transaction. Event UUID deduplicates replay. A failed append leaves both queues intact for retry after restart. |
| Owner read API | Factory-scoped list, aggregates and timeline. Ledger reads run in a repeatable-read read-only transaction and recheck active owner membership. | Keyset pagination. Timeline orders by immutable ingestion sequence. Latest state follows event time with ingestion sequence as the tie-breaker. |
| Research lab | GET-only loopback forwarding to a pinned NestJS tenant and factory. | Owner bearer stays in page memory. No database access or business mutation in the lab. |

The ledger stores typed IDs, timestamps, attempts and controlled classifications. The API derives agent, provider, source system and input/output summaries from the capability catalog. Evidence references contain source system and opaque record ID. Raw images, private keys, phone numbers, prompts, OCR text, receipts, full exports and provider responses remain outside the ledger. The latest-state projection is derived, while domain history remains authoritative.

The journal starts when the additive migrations apply. Existing records provide source links for captured transitions. No historical backfill is included. List cursors use start time and execution ID, and the detail cursor uses event sequence. Pages are consistent per request. New events can change filters or counts between requests. Exact aggregate counts scan the matching scoped projection.

Source outbox writes add a small transactional dependency. If the outbox itself cannot write, the related source transaction can fail. A fault at the central ledger does not require rerunning the source operation. Durable capture starts only after migrations apply, and the collector and API are enabled with `AI_EXECUTION_LEDGER_ENABLED=true`. Outbox retention, backlog monitoring and deployment role review remain rollout decisions.

[Business ledger migration](apps/api/migrations/033_ai_execution_ledger.sql) · [Adapter capability migration](apps/api/migrations/034_ai_execution_adapter_capabilities.sql) · [OCR migration](apps/api/migrations/ocr/011_ai_execution_outbox.sql) · [Collector and API](apps/api/src/observability/execution-ledger.ts)
