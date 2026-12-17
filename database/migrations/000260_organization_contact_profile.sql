-- ADR0076/OAC-04: optional staff organization contact details. No historical backfill.
ALTER TABLE eogp.organizations ADD COLUMN contact_details jsonb
 CHECK(contact_details IS NULL OR(jsonb_typeof(contact_details)='object' AND contact_details-ARRAY['email','phone','website','address']='{}'::jsonb));

-- The legacy runtime table grant predates these fields. Keep it unchanged,
-- while requiring this new column to be written through an owning command.
CREATE FUNCTION eogp.guard_organization_contact_write()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF ((TG_OP='INSERT' AND NEW.contact_details IS NOT NULL) OR(TG_OP='UPDATE' AND NEW.contact_details IS DISTINCT FROM OLD.contact_details))
  AND current_user<>'eventor_owner' AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  RAISE EXCEPTION 'organization contacts require the owning profile command' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION eogp.guard_organization_contact_write() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER organization_contact_write_guard BEFORE INSERT OR UPDATE ON eogp.organizations
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_organization_contact_write();

CREATE FUNCTION eogp.assert_organization_profile_update_authority(p_org uuid,p_actor uuid,p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current organization profile actor required' USING ERRCODE='42501';END IF;
 -- Receipt insertion already holds a tenant FK key-share lock. A no-key
 -- update lock protects organization status/settings without deadlocking a
 -- competing receipt writer waiting for this advisory lock.
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u FOR NO KEY UPDATE OF o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active organization profile session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active organization profile session required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 -- Re-evaluate time after the permission helper's owning row waits.
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
   AND revoked_at IS NULL AND expires_at>clock_timestamp())
  OR NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
   ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=p_org AND g.membership_id=p_actor
    AND g.scope_kind='organization' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
    AND rp.permission_code='organization.manage') THEN
  RAISE EXCEPTION 'organization profile authority expired while waiting' USING ERRCODE='42501';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_organization_profile_update_authority(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

GRANT EXECUTE ON FUNCTION eogp.assert_organization_profile_update_authority(uuid,uuid,uuid) TO eventor_runtime;

CREATE OR REPLACE FUNCTION eogp.read_organization_profile(p_org uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp
AS $function$
DECLARE
  v_org eogp.organizations%ROWTYPE;
  v_can_manage boolean := false;
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_org
    OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'organization or staff actor context mismatch' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM eogp.organization_memberships WHERE organization_id=p_org AND id=p_actor AND status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'active organization membership required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_org FROM eogp.organizations WHERE id=p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'organization not found' USING ERRCODE='P0002'; END IF;
  BEGIN
    PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
    v_can_manage := true;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RETURN jsonb_build_object('name',v_org.name,'operatingProfile',v_org.operating_profile,
    'defaultTimezone',v_org.default_timezone,'contactDetails',jsonb_build_object('email',v_org.contact_details->>'email','phone',v_org.contact_details->>'phone','website',v_org.contact_details->>'website','address',v_org.contact_details->>'address'),'revision',v_org.settings_revision,'canManage',v_can_manage);
END;
$function$;


CREATE FUNCTION eogp.update_organization_profile(
 p_org uuid,p_actor uuid,p_session uuid,p_revision integer,p_name text,p_profile text,p_timezone text,p_contact_patch jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE current_profile eogp.organizations;name_value text:=btrim(p_name);contact jsonb;key text;value text;changes jsonb:='[]';result jsonb;
BEGIN
 PERFORM eogp.assert_organization_profile_update_authority(p_org,p_actor,p_session);
 IF coalesce(length(name_value),0) NOT BETWEEN 1 AND 250 OR name_value ~ '[[:cntrl:]]'
  OR p_profile IS NULL OR p_profile NOT IN('venue_provider','event_organizer','hybrid')
  OR p_timezone IS NULL OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_timezone)
  OR(p_contact_patch IS NOT NULL AND(jsonb_typeof(p_contact_patch)<>'object' OR p_contact_patch-ARRAY['email','phone','website','address']<>'{}'::jsonb)) THEN
  RAISE EXCEPTION 'invalid organization profile' USING ERRCODE='22023';END IF;
 SELECT * INTO current_profile FROM eogp.organizations WHERE id=p_org FOR NO KEY UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'organization not found' USING ERRCODE='P0002';END IF;
 IF current_profile.settings_revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'organization settings revision conflict' USING ERRCODE='40001';END IF;
 contact:=coalesce(current_profile.contact_details,'{}'::jsonb);
 FOR key IN SELECT jsonb_object_keys(coalesce(p_contact_patch,'{}'::jsonb)) LOOP
  IF jsonb_typeof(p_contact_patch->key) NOT IN('string','null') THEN RAISE EXCEPTION 'invalid organization contact value' USING ERRCODE='22023';END IF;
  value:=nullif(btrim(p_contact_patch->>key),'');
  IF value IS NOT NULL THEN
   IF length(value)>(CASE key WHEN 'email' THEN 254 WHEN 'phone' THEN 100 WHEN 'website' THEN 1000 ELSE 2000 END)
    OR (key<>'address' AND value ~ '[[:cntrl:]]')
    OR (key='address' AND translate(value,E'\r\n\t','') ~ '[[:cntrl:]]')
    OR (key='email' AND value !~ '^[^[:space:]@]+@[^[:space:]@]+$')
    OR (key='website' AND (value !~* '^https?://[^/?#[:space:]]+' OR value ~ '[[:space:]]' OR position(chr(92) in value)>0
     OR substring(value from '(?i)^https?://([^/?#]+)') ~ '@')) THEN
    RAISE EXCEPTION 'invalid organization contact value' USING ERRCODE='22023';END IF;
   IF key='address' THEN value:=replace(replace(value,E'\r\n',E'\n'),E'\r',E'\n');END IF;
  END IF;
  IF contact->>key IS DISTINCT FROM value THEN changes:=changes||jsonb_build_array(key);END IF;
  contact:=CASE WHEN value IS NULL THEN contact-key ELSE jsonb_set(contact,ARRAY[key],to_jsonb(value),true) END;
 END LOOP;
 IF (current_profile.name,current_profile.operating_profile,current_profile.default_timezone,coalesce(current_profile.contact_details,'{}'::jsonb))
  IS DISTINCT FROM(name_value,p_profile,p_timezone,contact) THEN
  UPDATE eogp.organizations SET name=name_value,operating_profile=p_profile,default_timezone=p_timezone,
   contact_details=nullif(contact,'{}'::jsonb),settings_revision=settings_revision+1,updated_at=clock_timestamp() WHERE id=p_org;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','organization.profile.updated','organization',p_org,jsonb_build_object(
   'revision',p_revision+1,'nameChanged',current_profile.name IS DISTINCT FROM name_value,
   'profileChanged',current_profile.operating_profile IS DISTINCT FROM p_profile,'timezoneChanged',current_profile.default_timezone IS DISTINCT FROM p_timezone,
   'contactFieldsChanged',changes));
 END IF;
 result:=eogp.read_organization_profile(p_org,p_actor);
 PERFORM eogp.assert_organization_profile_update_authority(p_org,p_actor,p_session);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.update_organization_profile(uuid,uuid,uuid,integer,text,text,text,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.update_organization_profile(uuid,uuid,uuid,integer,text,text,text,jsonb) TO eventor_runtime;
