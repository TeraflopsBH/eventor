\set ON_ERROR_STOP on
SET ROLE eventor_owner;
SET app.organization_id='11111111-1111-4111-8111-111111111111';
CREATE TEMP TABLE original_cancellation_evidence AS
SELECT (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_cancellation_requests r) requests,
 (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_cancellation_effects r) effects,
 (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.external_action_capabilities r) capabilities;
DO $test$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_cancellation_effects) THEN RAISE EXCEPTION 'nonempty committed legacy cancellation evidence is required';END IF;
END;$test$;
\! bash scripts/db/migrate.sh
\if :SHELL_ERROR
 \quit 1
\endif
BEGIN;
DO $test$
DECLARE before original_cancellation_evidence%ROWTYPE;effect record;registered jsonb;expected bigint;
BEGIN
 SELECT * INTO STRICT before FROM original_cancellation_evidence;
 IF before.requests IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_cancellation_requests r)
  OR before.effects IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_cancellation_effects r)
  OR before.capabilities IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.external_action_capabilities r) THEN
  RAISE EXCEPTION 'source registration rewrote historical cancellation evidence';END IF;
 IF EXISTS(SELECT 1 FROM eogp.booking_cancellation_request_sources) OR EXISTS(SELECT 1 FROM eogp.booking_cancellation_capability_sources) THEN
  RAISE EXCEPTION 'upgrade invented historical request or credential provenance';END IF;
 SELECT count(*) INTO expected FROM eogp.booking_cancellation_effects e
 JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=e.organization_id AND s.booking_id=e.booking_id
 JOIN eogp.booking_records b ON b.organization_id=s.organization_id AND b.id=s.booking_id AND b.source_offer_revision_id=s.offer_revision_id
 JOIN eogp.booking_commercial_source_versions v ON v.organization_id=s.organization_id AND v.booking_id=s.booking_id AND v.initial_snapshot_id=s.id AND v.offer_revision_id=s.offer_revision_id
 JOIN eogp.booking_commercial_source_heads h ON h.organization_id=v.organization_id AND h.booking_id=v.booking_id AND h.current_version_id=v.id
 WHERE e.policy_revision_id=s.cancellation_policy_revision_id AND v.source_kind='initial_snapshot' AND v.version_number=1
  AND (e.commercial_consequence_snapshot->'confirmedPriceSnapshot')::text IS NOT DISTINCT FROM s.price_snapshot::text;
 IF expected=0 OR expected<>(SELECT count(*) FROM eogp.booking_cancellation_effect_sources)
  OR EXISTS(SELECT 1 FROM eogp.booking_cancellation_effect_sources WHERE basis<>'legacy_effect_match') THEN
  RAISE EXCEPTION 'legacy effect indexing omitted exact evidence or invented newly observed provenance';END IF;
 FOR effect IN SELECT * FROM eogp.booking_cancellation_effect_sources LOOP
  SELECT to_jsonb(r) INTO registered FROM eogp.booking_cancellation_effect_sources r WHERE effect_id=effect.effect_id;
  PERFORM eogp.register_booking_cancellation_source_record(effect.organization_id,effect.booking_id,'effect',effect.effect_id,'legacy_effect_match');
  IF registered IS DISTINCT FROM (SELECT to_jsonb(r) FROM eogp.booking_cancellation_effect_sources r WHERE effect_id=effect.effect_id) THEN
   RAISE EXCEPTION 'idempotent indexing relabelled existing source evidence';END IF;
 END LOOP;
END;$test$;

-- Model an incomplete historical effect only within a rollback savepoint.
-- The production immutability triggers and original evidence are restored.
SAVEPOINT incomplete_legacy_evidence;
ALTER TABLE eogp.booking_cancellation_effect_sources DISABLE TRIGGER USER;
DELETE FROM eogp.booking_cancellation_effect_sources;
ALTER TABLE eogp.booking_cancellation_effects DISABLE TRIGGER USER;
UPDATE eogp.booking_cancellation_effects SET commercial_consequence_snapshot=commercial_consequence_snapshot-'confirmedPriceSnapshot';
DO $test$ DECLARE effect record;BEGIN
 FOR effect IN SELECT * FROM eogp.booking_cancellation_effects LOOP
  IF eogp.register_booking_cancellation_source_record(effect.organization_id,effect.booking_id,'effect',effect.id,'legacy_effect_match') IS NOT NULL THEN
   RAISE EXCEPTION 'incomplete legacy effect acquired an invented source';END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM eogp.booking_cancellation_effect_sources) THEN RAISE EXCEPTION 'incomplete evidence was registered';END IF;
END;$test$;
ROLLBACK TO SAVEPOINT incomplete_legacy_evidence;
ROLLBACK;
