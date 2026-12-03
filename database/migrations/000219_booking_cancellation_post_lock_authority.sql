-- Preserve existing cancellation business rules, signatures and ACLs.
-- Current permission is required after waits and before protected return,
-- including existing-effect retries and cancellation with no future releases.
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
    FROM eogp.booking_confirmed_snapshots
   WHERE organization_id=p_organization_id AND booking_id=p_booking_id
   FOR SHARE;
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
    FROM eogp.booking_confirmed_snapshots
   WHERE organization_id=p_organization_id AND booking_id=p_booking_id
   FOR SHARE;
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


CREATE OR REPLACE FUNCTION eogp.assert_booking_cancellation_request_permission(
  p_organization_id uuid,
  p_booking_id uuid,
  p_request_id uuid,
  p_actor_membership_id uuid,
  p_permission_code text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE v_found boolean;
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'organization context mismatch' USING ERRCODE='42501';
  END IF;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,p_permission_code
  );
  PERFORM 1
    FROM eogp.booking_cancellation_requests request
   WHERE request.organization_id=p_organization_id
     AND request.booking_id=p_booking_id
     AND request.id=p_request_id
   FOR SHARE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,p_permission_code
  );
  IF NOT v_found THEN
    RAISE EXCEPTION 'booking cancellation request not found' USING ERRCODE='P0002';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.decide_booking_cancellation_request(
  p_organization_id uuid,
  p_booking_id uuid,
  p_request_id uuid,
  p_actor_membership_id uuid,
  p_decision text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_request eogp.booking_cancellation_requests%ROWTYPE;
  v_found boolean;
  v_decision_id uuid:=gen_random_uuid();
  v_decided_at timestamptz:=clock_timestamp();
  v_permission text;
  v_next_status text;
  v_resolved_at timestamptz;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('approved','rejected','returned_for_changes') THEN
    RAISE EXCEPTION 'unsupported booking cancellation decision' USING ERRCODE='22023';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'a decision reason between 3 and 1000 characters is required' USING ERRCODE='22023';
  END IF;

  v_permission:=CASE WHEN p_decision='returned_for_changes'
    THEN 'booking.cancellation.review' ELSE 'booking.cancellation.approve' END;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,v_permission
  );

  SELECT * INTO v_request
    FROM eogp.booking_cancellation_requests
   WHERE organization_id=p_organization_id
     AND booking_id=p_booking_id
     AND id=p_request_id
   FOR UPDATE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,v_permission
  );
  IF NOT v_found THEN
    RAISE EXCEPTION 'booking cancellation request not found' USING ERRCODE='P0002';
  END IF;
  IF v_request.status NOT IN ('submitted','under_review') THEN
    RAISE EXCEPTION 'only submitted or under-review requests may be decided' USING ERRCODE='55000';
  END IF;

  v_next_status:=CASE WHEN p_decision='returned_for_changes' THEN 'submitted' ELSE p_decision END;
  v_resolved_at:=CASE WHEN p_decision='returned_for_changes' THEN NULL ELSE v_decided_at END;

  INSERT INTO eogp.booking_cancellation_decisions(
    id,organization_id,booking_id,cancellation_request_id,decision,
    actor_membership_id,reason,decided_at
  ) VALUES(
    v_decision_id,p_organization_id,p_booking_id,p_request_id,
    p_decision,p_actor_membership_id,btrim(p_reason),v_decided_at
  );

  UPDATE eogp.booking_cancellation_requests
     SET status=v_next_status,resolved_at=v_resolved_at
   WHERE organization_id=p_organization_id
     AND booking_id=p_booking_id
     AND id=p_request_id;

  INSERT INTO eogp.audit_events(
    organization_id,actor_organization_id,actor_membership_id,actor_kind,
    action,aggregate_type,aggregate_id,reason_code,safe_metadata
  ) VALUES(
    p_organization_id,p_organization_id,p_actor_membership_id,'membership',
    'booking.cancellation.request_decided','booking_cancellation_request',p_request_id,
    'booking_cancellation_request_decided',
    jsonb_build_object('bookingId',p_booking_id,'decision',p_decision,'nextStatus',v_next_status)
  );

  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,v_permission
  );

  RETURN jsonb_build_object(
    'requestId',p_request_id,'bookingId',p_booking_id,
    'decisionId',v_decision_id,'decision',p_decision,'status',v_next_status,
    'decidedAt',v_decided_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.submit_booking_cancellation_request(
  p_organization_id uuid,
  p_booking_id uuid,
  p_actor_membership_id uuid,
  p_reason_code text,
  p_explanation_ciphertext bytea DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_booking eogp.booking_records%ROWTYPE;
  v_found boolean;
  v_request_id uuid:=gen_random_uuid();
  v_requested_at timestamptz:=clock_timestamp();
BEGIN
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.request'
  );
  IF p_reason_code IS NULL
     OR length(btrim(p_reason_code)) NOT BETWEEN 2 AND 100
     OR p_reason_code NOT SIMILAR TO '[a-z][a-z0-9_]{1,99}'
     OR (p_explanation_ciphertext IS NOT NULL AND octet_length(p_explanation_ciphertext)>16384) THEN
    RAISE EXCEPTION 'cancellation request reason or explanation is invalid' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_booking
    FROM eogp.booking_records
   WHERE organization_id=p_organization_id AND id=p_booking_id
   FOR UPDATE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.request'
  );
  IF NOT v_found THEN
    RAISE EXCEPTION 'booking not found' USING ERRCODE='P0002';
  END IF;
  IF v_booking.status <> 'confirmed' THEN
    RAISE EXCEPTION 'only confirmed bookings may receive a cancellation request' USING ERRCODE='55000';
  END IF;
  PERFORM eogp.assert_booking_cancellation_request_policy(p_organization_id,p_booking_id);
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.request'
  );
  IF EXISTS (
    SELECT 1 FROM eogp.booking_cancellation_requests request
     WHERE request.organization_id=p_organization_id
       AND request.booking_id=p_booking_id
       AND request.status IN ('submitted','under_review','approved')
  ) THEN
    RAISE EXCEPTION 'an unresolved cancellation request already exists for this booking' USING ERRCODE='23505';
  END IF;

  INSERT INTO eogp.booking_cancellation_requests(
    id,organization_id,booking_id,requester_kind,requester_membership_id,
    reason_code,explanation_ciphertext,status,requested_at
  ) VALUES (
    v_request_id,p_organization_id,p_booking_id,'organization_member',
    p_actor_membership_id,btrim(p_reason_code),p_explanation_ciphertext,'submitted',v_requested_at
  );

  INSERT INTO eogp.audit_events(
    organization_id,actor_organization_id,actor_membership_id,actor_kind,
    action,aggregate_type,aggregate_id,reason_code,safe_metadata
  ) VALUES (
    p_organization_id,p_organization_id,p_actor_membership_id,'membership',
    'booking.cancellation.requested','booking_cancellation_request',v_request_id,
    'booking_cancellation_requested',
    jsonb_build_object('bookingId',p_booking_id,'requesterKind','organization_member','reasonCode',btrim(p_reason_code))
  );

  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.cancellation.request'
  );

  RETURN jsonb_build_object(
    'requestId',v_request_id,'bookingId',p_booking_id,'status','submitted',
    'reasonCode',btrim(p_reason_code),'requestedAt',v_requested_at
  );
END;
$function$;
