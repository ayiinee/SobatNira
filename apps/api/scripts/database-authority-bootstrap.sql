-- Run as the database provisioning administrator in a dedicated SobatNira database.
-- Group roles carry privileges. Provision distinct LOGIN identities separately.
BEGIN;
DO $bootstrap$
DECLARE group_name text;
BEGIN
  FOREACH group_name IN ARRAY ARRAY['sobatnira_deploy','sobatnira_app','sobatnira_ocr','sobatnira_reporting',
    'sobatnira_cutover_authority'] LOOP
    IF to_regrole(group_name) IS NULL THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', group_name);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=group_name
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolcanlogin)) THEN
      RAISE EXCEPTION 'Unexpected attributes for SobatNira group %', group_name;
    END IF;
  END LOOP;
  EXECUTE format('REVOKE CONNECT,TEMPORARY,CREATE ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO sobatnira_app,sobatnira_ocr,sobatnira_reporting,sobatnira_deploy,sobatnira_cutover_authority', current_database());
  -- The frozen initial business migration creates pgcrypto and names its schema.
  EXECUTE format('GRANT CREATE ON DATABASE %I TO sobatnira_deploy', current_database());
END
$bootstrap$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC,sobatnira_app,sobatnira_ocr,sobatnira_reporting;
GRANT USAGE,CREATE ON SCHEMA public TO sobatnira_deploy;
GRANT USAGE ON SCHEMA public TO sobatnira_app,sobatnira_ocr;
GRANT USAGE ON SCHEMA auth TO sobatnira_deploy;
GRANT REFERENCES (id) ON auth.users TO sobatnira_deploy;
GRANT SELECT (id,email) ON auth.users TO sobatnira_deploy;
CREATE SCHEMA IF NOT EXISTS sobatnira AUTHORIZATION sobatnira_deploy;
DO $ownership$
BEGIN
  IF (SELECT nspowner FROM pg_namespace WHERE nspname='sobatnira') <> 'sobatnira_deploy'::regrole THEN
    RAISE EXCEPTION 'Transfer existing SobatNira ownership under a separate reviewed rollout before applying this profile';
  END IF;
END
$ownership$;
ALTER DEFAULT PRIVILEGES FOR ROLE sobatnira_deploy REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
COMMIT;
