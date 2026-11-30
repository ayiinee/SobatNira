# Rollback plan

| Point of failure | Action |
| --- | --- |
| Before either migration commits | Pause traffic and consumers. Confirm the failed transaction rolled back, re-run the read-only inventories, and reconcile active or expired leases under their original cohort. |
| After the business runner commits and the OCR runner fails | Keep claiming stopped. Retain the committed business history and diagnose the OCR failure. Retry the OCR runner from the ledger after review. Never edit historical checksums or rerun all SQL by hand. |
| Both ledgers converge and the F7 canary fails | Stop the F7 cohort and drain. Keep the additive schema and journal. Inspect marked, expired, and uncertain deliveries. If prior F6 rollback is separately approved, route only a paired F6 API and protocol-2 F6 adapter to one compatible cohort. The F7 adapter cannot negotiate with the F6 API. |
| Pending or uncertain external delivery | Preserve original row and claim evidence. Compare provider acceptance evidence through the supported existing result channel. Keep an unresolved row out of dispatch. |
| Pre-F6 direct-worker fallback | BLOCKED in this rehearsal. Old workers can select a marked expired delivery and lack current receipt and lease protections. A database restore alone cannot undo an external send. |

Before restoring service, verify no overlapping cohorts, both ledgers and hash inventory, the app and OCR role assignments, and preserved artifact and execution references. A recovery-point restore needs separate authority and evidence review if queues, official rows, or provider deliveries could diverge. The local interruption tests validate transaction rollback rather than external deployment or recovery. No undo migration or data rewrite is part of this cutover.
