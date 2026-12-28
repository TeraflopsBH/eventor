-- ADR0090. Unpublished candidate; published SQL1–272 is frozen.
-- Timetables reference canonical work; they cannot assign or perform it.
CREATE TABLE eogp.event_timetable_revisions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 previous_version integer,stage text NOT NULL CHECK(stage IN('draft','reviewed','published')),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 actor_name_snapshot text NOT NULL,reason text NOT NULL,recorded_at timestamptz NOT NULL,
 timezone_name text NOT NULL,source_snapshot jsonb NOT NULL,source_fingerprint text NOT NULL CHECK(source_fingerprint ~ '^[a-f0-9]{64}$'),
 acknowledged_unplanned boolean NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 FOREIGN KEY(organization_id,event_id,previous_version) REFERENCES eogp.event_timetable_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),
 CHECK(isfinite(recorded_at)),CHECK(jsonb_typeof(source_snapshot)='object' AND jsonb_typeof(request)='object' AND jsonb_typeof(receipt)='object')
);
CREATE TABLE eogp.event_timetable_items (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,version integer NOT NULL,task_id uuid NOT NULL,
 ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 200),starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,event_id,version,task_id),UNIQUE(organization_id,event_id,version,ordinal),
 FOREIGN KEY(organization_id,event_id,version) REFERENCES eogp.event_timetable_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,event_id,task_id) REFERENCES eogp.event_responsibility_assignments(organization_id,event_id,id),
 CHECK(isfinite(starts_at) AND isfinite(ends_at) AND ends_at>=starts_at)
);
DO $$ DECLARE selected text;BEGIN
 FOREACH selected IN ARRAY ARRAY['event_timetable_revisions','event_timetable_items'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',selected);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',selected);
  EXECUTE format('CREATE POLICY tenant_isolation ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',selected);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',selected);
 END LOOP;
END $$;

CREATE FUNCTION eogp.guard_timetable_history()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 RAISE EXCEPTION 'timetable history is append only' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER timetable_revisions_immutable BEFORE UPDATE OR DELETE ON eogp.event_timetable_revisions
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history();
CREATE TRIGGER timetable_items_immutable BEFORE UPDATE OR DELETE ON eogp.event_timetable_items
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history();
CREATE FUNCTION eogp.guard_timetable_audit_writer()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF current_user<>'eventor_owner' THEN RAISE EXCEPTION 'timetable audit requires owning command' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_timetable_audit_writer BEFORE INSERT ON eogp.audit_events
 FOR EACH ROW WHEN(NEW.action IN('event.timetable.draft.v1','event.timetable.reviewed.v1','event.timetable.published.v1'))
 EXECUTE FUNCTION eogp.guard_timetable_audit_writer();
CREATE UNIQUE INDEX timetable_audit_command_idx ON eogp.audit_events
 (organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.timetable.draft.v1','event.timetable.reviewed.v1','event.timetable.published.v1');

CREATE FUNCTION eogp.assert_timetable_planner(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_write boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,NULL,true,p_write);
 PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff,p_event);
 IF NOT eogp.checklist_manager(p_org,p_actor,p_event) THEN RAISE EXCEPTION 'current timetable coordination required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
END;
$$;

-- Private structural projection. Actual progress, evidence and task revision are
-- deliberately absent: starting work must not invalidate a published baseline.
CREATE FUNCTION eogp.timetable_source(p_org uuid,p_event uuid,p_windows jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE context jsonb;tasks jsonb;placed jsonb;total integer;invalid integer;item record;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'timetable tenant required' USING ERRCODE='42501';END IF;
 IF jsonb_typeof(p_windows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_windows)>200 THEN
  RAISE EXCEPTION 'bounded timetable windows required' USING ERRCODE='22023';END IF;
 SELECT jsonb_build_object('eventId',e.id,'title',e.title,'timezone',e.timezone_name,'scheduleRevision',e.current_revision,
  'schedule',(SELECT jsonb_build_object('id',s.id,'startsAt',s.starts_at,'endsAt',s.ends_at,'timezone',s.timezone_name,
   'venueSummaryHash',encode(sha256(convert_to(s.venue_summary::text,'UTF8')),'hex'))
   FROM eogp.event_schedule_revisions s WHERE s.organization_id=p_org AND s.event_id=p_event AND s.revision_number=e.current_revision),
  'sessions',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'startsAt',s.starts_at,'endsAt',s.ends_at,
   'timezone',s.timezone_name,'cancelled',s.status='cancelled') ORDER BY s.id),'[]') FROM eogp.event_sessions s WHERE s.organization_id=p_org AND s.event_id=p_event),
  'bookingReferences',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'ownerOrganizationId',b.booking_owner_organization_id,
   'bookingId',b.booking_id,'kind',b.relationship_kind,'status',b.status,'grantOwnerOrganizationId',b.grant_owner_organization_id,
   'grantId',b.collaboration_grant_id) ORDER BY b.id),'[]') FROM eogp.booking_event_links b WHERE b.organization_id=p_org AND b.event_id=p_event),
  'spatialReferences',(SELECT coalesce(jsonb_agg(jsonb_build_object('bindingId',b.id,'sessionId',b.session_id,
   'snapshotId',b.event_venue_snapshot_id,'objectId',b.snapshot_object_id,'mode',b.allocation_mode,
   'sourceOrganizationId',s.source_organization_id,'sourceRevisionId',s.source_space_revision_id,'sourceHash',s.source_content_sha256)
   ORDER BY b.id),'[]') FROM eogp.event_session_spaces b JOIN eogp.event_venue_snapshots s ON s.organization_id=b.organization_id AND s.id=b.event_venue_snapshot_id
   WHERE b.organization_id=p_org AND b.event_id=p_event),
  'nativeReferences',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'sessionId',a.session_id,'version',a.plan_version,
   'snapshotId',a.snapshot_id,'bindingId',a.binding_id,'sourceRevisionId',a.source_revision_id,'capacityConfirmationId',a.capacity_confirmation_id,
   'sealed',a.sealed_at IS NOT NULL,'withdrawn',a.withdrawn_at IS NOT NULL) ORDER BY a.session_id),'[]') FROM(
    SELECT DISTINCT ON(session_id) * FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND event_id=p_event ORDER BY session_id,plan_version DESC) a))
 INTO context FROM eogp.events e WHERE e.organization_id=p_org AND e.id=p_event;
 IF context IS NULL THEN RAISE EXCEPTION 'timetable event unavailable' USING ERRCODE='P0002';END IF;
 SELECT count(*) INTO total FROM eogp.event_checklist_metadata WHERE organization_id=p_org AND event_id=p_event;
 SELECT coalesce(jsonb_agg(jsonb_build_object('taskId',a.id,'label',a.task_label,'dueAt',a.due_at,
  'assigneeMembershipId',a.performing_membership_id,'assignmentEpoch',m.assignment_epoch,'cancelled',a.status='cancelled') ORDER BY a.id),'[]')
 INTO tasks FROM(SELECT * FROM eogp.event_checklist_metadata WHERE organization_id=p_org AND event_id=p_event ORDER BY task_id LIMIT 5001) m
 JOIN eogp.event_responsibility_assignments a ON a.organization_id=m.organization_id AND a.id=m.task_id;
 SELECT count(*) INTO invalid FROM jsonb_array_elements(p_windows) w WHERE NOT EXISTS(
  SELECT 1 FROM eogp.event_checklist_metadata m JOIN eogp.event_responsibility_assignments a ON a.organization_id=m.organization_id AND a.id=m.task_id
  WHERE m.organization_id=p_org AND m.event_id=p_event AND a.id=(w->>'taskId')::uuid AND a.status<>'cancelled');
 SELECT coalesce(jsonb_agg(jsonb_build_object('taskId',a.id,'label',a.task_label,'dueAt',a.due_at,'assigneeMembershipId',a.performing_membership_id,
  'assignmentEpoch',m.assignment_epoch,'assigneeName',m.assignee_name_snapshot,'cancelled',a.status='cancelled') ORDER BY ord),'[]') INTO placed
 FROM jsonb_array_elements(p_windows) WITH ORDINALITY w(value,ord) JOIN eogp.event_checklist_metadata m ON m.organization_id=p_org AND m.event_id=p_event AND m.task_id=(w.value->>'taskId')::uuid
 JOIN eogp.event_responsibility_assignments a ON a.organization_id=m.organization_id AND a.id=m.task_id;
 -- Every supported task must have an intact canonical graph. Retained invalid
 -- rows are diagnostic; they must never silently become publishable.
 FOR item IN SELECT(value->>'taskId')::uuid id FROM jsonb_array_elements(placed) LOOP PERFORM eogp.assert_checklist_graph(p_org,item.id);END LOOP;
 RETURN jsonb_build_object('context',context,'inventoryCount',total,'inventoryLimited',total>5000,'invalidPlacedCount',invalid,
  'taskStructureHash',encode(sha256(convert_to(tasks::text,'UTF8')),'hex'),'placedTasks',placed,
  'unplannedCount',(SELECT count(*) FROM eogp.event_checklist_metadata m JOIN eogp.event_responsibility_assignments a ON a.organization_id=m.organization_id AND a.id=m.task_id
   WHERE m.organization_id=p_org AND m.event_id=p_event AND a.status<>'cancelled' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_windows) w WHERE (w->>'taskId')::uuid=a.id)),
  'hasOtherResponsibilities',EXISTS(SELECT 1 FROM eogp.event_responsibility_assignments a WHERE a.organization_id=p_org AND a.event_id=p_event
   AND NOT EXISTS(SELECT 1 FROM eogp.event_checklist_metadata m WHERE m.organization_id=p_org AND m.task_id=a.id)));
END;
$$;

CREATE FUNCTION eogp.timetable_windows(p_org uuid,p_event uuid,p_version integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('taskId',task_id,'startsAt',starts_at,'endsAt',ends_at) ORDER BY ordinal),'[]')
 FROM eogp.event_timetable_items WHERE organization_id=p_org AND organization_id=eogp.current_organization_id() AND event_id=p_event AND version=p_version;
$$;

CREATE FUNCTION eogp.validate_timetable_windows(p_windows jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE w jsonb;result jsonb:='[]';seen uuid[]:='{}';task uuid;starts timestamptz;ends timestamptz;
BEGIN
 IF jsonb_typeof(p_windows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_windows)>200 THEN
  RAISE EXCEPTION 'at most 200 explicit timetable windows required' USING ERRCODE='22023';END IF;
 FOR w IN SELECT value FROM jsonb_array_elements(p_windows) LOOP
  IF jsonb_typeof(w) IS DISTINCT FROM 'object' OR NOT(w ?& ARRAY['taskId','startsAt','endsAt'])
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(w) k WHERE k NOT IN('taskId','startsAt','endsAt'))
   OR jsonb_typeof(w->'taskId') IS DISTINCT FROM 'string' OR (w->>'taskId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR jsonb_typeof(w->'startsAt') IS DISTINCT FROM 'string' OR jsonb_typeof(w->'endsAt') IS DISTINCT FROM 'string'
   OR (w->>'startsAt')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
   OR (w->>'endsAt')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
   RAISE EXCEPTION 'explicit absolute task windows required' USING ERRCODE='22023';END IF;
  BEGIN task:=(w->>'taskId')::uuid;starts:=(w->>'startsAt')::timestamptz;ends:=(w->>'endsAt')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'valid absolute instants required' USING ERRCODE='22023';END;
  IF task=ANY(seen) OR NOT isfinite(starts) OR NOT isfinite(ends) OR ends<starts THEN
   RAISE EXCEPTION 'unique task and nonnegative finite window required' USING ERRCODE='22023';END IF;
  seen:=array_append(seen,task);result:=result||jsonb_build_array(jsonb_build_object('taskId',task,'startsAt',starts,'endsAt',ends));
 END LOOP;
 RETURN result;
END;
$$;

CREATE FUNCTION eogp.assert_timetable_graph(p_org uuid,p_event uuid,p_version integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_timetable_revisions;prior eogp.event_timetable_revisions;windows jsonb;expected jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'timetable tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'timetable history missing' USING ERRCODE='P2732';END IF;
 windows:=eogp.timetable_windows(p_org,p_event,p_version);
 IF r.previous_version IS NOT NULL THEN
  SELECT * INTO prior FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.previous_version;
 END IF;
 expected:=jsonb_build_object('commandId',r.command_id,'eventId',r.event_id,'version',r.version,'stage',r.stage,
  'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'sourceFingerprint',r.source_fingerprint);
 IF r.receipt IS DISTINCT FROM expected OR r.source_fingerprint IS DISTINCT FROM encode(sha256(convert_to(jsonb_build_object('source',r.source_snapshot,'windows',windows)::text,'UTF8')),'hex')
  OR r.timezone_name IS DISTINCT FROM r.source_snapshot->'context'->>'timezone'
  OR r.request->>'action' IS DISTINCT FROM (CASE r.stage WHEN 'draft' THEN 'save' WHEN 'reviewed' THEN 'review' ELSE 'publish' END)
  OR r.request->'input'->>'expectedVersion' IS DISTINCT FROM (r.version-1)::text
  OR r.reason IS DISTINCT FROM btrim(r.request->'input'->>'reason')
  OR(r.stage='draft' AND windows IS DISTINCT FROM eogp.validate_timetable_windows(r.request->'input'->'windows'))
  OR(r.stage<>'draft' AND (jsonb_array_length(windows)=0 OR windows IS DISTINCT FROM eogp.timetable_windows(p_org,p_event,r.previous_version)))
  OR(r.stage='reviewed' AND(prior.stage IS DISTINCT FROM 'draft' OR r.request->'input'->>'reviewFingerprint' IS DISTINCT FROM r.source_fingerprint
   OR r.acknowledged_unplanned IS DISTINCT FROM(r.request->'input'->>'acknowledgedUnplanned')::boolean))
  OR(r.stage='published' AND(prior.stage IS DISTINCT FROM 'reviewed' OR r.source_snapshot IS DISTINCT FROM prior.source_snapshot
   OR r.source_fingerprint IS DISTINCT FROM prior.source_fingerprint OR r.acknowledged_unplanned IS DISTINCT FROM prior.acknowledged_unplanned
   OR r.request->'input'->>'sourceFingerprint' IS DISTINCT FROM r.source_fingerprint))
  OR(r.stage<>'draft' AND ((r.source_snapshot->>'inventoryLimited')::boolean OR (r.source_snapshot->>'invalidPlacedCount')::integer<>0
   OR((r.source_snapshot->>'unplannedCount')::integer>0 AND NOT r.acknowledged_unplanned)))
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_membership_id=r.actor_membership_id
   AND actor_organization_id=p_org AND actor_kind='membership' AND action='event.timetable.'||r.stage||'.v1'
   AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt) THEN
  RAISE EXCEPTION 'timetable immutable provenance differs' USING ERRCODE='P2732';END IF;
END;
$$;

CREATE FUNCTION eogp.recover_event_timetable(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_timetable_revisions;source jsonb;
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,p_current);
 SELECT * INTO r FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND OR r.event_id IS DISTINCT FROM p_event OR r.request IS DISTINCT FROM jsonb_build_object('action',p_action,'input',p_input) THEN
  RAISE EXCEPTION 'original timetable command meaning differs' USING ERRCODE='P2731';END IF;
 PERFORM eogp.assert_timetable_graph(p_org,p_event,r.version);
 IF p_current THEN
  IF r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event)
   OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.timetable.changed.v1' AND aggregate_type='event'
    AND aggregate_id=p_event AND payload=r.receipt AND idempotency_key='timetable:'||p_actor::text||':'||p_command::text) THEN
   RAISE EXCEPTION 'timetable final publication provenance differs' USING ERRCODE='P2732';END IF;
  source:=eogp.timetable_source(p_org,p_event,eogp.timetable_windows(p_org,p_event,r.version));
  IF source IS DISTINCT FROM r.source_snapshot THEN RAISE EXCEPTION 'timetable sources changed during final effects' USING ERRCODE='P2731';END IF;
 END IF;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,p_current);
 RETURN r.receipt;
END;
$$;

CREATE FUNCTION eogp.execute_event_timetable(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_timetable_revisions;head integer;expected integer;keys text[];windows jsonb;source jsonb;fingerprint text;stage text;
 acknowledged boolean:=false;actor_name text;recorded timestamptz;receipt jsonb;item record;
BEGIN
 IF p_command IS NULL OR p_action IS NULL OR p_action NOT IN('save','review','publish') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'documented timetable command required' USING ERRCODE='22023';END IF;
 keys:=CASE p_action WHEN 'save' THEN ARRAY['expectedVersion','windows','reason'] WHEN 'review' THEN ARRAY['expectedVersion','reviewFingerprint','acknowledgedUnplanned','reason']
  ELSE ARRAY['expectedVersion','sourceFingerprint','reason'] END;
 IF NOT(p_input ?& keys) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE NOT(k=ANY(keys)))
  OR jsonb_typeof(p_input->'reason') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'reason')) NOT BETWEEN 2 AND 2000 OR(p_input->>'reason') ~ '[[:cntrl:]]'
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$' THEN
  RAISE EXCEPTION 'strict timetable input and reason required' USING ERRCODE='22023';END IF;
 IF p_action='review' AND(jsonb_typeof(p_input->'acknowledgedUnplanned') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(p_input->'reviewFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'reviewFingerprint')!~'^[a-f0-9]{64}$')
  OR p_action='publish' AND(jsonb_typeof(p_input->'sourceFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'sourceFingerprint')!~'^[a-f0-9]{64}$') THEN
  RAISE EXCEPTION 'explicit review facts required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF EXISTS(SELECT 1 FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN
  receipt:=eogp.recover_event_timetable(p_org,p_actor,p_staff,p_event,p_command,p_action,p_input,false);
  RETURN jsonb_build_object('receipt',receipt,'createdNow',false);
 END IF;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,true);
 SELECT coalesce(max(version),0) INTO head FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event;
 expected:=(p_input->>'expectedVersion')::integer;
 IF expected<>head OR head>=999999999 THEN RAISE EXCEPTION 'timetable head changed' USING ERRCODE='P2731';END IF;
 IF head>0 THEN SELECT * INTO r FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=head;
  PERFORM eogp.assert_timetable_graph(p_org,p_event,head);END IF;
 IF p_action='save' THEN windows:=eogp.validate_timetable_windows(p_input->'windows');stage:='draft';
 ELSE
  IF p_action='review' AND r.stage IS DISTINCT FROM 'draft' OR p_action='publish' AND r.stage IS DISTINCT FROM 'reviewed' THEN
   RAISE EXCEPTION 'save, review and publication are separate explicit actions' USING ERRCODE='P2731';END IF;
  windows:=eogp.timetable_windows(p_org,p_event,head);stage:=CASE p_action WHEN 'review' THEN 'reviewed' ELSE 'published' END;
  acknowledged:=CASE p_action WHEN 'review' THEN(p_input->>'acknowledgedUnplanned')::boolean ELSE r.acknowledged_unplanned END;
  IF jsonb_array_length(windows)=0 THEN RAISE EXCEPTION 'a publication needs at least one explicit window' USING ERRCODE='22023';END IF;
 END IF;
 source:=eogp.timetable_source(p_org,p_event,windows);
 IF(source->>'inventoryLimited')::boolean OR(source->>'invalidPlacedCount')::integer<>0 THEN RAISE EXCEPTION 'unsupported task or timetable inventory limit' USING ERRCODE='22023';END IF;
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('source',source,'windows',windows)::text,'UTF8')),'hex');
 IF p_action<>'save' AND((source->>'unplannedCount')::integer>0 AND NOT acknowledged) THEN
  RAISE EXCEPTION 'explicit acknowledgement of unplanned work required' USING ERRCODE='22023';END IF;
 IF p_action='review' AND fingerprint IS DISTINCT FROM p_input->>'reviewFingerprint'
  OR p_action='publish' AND(fingerprint IS DISTINCT FROM r.source_fingerprint OR fingerprint IS DISTINCT FROM p_input->>'sourceFingerprint') THEN
  RAISE EXCEPTION 'timetable review sources changed' USING ERRCODE='P2731';END IF;
 SELECT u.display_name INTO actor_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 recorded:=clock_timestamp();receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'version',head+1,'stage',stage,
  'recordedAt',recorded,'recordedByName',actor_name,'sourceFingerprint',fingerprint);
 SET CONSTRAINTS timetable_revision_complete,timetable_item_complete DEFERRED;
 INSERT INTO eogp.event_timetable_revisions(organization_id,event_id,version,previous_version,stage,actor_membership_id,staff_session_id,command_id,
  actor_name_snapshot,reason,recorded_at,timezone_name,source_snapshot,source_fingerprint,acknowledged_unplanned,request,receipt)
 VALUES(p_org,p_event,head+1,nullif(head,0),stage,p_actor,p_staff,p_command,actor_name,btrim(p_input->>'reason'),recorded,source->'context'->>'timezone',source,fingerprint,
  acknowledged,jsonb_build_object('action',p_action,'input',p_input),receipt);
 FOR item IN SELECT value,ordinality FROM jsonb_array_elements(windows) WITH ORDINALITY LOOP
  INSERT INTO eogp.event_timetable_items(organization_id,event_id,version,task_id,ordinal,starts_at,ends_at)
  VALUES(p_org,p_event,head+1,(item.value->>'taskId')::uuid,item.ordinality,(item.value->>'startsAt')::timestamptz,(item.value->>'endsAt')::timestamptz);
 END LOOP;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.timetable.'||stage||'.v1','event',p_event,receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.timetable.changed.v1','event',p_event,receipt,'timetable:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_event_timetable(p_org,p_actor,p_staff,p_event,p_command,p_action,p_input,true);
 RETURN jsonb_build_object('receipt',receipt,'createdNow',true);
END;
$$;

CREATE FUNCTION eogp.check_timetable_complete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_timetable_revisions;
BEGIN
 -- Parent checks the whole graph. Only the last item's trigger repeats it;
 -- this also rejects a later append without quadratic source reconstruction.
 IF TG_TABLE_NAME='event_timetable_items' THEN
  IF NEW.ordinal IS DISTINCT FROM(SELECT max(ordinal) FROM eogp.event_timetable_items WHERE organization_id=NEW.organization_id AND event_id=NEW.event_id AND version=NEW.version) THEN RETURN NULL;END IF;
 END IF;
 SELECT * INTO r FROM eogp.event_timetable_revisions WHERE organization_id=NEW.organization_id AND event_id=NEW.event_id AND version=NEW.version;
 PERFORM eogp.recover_event_timetable(r.organization_id,r.actor_membership_id,r.staff_session_id,r.event_id,r.command_id,r.request->>'action',r.request->'input',true);
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER timetable_revision_complete AFTER INSERT ON eogp.event_timetable_revisions
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_timetable_complete();
CREATE CONSTRAINT TRIGGER timetable_item_complete AFTER INSERT ON eogp.event_timetable_items
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_timetable_complete();

CREATE FUNCTION eogp.read_event_timetable(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_version integer DEFAULT NULL,p_task_offset integer DEFAULT 0,p_history_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head integer;published integer;r eogp.event_timetable_revisions;windows jsonb;source jsonb;fingerprint text;tasks jsonb;history jsonb;result jsonb;
BEGIN
 PERFORM eogp.read_event_checklist(p_org,p_actor,p_staff,p_event,0);
 BEGIN PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 EXCEPTION WHEN insufficient_privilege THEN
  PERFORM eogp.read_event_checklist(p_org,p_actor,p_staff,p_event,0);
  RETURN jsonb_build_object('canManage',false);
 END;
 IF p_task_offset IS NULL OR p_task_offset NOT BETWEEN 0 AND 100000 OR p_history_offset IS NULL OR p_history_offset NOT BETWEEN 0 AND 100000
  OR(p_version IS NOT NULL AND p_version NOT BETWEEN 1 AND 999999999) THEN RAISE EXCEPTION 'bounded timetable selection required' USING ERRCODE='22023';END IF;
 SELECT coalesce(max(version),0),max(version) FILTER(WHERE stage='published') INTO head,published FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event;
 IF coalesce(p_version,head)>0 THEN
  SELECT * INTO r FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=coalesce(p_version,head);
  IF NOT FOUND THEN RAISE EXCEPTION 'timetable revision unavailable' USING ERRCODE='P0002';END IF;
  PERFORM eogp.assert_timetable_graph(p_org,p_event,r.version);
 END IF;
 windows:=eogp.timetable_windows(p_org,p_event,r.version);source:=eogp.timetable_source(p_org,p_event,windows);
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('source',source,'windows',windows)::text,'UTF8')),'hex');
 SELECT coalesce(jsonb_agg(jsonb_build_object('taskId',id,'label',task_label,'status',status,'dueAt',due_at,
  'assigneeName',assignee_name_snapshot,'planned',planned) ORDER BY planned,id),'[]') INTO tasks
 FROM(SELECT a.id,a.task_label,a.status,a.due_at,m.assignee_name_snapshot,EXISTS(SELECT 1 FROM jsonb_array_elements(windows) w WHERE(w->>'taskId')::uuid=a.id) planned FROM eogp.event_responsibility_assignments a JOIN eogp.event_checklist_metadata m ON m.organization_id=a.organization_id AND m.task_id=a.id
  WHERE a.organization_id=p_org AND a.event_id=p_event AND a.status<>'cancelled' ORDER BY planned,a.id LIMIT 51 OFFSET p_task_offset) selected;
 SELECT coalesce(jsonb_agg(jsonb_build_object('version',version,'stage',stage,'superseded',stage='published' AND version<published,
  'recordedAt',recorded_at,'recordedByName',actor_name_snapshot,'reason',reason) ORDER BY version DESC),'[]') INTO history
 FROM(SELECT * FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 21 OFFSET p_history_offset) selected;
 result:=jsonb_build_object('canManage',true,'eventStatus',(SELECT status FROM eogp.events WHERE organization_id=p_org AND id=p_event),
  'headVersion',head,'publishedVersion',published,'revision',CASE WHEN r.version IS NOT NULL THEN jsonb_build_object('version',r.version,'stage',r.stage,
   'superseded',r.stage='published' AND r.version<published,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'reason',r.reason,
   'timezone',r.timezone_name,'source',r.source_snapshot,'sourceFingerprint',r.source_fingerprint,'acknowledgedUnplanned',r.acknowledged_unplanned,'windows',windows) END,
  'currentSource',source,'reviewFingerprint',fingerprint,'sourceChanged',r.version IS NOT NULL AND r.source_fingerprint<>fingerprint,
  'tasks',CASE WHEN jsonb_array_length(tasks)>50 THEN tasks-50 ELSE tasks END,'taskNextOffset',CASE WHEN jsonb_array_length(tasks)>50 THEN p_task_offset+50 END,
  'history',CASE WHEN jsonb_array_length(history)>20 THEN history-20 ELSE history END,'historyNextOffset',CASE WHEN jsonb_array_length(history)>20 THEN p_history_offset+20 END,
  'asOf',clock_timestamp());
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF source IS DISTINCT FROM eogp.timetable_source(p_org,p_event,windows)
  OR head IS DISTINCT FROM(SELECT coalesce(max(version),0) FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event) THEN
  RAISE EXCEPTION 'timetable changed during final read effects' USING ERRCODE='P2731';END IF;
 RETURN result;
END;
$$;

-- A separate minimal projection uses the exact current task-reader boundary.
-- Never return private plan sources/history/old labels or event-wide counts.
CREATE FUNCTION eogp.read_task_timetable(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_timetable_revisions;result jsonb;label text;
BEGIN
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,false,false);PERFORM eogp.assert_checklist_graph(p_org,p_task);
 SELECT task_label INTO label FROM eogp.event_responsibility_assignments WHERE organization_id=p_org AND id=p_task;
 SELECT * INTO r FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published' ORDER BY version DESC LIMIT 1;
 result:=jsonb_build_object('taskId',p_task,'label',label,'publishedWindow',(
  SELECT jsonb_build_object('version',r.version,'publishedAt',r.recorded_at,'timezone',r.timezone_name,'startsAt',i.starts_at,'endsAt',i.ends_at)
  FROM eogp.event_timetable_items i WHERE i.organization_id=p_org AND i.event_id=p_event AND i.version=r.version AND i.task_id=p_task));
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,false,false);PERFORM eogp.assert_checklist_graph(p_org,p_task);
 IF label IS DISTINCT FROM(SELECT task_label FROM eogp.event_responsibility_assignments WHERE organization_id=p_org AND id=p_task)
  OR r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published') THEN
  RAISE EXCEPTION 'published task window changed during read' USING ERRCODE='P2731';END IF;
 RETURN result;
END;
$$;

-- Close every new helper explicitly; expose only four actor-bound entries.
REVOKE ALL ON FUNCTION eogp.guard_timetable_history(),eogp.guard_timetable_audit_writer(),
 eogp.assert_timetable_planner(uuid,uuid,uuid,uuid,boolean),eogp.timetable_source(uuid,uuid,jsonb),
 eogp.timetable_windows(uuid,uuid,integer),eogp.validate_timetable_windows(jsonb),eogp.assert_timetable_graph(uuid,uuid,integer),
 eogp.check_timetable_complete() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.recover_event_timetable(uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),
 eogp.execute_event_timetable(uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.read_event_timetable(uuid,uuid,uuid,uuid,integer,integer,integer),
 eogp.read_task_timetable(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.recover_event_timetable(uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),
 eogp.execute_event_timetable(uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.read_event_timetable(uuid,uuid,uuid,uuid,integer,integer,integer),
 eogp.read_task_timetable(uuid,uuid,uuid,uuid,uuid) TO eventor_runtime;
