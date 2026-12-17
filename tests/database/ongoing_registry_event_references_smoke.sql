-- Synthetic ongoing-reference review/merge/recovery and canonical linking, rolled back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
<<probe>>
DECLARE
 org uuid:='10000000-0000-0000-0000-00000000000a';
 actor uuid:=gen_random_uuid(); account uuid:=gen_random_uuid(); role_id uuid:=gen_random_uuid();
 event_id uuid:=gen_random_uuid(); other_event uuid:=gen_random_uuid(); destination_event uuid:=gen_random_uuid(); event_role uuid:=gen_random_uuid(); current_revision integer;
 source_id uuid; destination_id uuid; unrelated_id uuid; legacy_review uuid; destination_only_source uuid; destination_only_merge uuid; participation uuid; original_record jsonb; audits bigint; session_id uuid:=gen_random_uuid(); new_review jsonb; result jsonb; merge_id uuid; input_rows jsonb; batch_id uuid; stale_batch uuid; import_preview jsonb; category_batch uuid; category_id uuid; commit_rows jsonb; update_choices jsonb; import_result jsonb; contact_id uuid:=gen_random_uuid(); recipient_context jsonb; next_context jsonb; second_review jsonb; second_merge uuid; source_revision integer; planned_at timestamptz:=clock_timestamp();
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);
 PERFORM set_config('app.actor_membership_id',actor::text,true);
 IF has_function_privilege('eventor_runtime','eogp.guest_registry_current_identity_id(uuid,uuid)','EXECUTE')
 OR has_function_privilege('eventor_auth','eogp.guest_registry_current_identity_id(uuid,uuid)','EXECUTE')
 OR has_function_privilege('eventor_worker','eogp.event_guest_participation_for_identity(uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('eventor_runtime','eogp.event_guest_participation_for_identity(uuid,uuid,uuid)','EXECUTE')
 OR has_table_privilege('eventor_runtime','eogp.event_participations','INSERT,UPDATE,DELETE') THEN
  RAISE EXCEPTION 'identity helper or participation DML exposed';
 END IF;
 BEGIN
  INSERT INTO eogp.audit_events(organization_id,actor_kind,actor_guest_invitation_link_id,action,aggregate_type)
  VALUES(org,'external_capability',gen_random_uuid(),'ci.invalid_guest_actor','invitation');
  SET CONSTRAINTS eogp.audit_events_guest_invitation_link_fk IMMEDIATE;
  RAISE EXCEPTION 'missing guest actor reference accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;END;
 BEGIN
  INSERT INTO eogp.audit_events(organization_id,actor_kind,actor_external_capability_id,actor_guest_invitation_link_id,action,aggregate_type)
  VALUES(org,'external_capability',gen_random_uuid(),gen_random_uuid(),'ci.ambiguous_guest_actor','invitation');
  RAISE EXCEPTION 'ambiguous external actor identity accepted';
 EXCEPTION WHEN check_violation THEN NULL;END;
 BEGIN
  INSERT INTO eogp.audit_events(organization_id,actor_kind,actor_guest_invitation_link_id,action,aggregate_type)
  VALUES(org,'system',gen_random_uuid(),'ci.misattributed_guest_actor','invitation');
  RAISE EXCEPTION 'guest actor laundered into a system actor';
 EXCEPTION WHEN check_violation THEN NULL;END;
 INSERT INTO eogp.users(id,email,display_name,status)
 VALUES(account,'ci-ongoing-alias-'||account::text||'@example.invalid','Synthetic alias operator','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,org,account,'active');
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 VALUES(session_id,account,org,actor,encode(sha256(convert_to(session_id::text,'UTF8')),'hex'),repeat('a',64),clock_timestamp()+interval '1 hour');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind)
 VALUES(role_id,org,'CI-ONGOING-ALIAS-'||left(role_id::text,8),'Synthetic alias operator','organization');
 INSERT INTO eogp.role_permissions SELECT org,role_id,code
 FROM unnest(ARRAY['guest.manage','guest.registry.manage','guest.registry.merge']) code;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id)
 VALUES(org,actor,role_id,'organization',actor);
 INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id)
 VALUES(event_id,org,'CI-ALIAS-'||left(event_id::text,8),'Synthetic original roster',actor),
 (other_event,org,'CI-ALIAS-'||left(other_event::text,8),'Synthetic separate roster',actor),
 (destination_event,org,'CI-ALIAS-'||left(destination_event::text,8),'Synthetic destination roster',actor);
 INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,changed_by_membership_id)
 VALUES(org,event_id,'guest_registry',true,actor),(org,other_event,'guest_registry',true,actor),(org,destination_event,'guest_registry',true,actor);
 source_id:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"Original"}')->>'personId')::uuid;
 destination_id:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"Canonical"}')->>'personId')::uuid;
 unrelated_id:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"Independent"}')->>'personId')::uuid;
 legacy_review:=(eogp.preview_guest_registry_merge(org,actor,unrelated_id,destination_id)->>'reviewId')::uuid;
 participation:=(eogp.link_registry_person_to_event(org,event_id,actor,source_id,'eligible')->>'participationId')::uuid;
 SELECT to_jsonb(p) INTO original_record FROM eogp.event_participations p WHERE p.id=participation;
 input_rows:=jsonb_build_array(jsonb_build_object('rowNumber',2,'firstName','Synthetic','lastName','Original',
  'sourceCiphertext',encode(convert_to('synthetic ongoing source','UTF8'),'base64'),
  'namesCiphertext',encode(convert_to('synthetic ongoing names','UTF8'),'base64'),'errors','[]'::jsonb));
 stale_batch:=(eogp.prepare_guest_import_preview(org,event_id,actor,repeat('a',64),input_rows)->>'batchId')::uuid;
 -- The old public command remains strict until a separate reviewed mode exists.
 IF eogp.preview_guest_registry_merge(org,actor,source_id,destination_id)->>'blocker' IS DISTINCT FROM 'source_has_linked_records' THEN
  RAISE EXCEPTION 'legacy ongoing-event merge guard changed';
 END IF;
 PERFORM eogp.link_registry_person_to_event(org,destination_event,actor,destination_id,'ineligible');
 DELETE FROM eogp.role_permissions rp WHERE rp.organization_id=org AND rp.role_id=probe.role_id AND rp.permission_code='guest.manage';
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(event_role,org,'CI-ALIAS-EVENT-'||left(event_role::text,8),'Synthetic exact-event manager','event');
 INSERT INTO eogp.role_permissions VALUES(org,event_role,'guest.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id)
 VALUES(org,actor,event_role,'event',event_id,actor),(org,actor,event_role,'event',other_event,actor);
 IF eogp.preview_guest_registry_merge(org,actor,unrelated_id,destination_id)->>'blocker' IS DISTINCT FROM 'ongoing_event_review_required' THEN
  RAISE EXCEPTION 'legacy destination-only ongoing review bypassed the explicit mode';END IF;
 BEGIN
  PERFORM eogp.commit_guest_registry_merge(org,actor,unrelated_id,destination_id,1,1,'duplicate_profile',legacy_review,NULL,NULL,NULL,NULL);
  RAISE EXCEPTION 'old review merged into an ongoing destination without its management permission';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 BEGIN
  PERFORM eogp.preview_ongoing_registry_merge(org,actor,session_id,source_id,destination_id);
  RAISE EXCEPTION 'destination ongoing event management was not required';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id)
 VALUES(org,actor,event_role,'event',destination_event,actor);
 -- Even a fully authorized actor must choose the explicit ongoing mode.
 IF eogp.preview_guest_registry_merge(org,actor,unrelated_id,destination_id)->>'blocker' IS DISTINCT FROM 'ongoing_event_review_required' THEN
  RAISE EXCEPTION 'legacy mode implicitly acknowledged an ongoing destination';END IF;
 destination_only_source:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"Destination-only reviewed source"}')->>'personId')::uuid;
 new_review:=eogp.preview_ongoing_registry_merge(org,actor,session_id,destination_only_source,destination_id);
 IF new_review->>'blocker' IS NOT NULL OR new_review->>'ongoingEventCount'<>'1' THEN RAISE EXCEPTION 'destination-only explicit review unavailable';END IF;
 destination_only_merge:=(eogp.commit_ongoing_registry_merge(org,actor,session_id,destination_only_source,destination_id,1,1,'duplicate_profile',
  (new_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_ongoing_event_records')->>'mergeId')::uuid;
 PERFORM eogp.restore_guest_registry_merge(org,actor,destination_only_merge);
 IF (SELECT status FROM eogp.persons WHERE organization_id=org AND id=destination_only_source)<>'active' THEN RAISE EXCEPTION 'destination-only source could not be restored';END IF;
 new_review:=eogp.preview_ongoing_registry_merge(org,actor,session_id,source_id,destination_id);
 IF new_review->>'blocker' IS NOT NULL OR new_review->>'ongoingEventCount'<>'2' THEN
  RAISE EXCEPTION 'new ongoing reference review did not include the source event';END IF;
 BEGIN
  PERFORM eogp.recover_ongoing_registry_merge(org,actor,session_id,source_id,destination_id,1,1,'duplicate_profile',
   (new_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_ongoing_event_records');
  RAISE EXCEPTION 'retained-only recovery applied a new merge';
 EXCEPTION WHEN SQLSTATE 'P2591' THEN NULL;END;
 BEGIN
  PERFORM eogp.update_guest_participation_status(org,event_id,actor,participation,1,'waitlisted');
  PERFORM eogp.commit_ongoing_registry_merge(org,actor,session_id,source_id,destination_id,1,1,'duplicate_profile',
   (new_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_ongoing_event_records');
  RAISE EXCEPTION 'changed participation evidence accepted an old ongoing merge review';
 EXCEPTION WHEN SQLSTATE 'P2591' THEN NULL;END;
 BEGIN
  PERFORM eogp.commit_ongoing_registry_merge(org,actor,session_id,source_id,destination_id,1,1,'duplicate_profile',
   (new_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,NULL);
  RAISE EXCEPTION 'ongoing merge implicitly acknowledged';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 result:=eogp.commit_ongoing_registry_merge(org,actor,session_id,source_id,destination_id,1,1,'duplicate_profile',
  (new_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_ongoing_event_records');
 merge_id:=(result->>'mergeId')::uuid;
 IF NOT (result->>'ongoingReferencesPreserved')::boolean THEN RAISE EXCEPTION 'preservation receipt missing';END IF;
 BEGIN
  -- With the destination's direct event closed, only its merged alias remains ongoing.
  UPDATE eogp.events SET status='completed' WHERE organization_id=org AND id=destination_event;
  IF eogp.preview_guest_registry_merge(org,actor,unrelated_id,destination_id)->>'blocker' IS DISTINCT FROM 'ongoing_event_review_required' THEN
   RAISE EXCEPTION 'legacy mode bypassed the destination alias ongoing guard';END IF;
  RAISE EXCEPTION 'roll back synthetic alias-only control' USING ERRCODE='P2598';
 EXCEPTION WHEN SQLSTATE 'P2598' THEN NULL;END;

 INSERT INTO eogp.person_contact_points(id,organization_id,person_id,contact_kind,normalized_value_hash,encrypted_value,
  is_primary,contact_consent,is_verified,verification_method,verified_at,verified_by_membership_id)
 VALUES(contact_id,org,destination_id,'email',repeat('d',64),convert_to('ECP1'||repeat('synthetic-recipient-',3),'UTF8'),
  true,'permitted',true,'in_person',clock_timestamp(),actor);
 recipient_context:=eogp.prepare_guest_recipient_identity_context(org,source_id,destination_id,contact_id,1,true);
 IF NOT eogp.guest_recipient_identity_context_valid(org,source_id,recipient_context,repeat('d',64),clock_timestamp(),true)
  OR eogp.guest_recipient_identity_context_valid(org,source_id,NULL,repeat('d',64),planned_at,true)
  OR eogp.guest_recipient_identity_context_valid(org,source_id,jsonb_set(recipient_context,'{contactRevision}','2'),repeat('d',64),clock_timestamp(),true) THEN
  RAISE EXCEPTION 'fresh exact recipient or obsolete legacy/version fence failed';END IF;
 BEGIN
  PERFORM eogp.prepare_guest_recipient_identity_context(org,source_id,destination_id,contact_id,2,true);
  RAISE EXCEPTION 'changed selected contact version silently rebound';
 EXCEPTION WHEN serialization_failure THEN NULL;END;

 IF eogp.commit_ongoing_registry_merge(org,actor,session_id,source_id,destination_id,1,1,'duplicate_profile',
  (new_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_ongoing_event_records') IS DISTINCT FROM result THEN
  RAISE EXCEPTION 'exact ongoing merge retry did not recover retained receipt';END IF;
 IF eogp.guest_registry_current_identity_id(org,source_id) IS DISTINCT FROM destination_id
 OR eogp.guest_registry_current_identity_id(org,destination_id) IS DISTINCT FROM destination_id
 OR eogp.event_guest_participation_for_identity(org,event_id,destination_id) IS DISTINCT FROM participation
 OR eogp.event_guest_participation_for_identity(org,event_id,source_id) IS DISTINCT FROM participation
 OR eogp.event_guest_participation_for_identity(org,event_id,unrelated_id) IS NOT NULL
 OR eogp.event_guest_participation_for_identity(org,other_event,destination_id) IS NOT NULL THEN
  RAISE EXCEPTION 'alias resolution lost original participation or crossed scope';
 END IF;
 SELECT revision INTO current_revision FROM eogp.persons WHERE organization_id=org AND id=destination_id;
 BEGIN
  PERFORM eogp.write_guest_registry_person(org,actor,destination_id,current_revision,'archive',NULL);
  RAISE EXCEPTION 'canonical profile with outstanding alias participation archived';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 SELECT count(*) INTO audits FROM eogp.audit_events WHERE organization_id=org;
 BEGIN
  PERFORM eogp.link_registry_person_to_event(org,event_id,actor,destination_id,'eligible');
  RAISE EXCEPTION 'canonical duplicate linked';
 EXCEPTION WHEN unique_violation THEN NULL;END;
 BEGIN
  PERFORM eogp.link_registry_person_to_event(org,other_event,actor,source_id,'eligible');
  RAISE EXCEPTION 'merged selected source silently redirected';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 IF (SELECT count(*) FROM eogp.audit_events WHERE organization_id=org)<>audits
 OR (SELECT to_jsonb(p) FROM eogp.event_participations p WHERE p.id=participation) IS DISTINCT FROM original_record THEN
  RAISE EXCEPTION 'rejected link changed original snapshot/participation/audit';
 END IF;
 PERFORM eogp.link_registry_person_to_event(org,other_event,actor,destination_id,'waitlisted');
 -- Old selected source IDs require fresh preview; a new preview suggests the
 -- current destination explicitly, recognizes the original alias roster record.
 BEGIN
  PERFORM eogp.commit_reviewed_guest_import(org,event_id,actor,stale_batch,'[]',
   jsonb_build_array(jsonb_build_object('rowNumber',2,'personId',source_id,'expectedRevision',1)),'{}','[]','[]');
  RAISE EXCEPTION 'stale selected merged source was redirected';
 EXCEPTION WHEN serialization_failure THEN NULL;END;
 batch_id:=(eogp.prepare_guest_import_preview(org,event_id,actor,repeat('b',64),input_rows)->>'batchId')::uuid;
 import_preview:=eogp.read_guest_import_preview(org,event_id,actor,batch_id);
 IF import_preview->'rows'->0->'matches'<>'[]'::jsonb
  OR import_preview->'rows'->0->'updateMatches'->0->>'personId' IS DISTINCT FROM destination_id::text
  OR import_preview->'rows'->0->'updateMatches'->0->>'onEvent' IS DISTINCT FROM 'true' THEN
  RAISE EXCEPTION 'fresh alias-name import did not explicitly identify the existing canonical roster';END IF;
 category_id:=(eogp.write_event_guest_category(org,event_id,actor,NULL,'CI_ALIAS_VIP','Synthetic alias VIP')->>'categoryId')::uuid;
 category_batch:=(eogp.prepare_category_guest_import_preview(org,event_id,actor,repeat('c',64),
  jsonb_set(input_rows,'{0,categoryCode}','"CI_ALIAS_VIP"'),'{"firstName":1,"lastName":2,"categoryCode":3}',NULL,NULL,NULL,NULL,session_id)->>'batchId')::uuid;
 commit_rows:=jsonb_build_array(jsonb_build_object('rowNumber',2,'namesCiphertext',input_rows->0->>'namesCiphertext',
  'names',jsonb_build_object('firstName','Synthetic','lastName','Original','displayName',NULL,'preferredName',NULL)));
 update_choices:=jsonb_build_array(jsonb_build_object('rowNumber',2,'personId',destination_id,'expectedRevision',1));
 PERFORM eogp.assert_guest_import_category_session(org,event_id,actor,category_batch,session_id);
 BEGIN
  PERFORM eogp.commit_reviewed_guest_import(org,event_id,actor,category_batch,commit_rows,'[]','{}',update_choices,'[]');
  RAISE EXCEPTION 'import recategorized an existing alias roster record';
 EXCEPTION WHEN SQLSTATE 'P2542' THEN NULL;END;
 import_result:=eogp.commit_reviewed_guest_import(org,event_id,actor,batch_id,commit_rows,'[]','{}',update_choices,'[]');
 IF import_result->>'importedCount'<>'1'
  OR (SELECT committed_participation_id FROM eogp.guest_import_rows WHERE organization_id=org AND guest_import_rows.batch_id=probe.batch_id AND row_number=2) IS DISTINCT FROM participation
  OR (SELECT to_jsonb(p) FROM eogp.event_participations p WHERE p.id=participation) IS DISTINCT FROM original_record
  OR (SELECT count(*) FROM eogp.event_participations p WHERE p.organization_id=org AND p.event_id=probe.event_id)<>1 THEN
  RAISE EXCEPTION 'explicit Registry update created or rewrote an alias participation';END IF;
 -- Owner-only malformed fixture: ambiguous existing data must never pick a winner.
 INSERT INTO eogp.event_participations(organization_id,event_id,person_id,added_by_membership_id)
 VALUES(org,event_id,destination_id,actor);
 BEGIN
  PERFORM eogp.event_guest_participation_for_identity(org,event_id,destination_id);
  RAISE EXCEPTION 'ambiguous identity participation silently chosen';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 BEGIN
  PERFORM eogp.guest_registry_current_identity_id('10000000-0000-0000-0000-00000000000b',destination_id);
  RAISE EXCEPTION 'cross-tenant identity lookup accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF eogp.guest_registry_current_identity_id(org,gen_random_uuid()) IS NOT NULL THEN
  RAISE EXCEPTION 'missing identity manufactured';
 END IF;
 DELETE FROM eogp.event_participations p WHERE p.organization_id=org AND p.event_id=probe.event_id AND p.person_id=destination_id;
 PERFORM eogp.update_guest_participation_status(org,event_id,actor,participation,1,'withdrawn');
 SELECT to_jsonb(p) INTO original_record FROM eogp.event_participations p WHERE p.id=participation;
 BEGIN
  DELETE FROM eogp.role_permissions rp WHERE rp.organization_id=org AND rp.role_id=event_role AND rp.permission_code='guest.manage';
  PERFORM eogp.restore_guest_registry_merge(org,actor,merge_id);
  RAISE EXCEPTION 'ongoing merge restored without event management';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM eogp.restore_guest_registry_merge(org,actor,merge_id);
 IF (SELECT status FROM eogp.persons WHERE organization_id=org AND id=source_id)<>'active'
  OR (SELECT to_jsonb(p) FROM eogp.event_participations p WHERE p.id=participation) IS DISTINCT FROM original_record
  OR eogp.event_guest_participation_for_identity(org,event_id,destination_id) IS NOT NULL THEN
  RAISE EXCEPTION 'restoration rewrote later participation facts or retained a ghost alias';END IF;
 IF eogp.commit_ongoing_registry_merge(org,actor,session_id,source_id,destination_id,1,1,'duplicate_profile',
  (new_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_ongoing_event_records') IS DISTINCT FROM result
  OR (SELECT status FROM eogp.persons WHERE organization_id=org AND id=source_id)<>'active' THEN
  RAISE EXCEPTION 'retained merge recovery remerged a restored source';END IF;
 IF eogp.guest_recipient_identity_context_valid(org,source_id,recipient_context,repeat('d',64),planned_at,true)
  OR eogp.guest_recipient_identity_context_valid(org,source_id,NULL,repeat('d',64),planned_at,true) THEN
  RAISE EXCEPTION 'restoration revived an obsolete recipient context';END IF;
 SELECT revision INTO source_revision FROM eogp.persons WHERE organization_id=org AND id=source_id;
 SELECT revision INTO current_revision FROM eogp.persons WHERE organization_id=org AND id=destination_id;
 second_review:=eogp.preview_ongoing_registry_merge(org,actor,session_id,source_id,destination_id);
 second_merge:=(eogp.commit_ongoing_registry_merge(org,actor,session_id,source_id,destination_id,source_revision,current_revision,'duplicate_profile',
  (second_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_ongoing_event_records')->>'mergeId')::uuid;
 IF eogp.guest_recipient_identity_context_valid(org,source_id,recipient_context,repeat('d',64),planned_at,true) THEN
  RAISE EXCEPTION 'new merge into same owner revived the previous merge recipient context';END IF;
 next_context:=eogp.prepare_guest_recipient_identity_context(org,source_id,destination_id,contact_id,1,true);
 IF NOT eogp.guest_recipient_identity_context_valid(org,source_id,next_context,repeat('d',64),clock_timestamp(),true) THEN
  RAISE EXCEPTION 'fresh plan after a separately reviewed merge is unusable';END IF;
 INSERT INTO eogp.role_permissions VALUES(org,role_id,'guest.registry.contacts.manage');
 PERFORM eogp.write_guest_registry_contact(org,actor,destination_id,contact_id,1,NULL,NULL,NULL,'withdrawn',false);
 IF eogp.guest_recipient_identity_context_valid(org,source_id,next_context,repeat('d',64),clock_timestamp(),true) THEN
  RAISE EXCEPTION 'contact withdrawal/version change left a recipient context sendable';END IF;
 PERFORM eogp.restore_guest_registry_merge(org,actor,second_merge);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(eogp.list_current_registry_relationship_merge_history(org,actor,0)->'merges') item
  WHERE item->>'mergeId'=merge_id::text AND item->>'ongoingReferencesPreserved'='true') THEN
  RAISE EXCEPTION 'ongoing preservation evidence missing from ordinary authorized merge history';END IF;



END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
