-- Preserve existing capability purposes, scope, signatures, ACLs and record
-- timestamps. Recheck current manager authority and wall-clock validity after
-- waits; a cached external reply needs its exact still-valid status credential.
CREATE OR REPLACE FUNCTION eogp.issue_external_booking_action_capability(
  p_organization_id uuid,
  p_booking_id uuid,
  p_booking_contact_id uuid,
  p_actor_membership_id uuid,
  p_action_code text,
  p_token_sha256 text,
  p_expires_at timestamptz,
  p_max_uses integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_booking_status text;
  v_found boolean;
  v_capability_id uuid:=gen_random_uuid();
  v_now timestamptz:=clock_timestamp();
BEGIN
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.manage'
  );
  IF p_action_code IS NULL OR p_action_code NOT IN ('booking_cancellation_request','booking_cancellation_status')
     OR p_token_sha256 IS NULL OR p_token_sha256 !~ '^[0-9a-f]{64}$'
     OR p_expires_at IS NULL OR p_expires_at<=v_now
     OR p_expires_at>v_now+interval '180 days'
     OR p_max_uses IS NULL OR p_max_uses NOT BETWEEN 1 AND 20
     OR (p_action_code='booking_cancellation_request' AND p_max_uses<>1) THEN
    RAISE EXCEPTION 'external booking action capability parameters are invalid' USING ERRCODE='22023';
  END IF;

  -- Lock capabilities before the contact and booking, matching the submit
  -- command's lock order to avoid issuance/submission deadlocks.
  PERFORM 1
    FROM eogp.external_action_capabilities capability
   WHERE capability.organization_id=p_organization_id
     AND capability.booking_id=p_booking_id
     AND capability.booking_contact_id=p_booking_contact_id
     AND capability.action_code=p_action_code
     AND capability.revoked_at IS NULL
   FOR UPDATE;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.manage'
  );

  PERFORM 1
    FROM eogp.booking_party_contacts contact
   WHERE contact.organization_id=p_organization_id
     AND contact.booking_id=p_booking_id
     AND contact.id=p_booking_contact_id
     AND contact.authorized_actions @> ARRAY[p_action_code]::text[]
   FOR SHARE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.manage'
  );
  IF NOT v_found THEN
    RAISE EXCEPTION 'booking contact is not authorized for this external action' USING ERRCODE='42501';
  END IF;

  SELECT status INTO v_booking_status
    FROM eogp.booking_records
   WHERE organization_id=p_organization_id AND id=p_booking_id
   FOR UPDATE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.manage'
  );
  IF NOT v_found THEN
    RAISE EXCEPTION 'booking not found' USING ERRCODE='P0002';
  END IF;
  IF p_action_code='booking_cancellation_request' AND v_booking_status<>'confirmed' THEN
    RAISE EXCEPTION 'cancellation request capability requires a confirmed booking' USING ERRCODE='55000';
  END IF;
  IF p_action_code='booking_cancellation_status' AND NOT EXISTS (
    SELECT 1
      FROM eogp.booking_cancellation_requests request
     WHERE request.organization_id=p_organization_id
       AND request.booking_id=p_booking_id
       AND request.requester_contact_id=p_booking_contact_id
  ) THEN
    RAISE EXCEPTION 'no cancellation request exists for this booking contact' USING ERRCODE='P0002';
  END IF;

  IF p_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'external booking action validity expired while issuing' USING ERRCODE='55000';
  END IF;

  -- Issuing a successor link invalidates older links for the same contact/action.
  UPDATE eogp.external_action_capabilities
     SET revoked_at=v_now
   WHERE organization_id=p_organization_id
     AND booking_id=p_booking_id
     AND booking_contact_id=p_booking_contact_id
     AND action_code=p_action_code
     AND revoked_at IS NULL;

  INSERT INTO eogp.external_action_capabilities(
    id,organization_id,booking_id,booking_contact_id,action_code,
    token_sha256,issued_at,expires_at,max_uses,created_by_membership_id
  ) VALUES(
    v_capability_id,p_organization_id,p_booking_id,p_booking_contact_id,p_action_code,
    p_token_sha256,v_now,p_expires_at,p_max_uses,p_actor_membership_id
  );

  INSERT INTO eogp.audit_events(
    organization_id,actor_organization_id,actor_membership_id,actor_kind,
    action,aggregate_type,aggregate_id,reason_code,safe_metadata,occurred_at
  ) VALUES(
    p_organization_id,p_organization_id,p_actor_membership_id,'membership',
    'booking.external_action_capability.issued','booking',p_booking_id,
    'external_booking_action_capability_issued',
    jsonb_build_object('capabilityId',v_capability_id,'bookingContactId',p_booking_contact_id,
      'actionCode',p_action_code,'expiresAt',p_expires_at,'maxUses',p_max_uses),v_now
  );

  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.manage'
  );
  IF p_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'external booking action validity expired while issuing' USING ERRCODE='55000';
  END IF;

  RETURN jsonb_build_object(
    'capabilityId',v_capability_id,'bookingId',p_booking_id,
    'bookingContactId',p_booking_contact_id,'action',p_action_code,
    'expiresAt',p_expires_at,'maxUses',p_max_uses,'state','active'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.revoke_external_booking_action_capability(
  p_organization_id uuid,
  p_booking_id uuid,
  p_capability_id uuid,
  p_actor_membership_id uuid,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_capability eogp.external_action_capabilities%ROWTYPE;
  v_found boolean;
  v_now timestamptz:=clock_timestamp();
BEGIN
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.manage'
  );
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'a revocation reason between 3 and 1000 characters is required' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_capability
    FROM eogp.external_action_capabilities
   WHERE organization_id=p_organization_id
     AND booking_id=p_booking_id
     AND id=p_capability_id
     AND action_code IN ('booking_cancellation_request','booking_cancellation_status')
   FOR UPDATE;
  v_found:=FOUND;
  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.manage'
  );
  IF NOT v_found THEN
    RAISE EXCEPTION 'external booking action capability not found' USING ERRCODE='P0002';
  END IF;

  IF v_capability.revoked_at IS NULL THEN
    UPDATE eogp.external_action_capabilities
       SET revoked_at=v_now
     WHERE organization_id=p_organization_id AND id=p_capability_id;
    INSERT INTO eogp.audit_events(
      organization_id,actor_organization_id,actor_membership_id,actor_kind,
      action,aggregate_type,aggregate_id,reason_code,safe_metadata,occurred_at
    ) VALUES(
      p_organization_id,p_organization_id,p_actor_membership_id,'membership',
      'booking.external_action_capability.revoked','booking',p_booking_id,
      'external_booking_action_capability_revoked',
      jsonb_build_object('capabilityId',p_capability_id,'reason',btrim(p_reason)),v_now
    );
  END IF;

  PERFORM eogp.assert_booking_cancellation_permission(
    p_organization_id,p_booking_id,p_actor_membership_id,'booking.manage'
  );

  RETURN jsonb_build_object(
    'capabilityId',p_capability_id,'bookingId',p_booking_id,
    'state','revoked','revokedAt',coalesce(v_capability.revoked_at,v_now)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.submit_external_booking_cancellation_request(
  p_token_sha256 text,
  p_idempotency_key_sha256 text,
  p_request_sha256 text,
  p_reason_code text,
  p_explanation_ciphertext bytea,
  p_status_token_sha256 text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_organization_id uuid;
  v_capability_id uuid;
  v_capability eogp.external_action_capabilities%ROWTYPE;
  v_booking eogp.booking_records%ROWTYPE;
  v_existing_request_sha256 text;
  v_existing_response jsonb;
  v_request_id uuid:=gen_random_uuid();
  v_status_capability_id uuid:=gen_random_uuid();
  v_now timestamptz:=clock_timestamp();
  v_result jsonb;
  v_next_use_count integer;
  v_status_expires_at timestamptz;
BEGIN
  IF p_token_sha256 IS NULL OR p_token_sha256 !~ '^[0-9a-f]{64}$'
     OR p_idempotency_key_sha256 IS NULL OR p_idempotency_key_sha256 !~ '^[0-9a-f]{64}$'
     OR p_request_sha256 IS NULL OR p_request_sha256 !~ '^[0-9a-f]{64}$'
     OR p_reason_code IS NULL OR length(btrim(p_reason_code)) NOT BETWEEN 2 AND 100
     OR p_reason_code NOT SIMILAR TO '[a-z][a-z0-9_]{1,99}'
     OR (p_explanation_ciphertext IS NOT NULL AND
         (octet_length(p_explanation_ciphertext)>16384
          OR substring(p_explanation_ciphertext FROM 1 FOR 3)<>convert_to('EV1','UTF8'))) THEN
    RAISE EXCEPTION 'external booking cancellation request is invalid' USING ERRCODE='22023';
  END IF;
  IF p_status_token_sha256 IS NULL OR p_status_token_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'external booking cancellation status capability is invalid' USING ERRCODE='22023';
  END IF;
  SELECT organization_id,capability_id
    INTO v_organization_id,v_capability_id
    FROM eogp.external_booking_action_capability_lookup
   WHERE token_sha256=p_token_sha256;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'external booking action capability not found' USING ERRCODE='P0002';
  END IF;
  PERFORM set_config('app.organization_id',v_organization_id::text,true);

  SELECT * INTO v_capability
    FROM eogp.external_action_capabilities
   WHERE organization_id=v_organization_id
     AND id=v_capability_id
     AND token_sha256=p_token_sha256
     AND action_code='booking_cancellation_request'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'external booking action capability not found' USING ERRCODE='P0002';
  END IF;

  SELECT request_sha256,response_body
    INTO v_existing_request_sha256,v_existing_response
    FROM eogp.booking_cancellation_capability_idempotency
   WHERE organization_id=v_organization_id
     AND capability_id=v_capability_id
     AND idempotency_key_sha256=p_idempotency_key_sha256
   FOR UPDATE;
  IF FOUND THEN
    IF v_existing_request_sha256<>p_request_sha256 THEN
      RAISE EXCEPTION 'external cancellation idempotency key was reused with a different request' USING ERRCODE='55000';
    END IF;
    -- Consumed/expired request credentials can replay only while their exact
    -- separate status credential still supplies current read authority.
    SELECT status_capability.expires_at INTO v_status_expires_at
      FROM eogp.external_action_capabilities status_capability
     WHERE status_capability.organization_id=v_organization_id
       AND status_capability.id=(v_existing_response->>'statusCapabilityId')::uuid
       AND status_capability.token_sha256=p_status_token_sha256
       AND status_capability.action_code='booking_cancellation_status'
       AND status_capability.revoked_at IS NULL
       AND status_capability.expires_at>clock_timestamp()
     FOR SHARE;
    IF NOT FOUND OR v_status_expires_at<=clock_timestamp() THEN
      RAISE EXCEPTION 'external cancellation status token does not match a current original submission' USING ERRCODE='55000';
    END IF;
    RETURN jsonb_set(v_existing_response,'{replayed}','true'::jsonb,true);
  END IF;

  IF v_capability.revoked_at IS NOT NULL
     OR v_capability.expires_at<=clock_timestamp()
     OR v_capability.use_count>=v_capability.max_uses THEN
    RAISE EXCEPTION 'external booking action capability is expired, revoked or already used' USING ERRCODE='55000';
  END IF;

  PERFORM 1
    FROM eogp.booking_party_contacts contact
   WHERE contact.organization_id=v_organization_id
     AND contact.booking_id=v_capability.booking_id
     AND contact.id=v_capability.booking_contact_id
     AND contact.authorized_actions @> ARRAY['booking_cancellation_request']::text[]
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'external booking contact is no longer authorized' USING ERRCODE='42501';
  END IF;
  IF v_capability.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'external booking action capability expired while submitting' USING ERRCODE='55000';
  END IF;

  SELECT * INTO v_booking
    FROM eogp.booking_records
   WHERE organization_id=v_organization_id AND id=v_capability.booking_id
   FOR UPDATE;
  IF NOT FOUND OR v_booking.status<>'confirmed' THEN
    RAISE EXCEPTION 'booking is no longer eligible for cancellation request' USING ERRCODE='55000';
  END IF;
  IF v_capability.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'external booking action capability expired while submitting' USING ERRCODE='55000';
  END IF;
  PERFORM eogp.assert_booking_cancellation_request_policy(v_organization_id,v_booking.id);
  IF v_capability.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'external booking action capability expired while submitting' USING ERRCODE='55000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM eogp.booking_cancellation_requests request
     WHERE request.organization_id=v_organization_id
       AND request.booking_id=v_booking.id
       AND request.status IN ('submitted','under_review','approved')
  ) THEN
    RAISE EXCEPTION 'an unresolved cancellation request already exists for this booking' USING ERRCODE='23505';
  END IF;

  INSERT INTO eogp.booking_cancellation_requests(
    id,organization_id,booking_id,requester_kind,requester_contact_id,
    external_capability_id,reason_code,explanation_ciphertext,status,requested_at
  ) VALUES(
    v_request_id,v_organization_id,v_booking.id,'external_contact',
    v_capability.booking_contact_id,v_capability.id,btrim(p_reason_code),
    p_explanation_ciphertext,'submitted',v_now
  );

  IF v_capability.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'external booking action capability expired while submitting' USING ERRCODE='55000';
  END IF;

  v_next_use_count:=v_capability.use_count+1;
  -- Issue a reusable, read-only status capability for this exact
  -- contact/request. The raw token is never stored; the API derives it
  -- deterministically from its server-side capability key and idempotency
  -- tuple so a safe replay can return the same link.
  INSERT INTO eogp.external_action_capabilities(
    id,organization_id,booking_id,booking_contact_id,action_code,
    token_sha256,issued_at,expires_at,max_uses,created_by_membership_id
  ) VALUES(
    v_status_capability_id,v_organization_id,v_booking.id,
    v_capability.booking_contact_id,'booking_cancellation_status',
    p_status_token_sha256,v_now,v_now+interval '30 days',1,
    v_capability.created_by_membership_id
  );

  UPDATE eogp.external_action_capabilities
     SET use_count=v_next_use_count,
         revoked_at=CASE WHEN v_next_use_count>=max_uses THEN v_now ELSE revoked_at END
   WHERE organization_id=v_organization_id AND id=v_capability.id;

  INSERT INTO eogp.audit_events(
    organization_id,actor_external_capability_id,actor_kind,
    action,aggregate_type,aggregate_id,reason_code,safe_metadata,occurred_at
  ) VALUES(
    v_organization_id,v_capability.id,'external_capability',
    'booking.cancellation.requested','booking_cancellation_request',v_request_id,
    'customer_cancellation_requested',
    jsonb_build_object('bookingId',v_booking.id,'reasonCode',btrim(p_reason_code)),v_now
  );

  v_result:=jsonb_build_object(
    'requestId',v_request_id,'bookingCode',v_booking.booking_code,
    'statusCapabilityId',v_status_capability_id,
    'status','submitted','requestedAt',v_now,'replayed',false
  );
  INSERT INTO eogp.booking_cancellation_capability_idempotency(
    organization_id,capability_id,idempotency_key_sha256,request_sha256,response_body
  ) VALUES(
    v_organization_id,v_capability.id,p_idempotency_key_sha256,p_request_sha256,v_result
  );
  IF v_capability.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'external booking action capability expired while submitting' USING ERRCODE='55000';
  END IF;

  RETURN v_result;
END;
$function$;
