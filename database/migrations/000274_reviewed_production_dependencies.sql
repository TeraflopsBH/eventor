-- ADR0091. Unpublished candidate; SQL1–273 is frozen.
-- Existing immutable timetable rows retain their original values and receipts.
ALTER TABLE eogp.event_timetable_revisions
 ADD COLUMN planning_format smallint NOT NULL DEFAULT 1 CHECK(planning_format IN(1,2)),
 ADD COLUMN dependency_document jsonb NOT NULL DEFAULT '{"schemaVersion":1,"links":[]}'::jsonb
  CHECK(jsonb_typeof(dependency_document)='object');

-- Whole microseconds, split at UTC day boundaries to avoid epoch floating-point
-- rounding for remote dates. No calendar, availability or reservation inference.
CREATE FUNCTION eogp.production_instant_from_us(p_us numeric)
RETURNS timestamptz LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT((date '1970-01-01'+floor(p_us/86400000000)::integer)::timestamp
  +make_interval(secs=>((p_us-floor(p_us/86400000000)*86400000000)/1000000)::double precision)) AT TIME ZONE 'UTC';
$$;

CREATE FUNCTION eogp.analyze_production_dependencies(p_windows jsonb,p_document jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE windows jsonb;links jsonb:='[]';w jsonb;link jsonb;ids uuid[]:='{}';link_ids uuid[]:='{}';keys text[]:='{}';
 starts numeric[]:='{}';ends numeric[]:='{}';durations numeric[]:='{}';earliest numeric[]:='{}';latest numeric[]:='{}';
 predecessors integer[]:='{}';successors integer[]:='{}';weights numeric[]:='{}';indegree integer[]:='{}';visited boolean[]:='{}';ordering integer[]:='{}';
 n integer;m integer;i integer;j integer;k integer;chosen integer;u integer;v integer;lag_seconds integer;kind text;edge_id uuid;key text;
 diagnostics jsonb:='[]';nodes jsonb:='[]';advice jsonb:='[]';cycle_ids jsonb;horizon numeric;minimum_us numeric;maximum_us numeric;
 range_ok boolean:=true;cycle boolean:=false;temporal_ok boolean:=true;document jsonb;
BEGIN
 windows:=eogp.validate_timetable_windows(p_windows);n:=jsonb_array_length(windows);
 IF jsonb_typeof(p_document) IS DISTINCT FROM 'object' OR NOT(p_document ?& ARRAY['schemaVersion','links'])
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_document) field WHERE field NOT IN('schemaVersion','links'))
  OR p_document->'schemaVersion' IS DISTINCT FROM '1'::jsonb OR jsonb_typeof(p_document->'links') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_document->'links')>600 THEN
  RAISE EXCEPTION 'bounded explicit production dependency document required' USING ERRCODE='22023';END IF;
 FOR w IN SELECT value FROM jsonb_array_elements(windows) LOOP
  ids:=array_append(ids,(w->>'taskId')::uuid);
  starts:=array_append(starts,extract(epoch FROM(w->>'startsAt')::timestamptz)*1000000);
  ends:=array_append(ends,extract(epoch FROM(w->>'endsAt')::timestamptz)*1000000);
  durations:=array_append(durations,ends[cardinality(ends)]-starts[cardinality(starts)]);
  indegree:=array_append(indegree,0);visited:=array_append(visited,false);
 END LOOP;
 FOR link IN SELECT value FROM jsonb_array_elements(p_document->'links') LOOP
  IF jsonb_typeof(link) IS DISTINCT FROM 'object' OR NOT(link ?& ARRAY['id','predecessorTaskId','successorTaskId','kind','lagSeconds'])
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(link) field WHERE field NOT IN('id','predecessorTaskId','successorTaskId','kind','lagSeconds'))
   OR jsonb_typeof(link->'id') IS DISTINCT FROM 'string' OR(link->>'id')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR jsonb_typeof(link->'predecessorTaskId') IS DISTINCT FROM 'string' OR(link->>'predecessorTaskId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR jsonb_typeof(link->'successorTaskId') IS DISTINCT FROM 'string' OR(link->>'successorTaskId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR jsonb_typeof(link->'kind') IS DISTINCT FROM 'string' OR(link->>'kind') NOT IN('finish_start','start_start','finish_finish')
   OR jsonb_typeof(link->'lagSeconds') IS DISTINCT FROM 'number' OR(link->>'lagSeconds')!~'^-?(0|[1-9][0-9]{0,7})$' THEN
   RAISE EXCEPTION 'strict typed production dependency required' USING ERRCODE='22023';END IF;
  u:=array_position(ids,(link->>'predecessorTaskId')::uuid);v:=array_position(ids,(link->>'successorTaskId')::uuid);
  edge_id:=(link->>'id')::uuid;kind:=link->>'kind';lag_seconds:=(link->>'lagSeconds')::integer;
  key:=u::text||':'||v::text||':'||kind;
  IF u IS NULL OR v IS NULL OR u=v OR edge_id=ANY(link_ids) OR key=ANY(keys) OR lag_seconds NOT BETWEEN -2678400 AND 2678400 THEN
   RAISE EXCEPTION 'distinct placed endpoints, unique links and bounded explicit lag required' USING ERRCODE='22023';END IF;
  link_ids:=array_append(link_ids,edge_id);keys:=array_append(keys,key);
  predecessors:=array_append(predecessors,u);successors:=array_append(successors,v);indegree[v]:=indegree[v]+1;
  weights:=array_append(weights,lag_seconds::numeric*1000000+CASE kind
   WHEN 'finish_start' THEN durations[u] WHEN 'finish_finish' THEN durations[u]-durations[v] ELSE 0 END);
  links:=links||jsonb_build_array(jsonb_build_object('id',edge_id,'predecessorTaskId',ids[u],'successorTaskId',ids[v],'kind',kind,'lagSeconds',lag_seconds));
 END LOOP;
 document:=jsonb_build_object('schemaVersion',1,'links',links);m:=cardinality(predecessors);earliest:=starts;
 FOR k IN 1..n LOOP
  chosen:=NULL;
  FOR i IN 1..n LOOP IF NOT visited[i] AND indegree[i]=0 THEN chosen:=i;EXIT;END IF;END LOOP;
  IF chosen IS NULL THEN cycle:=true;EXIT;END IF;
  visited[chosen]:=true;ordering:=array_append(ordering,chosen);
  FOR j IN 1..m LOOP IF predecessors[j]=chosen THEN
   v:=successors[j];earliest[v]:=greatest(earliest[v],earliest[chosen]+weights[j]);indegree[v]:=indegree[v]-1;
  END IF;END LOOP;
 END LOOP;
 IF cycle THEN
  SELECT coalesce(jsonb_agg(ids[pos] ORDER BY pos),'[]') INTO cycle_ids FROM generate_subscripts(ids,1) pos WHERE NOT visited[pos];
  diagnostics:=diagnostics||jsonb_build_array(jsonb_build_object('code','cycle','blockedTaskIds',cycle_ids));
 END IF;
 FOR j IN 1..m LOOP
  u:=predecessors[j];v:=successors[j];
  IF starts[v]<starts[u]+weights[j] THEN
   temporal_ok:=false;diagnostics:=diagnostics||jsonb_build_array(jsonb_build_object('code','temporal_conflict','linkId',link_ids[j],
    'predecessorTaskId',ids[u],'successorTaskId',ids[v],'requiredShiftMicroseconds',trunc(starts[u]+weights[j]-starts[v])::text));
  END IF;
 END LOOP;
 minimum_us:=extract(epoch FROM timestamptz '0001-01-01 00:00:00Z')*1000000;
 maximum_us:=extract(epoch FROM timestamptz '9999-12-31 23:59:59.999999Z')*1000000;
 IF NOT cycle THEN
  horizon:=NULL;
  FOR i IN 1..n LOOP
   horizon:=greatest(horizon,earliest[i]+durations[i]);
   IF earliest[i]<minimum_us OR earliest[i]+durations[i]>maximum_us THEN range_ok:=false;END IF;
  END LOOP;
  IF NOT range_ok THEN diagnostics:=diagnostics||jsonb_build_array(jsonb_build_object('code','range_exceeded'));
  ELSE
   FOR i IN 1..n LOOP latest:=array_append(latest,horizon-durations[i]);END LOOP;
   FOR k IN REVERSE n..1 LOOP
    u:=ordering[k];FOR j IN 1..m LOOP IF predecessors[j]=u THEN latest[u]:=least(latest[u],latest[successors[j]]-weights[j]);END IF;END LOOP;
   END LOOP;
   FOR i IN 1..n LOOP
    nodes:=nodes||jsonb_build_array(jsonb_build_object('taskId',ids[i],
     'earliestStartsAt',eogp.production_instant_from_us(earliest[i]),'earliestEndsAt',eogp.production_instant_from_us(earliest[i]+durations[i]),
     'latestStartsAt',eogp.production_instant_from_us(latest[i]),'slackMicroseconds',trunc(latest[i]-earliest[i])::text,'critical',latest[i]=earliest[i]));
    IF earliest[i]<>starts[i] THEN advice:=advice||jsonb_build_array(jsonb_build_object('taskId',ids[i],
     'beforeStartsAt',eogp.production_instant_from_us(starts[i]),'beforeEndsAt',eogp.production_instant_from_us(ends[i]),
     'suggestedStartsAt',eogp.production_instant_from_us(earliest[i]),'suggestedEndsAt',eogp.production_instant_from_us(earliest[i]+durations[i])));END IF;
   END LOOP;
  END IF;
 END IF;
 RETURN jsonb_build_object('document',document,'acyclic',NOT cycle,'feasible',NOT cycle AND temporal_ok AND range_ok,
  'diagnostics',diagnostics,'nodes',nodes,'advisoryChanges',advice,
  'horizonEndsAt',CASE WHEN NOT cycle AND range_ok AND horizon IS NOT NULL THEN eogp.production_instant_from_us(horizon) END,
  'assumptions',jsonb_build_object('releaseInstants','explicit_window_starts','durations','explicit_elapsed_windows','lags','elapsed_absolute_seconds',
   'horizon','latest_earliest_proposed_end','resourceOrCalendarConstraints',false));
END;
$$;

REVOKE ALL ON FUNCTION eogp.production_instant_from_us(numeric),eogp.analyze_production_dependencies(jsonb,jsonb)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Explicit v1/v2 fingerprinting keeps every original immutable receipt valid.
CREATE FUNCTION eogp.production_plan_fingerprint(p_source jsonb,p_windows jsonb,p_document jsonb,p_format integer)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
 SELECT encode(sha256(convert_to((CASE WHEN p_format=2 THEN jsonb_build_object('source',p_source,'windows',p_windows,'dependencies',p_document)
  ELSE jsonb_build_object('source',p_source,'windows',p_windows) END)::text,'UTF8')),'hex');
$$;

CREATE FUNCTION eogp.guard_production_plan_format()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF NEW.planning_format=1 AND EXISTS(SELECT 1 FROM eogp.event_timetable_revisions WHERE organization_id=NEW.organization_id
  AND event_id=NEW.event_id AND version=NEW.previous_version AND planning_format=2) THEN
  RAISE EXCEPTION 'current graph-aware plan client required; original receipts remain recoverable' USING ERRCODE='P2741';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER production_plan_format_guard BEFORE INSERT ON eogp.event_timetable_revisions
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_production_plan_format();

CREATE OR REPLACE FUNCTION eogp.assert_timetable_graph(p_org uuid,p_event uuid,p_version integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_timetable_revisions;prior eogp.event_timetable_revisions;windows jsonb;expected jsonb;analysis jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'timetable tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'timetable history missing' USING ERRCODE='P2732';END IF;
 windows:=eogp.timetable_windows(p_org,p_event,p_version);
 IF r.planning_format=1 AND r.dependency_document IS DISTINCT FROM '{"schemaVersion":1,"links":[]}'::jsonb THEN
  RAISE EXCEPTION 'legacy timetable dependency provenance differs' USING ERRCODE='P2742';END IF;
 IF r.planning_format=2 THEN
  analysis:=eogp.analyze_production_dependencies(windows,r.dependency_document);
  IF analysis->'document' IS DISTINCT FROM r.dependency_document OR NOT(analysis->>'acyclic')::boolean
   OR(r.stage<>'draft' AND NOT(analysis->>'feasible')::boolean)
   OR(r.stage='draft' AND r.dependency_document IS DISTINCT FROM(eogp.analyze_production_dependencies(windows,r.request->'input'->'dependencyDocument'))->'document') THEN
   RAISE EXCEPTION 'production dependency provenance differs' USING ERRCODE='P2742';END IF;
 END IF;
 IF r.previous_version IS NOT NULL THEN
  SELECT * INTO prior FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.previous_version;
 END IF;
 IF r.planning_format=2 AND r.stage<>'draft' AND(prior.planning_format IS DISTINCT FROM 2 OR prior.dependency_document IS DISTINCT FROM r.dependency_document) THEN
  RAISE EXCEPTION 'reviewed dependency lineage differs' USING ERRCODE='P2742';END IF;
 expected:=jsonb_build_object('commandId',r.command_id,'eventId',r.event_id,'version',r.version,'stage',r.stage,
  'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'sourceFingerprint',r.source_fingerprint);
 IF r.receipt IS DISTINCT FROM expected OR r.source_fingerprint IS DISTINCT FROM eogp.production_plan_fingerprint(r.source_snapshot,windows,r.dependency_document,r.planning_format)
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

CREATE OR REPLACE FUNCTION eogp.read_event_timetable(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_version integer DEFAULT NULL,p_task_offset integer DEFAULT 0,p_history_offset integer DEFAULT 0)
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
 fingerprint:=eogp.production_plan_fingerprint(source,windows,r.dependency_document,coalesce(r.planning_format,1));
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

CREATE FUNCTION eogp.execute_production_plan(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_timetable_revisions;head integer;expected integer;keys text[];windows jsonb;source jsonb;fingerprint text;stage text;
 acknowledged boolean:=false;actor_name text;recorded timestamptz;receipt jsonb;item record;document jsonb;analysis jsonb;
BEGIN
 IF p_command IS NULL OR p_action IS NULL OR p_action NOT IN('save','review','publish') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'documented timetable command required' USING ERRCODE='22023';END IF;
 keys:=CASE p_action WHEN 'save' THEN ARRAY['expectedVersion','windows','dependencyDocument','reason'] WHEN 'review' THEN ARRAY['expectedVersion','reviewFingerprint','acknowledgedUnplanned','reason']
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
 IF p_action='save' THEN windows:=eogp.validate_timetable_windows(p_input->'windows');document:=p_input->'dependencyDocument';stage:='draft';
 ELSE
  IF p_action='review' AND r.stage IS DISTINCT FROM 'draft' OR p_action='publish' AND r.stage IS DISTINCT FROM 'reviewed' THEN
   RAISE EXCEPTION 'save, review and publication are separate explicit actions' USING ERRCODE='P2731';END IF;
  IF r.planning_format IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'save an explicit graph-aware draft before review' USING ERRCODE='P2741';END IF;
  document:=r.dependency_document;
  windows:=eogp.timetable_windows(p_org,p_event,head);stage:=CASE p_action WHEN 'review' THEN 'reviewed' ELSE 'published' END;
  acknowledged:=CASE p_action WHEN 'review' THEN(p_input->>'acknowledgedUnplanned')::boolean ELSE r.acknowledged_unplanned END;
  IF jsonb_array_length(windows)=0 THEN RAISE EXCEPTION 'a publication needs at least one explicit window' USING ERRCODE='22023';END IF;
 END IF;
 analysis:=eogp.analyze_production_dependencies(windows,document);document:=analysis->'document';
 IF NOT(analysis->>'acyclic')::boolean THEN RAISE EXCEPTION 'dependency cycles cannot be saved' USING ERRCODE='22023';END IF;
 IF p_action<>'save' AND NOT(analysis->>'feasible')::boolean THEN RAISE EXCEPTION 'review a feasible explicit dependency schedule' USING ERRCODE='P2741';END IF;
 source:=eogp.timetable_source(p_org,p_event,windows);
 IF(source->>'inventoryLimited')::boolean OR(source->>'invalidPlacedCount')::integer<>0 THEN RAISE EXCEPTION 'unsupported task or timetable inventory limit' USING ERRCODE='22023';END IF;
 fingerprint:=eogp.production_plan_fingerprint(source,windows,document,2);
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
  actor_name_snapshot,reason,recorded_at,timezone_name,source_snapshot,source_fingerprint,acknowledged_unplanned,request,receipt,planning_format,dependency_document)
 VALUES(p_org,p_event,head+1,nullif(head,0),stage,p_actor,p_staff,p_command,actor_name,btrim(p_input->>'reason'),recorded,source->'context'->>'timezone',source,fingerprint,
  acknowledged,jsonb_build_object('action',p_action,'input',p_input),receipt,2,document);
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

REVOKE ALL ON FUNCTION eogp.production_plan_fingerprint(jsonb,jsonb,jsonb,integer),eogp.guard_production_plan_format()
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.execute_production_plan(uuid,uuid,uuid,uuid,uuid,text,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.execute_production_plan(uuid,uuid,uuid,uuid,uuid,text,jsonb) TO eventor_runtime;

CREATE FUNCTION eogp.preview_production_plan(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE windows jsonb;analysis jsonb;source jsonb;head integer;result jsonb;
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR NOT(p_input ?& ARRAY['expectedVersion','windows','dependencyDocument'])
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) field WHERE field NOT IN('expectedVersion','windows','dependencyDocument'))
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$' THEN
  RAISE EXCEPTION 'explicit bounded production preview required' USING ERRCODE='22023';END IF;
 SELECT coalesce(max(version),0) INTO head FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event;
 IF head<>(p_input->>'expectedVersion')::integer THEN RAISE EXCEPTION 'production plan head changed' USING ERRCODE='P2731';END IF;
 windows:=eogp.validate_timetable_windows(p_input->'windows');analysis:=eogp.analyze_production_dependencies(windows,p_input->'dependencyDocument');
 source:=eogp.timetable_source(p_org,p_event,windows);
 IF(source->>'inventoryLimited')::boolean OR(source->>'invalidPlacedCount')::integer<>0 THEN
  RAISE EXCEPTION 'unsupported task or production inventory limit' USING ERRCODE='22023';END IF;
 result:=jsonb_build_object('expectedVersion',head,'windows',windows,'dependencyDocument',analysis->'document','analysis',analysis,
  'source',source,'fingerprint',eogp.production_plan_fingerprint(source,windows,analysis->'document',2),'asOf',clock_timestamp());
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF source IS DISTINCT FROM eogp.timetable_source(p_org,p_event,windows)
  OR head IS DISTINCT FROM(SELECT coalesce(max(version),0) FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event) THEN
  RAISE EXCEPTION 'production sources changed during preview' USING ERRCODE='P2731';END IF;
 RETURN result;
END;
$$;

CREATE FUNCTION eogp.read_production_plan(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_version integer DEFAULT NULL,p_task_offset integer DEFAULT 0,p_history_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE base jsonb;r eogp.event_timetable_revisions;windows jsonb;document jsonb;analysis jsonb;unavailable text;
BEGIN
 base:=eogp.read_event_timetable(p_org,p_actor,p_staff,p_event,p_version,p_task_offset,p_history_offset);
 IF base->'canManage'='false'::jsonb THEN RETURN base;END IF;
 SELECT * INTO r FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=(base->'revision'->>'version')::integer;
 windows:=coalesce(base->'revision'->'windows','[]'::jsonb);document:=coalesce(r.dependency_document,'{"schemaVersion":1,"links":[]}'::jsonb);
 BEGIN analysis:=eogp.analyze_production_dependencies(windows,document);
 EXCEPTION WHEN invalid_parameter_value OR datetime_field_overflow OR invalid_datetime_format THEN
  IF r.planning_format IS DISTINCT FROM 1 THEN RAISE;END IF;
  -- Earlier accepted instants can normalize beyond the four-digit graph
  -- analysis envelope. Preserve the complete retained projection and receipt.
  analysis:=NULL;unavailable:='unsupported_legacy_window';
 END;
 base:=base||jsonb_build_object('planningFormat',coalesce(r.planning_format,2),'dependencyDocument',document,
  'analysis',analysis,'analysisUnavailable',unavailable);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF base->'currentSource' IS DISTINCT FROM eogp.timetable_source(p_org,p_event,windows)
  OR(base->>'headVersion')::integer IS DISTINCT FROM(SELECT coalesce(max(version),0) FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event) THEN
  RAISE EXCEPTION 'production sources changed during read' USING ERRCODE='P2731';END IF;
 RETURN base;
END;
$$;

REVOKE ALL ON FUNCTION eogp.preview_production_plan(uuid,uuid,uuid,uuid,jsonb),
 eogp.read_production_plan(uuid,uuid,uuid,uuid,integer,integer,integer) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.preview_production_plan(uuid,uuid,uuid,uuid,jsonb),
 eogp.read_production_plan(uuid,uuid,uuid,uuid,integer,integer,integer) TO eventor_runtime;
