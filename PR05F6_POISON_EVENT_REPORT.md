# Poison-event handling

The collector attempts its normal batch first. When one row raises a row-level error, the savepoint discards the failed batch and the collector processes its rows individually. It retains the source event when projection fails and stores its identifiers, SQLSTATE, retry schedule and state transitions separately. Systemic errors still abort the transaction. Journal events remain append-only.

The disposable PostgreSQL fault run verified:

- One malformed event was quarantined immediately with SQLSTATE `23514`. Valid work for both factories in the same drain still committed.
- A single-event `P0001` failed three times, left each failure in history and reached `DEAD_LETTER`. The worker skipped it before the scheduled retry and after exhaustion.
- The app role could not execute the replay function. After the fixture removed the fault, the deployment authority released the event and a new Node process recovered it once. History recorded `REPLAY` and `RECOVERED`.
- Reingesting the same event left one ledger row. An altered payload with the same ID was quarantined, and the pre-existing execution state remained unchanged.
- Both owners saw only their own ingestion counters during concurrent drains. Dashboard telemetry exposes counts; full fault evidence stays with the existing database deployment boundary.
- The fixture terminated the checked-out collector backend while its transaction was projecting a test event. The transaction left the event in the outbox and appended no partial journal row. The live worker acquired a replacement connection and committed that event once.

Before replay, use the issue's source and event ID to locate the retained outbox row under the deployment authority and correct the cause. Call `sobatnira.replay_ai_dead_letter(source, event_id)` only for the reviewed event. A successful release makes it eligible for the existing collector. The function changes recovery metadata. It does not run OCR, send messages or invoke a provider. Verify the event's projection and `RECOVERED` history before closing the issue. Persistent data conflicts need a producer fix or explicit reconciliation of the source and existing projection.

[Recovery migration](apps/api/migrations/038_execution_ingest_recovery.sql) · [Fault fixture](tools/pr05f6/verify-recovery.cjs)
