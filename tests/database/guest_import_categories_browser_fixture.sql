\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','22222222-2222-4222-8222-222222222222',true);
-- Explicit synthetic tenant importer. No product bootstrap or managed-role change.
INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind)
VALUES('7a700000-0000-4000-8000-000000000001','22222222-2222-4222-8222-222222222222','CI-CATEGORY-IMPORTER','Synthetic category importer','organization') ON CONFLICT(id) DO NOTHING;
INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code)
SELECT '22222222-2222-4222-8222-222222222222','7a700000-0000-4000-8000-000000000001',c
FROM unnest(ARRAY['event.manage','guest.read','guest.manage','guest.registry.read','guest.registry.manage']) c ON CONFLICT DO NOTHING;
INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id)
VALUES('7a700000-0000-4000-8000-000000000002','22222222-2222-4222-8222-222222222222','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
 '7a700000-0000-4000-8000-000000000001','organization','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb') ON CONFLICT(id) DO NOTHING;
COMMIT;
