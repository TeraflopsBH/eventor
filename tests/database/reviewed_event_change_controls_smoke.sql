\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
-- Force a session boundary to cross inside the existing command, after review
-- validation, so the wrapper must roll back effects/audits/outbox atomically.
CREATE FUNCTION eogp.ci_review_session_boundary() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
 IF NEW.status='cancelled' AND OLD.status<>'cancelled' AND OLD.code='CI_REVIEW_BOUNDARY' THEN
  PERFORM pg_sleep(greatest(0,extract(epoch FROM OLD.starts_at-clock_timestamp()))+0.05);
 END IF;RETURN NEW;
END;
$f$;
CREATE TRIGGER ci_review_session_boundary BEFORE UPDATE ON eogp.event_sessions FOR EACH ROW EXECUTE FUNCTION eogp.ci_review_session_boundary();
DO $test$
DECLARE
 org constant uuid:='10000000-0000-0000-0000-00000000000a';creator uuid:=gen_random_uuid();approver uuid:=gen_random_uuid();reader uuid:=gen_random_uuid();
 creator_role uuid:=gen_random_uuid();approver_role uuid:=gen_random_uuid();reader_role uuid:=gen_random_uuid();
 ev uuid:=gen_random_uuid();other_event uuid:=gen_random_uuid();future_session uuid:=gen_random_uuid();past_session uuid:=gen_random_uuid();
 req uuid;other_req uuid;w jsonb;review jsonb;result jsonb;original_approval timestamptz;
 cipher bytea:=decode('455631'||repeat('00',28),'hex')||convert_to('PRIVATE-REVIEWED-CHANGE-CANARY','UTF8');
 before_event jsonb;boundary timestamptz;
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',creator::text,true);
 FOR n IN 1..3 LOOP
  DECLARE member uuid:=CASE n WHEN 1 THEN creator WHEN 2 THEN approver ELSE reader END;u uuid:=gen_random_uuid();
  BEGIN
   INSERT INTO eogp.users(id,email,display_name,status) VALUES(u,'reviewed-change-'||u||'@example.invalid',CASE n WHEN 2 THEN 'Synthetic approver' ELSE 'Synthetic requester' END,'active');
   INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(member,org,u,'active');
  END;
 END LOOP;
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(creator_role,org,'CI-REV-'||creator_role,'Synthetic requester role','event'),(approver_role,org,'CI-REV-'||approver_role,'Synthetic approver role','event'),(reader_role,org,'CI-REV-'||reader_role,'Synthetic read role','event');
 INSERT INTO eogp.role_permissions VALUES(org,creator_role,'event.manage'),(org,creator_role,'event.cancellation.initiate'),(org,creator_role,'event.postponement.manage'),
 (org,approver_role,'event.manage'),(org,approver_role,'event.cancellation.approve'),(org,approver_role,'event.cancellation.preview'),(org,approver_role,'event.cancellation.execute'),(org,reader_role,'event.manage');
 INSERT INTO eogp.events(id,organization_id,event_code,title,status,created_by_membership_id) VALUES(ev,org,'CI-REV-'||ev,'Synthetic reviewed event','planned',creator),(other_event,org,'CI-REV-'||other_event,'Synthetic withdrawal event','planned',creator);
 INSERT INTO eogp.event_schedule_revisions(organization_id,event_id,revision_number,schedule_kind,starts_at,ends_at,timezone_name,venue_summary,schedule_snapshot,created_by_membership_id)
 VALUES(org,ev,1,'original',clock_timestamp()-interval '1 day',clock_timestamp()+interval '365 days','Europe/Sarajevo','{"private":"PRIVATE-REVIEWED-CHANGE-CANARY"}','{}',creator);
 INSERT INTO eogp.event_sessions(id,organization_id,event_id,code,title,starts_at,ends_at,status)
 VALUES(future_session,org,ev,'CI_REVIEW_FUTURE','Synthetic future session',clock_timestamp()+interval '1 day',clock_timestamp()+interval '2 days','scheduled'),(past_session,org,ev,'CI_REVIEW_PAST','Synthetic completed session',clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour','completed');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id)
 SELECT org,m,r,'event',e,creator FROM(VALUES(creator,creator_role),(approver,approver_role),(reader,reader_role)) members(m,r) CROSS JOIN(VALUES(ev),(other_event)) events(e);
 req:=(eogp.submit_event_change_request(org,ev,creator,'cancel',1,'synthetic_review',cipher,'Synthetic public cancellation',NULL)->>'changeRequestId')::uuid;
 PERFORM set_config('app.actor_membership_id',reader::text,true);
 BEGIN PERFORM eogp.read_event_change_private_reason(org,ev,reader,req,'cancel');RAISE EXCEPTION 'generic event reader read private explanation';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.actor_membership_id',approver::text,true);
 PERFORM eogp.decide_event_change_request(org,req,approver,'approved','Synthetic reviewed approval.');
 IF eogp.read_event_change_private_reason(org,ev,approver,req,'cancel')->>'internalReasonCiphertextHex'<>encode(cipher,'hex') THEN RAISE EXCEPTION 'authorized explanation unavailable';END IF;
 review:=eogp.read_event_change_execution_review(org,ev,approver,req,'cancel');
 IF review->>'futureSessionsToCancel'<>'1' OR review->>'reviewFingerprint'!~'^[0-9a-f]{64}$' OR review->>'canExecute'<>'true' OR strpos(review::text,'PRIVATE-REVIEWED-CHANGE-CANARY')>0 OR review?'fingerprintData' OR review?'eligibleSessionIds' THEN RAISE EXCEPTION 'execution review projection invalid';END IF;
 SELECT to_jsonb(e) INTO before_event FROM eogp.events e WHERE organization_id=org AND id=ev;
 UPDATE eogp.event_sessions SET title='Synthetic changed session',details_revision=details_revision+1 WHERE organization_id=org AND id=future_session;
 BEGIN PERFORM eogp.execute_reviewed_event_change(org,ev,approver,req,'cancel',1,review->>'reviewFingerprint',false);RAISE EXCEPTION 'stale session review executed';EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 IF EXISTS(SELECT 1 FROM eogp.event_decisions WHERE organization_id=org AND event_id=ev) THEN RAISE EXCEPTION 'stale preview left a decision';END IF;
 -- A late clock crossing inside the existing execution must roll back every effect.
 boundary:=clock_timestamp()+interval '2 seconds';
 UPDATE eogp.event_sessions SET code='CI_REVIEW_BOUNDARY',starts_at=boundary,details_revision=details_revision+1 WHERE organization_id=org AND id=future_session;
 review:=eogp.read_event_change_execution_review(org,ev,approver,req,'cancel');
 BEGIN PERFORM eogp.execute_reviewed_event_change(org,ev,approver,req,'cancel',1,review->>'reviewFingerprint',true);RAISE EXCEPTION 'clock-crossed execution committed';EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 IF (SELECT to_jsonb(e) FROM eogp.events e WHERE organization_id=org AND id=ev) IS DISTINCT FROM before_event
 OR EXISTS(SELECT 1 FROM eogp.event_decisions WHERE organization_id=org AND event_id=ev)
 OR EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=org AND aggregate_id=ev AND topic='event.change.notification_requested')
 OR (SELECT status FROM eogp.event_change_requests WHERE organization_id=org AND id=req)<>'approved'
 OR (SELECT status FROM eogp.event_sessions WHERE organization_id=org AND id=future_session)<>'scheduled' THEN RAISE EXCEPTION 'clock crossing left partial changes';END IF;
 review:=eogp.read_event_change_execution_review(org,ev,approver,req,'cancel');
 IF review->>'futureSessionsToCancel'<>'0' THEN RAISE EXCEPTION 'fresh review ignored clock crossing';END IF;
 result:=eogp.execute_reviewed_event_change(org,ev,approver,req,'cancel',1,review->>'reviewFingerprint',false);
 IF result->>'status'<>'cancelled' OR result->>'notificationState'<>'not_requested' OR (SELECT status FROM eogp.event_sessions WHERE id=past_session)<>'completed' THEN RAISE EXCEPTION 'reviewed execution changed preserved history';END IF;
 BEGIN PERFORM eogp.withdraw_event_change_request(org,ev,approver,req,'cancel','approved',cipher);RAISE EXCEPTION 'executed change was withdrawn';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 -- A current approver can retire an approved stale request when its creator loses rights.
 PERFORM set_config('app.actor_membership_id',creator::text,true);
 other_req:=(eogp.submit_event_change_request(org,other_event,creator,'cancel',1,'synthetic_withdrawal',NULL,NULL,NULL)->>'changeRequestId')::uuid;
 PERFORM set_config('app.actor_membership_id',approver::text,true);
 PERFORM eogp.decide_event_change_request(org,other_req,approver,'approved','Synthetic approval retained after withdrawal.');
 SELECT resolved_at INTO original_approval FROM eogp.event_change_requests WHERE organization_id=org AND id=other_req;
 UPDATE eogp.events SET current_revision=current_revision+1 WHERE organization_id=org AND id=other_event;
 DELETE FROM eogp.role_permissions WHERE organization_id=org AND role_id=creator_role AND permission_code='event.cancellation.initiate';
 PERFORM set_config('app.actor_membership_id',creator::text,true);
 BEGIN PERFORM eogp.withdraw_event_change_request(org,other_event,creator,other_req,'cancel','approved',cipher);RAISE EXCEPTION 'former initiation rights permitted withdrawal';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.actor_membership_id',reader::text,true);
 BEGIN PERFORM eogp.withdraw_event_change_request(org,other_event,reader,other_req,'cancel','approved',cipher);RAISE EXCEPTION 'generic event management withdrew request';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.actor_membership_id',approver::text,true);
 BEGIN PERFORM eogp.withdraw_event_change_request(org,other_event,approver,other_req,'cancel','submitted',cipher);RAISE EXCEPTION 'unreviewed approval transition accepted';EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 w:=eogp.withdraw_event_change_request(org,other_event,approver,other_req,'cancel','approved',cipher);
 IF w->>'status'<>'withdrawn' OR (SELECT status FROM eogp.events WHERE id=other_event)<>'planned' OR (SELECT current_revision FROM eogp.events WHERE id=other_event)<>2
 OR (SELECT count(*) FROM eogp.event_change_approval_decisions WHERE organization_id=org AND change_request_id=other_req)<>1
 OR (SELECT previous_resolved_at FROM eogp.event_change_withdrawals WHERE organization_id=org AND change_request_id=other_req) IS DISTINCT FROM original_approval THEN RAISE EXCEPTION 'withdrawal changed event or erased approval';END IF;
 result:=eogp.read_event_change_withdrawal(org,other_event,approver,other_req,'cancel');
 IF result->>'recordedByDisplayName'<>'Synthetic approver' OR result->>'reasonCiphertextHex'<>encode(cipher,'hex') THEN RAISE EXCEPTION 'withdrawal attribution/reason not retained';END IF;
 BEGIN UPDATE eogp.event_change_withdrawals SET previous_status='submitted' WHERE organization_id=org AND change_request_id=other_req;RAISE EXCEPTION 'withdrawal history update accepted';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN DELETE FROM eogp.event_change_withdrawals WHERE organization_id=org AND change_request_id=other_req;RAISE EXCEPTION 'withdrawal history deletion accepted';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 IF has_table_privilege('eventor_runtime','eogp.event_change_withdrawals','SELECT') OR has_table_privilege('eventor_runtime','eogp.event_change_withdrawals','INSERT') THEN RAISE EXCEPTION 'raw runtime withdrawal access';END IF;
 -- The reviewed date-only path cannot fabricate an original schedule or accept
 -- changed venue information merely because a legacy command accepts JSON.
 PERFORM set_config('app.actor_membership_id',creator::text,true);
 other_req:=(eogp.submit_event_change_request(org,other_event,creator,'reschedule',2,'synthetic_date',NULL,NULL,
  '{"startsAt":"2099-08-03T08:00:00Z","endsAt":"2099-08-03T10:00:00Z","timezone":"Europe/Sarajevo","venueSummary":{}}')->>'changeRequestId')::uuid;
 PERFORM eogp.decide_event_change_request(org,other_req,creator,'approved','Synthetic date review');
 review:=eogp.read_event_change_execution_review(org,other_event,creator,other_req,'reschedule');
 IF review->>'requiresScheduleRecovery'<>'true' OR review->>'canExecute'<>'false' OR review->'originalSchedule'<>'null'::jsonb THEN RAISE EXCEPTION 'legacy fallback fabricated an original schedule';END IF;
 BEGIN PERFORM eogp.execute_reviewed_event_change(org,other_event,creator,other_req,'reschedule',2,review->>'reviewFingerprint',false);RAISE EXCEPTION 'legacy ambiguous schedule executed';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 PERFORM eogp.withdraw_event_change_request(org,other_event,creator,other_req,'reschedule','approved',cipher);
 INSERT INTO eogp.event_schedule_revisions(organization_id,event_id,revision_number,schedule_kind,starts_at,ends_at,timezone_name,venue_summary,schedule_snapshot,created_by_membership_id)
 VALUES(org,other_event,2,'original','2099-01-03T08:00:00Z','2099-01-03T10:00:00Z','Europe/Sarajevo','{"synthetic":"current"}','{}',creator);
 other_req:=(eogp.submit_event_change_request(org,other_event,creator,'reschedule',2,'synthetic_location',NULL,NULL,
  '{"startsAt":"2099-08-03T08:00:00Z","endsAt":"2099-08-03T10:00:00Z","timezone":"Europe/Sarajevo","venueSummary":{"synthetic":"changed"}}')->>'changeRequestId')::uuid;
 PERFORM eogp.decide_event_change_request(org,other_req,creator,'approved','Synthetic location review');
 review:=eogp.read_event_change_execution_review(org,other_event,creator,other_req,'reschedule');
 IF review->>'venueInformationRetained'<>'false' OR review->>'canExecute'<>'false' THEN RAISE EXCEPTION 'changed location was treated as date-only';END IF;
 BEGIN PERFORM eogp.execute_reviewed_event_change(org,other_event,creator,other_req,'reschedule',2,review->>'reviewFingerprint',false);RAISE EXCEPTION 'unreviewed location executed';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 PERFORM eogp.withdraw_event_change_request(org,other_event,creator,other_req,'reschedule','approved',cipher);
 other_req:=(eogp.submit_event_change_request(org,other_event,creator,'reschedule',2,'synthetic_date',NULL,NULL,
  '{"startsAt":"2099-08-03T08:00:00Z","endsAt":"2099-08-03T10:00:00Z","timezone":"Europe/Sarajevo","venueSummary":{"synthetic":"current"},"materialChange":true,"reconfirmationPolicy":"accepted_tentative"}')->>'changeRequestId')::uuid;
 PERFORM eogp.decide_event_change_request(org,other_req,creator,'approved','Synthetic date-only approval');
 review:=eogp.read_event_change_execution_review(org,other_event,creator,other_req,'reschedule');
 IF review->>'canExecute'<>'true' OR review#>>'{replacementSchedule,reconfirmationPolicy}'<>'accepted_tentative' THEN RAISE EXCEPTION 'date-only review lost policy metadata';END IF;
 result:=eogp.execute_reviewed_event_change(org,other_event,creator,other_req,'reschedule',2,review->>'reviewFingerprint',false);
 IF result->>'status'<>'scheduled' THEN RAISE EXCEPTION 'reviewed date-only rescheduling failed';END IF;
END;
$test$;
ROLLBACK;
\echo 'Reviewed execution rejects stale/clock-crossed effects atomically; scoped withdrawals preserve approvals and immutable reasons.'
