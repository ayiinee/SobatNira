# PR-05F AI capability inventory

The inventory covers release Git base `c071e54` plus the byte-verified PR-05D2 and PR-05E/E1 source overlays in the isolated worktree. Results refer to synthetic local evidence. The [capability matrix](PR05F_CAPABILITY_MATRIX.json) records implementation and validation status separately from deployment readiness.

## Providers and orchestration

| Component | Source and interface | Result |
| --- | --- | --- |
| PaddleOCR | `apps/ai/ocr_service.py` and `paddle_worker.py`. Local cached CPU models, single spawned worker, bounded busy/timeout and restart. `POST /internal/v1/ocr/extract` supplies draft reads. | PASS for native synthetic smoke and mocked worker/route regressions. Field accuracy is BLOCKED. |
| Gemini Direct | `apps/ai/ocr_service.py` `reread` and `resolve_ambiguities`. HTTPX Gemini JSON transcription, selected evidence crop, provider key/model, up to three rereads and bounded request time. Layout-first avoids Gemini reread where that path owns the parse. | PASS with HTTP stub, including disagreement/failure behavior. Live Gemini NOT RUN. |
| OpenRouter | `apps/api/integrations/openclaw/operator-agent.mjs` and `owner-agent.mjs`. Forced one-tool response constrained to enums, allowlisted models/providers, bounded fallback and deterministic copy. | PASS with mock primary 429, fallback, and rejection of unsupported tool intents. Live OpenRouter NOT RUN. |
| Direct OpenAI | No direct API endpoint, key or independent SDK adapter found in tracked application or overlay code. OpenRouter uses an OpenAI-compatible wire shape. | NOT_IMPLEMENTED. |
| OpenClaw / Baileys | `apps/api/integrations/openclaw/openclaw.plugin.json` and `index.mjs`. One SobatNira hook plugin, adapter account filtering, scoped dispatch, fakeable gateway notice delivery and receipt binding. | PASS for SDK/event stub and loopback bridge. Running upstream gateway, device pairing and Baileys delivery NOT RUN. |
| General agent framework | No generic model-directed registry, unrestricted business tools, global vector memory, or arbitrary tool execution found. | NOT_IMPLEMENTED. |

## Backend and domain workflows

| Capability | Existing implementation | Result |
| --- | --- | --- |
| Capture and transport normalization | `documents/ocr-documents.module.ts`, `intake.ts`, `media.ts`. Multipart event plus image, token, provider ID, scoped active contact, staged upload and duplicate fingerprint. | PASS with synthetic events and private local bytes. |
| Classification and extraction | `apps/ai/ocr_parser.py`, `ocr_production_integration.py`, `ocr_layout_first.py`, `ocr_table_*`. Legacy/layout candidate gate, RGB/cache, raw and normalized OCR evidence. | PASS for truck, production, unknown, synthetic layout and fallback. |
| Progressive sheet and row IDs | `apps/api/src/documents/revisions.ts`, `intake.ts` and `processing.ts`. On matching evidence, preserve row and block references across revisions. | PASS on same-sheet replay, reused pans, ambiguity, and historical source refs. |
| Sticky block and kloter candidates | `documents/lot-candidates.ts`. Scoped, verified intake identities, candidate labels, no automatic write. | PASS for signed scope and ambiguous or unmatched candidates. |
| Validation and evidence | `documents/contracts.ts`, `operator-readiness.ts`, `clarifications.ts`, `review.ts` and `docs/ai/schemas`. AJV, claims, source hash, normalized coordinate bounds, active revision checks. | PASS for source/evidence binding and clarification workflow. FAIL for runtime cross-row GRADE/HASIL geometry. |
| Production row and batch source | `production/batch-sources.ts`, `batches.ts`. Source-row uniqueness and approved revision freshness. | PASS on source uniqueness. FAIL against the requested literal one-grade limit for all official batch drafts. Existing production API accepts multiple grade entries. |
| Traceability | `production/capabilities.ts`, `documents/review.ts`, `production/batch-sources.ts`. Lot/batch/document lineage and material reads with tenant/factory scope. | PASS on synthetic reads. Capability code can flag official rework relation as missing. |
| Analytics and production data | `production/capabilities.ts`, `production-report.ts`, `decimal.ts`, `batches.ts`. Scoped totals, grades, periods and verified nira source ranking from real query models. | PASS with populated seeded synthetic reads and withheld incomplete rankings. |
| Owner conversation and reports | `integrations/openclaw/owner-agent.mjs`, `production/owner-agent.ts`, `report-exports.ts`, `report-formats.ts` and `report-delivery.ts`. One-time code, authenticated session, bounded tools, exports and notices. | PASS for synthetic pairing, read/output scope, PDF/XLSX, recovery and fake receipt. |
| SQL and persistence | `documents/database.ts`, `processing.ts`, `notices.ts`, `adaptive-poller.ts`. PostgreSQL business/ OCR ledgers, queue claims, outboxes, attempts and review. PR-05E/E1 sources shared. | PASS on disposable PostgreSQL. Production and real staging NOT RUN. |
| Auth and authorization | `auth/supabase-auth.service.ts`, `access.guard.ts`, `documents/production-access.ts`. Bearer identity backed by verified memberships; separate service tokens. | PASS with synthetic Auth and cross-factory denial. Real Supabase NOT RUN. |
| Storage and Android review push | `documents/media.ts`, `reconcile-media.ts`, `review-push.ts` and `evidence/r2-evidence.storage.ts`. Private staged originals, manifests and reconciliation; scoped push outbox. | PASS on local media, storage stubs and fake FCM retry. Credentialed R2/FCM NOT RUN. |
| Caching, recovery and telemetry | `ocr_production_integration.py`, `ocr_adaptive_research.py`, `catalog-cache`, `connections/connection-checks.ts`, `metrics`. Scoped raster cache, Redis-assisted catalog cache with SQL fallback, trace and pool events. | PASS on scoped raster replay, local Redis doubles, polling and retry. No standalone Redis-backed OCR job system. |
| Langflow sandbox | `tools/langflow-poc`. Owner read parity via loopback harness. | PASS for isolated stub only, outside runtime path. |

## Frontend and research

| Component | Existing implementation | Result |
| --- | --- | --- |
| Operational UI | `apps/mobile/lib/main.dart`, `features/pekerjaan` and `features/laporan`. Existing Flutter review queue/evidence and report UI. | Supporting APIs passed. Connected Flutter browser replay NOT RUN. |
| PR-05B/C/C1 | Dataset contracts, preprocessing, cache, evidence transforms, synthetic robustness and metrics in `apps/ai/pr05b_dataset.py`, `pr05c_lab.py`, `pr05c_metrics.py`, `pr05c1_runner.py`. | PASS on reused Python regressions. |
| PR-05D | `pr05d_dataset.py`, `pr05d_intake.py`, `pr05d_annotations.py` and `pr05d_preprocess.py`. Two-reviewer field gate, lineage and privacy rules. | PASS synthetic tests. Prospective field validation BLOCKED. |
| PR-05D2 and PR-05F | `pr05d2_web.py`, `pr05d2_store.py`, `pr05d2_scoring.py` and `pr05d2_ui`. Loopback annotation/review and read-only synthetic capability view. | PASS ASGI and Chrome validation. |
