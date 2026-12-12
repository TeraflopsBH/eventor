\set ON_ERROR_STOP on
-- Synthetic existing staff, each independently signed into organization A.
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','11111111-1111-4111-8111-111111111111',true);
INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id)
VALUES('7a660000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','CI-STAFF-SOURCE',
 'Synthetic existing staff workspace','aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa') ON CONFLICT(id) DO NOTHING;
INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind)
VALUES('7a660000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','CI-STAFF-SOURCE-READER','Synthetic original staff access','event') ON CONFLICT(id) DO NOTHING;
INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code)
VALUES('11111111-1111-4111-8111-111111111111','7a660000-0000-4000-8000-000000000002','guest.read') ON CONFLICT DO NOTHING;
INSERT INTO eogp.users(id,email,display_name,status,password_hash,locale_preference,is_platform_admin,email_verified_at)
SELECT fixture.id::uuid,fixture.email,fixture.name,'active',original.password_hash,'en',false,NULL
FROM (VALUES
 ('7a660000-0000-4000-8000-000000000010','ci-staff-invite-http@example.invalid','CI Invited HTTP Staff'),
 ('7a660000-0000-4000-8000-000000000011','ci-staff-invite-chromium@example.invalid','CI Invited Chromium Staff'),
 ('7a660000-0000-4000-8000-000000000012','ci-staff-invite-firefox@example.invalid','CI Invited Firefox Staff'),
 ('7a660000-0000-4000-8000-000000000013','ci-staff-invite-race@example.invalid','CI Invited Contention Staff')
) fixture(id,email,name) CROSS JOIN eogp.users original
WHERE original.email='ci-a@example.invalid'
ON CONFLICT(id) DO UPDATE SET password_hash=EXCLUDED.password_hash,locale_preference=EXCLUDED.locale_preference;
INSERT INTO eogp.organization_memberships(id,organization_id,user_id)
SELECT membership::uuid,'11111111-1111-4111-8111-111111111111',person::uuid FROM (VALUES
 ('7a660000-0000-4000-8000-000000000110','7a660000-0000-4000-8000-000000000010'),
 ('7a660000-0000-4000-8000-000000000111','7a660000-0000-4000-8000-000000000011'),
 ('7a660000-0000-4000-8000-000000000112','7a660000-0000-4000-8000-000000000012'),
 ('7a660000-0000-4000-8000-000000000113','7a660000-0000-4000-8000-000000000013')
) fixture(membership,person) ON CONFLICT(id) DO NOTHING;
INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id)
SELECT '11111111-1111-4111-8111-111111111111',m.id,'7a660000-0000-4000-8000-000000000002','event',
 '7a660000-0000-4000-8000-000000000001','aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'
FROM eogp.organization_memberships m WHERE m.organization_id='11111111-1111-4111-8111-111111111111'
 AND m.id IN('7a660000-0000-4000-8000-000000000110','7a660000-0000-4000-8000-000000000111',
  '7a660000-0000-4000-8000-000000000112','7a660000-0000-4000-8000-000000000113')
 AND NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g WHERE g.organization_id=m.organization_id AND g.membership_id=m.id
  AND g.role_id='7a660000-0000-4000-8000-000000000002' AND g.revoked_at IS NULL);
COMMIT;
