-- Record reviewed time-only intentions without changing confirmation, terms,
-- reservations, approvals, communications or financial settlement.
ALTER TABLE eogp.booking_confirmed_snapshots ADD CONSTRAINT booking_confirmed_snapshot_request_scope UNIQUE(organization_id,booking_id,id);
ALTER TABLE eogp.venue_space_time_blocks ADD CONSTRAINT booking_date_space_source_scope UNIQUE(organization_id,booking_id,id);
ALTER TABLE eogp.resource_reservations ADD CONSTRAINT booking_date_resource_source_scope UNIQUE(organization_id,booking_id,id);
CREATE TABLE eogp.booking_date_change_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,booking_id uuid NOT NULL,
 request_schema_version integer NOT NULL DEFAULT 1 CHECK(request_schema_version=1),
 source_snapshot_id uuid NOT NULL,source_booking_revision integer NOT NULL CHECK(source_booking_revision>0),
 booking_code_snapshot text NOT NULL,
 source_reference_starts_at timestamptz NOT NULL CHECK(isfinite(source_reference_starts_at)),
 proposed_reference_starts_at timestamptz NOT NULL CHECK(isfinite(proposed_reference_starts_at)),
 source_fingerprint text NOT NULL CHECK(source_fingerprint~'^[a-f0-9]{64}$'),
 review_fingerprint text NOT NULL CHECK(review_fingerprint~'^[a-f0-9]{64}$'),
 block_count integer NOT NULL CHECK(block_count BETWEEN 1 AND 150),
 reason_ciphertext bytea NOT NULL CHECK(octet_length(reason_ciphertext) BETWEEN 33 AND 8031 AND substring(reason_ciphertext FROM 1 FOR 3)=decode('455631','hex')),
 recorded_by_membership_id uuid NOT NULL,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,booking_id,id),
 CHECK(proposed_reference_starts_at<>source_reference_starts_at),
 FOREIGN KEY(organization_id,booking_id) REFERENCES eogp.booking_records(organization_id,id),
 FOREIGN KEY(organization_id,booking_id,source_snapshot_id) REFERENCES eogp.booking_confirmed_snapshots(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,recorded_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
CREATE TABLE eogp.booking_date_change_blocks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,booking_id uuid NOT NULL,request_id uuid NOT NULL,
 source_space_block_id uuid,source_resource_reservation_id uuid,venue_space_id uuid,resource_pool_id uuid,resource_unit_id uuid,
 label_snapshot text NOT NULL,timezone_name text NOT NULL,quantity integer,
 original_starts_at timestamptz NOT NULL CHECK(isfinite(original_starts_at)),original_ends_at timestamptz NOT NULL CHECK(isfinite(original_ends_at)),
 proposed_starts_at timestamptz NOT NULL CHECK(isfinite(proposed_starts_at)),proposed_ends_at timestamptz NOT NULL CHECK(isfinite(proposed_ends_at)),
 CHECK(original_ends_at>original_starts_at AND proposed_ends_at>proposed_starts_at),
 CHECK((source_space_block_id IS NOT NULL AND source_resource_reservation_id IS NULL AND venue_space_id IS NOT NULL AND resource_pool_id IS NULL AND resource_unit_id IS NULL AND quantity IS NULL)
  OR(source_space_block_id IS NULL AND source_resource_reservation_id IS NOT NULL AND venue_space_id IS NULL AND resource_pool_id IS NOT NULL AND quantity IS NOT NULL AND quantity>0)),
 UNIQUE(organization_id,request_id,source_space_block_id),UNIQUE(organization_id,request_id,source_resource_reservation_id),
 FOREIGN KEY(organization_id,booking_id,request_id) REFERENCES eogp.booking_date_change_requests(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,source_space_block_id) REFERENCES eogp.venue_space_time_blocks(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,source_resource_reservation_id) REFERENCES eogp.resource_reservations(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,venue_space_id) REFERENCES eogp.venue_spaces(organization_id,id),
 FOREIGN KEY(organization_id,resource_pool_id) REFERENCES eogp.resource_pools(organization_id,id),
 FOREIGN KEY(organization_id,resource_unit_id) REFERENCES eogp.resource_units(organization_id,id)
);
ALTER TABLE eogp.booking_date_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_date_change_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_date_change_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_date_change_blocks FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_date_change_requests_owner ON eogp.booking_date_change_requests TO eventor_owner USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY booking_date_change_blocks_owner ON eogp.booking_date_change_blocks TO eventor_owner USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE TRIGGER booking_date_change_requests_append_only BEFORE UPDATE OR DELETE ON eogp.booking_date_change_requests FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
CREATE TRIGGER booking_date_change_blocks_append_only BEFORE UPDATE OR DELETE ON eogp.booking_date_change_blocks FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
REVOKE ALL ON eogp.booking_date_change_requests,eogp.booking_date_change_blocks FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.guard_booking_date_change_block() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE v_start timestamptz;v_end timestamptz;v_space uuid;v_pool uuid;v_unit uuid;v_quantity integer;v_label text;v_timezone text;
BEGIN
 IF NEW.source_space_block_id IS NOT NULL THEN
  SELECT b.starts_at,b.ends_at,b.venue_space_id,v.name||' — '||s.name||' ('||s.code||')',v.timezone_name INTO v_start,v_end,v_space,v_label,v_timezone
  FROM eogp.venue_space_time_blocks b JOIN eogp.venue_spaces s ON s.organization_id=b.organization_id AND s.id=b.venue_space_id
  JOIN eogp.venues v ON v.organization_id=s.organization_id AND v.id=s.venue_id
  WHERE b.organization_id=NEW.organization_id AND b.booking_id=NEW.booking_id AND b.id=NEW.source_space_block_id AND b.status='confirmed';
 ELSE
  SELECT r.starts_at,r.ends_at,p.id,r.resource_unit_id,r.quantity,
   coalesce(l.label_snapshot,t.name)||CASE WHEN u.id IS NULL THEN '' ELSE ' ['||u.unit_code||']' END,v.timezone_name
  INTO v_start,v_end,v_pool,v_unit,v_quantity,v_label,v_timezone
  FROM eogp.resource_reservations r LEFT JOIN eogp.resource_units u ON u.organization_id=r.organization_id AND u.id=r.resource_unit_id
  JOIN eogp.resource_pools p ON p.organization_id=r.organization_id AND p.id=coalesce(r.resource_pool_id,u.resource_pool_id)
  JOIN eogp.resource_types t ON t.organization_id=p.organization_id AND t.id=p.resource_type_id
  JOIN eogp.venues v ON v.organization_id=p.organization_id AND v.id=p.venue_id
  LEFT JOIN eogp.booking_resource_lines l ON l.organization_id=r.organization_id AND l.id=r.booking_resource_line_id AND l.booking_id=r.booking_id
  WHERE r.organization_id=NEW.organization_id AND r.booking_id=NEW.booking_id AND r.id=NEW.source_resource_reservation_id AND r.status='confirmed';
 END IF;
 IF NOT FOUND OR ROW(v_start,v_end,v_space,v_pool,v_unit,v_quantity,v_label,v_timezone) IS DISTINCT FROM
  ROW(NEW.original_starts_at,NEW.original_ends_at,NEW.venue_space_id,NEW.resource_pool_id,NEW.resource_unit_id,NEW.quantity,NEW.label_snapshot,NEW.timezone_name) THEN
  RAISE EXCEPTION 'date-change source facts changed' USING ERRCODE='40001';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER booking_date_change_block_source BEFORE INSERT ON eogp.booking_date_change_blocks FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_date_change_block();
-- Deferred validation runs at COMMIT, after a SECURITY DEFINER command has
-- returned. Keep its reads under the owner tenant RLS without raw runtime ACLs.
CREATE FUNCTION eogp.guard_booking_date_change_complete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE r eogp.booking_date_change_requests%ROWTYPE;n integer;v_min timestamptz;v_valid boolean;v_request uuid;
BEGIN
 IF TG_TABLE_NAME='booking_date_change_requests' THEN v_request:=NEW.id;ELSE v_request:=NEW.request_id;END IF;
 SELECT * INTO STRICT r FROM eogp.booking_date_change_requests WHERE organization_id=NEW.organization_id AND booking_id=NEW.booking_id AND id=v_request;
 SELECT count(*),min(original_starts_at),coalesce(bool_and(proposed_starts_at-original_starts_at=r.proposed_reference_starts_at-r.source_reference_starts_at
  AND proposed_ends_at-original_ends_at=r.proposed_reference_starts_at-r.source_reference_starts_at),false) INTO n,v_min,v_valid
 FROM eogp.booking_date_change_blocks WHERE organization_id=r.organization_id AND booking_id=r.booking_id AND request_id=r.id;
 IF n<>r.block_count OR v_min IS DISTINCT FROM r.source_reference_starts_at OR NOT v_valid THEN RAISE EXCEPTION 'date-change request must retain every reviewed interval and its duration' USING ERRCODE='23514';END IF;
 RETURN NULL;
END;
$function$;
CREATE CONSTRAINT TRIGGER booking_date_change_request_complete AFTER INSERT ON eogp.booking_date_change_requests DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_date_change_complete();
CREATE CONSTRAINT TRIGGER booking_date_change_blocks_complete AFTER INSERT ON eogp.booking_date_change_blocks DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_date_change_complete();
REVOKE ALL ON FUNCTION eogp.guard_booking_date_change_block(),eogp.guard_booking_date_change_complete() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.booking_date_change_source(p_org uuid,p_booking uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE b eogp.booking_records%ROWTYPE;s eogp.booking_confirmed_snapshots%ROWTYPE;
 v_spaces integer;v_resources integer;v_blocks jsonb;v_min timestamptz;v_timezone text;v_safe boolean;v_eligible boolean;
 v_now timestamptz:=clock_timestamp();v_data jsonb;v_hash text;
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
 RETURN jsonb_build_object('sourceData',v_data,'sourceFingerprint',v_hash,'bookingId',b.id,'bookingCode',b.booking_code,'bookingRevision',b.revision_number,
  'bookingStatus',b.status,'sourceSnapshotId',s.id,'spaceCount',v_spaces,'resourceCount',v_resources,
  'referenceStartsAt',CASE WHEN v_safe THEN v_min END,'referenceTimezone',CASE WHEN v_safe THEN v_timezone END,'supported',v_eligible,'safeTimeProjection',v_safe,'blocks',v_blocks);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_date_change_source(uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Private, read-only hypothetical replacement. Callers supply only the source
-- built above; no client allocation IDs or arbitrary exclusions are accepted.
CREATE FUNCTION eogp.booking_date_change_target(p_org uuid,p_booking uuid,p_source jsonb,p_target timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE v_now timestamptz:=clock_timestamp();v_delta interval;v_blocks jsonb;v_reviewed jsonb;v_valid boolean;
BEGIN
 IF p_source->>'bookingId' IS DISTINCT FROM p_booking::text OR p_source#>>'{sourceData,booking,organization_id}' IS DISTINCT FROM p_org::text
  OR NOT coalesce((p_source->>'supported')::boolean,false) THEN
  RAISE EXCEPTION 'booking source requires a new supported review' USING ERRCODE='55000';END IF;
 IF p_target IS NULL OR NOT isfinite(p_target) OR extract(year FROM p_target) NOT BETWEEN 1 AND 9999
  OR p_target<=v_now OR p_target=(p_source->>'referenceStartsAt')::timestamptz THEN
  RAISE EXCEPTION 'a different future reference start is required' USING ERRCODE='22023';END IF;
 v_delta:=p_target-(p_source->>'referenceStartsAt')::timestamptz;
 SELECT jsonb_agg(item||jsonb_build_object('proposedStartsAt',(item->>'originalStartsAt')::timestamptz+v_delta,
  'proposedEndsAt',(item->>'originalEndsAt')::timestamptz+v_delta) ORDER BY item->>'sourceKind',item->>'sourceReservationId')
 INTO v_blocks FROM jsonb_array_elements(p_source->'blocks') item;
 SELECT bool_and(isfinite((item->>'proposedStartsAt')::timestamptz) AND isfinite((item->>'proposedEndsAt')::timestamptz)
  AND extract(year FROM (item->>'proposedStartsAt')::timestamptz) BETWEEN 1 AND 9999
  AND extract(year FROM (item->>'proposedEndsAt')::timestamptz) BETWEEN 1 AND 9999)
 INTO v_valid FROM jsonb_array_elements(v_blocks) item;
 IF NOT coalesce(v_valid,false) THEN RAISE EXCEPTION 'shifted intervals exceed supported timestamp range' USING ERRCODE='22023';END IF;
 WITH targets AS (
  SELECT item,(item->>'proposedStartsAt')::timestamptz AS starts_at,(item->>'proposedEndsAt')::timestamptz AS ends_at,
   (item->>'resourcePoolId')::uuid AS pool_id,(item->>'resourceUnitId')::uuid AS unit_id,
   (item->>'venueSpaceId')::uuid AS space_id,(item->>'quantity')::bigint AS quantity
  FROM jsonb_array_elements(v_blocks) item
 ),checks AS (
  SELECT target.*,CASE WHEN space_id IS NOT NULL THEN NOT EXISTS(
   SELECT 1 FROM eogp.venue_space_time_blocks occupied WHERE occupied.organization_id=p_org
    AND occupied.venue_space_id=target.space_id AND occupied.booking_id IS DISTINCT FROM p_booking
    AND occupied.starts_at<target.ends_at AND occupied.ends_at>target.starts_at
    AND (occupied.status IN ('confirmed','blocked') OR (occupied.status='held' AND occupied.expires_at>v_now))
  ) ELSE
   -- Named units also consume their pool. Check both the unit and the joint
   -- pool peak, including every proposed interval of the source booking.
   (target.unit_id IS NULL OR (NOT EXISTS(
    SELECT 1 FROM eogp.resource_reservations occupied WHERE occupied.organization_id=p_org
     AND occupied.resource_unit_id=target.unit_id AND occupied.booking_id IS DISTINCT FROM p_booking
     AND occupied.starts_at<target.ends_at AND occupied.ends_at>target.starts_at
     AND (occupied.status IN ('confirmed','blocked') OR (occupied.status='held' AND occupied.expires_at>v_now))
   ) AND NOT EXISTS(SELECT 1 FROM targets other WHERE other.unit_id=target.unit_id
     AND other.item->>'sourceReservationId'<>target.item->>'sourceReservationId'
     AND other.starts_at<target.ends_at AND other.ends_at>target.starts_at)))
   AND (SELECT coalesce(max(in_use),0) FROM (
    SELECT sum(delta) OVER(ORDER BY event_at ROWS UNBOUNDED PRECEDING) AS in_use FROM (
     SELECT event_at,sum(delta) AS delta FROM (
      SELECT greatest(occupied.starts_at,target.starts_at) AS event_at,occupied.quantity::bigint AS delta
      FROM eogp.resource_reservations occupied LEFT JOIN eogp.resource_units unit
       ON unit.organization_id=occupied.organization_id AND unit.id=occupied.resource_unit_id
      WHERE occupied.organization_id=p_org AND coalesce(occupied.resource_pool_id,unit.resource_pool_id)=target.pool_id
       AND occupied.booking_id IS DISTINCT FROM p_booking AND occupied.starts_at<target.ends_at AND occupied.ends_at>target.starts_at
       AND (occupied.status IN ('confirmed','blocked') OR (occupied.status='held' AND occupied.expires_at>v_now))
      UNION ALL
      SELECT least(occupied.ends_at,target.ends_at),-occupied.quantity::bigint
      FROM eogp.resource_reservations occupied LEFT JOIN eogp.resource_units unit
       ON unit.organization_id=occupied.organization_id AND unit.id=occupied.resource_unit_id
      WHERE occupied.organization_id=p_org AND coalesce(occupied.resource_pool_id,unit.resource_pool_id)=target.pool_id
       AND occupied.booking_id IS DISTINCT FROM p_booking AND occupied.starts_at<target.ends_at AND occupied.ends_at>target.starts_at
       AND (occupied.status IN ('confirmed','blocked') OR (occupied.status='held' AND occupied.expires_at>v_now))
      UNION ALL SELECT greatest(other.starts_at,target.starts_at),other.quantity FROM targets other
       WHERE other.pool_id=target.pool_id AND other.starts_at<target.ends_at AND other.ends_at>target.starts_at
      UNION ALL SELECT least(other.ends_at,target.ends_at),-other.quantity FROM targets other
       WHERE other.pool_id=target.pool_id AND other.starts_at<target.ends_at AND other.ends_at>target.starts_at
     ) events GROUP BY event_at
    ) grouped
   ) running)<= (target.item->>'poolCapacity')::bigint
  END AS available FROM targets target
 ) SELECT jsonb_agg(item||jsonb_build_object('available',available) ORDER BY item->>'sourceKind',item->>'sourceReservationId'),bool_and(available)
 INTO v_reviewed,v_valid FROM checks;
 RETURN jsonb_build_object('proposedReferenceStartsAt',p_target,'available',v_valid,'blocks',v_reviewed);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_date_change_target(uuid,uuid,jsonb,timestamptz) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.booking_date_change_block_projection(p_blocks jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT coalesce(jsonb_agg(jsonb_build_object('sourceKind',item->>'sourceKind','label',item->>'label','timezoneName',item->>'timezoneName',
  'quantity',item->'quantity','originalStartsAt',item->'originalStartsAt','originalEndsAt',item->'originalEndsAt',
  'proposedStartsAt',item->'proposedStartsAt','proposedEndsAt',item->'proposedEndsAt','available',item->'available') ORDER BY ordinal),'[]'::jsonb)
 FROM jsonb_array_elements(p_blocks) WITH ORDINALITY AS blocks(item,ordinal);
$function$;
CREATE FUNCTION eogp.booking_date_change_review_hash(p_actor uuid,p_source jsonb,p_target jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT encode(sha256(convert_to(jsonb_build_object('version',1,'actor',p_actor,'sourceFingerprint',p_source->>'sourceFingerprint','target',p_target)::text,'UTF8')),'hex');
$function$;
-- Narrow API/replay entry point; keep the older generic predicate private.
CREATE FUNCTION eogp.assert_booking_date_change_permission(p_org uuid,p_booking uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 IF p_booking IS NULL THEN RAISE EXCEPTION 'booking is required' USING ERRCODE='22023';END IF;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_date_change_permission(uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_booking_date_change_permission(uuid,uuid,uuid) TO eventor_runtime;
CREATE FUNCTION eogp.read_booking_date_change_context(p_org uuid,p_booking uuid,p_actor uuid,p_offset integer)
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
  'sourceChanged',r.source_fingerprint IS DISTINCT FROM v_source->>'sourceFingerprint') ORDER BY r.recorded_at DESC,r.id),'[]'::jsonb) INTO v_history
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
CREATE FUNCTION eogp.preview_booking_date_change(p_org uuid,p_booking uuid,p_actor uuid,p_target timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE v_source jsonb;v_target jsonb;
BEGIN
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 IF p_booking IS NULL THEN RAISE EXCEPTION 'booking is required' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 v_source:=eogp.booking_date_change_source(p_org,p_booking);
 v_target:=eogp.booking_date_change_target(p_org,p_booking,v_source,p_target);
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 RETURN jsonb_build_object('bookingId',p_booking,'bookingCode',v_source->>'bookingCode','bookingRevision',(v_source->>'bookingRevision')::integer,
  'sourceReferenceStartsAt',v_source->'referenceStartsAt','proposedReferenceStartsAt',v_target->'proposedReferenceStartsAt',
  'available',(v_target->>'available')::boolean,'blocks',eogp.booking_date_change_block_projection(v_target->'blocks'),
  'reviewFingerprint',eogp.booking_date_change_review_hash(p_actor,v_source,v_target));
END;
$function$;
CREATE FUNCTION eogp.record_booking_date_change(p_org uuid,p_booking uuid,p_actor uuid,p_target timestamptz,p_fingerprint text,p_reason bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE v_source jsonb;v_target jsonb;r eogp.booking_date_change_requests%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 IF p_booking IS NULL OR p_fingerprint IS NULL OR p_fingerprint!~'^[a-f0-9]{64}$'
  OR p_reason IS NULL OR octet_length(p_reason) NOT BETWEEN 33 AND 8031 OR substring(p_reason FROM 1 FOR 3)<>decode('455631','hex') THEN
  RAISE EXCEPTION 'invalid date-change review or encrypted reason' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR UPDATE;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 v_source:=eogp.booking_date_change_source(p_org,p_booking);
 v_target:=eogp.booking_date_change_target(p_org,p_booking,v_source,p_target);
 IF eogp.booking_date_change_review_hash(p_actor,v_source,v_target) IS DISTINCT FROM p_fingerprint THEN
  RAISE EXCEPTION 'date-change review changed' USING ERRCODE='40001';END IF;
 IF NOT (v_target->>'available')::boolean THEN RAISE EXCEPTION 'target intervals are unavailable; a new review is required' USING ERRCODE='55000';END IF;
 INSERT INTO eogp.booking_date_change_requests(organization_id,booking_id,source_snapshot_id,source_booking_revision,booking_code_snapshot,
  source_reference_starts_at,proposed_reference_starts_at,source_fingerprint,review_fingerprint,block_count,reason_ciphertext,recorded_by_membership_id)
 VALUES(p_org,p_booking,(v_source->>'sourceSnapshotId')::uuid,(v_source->>'bookingRevision')::integer,v_source->>'bookingCode',
  (v_source->>'referenceStartsAt')::timestamptz,p_target,v_source->>'sourceFingerprint',p_fingerprint,jsonb_array_length(v_target->'blocks'),p_reason,p_actor) RETURNING * INTO r;
 INSERT INTO eogp.booking_date_change_blocks(organization_id,booking_id,request_id,source_space_block_id,source_resource_reservation_id,venue_space_id,
  resource_pool_id,resource_unit_id,label_snapshot,timezone_name,quantity,original_starts_at,original_ends_at,proposed_starts_at,proposed_ends_at)
 SELECT p_org,p_booking,r.id,(item->>'sourceSpaceBlockId')::uuid,(item->>'sourceResourceReservationId')::uuid,(item->>'venueSpaceId')::uuid,
  (item->>'resourcePoolId')::uuid,(item->>'resourceUnitId')::uuid,item->>'label',item->>'timezoneName',(item->>'quantity')::integer,
  (item->>'originalStartsAt')::timestamptz,(item->>'originalEndsAt')::timestamptz,(item->>'proposedStartsAt')::timestamptz,(item->>'proposedEndsAt')::timestamptz
 FROM jsonb_array_elements(v_target->'blocks') item;
 IF eogp.booking_date_change_source(p_org,p_booking)->>'sourceFingerprint' IS DISTINCT FROM v_source->>'sourceFingerprint'
  OR eogp.booking_date_change_review_hash(p_actor,v_source,eogp.booking_date_change_target(p_org,p_booking,v_source,p_target)) IS DISTINCT FROM p_fingerprint THEN
  RAISE EXCEPTION 'date-change context changed while recording' USING ERRCODE='40001';END IF;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.date_change_request.recorded','booking',p_booking,jsonb_build_object('requestId',r.id,'blockCount',r.block_count));
 RETURN jsonb_build_object('requestId',r.id,'bookingId',p_booking,'status','recorded','recordedAt',r.recorded_at,
  'sourceReferenceStartsAt',r.source_reference_starts_at,'proposedReferenceStartsAt',r.proposed_reference_starts_at,'blockCount',r.block_count);
END;
$function$;
CREATE FUNCTION eogp.read_booking_date_change_detail(p_org uuid,p_booking uuid,p_actor uuid,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE r eogp.booking_date_change_requests%ROWTYPE;v_blocks jsonb;
BEGIN
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 IF p_booking IS NULL OR p_request IS NULL THEN RAISE EXCEPTION 'booking and request are required' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT r FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=p_booking AND id=p_request;
 SELECT coalesce(jsonb_agg(jsonb_build_object('sourceKind',CASE WHEN source_space_block_id IS NOT NULL THEN 'space' ELSE 'resource' END,
  'label',label_snapshot,'timezoneName',timezone_name,'quantity',quantity,'originalStartsAt',original_starts_at,'originalEndsAt',original_ends_at,
  'proposedStartsAt',proposed_starts_at,'proposedEndsAt',proposed_ends_at) ORDER BY source_space_block_id,source_resource_reservation_id),'[]'::jsonb) INTO v_blocks
 FROM eogp.booking_date_change_blocks WHERE organization_id=p_org AND booking_id=p_booking AND request_id=p_request;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.date_change_request.private_read','booking',p_booking,jsonb_build_object('requestId',r.id));
 RETURN jsonb_build_object('requestId',r.id,'bookingId',p_booking,'bookingCode',r.booking_code_snapshot,'status','recorded','recordedAt',r.recorded_at,
  'recordedByMembershipId',r.recorded_by_membership_id,'sourceBookingRevision',r.source_booking_revision,'sourceReferenceStartsAt',r.source_reference_starts_at,
  'proposedReferenceStartsAt',r.proposed_reference_starts_at,'blocks',v_blocks,'reasonCiphertext',encode(r.reason_ciphertext,'hex'));
END;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_date_change_block_projection(jsonb),eogp.booking_date_change_review_hash(uuid,jsonb,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.read_booking_date_change_context(uuid,uuid,uuid,integer),eogp.preview_booking_date_change(uuid,uuid,uuid,timestamptz),
 eogp.record_booking_date_change(uuid,uuid,uuid,timestamptz,text,bytea),eogp.read_booking_date_change_detail(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_booking_date_change_context(uuid,uuid,uuid,integer),eogp.preview_booking_date_change(uuid,uuid,uuid,timestamptz),
 eogp.record_booking_date_change(uuid,uuid,uuid,timestamptz,text,bytea),eogp.read_booking_date_change_detail(uuid,uuid,uuid,uuid) TO eventor_runtime;
