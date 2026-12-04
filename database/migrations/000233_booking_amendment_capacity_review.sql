-- Private physical-plan congruence only; it confers no action/fulfillment authority.
CREATE FUNCTION eogp.booking_date_amendment_plan_matches(p_org uuid,p_original uuid,p_proposal uuid,p_delta interval)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
 SELECT eogp.current_organization_id()=p_org
  AND a.requested_start+p_delta=b.requested_start AND a.requested_end+p_delta=b.requested_end AND a.timezone_name=b.timezone_name
  AND NOT EXISTS(
   (SELECT venue_space_id,block_kind,starts_at+p_delta,ends_at+p_delta,requested_capacity FROM eogp.booking_draft_space_lines WHERE organization_id=p_org AND draft_revision_id=a.id)
   EXCEPT ALL
   (SELECT venue_space_id,block_kind,starts_at,ends_at,requested_capacity FROM eogp.booking_draft_space_lines WHERE organization_id=p_org AND draft_revision_id=b.id))
  AND NOT EXISTS(
   (SELECT venue_space_id,block_kind,starts_at,ends_at,requested_capacity FROM eogp.booking_draft_space_lines WHERE organization_id=p_org AND draft_revision_id=b.id)
   EXCEPT ALL
   (SELECT venue_space_id,block_kind,starts_at+p_delta,ends_at+p_delta,requested_capacity FROM eogp.booking_draft_space_lines WHERE organization_id=p_org AND draft_revision_id=a.id))
  AND NOT EXISTS(
   (SELECT resource_type_id,requested_quantity,value_snapshot FROM eogp.booking_resource_lines WHERE organization_id=p_org AND draft_revision_id=a.id)
   EXCEPT ALL
   (SELECT resource_type_id,requested_quantity,value_snapshot FROM eogp.booking_resource_lines WHERE organization_id=p_org AND draft_revision_id=b.id))
  AND NOT EXISTS(
   (SELECT resource_type_id,requested_quantity,value_snapshot FROM eogp.booking_resource_lines WHERE organization_id=p_org AND draft_revision_id=b.id)
   EXCEPT ALL
   (SELECT resource_type_id,requested_quantity,value_snapshot FROM eogp.booking_resource_lines WHERE organization_id=p_org AND draft_revision_id=a.id))
 FROM eogp.booking_draft_revisions a JOIN eogp.booking_draft_revisions b ON b.organization_id=a.organization_id
 WHERE a.organization_id=p_org AND a.id=p_original AND b.id=p_proposal;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_date_amendment_plan_matches(uuid,uuid,uuid,interval) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.read_booking_amendment_capacity_review(p_org uuid,p_offer uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE context jsonb;r eogp.booking_date_change_requests%ROWTYPE;source jsonb;current_source jsonb;target jsonb;
 compatible boolean;available boolean;codes text[]:=ARRAY['booking.manage','booking.approve','booking.confirm']::text[];
 fingerprint text;v_found boolean;
BEGIN
 context:=eogp.read_booking_amendment_commercial_review(p_org,p_offer,p_actor);
 SELECT * INTO r FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND id=(context->>'requestId')::uuid AND booking_id=(context->>'bookingId')::uuid;
 v_found:=FOUND;PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found THEN RAISE EXCEPTION 'reviewed date request is unavailable' USING ERRCODE='55000';END IF;
 source:=eogp.booking_date_change_source(p_org,r.booking_id);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT coalesce((source->>'supported')::boolean,false) OR source->>'sourceFingerprint' IS DISTINCT FROM r.source_fingerprint THEN
  RAISE EXCEPTION 'date source requires a fresh review' USING ERRCODE='40001';END IF;
 compatible:=coalesce(eogp.booking_date_amendment_plan_matches(p_org,(context->>'sourceDraftRevisionId')::uuid,(context->>'draftRevisionId')::uuid,r.proposed_reference_starts_at-r.source_reference_starts_at),false);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF compatible THEN
  target:=eogp.booking_date_change_target(p_org,r.booking_id,source,r.proposed_reference_starts_at);
  available:=(target->>'available')::boolean;
  PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 END IF;
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('purpose','booking_amendment_capacity_review','version',1,
  'commercialReviewFingerprint',context->>'reviewFingerprint','sourceFingerprint',source->>'sourceFingerprint',
  'supported',compatible,'target',target)::text,'UTF8')),'hex');
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.capacity_review.read','booking_offer',p_offer,
  jsonb_build_object('bookingId',context->'bookingId','offerRevisionId',context->'offerRevisionId','supported',compatible));
 current_source:=eogp.booking_date_change_source(p_org,r.booking_id);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF (current_source->>'referenceStartsAt')::timestamptz<=clock_timestamp() OR r.proposed_reference_starts_at<=clock_timestamp()
  OR (context->>'requestedStart')::timestamptz<=clock_timestamp() OR (context->>'validUntil')::timestamptz<=clock_timestamp() THEN
  RAISE EXCEPTION 'capacity review requires current future dates and offer validity' USING ERRCODE='55000';END IF;
 IF NOT coalesce((current_source->>'supported')::boolean,false) OR current_source->>'sourceFingerprint' IS DISTINCT FROM source->>'sourceFingerprint'
  OR current_source->>'commercialSourceVersionId' IS DISTINCT FROM context->>'sourceVersionId' THEN
  RAISE EXCEPTION 'source changed during capacity review' USING ERRCODE='40001';END IF;
 RETURN jsonb_build_object('reviewContext',context,'supported',compatible,'available',available,
  'reasonCodes',CASE WHEN compatible THEN '[]'::jsonb ELSE '["proposal_plan_changed"]'::jsonb END,
  'reviewFingerprint',fingerprint,'advisoryOnly',true,'createsHold',false);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_capacity_review(uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_booking_amendment_capacity_review(uuid,uuid,uuid) TO eventor_runtime;
