-- Narrow authenticated adapter; the retained242 engine stays private.
CREATE FUNCTION eogp.read_booking_amendment_approval_review(p_org uuid,p_offer uuid,p_issue uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue_id uuid;data jsonb;creator uuid;can_approve boolean:=false;requirements jsonb;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']);
 SELECT i.id INTO issue_id FROM eogp.booking_amendment_offer_issues i
 WHERE i.organization_id=p_org AND i.offer_id=p_offer AND i.public_access_enabled
  AND (CASE WHEN p_issue IS NOT NULL THEN i.id=p_issue ELSE i.offer_revision_id=(SELECT r.id FROM eogp.booking_offer_revisions r WHERE r.organization_id=p_org AND r.offer_id=p_offer ORDER BY r.revision_number DESC LIMIT 1) END);
 IF issue_id IS NULL THEN RAISE EXCEPTION 'published amendment review not found' USING ERRCODE='P0002';END IF;
 data:=eogp.read_booking_amendment_approval_evidence(p_org,issue_id,p_actor);
 IF p_issue IS NULL AND NOT (data->>'isLatestOfferRevision')::boolean THEN RAISE EXCEPTION 'current amendment review changed' USING ERRCODE='40001';END IF;
 -- The private reader retains the owning offer/revision locks until commit.
 SELECT created_by_membership_id INTO creator FROM eogp.booking_offers WHERE organization_id=p_org AND id=p_offer;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.approval_review.read','booking_offer',p_offer,jsonb_build_object('issueId',issue_id,'offerRevisionId',data->'offerRevisionId'));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']);
 BEGIN
  PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.approve']);can_approve:=true;
 EXCEPTION WHEN insufficient_privilege THEN can_approve:=false;END;
 SELECT coalesce(jsonb_agg(item.value||jsonb_build_object('canDecide',can_approve AND (data->>'isLatestOfferRevision')::boolean
  AND data->>'offerRevisionState' IN('issued','accepted') AND NOT (item.value->>'blocked')::boolean
  AND (item.value->>'approvedCount')::integer<(item.value->'requirement'->>'requiredApprovals')::integer
  AND (NOT (item.value->'requirement'->>'separationOfDuties')::boolean OR creator IS DISTINCT FROM p_actor)
  AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(data->'decisions') d WHERE d->>'actorMembershipId'=p_actor::text AND d->>'ruleCode'=item.value->'requirement'->>'code')) ORDER BY item.ordinality),'[]'::jsonb)
 INTO requirements FROM jsonb_array_elements(data->'requirements') WITH ORDINALITY item(value,ordinality);
 -- A failed approval lookup may itself wait. Retained read authority must
 -- still be current; a conservative false action hint needs no new approval lookup.
 IF NOT can_approve THEN PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']);END IF;
 RETURN data||jsonb_build_object('requirements',requirements,'reviewingMembershipId',p_actor,'canApprove',can_approve,'isOfferCreator',coalesce(creator=p_actor,false));
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_approval_review(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_booking_amendment_approval_review(uuid,uuid,uuid,uuid) TO eventor_runtime;
