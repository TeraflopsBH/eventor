\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE
 org constant uuid:='10000000-0000-0000-0000-00000000000a';actor constant uuid:='30000000-0000-0000-0000-00000000000a';
 event uuid:=gen_random_uuid();other_event uuid:=gen_random_uuid();receipt uuid:=gen_random_uuid();other_receipt uuid:=gen_random_uuid();legacy uuid:=gen_random_uuid();
 role_id uuid:=gen_random_uuid();request uuid;other_request uuid;decision uuid;other_decision uuid;review jsonb;result jsonb;before_event jsonb;before_ack timestamptz;
 private_cipher bytea:=decode('455631'||repeat('00',28),'hex')||convert_to('PRIVATE-COMPLETION-CANARY','UTF8');
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.events(id,organization_id,event_code,title,status,created_by_membership_id)
 VALUES(event,org,'CI-COMPLETION-'||event,'Synthetic completion event','planned',actor),(other_event,org,'CI-COMPLETION-'||other_event,'Synthetic other completion event','planned',actor);
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CI-COMPLETION-'||role_id,'Synthetic completion role','event');
 INSERT INTO eogp.role_permissions SELECT org,role_id,code FROM unnest(ARRAY['event.manage','event.cancellation.initiate','event.cancellation.approve','event.cancellation.execute','event.postponement.manage']) code;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id)
 SELECT org,actor,role_id,'event',e,actor FROM unnest(ARRAY[event,other_event]) e;
 INSERT INTO eogp.event_disruption_resolutions(id,organization_id,event_id,source_provider_organization_id,source_booking_notice_id,source_notice_snapshot)
 VALUES(receipt,org,event,org,gen_random_uuid(),'{"snapshotVersion":1,"publicSummary":"Synthetic public disruption","private":"PRIVATE-COMPLETION-CANARY"}'),
 (other_receipt,org,other_event,org,gen_random_uuid(),'{"snapshotVersion":1,"publicSummary":"Synthetic other disruption"}');
 review:=eogp.read_event_disruption_completion(org,event,actor,receipt,0);
 IF jsonb_array_length(review->'decisions')<>0 OR review->'completion'<>'null'::jsonb THEN RAISE EXCEPTION 'unexecuted response was given completion evidence';END IF;
 request:=(eogp.submit_event_change_request(org,event,actor,'postpone',1,'synthetic_disruption',private_cipher,'Synthetic public postponement',NULL)->>'changeRequestId')::uuid;
 PERFORM eogp.decide_event_change_request(org,request,actor,'approved','PRIVATE-COMPLETION-CANARY');
 review:=eogp.read_event_disruption_completion(org,event,actor,receipt,0);
 IF jsonb_array_length(review->'decisions')<>0 THEN RAISE EXCEPTION 'approval was treated as executed evidence';END IF;
 result:=eogp.execute_event_change_request(org,request,actor,1,NULL,false,ARRAY[]::uuid[]);decision:=(result->>'eventDecisionId')::uuid;
 other_request:=(eogp.submit_event_change_request(org,other_event,actor,'cancel',1,'synthetic_disruption',NULL,NULL,NULL)->>'changeRequestId')::uuid;
 PERFORM eogp.decide_event_change_request(org,other_request,actor,'approved','Synthetic cancellation approval');
 other_decision:=(eogp.execute_event_change_request(org,other_request,actor,1,NULL,false,ARRAY[]::uuid[])->>'eventDecisionId')::uuid;
 review:=eogp.read_event_disruption_completion(org,event,actor,receipt,0);
 IF jsonb_array_length(review->'decisions')<>1 OR review#>>'{decisions,0,decision,decisionId}'<>decision::text OR review::text LIKE '%PRIVATE-COMPLETION-CANARY%'
  OR review#>>'{decisions,0,resolutionKind}'<>'postpone' THEN RAISE EXCEPTION 'unsafe or incorrect completion selection';END IF;
 BEGIN PERFORM eogp.record_event_disruption_completion(org,event,actor,receipt,0,other_decision,review#>>'{decisions,0,reviewFingerprint}');RAISE EXCEPTION 'other event evidence accepted';EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;END;
 PERFORM eogp.record_event_disruption_response_plan(org,event,actor,receipt,0,'relocate');
 BEGIN PERFORM eogp.record_event_disruption_completion(org,event,actor,receipt,0,decision,review#>>'{decisions,0,reviewFingerprint}');RAISE EXCEPTION 'changed response plan accepted';EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 review:=eogp.read_event_disruption_completion(org,event,actor,receipt,0);
 UPDATE eogp.events SET details_revision=details_revision+1 WHERE organization_id=org AND id=event;
 BEGIN PERFORM eogp.record_event_disruption_completion(org,event,actor,receipt,1,decision,review#>>'{decisions,0,reviewFingerprint}');RAISE EXCEPTION 'changed event context accepted';EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 IF EXISTS(SELECT 1 FROM eogp.event_disruption_completion_evidence WHERE organization_id=org AND receipt_id=receipt) THEN RAISE EXCEPTION 'stale review left partial evidence';END IF;
 review:=eogp.read_event_disruption_completion(org,event,actor,receipt,0);
 SELECT to_jsonb(e) INTO before_event FROM eogp.events e WHERE organization_id=org AND id=event;
 result:=eogp.record_event_disruption_completion(org,event,actor,receipt,1,decision,review#>>'{decisions,0,reviewFingerprint}');
 IF result->>'status'<>'resolved' OR result->>'resolutionKind'<>'postpone' THEN RAISE EXCEPTION 'actual outcome was not recorded';END IF;
 IF (SELECT to_jsonb(e) FROM eogp.events e WHERE organization_id=org AND id=event) IS DISTINCT FROM before_event THEN RAISE EXCEPTION 'completion changed actual event facts';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.event_disruption_completion_evidence WHERE organization_id=org AND receipt_id=receipt AND previous_resolution_kind='relocate' AND previous_status='in_progress' AND response_plan_revision=1)
  OR (SELECT count(*) FROM eogp.event_disruption_response_plans WHERE organization_id=org AND receipt_id=receipt)<>1
  OR (SELECT acknowledged_at FROM eogp.event_disruption_resolutions WHERE organization_id=org AND id=receipt) IS NOT NULL THEN RAISE EXCEPTION 'completion rewrote intention or invented acknowledgement';END IF;
 BEGIN PERFORM eogp.record_event_disruption_completion(org,event,actor,receipt,1,decision,review#>>'{decisions,0,reviewFingerprint}');RAISE EXCEPTION 'second completion accepted';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN UPDATE eogp.event_disruption_resolutions SET status='in_progress' WHERE organization_id=org AND id=receipt;RAISE EXCEPTION 'completed response reopened';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN UPDATE eogp.event_disruption_completion_evidence SET previous_resolution_kind='unresolved' WHERE organization_id=org AND receipt_id=receipt;RAISE EXCEPTION 'completion evidence changed';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN DELETE FROM eogp.event_disruption_completion_evidence WHERE organization_id=org AND receipt_id=receipt;RAISE EXCEPTION 'completion evidence deleted';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 PERFORM eogp.acknowledge_event_disruption(org,receipt,actor);
 SELECT acknowledged_at INTO before_ack FROM eogp.event_disruption_resolutions WHERE organization_id=org AND id=receipt;
 PERFORM eogp.acknowledge_event_disruption(org,receipt,actor);
 IF before_ack IS NULL OR (SELECT acknowledged_at FROM eogp.event_disruption_resolutions WHERE organization_id=org AND id=receipt) IS DISTINCT FROM before_ack
  OR (SELECT status FROM eogp.event_disruption_resolutions WHERE organization_id=org AND id=receipt)<>'resolved' THEN RAISE EXCEPTION 'acknowledgement regressed completion';END IF;
 review:=eogp.read_event_disruption_completion(org,event,actor,receipt,0);
 IF review->>'canRecordCompletion'<>'false' OR jsonb_array_length(review->'decisions')<>0 OR review#>>'{completion,decision,decisionId}'<>decision::text OR review::text LIKE '%PRIVATE-COMPLETION-CANARY%' THEN RAISE EXCEPTION 'completed safe evidence history incorrect';END IF;
 -- Completion may explicitly record an actual outcome without inventing a prior plan.
 review:=eogp.read_event_disruption_completion(org,other_event,actor,other_receipt,0);
 result:=eogp.record_event_disruption_completion(org,other_event,actor,other_receipt,0,other_decision,review#>>'{decisions,0,reviewFingerprint}');
 IF result->>'resolutionKind'<>'cancel_event' OR (SELECT response_plan_revision FROM eogp.event_disruption_completion_evidence WHERE organization_id=org AND receipt_id=other_receipt) IS NOT NULL
  OR EXISTS(SELECT 1 FROM eogp.event_disruption_response_plans WHERE organization_id=org AND receipt_id=other_receipt) THEN RAISE EXCEPTION 'completion fabricated a prior plan';END IF;
 -- Preserve a legacy terminal projection without manufacturing decision proof.
 INSERT INTO eogp.event_disruption_resolutions(id,organization_id,event_id,source_provider_organization_id,source_booking_notice_id,source_notice_snapshot,status,resolved_by_membership_id,resolved_at)
 VALUES(legacy,org,event,org,gen_random_uuid(),'{}','resolved',actor,clock_timestamp());
 review:=eogp.read_event_disruption_completion(org,event,actor,legacy,0);
 IF review->'completion'<>'null'::jsonb OR review->>'canRecordCompletion'<>'false' THEN RAISE EXCEPTION 'legacy terminal projection was backfilled with invented evidence';END IF;
 BEGIN PERFORM eogp.read_event_disruption_completion(org,event,actor,receipt,100001);RAISE EXCEPTION 'unbounded page allowed';EXCEPTION WHEN SQLSTATE '22023' THEN NULL;END;
 IF has_table_privilege('eventor_runtime','eogp.event_disruption_completion_evidence','SELECT')
  OR has_function_privilege('eventor_runtime','eogp.event_disruption_completion_fingerprint(uuid,uuid,uuid,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'private evidence table/helper exposed';END IF;
END;
$test$;
ROLLBACK;
\echo 'Completion links executed same-event evidence without changing event facts, plans or acknowledgement; stale reviews and immutable history enforced.'
