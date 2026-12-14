\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','22222222-2222-4222-8222-222222222222',true);
CREATE FUNCTION pg_temp.fail_operational_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.action LIKE 'organization.operational_role.%' AND current_setting('app.ci_fail_operational_audit',true)='yes' THEN
  RAISE EXCEPTION 'synthetic final audit failure' USING ERRCODE='P2599';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER ci_fail_operational_audit BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_operational_audit();
DO $test$
DECLARE org uuid:='22222222-2222-4222-8222-222222222222'; owner_actor uuid:='bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
 issuer uuid:=gen_random_uuid();issuer_user uuid:=gen_random_uuid();issuer_role uuid:=gen_random_uuid();issuer_grant uuid:=gen_random_uuid();sid uuid:=gen_random_uuid();
 target uuid:=gen_random_uuid();target_user uuid:=gen_random_uuid();target_session uuid:=gen_random_uuid();
 create_body jsonb;grant_body jsonb;revoke_body jsonb;retire_body jsonb;created jsonb;assigned jsonb;review jsonb;other jsonb;
 op_role_id uuid;nonce text:=gen_random_uuid()::text;grant_nonce text:=gen_random_uuid()::text;rev_nonce text:=gen_random_uuid()::text;
 before_counts jsonb;after_counts jsonb;context jsonb;deadline timestamptz:=clock_timestamp()+interval '30 minutes';event_result jsonb;
BEGIN
 INSERT INTO eogp.users(id,email,display_name,status) VALUES
  (issuer_user,'issuer-'||issuer_user||'@example.invalid','Synthetic ordinary role issuer','active'),
  (target_user,'target-'||target_user||'@example.invalid','Synthetic ordinary organizer','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(issuer,org,issuer_user),(target,org,target_user);
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(issuer_role,org,'ISSUER-'||issuer,'Synthetic independent issuer','organization');
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code)
 SELECT org,issuer_role,c FROM unnest(ARRAY['organization.manage','event.manage','guest.registry.read','guest.registry.manage']) c;
 INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id)
 VALUES(issuer_grant,org,issuer,issuer_role,'organization',owner_actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 VALUES(sid,issuer_user,org,issuer,encode(sha256(convert_to(sid::text,'UTF8')),'hex'),repeat('a',64),clock_timestamp()+interval '2 hours'),
 (target_session,target_user,org,target,encode(sha256(convert_to(target_session::text,'UTF8')),'hex'),repeat('b',64),clock_timestamp()+interval '2 hours');
 PERFORM set_config('app.actor_membership_id',issuer::text,true);
 create_body:=jsonb_build_object('name','Synthetic all-event and core Registry operators','description',NULL,
  'permissionCodes',jsonb_build_array('guest.registry.read','event.manage','guest.registry.manage'),'reviewed',true,'resolution','create_ordinary_operational_role');
 context:=eogp.read_operational_role_context(org,issuer,sid,NULL,0,0);
 IF context->'available'<>'true'::jsonb OR jsonb_array_length(context->'permissions')<>3 THEN RAISE EXCEPTION 'ordinary context missing';END IF;
 created:=eogp.write_operational_role(org,issuer,sid,nonce,'create',create_body);op_role_id:=(created->>'roleId')::uuid;
 IF eogp.write_operational_role(org,issuer,sid,nonce,'create',create_body) IS DISTINCT FROM created THEN RAISE EXCEPTION 'role creation replay changed';END IF;
 IF (SELECT count(*) FROM eogp.roles WHERE organization_id=org AND id=op_role_id AND scope_kind='organization' AND NOT is_system_preset)<>1 THEN RAISE EXCEPTION 'wrong ordinary role identity';END IF;
 BEGIN PERFORM eogp.write_operational_role(org,issuer,sid,nonce,'create',create_body||'{"name":"Changed choice"}');RAISE EXCEPTION 'nonce choices changed';EXCEPTION WHEN SQLSTATE 'P2532' THEN NULL;END;
 BEGIN PERFORM eogp.write_operational_role(org,issuer,sid,gen_random_uuid()::text,'create',create_body||'{"permissionCodes":["organization.manage"]}');RAISE EXCEPTION 'administrator delegation allowed';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM eogp.write_operational_role(org,issuer,sid,gen_random_uuid()::text,'create',create_body||'{"permissionCodes":["guest.registry.export"]}');RAISE EXCEPTION 'unapproved permission allowed';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM eogp.review_operational_role_assignment(org,issuer,sid,issuer,op_role_id,NULL);RAISE EXCEPTION 'self assignment allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 review:=eogp.review_operational_role_assignment(org,issuer,sid,target,op_role_id,NULL);
 grant_body:=jsonb_build_object('membershipId',target,'roleId',op_role_id,'expiresAt',NULL,'reviewFingerprint',review->>'reviewFingerprint',
  'reviewed',true,'resolution','assign_ordinary_organization_role');
 assigned:=eogp.write_operational_role(org,issuer,sid,grant_nonce,'grant',grant_body);
 IF eogp.write_operational_role(org,issuer,sid,grant_nonce,'grant',grant_body) IS DISTINCT FROM assigned THEN RAISE EXCEPTION 'assignment replay changed';END IF;
 context:=eogp.read_operational_role_context(org,issuer,sid,target,0,0);
 IF jsonb_array_length(context->'assignments')<>1 OR context->'assignments'->0->'canRevoke'<>'true'::jsonb THEN RAISE EXCEPTION 'assignment context missing';END IF;
 IF (SELECT count(*) FROM eogp.user_role_grants WHERE organization_id=org AND membership_id=target AND role_id=op_role_id)<>1 THEN RAISE EXCEPTION 'duplicate assignment';END IF;
 -- The ordinary colleague actually uses canonical event creation, with no administrator grant.
 PERFORM set_config('app.actor_membership_id',target::text,true);
 event_result:=eogp.create_organizer_event(org,target,'OP-EVENT-'||target,'Synthetic colleague event',NULL,
  '2031-01-18T10:00:00Z','2031-01-18T12:00:00Z','Europe/Sarajevo','{}','{}');
 PERFORM eogp.assert_guest_registry_permission(org,target,true);
 BEGIN PERFORM eogp.assert_event_command_permission(org,NULL,target,'organization.manage');RAISE EXCEPTION 'administrator authority inherited';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM eogp.assert_guest_reference_permission(org,target,true);RAISE EXCEPTION 'reference authority inherited';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.actor_membership_id',issuer::text,true);
 revoke_body:=jsonb_build_object('membershipId',target,'grantId',assigned->>'grantId','reviewed',true,'resolution','revoke_only_this_operational_assignment');
 other:=eogp.write_operational_role(org,issuer,sid,rev_nonce,'revoke',revoke_body);
 IF eogp.write_operational_role(org,issuer,sid,rev_nonce,'revoke',revoke_body) IS DISTINCT FROM other THEN RAISE EXCEPTION 'revocation replay changed';END IF;
 IF eogp.write_operational_role(org,issuer,sid,grant_nonce,'grant',grant_body) IS DISTINCT FROM assigned THEN RAISE EXCEPTION 'revocation broke historical receipt';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants WHERE id=(assigned->>'grantId')::uuid AND revoked_at IS NOT NULL) THEN RAISE EXCEPTION 'recovery recreated access';END IF;
 PERFORM set_config('app.actor_membership_id',target::text,true);
 BEGIN PERFORM eogp.assert_guest_registry_permission(org,target,true);RAISE EXCEPTION 'revoked authority retained';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.actor_membership_id',issuer::text,true);
 -- A finite ordinary issuer cannot delegate indefinite or longer-lived authority.
 UPDATE eogp.user_role_grants SET expires_at=deadline WHERE organization_id=org AND id=issuer_grant;
 BEGIN PERFORM eogp.review_operational_role_assignment(org,issuer,sid,target,op_role_id,NULL);RAISE EXCEPTION 'finite ceiling became indefinite';EXCEPTION WHEN SQLSTATE 'P2533' THEN NULL;END;
 BEGIN PERFORM eogp.review_operational_role_assignment(org,issuer,sid,target,op_role_id,to_char((deadline+interval '1 second') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));RAISE EXCEPTION 'over-ceiling expiry accepted';EXCEPTION WHEN SQLSTATE 'P2533' THEN NULL;END;
 review:=eogp.review_operational_role_assignment(org,issuer,sid,target,op_role_id,to_char((deadline-interval '1 minute') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
 grant_body:=grant_body||jsonb_build_object('expiresAt',to_char((deadline-interval '1 minute') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'reviewFingerprint',review->>'reviewFingerprint');
 SELECT jsonb_build_array((SELECT count(*) FROM eogp.roles WHERE organization_id=org),(SELECT count(*) FROM eogp.role_permissions WHERE organization_id=org),
  (SELECT count(*) FROM eogp.user_role_grants WHERE organization_id=org),(SELECT count(*) FROM eogp.audit_events WHERE organization_id=org)) INTO before_counts;
 PERFORM set_config('app.ci_fail_operational_audit','yes',true);
 BEGIN PERFORM eogp.write_operational_role(org,issuer,sid,gen_random_uuid()::text,'grant',grant_body);RAISE EXCEPTION 'late audit fault did not abort';EXCEPTION WHEN SQLSTATE 'P2599' THEN NULL;END;
 PERFORM set_config('app.ci_fail_operational_audit','no',true);
 SELECT jsonb_build_array((SELECT count(*) FROM eogp.roles WHERE organization_id=org),(SELECT count(*) FROM eogp.role_permissions WHERE organization_id=org),
  (SELECT count(*) FROM eogp.user_role_grants WHERE organization_id=org),(SELECT count(*) FROM eogp.audit_events WHERE organization_id=org)) INTO after_counts;
 IF before_counts IS DISTINCT FROM after_counts THEN RAISE EXCEPTION 'late failure left partial changes';END IF;
 -- A valid finite assignment retains its exact expiry through revocation and recovery.
 grant_nonce:=gen_random_uuid()::text;
 assigned:=eogp.write_operational_role(org,issuer,sid,grant_nonce,'grant',grant_body);
 IF (assigned->>'originalExpiresAt')::timestamptz IS DISTINCT FROM (grant_body->>'expiresAt')::timestamptz THEN RAISE EXCEPTION 'finite expiry changed';END IF;
 revoke_body:=revoke_body||jsonb_build_object('grantId',assigned->>'grantId');
 PERFORM eogp.write_operational_role(org,issuer,sid,gen_random_uuid()::text,'revoke',revoke_body);
 IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants WHERE id=(assigned->>'grantId')::uuid AND revoked_at IS NOT NULL
  AND expires_at=(grant_body->>'expiresAt')::timestamptz) THEN RAISE EXCEPTION 'revocation rewrote finite expiry';END IF;
 IF eogp.write_operational_role(org,issuer,sid,grant_nonce,'grant',grant_body) IS DISTINCT FROM assigned THEN RAISE EXCEPTION 'finite retained receipt changed';END IF;
 -- New review binds a changing target's independent grant evidence.
 review:=eogp.review_operational_role_assignment(org,issuer,sid,target,op_role_id,grant_body->>'expiresAt');
 grant_body:=grant_body||jsonb_build_object('reviewFingerprint',review->>'reviewFingerprint');
 UPDATE eogp.organization_memberships SET access_revision=access_revision+1 WHERE organization_id=org AND id=target;
 BEGIN PERFORM eogp.write_operational_role(org,issuer,sid,gen_random_uuid()::text,'grant',grant_body);RAISE EXCEPTION 'stale target review accepted';EXCEPTION WHEN SQLSTATE 'P2531' THEN NULL;END;
 UPDATE eogp.organization_memberships SET status='suspended' WHERE organization_id=org AND id=target;
 BEGIN PERFORM eogp.review_operational_role_assignment(org,issuer,sid,target,op_role_id,grant_body->>'expiresAt');RAISE EXCEPTION 'inactive target accepted';EXCEPTION WHEN SQLSTATE 'P2535' THEN NULL;END;
 UPDATE eogp.organization_memberships SET status='active' WHERE organization_id=org AND id=target;
 BEGIN PERFORM eogp.read_operational_role_context(org,issuer,sid,NULL,-1,0);RAISE EXCEPTION 'invalid page accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 retire_body:=jsonb_build_object('roleId',op_role_id,'reviewed',true,'resolution','retire_operational_definition_only');
 PERFORM eogp.write_operational_role(org,issuer,sid,gen_random_uuid()::text,'retire',retire_body);
 BEGIN PERFORM eogp.review_operational_role_assignment(org,issuer,sid,target,op_role_id,grant_body->>'expiresAt');RAISE EXCEPTION 'retired definition assignable';EXCEPTION WHEN SQLSTATE 'P2535' THEN NULL;END;
 -- Even a live, broad role cannot serve as ordinary authority if it is tracked as managed.
 INSERT INTO eogp.platform_admin_access(user_id,organization_id,membership_id,role_id,grant_id)
 VALUES(issuer_user,org,issuer,issuer_role,issuer_grant);
 BEGIN PERFORM eogp.write_operational_role(org,issuer,sid,nonce,'create',create_body);RAISE EXCEPTION 'managed-only authority accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 context:=eogp.read_operational_role_context(org,issuer,sid,target,0,0);
 IF context->'available'<>'false'::jsonb OR context ? 'roles' OR context ? 'member' THEN RAISE EXCEPTION 'managed-only context exposed data';END IF;
 IF has_function_privilege('eventor_runtime','eogp.assert_operational_role_authority(uuid,uuid,uuid,text[])','EXECUTE')
  OR has_function_privilege('eventor_auth','eogp.write_operational_role(uuid,uuid,uuid,text,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'private authority exposed';END IF;
END;
$test$;
ROLLBACK;
