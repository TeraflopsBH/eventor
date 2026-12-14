-- ADR0069: owner-approved ordinary delegation only. Published SQL1–252 is unchanged.
-- No permission catalogue or managed/platform role provisioning changes.
CREATE UNIQUE INDEX audit_operational_role_nonce_idx ON eogp.audit_events
 (organization_id,actor_membership_id,action,(safe_metadata->>'nonceHash'))
 WHERE action IN ('organization.operational_role.create.v1','organization.operational_role.grant.v1',
  'organization.operational_role.revoke.v1','organization.operational_role.retire.v1');

CREATE FUNCTION eogp.operational_role_codes(p_codes jsonb) RETURNS text[]
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE result text[];
BEGIN
 IF jsonb_typeof(p_codes) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'permission choices required' USING ERRCODE='22023';END IF;
 IF jsonb_array_length(p_codes) NOT BETWEEN 1 AND 3 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_codes) v
  WHERE jsonb_typeof(v)<>'string' OR v#>>'{}' NOT IN ('event.manage','guest.registry.read','guest.registry.manage')) THEN
  RAISE EXCEPTION 'unsupported operational permission' USING ERRCODE='22023';END IF;
 SELECT array_agg(v ORDER BY v) INTO result FROM jsonb_array_elements_text(p_codes) v;
 IF cardinality(result)<>(SELECT count(DISTINCT v) FROM unnest(result) v) THEN RAISE EXCEPTION 'duplicate permission choice' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM unnest(result) c WHERE NOT EXISTS(SELECT 1 FROM eogp.permissions p WHERE p.code=c
  AND p.scope_kind=CASE WHEN c='event.manage' THEN 'event' ELSE 'organization' END)) THEN
  RAISE EXCEPTION 'operational permission classification changed' USING ERRCODE='22023';END IF;
 RETURN result;
END;
$$;

CREATE FUNCTION eogp.assert_operational_role_authority(p_org uuid,p_actor uuid,p_session uuid,p_codes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE required_code text; source_grant record; horizon timestamptz:='infinity'; evidence jsonb:='[]';
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current operational role actor required' USING ERRCODE='42501';END IF;
 IF p_codes IS NULL OR EXISTS(SELECT 1 FROM unnest(p_codes) c WHERE c NOT IN ('event.manage','guest.registry.read','guest.registry.manage')) THEN
  RAISE EXCEPTION 'unsupported operational permission' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 -- Membership/account targets precede the actual session lock.
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u,o;
 IF NOT FOUND THEN RAISE EXCEPTION 'current operational role session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'current operational role session required' USING ERRCODE='42501';END IF;
 FOR required_code IN SELECT DISTINCT c FROM unnest(ARRAY['organization.manage']||p_codes) c ORDER BY c LOOP
  PERFORM 1 FROM eogp.permissions WHERE code=required_code
   AND scope_kind=CASE WHEN required_code='event.manage' THEN 'event' ELSE 'organization' END FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'permission classification no longer supports ordinary delegation' USING ERRCODE='42501';END IF;
  PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.scope_kind='organization' AND g.revoked_at IS NULL
    AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code=required_code
    AND NOT EXISTS(SELECT 1 FROM eogp.platform_admin_access pa WHERE pa.organization_id=p_org AND (pa.grant_id=g.id OR pa.role_id=g.role_id))
   ORDER BY g.id FOR SHARE OF g,rp;
  SELECT g.id,g.role_id,g.expires_at INTO source_grant FROM eogp.user_role_grants g
   JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.scope_kind='organization' AND g.revoked_at IS NULL
    AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code=required_code
    AND NOT EXISTS(SELECT 1 FROM eogp.platform_admin_access pa WHERE pa.organization_id=p_org AND (pa.grant_id=g.id OR pa.role_id=g.role_id))
   ORDER BY coalesce(g.expires_at,'infinity') DESC,g.id LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'independent ordinary organization authority required' USING ERRCODE='42501';END IF;
  horizon:=least(horizon,coalesce(source_grant.expires_at,'infinity'));
  evidence:=evidence||jsonb_build_array(jsonb_build_array(required_code,source_grant.id,source_grant.role_id,extract(epoch FROM source_grant.expires_at)));
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp()) OR horizon<=clock_timestamp() THEN
  RAISE EXCEPTION 'operational authority expired while waiting' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('ceilingExpiresAt',CASE WHEN isfinite(horizon) THEN horizon END,
  'authorityFingerprint',encode(sha256(convert_to(evidence::text,'UTF8')),'hex'));
END;
$$;

CREATE FUNCTION eogp.operational_role_definition(p_org uuid,p_role uuid,p_open boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE r eogp.roles; recorded jsonb; codes jsonb; definition jsonb;
BEGIN
 SELECT * INTO r FROM eogp.roles WHERE organization_id=p_org AND id=p_role FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'operational role not found' USING ERRCODE='P0002';END IF;
 SELECT safe_metadata INTO recorded FROM eogp.audit_events WHERE organization_id=p_org
  AND action='organization.operational_role.create.v1' AND aggregate_id=p_role;
 IF recorded IS NULL OR r.scope_kind<>'organization' OR r.is_system_preset
  OR EXISTS(SELECT 1 FROM eogp.platform_admin_access WHERE organization_id=p_org AND role_id=p_role) THEN
  RAISE EXCEPTION 'role is not an ordinary operational definition' USING ERRCODE='P2534';END IF;
 PERFORM 1 FROM eogp.role_permissions WHERE organization_id=p_org AND role_id=p_role ORDER BY permission_code FOR SHARE;
 SELECT coalesce(jsonb_agg(permission_code ORDER BY permission_code),'[]') INTO codes FROM eogp.role_permissions WHERE organization_id=p_org AND role_id=p_role;
 PERFORM eogp.operational_role_codes(codes);
 definition:=jsonb_build_object('roleId',r.id,'code',r.code,'name',r.name,'description',r.description,'permissionCodes',codes);
 IF recorded->>'definitionHash' IS DISTINCT FROM encode(sha256(convert_to(definition::text,'UTF8')),'hex') THEN
  RAISE EXCEPTION 'operational role definition changed' USING ERRCODE='P2534';END IF;
 IF p_open AND r.retired_at IS NOT NULL THEN RAISE EXCEPTION 'operational role is retired' USING ERRCODE='P2535';END IF;
 RETURN definition||jsonb_build_object('definitionHash',recorded->>'definitionHash','retiredAt',r.retired_at);
END;
$$;

CREATE FUNCTION eogp.operational_role_expiry(p_value text,p_authority jsonb) RETURNS timestamptz
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE result timestamptz; ceiling timestamptz:=coalesce((p_authority->>'ceilingExpiresAt')::timestamptz,'infinity');
BEGIN
 IF p_value IS NULL THEN
  IF isfinite(ceiling) THEN RAISE EXCEPTION 'finite delegation ceiling requires an expiry' USING ERRCODE='P2533';END IF;
  RETURN NULL;
 END IF;
 IF p_value !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$' THEN
  RAISE EXCEPTION 'absolute expiry required' USING ERRCODE='22023';END IF;
 BEGIN result:=p_value::timestamptz;
 EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'invalid role expiry' USING ERRCODE='22023';END;
 IF NOT isfinite(result) OR result<=clock_timestamp() OR result>ceiling THEN
  RAISE EXCEPTION 'assignment must be future and within issuer coverage' USING ERRCODE='P2533';END IF;
 RETURN result;
END;
$$;

CREATE FUNCTION eogp.review_operational_role_assignment(p_org uuid,p_actor uuid,p_session uuid,p_member uuid,p_role uuid,p_expires text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE definition jsonb; authority jsonb; member record; existing jsonb; expiry timestamptz; fingerprint text;
BEGIN
 PERFORM eogp.assert_operational_role_authority(p_org,p_actor,p_session,'{}');
 definition:=eogp.operational_role_definition(p_org,p_role,true);
 authority:=eogp.assert_operational_role_authority(p_org,p_actor,p_session,eogp.operational_role_codes(definition->'permissionCodes'));
 expiry:=eogp.operational_role_expiry(p_expires,authority);
 SELECT m.id,m.user_id,m.status,m.access_revision,u.display_name,u.status AS user_status INTO member
  FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
  WHERE m.organization_id=p_org AND m.id=p_member FOR SHARE OF m,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'organization member not found' USING ERRCODE='P0002';END IF;
 IF member.status<>'active' OR member.user_status<>'active' THEN RAISE EXCEPTION 'active colleague required' USING ERRCODE='P2535';END IF;
 IF member.user_id=(SELECT user_id FROM eogp.organization_memberships WHERE organization_id=p_org AND id=p_actor) THEN
  RAISE EXCEPTION 'self assignment is not permitted' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_role_grants WHERE organization_id=p_org AND membership_id=p_member ORDER BY id FOR SHARE;
 SELECT coalesce(jsonb_agg(jsonb_build_array(id,role_id,scope_kind,scope_event_id,extract(epoch FROM expires_at),extract(epoch FROM revoked_at)) ORDER BY id),'[]')
  INTO existing FROM eogp.user_role_grants WHERE organization_id=p_org AND membership_id=p_member;
 fingerprint:=encode(sha256(convert_to(jsonb_build_array('ordinary-operational-assignment-v1',p_org,p_actor,member.id,member.user_id,
  member.status,member.access_revision,definition->>'definitionHash',authority->>'authorityFingerprint',extract(epoch FROM expiry),existing)::text,'UTF8')),'hex');
 authority:=eogp.assert_operational_role_authority(p_org,p_actor,p_session,eogp.operational_role_codes(definition->'permissionCodes'));
 PERFORM eogp.operational_role_expiry(p_expires,authority);
 RETURN jsonb_build_object('role',definition,'member',jsonb_build_object('membershipId',member.id,'displayName',member.display_name,'status',member.status),
  'expiresAt',expiry,'ceilingExpiresAt',authority->'ceilingExpiresAt','reviewFingerprint',fingerprint,
  'alreadyAssigned',EXISTS(SELECT 1 FROM eogp.user_role_grants WHERE organization_id=p_org AND membership_id=p_member AND role_id=p_role
   AND scope_kind='organization' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp())));
END;
$$;

CREATE FUNCTION eogp.read_operational_role_receipt(p_org uuid,p_actor uuid,p_session uuid,p_nonce text,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE metadata jsonb;
BEGIN
 PERFORM eogp.assert_operational_role_authority(p_org,p_actor,p_session,'{}');
 IF p_action IS NULL OR p_action NOT IN ('create','grant','revoke','retire') OR p_nonce IS NULL OR length(p_nonce) NOT BETWEEN 8 AND 200 THEN
  RAISE EXCEPTION 'invalid operational request' USING ERRCODE='22023';END IF;
 SELECT safe_metadata INTO metadata FROM eogp.audit_events WHERE organization_id=p_org AND actor_membership_id=p_actor
  AND action='organization.operational_role.'||p_action||'.v1' AND safe_metadata->>'nonceHash'=encode(sha256(convert_to(p_nonce,'UTF8')),'hex');
 IF metadata IS NULL THEN RAISE EXCEPTION 'operational receipt not found' USING ERRCODE='P0002';END IF;
 IF metadata->>'requestHash' IS DISTINCT FROM encode(sha256(convert_to(p_input::text,'UTF8')),'hex') THEN
  RAISE EXCEPTION 'operational request key already used for different choices' USING ERRCODE='P2532';END IF;
 PERFORM eogp.assert_operational_role_authority(p_org,p_actor,p_session,
  CASE WHEN p_action IN ('create','grant') THEN eogp.operational_role_codes(metadata->'permissionCodes') ELSE '{}'::text[] END);
 RETURN metadata->'receipt';
END;
$$;

CREATE FUNCTION eogp.write_operational_role(p_org uuid,p_actor uuid,p_session uuid,p_nonce text,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE codes text[]:='{}'; definition jsonb; authority jsonb; review jsonb; metadata jsonb; receipt jsonb; role_id uuid; member_id uuid;
 grant_row eogp.user_role_grants; role_row eogp.roles; expiry timestamptz; required_keys text[]; expected_resolution text; existing_receipt jsonb;
BEGIN
 PERFORM eogp.assert_operational_role_authority(p_org,p_actor,p_session,'{}');
 IF p_nonce IS NULL OR length(p_nonce) NOT BETWEEN 8 AND 200 OR p_action IS NULL OR p_action NOT IN ('create','grant','revoke','retire')
  OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid operational request' USING ERRCODE='22023';END IF;
 required_keys:=CASE p_action WHEN 'create' THEN ARRAY['name','description','permissionCodes','reviewed','resolution']
  WHEN 'grant' THEN ARRAY['membershipId','roleId','expiresAt','reviewFingerprint','reviewed','resolution']
  WHEN 'revoke' THEN ARRAY['membershipId','grantId','reviewed','resolution'] ELSE ARRAY['roleId','reviewed','resolution'] END;
 expected_resolution:=CASE p_action WHEN 'create' THEN 'create_ordinary_operational_role' WHEN 'grant' THEN 'assign_ordinary_organization_role'
  WHEN 'revoke' THEN 'revoke_only_this_operational_assignment' ELSE 'retire_operational_definition_only' END;
 IF (SELECT count(*) FROM jsonb_object_keys(p_input))<>cardinality(required_keys) OR NOT(p_input ?& required_keys)
  OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR p_input->>'resolution' IS DISTINCT FROM expected_resolution THEN
  RAISE EXCEPTION 'explicit operational choices required' USING ERRCODE='22023';END IF;
 BEGIN existing_receipt:=eogp.read_operational_role_receipt(p_org,p_actor,p_session,p_nonce,p_action,p_input);
 EXCEPTION WHEN no_data_found THEN existing_receipt:=NULL;END;
 IF existing_receipt IS NOT NULL THEN RETURN existing_receipt;END IF;
 IF p_action='create' THEN
  codes:=eogp.operational_role_codes(p_input->'permissionCodes');
  PERFORM eogp.assert_operational_role_authority(p_org,p_actor,p_session,codes);
  IF jsonb_typeof(p_input->'name') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'name')) NOT BETWEEN 1 AND 120
   OR p_input->>'name' ~ '[[:cntrl:]]' OR jsonb_typeof(p_input->'description') NOT IN ('string','null')
   OR length(p_input->>'description')>500 OR p_input->>'description' ~ '[[:cntrl:]]' THEN
   RAISE EXCEPTION 'invalid operational role definition' USING ERRCODE='22023';END IF;
  role_id:=gen_random_uuid();
  INSERT INTO eogp.roles(id,organization_id,code,name,description,scope_kind,is_system_preset)
   VALUES(role_id,p_org,'OP_'||replace(role_id::text,'-',''),btrim(p_input->>'name'),nullif(btrim(p_input->>'description'),''),'organization',false) RETURNING * INTO role_row;
  INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) SELECT p_org,role_id,c FROM unnest(codes) c;
  definition:=jsonb_build_object('roleId',role_id,'code',role_row.code,'name',role_row.name,'description',role_row.description,'permissionCodes',to_jsonb(codes));
  metadata:=jsonb_build_object('definition',definition,'definitionHash',encode(sha256(convert_to(definition::text,'UTF8')),'hex'));
  receipt:=jsonb_build_object('recordedAction','create','roleId',role_id);
 ELSIF p_action='grant' THEN
  IF jsonb_typeof(p_input->'membershipId') IS DISTINCT FROM 'string' OR jsonb_typeof(p_input->'roleId') IS DISTINCT FROM 'string'
   OR jsonb_typeof(p_input->'expiresAt') NOT IN ('string','null') OR jsonb_typeof(p_input->'reviewFingerprint') IS DISTINCT FROM 'string'
   OR p_input->>'reviewFingerprint' !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid assignment choices' USING ERRCODE='22023';END IF;
  BEGIN member_id:=(p_input->>'membershipId')::uuid;role_id:=(p_input->>'roleId')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'invalid assignment identity' USING ERRCODE='22023';END;
  review:=eogp.review_operational_role_assignment(p_org,p_actor,p_session,member_id,role_id,p_input->>'expiresAt');
  IF review->>'reviewFingerprint' IS DISTINCT FROM p_input->>'reviewFingerprint' THEN RAISE EXCEPTION 'assignment review changed' USING ERRCODE='P2531';END IF;
  IF (review->>'alreadyAssigned')::boolean THEN RAISE EXCEPTION 'operational role already assigned; revoke before changing it' USING ERRCODE='P2535';END IF;
  codes:=eogp.operational_role_codes(review->'role'->'permissionCodes');expiry:=(review->>'expiresAt')::timestamptz;
  INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id,expires_at)
   VALUES(p_org,member_id,role_id,'organization',p_actor,expiry) RETURNING * INTO grant_row;
  receipt:=jsonb_build_object('recordedAction','grant','roleId',role_id,'membershipId',member_id,'grantId',grant_row.id,'originalExpiresAt',expiry);
 ELSIF p_action='revoke' THEN
  IF jsonb_typeof(p_input->'membershipId') IS DISTINCT FROM 'string' OR jsonb_typeof(p_input->'grantId') IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION 'invalid revocation identity' USING ERRCODE='22023';END IF;
  BEGIN member_id:=(p_input->>'membershipId')::uuid;SELECT * INTO grant_row FROM eogp.user_role_grants
   WHERE organization_id=p_org AND id=(p_input->>'grantId')::uuid AND membership_id=member_id AND scope_kind='organization' FOR UPDATE;
  EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'invalid revocation identity' USING ERRCODE='22023';END;
  IF grant_row.id IS NULL THEN RAISE EXCEPTION 'operational assignment not found' USING ERRCODE='P0002';END IF;
  role_id:=grant_row.role_id;PERFORM eogp.operational_role_definition(p_org,role_id,false);
  IF NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND action='organization.operational_role.grant.v1'
   AND aggregate_id=grant_row.id AND actor_membership_id=grant_row.granted_by_membership_id AND safe_metadata->'receipt'->>'membershipId'=member_id::text AND safe_metadata->'receipt'->>'roleId'=role_id::text) THEN
   RAISE EXCEPTION 'assignment is not managed by this workflow' USING ERRCODE='P2534';END IF;
  IF grant_row.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'assignment already revoked; read retained history' USING ERRCODE='P2535';END IF;
  UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=p_org AND id=grant_row.id RETURNING * INTO grant_row;
  receipt:=jsonb_build_object('recordedAction','revoke','roleId',role_id,'membershipId',member_id,'grantId',grant_row.id,'revokedAt',grant_row.revoked_at);
 ELSE
  IF jsonb_typeof(p_input->'roleId') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'invalid role identity' USING ERRCODE='22023';END IF;
  BEGIN role_id:=(p_input->>'roleId')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'invalid role identity' USING ERRCODE='22023';END;
  PERFORM 1 FROM eogp.roles WHERE organization_id=p_org AND id=role_id FOR UPDATE;
  definition:=eogp.operational_role_definition(p_org,role_id,false);
  IF definition->'retiredAt'<>'null'::jsonb THEN RAISE EXCEPTION 'definition already retired; read retained history' USING ERRCODE='P2535';END IF;
  UPDATE eogp.roles SET retired_at=clock_timestamp() WHERE organization_id=p_org AND id=role_id RETURNING * INTO role_row;
  receipt:=jsonb_build_object('recordedAction','retire','roleId',role_id,'retiredAt',role_row.retired_at);
 END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','organization.operational_role.'||p_action||'.v1',
   CASE WHEN p_action IN ('grant','revoke') THEN 'user_role_grant' ELSE 'organization_role' END,
   CASE WHEN p_action IN ('grant','revoke') THEN grant_row.id ELSE role_id END,
   coalesce(metadata,'{}')||jsonb_build_object('nonceHash',encode(sha256(convert_to(p_nonce,'UTF8')),'hex'),
    'requestHash',encode(sha256(convert_to(p_input::text,'UTF8')),'hex'),'permissionCodes',to_jsonb(codes),'receipt',receipt));
 authority:=eogp.assert_operational_role_authority(p_org,p_actor,p_session,codes);
 IF p_action='grant' THEN PERFORM eogp.operational_role_expiry(p_input->>'expiresAt',authority);END IF;
 RETURN receipt;
END;
$$;

CREATE FUNCTION eogp.read_operational_role_context(p_org uuid,p_actor uuid,p_session uuid,p_member uuid,p_role_offset integer,p_assignment_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE authority jsonb; item record; definition jsonb; permission_items jsonb:='[]'; role_items jsonb:='[]'; assignments jsonb:='[]';
 permission_code text; can_delegate boolean; can_assign boolean; valid_definition boolean; member jsonb; n integer:=0; next_role integer; next_assignment integer;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'organization actor mismatch' USING ERRCODE='42501';END IF;
 BEGIN authority:=eogp.assert_operational_role_authority(p_org,p_actor,p_session,'{}');
 EXCEPTION WHEN insufficient_privilege THEN RETURN jsonb_build_object('available',false,'reasonCode','INDEPENDENT_TENANT_AUTHORITY_REQUIRED');END;
 IF p_role_offset IS NULL OR p_assignment_offset IS NULL OR p_role_offset NOT BETWEEN 0 AND 100000 OR p_assignment_offset NOT BETWEEN 0 AND 100000 THEN
  RAISE EXCEPTION 'invalid operational directory offset' USING ERRCODE='22023';END IF;
 FOREACH permission_code IN ARRAY ARRAY['event.manage','guest.registry.read','guest.registry.manage'] LOOP
  can_delegate:=true;authority:=NULL;
  BEGIN authority:=eogp.assert_operational_role_authority(p_org,p_actor,p_session,ARRAY[permission_code]);
  EXCEPTION WHEN insufficient_privilege THEN can_delegate:=false;END;
  permission_items:=permission_items||jsonb_build_array(jsonb_build_object('code',permission_code,'canDelegate',can_delegate,
   'ceilingExpiresAt',authority->'ceilingExpiresAt'));
 END LOOP;
 FOR item IN SELECT a.safe_metadata,r.id,r.retired_at FROM eogp.audit_events a JOIN eogp.roles r
  ON r.organization_id=a.organization_id AND r.id=a.aggregate_id
  WHERE a.organization_id=p_org AND a.action='organization.operational_role.create.v1'
  ORDER BY a.occurred_at DESC,a.id DESC LIMIT 51 OFFSET p_role_offset LOOP
  n:=n+1;IF n=51 THEN next_role:=CASE WHEN p_role_offset<100000 THEN p_role_offset+50 END;EXIT;END IF;
  definition:=(item.safe_metadata->'definition')||jsonb_build_object('definitionHash',item.safe_metadata->>'definitionHash','retiredAt',item.retired_at);valid_definition:=true;can_assign:=false;authority:=NULL;
  BEGIN
   definition:=eogp.operational_role_definition(p_org,item.id,false);
   IF item.retired_at IS NULL THEN
    BEGIN authority:=eogp.assert_operational_role_authority(p_org,p_actor,p_session,eogp.operational_role_codes(definition->'permissionCodes'));can_assign:=true;
    EXCEPTION WHEN insufficient_privilege THEN can_assign:=false;END;
   END IF;
  EXCEPTION WHEN SQLSTATE 'P2534' OR invalid_parameter_value OR no_data_found THEN valid_definition:=false;
  END;
  role_items:=role_items||jsonb_build_array(definition||jsonb_build_object('validDefinition',valid_definition,'canAssign',can_assign,
   'ceilingExpiresAt',authority->'ceilingExpiresAt'));
 END LOOP;
 IF p_member IS NOT NULL THEN
  SELECT jsonb_build_object('membershipId',m.id,'displayName',u.display_name,'status',m.status) INTO member
   FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
   WHERE m.organization_id=p_org AND m.id=p_member;
  IF member IS NULL THEN RAISE EXCEPTION 'organization member not found' USING ERRCODE='P0002';END IF;
  n:=0;
  FOR item IN SELECT g.*,a.safe_metadata,a.actor_membership_id AS recorded_issuer,
   creation.safe_metadata->'definition'->>'name' AS recorded_role_name
   FROM eogp.audit_events a JOIN eogp.user_role_grants g ON g.organization_id=a.organization_id AND g.id=a.aggregate_id
   JOIN eogp.audit_events creation ON creation.organization_id=g.organization_id AND creation.aggregate_id=g.role_id
    AND creation.action='organization.operational_role.create.v1'
   WHERE a.organization_id=p_org AND a.action='organization.operational_role.grant.v1' AND g.membership_id=p_member
   ORDER BY a.occurred_at DESC,a.id DESC LIMIT 51 OFFSET p_assignment_offset LOOP
   n:=n+1;IF n=51 THEN next_assignment:=CASE WHEN p_assignment_offset<100000 THEN p_assignment_offset+50 END;EXIT;END IF;
   valid_definition:=item.scope_kind='organization' AND item.safe_metadata->'receipt'->>'membershipId'=p_member::text
    AND item.safe_metadata->'receipt'->>'roleId'=item.role_id::text AND item.granted_by_membership_id=item.recorded_issuer;
   BEGIN PERFORM eogp.operational_role_definition(p_org,item.role_id,false);
   EXCEPTION WHEN SQLSTATE 'P2534' OR invalid_parameter_value OR no_data_found THEN valid_definition:=false;END;
   assignments:=assignments||jsonb_build_array(jsonb_build_object('grantId',item.id,'roleId',item.role_id,'roleName',item.recorded_role_name,
    'createdAt',item.created_at,'expiresAt',item.expires_at,'revokedAt',item.revoked_at,'validDefinition',valid_definition,
    'canRevoke',valid_definition AND item.revoked_at IS NULL));
  END LOOP;
 END IF;
 PERFORM eogp.assert_operational_role_authority(p_org,p_actor,p_session,'{}');
 RETURN jsonb_build_object('available',true,'actorMembershipId',p_actor,'permissions',permission_items,'roles',role_items,
  'nextRoleOffset',next_role,'member',member,'assignments',assignments,'nextAssignmentOffset',next_assignment);
END;
$$;

REVOKE ALL ON FUNCTION eogp.operational_role_codes(jsonb),eogp.assert_operational_role_authority(uuid,uuid,uuid,text[]),
 eogp.operational_role_definition(uuid,uuid,boolean),eogp.operational_role_expiry(text,jsonb)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.review_operational_role_assignment(uuid,uuid,uuid,uuid,uuid,text),
 eogp.read_operational_role_receipt(uuid,uuid,uuid,text,text,jsonb),eogp.write_operational_role(uuid,uuid,uuid,text,text,jsonb)
 FROM PUBLIC,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.read_operational_role_context(uuid,uuid,uuid,uuid,integer,integer) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.review_operational_role_assignment(uuid,uuid,uuid,uuid,uuid,text),
 eogp.read_operational_role_receipt(uuid,uuid,uuid,text,text,jsonb),eogp.write_operational_role(uuid,uuid,uuid,text,text,jsonb)
 TO eventor_runtime;
GRANT EXECUTE ON FUNCTION eogp.read_operational_role_context(uuid,uuid,uuid,uuid,integer,integer) TO eventor_runtime;
