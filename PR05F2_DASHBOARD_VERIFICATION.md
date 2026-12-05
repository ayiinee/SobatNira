# PR-05F2 dashboard verification

The existing PR-05F capability page in the isolated PR-05D2 lab now shows a separate read-only execution history under the same status filter. The older matrix format remains valid without an executions array.

Each execution shows the agent, provider, task ID, execution ID, correlation ID where applicable, lifecycle and verification status, timestamps in Asia/Jakarta, duration, retry count, terse input and output, evidence labels, validation, human review and error classification. Zero retries render as zero. The report's ID is also its execution record, and its separate owner lineage query does not supply a report correlation ID.

The matrix loader validates bounded lists, unique execution IDs, timezone-aware timestamps, chronological order and private reference patterns. The capability endpoint continues to enforce loopback host checks, `no-store` and read-only access. It has no action controls or access to provider credentials or images.

The published matrix is generated from local test outputs. The read-only data file describes observed execution history and carries no production feed.

Chrome opened the capability page from the existing lab overview. It rendered 16 capabilities and four synthetic execution records. The BLOCKED filter showed one capability and no execution records. The PASS filter showed 11 capabilities and all four execution records, including `PENDING_VALIDATION` and `ocr_rate_limited`. At 390 × 844, the page fit the viewport with zero images and no form or mutation buttons.

[Matrix](PR05F2_CAPABILITY_MATRIX.json) · [ASGI regression](apps/ai/test_pr05f_capability_view.py) · [Browser evidence](.tmp/pr05f2/browser-verification.txt) · [Matrix generator](tools/pr05f2/build-matrix.cjs)
