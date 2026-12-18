-- Atomic bulk editing reuses the scalar field writer and existing 50-row selection.
-- No existing routine, table, permission catalogue or stored value is changed.
CREATE FUNCTION eogp.assert_bulk_guest_field_authority(p_org uuid,p_event uuid,p_actor uuid,p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current bulk guest field actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u,o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active bulk guest field session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active bulk guest field session required' USING ERRCODE='42501';END IF;
 -- Internal scalar fields already use guest.manage, including their read/type boundary.
 PERFORM eogp.assert_event_guest_detail_access(p_org,p_event,p_actor);
 IF NOT EXISTS(SELECT 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event) THEN
  RAISE EXCEPTION 'event not found' USING ERRCODE='P0002';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
   AND revoked_at IS NULL AND expires_at>clock_timestamp())
  OR NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
   ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=p_org AND g.membership_id=p_actor
    AND (g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event))
    AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code='guest.manage') THEN
  RAISE EXCEPTION 'bulk guest field authority expired while waiting' USING ERRCODE='42501';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_bulk_guest_field_authority(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_bulk_guest_field_authority(uuid,uuid,uuid,uuid) TO eventor_runtime;

CREATE FUNCTION eogp.prepare_bulk_guest_field_write(p_org uuid,p_event uuid,p_actor uuid,p_session uuid,p_field uuid,p_guests jsonb,p_clear boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE selected record;guest eogp.event_participations;field eogp.guest_custom_field_definitions;
BEGIN
 PERFORM eogp.assert_bulk_guest_field_authority(p_org,p_event,p_actor,p_session);
 PERFORM eogp.assert_event_guest_list_write(p_org,p_event,p_actor);
 IF p_clear IS NULL THEN RAISE EXCEPTION 'explicit field operation required' USING ERRCODE='22023';END IF;
 FOR selected IN SELECT * FROM eogp.bulk_event_guest_selection(p_guests) LOOP
  SELECT * INTO guest FROM eogp.event_participations WHERE organization_id=p_org AND event_id=p_event AND id=selected.participation_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'participation not found' USING ERRCODE='P0002';END IF;
  IF guest.revision IS DISTINCT FROM selected.expected_revision THEN RAISE EXCEPTION 'participation revision conflict' USING ERRCODE='40001';END IF;
  IF guest.status='cancelled' THEN RAISE EXCEPTION 'cancelled participation cannot be edited' USING ERRCODE='55000';END IF;
 END LOOP;
 SELECT * INTO field FROM eogp.guest_custom_field_definitions WHERE organization_id=p_org AND event_id=p_event AND id=p_field
  AND sensitivity='internal' AND value_schema->>'format'='eventor-scalar-v1' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'guest field not found' USING ERRCODE='P0002';END IF;
 IF coalesce(field.value_schema->>'type','') NOT IN('text','integer','boolean') THEN RAISE EXCEPTION 'unsupported guest field type' USING ERRCODE='22023';END IF;
 IF NOT p_clear AND field.status<>'active' THEN RAISE EXCEPTION 'guest field has retired' USING ERRCODE='55000';END IF;
 PERFORM eogp.assert_bulk_guest_field_authority(p_org,p_event,p_actor,p_session);
 RETURN field.value_schema->>'type';
END;
$$;
REVOKE ALL ON FUNCTION eogp.prepare_bulk_guest_field_write(uuid,uuid,uuid,uuid,uuid,jsonb,boolean) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.prepare_bulk_guest_field_write(uuid,uuid,uuid,uuid,uuid,jsonb,boolean) TO eventor_runtime;
