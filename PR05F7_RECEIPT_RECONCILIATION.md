# Receipt reconciliation

| Channel | Evidence available in the current integration | Local result |
| --- | --- | --- |
| WhatsApp OCR notice | OpenClaw outbound adapter returns `messageId`. NestJS stores that opaque provider reference and original dispatch identity. When the message contains a clarification question, retain the original question UUID as well. | Matching late receipts, duplicate and concurrent delivery, stale tokens, conflicting receipts, missing receipts, and expired legacy claims exercised. |
| WhatsApp report notice | Same adapter receipt, stored on the report notice with report ID and dispatch identity. | Matching late completions idempotent under concurrency. Stale tokens, empty completion and conflicting receipts leave uncertainty or the original success intact. |
| FCM | The HTTP v1 send response supplies a message resource name on acceptance. The current worker accepts a valid response while it retains the original registration and claim. | A pending synthetic response arrived after two other pollers quarantined the delivery. The original worker stored its receipt, and the journal recorded uncertainty followed by success. One provider request occurred. |

Provider acknowledgement establishes acceptance by that provider boundary. Recipient delivery, display, and read status require separate evidence. The current adapter code supplies no verified remote lookup for an arbitrary delivery attempt, and live reconciliation was outside the authorized scope. Automatic lookup is **NOT_IMPLEMENTED**. Post-restart manual settlement of an FCM attempt through an operator endpoint is **NOT_IMPLEMENTED**. Keep the unknown state when the original worker did not retain a verifiable acceptance response.

## Manual procedure for the two WhatsApp queues

1. Find the specific uncertainty case in the scoped journal and incident records. Confirm original environment, destination scope, queue record, claim identity, revision or report, original producer, and receipt provenance. Keep the raw provider evidence within the approved restricted response channel.
2. Submit only via the existing authenticated internal WhatsApp result path, using the original service identity. OCR notice uses `POST /internal/v1/whatsapp/notices/:id/result` with the original `claim_token`, outcome `SENT`, the provider message ID, and original question ID when applicable. Report notice uses `POST /internal/v1/whatsapp/owner-agent/notices/complete` with report ID, original claim and receipt. A fabricated or uncorrelated opaque ID is insufficient to reconcile.
3. Record the API response and check the sanitized journal. Duplicate matching submissions return success idempotently. A rejection for a wrong claim, mismatched receipt, or unavailable proof requires retaining the existing state and escalating the discrepancy.
4. Leave uncertain events out of automatic resend. Keep them open if evidence is unavailable. Reconcile under the original authority; the research dashboard has no settlement controls.

The manual paths were exercised using synthetic authenticated requests and original claim IDs. A live human-mediated receipt workflow and remote provider visibility are **NOT_RUN**.
