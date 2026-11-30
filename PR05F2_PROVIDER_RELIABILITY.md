# PR-05F2 provider reliability

| Scenario | OpenRouter mock | Gemini mock |
| --- | --- | --- |
| 429, 500, 503 | 429 and 503 fall back once. Repeated 500/503 exhaust two calls. | Rate-limit and upstream-unavailable counts kept in OCR processing metadata. The affected field stays ambiguous. |
| Timeout, delayed or unavailable response | Adapter tests include a failed request and a timeout reading a delayed body. Fallback is bounded to one model. | Read timeout and connection failures preserve the Paddle draft and continue within the per-document budget. |
| Invalid JSON or missing fields | Safe help fallback for malformed output. Invalid provider output does not authorize a tool. | Strict single response with a `value` key. Invalid fields record `INVALID_RESPONSE`. |
| Duplicate results | Reject duplicate choices and duplicate tool calls without executing either. | Reject duplicate candidate responses, retain ambiguity. |
| Recovery | Configured alternative model recovers on eligible transport faults; a later request remains independent. | A later eligible field may succeed after 429, with at most three rereads per document. |
| Full failure | No intent is returned when both requests fail. Explicit 401 is terminal. | Returns the existing clarification warning and leaves the value unchanged. |

FCM was exercised using a stub SDK client for 2xx, 429, 500/503, timeout, forbidden and unregistered responses. The HTTP call has an eight-second timeout with SDK retries disabled. A configured credential exchange and actual Android delivery remain unverified. OpenRouter and Gemini tests inject responses without contacting their endpoints. Native PaddleOCR is qualified separately with cached models and synthetic photos.

OpenRouter's single fallback uses the configured provider allowlist. The tests demonstrate the fallback decision, not quota restoration or an independent provider route. PostgreSQL backoff was verified through timestamps; the harness advances eligible work to make recovery deterministic.

[OpenRouter and FCM faults](apps/api/test/agent-reliability.test.cjs) · [Gemini faults](apps/ai/test_pr05f2_provider_reliability.py) · [Draft safety](.tmp/pr05f2/draft-safety-result.json)
