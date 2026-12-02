-- Index the recorded original agreement without changing its meaning or any
-- existing commercial/cancellation/date/capability command. Later versions and
-- head transitions remain unsupported until an explicit successor migration.
CREATE TABLE eogp.booking_commercial_source_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,booking_id uuid NOT NULL,
 version_number integer NOT NULL DEFAULT 1 CHECK(version_number=1),
 source_kind text NOT NULL DEFAULT 'initial_snapshot' CHECK(source_kind='initial_snapshot'),
 initial_snapshot_id uuid NOT NULL,offer_revision_id uuid NOT NULL,
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp()
  CHECK(isfinite(registered_at) AND extract(year FROM registered_at) BETWEEN 1 AND 9999),
 UNIQUE(organization_id,booking_id,id),UNIQUE(organization_id,booking_id,version_number),
 FOREIGN KEY(organization_id,booking_id,initial_snapshot_id)
  REFERENCES eogp.booking_confirmed_snapshots(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,offer_revision_id)
  REFERENCES eogp.booking_offer_revisions(organization_id,id)
);
CREATE TABLE eogp.booking_commercial_source_heads (
 organization_id uuid NOT NULL,booking_id uuid NOT NULL,current_version_id uuid NOT NULL,
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp()
  CHECK(isfinite(registered_at) AND extract(year FROM registered_at) BETWEEN 1 AND 9999),
 PRIMARY KEY(organization_id,booking_id),
 FOREIGN KEY(organization_id,booking_id) REFERENCES eogp.booking_records(organization_id,id),
 FOREIGN KEY(organization_id,booking_id,current_version_id)
  REFERENCES eogp.booking_commercial_source_versions(organization_id,booking_id,id)
);
ALTER TABLE eogp.booking_commercial_source_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_commercial_source_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_commercial_source_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_commercial_source_heads FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_commercial_source_versions_owner ON eogp.booking_commercial_source_versions TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY booking_commercial_source_heads_owner ON eogp.booking_commercial_source_heads TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_commercial_source_versions,eogp.booking_commercial_source_heads FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_commercial_source_versions_append_only BEFORE UPDATE OR DELETE ON eogp.booking_commercial_source_versions
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
CREATE TRIGGER booking_commercial_source_heads_initial_only BEFORE UPDATE OR DELETE ON eogp.booking_commercial_source_heads
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

CREATE FUNCTION eogp.guard_initial_booking_commercial_source() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF NEW.version_number<>1 OR NEW.source_kind<>'initial_snapshot' OR NOT EXISTS(
  SELECT 1 FROM eogp.booking_confirmed_snapshots snapshot
  JOIN eogp.booking_records booking ON booking.organization_id=snapshot.organization_id AND booking.id=snapshot.booking_id
  WHERE snapshot.organization_id=NEW.organization_id AND snapshot.booking_id=NEW.booking_id AND snapshot.id=NEW.initial_snapshot_id
   AND snapshot.offer_revision_id=NEW.offer_revision_id AND booking.source_offer_revision_id=NEW.offer_revision_id
 ) THEN RAISE EXCEPTION 'commercial source must reference the matching recorded initial snapshot' USING ERRCODE='23514';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER booking_commercial_source_exact_initial BEFORE INSERT ON eogp.booking_commercial_source_versions
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_initial_booking_commercial_source();
REVOKE ALL ON FUNCTION eogp.guard_initial_booking_commercial_source() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.initialize_booking_commercial_source(p_org uuid,p_booking uuid,p_snapshot uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE b eogp.booking_records%ROWTYPE;s eogp.booking_confirmed_snapshots%ROWTYPE;
 v eogp.booking_commercial_source_versions%ROWTYPE;v_head uuid;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL OR p_snapshot IS NULL THEN
  RAISE EXCEPTION 'exact initial commercial source is required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN
  RAISE EXCEPTION 'commercial source tenant context mismatch' USING ERRCODE='42501';END IF;
 SELECT * INTO b FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'initial commercial source booking is missing' USING ERRCODE='23503';END IF;
 SELECT * INTO s FROM eogp.booking_confirmed_snapshots WHERE organization_id=p_org AND booking_id=p_booking AND id=p_snapshot FOR SHARE;
 -- Do not manufacture a usable source or change old behavior for inconsistent
 -- legacy imports. Existing original evidence remains untouched.
 IF NOT FOUND OR b.source_offer_revision_id IS DISTINCT FROM s.offer_revision_id THEN RETURN NULL;END IF;
 INSERT INTO eogp.booking_commercial_source_versions(organization_id,booking_id,initial_snapshot_id,offer_revision_id)
 VALUES(p_org,p_booking,s.id,s.offer_revision_id) ON CONFLICT(organization_id,booking_id,version_number) DO NOTHING;
 SELECT * INTO STRICT v FROM eogp.booking_commercial_source_versions
 WHERE organization_id=p_org AND booking_id=p_booking AND version_number=1 FOR SHARE;
 IF v.source_kind<>'initial_snapshot' OR v.initial_snapshot_id IS DISTINCT FROM s.id OR v.offer_revision_id IS DISTINCT FROM s.offer_revision_id THEN
  RAISE EXCEPTION 'recorded initial commercial source differs from its immutable ledger' USING ERRCODE='55000';END IF;
 INSERT INTO eogp.booking_commercial_source_heads(organization_id,booking_id,current_version_id)
 VALUES(p_org,p_booking,v.id) ON CONFLICT(organization_id,booking_id) DO NOTHING;
 SELECT current_version_id INTO STRICT v_head FROM eogp.booking_commercial_source_heads WHERE organization_id=p_org AND booking_id=p_booking FOR SHARE;
 IF v_head IS DISTINCT FROM v.id THEN RAISE EXCEPTION 'commercial source head is not supported' USING ERRCODE='55000';END IF;
 RETURN v.id;
END;
$function$;
CREATE FUNCTION eogp.index_initial_booking_commercial_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.initialize_booking_commercial_source(NEW.organization_id,NEW.booking_id,NEW.id);
 RETURN NEW;
END;
$function$;
CREATE TRIGGER booking_confirmed_snapshot_commercial_source AFTER INSERT ON eogp.booking_confirmed_snapshots
 FOR EACH ROW EXECUTE FUNCTION eogp.index_initial_booking_commercial_source();
REVOKE ALL ON FUNCTION eogp.initialize_booking_commercial_source(uuid,uuid,uuid),eogp.index_initial_booking_commercial_source()
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Force-owner RLS also applies during data migration. Iterate only through the
-- private owner context and restore it. The existing owner-only organization
-- index (187) enumerates tenants without bypassing their forced RLS or
-- publishing a directory; organizations itself is context-filtered.
DO $backfill$
DECLARE v_org uuid;s record;v_previous text:=current_setting('app.organization_id',true);
BEGIN
 FOR v_org IN SELECT organization_id FROM eogp.platform_admin_organizations ORDER BY organization_id LOOP
  PERFORM set_config('app.organization_id',v_org::text,true);
  FOR s IN SELECT booking_id,id FROM eogp.booking_confirmed_snapshots WHERE organization_id=v_org ORDER BY booking_id,id LOOP
   PERFORM eogp.initialize_booking_commercial_source(v_org,s.booking_id,s.id);
  END LOOP;
 END LOOP;
 PERFORM set_config('app.organization_id',coalesce(v_previous,''),true);
END;
$backfill$;

CREATE FUNCTION eogp.read_booking_commercial_source(p_org uuid,p_booking uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE b eogp.booking_records%ROWTYPE;v_found boolean;v_source record;v_price jsonb;v_result jsonb;v_code text;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']::text[]);
 IF p_booking IS NULL THEN RAISE EXCEPTION 'booking is required' USING ERRCODE='22023';END IF;
 SELECT * INTO b FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;v_found:=FOUND;
 PERFORM eogp.assert_booking_commercial_permission(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']::text[]);
 IF NOT v_found THEN RAISE EXCEPTION 'booking not found' USING ERRCODE='P0002';END IF;
 SELECT version.id,version.version_number,version.source_kind,version.initial_snapshot_id,version.offer_revision_id,version.registered_at,
  snapshot.cancellation_policy_revision_id,snapshot.snapshot_sha256,snapshot.created_at source_recorded_at,snapshot.price_snapshot,
  offer.offer_id,offer.draft_revision_id
 INTO v_source
 FROM eogp.booking_commercial_source_heads head
 JOIN eogp.booking_commercial_source_versions version ON version.organization_id=head.organization_id AND version.booking_id=head.booking_id AND version.id=head.current_version_id
 JOIN eogp.booking_confirmed_snapshots snapshot ON snapshot.organization_id=version.organization_id AND snapshot.booking_id=version.booking_id AND snapshot.id=version.initial_snapshot_id
 JOIN eogp.booking_offer_revisions offer ON offer.organization_id=version.organization_id AND offer.id=version.offer_revision_id
 WHERE head.organization_id=p_org AND head.booking_id=p_booking
 FOR SHARE OF head,version,snapshot,offer;
 v_found:=FOUND;
 PERFORM eogp.assert_booking_commercial_permission(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']::text[]);
 v_code:=CASE WHEN length(b.booking_code) BETWEEN 1 AND 80 AND length(btrim(b.booking_code))>0 AND b.booking_code!~'[[:cntrl:]]' THEN b.booking_code END;
 IF v_found THEN
  IF v_source.version_number<>1 OR v_source.source_kind<>'initial_snapshot' OR v_source.offer_revision_id IS DISTINCT FROM b.source_offer_revision_id THEN
   RAISE EXCEPTION 'this commercial source kind requires its own reviewed reader' USING ERRCODE='55000';END IF;
  v_price:=CASE WHEN jsonb_typeof(v_source.price_snapshot)='object'
   AND v_source.price_snapshot->>'currency'~'^[A-Z]{3}$'
   AND length(v_source.price_snapshot->>'subtotal') BETWEEN 1 AND 64 AND v_source.price_snapshot->>'subtotal'~'^-?[0-9]+([.][0-9]+)?$'
   AND length(v_source.price_snapshot->>'taxAmount') BETWEEN 1 AND 64 AND v_source.price_snapshot->>'taxAmount'~'^-?[0-9]+([.][0-9]+)?$'
   AND length(v_source.price_snapshot->>'totalAmount') BETWEEN 1 AND 64 AND v_source.price_snapshot->>'totalAmount'~'^-?[0-9]+([.][0-9]+)?$'
   THEN jsonb_build_object('currency',v_source.price_snapshot->>'currency','subtotal',v_source.price_snapshot->>'subtotal',
    'taxAmount',v_source.price_snapshot->>'taxAmount','totalAmount',v_source.price_snapshot->>'totalAmount') END;
  v_result:=jsonb_build_object('versionId',v_source.id,'versionNumber',v_source.version_number,'sourceKind',v_source.source_kind,
   'initialSnapshotId',v_source.initial_snapshot_id,'offerId',v_source.offer_id,'offerRevisionId',v_source.offer_revision_id,'draftRevisionId',v_source.draft_revision_id,
   'cancellationPolicyRevisionId',v_source.cancellation_policy_revision_id,'snapshotSha256',v_source.snapshot_sha256,
   'ledgerRegisteredAt',v_source.registered_at,'confirmationRecordedAt',CASE WHEN isfinite(v_source.source_recorded_at)
    AND extract(year FROM v_source.source_recorded_at) BETWEEN 1 AND 9999 THEN v_source.source_recorded_at END,'priceSummary',v_price);
 END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.commercial_source.read','booking',p_booking,
  jsonb_build_object('sourceRecorded',v_found,'versionId',CASE WHEN v_found THEN v_source.id END));
 PERFORM eogp.assert_booking_commercial_permission(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']::text[]);
 RETURN jsonb_build_object('bookingId',p_booking,'bookingCode',v_code,'bookingStatus',b.status,'bookingRevision',b.revision_number,'currentSource',v_result);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_commercial_source(uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_booking_commercial_source(uuid,uuid,uuid) TO eventor_runtime;
