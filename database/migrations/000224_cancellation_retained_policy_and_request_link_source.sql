-- Retained evidence is independent of current action eligibility.
CREATE FUNCTION eogp.read_retained_initial_booking_policy(p_org uuid,p_booking uuid,p_version uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE policy_id uuid;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL THEN RAISE EXCEPTION 'exact retained booking policy scope is required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'retained policy tenant mismatch' USING ERRCODE='42501';END IF;
 IF p_version IS NULL THEN
  -- Legacy original-confirmation context, not an invented request/link version.
  SELECT cancellation_policy_revision_id INTO policy_id FROM eogp.booking_confirmed_snapshots WHERE organization_id=p_org AND booking_id=p_booking;
 ELSE
  SELECT snapshot.cancellation_policy_revision_id INTO policy_id
  FROM eogp.booking_commercial_source_versions version
  JOIN eogp.booking_confirmed_snapshots snapshot ON snapshot.organization_id=version.organization_id AND snapshot.booking_id=version.booking_id AND snapshot.id=version.initial_snapshot_id AND snapshot.offer_revision_id=version.offer_revision_id
  JOIN eogp.booking_records booking ON booking.organization_id=version.organization_id AND booking.id=version.booking_id AND booking.source_offer_revision_id=version.offer_revision_id
  WHERE version.organization_id=p_org AND version.booking_id=p_booking AND version.id=p_version AND version.version_number=1 AND version.source_kind='initial_snapshot';
 END IF;
 -- Unknown recorded history stays unavailable; never substitute current terms.
 RETURN policy_id;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_retained_initial_booking_policy(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_booking_cancellation_capability_current_source(p_org uuid,p_booking uuid,p_capability uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE original eogp.booking_confirmed_snapshots%ROWTYPE;observed eogp.booking_commercial_source_versions%ROWTYPE;current_id uuid;book_offer uuid;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL OR p_capability IS NULL THEN RAISE EXCEPTION 'exact cancellation request capability source scope is required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'cancellation request capability source tenant mismatch' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.external_action_capabilities WHERE organization_id=p_org AND booking_id=p_booking AND id=p_capability AND action_code='booking_cancellation_request') THEN RAISE EXCEPTION 'request capability source is unavailable' USING ERRCODE='P0002';END IF;
 SELECT * INTO original FROM eogp.lock_supported_current_cancellation_snapshot(p_org,p_booking);
 SELECT version.* INTO observed FROM eogp.booking_cancellation_capability_sources source
 JOIN eogp.booking_commercial_source_versions version ON version.organization_id=source.organization_id AND version.booking_id=source.booking_id AND version.id=source.observed_source_version_id
 WHERE source.organization_id=p_org AND source.booking_id=p_booking AND source.capability_id=p_capability FOR SHARE OF version;
 -- Preserve old initial-only request-link behavior where no historical version
 -- fact exists. Never manufacture observation, review or customer consent.
 IF NOT FOUND THEN RETURN;END IF;
 SELECT current_version_id INTO current_id FROM eogp.booking_commercial_source_heads WHERE organization_id=p_org AND booking_id=p_booking FOR SHARE;
 SELECT source_offer_revision_id INTO book_offer FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 IF original.id IS NULL OR observed.version_number<>1 OR observed.source_kind<>'initial_snapshot'
  OR observed.initial_snapshot_id IS DISTINCT FROM original.id OR observed.offer_revision_id IS DISTINCT FROM original.offer_revision_id
  OR observed.offer_revision_id IS DISTINCT FROM book_offer OR (current_id IS NOT NULL AND current_id<>observed.id) THEN
  RAISE EXCEPTION 'cancellation link source changed; a fresh link is required' USING ERRCODE='40001';END IF;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_cancellation_capability_current_source(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


CREATE OR REPLACE FUNCTION eogp.get_booking_cancellation_requests(
  p_organization_id uuid,
  p_actor_membership_id uuid,
  p_status text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_items jsonb;
  v_total bigint;
BEGIN
  IF nullif(current_setting('app.organization_id', true), '')::uuid
       IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'organization context mismatch' USING ERRCODE = '42501';
  END IF;
  PERFORM eogp.assert_booking_cancellation_queue_permission(
    p_organization_id, p_actor_membership_id
  );
  IF p_status IS NOT NULL AND p_status NOT IN
      ('submitted','under_review','approved','rejected','withdrawn','expired','effective') THEN
    RAISE EXCEPTION 'invalid booking cancellation request status' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100
     OR p_offset IS NULL OR p_offset < 0 OR p_offset > 100000 THEN
    RAISE EXCEPTION 'invalid booking cancellation queue pagination' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)
    INTO v_total
    FROM eogp.booking_cancellation_requests request
   WHERE request.organization_id = p_organization_id
     AND ((p_status IS NULL AND request.status IN ('submitted','under_review','approved')) OR request.status = p_status);

  SELECT coalesce(jsonb_agg(item ORDER BY item->>'requestedAt' DESC, item->>'requestId'), '[]'::jsonb)
    INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'requestId', request.id,
        'bookingId', booking.id,
        'bookingCode', booking.booking_code,
        'bookingStatus', booking.status,
        'requesterKind', request.requester_kind,
        'status', request.status,
        'reasonCode', request.reason_code,
        'requestedAt', request.requested_at,
        'resolvedAt', request.resolved_at,
        'policyRevisionId', eogp.read_retained_initial_booking_policy(request.organization_id,request.booking_id,source.observed_source_version_id),
        'decisions', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'decision', decision.decision,
            'reason', decision.reason,
            'decidedAt', decision.decided_at
          ) ORDER BY decision.decided_at, decision.id)
          FROM eogp.booking_cancellation_decisions decision
          WHERE decision.organization_id = request.organization_id
            AND decision.booking_id = request.booking_id
            AND decision.cancellation_request_id = request.id
        ), '[]'::jsonb)
      ) AS item
      FROM eogp.booking_cancellation_requests request
      JOIN eogp.booking_records booking
        ON booking.organization_id = request.organization_id
       AND booking.id = request.booking_id
      LEFT JOIN eogp.booking_cancellation_request_sources source
        ON source.organization_id=request.organization_id AND source.booking_id=request.booking_id AND source.request_id=request.id
      WHERE request.organization_id = p_organization_id
        AND ((p_status IS NULL AND request.status IN ('submitted','under_review','approved')) OR request.status = p_status)
      ORDER BY request.requested_at DESC, request.id
      LIMIT p_limit OFFSET p_offset
    ) page;

  PERFORM eogp.assert_booking_cancellation_queue_permission(p_organization_id,p_actor_membership_id);

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', p_limit,
    'offset', p_offset
  );
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.get_booking_cancellation_requests_for_booking(
  p_organization_id uuid,
  p_booking_id uuid,
  p_actor_membership_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_member_status text;
  v_items jsonb;
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id
     OR nullif(current_setting('app.actor_membership_id',true),'')::uuid
          IS DISTINCT FROM p_actor_membership_id THEN
    RAISE EXCEPTION 'booking cancellation actor context mismatch' USING ERRCODE='42501';
  END IF;

  SELECT status INTO v_member_status
    FROM eogp.organization_memberships
   WHERE organization_id=p_organization_id AND id=p_actor_membership_id
   FOR SHARE;
  IF NOT FOUND OR v_member_status<>'active' THEN
    RAISE EXCEPTION 'active organization membership is required' USING ERRCODE='42501';
  END IF;

  PERFORM 1
    FROM eogp.user_role_grants user_grant
    JOIN eogp.role_permissions role_permission
      ON role_permission.organization_id=user_grant.organization_id
     AND role_permission.role_id=user_grant.role_id
   WHERE user_grant.organization_id=p_organization_id
     AND user_grant.membership_id=p_actor_membership_id
     AND user_grant.revoked_at IS NULL
     AND (user_grant.expires_at IS NULL OR user_grant.expires_at>clock_timestamp())
     AND role_permission.permission_code IN ('booking.cancellation.review','booking.cancellation.approve')
     AND (
       user_grant.scope_kind='organization'
       OR (user_grant.scope_kind='booking' AND user_grant.scope_booking_id=p_booking_id)
     )
   FOR SHARE OF user_grant,role_permission;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking cancellation review or approval permission is required for this booking'
      USING ERRCODE='42501';
  END IF;

  SELECT coalesce(jsonb_agg(item ORDER BY item->>'requestedAt' DESC,item->>'requestId'),'[]'::jsonb)
    INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'requestId',request.id,
        'bookingId',request.booking_id,
        'bookingRevision',booking.revision_number,
        'requesterKind',request.requester_kind,
        'status',request.status,
        'reasonCode',request.reason_code,
        'explanationCiphertextBase64',CASE
          WHEN request.explanation_ciphertext IS NULL THEN NULL
          ELSE encode(request.explanation_ciphertext,'base64') END,
        'requestedAt',request.requested_at,
        'resolvedAt',request.resolved_at,
        'policyRevisionId',eogp.read_retained_initial_booking_policy(request.organization_id,request.booking_id,source.observed_source_version_id),
        'decisions',coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'decision',decision.decision,
            'reason',decision.reason,
            'decidedAt',decision.decided_at
          ) ORDER BY decision.decided_at,decision.id)
          FROM eogp.booking_cancellation_decisions decision
          WHERE decision.organization_id=request.organization_id
            AND decision.booking_id=request.booking_id
            AND decision.cancellation_request_id=request.id
        ),'[]'::jsonb)
      ) AS item
      FROM eogp.booking_cancellation_requests request
      JOIN eogp.booking_records booking
        ON booking.organization_id=request.organization_id
       AND booking.id=request.booking_id
      LEFT JOIN eogp.booking_cancellation_request_sources source
        ON source.organization_id=request.organization_id AND source.booking_id=request.booking_id AND source.request_id=request.id
      WHERE request.organization_id=p_organization_id
        AND request.booking_id=p_booking_id
    ) page;
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id
     OR nullif(current_setting('app.actor_membership_id',true),'')::uuid
          IS DISTINCT FROM p_actor_membership_id THEN
    RAISE EXCEPTION 'booking cancellation actor context mismatch' USING ERRCODE='42501';
  END IF;

  SELECT status INTO v_member_status
    FROM eogp.organization_memberships
   WHERE organization_id=p_organization_id AND id=p_actor_membership_id
   FOR SHARE;
  IF NOT FOUND OR v_member_status<>'active' THEN
    RAISE EXCEPTION 'active organization membership is required' USING ERRCODE='42501';
  END IF;

  PERFORM 1
    FROM eogp.user_role_grants user_grant
    JOIN eogp.role_permissions role_permission
      ON role_permission.organization_id=user_grant.organization_id
     AND role_permission.role_id=user_grant.role_id
   WHERE user_grant.organization_id=p_organization_id
     AND user_grant.membership_id=p_actor_membership_id
     AND user_grant.revoked_at IS NULL
     AND (user_grant.expires_at IS NULL OR user_grant.expires_at>clock_timestamp())
     AND role_permission.permission_code IN ('booking.cancellation.review','booking.cancellation.approve')
     AND (
       user_grant.scope_kind='organization'
       OR (user_grant.scope_kind='booking' AND user_grant.scope_booking_id=p_booking_id)
     )
   FOR SHARE OF user_grant,role_permission;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking cancellation review or approval permission is required for this booking'
      USING ERRCODE='42501';
  END IF;

  RETURN v_items;
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.resolve_external_booking_action_capability(
  p_token_sha256 text,
  p_action_code text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_organization_id uuid;
  v_capability_id uuid;
  v_booking_id uuid;
  v_result jsonb;
BEGIN
  IF p_token_sha256 IS NULL OR p_token_sha256 !~ '^[0-9a-f]{64}$'
     OR p_action_code NOT IN ('booking_cancellation_request','booking_cancellation_status') THEN
    RAISE EXCEPTION 'invalid external booking action capability' USING ERRCODE='22023';
  END IF;
  SELECT organization_id,capability_id
    INTO v_organization_id,v_capability_id
    FROM eogp.external_booking_action_capability_lookup
   WHERE token_sha256=p_token_sha256;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'external booking action capability not found' USING ERRCODE='P0002';
  END IF;

  PERFORM set_config('app.organization_id',v_organization_id::text,true);
  SELECT capability.booking_id INTO v_booking_id
    FROM eogp.external_action_capabilities capability
   WHERE capability.organization_id=v_organization_id
     AND capability.id=v_capability_id
     AND capability.token_sha256=p_token_sha256
     AND capability.action_code=p_action_code
     AND capability.revoked_at IS NULL
     AND capability.expires_at>clock_timestamp()
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'external booking action capability is expired, revoked or unavailable' USING ERRCODE='55000';
  END IF;

  IF p_action_code='booking_cancellation_request' THEN
    PERFORM eogp.assert_booking_cancellation_capability_current_source(v_organization_id,v_booking_id,v_capability_id);
  END IF;

  SELECT jsonb_build_object(
    'organizationId',capability.organization_id,
    'bookingId',booking.id,
    'bookingCode',booking.booking_code,
    'bookingStatus',booking.status,
    'action',capability.action_code,
    'expiresAt',capability.expires_at,
    'cancellationTerms',policy.public_terms,
    'latestCancellationRequest',(
      SELECT jsonb_build_object(
        'requestId',request.id,'status',request.status,
        'requestedAt',request.requested_at,'resolvedAt',request.resolved_at
      )
      FROM eogp.booking_cancellation_requests request
      WHERE request.organization_id=booking.organization_id
        AND request.booking_id=booking.id
        AND request.requester_contact_id=capability.booking_contact_id
      ORDER BY request.requested_at DESC,request.id DESC
      LIMIT 1
    )
  )
    INTO v_result
    FROM eogp.external_action_capabilities capability
    JOIN eogp.booking_records booking
      ON booking.organization_id=capability.organization_id
     AND booking.id=capability.booking_id
    LEFT JOIN eogp.booking_cancellation_capability_sources source
      ON source.organization_id=capability.organization_id AND source.booking_id=capability.booking_id AND source.capability_id=capability.id
    LEFT JOIN eogp.cancellation_policy_revisions policy
      ON policy.organization_id=booking.organization_id
     AND policy.id=eogp.read_retained_initial_booking_policy(booking.organization_id,booking.id,source.observed_source_version_id)
   WHERE capability.organization_id=v_organization_id
     AND capability.id=v_capability_id
     AND capability.token_sha256=p_token_sha256
     AND capability.action_code=p_action_code
     AND capability.revoked_at IS NULL
     AND capability.expires_at>clock_timestamp()
     AND (p_action_code<>'booking_cancellation_request' OR capability.use_count<capability.max_uses)
     AND (p_action_code<>'booking_cancellation_request' OR booking.status='confirmed');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'external booking action capability is expired, revoked or unavailable' USING ERRCODE='55000';
  END IF;
  RETURN v_result;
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
  PERFORM eogp.assert_booking_cancellation_capability_current_source(v_organization_id,v_booking.id,v_capability.id);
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
