# PR-05F5 factory isolation design

With the isolated profile active, PostgreSQL accepts a request identity only when NestJS attests to it using a separately provisioned signing key. The PostgreSQL application, reporting and OCR logins authenticate the connection. The assertion associates that connection with a verified user or a specific internal service operation.

| Boundary | Implementation |
| --- | --- |
| User verification | Existing Supabase bearer verification establishes the actor. The requested factory narrows that actor's active assignments. The isolation profile disables the development header shortcut. |
| Pool transaction | An async request context supplies the verified principal. NestJS starts the transaction, binds the proof to its PostgreSQL login, backend PID and transaction ID, then executes queries. The bound proof cannot be reused on another connection or transaction. |
| Database row filtering | Restrictive row-level policies check the proof and active membership. Factory-bearing rows require the assigned factory, and rows with tenant and factory IDs require a valid pair. Child records resolve through a scoped parent. OCR submissions also verify that document, inbound and media references belong to the same factory. |
| Trusted workflow service identities | OCR claims, media delivery, notifications, report jobs, ledger collection, adapter routing and media reconciliation have separate signed service purposes. The policy installer grants each purpose access only on its workflow relations. Base role privileges continue to constrain its operations. |
| Multi-factory access | Owners and administrators retain their explicitly assigned factories. A factory route pins the current request to the selected factory. Identity and authorized review list routes can enumerate assigned factories. No all-factory authority is inferred from the administrator role. |
| OCR media | The worker sends the existing internal token plus the active job and claim IDs. The media endpoint checks their lease, the current revision, the asset's original submission and the factory pairing. Missing, revoked or mismatched claims return 404. Review images retain user authorization and task lineage checks. |

The custom transaction settings carry signed data. PostgreSQL verifies the MAC, login, process and full transaction ID before trusting them. A raw connection can set those settings and still receive no business rows. The signing key belongs to the application identity authority and is separately installed in a deployment-owned database table. Runtime SQL roles cannot read it.

The app and its signer remain trusted infrastructure. A signer compromise is outside the tested raw-credential boundary. PostgreSQL validates a cryptographic assertion from NestJS. It does not contact Supabase independently. Existing user-facing HTTP and production semantics were preserved. Human review still controls official OCR approval.

[Transaction binding](apps/api/src/auth/factory-principal.ts) · [Signed scope migration](apps/api/migrations/037_signed_factory_scope.sql) · [Restrictive policies](apps/api/scripts/database-factory-isolation.sql)
