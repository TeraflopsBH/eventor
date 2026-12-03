-- Recheck the existing091 commercial predicate after its own locks and owning waits.
-- Private helper: no new permission catalogue entry or raw application access.
CREATE FUNCTION eogp.assert_booking_commercial_permission_current(p_org uuid,p_actor uuid,p_codes text[])
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.assert_booking_commercial_permission(p_org,p_actor,p_codes);
 IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.scope_kind='organization'
   AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
   AND rp.permission_code=ANY(p_codes)) THEN
  RAISE EXCEPTION 'current booking commercial permission is required' USING ERRCODE='42501';
 END IF;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_commercial_permission_current(uuid,uuid,text[])
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE OR REPLACE FUNCTION eogp.get_booking_offer(
  p_organization_id uuid,
  p_offer_id uuid,
  p_actor_membership_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_result jsonb;
  v_found boolean;
BEGIN
  PERFORM eogp.assert_booking_commercial_permission_current(
    p_organization_id,p_actor_membership_id,
    ARRAY['booking.manage','booking.approve','booking.confirm']::text[]
  );

  SELECT jsonb_build_object(
    'offerId',offer.id,
    'draftId',offer.draft_id,
    'status',offer.status,
    'createdAt',offer.created_at,
    'currentRevision',(
      SELECT jsonb_build_object(
        'offerRevisionId',revision.id,
        'revisionNumber',revision.revision_number,
        'draftRevisionId',revision.draft_revision_id,
        'priceListRevisionId',revision.price_list_revision_id,
        'cancellationPolicyRevisionId',revision.cancellation_policy_revision_id,
        'approvalPolicyRevisionId',revision.approval_policy_revision_id,
        'approvalRequirements',revision.approval_requirements_snapshot,
        'currency',revision.currency,
        'subtotal',revision.subtotal,
        'taxAmount',revision.tax_amount,
        'totalAmount',revision.total_amount,
        'validUntil',revision.valid_until,
        'state',revision.state,
        'issuedAt',revision.issued_at,
        'acceptedAt',revision.accepted_at,
        'terms',revision.terms_snapshot
      )
        FROM eogp.booking_offer_revisions revision
       WHERE revision.organization_id=offer.organization_id
         AND revision.offer_id=offer.id
       ORDER BY revision.revision_number DESC
       LIMIT 1
    ),
    'revisionHistory',(
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'offerRevisionId',revision.id,
        'revisionNumber',revision.revision_number,
        'draftRevisionId',revision.draft_revision_id,
        'state',revision.state,
        'createdAt',revision.created_at,
        'issuedAt',revision.issued_at,
        'acceptedAt',revision.accepted_at
      ) ORDER BY revision.revision_number DESC),'[]'::jsonb)
        FROM eogp.booking_offer_revisions revision
       WHERE revision.organization_id=offer.organization_id
         AND revision.offer_id=offer.id
    ),
    'decisionHistory',(
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'decision',history.decision,
        'actorKind',history.actor_kind,
        'actorMembershipId',history.actor_membership_id,
        'reasonCode',history.reason_code,
        'occurredAt',history.occurred_at
      ) ORDER BY history.occurred_at,history.id),'[]'::jsonb)
        FROM eogp.booking_offer_decision_history history
       WHERE history.organization_id=offer.organization_id
         AND history.offer_id=offer.id
    )
  ) INTO v_result
    FROM eogp.booking_offers offer
   WHERE offer.organization_id=p_organization_id AND offer.id=p_offer_id;
  v_found := FOUND;
  PERFORM eogp.assert_booking_commercial_permission_current(
    p_organization_id,p_actor_membership_id,ARRAY['booking.manage','booking.approve','booking.confirm']::text[]
  );
  IF NOT v_found THEN
    RAISE EXCEPTION 'booking offer not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.get_booking_offer_approval_status(
  p_organization_id uuid,
  p_offer_id uuid,
  p_actor_membership_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_result jsonb;
  v_found boolean;
BEGIN
  PERFORM eogp.assert_booking_commercial_permission_current(
    p_organization_id,p_actor_membership_id,
    ARRAY['booking.manage','booking.approve','booking.confirm']::text[]
  );

  SELECT jsonb_build_object(
    'offerId',offer.id,
    'offerRevisionId',revision.id,
    'requirements',(
      SELECT coalesce(jsonb_agg(
        jsonb_build_object(
          'ruleCode',requirements.requirement->>'code',
          'condition',requirements.requirement->'condition',
          'requiredApprovals',(requirements.requirement->>'requiredApprovals')::integer,
          'separationOfDuties',(requirements.requirement->>'separationOfDuties')::boolean,
          'approvedCount',(
            SELECT count(*)::integer
              FROM eogp.booking_offer_approval_decisions decision
             WHERE decision.organization_id=offer.organization_id
               AND decision.offer_revision_id=revision.id
               AND decision.rule_code=(requirements.requirement->>'code')
               AND decision.decision='approved'
          ),
          'blocked',EXISTS(
            SELECT 1
              FROM eogp.booking_offer_approval_decisions decision
             WHERE decision.organization_id=offer.organization_id
               AND decision.offer_revision_id=revision.id
               AND decision.rule_code=(requirements.requirement->>'code')
               AND decision.decision<>'approved'
          ),
          'decisions',(
            SELECT coalesce(jsonb_agg(jsonb_build_object(
              'membershipId',decision.actor_membership_id,
              'decision',decision.decision,
              'reason',decision.reason,
              'decidedAt',decision.decided_at
            ) ORDER BY decision.decided_at,decision.id),'[]'::jsonb)
              FROM eogp.booking_offer_approval_decisions decision
             WHERE decision.organization_id=offer.organization_id
               AND decision.offer_revision_id=revision.id
               AND decision.rule_code=(requirements.requirement->>'code')
          )
        )
      ),'[]'::jsonb)
        FROM jsonb_array_elements(revision.approval_requirements_snapshot) AS requirements(requirement)
    )
  )
    INTO v_result
    FROM eogp.booking_offers offer
    JOIN LATERAL (
      SELECT item.*
        FROM eogp.booking_offer_revisions item
       WHERE item.organization_id=offer.organization_id
         AND item.offer_id=offer.id
       ORDER BY item.revision_number DESC
       LIMIT 1
    ) revision ON true
   WHERE offer.organization_id=p_organization_id
     AND offer.id=p_offer_id;

  v_found := FOUND;
  PERFORM eogp.assert_booking_commercial_permission_current(
    p_organization_id,p_actor_membership_id,ARRAY['booking.manage','booking.approve','booking.confirm']::text[]
  );
  IF NOT v_found THEN
    RAISE EXCEPTION 'booking offer not found'
      USING ERRCODE = 'P0002';
  END IF;
  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.decide_booking_offer_approval(
  p_organization_id uuid,
  p_offer_id uuid,
  p_offer_revision_id uuid,
  p_actor_membership_id uuid,
  p_rule_code text,
  p_decision text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_offer eogp.booking_offers%ROWTYPE;
  v_revision eogp.booking_offer_revisions%ROWTYPE;
  v_rule jsonb;
  v_required integer;
  v_separation boolean;
  v_approved_count integer;
  v_blocked_count integer;
  v_actor_status text;
  v_found boolean;
BEGIN
  PERFORM eogp.assert_booking_commercial_permission_current(
    p_organization_id,p_actor_membership_id,ARRAY['booking.approve']::text[]
  );
  IF p_rule_code IS NULL OR length(btrim(p_rule_code)) NOT BETWEEN 1 AND 100
     OR p_decision NOT IN ('approved','rejected','returned_for_changes')
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 2000 THEN
    RAISE EXCEPTION 'offer approval decision is invalid'
      USING ERRCODE = '22023';
  END IF;

  SELECT offer.* INTO v_offer
    FROM eogp.booking_offers offer
   WHERE offer.organization_id=p_organization_id AND offer.id=p_offer_id
   FOR UPDATE;
  v_found := FOUND;
  PERFORM eogp.assert_booking_commercial_permission_current(
    p_organization_id,p_actor_membership_id,ARRAY['booking.approve']::text[]
  );
  IF NOT v_found OR v_offer.status NOT IN ('issued','accepted') THEN
    RAISE EXCEPTION 'offer is not in a state that accepts approval decisions'
      USING ERRCODE = '55000';
  END IF;

  SELECT revision.* INTO v_revision
    FROM eogp.booking_offer_revisions revision
   WHERE revision.organization_id=p_organization_id
     AND revision.id=p_offer_revision_id
     AND revision.offer_id=p_offer_id
   FOR UPDATE;
  v_found := FOUND;
  PERFORM eogp.assert_booking_commercial_permission_current(
    p_organization_id,p_actor_membership_id,ARRAY['booking.approve']::text[]
  );
  IF NOT v_found OR v_revision.state NOT IN ('issued','accepted') THEN
    RAISE EXCEPTION 'offer revision is not awaiting or holding approval decisions'
      USING ERRCODE = '55000';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM eogp.booking_offer_revisions latest
     WHERE latest.organization_id=p_organization_id
       AND latest.offer_id=p_offer_id
       AND latest.id=p_offer_revision_id
       AND latest.revision_number=(
         SELECT max(item.revision_number) FROM eogp.booking_offer_revisions item
          WHERE item.organization_id=p_organization_id AND item.offer_id=p_offer_id
       )
  ) THEN
    RAISE EXCEPTION 'approval decisions must apply to the current offer revision'
      USING ERRCODE = '55000';
  END IF;

  SELECT requirement.value INTO v_rule
    FROM jsonb_array_elements(v_revision.approval_requirements_snapshot) AS requirement(value)
   WHERE requirement.value->>'code'=p_rule_code;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'this offer revision has no approval requirement with that rule code'
      USING ERRCODE = '22023';
  END IF;
  v_required := (v_rule->>'requiredApprovals')::integer;
  v_separation := (v_rule->>'separationOfDuties')::boolean;

  SELECT membership.status INTO v_actor_status
    FROM eogp.organization_memberships membership
   WHERE membership.organization_id=p_organization_id
     AND membership.id=p_actor_membership_id
   FOR SHARE;
  IF NOT FOUND OR v_actor_status <> 'active' THEN
    RAISE EXCEPTION 'active approver membership is required'
      USING ERRCODE = '42501';
  END IF;

  IF v_separation AND v_offer.created_by_membership_id IS NOT NULL
     AND v_offer.created_by_membership_id=p_actor_membership_id THEN
    RAISE EXCEPTION 'offer creator cannot approve this offer under its separation-of-duties rule'
      USING ERRCODE = '42501';
  END IF;

  SELECT count(*) FILTER (WHERE decision.decision='approved')::integer,
         count(*) FILTER (WHERE decision.decision<>'approved')::integer
    INTO v_approved_count,v_blocked_count
    FROM eogp.booking_offer_approval_decisions decision
   WHERE decision.organization_id=p_organization_id
     AND decision.offer_revision_id=p_offer_revision_id
     AND decision.rule_code=p_rule_code;
  IF v_blocked_count > 0 OR v_approved_count >= v_required THEN
    RAISE EXCEPTION 'approval requirement is already blocked or satisfied'
      USING ERRCODE = '55000';
  END IF;

  PERFORM eogp.assert_booking_commercial_permission_current(
    p_organization_id,p_actor_membership_id,ARRAY['booking.approve']::text[]
  );

  INSERT INTO eogp.booking_offer_approval_decisions (
    organization_id,offer_id,offer_revision_id,rule_code,decision,actor_membership_id,reason
  ) VALUES (
    p_organization_id,p_offer_id,p_offer_revision_id,p_rule_code,p_decision,p_actor_membership_id,btrim(p_reason)
  );

  SELECT count(*)::integer INTO v_approved_count
    FROM eogp.booking_offer_approval_decisions decision
   WHERE decision.organization_id=p_organization_id
     AND decision.offer_revision_id=p_offer_revision_id
     AND decision.rule_code=p_rule_code
     AND decision.decision='approved';

  INSERT INTO eogp.audit_events (
    organization_id,actor_organization_id,actor_membership_id,actor_kind,
    action,aggregate_type,aggregate_id,reason_code,safe_metadata
  ) VALUES (
    p_organization_id,p_organization_id,p_actor_membership_id,'membership',
    'booking.offer.approval.'||p_decision,'booking_offer',p_offer_id,'offer_approval_decision',
    jsonb_build_object(
      'offerRevisionId',p_offer_revision_id,
      'ruleCode',p_rule_code,
      'decision',p_decision,
      'approvedCount',v_approved_count,
      'requiredApprovals',v_required
    )
  );

  PERFORM eogp.assert_booking_commercial_permission_current(
    p_organization_id,p_actor_membership_id,ARRAY['booking.approve']::text[]
  );

  RETURN jsonb_build_object(
    'offerId',p_offer_id,
    'offerRevisionId',p_offer_revision_id,
    'ruleCode',p_rule_code,
    'decision',p_decision,
    'approvedCount',v_approved_count,
    'requiredApprovals',v_required,
    'satisfied',p_decision='approved' AND v_approved_count>=v_required
  );
END;
$function$;

-- Cached approval receipts retain history, but require current action authority.
-- No current-offer state requirement: a later successor must not relabel history.
CREATE FUNCTION eogp.assert_booking_offer_approval_receipt(p_org uuid,p_offer uuid,p_revision uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE v_found boolean;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.approve']::text[]);
 PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=p_offer FOR SHARE;
 v_found:=FOUND;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.approve']::text[]);
 IF NOT v_found THEN RAISE EXCEPTION 'booking offer not found' USING ERRCODE='P0002';END IF;
 PERFORM 1 FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND offer_id=p_offer AND id=p_revision FOR SHARE;
 v_found:=FOUND;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.approve']::text[]);
 IF NOT v_found THEN RAISE EXCEPTION 'offer revision not found' USING ERRCODE='P0002';END IF;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_offer_approval_receipt(uuid,uuid,uuid,uuid)
 FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_booking_offer_approval_receipt(uuid,uuid,uuid,uuid) TO eventor_runtime;
