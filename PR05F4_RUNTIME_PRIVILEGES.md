# PR-05F4 runtime privileges

| Role group | Assigned authority |
| --- | --- |
| `sobatnira_deploy` | Owns SobatNira's business schema and migrated objects, and applies both sets of migrations. The frozen initial business migration needs database-level `CREATE` for schema and trusted extension setup. The group has no cluster-level `CREATEDB`, `CREATEROLE`, superuser or RLS bypass attribute. Database ownership stays with the provisioning administrator. |
| `sobatnira_app` | Executes fixed batch mutation and ledger collection functions. Reads scoped query data and retains the explicit supporting writes required by intake, review, stock, reporting jobs, and administration. It cannot mutate batch rows, grade rows, final correction state, central ledger or migration ledgers directly. |
| `sobatnira_ocr` | Runs the NestJS extraction worker's queue, attempt, candidate and draft operations. Column grants protect source linkage. RLS prevents setting operator confirmation and creating validated review tasks. Worker writes remain separate from human approval and inventory. |
| `sobatnira_reporting` | Reads allowlisted production-report and dashboard inputs. It has no official write grant, raw OCR or Auth table read grant, collector execution grant, or ownership privilege. |

## Local setup and verification

1. Use a new dedicated disposable PostgreSQL database. An authorized provisioning administrator precreates the Auth namespace and expected Auth identities. Apply the bootstrap SQL as that administrator, then provision a distinct login for each group. Provision credentials outside the repository. The bootstrap checks for the expected schema owner and refuses an existing incompatible owner.
2. With `DATABASE_ROLE_SEPARATION=true`, give only the migration CLI `DATABASE_MIGRATION_URL`. Run the existing business and OCR migration commands, then apply the runtime grants SQL as `sobatnira_deploy`. The grants script requires both migration inventories.
3. Start NestJS in role-separated mode with `DATABASE_URL`, `DATABASE_OCR_URL` and `DATABASE_REPORTING_URL`. All must name the same target with distinct logins. Runtime refuses the migration DSN, role/host routing query overrides, mismatched targets and unsafe catalog authority for its selected logins.
4. Use `node tools/pr05f4/run-security.cjs <disposable-cluster-json>` and the existing native E2E runner with `--ledger --authorities`. Both read a loopback fixture target and compare its actual data directory against the specified disposable cluster before applying migrations.

The original single-credential path remains available for existing development and regression workflows. It provides no PR-05F4 privilege separation. Catalog verification catches privileged or misassigned logins and direct grants on protected relations at startup. It does not establish full end-user identity for a raw service connection.

Existing deployments need a separate, reviewed object-ownership and ACL adoption plan. The bootstrap intentionally avoids transferring ownership. Existing explicit managed-service grants need catalog inspection before activation. Requested changes were verified only against disposable PostgreSQL.

[Bootstrap SQL](apps/api/scripts/database-authority-bootstrap.sql) · [Grant SQL](apps/api/scripts/database-runtime-grants.sql) · [Adversarial fixture](tools/pr05f4/run-security.cjs)
