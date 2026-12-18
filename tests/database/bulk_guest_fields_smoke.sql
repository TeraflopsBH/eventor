\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
<<probe>>
DECLARE
 org uuid:=gen_random_uuid();actor uuid:=gen_random_uuid();account uuid:=gen_random_uuid();sid uuid:=gen_random_uuid();role_id uuid:=gen_random_uuid();event_id uuid:=gen_random_uuid();
 reader uuid:=gen_random_uuid();reader_user uuid:=gen_random_uuid();person uuid;guest uuid;guests uuid[]:='{}';field_id uuid;extra uuid;selected jsonb;kind text;
 cipher bytea:=convert_to('ECP1'||repeat('synthetic-protected-field-',3),'UTF8');before jsonb;after jsonb;audits bigint;n integer;
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.organizations(id,slug,name) VALUES(org,'ci-bulk-fields-'||org,'Synthetic bulk field tenant');
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(account,'ci-bulk-fields-'||account||'@example.invalid','Synthetic bulk writer','active'),(reader_user,'ci-bulk-reader-'||reader_user||'@example.invalid','Synthetic bulk reader','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,org,account,'active'),(reader,org,reader_user,'active');
 INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES(event_id,org,'CI-FIELDS','Synthetic bulk event',actor);
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CI-FIELD','Synthetic event-only guest management','event');
 INSERT INTO eogp.role_permissions VALUES(org,role_id,'guest.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES(org,actor,role_id,'event',event_id,actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 VALUES(sid,account,org,actor,encode(sha256(convert_to(sid::text,'UTF8')),'hex'),encode(sha256(convert_to(account::text,'UTF8')),'hex'),clock_timestamp()+interval '1 hour');
 FOR n IN 1..3 LOOP
  person:=gen_random_uuid();guest:=gen_random_uuid();guests:=array_append(guests,guest);
  INSERT INTO eogp.persons(id,organization_id,first_name,last_name,display_name,created_by_membership_id) VALUES(person,org,'Synthetic','Bulk '||n,'Synthetic bulk '||n,actor);
  INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,added_by_membership_id) VALUES(guest,org,event_id,person,actor);
 END LOOP;
 field_id:=(eogp.write_event_guest_field_definition(org,event_id,actor,NULL,'CI_TEXT','Synthetic text','text')->>'fieldId')::uuid;
 selected:=jsonb_build_array(jsonb_build_object('participationId',guests[2],'expectedRevision',1),jsonb_build_object('participationId',guests[1],'expectedRevision',1));
 IF eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,selected,false)<>'text' THEN RAISE EXCEPTION 'bulk type context missing';END IF;
 FOR n IN 1..2 LOOP PERFORM eogp.write_event_guest_field_value(org,event_id,actor,guests[n],field_id,1,'text',cipher);END LOOP;
 IF (SELECT count(*) FROM eogp.event_participations p WHERE p.organization_id=org AND p.event_id=probe.event_id AND p.revision=2)<>2
  OR (SELECT revision FROM eogp.event_participations WHERE id=guests[3])<>1 THEN RAISE EXCEPTION 'bulk selection affected unselected rows';END IF;
 FOR kind IN SELECT unnest(ARRAY['integer','boolean']) LOOP
  extra:=(eogp.write_event_guest_field_definition(org,event_id,actor,NULL,'CI_'||upper(kind),'Synthetic '||kind,kind)->>'fieldId')::uuid;
  IF eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,extra,jsonb_build_array(jsonb_build_object('participationId',guests[3],'expectedRevision',1)),false)<>kind THEN RAISE EXCEPTION 'scalar type changed';END IF;
 END LOOP;
 -- Selection limits are enforced in the owning preparation boundary too.
 BEGIN
  PERFORM eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,'[]'::jsonb,false);
  RAISE EXCEPTION 'empty bulk selection accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN
  PERFORM eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,(SELECT jsonb_agg(jsonb_build_object('participationId',gen_random_uuid(),'expectedRevision',1)) FROM generate_series(1,51)),false);
  RAISE EXCEPTION 'oversize bulk selection accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN
  PERFORM eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,jsonb_build_array(jsonb_build_object('participationId',gen_random_uuid(),'expectedRevision',1)),false);
  RAISE EXCEPTION 'foreign bulk participation accepted';
 EXCEPTION WHEN no_data_found THEN NULL;END;
 BEGIN
  UPDATE eogp.event_participations SET status='cancelled' WHERE id=guests[3];
  PERFORM eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,jsonb_build_array(jsonb_build_object('participationId',guests[3],'expectedRevision',1)),false);
  RAISE EXCEPTION 'cancelled bulk participation accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 SELECT jsonb_agg(to_jsonb(v) ORDER BY v.participation_id) INTO before FROM eogp.guest_custom_field_values v WHERE v.organization_id=org;
 SELECT count(*) INTO audits FROM eogp.audit_events WHERE organization_id=org;
 BEGIN
  PERFORM eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,selected,false);
  RAISE EXCEPTION 'stale bulk selection accepted';
 EXCEPTION WHEN serialization_failure THEN NULL;END;
 BEGIN
  PERFORM eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,jsonb_build_array(jsonb_build_object('participationId',guests[1],'expectedRevision',2),jsonb_build_object('participationId',guests[1],'expectedRevision',2)),false);
  RAISE EXCEPTION 'duplicate bulk selection accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 selected:=jsonb_build_array(jsonb_build_object('participationId',guests[1],'expectedRevision',2),jsonb_build_object('participationId',guests[2],'expectedRevision',2));
 BEGIN
  PERFORM eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,selected,false);
  PERFORM eogp.write_event_guest_field_value(org,event_id,actor,guests[1],field_id,2,'text',convert_to('ECP1'||repeat('synthetic-replacement-',3),'UTF8'));
  UPDATE eogp.user_sessions SET expires_at=clock_timestamp() WHERE id=sid;
  PERFORM eogp.assert_bulk_guest_field_authority(org,event_id,actor,sid);
  RAISE EXCEPTION 'expired session committed a partial bulk edit';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 SELECT jsonb_agg(to_jsonb(v) ORDER BY v.participation_id) INTO after FROM eogp.guest_custom_field_values v WHERE v.organization_id=org;
 IF after IS DISTINCT FROM before OR (SELECT count(*) FROM eogp.audit_events WHERE organization_id=org)<>audits OR(SELECT revision FROM eogp.event_participations WHERE id=guests[1])<>2 THEN RAISE EXCEPTION 'bulk failure retained a field/revision/audit effect';END IF;
 BEGIN
  PERFORM set_config('app.actor_membership_id',reader::text,true);
  PERFORM eogp.assert_bulk_guest_field_authority(org,event_id,reader,sid);
  RAISE EXCEPTION 'another member reused the writer session';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.actor_membership_id',actor::text,true);
 BEGIN
  PERFORM eogp.assert_bulk_guest_field_authority(gen_random_uuid(),event_id,actor,sid);
  RAISE EXCEPTION 'bulk authority crossed tenant context';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM eogp.write_event_guest_field_definition(org,event_id,actor,field_id,NULL,NULL,NULL);
 BEGIN
  PERFORM eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,selected,false);
  RAISE EXCEPTION 'retired field accepted new values';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 PERFORM eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,selected,true);
 FOR n IN 1..2 LOOP PERFORM eogp.write_event_guest_field_value(org,event_id,actor,guests[n],field_id,2,'text',NULL);END LOOP;
 IF EXISTS(SELECT 1 FROM eogp.guest_custom_field_values WHERE organization_id=org AND field_definition_id=field_id) THEN RAISE EXCEPTION 'retired clear failed';END IF;
 IF EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=org AND action='guest.field.changed' AND safe_metadata::text LIKE '%synthetic-protected%') THEN RAISE EXCEPTION 'raw field content entered audit';END IF;
 UPDATE eogp.events SET status='archived' WHERE id=event_id;
 -- A completed receipt may still be read; a new write must respect lifecycle.
 PERFORM eogp.assert_bulk_guest_field_authority(org,event_id,actor,sid);
 BEGIN
  PERFORM eogp.prepare_bulk_guest_field_write(org,event_id,actor,sid,field_id,jsonb_build_array(jsonb_build_object('participationId',guests[1],'expectedRevision',3)),true);
  RAISE EXCEPTION 'closed event accepted a new bulk write';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 IF has_function_privilege('eventor_auth','eogp.prepare_bulk_guest_field_write(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)','EXECUTE')
  OR has_function_privilege('eventor_worker','eogp.assert_bulk_guest_field_authority(uuid,uuid,uuid,uuid)','EXECUTE')
  OR has_table_privilege('eventor_runtime','eogp.guest_custom_field_values','UPDATE') THEN RAISE EXCEPTION 'bulk field privileges broadened';END IF;
END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
\echo 'PASS bulk guest field session/scope/selection/type/retirement/closed-state, per-guest revisions/audit and rollback smoke'
