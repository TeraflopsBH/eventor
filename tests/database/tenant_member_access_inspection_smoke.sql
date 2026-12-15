\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
CREATE FUNCTION pg_temp.fail_access_inspection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.action='organization.member_access.inspected' AND current_setting('app.ci_fail_inspection',true)='yes' THEN RAISE EXCEPTION 'synthetic inspection audit fault' USING ERRCODE='P2599';END IF;RETURN NEW;END;$$;
CREATE TRIGGER ci_access_inspection BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_access_inspection();
DO $test$
<<probe>>
DECLARE org uuid:='10000000-0000-0000-0000-00000000000a';actor uuid:=gen_random_uuid();account uuid:=gen_random_uuid();
 target uuid:=gen_random_uuid();target_user uuid:=gen_random_uuid();viewer_role uuid:=gen_random_uuid();role_id uuid:=gen_random_uuid();event_role uuid:=gen_random_uuid();
 sid uuid:=gen_random_uuid();g1 uuid:=gen_random_uuid();g2 uuid:=gen_random_uuid();ge uuid:=gen_random_uuid();old_grant uuid:=gen_random_uuid();revoked_grant uuid:=gen_random_uuid();related_managed uuid;
 event_id uuid;other_event uuid;review jsonb;page2 jsonb;before_audit integer;
BEGIN
 IF has_function_privilege('eventor_runtime','eogp.assert_tenant_access_inspection_authority(uuid,uuid,uuid)','EXECUTE')
  OR has_function_privilege('eventor_auth','eogp.read_tenant_member_access_inspection(uuid,uuid,uuid,uuid,uuid,integer)','EXECUTE')
  OR has_function_privilege('eventor_worker','eogp.read_tenant_member_access_inspection(uuid,uuid,uuid,uuid,uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'inspection helper/application ACL widened';END IF;
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(account,'ci-inspection-'||account::text||'@example.invalid','Synthetic inspection administrator','active'),(target_user,'ci-inspection-'||target_user::text||'@example.invalid','Synthetic inspected colleague','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,org,account,'active'),(target,org,target_user,'active');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind,is_system_preset) VALUES
  (viewer_role,org,'CI-VIEW-'||viewer_role::text,'Synthetic inspection viewer','organization',false),
  (role_id,org,'CI-SOURCE-'||role_id::text,'Synthetic source role','organization',true),
  (event_role,org,'CI-EVENT-'||event_role::text,'Synthetic event role','event',false);
 INSERT INTO eogp.role_permissions VALUES(org,viewer_role,'organization.manage'),(org,viewer_role,'event.manage'),(org,role_id,'event.manage'),(org,role_id,'guest.registry.read'),(org,event_role,'event.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,viewer_role,'organization',actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 VALUES(sid,account,org,actor,encode(sha256(convert_to(sid::text,'UTF8')),'hex'),repeat('a',64),clock_timestamp()+interval '1 hour');
 event_id:=(eogp.create_organizer_event(org,actor,'CI-INSPECT-'||left(sid::text,8),'Synthetic inspected event',NULL,clock_timestamp()+interval '1 day',clock_timestamp()+interval '2 days','UTC','{}','{}')->>'eventId')::uuid;
 other_event:=(eogp.create_organizer_event(org,actor,'CI-OTHER-'||left(sid::text,8),'Synthetic other event',NULL,clock_timestamp()+interval '3 days',clock_timestamp()+interval '4 days','UTC','{}','{}')->>'eventId')::uuid;
 DELETE FROM eogp.role_permissions WHERE organization_id=org AND role_permissions.role_id=viewer_role AND permission_code='event.manage';
 -- Read access retains the existing organization.manage boundary, without requiring the inspected permissions.
 INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES
  (g1,org,target,role_id,'organization',NULL,actor),(g2,org,target,role_id,'organization',NULL,actor),(ge,org,target,event_role,'event',event_id,actor);
 INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id,created_at,expires_at,revoked_at) VALUES
  (old_grant,org,target,role_id,'organization',actor,clock_timestamp()-interval '2 days',clock_timestamp()-interval '1 day',NULL),
  (revoked_grant,org,target,role_id,'organization',actor,clock_timestamp()-interval '2 days',NULL,clock_timestamp()-interval '1 day');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id,created_at,expires_at)
 SELECT org,target,role_id,'organization',actor,clock_timestamp()-interval '3 days',clock_timestamp()-interval '2 days' FROM generate_series(1,52);
 review:=eogp.read_tenant_member_access_inspection(org,actor,sid,target,event_id,0);
 page2:=eogp.read_tenant_member_access_inspection(org,actor,sid,target,event_id,50);
 IF jsonb_array_length(review->'sources')<>50 OR review->>'nextOffset'<>'50'
  OR page2->'organizationPermissions' IS DISTINCT FROM review->'organizationPermissions'
  OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(review->'organizationPermissions') p WHERE p->>'code'='event.manage' AND p->>'sourceCount'='2')
  OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(review->'eventPermissions') p WHERE p->>'code'='event.manage' AND p->>'sourceCount'='3')
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(review->'eventPermissions') p WHERE p->>'code'='guest.registry.read') THEN RAISE EXCEPTION 'incomplete or wrong-scope current source summary';END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(review->'sources') s WHERE (s->>'grantId')::uuid=g1 AND s#>>'{issuer,membershipId}'=actor::text AND s->>'provenance'='ordinary') THEN RAISE EXCEPTION 'issuer or system-preset provenance misclassified';END IF;
 UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE id=g1;
 review:=eogp.read_tenant_member_access_inspection(org,actor,sid,target,other_event,0);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(review->'eventPermissions') p WHERE p->>'code'='event.manage' AND p->>'sourceCount'='1') THEN RAISE EXCEPTION 'independent source lost or foreign event source included';END IF;
 UPDATE eogp.roles SET retired_at=clock_timestamp() WHERE id=probe.role_id;
 review:=eogp.read_tenant_member_access_inspection(org,actor,sid,target,NULL,0);
 IF jsonb_array_length(review->'eventPermissions')<>0 OR jsonb_array_length(review->'organizationPermissions')<>2 THEN RAISE EXCEPTION 'retirement silently removed current role access';END IF;
 INSERT INTO eogp.platform_admin_access(user_id,organization_id,membership_id,role_id,grant_id) VALUES(target_user,org,target,role_id,g2);
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,target,role_id,'organization',actor) RETURNING id INTO related_managed;
 review:=eogp.read_tenant_member_access_inspection(org,actor,sid,target,NULL,0);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(review->'sources') s WHERE (s->>'grantId')::uuid=g2 AND s->>'provenance'='managed_grant')
  OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(review->'sources') s WHERE (s->>'grantId')::uuid=related_managed AND s->>'provenance'='managed_role') THEN RAISE EXCEPTION 'exact tracked managed references ignored';END IF;
 -- Target status removes current summaries, retaining original source facts.
 UPDATE eogp.users SET status='locked' WHERE id=target_user;
 review:=eogp.read_tenant_member_access_inspection(org,actor,sid,target,event_id,0);
 IF (review#>>'{member,usable}')::boolean OR jsonb_array_length(review->'organizationPermissions')<>0 OR jsonb_array_length(review->'eventPermissions')<>0 OR jsonb_array_length(review->'sources')<>50 THEN RAISE EXCEPTION 'blocked account gained usable permission or lost history';END IF;
 IF review::text LIKE '%@example.invalid%' OR review::text LIKE '%session_token%' THEN RAISE EXCEPTION 'private account/session data exposed';END IF;
 BEGIN PERFORM eogp.read_tenant_member_access_inspection(org,actor,sid,gen_random_uuid(),NULL,0);RAISE EXCEPTION 'foreign/missing member accepted';EXCEPTION WHEN no_data_found THEN NULL;END;
 BEGIN PERFORM eogp.read_tenant_member_access_inspection(org,actor,sid,target,gen_random_uuid(),0);RAISE EXCEPTION 'foreign/missing event accepted';EXCEPTION WHEN no_data_found THEN NULL;END;
 UPDATE eogp.events SET status='archived' WHERE organization_id=org AND id=other_event;
 BEGIN PERFORM eogp.read_tenant_member_access_inspection(org,actor,sid,target,other_event,0);RAISE EXCEPTION 'unrelated closed event metadata exposed';EXCEPTION WHEN no_data_found THEN NULL;END;
 UPDATE eogp.events SET status='archived' WHERE organization_id=org AND id=event_id;
 review:=eogp.read_tenant_member_access_inspection(org,actor,sid,target,event_id,0);
 IF review#>>'{selectedEvent,eventId}'<>event_id::text OR (review->'selectedEvent') ? 'status' THEN RAISE EXCEPTION 'recorded closed scope lost or extra event state exposed';END IF;
 IF current_setting('app.actor_membership_id')<>actor::text THEN RAISE EXCEPTION 'inspection replaced the authenticated actor';END IF;
 SELECT count(*) INTO before_audit FROM eogp.audit_events WHERE organization_id=org AND action='organization.member_access.inspected' AND aggregate_id=target;
 PERFORM set_config('app.ci_fail_inspection','yes',true);
 BEGIN PERFORM eogp.read_tenant_member_access_inspection(org,actor,sid,target,NULL,0);RAISE EXCEPTION 'audit fault ignored';EXCEPTION WHEN SQLSTATE 'P2599' THEN NULL;END;
 PERFORM set_config('app.ci_fail_inspection','no',true);
 IF (SELECT count(*) FROM eogp.audit_events WHERE organization_id=org AND action='organization.member_access.inspected' AND aggregate_id=target)<>before_audit THEN RAISE EXCEPTION 'failed inspection audit committed';END IF;
 DELETE FROM eogp.role_permissions WHERE organization_id=org AND role_permissions.role_id=viewer_role AND permission_code='organization.manage';
 BEGIN PERFORM eogp.read_tenant_member_access_inspection(org,actor,sid,target,NULL,0);RAISE EXCEPTION 'missing current reader permission accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 INSERT INTO eogp.role_permissions VALUES(org,viewer_role,'organization.manage');
 UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE id=sid;
 BEGIN PERFORM eogp.read_tenant_member_access_inspection(org,actor,sid,target,NULL,0);RAISE EXCEPTION 'revoked session accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
