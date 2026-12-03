-- Keep pending approval distinct from retained historical decisions.
-- Unknown/current-mismatched sources cannot acquire a fresh approval.
CREATE FUNCTION eogp.assert_booking_cancellation_request_current_source(p_org uuid,p_booking uuid,p_request uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE original eogp.booking_confirmed_snapshots%ROWTYPE;observed eogp.booking_commercial_source_versions%ROWTYPE;current_id uuid;book_offer uuid;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL OR p_request IS NULL THEN RAISE EXCEPTION 'exact cancellation approval source scope is required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'cancellation approval source tenant mismatch' USING ERRCODE='42501';END IF;
 SELECT * INTO original FROM eogp.lock_supported_current_cancellation_snapshot(p_org,p_booking);
 SELECT version.* INTO observed FROM eogp.booking_cancellation_request_sources source
 JOIN eogp.booking_commercial_source_versions version ON version.organization_id=source.organization_id AND version.booking_id=source.booking_id AND version.id=source.observed_source_version_id
 WHERE source.organization_id=p_org AND source.booking_id=p_booking AND source.request_id=p_request FOR SHARE OF version;
 -- Preserve old initial-only approval behavior where no historical version
 -- fact exists. Never manufacture observation, review or customer consent.
 IF NOT FOUND THEN RETURN;END IF;
 SELECT current_version_id INTO current_id FROM eogp.booking_commercial_source_heads WHERE organization_id=p_org AND booking_id=p_booking FOR SHARE;
 SELECT source_offer_revision_id INTO book_offer FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 IF original.id IS NULL OR observed.version_number<>1 OR observed.source_kind<>'initial_snapshot'
  OR observed.initial_snapshot_id IS DISTINCT FROM original.id OR observed.offer_revision_id IS DISTINCT FROM original.offer_revision_id
  OR observed.offer_revision_id IS DISTINCT FROM book_offer OR (current_id IS NOT NULL AND current_id<>observed.id) THEN
  RAISE EXCEPTION 'cancellation request source changed; a fresh request review is required' USING ERRCODE='40001';END IF;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_cancellation_request_current_source(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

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

  -- Match execution's booking-before-request order. The early share lock
  -- prevents approval from taking a request lock while waiting on execution's
  -- booking lock. Rejection/return retain their original path.
  IF p_decision='approved' THEN
    PERFORM 1 FROM eogp.lock_supported_current_cancellation_snapshot(p_organization_id,p_booking_id);
    PERFORM eogp.assert_booking_cancellation_permission(
      p_organization_id,p_booking_id,p_actor_membership_id,v_permission
    );
  END IF;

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

  IF p_decision='approved' THEN
    PERFORM eogp.assert_booking_cancellation_request_current_source(p_organization_id,p_booking_id,p_request_id);
    PERFORM eogp.assert_booking_cancellation_permission(
      p_organization_id,p_booking_id,p_actor_membership_id,v_permission
    );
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
