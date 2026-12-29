-- ADR0095. Unpublished candidate; SQL1–277 remains frozen.
-- Verification over canonical ordinary tasks; no task/external-prerequisite writes.
CREATE TABLE eogp.event_readiness_revisions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,requirement_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 previous_version integer,task_id uuid NOT NULL,verifier_membership_id uuid NOT NULL,verifier_name_snapshot text NOT NULL,
 epoch integer NOT NULL CHECK(epoch BETWEEN 1 AND version),stage text NOT NULL CHECK(stage IN('configured','submitted','verified','rejected','withdrawn','retired')),
 configuration jsonb NOT NULL,source_snapshot jsonb NOT NULL,submission jsonb,verification jsonb,
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,action text NOT NULL,
 actor_name_snapshot text NOT NULL,reason text NOT NULL,recorded_at timestamptz NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,requirement_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,requirement_id,previous_version) REFERENCES eogp.event_readiness_revisions(organization_id,event_id,requirement_id,version),
 FOREIGN KEY(organization_id,event_id,task_id) REFERENCES eogp.event_responsibility_assignments(organization_id,event_id,id),
 FOREIGN KEY(organization_id,verifier_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),CHECK(isfinite(recorded_at)),
 CHECK(jsonb_typeof(configuration)='object' AND jsonb_typeof(source_snapshot)='object' AND jsonb_typeof(request)='object' AND jsonb_typeof(receipt)='object')
);
ALTER TABLE eogp.event_readiness_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_readiness_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON eogp.event_readiness_revisions USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.event_readiness_revisions FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE INDEX readiness_event_head_idx ON eogp.event_readiness_revisions(organization_id,event_id,requirement_id,version DESC);
CREATE TRIGGER readiness_history_immutable BEFORE UPDATE OR DELETE ON eogp.event_readiness_revisions FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history();
CREATE TRIGGER guard_readiness_audit_writer BEFORE INSERT ON eogp.audit_events FOR EACH ROW
 WHEN(NEW.action IN('event.readiness.configure.v1','event.readiness.submit.v1','event.readiness.verify.v1','event.readiness.reject.v1','event.readiness.withdraw.v1','event.readiness.retire.v1')) EXECUTE FUNCTION eogp.guard_timetable_audit_writer();
CREATE UNIQUE INDEX readiness_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.readiness.configure.v1','event.readiness.submit.v1','event.readiness.verify.v1','event.readiness.reject.v1','event.readiness.withdraw.v1','event.readiness.retire.v1');

CREATE FUNCTION eogp.readiness_manager(p_org uuid,p_actor uuid,p_event uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF NOT eogp.checklist_manager(p_org,p_actor,p_event) THEN RETURN false;END IF;
 BEGIN PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');EXCEPTION WHEN insufficient_privilege THEN RETURN false;END;
 RETURN true;
END;
$$;
CREATE FUNCTION eogp.readiness_task_source(p_org uuid,p_event uuid,p_task uuid,p_revision integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'readiness tenant required' USING ERRCODE='42501';END IF;
 IF p_revision IS NULL THEN
  PERFORM 1 FROM eogp.event_responsibility_assignments a JOIN eogp.event_checklist_metadata m ON m.organization_id=a.organization_id AND m.event_id=a.event_id AND m.task_id=a.id WHERE a.organization_id=p_org AND a.event_id=p_event AND a.id=p_task FOR SHARE OF a,m;
  IF NOT FOUND THEN RAISE EXCEPTION 'canonical readiness task unavailable' USING ERRCODE='P2781';END IF;
  PERFORM eogp.assert_checklist_graph(p_org,p_task);result:=eogp.checklist_task_snapshot(p_org,p_task)-'evidenceNote';
 ELSE
  SELECT snapshot-'evidenceNote' INTO result FROM eogp.event_checklist_history WHERE organization_id=p_org AND event_id=p_event AND task_id=p_task AND revision=p_revision;
 END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'ordinary task source unavailable' USING ERRCODE='P2781';END IF;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.readiness_identity(p_source jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT p_source-ARRAY['revision','status','acknowledgedByMembershipId','acknowledgedAt','startedAt','completedAt'];
$$;
CREATE FUNCTION eogp.readiness_instant(p_value jsonb)
RETURNS timestamptz LANGUAGE plpgsql SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE result timestamptz;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' OR (p_value#>>'{}')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN RAISE EXCEPTION 'explicit precise validity instant required' USING ERRCODE='22023';END IF;
 result:=(p_value#>>'{}')::timestamptz;
 IF NOT isfinite(result) THEN RAISE EXCEPTION 'finite validity instant required' USING ERRCODE='22023';END IF;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.assert_readiness_actor(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_requirement uuid,p_action text,p_write boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_readiness_revisions;source jsonb;manager boolean;event_status text;
BEGIN
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 manager:=eogp.readiness_manager(p_org,p_actor,p_event);
 SELECT status INTO event_status FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'readiness event unavailable' USING ERRCODE='P0002';END IF;
 IF p_write AND event_status IN('cancelled','archived') AND p_action NOT IN('withdraw','retire') THEN RAISE EXCEPTION 'readiness is read only' USING ERRCODE='55000';END IF;
 IF p_action IN('configure','retire') THEN
  IF NOT manager THEN RAISE EXCEPTION 'current event and task coordination required' USING ERRCODE='42501';END IF;RETURN;
 END IF;
 SELECT * INTO r FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=p_event AND requirement_id=p_requirement ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'readiness check unavailable' USING ERRCODE='P0002';END IF;
 IF p_action IN('read','withdraw') AND manager THEN RETURN;END IF;
 source:=eogp.readiness_task_source(p_org,p_event,r.task_id);
 IF NOT eogp.checklist_member_qualified(p_org,p_actor,p_event,r.task_id)
  OR(p_action='submit' AND source->>'assigneeMembershipId' IS DISTINCT FROM p_actor::text)
  OR(p_action IN('verify','reject') AND r.verifier_membership_id IS DISTINCT FROM p_actor)
  OR(p_action IN('read','withdraw') AND source->>'assigneeMembershipId' IS DISTINCT FROM p_actor::text AND r.verifier_membership_id IS DISTINCT FROM p_actor)
  OR(p_action='withdraw' AND r.verifier_membership_id IS DISTINCT FROM p_actor) THEN RAISE EXCEPTION 'current assigned readiness authority required' USING ERRCODE='42501';END IF;
END;
$$;
CREATE FUNCTION eogp.assert_readiness_record(p_org uuid,p_event uuid,p_requirement uuid,p_version integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_readiness_revisions;previous eogp.event_readiness_revisions;expected jsonb;keys text[];
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'readiness tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=p_event AND requirement_id=p_requirement AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'readiness record unavailable' USING ERRCODE='P2782';END IF;
 SELECT * INTO previous FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=p_event AND requirement_id=p_requirement AND version=p_version-1;
 expected:=jsonb_build_object('commandId',r.command_id,'eventId',p_event,'requirementId',p_requirement,'version',r.version,'stage',r.stage,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot);
 IF r.receipt IS DISTINCT FROM expected OR r.reason IS DISTINCT FROM btrim(r.request->>'reason')
  OR r.request->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text
  OR(r.version=1 AND r.action<>'configure') OR(r.version>1 AND(previous.version IS NULL OR previous.stage='retired' OR previous.task_id<>r.task_id))
  OR r.source_snapshot IS DISTINCT FROM eogp.readiness_task_source(p_org,p_event,r.task_id,(r.source_snapshot->>'revision')::integer)
  OR r.configuration->>'taskId' IS DISTINCT FROM r.task_id::text OR r.configuration->>'verifierMembershipId' IS DISTINCT FROM r.verifier_membership_id::text
  OR r.stage IS DISTINCT FROM(CASE r.action WHEN 'configure' THEN 'configured' WHEN 'submit' THEN 'submitted' WHEN 'verify' THEN 'verified' WHEN 'reject' THEN 'rejected' WHEN 'withdraw' THEN 'withdrawn' WHEN 'retire' THEN 'retired' END)
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id AND actor_kind='membership' AND action='event.readiness.'||r.action||'.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt) THEN RAISE EXCEPTION 'readiness history meaning differs' USING ERRCODE='P2782';END IF;
 IF r.action='configure' THEN
  IF r.epoch<>r.version OR r.submission IS NOT NULL OR r.verification IS NOT NULL
   OR r.request->>'expectedTaskRevision' IS DISTINCT FROM r.source_snapshot->>'revision'
   OR r.configuration IS DISTINCT FROM jsonb_build_object('title',btrim(r.request->>'title'),'taskId',(r.request->>'taskId')::uuid,'verifierMembershipId',(r.request->>'verifierMembershipId')::uuid,'required',r.request->'required','independent',r.request->'independent','evidenceRequired',r.request->'evidenceRequired') THEN RAISE EXCEPTION 'readiness configuration differs' USING ERRCODE='P2782';END IF;
 ELSE
  IF r.epoch IS DISTINCT FROM previous.epoch OR r.configuration IS DISTINCT FROM previous.configuration OR r.verifier_name_snapshot IS DISTINCT FROM previous.verifier_name_snapshot THEN RAISE EXCEPTION 'readiness configuration epoch differs' USING ERRCODE='P2782';END IF;
  IF r.action='submit' THEN
   IF eogp.readiness_identity(r.source_snapshot) IS DISTINCT FROM eogp.readiness_identity(previous.source_snapshot)
    OR r.source_snapshot->>'status'<>'completed' OR r.source_snapshot->>'assigneeMembershipId' IS DISTINCT FROM r.actor_membership_id::text
    OR r.request->>'expectedTaskRevision' IS DISTINCT FROM r.source_snapshot->>'revision'
    OR r.submission IS DISTINCT FROM jsonb_build_object('version',r.version,'submittedAt',r.recorded_at,'submittedByMembershipId',r.actor_membership_id,'submittedByName',r.actor_name_snapshot,'evidenceNote',nullif(btrim(r.request->>'evidenceNote'),'')) OR r.verification IS NOT NULL THEN RAISE EXCEPTION 'readiness submission differs' USING ERRCODE='P2782';END IF;
  ELSE
   IF r.source_snapshot IS DISTINCT FROM previous.source_snapshot OR r.submission IS DISTINCT FROM previous.submission THEN RAISE EXCEPTION 'readiness submitted source differs' USING ERRCODE='P2782';END IF;
   IF r.action IN('verify','reject') AND(previous.stage<>'submitted' OR previous.submission IS NULL OR r.verifier_membership_id<>r.actor_membership_id OR((r.configuration->>'independent')::boolean AND previous.submission->>'submittedByMembershipId'=r.actor_membership_id::text)) THEN RAISE EXCEPTION 'exact independent readiness review differs' USING ERRCODE='P2782';END IF;
   IF r.action='verify' THEN
    IF r.verification IS DISTINCT FROM jsonb_build_object('submissionVersion',(previous.submission->>'version')::integer,'verifiedAt',r.recorded_at,'verifiedByMembershipId',r.actor_membership_id,'verifiedByName',r.actor_name_snapshot,'validUntil',eogp.readiness_instant(r.request->'validUntil')) THEN RAISE EXCEPTION 'readiness verification differs' USING ERRCODE='P2782';END IF;
   ELSIF r.verification IS NOT NULL THEN RAISE EXCEPTION 'readiness decision cannot carry verification' USING ERRCODE='P2782';END IF;
  END IF;
 END IF;
END;
$$;
CREATE FUNCTION eogp.recover_event_readiness(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_requirement uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_readiness_revisions;source jsonb;
BEGIN
 PERFORM eogp.assert_readiness_actor(p_org,p_actor,p_staff,p_event,p_requirement,p_action,false);
 SELECT * INTO r FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND OR r.event_id IS DISTINCT FROM p_event OR r.requirement_id IS DISTINCT FROM p_requirement OR r.action IS DISTINCT FROM p_action OR r.request IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'original readiness meaning differs' USING ERRCODE='P2781';END IF;
 PERFORM eogp.assert_readiness_record(p_org,p_event,p_requirement,r.version);
 IF p_current THEN
  IF r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=p_event AND requirement_id=p_requirement) THEN RAISE EXCEPTION 'readiness head changed' USING ERRCODE='P2781';END IF;
  IF p_action NOT IN('retire','withdraw') THEN
   source:=eogp.readiness_task_source(p_org,p_event,r.task_id);
   IF source IS DISTINCT FROM r.source_snapshot THEN RAISE EXCEPTION 'readiness task source changed' USING ERRCODE='P2781';END IF;
  END IF;
  IF p_action='configure' AND NOT eogp.checklist_member_qualified(p_org,r.verifier_membership_id,p_event,r.task_id) THEN RAISE EXCEPTION 'readiness verifier authority expired' USING ERRCODE='42501';END IF;
  IF p_action='verify' AND eogp.readiness_instant(r.verification->'validUntil')<=clock_timestamp() THEN RAISE EXCEPTION 'readiness verification expired during submission' USING ERRCODE='P2781';END IF;
  IF NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND aggregate_type='event' AND aggregate_id=p_event AND topic='event.readiness.changed.v1' AND payload=r.receipt AND idempotency_key='readiness:'||p_actor::text||':'||p_command::text) THEN RAISE EXCEPTION 'readiness outbox differs' USING ERRCODE='P2782';END IF;
 END IF;
 PERFORM eogp.assert_readiness_actor(p_org,p_actor,p_staff,p_event,p_requirement,p_action,false);RETURN r.receipt;
END;
$$;
CREATE FUNCTION eogp.execute_event_readiness(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_requirement uuid,p_command uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE previous eogp.event_readiness_revisions;head integer;keys text[];source jsonb;configuration jsonb;submission jsonb;verification jsonb;task uuid;verifier uuid;verifier_name text;epoch integer;next_stage text;recorded timestamptz;actor_name text;receipt jsonb;valid_until timestamptz;
BEGIN
 IF p_requirement IS NULL OR p_command IS NULL OR p_action IS NULL OR p_action NOT IN('configure','submit','verify','reject','withdraw','retire') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'documented readiness command required' USING ERRCODE='22023';END IF;
 keys:=CASE p_action WHEN 'configure' THEN ARRAY['expectedVersion','taskId','expectedTaskRevision','title','verifierMembershipId','required','independent','evidenceRequired','reason'] WHEN 'submit' THEN ARRAY['expectedVersion','expectedTaskRevision','evidenceNote','reason'] WHEN 'verify' THEN ARRAY['expectedVersion','validUntil','reason'] ELSE ARRAY['expectedVersion','reason'] END;
 IF NOT(p_input ?& keys) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE NOT(k=ANY(keys)))
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$' OR(p_input->>'expectedVersion')::integer>=999999999
  OR jsonb_typeof(p_input->'reason') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'reason')) NOT BETWEEN 2 AND 2000 OR(p_input->>'reason')~'[[:cntrl:]]' THEN RAISE EXCEPTION 'strict readiness version and reason required' USING ERRCODE='22023';END IF;
 IF p_action IN('configure','submit') AND(jsonb_typeof(p_input->'expectedTaskRevision') IS DISTINCT FROM 'number' OR(p_input->>'expectedTaskRevision')!~'^[1-9][0-9]{0,8}$') THEN RAISE EXCEPTION 'explicit task revision required' USING ERRCODE='22023';END IF;
 IF p_action='configure' AND(jsonb_typeof(p_input->'title') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'title')) NOT BETWEEN 2 AND 200 OR(p_input->>'title')~'[[:cntrl:]]'
  OR jsonb_typeof(p_input->'taskId') IS DISTINCT FROM 'string' OR(p_input->>'taskId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  OR jsonb_typeof(p_input->'verifierMembershipId') IS DISTINCT FROM 'string' OR(p_input->>'verifierMembershipId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  OR jsonb_typeof(p_input->'required') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_input->'independent') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_input->'evidenceRequired') IS DISTINCT FROM 'boolean') THEN RAISE EXCEPTION 'strict typed readiness configuration required' USING ERRCODE='22023';END IF;
 IF p_action='submit' AND(jsonb_typeof(p_input->'evidenceNote') NOT IN('string','null') OR length(p_input->>'evidenceNote')>2000 OR(p_input->>'evidenceNote')~'[[:cntrl:]]') THEN RAISE EXCEPTION 'minimal readiness evidence required' USING ERRCODE='22023';END IF;
 IF p_action='verify' THEN valid_until:=eogp.readiness_instant(p_input->'validUntil');END IF;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 IF EXISTS(SELECT 1 FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RETURN jsonb_build_object('createdNow',false,'receipt',eogp.recover_event_readiness(p_org,p_actor,p_staff,p_event,p_requirement,p_command,p_action,p_input,false));END IF;
 IF p_action='verify' AND valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'future explicit validity required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_readiness_actor(p_org,p_actor,p_staff,p_event,p_requirement,p_action,true);
 PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR UPDATE;
 SELECT * INTO previous FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=p_event AND requirement_id=p_requirement ORDER BY version DESC LIMIT 1;head:=coalesce(previous.version,0);
 IF head<>(p_input->>'expectedVersion')::integer OR head>=999999999 THEN RAISE EXCEPTION 'readiness check revision changed' USING ERRCODE='P2781';END IF;
 IF previous.stage='retired' THEN RAISE EXCEPTION 'retired readiness identifier cannot be reused' USING ERRCODE='55000';END IF;
 IF head>0 THEN PERFORM eogp.assert_readiness_record(p_org,p_event,p_requirement,head);END IF;
 IF p_action='configure' THEN
  IF head=0 AND(SELECT count(*) FROM(SELECT DISTINCT ON(requirement_id) stage FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY requirement_id,version DESC) x WHERE stage<>'retired')>=200 THEN RAISE EXCEPTION 'supported readiness envelope is200 active checks' USING ERRCODE='P2781';END IF;
  task:=(p_input->>'taskId')::uuid;verifier:=(p_input->>'verifierMembershipId')::uuid;
  IF head>0 AND task IS DISTINCT FROM previous.task_id THEN RAISE EXCEPTION 'retire and create a distinct check for another task' USING ERRCODE='22023';END IF;
  source:=eogp.readiness_task_source(p_org,p_event,task);
  IF source->>'revision' IS DISTINCT FROM p_input->>'expectedTaskRevision' OR source->>'status'='cancelled' THEN RAISE EXCEPTION 'review the current task revision' USING ERRCODE='P2781';END IF;
  IF NOT eogp.checklist_member_qualified(p_org,verifier,p_event,task) THEN RAISE EXCEPTION 'current qualified verifier required' USING ERRCODE='42501';END IF;
  IF(p_input->>'independent')::boolean AND source->>'assigneeMembershipId'=verifier::text THEN RAISE EXCEPTION 'independent verifier must differ from the assignee' USING ERRCODE='22023';END IF;
  configuration:=jsonb_build_object('title',btrim(p_input->>'title'),'taskId',task,'verifierMembershipId',verifier,'required',p_input->'required','independent',p_input->'independent','evidenceRequired',p_input->'evidenceRequired');epoch:=head+1;
  SELECT u.display_name INTO verifier_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=verifier;
 ELSE
  IF head=0 THEN RAISE EXCEPTION 'readiness check unavailable' USING ERRCODE='P0002';END IF;
  task:=previous.task_id;verifier:=previous.verifier_membership_id;verifier_name:=previous.verifier_name_snapshot;configuration:=previous.configuration;epoch:=previous.epoch;source:=previous.source_snapshot;submission:=previous.submission;
  IF p_action='submit' THEN
   source:=eogp.readiness_task_source(p_org,p_event,task);
   IF source->>'revision' IS DISTINCT FROM p_input->>'expectedTaskRevision' OR source->>'status'<>'completed' OR eogp.readiness_identity(source) IS DISTINCT FROM eogp.readiness_identity(previous.source_snapshot) THEN RAISE EXCEPTION 'review the current completed task or reconfigure its changed assignment/details' USING ERRCODE='P2781';END IF;
   IF(configuration->>'evidenceRequired')::boolean AND coalesce(length(btrim(p_input->>'evidenceNote')),0)=0 THEN RAISE EXCEPTION 'configured evidence note required' USING ERRCODE='22023';END IF;
  ELSIF p_action IN('verify','reject') THEN
   IF previous.stage<>'submitted' OR submission IS NULL OR eogp.readiness_task_source(p_org,p_event,task) IS DISTINCT FROM source THEN RAISE EXCEPTION 'exact current completed-task submission required' USING ERRCODE='P2781';END IF;
   IF(configuration->>'independent')::boolean AND submission->>'submittedByMembershipId'=p_actor::text THEN RAISE EXCEPTION 'independent readiness decision required' USING ERRCODE='42501';END IF;
  END IF;
 END IF;
 recorded:=clock_timestamp();SELECT u.display_name INTO actor_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 IF p_action='submit' THEN submission:=jsonb_build_object('version',head+1,'submittedAt',recorded,'submittedByMembershipId',p_actor,'submittedByName',actor_name,'evidenceNote',nullif(btrim(p_input->>'evidenceNote'),''));END IF;
 IF p_action='verify' THEN verification:=jsonb_build_object('submissionVersion',(submission->>'version')::integer,'verifiedAt',recorded,'verifiedByMembershipId',p_actor,'verifiedByName',actor_name,'validUntil',valid_until);END IF;
 next_stage:=CASE p_action WHEN 'configure' THEN 'configured' WHEN 'submit' THEN 'submitted' WHEN 'verify' THEN 'verified' WHEN 'reject' THEN 'rejected' WHEN 'withdraw' THEN 'withdrawn' ELSE 'retired' END;
 receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'requirementId',p_requirement,'version',head+1,'stage',next_stage,'recordedAt',recorded,'recordedByName',actor_name);
 INSERT INTO eogp.event_readiness_revisions VALUES(p_org,p_event,p_requirement,head+1,CASE WHEN head>0 THEN head END,task,verifier,verifier_name,epoch,next_stage,configuration,source,submission,verification,p_actor,p_staff,p_command,p_action,actor_name,btrim(p_input->>'reason'),recorded,p_input,receipt);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata) VALUES(p_org,p_org,p_actor,'membership','event.readiness.'||p_action||'.v1','event',p_event,receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key) VALUES(p_org,'event.readiness.changed.v1','event',p_event,receipt,'readiness:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_event_readiness(p_org,p_actor,p_staff,p_event,p_requirement,p_command,p_action,p_input,true);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END;
$$;
CREATE FUNCTION eogp.check_readiness_complete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM eogp.recover_event_readiness(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id,NEW.event_id,NEW.requirement_id,NEW.command_id,NEW.action,NEW.request,true);RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER readiness_complete AFTER INSERT ON eogp.event_readiness_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_readiness_complete();

CREATE FUNCTION eogp.readiness_projection(p_org uuid,p_event uuid,p_requirement uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_readiness_revisions;source jsonb;result_status text;until_at timestamptz;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'readiness tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=p_event AND requirement_id=p_requirement ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'readiness check unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_readiness_record(p_org,p_event,p_requirement,r.version);source:=eogp.readiness_task_source(p_org,p_event,r.task_id);
 result_status:=r.stage;
 IF r.stage<>'retired' AND eogp.readiness_identity(source) IS DISTINCT FROM eogp.readiness_identity(r.source_snapshot) THEN result_status:='source_changed';
 ELSIF r.stage='verified' THEN
  until_at:=eogp.readiness_instant(r.verification->'validUntil');
  result_status:=CASE WHEN source IS DISTINCT FROM r.source_snapshot THEN 'source_changed' WHEN until_at<=clock_timestamp() THEN 'expired' ELSE 'ready' END;
 ELSIF r.stage='submitted' AND source IS DISTINCT FROM r.source_snapshot THEN result_status:='source_changed';END IF;
 RETURN jsonb_build_object('requirementId',p_requirement,'version',r.version,'stage',r.stage,'status',result_status,'configuration',r.configuration,'verifierName',r.verifier_name_snapshot,'epoch',r.epoch,
  'source',r.source_snapshot,'currentSource',source,'identityChanged',eogp.readiness_identity(source) IS DISTINCT FROM eogp.readiness_identity(r.source_snapshot),
  'sourceChanged',source IS DISTINCT FROM r.source_snapshot,'submission',r.submission,'verification',r.verification,'reason',r.reason,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot);
END;
$$;
CREATE FUNCTION eogp.read_event_readiness_requirement(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_requirement uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE result jsonb;manager boolean;r eogp.event_readiness_revisions;h eogp.event_readiness_revisions;history jsonb:='[]';more boolean:=false;source jsonb;
BEGIN
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'bounded readiness history required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_readiness_actor(p_org,p_actor,p_staff,p_event,p_requirement,'read',false);manager:=eogp.readiness_manager(p_org,p_actor,p_event);
 SELECT * INTO r FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=p_event AND requirement_id=p_requirement ORDER BY version DESC LIMIT 1;
 result:=eogp.readiness_projection(p_org,p_event,p_requirement);source:=result->'currentSource';
 IF NOT manager AND source IS DISTINCT FROM r.source_snapshot THEN result:=result||jsonb_build_object('source',NULL,'submission',NULL,'verification',NULL,'reason',NULL,'recordedByName',NULL);END IF;
 FOR h IN SELECT * FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=p_event AND requirement_id=p_requirement
  AND(manager OR(epoch=r.epoch AND source_snapshot->'assignmentEpoch' IS NOT DISTINCT FROM source->'assignmentEpoch')) ORDER BY version DESC OFFSET p_offset LIMIT 51 LOOP
  IF jsonb_array_length(history)=50 THEN more:=true;EXIT;END IF;
  PERFORM eogp.assert_readiness_record(p_org,p_event,p_requirement,h.version);
  history:=history||jsonb_build_array(jsonb_build_object('version',h.version,'action',h.action,'stage',h.stage,'reason',h.reason,'recordedAt',h.recorded_at,'recordedByName',h.actor_name_snapshot,'submission',h.submission,'verification',h.verification));
 END LOOP;
 result:=result||jsonb_build_object('canManage',manager,'canSubmit',r.stage<>'retired' AND source->>'status'='completed' AND source->>'assigneeMembershipId'=p_actor::text AND eogp.checklist_member_qualified(p_org,p_actor,p_event,r.task_id) AND eogp.readiness_identity(source)=eogp.readiness_identity(r.source_snapshot),
  'canReview',r.stage='submitted' AND r.verifier_membership_id=p_actor AND eogp.checklist_member_qualified(p_org,p_actor,p_event,r.task_id) AND source=r.source_snapshot AND(NOT(r.configuration->>'independent')::boolean OR r.submission->>'submittedByMembershipId'<>p_actor::text),
  'canWithdraw',r.stage<>'retired' AND(manager OR(r.verifier_membership_id=p_actor AND eogp.checklist_member_qualified(p_org,p_actor,p_event,r.task_id))),
  'history',history,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
 PERFORM eogp.assert_readiness_actor(p_org,p_actor,p_staff,p_event,p_requirement,'read',false);RETURN result;
END;
$$;
CREATE FUNCTION eogp.read_event_readiness(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_include_retired boolean DEFAULT false,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE manager boolean;r eogp.event_readiness_revisions;item jsonb;items jsonb:='[]';required_count integer:=0;ready_count integer:=0;more boolean:=false;seen integer:=0;event_row eogp.events;row_id uuid;
BEGIN
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR p_include_retired IS NULL THEN RAISE EXCEPTION 'bounded readiness page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);manager:=eogp.readiness_manager(p_org,p_actor,p_event);
 SELECT * INTO event_row FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'readiness unavailable' USING ERRCODE='P0002';END IF;
 FOR r IN SELECT * FROM(SELECT DISTINCT ON(requirement_id) * FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY requirement_id,version DESC) heads ORDER BY requirement_id LOOP
  IF NOT manager THEN
   IF NOT eogp.checklist_member_qualified(p_org,p_actor,p_event,r.task_id) OR(r.verifier_membership_id<>p_actor AND eogp.readiness_task_source(p_org,p_event,r.task_id)->>'assigneeMembershipId' IS DISTINCT FROM p_actor::text) THEN CONTINUE;END IF;
  END IF;
  item:=eogp.readiness_projection(p_org,p_event,r.requirement_id);
  IF NOT manager AND(item->>'sourceChanged')::boolean THEN item:=item||jsonb_build_object('recordedByName',NULL);END IF;
  IF manager AND r.stage<>'retired' AND(r.configuration->>'required')::boolean THEN required_count:=required_count+1;IF item->>'status'='ready' THEN ready_count:=ready_count+1;END IF;END IF;
  IF NOT p_include_retired AND r.stage='retired' THEN CONTINUE;END IF;
  seen:=seen+1;IF seen<=p_offset THEN CONTINUE;END IF;
  IF jsonb_array_length(items)=50 THEN more:=true;CONTINUE;END IF;
  -- Summaries never include evidence/history; fetch only the selected check.
  items:=items||jsonb_build_array(item-ARRAY['submission','verification','reason','epoch','source','currentSource']||jsonb_build_object('taskId',r.task_id,'taskLabel',item->'currentSource'->'label','dueAt',item->'currentSource'->'dueAt','validUntil',item->'verification'->'validUntil'));
 END LOOP;
 IF NOT manager AND seen=0 THEN RAISE EXCEPTION 'no assigned readiness checks available' USING ERRCODE='42501';END IF;
 FOR row_id IN SELECT(value->>'requirementId')::uuid FROM jsonb_array_elements(items) LOOP PERFORM eogp.assert_readiness_actor(p_org,p_actor,p_staff,p_event,row_id,'read',false);END LOOP;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 IF manager AND NOT eogp.readiness_manager(p_org,p_actor,p_event) THEN RAISE EXCEPTION 'readiness coordination authority expired' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('eventId',p_event,'title',event_row.title,'timezoneName',event_row.timezone_name,'eventStatus',event_row.status,'canManage',manager,'readOnly',event_row.status IN('cancelled','archived'),
  'checks',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,
  'summary',CASE WHEN manager THEN jsonb_build_object('requiredCount',required_count,'readyCount',ready_count,'status',CASE WHEN required_count=0 THEN 'not_configured' WHEN ready_count=required_count THEN 'declared_checks_ready' ELSE 'attention_required' END) END,'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.list_event_readiness_events(p_org uuid,p_actor uuid,p_staff uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE row_event record;r eogp.event_readiness_revisions;eligible boolean;items jsonb:='[]';seen integer:=0;more boolean:=false;
BEGIN
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'bounded readiness event page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 FOR row_event IN SELECT id,title,status FROM eogp.events WHERE organization_id=p_org ORDER BY created_at,id LOOP
  eligible:=eogp.readiness_manager(p_org,p_actor,row_event.id);
  IF NOT eligible THEN
   FOR r IN SELECT * FROM(SELECT DISTINCT ON(requirement_id) * FROM eogp.event_readiness_revisions WHERE organization_id=p_org AND event_id=row_event.id ORDER BY requirement_id,version DESC) x LOOP
    IF eogp.checklist_member_qualified(p_org,p_actor,row_event.id,r.task_id) AND(r.verifier_membership_id=p_actor OR eogp.readiness_task_source(p_org,row_event.id,r.task_id)->>'assigneeMembershipId'=p_actor::text) THEN eligible:=true;EXIT;END IF;
   END LOOP;
  END IF;
  IF eligible THEN seen:=seen+1;IF seen>p_offset THEN IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;items:=items||jsonb_build_array(jsonb_build_object('eventId',row_event.id,'title',row_event.title,'status',row_event.status));END IF;END IF;
 END LOOP;
 -- Re-read every returned event's current visibility after real waits in the loop.
 FOR row_event IN SELECT(value->>'eventId')::uuid id FROM jsonb_array_elements(items) LOOP PERFORM eogp.read_event_readiness(p_org,p_actor,p_staff,row_event.id,true,0);END LOOP;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);RETURN jsonb_build_object('events',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END);
END;
$$;
DO $$ DECLARE routine record;BEGIN
 FOR routine IN SELECT oid::regprocedure::text signature FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND proname=ANY(ARRAY['readiness_manager','readiness_task_source','readiness_identity','readiness_instant','assert_readiness_actor','assert_readiness_record','recover_event_readiness','execute_event_readiness','check_readiness_complete','readiness_projection','read_event_readiness_requirement','read_event_readiness','list_event_readiness_events']) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine.signature);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION eogp.execute_event_readiness(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.recover_event_readiness(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),eogp.read_event_readiness_requirement(uuid,uuid,uuid,uuid,uuid,integer),eogp.read_event_readiness(uuid,uuid,uuid,uuid,boolean,integer),eogp.list_event_readiness_events(uuid,uuid,uuid,integer) TO eventor_runtime;
