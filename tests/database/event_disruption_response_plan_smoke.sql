\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE
 org constant uuid:='10000000-0000-0000-0000-00000000000a';booking constant uuid:='f0000000-0000-0000-0000-00000000000a';
 actor uuid:=gen_random_uuid();identity uuid:=gen_random_uuid();v_role uuid:=gen_random_uuid();exact_role uuid:=gen_random_uuid();
 ev uuid:=gen_random_uuid();other_event uuid:=gen_random_uuid();source_id uuid:=gen_random_uuid();receipt uuid;link_id uuid;ack timestamptz;
 r jsonb;history jsonb;before_event jsonb;before_booking jsonb;count_before bigint;
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(identity,'response-plan-'||identity||'@example.invalid','Synthetic response operator','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,org,identity,'active');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(v_role,org,'CI-RESPONSE-'||v_role,'Synthetic source manager','organization'),(exact_role,org,'CI-RESPONSE-'||exact_role,'Synthetic exact event manager','event');
 INSERT INTO eogp.role_permissions VALUES(org,v_role,'booking.manage'),(org,v_role,'event.manage'),(org,exact_role,'event.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,v_role,'organization',actor);
 INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES(ev,org,'CI-RESPONSE-'||ev,'Synthetic response event',actor),(other_event,org,'CI-RESPONSE-'||other_event,'Synthetic unrelated event',actor);
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES(org,actor,exact_role,'event',ev,actor);
 INSERT INTO eogp.booking_disruption_notices(id,organization_id,booking_id,notice_code,reason_category,public_summary,operational_summary,issued_by_membership_id)
 VALUES(source_id,org,booking,'CI-RESPONSE','synthetic_disruption','Synthetic public context','PRIVATE-RESPONSE-CANARY',actor);
 link_id:=(eogp.create_event_booking_link(org,ev,actor,org,booking,NULL,'venue_for_event')->>'linkId')::uuid;
 r:=eogp.publish_local_event_disruption(org,ev,actor,booking,source_id);receipt:=(r->>'noticeId')::uuid;
 IF (r->>'responsePlanRevision')::integer<>0 THEN RAISE EXCEPTION 'new receipt has a response plan';END IF;
 SELECT to_jsonb(e) INTO before_event FROM eogp.events e WHERE organization_id=org AND id=ev;
 SELECT to_jsonb(b) INTO before_booking FROM eogp.booking_records b WHERE organization_id=org AND id=booking;
 -- A pre-migration progress/kind projection is retained as observed prior state,
 -- without inventing its original actor, time or a legacy plan action.
 UPDATE eogp.event_disruption_resolutions SET status='in_progress',resolution_kind='amend_booking' WHERE organization_id=org AND id=receipt;
 history:=eogp.list_event_disruption_response_plans(org,ev,actor,receipt,0);
 IF jsonb_array_length(history->'plans')<>0 OR history#>>'{receipt,status}'<>'in_progress' THEN RAISE EXCEPTION 'history read changed intent or acknowledgement';END IF;
 r:=eogp.record_event_disruption_response_plan(org,ev,actor,receipt,0,'postpone');
 IF r->>'status'<>'in_progress' OR r->>'resolutionKind'<>'postpone' OR r->>'responsePlanRevision'<>'1' OR r->>'acknowledgedAt' IS NOT NULL THEN RAISE EXCEPTION 'plan applied a decision or implicit acknowledgement';END IF;
 IF (SELECT previous_resolution_kind FROM eogp.event_disruption_response_plans WHERE organization_id=org AND receipt_id=receipt AND revision=1)<>'amend_booking' THEN RAISE EXCEPTION 'legacy response projection was overwritten without retained meaning';END IF;
 BEGIN
  PERFORM eogp.record_event_disruption_response_plan(org,ev,actor,receipt,0,'cancel_event');
  RAISE EXCEPTION 'stale plan overwrote current response';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 IF (SELECT count(*) FROM eogp.event_disruption_response_plans WHERE organization_id=org AND receipt_id=receipt)<>1 THEN RAISE EXCEPTION 'stale plan left history';END IF;
 r:=eogp.acknowledge_event_disruption(org,receipt,actor);ack:=(r->>'acknowledgedAt')::timestamptz;
 IF ack IS NULL OR r->>'status'<>'in_progress' OR r->>'responsePlanRevision'<>'1' THEN RAISE EXCEPTION 'acknowledgement missing or rewound planning';END IF;
 IF eogp.acknowledge_event_disruption(org,receipt,actor) IS DISTINCT FROM r THEN RAISE EXCEPTION 'acknowledgement replay changed first stamp';END IF;
 IF (SELECT count(*) FROM eogp.audit_events WHERE organization_id=org AND aggregate_id=receipt AND action='event.disruption_notice.acknowledged')<>1 THEN RAISE EXCEPTION 'duplicate acknowledgement audit';END IF;
 -- Event history and planning survive source authority/association ending.
 PERFORM eogp.end_event_booking_link(org,ev,actor,link_id);
 DELETE FROM eogp.user_role_grants WHERE organization_id=org AND membership_id=actor AND role_id=v_role;
 r:=eogp.record_event_disruption_response_plan(org,ev,actor,receipt,1,'relocate');
 IF r->>'responsePlanRevision'<>'2' OR (r->>'acknowledgedAt')::timestamptz IS DISTINCT FROM ack THEN RAISE EXCEPTION 'revision or first acknowledgement lost';END IF;
 BEGIN
  PERFORM eogp.list_event_disruption_response_plans(org,other_event,actor,gen_random_uuid(),0);
  RAISE EXCEPTION 'unauthorized event lookup permitted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM eogp.record_event_disruption_response_plan(org,ev,gen_random_uuid(),receipt,2,'cancel_event');
  RAISE EXCEPTION 'actor impersonation permitted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  UPDATE eogp.event_disruption_response_plans SET resolution_kind='cancel_event' WHERE organization_id=org AND receipt_id=receipt;
  RAISE EXCEPTION 'plan history update accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN
  DELETE FROM eogp.event_disruption_response_plans WHERE organization_id=org AND receipt_id=receipt;
  RAISE EXCEPTION 'plan history delete accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 FOR n IN 2..51 LOOP PERFORM eogp.record_event_disruption_response_plan(org,ev,actor,receipt,n,'unresolved');END LOOP;
 history:=eogp.list_event_disruption_response_plans(org,ev,actor,receipt,0);
 IF jsonb_array_length(history->'plans')<>50 OR history->>'nextOffset'<>'50' OR history#>>'{plans,0,revision}'<>'52' OR strpos(history::text,'PRIVATE-RESPONSE-CANARY')>0 THEN RAISE EXCEPTION 'history bounds/order/privacy failed';END IF;
 history:=eogp.list_event_disruption_response_plans(org,ev,actor,receipt,50);
 IF jsonb_array_length(history->'plans')<>2 OR history->>'nextOffset' IS NOT NULL OR history#>>'{plans,1,resolutionKind}'<>'postpone' THEN RAISE EXCEPTION 'original response history lost';END IF;
 UPDATE eogp.event_disruption_resolutions SET status='resolved',resolved_at=clock_timestamp(),resolved_by_membership_id=actor WHERE organization_id=org AND id=receipt;
 BEGIN
  PERFORM eogp.record_event_disruption_response_plan(org,ev,actor,receipt,52,'cancel_event');
  RAISE EXCEPTION 'terminal receipt reopened';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 IF (SELECT to_jsonb(e) FROM eogp.events e WHERE organization_id=org AND id=ev) IS DISTINCT FROM before_event OR (SELECT to_jsonb(b) FROM eogp.booking_records b WHERE organization_id=org AND id=booking) IS DISTINCT FROM before_booking THEN RAISE EXCEPTION 'planning changed event or booking';END IF;
 IF has_table_privilege('eventor_runtime','eogp.event_disruption_response_plans','SELECT') OR has_table_privilege('eventor_runtime','eogp.event_disruption_response_plans','INSERT') THEN RAISE EXCEPTION 'raw runtime plan access';END IF;
 DELETE FROM eogp.user_role_grants WHERE organization_id=org AND membership_id=actor;
 BEGIN
  PERFORM eogp.list_event_disruption_response_plans(org,ev,actor,receipt,0);
  RAISE EXCEPTION 'revoked event authority read history';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END;
$test$;
ROLLBACK;
\echo 'Explicit response plans retain history, independent acknowledgement and current exact event authority.'
