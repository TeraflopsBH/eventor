\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE
 a CONSTANT uuid:='10000000-0000-0000-0000-00000000000a';b CONSTANT uuid:='10000000-0000-0000-0000-00000000000b';booking CONSTANT uuid:='f0000000-0000-0000-0000-00000000000a';
 identity uuid:=gen_random_uuid();actor uuid:=gen_random_uuid();v_role uuid:=gen_random_uuid();booking_role uuid:=gen_random_uuid();v_grant uuid:=gen_random_uuid();result jsonb;before_booking jsonb; notice uuid:=gen_random_uuid(); recipient uuid:=gen_random_uuid();recipient_role uuid:=gen_random_uuid(); published jsonb; linking uuid;
BEGIN
 PERFORM set_config('app.organization_id',a::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(identity,'booking-proposal-'||identity::text||'@example.invalid','Synthetic booking proposal manager','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,a,identity,'active');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(v_role,a,'CI-PROPOSE-'||v_role,'Synthetic collaboration manager','organization'),(booking_role,a,'CI-PROPOSE-BOOK-'||booking_role,'Synthetic exact booking manager','booking');
 INSERT INTO eogp.role_permissions VALUES(a,v_role,'collaboration.manage'),(a,booking_role,'booking.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(a,actor,v_role,'organization',actor);
 BEGIN
  PERFORM eogp.propose_booking_disruption_sharing(a,booking,actor,v_grant,b,'Synthetic public notice sharing',clock_timestamp(),NULL);RAISE EXCEPTION 'collaboration-only actor shared an unmanaged booking';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES(a,actor,booking_role,'booking',booking,actor);
 SELECT to_jsonb(record) INTO before_booking FROM eogp.booking_records record WHERE organization_id=a AND id=booking;
 result:=eogp.propose_booking_disruption_sharing(a,booking,actor,v_grant,b,' Synthetic public notice sharing ',clock_timestamp()-interval '1 hour',NULL);
 IF result->>'status'<>'proposed' OR result->>'bookingId' IS DISTINCT FROM booking::text OR result->>'granteeOrganizationId' IS DISTINCT FROM b::text
 OR result->'allowedActions' IS DISTINCT FROM '["booking.disruption.read"]'::jsonb OR result->'acceptedAt' IS DISTINCT FROM 'null'::jsonb OR result->'validUntil' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'proposal projection/state invalid';END IF;
 IF (eogp.read_staff_collaboration_grant(a,actor,v_grant)->>'canPublishBookingNotice')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'proposal exposed publication hint before acceptance';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.collaboration_grants WHERE organization_id=a AND id=v_grant AND scope_kind='booking' AND projection='{}'::jsonb AND purpose='Synthetic public notice sharing' AND accepted_by_membership_id IS NULL)
 OR (SELECT count(*) FROM eogp.collaboration_grant_revisions WHERE organization_id=a AND grant_id=v_grant)<>1 THEN RAISE EXCEPTION 'proposal widened shared scope or lost initial revision';END IF;
 BEGIN
  PERFORM eogp.assert_booking_collaboration_proposal_permission(a,gen_random_uuid(),actor);RAISE EXCEPTION 'exact booking role reached another booking';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM eogp.propose_booking_disruption_sharing(a,booking,actor,gen_random_uuid(),a,'Synthetic same tenant',clock_timestamp(),NULL);RAISE EXCEPTION 'same-organization collaboration proposal accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN
  PERFORM eogp.propose_booking_disruption_sharing(a,booking,actor,gen_random_uuid(),b,'Synthetic invalid period',clock_timestamp(),'infinity'::timestamptz);RAISE EXCEPTION 'infinite validity accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;END;

 INSERT INTO eogp.booking_disruption_notices(id,organization_id,booking_id,notice_code,reason_category,public_summary,operational_summary,issued_by_membership_id)
 VALUES(notice,a,booking,'CI-PUBLIC-'||notice,'availability','Synthetic safe public summary','PRIVATE-OPERATIONAL-CANARY',actor);
 BEGIN
  PERFORM eogp.publish_booking_disruption_for_partner(a,booking,actor,notice,v_grant);RAISE EXCEPTION 'unaccepted scope published';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.organization_id',b::text,true);PERFORM set_config('app.actor_membership_id',recipient::text,true);
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(recipient,b,identity,'active');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(recipient_role,b,'CI-NOTICE-'||recipient_role,'Synthetic notice sharing recipient','organization');
 INSERT INTO eogp.role_permissions VALUES(b,recipient_role,'collaboration.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(b,recipient,recipient_role,'organization',recipient);
 PERFORM eogp.accept_collaboration_grant(v_grant,recipient);
 IF EXISTS(SELECT 1 FROM eogp.booking_disruption_publications WHERE organization_id=a AND collaboration_grant_id=v_grant) THEN RAISE EXCEPTION 'recipient gained raw source publication visibility';END IF;
 PERFORM set_config('app.organization_id',a::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 PERFORM eogp.assert_booking_disruption_publication(a,booking,actor,notice,v_grant);
 published:=eogp.publish_booking_disruption_for_partner(a,booking,actor,notice,v_grant);
 IF (eogp.read_staff_collaboration_grant(a,actor,v_grant)->>'canPublishBookingNotice')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'authorized source publication hint missing';END IF;
 PERFORM set_config('app.organization_id',b::text,true);PERFORM set_config('app.actor_membership_id',recipient::text,true);
 IF (eogp.read_staff_collaboration_grant(b,recipient,v_grant)->>'canPublishBookingNotice')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'recipient gained source publication hint';END IF;
 PERFORM set_config('app.organization_id',a::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 DELETE FROM eogp.role_permissions WHERE organization_id=a AND role_id=booking_role AND permission_code='booking.manage';
 IF (eogp.read_staff_collaboration_grant(a,actor,v_grant)->>'canPublishBookingNotice')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'collaboration-only actor gained source publication hint';END IF;
 INSERT INTO eogp.role_permissions VALUES(a,booking_role,'booking.manage');

 IF published::text LIKE '%PRIVATE-OPERATIONAL-CANARY%' OR published->'sourceNotice'->>'publicSummary'<>'Synthetic safe public summary' THEN RAISE EXCEPTION 'unsafe or missing projection';END IF;
 IF eogp.publish_booking_disruption_for_partner(a,booking,actor,notice,v_grant) IS DISTINCT FROM published
 OR (SELECT count(*) FROM eogp.booking_disruption_publications WHERE organization_id=a AND collaboration_grant_id=v_grant)<>1
 OR (SELECT count(*) FROM eogp.audit_events WHERE organization_id=a AND aggregate_id=(published->>'publicationId')::uuid AND action='booking.disruption_notice.shared')<>1 THEN RAISE EXCEPTION 'duplicate publication/audit';END IF;
 BEGIN
  UPDATE eogp.booking_disruption_publications SET public_snapshot='{}' WHERE id=(published->>'publicationId')::uuid;
  RAISE EXCEPTION 'publication mutable';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;

 linking:=eogp.propose_collaboration_grant(NULL,b,'booking',NULL,NULL,booking,'Synthetic link scope only','{}',ARRAY['booking.event.link'],clock_timestamp()-interval '1 hour',NULL,actor);
 PERFORM set_config('app.organization_id',b::text,true);PERFORM set_config('app.actor_membership_id',recipient::text,true);
 PERFORM eogp.accept_collaboration_grant(linking,recipient);
 PERFORM set_config('app.organization_id',a::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 IF (eogp.read_staff_collaboration_grant(a,actor,linking)->>'canPublishBookingNotice')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'link-only grant exposed publication hint';END IF;
 BEGIN
  PERFORM eogp.publish_booking_disruption_for_partner(a,booking,actor,notice,linking);RAISE EXCEPTION 'linking-only grant shared a notice';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM eogp.publish_booking_disruption_for_partner(a,booking,actor,gen_random_uuid(),v_grant);RAISE EXCEPTION 'unknown source notice published';
 EXCEPTION WHEN no_data_found THEN NULL;END;
 PERFORM eogp.revoke_collaboration_grant(v_grant,actor,'Synthetic withdrawal');
 IF (eogp.read_staff_collaboration_grant(a,actor,v_grant)->>'canPublishBookingNotice')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'revoked source retained publication hint';END IF;
 BEGIN
  PERFORM eogp.assert_booking_disruption_publication(a,booking,actor,notice,v_grant);RAISE EXCEPTION 'revoked cached publication authorized';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM eogp.publish_booking_disruption_for_partner(a,booking,actor,notice,v_grant);RAISE EXCEPTION 'revoked grant replayed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF has_function_privilege('eventor_auth','eogp.assert_booking_disruption_publication(uuid,uuid,uuid,uuid,uuid)','EXECUTE') OR has_function_privilege('eventor_worker','eogp.assert_booking_disruption_publication(uuid,uuid,uuid,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'publication replay guard exposed to foreign role';END IF;
 IF has_table_privilege('eventor_runtime','eogp.booking_disruption_publications','SELECT') OR has_table_privilege('eventor_runtime','eogp.booking_disruption_publications','INSERT') THEN RAISE EXCEPTION 'raw runtime publication access';END IF;
 DELETE FROM eogp.role_permissions WHERE organization_id=a AND role_id=v_role AND permission_code='collaboration.manage';
 BEGIN
  PERFORM eogp.assert_booking_collaboration_proposal_permission(a,booking,actor);RAISE EXCEPTION 'booking-only actor replayed a proposal';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF (SELECT to_jsonb(record) FROM eogp.booking_records record WHERE organization_id=a AND id=booking) IS DISTINCT FROM before_booking THEN RAISE EXCEPTION 'proposal changed booking facts';END IF;
 IF has_function_privilege('eventor_auth','eogp.propose_booking_disruption_sharing(uuid,uuid,uuid,uuid,uuid,text,timestamptz,timestamptz)','EXECUTE') OR has_table_privilege('eventor_runtime','eogp.collaboration_grants','INSERT') THEN RAISE EXCEPTION 'proposal widened direct/foreign-role access';END IF;
END;
$test$;
ROLLBACK;
\echo 'Public notice sharing requires explicit acceptance and publication; private source and history remain protected.'
