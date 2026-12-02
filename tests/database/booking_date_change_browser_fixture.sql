\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
SET LOCAL app.organization_id='11111111-1111-4111-8111-111111111111';
INSERT INTO eogp.users(id,email,display_name,status) VALUES('214b0000-0000-4000-8000-000000000001','ci-booking-date@example.invalid','Synthetic booking date reviewer','active') ON CONFLICT DO NOTHING;
INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES('214b0000-0000-4000-8000-000000000002',eogp.current_organization_id(),'214b0000-0000-4000-8000-000000000001','active') ON CONFLICT DO NOTHING;
INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES('214b0000-0000-4000-8000-000000000003',eogp.current_organization_id(),'CI-BOOKING-DATE','Synthetic booking date reviewer','booking') ON CONFLICT DO NOTHING;
INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(eogp.current_organization_id(),'214b0000-0000-4000-8000-000000000003','booking.manage') ON CONFLICT DO NOTHING;
INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES('214b0000-0000-4000-8000-000000000004',eogp.current_organization_id(),'214b0000-0000-4000-8000-000000000002','214b0000-0000-4000-8000-000000000003','booking','73000000-0000-4000-8000-000000000001','aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa') ON CONFLICT DO NOTHING;
COMMIT;
