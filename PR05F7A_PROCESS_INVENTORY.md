# Process inventory evidence

Preflight reads three independently supplied documents. It verifies them offline and reports observed process states, version expectations, legacy and current cohort presence, shutdown evidence, signature status, and the cutover decision. It does not query a deployment API or infer shutdown from PostgreSQL activity.

| Document | Required fields |
| --- | --- |
| Trusted policy | `schemaVersion` 1, `target`, `environment`, `cohort`, `databaseFingerprint`, `currentVersion`, `legacyVersions`, `applicationRoles`, `inventoryPublicKey`, `approvalPublicKey`. Supply the SHA-256 of the raw policy separately in `SOBATNIRA_CUTOVER_TRUST_SHA256` from deployment control. |
| Signed inventory payload | `schemaVersion` 1, target binding fields, `checkedAt`, `legacyShutdownAt`, `coverageComplete` true, and `processes`. Each entry has a unique opaque `id`, immutable `version`, integer `protocol`, and `state` of `STOPPED`, `READY` or `RUNNING`. The inventory exporter attests that the records cover the whole FCM claiming cohort. |
| Signed approval payload | `schemaVersion` 1, target binding fields, `checkedAt`, `decision` `APPROVED`, and `inventorySha256` of the exact unsigned inventory payload bytes. |

Target binding consists of `target`, `environment`, `cohort` and `databaseFingerprint`. The fingerprint hashes the UTF-8 JSON array of configured target class, hostname, port and database name in that order. It excludes credentials. Artifact versions use `sha256:` followed by 64 lowercase hexadecimal characters. Times are Unix milliseconds. The signed envelope has base64url `payload` and `signature` fields. Public keys are base64url DER SPKI Ed25519 keys. The two key authorities must differ.

The inventory, observed shutdown and approval must be within 15 minutes and cannot come from the future. Shutdown must precede or coincide with inventory observation, and approval must follow or coincide with the inventory observation. All claim-capable processes must report the pinned current version under protocol 2, with at least one `READY` or `RUNNING` process. A running legacy version, mixed current artifacts, unknown version, incomplete inventory, forged signature, stale evidence or different binding blocks rollout. Missing inventory or approval reports `NOT_RUN` for that check and blocks rollout.

The trust policy and signer enrollment are deployment-controlled inputs. The local verifier checks the pin and signatures. It relies on the independently enrolled inventory signer to attest complete process coverage and on the approval signer to authorize the exact inventory. Private keys remain with those authorities. Local regression used ephemeral synthetic keys only.

[Evidence verifier](apps/api/src/database/cutover-evidence.ts)
