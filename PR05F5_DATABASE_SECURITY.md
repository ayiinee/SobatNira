# PR-05F5 database security

## Verified on disposable PostgreSQL 17.12

- Raw application, OCR and reporting logins returned no protected factory rows. The logins could not read the signing key, call private helpers, assume deployment authority or disable RLS on those rows.
- Restricted reporting received the selected factory only with a valid signed user assertion. Altered actor and factory values, cross-login use and transaction replay all failed. Foreign updates matched zero rows.
- The authorized batch SQL functions verify that supplied actor and factory values match the transaction proof before checking the existing active membership and batch rules. The ledger collector separately requires a signed collector context. Owner invitations and membership reads use a scoped fixed query.
- The three production balance views run with invoker security, so view reads inherit the caller's RLS. The database applies ownership scope to report, ledger, batch, grade, correction, review and media references.
- Database-side checks for the GRADE and HASIL pair, approved logical row, current approved revision and duplicate source identity still apply. Physical image geometry and original-image evidence remain validated by NestJS.

## Trust and activation limits

The profile is opt-in. It requires the PR-05F4 role setup, business migration 037 and policy installation with a separately provisioned key in one deployment transaction. Local fixtures used an ephemeral key. Existing object ownership was preserved. A platform administrator, database owner with suitable DDL authority, or compromised application signer lies outside the ordinary runtime login boundary.

Signed service scopes are intentionally cross-factory for their background jobs and adapter routing. Application code verifies the adapter token and sender or paired owner. OCR media additionally requires the exact active lease and object. Tenant-wide master data such as supplier and cane catalogs retains its existing shared-tenant semantics.

[PostgreSQL fixture results](.tmp/pr05f5/final/security-results.json) · [Deployment-role scope migration](apps/api/migrations/037_signed_factory_scope.sql) · [Role policy installer](apps/api/scripts/database-factory-isolation.sql)
