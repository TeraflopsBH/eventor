-- ADR0098. Unpublished candidate; published SQL1–280 remains frozen.
-- Internal coordination only. No permission/provisioning or owning-domain changes.
CREATE TABLE eogp.event_issue_commands (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,
 command_id uuid NOT NULL,target_kind text NOT NULL CHECK(target_kind IN('issue','severity')),target_id uuid NOT NULL,
 action text NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(jsonb_typeof(request)='object' AND jsonb_typeof(receipt)='object'),CHECK(isfinite(recorded_at))
);
CREATE TABLE eogp.event_issue_severity_revisions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,option_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 previous_version integer,label text NOT NULL CHECK(length(label) BETWEEN 1 AND 80),retired boolean NOT NULL,
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 reason text NOT NULL,recorded_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,event_id,option_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,option_id,previous_version) REFERENCES eogp.event_issue_severity_revisions(organization_id,event_id,option_id,version),
 FOREIGN KEY(organization_id,actor_membership_id,command_id) REFERENCES eogp.event_issue_commands(organization_id,actor_membership_id,command_id) DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),CHECK(isfinite(recorded_at))
);
CREATE TABLE eogp.event_issue_revisions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,issue_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 previous_version integer,cycle integer NOT NULL CHECK(cycle BETWEEN 1 AND version),
 stage text NOT NULL CHECK(stage IN('reported','triaged','assigned','proposed','reviewed','resolved','closed')),
 title text NOT NULL CHECK(length(title) BETWEEN 2 AND 160),summary text NOT NULL CHECK(length(summary) BETWEEN 2 AND 2000),
 severity_option_id uuid,severity_option_version integer,owner_membership_id uuid,owner_name_snapshot text,
 task_id uuid,source_snapshot jsonb NOT NULL,source_fingerprint text NOT NULL CHECK(source_fingerprint~'^[a-f0-9]{64}$'),
 proposal jsonb,review jsonb,resolution jsonb,
 creator_membership_id uuid NOT NULL,private_context_ciphertext bytea,private_context_fingerprint text,
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN('report','edit','triage','assign','propose','review','resolve','close','reopen','refresh_source')),
 actor_name_snapshot text NOT NULL,reason text NOT NULL,recorded_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,event_id,issue_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,issue_id,previous_version) REFERENCES eogp.event_issue_revisions(organization_id,event_id,issue_id,version),
 FOREIGN KEY(organization_id,event_id,severity_option_id,severity_option_version) REFERENCES eogp.event_issue_severity_revisions(organization_id,event_id,option_id,version),
 FOREIGN KEY(organization_id,owner_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,creator_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,event_id,task_id) REFERENCES eogp.event_responsibility_assignments(organization_id,event_id,id),
 FOREIGN KEY(organization_id,actor_membership_id,command_id) REFERENCES eogp.event_issue_commands(organization_id,actor_membership_id,command_id) DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),CHECK(isfinite(recorded_at)),
 CHECK((severity_option_id IS NULL)=(severity_option_version IS NULL)),CHECK((owner_membership_id IS NULL)=(owner_name_snapshot IS NULL)),
 CHECK((private_context_ciphertext IS NULL)=(private_context_fingerprint IS NULL)),
 CHECK(private_context_ciphertext IS NULL OR(octet_length(private_context_ciphertext) BETWEEN 32 AND 12000 AND substring(private_context_ciphertext FROM 1 FOR 3)=decode('455631','hex') AND private_context_fingerprint~'^[a-f0-9]{64}$')),
 CHECK(jsonb_typeof(source_snapshot)='object'),CHECK(proposal IS NULL OR jsonb_typeof(proposal)='object'),
 CHECK(review IS NULL OR jsonb_typeof(review)='object'),CHECK(resolution IS NULL OR jsonb_typeof(resolution)='object')
);
CREATE INDEX operational_issue_event_head_idx ON eogp.event_issue_revisions(organization_id,event_id,issue_id,version DESC);
CREATE INDEX operational_issue_owner_head_idx ON eogp.event_issue_revisions(organization_id,owner_membership_id,event_id,issue_id,version DESC);
CREATE INDEX operational_issue_severity_head_idx ON eogp.event_issue_severity_revisions(organization_id,event_id,option_id,version DESC);
DO $$ DECLARE selected text;BEGIN
 FOREACH selected IN ARRAY ARRAY['event_issue_commands','event_issue_severity_revisions','event_issue_revisions'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',selected);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',selected);
  EXECUTE format('CREATE POLICY tenant_isolation ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',selected);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',selected);
  EXECUTE format('CREATE TRIGGER operational_issue_immutable BEFORE UPDATE OR DELETE ON eogp.%I FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history()',selected);
 END LOOP;
END $$;

CREATE FUNCTION eogp.operational_issue_text(p_value jsonb,p_min integer,p_max integer,p_multiline boolean DEFAULT true) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE result text;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'ordinary issue text required' USING ERRCODE='22023';END IF;
 result:=btrim(p_value#>>'{}',E' \t\n\r');
 IF length(result) NOT BETWEEN p_min AND p_max OR (NOT p_multiline AND result~'[[:cntrl:]]') OR (p_multiline AND translate(result,E'\n\r\t','')~'[[:cntrl:]]') THEN RAISE EXCEPTION 'invalid ordinary issue text' USING ERRCODE='22023';END IF;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.operational_issue_fingerprint(p_source jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $$ SELECT encode(sha256(convert_to(p_source::text,'UTF8')),'hex'); $$;

-- Qualification of another member, never actor-context impersonation.
CREATE FUNCTION eogp.operational_issue_member_manager(p_org uuid,p_member uuid,p_event uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE needed text;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'ordinary issue tenant required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
  WHERE m.organization_id=p_org AND m.id=p_member AND m.status='active' AND u.status='active' FOR SHARE OF m,u;
 IF NOT FOUND THEN RETURN false;END IF;
 FOREACH needed IN ARRAY ARRAY['event.manage','task.assign'] LOOP
  PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_member AND g.revoked_at IS NULL
    AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code=needed
    AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event)) FOR SHARE OF g,rp;
  IF NOT FOUND THEN RETURN false;END IF;
  IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_member AND g.revoked_at IS NULL
    AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code=needed
    AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event))) THEN RETURN false;END IF;
 END LOOP;
 -- Re-evaluate both permissions after every lock wait, not just the last code.
 RETURN EXISTS(SELECT 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
   WHERE m.organization_id=p_org AND m.id=p_member AND m.status='active' AND u.status='active')
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['event.manage','task.assign']) required(code) WHERE NOT EXISTS(
   SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
    WHERE g.organization_id=p_org AND g.membership_id=p_member AND g.revoked_at IS NULL
     AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code=required.code
     AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event))));
END;
$$;
CREATE FUNCTION eogp.operational_issue_member_owner(p_org uuid,p_member uuid,p_event uuid,p_task uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF eogp.operational_issue_member_manager(p_org,p_member,p_event) THEN RETURN true;END IF;
 IF p_task IS NULL OR NOT eogp.checklist_member_qualified(p_org,p_member,p_event,p_task) THEN RETURN false;END IF;
 PERFORM eogp.assert_checklist_graph(p_org,p_task);
 RETURN EXISTS(SELECT 1 FROM eogp.event_responsibility_assignments a JOIN eogp.event_checklist_metadata m ON m.organization_id=a.organization_id AND m.event_id=a.event_id AND m.task_id=a.id
  WHERE a.organization_id=p_org AND a.event_id=p_event AND a.id=p_task AND a.performing_party_kind='organization'
   AND a.performing_organization_id=p_org AND a.performing_membership_id=p_member);
END;
$$;
CREATE FUNCTION eogp.assert_operational_issue_context(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_write boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE state text;
BEGIN
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 SELECT status INTO state FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ordinary issues unavailable' USING ERRCODE='P0002';END IF;
 IF p_write AND state IN('cancelled','archived') THEN RAISE EXCEPTION 'ordinary issues are read only' USING ERRCODE='55000';END IF;
END;
$$;
CREATE FUNCTION eogp.operational_issue_source(p_org uuid,p_event uuid,p_task uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE event_row eogp.events;task jsonb;result jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'ordinary issue tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO event_row FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ordinary issue source unavailable' USING ERRCODE='P0002';END IF;
 IF p_task IS NOT NULL THEN
  task:=eogp.readiness_task_source(p_org,p_event,p_task);
  -- Explicit allowlist: never inherit evidence notes or future private fields.
  task:=jsonb_build_object('taskId',task->'taskId','revision',task->'revision','assignmentEpoch',task->'assignmentEpoch',
   'label',task->'label','status',task->'status','dueAt',task->'dueAt','assigneeMembershipId',task->'assigneeMembershipId','assigneeName',task->'assigneeName');
 END IF;
 result:=jsonb_build_object('kind',CASE WHEN p_task IS NULL THEN 'event' ELSE 'task' END,'eventId',p_event,
  'currentRevision',event_row.current_revision,'detailsRevision',event_row.details_revision,'eventStatus',event_row.status,'eventTitle',event_row.title,'task',task);
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.operational_issue_request(p_action text,p_input jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
 SELECT jsonb_build_object('action',p_action,'input',p_input-'privateContextCiphertext');
$$;
CREATE FUNCTION eogp.assert_operational_issue_access(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_issue uuid,p_action text,p_write boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r eogp.event_issue_revisions;manager boolean;
BEGIN
 PERFORM eogp.assert_operational_issue_context(p_org,p_actor,p_staff,p_event,p_write);
 manager:=eogp.readiness_manager(p_org,p_actor,p_event);
 IF p_action IN('report','severity','source','owners') THEN
  IF NOT manager THEN RAISE EXCEPTION 'current event and task coordination required' USING ERRCODE='42501';END IF;RETURN;
 END IF;
 SELECT * INTO r FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=p_event AND issue_id=p_issue ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR(NOT manager AND(r.owner_membership_id IS DISTINCT FROM p_actor OR NOT eogp.operational_issue_member_owner(p_org,p_actor,p_event,r.task_id))) THEN
  RAISE EXCEPTION 'ordinary issue unavailable' USING ERRCODE='P0002';END IF;
 IF p_action='private_context' THEN
  IF NOT manager OR r.creator_membership_id IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'protected context unavailable' USING ERRCODE='42501';END IF;
 ELSIF p_action='propose' THEN
  IF r.owner_membership_id IS DISTINCT FROM p_actor OR NOT eogp.operational_issue_member_owner(p_org,p_actor,p_event,r.task_id) THEN RAISE EXCEPTION 'current selected owner required' USING ERRCODE='42501';END IF;
 ELSIF p_action<>'read' AND NOT manager THEN RAISE EXCEPTION 'current issue coordination required' USING ERRCODE='42501';END IF;
END;
$$;
-- Close helper access before installing the public workflow.
DO $$ DECLARE routine record;BEGIN
 FOR routine IN SELECT oid::regprocedure::text signature FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND proname=ANY(ARRAY[
  'operational_issue_text','operational_issue_fingerprint','operational_issue_member_manager','operational_issue_member_owner',
  'assert_operational_issue_context','operational_issue_source','operational_issue_request','assert_operational_issue_access']) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine.signature);
 END LOOP;
END $$;
CREATE FUNCTION eogp.operational_issue_summary(p_row eogp.event_issue_revisions) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT jsonb_build_object('issueId',p_row.issue_id,'version',p_row.version,'cycle',p_row.cycle,'stage',p_row.stage,
  'title',p_row.title,'summary',p_row.summary,'severity',CASE WHEN p_row.severity_option_id IS NULL THEN NULL ELSE
   (SELECT jsonb_build_object('optionId',s.option_id,'version',s.version,'label',s.label,'retired',s.retired)
    FROM eogp.event_issue_severity_revisions s WHERE s.organization_id=p_row.organization_id AND s.event_id=p_row.event_id AND s.option_id=p_row.severity_option_id AND s.version=p_row.severity_option_version) END,
  'ownerMembershipId',p_row.owner_membership_id,'ownerName',p_row.owner_name_snapshot,'taskId',p_row.task_id,'updatedAt',p_row.recorded_at);
$$;
CREATE FUNCTION eogp.operational_issue_history(p_row eogp.event_issue_revisions) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT eogp.operational_issue_summary(p_row)||jsonb_build_object('action',p_row.action,'commandId',p_row.command_id,
  'recordedByMembershipId',p_row.actor_membership_id,'recordedByName',p_row.actor_name_snapshot,'reason',p_row.reason,
  'source',p_row.source_snapshot,'sourceFingerprint',p_row.source_fingerprint,'proposal',p_row.proposal,'review',p_row.review,'resolution',p_row.resolution);
$$;
CREATE FUNCTION eogp.recover_operational_issue(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_issue uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE command eogp.event_issue_commands;r eogp.event_issue_revisions;
BEGIN
 IF p_current IS NULL THEN RAISE EXCEPTION 'explicit recovery mode required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_issue,p_action,p_current);
 SELECT * INTO command FROM eogp.event_issue_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND THEN IF p_current THEN RAISE EXCEPTION 'ordinary issue receipt unavailable' USING ERRCODE='P2811';END IF;RETURN NULL;END IF;
 IF command.target_kind<>'issue' OR command.target_id<>p_issue OR command.event_id<>p_event OR command.action<>p_action
  OR command.request IS DISTINCT FROM eogp.operational_issue_request(p_action,p_input) THEN
  RAISE EXCEPTION 'ordinary issue command intent changed' USING ERRCODE='P2811';END IF;
 SELECT * INTO r FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=p_event AND issue_id=p_issue AND command_id=p_command AND actor_membership_id=p_actor;
 IF NOT FOUND OR command.receipt IS DISTINCT FROM jsonb_build_object('issueId',r.issue_id,'version',r.version,'cycle',r.cycle,'stage',r.stage) THEN RAISE EXCEPTION 'ordinary issue receipt incomplete' USING ERRCODE='P2811';END IF;
 IF p_current AND p_action IN('assign','refresh_source') AND r.owner_membership_id IS NOT NULL AND NOT eogp.operational_issue_member_owner(p_org,r.owner_membership_id,p_event,r.task_id) THEN RAISE EXCEPTION 'selected owner qualification expired' USING ERRCODE='42501';END IF;
 IF p_current AND p_action IN('report','assign','propose','review','resolve','refresh_source')
  AND r.source_snapshot IS DISTINCT FROM eogp.operational_issue_source(p_org,p_event,r.task_id) THEN RAISE EXCEPTION 'ordinary issue source changed' USING ERRCODE='P2812';END IF;
 PERFORM eogp.assert_operational_issue_record(p_org,p_actor,p_command,p_current);
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_issue,p_action,p_current);
 RETURN jsonb_build_object('receipt',command.receipt);
END;
$$;
CREATE FUNCTION eogp.execute_operational_issue(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_issue uuid,p_command uuid,p_action text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_issue_revisions;prior eogp.event_issue_revisions;recovered jsonb;fields text[];
 source jsonb;fingerprint text;expected integer;now_at timestamptz;severity eogp.event_issue_severity_revisions;
 owner_name text;actor_name text;context_hex text;context_fingerprint text;
BEGIN
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_issue,p_action,false);
 recovered:=eogp.recover_operational_issue(p_org,p_actor,p_staff,p_event,p_issue,p_command,p_action,p_input,false);
 IF recovered IS NOT NULL THEN RETURN recovered||jsonb_build_object('_newExecution',false);END IF;
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_issue,p_action,true);
 fields:=CASE p_action
  WHEN 'report' THEN ARRAY['expectedVersion','title','summary','taskId','sourceFingerprint','privateContextCiphertext','privateContextFingerprint','reviewed','reason']
  WHEN 'edit' THEN ARRAY['expectedVersion','title','summary','reviewed','reason']
  WHEN 'triage' THEN ARRAY['expectedVersion','severityOptionId','expectedSeverityVersion','acknowledgedUnclassified','reviewed','reason']
  WHEN 'assign' THEN ARRAY['expectedVersion','ownerMembershipId','sourceFingerprint','reviewed','reason']
  WHEN 'propose' THEN ARRAY['expectedVersion','sourceFingerprint','summary','reviewed','reason']
  WHEN 'review' THEN ARRAY['expectedVersion','sourceFingerprint','decision','reviewed','reason']
  WHEN 'resolve' THEN ARRAY['expectedVersion','sourceFingerprint','summary','reviewed','reason']
  WHEN 'refresh_source' THEN ARRAY['expectedVersion','sourceFingerprint','reviewed','reason']
  WHEN 'close' THEN ARRAY['expectedVersion','reviewed','reason']
  WHEN 'reopen' THEN ARRAY['expectedVersion','reviewed','reason'] END;
 IF fields IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input-fields<>'{}'::jsonb OR NOT(p_input?&fields)
  OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number'
  OR (p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$' OR p_issue IS NULL OR p_command IS NULL THEN
  RAISE EXCEPTION 'invalid reviewed ordinary issue command' USING ERRCODE='22023';END IF;
 expected:=(p_input->>'expectedVersion')::integer;
 SELECT * INTO prior FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=p_event AND issue_id=p_issue ORDER BY version DESC LIMIT 1;
 IF expected<>coalesce(prior.version,0) OR expected>=999999999 THEN RAISE EXCEPTION 'ordinary issue version changed' USING ERRCODE='P2811';END IF;
 IF p_action='report' THEN
  IF prior.version IS NOT NULL OR expected<>0 OR jsonb_typeof(p_input->'taskId') NOT IN('string','null') THEN RAISE EXCEPTION 'invalid ordinary issue report' USING ERRCODE='22023';END IF;
  r.task_id:=CASE WHEN p_input->'taskId'='null'::jsonb THEN NULL ELSE(p_input->>'taskId')::uuid END;
  r.title:=eogp.operational_issue_text(p_input->'title',2,160,false);r.summary:=eogp.operational_issue_text(p_input->'summary',2,2000);
  r.cycle:=1;r.stage:='reported';r.creator_membership_id:=p_actor;
  IF p_input->'privateContextCiphertext'='null'::jsonb AND p_input->'privateContextFingerprint'='null'::jsonb THEN NULL;
  ELSE
   IF jsonb_typeof(p_input->'privateContextCiphertext') IS DISTINCT FROM 'string' OR jsonb_typeof(p_input->'privateContextFingerprint') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'invalid protected context envelope' USING ERRCODE='22023';END IF;
   context_hex:=p_input->>'privateContextCiphertext';context_fingerprint:=p_input->>'privateContextFingerprint';
   IF length(context_hex) NOT BETWEEN 64 AND 24000 OR length(context_hex)%2<>0 OR context_hex!~'^[a-f0-9]+$' OR context_fingerprint!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'invalid protected context envelope' USING ERRCODE='22023';END IF;
   r.private_context_ciphertext:=decode(context_hex,'hex');r.private_context_fingerprint:=context_fingerprint;
  END IF;
 ELSE
  IF prior.version IS NULL THEN RAISE EXCEPTION 'ordinary issue unavailable' USING ERRCODE='P0002';END IF;
  r:=prior;
 END IF;
 source:=eogp.operational_issue_source(p_org,p_event,r.task_id);fingerprint:=eogp.operational_issue_fingerprint(source);
 IF p_action IN('report','assign','propose','review','resolve','refresh_source')
  AND(jsonb_typeof(p_input->'sourceFingerprint') IS DISTINCT FROM 'string' OR p_input->>'sourceFingerprint' IS DISTINCT FROM fingerprint) THEN
  RAISE EXCEPTION 'ordinary issue source changed; refresh and review it' USING ERRCODE='P2812';END IF;
 IF p_action IN('assign','propose','review','resolve') AND source IS DISTINCT FROM prior.source_snapshot THEN RAISE EXCEPTION 'ordinary issue recorded source is stale' USING ERRCODE='P2812';END IF;
 now_at:=clock_timestamp();
 CASE p_action
 WHEN 'report' THEN r.source_snapshot:=source;r.source_fingerprint:=fingerprint;
 WHEN 'edit' THEN
  IF prior.stage IN('resolved','closed') THEN RAISE EXCEPTION 'reopen the recorded issue first' USING ERRCODE='P2811';END IF;
  r.title:=eogp.operational_issue_text(p_input->'title',2,160,false);r.summary:=eogp.operational_issue_text(p_input->'summary',2,2000);
  r.stage:=CASE WHEN prior.stage='reported' THEN 'reported' WHEN r.owner_membership_id IS NOT NULL THEN 'assigned' ELSE 'triaged' END;
  r.proposal:=NULL;r.review:=NULL;r.resolution:=NULL;
 WHEN 'triage' THEN
  IF prior.stage IN('resolved','closed') OR jsonb_typeof(p_input->'acknowledgedUnclassified') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'invalid ordinary issue triage' USING ERRCODE='P2811';END IF;
  IF p_input->'severityOptionId'='null'::jsonb THEN
   IF p_input->'expectedSeverityVersion' IS DISTINCT FROM 'null'::jsonb OR p_input->'acknowledgedUnclassified' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'review unclassified severity explicitly' USING ERRCODE='22023';END IF;
   r.severity_option_id:=NULL;r.severity_option_version:=NULL;
  ELSE
   IF jsonb_typeof(p_input->'severityOptionId') IS DISTINCT FROM 'string' OR jsonb_typeof(p_input->'expectedSeverityVersion') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'current severity option required' USING ERRCODE='22023';END IF;
   SELECT * INTO severity FROM eogp.event_issue_severity_revisions WHERE organization_id=p_org AND event_id=p_event AND option_id=(p_input->>'severityOptionId')::uuid ORDER BY version DESC LIMIT 1;
   IF NOT FOUND OR severity.retired OR severity.version::text IS DISTINCT FROM p_input->>'expectedSeverityVersion' THEN RAISE EXCEPTION 'severity option changed or retired' USING ERRCODE='P2811';END IF;
   r.severity_option_id:=severity.option_id;r.severity_option_version:=severity.version;
  END IF;
  r.stage:='triaged';r.owner_membership_id:=NULL;r.owner_name_snapshot:=NULL;r.proposal:=NULL;r.review:=NULL;r.resolution:=NULL;
 WHEN 'assign' THEN
  IF prior.stage IN('reported','resolved','closed') OR jsonb_typeof(p_input->'ownerMembershipId') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'triage before assignment' USING ERRCODE='P2811';END IF;
  r.owner_membership_id:=(p_input->>'ownerMembershipId')::uuid;
  IF NOT eogp.operational_issue_member_owner(p_org,r.owner_membership_id,p_event,r.task_id) THEN RAISE EXCEPTION 'selected owner is not currently qualified' USING ERRCODE='42501';END IF;
  SELECT u.display_name INTO owner_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=r.owner_membership_id;
  r.owner_name_snapshot:=owner_name;r.stage:='assigned';r.proposal:=NULL;r.review:=NULL;r.resolution:=NULL;
 WHEN 'propose' THEN
  IF prior.stage NOT IN('assigned','proposed') THEN RAISE EXCEPTION 'assigned issue required before proposal' USING ERRCODE='P2811';END IF;
  r.proposal:=jsonb_build_object('summary',eogp.operational_issue_text(p_input->'summary',2,2000),'membershipId',p_actor,'recordedAt',now_at,'version',expected+1);
  r.review:=NULL;r.resolution:=NULL;r.stage:='proposed';
 WHEN 'review' THEN
  IF prior.stage<>'proposed' OR p_input->>'decision' NOT IN('approve','return') OR jsonb_typeof(p_input->'decision') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'current proposal and decision required' USING ERRCODE='P2811';END IF;
  r.review:=jsonb_build_object('decision',p_input->>'decision','membershipId',p_actor,'recordedAt',now_at,'proposalVersion',prior.version);
  r.stage:=CASE WHEN p_input->>'decision'='approve' THEN 'reviewed' ELSE 'assigned' END;r.resolution:=NULL;
 WHEN 'resolve' THEN
  IF prior.stage<>'reviewed' OR prior.review->>'decision' IS DISTINCT FROM 'approve' THEN RAISE EXCEPTION 'explicitly reviewed proposal required' USING ERRCODE='P2811';END IF;
  r.resolution:=jsonb_build_object('summary',eogp.operational_issue_text(p_input->'summary',2,2000),'membershipId',p_actor,'recordedAt',now_at,'reviewVersion',prior.version);
  r.stage:='resolved';
 WHEN 'close' THEN
  IF prior.stage<>'resolved' THEN RAISE EXCEPTION 'record resolution before closure' USING ERRCODE='P2811';END IF;r.stage:='closed';
 WHEN 'reopen' THEN
  IF prior.stage NOT IN('resolved','closed') THEN RAISE EXCEPTION 'resolved or closed issue required' USING ERRCODE='P2811';END IF;
  r.cycle:=prior.cycle+1;r.stage:='triaged';r.owner_membership_id:=NULL;r.owner_name_snapshot:=NULL;r.proposal:=NULL;r.review:=NULL;r.resolution:=NULL;
 WHEN 'refresh_source' THEN
  IF prior.stage IN('resolved','closed') THEN RAISE EXCEPTION 'reopen before refreshing source' USING ERRCODE='P2811';END IF;
  r.source_snapshot:=source;r.source_fingerprint:=fingerprint;r.proposal:=NULL;r.review:=NULL;r.resolution:=NULL;
  IF r.owner_membership_id IS NOT NULL AND NOT eogp.operational_issue_member_owner(p_org,r.owner_membership_id,p_event,r.task_id) THEN r.owner_membership_id:=NULL;r.owner_name_snapshot:=NULL;END IF;
  r.stage:=CASE WHEN prior.stage='reported' THEN 'reported' WHEN r.owner_membership_id IS NULL THEN 'triaged' ELSE 'assigned' END;
 ELSE RAISE EXCEPTION 'unsupported ordinary issue command' USING ERRCODE='22023';
 END CASE;
 SELECT u.display_name INTO actor_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 r.organization_id:=p_org;r.event_id:=p_event;r.issue_id:=p_issue;r.previous_version:=CASE WHEN expected=0 THEN NULL ELSE expected END;r.version:=expected+1;
 r.actor_membership_id:=p_actor;r.staff_session_id:=p_staff;r.command_id:=p_command;r.action:=p_action;r.actor_name_snapshot:=actor_name;
 r.reason:=eogp.operational_issue_text(p_input->'reason',2,2000);r.recorded_at:=now_at;
 INSERT INTO eogp.event_issue_revisions SELECT(r).*;
 INSERT INTO eogp.event_issue_commands(organization_id,event_id,actor_membership_id,staff_session_id,command_id,target_kind,target_id,action,request,receipt,recorded_at)
 VALUES(p_org,p_event,p_actor,p_staff,p_command,'issue',p_issue,p_action,eogp.operational_issue_request(p_action,p_input),jsonb_build_object('issueId',p_issue,'version',r.version,'cycle',r.cycle,'stage',r.stage),now_at);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.issue.'||p_action||'.v1','event_issue',p_issue,jsonb_build_object('eventId',p_event,'commandId',p_command,'version',r.version,'cycle',r.cycle));
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.issue.changed.v1','event_issue',p_issue,jsonb_build_object('eventId',p_event,'issueId',p_issue,'version',r.version),'event.issue:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 RETURN eogp.recover_operational_issue(p_org,p_actor,p_staff,p_event,p_issue,p_command,p_action,p_input,true)||jsonb_build_object('_newExecution',true);
END;
$$;
CREATE FUNCTION eogp.recover_operational_issue_severity(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_option uuid,p_command uuid,p_input jsonb,p_current boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE command eogp.event_issue_commands;s eogp.event_issue_severity_revisions;
BEGIN
 IF p_current IS NULL THEN RAISE EXCEPTION 'explicit recovery mode required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_option,'severity',p_current);
 SELECT * INTO command FROM eogp.event_issue_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF command.target_kind<>'severity' OR command.target_id<>p_option OR command.event_id<>p_event OR command.action<>'severity'
  OR command.request IS DISTINCT FROM jsonb_build_object('action','severity','input',p_input) THEN RAISE EXCEPTION 'severity command intent changed' USING ERRCODE='P2811';END IF;
 SELECT * INTO s FROM eogp.event_issue_severity_revisions WHERE organization_id=p_org AND event_id=p_event AND option_id=p_option AND command_id=p_command AND actor_membership_id=p_actor;
 IF NOT FOUND OR command.receipt IS DISTINCT FROM jsonb_build_object('optionId',s.option_id,'version',s.version,'label',s.label,'retired',s.retired) THEN RAISE EXCEPTION 'severity receipt incomplete' USING ERRCODE='P2811';END IF;
 PERFORM eogp.assert_operational_issue_record(p_org,p_actor,p_command,p_current);
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_option,'severity',p_current);
 RETURN jsonb_build_object('receipt',command.receipt);
END;
$$;
CREATE FUNCTION eogp.execute_operational_issue_severity(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_option uuid,p_command uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE prior eogp.event_issue_severity_revisions;expected integer;label text;retired boolean;reason text;now_at timestamptz;recovered jsonb;receipt jsonb;
BEGIN
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_option,'severity',false);
 recovered:=eogp.recover_operational_issue_severity(p_org,p_actor,p_staff,p_event,p_option,p_command,p_input,false);IF recovered IS NOT NULL THEN RETURN recovered||jsonb_build_object('_newExecution',false);END IF;
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_option,'severity',true);
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input-ARRAY['expectedVersion','label','retired','reviewed','reason']<>'{}'::jsonb
  OR NOT(p_input?&ARRAY['expectedVersion','label','retired','reviewed','reason']) OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$'
  OR jsonb_typeof(p_input->'retired') IS DISTINCT FROM 'boolean' OR p_option IS NULL OR p_command IS NULL THEN RAISE EXCEPTION 'invalid reviewed severity command' USING ERRCODE='22023';END IF;
 expected:=(p_input->>'expectedVersion')::integer;label:=eogp.operational_issue_text(p_input->'label',1,80,false);retired:=(p_input->>'retired')::boolean;reason:=eogp.operational_issue_text(p_input->'reason',2,2000);
 SELECT * INTO prior FROM eogp.event_issue_severity_revisions WHERE organization_id=p_org AND event_id=p_event AND option_id=p_option ORDER BY version DESC LIMIT 1;
 IF expected<>coalesce(prior.version,0) OR expected>=999999999 OR prior.retired OR(expected=0 AND retired) OR(retired AND label IS DISTINCT FROM prior.label) THEN RAISE EXCEPTION 'severity option changed or retired' USING ERRCODE='P2811';END IF;
 IF expected=0 AND(SELECT count(*) FROM(SELECT DISTINCT ON(v.option_id) v.retired FROM eogp.event_issue_severity_revisions v WHERE v.organization_id=p_org AND v.event_id=p_event ORDER BY v.option_id,v.version DESC) heads WHERE NOT heads.retired)>=50 THEN RAISE EXCEPTION 'at most fifty active severity labels' USING ERRCODE='22023';END IF;
 now_at:=clock_timestamp();receipt:=jsonb_build_object('optionId',p_option,'version',expected+1,'label',label,'retired',retired);
 INSERT INTO eogp.event_issue_severity_revisions(organization_id,event_id,option_id,version,previous_version,label,retired,actor_membership_id,staff_session_id,command_id,reason,recorded_at)
 VALUES(p_org,p_event,p_option,expected+1,CASE WHEN expected=0 THEN NULL ELSE expected END,label,retired,p_actor,p_staff,p_command,reason,now_at);
 INSERT INTO eogp.event_issue_commands(organization_id,event_id,actor_membership_id,staff_session_id,command_id,target_kind,target_id,action,request,receipt,recorded_at)
 VALUES(p_org,p_event,p_actor,p_staff,p_command,'severity',p_option,'severity',jsonb_build_object('action','severity','input',p_input),receipt,now_at);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.issue.severity.v1','event_issue_severity',p_option,jsonb_build_object('eventId',p_event,'commandId',p_command,'version',expected+1));
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.issue.severity_changed.v1','event_issue_severity',p_option,jsonb_build_object('eventId',p_event,'optionId',p_option,'version',expected+1),'event.issue.severity:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 RETURN eogp.recover_operational_issue_severity(p_org,p_actor,p_staff,p_event,p_option,p_command,p_input,true)||jsonb_build_object('_newExecution',true);
END;
$$;
CREATE FUNCTION eogp.read_operational_issue_source(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE source jsonb;
BEGIN
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,NULL,'source',false);
 source:=eogp.operational_issue_source(p_org,p_event,p_task);
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,NULL,'source',false);
 RETURN jsonb_build_object('source',source,'sourceFingerprint',eogp.operational_issue_fingerprint(source));
END;
$$;
CREATE FUNCTION eogp.read_operational_issue(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_issue uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_issue_revisions;source jsonb;history jsonb;manager boolean;event_status text;more boolean;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded issue history page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_issue,'read',false);
 SELECT * INTO r FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=p_event AND issue_id=p_issue ORDER BY version DESC LIMIT 1;
 source:=eogp.operational_issue_source(p_org,p_event,r.task_id);manager:=eogp.readiness_manager(p_org,p_actor,p_event);
 SELECT coalesce(jsonb_agg(eogp.operational_issue_history(row_item::eogp.event_issue_revisions) ORDER BY version DESC),'[]') INTO history FROM(
  SELECT * FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=p_event AND issue_id=p_issue ORDER BY version DESC LIMIT 51 OFFSET p_offset) row_item;
 more:=jsonb_array_length(history)>50;IF more THEN history:=history-50;END IF;
 SELECT status INTO event_status FROM eogp.events WHERE organization_id=p_org AND id=p_event;
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_issue,'read',false);
 RETURN eogp.operational_issue_history(r)||jsonb_build_object('currentSource',source,'currentSourceFingerprint',eogp.operational_issue_fingerprint(source),'sourceChanged',source IS DISTINCT FROM r.source_snapshot,
  'canManage',manager,'canPropose',r.stage IN('assigned','proposed') AND r.owner_membership_id=p_actor AND eogp.operational_issue_member_owner(p_org,p_actor,p_event,r.task_id),
  'canReadPrivateContext',manager AND r.creator_membership_id=p_actor,'readOnly',event_status IN('cancelled','archived'),
  'history',history,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END);
END;
$$;
CREATE FUNCTION eogp.read_operational_issue_private_context(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_issue uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r eogp.event_issue_revisions;
BEGIN
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_issue,'private_context',false);
 SELECT * INTO r FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=p_event AND issue_id=p_issue ORDER BY version DESC LIMIT 1;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.issue.private_context.viewed.v1','event_issue',p_issue,jsonb_build_object('eventId',p_event,'version',r.version));
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_issue,'private_context',false);
 RETURN jsonb_build_object('issueId',p_issue,'contextCiphertext',CASE WHEN r.private_context_ciphertext IS NULL THEN NULL ELSE encode(r.private_context_ciphertext,'hex') END);
END;
$$;
CREATE FUNCTION eogp.read_operational_issues(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_include_closed boolean DEFAULT false,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE manager boolean;event_row eogp.events;r eogp.event_issue_revisions;s eogp.event_issue_severity_revisions;items jsonb:='[]';severities jsonb:='[]';seen integer:=0;more boolean:=false;visible boolean:=false;item jsonb;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR p_include_closed IS NULL THEN RAISE EXCEPTION 'bounded issue page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_operational_issue_context(p_org,p_actor,p_staff,p_event,false);manager:=eogp.readiness_manager(p_org,p_actor,p_event);
 SELECT * INTO event_row FROM eogp.events WHERE organization_id=p_org AND id=p_event;
 FOR r IN SELECT * FROM(SELECT DISTINCT ON(issue_id) * FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY issue_id,version DESC) heads ORDER BY recorded_at DESC,issue_id LOOP
  IF NOT manager AND(r.owner_membership_id IS DISTINCT FROM p_actor OR NOT eogp.operational_issue_member_owner(p_org,p_actor,p_event,r.task_id)) THEN CONTINUE;END IF;
  visible:=true;IF NOT p_include_closed AND r.stage='closed' THEN CONTINUE;END IF;
  seen:=seen+1;IF seen<=p_offset THEN CONTINUE;END IF;
  IF jsonb_array_length(items)=50 THEN more:=true;CONTINUE;END IF;
  items:=items||jsonb_build_array(eogp.operational_issue_summary(r));
 END LOOP;
 IF NOT manager AND NOT visible THEN RAISE EXCEPTION 'no assigned ordinary issues available' USING ERRCODE='42501';END IF;
 IF manager THEN
  FOR s IN SELECT * FROM(SELECT DISTINCT ON(option_id) * FROM eogp.event_issue_severity_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY option_id,version DESC) heads WHERE NOT retired ORDER BY label,option_id LOOP
   severities:=severities||jsonb_build_array(jsonb_build_object('optionId',s.option_id,'version',s.version,'label',s.label,'retired',s.retired));
  END LOOP;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,(item->>'issueId')::uuid,'read',false);END LOOP;
 PERFORM eogp.assert_operational_issue_context(p_org,p_actor,p_staff,p_event,false);
 IF manager AND NOT eogp.readiness_manager(p_org,p_actor,p_event) THEN RAISE EXCEPTION 'ordinary issue coordination expired' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('eventId',p_event,'title',event_row.title,'timezoneName',event_row.timezone_name,'eventStatus',event_row.status,'canManage',manager,
  'readOnly',event_row.status IN('cancelled','archived'),'issues',items,'severities',severities,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.list_operational_issue_events(p_org uuid,p_actor uuid,p_staff uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE event_row eogp.events;items jsonb:='[]';seen integer:=0;more boolean:=false;eligible boolean;item jsonb;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded issue event page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 FOR event_row IN SELECT * FROM eogp.events WHERE organization_id=p_org ORDER BY created_at DESC,id LOOP
  eligible:=eogp.readiness_manager(p_org,p_actor,event_row.id);
  IF NOT eligible THEN
   eligible:=EXISTS(SELECT 1 FROM(SELECT DISTINCT ON(issue_id) * FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=event_row.id ORDER BY issue_id,version DESC) heads
    WHERE owner_membership_id=p_actor AND eogp.operational_issue_member_owner(p_org,p_actor,event_row.id,task_id));
  END IF;
  IF NOT eligible THEN CONTINUE;END IF;seen:=seen+1;IF seen<=p_offset THEN CONTINUE;END IF;
  IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  items:=items||jsonb_build_array(jsonb_build_object('eventId',event_row.id,'title',event_row.title,'status',event_row.status));
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP PERFORM eogp.read_operational_issues(p_org,p_actor,p_staff,(item->>'eventId')::uuid,true,0);END LOOP;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 RETURN jsonb_build_object('events',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END);
END;
$$;
CREATE FUNCTION eogp.list_operational_issue_owners(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_issue uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r eogp.event_issue_revisions;member record;items jsonb:='[]';seen integer:=0;more boolean:=false;qualified boolean;item jsonb;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded owner page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_issue,'owners',false);
 SELECT * INTO r FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=p_event AND issue_id=p_issue ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'ordinary issue unavailable' USING ERRCODE='P0002';END IF;
 FOR member IN SELECT m.id,u.display_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.status='active' AND u.status='active' ORDER BY u.display_name,m.id LOOP
  qualified:=eogp.operational_issue_member_manager(p_org,member.id,p_event);
  IF NOT qualified AND NOT eogp.operational_issue_member_owner(p_org,member.id,p_event,r.task_id) THEN CONTINUE;END IF;
  seen:=seen+1;IF seen<=p_offset THEN CONTINUE;END IF;IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  items:=items||jsonb_build_array(jsonb_build_object('membershipId',member.id,'displayName',member.display_name,'qualification',CASE WHEN qualified THEN 'coordinator' ELSE 'assigned_task_performer' END));
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP IF NOT eogp.operational_issue_member_owner(p_org,(item->>'membershipId')::uuid,p_event,r.task_id) THEN RAISE EXCEPTION 'owner qualification changed' USING ERRCODE='42501';END IF;END LOOP;
 PERFORM eogp.assert_operational_issue_access(p_org,p_actor,p_staff,p_event,p_issue,'owners',false);
 RETURN jsonb_build_object('owners',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END);
END;
$$;
CREATE FUNCTION eogp.assert_operational_issue_record(p_org uuid,p_actor uuid,p_command uuid,p_effects boolean DEFAULT true) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE command eogp.event_issue_commands;r eogp.event_issue_revisions;prior eogp.event_issue_revisions;s eogp.event_issue_severity_revisions;previous_severity eogp.event_issue_severity_revisions;
 input jsonb;expected_receipt jsonb;expected_stage text;expected_owner uuid;expected_proposal jsonb;expected_review jsonb;expected_resolution jsonb;expected_source jsonb;expected_fingerprint text;expected_title text;expected_summary text;expected_severity uuid;expected_severity_version integer;expected_cycle integer;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'ordinary issue tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO command FROM eogp.event_issue_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND THEN RAISE EXCEPTION 'ordinary issue command journal incomplete' USING ERRCODE='P2813';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions u JOIN eogp.organization_memberships m ON m.organization_id=u.organization_id AND m.id=u.membership_id AND m.user_id=u.user_id
  WHERE u.id=command.staff_session_id AND u.organization_id=p_org AND u.membership_id=p_actor) THEN RAISE EXCEPTION 'ordinary issue recorded actor mismatch' USING ERRCODE='P2813';END IF;
 input:=command.request->'input';
 IF command.request->>'action' IS DISTINCT FROM command.action OR input->'reviewed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'unreviewed ordinary issue record' USING ERRCODE='P2813';END IF;
 IF command.target_kind='severity' THEN
  SELECT * INTO s FROM eogp.event_issue_severity_revisions WHERE organization_id=p_org AND event_id=command.event_id AND option_id=command.target_id AND actor_membership_id=p_actor AND command_id=p_command;
  IF NOT FOUND THEN RAISE EXCEPTION 'severity record missing' USING ERRCODE='P2813';END IF;
  SELECT * INTO previous_severity FROM eogp.event_issue_severity_revisions WHERE organization_id=p_org AND event_id=s.event_id AND option_id=s.option_id AND version=s.previous_version;
  expected_receipt:=jsonb_build_object('optionId',s.option_id,'version',s.version,'label',s.label,'retired',s.retired);
  IF command.action<>'severity' OR s.staff_session_id<>command.staff_session_id OR s.recorded_at<>command.recorded_at OR command.receipt IS DISTINCT FROM expected_receipt
   OR input->>'expectedVersion' IS DISTINCT FROM(s.version-1)::text OR s.label IS DISTINCT FROM eogp.operational_issue_text(input->'label',1,80,false)
   OR s.reason IS DISTINCT FROM eogp.operational_issue_text(input->'reason',2,2000) OR to_jsonb(s.retired) IS DISTINCT FROM input->'retired'
   OR(s.version=1 AND s.retired) OR previous_severity.retired OR(s.retired AND s.label IS DISTINCT FROM previous_severity.label) THEN
   RAISE EXCEPTION 'severity record is not its reviewed command' USING ERRCODE='P2813';END IF;
  IF(SELECT count(*) FROM eogp.event_issue_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command)<>0 THEN RAISE EXCEPTION 'severity command reused for issue' USING ERRCODE='P2813';END IF;
 ELSE
  SELECT * INTO r FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=command.event_id AND issue_id=command.target_id AND actor_membership_id=p_actor AND command_id=p_command;
  IF NOT FOUND THEN RAISE EXCEPTION 'ordinary issue record missing' USING ERRCODE='P2813';END IF;
  SELECT * INTO prior FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=r.event_id AND issue_id=r.issue_id AND version=r.previous_version;
  expected_receipt:=jsonb_build_object('issueId',r.issue_id,'version',r.version,'cycle',r.cycle,'stage',r.stage);
  IF r.action<>command.action OR r.staff_session_id<>command.staff_session_id OR r.recorded_at<>command.recorded_at OR command.receipt IS DISTINCT FROM expected_receipt
   OR input->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text OR r.reason IS DISTINCT FROM eogp.operational_issue_text(input->'reason',2,2000)
   OR r.source_fingerprint IS DISTINCT FROM eogp.operational_issue_fingerprint(r.source_snapshot)
   OR r.source_snapshot->>'eventId' IS DISTINCT FROM r.event_id::text
   OR r.source_snapshot->>'kind' IS DISTINCT FROM(CASE WHEN r.task_id IS NULL THEN 'event' ELSE 'task' END)
   OR r.source_snapshot->'task'->>'taskId' IS DISTINCT FROM r.task_id::text
   OR command.request IS DISTINCT FROM eogp.operational_issue_request(command.action,input) THEN RAISE EXCEPTION 'ordinary issue record is not its reviewed command' USING ERRCODE='P2813';END IF;
  IF r.version=1 THEN
   IF r.action<>'report' OR r.cycle<>1 OR r.stage<>'reported' OR r.creator_membership_id<>p_actor
    OR r.owner_membership_id IS NOT NULL OR r.severity_option_id IS NOT NULL OR r.proposal IS NOT NULL OR r.review IS NOT NULL OR r.resolution IS NOT NULL
    OR r.title IS DISTINCT FROM eogp.operational_issue_text(input->'title',2,160,false) OR r.summary IS DISTINCT FROM eogp.operational_issue_text(input->'summary',2,2000)
    OR r.task_id IS DISTINCT FROM(input->>'taskId')::uuid OR r.private_context_fingerprint IS DISTINCT FROM input->>'privateContextFingerprint'
    OR r.source_fingerprint IS DISTINCT FROM input->>'sourceFingerprint' THEN RAISE EXCEPTION 'ordinary issue report binding invalid' USING ERRCODE='P2813';END IF;
  ELSE
   IF r.creator_membership_id<>prior.creator_membership_id OR r.private_context_ciphertext IS DISTINCT FROM prior.private_context_ciphertext
    OR r.private_context_fingerprint IS DISTINCT FROM prior.private_context_fingerprint OR r.task_id IS DISTINCT FROM prior.task_id THEN RAISE EXCEPTION 'ordinary issue original context changed' USING ERRCODE='P2813';END IF;
   expected_owner:=prior.owner_membership_id;expected_proposal:=prior.proposal;expected_review:=prior.review;expected_resolution:=prior.resolution;
   expected_source:=prior.source_snapshot;expected_fingerprint:=prior.source_fingerprint;expected_title:=prior.title;expected_summary:=prior.summary;
   expected_severity:=prior.severity_option_id;expected_severity_version:=prior.severity_option_version;expected_cycle:=prior.cycle;
   CASE r.action
   WHEN 'edit' THEN
    IF prior.stage IN('resolved','closed') THEN RAISE EXCEPTION 'invalid issue edit stage' USING ERRCODE='P2813';END IF;
    expected_title:=eogp.operational_issue_text(input->'title',2,160,false);expected_summary:=eogp.operational_issue_text(input->'summary',2,2000);
    expected_stage:=CASE WHEN prior.stage='reported' THEN 'reported' WHEN prior.owner_membership_id IS NOT NULL THEN 'assigned' ELSE 'triaged' END;
    expected_proposal:=NULL;expected_review:=NULL;expected_resolution:=NULL;
   WHEN 'triage' THEN
    IF prior.stage IN('resolved','closed') THEN RAISE EXCEPTION 'invalid issue triage stage' USING ERRCODE='P2813';END IF;
    expected_stage:='triaged';expected_owner:=NULL;expected_proposal:=NULL;expected_review:=NULL;expected_resolution:=NULL;
    expected_severity:=(input->>'severityOptionId')::uuid;expected_severity_version:=(input->>'expectedSeverityVersion')::integer;
    IF expected_severity IS NULL AND input->'acknowledgedUnclassified' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'unclassified severity not reviewed' USING ERRCODE='P2813';END IF;
   WHEN 'assign' THEN
    IF prior.stage IN('reported','resolved','closed') THEN RAISE EXCEPTION 'invalid assignment stage' USING ERRCODE='P2813';END IF;
    expected_stage:='assigned';expected_owner:=(input->>'ownerMembershipId')::uuid;expected_proposal:=NULL;expected_review:=NULL;expected_resolution:=NULL;
   WHEN 'propose' THEN
    IF prior.stage NOT IN('assigned','proposed') OR r.actor_membership_id IS DISTINCT FROM prior.owner_membership_id THEN RAISE EXCEPTION 'invalid proposal owner or stage' USING ERRCODE='P2813';END IF;
    expected_stage:='proposed';expected_review:=NULL;expected_resolution:=NULL;
    expected_proposal:=jsonb_build_object('summary',eogp.operational_issue_text(input->'summary',2,2000),'membershipId',p_actor,'recordedAt',r.recorded_at,'version',r.version);
   WHEN 'review' THEN
    IF prior.stage<>'proposed' OR input->>'decision' NOT IN('approve','return') THEN RAISE EXCEPTION 'invalid issue review stage' USING ERRCODE='P2813';END IF;
    expected_stage:=CASE WHEN input->>'decision'='approve' THEN 'reviewed' ELSE 'assigned' END;expected_resolution:=NULL;
    expected_review:=jsonb_build_object('decision',input->>'decision','membershipId',p_actor,'recordedAt',r.recorded_at,'proposalVersion',prior.version);
   WHEN 'resolve' THEN
    IF prior.stage<>'reviewed' OR prior.review->>'decision' IS DISTINCT FROM 'approve' THEN RAISE EXCEPTION 'invalid resolution stage' USING ERRCODE='P2813';END IF;
    expected_stage:='resolved';expected_resolution:=jsonb_build_object('summary',eogp.operational_issue_text(input->'summary',2,2000),'membershipId',p_actor,'recordedAt',r.recorded_at,'reviewVersion',prior.version);
   WHEN 'close' THEN IF prior.stage<>'resolved' THEN RAISE EXCEPTION 'invalid closure stage' USING ERRCODE='P2813';END IF;expected_stage:='closed';
   WHEN 'reopen' THEN
    IF prior.stage NOT IN('resolved','closed') THEN RAISE EXCEPTION 'invalid reopening stage' USING ERRCODE='P2813';END IF;
    expected_stage:='triaged';expected_cycle:=prior.cycle+1;expected_owner:=NULL;expected_proposal:=NULL;expected_review:=NULL;expected_resolution:=NULL;
   WHEN 'refresh_source' THEN
    IF prior.stage IN('resolved','closed') OR(r.owner_membership_id IS NOT NULL AND r.owner_membership_id IS DISTINCT FROM prior.owner_membership_id) THEN RAISE EXCEPTION 'invalid source refresh' USING ERRCODE='P2813';END IF;
    expected_owner:=r.owner_membership_id;expected_stage:=CASE WHEN prior.stage='reported' THEN 'reported' WHEN expected_owner IS NULL THEN 'triaged' ELSE 'assigned' END;
    expected_source:=r.source_snapshot;expected_fingerprint:=input->>'sourceFingerprint';expected_proposal:=NULL;expected_review:=NULL;expected_resolution:=NULL;
   ELSE RAISE EXCEPTION 'invalid ordinary issue history action' USING ERRCODE='P2813';
   END CASE;
   IF r.stage IS DISTINCT FROM expected_stage OR r.cycle<>expected_cycle OR r.owner_membership_id IS DISTINCT FROM expected_owner
    OR(expected_owner IS NOT DISTINCT FROM prior.owner_membership_id AND r.owner_name_snapshot IS DISTINCT FROM prior.owner_name_snapshot)
    OR r.title IS DISTINCT FROM expected_title OR r.summary IS DISTINCT FROM expected_summary
    OR r.severity_option_id IS DISTINCT FROM expected_severity OR r.severity_option_version IS DISTINCT FROM expected_severity_version
    OR r.source_snapshot IS DISTINCT FROM expected_source OR r.source_fingerprint IS DISTINCT FROM expected_fingerprint
    OR r.proposal IS DISTINCT FROM expected_proposal OR r.review IS DISTINCT FROM expected_review OR r.resolution IS DISTINCT FROM expected_resolution
    OR(r.action IN('assign','propose','review','resolve') AND r.source_fingerprint IS DISTINCT FROM input->>'sourceFingerprint') THEN RAISE EXCEPTION 'ordinary issue transition changed its reviewed meaning' USING ERRCODE='P2813';END IF;
  END IF;
  IF(SELECT count(*) FROM eogp.event_issue_severity_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command)<>0 THEN RAISE EXCEPTION 'issue command reused for severity' USING ERRCODE='P2813';END IF;
 END IF;
 IF(SELECT count(*) FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=p_actor AND actor_kind='membership'
   AND action=CASE WHEN command.target_kind='severity' THEN 'event.issue.severity.v1' ELSE 'event.issue.'||command.action||'.v1' END
   AND aggregate_type=CASE WHEN command.target_kind='severity' THEN 'event_issue_severity' ELSE 'event_issue' END AND aggregate_id=command.target_id
   AND safe_metadata=CASE WHEN command.target_kind='severity' THEN jsonb_build_object('eventId',command.event_id,'commandId',p_command,'version',s.version)
    ELSE jsonb_build_object('eventId',command.event_id,'commandId',p_command,'version',r.version,'cycle',r.cycle) END)<>1 THEN RAISE EXCEPTION 'ordinary issue audit incomplete' USING ERRCODE='P2813';END IF;
 IF p_effects AND(SELECT count(*) FROM eogp.outbox_events WHERE organization_id=p_org AND aggregate_id=command.target_id
   AND idempotency_key=CASE WHEN command.target_kind='severity' THEN 'event.issue.severity:' ELSE 'event.issue:' END||p_actor::text||':'||p_command::text
   AND topic=CASE WHEN command.target_kind='severity' THEN 'event.issue.severity_changed.v1' ELSE 'event.issue.changed.v1' END
   AND aggregate_type=CASE WHEN command.target_kind='severity' THEN 'event_issue_severity' ELSE 'event_issue' END
   AND payload=CASE WHEN command.target_kind='severity' THEN jsonb_build_object('eventId',command.event_id,'optionId',command.target_id,'version',s.version)
    ELSE jsonb_build_object('eventId',command.event_id,'issueId',command.target_id,'version',r.version) END)<>1 THEN RAISE EXCEPTION 'ordinary issue outbox incomplete' USING ERRCODE='P2813';END IF;
END;
$$;
CREATE FUNCTION eogp.check_operational_issue_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE command eogp.event_issue_commands;
BEGIN
 PERFORM eogp.assert_operational_issue_record(NEW.organization_id,NEW.actor_membership_id,NEW.command_id);
 SELECT * INTO command FROM eogp.event_issue_commands WHERE organization_id=NEW.organization_id AND actor_membership_id=NEW.actor_membership_id AND command_id=NEW.command_id;
 IF command.target_kind='issue' THEN
  PERFORM eogp.recover_operational_issue(command.organization_id,command.actor_membership_id,command.staff_session_id,command.event_id,command.target_id,command.command_id,command.action,command.request->'input',true);
 ELSE PERFORM eogp.recover_operational_issue_severity(command.organization_id,command.actor_membership_id,command.staff_session_id,command.event_id,command.target_id,command.command_id,command.request->'input',true);END IF;
 RETURN NULL;
END;
$$;
DO $$ DECLARE selected text;BEGIN
 FOREACH selected IN ARRAY ARRAY['event_issue_commands','event_issue_revisions','event_issue_severity_revisions'] LOOP
  EXECUTE format('CREATE CONSTRAINT TRIGGER operational_issue_complete AFTER INSERT ON eogp.%I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_operational_issue_complete()',selected);
 END LOOP;
END $$;
CREATE TRIGGER guard_operational_issue_audit_writer BEFORE INSERT ON eogp.audit_events
 FOR EACH ROW WHEN(NEW.action LIKE 'event.issue.%') EXECUTE FUNCTION eogp.guard_timetable_audit_writer();
CREATE UNIQUE INDEX operational_issue_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.issue.report.v1','event.issue.edit.v1','event.issue.triage.v1','event.issue.assign.v1','event.issue.propose.v1','event.issue.review.v1','event.issue.resolve.v1','event.issue.close.v1','event.issue.reopen.v1','event.issue.refresh_source.v1','event.issue.severity.v1');
-- Private helpers are never callable directly by application/auth/worker roles.
DO $$ DECLARE routine record;BEGIN
 FOR routine IN SELECT oid::regprocedure::text signature FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND proname=ANY(ARRAY[
  'operational_issue_text','operational_issue_fingerprint','operational_issue_member_manager','operational_issue_member_owner','assert_operational_issue_context','operational_issue_source',
  'operational_issue_request','assert_operational_issue_access','operational_issue_summary','operational_issue_history','assert_operational_issue_record','check_operational_issue_complete',
  'recover_operational_issue','execute_operational_issue','recover_operational_issue_severity','execute_operational_issue_severity',
  'read_operational_issue_source','read_operational_issue','read_operational_issue_private_context','read_operational_issues','list_operational_issue_events','list_operational_issue_owners']) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine.signature);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION eogp.recover_operational_issue(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),
 eogp.execute_operational_issue(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb),
 eogp.recover_operational_issue_severity(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean),eogp.execute_operational_issue_severity(uuid,uuid,uuid,uuid,uuid,uuid,jsonb),
 eogp.read_operational_issue_source(uuid,uuid,uuid,uuid,uuid),eogp.read_operational_issue(uuid,uuid,uuid,uuid,uuid,integer),
 eogp.read_operational_issue_private_context(uuid,uuid,uuid,uuid,uuid),eogp.read_operational_issues(uuid,uuid,uuid,uuid,boolean,integer),
 eogp.list_operational_issue_events(uuid,uuid,uuid,integer),eogp.list_operational_issue_owners(uuid,uuid,uuid,uuid,uuid,integer) TO eventor_runtime;
