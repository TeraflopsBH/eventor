-- ADR0097. Unpublished candidate280; published1–279 is immutable.
-- Canonical core bodies are copied unchanged; public OIDs and ACL remain stable.
CREATE FUNCTION eogp.ppa_core_legacy(p_org uuid, p_actor uuid, p_staff uuid, p_event uuid, p_command uuid, p_action text, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
 SET "TimeZone" TO 'UTC'
AS $function$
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
$function$;

REVOKE ALL ON FUNCTION eogp.ppa_core_legacy(uuid,uuid,uuid,uuid,uuid,text,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.ppa_core_graph(p_org uuid, p_actor uuid, p_staff uuid, p_event uuid, p_command uuid, p_action text, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
 SET "TimeZone" TO 'UTC'
AS $function$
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
$function$;

REVOKE ALL ON FUNCTION eogp.ppa_core_graph(uuid,uuid,uuid,uuid,uuid,text,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE TABLE eogp.production_approval_policy_revisions(
 organization_id uuid NOT NULL,event_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),previous_version integer,
 enabled boolean NOT NULL,document jsonb NOT NULL,review_fingerprint text NOT NULL,actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,
 command_id uuid NOT NULL,actor_name_snapshot text NOT NULL,reason text NOT NULL,recorded_at timestamptz NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 FOREIGN KEY(organization_id,event_id,previous_version) REFERENCES eogp.production_approval_policy_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),CHECK(isfinite(recorded_at))
);
CREATE TABLE eogp.production_approval_revisions(
 organization_id uuid NOT NULL,event_id uuid NOT NULL,approval_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),previous_version integer,
 policy_version integer NOT NULL,plan_version integer NOT NULL,source_fingerprint text NOT NULL,proposer_membership_id uuid NOT NULL,expires_at timestamptz NOT NULL,
 stage text NOT NULL CHECK(stage IN('submitted','under_review','approved','rejected','returned','withdrawn','executed')),votes jsonb NOT NULL,
 native_request jsonb,native_receipt jsonb,actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,action text NOT NULL,
 actor_name_snapshot text NOT NULL,reason text NOT NULL,recorded_at timestamptz NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,approval_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,approval_id,previous_version) REFERENCES eogp.production_approval_revisions(organization_id,event_id,approval_id,version),
 FOREIGN KEY(organization_id,event_id,policy_version) REFERENCES eogp.production_approval_policy_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,event_id,plan_version) REFERENCES eogp.event_timetable_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,proposer_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),CHECK(isfinite(recorded_at) AND isfinite(expires_at)),
 CHECK((stage='executed')=(native_receipt IS NOT NULL AND native_request IS NOT NULL))
);
ALTER TABLE eogp.production_approval_policy_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.production_approval_policy_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.production_approval_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.production_approval_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON eogp.production_approval_policy_revisions USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY tenant_isolation ON eogp.production_approval_revisions USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.production_approval_policy_revisions,eogp.production_approval_revisions FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE INDEX production_approval_head_idx ON eogp.production_approval_revisions(organization_id,event_id,approval_id,version DESC);
CREATE TRIGGER production_approval_policy_immutable BEFORE UPDATE OR DELETE ON eogp.production_approval_policy_revisions FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history();
CREATE TRIGGER production_approval_immutable BEFORE UPDATE OR DELETE ON eogp.production_approval_revisions FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history();
CREATE TRIGGER guard_production_approval_audit_writer BEFORE INSERT ON eogp.audit_events FOR EACH ROW
 WHEN(NEW.action IN('event.production_approval.policy.v1','event.production_approval.submit.v1','event.production_approval.decide.v1','event.production_approval.withdraw.v1','event.production_approval.execute.v1')) EXECUTE FUNCTION eogp.guard_timetable_audit_writer();
CREATE UNIQUE INDEX production_approval_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.production_approval.policy.v1','event.production_approval.submit.v1','event.production_approval.decide.v1','event.production_approval.withdraw.v1','event.production_approval.execute.v1');

CREATE FUNCTION eogp.ppa_hash(p_value jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
 SELECT encode(eogp.digest(convert_to(coalesce(p_value,'null'::jsonb)::text,'UTF8'),'sha256'),'hex');
$$;
CREATE FUNCTION eogp.ppa_actor(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_write boolean DEFAULT false,p_admin boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,p_write);
 IF p_admin THEN PERFORM eogp.assert_staff_event_replay_permission(p_org,NULL,p_actor,'organization.manage');END IF;
END;
$$;
-- Qualification of a selected colleague, never impersonation by changing actor context.
CREATE FUNCTION eogp.ppa_qualified(p_org uuid,p_member uuid,p_event uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE code text;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'approval tenant required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id JOIN eogp.organizations o ON o.id=m.organization_id
  WHERE m.organization_id=p_org AND m.id=p_member AND m.status='active' AND u.status='active' AND o.status='active' FOR SHARE OF m,u;
 IF NOT FOUND THEN RETURN false;END IF;
 FOREACH code IN ARRAY ARRAY['event.manage','task.assign'] LOOP
  PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_member AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code=code
    AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event)) FOR SHARE OF g,rp;
  IF NOT FOUND THEN RETURN false;END IF;
 END LOOP;
 RETURN EXISTS(SELECT 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id JOIN eogp.organizations o ON o.id=m.organization_id
  WHERE m.organization_id=p_org AND m.id=p_member AND m.status='active' AND u.status='active' AND o.status='active')
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['event.manage','task.assign']) required(code) WHERE NOT EXISTS(
   SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_member AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
    AND rp.permission_code=required.code AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event))));
END;
$$;
CREATE FUNCTION eogp.ppa_validate(p_action text,p_input jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE keys text[];item jsonb;n integer;
BEGIN
 keys:=CASE p_action WHEN 'preview' THEN ARRAY['expectedVersion','enabled','reviewerMembershipIds','quorum']
  WHEN 'policy' THEN ARRAY['expectedVersion','enabled','reviewerMembershipIds','quorum','reviewFingerprint','reviewed','reason']
  WHEN 'submit' THEN ARRAY['expectedVersion','expectedPolicyVersion','expectedPlanVersion','sourceFingerprint','validUntil','reviewed','reason']
  WHEN 'decide' THEN ARRAY['expectedVersion','decision','reviewed','reason']
  WHEN 'withdraw' THEN ARRAY['expectedVersion','reviewed','reason'] WHEN 'execute' THEN ARRAY['expectedVersion','reviewed','reason'] END;
 IF keys IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'documented approval action required' USING ERRCODE='22023';END IF;
 IF NOT(p_input ?& keys) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE NOT(k=ANY(keys)))
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$'
  OR(p_input->>'expectedVersion')::integer>=999999999 THEN RAISE EXCEPTION 'strict approval fields/version required' USING ERRCODE='22023';END IF;
 IF p_action<>'preview' AND(p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p_input->'reason') IS DISTINCT FROM 'string'
  OR length(btrim(p_input->>'reason')) NOT BETWEEN 2 AND 2000 OR(p_input->>'reason')~'[[:cntrl:]]') THEN RAISE EXCEPTION 'explicit reviewed approval reason required' USING ERRCODE='22023';END IF;
 IF p_action IN('preview','policy') THEN
  IF jsonb_typeof(p_input->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_input->'reviewerMembershipIds') IS DISTINCT FROM 'array'
   OR jsonb_array_length(p_input->'reviewerMembershipIds')>20 OR jsonb_typeof(p_input->'quorum') IS DISTINCT FROM 'number' OR(p_input->>'quorum')!~'^([1-9]|1[0-9]|20)$'
  THEN RAISE EXCEPTION 'explicit bounded policy roster/quorum required' USING ERRCODE='22023';END IF;
  n:=0;
  FOR item IN SELECT value FROM jsonb_array_elements(p_input->'reviewerMembershipIds') LOOP
   IF jsonb_typeof(item) IS DISTINCT FROM 'string' OR(item#>>'{}')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RAISE EXCEPTION 'explicit reviewer membership identifiers required' USING ERRCODE='22023';END IF;n:=n+1;
  END LOOP;
  IF(SELECT count(DISTINCT(value#>>'{}')::uuid) FROM jsonb_array_elements(p_input->'reviewerMembershipIds'))<>n
   OR((p_input->>'enabled')::boolean AND(p_input->>'quorum')::integer>n)
   OR(NOT(p_input->>'enabled')::boolean AND(n<>0 OR(p_input->>'quorum')::integer<>1)) THEN RAISE EXCEPTION 'distinct reviewers and achievable quorum required; disabling has empty roster' USING ERRCODE='22023';END IF;
  IF p_action='policy' AND(jsonb_typeof(p_input->'reviewFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'reviewFingerprint')!~'^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'current policy review required' USING ERRCODE='22023';END IF;
 END IF;
 IF p_action='submit' THEN
  IF jsonb_typeof(p_input->'expectedPolicyVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedPolicyVersion')!~'^[1-9][0-9]{0,8}$'
   OR jsonb_typeof(p_input->'expectedPlanVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedPlanVersion')!~'^[1-9][0-9]{0,8}$'
   OR p_input->'expectedVersion'<>'0'::jsonb OR jsonb_typeof(p_input->'sourceFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'sourceFingerprint')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'exact reviewed subject/policy required' USING ERRCODE='22023';END IF;
  PERFORM eogp.readiness_instant(p_input->'validUntil');
 END IF;
 IF p_action='decide' AND(jsonb_typeof(p_input->'decision') IS DISTINCT FROM 'string' OR p_input->>'decision' NOT IN('approve','reject','return','withdraw')) THEN RAISE EXCEPTION 'explicit independent decision required' USING ERRCODE='22023';END IF;
END;
$$;
CREATE FUNCTION eogp.ppa_policy_document(p_org uuid,p_event uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE reviewers jsonb:='[]';member uuid;label text;
BEGIN
 FOR member IN SELECT(value#>>'{}')::uuid FROM jsonb_array_elements(p_input->'reviewerMembershipIds') ORDER BY(value#>>'{}')::uuid LOOP
  IF NOT eogp.ppa_qualified(p_org,member,p_event) THEN RAISE EXCEPTION 'selected reviewer is no longer independently qualified' USING ERRCODE='P2801';END IF;
  SELECT u.display_name INTO label FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=member;
  reviewers:=reviewers||jsonb_build_array(jsonb_build_object('membershipId',member,'name',label));
 END LOOP;
 FOR member IN SELECT(value->>'membershipId')::uuid FROM jsonb_array_elements(reviewers) LOOP
  IF NOT eogp.ppa_qualified(p_org,member,p_event) THEN RAISE EXCEPTION 'selected reviewer qualification expired after a target wait' USING ERRCODE='P2801';END IF;
 END LOOP;
 RETURN jsonb_build_object('target','production_plan.publish','enabled',(p_input->>'enabled')::boolean,'reviewers',reviewers,'quorum',(p_input->>'quorum')::integer,'separation','submitter_and_executor');
END;
$$;
CREATE FUNCTION eogp.preview_production_approval_policy(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE head integer;document jsonb;result jsonb;
BEGIN
 PERFORM eogp.ppa_validate('preview',p_input);PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,(p_input->>'enabled')::boolean,true);
 SELECT coalesce(max(version),0) INTO head FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event;
 IF head IS DISTINCT FROM(p_input->>'expectedVersion')::integer THEN RAISE EXCEPTION 'current policy changed' USING ERRCODE='P2801';END IF;
 IF head>0 THEN PERFORM eogp.ppa_assert_policy(p_org,p_event,head);END IF;
 document:=eogp.ppa_policy_document(p_org,p_event,p_input);
 result:=jsonb_build_object('eventId',p_event,'version',head,'document',document,'reviewFingerprint',eogp.ppa_hash(jsonb_build_object('version',head,'document',document)));
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,(p_input->>'enabled')::boolean,true);RETURN result;
END;
$$;
CREATE FUNCTION eogp.ppa_emit(p_org uuid,p_actor uuid,p_event uuid,p_action text,p_command uuid,p_receipt jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.production_approval.'||p_action||'.v1','event',p_event,p_receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.production_approval.changed.v1','event',p_event,p_receipt,'production-approval:'||p_actor::text||':'||p_command::text);
END;
$$;
CREATE FUNCTION eogp.ppa_assert_policy(p_org uuid,p_event uuid,p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.production_approval_policy_revisions;ids jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'approval tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'recorded policy unavailable' USING ERRCODE='P2802';END IF;
 PERFORM eogp.ppa_validate('policy',r.request);
 SELECT coalesce(jsonb_agg(value->'membershipId' ORDER BY value->>'membershipId'),'[]') INTO ids FROM jsonb_array_elements(r.document->'reviewers');
 IF r.document->>'target' IS DISTINCT FROM 'production_plan.publish' OR r.document->>'separation' IS DISTINCT FROM 'submitter_and_executor'
  OR r.document->'enabled' IS DISTINCT FROM to_jsonb(r.enabled) OR r.request->'enabled' IS DISTINCT FROM to_jsonb(r.enabled)
  OR r.document->'quorum' IS DISTINCT FROM r.request->'quorum' OR ids IS DISTINCT FROM(SELECT coalesce(jsonb_agg(to_jsonb(lower(value#>>'{}')) ORDER BY lower(value#>>'{}')),'[]') FROM jsonb_array_elements(r.request->'reviewerMembershipIds'))
  OR r.request->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text OR r.request->>'reviewFingerprint' IS DISTINCT FROM r.review_fingerprint
  OR r.review_fingerprint IS DISTINCT FROM eogp.ppa_hash(jsonb_build_object('version',r.version-1,'document',r.document)) OR r.reason IS DISTINCT FROM btrim(r.request->>'reason')
  OR r.receipt IS DISTINCT FROM jsonb_build_object('commandId',r.command_id,'kind','policy','eventId',p_event,'version',r.version,'enabled',r.enabled,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot)
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id AND actor_kind='membership' AND action='event.production_approval.policy.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt)
 THEN RAISE EXCEPTION 'recorded policy meaning differs' USING ERRCODE='P2802';END IF;
END;
$$;
CREATE FUNCTION eogp.recover_production_approval_policy(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_input jsonb,p_current boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.production_approval_policy_revisions;
BEGIN
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false,true);
 SELECT * INTO r FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND OR r.event_id IS DISTINCT FROM p_event OR r.request IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'original policy command meaning differs' USING ERRCODE='P2801';END IF;
 PERFORM eogp.ppa_assert_policy(p_org,p_event,r.version);
 IF p_current THEN
  IF r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event)
   OR eogp.ppa_policy_document(p_org,p_event,p_input) IS DISTINCT FROM r.document
   OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.production_approval.changed.v1' AND aggregate_id=p_event AND aggregate_type='event' AND payload=r.receipt AND idempotency_key='production-approval:'||p_actor::text||':'||p_command::text)
  THEN RAISE EXCEPTION 'current policy commit changed' USING ERRCODE='P2801';END IF;
 END IF;
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,p_current AND r.enabled,true);RETURN r.receipt;
END;
$$;
CREATE FUNCTION eogp.execute_production_approval_policy(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head integer;document jsonb;recorded timestamptz;label text;receipt jsonb;preview jsonb;
BEGIN
 IF p_command IS NULL THEN RAISE EXCEPTION 'explicit policy command required' USING ERRCODE='22023';END IF;
 PERFORM eogp.ppa_validate('policy',p_input);PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false,true);
 IF EXISTS(SELECT 1 FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RETURN jsonb_build_object('createdNow',false,'receipt',eogp.recover_production_approval_policy(p_org,p_actor,p_staff,p_event,p_command,p_input,false));END IF;
 IF EXISTS(SELECT 1 FROM eogp.production_approval_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RAISE EXCEPTION 'command records another approval action' USING ERRCODE='P2801';END IF;
 preview:=eogp.preview_production_approval_policy(p_org,p_actor,p_staff,p_event,p_input-ARRAY['reviewFingerprint','reviewed','reason']);
 head:=(preview->>'version')::integer;document:=preview->'document';
 IF p_input->>'reviewFingerprint' IS DISTINCT FROM preview->>'reviewFingerprint' THEN RAISE EXCEPTION 'review the current policy and qualified reviewers' USING ERRCODE='P2801';END IF;
 recorded:=clock_timestamp();SELECT u.display_name INTO label FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 receipt:=jsonb_build_object('commandId',p_command,'kind','policy','eventId',p_event,'version',head+1,'enabled',(p_input->>'enabled')::boolean,'recordedAt',recorded,'recordedByName',label);
 SET CONSTRAINTS production_approval_policy_complete DEFERRED;
 INSERT INTO eogp.production_approval_policy_revisions VALUES(p_org,p_event,head+1,CASE WHEN head>0 THEN head END,(p_input->>'enabled')::boolean,document,preview->>'reviewFingerprint',p_actor,p_staff,p_command,label,btrim(p_input->>'reason'),recorded,p_input,receipt);
 PERFORM eogp.ppa_emit(p_org,p_actor,p_event,'policy',p_command,receipt);SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_production_approval_policy(p_org,p_actor,p_staff,p_event,p_command,p_input,true);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END;
$$;

CREATE FUNCTION eogp.ppa_votes(p_previous jsonb,p_actor uuid,p_name text,p_at timestamptz,p_command uuid,p_decision text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(v ORDER BY v->>'membershipId'),'[]') FROM(
  SELECT value v FROM jsonb_array_elements(p_previous) WHERE value->>'membershipId'<>p_actor::text
  UNION ALL SELECT jsonb_build_object('membershipId',p_actor,'name',p_name,'recordedAt',p_at,'commandId',p_command,'decision',p_decision)
 ) x;
$$;
CREATE FUNCTION eogp.ppa_recorded_stage(p_votes jsonb,p_quorum integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(p_votes) WHERE value->>'decision'='reject') THEN 'rejected'
  WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(p_votes) WHERE value->>'decision'='return') THEN 'returned'
  WHEN(SELECT count(*) FROM jsonb_array_elements(p_votes) WHERE value->>'decision'='approve')>=p_quorum THEN 'approved' ELSE 'under_review' END;
$$;
CREATE FUNCTION eogp.ppa_count(p_org uuid,p_event uuid,p_proposer uuid,p_votes jsonb,p_executor uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE member uuid;eligible uuid[]:='{}';at_time timestamptz;result integer;
BEGIN
 FOR member IN SELECT(value->>'membershipId')::uuid FROM jsonb_array_elements(p_votes)
  WHERE value->>'decision'='approve' AND value->>'membershipId'<>p_proposer::text AND(p_executor IS NULL OR value->>'membershipId'<>p_executor::text) ORDER BY value->>'membershipId' LOOP
  IF eogp.ppa_qualified(p_org,member,p_event) THEN eligible:=array_append(eligible,member);END IF;
 END LOOP;
 -- Re-evaluate every locked eligibility at one fresh clock after all target waits.
 at_time:=clock_timestamp();
 SELECT count(*)::integer INTO result FROM unnest(eligible) selected(member)
  JOIN eogp.organization_memberships m ON m.organization_id=p_org AND m.id=selected.member
  JOIN eogp.users u ON u.id=m.user_id JOIN eogp.organizations o ON o.id=m.organization_id
  WHERE m.status='active' AND u.status='active' AND o.status='active'
   AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['event.manage','task.assign']) required(code) WHERE NOT EXISTS(
    SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
    WHERE g.organization_id=p_org AND g.membership_id=m.id AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>at_time)
     AND rp.permission_code=required.code AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event))));
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.ppa_subject_current(p_org uuid,p_event uuid,p_plan integer,p_fingerprint text,p_published integer DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_timetable_revisions;source jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'approval tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=coalesce(p_published,p_plan);
 IF NOT FOUND OR r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event)
  OR r.planning_format<>2 OR r.stage IS DISTINCT FROM (CASE WHEN p_published IS NULL THEN 'reviewed' ELSE 'published' END) OR r.source_fingerprint IS DISTINCT FROM p_fingerprint THEN RETURN false;END IF;
 PERFORM eogp.assert_timetable_graph(p_org,p_event,r.version);
 source:=eogp.timetable_source(p_org,p_event,eogp.timetable_windows(p_org,p_event,r.version));
 RETURN source IS NOT DISTINCT FROM r.source_snapshot
  AND eogp.production_plan_fingerprint(source,eogp.timetable_windows(p_org,p_event,r.version),r.dependency_document,2)=p_fingerprint;
END;
$$;
CREATE FUNCTION eogp.ppa_assert_record(p_org uuid,p_event uuid,p_id uuid,p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.production_approval_revisions;previous eogp.production_approval_revisions;policy eogp.production_approval_policy_revisions;
 subject eogp.event_timetable_revisions;native eogp.event_timetable_revisions;expected_votes jsonb;expected_stage text;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'approval tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'recorded approval unavailable' USING ERRCODE='P2802';END IF;
 PERFORM eogp.ppa_validate(r.action,r.request);PERFORM eogp.ppa_assert_policy(p_org,p_event,r.policy_version);
 SELECT * INTO policy FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.policy_version;
 SELECT * INTO subject FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.plan_version;
 IF NOT policy.enabled OR subject.version IS NULL OR subject.stage<>'reviewed' OR subject.planning_format<>2 OR subject.source_fingerprint IS DISTINCT FROM r.source_fingerprint
  OR r.reason IS DISTINCT FROM btrim(r.request->>'reason') THEN RAISE EXCEPTION 'approval subject/policy meaning differs' USING ERRCODE='P2802';END IF;
 IF r.version=1 THEN
  expected_votes:='[]';expected_stage:='submitted';
  IF r.action<>'submit' OR r.proposer_membership_id<>r.actor_membership_id OR r.request->>'expectedVersion'<>'0'
   OR r.request->>'expectedPolicyVersion' IS DISTINCT FROM r.policy_version::text OR r.request->>'expectedPlanVersion' IS DISTINCT FROM r.plan_version::text
   OR r.request->>'sourceFingerprint' IS DISTINCT FROM r.source_fingerprint OR eogp.readiness_instant(r.request->'validUntil') IS DISTINCT FROM r.expires_at
   OR r.expires_at<=r.recorded_at THEN RAISE EXCEPTION 'submitted approval meaning differs' USING ERRCODE='P2802';END IF;
 ELSE
  SELECT * INTO previous FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id AND version=r.version-1;
  IF previous.version IS NULL OR previous.stage IN('withdrawn','executed') OR r.action='submit' OR r.request->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text
   OR ROW(r.policy_version,r.plan_version,r.source_fingerprint,r.proposer_membership_id,r.expires_at) IS DISTINCT FROM
      ROW(previous.policy_version,previous.plan_version,previous.source_fingerprint,previous.proposer_membership_id,previous.expires_at)
  THEN RAISE EXCEPTION 'approval revision chain differs' USING ERRCODE='P2802';END IF;
  expected_votes:=previous.votes;
  IF r.action='decide' THEN
   IF previous.stage IN('rejected','returned') OR r.actor_membership_id=r.proposer_membership_id OR r.recorded_at>=r.expires_at
    OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(policy.document->'reviewers') WHERE value->>'membershipId'=r.actor_membership_id::text)
   THEN RAISE EXCEPTION 'recorded independent decision differs' USING ERRCODE='P2802';END IF;
   expected_votes:=eogp.ppa_votes(previous.votes,r.actor_membership_id,r.actor_name_snapshot,r.recorded_at,r.command_id,r.request->>'decision');
   expected_stage:=eogp.ppa_recorded_stage(expected_votes,(policy.document->>'quorum')::integer);
  ELSIF r.action='withdraw' THEN expected_stage:='withdrawn';
  ELSIF r.action='execute' THEN
   expected_stage:='executed';
   IF previous.stage<>'approved' OR r.recorded_at>=r.expires_at OR r.native_request IS DISTINCT FROM jsonb_build_object('expectedVersion',r.plan_version,'sourceFingerprint',r.source_fingerprint,'reason',r.request->>'reason')
   THEN RAISE EXCEPTION 'recorded execution meaning differs' USING ERRCODE='P2802';END IF;
   SELECT * INTO native FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND actor_membership_id=r.actor_membership_id AND command_id=r.command_id;
   IF native.version IS DISTINCT FROM r.plan_version+1 OR native.stage<>'published' OR native.planning_format<>2 OR native.source_fingerprint IS DISTINCT FROM r.source_fingerprint
    OR native.staff_session_id IS DISTINCT FROM r.staff_session_id OR native.receipt IS DISTINCT FROM r.native_receipt
    OR native.request IS DISTINCT FROM jsonb_build_object('action','publish','input',r.native_request)
   THEN RAISE EXCEPTION 'canonical publication receipt differs' USING ERRCODE='P2802';END IF;
   PERFORM eogp.assert_timetable_graph(p_org,p_event,native.version);
  ELSE RAISE EXCEPTION 'recorded approval action differs' USING ERRCODE='P2802';END IF;
 END IF;
 IF r.votes IS DISTINCT FROM expected_votes OR r.stage IS DISTINCT FROM expected_stage
  OR r.receipt IS DISTINCT FROM jsonb_build_object('commandId',r.command_id,'kind','request','eventId',p_event,'approvalId',p_id,'version',r.version,'stage',r.stage,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'nativeReceipt',r.native_receipt)
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id AND actor_kind='membership'
   AND action='event.production_approval.'||r.action||'.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt)
 THEN RAISE EXCEPTION 'recorded approval provenance differs' USING ERRCODE='P2802';END IF;
END;
$$;
CREATE FUNCTION eogp.ppa_current(p_org uuid,p_event uuid,p_id uuid,p_version integer,p_executor uuid DEFAULT NULL,p_published integer DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r eogp.production_approval_revisions;policy eogp.production_approval_policy_revisions;required integer;
BEGIN
 PERFORM eogp.ppa_assert_record(p_org,p_event,p_id,p_version);
 SELECT * INTO r FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id AND version=p_version;
 SELECT * INTO policy FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;
 IF NOT policy.enabled OR policy.version IS DISTINCT FROM r.policy_version THEN RAISE EXCEPTION 'approval policy changed or disabled' USING ERRCODE='P2801';END IF;
 PERFORM eogp.ppa_assert_policy(p_org,p_event,policy.version);
 IF NOT eogp.ppa_subject_current(p_org,p_event,r.plan_version,r.source_fingerprint,p_published) THEN RAISE EXCEPTION 'reviewed publication subject changed' USING ERRCODE='P2801';END IF;
 required:=(policy.document->>'quorum')::integer;
 IF p_executor IS NOT NULL AND eogp.ppa_count(p_org,p_event,r.proposer_membership_id,r.votes,p_executor)<required THEN RAISE EXCEPTION 'current independent execution quorum required' USING ERRCODE='P2801';END IF;
 IF r.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'approval deadline passed' USING ERRCODE='P2801';END IF;
END;
$$;
CREATE FUNCTION eogp.recover_production_approval(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.production_approval_revisions;
BEGIN
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);
 SELECT * INTO r FROM eogp.production_approval_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND OR r.event_id IS DISTINCT FROM p_event OR r.approval_id IS DISTINCT FROM p_id OR r.action IS DISTINCT FROM p_action OR r.request IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'original approval command meaning differs' USING ERRCODE='P2801';END IF;
 PERFORM eogp.ppa_assert_record(p_org,p_event,p_id,r.version);
 IF p_current THEN
  IF r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id) THEN RAISE EXCEPTION 'approval head changed during commit' USING ERRCODE='P2801';END IF;
  IF p_action<>'withdraw' THEN
   PERFORM eogp.ppa_current(p_org,p_event,p_id,r.version,CASE WHEN p_action='execute' THEN p_actor END,CASE WHEN p_action='execute' THEN r.plan_version+1 END);
   IF p_action='decide' AND NOT eogp.ppa_qualified(p_org,p_actor,p_event) THEN RAISE EXCEPTION 'independent reviewer qualification expired' USING ERRCODE='42501';END IF;
   IF p_action='submit' AND eogp.ppa_count(p_org,p_event,p_actor,(SELECT jsonb_agg(value||jsonb_build_object('decision','approve')) FROM jsonb_array_elements((SELECT document->'reviewers' FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.policy_version))))<
    (SELECT(document->>'quorum')::integer FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.policy_version)
   THEN RAISE EXCEPTION 'not enough current independent reviewers for this submission' USING ERRCODE='P2801';END IF;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.production_approval.changed.v1' AND aggregate_id=p_event AND aggregate_type='event' AND payload=r.receipt AND idempotency_key='production-approval:'||p_actor::text||':'||p_command::text) THEN RAISE EXCEPTION 'approval commit publication differs' USING ERRCODE='P2802';END IF;
 END IF;
 IF p_action='withdraw' AND r.proposer_membership_id<>p_actor THEN PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false,true);END IF;
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,p_current AND p_action<>'withdraw');RETURN r.receipt;
END;
$$;
CREATE FUNCTION eogp.execute_production_approval(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid,p_command uuid,p_action text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE previous eogp.production_approval_revisions;policy eogp.production_approval_policy_revisions;plan eogp.event_timetable_revisions;
 head integer;votes jsonb;stage text;proposer uuid;expiry timestamptz;plan_version integer;fingerprint text;recorded timestamptz;label text;receipt jsonb;native_request jsonb;native_receipt jsonb;core jsonb;
BEGIN
 IF p_command IS NULL OR p_id IS NULL OR p_action NOT IN('submit','decide','withdraw','execute') THEN RAISE EXCEPTION 'explicit approval command required' USING ERRCODE='22023';END IF;
 PERFORM eogp.ppa_validate(p_action,p_input);PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);
 IF EXISTS(SELECT 1 FROM eogp.production_approval_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RETURN jsonb_build_object('createdNow',false,'receipt',eogp.recover_production_approval(p_org,p_actor,p_staff,p_event,p_id,p_command,p_action,p_input,false));END IF;
 IF EXISTS(SELECT 1 FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RAISE EXCEPTION 'command records a policy publication' USING ERRCODE='P2801';END IF;
 SELECT * INTO previous FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id ORDER BY version DESC LIMIT 1;
 head:=coalesce(previous.version,0);
 IF head IS DISTINCT FROM(p_input->>'expectedVersion')::integer THEN RAISE EXCEPTION 'approval head changed' USING ERRCODE='P2801';END IF;
 SELECT * INTO policy FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;
 recorded:=clock_timestamp();SELECT u.display_name INTO label FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 IF head=0 THEN
  IF p_action<>'submit' THEN RAISE EXCEPTION 'submit a new reviewed subject first' USING ERRCODE='P2801';END IF;
  PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,true);
  IF policy.version IS NULL OR NOT policy.enabled OR policy.version IS DISTINCT FROM(p_input->>'expectedPolicyVersion')::integer THEN RAISE EXCEPTION 'current enabled reviewed policy required' USING ERRCODE='P2801';END IF;
  PERFORM eogp.ppa_assert_policy(p_org,p_event,policy.version);
  IF EXISTS(SELECT 1 FROM(SELECT DISTINCT ON(a.approval_id) a.stage FROM eogp.production_approval_revisions a WHERE a.organization_id=p_org AND a.event_id=p_event ORDER BY a.approval_id,a.version DESC) x WHERE x.stage IN('submitted','under_review','approved')) THEN RAISE EXCEPTION 'withdraw the existing open request before replacing it' USING ERRCODE='P2801';END IF;
  plan_version:=(p_input->>'expectedPlanVersion')::integer;fingerprint:=p_input->>'sourceFingerprint';proposer:=p_actor;expiry:=eogp.readiness_instant(p_input->'validUntil');
  IF NOT eogp.ppa_subject_current(p_org,p_event,plan_version,fingerprint) OR expiry<=clock_timestamp() THEN RAISE EXCEPTION 'current reviewed subject and future deadline required' USING ERRCODE='P2801';END IF;
  votes:='[]';stage:='submitted';
 ELSE
  PERFORM eogp.ppa_assert_record(p_org,p_event,p_id,head);
  IF previous.stage IN('withdrawn','executed') OR p_action='submit' THEN RAISE EXCEPTION 'closed request identifiers cannot be reused' USING ERRCODE='55000';END IF;
  proposer:=previous.proposer_membership_id;expiry:=previous.expires_at;plan_version:=previous.plan_version;fingerprint:=previous.source_fingerprint;votes:=previous.votes;
  IF p_action='withdraw' THEN
   IF proposer<>p_actor THEN PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false,true);END IF;stage:='withdrawn';policy.version:=previous.policy_version;
  ELSE
   IF previous.stage IN('rejected','returned') THEN RAISE EXCEPTION 'submit a fresh request after rejection or return' USING ERRCODE='55000';END IF;
   PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,true);PERFORM eogp.ppa_current(p_org,p_event,p_id,head,CASE WHEN p_action='execute' THEN p_actor END);
   IF p_action='decide' THEN
    IF p_actor=proposer OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(policy.document->'reviewers') WHERE value->>'membershipId'=p_actor::text) THEN RAISE EXCEPTION 'a named independent reviewer is required' USING ERRCODE='42501';END IF;
    votes:=eogp.ppa_votes(votes,p_actor,label,recorded,p_command,p_input->>'decision');stage:=eogp.ppa_recorded_stage(votes,(policy.document->>'quorum')::integer);
   ELSE
    IF previous.stage<>'approved' THEN RAISE EXCEPTION 'current independent approval quorum required' USING ERRCODE='P2801';END IF;
    native_request:=jsonb_build_object('expectedVersion',plan_version,'sourceFingerprint',fingerprint,'reason',p_input->>'reason');
    core:=eogp.ppa_core_graph(p_org,p_actor,p_staff,p_event,p_command,'publish',native_request);
    IF core->'createdNow' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'approval cannot retrofit an earlier publication command' USING ERRCODE='P2801';END IF;
    native_receipt:=core->'receipt';stage:='executed';recorded:=clock_timestamp();
   END IF;
  END IF;
 END IF;
 receipt:=jsonb_build_object('commandId',p_command,'kind','request','eventId',p_event,'approvalId',p_id,'version',head+1,'stage',stage,'recordedAt',recorded,'recordedByName',label,'nativeReceipt',native_receipt);
 SET CONSTRAINTS production_approval_complete DEFERRED;
 INSERT INTO eogp.production_approval_revisions VALUES(p_org,p_event,p_id,head+1,CASE WHEN head>0 THEN head END,policy.version,plan_version,fingerprint,proposer,expiry,stage,votes,native_request,native_receipt,p_actor,p_staff,p_command,p_action,label,btrim(p_input->>'reason'),recorded,p_input,receipt);
 PERFORM eogp.ppa_emit(p_org,p_actor,p_event,p_action,p_command,receipt);SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_production_approval(p_org,p_actor,p_staff,p_event,p_id,p_command,p_action,p_input,true);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END;
$$;

-- Preserve original callable OIDs/ACLs; only new publication effects are gated.
CREATE OR REPLACE FUNCTION eogp.execute_event_timetable(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);
 IF p_action='publish' AND NOT EXISTS(SELECT 1 FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command)
  AND coalesce((SELECT enabled FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1),false)
 THEN RAISE EXCEPTION 'submit the reviewed graph-aware plan for independent approval and explicitly execute it' USING ERRCODE='P2801';END IF;
 RETURN eogp.ppa_core_legacy(p_org,p_actor,p_staff,p_event,p_command,p_action,p_input);
END;
$$;
CREATE OR REPLACE FUNCTION eogp.execute_production_plan(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);
 IF p_action='publish' AND NOT EXISTS(SELECT 1 FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command)
  AND coalesce((SELECT enabled FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1),false)
 THEN RAISE EXCEPTION 'submit the reviewed plan for independent approval and explicitly execute it' USING ERRCODE='P2801';END IF;
 RETURN eogp.ppa_core_graph(p_org,p_actor,p_staff,p_event,p_command,p_action,p_input);
END;
$$;
CREATE FUNCTION eogp.ppa_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF TG_TABLE_NAME='production_approval_policy_revisions' THEN
  PERFORM eogp.recover_production_approval_policy(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id,NEW.event_id,NEW.command_id,NEW.request,true);
 ELSE
  PERFORM eogp.recover_production_approval(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id,NEW.event_id,NEW.approval_id,NEW.command_id,NEW.action,NEW.request,true);
 END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER production_approval_policy_complete AFTER INSERT ON eogp.production_approval_policy_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.ppa_complete();
CREATE CONSTRAINT TRIGGER production_approval_complete AFTER INSERT ON eogp.production_approval_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.ppa_complete();
CREATE FUNCTION eogp.ppa_admin(p_org uuid,p_actor uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 BEGIN PERFORM eogp.assert_staff_event_replay_permission(p_org,NULL,p_actor,'organization.manage');EXCEPTION WHEN insufficient_privilege THEN RETURN false;END;
 RETURN true;
END;
$$;
CREATE FUNCTION eogp.read_production_approval_policy(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.production_approval_policy_revisions;h eogp.production_approval_policy_revisions;history jsonb:='[]';more boolean:=false;can_configure boolean;ev eogp.events;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded policy history required' USING ERRCODE='22023';END IF;
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);
 SELECT * INTO r FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;
 IF r.version IS NOT NULL THEN PERFORM eogp.ppa_assert_policy(p_org,p_event,r.version);END IF;
 SELECT * INTO ev FROM eogp.events WHERE organization_id=p_org AND id=p_event;
 FOR h IN SELECT * FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC OFFSET p_offset LIMIT 51 LOOP
  IF jsonb_array_length(history)=50 THEN more:=true;EXIT;END IF;
  PERFORM eogp.ppa_assert_policy(p_org,p_event,h.version);
  history:=history||jsonb_build_array(jsonb_build_object('version',h.version,'document',h.document,'reason',h.reason,'recordedAt',h.recorded_at,'recordedByName',h.actor_name_snapshot));
 END LOOP;
 can_configure:=eogp.ppa_admin(p_org,p_actor);
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('eventId',p_event,'title',ev.title,'timezoneName',ev.timezone_name,'eventStatus',ev.status,'version',coalesce(r.version,0),'enabled',coalesce(r.enabled,false),
  'document',r.document,'canConfigure',can_configure,'canEnable',ev.status NOT IN('cancelled','archived'),'history',history,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.ppa_projection(p_org uuid,p_event uuid,p_id uuid,p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.production_approval_revisions;policy eogp.production_approval_policy_revisions;latest_policy integer;status text;count_now integer;can_decide boolean:=false;can_execute boolean:=false;open boolean;ev_status text;
BEGIN
 SELECT * INTO r FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'approval request unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.ppa_assert_record(p_org,p_event,p_id,r.version);
 SELECT * INTO policy FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.policy_version;
 SELECT max(version) INTO latest_policy FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event;
 SELECT e.status INTO ev_status FROM eogp.events e WHERE e.organization_id=p_org AND e.id=p_event;
 status:=r.stage;count_now:=eogp.ppa_count(p_org,p_event,r.proposer_membership_id,r.votes);
 open:=r.stage IN('submitted','under_review','approved');
 IF open THEN
  IF ev_status IN('cancelled','archived') THEN status:='event_closed';
  ELSIF latest_policy IS DISTINCT FROM r.policy_version THEN status:='policy_changed';
  ELSIF NOT eogp.ppa_subject_current(p_org,p_event,r.plan_version,r.source_fingerprint) THEN status:='subject_changed';
  ELSIF r.expires_at<=clock_timestamp() THEN status:='expired';
  ELSIF r.stage='approved' AND count_now<(policy.document->>'quorum')::integer THEN status:='reviewers_changed';END IF;
  IF status IN('submitted','under_review','approved','reviewers_changed') THEN
   can_decide:=p_actor<>r.proposer_membership_id AND EXISTS(SELECT 1 FROM jsonb_array_elements(policy.document->'reviewers') WHERE value->>'membershipId'=p_actor::text);
   can_execute:=r.stage='approved' AND eogp.ppa_count(p_org,p_event,r.proposer_membership_id,r.votes,p_actor)>=(policy.document->>'quorum')::integer;
  END IF;
 END IF;
 RETURN jsonb_build_object('approvalId',p_id,'version',r.version,'policyVersion',r.policy_version,'planVersion',r.plan_version,'sourceFingerprint',r.source_fingerprint,'proposerMembershipId',r.proposer_membership_id,
  'proposerName',(SELECT actor_name_snapshot FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id AND version=1),
  'validUntil',r.expires_at,'stage',r.stage,'status',status,'votes',r.votes,'quorum',(policy.document->>'quorum')::integer,'currentApprovalCount',count_now,
  'canDecide',can_decide,'canExecute',can_execute,'canWithdraw',r.stage NOT IN('withdrawn','executed') AND(p_actor=r.proposer_membership_id OR eogp.ppa_admin(p_org,p_actor)),
  'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'reason',r.reason,'nativeReceipt',r.native_receipt);
END;
$$;
CREATE FUNCTION eogp.read_production_approval(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE result jsonb;r eogp.production_approval_revisions;h eogp.production_approval_revisions;history jsonb:='[]';more boolean:=false;subject jsonb;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded approval history required' USING ERRCODE='22023';END IF;
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);
 result:=eogp.ppa_projection(p_org,p_event,p_id,p_actor);
 SELECT * INTO r FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id ORDER BY version DESC LIMIT 1;
 subject:=eogp.read_production_plan(p_org,p_actor,p_staff,p_event,r.plan_version);
 FOR h IN SELECT * FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id ORDER BY version DESC OFFSET p_offset LIMIT 51 LOOP
  IF jsonb_array_length(history)=50 THEN more:=true;EXIT;END IF;
  PERFORM eogp.ppa_assert_record(p_org,p_event,p_id,h.version);
  history:=history||jsonb_build_array(jsonb_build_object('version',h.version,'action',h.action,'stage',h.stage,'reason',h.reason,'recordedAt',h.recorded_at,'recordedByName',h.actor_name_snapshot,'votes',h.votes,'nativeReceipt',h.native_receipt));
 END LOOP;
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);
 RETURN result||jsonb_build_object('policyDocument',(SELECT document FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.policy_version),'subject',jsonb_build_object('revision',subject->'revision','planningFormat',subject->'planningFormat','dependencyDocument',subject->'dependencyDocument','analysis',subject->'analysis','analysisUnavailable',subject->'analysisUnavailable'),'history',history,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.read_production_approvals(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE items jsonb:='[]';r record;more boolean:=false;policy jsonb;current_plan jsonb;open_id uuid;open_request jsonb;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded approval page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);policy:=eogp.read_production_approval_policy(p_org,p_actor,p_staff,p_event,0);current_plan:=eogp.read_production_plan(p_org,p_actor,p_staff,p_event);
 FOR r IN SELECT * FROM(SELECT DISTINCT ON(approval_id) approval_id,version,recorded_at FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY approval_id,version DESC) heads ORDER BY recorded_at DESC,approval_id OFFSET p_offset LIMIT 51 LOOP
  IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  items:=items||jsonb_build_array(eogp.ppa_projection(p_org,p_event,r.approval_id,p_actor)-ARRAY['votes','reason','nativeReceipt']);
 END LOOP;
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);
 SELECT heads.approval_id INTO open_id FROM(SELECT DISTINCT ON(a.approval_id) a.approval_id,a.stage FROM eogp.production_approval_revisions a WHERE a.organization_id=p_org AND a.event_id=p_event ORDER BY a.approval_id,a.version DESC) heads WHERE heads.stage IN('submitted','under_review','approved') LIMIT 1;
 IF open_id IS NOT NULL THEN open_request:=eogp.ppa_projection(p_org,p_event,open_id,p_actor)-ARRAY['votes','reason','nativeReceipt'];END IF;
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('openRequest',open_request,'policy',policy,'plan',current_plan,'requests',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.list_production_approval_events(p_org uuid,p_actor uuid,p_staff uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r record;items jsonb:='[]';seen integer:=0;more boolean:=false;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded event page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 FOR r IN SELECT id,title,status FROM eogp.events WHERE organization_id=p_org ORDER BY created_at,id LOOP
  IF NOT eogp.ppa_qualified(p_org,p_actor,r.id) THEN CONTINUE;END IF;
  seen:=seen+1;IF seen<=p_offset THEN CONTINUE;END IF;IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  items:=items||jsonb_build_array(jsonb_build_object('eventId',r.id,'title',r.title,'status',r.status));
 END LOOP;
 FOR r IN SELECT(value->>'eventId')::uuid id FROM jsonb_array_elements(items) LOOP PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,r.id,false);END LOOP;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 RETURN jsonb_build_object('events',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END);
END;
$$;
CREATE FUNCTION eogp.list_production_approval_reviewers(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_query text DEFAULT '',p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r record;items jsonb:='[]';seen integer:=0;more boolean:=false;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR p_query IS NULL OR length(p_query)>100 OR p_query~'[[:cntrl:]]' THEN RAISE EXCEPTION 'bounded reviewer search required' USING ERRCODE='22023';END IF;
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false,true);
 FOR r IN SELECT m.id,u.display_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
  WHERE m.organization_id=p_org AND m.status='active' AND u.status='active' AND position(lower(p_query) IN lower(u.display_name))>0 ORDER BY lower(u.display_name),m.id LOOP
  IF NOT eogp.ppa_qualified(p_org,r.id,p_event) THEN CONTINUE;END IF;
  seen:=seen+1;IF seen<=p_offset THEN CONTINUE;END IF;IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  items:=items||jsonb_build_array(jsonb_build_object('membershipId',r.id,'displayName',r.display_name));
 END LOOP;
 FOR r IN SELECT(value->>'membershipId')::uuid id FROM jsonb_array_elements(items) LOOP
  IF NOT eogp.ppa_qualified(p_org,r.id,p_event) THEN RAISE EXCEPTION 'reviewer qualification changed' USING ERRCODE='P2801';END IF;
 END LOOP;
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,false,true);
 RETURN jsonb_build_object('members',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END);
END;
$$;
DO $$ DECLARE routine record;BEGIN
 FOR routine IN SELECT oid::regprocedure::text signature FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND(proname LIKE 'ppa\_%' ESCAPE '\' OR proname=ANY(ARRAY['preview_production_approval_policy','execute_production_approval_policy','recover_production_approval_policy','execute_production_approval','recover_production_approval','read_production_approval_policy','read_production_approval','read_production_approvals','list_production_approval_events','list_production_approval_reviewers'])) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine.signature);
 END LOOP;
END;$$;
GRANT EXECUTE ON FUNCTION eogp.preview_production_approval_policy(uuid,uuid,uuid,uuid,jsonb),eogp.execute_production_approval_policy(uuid,uuid,uuid,uuid,uuid,jsonb),eogp.recover_production_approval_policy(uuid,uuid,uuid,uuid,uuid,jsonb,boolean),
 eogp.execute_production_approval(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.recover_production_approval(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),
 eogp.read_production_approval_policy(uuid,uuid,uuid,uuid,integer),eogp.read_production_approval(uuid,uuid,uuid,uuid,uuid,integer),eogp.read_production_approvals(uuid,uuid,uuid,uuid,integer),
 eogp.list_production_approval_events(uuid,uuid,uuid,integer),eogp.list_production_approval_reviewers(uuid,uuid,uuid,uuid,text,integer) TO eventor_runtime;
