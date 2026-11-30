# PR-05F6 reliability audit

The verified starting point is the PR-05F5 overlay at `c071e545ba19896acb457229d105975677b24348`. Its signed PostgreSQL isolation profile and current application authorization remain the security boundary.

| Path | Existing protection | Continuity gap at the checkpoint |
| --- | --- | --- |
| Capture and OCR | Inbound IDs and fingerprints, transactional attachment and job creation, leased claims, revision and claim fencing, bounded retries. | Completion checked the claim token. It also needs to honor the lease boundary when no replacement worker has claimed it yet. |
| Execution outboxes | Atomic source journal, unique event IDs, scoped collector and projection. | A failing insert aborted the entire drain. A conflicting duplicate could be silently suppressed. |
| WhatsApp and report notices | Persisted claims, retry budgets and provider receipts. | An expired claim or lost completion could trigger another send. A timeout was treated like rejection even after dispatch. |
| FCM | Persisted task and registration, bounded retries, notification freshness checks. | Network failure after dispatch and expired sending leases were treated as retry candidates. Provider acceptance lacked committed receipt detail. |
| Gemini | Optional bounded selective reread and sanitized attempt metadata. | Metadata in the final FastAPI envelope was lost if the client never received the envelope. |
| OpenRouter and Langflow | Explicit timeouts, controlled classifications or a local adapter, and opt-in observation. | Provider work could start after journal intake failed. |
| Owner queries | Scoped read authority and start/end observations. | The initial and terminal journal writes failed open. |
| Reports | Frozen snapshots, bounded worker attempts, deterministic keys and artifact verification. | Late completion needed the same explicit lease boundary as OCR. External report notices need separate delivery reconciliation. |

[PR-05F5 baseline](PR05F5_FINAL_AUDIT.md) · [Existing collector](apps/api/migrations/036_ai_execution_collector_authority.sql) · [OCR processor](apps/api/src/documents/processing.ts) · [WhatsApp bridge](apps/api/integrations/openclaw/index.mjs)
