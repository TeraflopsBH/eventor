BEGIN;
SET LOCAL ROLE eventor_owner;
CREATE FUNCTION eogp.ci_native_plan_fail_outbox() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.topic='event.native_plan.changed.v1' AND current_setting('app.ci_native_plan_fail_outbox',true)='on' THEN
  RAISE EXCEPTION 'Synthetic final outbox failure' USING ERRCODE='XX999';END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER ci_native_plan_fail_outbox BEFORE INSERT ON eogp.outbox_events FOR EACH ROW EXECUTE FUNCTION eogp.ci_native_plan_fail_outbox();
CREATE TEMP TABLE ci_native_plan_fixture(value jsonb);
DO $test$
DECLARE org uuid:=gen_random_uuid(); account uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
 org_role uuid:=gen_random_uuid(); event_role uuid:=gen_random_uuid(); staff_session uuid:=gen_random_uuid();
 initial_grant uuid:=gen_random_uuid(); event_grant uuid:=gen_random_uuid(); a jsonb; b jsonb; sa jsonb; sb jsonb; target jsonb; changed_target jsonb; audits_before bigint; source_role uuid:=gen_random_uuid(); venue jsonb; room jsonb; draft jsonb; review jsonb; capacity_doc jsonb; capacity_saved jsonb; proposal jsonb; selected_layer uuid; legacy_revision uuid:=gen_random_uuid(); legacy_layer uuid:=gen_random_uuid(); pin_a jsonb; pin_b jsonb; first_review jsonb; command_first uuid:=gen_random_uuid(); command_second uuid:=gen_random_uuid(); native_doc jsonb; private_layer uuid:=gen_random_uuid(); zone_id uuid:=gen_random_uuid(); position_id uuid:=gen_random_uuid(); source_manager uuid:=gen_random_uuid(); source_account uuid:=gen_random_uuid(); source_session uuid:=gen_random_uuid(); withdrawal_command uuid:=gen_random_uuid(); withdrawn jsonb; recovered_withdrawal jsonb; outbox_before bigint; allocation_id uuid:=gen_random_uuid(); retired_kind text; retired_id uuid; drift_kind text;
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.organizations(id,slug,name) VALUES(org,'ci-plan-actor-'||org,'Synthetic plan authority');
 INSERT INTO eogp.users(id,email,display_name) VALUES(account,'ci-plan-'||org||'@example.invalid','Synthetic event planner');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(actor,org,account);
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(org_role,org,'CI-CREATE','Synthetic creation authority','organization'),(event_role,org,'CI-PLAN','Synthetic scoped event authority','event');
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(org,org_role,'event.manage'),(org,org_role,'venue.manage'),(org,event_role,'event.manage');
 INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id)
 VALUES(initial_grant,org,actor,org_role,'organization',actor);
 a:=eogp.create_organizer_event(org,actor,'SYNTHETIC-A','Synthetic plan target A',NULL,'2030-01-01 10:00Z','2030-01-01 11:00Z','UTC','{}','{}');
 b:=eogp.create_organizer_event(org,actor,'SYNTHETIC-B','Synthetic plan target B',NULL,'2030-01-02 10:00Z','2030-01-02 11:00Z','UTC','{}','{}');
 sa:=eogp.create_organizer_event_session(org,(a->>'eventId')::uuid,actor,'SYNTHETIC-A','Synthetic session A','2030-01-01 10:00Z','2030-01-01 11:00Z');
 sb:=eogp.create_organizer_event_session(org,(b->>'eventId')::uuid,actor,'SYNTHETIC-B','Synthetic session B','2030-01-02 10:00Z','2030-01-02 11:00Z');
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 VALUES(staff_session,account,org,actor,encode(sha256(convert_to(staff_session::text,'UTF8')),'hex'),repeat('3',64),clock_timestamp()+interval '1 hour');
 venue:=eogp.create_editor_venue(org,actor,staff_session,gen_random_uuid(),'Synthetic internal source','UTC');
 room:=eogp.create_editor_space(org,actor,staff_session,gen_random_uuid(),(venue->>'venueId')::uuid,'Synthetic source room');
 draft:=eogp.start_editor_layout(org,actor,staff_session,gen_random_uuid(),(room->>'spaceId')::uuid,NULL,NULL);
 SELECT (geometry #>> '{layers,0,id}')::uuid INTO selected_layer FROM eogp.venue_space_revisions WHERE organization_id=org AND id=(draft->>'revisionId')::uuid;
 native_doc:=jsonb_build_object('schemaVersion',1,'viewBox',jsonb_build_object('width',1000,'height',1000),'calibration',NULL,
  'layers',jsonb_build_array(jsonb_build_object('id',selected_layer,'label','Synthetic shared zone','visible',true,'locked',false),jsonb_build_object('id',private_layer,'label','PRIVATE unselected layer','visible',false,'locked',true)),
  'objects',jsonb_build_array(
   jsonb_build_object('id',zone_id,'layerId',selected_layer,'parentId',NULL,'kind','region','featureKind',NULL,'label','Synthetic shared region','number','900','color','#336699','rotation',0,'locked',false,'geometry',jsonb_build_object('type','rectangle','x',0,'y',0,'width',1000,'height',1000)),
   jsonb_build_object('id',position_id,'layerId',private_layer,'parentId',zone_id,'kind','floor_position','featureKind',NULL,'label','PRIVATE unselected position','number','500','color','#336699','rotation',0,'locked',false,'geometry',jsonb_build_object('type','rectangle','x',100,'y',100,'width',20,'height',20))));
 PERFORM eogp.save_editor_layout(org,actor,staff_session,gen_random_uuid(),(draft->>'revisionId')::uuid,1,native_doc);
 review:=eogp.review_editor_layout(org,actor,staff_session,(draft->>'revisionId')::uuid,2);
 PERFORM eogp.publish_editor_layout(org,actor,staff_session,gen_random_uuid(),(draft->>'revisionId')::uuid,2,(review->>'reviewId')::uuid,review->>'fingerprint',true);
 capacity_doc:='{"schemaVersion":1,"overallCapacity":5,"sourceReference":"HIDDEN_PROVIDER_REFERENCE","overlapTreatment":"HIDDEN_PROVIDER_OVERLAP","limits":[]}'::jsonb;
 capacity_doc:=jsonb_set(capacity_doc,'{limits}',jsonb_build_array(jsonb_build_object('objectId',zone_id,'capacity',10,'includedInObjectId',NULL),jsonb_build_object('objectId',position_id,'capacity',1,'includedInObjectId',zone_id)));
 review:=eogp.review_venue_capacity(org,actor,staff_session,(draft->>'revisionId')::uuid,NULL,capacity_doc);
 capacity_saved:=eogp.confirm_venue_capacity(org,actor,staff_session,(draft->>'revisionId')::uuid,gen_random_uuid(),NULL,(review->>'reviewId')::uuid,review->>'fingerprint',capacity_doc,true)->'receipt';
 SELECT (geometry #>> '{layers,0,id}')::uuid INTO selected_layer FROM eogp.venue_space_revisions WHERE organization_id=org AND id=(draft->>'revisionId')::uuid;
 -- Coexisting legacy identifiers must never be cast to UUID by source mapping.
 INSERT INTO eogp.venue_space_revisions(id,organization_id,venue_space_id,revision_number,geometry,semantic_snapshot,content_sha256)
 VALUES(legacy_revision,org,(room->>'spaceId')::uuid,2,'{"legacy":true}','{}',repeat('a',64));
 INSERT INTO eogp.spatial_layers(id,organization_id,venue_space_revision_id,code,label,layer_kind,visibility)
 VALUES(legacy_layer,org,legacy_revision,'LEGACY-NON-UUID','Synthetic retained annotation','source_annotation','{"staff":true,"public":false}');
 INSERT INTO eogp.spatial_objects(organization_id,layer_id,object_kind,stable_code,geometry,attributes)
 VALUES(org,legacy_layer,'feature','LEGACY-NON-UUID-OBJECT','{"legacy":true}','{}');
 UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE id=initial_grant;
 INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id)
 VALUES(event_grant,org,actor,event_role,'event',(a->>'eventId')::uuid,actor);
 PERFORM eogp.assert_native_event_plan_actor(org,actor,staff_session,(a->>'eventId')::uuid);
 BEGIN PERFORM eogp.assert_native_event_plan_actor(org,actor,staff_session,(b->>'eventId')::uuid);RAISE EXCEPTION 'scope crossed to another event';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 BEGIN PERFORM eogp.assert_native_event_plan_actor(org,actor,gen_random_uuid(),(a->>'eventId')::uuid);RAISE EXCEPTION 'unknown session authorized';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 BEGIN PERFORM eogp.assert_native_event_plan_actor(org,gen_random_uuid(),staff_session,(a->>'eventId')::uuid);RAISE EXCEPTION 'wrong actual actor authorized';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 BEGIN PERFORM eogp.assert_native_event_plan_actor(gen_random_uuid(),actor,staff_session,(a->>'eventId')::uuid);RAISE EXCEPTION 'wrong tenant authorized';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 BEGIN PERFORM eogp.assert_venue_editor_authority(org,actor,staff_session,NULL,NULL,true,true);RAISE EXCEPTION 'event authority became venue authority';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 BEGIN PERFORM eogp.build_native_event_plan_proposal(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL);RAISE EXCEPTION 'event-only authority adopted source';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(source_role,org,'CI-SOURCE','Synthetic venue-scoped source','venue');
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(org,source_role,'venue.read');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_venue_id,granted_by_membership_id)
 VALUES(org,actor,source_role,'venue',(venue->>'venueId')::uuid,actor);
 BEGIN PERFORM eogp.build_native_event_plan_proposal(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL);RAISE EXCEPTION 'read-only venue authority adopted source';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(org,source_role,'venue.manage');
 proposal:=eogp.build_native_event_plan_proposal(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL);
 IF proposal::text LIKE '%HIDDEN_PROVIDER%' OR proposal->'projection'->'document'<>'null'::jsonb OR (proposal->'projection'->'capacity'->>'overallCapacity')::integer<>5 THEN RAISE EXCEPTION 'proposal leaked evidence or invented geometry/capacity';END IF;
 IF (proposal->'target'->>'guestRegistryEnabled')::boolean THEN RAISE EXCEPTION 'planning enabled guest modules';END IF;
 proposal:=eogp.build_native_event_plan_proposal(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,ARRAY[selected_layer],'zone',NULL);
 IF jsonb_array_length(proposal->'sourceLinks'->'layers')<>1 OR jsonb_array_length(proposal->'projection'->'document'->'layers')<>1 THEN RAISE EXCEPTION 'explicit layer/source mapping lost';END IF;
 BEGIN PERFORM eogp.build_native_event_plan_proposal(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,gen_random_uuid(),ARRAY[selected_layer],'zone',NULL);RAISE EXCEPTION 'wrong capacity accepted';EXCEPTION WHEN SQLSTATE 'P2671' THEN NULL;END;
 first_review:=eogp.review_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL);
 IF first_review->'proposal' ? 'sourceLinks' OR first_review::text LIKE '%HIDDEN_PROVIDER%' THEN RAISE EXCEPTION 'review exposed internal/provider-only data';END IF;
 BEGIN PERFORM eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL,(first_review->>'reviewId')::uuid,first_review->>'fingerprint',command_first,false);RAISE EXCEPTION 'unchecked adoption committed';EXCEPTION WHEN SQLSTATE '22023' THEN NULL;END;
 BEGIN PERFORM eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL,gen_random_uuid(),first_review->>'fingerprint',command_first,true);RAISE EXCEPTION 'unreviewed adoption committed';EXCEPTION WHEN SQLSTATE 'P2671' THEN NULL;END;
 FOREACH drift_kind IN ARRAY ARRAY['capabilities','session'] LOOP
  BEGIN
   IF drift_kind='capabilities' THEN PERFORM eogp.enable_event_guest_registry(org,(a->>'eventId')::uuid,actor);
   ELSE PERFORM eogp.update_organizer_event_session(org,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,actor,1,'Synthetic temporary revised session','2030-01-01 10:00Z','2030-01-01 11:00Z');END IF;
   BEGIN PERFORM eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL,(first_review->>'reviewId')::uuid,first_review->>'fingerprint',command_first,true);
    RAISE EXCEPTION 'changed target reused an earlier adoption review';EXCEPTION WHEN SQLSTATE 'P2671' THEN NULL;END;
   RAISE EXCEPTION 'Synthetic target context probe rollback' USING ERRCODE='Z2670';
  EXCEPTION WHEN SQLSTATE 'Z2670' THEN NULL;END;
 END LOOP;
 SELECT count(*) INTO audits_before FROM eogp.audit_events WHERE organization_id=org;
 SELECT count(*) INTO outbox_before FROM eogp.outbox_events WHERE organization_id=org;
 PERFORM set_config('app.ci_native_plan_fail_outbox','on',true);
 BEGIN PERFORM eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL,(first_review->>'reviewId')::uuid,first_review->>'fingerprint',command_first,true);RAISE EXCEPTION 'forced final failure missed';EXCEPTION WHEN SQLSTATE 'XX999' THEN NULL;END;
 PERFORM set_config('app.ci_native_plan_fail_outbox','off',true);
 IF EXISTS(SELECT 1 FROM eogp.event_native_plan_approvals WHERE organization_id=org) OR EXISTS(SELECT 1 FROM eogp.venue_snapshot_shares WHERE organization_id=org)
  OR EXISTS(SELECT 1 FROM eogp.event_venue_snapshots WHERE organization_id=org) OR EXISTS(SELECT 1 FROM eogp.event_session_spaces WHERE organization_id=org)
  OR(SELECT count(*) FROM eogp.audit_events WHERE organization_id=org)<>audits_before OR(SELECT count(*) FROM eogp.outbox_events WHERE organization_id=org)<>outbox_before
  OR NOT EXISTS(SELECT 1 FROM eogp.event_native_plan_reviews WHERE organization_id=org AND review_id=(first_review->>'reviewId')::uuid) THEN RAISE EXCEPTION 'forced final failure retained partial plan/audit/outbox or consumed review';END IF;
 pin_a:=eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL,(first_review->>'reviewId')::uuid,first_review->>'fingerprint',command_first,true);
 IF (pin_a->>'createdNow')::boolean IS DISTINCT FROM true OR (pin_a->'receipt'->>'planVersion')::integer<>1 THEN RAISE EXCEPTION 'initial pin missing';END IF;
 PERFORM eogp.assert_native_event_plan_graph(org,(pin_a->'receipt'->>'approvalId')::uuid);
 PERFORM eogp.assert_event_venue_snapshot_usable(org,(pin_a->'receipt'->>'snapshotId')::uuid);
 review:=eogp.review_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,ARRAY[selected_layer],'zone',(pin_a->'receipt'->>'approvalId')::uuid);
 pin_b:=eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,ARRAY[selected_layer],'zone',(pin_a->'receipt'->>'approvalId')::uuid,(review->>'reviewId')::uuid,review->>'fingerprint',command_second,true);
 IF (pin_b->'receipt'->>'planVersion')::integer<>2 OR (SELECT count(*) FROM eogp.event_venue_snapshots WHERE organization_id=org)<>2 OR (SELECT count(*) FROM eogp.event_session_spaces WHERE organization_id=org)<>2 THEN RAISE EXCEPTION 'replacement failed to retain original copy/binding';END IF;
 PERFORM eogp.assert_native_event_plan_graph(org,(pin_b->'receipt'->>'approvalId')::uuid);
 IF (SELECT count(*) FROM eogp.event_venue_snapshot_objects WHERE organization_id=org AND snapshot_id=(pin_b->'receipt'->>'snapshotId')::uuid)<>1 OR EXISTS(SELECT 1 FROM eogp.event_venue_snapshots WHERE organization_id=org AND snapshot_content::text LIKE '%PRIVATE unselected%') THEN RAISE EXCEPTION 'copy lost selected object or disclosed unselected private geometry';END IF;
 BEGIN PERFORM eogp.assert_event_venue_snapshot_usable(org,(pin_a->'receipt'->>'snapshotId')::uuid);RAISE EXCEPTION 'superseded pin remained operational';EXCEPTION WHEN SQLSTATE 'P2671' THEN NULL;END;
 PERFORM eogp.assert_event_venue_snapshot_usable(org,(pin_b->'receipt'->>'snapshotId')::uuid);
 -- Later venue judgments never rewrite captured event ceilings or replay old copies.
 BEGIN
  review:=eogp.review_venue_capacity(org,actor,staff_session,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,jsonb_set(capacity_doc,'{overallCapacity}','4'));
  PERFORM eogp.confirm_venue_capacity(org,actor,staff_session,(draft->>'revisionId')::uuid,gen_random_uuid(),(capacity_saved->>'confirmationId')::uuid,(review->>'reviewId')::uuid,review->>'fingerprint',jsonb_set(capacity_doc,'{overallCapacity}','4'),true);
  BEGIN PERFORM eogp.assert_event_venue_snapshot_usable(org,(pin_b->'receipt'->>'snapshotId')::uuid);RAISE EXCEPTION 'later capacity did not block old operational use';EXCEPTION WHEN SQLSTATE 'P2671' THEN NULL;END;
  changed_target:=eogp.read_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,NULL,0);
  IF changed_target->'selected'->>'sourceState'<>'capacity_changed' OR (changed_target->'selected'->'proposal'->'projection'->'capacity'->>'overallCapacity')::integer<>5 THEN RAISE EXCEPTION 'capacity correction rewrote or hid historical copied ceilings';END IF;
  proposal:=eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL,(first_review->>'reviewId')::uuid,first_review->>'fingerprint',command_first,true);
  IF (proposal->>'createdNow')::boolean OR proposal->'receipt' IS DISTINCT FROM pin_a->'receipt' THEN RAISE EXCEPTION 'capacity correction broke original recovery';END IF;
  RAISE EXCEPTION 'Synthetic isolated capacity probe rollback' USING ERRCODE='Z2670';
 EXCEPTION WHEN SQLSTATE 'Z2670' THEN NULL;END;
 FOREACH retired_kind IN ARRAY ARRAY['venue_spaces','venues'] LOOP
  BEGIN
   retired_id:=CASE WHEN retired_kind='venues' THEN(venue->>'venueId')::uuid ELSE(room->>'spaceId')::uuid END;
   EXECUTE format('UPDATE eogp.%I SET status=''inactive'' WHERE organization_id=$1 AND id=$2',retired_kind) USING org,retired_id;
   BEGIN PERFORM eogp.assert_event_venue_snapshot_usable(org,(pin_b->'receipt'->>'snapshotId')::uuid);RAISE EXCEPTION 'inactive source remained operational';EXCEPTION WHEN SQLSTATE 'P2671' THEN NULL;END;
   changed_target:=eogp.read_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,NULL,0);
   IF changed_target->'selected'->>'sourceState'<>'source_unavailable' OR jsonb_array_length(changed_target->'selected'->'proposal'->'projection'->'document'->'objects')<>1 THEN RAISE EXCEPTION 'inactive source erased historical geometry';END IF;
   proposal:=eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL,(first_review->>'reviewId')::uuid,first_review->>'fingerprint',command_first,true);
   IF (proposal->>'createdNow')::boolean OR proposal->'receipt' IS DISTINCT FROM pin_a->'receipt' THEN RAISE EXCEPTION 'source inactivity broke original recovery';END IF;
   RAISE EXCEPTION 'Synthetic isolated source probe rollback' USING ERRCODE='Z2670';
  EXCEPTION WHEN SQLSTATE 'Z2670' THEN NULL;END;
 END LOOP;
 INSERT INTO eogp.event_allocation_revisions(id,organization_id,event_id,session_id,revision_number,event_venue_snapshot_id,created_by_membership_id)
 VALUES(allocation_id,org,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,1,(pin_b->'receipt'->>'snapshotId')::uuid,actor);
 BEGIN PERFORM eogp.review_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',(pin_b->'receipt'->>'approvalId')::uuid);RAISE EXCEPTION 'active allocation allowed pin replacement';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 proposal:=eogp.read_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,NULL,0);
 IF proposal->>'replacementBlockedReason'<>'active_allocation' OR (proposal->>'canAdopt')::boolean THEN RAISE EXCEPTION 'active allocation restriction absent from workspace';END IF;
 UPDATE eogp.event_allocation_revisions SET state='withdrawn' WHERE organization_id=org AND id=allocation_id;
 BEGIN PERFORM eogp.review_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',(pin_a->'receipt'->>'approvalId')::uuid);RAISE EXCEPTION 'stale pin review allowed';EXCEPTION WHEN SQLSTATE 'P2671' THEN NULL;END;
 proposal:=eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL,(first_review->>'reviewId')::uuid,first_review->>'fingerprint',command_first,true);
 IF (proposal->>'createdNow')::boolean IS DISTINCT FROM false OR proposal->'receipt' IS DISTINCT FROM pin_a->'receipt' THEN RAISE EXCEPTION 'historical recovery changed original receipt';END IF;
 BEGIN DELETE FROM eogp.event_session_spaces WHERE organization_id=org AND id=(pin_a->'receipt'->>'bindingId')::uuid;RAISE EXCEPTION 'old native binding deleted';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN INSERT INTO eogp.event_venue_snapshot_layers(organization_id,event_id,snapshot_id,source_layer_id,layer_code,layer_snapshot)
  SELECT organization_id,event_id,snapshot_id,source_layer_id,layer_code||'-extra',layer_snapshot FROM eogp.event_venue_snapshot_layers WHERE organization_id=org AND snapshot_id=(pin_b->'receipt'->>'snapshotId')::uuid;
  RAISE EXCEPTION 'sealed copy gained layer';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN UPDATE eogp.venue_snapshot_shares SET status='revoked',status_changed_by_membership_id=actor,status_change_reason_code='staff_withdrawal'
  WHERE organization_id=org AND id=(SELECT share_id FROM eogp.event_native_plan_approvals WHERE organization_id=org AND id=(pin_b->'receipt'->>'approvalId')::uuid);
  RAISE EXCEPTION 'legacy status update fabricated native withdrawal';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 INSERT INTO eogp.users(id,email,display_name) VALUES(source_account,'ci-source-manager-'||org||'@example.invalid','Synthetic venue-only manager');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(source_manager,org,source_account);
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_venue_id,granted_by_membership_id)
 VALUES(org,source_manager,source_role,'venue',(venue->>'venueId')::uuid,actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 VALUES(source_session,source_account,org,source_manager,encode(sha256(convert_to(source_session::text,'UTF8')),'hex'),repeat('4',64),clock_timestamp()+interval '1 hour');
 PERFORM set_config('app.actor_membership_id',source_manager::text,true);
 BEGIN PERFORM eogp.assert_native_event_plan_actor(org,source_manager,source_session,(a->>'eventId')::uuid);RAISE EXCEPTION 'source manager gained target event authority';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 proposal:=eogp.list_native_event_plan_source_approvals(org,source_manager,source_session,(draft->>'revisionId')::uuid,0);
 IF jsonb_array_length(proposal->'approvals')<>2 OR EXISTS(SELECT 1 FROM jsonb_array_elements(proposal->'approvals') r WHERE r->'target'<>'null'::jsonb)
  OR proposal::text LIKE '%Synthetic plan target%' OR proposal::text LIKE '%Synthetic session A%' OR proposal::text LIKE '%HIDDEN_PROVIDER%' THEN RAISE EXCEPTION 'venue-only usage list exposed target details';END IF;
 BEGIN PERFORM eogp.read_native_event_plan(org,source_manager,source_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,NULL,0);RAISE EXCEPTION 'venue-only manager read copied event plan';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 withdrawn:=eogp.withdraw_native_event_plan(org,source_manager,source_session,(pin_b->'receipt'->>'approvalId')::uuid,withdrawal_command,'Synthetic explicit source withdrawal',true);
 IF (withdrawn->>'createdNow')::boolean IS DISTINCT FROM true OR withdrawn->'receipt'->>'status'<>'withdrawn' OR (SELECT status FROM eogp.events WHERE organization_id=org AND id=(a->>'eventId')::uuid)<>'draft'
  OR(SELECT count(*) FROM eogp.event_venue_snapshots WHERE organization_id=org)<>2 OR(SELECT count(*) FROM eogp.event_session_spaces WHERE organization_id=org)<>2 THEN RAISE EXCEPTION 'source withdrawal cancelled/erased event planning facts';END IF;
 IF withdrawn->'receipt' ? 'eventTitle' OR withdrawn->'receipt' ? 'proposal' THEN RAISE EXCEPTION 'source-only withdrawal exposed target details';END IF;
 recovered_withdrawal:=eogp.withdraw_native_event_plan(org,source_manager,source_session,(pin_b->'receipt'->>'approvalId')::uuid,withdrawal_command,'Synthetic explicit source withdrawal',true);
 IF (recovered_withdrawal->>'createdNow')::boolean IS DISTINCT FROM false OR recovered_withdrawal->'receipt' IS DISTINCT FROM withdrawn->'receipt' THEN RAISE EXCEPTION 'withdrawal recovery changed receipt';END IF;
 BEGIN PERFORM eogp.withdraw_native_event_plan(org,source_manager,source_session,(pin_b->'receipt'->>'approvalId')::uuid,withdrawal_command,'Changed source withdrawal reason',true);RAISE EXCEPTION 'withdrawal command reused for changed meaning';EXCEPTION WHEN SQLSTATE 'P2672' THEN NULL;END;
 BEGIN PERFORM eogp.assert_event_venue_snapshot_usable(org,(pin_b->'receipt'->>'snapshotId')::uuid);RAISE EXCEPTION 'withdrawn source remained operational';EXCEPTION WHEN SQLSTATE 'P2671' THEN NULL;END;
 PERFORM set_config('app.actor_membership_id',actor::text,true);
 PERFORM eogp.assert_native_event_plan_graph(org,(pin_b->'receipt'->>'approvalId')::uuid);
 proposal:=eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL,(first_review->>'reviewId')::uuid,first_review->>'fingerprint',command_first,true);
 IF (proposal->>'createdNow')::boolean IS DISTINCT FROM false OR proposal->'receipt' IS DISTINCT FROM pin_a->'receipt' THEN RAISE EXCEPTION 'later source withdrawal broke original adoption recovery';END IF;
 -- Event-only staff may inspect retained approved copies without provider authority.
 UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=org AND membership_id=actor AND role_id=source_role;
 proposal:=eogp.read_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,NULL,0);
 IF proposal->'selected'->>'sourceState'<>'withdrawn' OR (proposal->'selected'->>'canWithdraw')::boolean OR (proposal->>'canAdopt')::boolean
  OR jsonb_array_length(proposal->'history')<>2 OR jsonb_array_length(proposal->'selected'->'objectBindings')<>1
  OR proposal->'selected'->'proposal' ? 'sourceLinks' OR proposal::text LIKE '%HIDDEN_PROVIDER%' OR proposal::text LIKE '%PRIVATE unselected%' THEN RAISE EXCEPTION 'event-only retained projection/privacy/state invalid';END IF;
 proposal:=eogp.read_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(pin_a->'receipt'->>'approvalId')::uuid,0);
 IF proposal->'selected'->>'sourceState'<>'superseded' OR proposal->'selected'->'proposal'->'projection'->'document'<>'null'::jsonb THEN RAISE EXCEPTION 'historical room-only copy changed';END IF;
 BEGIN PERFORM eogp.list_native_event_plan_source_approvals(org,actor,staff_session,(draft->>'revisionId')::uuid,0);RAISE EXCEPTION 'event-only staff read provider usage list';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 BEGIN PERFORM eogp.read_native_event_plan(org,actor,staff_session,(b->>'eventId')::uuid,(sb->>'sessionId')::uuid,NULL,0);RAISE EXCEPTION 'event-scoped read crossed target';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 UPDATE eogp.user_role_grants SET revoked_at=NULL WHERE organization_id=org AND membership_id=actor AND role_id=source_role;
 proposal:=eogp.list_native_event_plan_source_approvals(org,actor,staff_session,(draft->>'revisionId')::uuid,0);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(proposal->'approvals') r WHERE r->'target'->>'eventTitle' IS DISTINCT FROM 'Synthetic plan target A') THEN RAISE EXCEPTION 'dual scoped staff lost authorized target labels';END IF;
 SELECT count(*) INTO audits_before FROM eogp.audit_events WHERE organization_id=org;
 target:=eogp.read_native_event_plan_target(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,true);
 IF (target->>'guestRegistryEnabled')::boolean OR (target->>'sessionDetailsRevision')::integer<>1 OR target->>'eventStatus'<>'draft' THEN RAISE EXCEPTION 'target context invented modules or lifecycle';END IF;
 IF eogp.read_native_event_plan_target(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,false)<>target THEN RAISE EXCEPTION 'read context was unstable';END IF;
 IF (SELECT count(*) FROM eogp.audit_events WHERE organization_id=org)<>audits_before THEN RAISE EXCEPTION 'target read changed audit facts';END IF;
 BEGIN PERFORM eogp.read_native_event_plan_target(org,actor,staff_session,(a->>'eventId')::uuid,(sb->>'sessionId')::uuid,true);RAISE EXCEPTION 'session crossed event boundary';EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;END;
 PERFORM eogp.enable_event_guest_registry(org,(a->>'eventId')::uuid,actor);
 changed_target:=eogp.read_native_event_plan_target(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,true);
 IF NOT (changed_target->>'guestRegistryEnabled')::boolean OR changed_target->>'capabilitiesHash'=target->>'capabilitiesHash' THEN RAISE EXCEPTION 'module drift disappeared from review context';END IF;
 PERFORM eogp.update_organizer_event_session(org,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,actor,1,'Synthetic changed session','2030-01-01 10:00Z','2030-01-01 11:00Z');
 changed_target:=eogp.read_native_event_plan_target(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,true);
 IF (changed_target->>'sessionDetailsRevision')::integer<>2 OR changed_target->>'sessionTitle'<>'Synthetic changed session' THEN RAISE EXCEPTION 'session revision drift disappeared';END IF;
 UPDATE eogp.events SET status='completed' WHERE organization_id=org AND id=(a->>'eventId')::uuid;
 UPDATE eogp.event_sessions SET status='completed' WHERE organization_id=org AND id=(sa->>'sessionId')::uuid;
 proposal:=eogp.adopt_native_event_plan(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,(draft->>'revisionId')::uuid,(capacity_saved->>'confirmationId')::uuid,'{}','zone',NULL,(first_review->>'reviewId')::uuid,first_review->>'fingerprint',command_first,true);
 IF (proposal->>'createdNow')::boolean OR proposal->'receipt' IS DISTINCT FROM pin_a->'receipt' THEN RAISE EXCEPTION 'closed event broke original adoption recovery';END IF;
 PERFORM eogp.read_native_event_plan_target(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,false);
 BEGIN PERFORM eogp.read_native_event_plan_target(org,actor,staff_session,(a->>'eventId')::uuid,(sa->>'sessionId')::uuid,true);RAISE EXCEPTION 'closed context accepted a fresh planning effect';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 UPDATE eogp.events SET status='draft' WHERE organization_id=org AND id=(a->>'eventId')::uuid;
 UPDATE eogp.event_sessions SET status='planned' WHERE organization_id=org AND id=(sa->>'sessionId')::uuid;
 UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '50 milliseconds' WHERE id=event_grant;
 PERFORM pg_sleep(0.08);
 BEGIN PERFORM eogp.assert_native_event_plan_actor(org,actor,staff_session,(a->>'eventId')::uuid);RAISE EXCEPTION 'expired event permission authorized';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=event_grant;
 UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '50 milliseconds' WHERE id=staff_session;
 PERFORM pg_sleep(0.08);
 BEGIN PERFORM eogp.assert_native_event_plan_actor(org,actor,staff_session,(a->>'eventId')::uuid);RAISE EXCEPTION 'expired session authorized';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour',revoked_at=clock_timestamp() WHERE id=staff_session;
 BEGIN PERFORM eogp.assert_native_event_plan_actor(org,actor,staff_session,(a->>'eventId')::uuid);RAISE EXCEPTION 'revoked session authorized';EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 UPDATE eogp.user_sessions SET revoked_at=NULL WHERE id=staff_session;
 INSERT INTO ci_native_plan_fixture(value) VALUES(jsonb_build_object('org',org,'actor',actor,'staffSession',staff_session,'event',a->'eventId','eventSession',sa->'sessionId',
  'revision',draft->'revisionId','capacity',capacity_saved->'confirmationId','layer',selected_layer,'approval',pin_b->'receipt'->'approvalId','eventGrant',event_grant,'sourceManager',source_manager));
END;
$test$;
ROLLBACK;
