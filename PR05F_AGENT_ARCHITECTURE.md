# PR-05F agent architecture

NestJS remains the business authority. The assistant can create draft intake, confirmation, or report work through scoped service APIs. Human approval, batch writes, stock/kloter operations, milling and official calculations remain on separate business controls.

```mermaid
flowchart LR
  E[Fake WhatsApp event] --> B[Existing OpenClaw bridge]
  B --> A[NestJS adapter and business guards]
  B --> O[OpenRouter intent enum]
  A --> P[(PostgreSQL revision job and audit)]
  A --> F[FastAPI extraction]
  F --> PADDLE[Local PaddleOCR]
  F --> G[Selective Gemini reread]
  F --> A
  A --> U[Authorized review API]
  A --> R[Owner read and report workers]
  R --> L[Private PDF and XLSX]
  M[Synthetic test matrix] --> D[PR-05D2 isolated lab view]
```

## Lifecycle and scope

1. The plugin accepts only the configured account, normalizes identity and staged media, and calls NestJS with the adapter token. NestJS owns the provider message fingerprint, saved SHA-256, original asset, revision pointer and OCR job.
2. The processor claims a durable job under a lease and sends a fixed schema/envelope request to FastAPI. Paddle/layout produce candidates. Selective reread can add evidence and disagreement. A 503 schedules retry. A failed/ambiguous read can become human work. Backend validation preserves evidence scope and rejects malformed contracts.
3. The bridge handles STATUS, JAWAB and KONFIRMASI deterministically. A matching provider receipt resolves the quoted active revision. The operator's correction creates a new revision, and confirmation queues human work. State lives in PostgreSQL and survives worker processes.
4. Owner pairing derives factory membership from the bearer-established one-time link. Known operations read scoped NestJS facts. OpenRouter can choose enumerated guidance/intent/narration only. The report request freezes source data and a worker produces private artifacts; notice delivery is separate.
5. The PR-05D2 capability view displays a bounded schema of synthetic evidence. It neither subscribes to live agent events nor starts a run.

## Boundaries exercised

- A fake adapter token could not validate a draft, a synthetic owner could not write a batch, and the owner assistant rejected an unsupported approval action. The guarded run left all 27 official tables empty.
- Explicit human synthetic fixtures were used in a separate database to populate approved facts for Traceability, Analytics and Reporting tests. Those writes exercised the authorized fixture actor, not an agent capability.
- The runtime has document/revision history and expiring owner session context. It has no general agent registry or writable LLM tool surface. Returned enum choices never grant authorization.
- Receipt retries are bounded. The test qualifies mock receipts and worker recovery only. Real transport acceptance and receipt ambiguity remain outside verified coverage.

[Bridge](apps/api/integrations/openclaw/index.mjs) · [Owner endpoints](apps/api/src/production/owner-agent.ts) · [Processor](apps/api/src/documents/processing.ts) · [Draft-only safety harness](tools/pr05f/run-draft-safety.cjs)
