-- Private composition only. No runtime grant, credential or effective change.
CREATE FUNCTION eogp.booking_amendment_agreement_issue_context(p_org uuid,p_offer uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE preview jsonb;context jsonb;capacity jsonb;final_context jsonb;latest_now uuid;
 latest eogp.booking_amendment_recipient_events%ROWTYPE;contact eogp.booking_party_contacts%ROWTYPE;
 contact_hash text;fingerprint text;v_found boolean;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 preview:=eogp.read_booking_amendment_customer_preview(p_org,p_offer,p_actor);
 context:=preview->'reviewContext';
 capacity:=eogp.read_booking_amendment_capacity_review(p_org,p_offer,p_actor);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 IF capacity->'reviewContext'->>'reviewFingerprint' IS DISTINCT FROM context->>'reviewFingerprint' THEN
  RAISE EXCEPTION 'agreement context changed during review' USING ERRCODE='40001';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||':amendment-recipient:'||p_offer::text,0));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 SELECT * INTO latest FROM eogp.booking_amendment_recipient_events
  WHERE organization_id=p_org AND offer_id=p_offer AND booking_id=(context->>'bookingId')::uuid
  ORDER BY event_number DESC LIMIT 1;
 IF latest.id IS NULL OR latest.action<>'authorize'
  OR latest.scope_fingerprint IS DISTINCT FROM eogp.booking_amendment_recipient_scope(context) THEN
  RAISE EXCEPTION 'current explicit amendment recipient authorization is required' USING ERRCODE='55000';END IF;
 SELECT * INTO contact FROM eogp.booking_party_contacts
  WHERE organization_id=p_org AND booking_id=latest.booking_id AND id=latest.contact_id FOR SHARE;
 v_found:=FOUND;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 IF NOT v_found THEN RAISE EXCEPTION 'recorded amendment contact is unavailable' USING ERRCODE='40001';END IF;
 contact_hash:=eogp.booking_amendment_recipient_contact_hash(contact.booking_id,contact.id,contact.display_name_ciphertext,contact.email_ciphertext);
 IF contact_hash IS DISTINCT FROM latest.contact_fingerprint THEN
  RAISE EXCEPTION 'recorded amendment contact requires fresh authorization' USING ERRCODE='40001';END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.agreement_context.read','booking_offer',p_offer);
 final_context:=eogp.booking_amendment_recipient_context(p_org,p_offer,p_actor);
 SELECT id INTO latest_now FROM eogp.booking_amendment_recipient_events
  WHERE organization_id=p_org AND offer_id=p_offer ORDER BY event_number DESC LIMIT 1;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 IF latest_now IS DISTINCT FROM latest.id OR final_context->>'reviewFingerprint' IS DISTINCT FROM context->>'reviewFingerprint' THEN
  RAISE EXCEPTION 'agreement context requires fresh review' USING ERRCODE='40001';END IF;
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('purpose','booking_amendment_agreement_issue_context','version',1,
  'commercialReviewFingerprint',context->>'reviewFingerprint','customerPreviewFingerprint',preview->>'reviewFingerprint',
  'recipientEventId',latest.id,'contactFingerprint',contact_hash)::text,'UTF8')),'hex');
 RETURN jsonb_build_object('reviewContext',context,'customerPreview',preview->'customerPreview',
  'recipient',jsonb_build_object('eventId',latest.id,'contactId',latest.contact_id,'recordedByMembershipId',latest.recorded_by_membership_id,'recordedAt',latest.recorded_at,
   'displayNameCiphertext',encode(latest.display_name_ciphertext,'hex'),'emailCiphertext',encode(latest.email_ciphertext,'hex')),
  'capacityReview',capacity,'reviewFingerprint',fingerprint,'capabilityIssued',false,'effectiveAmendment',false);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_amendment_agreement_issue_context(uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
