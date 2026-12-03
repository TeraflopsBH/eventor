-- Route only current cancellation terms through a supported-source adapter.
-- Initial confirmations and historical receipts remain their original paths.
CREATE FUNCTION eogp.lock_supported_current_cancellation_snapshot(p_org uuid,p_booking uuid)
RETURNS SETOF eogp.booking_confirmed_snapshots LANGUAGE plpgsql
SET search_path=pg_catalog,eogp AS $function$
DECLARE source_offer uuid;head_id uuid;version eogp.booking_commercial_source_versions%ROWTYPE;snapshot eogp.booking_confirmed_snapshots%ROWTYPE;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL THEN RAISE EXCEPTION 'exact cancellation source scope is required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'cancellation source tenant mismatch' USING ERRCODE='42501';END IF;
 SELECT source_offer_revision_id INTO source_offer FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 IF NOT FOUND THEN RETURN;END IF;
 SELECT current_version_id INTO head_id FROM eogp.booking_commercial_source_heads WHERE organization_id=p_org AND booking_id=p_booking FOR SHARE;
 IF head_id IS NOT NULL THEN
  SELECT * INTO version FROM eogp.booking_commercial_source_versions WHERE organization_id=p_org AND booking_id=p_booking AND id=head_id FOR SHARE;
  IF NOT FOUND OR version.version_number<>1 OR version.source_kind<>'initial_snapshot' THEN
   RAISE EXCEPTION 'current cancellation source requires an explicit supported adapter' USING ERRCODE='55000';END IF;
 END IF;
 SELECT * INTO snapshot FROM eogp.booking_confirmed_snapshots WHERE organization_id=p_org AND booking_id=p_booking FOR SHARE;
 IF NOT FOUND THEN
  IF head_id IS NOT NULL THEN RAISE EXCEPTION 'recorded cancellation source is inconsistent' USING ERRCODE='55000';END IF;
  RETURN;
 END IF;
 IF head_id IS NOT NULL AND (version.initial_snapshot_id IS DISTINCT FROM snapshot.id OR version.offer_revision_id IS DISTINCT FROM snapshot.offer_revision_id OR source_offer IS DISTINCT FROM version.offer_revision_id) THEN
  RAISE EXCEPTION 'recorded cancellation source is inconsistent' USING ERRCODE='55000';END IF;
 -- No recorded head: preserve the existing legacy singleton path, without
 -- assigning it a version, provenance, consent or amendment eligibility.
 RETURN NEXT snapshot;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.lock_supported_current_cancellation_snapshot(uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE OR REPLACE FUNCTION eogp.preview_booking_cancellation(
  p_organization_id uuid,
  p_booking_id uuid,
  p_actor_membership_id uuid,
  p_expected_booking_revision integer,
  p_cancellation_request_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_booking eogp.booking_records%ROWTYPE;
  v_found boolean;
  v_snapshot eogp.booking_confirmed_snapshots%ROWTYPE;
  v_policy eogp.cancellation_policy_revisions%ROWTYPE;
  v_request eogp.booking_cancellation_requests%ROWTYPE;
  v_space_ids uuid[];
  v_resource_count bigint;
  v_space_count bigint;
BEGIN
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.review'
  );

  SELECT * INTO v_booking
    FROM eogp.booking_records
   WHERE organization_id=p_organization_id AND id=p_booking_id
   FOR SHARE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.review'
  );
  IF NOT v_found THEN
    RAISE EXCEPTION 'booking not found' USING ERRCODE='P0002';
  END IF;
  IF v_booking.status<>'confirmed' THEN
    RAISE EXCEPTION 'only confirmed bookings can be previewed for cancellation' USING ERRCODE='55000';
  END IF;
  IF p_expected_booking_revision IS NULL
     OR p_expected_booking_revision<>v_booking.revision_number THEN
    RAISE EXCEPTION 'booking revision changed; refresh the cancellation preview' USING ERRCODE='40001';
  END IF;

  SELECT * INTO v_snapshot
    FROM eogp.lock_supported_current_cancellation_snapshot(p_organization_id,p_booking_id);
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.review'
  );
  IF NOT v_found OR v_snapshot.cancellation_policy_revision_id IS NULL THEN
    RAISE EXCEPTION 'confirmed booking has no pinned cancellation policy' USING ERRCODE='55000';
  END IF;

  SELECT * INTO v_policy
    FROM eogp.cancellation_policy_revisions
   WHERE organization_id=p_organization_id
     AND id=v_snapshot.cancellation_policy_revision_id
   FOR SHARE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.review'
  );
  IF NOT v_found OR v_policy.state NOT IN ('published','retired') THEN
    RAISE EXCEPTION 'pinned cancellation policy revision is unavailable' USING ERRCODE='55000';
  END IF;

  IF p_cancellation_request_id IS NOT NULL THEN
    SELECT * INTO v_request
      FROM eogp.booking_cancellation_requests
     WHERE organization_id=p_organization_id
       AND booking_id=p_booking_id
       AND id=p_cancellation_request_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'booking cancellation request not found' USING ERRCODE='P0002';
    END IF;
  END IF;

  SELECT count(*) FILTER (WHERE active.reservation_kind='resource'),
         count(*) FILTER (WHERE active.reservation_kind='space')
    INTO v_resource_count,v_space_count
    FROM (
      SELECT 'resource'::text AS reservation_kind
        FROM eogp.resource_reservations reservation
       WHERE reservation.organization_id=p_organization_id
         AND reservation.booking_id=p_booking_id
         AND reservation.status IN ('held','confirmed')
         AND reservation.ends_at>clock_timestamp()
      UNION ALL
      SELECT 'space'::text AS reservation_kind
        FROM eogp.venue_space_time_blocks reservation
       WHERE reservation.organization_id=p_organization_id
         AND reservation.booking_id=p_booking_id
         AND reservation.status='confirmed'
         AND reservation.ends_at>clock_timestamp()
    ) active;

  SELECT coalesce(array_agg(reservation.id ORDER BY reservation.id),ARRAY[]::uuid[])
    INTO v_space_ids
    FROM eogp.venue_space_time_blocks reservation
   WHERE reservation.organization_id=p_organization_id
     AND reservation.booking_id=p_booking_id
     AND reservation.status='confirmed'
     AND reservation.ends_at>clock_timestamp();

  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.review'
  );

  RETURN jsonb_build_object(
    'bookingId',p_booking_id,
    'bookingCode',v_booking.booking_code,
    'bookingStatus',v_booking.status,
    'bookingRevision',v_booking.revision_number,
    'cancellationRequestId',p_cancellation_request_id,
    'requestStatus',CASE WHEN p_cancellation_request_id IS NULL THEN NULL ELSE v_request.status END,
    'policyRevisionId',v_policy.id,
    'customerMode',v_policy.customer_mode,
    'publicTerms',v_policy.public_terms,
    'approvalRules',v_policy.approval_rules,
    'commercialRules',v_policy.commercial_rules,
    'noticeRules',v_policy.notice_rules,
    'priceSnapshot',v_snapshot.price_snapshot,
    'reservationRelease',jsonb_build_object(
      'resourceReservationIds',to_jsonb(ARRAY(
        SELECT reservation.id
          FROM eogp.resource_reservations reservation
         WHERE reservation.organization_id=p_organization_id
           AND reservation.booking_id=p_booking_id
           AND reservation.status IN ('held','confirmed')
           AND reservation.ends_at>clock_timestamp()
         ORDER BY reservation.id
      )),
      'spaceReservationIds',to_jsonb(v_space_ids),
      'resourceReservationCount',(
        SELECT count(*) FROM eogp.resource_reservations reservation
         WHERE reservation.organization_id=p_organization_id
           AND reservation.booking_id=p_booking_id
           AND reservation.status IN ('held','confirmed')
           AND reservation.ends_at>clock_timestamp()
      ),
      'spaceReservationCount',v_space_count,
      'totalReservationCount',v_resource_count+v_space_count
    ),
    'commercialEvaluation',jsonb_build_object(
      'state','manual_review_required',
      'automaticFeeCalculation',false,
      'calculatedFee',NULL,
      'moneyMovementExecuted',false,
      'note','The exact confirmed price and pinned commercial rules are preserved. No fee, deposit, refund or credit is inferred or moved automatically.'
    ),
    'selfServiceExecutionAvailable',false
  );
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.execute_booking_cancellation(
  p_organization_id uuid,
  p_booking_id uuid,
  p_cancellation_request_id uuid,
  p_actor_membership_id uuid,
  p_expected_booking_revision integer,
  p_reason_code text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_booking eogp.booking_records%ROWTYPE;
  v_found boolean;
  v_request eogp.booking_cancellation_requests%ROWTYPE;
  v_snapshot eogp.booking_confirmed_snapshots%ROWTYPE;
  v_policy eogp.cancellation_policy_revisions%ROWTYPE;
  v_existing_effect eogp.booking_cancellation_effects%ROWTYPE;
  v_reservation_ids uuid[];
  v_reservations_released bigint:=0;
  v_effect_id uuid:=gen_random_uuid();
  v_followup_id uuid:=gen_random_uuid();
  v_now timestamptz:=clock_timestamp();
  v_consequence_snapshot jsonb;
BEGIN
  IF p_reason_code IS NULL OR length(btrim(p_reason_code)) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'cancellation execution reason must contain 3 to 1000 characters' USING ERRCODE='22023';
  END IF;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.execute'
  );

  SELECT * INTO v_booking
    FROM eogp.booking_records
   WHERE organization_id=p_organization_id AND id=p_booking_id
   FOR UPDATE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.execute'
  );
  IF NOT v_found THEN
    RAISE EXCEPTION 'booking not found' USING ERRCODE='P0002';
  END IF;

  -- The booking lock serializes concurrent execution attempts. Re-check the
  -- immutable effect after acquiring it so a racing retry returns the first
  -- committed result instead of failing on the now-cancelled booking.
  SELECT * INTO v_existing_effect
    FROM eogp.booking_cancellation_effects
   WHERE organization_id=p_organization_id AND booking_id=p_booking_id;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.execute'
  );
  IF v_found THEN
    IF v_existing_effect.cancellation_request_id<>p_cancellation_request_id THEN
      RAISE EXCEPTION 'booking already has an effective cancellation for another request' USING ERRCODE='55000';
    END IF;
    RETURN jsonb_build_object(
      'bookingId',p_booking_id,'cancellationRequestId',p_cancellation_request_id,
      'effectId',v_existing_effect.id,'effectiveAt',v_existing_effect.effective_at,
      'resourceReleaseCompletedAt',v_existing_effect.resource_release_completed_at,
      'replayed',true
    );
  END IF;

  IF v_booking.status<>'confirmed' THEN
    RAISE EXCEPTION 'only confirmed bookings can be effectively cancelled' USING ERRCODE='55000';
  END IF;
  IF p_expected_booking_revision IS NULL
     OR p_expected_booking_revision<>v_booking.revision_number THEN
    RAISE EXCEPTION 'booking revision changed; refresh the cancellation preview' USING ERRCODE='40001';
  END IF;

  SELECT * INTO v_request
    FROM eogp.booking_cancellation_requests
   WHERE organization_id=p_organization_id
     AND booking_id=p_booking_id
     AND id=p_cancellation_request_id
   FOR UPDATE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.execute'
  );
  IF NOT v_found OR v_request.status<>'approved' THEN
    RAISE EXCEPTION 'an approved cancellation request for this booking is required' USING ERRCODE='55000';
  END IF;

  SELECT * INTO v_snapshot
    FROM eogp.lock_supported_current_cancellation_snapshot(p_organization_id,p_booking_id);
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.execute'
  );
  IF NOT v_found OR v_snapshot.cancellation_policy_revision_id IS NULL THEN
    RAISE EXCEPTION 'confirmed booking has no pinned cancellation policy' USING ERRCODE='55000';
  END IF;
  SELECT * INTO v_policy
    FROM eogp.cancellation_policy_revisions
   WHERE organization_id=p_organization_id
     AND id=v_snapshot.cancellation_policy_revision_id
   FOR SHARE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.execute'
  );
  IF NOT v_found OR v_policy.state<>'published' THEN
    RAISE EXCEPTION 'pinned cancellation policy revision is unavailable' USING ERRCODE='55000';
  END IF;
  IF v_policy.customer_mode='self_service' THEN
    RAISE EXCEPTION 'self-service policy must use the dedicated customer execution workflow' USING ERRCODE='55000';
  END IF;

  SELECT coalesce(array_agg(reservation_id ORDER BY reservation_id),ARRAY[]::uuid[])
    INTO v_reservation_ids
    FROM (
      SELECT reservation.id AS reservation_id
        FROM eogp.resource_reservations reservation
       WHERE reservation.organization_id=p_organization_id
         AND reservation.booking_id=p_booking_id
         AND reservation.status IN ('held','confirmed')
         AND reservation.ends_at>v_now
      UNION
      SELECT reservation.id AS reservation_id
        FROM eogp.venue_space_time_blocks reservation
       WHERE reservation.organization_id=p_organization_id
         AND reservation.booking_id=p_booking_id
         AND reservation.status='confirmed'
         AND reservation.ends_at>v_now
    ) reservations;

  UPDATE eogp.booking_records
     SET status='cancelled',cancelled_at=v_now,revision_number=revision_number+1
   WHERE organization_id=p_organization_id AND id=p_booking_id;

  UPDATE eogp.booking_cancellation_requests
     SET status='effective',resolved_at=v_now
   WHERE organization_id=p_organization_id
     AND booking_id=p_booking_id
     AND id=p_cancellation_request_id;

  IF cardinality(v_reservation_ids)>0 THEN
    v_reservations_released:=eogp.release_booking_reservations(
      p_organization_id,p_booking_id,v_reservation_ids,
      p_actor_membership_id,btrim(p_reason_code)
    );
  END IF;

  INSERT INTO eogp.booking_status_history(
    organization_id,booking_id,previous_status,new_status,actor_membership_id,
    reason_code,details,occurred_at
  ) VALUES(
    p_organization_id,p_booking_id,v_booking.status,'cancelled',
    p_actor_membership_id,btrim(p_reason_code),
    jsonb_build_object('cancellationRequestId',p_cancellation_request_id,'policyRevisionId',v_policy.id),
    v_now
  );

  v_consequence_snapshot:=jsonb_build_object(
    'evaluationState','manual_review_required',
    'policyRevisionId',v_policy.id,
    'customerMode',v_policy.customer_mode,
    'publicTerms',v_policy.public_terms,
    'approvalRules',v_policy.approval_rules,
    'commercialRules',v_policy.commercial_rules,
    'noticeRules',v_policy.notice_rules,
    'confirmedPriceSnapshot',v_snapshot.price_snapshot,
    'automaticFeeCalculation',false,
    'calculatedFee',NULL,
    'moneyMovementExecuted',false,
    'manualFollowUpRequired',true,
    'manualFollowUpReason','Review the pinned commercial rules and any deposit, fee, balance, refund or credit obligation. Eventor has not moved money.'
  );

  INSERT INTO eogp.booking_cancellation_effects(
    id,organization_id,booking_id,cancellation_request_id,policy_revision_id,
    effective_at,commercial_consequence_snapshot,resource_release_completed_at,
    executed_by_membership_id,executed_by_kind
  ) VALUES(
    v_effect_id,p_organization_id,p_booking_id,p_cancellation_request_id,v_policy.id,
    v_now,v_consequence_snapshot,v_now,p_actor_membership_id,'membership'
  );

  INSERT INTO eogp.booking_cancellation_followups(
    id,organization_id,cancellation_effect_id,followup_kind,status,notes_internal
  ) VALUES(
    v_followup_id,p_organization_id,v_effect_id,'other','open',
    'Review the pinned cancellation commercial rules and record any manually verified fee, deposit, balance, refund or credit outcome. No financial transaction was initiated by Eventor.'
  );

  INSERT INTO eogp.audit_events(
    organization_id,actor_organization_id,actor_membership_id,actor_kind,
    action,aggregate_type,aggregate_id,reason_code,safe_metadata,occurred_at
  ) VALUES(
    p_organization_id,p_organization_id,p_actor_membership_id,'membership',
    'booking.cancellation.effective','booking',p_booking_id,
    btrim(p_reason_code),
    jsonb_build_object(
      'cancellationRequestId',p_cancellation_request_id,
      'cancellationEffectId',v_effect_id,
      'policyRevisionId',v_policy.id,
      'reservationsReleased',v_reservations_released,
      'manualFollowUpId',v_followup_id
    ),v_now
  );

  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.execute'
  );

  RETURN jsonb_build_object(
    'bookingId',p_booking_id,
    'cancellationRequestId',p_cancellation_request_id,
    'effectId',v_effect_id,
    'followupId',v_followup_id,
    'status','cancelled',
    'effectiveAt',v_now,
    'reservationsReleased',v_reservations_released,
    'commercialEvaluationState','manual_review_required',
    'moneyMovementExecuted',false,
    'replayed',false
  );
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.assert_booking_cancellation_request_policy(
  p_organization_id uuid,
  p_booking_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_customer_mode text;
  v_policy_state text;
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'organization context mismatch' USING ERRCODE='42501';
  END IF;

  SELECT revision.customer_mode,revision.state
    INTO v_customer_mode,v_policy_state
    FROM eogp.lock_supported_current_cancellation_snapshot(p_organization_id,p_booking_id) snapshot
    JOIN eogp.cancellation_policy_revisions revision
      ON revision.organization_id=snapshot.organization_id
     AND revision.id=snapshot.cancellation_policy_revision_id
   WHERE snapshot.organization_id=p_organization_id
     AND snapshot.booking_id=p_booking_id
   FOR SHARE OF revision;
  IF NOT FOUND OR v_policy_state NOT IN ('published','retired') THEN
    RAISE EXCEPTION 'confirmed booking has no published pinned cancellation policy' USING ERRCODE='55000';
  END IF;
  IF v_customer_mode='self_service' THEN
    RAISE EXCEPTION 'self-service cancellation requires the dedicated direct-execution workflow' USING ERRCODE='55000';
  END IF;
  IF v_customer_mode NOT IN ('request_only','approval_required') THEN
    RAISE EXCEPTION 'confirmed booking cancellation policy mode is not supported for requests' USING ERRCODE='55000';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.enforce_booking_cancellation_pinned_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_pinned_policy_revision_id uuid;
BEGIN
  SELECT snapshot.cancellation_policy_revision_id
    INTO v_pinned_policy_revision_id
    FROM eogp.lock_supported_current_cancellation_snapshot(NEW.organization_id,NEW.booking_id) AS snapshot
   WHERE snapshot.organization_id = NEW.organization_id
     AND snapshot.booking_id = NEW.booking_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'confirmed booking snapshot is required before applying cancellation effects'
      USING ERRCODE = '23503';
  END IF;

  IF NEW.policy_revision_id IS DISTINCT FROM v_pinned_policy_revision_id THEN
    RAISE EXCEPTION 'cancellation effect policy must match the booking-confirmed snapshot'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;
