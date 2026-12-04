-- Retained evidence only: no current-selection proof, credential or action.
CREATE FUNCTION eogp.read_booking_amendment_recipient_history(p_org uuid,p_offer uuid,p_actor uuid,p_before uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE booking uuid;offer_draft uuid;v_found boolean;boundary bigint;entries jsonb;more boolean;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 SELECT preparation.booking_id,offer.draft_id INTO booking,offer_draft
  FROM eogp.booking_offers offer JOIN eogp.booking_date_amendment_preparations preparation
    ON preparation.organization_id=offer.organization_id AND preparation.amendment_draft_id=offer.draft_id
  WHERE offer.organization_id=p_org AND offer.id=p_offer;
 IF NOT FOUND THEN RAISE EXCEPTION 'amendment offer history not found' USING ERRCODE='P0002';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=booking FOR SHARE;
 v_found:=FOUND;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 IF NOT v_found THEN RAISE EXCEPTION 'amendment booking history not found' USING ERRCODE='P0002';END IF;
 PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=p_offer AND draft_id=offer_draft FOR SHARE;
 v_found:=FOUND;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 IF NOT v_found OR NOT EXISTS(SELECT 1 FROM eogp.booking_date_amendment_preparations
  WHERE organization_id=p_org AND amendment_draft_id=offer_draft AND booking_id=booking) THEN
  RAISE EXCEPTION 'amendment offer history changed' USING ERRCODE='40001';END IF;
 IF p_before IS NOT NULL THEN
  SELECT event_number INTO boundary FROM eogp.booking_amendment_recipient_events
   WHERE organization_id=p_org AND offer_id=p_offer AND booking_id=booking AND id=p_before;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid amendment history page' USING ERRCODE='22023';END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'eventId',event.id,'action',event.action,'contactId',event.contact_id,
  'offerRevisionId',event.offer_revision_id,'offerRevisionNumber',revision.revision_number,
  'recordedByMembershipId',event.recorded_by_membership_id,'recordedAt',event.recorded_at,
  'displayNameCiphertext',encode(event.display_name_ciphertext,'hex'),'emailCiphertext',encode(event.email_ciphertext,'hex')
 ) ORDER BY event.event_number DESC),'[]'::jsonb) INTO entries FROM (
  SELECT * FROM eogp.booking_amendment_recipient_events
   WHERE organization_id=p_org AND offer_id=p_offer AND booking_id=booking
    AND (boundary IS NULL OR event_number<boundary) ORDER BY event_number DESC LIMIT 21
 ) event JOIN eogp.booking_offer_revisions revision
   ON revision.organization_id=event.organization_id AND revision.id=event.offer_revision_id AND revision.offer_id=p_offer;
 more:=jsonb_array_length(entries)>20;
 IF more THEN entries:=entries-20;END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.recipient_history.read','booking_offer',p_offer);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 RETURN jsonb_build_object('offerId',p_offer,'bookingId',booking,'historicalOnly',true,'entries',entries,
  'nextBeforeEventId',CASE WHEN more THEN entries->19->>'eventId' END);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_recipient_history(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_booking_amendment_recipient_history(uuid,uuid,uuid,uuid) TO eventor_runtime;
