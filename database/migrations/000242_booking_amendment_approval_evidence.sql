-- Private retained projection over existing canonical approval records.
-- No new approval ledger, decision command or application execution grant.
CREATE FUNCTION eogp.read_booking_amendment_approval_evidence(p_org uuid,p_issue uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;revision eogp.booking_offer_revisions%ROWTYPE;
 result jsonb;requirements jsonb;decisions jsonb;latest uuid;all_satisfied boolean;any_blocked boolean;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']);
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND id=p_issue AND public_access_enabled;
 IF issue.id IS NULL THEN RAISE EXCEPTION 'published amendment issue not found' USING ERRCODE='P0002';END IF;
 -- Historical evidence needs no present recipient grant or fresh issue deadline.
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=issue.booking_id FOR SHARE;
 PERFORM 1 FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=issue.booking_id AND id=(issue.commercial_context->>'requestId')::uuid FOR SHARE;
 PERFORM 1 FROM eogp.booking_drafts WHERE organization_id=p_org AND id=(issue.commercial_context->>'draftId')::uuid FOR SHARE;
 PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=issue.offer_id FOR SHARE;
 SELECT * INTO STRICT revision FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND offer_id=issue.offer_id AND id=issue.offer_revision_id FOR SHARE;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']);
 SELECT id INTO latest FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND offer_id=issue.offer_id ORDER BY revision_number DESC LIMIT 1;
 SELECT coalesce(jsonb_agg(jsonb_build_object('decisionId',d.id,'ruleCode',d.rule_code,'actorMembershipId',d.actor_membership_id,
  'decision',d.decision,'reason',d.reason,'decidedAt',d.decided_at) ORDER BY d.decided_at,d.id),'[]'::jsonb)
 INTO decisions FROM eogp.booking_offer_approval_decisions d WHERE d.organization_id=p_org AND d.offer_id=issue.offer_id AND d.offer_revision_id=issue.offer_revision_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('requirement',item.value,'approvedCount',counts.approved,'blocked',counts.blocked,
  'satisfied',NOT counts.blocked AND counts.approved>=(item.value->>'requiredApprovals')::integer) ORDER BY item.ordinality),'[]'::jsonb),
  coalesce(bool_and(NOT counts.blocked AND counts.approved>=(item.value->>'requiredApprovals')::integer),true),coalesce(bool_or(counts.blocked),false)
 INTO requirements,all_satisfied,any_blocked
 FROM jsonb_array_elements(revision.approval_requirements_snapshot) WITH ORDINALITY item(value,ordinality)
 CROSS JOIN LATERAL(SELECT count(*) FILTER(WHERE d.decision='approved')::integer approved,coalesce(bool_or(d.decision<>'approved'),false) blocked
  FROM eogp.booking_offer_approval_decisions d WHERE d.organization_id=p_org AND d.offer_id=issue.offer_id AND d.offer_revision_id=issue.offer_revision_id AND d.rule_code=item.value->>'code') counts;
 result:=jsonb_build_object('issueId',issue.id,'bookingId',issue.booking_id,'requestId',issue.commercial_context->'requestId','sourceVersionId',issue.source_version_id,
  'offerId',issue.offer_id,'offerRevisionId',issue.offer_revision_id,'offerRevisionNumber',revision.revision_number,'draftRevisionId',revision.draft_revision_id,
  'approvalPolicyRevisionId',revision.approval_policy_revision_id,'approvalRequirements',revision.approval_requirements_snapshot,
  'customerPreview',issue.customer_preview,'publicFingerprint',issue.public_fingerprint,'requirements',requirements,'decisions',decisions,
  'requirementsSatisfied',all_satisfied,'blocked',any_blocked,'historicalOnly',true,'effectiveAmendment',false);
 -- Mutable revision state/latest marker is informative, never an authority proof.
 result:=result||jsonb_build_object('evidenceFingerprint',encode(sha256(convert_to(result::text,'UTF8')),'hex'),
  'offerRevisionState',revision.state,'isLatestOfferRevision',latest=revision.id);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.approval_evidence.read','booking_offer',issue.offer_id,jsonb_build_object('issueId',issue.id,'offerRevisionId',issue.offer_revision_id));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']);
 RETURN result;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_approval_evidence(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
