-- Pin date-intake source identity without changing original request evidence,
-- commercial terms, current heads or physical reservation protection.
CREATE TABLE eogp.booking_date_change_source_bindings (
 organization_id uuid NOT NULL,booking_id uuid NOT NULL,request_id uuid PRIMARY KEY,
 source_version_id uuid NOT NULL,source_snapshot_id uuid NOT NULL,
 binding_origin text NOT NULL CHECK(binding_origin IN ('legacy_index','reviewed_request')),
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp()
  CHECK(isfinite(registered_at) AND extract(year FROM registered_at) BETWEEN 1 AND 9999),
 FOREIGN KEY(organization_id,booking_id,request_id)
  REFERENCES eogp.booking_date_change_requests(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,source_version_id)
  REFERENCES eogp.booking_commercial_source_versions(organization_id,booking_id,id)
);
ALTER TABLE eogp.booking_date_change_source_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_date_change_source_bindings FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_date_change_source_bindings_owner ON eogp.booking_date_change_source_bindings TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_date_change_source_bindings FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_date_change_source_bindings_append_only BEFORE UPDATE OR DELETE ON eogp.booking_date_change_source_bindings
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

CREATE FUNCTION eogp.guard_booking_date_change_source_binding() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_date_change_requests request
  JOIN eogp.booking_commercial_source_versions version ON version.organization_id=request.organization_id
   AND version.booking_id=request.booking_id AND version.id=NEW.source_version_id
  WHERE request.organization_id=NEW.organization_id AND request.booking_id=NEW.booking_id AND request.id=NEW.request_id
   AND request.source_snapshot_id=NEW.source_snapshot_id AND version.initial_snapshot_id=NEW.source_snapshot_id
   AND version.version_number=1 AND version.source_kind='initial_snapshot') THEN
  RAISE EXCEPTION 'date request source binding must retain its exact original snapshot' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER booking_date_change_source_binding_exact BEFORE INSERT ON eogp.booking_date_change_source_bindings
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_date_change_source_binding();
REVOKE ALL ON FUNCTION eogp.guard_booking_date_change_source_binding() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.bind_booking_date_change_source(p_org uuid,p_booking uuid,p_request uuid,p_origin text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE request eogp.booking_date_change_requests%ROWTYPE;version_id uuid;existing eogp.booking_date_change_source_bindings%ROWTYPE;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL OR p_request IS NULL OR p_origin IS NULL OR p_origin NOT IN ('legacy_index','reviewed_request') THEN
  RAISE EXCEPTION 'exact date request source binding is required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN
  RAISE EXCEPTION 'date request source tenant context mismatch' USING ERRCODE='42501';END IF;
 SELECT * INTO STRICT request FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=p_booking AND id=p_request FOR SHARE;
 SELECT version.id INTO version_id FROM eogp.booking_commercial_source_versions version
 JOIN eogp.booking_commercial_source_heads head ON head.organization_id=version.organization_id AND head.booking_id=version.booking_id
  AND head.current_version_id=version.id
 WHERE version.organization_id=p_org AND version.booking_id=p_booking AND version.initial_snapshot_id=request.source_snapshot_id
  AND version.version_number=1 AND version.source_kind='initial_snapshot' FOR SHARE OF version,head;
 IF version_id IS NULL THEN
  IF p_origin='legacy_index' THEN RETURN NULL;END IF;
  RAISE EXCEPTION 'a supported current commercial source is required for date review' USING ERRCODE='55000';
 END IF;
 INSERT INTO eogp.booking_date_change_source_bindings(organization_id,booking_id,request_id,source_version_id,source_snapshot_id,binding_origin)
 VALUES(p_org,p_booking,p_request,version_id,request.source_snapshot_id,p_origin) ON CONFLICT(request_id) DO NOTHING;
 SELECT * INTO STRICT existing FROM eogp.booking_date_change_source_bindings WHERE organization_id=p_org AND booking_id=p_booking AND request_id=p_request;
 IF existing.source_version_id IS DISTINCT FROM version_id OR existing.source_snapshot_id IS DISTINCT FROM request.source_snapshot_id THEN
  RAISE EXCEPTION 'date request source binding differs from recorded evidence' USING ERRCODE='55000';END IF;
 RETURN version_id;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.bind_booking_date_change_source(uuid,uuid,uuid,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.index_booking_date_change_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.bind_booking_date_change_source(NEW.organization_id,NEW.booking_id,NEW.id,'reviewed_request');
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.index_booking_date_change_source() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_date_change_source_binding AFTER INSERT ON eogp.booking_date_change_requests
 FOR EACH ROW EXECUTE FUNCTION eogp.index_booking_date_change_source();

DO $backfill$
DECLARE org uuid;request record;previous_context text:=current_setting('app.organization_id',true);
BEGIN
 FOR org IN SELECT organization_id FROM eogp.platform_admin_organizations ORDER BY organization_id LOOP
  PERFORM set_config('app.organization_id',org::text,true);
  FOR request IN SELECT booking_id,id FROM eogp.booking_date_change_requests WHERE organization_id=org ORDER BY booking_id,id LOOP
   PERFORM eogp.bind_booking_date_change_source(org,request.booking_id,request.id,'legacy_index');
  END LOOP;
 END LOOP;
 PERFORM set_config('app.organization_id',coalesce(previous_context,''),true);
END;
$backfill$;

CREATE OR REPLACE FUNCTION eogp.booking_date_change_source(p_org uuid,p_booking uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE b eogp.booking_records%ROWTYPE;s eogp.booking_confirmed_snapshots%ROWTYPE;
 v_spaces integer;v_resources integer;v_blocks jsonb;v_min timestamptz;v_timezone text;v_safe boolean;v_eligible boolean;
 v_now timestamptz:=clock_timestamp();v_data jsonb;v_hash text;v_commercial_source uuid;
BEGIN
 SELECT * INTO STRICT b FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking;
 SELECT snapshot.* INTO s FROM eogp.booking_confirmed_snapshots snapshot JOIN eogp.booking_offer_revisions offer
  ON offer.organization_id=snapshot.organization_id AND offer.id=snapshot.offer_revision_id AND offer.state='accepted'
 WHERE snapshot.organization_id=p_org AND snapshot.booking_id=p_booking AND snapshot.offer_revision_id=b.source_offer_revision_id;
 SELECT count(*) INTO v_spaces FROM eogp.venue_space_time_blocks WHERE organization_id=p_org AND booking_id=p_booking AND status='confirmed';
 SELECT count(*) INTO v_resources FROM eogp.resource_reservations WHERE organization_id=p_org AND booking_id=p_booking AND status='confirmed';
 WITH source_spaces AS (
  SELECT * FROM eogp.venue_space_time_blocks WHERE organization_id=p_org AND booking_id=p_booking AND status='confirmed' ORDER BY id LIMIT 51
 ),source_resources AS (
  SELECT * FROM eogp.resource_reservations WHERE organization_id=p_org AND booking_id=p_booking AND status='confirmed' ORDER BY id LIMIT 101
 ),blocks AS (
  SELECT 'space' AS kind,r.id,jsonb_build_object('sourceKind','space','sourceReservationId',r.id,'sourceSpaceBlockId',r.id,'sourceResourceReservationId',NULL,
   'venueSpaceId',space.id,'resourcePoolId',NULL,'resourceUnitId',NULL,'quantity',NULL,
   'label',venue.name||' — '||space.name||' ('||space.code||')','timezoneName',venue.timezone_name,
   'originalStartsAt',r.starts_at,'originalEndsAt',r.ends_at,
   'supported',space.status='active' AND venue.status='active' AND space.parent_space_id IS NULL
    AND NOT EXISTS(SELECT 1 FROM eogp.venue_spaces child WHERE child.organization_id=p_org AND child.parent_space_id=space.id)) AS payload
  FROM source_spaces r JOIN eogp.venue_spaces space ON space.organization_id=r.organization_id AND space.id=r.venue_space_id
  JOIN eogp.venues venue ON venue.organization_id=space.organization_id AND venue.id=space.venue_id
  UNION ALL
  SELECT 'resource',r.id,jsonb_build_object('sourceKind','resource','sourceReservationId',r.id,'sourceSpaceBlockId',NULL,'sourceResourceReservationId',r.id,
   'venueSpaceId',NULL,'resourcePoolId',pool.id,'resourceUnitId',unit.id,'quantity',r.quantity,
   'label',coalesce(line.label_snapshot,type.name)||CASE WHEN unit.id IS NULL THEN '' ELSE ' ['||unit.unit_code||']' END,
   'timezoneName',venue.timezone_name,'originalStartsAt',r.starts_at,'originalEndsAt',r.ends_at,'poolCapacity',pool.capacity,
   'supported',pool.status='active' AND venue.status='active' AND type.reservable AND (unit.id IS NULL OR unit.status='available'))
  FROM source_resources r LEFT JOIN eogp.resource_units unit ON unit.organization_id=r.organization_id AND unit.id=r.resource_unit_id
  JOIN eogp.resource_pools pool ON pool.organization_id=r.organization_id AND pool.id=coalesce(r.resource_pool_id,unit.resource_pool_id)
  JOIN eogp.resource_types type ON type.organization_id=pool.organization_id AND type.id=pool.resource_type_id
  JOIN eogp.venues venue ON venue.organization_id=pool.organization_id AND venue.id=pool.venue_id
  LEFT JOIN eogp.booking_resource_lines line ON line.organization_id=r.organization_id AND line.id=r.booking_resource_line_id AND line.booking_id=r.booking_id
 ) SELECT coalesce(jsonb_agg(payload ORDER BY kind,id),'[]'::jsonb) INTO v_blocks FROM blocks;
 SELECT min((item->>'originalStartsAt')::timestamptz),coalesce(bool_and(
   isfinite((item->>'originalStartsAt')::timestamptz) AND isfinite((item->>'originalEndsAt')::timestamptz)
   AND extract(year FROM (item->>'originalStartsAt')::timestamptz) BETWEEN 1 AND 9999
   AND extract(year FROM (item->>'originalEndsAt')::timestamptz) BETWEEN 1 AND 9999
   AND EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=item->>'timezoneName' AND name!~'^(posix/|right/|localtime$|Factory$)')),false),
   coalesce(bool_and((item->>'supported')::boolean),false)
 INTO v_min,v_safe,v_eligible FROM jsonb_array_elements(v_blocks) item;
 SELECT item->>'timezoneName' INTO v_timezone FROM jsonb_array_elements(v_blocks) item ORDER BY (item->>'originalStartsAt')::timestamptz,item->>'sourceKind',item->>'sourceReservationId' LIMIT 1;
 v_eligible:=v_eligible AND v_safe AND b.status='confirmed' AND s.id IS NOT NULL AND v_min>v_now
  AND v_spaces+v_resources>0 AND v_spaces<=50 AND v_resources<=100 AND jsonb_array_length(v_blocks)=v_spaces+v_resources;
 v_data:=jsonb_build_object('booking',to_jsonb(b),'sourceSnapshotId',s.id,'sourceSnapshotHash',s.snapshot_sha256,'spaces',v_spaces,'resources',v_resources,
  'supported',v_eligible,'safeTimeProjection',v_safe,'blocks',v_blocks);
 v_hash:=encode(sha256(convert_to(v_data::text,'UTF8')),'hex');
 -- Preserve the original material fingerprint for historical comparisons.
 -- Bind new review separately to the supported current commercial identity.
 SELECT version.id INTO v_commercial_source
 FROM eogp.booking_commercial_source_heads head
 JOIN eogp.booking_commercial_source_versions version ON version.organization_id=head.organization_id
  AND version.booking_id=head.booking_id AND version.id=head.current_version_id
 WHERE head.organization_id=p_org AND head.booking_id=p_booking
  AND version.version_number=1 AND version.source_kind='initial_snapshot'
  AND version.initial_snapshot_id=s.id AND version.offer_revision_id=b.source_offer_revision_id
 FOR SHARE OF head,version;
 v_eligible:=v_eligible AND v_commercial_source IS NOT NULL;
 RETURN jsonb_build_object('commercialSourceVersionId',v_commercial_source,'sourceData',v_data,'sourceFingerprint',v_hash,'bookingId',b.id,'bookingCode',b.booking_code,'bookingRevision',b.revision_number,
  'bookingStatus',b.status,'sourceSnapshotId',s.id,'spaceCount',v_spaces,'resourceCount',v_resources,
  'referenceStartsAt',CASE WHEN v_safe THEN v_min END,'referenceTimezone',CASE WHEN v_safe THEN v_timezone END,'supported',v_eligible,'safeTimeProjection',v_safe,'blocks',v_blocks);
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.booking_date_change_review_hash(p_actor uuid,p_source jsonb,p_target jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT encode(sha256(convert_to(jsonb_build_object('version',2,'commercialSourceVersionId',p_source->'commercialSourceVersionId','actor',p_actor,'sourceFingerprint',p_source->>'sourceFingerprint','target',p_target)::text,'UTF8')),'hex');
$function$;

CREATE OR REPLACE FUNCTION eogp.read_booking_date_change_context(p_org uuid,p_booking uuid,p_actor uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE v_source jsonb;v_history jsonb;
BEGIN
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 IF p_booking IS NULL OR coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid booking date-change context' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 v_source:=eogp.booking_date_change_source(p_org,p_booking);
 SELECT coalesce(jsonb_agg(jsonb_build_object('requestId',r.id,'recordedAt',r.recorded_at,'status','recorded',
  'sourceBookingRevision',r.source_booking_revision,'sourceReferenceStartsAt',r.source_reference_starts_at,
  'proposedReferenceStartsAt',r.proposed_reference_starts_at,'blockCount',r.block_count,
  'sourceChanged',r.source_fingerprint IS DISTINCT FROM v_source->>'sourceFingerprint'
   OR EXISTS(SELECT 1 FROM eogp.booking_date_change_source_bindings binding
    WHERE binding.organization_id=r.organization_id AND binding.booking_id=r.booking_id AND binding.request_id=r.id
     AND binding.source_version_id IS DISTINCT FROM (v_source->>'commercialSourceVersionId')::uuid)) ORDER BY r.recorded_at DESC,r.id),'[]'::jsonb) INTO v_history
 FROM(SELECT * FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=p_booking ORDER BY recorded_at DESC,id LIMIT 51 OFFSET p_offset) r;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 RETURN jsonb_build_object('bookingId',p_booking,'bookingCode',v_source->>'bookingCode','bookingStatus',v_source->>'bookingStatus',
  'bookingRevision',(v_source->>'bookingRevision')::integer,'canPrepare',(v_source->>'supported')::boolean,
  'referenceStartsAt',v_source->'referenceStartsAt','referenceTimezone',v_source->'referenceTimezone',
  'blocks',CASE WHEN (v_source->>'safeTimeProjection')::boolean AND (v_source->>'spaceCount')::integer<=50 AND (v_source->>'resourceCount')::integer<=100 THEN eogp.booking_date_change_block_projection(v_source->'blocks') ELSE '[]'::jsonb END,
  'requests',CASE WHEN jsonb_array_length(v_history)>50 THEN v_history-50 ELSE v_history END,
  'nextOffset',CASE WHEN jsonb_array_length(v_history)>50 AND p_offset<=99950 THEN p_offset+50 END);
END;
$function$;
