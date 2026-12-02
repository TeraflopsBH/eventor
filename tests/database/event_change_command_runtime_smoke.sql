\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','22222222-2222-4222-8222-222222222222',true);
SELECT set_config('app.actor_membership_id','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',true);

-- This integration fixture grants the actor only the event-scoped permissions
-- required for these three test events. Event four deliberately has no grant.
INSERT INTO eogp.roles (id, organization_id, code, name, scope_kind, is_system_preset)
VALUES
 ('93900000-0000-4000-8000-000000000001','22222222-2222-4222-8222-222222222222','CI_EVENT_CHANGE_COMMANDS','CI event change command role','event',false);

INSERT INTO eogp.role_permissions (organization_id, role_id, permission_code)
VALUES
 ('22222222-2222-4222-8222-222222222222','93900000-0000-4000-8000-000000000001','event.cancellation.initiate'),
 ('22222222-2222-4222-8222-222222222222','93900000-0000-4000-8000-000000000001','event.cancellation.approve'),
 ('22222222-2222-4222-8222-222222222222','93900000-0000-4000-8000-000000000001','event.cancellation.execute'),
 ('22222222-2222-4222-8222-222222222222','93900000-0000-4000-8000-000000000001','event.postponement.manage');

INSERT INTO eogp.events
  (id, organization_id, event_code, title, status, current_revision, created_by_membership_id)
VALUES
 ('93000000-0000-4000-8000-000000000001','22222222-2222-4222-8222-222222222222','CI-COMMAND-CANCEL','Command API cancellation','scheduled',1,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'),
 ('93000000-0000-4000-8000-000000000002','22222222-2222-4222-8222-222222222222','CI-COMMAND-POSTPONE','Command API postponement','scheduled',1,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'),
 ('93000000-0000-4000-8000-000000000003','22222222-2222-4222-8222-222222222222','CI-COMMAND-RESCHEDULE','Command API reschedule','scheduled',1,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'),
 ('93000000-0000-4000-8000-222222222222','22222222-2222-4222-8222-222222222222','CI-COMMAND-NO-GRANT','Command API no grant','scheduled',1,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb');

INSERT INTO eogp.event_schedule_revisions
  (id, organization_id, event_id, revision_number, schedule_kind, starts_at, ends_at,
   timezone_name, schedule_snapshot, created_by_membership_id)
VALUES
 ('93100000-0000-4000-8000-000000000001','22222222-2222-4222-8222-222222222222','93000000-0000-4000-8000-000000000001',1,'original','2099-01-10 08:00+00','2099-01-10 17:00+00','Europe/Sarajevo','{"revision":1}'::jsonb,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'),
 ('93100000-0000-4000-8000-000000000002','22222222-2222-4222-8222-222222222222','93000000-0000-4000-8000-000000000002',1,'original','2099-01-11 08:00+00','2099-01-11 17:00+00','Europe/Sarajevo','{"revision":1}'::jsonb,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'),
 ('93100000-0000-4000-8000-000000000003','22222222-2222-4222-8222-222222222222','93000000-0000-4000-8000-000000000003',1,'original','2099-01-12 08:00+00','2099-01-12 17:00+00','Europe/Sarajevo','{"revision":1}'::jsonb,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'),
 ('93100000-0000-4000-8000-000000000004','22222222-2222-4222-8222-222222222222','93000000-0000-4000-8000-222222222222',1,'original','2099-01-13 08:00+00','2099-01-13 17:00+00','Europe/Sarajevo','{"revision":1}'::jsonb,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb');

INSERT INTO eogp.event_sessions
  (id, organization_id, event_id, code, title, starts_at, ends_at, status)
VALUES
 ('93200000-0000-4000-8000-000000000001','22222222-2222-4222-8222-222222222222','93000000-0000-4000-8000-000000000001','PAST','Past completed session','2099-01-10 08:00+00','2099-01-10 09:00+00','completed'),
 ('93200000-0000-4000-8000-000000000002','22222222-2222-4222-8222-222222222222','93000000-0000-4000-8000-000000000001','FUTURE','Future session','2099-01-10 10:00+00','2099-01-10 11:00+00','scheduled'),
 ('93200000-0000-4000-8000-000000000003','22222222-2222-4222-8222-222222222222','93000000-0000-4000-8000-000000000002','POSTPONE','Postponed session','2099-01-11 08:00+00','2099-01-11 09:00+00','scheduled'),
 ('93200000-0000-4000-8000-000000000004','22222222-2222-4222-8222-222222222222','93000000-0000-4000-8000-000000000003','RESCHEDULE','Rescheduled session','2099-01-12 08:00+00','2099-01-12 09:00+00','scheduled');

INSERT INTO eogp.user_role_grants (
 organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id
) VALUES
 ('22222222-2222-4222-8222-222222222222','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb','93900000-0000-4000-8000-000000000001','event','93000000-0000-4000-8000-000000000001','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'),
 ('22222222-2222-4222-8222-222222222222','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb','93900000-0000-4000-8000-000000000001','event','93000000-0000-4000-8000-000000000002','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'),
 ('22222222-2222-4222-8222-222222222222','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb','93900000-0000-4000-8000-000000000001','event','93000000-0000-4000-8000-000000000003','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb');

-- Invoke the SECURITY DEFINER command entry points from the migration test
-- connection. Their internal membership/scope checks are independent of owner
-- privileges; executable privileges for the API role are asserted below.

DO $commands$
DECLARE
  v_cancel_request uuid;
  v_postpone_request uuid;
  v_postpone_schedule uuid;
  v_reschedule_request uuid;
  v_result jsonb;
  v_replacement uuid;
  v_denied boolean := false;
  v_stale boolean := false;
BEGIN
  -- A caller-supplied authorized membership cannot override the actor bound to this transaction.
  PERFORM set_config('app.actor_membership_id','aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',true);
  BEGIN
    PERFORM eogp.submit_event_change_request(
      '22222222-2222-4222-8222-222222222222',
      '93000000-0000-4000-8000-000000000001',
      'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
      'cancel',1,'actor_context_mismatch',NULL,NULL,NULL
    );
    RAISE EXCEPTION 'event command accepted a membership different from the authenticated actor context';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  PERFORM set_config('app.actor_membership_id','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',true);

  BEGIN
    PERFORM eogp.submit_event_change_request(
      '22222222-2222-4222-8222-222222222222',
      '93000000-0000-4000-8000-000000000001',
      'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
      'cancel',1,'bad_ciphertext',
      convert_to('not-encrypted','UTF8'),
      NULL,NULL
    );
    RAISE EXCEPTION 'event command accepted plaintext private reason material';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  v_cancel_request := (eogp.submit_event_change_request(
    '22222222-2222-4222-8222-222222222222',
    '93000000-0000-4000-8000-000000000001',
    'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
    'cancel',1,'venue_unavailable',
    decode('455631' || repeat('00',28),'hex'),
    'The event has been cancelled.',
    NULL
  ) ->> 'changeRequestId')::uuid;

  PERFORM eogp.decide_event_change_request(
    '22222222-2222-4222-8222-222222222222',
    v_cancel_request,
    'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
    'approved',
    'Approved by the event owner.'
  );

  v_result := eogp.execute_event_change_request(
    '22222222-2222-4222-8222-222222222222',
    v_cancel_request,
    'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
    1,
    'all_active_invitees',
    true,
    ARRAY[]::uuid[]
  );
  IF v_result ->> 'status' <> 'cancelled'
     OR v_result ->> 'notificationState' <> 'queued_for_dispatch' THEN
    RAISE EXCEPTION 'cancellation command returned unexpected result: %',v_result;
  END IF;

  -- Replaying the same request is handled by the HTTP idempotency layer; the
  -- database command itself still refuses to execute an already-executed row.
  BEGIN
    PERFORM eogp.execute_event_change_request(
      '22222222-2222-4222-8222-222222222222',
      v_cancel_request,
      'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
      1,
      'all_active_invitees',
      true,
      ARRAY[]::uuid[]
    );
    RAISE EXCEPTION 'already executed change request was executed twice';
  EXCEPTION WHEN SQLSTATE '55000' OR SQLSTATE '40001' THEN
    NULL;
  END;

  BEGIN
    PERFORM eogp.submit_event_change_request(
      '22222222-2222-4222-8222-222222222222',
      '93000000-0000-4000-8000-000000000001',
      'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
      'cancel',1,'stale_request',NULL,NULL,NULL
    );
    RAISE EXCEPTION 'stale event revision was accepted';
  EXCEPTION WHEN SQLSTATE '40001' THEN
    v_stale := true;
  END;
  IF NOT v_stale THEN RAISE EXCEPTION 'stale revision did not return serialization conflict'; END IF;

  v_postpone_request := (eogp.submit_event_change_request(
    '22222222-2222-4222-8222-222222222222',
    '93000000-0000-4000-8000-000000000002',
    'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
    'postpone',1,'provider_disruption',
    NULL,'The event will be postponed.',
    '{"startsAt":"2099-02-11T08:00:00Z","endsAt":"2099-02-11T17:00:00Z","timezone":"Europe/Sarajevo","materialChange":true,"reconfirmationPolicy":"accepted_tentative"}'::jsonb
  ) ->> 'changeRequestId')::uuid;
  SELECT replacement_schedule_revision_id INTO v_postpone_schedule
    FROM eogp.event_change_requests WHERE id = v_postpone_request;
  IF v_postpone_schedule IS NULL THEN
    RAISE EXCEPTION 'postponement request did not create a replacement schedule';
  END IF;
  IF eogp.current_event_schedule_revision_id(
       '22222222-2222-4222-8222-222222222222',
       '93000000-0000-4000-8000-000000000002'
     ) IS DISTINCT FROM '93100000-0000-4000-8000-000000000002'::uuid THEN
    RAISE EXCEPTION 'a submitted but unexecuted postponement changed the effective event schedule';
  END IF;
  PERFORM eogp.decide_event_change_request(
    '22222222-2222-4222-8222-222222222222',
    v_postpone_request,
    'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
    'approved',
    'Approved after reviewing the venue notice.'
  );
  v_result := eogp.execute_event_change_request(
    '22222222-2222-4222-8222-222222222222',
    v_postpone_request,
    'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
    1,
    'accepted_tentative',
    false,
    ARRAY[]::uuid[]
  );
  IF v_result ->> 'status' <> 'postponed'
     OR v_result ->> 'notificationState' <> 'not_requested' THEN
    RAISE EXCEPTION 'postponement command returned unexpected result: %',v_result;
  END IF;
  IF eogp.current_event_schedule_revision_id(
       '22222222-2222-4222-8222-222222222222',
       '93000000-0000-4000-8000-000000000002'
     ) IS DISTINCT FROM v_postpone_schedule THEN
    RAISE EXCEPTION 'executed postponement did not advance the effective event schedule';
  END IF;

  v_reschedule_request := (eogp.submit_event_change_request(
    '22222222-2222-4222-8222-222222222222',
    '93000000-0000-4000-8000-000000000003',
    'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
    'reschedule',1,'organizer_reschedule',
    NULL,'The event has a new date.',
    '{"startsAt":"2099-02-12T08:00:00Z","endsAt":"2099-02-12T17:00:00Z","timezone":"Europe/Sarajevo","materialChange":true,"reconfirmationPolicy":"accepted_tentative"}'::jsonb
  ) ->> 'changeRequestId')::uuid;
  SELECT replacement_schedule_revision_id INTO v_replacement
    FROM eogp.event_change_requests WHERE id = v_reschedule_request;
  IF v_replacement IS NULL THEN RAISE EXCEPTION 'reschedule request did not create a replacement schedule'; END IF;

  PERFORM eogp.decide_event_change_request(
    '22222222-2222-4222-8222-222222222222',
    v_reschedule_request,
    'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
    'approved',
    'Approved after the new schedule was checked.'
  );
  v_result := eogp.execute_event_change_request(
    '22222222-2222-4222-8222-222222222222',
    v_reschedule_request,
    'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
    1,
    'accepted_tentative',
    true,
    ARRAY[]::uuid[]
  );
  IF v_result ->> 'decisionKind' <> 'rescheduled'
     OR v_result ->> 'status' <> 'scheduled' THEN
    RAISE EXCEPTION 'reschedule command returned unexpected result: %',v_result;
  END IF;

  BEGIN
    PERFORM eogp.submit_event_change_request(
      '22222222-2222-4222-8222-222222222222',
      '93000000-0000-4000-8000-222222222222',
      'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
      'cancel',1,'missing_scope',NULL,NULL,NULL
    );
    RAISE EXCEPTION 'event-scoped grant authorized an unrelated event';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'missing event permission did not deny request'; END IF;

  BEGIN
    PERFORM eogp.submit_event_change_request(
      '22222222-2222-4222-8222-222222222222',
      '93000000-0000-4000-8000-000000000003',
      'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
      'reschedule',1,'wrong_tenant',NULL,NULL,
      '{"startsAt":"2099-02-12T08:00:00Z","endsAt":"2099-02-12T17:00:00Z","timezone":"Europe/Sarajevo"}'::jsonb
    );
    RAISE EXCEPTION 'cross-tenant membership was accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
END;
$commands$;

SET LOCAL ROLE eventor_owner;

DO $assertions$
DECLARE
  v_count integer;
BEGIN
  IF NOT has_function_privilege(
    'eventor_runtime',
    'eogp.submit_event_change_request(uuid,uuid,uuid,text,integer,text,bytea,text,jsonb)',
    'EXECUTE'
  ) OR NOT has_function_privilege(
    'eventor_runtime',
    'eogp.decide_event_change_request(uuid,uuid,uuid,text,text)',
    'EXECUTE'
  ) OR NOT has_function_privilege(
    'eventor_runtime',
    'eogp.execute_event_change_request(uuid,uuid,uuid,integer,text,boolean,uuid[])',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'eventor_runtime is missing one or more event command EXECUTE grants';
  END IF;
  IF (SELECT status FROM eogp.events WHERE id='93000000-0000-4000-8000-000000000001') <> 'cancelled'
     OR (SELECT current_revision FROM eogp.events WHERE id='93000000-0000-4000-8000-000000000001') <> 2 THEN
    RAISE EXCEPTION 'cancellation command did not update event state and revision';
  END IF;
  IF (SELECT status FROM eogp.event_sessions WHERE id='93200000-0000-4000-8000-000000000001') <> 'completed'
     OR (SELECT status FROM eogp.event_sessions WHERE id='93200000-0000-4000-8000-000000000002') <> 'cancelled' THEN
    RAISE EXCEPTION 'cancellation command changed completed history or left a future session active';
  END IF;
  SELECT count(*) INTO v_count FROM eogp.outbox_events
   WHERE organization_id='22222222-2222-4222-8222-222222222222'
     AND topic='event.change.notification_requested'
     AND aggregate_id='93000000-0000-4000-8000-000000000001';
  IF v_count <> 1 THEN RAISE EXCEPTION 'cancellation must enqueue exactly one notification dispatch request'; END IF;
  IF EXISTS (SELECT 1 FROM eogp.event_notification_campaigns
              WHERE organization_id='22222222-2222-4222-8222-222222222222'
                AND event_id='93000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'event command fabricated a notification campaign before the dispatcher prepared its audience';
  END IF;
  IF (SELECT status FROM eogp.events WHERE id='93000000-0000-4000-8000-000000000002') <> 'postponed' THEN
    RAISE EXCEPTION 'postponement command did not set event status';
  END IF;
  IF (SELECT status FROM eogp.events WHERE id='93000000-0000-4000-8000-000000000003') <> 'scheduled' THEN
    RAISE EXCEPTION 'reschedule command did not return event to scheduled status';
  END IF;
  SELECT count(*) INTO v_count FROM eogp.event_decisions
   WHERE organization_id='22222222-2222-4222-8222-222222222222'
     AND decision_kind IN ('cancelled','postponed','rescheduled')
     AND event_id IN (
       '93000000-0000-4000-8000-000000000001',
       '93000000-0000-4000-8000-000000000002',
       '93000000-0000-4000-8000-000000000003'
     );
  IF v_count <> 3 THEN RAISE EXCEPTION 'expected one committed decision per event change'; END IF;
END;
$assertions$;


-- Public-only staff review context is distinct from owning action authority.
DO $review$
DECLARE
 org constant uuid:='22222222-2222-4222-8222-222222222222';
 actor constant uuid:='bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
 ev constant uuid:='93000000-0000-4000-8000-000000000002';
 v_role constant uuid:='93900000-0000-4000-8000-000000000001';
 req uuid;data jsonb;decisions jsonb;before_event jsonb;
BEGIN
 BEGIN
  PERFORM eogp.list_event_change_requests(org,ev,actor,0);
  RAISE EXCEPTION 'action permission silently granted generic event review';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 INSERT INTO eogp.role_permissions VALUES(org,v_role,'event.manage');
 SELECT to_jsonb(e) INTO before_event FROM eogp.events e WHERE organization_id=org AND id=ev;
 data:=eogp.list_event_change_requests(org,ev,actor,0);
 IF data->>'eventRevision'<>'2' OR data->>'canSubmitPostponement'<>'true' OR data#>>'{requests,0,status}'<>'executed' THEN RAISE EXCEPTION 'event review context or submission hint incorrect';END IF;
 req:=(eogp.submit_event_change_request(org,ev,actor,'reschedule',2,'synthetic_review',decode('455631'||repeat('00',28),'hex')||convert_to('PRIVATE-EVENT-CHANGE-CANARY','UTF8'),'Synthetic public proposal',
 '{"startsAt":"2099-06-01T08:00:00Z","endsAt":"2099-06-01T10:00:00Z","timezone":"Europe/Sarajevo","venueSummary":{"private":"PRIVATE-EVENT-CHANGE-CANARY"}}'::jsonb)->>'changeRequestId')::uuid;
 data:=eogp.list_event_change_requests(org,ev,actor,0);decisions:=eogp.list_event_change_decisions(org,ev,actor,0);
 IF data->>'canSubmitPostponement'<>'false' OR data#>>'{requests,0,changeRequestId}'<>req::text OR data#>>'{requests,0,canApprove}'<>'true' OR data#>>'{requests,0,canExecute}'<>'false'
 OR data#>>'{requests,0,replacementSchedule,timezoneName}'<>'Europe/Sarajevo' OR strpos(data::text,'PRIVATE-EVENT-CHANGE-CANARY')>0 OR strpos(data::text,'reasonInternal')>0 OR strpos(data::text,'venueSummary')>0 THEN RAISE EXCEPTION 'pending review hints or public projection failed';END IF;
 IF (data#>'{requests,0}')-ARRAY['changeRequestId','changeKind','expectedEventRevision','reasonCode','publicMessage','status','submittedAt','resolvedAt','replacementSchedule','canApprove','canExecute','canWithdraw','canReadWithdrawal','canReadInternalReason','canPreviewExecution']::text[]<>'{}'::jsonb
 OR (data#>'{requests,0,replacementSchedule}')-ARRAY['scheduleRevisionId','revisionNumber','startsAt','endsAt','timezoneName','materialChange','reconfirmationPolicy']::text[]<>'{}'::jsonb
 OR (decisions#>'{decisions,0}')-ARRAY['decisionId','changeRequestId','decisionKind','reasonCode','publicMessage','effectiveAt','originalSchedule','replacementSchedule']::text[]<>'{}'::jsonb THEN RAISE EXCEPTION 'event review exceeded its explicit field allowlist';END IF;
 IF jsonb_array_length(decisions->'decisions')<>1 OR decisions#>>'{decisions,0,decisionKind}'<>'postponed' OR decisions#>>'{decisions,0,replacementSchedule,timezoneName}'<>'Europe/Sarajevo' THEN RAISE EXCEPTION 'pending proposal was treated as an executed decision';END IF;
 PERFORM eogp.decide_event_change_request(org,req,actor,'rejected','Synthetic rejection for history bounds.');
 FOR n IN 1..51 LOOP
  req:=(eogp.submit_event_change_request(org,ev,actor,'postpone',2,'synthetic_history',NULL,NULL,NULL)->>'changeRequestId')::uuid;
  IF n<51 THEN PERFORM eogp.decide_event_change_request(org,req,actor,'rejected','Synthetic history rejection.');END IF;
 END LOOP;
 data:=eogp.list_event_change_requests(org,ev,actor,0);
 IF jsonb_array_length(data->'requests')<>50 OR data->>'nextOffset'<>'50' THEN RAISE EXCEPTION 'event request page not bounded';END IF;
 data:=eogp.list_event_change_requests(org,ev,actor,50);
 IF jsonb_array_length(data->'requests')<>3 OR data->>'nextOffset' IS NOT NULL THEN RAISE EXCEPTION 'event request history page omitted records';END IF;
 -- Read authority remains useful without granting approval/execution.
 DELETE FROM eogp.role_permissions rp WHERE rp.organization_id=org AND rp.role_id=v_role AND rp.permission_code<>'event.manage';
 data:=eogp.list_event_change_requests(org,ev,actor,0);
 IF data#>>'{requests,0,canApprove}'<>'false' OR data#>>'{requests,0,canExecute}'<>'false' OR data->>'canSubmitCancellation'<>'false' THEN RAISE EXCEPTION 'event review expanded command authority';END IF;
 BEGIN
  PERFORM eogp.decide_event_change_request(org,req,actor,'approved','Synthetic forbidden approval.');
  RAISE EXCEPTION 'event read authority approved a request';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM eogp.list_event_change_requests(org,gen_random_uuid(),actor,0);
  RAISE EXCEPTION 'out-of-scope request lookup authorized';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM eogp.list_event_change_decisions(org,gen_random_uuid(),actor,0);
  RAISE EXCEPTION 'out-of-scope decision lookup authorized';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF (SELECT to_jsonb(e) FROM eogp.events e WHERE organization_id=org AND id=ev) IS DISTINCT FROM before_event THEN RAISE EXCEPTION 'review or proposal changed effective event';END IF;
END;
$review$;

ROLLBACK;
