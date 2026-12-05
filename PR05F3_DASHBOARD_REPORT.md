# PR-05F3 persisted execution dashboard

The existing **Kapabilitas AI** page switches to persisted owner history when the research lab has a configured execution API. The lab reads through NestJS. In an unconfigured lab, older synthetic capability snapshots remain available for prior audit reproduction.

The live history displays total, successful, failed, pending and cancelled executions. Agent and provider status shows the latest states of matching persisted executions. It provides filters for agent, provider, capability, status, start date and exclusive end date in Asia/Jakarta. Timeline details show event order, timestamps, correlation, attempts, duration, error code, typed evidence references and review state. Both lists have a next-page control.

Start a local lab against an authorized disposable fixture using `--execution-api http://127.0.0.1:PORT --execution-tenant UUID --execution-factory UUID`. The selected factory must match the owner token's access. Enter a valid test owner token to load the history. The page clears the input and retains the bearer only in memory until the view closes. No endpoint accepts a business action from this page.

## Chrome verification

The authorized owner loaded 38 persisted executions, including 24 successful, five failed, eight pending and one cancelled. The default page returned 25 executions, and the next page supplied the remaining 13. The OCR capability filter returned two executions. A persisted timeline showed a retry, duration field, evidence ID and required human review. The Langflow filter showed a successful, a failed and a running attempt, and the OpenClaw help filter showed one execution after duplicate delivery. Closing the viewing session cleared the list and timeline. The non-owner received HTTP 403 and the page stayed empty. The owner view made no static fixture request, used only GET on the read API, and left the bearer out of web storage.

The browser run passed all 14 checks. The focused lab, capability and proxy suite passed all 17 tests.

[Dashboard implementation](apps/ai/pr05d2_ui/executions.js) · [ASGI proxy regression](apps/ai/test_pr05f3_execution_proxy.py) · [Chrome results](.tmp/pr05f3/followup/browser-verification.txt)
