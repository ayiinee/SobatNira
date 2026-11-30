# PR-05F4 database authority audit

PR-05F3 used `DATABASE_URL` for both NestJS pools and both migration entry points. The ledger reader shared the business pool. On the prior disposable fixture the shared identity was a superuser. The first risk is excessive connection authority. The separate risk is that a login can use its granted SQL operations outside NestJS request authorization.

## Credential authorities

| Component | Configuration references | Verified behavior |
| --- | --- | --- |
| NestJS business, WhatsApp intake and human review | `DATABASE_URL`, `DATABASE_SSL_CA_FILE`, `DATABASE_SSL_CA_PEM` | The business and document workflow pools use the application login. Worker extraction uses its own pool. Supabase user verification and the adapter token remain the authorization boundary for their respective routes. |
| Migration CLI | `DATABASE_MIGRATION_URL`, TLS configuration | Business and OCR runners use a short-lived deployment login that assumes `sobatnira_deploy` in role-separated mode. Runtime rejects a loaded migration DSN in that mode. |
| NestJS DocumentProcessor | `DATABASE_OCR_URL`, TLS configuration | Dedicated login reads and updates worker tables. It can create drafts, questions and notices within the worker path. It cannot promote a revision to confirmed, write official approvals or change the source link. |
| Production reports and ledger | `DATABASE_REPORTING_URL`, TLS configuration | Production-report computation and ledger list/detail use read-only transactions. Export jobs and authorized delivery continue through the application identity. Other capability and legacy report reads retain their existing application paths. |
| Application and legacy Supabase HTTP paths | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_SECRET_KEY`, and legacy `SUPABASE_SERVICE_ROLE_KEY` references | These settings represent identity verification and a distinct managed HTTP authority. Existing deployed grants were outside the fixture. The owner invite lookup reads two approved Auth columns through a fixed database function. |
| FastAPI/PaddleOCR and agent integrations | `AI_SERVICE_INTERNAL_TOKEN`, `WHATSAPP_ADAPTER_INTERNAL_TOKEN`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY` | FastAPI and OpenClaw retain their HTTP contracts and receive no SQL credentials. |
| Langflow and lab | `POC_OWNER_TOKEN`, `POC_LANGFLOW_KEY`, `SOBATNIRA_POC_GATEWAY_SECRET`, an owner bearer for the research lab | The runtime and research lab use scoped HTTP paths. They receive no SQL credentials. |
| Media and notification integrations | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `GOOGLE_APPLICATION_CREDENTIALS` | Object storage and FCM have separate authority. Synthetic tests used local private media and mock FCM. |
| Preflight, local fixture and provisioning | `SOBATNIRA_PREFLIGHT_DATABASE_URL`, `LOCAL_DATABASE_URL`, `TEST_DATABASE_URL`, operator-supplied provisioning login | Preflight remains a separate read-only tool. Local stack and tests choose their own disposable database. Role provisioning is a separate administrative action. |

## Disposable PostgreSQL 17.12 catalog

- The database was owned by the bootstrap administrator. The business schema and its migrated relations were owned by `sobatnira_deploy`. The standard public schema remained owned by `pg_database_owner`, and its migrated OCR tables were owned by the deployment role. The Auth fixture schema remained under the bootstrap administrator.
- Separate login identities inherited exactly one feature group in the fixture. Runtime groups had no superuser, database creation, role creation, replication, or RLS bypass attributes. Runtime connections had no schema creation, temporary table, database ownership, protected sequence, or deployment role access.
- Existing RLS remains enabled on protected tables. New role policies permit the operations needed by the service identity. Per-factory authorization still comes from NestJS; a raw reporting connection could read both synthetic factories.
- The deployment default ACL removes public execution of its new functions. The fixed batch and collector functions revoke public execution explicitly. The reporting and OCR identities cannot execute them. Trigger owners maintain derived ledger and cache records.
- No production or staging catalogs and no private DSN or credential values were inspected. Effective hosted grants, default privileges, role memberships and ownership compatibility remain **BLOCKED** until verified on an authorized target.

[Synthetic role, relation, sequence, function and default ACL inventory](.tmp/pr05f4/final/security-results.json) · [Configuration source](apps/api/src/config/backend.config.ts) · [Runtime checks](apps/api/src/database/database-authority.ts) · [Grant policy](apps/api/scripts/database-runtime-grants.sql)
