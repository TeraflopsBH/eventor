-- Explicit lifetime for an ordinary event-scoped role assignment. Existing
-- six-argument grant/revoke commands and historical grants remain unchanged.
CREATE FUNCTION eogp.grant_member_event_role(
  p_org uuid,p_actor uuid,p_member uuid,p_role uuid,p_event uuid,p_expires timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp
AS $function$
DECLARE
  v_member_status text;
  v_grant eogp.user_role_grants%ROWTYPE;
  v_now timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
  PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
  SELECT status INTO v_member_status FROM eogp.organization_memberships
    WHERE organization_id=p_org AND id=p_member FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organization member not found' USING ERRCODE='P0002'; END IF;
  IF v_member_status<>'active' THEN RAISE EXCEPTION 'event roles require an active member' USING ERRCODE='55000'; END IF;
  PERFORM 1 FROM eogp.roles WHERE organization_id=p_org AND id=p_role
    AND scope_kind='event' AND retired_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'event role preset not found' USING ERRCODE='P0002'; END IF;
  PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event
    AND status NOT IN ('completed','cancelled','archived') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'open event not found' USING ERRCODE='P0002'; END IF;
  -- Time can pass while acquiring target locks even though grant rows are stable.
  PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
  v_now:=clock_timestamp();
  IF p_expires IS NOT NULL AND (NOT isfinite(p_expires) OR p_expires<=v_now) THEN
    RAISE EXCEPTION 'event role expiry must be a finite future instant' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_grant FROM eogp.user_role_grants
    WHERE organization_id=p_org AND membership_id=p_member AND role_id=p_role
      AND scope_kind='event' AND scope_event_id=p_event AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at>v_now) ORDER BY created_at,id LIMIT 1;
  IF FOUND THEN
    IF v_grant.expires_at IS DISTINCT FROM p_expires THEN
      RAISE EXCEPTION 'revoke the current event role grant before changing its expiry' USING ERRCODE='55000';
    END IF;
    RETURN jsonb_build_object('grantId',v_grant.id,'revokedAt',NULL,'expiresAt',v_grant.expires_at);
  END IF;
  INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,
    granted_by_membership_id,created_at,expires_at)
    VALUES(p_org,p_member,p_role,'event',p_event,p_actor,v_now,p_expires) RETURNING * INTO v_grant;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,
    action,aggregate_type,aggregate_id,safe_metadata)
    VALUES(p_org,p_org,p_actor,'membership','organization.event_role.granted','user_role_grant',v_grant.id,
      jsonb_build_object('membershipId',p_member,'roleId',p_role,'eventId',p_event,'expiresAt',p_expires));
  RETURN jsonb_build_object('grantId',v_grant.id,'revokedAt',NULL,'expiresAt',v_grant.expires_at);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.grant_member_event_role(uuid,uuid,uuid,uuid,uuid,timestamptz)
  FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.grant_member_event_role(uuid,uuid,uuid,uuid,uuid,timestamptz) TO eventor_runtime;
