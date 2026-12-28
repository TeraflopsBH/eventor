-- ADR0089. Unpublished candidate; published SQL1–271 remains unchanged.
-- Canonical roles/grants and immutable audit receipts; no permission backfill.
CREATE UNIQUE INDEX task_access_command_nonce_idx ON eogp.audit_events
 (organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.task_access.grant.v1','event.task_access.revoke.v1');
CREATE UNIQUE INDEX task_access_created_grant_idx ON eogp.audit_events
 (organization_id,(safe_metadata->'receipt'->>'grantId'))
 WHERE action='event.task_access.grant.v1';


-- Historical runtime audit INSERT remains available to older workflows.
-- New task-access provenance may only be appended by owner-defined commands.
-- SECURITY INVOKER is deliberate: a definer trigger would erase caller identity.
CREATE FUNCTION eogp.guard_task_access_audit_writer()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF current_user<>'eventor_owner' THEN
  RAISE EXCEPTION 'task access receipts require the owning command' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_task_access_audit_writer BEFORE INSERT ON eogp.audit_events
 FOR EACH ROW WHEN(NEW.action IN('event.task_access.grant.v1','event.task_access.revoke.v1'))
 EXECUTE FUNCTION eogp.guard_task_access_audit_writer();
REVOKE ALL ON FUNCTION eogp.guard_task_access_audit_writer() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_task_access_authority(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE required_code text;src record;horizon timestamptz:='infinity';proof jsonb:='[]';
BEGIN
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,true,false);
 PERFORM eogp.assert_checklist_graph(p_org,p_task);
 FOR required_code IN SELECT unnest(ARRAY['organization.manage','task.assign','task.perform']) LOOP
  PERFORM 1 FROM eogp.permissions WHERE permissions.code=required_code AND scope_kind=
   CASE required_code WHEN 'task.assign' THEN 'event' ELSE 'organization' END FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task access permission classification changed' USING ERRCODE='42501';END IF;
  PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL
    AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code=required_code
    AND(g.scope_kind='organization' OR(required_code='task.assign' AND g.scope_kind='event' AND g.scope_event_id=p_event)
     OR(required_code='task.perform' AND g.scope_kind='task' AND g.scope_task_event_id=p_event AND g.scope_task_id=p_task))
    AND NOT EXISTS(SELECT 1 FROM eogp.platform_admin_access pa WHERE pa.organization_id=p_org AND(pa.grant_id=g.id OR pa.role_id=g.role_id))
   ORDER BY g.id FOR SHARE OF g,rp;
  SELECT g.id,g.role_id,g.expires_at INTO src FROM eogp.user_role_grants g
   JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL
    AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code=required_code
    AND(g.scope_kind='organization' OR(required_code='task.assign' AND g.scope_kind='event' AND g.scope_event_id=p_event)
     OR(required_code='task.perform' AND g.scope_kind='task' AND g.scope_task_event_id=p_event AND g.scope_task_id=p_task))
    AND NOT EXISTS(SELECT 1 FROM eogp.platform_admin_access pa WHERE pa.organization_id=p_org AND(pa.grant_id=g.id OR pa.role_id=g.role_id))
   ORDER BY coalesce(g.expires_at,'infinity') DESC,g.id LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'independent task access delegation authority required' USING ERRCODE='42501';END IF;
  horizon:=least(horizon,coalesce(src.expires_at,'infinity'));
  proof:=proof||jsonb_build_array(jsonb_build_object('permission',required_code,'grantId',src.id,'roleId',src.role_id,'expiresAt',src.expires_at));
 END LOOP;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 IF horizon<=clock_timestamp() THEN RAISE EXCEPTION 'task access issuer coverage expired during wait' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('ceilingExpiresAt',CASE WHEN isfinite(horizon) THEN horizon END,'sources',proof);
END;
$$;

CREATE FUNCTION eogp.task_access_source(p_org uuid,p_event uuid,p_task uuid,p_grant uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE recorded jsonb;g eogp.user_role_grants;r eogp.roles;revocation jsonb;definition jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'task access tenant required' USING ERRCODE='42501';END IF;
 SELECT safe_metadata INTO recorded FROM eogp.audit_events WHERE organization_id=p_org
  AND action='event.task_access.grant.v1' AND safe_metadata->'receipt'->>'grantId'=p_grant::text;
 IF recorded IS NULL OR recorded->'receipt'->>'eventId' IS DISTINCT FROM p_event::text
  OR recorded->'receipt'->>'taskId' IS DISTINCT FROM p_task::text THEN
  RAISE EXCEPTION 'task access source unavailable' USING ERRCODE='P0002';END IF;
 SELECT * INTO g FROM eogp.user_role_grants WHERE organization_id=p_org AND id=p_grant FOR SHARE;
 SELECT * INTO r FROM eogp.roles WHERE organization_id=p_org AND id=g.role_id FOR SHARE;
 PERFORM 1 FROM eogp.role_permissions WHERE organization_id=p_org AND role_id=r.id ORDER BY permission_code FOR SHARE;
 definition:=jsonb_build_object('roleId',r.id,'code',r.code,'name',r.name,'scope',r.scope_kind,
  'systemPreset',r.is_system_preset,'retiredAt',r.retired_at,'permissionCodes',
  (SELECT coalesce(jsonb_agg(permission_code ORDER BY permission_code),'[]') FROM eogp.role_permissions WHERE organization_id=p_org AND role_id=r.id));
 IF g.id IS NULL OR r.id IS NULL OR r.scope_kind<>'task' OR r.is_system_preset OR r.retired_at IS NOT NULL
  OR r.code IS DISTINCT FROM 'TASK-ACCESS-'||r.id::text OR r.name IS DISTINCT FROM 'Task-only performer'
  OR definition->'permissionCodes' IS DISTINCT FROM jsonb_build_array('task.perform') OR definition IS DISTINCT FROM recorded->'definition'
  OR g.scope_kind<>'task' OR g.scope_task_event_id IS DISTINCT FROM p_event OR g.scope_task_id IS DISTINCT FROM p_task
  OR g.role_id::text IS DISTINCT FROM recorded->'receipt'->>'roleId'
  OR g.membership_id::text IS DISTINCT FROM recorded->'receipt'->>'membershipId'
  OR g.granted_by_membership_id::text IS DISTINCT FROM recorded->'receipt'->>'issuedByMembershipId'
  OR to_jsonb(g.created_at) IS DISTINCT FROM recorded->'receipt'->'createdAt'
  OR EXISTS(SELECT 1 FROM eogp.platform_admin_access pa WHERE pa.organization_id=p_org AND(pa.grant_id=g.id OR pa.role_id=g.role_id)) THEN
  RAISE EXCEPTION 'task access source history changed' USING ERRCODE='P2722';END IF;
 IF g.revoked_at IS NULL THEN
  IF to_jsonb(g.expires_at) IS DISTINCT FROM nullif(recorded->'receipt'->'expiresAt','null'::jsonb) THEN
   RAISE EXCEPTION 'task access expiry history changed' USING ERRCODE='P2722';END IF;
 ELSE
  SELECT safe_metadata INTO revocation FROM eogp.audit_events WHERE organization_id=p_org
   AND action='event.task_access.revoke.v1' AND aggregate_id=g.id;
  IF revocation IS NULL OR g.expires_at IS NOT NULL OR revocation->'receipt'->'revokedAt' IS DISTINCT FROM to_jsonb(g.revoked_at)
   OR revocation->'receipt'->>'taskId' IS DISTINCT FROM p_task::text THEN
   RAISE EXCEPTION 'task access revocation history unavailable' USING ERRCODE='P2722';END IF;
 END IF;
 RETURN recorded->'receipt'||jsonb_build_object('revokedAt',g.revoked_at,'revokedByName',revocation->'receipt'->'recordedByName','revocationReason',revocation->'receipt'->'reason','state',
  CASE WHEN g.revoked_at IS NOT NULL THEN 'revoked' WHEN g.expires_at<=clock_timestamp() THEN 'expired' ELSE 'active' END);
END;
$$;

CREATE FUNCTION eogp.review_task_access(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_kind text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE authority jsonb;basis jsonb;snap jsonb;target uuid;member record;expiry timestamptz;source jsonb;other_access boolean;expected text;
BEGIN
 authority:=eogp.assert_task_access_authority(p_org,p_actor,p_staff,p_event,p_task);
 IF p_kind NOT IN('grant','revoke') OR p_kind IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'task access command fields required' USING ERRCODE='22023';END IF;
 IF (p_kind='grant' AND(SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p_input) key)
   IS DISTINCT FROM ARRAY['expectedRevision','expiresAt','membershipId','reason'])
  OR(p_kind='revoke' AND(SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p_input) key)
   IS DISTINCT FROM ARRAY['expectedRevision','grantId','reason'])
  OR jsonb_typeof(p_input->'reason') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'reason')) NOT BETWEEN 2 AND 2000
  OR p_input->>'reason'~'[[:cntrl:]]' OR jsonb_typeof(p_input->'expectedRevision') IS DISTINCT FROM 'number'
  OR p_input->>'expectedRevision'!~'^[1-9][0-9]{0,8}$' THEN
  RAISE EXCEPTION 'strict task access input required' USING ERRCODE='22023';END IF;
 snap:=eogp.checklist_task_snapshot(p_org,p_task);expected:=p_input->>'expectedRevision';
 IF snap->>'revision' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'task changed before access review' USING ERRCODE='P2721';END IF;
 IF p_kind='grant' THEN
  PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,true,true);
  IF snap->>'status' IN('completed','cancelled') THEN RAISE EXCEPTION 'new access requires an active task' USING ERRCODE='55000';END IF;
  IF jsonb_typeof(p_input->'membershipId') IS DISTINCT FROM 'string' OR p_input->>'membershipId'!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR jsonb_typeof(p_input->'expiresAt') NOT IN('null','string') THEN RAISE EXCEPTION 'explicit member and expiry required' USING ERRCODE='22023';END IF;
  target:=(p_input->>'membershipId')::uuid;
  expiry:=eogp.operational_role_expiry(p_input->>'expiresAt',authority);
 ELSE
  IF jsonb_typeof(p_input->'grantId') IS DISTINCT FROM 'string' OR p_input->>'grantId'!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN
   RAISE EXCEPTION 'exact task access source required' USING ERRCODE='22023';END IF;
  source:=eogp.task_access_source(p_org,p_event,p_task,(p_input->>'grantId')::uuid);target:=(source->>'membershipId')::uuid;
  IF source->>'state'='revoked' THEN RAISE EXCEPTION 'task access source is already revoked' USING ERRCODE='P2721';END IF;
 END IF;
 IF target=p_actor THEN RAISE EXCEPTION 'task access is explicitly delegated to another colleague' USING ERRCODE='42501';END IF;
 SELECT m.id,m.user_id,m.status,u.status user_status,u.display_name INTO member FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
  WHERE m.organization_id=p_org AND m.id=target FOR SHARE OF m,u;
 IF NOT FOUND OR(p_kind='grant' AND(member.status<>'active' OR member.user_status<>'active')) THEN
  RAISE EXCEPTION 'task access recipient unavailable' USING ERRCODE='42501';END IF;
 IF p_kind='grant' AND EXISTS(SELECT 1 FROM eogp.audit_events a JOIN eogp.user_role_grants g ON g.organization_id=a.organization_id
   AND g.id=(a.safe_metadata->'receipt'->>'grantId')::uuid
  WHERE a.organization_id=p_org AND a.action='event.task_access.grant.v1'
   AND g.scope_kind='task' AND g.scope_task_event_id=p_event AND g.scope_task_id=p_task AND g.membership_id=target
   AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())) THEN
  RAISE EXCEPTION 'this workflow already has an active access source for the colleague and task' USING ERRCODE='P2721';END IF;
 SELECT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=target AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
   AND rp.permission_code='task.perform' AND(g.scope_kind='organization' OR(g.scope_kind='task' AND g.scope_task_event_id=p_event AND g.scope_task_id=p_task))
   AND(p_kind='grant' OR g.id<>(source->>'grantId')::uuid)) INTO other_access;
 other_access:=other_access AND member.status='active' AND member.user_status='active';
 authority:=eogp.assert_task_access_authority(p_org,p_actor,p_staff,p_event,p_task);
 IF p_kind='grant' THEN expiry:=eogp.operational_role_expiry(p_input->>'expiresAt',authority);END IF;
 basis:=jsonb_build_object('action',p_kind,'eventId',p_event,'task',snap,'input',p_input,'authority',authority,'source',source,
  'recipient',jsonb_build_object('membershipId',target,'userId',member.user_id,'displayName',member.display_name,'status',member.status,'userStatus',member.user_status),
  'expiresAt',expiry,'hasOtherTaskAccess',other_access);
 SET CONSTRAINTS ALL IMMEDIATE;
 IF eogp.assert_task_access_authority(p_org,p_actor,p_staff,p_event,p_task) IS DISTINCT FROM authority
  OR eogp.checklist_task_snapshot(p_org,p_task) IS DISTINCT FROM snap THEN RAISE EXCEPTION 'task access review changed during final effects' USING ERRCODE='P2721';END IF;
 RETURN jsonb_build_object('reviewFingerprint',encode(sha256(convert_to(basis::text,'UTF8')),'hex'),'proposal',jsonb_set(basis,'{recipient}',(basis->'recipient')-'userId'));
END;
$$;

CREATE FUNCTION eogp.recover_task_access(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_command uuid,p_kind text,p_input jsonb,p_fingerprint text,p_current boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE recorded jsonb;receipt jsonb;source jsonb;request jsonb;authority jsonb;
BEGIN
 authority:=eogp.assert_task_access_authority(p_org,p_actor,p_staff,p_event,p_task);
 request:=jsonb_build_object('eventId',p_event,'taskId',p_task,'action',p_kind,'input',p_input,'reviewFingerprint',p_fingerprint);
 SELECT safe_metadata INTO recorded FROM eogp.audit_events WHERE organization_id=p_org AND actor_membership_id=p_actor
  AND action IN('event.task_access.grant.v1','event.task_access.revoke.v1') AND safe_metadata->>'commandId'=p_command::text;
 IF recorded IS NULL THEN RAISE EXCEPTION 'task access command receipt unavailable' USING ERRCODE='P0002';END IF;
 IF recorded->'request' IS DISTINCT FROM request THEN RAISE EXCEPTION 'task access command meaning differs' USING ERRCODE='P2721';END IF;
 receipt:=recorded->'receipt';source:=eogp.task_access_source(p_org,p_event,p_task,(receipt->>'grantId')::uuid);
 IF p_current THEN
  IF eogp.checklist_task_snapshot(p_org,p_task)->>'revision' IS DISTINCT FROM p_input->>'expectedRevision' THEN
   RAISE EXCEPTION 'task changed during access command' USING ERRCODE='P2721';END IF;
  IF p_kind='grant' THEN
   IF source->>'state'<>'active' OR source->>'membershipId'=p_actor::text THEN RAISE EXCEPTION 'new task access no longer active' USING ERRCODE='42501';END IF;
   PERFORM eogp.operational_role_expiry(p_input->>'expiresAt',authority);
   PERFORM 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org
    AND m.id=(receipt->>'membershipId')::uuid AND m.status='active' AND u.status='active' FOR SHARE OF m,u;
   IF NOT FOUND THEN RAISE EXCEPTION 'task access recipient no longer active' USING ERRCODE='42501';END IF;
  ELSIF source->>'state'<>'revoked' THEN RAISE EXCEPTION 'task access revocation changed' USING ERRCODE='P2722';END IF;
  IF NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.task_access.changed.v1'
   AND aggregate_type='event' AND aggregate_id=p_event AND idempotency_key='task-access:'||p_actor::text||':'||p_command::text
   AND payload=jsonb_build_object('commandId',p_command,'taskId',p_task,'grantId',receipt->'grantId','action',p_kind)) THEN
   RAISE EXCEPTION 'task access publication fact unavailable' USING ERRCODE='P2722';END IF;
 END IF;
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_task_access_authority(p_org,p_actor,p_staff,p_event,p_task);
 source:=eogp.task_access_source(p_org,p_event,p_task,(receipt->>'grantId')::uuid);
 IF p_current AND p_kind='grant' THEN
  IF source->>'state'<>'active' OR NOT EXISTS(SELECT 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
   WHERE m.organization_id=p_org AND m.id=(receipt->>'membershipId')::uuid AND m.status='active' AND u.status='active') THEN
   RAISE EXCEPTION 'task access recipient or lifetime changed during final effects' USING ERRCODE='42501';END IF;
  PERFORM eogp.operational_role_expiry(p_input->>'expiresAt',eogp.assert_task_access_authority(p_org,p_actor,p_staff,p_event,p_task));
 END IF;
 IF p_current AND eogp.checklist_task_snapshot(p_org,p_task)->>'revision' IS DISTINCT FROM p_input->>'expectedRevision' THEN
  RAISE EXCEPTION 'task changed during final access effects' USING ERRCODE='P2721';END IF;
 RETURN receipt;
END;
$$;

CREATE FUNCTION eogp.execute_task_access(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_command uuid,p_kind text,p_input jsonb,p_fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE reviewed jsonb;recorded jsonb;result jsonb;role_id uuid:=gen_random_uuid();grant_row eogp.user_role_grants;
 target uuid;definition jsonb;actor_name text;request jsonb;at_time timestamptz:=clock_timestamp();
BEGIN
 PERFORM eogp.assert_task_access_authority(p_org,p_actor,p_staff,p_event,p_task);
 IF p_command IS NULL OR p_fingerprint IS NULL OR p_fingerprint!~'^[a-f0-9]{64}$' OR p_kind IS NULL OR p_kind NOT IN('grant','revoke') THEN
  RAISE EXCEPTION 'reviewed task access command required' USING ERRCODE='22023';END IF;
 request:=jsonb_build_object('eventId',p_event,'taskId',p_task,'action',p_kind,'input',p_input,'reviewFingerprint',p_fingerprint);
 SELECT safe_metadata INTO recorded FROM eogp.audit_events WHERE organization_id=p_org AND actor_membership_id=p_actor
  AND action IN('event.task_access.grant.v1','event.task_access.revoke.v1') AND safe_metadata->>'commandId'=p_command::text;
 IF recorded IS NOT NULL THEN
  result:=eogp.recover_task_access(p_org,p_actor,p_staff,p_event,p_task,p_command,p_kind,p_input,p_fingerprint,false);
  RETURN jsonb_build_object('receipt',result,'createdNow',false);
 END IF;
 reviewed:=eogp.review_task_access(p_org,p_actor,p_staff,p_event,p_task,p_kind,p_input);
 IF reviewed->>'reviewFingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'review task access again after changed facts' USING ERRCODE='P2721';END IF;
 SELECT display_name INTO actor_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 IF p_kind='grant' THEN
  target:=(p_input->>'membershipId')::uuid;
  INSERT INTO eogp.roles(id,organization_id,code,name,description,scope_kind)
   VALUES(role_id,p_org,'TASK-ACCESS-'||role_id::text,'Task-only performer','Explicitly reviewed task.perform source; responsibility is separate.','task');
  INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(p_org,role_id,'task.perform');
  INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_task_event_id,scope_task_id,granted_by_membership_id,expires_at)
   VALUES(p_org,target,role_id,'task',p_event,p_task,p_actor,(reviewed->'proposal'->>'expiresAt')::timestamptz) RETURNING * INTO grant_row;
  definition:=jsonb_build_object('roleId',role_id,'code','TASK-ACCESS-'||role_id::text,'name','Task-only performer','scope','task',
   'systemPreset',false,'retiredAt',NULL,'permissionCodes',jsonb_build_array('task.perform'));
 ELSE
  UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp(),expires_at=NULL WHERE organization_id=p_org AND id=(p_input->>'grantId')::uuid RETURNING * INTO grant_row;
  target:=grant_row.membership_id;
 END IF;
 at_time:=clock_timestamp();
 result:=jsonb_build_object('commandId',p_command,'action',p_kind,'eventId',p_event,'taskId',p_task,'grantId',grant_row.id,'roleId',grant_row.role_id,
  'membershipId',target,'displayNameSnapshot',reviewed->'proposal'->'recipient'->'displayName','issuedByMembershipId',grant_row.granted_by_membership_id,
  'createdAt',grant_row.created_at,'expiresAt',CASE WHEN p_kind='grant' THEN to_jsonb(grant_row.expires_at) ELSE reviewed->'proposal'->'source'->'expiresAt' END,
  'revokedAt',grant_row.revoked_at,'recordedAt',at_time,'recordedByName',actor_name,'reason',btrim(p_input->>'reason'));
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.task_access.'||p_kind||'.v1','user_role_grant',grant_row.id,
  jsonb_build_object('commandId',p_command,'request',request,'receipt',result,'definition',definition,'sourceEvidence',reviewed->'proposal'->'authority'));
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.task_access.changed.v1','event',p_event,jsonb_build_object('commandId',p_command,'taskId',p_task,'grantId',grant_row.id,'action',p_kind),
  'task-access:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_task_access(p_org,p_actor,p_staff,p_event,p_task,p_command,p_kind,p_input,p_fingerprint,true);
 RETURN jsonb_build_object('receipt',result,'createdNow',true);
END;
$$;

CREATE FUNCTION eogp.read_task_access(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_query text DEFAULT '',p_member_offset integer DEFAULT 0,p_source_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE authority jsonb;members jsonb;sources jsonb;result jsonb;item record;
BEGIN
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,true,false);
 IF p_query IS NULL OR length(p_query)>100 OR p_query~'[[:cntrl:]]' OR p_member_offset IS NULL OR p_source_offset IS NULL
  OR p_member_offset NOT BETWEEN 0 AND 100000 OR p_source_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded task access query required' USING ERRCODE='22023';END IF;
 BEGIN authority:=eogp.assert_task_access_authority(p_org,p_actor,p_staff,p_event,p_task);
 EXCEPTION WHEN insufficient_privilege THEN
  PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,true,false);
  RETURN jsonb_build_object('canManage',false);
 END;
 SELECT coalesce(jsonb_agg(jsonb_build_object('membershipId',id,'displayName',display_name) ORDER BY lower(display_name),id),'[]') INTO members FROM(
  SELECT m.id,u.display_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org
   AND m.id<>p_actor AND m.status='active' AND u.status='active' AND position(lower(p_query) in lower(u.display_name))>0
   ORDER BY lower(u.display_name),m.id LIMIT 51 OFFSET p_member_offset) chosen;
 sources:='[]';
 FOR item IN SELECT aggregate_id FROM eogp.audit_events WHERE organization_id=p_org AND action='event.task_access.grant.v1'
  AND safe_metadata->'receipt'->>'eventId'=p_event::text AND safe_metadata->'receipt'->>'taskId'=p_task::text
  ORDER BY occurred_at DESC,id DESC LIMIT 51 OFFSET p_source_offset LOOP
  sources:=sources||jsonb_build_array(eogp.task_access_source(p_org,p_event,p_task,item.aggregate_id));
 END LOOP;
 result:=jsonb_build_object('canManage',true,'eventStatus',(SELECT status FROM eogp.events WHERE organization_id=p_org AND id=p_event),'task',eogp.checklist_task_snapshot(p_org,p_task),'ceilingExpiresAt',authority->'ceilingExpiresAt',
  'members',CASE WHEN jsonb_array_length(members)>50 THEN members-50 ELSE members END,'memberNextOffset',CASE WHEN jsonb_array_length(members)>50 THEN p_member_offset+50 END,
  'sources',CASE WHEN jsonb_array_length(sources)>50 THEN sources-50 ELSE sources END,'sourceNextOffset',CASE WHEN jsonb_array_length(sources)>50 THEN p_source_offset+50 END,'asOf',clock_timestamp());
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_task_access_authority(p_org,p_actor,p_staff,p_event,p_task);
 IF result->'task' IS DISTINCT FROM eogp.checklist_task_snapshot(p_org,p_task) THEN RAISE EXCEPTION 'task changed during access read' USING ERRCODE='P2721';END IF;
 FOR item IN SELECT(value->>'membershipId')::uuid id FROM jsonb_array_elements(result->'members') LOOP
  PERFORM 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=item.id
   AND m.status='active' AND u.status='active' FOR SHARE OF m,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'task access recipient changed during read' USING ERRCODE='P2721';END IF;
 END LOOP;
 authority:=eogp.assert_task_access_authority(p_org,p_actor,p_staff,p_event,p_task);
 result:=jsonb_set(result,'{ceilingExpiresAt}',coalesce(authority->'ceilingExpiresAt','null'::jsonb));
 RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION eogp.assert_task_access_authority(uuid,uuid,uuid,uuid,uuid),eogp.task_access_source(uuid,uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.review_task_access(uuid,uuid,uuid,uuid,uuid,text,jsonb),
 eogp.execute_task_access(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text),
 eogp.recover_task_access(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text,boolean),
 eogp.read_task_access(uuid,uuid,uuid,uuid,uuid,text,integer,integer) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.review_task_access(uuid,uuid,uuid,uuid,uuid,text,jsonb),
 eogp.execute_task_access(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text),
 eogp.recover_task_access(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text,boolean),
 eogp.read_task_access(uuid,uuid,uuid,uuid,uuid,text,integer,integer) TO eventor_runtime;
