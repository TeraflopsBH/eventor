-- Exact commercial context only; no issuance, consent, head or reservation change.
CREATE FUNCTION eogp.read_booking_amendment_commercial_review(p_org uuid,p_offer uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE p eogp.booking_date_amendment_preparations%ROWTYPE;b eogp.booking_records%ROWTYPE;
 r eogp.booking_date_change_requests%ROWTYPE;d eogp.booking_drafts%ROWTYPE;
 dr eogp.booking_draft_revisions%ROWTYPE;o eogp.booking_offers%ROWTYPE;
 revision eogp.booking_offer_revisions%ROWTYPE;
 source jsonb;binding uuid;v_found boolean;data jsonb;fingerprint text;
 codes text[]:=ARRAY['booking.manage','booking.approve','booking.confirm']::text[];
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF p_offer IS NULL THEN RAISE EXCEPTION 'offer is required' USING ERRCODE='22023';END IF;
 SELECT prep.* INTO p FROM eogp.booking_date_amendment_preparations prep
 JOIN eogp.booking_offers offer ON offer.organization_id=prep.organization_id AND offer.draft_id=prep.amendment_draft_id
 WHERE prep.organization_id=p_org AND offer.id=p_offer;
 v_found:=FOUND;PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found THEN RAISE EXCEPTION 'amendment offer review not found' USING ERRCODE='P0002';END IF;
 SELECT * INTO b FROM eogp.booking_records WHERE organization_id=p_org AND id=p.booking_id FOR SHARE;
 v_found:=FOUND;PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found THEN RAISE EXCEPTION 'booking not found' USING ERRCODE='P0002';END IF;
 SELECT request.* INTO r FROM eogp.booking_date_change_requests request
 WHERE request.organization_id=p_org AND request.booking_id=b.id AND request.id=p.request_id FOR SHARE;
 v_found:=FOUND;PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found THEN RAISE EXCEPTION 'date request lineage is unavailable' USING ERRCODE='55000';END IF;
 source:=eogp.booking_date_change_source(p_org,b.id);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 SELECT source_version_id INTO binding FROM eogp.booking_date_change_source_bindings
 WHERE organization_id=p_org AND booking_id=b.id AND request_id=r.id;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT coalesce((source->>'supported')::boolean,false)
  OR p.source_version_id IS DISTINCT FROM (source->>'commercialSourceVersionId')::uuid
  OR binding IS DISTINCT FROM p.source_version_id
  OR p.source_snapshot_id IS DISTINCT FROM (source->>'sourceSnapshotId')::uuid
  OR r.source_snapshot_id IS DISTINCT FROM p.source_snapshot_id
  OR r.source_booking_revision<>b.revision_number
  OR r.source_fingerprint IS DISTINCT FROM source->>'sourceFingerprint' THEN
  RAISE EXCEPTION 'amendment source requires a fresh reviewed request' USING ERRCODE='40001';
 END IF;
 -- Original aggregate row locks here would invert initial-confirmation ordering.
 -- Immutable accepted source revisions retain the preparation's exact lineage.
 SELECT EXISTS(SELECT 1 FROM eogp.booking_offer_revisions original
  WHERE original.organization_id=p_org AND original.id=b.source_offer_revision_id
   AND original.state='accepted' AND original.draft_revision_id=p.source_draft_revision_id) INTO v_found;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found THEN
  RAISE EXCEPTION 'original commercial lineage is unavailable' USING ERRCODE='55000';END IF;
 SELECT * INTO d FROM eogp.booking_drafts WHERE organization_id=p_org AND id=p.amendment_draft_id FOR SHARE;
 v_found:=FOUND;PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found OR d.status<>'draft' THEN RAISE EXCEPTION 'a current proposal draft is required' USING ERRCODE='55000';END IF;
 SELECT * INTO dr FROM eogp.booking_draft_revisions
 WHERE organization_id=p_org AND draft_id=d.id AND revision_number=d.current_revision_number;
 v_found:=FOUND;PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found THEN RAISE EXCEPTION 'proposal revision not found' USING ERRCODE='P0002';END IF;
 SELECT * INTO o FROM eogp.booking_offers WHERE organization_id=p_org AND id=p_offer AND draft_id=d.id FOR SHARE;
 v_found:=FOUND;PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found OR o.status<>'prepared' THEN RAISE EXCEPTION 'an internally prepared offer is required' USING ERRCODE='55000';END IF;
 SELECT * INTO revision FROM eogp.booking_offer_revisions
 WHERE organization_id=p_org AND offer_id=o.id ORDER BY revision_number DESC LIMIT 1 FOR SHARE;
 v_found:=FOUND;PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found OR revision.state<>'draft' OR revision.draft_revision_id IS DISTINCT FROM dr.id THEN
  RAISE EXCEPTION 'proposal prices require the current draft revision' USING ERRCODE='40001';END IF;
 IF revision.price_list_revision_id IS NULL OR revision.cancellation_policy_revision_id IS NULL OR revision.approval_policy_revision_id IS NULL THEN
  RAISE EXCEPTION 'proposal requires pinned commercial policy revisions' USING ERRCODE='55000';END IF;
 IF dr.requested_start IS NULL OR dr.requested_end IS NULL OR NOT isfinite(dr.requested_start) OR NOT isfinite(dr.requested_end)
  OR dr.requested_end<=dr.requested_start OR extract(year FROM dr.requested_start) NOT BETWEEN 1 AND 9999
  OR extract(year FROM dr.requested_end) NOT BETWEEN 1 AND 9999
  OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=dr.timezone_name AND name!~'^(posix/|right/|localtime$|Factory$)') THEN
  RAISE EXCEPTION 'proposal requires supported requested dates' USING ERRCODE='55000';END IF;
 data:=jsonb_build_object('purpose','booking_amendment_commercial_review','version',1,'organizationId',p_org,'actorMembershipId',p_actor,
  'bookingId',b.id,'bookingRevision',b.revision_number,'requestId',r.id,'preparationId',p.id,
  'sourceVersionId',p.source_version_id,'sourceSnapshotId',p.source_snapshot_id,'sourceFingerprint',source->>'sourceFingerprint',
  'sourceOfferRevisionId',b.source_offer_revision_id,'sourceDraftRevisionId',p.source_draft_revision_id,
  'draftId',d.id,'draftRevisionId',dr.id,'draftRevisionNumber',dr.revision_number,
  'offerId',o.id,'offerRevisionId',revision.id,'offerRevisionNumber',revision.revision_number,
  'termsSha256',encode(sha256(convert_to(revision.terms_snapshot::text,'UTF8')),'hex'),
  'approvalRequirementsSha256',encode(sha256(convert_to(revision.approval_requirements_snapshot::text,'UTF8')),'hex'),
  'priceSummary',jsonb_build_object('currency',revision.currency,'subtotal',revision.subtotal::text,'taxAmount',revision.tax_amount::text,'totalAmount',revision.total_amount::text),
  'requestedStart',dr.requested_start,'requestedEnd',dr.requested_end,'timezone',dr.timezone_name,
  'priceListRevisionId',revision.price_list_revision_id,'cancellationPolicyRevisionId',revision.cancellation_policy_revision_id,
  'approvalPolicyRevisionId',revision.approval_policy_revision_id,'validUntil',revision.valid_until);
 fingerprint:=encode(sha256(convert_to(data::text,'UTF8')),'hex');
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.commercial_review_context.read','booking_offer',o.id,
  jsonb_build_object('bookingId',b.id,'requestId',r.id,'draftRevisionId',dr.id,'offerRevisionId',revision.id,'sourceVersionId',p.source_version_id));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF revision.valid_until IS NULL OR NOT isfinite(revision.valid_until) OR extract(year FROM revision.valid_until) NOT BETWEEN 1 AND 9999 OR revision.valid_until<=clock_timestamp()
  OR dr.requested_start<=clock_timestamp() OR (source->>'referenceStartsAt')::timestamptz<=clock_timestamp() THEN
  RAISE EXCEPTION 'commercial review requires current future dates and offer validity' USING ERRCODE='55000';END IF;
 RETURN jsonb_build_object('bookingId',b.id,'bookingCode',CASE WHEN length(b.booking_code) BETWEEN 1 AND 80 AND length(btrim(b.booking_code))>0 AND b.booking_code!~'[[:cntrl:]]' THEN b.booking_code END,'bookingRevision',b.revision_number,'requestId',r.id,
  'preparationId',p.id,'sourceVersionId',p.source_version_id,'sourceSnapshotId',p.source_snapshot_id,
  'sourceOfferRevisionId',b.source_offer_revision_id,'sourceDraftRevisionId',p.source_draft_revision_id,
  'draftId',d.id,'draftRevisionId',dr.id,'draftRevisionNumber',dr.revision_number,
  'offerId',o.id,'offerRevisionId',revision.id,'offerRevisionNumber',revision.revision_number,
  'priceListRevisionId',revision.price_list_revision_id,'cancellationPolicyRevisionId',revision.cancellation_policy_revision_id,
  'approvalPolicyRevisionId',revision.approval_policy_revision_id,
  'priceSummary',jsonb_build_object('currency',revision.currency,'subtotal',revision.subtotal::text,'taxAmount',revision.tax_amount::text,'totalAmount',revision.total_amount::text),
  'requestedStart',dr.requested_start,'requestedEnd',dr.requested_end,'timezone',dr.timezone_name,'validUntil',revision.valid_until,
  'reviewFingerprint',fingerprint,'advisoryOnly',true,'effectiveAmendment',false);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_commercial_review(uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_booking_amendment_commercial_review(uuid,uuid,uuid) TO eventor_runtime;
