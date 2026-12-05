# Provider reliability

| Integration | Continuity evidence |
| --- | --- |
| OpenClaw and Baileys | Durable photo intake is covered through the real NestJS API with a fake channel. Duplicate requests reconcile to one job, changed content conflicts, and fenced WhatsApp notices retain uncertainty after a lost receipt. |
| FastAPI and PaddleOCR | OCR jobs retain the original signed media scope. The recovery fixture starts a new NestJS worker after expiry and after a failed HTTP response. Native extraction exercises the existing local Python engine and synthetic photo path. |
| Gemini Direct | The mutation is limited to attempt telemetry. The callback needs the internal token and a live claim bound to its request and revision. A synthetic FastAPI response loss left the attempt's committed start and success available for collection while the job retried. The Python mock also verifies that candidate output is withheld without both journal acknowledgements. |
| OpenRouter | The OpenClaw bridge commits attempt start and completion when ledger observations are enabled. Fallback is bounded and correlated to the same task, and short-circuits when observation intake is unavailable. Existing terminal provider output remains represented by the ledger. |
| FCM | Provider stubs exercise explicit throttling, success receipts, definitive rejection and uncertainty. A marked expired claim became uncertain with zero sends from two polling workers. |
| PDF/XLSX | After a simulated worker stop with written artifacts and expired lease, a new NestJS process regenerated or reused the files. Their bytes matched the stored SHA-256. A separately injected lost notice acknowledgement resulted in one adapter send and two writes of the same acknowledgement. |
| Owner Assistant and Analytics | Scoped queries write their start first when the ledger is enabled. Success is returned after completion observation commits. If the query fails, the original application error remains authoritative and its failure observation is attempted. |
| Langflow | The opt-in local POC requires acknowledgement of a start before the flow runs and a success before its output returns. Its existing owner/tenant authorization is retained. |

Automatic remote receipt lookup is **NOT_IMPLEMENTED**. The current adapters have no verified receipt lookup that can prove whether a timed-out request reached the recipient. A valid original WhatsApp receipt can reconcile the same claim. FCM preserves the receipt when it is available to the sending worker. A process crash can leave a delivery uncertain even when the provider actually accepted it.

Live credentials, live receipt semantics, WhatsApp upstream redelivery before NestJS durable intake, and deployment interoperability are **NOT_RUN**. Immediate conversation replies still use OpenClaw's existing dispatch mechanism. The delivery fence covers the persisted OCR and report notification queues.
