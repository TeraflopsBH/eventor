-- Record source observations without rewriting historical requests or
-- credentials. Only exact legacy effect evidence is eligible for backfill.
ALTER TABLE eogp.booking_cancellation_effects ADD CONSTRAINT booking_cancellation_effect_source_scope UNIQUE(organization_id,booking_id,id);

CREATE TABLE eogp.booking_cancellation_request_sources (
 organization_id uuid NOT NULL,booking_id uuid NOT NULL,request_id uuid PRIMARY KEY,
 observed_source_version_id uuid NOT NULL,basis text NOT NULL CHECK(basis IN ('insert_observed')),
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp()
  CHECK(isfinite(registered_at) AND extract(year FROM registered_at) BETWEEN 1 AND 9999),
 FOREIGN KEY(organization_id,booking_id,request_id) REFERENCES eogp.booking_cancellation_requests(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,observed_source_version_id) REFERENCES eogp.booking_commercial_source_versions(organization_id,booking_id,id)
);
ALTER TABLE eogp.booking_cancellation_request_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_cancellation_request_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_cancellation_request_sources_owner ON eogp.booking_cancellation_request_sources TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_cancellation_request_sources FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_cancellation_request_sources_append_only BEFORE UPDATE OR DELETE ON eogp.booking_cancellation_request_sources
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

CREATE TABLE eogp.booking_cancellation_effect_sources (
 organization_id uuid NOT NULL,booking_id uuid NOT NULL,effect_id uuid PRIMARY KEY,
 observed_source_version_id uuid NOT NULL,basis text NOT NULL CHECK(basis IN ('insert_observed','legacy_effect_match')),
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp()
  CHECK(isfinite(registered_at) AND extract(year FROM registered_at) BETWEEN 1 AND 9999),
 FOREIGN KEY(organization_id,booking_id,effect_id) REFERENCES eogp.booking_cancellation_effects(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,observed_source_version_id) REFERENCES eogp.booking_commercial_source_versions(organization_id,booking_id,id)
);
ALTER TABLE eogp.booking_cancellation_effect_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_cancellation_effect_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_cancellation_effect_sources_owner ON eogp.booking_cancellation_effect_sources TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_cancellation_effect_sources FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_cancellation_effect_sources_append_only BEFORE UPDATE OR DELETE ON eogp.booking_cancellation_effect_sources
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

CREATE TABLE eogp.booking_cancellation_capability_sources (
 organization_id uuid NOT NULL,booking_id uuid NOT NULL,capability_id uuid PRIMARY KEY,
 observed_source_version_id uuid NOT NULL,basis text NOT NULL CHECK(basis IN ('insert_observed')),
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp()
  CHECK(isfinite(registered_at) AND extract(year FROM registered_at) BETWEEN 1 AND 9999),
 FOREIGN KEY(organization_id,booking_id,capability_id) REFERENCES eogp.external_action_capabilities(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,observed_source_version_id) REFERENCES eogp.booking_commercial_source_versions(organization_id,booking_id,id)
);
ALTER TABLE eogp.booking_cancellation_capability_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_cancellation_capability_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_cancellation_capability_sources_owner ON eogp.booking_cancellation_capability_sources TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_cancellation_capability_sources FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_cancellation_capability_sources_append_only BEFORE UPDATE OR DELETE ON eogp.booking_cancellation_capability_sources
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();


CREATE FUNCTION eogp.lock_initial_booking_source_for_registration(p_org uuid,p_booking uuid)
RETURNS eogp.booking_commercial_source_versions LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE v eogp.booking_commercial_source_versions%ROWTYPE;offer_id uuid;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL THEN RAISE EXCEPTION 'exact source registration scope is required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'source registration tenant mismatch' USING ERRCODE='42501';END IF;
 SELECT source_offer_revision_id INTO offer_id FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'source registration booking is missing' USING ERRCODE='23503';END IF;
 SELECT version.* INTO v FROM eogp.booking_commercial_source_heads head
 JOIN eogp.booking_commercial_source_versions version ON version.organization_id=head.organization_id AND version.booking_id=head.booking_id AND version.id=head.current_version_id
 WHERE head.organization_id=p_org AND head.booking_id=p_booking FOR SHARE OF head,version;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF v.version_number<>1 OR v.source_kind<>'initial_snapshot' THEN
  RAISE EXCEPTION 'this source kind requires an explicit registration adapter' USING ERRCODE='55000';END IF;
 IF v.offer_revision_id IS DISTINCT FROM offer_id OR NOT EXISTS(
  SELECT 1 FROM eogp.booking_confirmed_snapshots s WHERE s.organization_id=p_org AND s.booking_id=p_booking AND s.id=v.initial_snapshot_id AND s.offer_revision_id=v.offer_revision_id
 ) THEN RETURN NULL;END IF;
 RETURN v;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.lock_initial_booking_source_for_registration(uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.guard_booking_cancellation_source_record() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE v eogp.booking_commercial_source_versions%ROWTYPE;valid boolean;
BEGIN
 IF TG_TABLE_SCHEMA<>'eogp' THEN RAISE EXCEPTION 'unsupported source record table' USING ERRCODE='22023';END IF;
 v:=eogp.lock_initial_booking_source_for_registration(NEW.organization_id,NEW.booking_id);
 IF v.id IS DISTINCT FROM NEW.observed_source_version_id THEN RAISE EXCEPTION 'source registration must retain the supported exact source' USING ERRCODE='23514';END IF;
 IF NEW.basis='insert_observed' AND pg_trigger_depth()<2 THEN
  RAISE EXCEPTION 'insert observation requires the owning parent insertion' USING ERRCODE='23514';END IF;
 IF TG_TABLE_NAME='booking_cancellation_request_sources' THEN
  valid:=NEW.basis='insert_observed' AND EXISTS(SELECT 1 FROM eogp.booking_cancellation_requests r WHERE r.organization_id=NEW.organization_id AND r.booking_id=NEW.booking_id AND r.id=NEW.request_id);
 ELSIF TG_TABLE_NAME='booking_cancellation_capability_sources' THEN
  valid:=NEW.basis='insert_observed' AND EXISTS(SELECT 1 FROM eogp.external_action_capabilities c WHERE c.organization_id=NEW.organization_id AND c.booking_id=NEW.booking_id AND c.id=NEW.capability_id AND c.action_code IN ('booking_cancellation_request','booking_cancellation_status'));
 ELSIF TG_TABLE_NAME='booking_cancellation_effect_sources' THEN
  valid:=NEW.basis IN ('insert_observed','legacy_effect_match') AND EXISTS(
   SELECT 1 FROM eogp.booking_cancellation_effects effect JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=effect.organization_id AND s.booking_id=effect.booking_id AND s.id=v.initial_snapshot_id
   WHERE effect.organization_id=NEW.organization_id AND effect.booking_id=NEW.booking_id AND effect.id=NEW.effect_id
    AND effect.policy_revision_id=s.cancellation_policy_revision_id
    AND (effect.commercial_consequence_snapshot->'confirmedPriceSnapshot')::text IS NOT DISTINCT FROM s.price_snapshot::text);
 ELSE RAISE EXCEPTION 'unsupported source record table' USING ERRCODE='22023';
 END IF;
 IF NOT coalesce(valid,false) THEN RAISE EXCEPTION 'source record does not match its exact parent evidence' USING ERRCODE='23514';END IF;
 NEW.registered_at:=clock_timestamp();
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.guard_booking_cancellation_source_record() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE TRIGGER booking_cancellation_request_sources_exact BEFORE INSERT ON eogp.booking_cancellation_request_sources
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_cancellation_source_record();

CREATE TRIGGER booking_cancellation_effect_sources_exact BEFORE INSERT ON eogp.booking_cancellation_effect_sources
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_cancellation_source_record();

CREATE TRIGGER booking_cancellation_capability_sources_exact BEFORE INSERT ON eogp.booking_cancellation_capability_sources
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_cancellation_source_record();


CREATE FUNCTION eogp.register_booking_cancellation_source_record(p_org uuid,p_booking uuid,p_kind text,p_id uuid,p_basis text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE v eogp.booking_commercial_source_versions%ROWTYPE;existing uuid;valid boolean;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL OR p_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('request','effect','capability')
  OR p_basis IS NULL OR p_basis NOT IN ('insert_observed','legacy_effect_match') OR (p_basis='legacy_effect_match' AND p_kind<>'effect') THEN
  RAISE EXCEPTION 'exact source registration kind and evidence are required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'source registration tenant mismatch' USING ERRCODE='42501';END IF;
 CASE p_kind
 WHEN 'request' THEN SELECT observed_source_version_id INTO existing FROM eogp.booking_cancellation_request_sources WHERE organization_id=p_org AND booking_id=p_booking AND request_id=p_id;
 WHEN 'effect' THEN SELECT observed_source_version_id INTO existing FROM eogp.booking_cancellation_effect_sources WHERE organization_id=p_org AND booking_id=p_booking AND effect_id=p_id;
 WHEN 'capability' THEN SELECT observed_source_version_id INTO existing FROM eogp.booking_cancellation_capability_sources WHERE organization_id=p_org AND booking_id=p_booking AND capability_id=p_id;
 END CASE;
 IF existing IS NOT NULL THEN RETURN existing;END IF;
 IF p_basis='insert_observed' AND pg_trigger_depth()=0 THEN RAISE EXCEPTION 'historical insertion provenance cannot be fabricated' USING ERRCODE='55000';END IF;
 v:=eogp.lock_initial_booking_source_for_registration(p_org,p_booking);
 IF v.id IS NULL THEN RETURN NULL;END IF;
 IF p_kind='effect' THEN
  SELECT EXISTS(SELECT 1 FROM eogp.booking_cancellation_effects effect JOIN eogp.booking_confirmed_snapshots s
   ON s.organization_id=effect.organization_id AND s.booking_id=effect.booking_id AND s.id=v.initial_snapshot_id
   WHERE effect.organization_id=p_org AND effect.booking_id=p_booking AND effect.id=p_id AND effect.policy_revision_id=s.cancellation_policy_revision_id
    AND (effect.commercial_consequence_snapshot->'confirmedPriceSnapshot')::text IS NOT DISTINCT FROM s.price_snapshot::text) INTO valid;
  IF NOT valid THEN RETURN NULL;END IF;
  INSERT INTO eogp.booking_cancellation_effect_sources(organization_id,booking_id,effect_id,observed_source_version_id,basis)
  VALUES(p_org,p_booking,p_id,v.id,p_basis) ON CONFLICT(effect_id) DO NOTHING;
  SELECT observed_source_version_id INTO STRICT existing FROM eogp.booking_cancellation_effect_sources WHERE organization_id=p_org AND booking_id=p_booking AND effect_id=p_id;
 ELSIF p_kind='request' THEN
  INSERT INTO eogp.booking_cancellation_request_sources(organization_id,booking_id,request_id,observed_source_version_id,basis)
  VALUES(p_org,p_booking,p_id,v.id,p_basis) ON CONFLICT(request_id) DO NOTHING;
  SELECT observed_source_version_id INTO STRICT existing FROM eogp.booking_cancellation_request_sources WHERE organization_id=p_org AND booking_id=p_booking AND request_id=p_id;
 ELSE
  INSERT INTO eogp.booking_cancellation_capability_sources(organization_id,booking_id,capability_id,observed_source_version_id,basis)
  VALUES(p_org,p_booking,p_id,v.id,p_basis) ON CONFLICT(capability_id) DO NOTHING;
  SELECT observed_source_version_id INTO STRICT existing FROM eogp.booking_cancellation_capability_sources WHERE organization_id=p_org AND booking_id=p_booking AND capability_id=p_id;
 END IF;
 IF existing IS DISTINCT FROM v.id THEN RAISE EXCEPTION 'source registration differs from its immutable evidence' USING ERRCODE='55000';END IF;
 RETURN existing;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.register_booking_cancellation_source_record(uuid,uuid,text,uuid,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.capture_booking_cancellation_source_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE kind text;
BEGIN
 IF TG_TABLE_SCHEMA<>'eogp' THEN RAISE EXCEPTION 'unsupported source record parent' USING ERRCODE='22023';END IF;
 CASE TG_TABLE_NAME
 WHEN 'booking_cancellation_requests' THEN kind:='request';
 WHEN 'booking_cancellation_effects' THEN kind:='effect';
 WHEN 'external_action_capabilities' THEN
  IF NEW.booking_id IS NULL OR NEW.action_code NOT IN ('booking_cancellation_request','booking_cancellation_status') THEN RETURN NEW;END IF;
  kind:='capability';
 ELSE RAISE EXCEPTION 'unsupported source record parent' USING ERRCODE='22023';
 END CASE;
 PERFORM eogp.register_booking_cancellation_source_record(NEW.organization_id,NEW.booking_id,kind,NEW.id,'insert_observed');
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.capture_booking_cancellation_source_record() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_cancellation_request_source_insert AFTER INSERT ON eogp.booking_cancellation_requests FOR EACH ROW EXECUTE FUNCTION eogp.capture_booking_cancellation_source_record();
CREATE TRIGGER booking_cancellation_effect_source_insert AFTER INSERT ON eogp.booking_cancellation_effects FOR EACH ROW EXECUTE FUNCTION eogp.capture_booking_cancellation_source_record();
CREATE TRIGGER booking_cancellation_capability_source_insert AFTER INSERT ON eogp.external_action_capabilities FOR EACH ROW EXECUTE FUNCTION eogp.capture_booking_cancellation_source_record();

-- No request/credential backfill: their historical version was not recorded.
-- Exact effect evidence can be indexed without claiming an earlier review.
DO $backfill$
DECLARE org uuid;effect record;previous_context text:=current_setting('app.organization_id',true);
BEGIN
 FOR org IN SELECT organization_id FROM eogp.platform_admin_organizations ORDER BY organization_id LOOP
  PERFORM set_config('app.organization_id',org::text,true);
  FOR effect IN SELECT booking_id,id FROM eogp.booking_cancellation_effects WHERE organization_id=org ORDER BY booking_id,id LOOP
   PERFORM eogp.register_booking_cancellation_source_record(org,effect.booking_id,'effect',effect.id,'legacy_effect_match');
  END LOOP;
 END LOOP;
 PERFORM set_config('app.organization_id',coalesce(previous_context,''),true);
END;
$backfill$;
