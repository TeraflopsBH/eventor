BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE org uuid:=gen_random_uuid(); account uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); manager_role uuid:=gen_random_uuid();
 session_a uuid:=gen_random_uuid(); session_b uuid:=gen_random_uuid(); venue jsonb; room jsonb; draft jsonb; layout_review jsonb;
 revision uuid; layer_uuid uuid:=gen_random_uuid(); zone_uuid uuid:=gen_random_uuid(); position_uuid uuid:=gen_random_uuid();feature_uuid uuid:=gen_random_uuid();
 geometry jsonb; capacity jsonb; reviewed jsonb; original_review jsonb; saved jsonb; second_saved jsonb; current_read jsonb; previous_id uuid;copied jsonb;copied_review jsonb;bad_doc jsonb;
 command_a uuid:=gen_random_uuid(); command_b uuid:=gen_random_uuid();
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.organizations(id,slug,name) VALUES(org,'ci-capacity-'||org,'Synthetic capacity provider');
 INSERT INTO eogp.users(id,email,display_name) VALUES(account,'ci-capacity-'||org||'@example.invalid','Synthetic capacity manager');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(actor,org,account);
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(manager_role,org,'CI-CAPACITY','Synthetic capacity authority','organization');
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(org,manager_role,'venue.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,manager_role,'organization',actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 SELECT id,account,org,actor,encode(sha256(convert_to(id::text,'UTF8')),'hex'),repeat('2',64),clock_timestamp()+interval '1 hour' FROM(VALUES(session_a),(session_b)) f(id);
 SET LOCAL ROLE eventor_runtime;
 venue:=eogp.create_editor_venue(org,actor,session_a,gen_random_uuid(),'Synthetic capacity venue','Europe/Sarajevo');
 room:=eogp.create_editor_space(org,actor,session_a,gen_random_uuid(),(venue->>'venueId')::uuid,'Synthetic capacity room');
 draft:=eogp.start_editor_layout(org,actor,session_a,gen_random_uuid(),(room->>'spaceId')::uuid,NULL,NULL);
 revision:=(draft->>'revisionId')::uuid;
 BEGIN PERFORM eogp.read_venue_capacity(org,actor,session_a,revision);RAISE EXCEPTION 'draft obtained approved capacity';EXCEPTION WHEN SQLSTATE 'P2661' THEN NULL;END;
 geometry:=jsonb_build_object('schemaVersion',1,'viewBox',jsonb_build_object('width',1000,'height',1000),'calibration',NULL,
  'layers',jsonb_build_array(jsonb_build_object('id',layer_uuid,'label','Synthetic capacity layer','visible',true,'locked',false)),
  'objects',jsonb_build_array(
   jsonb_build_object('id',zone_uuid,'layerId',layer_uuid,'parentId',NULL,'kind','region','featureKind',NULL,'label','Synthetic zone','number','900','color','#336699','rotation',0,'locked',false,'geometry',jsonb_build_object('type','rectangle','x',0,'y',0,'width',1000,'height',1000)),
   jsonb_build_object('id',position_uuid,'layerId',layer_uuid,'parentId',zone_uuid,'kind','floor_position','featureKind',NULL,'label','Synthetic floor place','number','500','color','#336699','rotation',0,'locked',false,'geometry',jsonb_build_object('type','point','x',100,'y',100)),
   jsonb_build_object('id',feature_uuid,'layerId',layer_uuid,'parentId',NULL,'kind','feature','featureKind','column','label','Synthetic column','number','','color','#336699','rotation',0,'locked',false,'geometry',jsonb_build_object('type','point','x',150,'y',150))));
 PERFORM eogp.save_editor_layout(org,actor,session_a,gen_random_uuid(),revision,1,geometry);
 layout_review:=eogp.review_editor_layout(org,actor,session_a,revision,2);
 PERFORM eogp.publish_editor_layout(org,actor,session_a,gen_random_uuid(),revision,2,(layout_review->>'reviewId')::uuid,layout_review->>'fingerprint',true);
 current_read:=eogp.read_venue_capacity(org,actor,session_a,revision);
 ASSERT current_read->'selected'='null'::jsonb,'geometry publication inferred capacity';
 capacity:=jsonb_build_object('schemaVersion',1,'overallCapacity',5,'sourceReference','Synthetic recorded venue evidence','overlapTreatment','Floor place consumes enclosing zone and overall capacity.',
  'limits',jsonb_build_array(jsonb_build_object('objectId',zone_uuid,'capacity',10,'includedInObjectId',NULL),jsonb_build_object('objectId',position_uuid,'capacity',1,'includedInObjectId',zone_uuid)));
 reviewed:=eogp.review_venue_capacity(org,actor,session_a,revision,NULL,capacity);original_review:=reviewed;
 BEGIN PERFORM eogp.confirm_venue_capacity(org,actor,session_b,revision,command_a,NULL,(reviewed->>'reviewId')::uuid,reviewed->>'fingerprint',capacity,true);
  RAISE EXCEPTION 'another session reused capacity review';EXCEPTION WHEN SQLSTATE 'P2661' THEN NULL;END;
 BEGIN PERFORM eogp.confirm_venue_capacity(org,actor,session_a,revision,command_a,NULL,(reviewed->>'reviewId')::uuid,reviewed->>'fingerprint',jsonb_set(capacity,'{overallCapacity}','6'),true);
  RAISE EXCEPTION 'changed capacity reused review';EXCEPTION WHEN SQLSTATE 'P2661' THEN NULL;END;
 saved:=(eogp.confirm_venue_capacity(org,actor,session_a,revision,command_a,NULL,(reviewed->>'reviewId')::uuid,reviewed->>'fingerprint',capacity,true))->'receipt';
 ASSERT(saved->>'capacityVersion')::integer=1;
 ASSERT (eogp.confirm_venue_capacity(org,actor,session_b,revision,command_a,NULL,(reviewed->>'reviewId')::uuid,reviewed->>'fingerprint',capacity,true))->'receipt'=saved,'new session did not retain original command';
 current_read:=eogp.read_venue_capacity(org,actor,session_a,revision);
 ASSERT current_read->'selected'->'document'=capacity,'explicit capacity was changed or summed';
 ASSERT saved->>'confirmedByName'='Synthetic capacity manager';
 SET LOCAL ROLE eventor_owner;UPDATE eogp.users SET display_name='Synthetic later reviewer name' WHERE id=account;SET LOCAL ROLE eventor_runtime;
 previous_id:=(saved->>'confirmationId')::uuid;
 reviewed:=eogp.review_venue_capacity(org,actor,session_a,revision,previous_id,jsonb_set(capacity,'{overallCapacity}','4'));
 second_saved:=(eogp.confirm_venue_capacity(org,actor,session_a,revision,command_b,previous_id,(reviewed->>'reviewId')::uuid,reviewed->>'fingerprint',jsonb_set(capacity,'{overallCapacity}','4'),true))->'receipt';
 ASSERT(second_saved->>'capacityVersion')::integer=2;
 ASSERT second_saved->>'confirmedByName'='Synthetic later reviewer name';
 ASSERT eogp.read_venue_capacity(org,actor,session_a,revision,previous_id)->'selected'->>'confirmedByName'='Synthetic capacity manager','later profile edit rewrote recorded reviewer';
 ASSERT (eogp.confirm_venue_capacity(org,actor,session_b,revision,command_a,NULL,(original_review->>'reviewId')::uuid,original_review->>'fingerprint',capacity,true))->'receipt'=saved,'later correction broke historical command recovery';
 ASSERT eogp.read_venue_capacity(org,actor,session_a,revision)->>'currentConfirmationId'=second_saved->>'confirmationId','old recovery replaced current capacity';
 ASSERT eogp.read_venue_capacity(org,actor,session_a,revision,previous_id)->'selected'->'document'=capacity,'correction rewrote original evidence';
 BEGIN PERFORM eogp.review_venue_capacity(org,actor,session_a,revision,previous_id,capacity);RAISE EXCEPTION 'stale capacity head accepted';EXCEPTION WHEN SQLSTATE 'P2661' THEN NULL;END;
 BEGIN PERFORM eogp.confirm_venue_capacity(org,actor,session_a,revision,command_a,NULL,gen_random_uuid(),'changed',capacity,true);RAISE EXCEPTION 'command ID reused';EXCEPTION WHEN SQLSTATE 'P2662' THEN NULL;END;
 FOR bad_doc IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
  jsonb_set(capacity,'{limits}',jsonb_build_array(jsonb_build_object('objectId',feature_uuid,'capacity',4,'includedInObjectId',NULL))),
  jsonb_set(capacity,'{limits,1,capacity}','2'),
  jsonb_set(capacity,'{limits,0,includedInObjectId}',to_jsonb(zone_uuid)))) LOOP
  BEGIN PERFORM eogp.review_venue_capacity(org,actor,session_a,revision,(second_saved->>'confirmationId')::uuid,bad_doc);RAISE EXCEPTION 'invalid exact-plan capacity accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 END LOOP;
 copied:=eogp.start_editor_layout(org,actor,session_a,gen_random_uuid(),(room->>'spaceId')::uuid,revision,2);
 copied_review:=eogp.review_editor_layout(org,actor,session_a,(copied->>'revisionId')::uuid,1);
 PERFORM eogp.publish_editor_layout(org,actor,session_a,gen_random_uuid(),(copied->>'revisionId')::uuid,1,(copied_review->>'reviewId')::uuid,copied_review->>'fingerprint',true);
 ASSERT eogp.read_venue_capacity(org,actor,session_a,(copied->>'revisionId')::uuid)->'selected'='null'::jsonb,'copied geometry inherited capacity';
 BEGIN PERFORM eogp.confirm_venue_capacity(org,actor,session_a,(copied->>'revisionId')::uuid,gen_random_uuid(),NULL,(original_review->>'reviewId')::uuid,original_review->>'fingerprint',capacity,true);RAISE EXCEPTION 'another plan reused capacity review';EXCEPTION WHEN SQLSTATE 'P2661' THEN NULL;END;
 BEGIN PERFORM eogp.validate_venue_capacity_document(capacity,geometry);RAISE EXCEPTION 'private capacity helper exposed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 SET LOCAL ROLE eventor_owner;
 DELETE FROM eogp.role_permissions WHERE organization_id=org AND role_id=manager_role AND permission_code='venue.manage';
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(org,manager_role,'venue.read');
 SET LOCAL ROLE eventor_runtime;
 ASSERT(eogp.read_venue_capacity(org,actor,session_a,revision)->>'canManage')::boolean=false;
 BEGIN PERFORM eogp.review_venue_capacity(org,actor,session_a,revision,(second_saved->>'confirmationId')::uuid,capacity);RAISE EXCEPTION 'read-only staff confirmed capacity';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM eogp.confirm_venue_capacity(org,actor,session_a,revision,command_a,NULL,(original_review->>'reviewId')::uuid,original_review->>'fingerprint',capacity,true);RAISE EXCEPTION 'revoked management recovered a command';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 SET LOCAL ROLE eventor_owner;
 ASSERT(SELECT count(*) FROM eogp.venue_capacity_confirmations WHERE organization_id=org)=2;
 ASSERT NOT EXISTS(SELECT 1 FROM eogp.resource_pools WHERE organization_id=org),'capacity created duplicate bookable inventory';
 ASSERT NOT EXISTS(SELECT 1 FROM eogp.event_venue_snapshots WHERE organization_id=org),'capacity automatically adopted an event plan';
 ASSERT(SELECT s.capacity IS NULL FROM eogp.venue_spaces s WHERE s.organization_id=org AND s.id=(room->>'spaceId')::uuid),'capacity silently changed legacy room facts';
 BEGIN UPDATE eogp.venue_capacity_confirmations SET capacity_document='{}' WHERE organization_id=org;RAISE EXCEPTION 'capacity history mutable';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
END;
$test$;
ROLLBACK;
\echo 'PASS initial explicit capacity review/confirmation/correction/history, exact session/body binding, current-head CAS and retained recovery in owned database; full acceptance pending'
