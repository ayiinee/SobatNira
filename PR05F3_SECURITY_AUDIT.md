# PR-05F3 security audit

| Check | Boundary |
| --- | --- |
| Unauthorized execution access | NestJS bearer authentication, factory role guard and active owner recheck in the read transaction. |
| Cross-factory access | Both list and detail require the server-resolved tenant and factory. An owner in another factory receives a denial from the route or a scoped 404 for another execution. |
| Cross-document reference | An optional document constraint applies to both the execution head and timeline. The owner can list permitted executions across their own factory. An unrelated document ID cannot resolve the selected timeline. |
| Invalid execution IDs | Malformed UUID receives 400 at NestJS. An unknown valid UUID or wrong scope receives 404. |
| Producer authentication | The adapter guard authenticates provider and direct-help observations. NestJS resolves an active operator, including the exact document revision and chat for document-bound provider calls, or a paired owner session. OpenClaw help uses existing active operator membership and direct-chat identity. The Langflow POC producer requires both an active owner bearer and its configured gateway secret. |
| Sensitive payload and credentials | Source journals use controlled typed fields and opaque IDs. The observer rejects extra keys. Input and output summaries are fixed catalog text. No raw provider payload is read into the research dashboard. |
| Append-only writes | A statement-level trigger rejects update, delete and truncate on central events. API users have no SQL grants to the ledger, and the GET routes expose no mutation. |
| Duplicate delivery | Stable event IDs dedupe upstream repeat POSTs and outbox replay. No accepted event changes in place. |
| Research proxy | Literal loopback origin, fixed tenant and factory, GET-only requests, bounded response and no redirects. Auth stays in memory and is forwarded only to the configured API. Backend error bodies are replaced with safe codes. |

## Separate direct-SQL investigation

The PR-05F2 business finding remains open. The existing `batch_grade_results` primary key is `(batch_id, code)`. It preserves legacy grade rows and permits different grade codes for a single batch at the schema level. The NestJS batch write path enforces the single selected grade. Both NestJS pools use the configured database identity. A writer with direct business-table privileges can bypass the application invariant. This review did not create any official batch to demonstrate that condition.

The disposable bootstrap role was a PostgreSQL superuser. Normal update, delete and truncate of ledger events were rejected. A scoped test disabled the immutability trigger and demonstrated that the privileged role could mutate an event. The test rolled back that transaction. The anonymous and authenticated roles had no ledger read or append grants. A superuser or schema owner with DDL privileges can disable the protection. Effective deployment grants are **BLOCKED** for local verification.

The ledger introduces no new direct agent database credentials. The trusted NestJS pools perform journal writes and enforce owner scope. A compromised trusted adapter remains a security boundary. It can report only predefined observations and eligible scope IDs, and it has no authority to approve production records through the ledger.

[PR-05F2 SQL finding](PR05F2_SECURITY_AUDIT.md) · [Existing batch schema](apps/api/migrations/017_production_batches.sql) · [NestJS batch writes](apps/api/src/production/batches.ts) · [Provider scope](apps/api/src/production/owner-agent.ts) · [Langflow scope](apps/api/src/observability/langflow-observations.ts) · [Read and replay scope](apps/api/src/observability/execution-ledger.ts) · [Read-only proxy](apps/ai/pr05f3_execution_proxy.py)
