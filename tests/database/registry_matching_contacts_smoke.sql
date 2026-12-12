\set ON_ERROR_STOP on
-- Synthetic complete command journey; API and browser evidence remain separate.
BEGIN;
SET LOCAL ROLE eventor_owner;
CREATE FUNCTION pg_temp.expect_matching_error(command text,expected text) RETURNS void LANGUAGE plpgsql AS $test$
BEGIN EXECUTE command;RAISE EXCEPTION 'expected SQLSTATE %',expected;
EXCEPTION WHEN OTHERS THEN IF SQLSTATE<>expected THEN RAISE;END IF;END;
$test$;
DO $test$
DECLARE
 org constant uuid:='11111111-1111-4111-8111-111111111111';
 actor uuid:=gen_random_uuid(); person_user uuid:=gen_random_uuid(); role uuid:=gen_random_uuid();
 source uuid; destination uuid; source_contact uuid; destination_contact uuid; unrelated uuid; unrelated_contact uuid;
 review jsonb; receipt jsonb; merge_id uuid; current_revision integer; destination_before_merge_revision integer; route_event uuid:=gen_random_uuid(); before_source jsonb; before_destination jsonb;
 cipher bytea:=convert_to('ECP1'||repeat('synthetic-matching-contact-',2),'UTF8');
 fingerprint text:=repeat('6',64); command text;
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.users(id,display_name,status) VALUES(person_user,'Synthetic matching contact reviewer','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(actor,org,person_user);
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role,org,'CI-MATCH-'||role::text,'Synthetic matching contact reviewer','organization');
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code)
  SELECT org,role,code FROM unnest(ARRAY['guest.registry.read','guest.registry.manage','guest.registry.merge','guest.registry.contacts.manage','guest.registry.contacts.verify','event.manage','guest.manage','invitation.manage']) code;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,role,'organization',actor);
 source:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Matching","lastName":"Source"}')->>'personId')::uuid;
 destination:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Matching","lastName":"Destination"}')->>'personId')::uuid;
 unrelated:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Independent","lastName":"Subject"}')->>'personId')::uuid;
 source_contact:=(eogp.write_guest_registry_contact(org,actor,source,NULL,NULL,'email',fingerprint,cipher,'permitted',false)->>'contactId')::uuid;
 destination_contact:=(eogp.write_guest_registry_contact(org,actor,destination,NULL,NULL,'email',fingerprint,cipher,'permitted',true)->>'contactId')::uuid;
 unrelated_contact:=(eogp.write_guest_registry_contact(org,actor,unrelated,NULL,NULL,'email',fingerprint,cipher,'permitted',true)->>'contactId')::uuid;
 PERFORM eogp.set_guest_registry_contact_verification(org,actor,destination,destination_contact,1,'in_person');
 SELECT revision INTO destination_before_merge_revision FROM eogp.person_contact_points WHERE id=destination_contact;
 SELECT to_jsonb(c)-'person_id'-'revision'-'updated_at' INTO before_source FROM eogp.person_contact_points c WHERE id=source_contact;
 SELECT to_jsonb(c)-'revision'-'updated_at' INTO before_destination FROM eogp.person_contact_points c WHERE id=destination_contact;
 review:=eogp.preview_guest_registry_merge(org,actor,source,destination);
 IF review->'blocker' IS DISTINCT FROM 'null'::jsonb OR review->>'matchingContactsPresent' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'equal-consent matching contacts were not explicitly reviewable';END IF;
 command:=format('SELECT eogp.commit_guest_registry_merge(%L,%L,%L,%L,%L,%L,%L,%L,%L)',org,actor,source,destination,
  (review->'source'->>'revision')::integer,(review->'destination'->>'revision')::integer,'duplicate_profile',(review->>'reviewId')::uuid,'move_to_destination');
 PERFORM pg_temp.expect_matching_error(command,'P2512');
 receipt:=eogp.commit_guest_registry_merge(org,actor,source,destination,(review->'source'->>'revision')::integer,
  (review->'destination'->>'revision')::integer,'duplicate_profile',(review->>'reviewId')::uuid,'retain_matching_contacts');
 merge_id:=(receipt->>'mergeId')::uuid;
 IF (SELECT count(*) FROM eogp.person_contact_points WHERE organization_id=org AND person_id=destination)<>2 THEN RAISE EXCEPTION 'merge did not preserve both original contacts';END IF;
 IF (SELECT to_jsonb(c)-'person_id'-'revision'-'updated_at' FROM eogp.person_contact_points c WHERE id=source_contact)<>before_source
  OR (SELECT to_jsonb(c)-'revision'-'updated_at' FROM eogp.person_contact_points c WHERE id=destination_contact)<>before_destination THEN RAISE EXCEPTION 'retention changed protected contact facts';END IF;
 command:=format('SELECT eogp.write_guest_registry_contact(%L,%L,%L,%L,%L,NULL,NULL,NULL,%L,true)',org,actor,destination,destination_contact,destination_before_merge_revision,'permitted');
 PERFORM pg_temp.expect_matching_error(command,'40001');
 IF (SELECT resolution->>'matchingContacts' FROM eogp.person_merge_records WHERE id=merge_id) IS DISTINCT FROM 'retained_unchanged' THEN RAISE EXCEPTION 'explicit retention was not recorded';END IF;
 PERFORM eogp.restore_guest_registry_merge(org,actor,merge_id);
 IF (SELECT person_id FROM eogp.person_contact_points WHERE id=source_contact)<>source OR (SELECT person_id FROM eogp.person_contact_points WHERE id=destination_contact)<>destination THEN RAISE EXCEPTION 'strict restoration moved the original destination record';END IF;
 review:=eogp.preview_guest_registry_merge(org,actor,source,destination);
 receipt:=eogp.commit_guest_registry_merge(org,actor,source,destination,(review->'source'->>'revision')::integer,
  (review->'destination'->>'revision')::integer,'duplicate_profile',(review->>'reviewId')::uuid,'retain_matching_contacts');
 merge_id:=(receipt->>'mergeId')::uuid;
 INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id)
  VALUES(route_event,org,'CI-MATCH-'||substring(route_event::text FROM 1 FOR 8),'Synthetic matching-route readiness',actor);
 PERFORM eogp.enable_event_guest_registry(org,route_event,actor);
 PERFORM eogp.link_registry_person_to_event(org,route_event,actor,destination,'eligible');
 IF eogp.list_guest_invitation_participations(org,route_event,actor)->0->>'emailReady' IS DISTINCT FROM 'true' THEN
  RAISE EXCEPTION 'verified primary route was not usable before withdrawal';END IF;
 SELECT revision INTO current_revision FROM eogp.person_contact_points WHERE id=source_contact;
 CREATE FUNCTION pg_temp.fail_matching_contact_audit() RETURNS trigger LANGUAGE plpgsql AS $body$
 BEGIN IF NEW.action='guest.registry.contact_preferences_updated' THEN RAISE EXCEPTION 'synthetic contact audit failure' USING ERRCODE='P2519';END IF;RETURN NEW;END;
 $body$;
 CREATE TRIGGER synthetic_matching_contact_audit_failure BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_matching_contact_audit();
 command:=format('SELECT eogp.write_guest_registry_contact(%L,%L,%L,%L,%L,NULL,NULL,NULL,%L,false)',org,actor,destination,source_contact,current_revision,'withdrawn');
 PERFORM pg_temp.expect_matching_error(command,'P2519');
 DROP TRIGGER synthetic_matching_contact_audit_failure ON eogp.audit_events;
 IF EXISTS(SELECT 1 FROM eogp.person_contact_points WHERE organization_id=org AND person_id=destination AND contact_consent<>'permitted') THEN
  RAISE EXCEPTION 'failed audit left a partial group withdrawal';END IF;
 PERFORM eogp.write_guest_registry_contact(org,actor,destination,source_contact,current_revision,NULL,NULL,NULL,'withdrawn',false);
 IF EXISTS(SELECT 1 FROM eogp.person_contact_points WHERE organization_id=org AND person_id=destination AND (contact_consent<>'withdrawn' OR is_primary)) THEN RAISE EXCEPTION 'matching route bypassed withdrawal';END IF;
 IF eogp.list_guest_invitation_participations(org,route_event,actor)->0->>'emailReady' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'invitation route remained usable after matching withdrawal';END IF;
 IF (SELECT contact_consent FROM eogp.person_contact_points WHERE id=unrelated_contact) IS DISTINCT FROM 'permitted' THEN RAISE EXCEPTION 'withdrawal crossed subject scope';END IF;
 SELECT revision INTO current_revision FROM eogp.person_contact_points WHERE id=source_contact;
 command:=format('SELECT eogp.write_guest_registry_contact(%L,%L,%L,%L,%L,NULL,NULL,NULL,%L,false)',org,actor,destination,source_contact,current_revision,'permitted');
 PERFORM pg_temp.expect_matching_error(command,'P2511');
 command:=format('SELECT eogp.restore_guest_registry_merge(%L,%L,%L)',org,actor,merge_id);PERFORM pg_temp.expect_matching_error(command,'P1821');
 review:=eogp.preview_guest_registry_merge_restoration(org,actor,merge_id);
 PERFORM eogp.restore_guest_registry_merge_reviewed(org,actor,merge_id,(review->>'reviewId')::uuid,ARRAY[source_contact],ARRAY[]::uuid[],false,'return_selected_current_records');
 IF (SELECT person_id FROM eogp.person_contact_points WHERE id=source_contact)<>source
  OR EXISTS(SELECT 1 FROM eogp.person_contact_points WHERE id IN(source_contact,destination_contact) AND contact_consent<>'withdrawn') THEN RAISE EXCEPTION 'reviewed restoration reversed withdrawal or lost attribution';END IF;
 IF (eogp.read_guest_registry_contacts(org,actor,source)->'contacts'->0->>'matchingCount')::integer IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'current matching count was stale after restoration';END IF;
 IF has_function_privilege('eventor_runtime','eogp.commit_guest_registry_merge_without_matching_contact_review(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'private implementation bypass is executable';END IF;
END;
$test$;
ROLLBACK;
