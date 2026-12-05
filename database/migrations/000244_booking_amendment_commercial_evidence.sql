-- Private recorded facts only. No source kind/head, agreement or reservation write.
CREATE FUNCTION eogp.read_booking_amendment_commercial_evidence(p_org uuid,p_issue uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;base eogp.booking_commercial_source_versions%ROWTYPE;
 revision eogp.booking_offer_revisions%ROWTYPE;request eogp.booking_date_change_requests%ROWTYPE;
 observation jsonb;approval jsonb;customer_rows jsonb;customer jsonb;recorded jsonb;reasons jsonb:='[]';
 captured_from timestamptz;captured_through timestamptz;customer_ok boolean:=false;complete boolean;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']);
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND id=p_issue AND public_access_enabled;
 IF issue.id IS NULL THEN RAISE EXCEPTION 'published amendment issue not found' USING ERRCODE='P0002';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=issue.booking_id FOR SHARE;
 captured_from:=clock_timestamp();observation:=eogp.booking_date_change_source(p_org,issue.booking_id);captured_through:=clock_timestamp();
 -- Existing source-owner locks precede all proposal locks. Its observation is
 -- advisory and never part of the recorded commercial fingerprint.
 approval:=eogp.read_booking_amendment_approval_evidence(p_org,p_issue,p_actor);
 SELECT * INTO STRICT base FROM eogp.booking_commercial_source_versions WHERE organization_id=p_org AND booking_id=issue.booking_id AND id=issue.source_version_id;
 SELECT * INTO STRICT revision FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND offer_id=issue.offer_id AND id=issue.offer_revision_id;
 SELECT * INTO STRICT request FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=issue.booking_id AND id=(issue.commercial_context->>'requestId')::uuid;
 IF base.source_kind<>'initial_snapshot' OR base.version_number<>1 THEN RAISE EXCEPTION 'unsupported recorded amendment base source' USING ERRCODE='55000';END IF;
 IF revision.price_list_revision_id IS NULL OR revision.cancellation_policy_revision_id IS NULL OR revision.approval_policy_revision_id IS NULL
  OR revision.draft_revision_id IS DISTINCT FROM (issue.commercial_context->>'draftRevisionId')::uuid
  OR request.source_snapshot_id IS DISTINCT FROM base.initial_snapshot_id
  OR NOT EXISTS(SELECT 1 FROM eogp.booking_date_change_source_bindings b WHERE b.organization_id=p_org AND b.booking_id=issue.booking_id AND b.request_id=request.id AND b.source_version_id=base.id AND b.source_snapshot_id=base.initial_snapshot_id)
  OR NOT EXISTS(SELECT 1 FROM eogp.booking_date_amendment_preparations p JOIN eogp.booking_offers o ON o.organization_id=p.organization_id AND o.draft_id=p.amendment_draft_id
   JOIN eogp.booking_draft_revisions d ON d.organization_id=o.organization_id AND d.draft_id=o.draft_id AND d.id=revision.draft_revision_id
   WHERE p.organization_id=p_org AND p.booking_id=issue.booking_id AND p.request_id=request.id AND p.source_version_id=base.id AND p.source_snapshot_id=base.initial_snapshot_id AND o.id=issue.offer_id) THEN
  RAISE EXCEPTION 'recorded amendment source lineage is inconsistent' USING ERRCODE='40001';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('decisionHistoryId',h.id,'capabilityId',cap.id,'decision',h.decision,'decidedAt',h.occurred_at,
  'displayedLocale',ctx.displayed_locale,'acknowledgementRecorded',ctx.decision_history_id IS NOT NULL,
  'provenanceComplete',coalesce(ctx.issue_id=issue.id AND ctx.capability_id=cap.id AND ctx.public_fingerprint=issue.public_fingerprint
   AND receipt.response_body->>'offerId'=issue.offer_id::text AND receipt.response_body->>'offerRevisionId'=issue.offer_revision_id::text
   AND receipt.response_body->>'decision'=h.decision AND (receipt.response_body->>'decidedAt')::timestamptz=h.occurred_at
   AND cap.booking_id IS NULL AND cap.booking_contact_id IS NULL
   AND (h.decision<>'accepted' OR (cap.max_uses=1 AND cap.use_count=1 AND cap.revoked_at IS NOT NULL)),false)) ORDER BY h.occurred_at,h.id),'[]'::jsonb)
 INTO customer_rows FROM eogp.external_action_capabilities cap
 JOIN eogp.booking_offer_decision_history h ON h.organization_id=cap.organization_id AND h.offer_id=issue.offer_id AND h.offer_revision_id=issue.offer_revision_id AND h.external_capability_id=cap.id AND h.actor_kind='external_capability'
 LEFT JOIN eogp.booking_amendment_agreement_context_receipts ctx ON ctx.organization_id=h.organization_id AND ctx.decision_history_id=h.id
 LEFT JOIN eogp.booking_offer_capability_idempotency receipt ON receipt.organization_id=ctx.organization_id AND receipt.capability_id=ctx.capability_id AND receipt.idempotency_key_sha256=ctx.idempotency_key_sha256
 WHERE cap.organization_id=p_org AND cap.offer_revision_id=issue.offer_revision_id AND cap.token_sha256=issue.token_sha256 AND cap.action_code='offer_accept';
 IF jsonb_array_length(customer_rows)>1 THEN RAISE EXCEPTION 'ambiguous recorded amendment customer decisions' USING ERRCODE='40001';END IF;
 customer:=customer_rows->0;
 IF customer IS NULL THEN reasons:=reasons||'"customer_decision_missing"'::jsonb;
 ELSIF customer->>'decision'<>'accepted' THEN reasons:=reasons||to_jsonb('customer_'||(customer->>'decision'));
 ELSIF NOT (customer->>'acknowledgementRecorded')::boolean THEN reasons:=reasons||'"customer_acknowledgement_missing"'::jsonb;
 ELSIF NOT (customer->>'provenanceComplete')::boolean THEN reasons:=reasons||'"customer_provenance_inconsistent"'::jsonb;
 ELSE customer_ok:=true;END IF;
 IF (approval->>'blocked')::boolean THEN reasons:=reasons||'"approval_blocked"'::jsonb;
 ELSIF NOT (approval->>'requirementsSatisfied')::boolean THEN reasons:=reasons||'"approval_pending"'::jsonb;END IF;
 complete:=customer_ok AND (approval->>'requirementsSatisfied')::boolean AND NOT (approval->>'blocked')::boolean;
 recorded:=jsonb_build_object('purpose','booking_amendment_commercial_evidence','schemaVersion',1,'issueId',issue.id,'bookingId',issue.booking_id,
  'baseSource',jsonb_build_object('versionId',base.id,'versionNumber',base.version_number,'sourceKind',base.source_kind,'initialSnapshotId',base.initial_snapshot_id,'offerRevisionId',base.offer_revision_id),
  'requestId',request.id,'proposal',jsonb_build_object('offerId',issue.offer_id,'offerRevisionId',revision.id,'draftRevisionId',revision.draft_revision_id,'priceListRevisionId',revision.price_list_revision_id,'cancellationPolicyRevisionId',revision.cancellation_policy_revision_id,'approvalPolicyRevisionId',revision.approval_policy_revision_id),
  'customerDecision',customer,'approvalEvidence',approval-'isLatestOfferRevision'-'offerRevisionState','commercialEvidenceComplete',complete,'reasonCodes',reasons,'historicalOnly',true,'effectiveAmendment',false);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.commercial_evidence.read','booking_offer',issue.offer_id,jsonb_build_object('issueId',issue.id,'offerRevisionId',issue.offer_revision_id));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage','booking.approve','booking.confirm']);
 RETURN recorded||jsonb_build_object('evidenceFingerprint',encode(sha256(convert_to(recorded::text,'UTF8')),'hex'),
  'observations',jsonb_build_object('advisoryOnly',true,'sourceReadFrom',captured_from,'sourceReadThrough',captured_through,
   'sourceVersionId',observation->'commercialSourceVersionId','sourceSnapshotId',observation->'sourceSnapshotId','bookingStatus',observation->'bookingStatus','bookingRevision',observation->'bookingRevision',
   'matchesRecordedBase',coalesce(observation->>'commercialSourceVersionId'=base.id::text AND observation->>'sourceSnapshotId'=base.initial_snapshot_id::text,false),
   'materialMatchesRequest',coalesce(observation->>'sourceFingerprint'=request.source_fingerprint,false),
   'isLatestOfferRevision',approval->'isLatestOfferRevision','offerRevisionState',approval->'offerRevisionState'));
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_commercial_evidence(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
