\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','22222222-2222-4222-8222-222222222222',true);
-- Retain only this fixture's history; unrelated grants are never changed.
UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp()
WHERE organization_id='22222222-2222-4222-8222-222222222222'
 AND id='7a700000-0000-4000-8000-000000000002'
 AND role_id='7a700000-0000-4000-8000-000000000001'
 AND membership_id='bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb' AND revoked_at IS NULL;
COMMIT;
