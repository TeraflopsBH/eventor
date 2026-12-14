\set ON_ERROR_STOP on
-- Synthetic existing colleagues start only in organization A. The workflow must
-- invite them into B and explicitly assign B's ordinary operational permissions.
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','11111111-1111-4111-8111-111111111111',true);
INSERT INTO eogp.users(id,email,display_name,status,password_hash,locale_preference)
SELECT f.id::uuid,f.email,f.name,'active',u.password_hash,'en'
FROM (VALUES
 ('7a690000-0000-4000-8000-000000000011','ci-operational-chromium@example.invalid','Synthetic Operational Chromium'),
 ('7a690000-0000-4000-8000-000000000012','ci-operational-firefox@example.invalid','Synthetic Operational Firefox')
) f(id,email,name) CROSS JOIN eogp.users u WHERE u.email='ci-a@example.invalid'
ON CONFLICT(id) DO UPDATE SET password_hash=EXCLUDED.password_hash,locale_preference=EXCLUDED.locale_preference;
INSERT INTO eogp.organization_memberships(id,organization_id,user_id)
VALUES('7a690000-0000-4000-8000-000000000021','11111111-1111-4111-8111-111111111111','7a690000-0000-4000-8000-000000000011'),
 ('7a690000-0000-4000-8000-000000000022','11111111-1111-4111-8111-111111111111','7a690000-0000-4000-8000-000000000012')
ON CONFLICT(id) DO NOTHING;
-- Explicit ordinary tenant authority for the synthetic issuing administrator.
-- The baseline event-role fixture does not contain core Registry permissions.
SELECT set_config('app.organization_id','22222222-2222-4222-8222-222222222222',true);
INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind)
VALUES('7a690000-0000-4000-8000-000000000031','22222222-2222-4222-8222-222222222222','CI-OPERATIONAL-ISSUER','Synthetic independent operational issuer','organization') ON CONFLICT(id) DO NOTHING;
INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code)
SELECT '22222222-2222-4222-8222-222222222222','7a690000-0000-4000-8000-000000000031',c
FROM unnest(ARRAY['organization.manage','event.manage','guest.registry.read','guest.registry.manage']) c ON CONFLICT DO NOTHING;
INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id,expires_at)
VALUES('7a690000-0000-4000-8000-000000000032','22222222-2222-4222-8222-222222222222','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
 '7a690000-0000-4000-8000-000000000031','organization','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',clock_timestamp()+interval '2 hours') ON CONFLICT(id) DO NOTHING;
COMMIT;
