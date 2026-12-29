-- ADR0092: private run-sheet metadata over published canonical task windows.
-- Published SQL1–274 is frozen. No task, event or session actual is inferred.
CREATE TABLE eogp.event_run_sheet_revisions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 stage text NOT NULL CHECK(stage IN('draft','reviewed','published')),timetable_version integer NOT NULL,
 cue_document jsonb NOT NULL CHECK(jsonb_typeof(cue_document)='array' AND jsonb_array_length(cue_document)<=200),
 source_snapshot jsonb NOT NULL,source_fingerprint text NOT NULL CHECK(source_fingerprint ~ '^[a-f0-9]{64}$'),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 actor_name_snapshot text NOT NULL,reason text NOT NULL,recorded_at timestamptz NOT NULL CHECK(isfinite(recorded_at)),request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,timetable_version) REFERENCES eogp.event_timetable_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id)
);
CREATE TABLE eogp.event_cue_actual_revisions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,task_id uuid NOT NULL,revision integer NOT NULL CHECK(revision BETWEEN 1 AND 999999999),
 publication_version integer NOT NULL,status text NOT NULL CHECK(status IN('started','held','completed','skipped')),
 started_at timestamptz,recorded_at timestamptz NOT NULL CHECK(isfinite(recorded_at)),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,actor_name_snapshot text NOT NULL,reason text NOT NULL,
 request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,task_id,revision),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,publication_version) REFERENCES eogp.event_run_sheet_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,event_id,task_id) REFERENCES eogp.event_responsibility_assignments(organization_id,event_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),CHECK(started_at IS NULL OR isfinite(started_at) AND started_at<=recorded_at)
);
DO $$ DECLARE name text;BEGIN
 FOREACH name IN ARRAY ARRAY['event_run_sheet_revisions','event_cue_actual_revisions'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',name);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',name);
  EXECUTE format('CREATE POLICY tenant_isolation ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',name);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',name);
  EXECUTE format('CREATE TRIGGER run_sheet_immutable BEFORE UPDATE OR DELETE ON eogp.%I FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history()',name);
 END LOOP;
END $$;
-- Reuse the existing SECURITY INVOKER owner-writer guard, scoped to new actions.
CREATE TRIGGER guard_run_sheet_audit_writer BEFORE INSERT ON eogp.audit_events
 FOR EACH ROW WHEN(NEW.action IN('event.run_sheet.draft.v1','event.run_sheet.reviewed.v1','event.run_sheet.published.v1','event.run_sheet.actual.v1'))
 EXECUTE FUNCTION eogp.guard_timetable_audit_writer();
CREATE UNIQUE INDEX run_sheet_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.run_sheet.draft.v1','event.run_sheet.reviewed.v1','event.run_sheet.published.v1','event.run_sheet.actual.v1');

CREATE FUNCTION eogp.run_sheet_source(p_org uuid,p_event uuid,p_timetable integer,p_current boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE t eogp.event_timetable_revisions;windows jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'run sheet tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO t FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_timetable AND stage='published';
 IF NOT FOUND THEN RAISE EXCEPTION 'published timetable required' USING ERRCODE='P2751';END IF;
 PERFORM eogp.assert_timetable_graph(p_org,p_event,p_timetable);
 windows:=eogp.timetable_windows(p_org,p_event,p_timetable);
 IF p_current AND(p_timetable IS DISTINCT FROM(SELECT max(version) FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published')
  OR t.source_snapshot IS DISTINCT FROM eogp.timetable_source(p_org,p_event,windows)) THEN
  RAISE EXCEPTION 'published timetable sources changed' USING ERRCODE='P2751';END IF;
 RETURN jsonb_build_object('timetableVersion',p_timetable,'timetableFingerprint',t.source_fingerprint,'source',t.source_snapshot,'windows',windows);
END;
$$;
CREATE FUNCTION eogp.validate_run_sheet_document(p_document jsonb,p_source jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE c jsonb;task uuid;session uuid;seen uuid[]:='{}';result jsonb:='[]';
BEGIN
 IF jsonb_typeof(p_document) IS DISTINCT FROM 'array' OR jsonb_array_length(p_document)>200 THEN RAISE EXCEPTION 'bounded explicit cues required' USING ERRCODE='22023';END IF;
 FOR c IN SELECT value FROM jsonb_array_elements(p_document) LOOP
  IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR NOT(c ?& ARRAY['taskId','sessionId','kind','instruction'])
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(c) k WHERE k NOT IN('taskId','sessionId','kind','instruction'))
   OR jsonb_typeof(c->'taskId') IS DISTINCT FROM 'string' OR(c->>'taskId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR(c->'sessionId'<>'null'::jsonb AND(jsonb_typeof(c->'sessionId') IS DISTINCT FROM 'string' OR(c->>'sessionId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'))
   OR jsonb_typeof(c->'kind') IS DISTINCT FROM 'string' OR c->>'kind' NOT IN('rehearsal','briefing','transition','break','technical_setup','teardown')
   OR jsonb_typeof(c->'instruction') IS DISTINCT FROM 'string' OR length(btrim(c->>'instruction')) NOT BETWEEN 1 AND 1000 OR(c->>'instruction') ~ '[[:cntrl:]]' THEN
   RAISE EXCEPTION 'strict supported internal cue required' USING ERRCODE='22023';END IF;
  task:=(c->>'taskId')::uuid;session:=(c->>'sessionId')::uuid;
  IF task=ANY(seen) OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_source->'windows') w WHERE(w->>'taskId')::uuid=task)
   OR(session IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_source->'source'->'context'->'sessions') s WHERE(s->>'id')::uuid=session AND NOT(s->>'cancelled')::boolean)) THEN
   RAISE EXCEPTION 'distinct placed task and supported event session required' USING ERRCODE='22023';END IF;
  seen:=array_append(seen,task);result:=result||jsonb_build_array(jsonb_build_object('taskId',task,'sessionId',session,'kind',c->>'kind','instruction',btrim(c->>'instruction')));
 END LOOP;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.run_sheet_fingerprint(p_source jsonb,p_cues jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(jsonb_build_object('source',p_source,'cues',p_cues)::text,'UTF8')),'hex');
$$;

CREATE FUNCTION eogp.assert_run_sheet_record(p_org uuid,p_event uuid,p_version integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_run_sheet_revisions;prior eogp.event_run_sheet_revisions;expected jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'run sheet tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'run sheet missing' USING ERRCODE='P2752';END IF;
 SELECT * INTO prior FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version-1;
 expected:=jsonb_build_object('commandId',r.command_id,'eventId',p_event,'version',r.version,'stage',r.stage,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'sourceFingerprint',r.source_fingerprint);
 IF r.source_snapshot IS DISTINCT FROM eogp.run_sheet_source(p_org,p_event,r.timetable_version,false)
  OR r.cue_document IS DISTINCT FROM eogp.validate_run_sheet_document(r.cue_document,r.source_snapshot)
  OR r.source_fingerprint IS DISTINCT FROM eogp.run_sheet_fingerprint(r.source_snapshot,r.cue_document)
  OR r.receipt IS DISTINCT FROM expected OR r.reason IS DISTINCT FROM btrim(r.request->'input'->>'reason')
  OR r.request->'input'->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text
  OR(r.version>1 AND prior.version IS NULL)
  OR r.request->>'action' IS DISTINCT FROM (CASE r.stage WHEN 'draft' THEN 'save' WHEN 'reviewed' THEN 'review' ELSE 'publish' END)
  OR(r.stage='draft' AND(r.cue_document IS DISTINCT FROM eogp.validate_run_sheet_document(r.request->'input'->'cues',r.source_snapshot) OR r.timetable_version::text IS DISTINCT FROM r.request->'input'->>'timetableVersion'))
  OR(r.stage<>'draft' AND(jsonb_array_length(r.cue_document)=0 OR prior.cue_document IS DISTINCT FROM r.cue_document OR prior.source_snapshot IS DISTINCT FROM r.source_snapshot
   OR prior.stage IS DISTINCT FROM (CASE r.stage WHEN 'reviewed' THEN 'draft' ELSE 'reviewed' END) OR r.request->'input'->>'sourceFingerprint' IS DISTINCT FROM r.source_fingerprint))
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id
   AND actor_kind='membership' AND action='event.run_sheet.'||r.stage||'.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt) THEN
  RAISE EXCEPTION 'run sheet provenance differs' USING ERRCODE='P2752';END IF;
END;
$$;
CREATE FUNCTION eogp.assert_cue_actual_record(p_org uuid,p_event uuid,p_task uuid,p_revision integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_cue_actual_revisions;prior eogp.event_cue_actual_revisions;sheet eogp.event_run_sheet_revisions;expected jsonb;old_status text;record_action text;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'cue tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_cue_actual_revisions WHERE organization_id=p_org AND event_id=p_event AND task_id=p_task AND revision=p_revision;
 IF NOT FOUND THEN RAISE EXCEPTION 'cue actual missing' USING ERRCODE='P2752';END IF;
 SELECT * INTO prior FROM eogp.event_cue_actual_revisions WHERE organization_id=p_org AND event_id=p_event AND task_id=p_task AND revision=p_revision-1;
 SELECT * INTO sheet FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.publication_version;
 PERFORM eogp.assert_run_sheet_record(p_org,p_event,r.publication_version);
 record_action:=r.request->>'action';old_status:=coalesce(prior.status,'pending');
 expected:=jsonb_build_object('commandId',r.command_id,'eventId',p_event,'taskId',p_task,'revision',r.revision,'publicationVersion',r.publication_version,
  'status',r.status,'startedAt',r.started_at,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot);
 IF sheet.stage<>'published' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(sheet.cue_document) c WHERE(c->>'taskId')::uuid=p_task)
  OR(r.revision>1 AND prior.revision IS NULL) OR r.receipt IS DISTINCT FROM expected OR r.reason IS DISTINCT FROM btrim(r.request->'input'->>'reason')
  OR (r.request->'input'->>'taskId')::uuid IS DISTINCT FROM p_task OR r.request->'input'->>'publicationVersion' IS DISTINCT FROM r.publication_version::text
  OR r.request->'input'->>'expectedActualRevision' IS DISTINCT FROM(r.revision-1)::text
  OR r.status IS DISTINCT FROM (CASE record_action WHEN 'start' THEN 'started' WHEN 'hold' THEN 'held' WHEN 'complete' THEN 'completed' WHEN 'skip' THEN 'skipped' END)
  OR NOT(CASE record_action WHEN 'start' THEN old_status IN('pending','held') WHEN 'hold' THEN old_status IN('pending','started') WHEN 'complete' THEN old_status='started' WHEN 'skip' THEN old_status IN('pending','started','held') ELSE false END)
  OR r.started_at IS DISTINCT FROM coalesce(prior.started_at,CASE WHEN record_action='start' THEN r.recorded_at END)
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id
   AND actor_kind='membership' AND action='event.run_sheet.actual.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt) THEN
  RAISE EXCEPTION 'cue actual provenance differs' USING ERRCODE='P2752';END IF;
END;
$$;
CREATE FUNCTION eogp.recover_run_sheet(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_run_sheet_revisions;a eogp.event_cue_actual_revisions;receipt jsonb;sheet_version integer;
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,p_current);
 SELECT * INTO r FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF FOUND THEN
  IF r.event_id IS DISTINCT FROM p_event OR r.request IS DISTINCT FROM jsonb_build_object('action',p_action,'input',p_input) THEN RAISE EXCEPTION 'original run sheet command differs' USING ERRCODE='P2751';END IF;
  PERFORM eogp.assert_run_sheet_record(p_org,p_event,r.version);receipt:=r.receipt;sheet_version:=r.version;
  IF p_current AND r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event) THEN RAISE EXCEPTION 'run sheet final head differs' USING ERRCODE='P2751';END IF;
 ELSE
  SELECT * INTO a FROM eogp.event_cue_actual_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
  IF NOT FOUND OR a.event_id IS DISTINCT FROM p_event OR a.request IS DISTINCT FROM jsonb_build_object('action',p_action,'input',p_input) THEN RAISE EXCEPTION 'original cue command differs' USING ERRCODE='P2751';END IF;
  PERFORM eogp.assert_cue_actual_record(p_org,p_event,a.task_id,a.revision);receipt:=a.receipt;sheet_version:=a.publication_version;
  IF p_current AND(a.publication_version IS DISTINCT FROM(SELECT max(version) FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published')
   OR a.revision IS DISTINCT FROM(SELECT max(revision) FROM eogp.event_cue_actual_revisions WHERE organization_id=p_org AND event_id=p_event AND task_id=a.task_id)) THEN RAISE EXCEPTION 'cue final head differs' USING ERRCODE='P2751';END IF;
 END IF;
 IF p_current THEN
  PERFORM eogp.run_sheet_source(p_org,p_event,(SELECT timetable_version FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event AND version=sheet_version),true);
  IF NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.run_sheet.changed.v1' AND aggregate_type='event' AND aggregate_id=p_event
   AND payload=receipt AND idempotency_key='run-sheet:'||p_actor::text||':'||p_command::text) THEN RAISE EXCEPTION 'run sheet final publication differs' USING ERRCODE='P2752';END IF;
 END IF;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,p_current);
 RETURN receipt;
END;
$$;
CREATE FUNCTION eogp.execute_run_sheet(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_run_sheet_revisions;a eogp.event_cue_actual_revisions;head integer;pin_version integer;task uuid;prior_status text;next_status text;started timestamptz;
 keys text[];source jsonb;cues jsonb;fp text;stage text;receipt jsonb;actor_name text;recorded timestamptz;
BEGIN
 IF p_command IS NULL OR p_action IS NULL OR p_action NOT IN('save','review','publish','start','hold','complete','skip') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'documented run sheet command required' USING ERRCODE='22023';END IF;
 keys:=CASE WHEN p_action='save' THEN ARRAY['expectedVersion','timetableVersion','cues','reason'] WHEN p_action IN('review','publish') THEN ARRAY['expectedVersion','sourceFingerprint','reason'] ELSE ARRAY['publicationVersion','taskId','expectedActualRevision','reason'] END;
 IF NOT(p_input ?& keys) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE NOT(k=ANY(keys))) OR jsonb_typeof(p_input->'reason') IS DISTINCT FROM 'string'
  OR length(btrim(p_input->>'reason')) NOT BETWEEN 2 AND 2000 OR(p_input->>'reason') ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'strict run sheet input required' USING ERRCODE='22023';END IF;
 IF p_action IN('save','review','publish') THEN
  IF jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$'
   OR(p_action='save' AND(jsonb_typeof(p_input->'timetableVersion') IS DISTINCT FROM 'number' OR(p_input->>'timetableVersion')!~'^[1-9][0-9]{0,8}$'))
   OR(p_action<>'save' AND(jsonb_typeof(p_input->'sourceFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'sourceFingerprint')!~'^[a-f0-9]{64}$')) THEN RAISE EXCEPTION 'strict plan version/digest required' USING ERRCODE='22023';END IF;
 ELSE
  IF jsonb_typeof(p_input->'publicationVersion') IS DISTINCT FROM 'number' OR(p_input->>'publicationVersion')!~'^[1-9][0-9]{0,8}$'
   OR jsonb_typeof(p_input->'expectedActualRevision') IS DISTINCT FROM 'number' OR(p_input->>'expectedActualRevision')!~'^(0|[1-9][0-9]{0,8})$'
   OR jsonb_typeof(p_input->'taskId') IS DISTINCT FROM 'string' OR(p_input->>'taskId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RAISE EXCEPTION 'strict cue identity/version required' USING ERRCODE='22023';END IF;
 END IF;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF EXISTS(SELECT 1 FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command)
  OR EXISTS(SELECT 1 FROM eogp.event_cue_actual_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN
  RETURN jsonb_build_object('receipt',eogp.recover_run_sheet(p_org,p_actor,p_staff,p_event,p_command,p_action,p_input,false),'createdNow',false);
 END IF;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,true);
 SELECT u.display_name INTO actor_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 SET CONSTRAINTS run_sheet_complete,cue_actual_complete DEFERRED;
 recorded:=clock_timestamp();
 IF p_action IN('save','review','publish') THEN
  SELECT coalesce(max(version),0) INTO head FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event;
  IF head<>(p_input->>'expectedVersion')::integer OR head>=999999999 THEN RAISE EXCEPTION 'run sheet head changed' USING ERRCODE='P2751';END IF;
  IF head>0 THEN SELECT * INTO r FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event AND version=head;PERFORM eogp.assert_run_sheet_record(p_org,p_event,head);END IF;
  IF p_action='save' THEN pin_version:=(p_input->>'timetableVersion')::integer;source:=eogp.run_sheet_source(p_org,p_event,pin_version,true);cues:=eogp.validate_run_sheet_document(p_input->'cues',source);stage:='draft';
  ELSE
   IF r.stage IS DISTINCT FROM (CASE p_action WHEN 'review' THEN 'draft' ELSE 'reviewed' END) OR jsonb_array_length(r.cue_document)=0 THEN RAISE EXCEPTION 'explicit nonempty draft review/publication required' USING ERRCODE='P2751';END IF;
   pin_version:=r.timetable_version;source:=eogp.run_sheet_source(p_org,p_event,pin_version,true);cues:=r.cue_document;stage:=CASE p_action WHEN 'review' THEN 'reviewed' ELSE 'published' END;
  END IF;
  fp:=eogp.run_sheet_fingerprint(source,cues);
  IF p_action<>'save' AND(fp IS DISTINCT FROM r.source_fingerprint OR fp IS DISTINCT FROM p_input->>'sourceFingerprint') THEN RAISE EXCEPTION 'exact run sheet source review required' USING ERRCODE='P2751';END IF;
  receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'version',head+1,'stage',stage,'recordedAt',recorded,'recordedByName',actor_name,'sourceFingerprint',fp);
  INSERT INTO eogp.event_run_sheet_revisions VALUES(p_org,p_event,head+1,stage,pin_version,cues,source,fp,p_actor,p_staff,p_command,actor_name,btrim(p_input->>'reason'),recorded,jsonb_build_object('action',p_action,'input',p_input),receipt);
 ELSE
  pin_version:=(p_input->>'publicationVersion')::integer;task:=(p_input->>'taskId')::uuid;
  SELECT * INTO r FROM eogp.event_run_sheet_revisions s WHERE s.organization_id=p_org AND s.event_id=p_event AND s.version=(p_input->>'publicationVersion')::integer AND s.stage='published';
  IF NOT FOUND OR r.version IS DISTINCT FROM(SELECT max(s.version) FROM eogp.event_run_sheet_revisions s WHERE s.organization_id=p_org AND s.event_id=p_event AND s.stage='published')
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.cue_document) c WHERE(c->>'taskId')::uuid=task) THEN RAISE EXCEPTION 'exact current published cue required' USING ERRCODE='P2751';END IF;
  PERFORM eogp.assert_run_sheet_record(p_org,p_event,r.version);PERFORM eogp.run_sheet_source(p_org,p_event,r.timetable_version,true);
  SELECT * INTO a FROM eogp.event_cue_actual_revisions WHERE organization_id=p_org AND event_id=p_event AND task_id=task ORDER BY revision DESC LIMIT 1;
  head:=coalesce(a.revision,0);prior_status:=coalesce(a.status,'pending');
  IF head<>(p_input->>'expectedActualRevision')::integer OR head>=999999999 THEN RAISE EXCEPTION 'cue actual head changed' USING ERRCODE='P2751';END IF;
  IF head>0 THEN PERFORM eogp.assert_cue_actual_record(p_org,p_event,task,head);END IF;
  IF NOT(CASE p_action WHEN 'start' THEN prior_status IN('pending','held') WHEN 'hold' THEN prior_status IN('pending','started') WHEN 'complete' THEN prior_status='started' WHEN 'skip' THEN prior_status IN('pending','started','held') ELSE false END) THEN RAISE EXCEPTION 'cue transition requires current explicit state' USING ERRCODE='P2751';END IF;
  next_status:=CASE p_action WHEN 'start' THEN 'started' WHEN 'hold' THEN 'held' WHEN 'complete' THEN 'completed' ELSE 'skipped' END;started:=coalesce(a.started_at,CASE WHEN p_action='start' THEN recorded END);stage:='actual';
  receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'taskId',task,'revision',head+1,'publicationVersion',pin_version,'status',next_status,'startedAt',started,'recordedAt',recorded,'recordedByName',actor_name);
  INSERT INTO eogp.event_cue_actual_revisions VALUES(p_org,p_event,task,head+1,pin_version,next_status,started,recorded,p_actor,p_staff,p_command,actor_name,btrim(p_input->>'reason'),jsonb_build_object('action',p_action,'input',p_input),receipt);
 END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.run_sheet.'||stage||'.v1','event',p_event,receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.run_sheet.changed.v1','event',p_event,receipt,'run-sheet:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_run_sheet(p_org,p_actor,p_staff,p_event,p_command,p_action,p_input,true);
 RETURN jsonb_build_object('receipt',receipt,'createdNow',true);
END;
$$;
CREATE FUNCTION eogp.check_run_sheet_complete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 PERFORM eogp.recover_run_sheet(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id,NEW.event_id,NEW.command_id,NEW.request->>'action',NEW.request->'input',true);
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER run_sheet_complete AFTER INSERT ON eogp.event_run_sheet_revisions
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_run_sheet_complete();
CREATE CONSTRAINT TRIGGER cue_actual_complete AFTER INSERT ON eogp.event_cue_actual_revisions
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_run_sheet_complete();

CREATE FUNCTION eogp.read_run_sheet(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_version integer DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_run_sheet_revisions;head integer;published integer;timetable integer;pin jsonb;current_source boolean:=false;result jsonb;actuals jsonb;history jsonb;
BEGIN
 PERFORM eogp.read_event_checklist(p_org,p_actor,p_staff,p_event,0);
 BEGIN PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);EXCEPTION WHEN insufficient_privilege THEN RETURN jsonb_build_object('canManage',false);END;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR(p_version IS NOT NULL AND p_version<1) THEN RAISE EXCEPTION 'bounded history page required' USING ERRCODE='22023';END IF;
 SELECT coalesce(max(version),0),max(version) FILTER(WHERE stage='published') INTO head,published FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event;
 SELECT max(version) INTO timetable FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published';
 IF timetable IS NOT NULL THEN
  BEGIN pin:=eogp.run_sheet_source(p_org,p_event,timetable,true);current_source:=true;EXCEPTION WHEN SQLSTATE 'P2751' THEN pin:=eogp.run_sheet_source(p_org,p_event,timetable,false);END;
 END IF;
 IF p_version IS NOT NULL OR head>0 THEN
  SELECT * INTO r FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event AND version=coalesce(p_version,head);
  IF NOT FOUND THEN RAISE EXCEPTION 'run sheet unavailable' USING ERRCODE='P0002';END IF;
  PERFORM eogp.assert_run_sheet_record(p_org,p_event,r.version);
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('version',h.version,'stage',h.stage,'recordedAt',h.recorded_at,'recordedByName',h.actor_name_snapshot,'reason',h.reason,'superseded',h.stage='published' AND h.version<published) ORDER BY h.version DESC),'[]') INTO history
 FROM(SELECT * FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC OFFSET p_offset LIMIT 50) h;
 SELECT coalesce(jsonb_agg(a.receipt ORDER BY a.task_id),'[]') INTO actuals FROM(
  SELECT DISTINCT ON(task_id) * FROM eogp.event_cue_actual_revisions a WHERE a.organization_id=p_org AND a.event_id=p_event
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(r.cue_document,'[]')) c WHERE(c->>'taskId')::uuid=a.task_id) ORDER BY task_id,revision DESC) a;
 result:=jsonb_build_object('canManage',true,'headVersion',head,'publishedVersion',published,'eventStatus',(SELECT status FROM eogp.events WHERE organization_id=p_org AND id=p_event),
  'currentTimetable',pin,'currentSourceValid',current_source,'revision',CASE WHEN r.version IS NOT NULL THEN jsonb_build_object('version',r.version,'stage',r.stage,
   'timetableVersion',r.timetable_version,'cues',r.cue_document,'source',r.source_snapshot,'sourceFingerprint',r.source_fingerprint,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'reason',r.reason) END,
  'sourceChanged',r.version IS NOT NULL AND(NOT current_source OR r.source_snapshot IS DISTINCT FROM pin),'actuals',actuals,'history',history,'historyNextOffset',CASE WHEN head>p_offset+50 THEN p_offset+50 END,'asOf',clock_timestamp());
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.read_cue_actual_history(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE history jsonb;count integer;
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'bounded history page required' USING ERRCODE='22023';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.event_run_sheet_revisions r CROSS JOIN LATERAL jsonb_array_elements(r.cue_document) c WHERE r.organization_id=p_org AND r.event_id=p_event AND(c->>'taskId')::uuid=p_task) THEN RAISE EXCEPTION 'cue unavailable' USING ERRCODE='P0002';END IF;
 SELECT count(*) INTO count FROM eogp.event_cue_actual_revisions WHERE organization_id=p_org AND event_id=p_event AND task_id=p_task;
 SELECT coalesce(jsonb_agg(jsonb_build_object('receipt',a.receipt,'action',a.request->>'action','reason',a.reason) ORDER BY a.revision DESC),'[]') INTO history
 FROM(SELECT * FROM eogp.event_cue_actual_revisions WHERE organization_id=p_org AND event_id=p_event AND task_id=p_task ORDER BY revision DESC OFFSET p_offset LIMIT 50) a;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('taskId',p_task,'history',history,'nextOffset',CASE WHEN count>p_offset+50 THEN p_offset+50 END);
END;
$$;
REVOKE ALL ON FUNCTION eogp.run_sheet_source(uuid,uuid,integer,boolean),eogp.validate_run_sheet_document(jsonb,jsonb),eogp.run_sheet_fingerprint(jsonb,jsonb),
 eogp.assert_run_sheet_record(uuid,uuid,integer),eogp.assert_cue_actual_record(uuid,uuid,uuid,integer),eogp.check_run_sheet_complete(),
 eogp.execute_run_sheet(uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.recover_run_sheet(uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),
 eogp.read_run_sheet(uuid,uuid,uuid,uuid,integer,integer),eogp.read_cue_actual_history(uuid,uuid,uuid,uuid,uuid,integer)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.execute_run_sheet(uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.recover_run_sheet(uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),
 eogp.read_run_sheet(uuid,uuid,uuid,uuid,integer,integer),eogp.read_cue_actual_history(uuid,uuid,uuid,uuid,uuid,integer) TO eventor_runtime;
