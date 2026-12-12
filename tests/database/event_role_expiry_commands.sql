\set ON_ERROR_STOP on
-- Uses the existing synthetic organization-access fixture. All changes roll back.
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','22222222-2222-4222-8222-222222222222',true);
SELECT set_config('app.actor_membership_id','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',true);
CREATE FUNCTION pg_temp.expect_role_error(command text, expected text) RETURNS void LANGUAGE plpgsql AS $test$
BEGIN
  EXECUTE command;
  RAISE EXCEPTION 'expected SQLSTATE %',expected;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE<>expected THEN RAISE; END IF;
END;
$test$;
DO $test$
DECLARE
  org constant uuid:='22222222-2222-4222-8222-222222222222';
  actor constant uuid:='bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
  member constant uuid:='79000000-0000-4000-8000-000000000092';
  event constant uuid:='79000000-0000-4000-8000-000000000090';
  role uuid;
  first_grant jsonb;
  repeated jsonb;
  deadline timestamptz:=clock_timestamp()+interval '1 hour';
  call_prefix text;
  before_count bigint;
BEGIN
  role:=(eogp.create_organization_event_role(org,actor,'EXPIRY-COMMAND-TEST','Synthetic expiry crew',NULL,ARRAY['guest.read'])->>'roleId')::uuid;
  call_prefix:=format('SELECT eogp.grant_member_event_role(%L,%L,%L,%L,%L,',org,actor,member,role,event);
  first_grant:=eogp.grant_member_event_role(org,actor,member,role,event,deadline);
  repeated:=eogp.grant_member_event_role(org,actor,member,role,event,deadline);
  IF first_grant<>repeated OR (first_grant->>'expiresAt')::timestamptz<>deadline THEN RAISE EXCEPTION 'exact grant was not recovered'; END IF;
  IF (SELECT count(*) FROM eogp.audit_events WHERE aggregate_id=(first_grant->>'grantId')::uuid
    AND action='organization.event_role.granted' AND safe_metadata->>'expiresAt' IS NOT NULL)<>1 THEN RAISE EXCEPTION 'audit missing/duplicated'; END IF;
  PERFORM pg_temp.expect_role_error(call_prefix||'NULL)','55000');
  PERFORM pg_temp.expect_role_error(call_prefix||quote_literal(deadline+interval '1 hour')||')','55000');
  PERFORM pg_temp.expect_role_error(call_prefix||'''infinity'')','22023');
  PERFORM pg_temp.expect_role_error(call_prefix||'''-infinity'')','22023');
  PERFORM pg_temp.expect_role_error(call_prefix||'''2000-01-01T00:00:00Z'')','22023');
  PERFORM pg_temp.expect_role_error(format('SELECT eogp.grant_member_event_role(%L,%L,%L,%L,%L,NULL)',org,actor,
    'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',role,event),'P0002');
  PERFORM pg_temp.expect_role_error(format('SELECT eogp.grant_member_event_role(%L,%L,%L,%L,%L,NULL)',org,member,member,role,event),'42501');
  PERFORM pg_temp.expect_role_error(format('SELECT eogp.grant_member_event_role(%L,%L,%L,%L,%L,NULL)',org,actor,member,
    '78000000-0000-4000-8000-000000000001',event),'P0002');
  PERFORM pg_temp.expect_role_error(format('SELECT eogp.grant_member_event_role(%L,%L,%L,%L,%L,NULL)',org,actor,member,
    role,'ffffffff-ffff-4fff-8fff-ffffffffffff'),'P0002');
  UPDATE eogp.organization_memberships SET status='suspended' WHERE organization_id=org AND id=member;
  PERFORM pg_temp.expect_role_error(call_prefix||'NULL)','55000');
  UPDATE eogp.organization_memberships SET status='active' WHERE organization_id=org AND id=member;
  PERFORM eogp.write_member_event_role(org,actor,member,NULL,NULL,(first_grant->>'grantId')::uuid);
  IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants WHERE id=(first_grant->>'grantId')::uuid AND expires_at=deadline AND revoked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'revocation changed original expiry'; END IF;
  deadline:=clock_timestamp()+interval '500 milliseconds';
  first_grant:=eogp.grant_member_event_role(org,actor,member,role,event,deadline);
  PERFORM set_config('app.actor_membership_id',member::text,true);
  PERFORM eogp.assert_event_command_permission(org,event,member,'guest.read');
  PERFORM pg_temp.expect_role_error(format('SELECT eogp.assert_event_command_permission(%L,%L,%L,''guest.read'')',
    org,'79000000-0000-4000-8000-000000000096',member),'42501');
  PERFORM pg_sleep(0.6);
  PERFORM pg_temp.expect_role_error(format('SELECT eogp.assert_event_command_permission(%L,%L,%L,''guest.read'')',org,event,member),'42501');
  IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants WHERE id=(first_grant->>'grantId')::uuid AND expires_at=deadline AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'expiry rewrote retained history'; END IF;
  IF (SELECT status FROM eogp.organization_memberships WHERE id=member)<>'active' THEN RAISE EXCEPTION 'expiry changed membership'; END IF;
  PERFORM set_config('app.actor_membership_id',actor::text,true);
  first_grant:=eogp.grant_member_event_role(org,actor,member,role,event,NULL);
  IF first_grant->>'expiresAt' IS NOT NULL THEN RAISE EXCEPTION 'ordinary indefinite grant changed'; END IF;
  PERFORM eogp.write_member_event_role(org,actor,member,NULL,NULL,(first_grant->>'grantId')::uuid);
  SELECT count(*) INTO before_count FROM eogp.user_role_grants WHERE organization_id=org;
  -- A failing audit must unwind the assignment in the caller's subtransaction.
  CREATE FUNCTION pg_temp.fail_role_audit() RETURNS trigger LANGUAGE plpgsql AS $body$
  BEGIN IF NEW.action='organization.event_role.granted' THEN RAISE EXCEPTION 'synthetic audit failure' USING ERRCODE='P2499'; END IF; RETURN NEW; END;
  $body$;
  CREATE TRIGGER expiry_test_audit_failure BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_role_audit();
  PERFORM pg_temp.expect_role_error(call_prefix||'NULL)','P2499');
  IF (SELECT count(*) FROM eogp.user_role_grants WHERE organization_id=org)<>before_count THEN RAISE EXCEPTION 'partial grant survived audit failure'; END IF;
  DROP TRIGGER expiry_test_audit_failure ON eogp.audit_events;
  PERFORM eogp.retire_organization_event_role(org,actor,role);
  PERFORM pg_temp.expect_role_error(call_prefix||'NULL)','P0002');
  IF has_function_privilege('eventor_auth','eogp.grant_member_event_role(uuid,uuid,uuid,uuid,uuid,timestamp with time zone)','EXECUTE')
    OR has_function_privilege('eventor_worker','eogp.grant_member_event_role(uuid,uuid,uuid,uuid,uuid,timestamp with time zone)','EXECUTE') THEN
    RAISE EXCEPTION 'unintended role can grant access'; END IF;
END;
$test$;
ROLLBACK;
