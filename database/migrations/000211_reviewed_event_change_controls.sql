-- Explicit withdrawal and reviewed execution preserve existing decision ownership.
CREATE TABLE eogp.event_change_withdrawals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,event_id uuid NOT NULL,change_request_id uuid NOT NULL,
 change_kind text NOT NULL CHECK(change_kind IN ('cancel','postpone','reschedule')),
 previous_status text NOT NULL CHECK(previous_status IN ('submitted','under_review','approved')),
 previous_resolved_at timestamptz,
 recorded_by_membership_id uuid NOT NULL,recorded_by_display_name text,
 reason_ciphertext bytea NOT NULL CHECK(octet_length(reason_ciphertext) BETWEEN 33 AND 8031 AND substring(reason_ciphertext FROM 1 FOR 3)=decode('455631','hex')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,change_request_id),
 FOREIGN KEY(organization_id,event_id,change_request_id) REFERENCES eogp.event_change_requests(organization_id,event_id,id),
 FOREIGN KEY(organization_id,recorded_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
ALTER TABLE eogp.event_change_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_change_withdrawals FORCE ROW LEVEL SECURITY;
CREATE POLICY event_change_withdrawals_owner ON eogp.event_change_withdrawals TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE TRIGGER event_change_withdrawals_append_only BEFORE UPDATE OR DELETE ON eogp.event_change_withdrawals
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
REVOKE ALL ON eogp.event_change_withdrawals FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE OR REPLACE FUNCTION eogp.event_change_schedule_projection(p_org uuid,p_event uuid,p_schedule uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT jsonb_build_object('scheduleRevisionId',id,'revisionNumber',revision_number,'startsAt',starts_at,'endsAt',ends_at,'timezoneName',timezone_name,'materialChange',material_change,'reconfirmationPolicy',reconfirmation_policy)
 FROM eogp.event_schedule_revisions WHERE organization_id=p_org AND event_id=p_event AND id=p_schedule;
$function$;

CREATE FUNCTION eogp.assert_event_change_private_permission(p_org uuid,p_event uuid,p_actor uuid,p_request uuid,p_kind text,p_withdraw boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE v_initiate boolean;v_approve boolean;v_execute boolean;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('cancel','postpone','reschedule') OR p_withdraw IS NULL THEN RAISE EXCEPTION 'invalid event change scope' USING ERRCODE='22023';END IF;
 v_initiate:=eogp.event_change_permission_hint(p_org,p_event,p_actor,CASE WHEN p_kind='cancel' THEN 'event.cancellation.initiate' ELSE 'event.postponement.manage' END);
 v_approve:=eogp.event_change_permission_hint(p_org,p_event,p_actor,CASE WHEN p_kind='cancel' THEN 'event.cancellation.approve' ELSE 'event.postponement.manage' END);
 v_execute:=NOT p_withdraw AND eogp.event_change_permission_hint(p_org,p_event,p_actor,CASE WHEN p_kind='cancel' THEN 'event.cancellation.execute' ELSE 'event.postponement.manage' END);
 IF NOT (v_initiate OR v_approve OR v_execute) THEN RAISE EXCEPTION 'current event change authority required' USING ERRCODE='42501';END IF;
 -- Initiation alone gives access only to that actor's own request, never a directory.
 PERFORM 1 FROM eogp.event_change_requests WHERE organization_id=p_org AND event_id=p_event AND id=p_request AND change_kind=p_kind
  AND (v_approve OR v_execute OR (v_initiate AND initiated_by_organization_id=p_org AND initiated_by_membership_id=p_actor));
 IF NOT FOUND THEN RAISE EXCEPTION 'event change request not found' USING ERRCODE='P0002';END IF;
END;
$function$;
CREATE FUNCTION eogp.withdraw_event_change_request(p_org uuid,p_event uuid,p_actor uuid,p_request uuid,p_kind text,p_expected_status text,p_reason bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE r eogp.event_change_requests%ROWTYPE;w eogp.event_change_withdrawals%ROWTYPE;v_name text;
BEGIN
 PERFORM eogp.assert_event_change_private_permission(p_org,p_event,p_actor,p_request,p_kind,true);
 IF p_expected_status IS NULL OR p_expected_status NOT IN ('submitted','under_review','approved') OR p_reason IS NULL
  OR octet_length(p_reason)<=32 OR octet_length(p_reason)>8031 OR substring(p_reason FROM 1 FOR 3)<>decode('455631','hex') THEN RAISE EXCEPTION 'invalid withdrawal review' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT r FROM eogp.event_change_requests WHERE organization_id=p_org AND event_id=p_event AND id=p_request FOR UPDATE;
 PERFORM eogp.assert_event_change_private_permission(p_org,p_event,p_actor,p_request,p_kind,true);
 IF r.status NOT IN ('submitted','under_review','approved') THEN RAISE EXCEPTION 'event change request cannot be withdrawn' USING ERRCODE='55000';END IF;
 IF r.status<>p_expected_status THEN RAISE EXCEPTION 'event change review is stale' USING ERRCODE='40001';END IF;
 SELECT nullif(btrim(u.display_name),'') INTO v_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 INSERT INTO eogp.event_change_withdrawals(organization_id,event_id,change_request_id,change_kind,previous_status,previous_resolved_at,recorded_by_membership_id,recorded_by_display_name,reason_ciphertext)
 VALUES(p_org,p_event,p_request,p_kind,r.status,r.resolved_at,p_actor,v_name,p_reason) RETURNING * INTO w;
 UPDATE eogp.event_change_requests SET status='withdrawn',resolved_at=w.created_at WHERE organization_id=p_org AND id=p_request;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,reason_code,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.change_request.withdrawn','event',p_event,'request_withdrawn',jsonb_build_object('changeRequestId',p_request,'withdrawalId',w.id,'previousStatus',r.status));
 RETURN jsonb_build_object('withdrawalId',w.id,'eventId',p_event,'changeRequestId',p_request,'status','withdrawn','withdrawnAt',w.created_at);
END;
$function$;
CREATE FUNCTION eogp.read_event_change_withdrawal(p_org uuid,p_event uuid,p_actor uuid,p_request uuid,p_kind text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE w eogp.event_change_withdrawals%ROWTYPE;
BEGIN
 PERFORM eogp.assert_event_change_private_permission(p_org,p_event,p_actor,p_request,p_kind,true);
 PERFORM 1 FROM eogp.event_change_requests WHERE organization_id=p_org AND event_id=p_event AND id=p_request FOR SHARE;
 PERFORM eogp.assert_event_change_private_permission(p_org,p_event,p_actor,p_request,p_kind,true);
 SELECT * INTO w FROM eogp.event_change_withdrawals WHERE organization_id=p_org AND event_id=p_event AND change_request_id=p_request;
 IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal not found' USING ERRCODE='P0002';END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.change_request.withdrawal_viewed','event',p_event,jsonb_build_object('changeRequestId',p_request,'withdrawalId',w.id));
 RETURN jsonb_build_object('withdrawalId',w.id,'changeRequestId',p_request,'previousStatus',w.previous_status,'withdrawnAt',w.created_at,
  'recordedByDisplayName',w.recorded_by_display_name,'reasonCiphertextHex',encode(w.reason_ciphertext,'hex'));
END;
$function$;
CREATE FUNCTION eogp.read_event_change_private_reason(p_org uuid,p_event uuid,p_actor uuid,p_request uuid,p_kind text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE r eogp.event_change_requests%ROWTYPE;
BEGIN
 PERFORM eogp.assert_event_change_private_permission(p_org,p_event,p_actor,p_request,p_kind,false);
 SELECT * INTO STRICT r FROM eogp.event_change_requests WHERE organization_id=p_org AND event_id=p_event AND id=p_request FOR SHARE;
 PERFORM eogp.assert_event_change_private_permission(p_org,p_event,p_actor,p_request,p_kind,false);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.change_request.reason_viewed','event',p_event,jsonb_build_object('changeRequestId',p_request));
 RETURN jsonb_build_object('changeRequestId',p_request,'internalReasonCiphertextHex',encode(r.reason_internal_ciphertext,'hex'));
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_event_change_private_permission(uuid,uuid,uuid,uuid,text,boolean),
 eogp.withdraw_event_change_request(uuid,uuid,uuid,uuid,text,text,bytea),eogp.read_event_change_withdrawal(uuid,uuid,uuid,uuid,text),eogp.read_event_change_private_reason(uuid,uuid,uuid,uuid,text)
 FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_event_change_private_permission(uuid,uuid,uuid,uuid,text,boolean),
 eogp.withdraw_event_change_request(uuid,uuid,uuid,uuid,text,text,bytea),eogp.read_event_change_withdrawal(uuid,uuid,uuid,uuid,text),eogp.read_event_change_private_reason(uuid,uuid,uuid,uuid,text) TO eventor_runtime;

CREATE FUNCTION eogp.assert_event_change_execution_review_permission(p_org uuid,p_event uuid,p_actor uuid,p_request uuid,p_kind text,p_execute boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');
 IF p_kind IS NULL OR p_kind NOT IN ('cancel','postpone','reschedule') OR p_execute IS NULL THEN RAISE EXCEPTION 'invalid execution review scope' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,CASE WHEN p_kind='cancel' THEN 'event.cancellation.preview' ELSE 'event.postponement.manage' END);
 IF p_execute THEN PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,CASE WHEN p_kind='cancel' THEN 'event.cancellation.execute' ELSE 'event.postponement.manage' END);END IF;
 PERFORM 1 FROM eogp.event_change_requests WHERE organization_id=p_org AND event_id=p_event AND id=p_request AND change_kind=p_kind;
 IF NOT FOUND THEN RAISE EXCEPTION 'event change request not found' USING ERRCODE='P0002';END IF;
END;
$function$;
CREATE FUNCTION eogp.event_change_execution_snapshot(p_org uuid,p_event uuid,p_actor uuid,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE e eogp.events%ROWTYPE;r eogp.event_change_requests%ROWTYPE;s eogp.event_schedule_revisions%ROWTYPE;
 v_sessions jsonb;v_eligible jsonb;v_now timestamptz:=clock_timestamp();v_data jsonb;v_replacement jsonb;v_original_id uuid;v_original eogp.event_schedule_revisions%ROWTYPE;v_recovery boolean;v_venue_retained boolean;
BEGIN
 SELECT * INTO STRICT e FROM eogp.events WHERE organization_id=p_org AND id=p_event;
 SELECT * INTO STRICT r FROM eogp.event_change_requests WHERE organization_id=p_org AND event_id=p_event AND id=p_request;
 SELECT * INTO s FROM eogp.event_schedule_revisions WHERE organization_id=p_org AND event_id=p_event AND id=r.replacement_schedule_revision_id;
 v_original_id:=eogp.current_event_schedule_revision_id(p_org,p_event);
 v_recovery:=r.replacement_schedule_revision_id IS NOT NULL AND v_original_id IS NOT DISTINCT FROM r.replacement_schedule_revision_id;
 IF NOT v_recovery THEN SELECT * INTO v_original FROM eogp.event_schedule_revisions WHERE organization_id=p_org AND event_id=p_event AND id=v_original_id;END IF;
 v_venue_retained:=s.id IS NULL OR s.venue_summary=coalesce(v_original.venue_summary,'{}'::jsonb);
 v_replacement:=CASE WHEN s.id IS NULL THEN NULL ELSE eogp.event_change_schedule_projection(p_org,p_event,s.id)||jsonb_build_object('materialChange',s.material_change,'reconfirmationPolicy',s.reconfirmation_policy) END;
 SELECT coalesce(jsonb_agg(to_jsonb(session) ORDER BY session.id),'[]'::jsonb),
  coalesce(jsonb_agg(to_jsonb(session.id) ORDER BY session.id) FILTER(WHERE r.change_kind='cancel' AND session.status IN ('planned','scheduled','active') AND (session.starts_at IS NULL OR session.starts_at>v_now)),'[]'::jsonb)
 INTO v_sessions,v_eligible FROM eogp.event_sessions session WHERE session.organization_id=p_org AND session.event_id=p_event;
 v_data:=jsonb_build_object('actorMembershipId',p_actor,'eventTitle',e.title,'eventRevision',e.current_revision,'eventDetailsRevision',e.details_revision,'eventStatus',e.status,
  'request',to_jsonb(r),'originalSchedule',CASE WHEN v_original.id IS NULL THEN NULL ELSE to_jsonb(v_original) END,'requiresScheduleRecovery',v_recovery,'venueInformationRetained',v_venue_retained,'replacementSchedule',CASE WHEN s.id IS NULL THEN NULL ELSE to_jsonb(s) END,'sessions',v_sessions,'eligibleSessionIds',v_eligible);
 RETURN jsonb_build_object('fingerprintData',v_data,'eligibleSessionIds',v_eligible,
  'review',jsonb_build_object('eventId',p_event,'eventTitle',e.title,'eventRevision',e.current_revision,'eventDetailsRevision',e.details_revision,'changeRequestId',r.id,
   'changeKind',r.change_kind,'reasonCode',r.reason_code,'publicMessage',r.public_message,'requestStatus',r.status,
   'resultStatus',CASE WHEN r.change_kind='cancel' THEN 'cancelled' WHEN r.change_kind='postpone' THEN 'postponed' WHEN e.status='active' THEN 'active' ELSE 'scheduled' END,
   'futureSessionsToCancel',jsonb_array_length(v_eligible),
   'originalSchedule',CASE WHEN v_recovery THEN NULL ELSE eogp.event_change_schedule_projection(p_org,p_event,v_original_id) END,
   'requiresScheduleRecovery',v_recovery,'venueInformationRetained',v_venue_retained,
   'replacementSchedule',v_replacement,'notificationAudience',CASE WHEN r.change_kind='cancel' THEN 'all_active_invitees' ELSE 'accepted_tentative' END));
END;
$function$;
CREATE FUNCTION eogp.read_event_change_execution_review(p_org uuid,p_event uuid,p_actor uuid,p_request uuid,p_kind text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE r eogp.event_change_requests%ROWTYPE;e eogp.events%ROWTYPE;v_snapshot jsonb;v_fingerprint text;v_execute boolean;
BEGIN
 PERFORM eogp.assert_event_change_execution_review_permission(p_org,p_event,p_actor,p_request,p_kind,false);
 -- Match the existing command lock order: request, then event.
 SELECT * INTO STRICT r FROM eogp.event_change_requests WHERE organization_id=p_org AND event_id=p_event AND id=p_request FOR SHARE;
 SELECT * INTO STRICT e FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 PERFORM eogp.assert_event_change_execution_review_permission(p_org,p_event,p_actor,p_request,p_kind,false);
 IF r.status<>'approved' OR e.status IN ('completed','cancelled','archived') THEN RAISE EXCEPTION 'event change is not ready for execution review' USING ERRCODE='55000';END IF;
 IF r.expected_event_revision<>e.current_revision THEN RAISE EXCEPTION 'event change review is stale' USING ERRCODE='40001';END IF;
 v_snapshot:=eogp.event_change_execution_snapshot(p_org,p_event,p_actor,p_request);
 v_fingerprint:=encode(sha256(convert_to((v_snapshot->'fingerprintData')::text,'UTF8')),'hex');
 v_execute:=eogp.event_change_permission_hint(p_org,p_event,p_actor,CASE WHEN p_kind='cancel' THEN 'event.cancellation.execute' ELSE 'event.postponement.manage' END);
 PERFORM eogp.assert_event_change_execution_review_permission(p_org,p_event,p_actor,p_request,p_kind,false);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.change_execution.reviewed','event',p_event,jsonb_build_object('changeRequestId',p_request,'reviewFingerprint',v_fingerprint));
 RETURN (v_snapshot->'review')||jsonb_build_object('reviewFingerprint',v_fingerprint,'canExecute',v_execute AND NOT (v_snapshot#>>'{review,requiresScheduleRecovery}')::boolean AND (v_snapshot#>>'{review,venueInformationRetained}')::boolean);
END;
$function$;
CREATE FUNCTION eogp.execute_reviewed_event_change(p_org uuid,p_event uuid,p_actor uuid,p_request uuid,p_kind text,p_expected_revision integer,p_fingerprint text,p_prepare_notifications boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE r eogp.event_change_requests%ROWTYPE;e eogp.events%ROWTYPE;v_snapshot jsonb;v_result jsonb;v_count integer;v_expected integer;
BEGIN
 PERFORM eogp.assert_event_change_execution_review_permission(p_org,p_event,p_actor,p_request,p_kind,true);
 IF p_expected_revision IS NULL OR p_expected_revision<1 OR p_expected_revision>=2147483647 OR p_fingerprint IS NULL OR p_fingerprint!~'^[0-9a-f]{64}$' OR p_prepare_notifications IS NULL THEN RAISE EXCEPTION 'invalid reviewed execution' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT r FROM eogp.event_change_requests WHERE organization_id=p_org AND event_id=p_event AND id=p_request FOR UPDATE;
 SELECT * INTO STRICT e FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR UPDATE;
 PERFORM eogp.assert_event_change_execution_review_permission(p_org,p_event,p_actor,p_request,p_kind,true);
 IF r.status<>'approved' OR e.status IN ('completed','cancelled','archived') THEN RAISE EXCEPTION 'event change cannot be executed' USING ERRCODE='55000';END IF;
 IF e.current_revision<>p_expected_revision OR r.expected_event_revision<>p_expected_revision THEN RAISE EXCEPTION 'event change revision is stale' USING ERRCODE='40001';END IF;
 v_snapshot:=eogp.event_change_execution_snapshot(p_org,p_event,p_actor,p_request);
 IF encode(sha256(convert_to((v_snapshot->'fingerprintData')::text,'UTF8')),'hex')<>p_fingerprint THEN RAISE EXCEPTION 'event change effects changed after review' USING ERRCODE='40001';END IF;
 IF (v_snapshot#>>'{review,requiresScheduleRecovery}')::boolean OR NOT (v_snapshot#>>'{review,venueInformationRetained}')::boolean THEN RAISE EXCEPTION 'replacement location or legacy schedule requires a separate review' USING ERRCODE='55000';END IF;
 v_result:=eogp.execute_event_change_request(p_org,p_request,p_actor,p_expected_revision,NULL,p_prepare_notifications,ARRAY[]::uuid[]);
 IF p_kind='cancel' THEN
  v_expected:=jsonb_array_length(v_snapshot->'eligibleSessionIds');
  SELECT (safe_metadata->>'futureSessionsCancelled')::integer INTO v_count FROM eogp.audit_events
   WHERE organization_id=p_org AND action='event.change_request.executed' AND safe_metadata->>'eventDecisionId'=v_result->>'eventDecisionId';
  IF v_count IS DISTINCT FROM v_expected OR EXISTS(
   SELECT 1 FROM jsonb_array_elements_text(v_snapshot->'eligibleSessionIds') ids(id)
   WHERE NOT EXISTS(SELECT 1 FROM eogp.event_decision_sessions outcomes JOIN eogp.event_sessions session
    ON session.organization_id=outcomes.organization_id AND session.event_id=outcomes.event_id AND session.id=outcomes.session_id
    WHERE outcomes.organization_id=p_org AND outcomes.event_id=p_event AND outcomes.decision_id=(v_result->>'eventDecisionId')::uuid
     AND outcomes.session_id=ids.id::uuid AND outcomes.outcome='cancelled' AND session.status='cancelled')) THEN
   RAISE EXCEPTION 'event session effects changed during execution; review again' USING ERRCODE='40001';END IF;
 END IF;
 PERFORM eogp.assert_event_change_execution_review_permission(p_org,p_event,p_actor,p_request,p_kind,true);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.change_execution.review_committed','event',p_event,
  jsonb_build_object('changeRequestId',p_request,'eventDecisionId',v_result->>'eventDecisionId','reviewFingerprint',p_fingerprint));
 RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.event_change_execution_snapshot(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.assert_event_change_execution_review_permission(uuid,uuid,uuid,uuid,text,boolean),
 eogp.read_event_change_execution_review(uuid,uuid,uuid,uuid,text),eogp.execute_reviewed_event_change(uuid,uuid,uuid,uuid,text,integer,text,boolean)
 FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_event_change_execution_review_permission(uuid,uuid,uuid,uuid,text,boolean),
 eogp.read_event_change_execution_review(uuid,uuid,uuid,uuid,text),eogp.execute_reviewed_event_change(uuid,uuid,uuid,uuid,text,integer,text,boolean) TO eventor_runtime;


CREATE OR REPLACE FUNCTION eogp.list_event_change_requests(p_org uuid,p_event uuid,p_actor uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE e eogp.events%ROWTYPE;v_rows jsonb;v_initiate boolean;v_postpone boolean;v_approve boolean;v_execute boolean;v_pending boolean;v_preview boolean;
BEGIN
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');
 IF coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid event change page' USING ERRCODE='22023';END IF;
 SELECT * INTO e FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');
 SELECT EXISTS(SELECT 1 FROM eogp.event_change_requests WHERE organization_id=p_org AND event_id=p_event AND status IN ('submitted','under_review','approved')) INTO v_pending;
 v_initiate:=eogp.event_change_permission_hint(p_org,p_event,p_actor,'event.cancellation.initiate');
 v_postpone:=eogp.event_change_permission_hint(p_org,p_event,p_actor,'event.postponement.manage');
 v_approve:=eogp.event_change_permission_hint(p_org,p_event,p_actor,'event.cancellation.approve');
 v_execute:=eogp.event_change_permission_hint(p_org,p_event,p_actor,'event.cancellation.execute');
 v_preview:=eogp.event_change_permission_hint(p_org,p_event,p_actor,'event.cancellation.preview');
 SELECT coalesce(jsonb_agg(jsonb_build_object('changeRequestId',r.id,'changeKind',r.change_kind,'expectedEventRevision',r.expected_event_revision,
  'reasonCode',r.reason_code,'publicMessage',r.public_message,'status',r.status,'submittedAt',r.submitted_at,'resolvedAt',r.resolved_at,
  'replacementSchedule',eogp.event_change_schedule_projection(p_org,p_event,r.replacement_schedule_revision_id),
  'canWithdraw',r.status IN ('submitted','under_review','approved') AND (CASE WHEN r.change_kind='cancel' THEN v_approve OR (v_initiate AND r.initiated_by_organization_id=p_org AND r.initiated_by_membership_id=p_actor) ELSE v_postpone END),
  'canReadWithdrawal',(CASE WHEN r.change_kind='cancel' THEN v_approve OR (v_initiate AND r.initiated_by_organization_id=p_org AND r.initiated_by_membership_id=p_actor) ELSE v_postpone END) AND EXISTS(SELECT 1 FROM eogp.event_change_withdrawals w WHERE w.organization_id=p_org AND w.change_request_id=r.id),
  'canReadInternalReason',CASE WHEN r.change_kind='cancel' THEN v_approve OR v_execute OR (v_initiate AND r.initiated_by_organization_id=p_org AND r.initiated_by_membership_id=p_actor) ELSE v_postpone END,
  'canPreviewExecution',r.status='approved' AND r.expected_event_revision=e.current_revision AND e.status NOT IN ('completed','cancelled','archived') AND CASE WHEN r.change_kind='cancel' THEN v_preview ELSE v_postpone END,
  'canApprove',r.status IN ('submitted','under_review') AND r.expected_event_revision=e.current_revision AND CASE WHEN r.change_kind='cancel' THEN v_approve ELSE v_postpone END,
  'canExecute',r.status='approved' AND r.expected_event_revision=e.current_revision AND e.status NOT IN ('completed','cancelled','archived') AND CASE WHEN r.change_kind='cancel' THEN v_execute ELSE v_postpone END)
  ORDER BY r.submitted_at DESC,r.id),'[]'::jsonb) INTO v_rows
 FROM(SELECT * FROM eogp.event_change_requests WHERE organization_id=p_org AND event_id=p_event ORDER BY submitted_at DESC,id LIMIT 51 OFFSET p_offset) r;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','event.change_requests.viewed','event',p_event);
 RETURN jsonb_build_object('eventId',p_event,'eventRevision',e.current_revision,'eventStatus',e.status,
  'canSubmitCancellation',v_initiate AND NOT v_pending AND e.status NOT IN ('completed','cancelled','archived'),'canSubmitPostponement',v_postpone AND NOT v_pending AND e.status NOT IN ('completed','cancelled','archived'),
  'requests',CASE WHEN jsonb_array_length(v_rows)>50 THEN v_rows-50 ELSE v_rows END,'nextOffset',CASE WHEN jsonb_array_length(v_rows)>50 AND p_offset<=99950 THEN p_offset+50 END);
END;
$function$;
