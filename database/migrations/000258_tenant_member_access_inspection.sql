-- ADR0074: selected-tenant role provenance, using the existing organization.manage boundary.
-- No catalogue, grant, role or existing routine is changed.
CREATE FUNCTION eogp.assert_tenant_access_inspection_authority(p_org uuid,p_actor uuid,p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current access inspection actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u,o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active inspection session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active inspection session required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 -- Re-evaluate time after the permission helper's owning row waits.
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
   AND revoked_at IS NULL AND expires_at>clock_timestamp())
  OR NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
   ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=p_org AND g.membership_id=p_actor
    AND g.scope_kind='organization' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
    AND rp.permission_code='organization.manage') THEN
  RAISE EXCEPTION 'inspection authority expired while waiting' USING ERRCODE='42501';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_tenant_access_inspection_authority(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.read_tenant_member_access_inspection(p_org uuid,p_actor uuid,p_session uuid,p_member uuid,p_event uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE member_row eogp.organization_memberships;account_row eogp.users;event_info jsonb;observed timestamptz;
 sources jsonb;org_permissions jsonb;event_permissions jsonb;usable boolean;source_count integer;result jsonb;
BEGIN
 PERFORM eogp.assert_tenant_access_inspection_authority(p_org,p_actor,p_session);
 IF p_member IS NULL OR coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN
  RAISE EXCEPTION 'invalid member inspection scope or offset' USING ERRCODE='22023';END IF;
 SELECT * INTO member_row FROM eogp.organization_memberships WHERE organization_id=p_org AND id=p_member FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'tenant member not found' USING ERRCODE='P0002';END IF;
 SELECT * INTO account_row FROM eogp.users WHERE id=member_row.user_id FOR SHARE;
 IF p_event IS NOT NULL THEN
  PERFORM 1 FROM eogp.events e WHERE e.organization_id=p_org AND e.id=p_event
   AND (e.status NOT IN ('completed','cancelled','archived') OR EXISTS(SELECT 1 FROM eogp.user_role_grants g
    WHERE g.organization_id=p_org AND g.membership_id=p_member AND g.scope_kind='event' AND g.scope_event_id=p_event)) FOR SHARE OF e;
  IF NOT FOUND THEN RAISE EXCEPTION 'tenant event not found' USING ERRCODE='P0002';END IF;
  SELECT jsonb_build_object('eventId',id,'eventCode',event_code,'title',title) INTO event_info
   FROM eogp.events WHERE organization_id=p_org AND id=p_event;
 END IF;
 PERFORM 1 FROM eogp.user_role_grants WHERE organization_id=p_org AND membership_id=p_member ORDER BY id FOR SHARE;
 PERFORM 1 FROM eogp.roles WHERE organization_id=p_org AND id IN(
  SELECT role_id FROM eogp.user_role_grants WHERE organization_id=p_org AND membership_id=p_member) ORDER BY id FOR SHARE;
 PERFORM 1 FROM eogp.role_permissions WHERE organization_id=p_org AND role_id IN(
  SELECT role_id FROM eogp.user_role_grants WHERE organization_id=p_org AND membership_id=p_member) ORDER BY role_id,permission_code FOR SHARE;
 PERFORM 1 FROM eogp.platform_admin_access WHERE organization_id=p_org AND (membership_id=p_member OR role_id IN(
  SELECT role_id FROM eogp.user_role_grants WHERE organization_id=p_org AND membership_id=p_member)) ORDER BY user_id FOR SHARE;
 -- Audit only the selected tenant/member/event; no permission lists or global account facts.
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','organization.member_access.inspected','organization_membership',p_member,
  jsonb_build_object('eventId',p_event,'offset',p_offset));
 PERFORM eogp.assert_tenant_access_inspection_authority(p_org,p_actor,p_session);
 observed:=clock_timestamp();usable:=member_row.status='active' AND account_row.status='active';
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'grantId',g.id,'roleId',r.id,'roleName',r.name,'roleRetiredAt',r.retired_at,'scope',g.scope_kind,
  'scopeId',coalesce(g.scope_venue_id,g.scope_space_id,g.scope_booking_id,g.scope_event_id,g.scope_task_id),
  'eventId',coalesce(g.scope_event_id,g.scope_task_event_id),'eventTitle',e.title,
  'issuer',CASE WHEN issuer.id IS NOT NULL THEN jsonb_build_object('membershipId',issuer.id,'displayName',iu.display_name) END,
  'createdAt',g.created_at,'expiresAt',g.expires_at,'revokedAt',g.revoked_at,
  'state',CASE WHEN g.revoked_at IS NOT NULL THEN 'revoked' WHEN g.expires_at<=observed THEN 'expired' ELSE 'active' END,
  'provenance',CASE WHEN EXISTS(SELECT 1 FROM eogp.platform_admin_access pa WHERE pa.organization_id=p_org AND pa.grant_id=g.id) THEN 'managed_grant'
   WHEN EXISTS(SELECT 1 FROM eogp.platform_admin_access pa WHERE pa.organization_id=p_org AND pa.role_id=g.role_id) THEN 'managed_role' ELSE 'ordinary' END,
  'currentForSelection',usable AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>observed)
   AND (g.scope_kind='organization' OR (p_event IS NOT NULL AND g.scope_kind='event' AND g.scope_event_id=p_event)),
  'permissionCodes',(SELECT coalesce(jsonb_agg(rp.permission_code ORDER BY rp.permission_code),'[]') FROM eogp.role_permissions rp
   JOIN eogp.permissions p ON p.code=rp.permission_code WHERE rp.organization_id=p_org AND rp.role_id=g.role_id AND p.scope_kind<>'platform')
 ) ORDER BY g.created_at DESC,g.id DESC),'[]') INTO sources FROM (
  SELECT * FROM eogp.user_role_grants WHERE organization_id=p_org AND membership_id=p_member
   ORDER BY created_at DESC,id DESC LIMIT 51 OFFSET p_offset) g
 JOIN eogp.roles r ON r.organization_id=g.organization_id AND r.id=g.role_id
 LEFT JOIN eogp.organization_memberships issuer ON issuer.organization_id=g.organization_id AND issuer.id=g.granted_by_membership_id
 LEFT JOIN eogp.users iu ON iu.id=issuer.user_id
 LEFT JOIN eogp.events e ON e.organization_id=g.organization_id AND e.id=g.scope_event_id;
 source_count:=jsonb_array_length(sources);
 -- Summaries include ALL current qualifying sources, independently of the history page.
 SELECT coalesce(jsonb_agg(jsonb_build_object('code',code,'description',description,'scope',scope_kind,'sensitive',is_sensitive,'sourceCount',n) ORDER BY code),'[]')
 INTO org_permissions FROM (
  SELECT p.code,p.description,p.scope_kind,p.is_sensitive,count(DISTINCT g.id)::integer n FROM eogp.user_role_grants g
  JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id JOIN eogp.permissions p ON p.code=rp.permission_code
  WHERE usable AND g.organization_id=p_org AND g.membership_id=p_member AND g.scope_kind='organization'
   AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>observed) AND p.scope_kind<>'platform'
  GROUP BY p.code,p.description,p.scope_kind,p.is_sensitive) current_codes;
 SELECT coalesce(jsonb_agg(jsonb_build_object('code',code,'description',description,'scope','event','sensitive',is_sensitive,'sourceCount',n) ORDER BY code),'[]')
 INTO event_permissions FROM (
  SELECT p.code,p.description,p.is_sensitive,count(DISTINCT g.id)::integer n FROM eogp.user_role_grants g
  JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id JOIN eogp.permissions p ON p.code=rp.permission_code
  WHERE usable AND p_event IS NOT NULL AND g.organization_id=p_org AND g.membership_id=p_member
   AND (g.scope_kind='organization' OR (g.scope_kind='event' AND g.scope_event_id=p_event))
   AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>observed) AND p.scope_kind='event'
  GROUP BY p.code,p.description,p.is_sensitive) current_codes;
 result:=jsonb_build_object('checkedAt',observed,'member',jsonb_build_object('membershipId',p_member,'displayName',account_row.display_name,
  'status',member_row.status,'hostManaged',account_row.is_platform_admin,'usable',usable),
  'selectedEvent',event_info,'organizationPermissions',org_permissions,'eventPermissions',event_permissions,
  'sources',CASE WHEN source_count>50 THEN sources-50 ELSE sources END,
  'nextOffset',CASE WHEN source_count>50 AND p_offset<100000 THEN p_offset+50 END);
 -- Projection planning/reads can wait too; disclose only after a final current check.
 PERFORM eogp.assert_tenant_access_inspection_authority(p_org,p_actor,p_session);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.read_tenant_member_access_inspection(uuid,uuid,uuid,uuid,uuid,integer) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_tenant_member_access_inspection(uuid,uuid,uuid,uuid,uuid,integer) TO eventor_runtime;
