# PR-05F5 identity authority audit

## PR-05F4 starting boundary

NestJS validates bearer tokens through the existing Supabase Auth user endpoint. The authenticated subject comes from that response. The guard then checks active tenant and factory membership and resolves the administrator or owner role. The legacy development header shortcut is a separate authority. Mobile review has its own Supabase verification and requires matching production and review memberships.

The PostgreSQL service logins authenticate the component, while SQL actor UUIDs in PR-05F4 are arguments from that component. An active membership check proves a relationship between the submitted UUID and factory. It cannot establish which authenticated user requested a SQL operation. Raw service login access also bypasses NestJS route conditions. The earlier reporting fixture showed both factories visible to one raw read login.

Owner Assistant first resolves the linked WhatsApp session and rechecks the owner membership. Analytics, production reports and execution history use NestJS scope. A report download is scoped again to the authenticated requester and factory. FastAPI held an internal HTTP token that authorized a media read by known object key. PostgreSQL had no request-identity proof joining these trust boundaries.

Existing administrator and owner permissions come from explicit factory memberships. The repository contains no independent all-factory administrator entitlement. Multi-factory administrators and owners must retain explicit assignments.

[HTTP access guard](apps/api/src/auth/access.guard.ts) · [Supabase Auth](apps/api/src/auth/supabase-auth.service.ts) · [PR-05F4 audit](PR05F4_FINAL_AUDIT.md)
