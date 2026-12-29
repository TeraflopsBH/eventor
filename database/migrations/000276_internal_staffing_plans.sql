-- ADR0093. Explicit internal staffing proposals and separate own-shift replies.
-- Published SQL1–275 is frozen; canonical assignments and actuals stay independent.
CREATE TABLE eogp.event_staffing_revisions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 stage text NOT NULL CHECK(stage IN('draft','reviewed','published')),timetable_version integer NOT NULL,
 slot_document jsonb NOT NULL CHECK(jsonb_typeof(slot_document)='array' AND jsonb_array_length(slot_document)<=200),
 source_snapshot jsonb NOT NULL,source_fingerprint text NOT NULL CHECK(source_fingerprint ~ '^[a-f0-9]{64}$'),
 acknowledged_unplanned boolean NOT NULL,actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 actor_name_snapshot text NOT NULL,reason text NOT NULL,recorded_at timestamptz NOT NULL CHECK(isfinite(recorded_at)),request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,timetable_version) REFERENCES eogp.event_timetable_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id)
);
CREATE TABLE eogp.event_staffing_responses (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,publication_version integer NOT NULL,task_id uuid NOT NULL,revision integer NOT NULL CHECK(revision BETWEEN 1 AND 999999999),
 status text NOT NULL CHECK(status IN('acknowledged','unavailable')),recorded_at timestamptz NOT NULL CHECK(isfinite(recorded_at)),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,actor_name_snapshot text NOT NULL,reason text NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,publication_version,task_id,revision),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,publication_version) REFERENCES eogp.event_staffing_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,event_id,task_id) REFERENCES eogp.event_responsibility_assignments(organization_id,event_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id)
);
DO $$ DECLARE name text;BEGIN
 FOREACH name IN ARRAY ARRAY['event_staffing_revisions','event_staffing_responses'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',name);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',name);
  EXECUTE format('CREATE POLICY tenant_isolation ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',name);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',name);
  EXECUTE format('CREATE TRIGGER staffing_immutable BEFORE UPDATE OR DELETE ON eogp.%I FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history()',name);
 END LOOP;
END $$;
-- Reuse the existing SECURITY INVOKER owner-writer guard, scoped to new actions.
CREATE TRIGGER guard_staffing_audit_writer BEFORE INSERT ON eogp.audit_events
 FOR EACH ROW WHEN(NEW.action IN('event.staffing.draft.v1','event.staffing.reviewed.v1','event.staffing.published.v1','event.staffing.response.v1'))
 EXECUTE FUNCTION eogp.guard_timetable_audit_writer();
CREATE UNIQUE INDEX staffing_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.staffing.draft.v1','event.staffing.reviewed.v1','event.staffing.published.v1','event.staffing.response.v1');

CREATE FUNCTION eogp.staffing_source(p_org uuid,p_event uuid,p_timetable integer,p_current boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 RETURN eogp.run_sheet_source(p_org,p_event,p_timetable,p_current);
EXCEPTION WHEN SQLSTATE 'P2751' THEN RAISE EXCEPTION 'staffing timetable sources changed' USING ERRCODE='P2761';
END;
$$;
CREATE FUNCTION eogp.validate_staffing_slots(p_slots jsonb,p_source jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE slot jsonb;normalized_window jsonb;part jsonb;normalized jsonb;breaks jsonb;seen uuid[]:='{}';task uuid;result jsonb:='[]';prior_end timestamptz;
BEGIN
 IF jsonb_typeof(p_slots) IS DISTINCT FROM 'array' OR jsonb_array_length(p_slots)>200 THEN RAISE EXCEPTION 'at most200 explicit staffing shifts required' USING ERRCODE='22023';END IF;
 FOR slot IN SELECT value FROM jsonb_array_elements(p_slots) LOOP
  IF jsonb_typeof(slot) IS DISTINCT FROM 'object' OR NOT(slot ?& ARRAY['taskId','startsAt','endsAt','breaks'])
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(slot) k WHERE k NOT IN('taskId','startsAt','endsAt','breaks'))
   OR jsonb_typeof(slot->'breaks') IS DISTINCT FROM 'array' OR jsonb_array_length(slot->'breaks')>8 THEN RAISE EXCEPTION 'strict shift and bounded explicit breaks required' USING ERRCODE='22023';END IF;
  normalized_window:=eogp.validate_timetable_windows(jsonb_build_array(slot-'breaks'))->0;task:=(normalized_window->>'taskId')::uuid;
  IF task=ANY(seen) OR(normalized_window->>'endsAt')::timestamptz<=(normalized_window->>'startsAt')::timestamptz OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_source->'windows') w WHERE(w->>'taskId')::uuid=task) THEN
   RAISE EXCEPTION 'unique placed task and positive shift required' USING ERRCODE='22023';END IF;
  seen:=array_append(seen,task);breaks:='[]';
  FOR part IN SELECT value FROM jsonb_array_elements(slot->'breaks') LOOP
   IF jsonb_typeof(part) IS DISTINCT FROM 'object' OR NOT(part ?& ARRAY['startsAt','endsAt']) OR EXISTS(SELECT 1 FROM jsonb_object_keys(part) k WHERE k NOT IN('startsAt','endsAt')) THEN RAISE EXCEPTION 'strict break normalized_window required' USING ERRCODE='22023';END IF;
   normalized:=eogp.validate_timetable_windows(jsonb_build_array(part||jsonb_build_object('taskId',task)))->0;
   IF(normalized->>'endsAt')::timestamptz<=(normalized->>'startsAt')::timestamptz OR(normalized->>'startsAt')::timestamptz<(normalized_window->>'startsAt')::timestamptz OR(normalized->>'endsAt')::timestamptz>(normalized_window->>'endsAt')::timestamptz THEN RAISE EXCEPTION 'positive contained break required' USING ERRCODE='22023';END IF;
   breaks:=breaks||jsonb_build_array(normalized-'taskId');
  END LOOP;
  SELECT coalesce(jsonb_agg(value ORDER BY(value->>'startsAt')::timestamptz),'[]') INTO breaks FROM jsonb_array_elements(breaks);prior_end:=NULL;
  FOR part IN SELECT value FROM jsonb_array_elements(breaks) LOOP
   IF prior_end IS NOT NULL AND(part->>'startsAt')::timestamptz<prior_end THEN RAISE EXCEPTION 'disjoint breaks required' USING ERRCODE='22023';END IF;prior_end:=(part->>'endsAt')::timestamptz;
  END LOOP;
  result:=result||jsonb_build_array(normalized_window||jsonb_build_object('breaks',breaks));
 END LOOP;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.analyze_staffing(p_org uuid,p_source jsonb,p_slots jsonb,p_eligibility boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE slots jsonb;slot jsonb;other jsonb;person jsonb;other_person jsonb;task_window jsonb;diagnostics jsonb:='[]';unplanned jsonb;task uuid;member uuid;starts timestamptz;ends timestamptz;ordinal integer:=0;other_ordinal integer;people jsonb;task_windows jsonb;hard_count integer:=0;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'staffing tenant required' USING ERRCODE='42501';END IF;
 slots:=eogp.validate_staffing_slots(p_slots,p_source);
 SELECT jsonb_object_agg(value->>'taskId',value) INTO people FROM jsonb_array_elements(p_source->'source'->'placedTasks');
 SELECT jsonb_object_agg(value->>'taskId',value) INTO task_windows FROM jsonb_array_elements(p_source->'windows');
 FOR slot IN SELECT value FROM jsonb_array_elements(slots) LOOP
  ordinal:=ordinal+1;task:=(slot->>'taskId')::uuid;
  person:=people->(slot->>'taskId');
  task_window:=task_windows->(slot->>'taskId');
  member:=(person->>'assigneeMembershipId')::uuid;starts:=(task_window->>'startsAt')::timestamptz;ends:=(task_window->>'endsAt')::timestamptz;
  IF p_eligibility AND(member IS NULL OR NOT eogp.checklist_member_qualified(p_org,member,(p_source->'source'->'context'->>'eventId')::uuid,task)) THEN hard_count:=hard_count+1;IF jsonb_array_length(diagnostics)<400 THEN diagnostics:=diagnostics||jsonb_build_array(jsonb_build_object('code','unqualified_staff','taskId',task));END IF;END IF;
  IF(slot->>'startsAt')::timestamptz>starts OR(slot->>'endsAt')::timestamptz<ends OR(starts=ends AND(slot->>'endsAt')::timestamptz<=starts)
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(slot->'breaks') b WHERE CASE WHEN starts=ends THEN(b->>'startsAt')::timestamptz<=starts AND(b->>'endsAt')::timestamptz>starts ELSE(b->>'startsAt')::timestamptz<ends AND(b->>'endsAt')::timestamptz>starts END) THEN
   hard_count:=hard_count+1;IF jsonb_array_length(diagnostics)<400 THEN diagnostics:=diagnostics||jsonb_build_array(jsonb_build_object('code','coverage_gap','taskId',task));END IF;END IF;
  other_ordinal:=0;
  FOR other IN SELECT value FROM jsonb_array_elements(slots) LOOP
   other_ordinal:=other_ordinal+1;IF other_ordinal<=ordinal THEN CONTINUE;END IF;
   other_person:=people->(other->>'taskId');
   IF member IS NOT NULL AND member=(other_person->>'assigneeMembershipId')::uuid AND(slot->>'startsAt')::timestamptz<(other->>'endsAt')::timestamptz AND(slot->>'endsAt')::timestamptz>(other->>'startsAt')::timestamptz THEN
    hard_count:=hard_count+1;IF jsonb_array_length(diagnostics)<400 THEN diagnostics:=diagnostics||jsonb_build_array(jsonb_build_object('code','member_overlap','taskId',task,'otherTaskId',(other->>'taskId')::uuid));END IF;END IF;
  END LOOP;
 END LOOP;
 SELECT coalesce(jsonb_agg(w->'taskId' ORDER BY w->>'taskId'),'[]') INTO unplanned FROM jsonb_array_elements(p_source->'windows') w WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(slots) s WHERE s->>'taskId'=w->>'taskId');
 RETURN jsonb_build_object('slots',slots,'feasible',hard_count=0,'diagnosticCount',hard_count,'diagnosticsTruncated',hard_count>400,'diagnostics',diagnostics,'unplannedTaskIds',unplanned);
END;
$$;
CREATE FUNCTION eogp.assert_staffing_record(p_org uuid,p_event uuid,p_version integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_staffing_revisions;prior eogp.event_staffing_revisions;expected jsonb;analysis jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'staffing tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'staffing history missing' USING ERRCODE='P2762';END IF;
 SELECT * INTO prior FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version-1;
 expected:=jsonb_build_object('commandId',r.command_id,'eventId',p_event,'version',r.version,'stage',r.stage,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'sourceFingerprint',r.source_fingerprint);
 -- Historical eligibility may end later. Intrinsic coverage remains verifiable;
 -- new effects separately recheck current target qualification below.
 analysis:=eogp.analyze_staffing(p_org,r.source_snapshot,r.slot_document,false);
 IF r.source_snapshot IS DISTINCT FROM eogp.staffing_source(p_org,p_event,r.timetable_version,false)
  OR r.slot_document IS DISTINCT FROM eogp.validate_staffing_slots(r.slot_document,r.source_snapshot)
  OR r.source_fingerprint IS DISTINCT FROM eogp.run_sheet_fingerprint(r.source_snapshot,r.slot_document)
  OR r.receipt IS DISTINCT FROM expected OR r.reason IS DISTINCT FROM btrim(r.request->'input'->>'reason')
  OR r.request->'input'->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text OR(r.version>1 AND prior.version IS NULL)
  OR r.request->>'action' IS DISTINCT FROM (CASE r.stage WHEN 'draft' THEN 'save' WHEN 'reviewed' THEN 'review' ELSE 'publish' END)
  OR(r.stage='draft' AND(r.slot_document IS DISTINCT FROM eogp.validate_staffing_slots(r.request->'input'->'slots',r.source_snapshot) OR r.timetable_version::text IS DISTINCT FROM r.request->'input'->>'timetableVersion' OR r.acknowledged_unplanned))
  OR(r.stage<>'draft' AND(prior.slot_document IS DISTINCT FROM r.slot_document OR prior.source_snapshot IS DISTINCT FROM r.source_snapshot
   OR prior.stage IS DISTINCT FROM (CASE r.stage WHEN 'reviewed' THEN 'draft' ELSE 'reviewed' END) OR r.request->'input'->>'sourceFingerprint' IS DISTINCT FROM r.source_fingerprint
   OR NOT(analysis->>'feasible')::boolean OR(jsonb_array_length(analysis->'unplannedTaskIds')>0 AND NOT r.acknowledged_unplanned)))
  OR(r.stage='reviewed' AND r.acknowledged_unplanned IS DISTINCT FROM(r.request->'input'->>'acknowledgedUnplanned')::boolean)
  OR(r.stage='published' AND r.acknowledged_unplanned IS DISTINCT FROM prior.acknowledged_unplanned)
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id
   AND actor_kind='membership' AND action='event.staffing.'||r.stage||'.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt) THEN RAISE EXCEPTION 'staffing provenance differs' USING ERRCODE='P2762';END IF;
END;
$$;
CREATE FUNCTION eogp.assert_staffing_responder(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_version integer,p_task uuid,p_current boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_staffing_revisions;person jsonb;epoch uuid;
BEGIN
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,false,p_current);
 IF NOT eogp.checklist_member_qualified(p_org,p_actor,p_event,p_task) THEN RAISE EXCEPTION 'current exact staff qualification required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version AND stage='published';
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.slot_document) s WHERE(s->>'taskId')::uuid=p_task) THEN RAISE EXCEPTION 'own published shift unavailable' USING ERRCODE='P0002';END IF;
 SELECT value INTO person FROM jsonb_array_elements(r.source_snapshot->'source'->'placedTasks') WHERE(value->>'taskId')::uuid=p_task;
 SELECT m.assignment_epoch INTO epoch FROM eogp.event_checklist_metadata m JOIN eogp.event_responsibility_assignments a ON a.organization_id=m.organization_id AND a.id=m.task_id
  WHERE m.organization_id=p_org AND m.event_id=p_event AND m.task_id=p_task AND a.performing_membership_id=p_actor;
 IF epoch IS NULL OR(person->>'assigneeMembershipId')::uuid IS DISTINCT FROM p_actor OR(person->>'assignmentEpoch')::uuid IS DISTINCT FROM epoch THEN RAISE EXCEPTION 'current own assignment epoch required' USING ERRCODE='42501';END IF;
 IF p_current THEN
  IF p_version IS DISTINCT FROM(SELECT max(version) FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published') THEN RAISE EXCEPTION 'staffing publication changed' USING ERRCODE='P2761';END IF;
  PERFORM eogp.staffing_source(p_org,p_event,r.timetable_version,true);
 END IF;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 IF NOT eogp.checklist_member_qualified(p_org,p_actor,p_event,p_task) THEN RAISE EXCEPTION 'staff qualification expired' USING ERRCODE='42501';END IF;
END;
$$;
CREATE FUNCTION eogp.assert_staffing_response_record(p_org uuid,p_event uuid,p_publication integer,p_task uuid,p_revision integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_staffing_responses;prior eogp.event_staffing_responses;plan eogp.event_staffing_revisions;person jsonb;expected jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'staffing tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_staffing_responses WHERE organization_id=p_org AND event_id=p_event AND publication_version=p_publication AND task_id=p_task AND revision=p_revision;
 IF NOT FOUND THEN RAISE EXCEPTION 'staff response missing' USING ERRCODE='P2762';END IF;
 SELECT * INTO prior FROM eogp.event_staffing_responses WHERE organization_id=p_org AND event_id=p_event AND publication_version=p_publication AND task_id=p_task AND revision=p_revision-1;
 SELECT * INTO plan FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_publication;
 PERFORM eogp.assert_staffing_record(p_org,p_event,p_publication);
 SELECT value INTO person FROM jsonb_array_elements(plan.source_snapshot->'source'->'placedTasks') WHERE(value->>'taskId')::uuid=p_task;
 expected:=jsonb_build_object('commandId',r.command_id,'eventId',p_event,'taskId',p_task,'revision',r.revision,'publicationVersion',p_publication,'status',r.status,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot);
 IF plan.stage IS DISTINCT FROM 'published' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(plan.slot_document) s WHERE(s->>'taskId')::uuid=p_task)
  OR(person->>'assigneeMembershipId')::uuid IS DISTINCT FROM r.actor_membership_id OR(r.revision>1 AND prior.revision IS NULL)
  OR prior.status=r.status OR r.receipt IS DISTINCT FROM expected OR r.reason IS DISTINCT FROM btrim(r.request->'input'->>'reason')
  OR(r.request->'input'->>'taskId')::uuid IS DISTINCT FROM p_task OR r.request->'input'->>'publicationVersion' IS DISTINCT FROM p_publication::text
  OR r.request->'input'->>'expectedResponseRevision' IS DISTINCT FROM(r.revision-1)::text
  OR r.status IS DISTINCT FROM (CASE r.request->>'action' WHEN 'acknowledge' THEN 'acknowledged' WHEN 'unavailable' THEN 'unavailable' END)
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id
   AND actor_kind='membership' AND action='event.staffing.response.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt) THEN RAISE EXCEPTION 'staff response provenance differs' USING ERRCODE='P2762';END IF;
END;
$$;
CREATE FUNCTION eogp.recover_event_staffing(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_staffing_revisions;a eogp.event_staffing_responses;receipt jsonb;analysis jsonb;
BEGIN
 IF p_action IN('save','review','publish') THEN PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,p_current);
 ELSE PERFORM eogp.assert_staffing_responder(p_org,p_actor,p_staff,p_event,(p_input->>'publicationVersion')::integer,(p_input->>'taskId')::uuid,p_current);END IF;
 SELECT * INTO r FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF FOUND THEN
  IF r.event_id IS DISTINCT FROM p_event OR r.request IS DISTINCT FROM jsonb_build_object('action',p_action,'input',p_input) THEN RAISE EXCEPTION 'original staffing meaning differs' USING ERRCODE='P2761';END IF;
  PERFORM eogp.assert_staffing_record(p_org,p_event,r.version);receipt:=r.receipt;
  IF p_current THEN
   IF r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event) THEN RAISE EXCEPTION 'staffing final head differs' USING ERRCODE='P2761';END IF;
   PERFORM eogp.staffing_source(p_org,p_event,r.timetable_version,true);
   analysis:=eogp.analyze_staffing(p_org,r.source_snapshot,r.slot_document);
   IF r.stage<>'draft' AND NOT(analysis->>'feasible')::boolean THEN RAISE EXCEPTION 'current staffing qualification or coverage changed' USING ERRCODE='P2761';END IF;
  END IF;
 ELSE
  SELECT * INTO a FROM eogp.event_staffing_responses WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
  IF NOT FOUND OR a.event_id IS DISTINCT FROM p_event OR a.request IS DISTINCT FROM jsonb_build_object('action',p_action,'input',p_input) THEN RAISE EXCEPTION 'original staff response meaning differs' USING ERRCODE='P2761';END IF;
  PERFORM eogp.assert_staffing_response_record(p_org,p_event,a.publication_version,a.task_id,a.revision);receipt:=a.receipt;
  IF p_current AND a.revision IS DISTINCT FROM(SELECT max(revision) FROM eogp.event_staffing_responses WHERE organization_id=p_org AND event_id=p_event AND publication_version=a.publication_version AND task_id=a.task_id) THEN RAISE EXCEPTION 'staff response final head differs' USING ERRCODE='P2761';END IF;
 END IF;
 IF p_current AND NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.staffing.changed.v1' AND aggregate_type='event' AND aggregate_id=p_event
  AND payload=receipt AND idempotency_key='staffing:'||p_actor::text||':'||p_command::text) THEN RAISE EXCEPTION 'staffing final outbox differs' USING ERRCODE='P2762';END IF;
 IF p_action IN('save','review','publish') THEN PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,p_current);
 ELSE PERFORM eogp.assert_staffing_responder(p_org,p_actor,p_staff,p_event,a.publication_version,a.task_id,p_current);END IF;
 RETURN receipt;
END;
$$;
CREATE FUNCTION eogp.execute_event_staffing(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_staffing_revisions;a eogp.event_staffing_responses;head integer;pin_version integer;task uuid;prior_status text;next_status text;started timestamptz;
 keys text[];source jsonb;cues jsonb;fp text;stage text;receipt jsonb;actor_name text;recorded timestamptz;analysis jsonb;acknowledged boolean:=false;
BEGIN
 IF p_command IS NULL OR p_action IS NULL OR p_action NOT IN('save','review','publish','acknowledge','unavailable') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'documented staffing command required' USING ERRCODE='22023';END IF;
 keys:=CASE WHEN p_action='save' THEN ARRAY['expectedVersion','timetableVersion','slots','reason'] WHEN p_action IN('review','publish') THEN CASE WHEN p_action='review' THEN ARRAY['expectedVersion','sourceFingerprint','acknowledgedUnplanned','reason'] ELSE ARRAY['expectedVersion','sourceFingerprint','reason'] END ELSE ARRAY['publicationVersion','taskId','expectedResponseRevision','reason'] END;
 IF NOT(p_input ?& keys) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE NOT(k=ANY(keys))) OR jsonb_typeof(p_input->'reason') IS DISTINCT FROM 'string'
  OR length(btrim(p_input->>'reason')) NOT BETWEEN 2 AND 2000 OR(p_input->>'reason') ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'strict staffing input required' USING ERRCODE='22023';END IF;
 IF p_action IN('save','review','publish') THEN
  IF jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$'
   OR(p_action='save' AND(jsonb_typeof(p_input->'timetableVersion') IS DISTINCT FROM 'number' OR(p_input->>'timetableVersion')!~'^[1-9][0-9]{0,8}$'))
   OR(p_action<>'save' AND(jsonb_typeof(p_input->'sourceFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'sourceFingerprint')!~'^[a-f0-9]{64}$')) THEN RAISE EXCEPTION 'strict plan version/digest required' USING ERRCODE='22023';END IF;
 ELSE
  IF jsonb_typeof(p_input->'publicationVersion') IS DISTINCT FROM 'number' OR(p_input->>'publicationVersion')!~'^[1-9][0-9]{0,8}$'
   OR jsonb_typeof(p_input->'expectedResponseRevision') IS DISTINCT FROM 'number' OR(p_input->>'expectedResponseRevision')!~'^(0|[1-9][0-9]{0,8})$'
   OR jsonb_typeof(p_input->'taskId') IS DISTINCT FROM 'string' OR(p_input->>'taskId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RAISE EXCEPTION 'strict cue identity/version required' USING ERRCODE='22023';END IF;
 END IF;
 IF p_action='review' AND jsonb_typeof(p_input->'acknowledgedUnplanned') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'explicit JSON unplanned acknowledgement required' USING ERRCODE='22023';END IF;
 IF p_action IN('save','review','publish') THEN PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);ELSE PERFORM eogp.assert_staffing_responder(p_org,p_actor,p_staff,p_event,(p_input->>'publicationVersion')::integer,(p_input->>'taskId')::uuid,false);END IF;
 IF EXISTS(SELECT 1 FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command)
  OR EXISTS(SELECT 1 FROM eogp.event_staffing_responses WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN
  RETURN jsonb_build_object('receipt',eogp.recover_event_staffing(p_org,p_actor,p_staff,p_event,p_command,p_action,p_input,false),'createdNow',false);
 END IF;
 IF p_action IN('save','review','publish') THEN PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,true);ELSE PERFORM eogp.assert_staffing_responder(p_org,p_actor,p_staff,p_event,(p_input->>'publicationVersion')::integer,(p_input->>'taskId')::uuid,true);END IF;
 SELECT u.display_name INTO actor_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 SET CONSTRAINTS staffing_complete,staffing_response_complete DEFERRED;
 recorded:=clock_timestamp();
 IF p_action IN('save','review','publish') THEN
  SELECT coalesce(max(version),0) INTO head FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event;
  IF head<>(p_input->>'expectedVersion')::integer OR head>=999999999 THEN RAISE EXCEPTION 'staffing head changed' USING ERRCODE='P2761';END IF;
  IF head>0 THEN SELECT * INTO r FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event AND version=head;PERFORM eogp.assert_staffing_record(p_org,p_event,head);END IF;
  IF p_action='save' THEN pin_version:=(p_input->>'timetableVersion')::integer;source:=eogp.staffing_source(p_org,p_event,pin_version,true);cues:=eogp.validate_staffing_slots(p_input->'slots',source);stage:='draft';
  ELSE
   IF r.stage IS DISTINCT FROM (CASE p_action WHEN 'review' THEN 'draft' ELSE 'reviewed' END) THEN RAISE EXCEPTION 'explicit nonempty draft review/publication required' USING ERRCODE='P2761';END IF;
   pin_version:=r.timetable_version;source:=eogp.staffing_source(p_org,p_event,pin_version,true);cues:=r.slot_document;stage:=CASE p_action WHEN 'review' THEN 'reviewed' ELSE 'published' END;
  END IF;
  analysis:=eogp.analyze_staffing(p_org,source,cues);
  acknowledged:=CASE p_action WHEN 'review' THEN(p_input->>'acknowledgedUnplanned')::boolean WHEN 'publish' THEN r.acknowledged_unplanned ELSE false END;
  IF p_action<>'save' AND(NOT(analysis->>'feasible')::boolean OR(jsonb_array_length(analysis->'unplannedTaskIds')>0 AND NOT acknowledged)) THEN RAISE EXCEPTION 'qualified non-overlapping coverage and explicit unplanned acknowledgement required' USING ERRCODE='P2761';END IF;
  fp:=eogp.run_sheet_fingerprint(source,cues);
  IF p_action<>'save' AND(fp IS DISTINCT FROM r.source_fingerprint OR fp IS DISTINCT FROM p_input->>'sourceFingerprint') THEN RAISE EXCEPTION 'exact staffing source review required' USING ERRCODE='P2761';END IF;
  receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'version',head+1,'stage',stage,'recordedAt',recorded,'recordedByName',actor_name,'sourceFingerprint',fp);
  INSERT INTO eogp.event_staffing_revisions VALUES(p_org,p_event,head+1,stage,pin_version,cues,source,fp,acknowledged,p_actor,p_staff,p_command,actor_name,btrim(p_input->>'reason'),recorded,jsonb_build_object('action',p_action,'input',p_input),receipt);
 ELSE
  pin_version:=(p_input->>'publicationVersion')::integer;task:=(p_input->>'taskId')::uuid;
  SELECT * INTO a FROM eogp.event_staffing_responses WHERE organization_id=p_org AND event_id=p_event AND publication_version=pin_version AND task_id=task ORDER BY revision DESC LIMIT 1;
  head:=coalesce(a.revision,0);next_status:=CASE p_action WHEN 'acknowledge' THEN 'acknowledged' ELSE 'unavailable' END;
  IF head<>(p_input->>'expectedResponseRevision')::integer OR head>=999999999 OR a.status=next_status THEN RAISE EXCEPTION 'staff response head or status changed' USING ERRCODE='P2761';END IF;
  IF head>0 THEN PERFORM eogp.assert_staffing_response_record(p_org,p_event,pin_version,task,head);END IF;
  stage:='response';receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'taskId',task,'revision',head+1,'publicationVersion',pin_version,'status',next_status,'recordedAt',recorded,'recordedByName',actor_name);
  INSERT INTO eogp.event_staffing_responses VALUES(p_org,p_event,pin_version,task,head+1,next_status,recorded,p_actor,p_staff,p_command,actor_name,btrim(p_input->>'reason'),jsonb_build_object('action',p_action,'input',p_input),receipt);
 END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.staffing.'||stage||'.v1','event',p_event,receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.staffing.changed.v1','event',p_event,receipt,'staffing:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_event_staffing(p_org,p_actor,p_staff,p_event,p_command,p_action,p_input,true);
 RETURN jsonb_build_object('receipt',receipt,'createdNow',true);
END;
$$;
CREATE FUNCTION eogp.check_staffing_complete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 PERFORM eogp.recover_event_staffing(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id,NEW.event_id,NEW.command_id,NEW.request->>'action',NEW.request->'input',true);RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER staffing_complete AFTER INSERT ON eogp.event_staffing_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_staffing_complete();
CREATE CONSTRAINT TRIGGER staffing_response_complete AFTER INSERT ON eogp.event_staffing_responses DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_staffing_complete();

CREATE FUNCTION eogp.preview_event_staffing(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head integer;source jsonb;analysis jsonb;slots jsonb;
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR NOT(p_input ?& ARRAY['expectedVersion','timetableVersion','slots']) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE k NOT IN('expectedVersion','timetableVersion','slots'))
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$'
  OR jsonb_typeof(p_input->'timetableVersion') IS DISTINCT FROM 'number' OR(p_input->>'timetableVersion')!~'^[1-9][0-9]{0,8}$' THEN RAISE EXCEPTION 'strict staffing preview required' USING ERRCODE='22023';END IF;
 SELECT coalesce(max(version),0) INTO head FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event;
 IF head<>(p_input->>'expectedVersion')::integer THEN RAISE EXCEPTION 'staffing preview head changed' USING ERRCODE='P2761';END IF;
 source:=eogp.staffing_source(p_org,p_event,(p_input->>'timetableVersion')::integer,true);slots:=eogp.validate_staffing_slots(p_input->'slots',source);analysis:=eogp.analyze_staffing(p_org,source,slots);
 PERFORM eogp.staffing_source(p_org,p_event,(p_input->>'timetableVersion')::integer,true);PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('expectedVersion',head,'timetableVersion',(p_input->>'timetableVersion')::integer,'slots',slots,'source',source,'analysis',analysis,'fingerprint',eogp.run_sheet_fingerprint(source,slots),'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.read_event_staffing(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_version integer DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_staffing_revisions;head integer;published integer;timetable integer;pin jsonb;valid boolean:=false;history jsonb;responses jsonb;result jsonb;
BEGIN
 PERFORM eogp.read_event_checklist(p_org,p_actor,p_staff,p_event,0);
 BEGIN PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);EXCEPTION WHEN insufficient_privilege THEN RETURN jsonb_build_object('canManage',false);END;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR(p_version IS NOT NULL AND p_version<1) THEN RAISE EXCEPTION 'bounded staffing page required' USING ERRCODE='22023';END IF;
 SELECT coalesce(max(version),0),max(version) FILTER(WHERE stage='published') INTO head,published FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event;
 SELECT max(version) INTO timetable FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published';
 IF timetable IS NOT NULL THEN BEGIN pin:=eogp.staffing_source(p_org,p_event,timetable,true);valid:=true;EXCEPTION WHEN SQLSTATE 'P2761' THEN pin:=eogp.staffing_source(p_org,p_event,timetable,false);END;END IF;
 IF p_version IS NOT NULL OR head>0 THEN
  SELECT * INTO r FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event AND version=coalesce(p_version,head);
  IF NOT FOUND THEN RAISE EXCEPTION 'staffing revision unavailable' USING ERRCODE='P0002';END IF;PERFORM eogp.assert_staffing_record(p_org,p_event,r.version);
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('version',h.version,'stage',h.stage,'recordedAt',h.recorded_at,'recordedByName',h.actor_name_snapshot,'reason',h.reason,'superseded',h.stage='published' AND h.version<published) ORDER BY h.version DESC),'[]') INTO history
 FROM(SELECT * FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC OFFSET p_offset LIMIT 50) h;
 SELECT coalesce(jsonb_agg(jsonb_build_object('receipt',a.receipt,'reason',a.reason) ORDER BY a.task_id),'[]') INTO responses
 FROM(SELECT DISTINCT ON(task_id) * FROM eogp.event_staffing_responses WHERE organization_id=p_org AND event_id=p_event AND publication_version=r.version ORDER BY task_id,revision DESC) a;
 result:=jsonb_build_object('canManage',true,'headVersion',head,'publishedVersion',published,'eventStatus',(SELECT status FROM eogp.events WHERE organization_id=p_org AND id=p_event),
  'currentTimetable',pin,'currentSourceValid',valid,'revision',CASE WHEN r.version IS NOT NULL THEN jsonb_build_object('version',r.version,'stage',r.stage,'timetableVersion',r.timetable_version,
   'slots',r.slot_document,'source',r.source_snapshot,'sourceFingerprint',r.source_fingerprint,'acknowledgedUnplanned',r.acknowledged_unplanned,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'reason',r.reason) END,
  'analysis',CASE WHEN r.version IS NOT NULL THEN eogp.analyze_staffing(p_org,r.source_snapshot,r.slot_document) END,'sourceChanged',r.version IS NOT NULL AND(NOT valid OR r.source_snapshot IS DISTINCT FROM pin),
  'responses',responses,'history',history,'historyNextOffset',CASE WHEN head>p_offset+50 THEN p_offset+50 END,'asOf',clock_timestamp());
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);RETURN result;
END;
$$;
CREATE FUNCTION eogp.read_task_staffing(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_staffing_revisions;slot jsonb;person jsonb;epoch uuid;label text;history jsonb;total integer;response jsonb;can_reply boolean:=false;result jsonb;
BEGIN
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,false,false);
 IF NOT eogp.checklist_member_qualified(p_org,p_actor,p_event,p_task) THEN RAISE EXCEPTION 'current staff task qualification required' USING ERRCODE='42501';END IF;
 SELECT m.assignment_epoch,a.task_label INTO epoch,label FROM eogp.event_checklist_metadata m JOIN eogp.event_responsibility_assignments a ON a.organization_id=m.organization_id AND a.id=m.task_id WHERE m.organization_id=p_org AND m.event_id=p_event AND m.task_id=p_task AND a.performing_membership_id=p_actor;
 IF epoch IS NULL THEN RAISE EXCEPTION 'own task unavailable' USING ERRCODE='P0002';END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'bounded own response history required' USING ERRCODE='22023';END IF;
 SELECT * INTO r FROM eogp.event_staffing_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published' ORDER BY version DESC LIMIT 1;
 IF FOUND THEN
  SELECT value INTO person FROM jsonb_array_elements(r.source_snapshot->'source'->'placedTasks') WHERE(value->>'taskId')::uuid=p_task;
  IF(person->>'assigneeMembershipId')::uuid=p_actor AND(person->>'assignmentEpoch')::uuid=epoch THEN
   SELECT value INTO slot FROM jsonb_array_elements(r.slot_document) WHERE(value->>'taskId')::uuid=p_task;
   IF slot IS NOT NULL THEN
    PERFORM eogp.assert_staffing_record(p_org,p_event,r.version);
    SELECT jsonb_build_object('receipt',a.receipt,'reason',a.reason) INTO response FROM eogp.event_staffing_responses a WHERE organization_id=p_org AND event_id=p_event AND publication_version=r.version AND task_id=p_task ORDER BY revision DESC LIMIT 1;
    BEGIN PERFORM eogp.assert_staffing_responder(p_org,p_actor,p_staff,p_event,r.version,p_task,true);can_reply:=true;EXCEPTION WHEN SQLSTATE 'P2761' OR SQLSTATE 'P0002' OR insufficient_privilege THEN can_reply:=false;END;
   END IF;
  END IF;
 END IF;
 SELECT count(*) INTO total FROM eogp.event_staffing_responses a JOIN eogp.event_staffing_revisions p ON p.organization_id=a.organization_id AND p.event_id=a.event_id AND p.version=a.publication_version
 WHERE a.organization_id=p_org AND a.event_id=p_event AND a.task_id=p_task AND a.actor_membership_id=p_actor AND EXISTS(SELECT 1 FROM jsonb_array_elements(p.source_snapshot->'source'->'placedTasks') t WHERE(t->>'taskId')::uuid=p_task AND(t->>'assignmentEpoch')::uuid=epoch AND(t->>'assigneeMembershipId')::uuid=p_actor);
 SELECT coalesce(jsonb_agg(jsonb_build_object('receipt',h.receipt,'reason',h.reason) ORDER BY h.recorded_at DESC,h.publication_version DESC,h.revision DESC),'[]') INTO history FROM(
  SELECT a.* FROM eogp.event_staffing_responses a JOIN eogp.event_staffing_revisions p ON p.organization_id=a.organization_id AND p.event_id=a.event_id AND p.version=a.publication_version
  WHERE a.organization_id=p_org AND a.event_id=p_event AND a.task_id=p_task AND a.actor_membership_id=p_actor AND EXISTS(SELECT 1 FROM jsonb_array_elements(p.source_snapshot->'source'->'placedTasks') t WHERE(t->>'taskId')::uuid=p_task AND(t->>'assignmentEpoch')::uuid=epoch AND(t->>'assigneeMembershipId')::uuid=p_actor)
  ORDER BY a.recorded_at DESC,a.publication_version DESC,a.revision DESC OFFSET p_offset LIMIT 50) h;
 result:=jsonb_build_object('taskId',p_task,'label',label,'publishedShift',CASE WHEN slot IS NOT NULL THEN jsonb_build_object('publicationVersion',r.version,'publishedAt',r.recorded_at,
  'timezone',r.source_snapshot->'source'->'context'->>'timezone','startsAt',slot->'startsAt','endsAt',slot->'endsAt','breaks',slot->'breaks','response',response) END,'canReply',can_reply,'history',history,'nextOffset',CASE WHEN total>p_offset+50 THEN p_offset+50 END);
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,false,false);
 IF NOT eogp.checklist_member_qualified(p_org,p_actor,p_event,p_task) THEN RAISE EXCEPTION 'staff qualification expired' USING ERRCODE='42501';END IF;RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.staffing_source(uuid,uuid,integer,boolean),eogp.validate_staffing_slots(jsonb,jsonb),eogp.analyze_staffing(uuid,jsonb,jsonb,boolean),
 eogp.assert_staffing_record(uuid,uuid,integer),eogp.assert_staffing_responder(uuid,uuid,uuid,uuid,integer,uuid,boolean),eogp.assert_staffing_response_record(uuid,uuid,integer,uuid,integer),
 eogp.recover_event_staffing(uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),eogp.execute_event_staffing(uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.check_staffing_complete(),
 eogp.preview_event_staffing(uuid,uuid,uuid,uuid,jsonb),eogp.read_event_staffing(uuid,uuid,uuid,uuid,integer,integer),eogp.read_task_staffing(uuid,uuid,uuid,uuid,uuid,integer)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.recover_event_staffing(uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),eogp.execute_event_staffing(uuid,uuid,uuid,uuid,uuid,text,jsonb),
 eogp.preview_event_staffing(uuid,uuid,uuid,uuid,jsonb),eogp.read_event_staffing(uuid,uuid,uuid,uuid,integer,integer),eogp.read_task_staffing(uuid,uuid,uuid,uuid,uuid,integer) TO eventor_runtime;
