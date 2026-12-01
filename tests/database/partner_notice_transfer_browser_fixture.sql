\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','10000000-0000-0000-0000-00000000000b',true);
INSERT INTO eogp.users(id,email,display_name,status,password_hash)
 SELECT '79f30000-0000-4000-8000-000000000001','ci-partner-event@example.invalid','Synthetic partner event-only manager','active',password_hash FROM eogp.users WHERE email='ci-b@example.invalid' ON CONFLICT(id) DO NOTHING;
INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status)
 VALUES('79f30000-0000-4000-8000-000000000002','10000000-0000-0000-0000-00000000000b','79f30000-0000-4000-8000-000000000001','active') ON CONFLICT DO NOTHING;
INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind)
 VALUES('79f30000-0000-4000-8000-000000000003','10000000-0000-0000-0000-00000000000b','CI-PARTNER-INBOX','Synthetic exact partner event manager','event') ON CONFLICT DO NOTHING;
INSERT INTO eogp.role_permissions VALUES('10000000-0000-0000-0000-00000000000b','79f30000-0000-4000-8000-000000000003','event.manage') ON CONFLICT DO NOTHING;
INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id)
 VALUES('79f30000-0000-4000-8000-000000000004','10000000-0000-0000-0000-00000000000b','CI-PARTNER-INBOX','Synthetic partner notice event','79f30000-0000-4000-8000-000000000002') ON CONFLICT DO NOTHING;
INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id)
 SELECT '10000000-0000-0000-0000-00000000000b','79f30000-0000-4000-8000-000000000002','79f30000-0000-4000-8000-000000000003','event','79f30000-0000-4000-8000-000000000004','79f30000-0000-4000-8000-000000000002'
 WHERE NOT EXISTS(SELECT 1 FROM eogp.user_role_grants WHERE organization_id='10000000-0000-0000-0000-00000000000b' AND membership_id='79f30000-0000-4000-8000-000000000002' AND role_id='79f30000-0000-4000-8000-000000000003' AND revoked_at IS NULL);
DO $fixture$
DECLARE g uuid;
BEGIN
 PERFORM set_config('app.organization_id','10000000-0000-0000-0000-00000000000a',true);PERFORM set_config('app.actor_membership_id','79f20000-0000-4000-8000-000000000003',true);
 INSERT INTO eogp.booking_disruption_notices(id,organization_id,booking_id,notice_code,reason_category,public_summary,operational_summary,issued_by_membership_id)
 VALUES('79f30000-0000-4000-8000-000000000005','10000000-0000-0000-0000-00000000000a','f0000000-0000-0000-0000-00000000000a','CI-PARTNER-PRIVATE-PROBE','availability','Synthetic safe probe summary','PRIVATE-PARTNER-BROWSER-CANARY','79f20000-0000-4000-8000-000000000003') ON CONFLICT DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM eogp.collaboration_grants WHERE organization_id='10000000-0000-0000-0000-00000000000a' AND purpose='CI partner inbox association') THEN
  g:=gen_random_uuid();
  PERFORM eogp.propose_booking_collaboration('10000000-0000-0000-0000-00000000000a','f0000000-0000-0000-0000-00000000000a','79f20000-0000-4000-8000-000000000003',g,'10000000-0000-0000-0000-00000000000b','CI partner inbox association',clock_timestamp()-interval '1 hour',NULL);
  PERFORM set_config('app.organization_id','10000000-0000-0000-0000-00000000000b',true);PERFORM set_config('app.actor_membership_id','79f20000-0000-4000-8000-000000000004',true);
  PERFORM eogp.staff_collaboration_grant_action('10000000-0000-0000-0000-00000000000b','79f20000-0000-4000-8000-000000000004',g,'accept',NULL);
  PERFORM set_config('app.actor_membership_id','79f30000-0000-4000-8000-000000000002',true);
  PERFORM eogp.create_event_booking_link('10000000-0000-0000-0000-00000000000b','79f30000-0000-4000-8000-000000000004','79f30000-0000-4000-8000-000000000002','10000000-0000-0000-0000-00000000000a','f0000000-0000-0000-0000-00000000000a',g,'venue_for_event');
 END IF;
END;
$fixture$;
COMMIT;
