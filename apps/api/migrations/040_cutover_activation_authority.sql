-- Cutover activation authority.
-- The activation runner verifies the Ed25519 inventory and approval signatures. This schema records
-- which trust policy is enrolled for a cohort and which approval has been consumed, so one approval
-- can activate at most once. The read-only preflights never touch this schema.
CREATE SCHEMA sobatnira_control;
REVOKE ALL ON SCHEMA sobatnira_control FROM PUBLIC;

-- Written by the deployment owner (the migration authority), never by the activation runner.
CREATE TABLE sobatnira_control.cutover_trust_enrollments (
  trust_sha256 text PRIMARY KEY CHECK (trust_sha256 ~ '^[a-f0-9]{64}$'),
  target text NOT NULL CHECK (target IN ('fixture', 'staging')),
  environment text NOT NULL CHECK (environment ~* '^[a-z0-9][a-z0-9_.:-]{0,79}$'),
  cohort text NOT NULL CHECK (cohort ~* '^[a-z0-9][a-z0-9_.:-]{0,79}$'),
  database_fingerprint text NOT NULL CHECK (database_fingerprint ~ '^[a-f0-9]{64}$'),
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX cutover_trust_one_active
  ON sobatnira_control.cutover_trust_enrollments (target, environment, cohort) WHERE revoked_at IS NULL;

CREATE TABLE sobatnira_control.cutover_activations (
  activation_id uuid PRIMARY KEY,
  approval_id uuid NOT NULL,
  approval_sha256 text NOT NULL CHECK (approval_sha256 ~ '^[a-f0-9]{64}$'),
  inventory_sha256 text NOT NULL CHECK (inventory_sha256 ~ '^[a-f0-9]{64}$'),
  trust_sha256 text NOT NULL REFERENCES sobatnira_control.cutover_trust_enrollments (trust_sha256),
  target text NOT NULL,
  environment text NOT NULL,
  cohort text NOT NULL,
  database_fingerprint text NOT NULL,
  artifact text NOT NULL CHECK (artifact ~ '^sha256:[a-f0-9]{64}$'),
  runner text NOT NULL CHECK (runner ~* '^[a-z0-9][a-z0-9_.:-]{0,79}$'),
  state text NOT NULL CHECK (state IN ('CONSUMED', 'ACTIVATED', 'ABANDONED')),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  CONSTRAINT cutover_activation_finish CHECK ((state = 'CONSUMED') = (finished_at IS NULL)),
  CONSTRAINT cutover_activation_approval_once UNIQUE (approval_id),
  CONSTRAINT cutover_activation_evidence_once UNIQUE (approval_sha256)
);
-- One open activation per cohort: concurrent runners with different approvals cannot both proceed.
CREATE UNIQUE INDEX cutover_activation_one_open
  ON sobatnira_control.cutover_activations (target, environment, cohort) WHERE state = 'CONSUMED';

-- An open activation that outlives its approval is abandoned. A new approval is then required.
CREATE FUNCTION sobatnira_control.cutover_abandon_expired() RETURNS void
LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  UPDATE sobatnira_control.cutover_activations SET state = 'ABANDONED', finished_at = clock_timestamp()
  WHERE state = 'CONSUMED' AND expires_at <= clock_timestamp();
$$;

-- Returns CONSUMED or ACTIVATED (including an idempotent retry of the same activation), or a refusal code.
CREATE FUNCTION sobatnira_control.cutover_consume(
  p_activation uuid, p_approval uuid, p_approval_sha256 text, p_inventory_sha256 text, p_trust_sha256 text,
  p_target text, p_environment text, p_cohort text, p_database_fingerprint text, p_artifact text,
  p_runner text, p_expires_at timestamptz) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  existing sobatnira_control.cutover_activations;
  attempt int;
BEGIN
  PERFORM sobatnira_control.cutover_abandon_expired();
  IF p_activation IS NULL OR p_approval IS NULL OR p_expires_at IS NULL THEN RETURN 'INVALID_REQUEST'; END IF;
  IF p_expires_at <= clock_timestamp() THEN RETURN 'APPROVAL_EXPIRED'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM sobatnira_control.cutover_trust_enrollments e
    WHERE e.trust_sha256 = p_trust_sha256 AND e.revoked_at IS NULL
      AND (e.target, e.environment, e.cohort, e.database_fingerprint)
        = (p_target, p_environment, p_cohort, p_database_fingerprint)
  ) THEN RETURN 'TRUST_NOT_ENROLLED'; END IF;

  FOR attempt IN 1..2 LOOP
    SELECT * INTO existing FROM sobatnira_control.cutover_activations a
    WHERE a.activation_id = p_activation FOR UPDATE;
    IF FOUND THEN
      IF (existing.approval_id, existing.approval_sha256, existing.runner) = (p_approval, p_approval_sha256, p_runner)
        AND existing.state IN ('CONSUMED', 'ACTIVATED') THEN
        RETURN existing.state;
      END IF;
      RETURN CASE WHEN existing.state = 'ABANDONED' THEN 'ACTIVATION_EXPIRED' ELSE 'APPROVAL_CONSUMED' END;
    END IF;
    IF EXISTS (SELECT 1 FROM sobatnira_control.cutover_activations a
      WHERE a.approval_id = p_approval OR a.approval_sha256 = p_approval_sha256) THEN
      RETURN 'APPROVAL_CONSUMED';
    END IF;
    BEGIN
      INSERT INTO sobatnira_control.cutover_activations (activation_id, approval_id, approval_sha256,
        inventory_sha256, trust_sha256, target, environment, cohort, database_fingerprint, artifact, runner,
        state, expires_at)
      VALUES (p_activation, p_approval, p_approval_sha256, p_inventory_sha256, p_trust_sha256, p_target,
        p_environment, p_cohort, p_database_fingerprint, p_artifact, p_runner, 'CONSUMED', p_expires_at);
      RETURN 'CONSUMED';
    EXCEPTION WHEN unique_violation THEN
      -- A concurrent runner committed first. Re-read once so a retry of the same activation stays idempotent.
      IF attempt = 2 THEN RETURN 'APPROVAL_CONSUMED'; END IF;
      IF NOT EXISTS (SELECT 1 FROM sobatnira_control.cutover_activations a
        WHERE a.activation_id = p_activation OR a.approval_id = p_approval OR a.approval_sha256 = p_approval_sha256) THEN
        RETURN 'COHORT_BUSY';
      END IF;
    END;
  END LOOP;
  RETURN 'APPROVAL_CONSUMED';
END $$;

-- Marks a consumed approval as activated after the deployment started the cohort.
CREATE FUNCTION sobatnira_control.cutover_confirm(p_activation uuid, p_runner text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE existing sobatnira_control.cutover_activations;
BEGIN
  PERFORM sobatnira_control.cutover_abandon_expired();
  SELECT * INTO existing FROM sobatnira_control.cutover_activations a
  WHERE a.activation_id = p_activation FOR UPDATE;
  IF NOT FOUND THEN RETURN 'UNKNOWN_ACTIVATION'; END IF;
  IF existing.runner IS DISTINCT FROM p_runner THEN RETURN 'RUNNER_MISMATCH'; END IF;
  IF existing.state = 'ACTIVATED' THEN RETURN 'ACTIVATED'; END IF;
  IF existing.state = 'ABANDONED' THEN RETURN 'ACTIVATION_EXPIRED'; END IF;
  UPDATE sobatnira_control.cutover_activations SET state = 'ACTIVATED', finished_at = clock_timestamp()
  WHERE activation_id = p_activation;
  RETURN 'ACTIVATED';
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA sobatnira_control FROM PUBLIC;
REVOKE ALL ON FUNCTION sobatnira_control.cutover_abandon_expired() FROM PUBLIC;
REVOKE ALL ON FUNCTION sobatnira_control.cutover_consume(uuid, uuid, text, text, text, text, text, text, text, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION sobatnira_control.cutover_confirm(uuid, text) FROM PUBLIC;

DO $grants$
BEGIN
  IF to_regrole('sobatnira_cutover_authority') IS NOT NULL THEN
    GRANT USAGE ON SCHEMA sobatnira_control TO sobatnira_cutover_authority;
    GRANT EXECUTE ON FUNCTION sobatnira_control.cutover_consume(uuid, uuid, text, text, text, text, text, text, text, text, text, timestamptz),
      sobatnira_control.cutover_confirm(uuid, text) TO sobatnira_cutover_authority;
  END IF;
END
$grants$;
