\set ON_ERROR_STOP on
-- Synthetic command probe only; the complete HTTP/browser workflow is separate.
BEGIN;
SET LOCAL ROLE eventor_owner;
CREATE FUNCTION pg_temp.expect_staff_invitation_error(command text,expected text) RETURNS void LANGUAGE plpgsql AS $test$
BEGIN
 EXECUTE command;
 RAISE EXCEPTION 'expected SQLSTATE %',expected;
EXCEPTION WHEN OTHERS THEN IF SQLSTATE<>expected THEN RAISE;END IF;
END;
$test$;
DO $test$
DECLARE
 source_org constant uuid:='11111111-1111-4111-8111-111111111111';
 target_org constant uuid:='22222222-2222-4222-8222-222222222222';
 issuer constant uuid:='bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
 recipient uuid:=gen_random_uuid(); source_member uuid:=gen_random_uuid(); source_session uuid:=gen_random_uuid();
 email text:='staff-invitation-recipient@example.invalid';
 cipher bytea:=convert_to('ECP1','UTF8')||decode(repeat('00',29),'hex');
 fp text:=encode(sha256(convert_to('synthetic invited address fingerprint','UTF8')),'hex');
 original_hash text:=encode(sha256(convert_to('synthetic original staff credential','UTF8')),'hex');
 replacement_hash text:=encode(sha256(convert_to('synthetic replacement staff credential','UTF8')),'hex');
 unknown_hash text:=encode(sha256(convert_to('synthetic unknown staff credential','UTF8')),'hex');
 deadline timestamptz:=date_trunc('milliseconds',clock_timestamp()+interval '1 hour');
 original jsonb; replacement jsonb; preview jsonb; next_preview jsonb; receipt jsonb; repeated jsonb;
 target_member uuid; existing_member uuid; state text; accept_sql text; user_before jsonb; unknown jsonb; unknown_user uuid;
BEGIN
 PERFORM set_config('app.organization_id',source_org::text,true);
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(recipient,email,'Synthetic invited colleague','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(source_member,source_org,recipient);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,created_at,expires_at)
 VALUES(source_session,recipient,source_org,source_member,
  encode(sha256(convert_to('synthetic session '||source_session::text,'UTF8')),'hex'),
  encode(sha256(convert_to('synthetic csrf '||source_session::text,'UTF8')),'hex'),clock_timestamp()-interval '1 day',clock_timestamp()+interval '2 hours');
 PERFORM set_config('app.organization_id',target_org::text,true);PERFORM set_config('app.actor_membership_id',issuer::text,true);
 original:=eogp.issue_staff_membership_invitation(target_org,issuer,original_hash,'synthetic-original-nonce',fp,cipher,email,deadline,NULL);
 repeated:=eogp.issue_staff_membership_invitation(target_org,issuer,original_hash,'synthetic-original-nonce',fp,cipher,email,deadline,NULL);
 IF repeated<>original THEN RAISE EXCEPTION 'issuance receipt changed';END IF;
 PERFORM pg_temp.expect_staff_invitation_error(format('SELECT eogp.issue_staff_membership_invitation(%L,%L,%L,%L,%L,%L::bytea,%L,%L,NULL)',
  target_org,issuer,replacement_hash,'synthetic-original-nonce',fp,cipher,email,deadline),'55000');
 unknown:=eogp.issue_staff_membership_invitation(target_org,issuer,unknown_hash,'synthetic-unknown-nonce',repeat('7',64),cipher,
  'staff-invitation-unknown@example.invalid',deadline,NULL);
 INSERT INTO eogp.users(email,display_name,status) VALUES('staff-invitation-unknown@example.invalid','Synthetic later account','active') RETURNING id INTO unknown_user;
 repeated:=eogp.issue_staff_membership_invitation(target_org,issuer,unknown_hash,'synthetic-unknown-nonce',repeat('7',64),cipher,
  'staff-invitation-unknown@example.invalid',deadline,NULL);
 IF (SELECT recipient_user_id FROM eogp.organization_staff_invitations WHERE id=(unknown->>'invitationId')::uuid) IS NOT NULL THEN
  RAISE EXCEPTION 'unknown issuance was retargeted on retry';END IF;
 IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(original) key)
  IS DISTINCT FROM (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(unknown) key) THEN RAISE EXCEPTION 'issuance exposed account existence';END IF;
 -- A replacement preserves the exact original identity despite address reuse.
 UPDATE eogp.users SET email='staff-invitation-recipient-updated@example.invalid' WHERE id=recipient;
 -- A private account alias must not become an issuance-existence oracle.
 PERFORM eogp.issue_staff_membership_invitation(target_org,issuer,repeat('6',64),'synthetic-alias-nonce',repeat('6',64),cipher,
  'staff-invitation-recipient-updated@example.invalid',deadline,NULL);
 INSERT INTO eogp.users(email,display_name,status) VALUES(email,'Synthetic different address holder','active');
 replacement:=eogp.issue_staff_membership_invitation(target_org,issuer,replacement_hash,'synthetic-replacement-nonce',fp,cipher,email,deadline,(original->>'invitationId')::uuid);
 IF (SELECT recipient_user_id FROM eogp.organization_staff_invitations WHERE id=(replacement->>'invitationId')::uuid) IS DISTINCT FROM recipient THEN
  RAISE EXCEPTION 'replacement retargeted the invited identity';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.organization_staff_invitations WHERE id=(original->>'invitationId')::uuid AND revoked_at IS NOT NULL) THEN
  RAISE EXCEPTION 'old credential was not revoked';END IF;
 PERFORM set_config('app.organization_id',source_org::text,true);PERFORM set_config('app.actor_membership_id',source_member::text,true);
 PERFORM pg_temp.expect_staff_invitation_error(format('SELECT eogp.preview_staff_membership_invitation(%L,%L,%L,%L)',source_org,source_member,source_session,original_hash),'42501');
 PERFORM pg_temp.expect_staff_invitation_error(format('SELECT eogp.preview_staff_membership_invitation(%L,%L,%L,%L)',source_org,source_member,source_session,unknown_hash),'42501');
 FOREACH state IN ARRAY ARRAY['active','invited','suspended','revoked'] LOOP
  PERFORM set_config('app.organization_id',target_org::text,true);
  INSERT INTO eogp.organization_memberships(organization_id,user_id,status,revoked_at)
   VALUES(target_org,recipient,state,CASE WHEN state='revoked' THEN clock_timestamp() END) RETURNING id INTO existing_member;
  PERFORM set_config('app.organization_id',source_org::text,true);
  PERFORM pg_temp.expect_staff_invitation_error(format('SELECT eogp.preview_staff_membership_invitation(%L,%L,%L,%L)',source_org,source_member,source_session,replacement_hash),'55000');
  PERFORM set_config('app.organization_id',target_org::text,true);
  DELETE FROM eogp.organization_memberships WHERE organization_id=target_org AND id=existing_member;
  PERFORM set_config('app.organization_id',source_org::text,true);
 END LOOP;
 preview:=eogp.preview_staff_membership_invitation(source_org,source_member,source_session,replacement_hash);
 IF eogp.current_organization_id()<>source_org THEN RAISE EXCEPTION 'preview leaked target tenant context';END IF;
 PERFORM set_config('TimeZone','Pacific/Auckland',true);
 next_preview:=eogp.preview_staff_membership_invitation(source_org,source_member,source_session,replacement_hash);
 IF next_preview->>'reviewFingerprint' IS DISTINCT FROM preview->>'reviewFingerprint' THEN RAISE EXCEPTION 'review depended on session timezone';END IF;
 PERFORM set_config('TimeZone','UTC',true);
 accept_sql:=format('SELECT eogp.accept_staff_membership_invitation(%L,%L,%L,%L,%L,%L)',source_org,source_member,source_session,replacement_hash,
  preview->>'reviewFingerprint','synthetic-acceptance-nonce');
 PERFORM pg_temp.expect_staff_invitation_error(format('SELECT eogp.accept_staff_membership_invitation(%L,%L,%L,%L,%L,%L)',source_org,source_member,source_session,replacement_hash,
  repeat('0',64),'synthetic-acceptance-nonce'),'P2501');
 CREATE FUNCTION pg_temp.fail_staff_acceptance_audit() RETURNS trigger LANGUAGE plpgsql AS $body$
 BEGIN IF NEW.action='organization.staff_invitation.accepted' THEN RAISE EXCEPTION 'synthetic audit failure' USING ERRCODE='P2509';END IF;RETURN NEW;END;
 $body$;
 CREATE TRIGGER synthetic_staff_invitation_audit_failure BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_staff_acceptance_audit();
 PERFORM pg_temp.expect_staff_invitation_error(accept_sql,'P2509');
 DROP TRIGGER synthetic_staff_invitation_audit_failure ON eogp.audit_events;
 IF eogp.current_organization_id()<>source_org THEN RAISE EXCEPTION 'failed acceptance leaked target context';END IF;
 PERFORM set_config('app.organization_id',target_org::text,true);
 IF EXISTS(SELECT 1 FROM eogp.organization_memberships WHERE organization_id=target_org AND user_id=recipient)
  OR EXISTS(SELECT 1 FROM eogp.organization_staff_invitations WHERE id=(replacement->>'invitationId')::uuid AND accepted_at IS NOT NULL) THEN
  RAISE EXCEPTION 'audit failure left a partial membership or receipt';END IF;
 PERFORM set_config('app.organization_id',source_org::text,true);
 SELECT to_jsonb(u) INTO user_before FROM eogp.users u WHERE id=recipient;
 receipt:=eogp.accept_staff_membership_invitation(source_org,source_member,source_session,replacement_hash,preview->>'reviewFingerprint','synthetic-acceptance-nonce');
 repeated:=eogp.accept_staff_membership_invitation(source_org,source_member,source_session,replacement_hash,preview->>'reviewFingerprint','synthetic-acceptance-nonce');
 IF receipt<>repeated OR eogp.current_organization_id()<>source_org THEN RAISE EXCEPTION 'acceptance receipt/context changed';END IF;
 IF user_before IS DISTINCT FROM (SELECT to_jsonb(u) FROM eogp.users u WHERE id=recipient) THEN RAISE EXCEPTION 'enrollment changed global account';END IF;
 target_member:=(receipt->>'membershipId')::uuid;
 PERFORM set_config('app.organization_id',target_org::text,true);
 IF (SELECT count(*) FROM eogp.organization_memberships WHERE organization_id=target_org AND user_id=recipient)<>1
  OR (SELECT count(*) FROM eogp.audit_events WHERE organization_id=target_org AND aggregate_id=(replacement->>'invitationId')::uuid
   AND action='organization.staff_invitation.accepted' AND actor_membership_id=target_member)<>1
  OR EXISTS(SELECT 1 FROM eogp.user_role_grants WHERE organization_id=target_org AND membership_id=target_member) THEN
  RAISE EXCEPTION 'acceptance duplicated effects or granted authority';END IF;
 DELETE FROM eogp.role_permissions WHERE organization_id=target_org AND role_id='78000000-0000-4000-8000-000000000001' AND permission_code='organization.manage';
 FOREACH state IN ARRAY ARRAY['suspended','revoked'] LOOP
  UPDATE eogp.organization_memberships SET status=state,revoked_at=CASE WHEN state='revoked' THEN clock_timestamp() END WHERE organization_id=target_org AND id=target_member;
  PERFORM set_config('app.organization_id',source_org::text,true);
  repeated:=eogp.accept_staff_membership_invitation(source_org,source_member,source_session,replacement_hash,preview->>'reviewFingerprint','synthetic-acceptance-nonce');
  IF receipt<>repeated THEN RAISE EXCEPTION 'historical receipt depended on old issuer or current target access';END IF;
  PERFORM set_config('app.organization_id',target_org::text,true);
  IF (SELECT status FROM eogp.organization_memberships WHERE organization_id=target_org AND id=target_member)<>state THEN RAISE EXCEPTION 'receipt reinstated membership';END IF;
 END LOOP;
 PERFORM set_config('app.organization_id',source_org::text,true);
 FOR count_index IN 1..60 LOOP
  IF NOT eogp.reserve_staff_invitation_attempt(source_org,source_member,source_session) THEN RAISE EXCEPTION 'attempt limit rejected too early';END IF;
 END LOOP;
 IF eogp.reserve_staff_invitation_attempt(source_org,source_member,source_session) THEN RAISE EXCEPTION 'attempt limit not enforced';END IF;
 UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE id=source_session;
 PERFORM pg_temp.expect_staff_invitation_error(accept_sql,'42501');
 IF has_table_privilege('eventor_runtime','eogp.staff_invitation_token_lookup','SELECT')
  OR has_table_privilege('eventor_auth','eogp.organization_staff_invitations','SELECT')
  OR has_function_privilege('eventor_runtime','eogp.assert_staff_invitation_issuer(uuid,uuid)','EXECUTE') THEN
  RAISE EXCEPTION 'private invitation material is directly accessible';END IF;
END;
$test$;
DO $acl$
DECLARE routine record; private_role text; table_name text;
BEGIN
 FOR routine IN SELECT p.oid,p.proname,p.proacl,p.proowner,p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='eogp' AND p.proname=ANY(ARRAY['guard_staff_invitation_identity','index_staff_invitation_token','guard_staff_invitation_lookup','assert_staff_invitation_issuer','staff_invitation_metadata','issue_staff_membership_invitation','read_staff_membership_invitations','assert_staff_invitation_issuance_receipt','read_staff_invitation_link_material','revoke_staff_membership_invitation','assert_staff_invitation_recipient_session','staff_invitation_review_state','staff_invitation_acceptance_receipt','preview_staff_membership_invitation','accept_staff_membership_invitation','reserve_staff_invitation_attempt','assert_staff_invitation_management_receipt']) LOOP
  IF has_function_privilege('eventor_runtime',routine.oid,'EXECUTE') IS DISTINCT FROM (routine.proname=ANY(ARRAY['issue_staff_membership_invitation','read_staff_membership_invitations','assert_staff_invitation_issuance_receipt','read_staff_invitation_link_material','revoke_staff_membership_invitation','preview_staff_membership_invitation','accept_staff_membership_invitation','reserve_staff_invitation_attempt','assert_staff_invitation_management_receipt']))
   OR EXISTS(SELECT 1 FROM aclexplode(coalesce(routine.proacl,acldefault('f',routine.proowner))) WHERE grantee=0)
   OR NOT ('search_path=pg_catalog, eogp'=ANY(routine.proconfig)) THEN
   RAISE EXCEPTION 'unexpected invitation routine boundary: %',routine.proname;
  END IF;
  FOREACH private_role IN ARRAY ARRAY['eventor_auth','eventor_worker'] LOOP
   IF has_function_privilege(private_role,routine.oid,'EXECUTE') THEN RAISE EXCEPTION 'unexpected invitation execution for %',private_role;END IF;
  END LOOP;
 END LOOP;
 FOREACH table_name IN ARRAY ARRAY['organization_staff_invitations','staff_invitation_token_lookup','staff_invitation_attempt_windows'] LOOP
  FOREACH private_role IN ARRAY ARRAY['eventor_runtime','eventor_auth','eventor_worker'] LOOP
   IF has_table_privilege(private_role,'eogp.'||table_name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
    RAISE EXCEPTION 'unexpected direct invitation table authority: % / %',private_role,table_name;
   END IF;
  END LOOP;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='eogp.organization_staff_invitations'::regclass AND relrowsecurity AND relforcerowsecurity) THEN
  RAISE EXCEPTION 'invitation tenant RLS must be forced';END IF;
END;
$acl$;
ROLLBACK;
