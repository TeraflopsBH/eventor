\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE
 org uuid:=gen_random_uuid(); user_a uuid:=gen_random_uuid(); user_b uuid:=gen_random_uuid();
 actor_a uuid:=gen_random_uuid(); actor_b uuid:=gen_random_uuid(); role_id uuid:=gen_random_uuid();
 session_a uuid:=gen_random_uuid(); session_other_device uuid:=gen_random_uuid(); session_b uuid:=gen_random_uuid();
 draft uuid:=gen_random_uuid(); expired_draft uuid:=gen_random_uuid(); gap_draft uuid:=gen_random_uuid(); receipt jsonb; saved jsonb; loaded jsonb; reviewed jsonb;
 applied jsonb; recovered jsonb; input_value jsonb; initial_expiry text; event_uuid uuid;
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);
 PERFORM set_config('app.actor_membership_id',actor_a::text,true);
 INSERT INTO eogp.organizations(id,slug,name,operating_profile) VALUES(org,'ci-event-setup-'||org,'Synthetic event setup','event_organizer');
 INSERT INTO eogp.users(id,email,display_name,email_verified_at) VALUES
  (user_a,'ci-setup-a-'||org||'@example.invalid','Synthetic setup creator',clock_timestamp()),
  (user_b,'ci-setup-b-'||org||'@example.invalid','Synthetic independent manager',clock_timestamp());
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(actor_a,org,user_a),(actor_b,org,user_b);
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CI-SETUP','Synthetic event managers','organization');
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(org,role_id,'event.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id)
 VALUES(org,actor_a,role_id,'organization',actor_a),(org,actor_b,role_id,'organization',actor_a);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 SELECT session_id,user_id,org,membership_id,encode(sha256(convert_to(session_id::text,'UTF8')),'hex'),repeat('1',64),clock_timestamp()+interval '1 hour'
 FROM(VALUES(session_a,user_a,actor_a),(session_other_device,user_a,actor_a),(session_b,user_b,actor_b)) fixture(session_id,user_id,membership_id);
 SET LOCAL ROLE eventor_runtime;
 input_value:='{"title":"Synthetic saved setup","eventCode":"","timezoneName":"Europe/Sarajevo","startsAtLocal":"","endsAtLocal":"","startsAt":null,"endsAt":null,"guestRegistryEnabled":false}';
 saved:=eogp.save_event_setup(org,actor_a,session_a,draft,0,input_value,'quick','basics');
 initial_expiry:=saved->>'expiresAt';
 ASSERT (saved->>'revision')::integer=1;
 ASSERT (saved->>'expiresAt')::timestamptz-(saved->>'savedAt')::timestamptz=interval '720 hours';
 ASSERT eogp.save_event_setup(org,actor_a,session_other_device,draft,0,input_value,'quick','basics')=saved,'initial save retry changed its receipt';
 loaded:=eogp.read_event_setup(org,actor_a,session_other_device,draft);
 ASSERT loaded->'input'->>'title'='Synthetic saved setup';
 ASSERT loaded->>'schemaVersion'='1';
 ASSERT loaded->>'expiresAt'=initial_expiry,'read extended save expiry';
 ASSERT loaded->'input'->>'eventCode' ~ '^EVT-[A-F0-9]+$';
 PERFORM eogp.set_event_setup_preference(org,actor_a,session_other_device,0,'guided');
 ASSERT eogp.read_event_setup(org,actor_a,session_a,draft)->>'expiresAt'=initial_expiry,'mode preference extended draft expiry';
 BEGIN PERFORM eogp.review_event_setup(org,actor_a,session_a,draft,1);RAISE EXCEPTION 'incomplete setup was reviewed';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 PERFORM set_config('app.actor_membership_id',actor_b::text,true);
 ASSERT jsonb_array_length(eogp.read_event_setup(org,actor_b,session_b)->'drafts')=0,'another manager saw private drafts';
 BEGIN PERFORM eogp.read_event_setup(org,actor_b,session_b,draft);RAISE EXCEPTION 'another manager resumed private setup';
 EXCEPTION WHEN no_data_found THEN NULL;END;
 BEGIN PERFORM eogp.save_event_setup(org,actor_b,session_b,draft,0,input_value,'quick','basics');RAISE EXCEPTION 'another manager replaced private setup';
 EXCEPTION WHEN no_data_found THEN NULL;END;
 BEGIN EXECUTE 'SELECT count(*) FROM eogp.event_setup_drafts';RAISE EXCEPTION 'runtime obtained direct draft reads';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.actor_membership_id',actor_a::text,true);
 BEGIN PERFORM eogp.save_event_setup(org,actor_a,session_a,draft,1,input_value||'{"startsAt":"tomorrow"}'::jsonb,'quick','schedule');RAISE EXCEPTION 'relative time was persisted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 PERFORM eogp.save_event_setup(org,actor_a,session_a,gap_draft,0,input_value||'{"title":"Synthetic nonexistent local time","startsAtLocal":"2031-03-30T02:30","endsAtLocal":"2031-03-30T03:45","startsAt":"2031-03-30T01:30:00.000Z","endsAt":"2031-03-30T01:45:00.000Z"}'::jsonb,'quick','review');
 BEGIN PERFORM eogp.review_event_setup(org,actor_a,session_a,gap_draft,1);RAISE EXCEPTION 'mismatched skipped wall time was reviewed';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 PERFORM eogp.discard_event_setup(org,actor_a,session_a,gap_draft,1);
 input_value:=input_value||'{"startsAtLocal":"2031-10-26T02:30","endsAtLocal":"2031-10-26T02:45","startsAt":"2031-10-26T00:30:00.000Z","endsAt":"2031-10-26T01:45:00.000Z","guestRegistryEnabled":true}'::jsonb;
 saved:=eogp.save_event_setup(org,actor_a,session_other_device,draft,1,input_value,'guided','review');
 ASSERT (saved->>'revision')::integer=2;
 BEGIN PERFORM eogp.save_event_setup(org,actor_a,session_a,draft,1,input_value||'{"title":"Stale device"}'::jsonb,'quick','basics');RAISE EXCEPTION 'stale device overwrote answers';
 EXCEPTION WHEN SQLSTATE 'P2642' THEN NULL;END;
 reviewed:=eogp.review_event_setup(org,actor_a,session_other_device,draft,2);
 ASSERT eogp.read_event_setup(org,actor_a,session_a,draft)->>'expiresAt'=saved->>'expiresAt','review extended expiry';
 BEGIN PERFORM eogp.apply_event_setup(org,actor_a,session_a,draft,2,(reviewed->>'reviewId')::uuid,reviewed->>'reviewFingerprint',true);RAISE EXCEPTION 'another session applied old review';
 EXCEPTION WHEN SQLSTATE 'P2642' THEN NULL;END;
 applied:=eogp.apply_event_setup(org,actor_a,session_other_device,draft,2,(reviewed->>'reviewId')::uuid,reviewed->>'reviewFingerprint',true);
 ASSERT (applied->>'createdNow')::boolean;
 receipt:=applied->'receipt';event_uuid:=(receipt->>'eventId')::uuid;
 ASSERT receipt->>'guestRegistryEnabled'='true';
 ASSERT receipt->>'status'='draft';
 -- Later ordinary edits must survive retained original apply recovery.
 PERFORM eogp.update_organizer_event_details(org,event_uuid,actor_a,1,'Synthetic later title',NULL);
 recovered:=eogp.apply_event_setup(org,actor_a,session_a,draft,2,(reviewed->>'reviewId')::uuid,reviewed->>'reviewFingerprint',true,true);
 ASSERT recovered->'receipt'=receipt AND recovered->>'createdNow'='false';
 BEGIN PERFORM eogp.discard_event_setup(org,actor_a,session_a,draft,2);RAISE EXCEPTION 'applied setup was discarded';
 EXCEPTION WHEN SQLSTATE 'P2642' THEN NULL;END;
 SET LOCAL ROLE eventor_owner;
 ASSERT(SELECT title='Synthetic later title' FROM eogp.events WHERE organization_id=org AND id=event_uuid);
 ASSERT(SELECT count(*)=1 FROM eogp.events WHERE organization_id=org);
 ASSERT(SELECT enabled FROM eogp.event_capability_overrides WHERE organization_id=org AND event_id=event_uuid AND capability_code='guest_registry');
 ASSERT NOT EXISTS(SELECT 1 FROM eogp.event_participations WHERE organization_id=org),'guest enable created participation';
 ASSERT NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=org AND rp.permission_code='guest.manage'),'guest enable granted guest access';
 SET LOCAL ROLE eventor_runtime;
 PERFORM eogp.save_event_setup(org,actor_a,session_a,expired_draft,0,input_value,'advanced','review');
 SET LOCAL ROLE eventor_owner;
 UPDATE eogp.event_setup_drafts SET saved_at=clock_timestamp()-interval '721 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE organization_id=org AND id=expired_draft;
 SET LOCAL ROLE eventor_runtime;
 BEGIN PERFORM eogp.read_event_setup(org,actor_a,session_a,expired_draft);RAISE EXCEPTION 'expired setup resumed';
 EXCEPTION WHEN SQLSTATE 'P2641' THEN NULL;END;
 ASSERT jsonb_array_length(jsonb_path_query_array(eogp.read_event_setup(org,actor_a,session_a)->'drafts','$[*] ? (@.state == "editing")'))=0,'expired setup remained editable in personal list';
 BEGIN PERFORM eogp.save_event_setup(org,actor_a,session_a,expired_draft,1,input_value,'advanced','review');RAISE EXCEPTION 'expired setup was refreshed';
 EXCEPTION WHEN SQLSTATE 'P2641' THEN NULL;END;
 PERFORM eogp.discard_event_setup(org,actor_a,session_a,expired_draft,1);
 RAISE NOTICE 'PASS private cross-device setup, read/save/mode expiry distinction, stale CAS, exact review, atomic guest enable, ordinary event use and durable recovery';
END;
$test$;
ROLLBACK;
