\set ON_ERROR_STOP on
-- Unpublished workflow under construction; run only in an owned disposable database.
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE
 org uuid:=gen_random_uuid(); user_a uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
 limited_user uuid:=gen_random_uuid(); limited_actor uuid:=gen_random_uuid(); limited_session uuid:=gen_random_uuid();
 manager_role uuid:=gen_random_uuid(); scoped_role uuid:=gen_random_uuid(); session_a uuid:=gen_random_uuid(); other_device uuid:=gen_random_uuid();
 command_a uuid:=gen_random_uuid(); command_b uuid:=gen_random_uuid(); receipt jsonb; room jsonb; second_venue jsonb;
 layout_command uuid:=gen_random_uuid(); save_command uuid:=gen_random_uuid(); layout jsonb; saved jsonb; copied jsonb;
 doc jsonb; changed_doc jsonb; layer_id uuid; second_layer uuid:=gen_random_uuid(); zone_id uuid:=gen_random_uuid(); position_id uuid:=gen_random_uuid();
 reviewed jsonb; published jsonb; publication_command uuid:=gen_random_uuid();
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.organizations(id,slug,name) VALUES(org,'ci-native-layout-'||org,'Synthetic native geometry provider');
 INSERT INTO eogp.users(id,email,display_name) VALUES(user_a,'ci-layout-a-'||org||'@example.invalid','Synthetic layout manager'),
  (limited_user,'ci-layout-b-'||org||'@example.invalid','Synthetic scoped manager');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(actor,org,user_a),(limited_actor,org,limited_user);
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(manager_role,org,'CI-NATIVE-MANAGER','Synthetic venue manager','organization'),
  (scoped_role,org,'CI-NATIVE-SCOPED','Synthetic single venue manager','venue');
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(org,manager_role,'venue.manage'),(org,scoped_role,'venue.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id)
 VALUES(org,actor,manager_role,'organization',actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 SELECT id,account,org,member,encode(sha256(convert_to(id::text,'UTF8')),'hex'),repeat('2',64),clock_timestamp()+interval '1 hour'
 FROM(VALUES(session_a,user_a,actor),(other_device,user_a,actor),(limited_session,limited_user,limited_actor)) f(id,account,member);

 SET LOCAL ROLE eventor_runtime;
 receipt:=eogp.create_editor_venue(org,actor,session_a,command_a,'Synthetic room venue','Europe/Sarajevo');
 ASSERT eogp.create_editor_venue(org,actor,session_a,command_a,'Synthetic room venue','Europe/Sarajevo')=receipt,'venue retry changed original receipt';
 ASSERT(SELECT count(*) FROM eogp.venues WHERE organization_id=org)=1,'venue creation duplicated';
 BEGIN
  PERFORM eogp.create_editor_venue(org,actor,session_a,command_a,'Changed command','Europe/Sarajevo');
  RAISE EXCEPTION 'reused command with different body succeeded';
 EXCEPTION WHEN SQLSTATE 'P2652' THEN NULL;END;
 room:=eogp.create_editor_space(org,actor,session_a,command_b,(receipt->>'venueId')::uuid,'Synthetic blank room');
 ASSERT eogp.create_editor_space(org,actor,session_a,command_b,(receipt->>'venueId')::uuid,'Synthetic blank room')=room;
 ASSERT(SELECT capacity IS NULL AND area_square_metres IS NULL AND building_id IS NULL AND level_id IS NULL
  FROM eogp.venue_spaces WHERE organization_id=org AND id=(room->>'spaceId')::uuid),'simple room invented physical facts or mandatory hierarchy';
 SET LOCAL ROLE eventor_owner;
 ASSERT(SELECT count(*) FROM eogp.venue_editor_command_receipts WHERE organization_id=org)=2;
 SET LOCAL ROLE eventor_runtime;
 ASSERT(SELECT count(*) FROM eogp.outbox_events WHERE organization_id=org AND topic='venue.editor.changed.v1')=2;

 layout:=eogp.start_editor_layout(org,actor,session_a,layout_command,(room->>'spaceId')::uuid);
 ASSERT eogp.start_editor_layout(org,actor,session_a,layout_command,(room->>'spaceId')::uuid)=layout,'layout start duplicated';
 SELECT geometry INTO doc FROM eogp.venue_space_revisions WHERE organization_id=org AND id=(layout->>'revisionId')::uuid;
 layer_id:=(doc->'layers'->0->>'id')::uuid;
 doc:=jsonb_set(doc,'{layers}',doc->'layers'||jsonb_build_array(jsonb_build_object('id',second_layer,'label','Synthetic positions','visible',true,'locked',false)));
 doc:=jsonb_set(doc,'{objects}',jsonb_build_array(
  jsonb_build_object('id',position_id,'layerId',second_layer,'parentId',zone_id,'kind','floor_position','featureKind',NULL,
   'label','Synthetic floor position','number','1','color','#336699','rotation',0,'locked',false,
   'geometry',jsonb_build_object('type','ellipse','x',1200,'y',1200,'width',100,'height',100)),
  jsonb_build_object('id',zone_id,'layerId',layer_id,'parentId',NULL,'kind','region','featureKind',NULL,
   'label','Synthetic native zone','number','','color','#336699','rotation',0,'locked',false,
   'geometry',jsonb_build_object('type','rectangle','x',1000,'y',1000,'width',1000,'height',1000))));
 saved:=eogp.save_editor_layout(org,actor,session_a,save_command,(layout->>'revisionId')::uuid,1,doc);
 ASSERT(saved->>'version')::integer=2;
 ASSERT eogp.read_editor_layout(org,actor,session_a,(layout->>'revisionId')::uuid)->'document'=doc;
 changed_doc:=jsonb_set(doc,'{objects,1,label}','"Synthetic corrected zone"');
 PERFORM eogp.save_editor_layout(org,actor,session_a,gen_random_uuid(),(layout->>'revisionId')::uuid,2,changed_doc);
 ASSERT eogp.save_editor_layout(org,actor,session_a,save_command,(layout->>'revisionId')::uuid,1,doc)=saved,'retained save changed original receipt';
 ASSERT(SELECT geometry=changed_doc FROM eogp.venue_space_revisions WHERE organization_id=org AND id=(layout->>'revisionId')::uuid),'retained save overwrote later geometry';
 BEGIN
  PERFORM eogp.save_editor_layout(org,actor,session_a,gen_random_uuid(),(layout->>'revisionId')::uuid,1,doc);
  RAISE EXCEPTION 'stale version overwrote newer geometry';
 EXCEPTION WHEN SQLSTATE 'P2651' THEN NULL;END;
 copied:=eogp.start_editor_layout(org,actor,session_a,gen_random_uuid(),(room->>'spaceId')::uuid,(layout->>'revisionId')::uuid,3);
 ASSERT jsonb_array_length(eogp.read_editor_layouts(org,actor,session_a,(room->>'spaceId')::uuid)->'layouts')=2;
 ASSERT(SELECT geometry=changed_doc FROM eogp.venue_space_revisions WHERE organization_id=org AND id=(copied->>'revisionId')::uuid),'native copy changed stable object identity';
 ASSERT(eogp.read_editor_layout(org,actor,session_a,(copied->>'revisionId')::uuid)->>'baseRevisionId')::uuid=(layout->>'revisionId')::uuid;
 ASSERT eogp.read_editor_layout(org,actor,session_a,(copied->>'revisionId')::uuid)->'document'=changed_doc;
 reviewed:=eogp.review_editor_layout(org,actor,session_a,(layout->>'revisionId')::uuid,3);
 ASSERT reviewed->'warnings' ? 'CAPACITY_NOT_APPROVED_BY_LAYOUT';
 BEGIN
  PERFORM eogp.publish_editor_layout(org,actor,other_device,publication_command,(layout->>'revisionId')::uuid,3,
   (reviewed->>'reviewId')::uuid,reviewed->>'fingerprint',true);
  RAISE EXCEPTION 'another session used the original review for new publication';
 EXCEPTION WHEN SQLSTATE 'P2651' THEN NULL;END;
 published:=eogp.publish_editor_layout(org,actor,session_a,publication_command,(layout->>'revisionId')::uuid,3,
  (reviewed->>'reviewId')::uuid,reviewed->>'fingerprint',true);
 ASSERT eogp.publish_editor_layout(org,actor,other_device,publication_command,(layout->>'revisionId')::uuid,3,
  (reviewed->>'reviewId')::uuid,reviewed->>'fingerprint',true)=published,'retained publication changed original receipt';
 SET LOCAL ROLE eventor_owner;
 ASSERT(SELECT review_session_id IS NULL FROM eogp.venue_layout_edits WHERE organization_id=org AND revision_id=(layout->>'revisionId')::uuid),'terminal layout unnecessarily retained session FK';
 ASSERT(SELECT capacity IS NULL FROM eogp.venue_spaces WHERE organization_id=org AND id=(room->>'spaceId')::uuid),'geometry publication approved a capacity';
 BEGIN
  UPDATE eogp.venue_space_revisions SET geometry='{}'::jsonb WHERE organization_id=org AND id=(layout->>'revisionId')::uuid;
  RAISE EXCEPTION 'published native document was mutable';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN
  UPDATE eogp.venue_layout_edits SET version=4 WHERE organization_id=org AND revision_id=(layout->>'revisionId')::uuid;
  RAISE EXCEPTION 'published native metadata was mutable';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN
  UPDATE eogp.spatial_objects o SET geometry='{}'::jsonb WHERE o.organization_id=org AND o.layer_id IN
   (SELECT l.id FROM eogp.spatial_layers l WHERE l.organization_id=org AND l.venue_space_revision_id=(layout->>'revisionId')::uuid);
  RAISE EXCEPTION 'published normalized objects were mutable';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 SET LOCAL ROLE eventor_runtime;
 PERFORM eogp.save_editor_layout(org,actor,session_a,gen_random_uuid(),(copied->>'revisionId')::uuid,1,doc);
 ASSERT(SELECT geometry=changed_doc FROM eogp.venue_space_revisions WHERE organization_id=org AND id=(layout->>'revisionId')::uuid),'editing next draft changed published geometry';

 second_venue:=eogp.create_editor_venue(org,actor,session_a,gen_random_uuid(),'Synthetic other venue','UTC');
 ASSERT jsonb_array_length(eogp.read_venue_editor_workspace(org,actor,session_a)->'venues')=2;
 SET LOCAL ROLE eventor_owner;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_venue_id,granted_by_membership_id)
 VALUES(org,limited_actor,scoped_role,'venue',(receipt->>'venueId')::uuid,actor);
 PERFORM set_config('app.actor_membership_id',limited_actor::text,true);
 SET LOCAL ROLE eventor_runtime;
 BEGIN
  PERFORM eogp.create_editor_venue(org,limited_actor,limited_session,gen_random_uuid(),'Unauthorized portfolio entry','UTC');
  RAISE EXCEPTION 'venue-scoped manager created a new venue';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM eogp.create_editor_space(org,limited_actor,limited_session,gen_random_uuid(),(second_venue->>'venueId')::uuid,'Unauthorized other room');
  RAISE EXCEPTION 'scoped manager changed another venue';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM eogp.create_editor_space(org,limited_actor,limited_session,gen_random_uuid(),(receipt->>'venueId')::uuid,'Synthetic permitted second room');
 ASSERT jsonb_array_length(eogp.read_venue_editor_workspace(org,limited_actor,limited_session)->'venues')=1,'venue-scoped list exposed another venue';
 ASSERT(eogp.read_venue_editor_workspace(org,limited_actor,limited_session)->>'canCreateVenue')::boolean=false;
 ASSERT jsonb_array_length(eogp.read_venue_editor_spaces(org,limited_actor,limited_session,(receipt->>'venueId')::uuid)->'spaces')=2;
 BEGIN
  PERFORM eogp.read_venue_editor_spaces(org,limited_actor,limited_session,(second_venue->>'venueId')::uuid);
  RAISE EXCEPTION 'scoped reader listed another venue';
 EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;END;
 BEGIN
  PERFORM eogp.create_editor_space(org,actor,limited_session,gen_random_uuid(),(receipt->>'venueId')::uuid,'Forged actor room');
  RAISE EXCEPTION 'caller actor mismatch succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 SET LOCAL ROLE eventor_owner;
 UPDATE eogp.role_permissions SET permission_code='venue.read' WHERE organization_id=org AND role_id=scoped_role AND permission_code='venue.manage';
 SET LOCAL ROLE eventor_runtime;
 ASSERT(eogp.read_editor_layout(org,limited_actor,limited_session,(layout->>'revisionId')::uuid)->>'canManage')::boolean=false,'read permission exposed edit authority';
 ASSERT(eogp.read_editor_layout(org,limited_actor,limited_session,(layout->>'revisionId')::uuid)->'document')=changed_doc,'read-only staff could not view the published native geometry';
 BEGIN
  PERFORM eogp.create_editor_space(org,limited_actor,limited_session,gen_random_uuid(),(receipt->>'venueId')::uuid,'Read-only attempted room');
  RAISE EXCEPTION 'read-only staff created a room';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM eogp.review_editor_layout(org,limited_actor,limited_session,(copied->>'revisionId')::uuid,2);
  RAISE EXCEPTION 'read-only staff reviewed a layout for publication';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  UPDATE eogp.venue_space_revisions SET geometry='{}'::jsonb WHERE organization_id=org AND id=(copied->>'revisionId')::uuid;
  RAISE EXCEPTION 'runtime direct writes bypassed the native commands';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM eogp.validate_native_venue_document(doc);
  RAISE EXCEPTION 'runtime executed a private native helper';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END;
$test$;
ROLLBACK;
\echo 'PASS initial native venue/room/draft/review/publication and scoped authority in owned-clone probe; full workflow acceptance remains pending'
