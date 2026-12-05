-- Advisory current source/proposal gates only; never fulfillment permission.
CREATE FUNCTION eogp.read_booking_amendment_source_review(p_org uuid,p_issue uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE evidence jsonb;issue eogp.booking_amendment_offer_issues%ROWTYPE;
 request eogp.booking_date_change_requests%ROWTYPE;base eogp.booking_commercial_source_versions%ROWTYPE;
 source jsonb;current_source jsonb;reasons jsonb:='[]';compatible boolean;source_matches boolean;future_dates boolean;proposal_current boolean;review_time timestamptz;source_draft_revision uuid;
BEGIN
 -- The existing composition locks book -> current head/version -> proposal.
 evidence:=eogp.read_booking_amendment_commercial_evidence(p_org,p_issue,p_actor);
 SELECT * INTO STRICT issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND id=p_issue AND public_access_enabled;
 SELECT * INTO STRICT request FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=issue.booking_id AND id=(evidence->>'requestId')::uuid;
 SELECT * INTO STRICT base FROM eogp.booking_commercial_source_versions WHERE organization_id=p_org AND booking_id=issue.booking_id AND id=issue.source_version_id;
 SELECT draft_revision_id INTO STRICT source_draft_revision FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND id=base.offer_revision_id;
 source:=eogp.booking_date_change_source(p_org,issue.booking_id);
 compatible:=coalesce(eogp.booking_date_amendment_plan_matches(p_org,source_draft_revision,(evidence->'proposal'->>'draftRevisionId')::uuid,request.proposed_reference_starts_at-request.source_reference_starts_at),false);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.source_review.read','booking_offer',issue.offer_id,jsonb_build_object('issueId',issue.id,'offerRevisionId',issue.offer_revision_id));
 current_source:=eogp.booking_date_change_source(p_org,issue.booking_id);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']);
 IF current_source->>'sourceFingerprint' IS DISTINCT FROM source->>'sourceFingerprint'
  OR current_source->>'commercialSourceVersionId' IS DISTINCT FROM source->>'commercialSourceVersionId' THEN
  RAISE EXCEPTION 'source changed during amendment source review' USING ERRCODE='40001';END IF;
 review_time:=clock_timestamp();
 source_matches:=coalesce((current_source->>'supported')::boolean AND current_source->>'commercialSourceVersionId'=base.id::text
  AND current_source->>'sourceSnapshotId'=base.initial_snapshot_id::text AND current_source->>'sourceFingerprint'=request.source_fingerprint,false);
 future_dates:=coalesce((current_source->>'referenceStartsAt')::timestamptz>review_time AND request.proposed_reference_starts_at>review_time
  AND (issue.commercial_context->>'requestedStart')::timestamptz>review_time,false);
 proposal_current:=coalesce((evidence->'observations'->>'isLatestOfferRevision')::boolean AND evidence->'observations'->>'offerRevisionState'='accepted',false);
 IF NOT (evidence->>'commercialEvidenceComplete')::boolean THEN reasons:=reasons||'"commercial_evidence_incomplete"'::jsonb;END IF;
 IF NOT source_matches THEN reasons:=reasons||'"current_source_requires_review"'::jsonb;END IF;
 IF NOT future_dates THEN reasons:=reasons||'"future_dates_required"'::jsonb;END IF;
 IF NOT compatible THEN reasons:=reasons||'"proposal_plan_changed"'::jsonb;END IF;
 IF NOT proposal_current THEN reasons:=reasons||'"accepted_current_proposal_required"'::jsonb;END IF;
 RETURN jsonb_build_object('purpose','booking_amendment_source_review','schemaVersion',1,'issueId',issue.id,'bookingId',issue.booking_id,
  'recordedEvidenceFingerprint',evidence->'evidenceFingerprint','commercialEvidenceComplete',evidence->'commercialEvidenceComplete',
  'currentSourceMatches',source_matches,'futureDates',future_dates,'planSupported',compatible,'acceptedCurrentProposal',proposal_current,
  'eligibleForReplacementReview',jsonb_array_length(reasons)=0,'reasonCodes',reasons,'reviewedAt',review_time,
  'retainedAgreementPolicy','accepted_agreement_survives_quote_deadline_and_contact_edits',
  'advisoryOnly',true,'createsHold',false,'effectiveAmendment',false,
  'remainingGates',jsonb_build_array('serialized_final_availability','required_holds','cancellation_and_capability_dispositions','atomic_replacement_and_recovery','explicit_staff_fulfillment'));
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_source_review(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
