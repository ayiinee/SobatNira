# PR-05F2 synthetic agent journey

The run used disposable PostgreSQL 17.12, loopback NestJS, private fixture media, the existing OpenClaw bridge and a live local FastAPI process. PaddleOCR ran native CPU inference with cached models and an offline Python guard. The repository-generated PNG supplied the pixels. No OCR tokens or extraction envelope were injected in the successful production attempt.

1. The existing truck draft flow ran with a fake OCR HTTP endpoint, 503 recovery and FCM stubs. It left all 27 guarded official tables empty. An explicit synthetic admin then signed exactly one intake to seed the production candidate scenario in the connected run. Statement guards were enabled again before production intake. The production-note agent never executed that authorization.
2. Duplicate synthetic delivery of the same production photo created one production document, submission and OCR job. Injected HTTP 429 produced `OCR_RATE_LIMITED` and a queued retry with backoff. The retry was advanced in the fixture. Two competing workers produced one claim and one native attempt.
3. FastAPI downloaded the staged original through the protected NestJS media endpoint. PaddleOCR extracted six ruled rows across two sticky blocks. NestJS verified five output pairs against source geometry and preserved the original photo SHA-256. One output row required clarification. Only the in-scope signed receipt resolved as a candidate.
4. Confirmation before clarification returned 409. An invalid notice receipt entered retry, a later fake receipt succeeded, and answers against the superseded notice were rejected. Two explicit operator answers produced a revision with one selected grade and HASIL for that row. Duplicate confirmation produced one review task in `PENDING_VALIDATION`.
5. Other-factory review and a same-factory request for an unrelated document's image each returned 404. The owner read scoped lineage and requested an idempotent private report. The worker produced PDF and XLSX and published one delivery receipt. The report excluded the pending production draft from official batch totals.
6. Persisted OCR job, attempt, revision and audit identifiers supported trace correlation. The 27 guarded official tables matched the pre-agent baseline. No new official production approval or batch was posted.

### Failures isolated during verification

The first cold connected fixture stalled before usable inference. The controlled rerun warmed the native worker before serving requests. The worker now bounds child startup with a readiness handshake, with a separate regression for a child that never starts reading. A second run exposed the unhinted routing gap: layout-first previously deferred to the legacy parser for new photos left unclassified. The repaired path requires a ruled grid plus physical production-row evidence. A separate test verifies it abstains on an unruled input.

This journey used a warmed worker. Device delivery, live providers, real field-image accuracy, connected R2 and deployment readiness remain NOT_RUN.

[Native harness](tools/pr05f2/native-journey.cjs) · [Native execution evidence](.tmp/pr05f2/native-run/native-e2e-result.json) · [Draft-only safety](.tmp/pr05f2/draft-safety-result.json)
