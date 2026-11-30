# PR-05F4 AI and dashboard regression

The native acceptance run exercised the existing PR-05F2 and PR-05F3 paths with separate application, worker and reporting logins. The FastAPI process received its internal HTTP token and only synthetic fixtures.

| Capability | Result | Local evidence |
| --- | --- | --- |
| OpenClaw and Baileys | PASS | Synthetic photo intake, replay, direct help, review notice and file delivery traversed the existing adapter. |
| DocumentProcessor and PaddleOCR | PASS | A restricted OCR worker processed synthetic photos through native offline PaddleOCR and handled a retry and a superseded revision. |
| OpenRouter and Gemini | PASS | Mocked provider attempts exercised retry, candidate evidence and durable classification. Live providers were **NOT_RUN**. |
| Clarification, Human Review and FCM | PASS | Human confirmation and stale denial remained fenced. FCM used a mocked transport. The existing native fixture used one explicitly authorized synthetic intake and protected all unrelated stock and batch writes. |
| Owner Assistant, analytics and production data | PASS | Existing scoped reads returned production data and distinguished factories. The separate production suite verified official creation, approval, correction and production reports under the application identity. |
| PDF and XLSX | PASS | The existing report worker generated private local artifacts from a reporting-role snapshot. |
| Langflow adapter | PASS | The loopback REST stub exercised running, failure, success and reader scope. A full Langflow runtime was **NOT_RUN**. |
| Unified Execution Ledger | PASS | Worker journaling and the restricted collector persisted sanitized history. Duplicate delivery, sink failure and restart recovery preserved the append-only path. |
| Owner dashboard | PASS | Chrome loaded 38 persisted executions, filtered and paged the results, inspected a retry, and denied the non-owner. All 14 browser checks passed. |
| Flutter | NOT_RUN | PR-05F4 changes no Flutter source. |

[Strict-role native acceptance](.tmp/pr05f4/final/native-e2e-result.json) · [Browser evidence](.tmp/pr05f4/final/browser-verification.txt) · [FastAPI and annotation regressions](.tmp/pr05f4/final/python.log)
