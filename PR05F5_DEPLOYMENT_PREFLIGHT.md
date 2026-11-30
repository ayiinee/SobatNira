# PR-05F5 read-only security preflight

**Disposable fixture PASS. Actual staging NOT_RUN.** No approved staging reader was available. The CLI recorded NOT_RUN without opening a database connection.

The preflight queries PostgreSQL catalogs in a repeatable-read, read-only transaction and rolls it back. It inventories database and schema owners, role graph, effective table and column permissions, sequences, function permissions, defaults, and RLS policies. It rejects privileged or incorrectly named readers, checks separation between deployment and service logins, and flags unscoped runtime relations and reporting writes or unsafe function grants. Its output excludes connection strings, signing material and policy SQL text.

For future authorized staging use, configure `SOBATNIRA_SECURITY_PREFLIGHT_DATABASE_URL` privately. Independently approve the staging hostname, port, database and reader with `SOBATNIRA_SECURITY_PREFLIGHT_STAGING_HOST`, `SOBATNIRA_SECURITY_PREFLIGHT_STAGING_PORT`, `SOBATNIRA_SECURITY_PREFLIGHT_STAGING_DATABASE` and `SOBATNIRA_SECURITY_PREFLIGHT_APPROVED_READER`. The staging path validates TLS and matches exact inventory. It rejects production-labelled targets. An approved staging catalog role needs no application table data grants.

```text
npm run db:security-preflight -- --target staging --json <new-report-path>
```

Run the command from `apps/api`. The local test used a distinct restricted reader and verified that a write probe failed. It also rejected a privileged reader and caught an extra grant to the reporting login itself. Catalog results cannot establish that a staging runtime has the matching signer or validate real Supabase sessions. Test those on an authorized target before activation. The preflight changes no migration ledger, ownership, or grants.

[Preflight implementation](apps/api/src/database/security-preflight.ts) · [Synthetic catalog inventory](.tmp/pr05f5/final/security-preflight-fixture.json) · [Staging NOT_RUN result](.tmp/pr05f5/final/security-preflight-staging.json)
