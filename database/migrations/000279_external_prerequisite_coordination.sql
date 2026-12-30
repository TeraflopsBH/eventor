-- ADR0096. Candidate279; published1–278 is immutable.
-- Canonical legacy facts are retained; direct application access is closed.
REVOKE ALL ON eogp.event_prerequisites,eogp.event_prerequisite_status_history FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE INDEX external_prerequisite_event_idx ON eogp.event_prerequisites(organization_id,event_id,created_at,id);

CREATE TABLE eogp.external_prerequisite_module_revisions(
 organization_id uuid NOT NULL,event_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),previous_version integer,
 enabled boolean NOT NULL,before_source jsonb,after_source jsonb NOT NULL,actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,
 command_id uuid NOT NULL,actor_name_snapshot text NOT NULL,reason text NOT NULL,recorded_at timestamptz NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 FOREIGN KEY(organization_id,event_id,previous_version) REFERENCES eogp.external_prerequisite_module_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),CHECK(isfinite(recorded_at))
);
CREATE TABLE eogp.external_prerequisite_revisions(
 organization_id uuid NOT NULL,event_id uuid NOT NULL,prerequisite_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),previous_version integer,
 responsibility_id uuid NOT NULL,module_version integer NOT NULL,before_source jsonb,after_source jsonb NOT NULL,retired boolean NOT NULL,
 history_id uuid NOT NULL,actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,action text NOT NULL,
 actor_name_snapshot text NOT NULL,reason text NOT NULL,recorded_at timestamptz NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,prerequisite_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,prerequisite_id) REFERENCES eogp.event_prerequisites(organization_id,id),
 FOREIGN KEY(organization_id,event_id,responsibility_id) REFERENCES eogp.event_responsibility_assignments(organization_id,event_id,id),
 FOREIGN KEY(organization_id,event_id,module_version) REFERENCES eogp.external_prerequisite_module_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,event_id,prerequisite_id,previous_version) REFERENCES eogp.external_prerequisite_revisions(organization_id,event_id,prerequisite_id,version),
 FOREIGN KEY(organization_id,history_id) REFERENCES eogp.event_prerequisite_status_history(organization_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),CHECK(isfinite(recorded_at))
);
ALTER TABLE eogp.external_prerequisite_module_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.external_prerequisite_module_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.external_prerequisite_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.external_prerequisite_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON eogp.external_prerequisite_module_revisions USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY tenant_isolation ON eogp.external_prerequisite_revisions USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.external_prerequisite_module_revisions,eogp.external_prerequisite_revisions FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE INDEX external_prerequisite_head_idx ON eogp.external_prerequisite_revisions(organization_id,event_id,prerequisite_id,version DESC);
CREATE TRIGGER external_prerequisite_module_immutable BEFORE UPDATE OR DELETE ON eogp.external_prerequisite_module_revisions FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history();
CREATE TRIGGER external_prerequisite_immutable BEFORE UPDATE OR DELETE ON eogp.external_prerequisite_revisions FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history();
CREATE TRIGGER guard_external_prerequisite_audit_writer BEFORE INSERT ON eogp.audit_events FOR EACH ROW
 WHEN(NEW.action IN('event.external_prerequisite.module.v1','event.external_prerequisite.create.v1','event.external_prerequisite.edit.v1','event.external_prerequisite.request.v1','event.external_prerequisite.schedule.v1','event.external_prerequisite.complete.v1','event.external_prerequisite.block.v1','event.external_prerequisite.not_required.v1','event.external_prerequisite.cancel.v1','event.external_prerequisite.retire.v1')) EXECUTE FUNCTION eogp.guard_timetable_audit_writer();
CREATE UNIQUE INDEX external_prerequisite_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.external_prerequisite.module.v1','event.external_prerequisite.create.v1','event.external_prerequisite.edit.v1','event.external_prerequisite.request.v1','event.external_prerequisite.schedule.v1','event.external_prerequisite.complete.v1','event.external_prerequisite.block.v1','event.external_prerequisite.not_required.v1','event.external_prerequisite.cancel.v1','event.external_prerequisite.retire.v1');

CREATE FUNCTION eogp.epc_hash(p_value jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
 SELECT encode(eogp.digest(convert_to(coalesce(p_value,'null'::jsonb)::text,'UTF8'),'sha256'),'hex');
$$;
CREATE FUNCTION eogp.epc_assert_actor(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_coordinator boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');
 IF p_coordinator AND NOT eogp.checklist_manager(p_org,p_actor,p_event) THEN RAISE EXCEPTION 'current event and task coordination required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR KEY SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'coordination event unavailable' USING ERRCODE='P0002';END IF;
END;
$$;
CREATE FUNCTION eogp.epc_module_source(p_org uuid,p_event uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT to_jsonb(c) FROM eogp.event_capability_overrides c WHERE organization_id=p_org AND event_id=p_event AND capability_code='prerequisites' AND p_org=eogp.current_organization_id() FOR SHARE;
$$;
CREATE FUNCTION eogp.epc_source(p_org uuid,p_event uuid,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'coordination tenant required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.event_prerequisites p JOIN eogp.event_responsibility_assignments a ON a.organization_id=p.organization_id AND a.id=p.responsibility_assignment_id
  WHERE p.organization_id=p_org AND p.event_id=p_event AND p.id=p_id AND a.event_id=p_event FOR SHARE OF p,a;
 IF NOT FOUND THEN RAISE EXCEPTION 'same-event prerequisite source unavailable' USING ERRCODE='P2791';END IF;
 SELECT jsonb_build_object('prerequisite',to_jsonb(p),'responsibility',to_jsonb(a)) INTO result
  FROM eogp.event_prerequisites p JOIN eogp.event_responsibility_assignments a ON a.organization_id=p.organization_id AND a.id=p.responsibility_assignment_id
  WHERE p.organization_id=p_org AND p.event_id=p_event AND p.id=p_id AND a.event_id=p_event;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.epc_validate(p_action text,p_input jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE keys text[];instant timestamptz;
BEGIN
 IF p_action IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'documented coordination command required' USING ERRCODE='22023';END IF;
 keys:=CASE WHEN p_action='module' THEN ARRAY['expectedVersion','sourceFingerprint','enabled','reviewed','reason']
  WHEN p_action='create' THEN ARRAY['expectedVersion','expectedModuleVersion','title','authorityLabel','dueAt','required','reviewed','reason']
  WHEN p_action='edit' THEN ARRAY['expectedVersion','expectedModuleVersion','sourceFingerprint','title','authorityLabel','dueAt','required','reviewed','reason']
  WHEN p_action='request' THEN ARRAY['expectedVersion','expectedModuleVersion','sourceFingerprint','requestedAt','note','reference','reviewed','reason']
  WHEN p_action='schedule' THEN ARRAY['expectedVersion','expectedModuleVersion','sourceFingerprint','scheduledAt','note','reference','reviewed','reason']
  WHEN p_action='complete' THEN ARRAY['expectedVersion','expectedModuleVersion','sourceFingerprint','confirmedAt','confirmationNote','reference','reviewed','reason']
  WHEN p_action IN('block','not_required','cancel','retire') THEN ARRAY['expectedVersion','expectedModuleVersion','sourceFingerprint','reviewed','reason'] END;
 IF keys IS NULL OR NOT(p_input ?& keys) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE NOT(k=ANY(keys)))
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$' OR(p_input->>'expectedVersion')::integer>=999999999
  OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p_input->'reason') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'reason')) NOT BETWEEN 2 AND 2000 OR(p_input->>'reason')~'[[:cntrl:]]' THEN RAISE EXCEPTION 'strict reviewed coordination version/reason required' USING ERRCODE='22023';END IF;
 IF p_action<>'module' AND(jsonb_typeof(p_input->'expectedModuleVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedModuleVersion')!~'^[1-9][0-9]{0,8}$') THEN RAISE EXCEPTION 'explicit reviewed module revision required' USING ERRCODE='22023';END IF;
 IF p_action<>'create' AND(jsonb_typeof(p_input->'sourceFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'sourceFingerprint')!~'^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'current coordination source fingerprint required' USING ERRCODE='22023';END IF;
 IF p_action='module' AND jsonb_typeof(p_input->'enabled') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'explicit module choice required' USING ERRCODE='22023';END IF;
 IF p_action IN('create','edit') THEN
  IF jsonb_typeof(p_input->'required') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_input->'title') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'title')) NOT BETWEEN 2 AND 250 OR(p_input->>'title')~'[[:cntrl:]]'
   OR jsonb_typeof(p_input->'authorityLabel') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'authorityLabel')) NOT BETWEEN 2 AND 250 OR(p_input->>'authorityLabel')~'[[:cntrl:]]' THEN RAISE EXCEPTION 'explicit applicability/title/institution required' USING ERRCODE='22023';END IF;
  IF p_input->'dueAt'<>'null'::jsonb THEN instant:=eogp.readiness_instant(p_input->'dueAt');END IF;
 END IF;
 IF p_action IN('request','schedule','complete') THEN
  instant:=eogp.readiness_instant(p_input->CASE p_action WHEN 'request' THEN 'requestedAt' WHEN 'schedule' THEN 'scheduledAt' ELSE 'confirmedAt' END);
  IF jsonb_typeof(p_input->CASE WHEN p_action='complete' THEN 'confirmationNote' ELSE 'note' END) IS DISTINCT FROM 'string'
   OR length(btrim(p_input->>CASE WHEN p_action='complete' THEN 'confirmationNote' ELSE 'note' END)) NOT BETWEEN 3 AND 2000
   OR(p_input->>CASE WHEN p_action='complete' THEN 'confirmationNote' ELSE 'note' END)~'[[:cntrl:]]'
   OR jsonb_typeof(p_input->'reference') NOT IN('string','null') OR length(p_input->>'reference')>200 OR(p_input->>'reference')~'[[:cntrl:]]' THEN RAISE EXCEPTION 'minimal reported note/reference required' USING ERRCODE='22023';END IF;
 END IF;
END;
$$;
CREATE FUNCTION eogp.epc_expected(p_org uuid,p_event uuid,p_id uuid,p_task uuid,p_actor uuid,p_at timestamptz,p_version integer,p_action text,p_input jsonb,p_previous jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE task jsonb;prerequisite jsonb;facts jsonb;due timestamptz;phase text;
BEGIN
 IF p_action IN('create','edit') THEN
  due:=CASE WHEN p_input->'dueAt'='null'::jsonb THEN NULL ELSE eogp.readiness_instant(p_input->'dueAt') END;
  facts:=jsonb_build_object('schemaVersion',1,'kind','external_coordination','epoch',p_version,'required',p_input->'required','requestedAt',NULL,'scheduledAt',NULL,'confirmedAt',NULL,'note',NULL,'reference',NULL);
 END IF;
 IF p_action='create' THEN
  task:=jsonb_build_object('id',p_task,'organization_id',p_org,'event_id',p_event,'task_code','EXTERNAL-'||replace(p_id::text,'-',''),'task_label',btrim(p_input->>'title'),
   'accountable_party_kind','event_owner','accountable_organization_id',NULL,'accountable_external_party',NULL,'performing_party_kind','external_party','performing_organization_id',NULL,
   'performing_membership_id',NULL,'performing_external_party',btrim(p_input->>'authorityLabel'),'grant_owner_organization_id',NULL,'collaboration_grant_id',NULL,'approver_organization_id',NULL,'approver_membership_id',NULL,
   'informed_parties','[]'::jsonb,'permitted_projection','{}'::jsonb,'due_at',due,'status','not_started','evidence_reference','{}'::jsonb,'created_by_membership_id',p_actor,'created_at',p_at,'updated_at',p_at);
  prerequisite:=jsonb_build_object('id',p_id,'organization_id',p_org,'event_id',p_event,'responsibility_assignment_id',p_task,'requirement_code','PRQ-'||replace(p_id::text,'-',''),
   'title',btrim(p_input->>'title'),'external_authority_label',btrim(p_input->>'authorityLabel'),'status','not_started','due_at',due,'reference_snapshot',facts,'created_at',p_at);
 ELSE
  task:=p_previous->'responsibility';prerequisite:=p_previous->'prerequisite';
  IF p_action='edit' THEN
   task:=task||jsonb_build_object('task_label',btrim(p_input->>'title'),'performing_external_party',btrim(p_input->>'authorityLabel'),'due_at',due,'updated_at',p_at);
   prerequisite:=prerequisite||jsonb_build_object('title',btrim(p_input->>'title'),'external_authority_label',btrim(p_input->>'authorityLabel'),'due_at',due);
  ELSE facts:=prerequisite->'reference_snapshot';END IF;
  phase:=CASE p_action WHEN 'edit' THEN 'not_started' WHEN 'request' THEN 'submitted' WHEN 'schedule' THEN 'scheduled' WHEN 'complete' THEN 'completed' WHEN 'block' THEN 'blocked' WHEN 'not_required' THEN 'not_required' ELSE 'cancelled' END;
  IF p_action='request' THEN facts:=facts||jsonb_build_object('requestedAt',eogp.readiness_instant(p_input->'requestedAt'),'scheduledAt',NULL,'confirmedAt',NULL);END IF;
  IF p_action='schedule' THEN facts:=facts||jsonb_build_object('scheduledAt',eogp.readiness_instant(p_input->'scheduledAt'),'confirmedAt',NULL);END IF;
  IF p_action='complete' THEN facts:=facts||jsonb_build_object('confirmedAt',eogp.readiness_instant(p_input->'confirmedAt'));END IF;
  IF p_action IN('request','schedule','complete') THEN facts:=facts||jsonb_build_object('note',btrim(p_input->>CASE WHEN p_action='complete' THEN 'confirmationNote' ELSE 'note' END),'reference',nullif(btrim(p_input->>'reference'),''));
  ELSIF p_action<>'edit' THEN facts:=facts||jsonb_build_object('scheduledAt',NULL,'confirmedAt',NULL,'note',NULL,'reference',NULL);END IF;
  prerequisite:=prerequisite||jsonb_build_object('status',phase,'reference_snapshot',facts);
 END IF;
 RETURN jsonb_build_object('responsibility',task,'prerequisite',prerequisite);
END;
$$;
CREATE FUNCTION eogp.epc_emit(p_org uuid,p_actor uuid,p_event uuid,p_action text,p_command uuid,p_receipt jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','event.external_prerequisite.'||p_action||'.v1','event',p_event,p_receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
  VALUES(p_org,'event.external_prerequisite.changed.v1','event',p_event,p_receipt,'external-prerequisite:'||p_actor::text||':'||p_command::text);
END;
$$;
CREATE FUNCTION eogp.epc_assert_module_record(p_org uuid,p_event uuid,p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.external_prerequisite_module_revisions;expected jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'coordination tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'module revision unavailable' USING ERRCODE='P2792';END IF;
 PERFORM eogp.epc_validate('module',r.request);
 expected:=jsonb_build_object('id',(r.after_source->>'id')::uuid,'organization_id',p_org,'event_id',p_event,'capability_code','prerequisites','enabled',r.enabled,'reason',r.reason,'changed_by_membership_id',r.actor_membership_id,'changed_at',r.recorded_at);
 IF r.after_source IS DISTINCT FROM expected OR r.request->'enabled' IS DISTINCT FROM to_jsonb(r.enabled) OR r.request->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text
  OR r.reason IS DISTINCT FROM btrim(r.request->>'reason') OR r.request->>'sourceFingerprint' IS DISTINCT FROM eogp.epc_hash(r.before_source)
  OR(r.before_source IS NOT NULL AND(r.before_source->>'organization_id' IS DISTINCT FROM p_org::text OR r.before_source->>'event_id' IS DISTINCT FROM p_event::text OR r.before_source->>'capability_code'<>'prerequisites' OR r.before_source->>'id' IS DISTINCT FROM r.after_source->>'id'))
  OR r.receipt IS DISTINCT FROM jsonb_build_object('commandId',r.command_id,'kind','module','eventId',p_event,'version',r.version,'enabled',r.enabled,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot)
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id AND actor_kind='membership' AND action='event.external_prerequisite.module.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt)
 THEN RAISE EXCEPTION 'recorded module meaning differs' USING ERRCODE='P2792';END IF;
END;
$$;
CREATE FUNCTION eogp.epc_current_module(p_org uuid,p_event uuid,p_enabled boolean DEFAULT true) RETURNS eogp.external_prerequisite_module_revisions
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.external_prerequisite_module_revisions;
BEGIN
 SELECT * INTO r FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'explicit module review required' USING ERRCODE='P2791';END IF;
 PERFORM eogp.epc_assert_module_record(p_org,p_event,r.version);
 IF eogp.epc_module_source(p_org,p_event) IS DISTINCT FROM r.after_source OR(p_enabled AND NOT r.enabled) THEN RAISE EXCEPTION 'reviewed module configuration changed or disabled' USING ERRCODE='P2791';END IF;
 RETURN r;
END;
$$;
CREATE FUNCTION eogp.recover_external_prerequisite_module(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_input jsonb,p_current boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.external_prerequisite_module_revisions;
BEGIN
 PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event,false);
 SELECT * INTO r FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND OR r.event_id IS DISTINCT FROM p_event OR r.request IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'original module command meaning differs' USING ERRCODE='P2791';END IF;
 PERFORM eogp.epc_assert_module_record(p_org,p_event,r.version);
 IF p_current THEN
  IF r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND event_id=p_event)
   OR eogp.epc_module_source(p_org,p_event) IS DISTINCT FROM r.after_source
   OR(r.enabled AND EXISTS(SELECT 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event AND status IN('cancelled','archived')))
   OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND aggregate_type='event' AND aggregate_id=p_event AND topic='event.external_prerequisite.changed.v1' AND payload=r.receipt AND idempotency_key='external-prerequisite:'||p_actor::text||':'||p_command::text)
  THEN RAISE EXCEPTION 'current module commit source differs' USING ERRCODE='P2791';END IF;
 END IF;
 PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event,false);RETURN r.receipt;
END;
$$;
CREATE FUNCTION eogp.execute_external_prerequisite_module(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head integer;before_row jsonb;after_row jsonb;recorded timestamptz;actor_name text;receipt jsonb;
BEGIN
 IF p_command IS NULL THEN RAISE EXCEPTION 'explicit module command required' USING ERRCODE='22023';END IF;
 PERFORM eogp.epc_validate('module',p_input);PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event,false);
 IF EXISTS(SELECT 1 FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RETURN jsonb_build_object('createdNow',false,'receipt',eogp.recover_external_prerequisite_module(p_org,p_actor,p_staff,p_event,p_command,p_input,false));END IF;
 IF EXISTS(SELECT 1 FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RAISE EXCEPTION 'command already records another coordination action' USING ERRCODE='P2791';END IF;
 PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR NO KEY UPDATE;
 IF EXISTS(SELECT 1 FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RETURN jsonb_build_object('createdNow',false,'receipt',eogp.recover_external_prerequisite_module(p_org,p_actor,p_staff,p_event,p_command,p_input,false));END IF;
 SELECT coalesce(max(version),0) INTO head FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND event_id=p_event;
 before_row:=eogp.epc_module_source(p_org,p_event);
 IF head IS DISTINCT FROM(p_input->>'expectedVersion')::integer OR eogp.epc_hash(before_row) IS DISTINCT FROM p_input->>'sourceFingerprint' THEN RAISE EXCEPTION 'review the current module source/version' USING ERRCODE='P2791';END IF;
 IF head>0 THEN PERFORM eogp.epc_assert_module_record(p_org,p_event,head);END IF;
 IF(p_input->>'enabled')::boolean AND EXISTS(SELECT 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event AND status IN('cancelled','archived')) THEN RAISE EXCEPTION 'this event permits disabling only' USING ERRCODE='55000';END IF;
 recorded:=clock_timestamp();SELECT u.display_name INTO actor_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 IF before_row IS NULL THEN
  -- A concurrently inserted legacy override is a changed source, never an upsert target.
  INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,reason,changed_by_membership_id,changed_at)
   VALUES(p_org,p_event,'prerequisites',(p_input->>'enabled')::boolean,btrim(p_input->>'reason'),p_actor,recorded);
 ELSE
  UPDATE eogp.event_capability_overrides SET enabled=(p_input->>'enabled')::boolean,reason=btrim(p_input->>'reason'),changed_by_membership_id=p_actor,changed_at=recorded
   WHERE organization_id=p_org AND event_id=p_event AND capability_code='prerequisites' AND id=(before_row->>'id')::uuid;
 END IF;
 after_row:=eogp.epc_module_source(p_org,p_event);
 receipt:=jsonb_build_object('commandId',p_command,'kind','module','eventId',p_event,'version',head+1,'enabled',(p_input->>'enabled')::boolean,'recordedAt',recorded,'recordedByName',actor_name);
 INSERT INTO eogp.external_prerequisite_module_revisions VALUES(p_org,p_event,head+1,CASE WHEN head>0 THEN head END,(p_input->>'enabled')::boolean,before_row,after_row,p_actor,p_staff,p_command,actor_name,btrim(p_input->>'reason'),recorded,p_input,receipt);
 PERFORM eogp.epc_emit(p_org,p_actor,p_event,'module',p_command,receipt);SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_external_prerequisite_module(p_org,p_actor,p_staff,p_event,p_command,p_input,true);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END;
$$;
CREATE FUNCTION eogp.epc_assert_record(p_org uuid,p_event uuid,p_id uuid,p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.external_prerequisite_revisions;previous eogp.external_prerequisite_revisions;expected jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'coordination tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND event_id=p_event AND prerequisite_id=p_id AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'coordination revision unavailable' USING ERRCODE='P2792';END IF;
 SELECT * INTO previous FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND event_id=p_event AND prerequisite_id=p_id AND version=p_version-1;
 PERFORM eogp.epc_validate(r.action,r.request);PERFORM eogp.epc_assert_module_record(p_org,p_event,r.module_version);
 expected:=eogp.epc_expected(p_org,p_event,p_id,r.responsibility_id,r.actor_membership_id,r.recorded_at,r.version,r.action,r.request,r.before_source);
 IF r.after_source IS DISTINCT FROM expected OR r.request->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text OR r.request->>'expectedModuleVersion' IS DISTINCT FROM r.module_version::text
  OR r.reason IS DISTINCT FROM btrim(r.request->>'reason') OR r.retired IS DISTINCT FROM(r.action='retire')
  OR(r.version=1 AND(r.action<>'create' OR r.before_source IS NOT NULL))
  OR(r.version>1 AND(previous.version IS NULL OR previous.retired OR previous.responsibility_id IS DISTINCT FROM r.responsibility_id OR r.before_source IS DISTINCT FROM previous.after_source OR r.action='create'
   OR r.request->>'sourceFingerprint' IS DISTINCT FROM eogp.epc_hash(r.before_source) OR(previous.after_source->'prerequisite'->>'status'='cancelled' AND r.action<>'retire')))
  OR(r.action NOT IN('cancel','retire') AND NOT(SELECT enabled FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.module_version))
  OR(r.action IN('request','complete') AND eogp.readiness_instant(r.request->CASE WHEN r.action='request' THEN 'requestedAt' ELSE 'confirmedAt' END)>r.recorded_at)
  OR r.receipt IS DISTINCT FROM jsonb_build_object('commandId',r.command_id,'kind','prerequisite','eventId',p_event,'prerequisiteId',p_id,'version',r.version,'status',r.after_source->'prerequisite'->>'status','retired',r.retired,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot)
  OR NOT EXISTS(SELECT 1 FROM eogp.event_prerequisite_status_history WHERE organization_id=p_org AND id=r.history_id AND prerequisite_id=p_id AND previous_status IS NOT DISTINCT FROM r.before_source->'prerequisite'->>'status'
   AND new_status=r.after_source->'prerequisite'->>'status' AND actor_membership_id=r.actor_membership_id AND reason=r.reason AND occurred_at=r.recorded_at)
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id AND actor_kind='membership' AND action='event.external_prerequisite.'||r.action||'.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt)
 THEN RAISE EXCEPTION 'recorded coordination meaning differs' USING ERRCODE='P2792';END IF;
END;
$$;
CREATE FUNCTION eogp.recover_external_prerequisite(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.external_prerequisite_revisions;m eogp.external_prerequisite_module_revisions;
BEGIN
 PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event);
 SELECT * INTO r FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND OR r.event_id IS DISTINCT FROM p_event OR r.prerequisite_id IS DISTINCT FROM p_id OR r.action IS DISTINCT FROM p_action OR r.request IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'original coordination command meaning differs' USING ERRCODE='P2791';END IF;
 PERFORM eogp.epc_assert_record(p_org,p_event,p_id,r.version);
 IF p_current THEN
  m:=eogp.epc_current_module(p_org,p_event,p_action NOT IN('cancel','retire'));
  IF m.version IS DISTINCT FROM r.module_version OR r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND event_id=p_event AND prerequisite_id=p_id)
   OR eogp.epc_source(p_org,p_event,p_id) IS DISTINCT FROM r.after_source
   OR(p_action NOT IN('cancel','retire') AND EXISTS(SELECT 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event AND status IN('cancelled','archived')))
   OR EXISTS(SELECT 1 FROM eogp.event_checklist_metadata WHERE organization_id=p_org AND task_id=r.responsibility_id)
   OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND aggregate_type='event' AND aggregate_id=p_event AND topic='event.external_prerequisite.changed.v1' AND payload=r.receipt AND idempotency_key='external-prerequisite:'||p_actor::text||':'||p_command::text)
  THEN RAISE EXCEPTION 'current coordination commit source differs' USING ERRCODE='P2791';END IF;
 END IF;
 PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event);RETURN r.receipt;
END;
$$;
CREATE FUNCTION eogp.execute_external_prerequisite(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid,p_command uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE previous eogp.external_prerequisite_revisions;head integer;before_row jsonb;after_row jsonb;task uuid;history uuid:=gen_random_uuid();recorded timestamptz;actor_name text;receipt jsonb;m eogp.external_prerequisite_module_revisions;t eogp.event_responsibility_assignments;p eogp.event_prerequisites;
BEGIN
 IF p_id IS NULL OR p_command IS NULL OR p_action='module' THEN RAISE EXCEPTION 'explicit prerequisite command required' USING ERRCODE='22023';END IF;
 PERFORM eogp.epc_validate(p_action,p_input);PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event);
 IF EXISTS(SELECT 1 FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RETURN jsonb_build_object('createdNow',false,'receipt',eogp.recover_external_prerequisite(p_org,p_actor,p_staff,p_event,p_id,p_command,p_action,p_input,false));END IF;
 IF EXISTS(SELECT 1 FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RAISE EXCEPTION 'command already records module configuration' USING ERRCODE='P2791';END IF;
 PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR NO KEY UPDATE;
 IF EXISTS(SELECT 1 FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RETURN jsonb_build_object('createdNow',false,'receipt',eogp.recover_external_prerequisite(p_org,p_actor,p_staff,p_event,p_id,p_command,p_action,p_input,false));END IF;
 m:=eogp.epc_current_module(p_org,p_event,p_action NOT IN('cancel','retire'));
 IF m.version IS DISTINCT FROM(p_input->>'expectedModuleVersion')::integer THEN RAISE EXCEPTION 'review the current module revision' USING ERRCODE='P2791';END IF;
 IF p_action NOT IN('cancel','retire') AND EXISTS(SELECT 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event AND status IN('cancelled','archived')) THEN RAISE EXCEPTION 'this event permits reducing coordination only' USING ERRCODE='55000';END IF;
 SELECT * INTO previous FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND event_id=p_event AND prerequisite_id=p_id ORDER BY version DESC LIMIT 1;head:=coalesce(previous.version,0);
 IF head IS DISTINCT FROM(p_input->>'expectedVersion')::integer THEN RAISE EXCEPTION 'coordination revision changed' USING ERRCODE='P2791';END IF;
 IF head=0 THEN
  IF p_action<>'create' OR EXISTS(SELECT 1 FROM eogp.event_prerequisites WHERE organization_id=p_org AND id=p_id) THEN RAISE EXCEPTION 'legacy or unavailable prerequisite is read only' USING ERRCODE='P2791';END IF;
  IF(SELECT count(*) FROM(SELECT DISTINCT ON(prerequisite_id) retired FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY prerequisite_id,version DESC) x WHERE NOT retired)>=200 THEN RAISE EXCEPTION 'supported envelope is200 active coordination records' USING ERRCODE='P2791';END IF;
  task:=gen_random_uuid();
 ELSE
  PERFORM eogp.epc_assert_record(p_org,p_event,p_id,head);
  IF previous.retired OR(previous.after_source->'prerequisite'->>'status'='cancelled' AND p_action<>'retire') THEN RAISE EXCEPTION 'closed coordination identifier cannot be reused' USING ERRCODE='55000';END IF;
  IF p_action='create' THEN RAISE EXCEPTION 'distinct create identifier required' USING ERRCODE='22023';END IF;
  before_row:=eogp.epc_source(p_org,p_event,p_id);task:=previous.responsibility_id;
  IF before_row IS DISTINCT FROM previous.after_source OR eogp.epc_hash(before_row) IS DISTINCT FROM p_input->>'sourceFingerprint' THEN RAISE EXCEPTION 'canonical coordination source changed' USING ERRCODE='P2791';END IF;
 END IF;
 recorded:=clock_timestamp();
 IF p_action IN('request','complete') AND eogp.readiness_instant(p_input->CASE WHEN p_action='request' THEN 'requestedAt' ELSE 'confirmedAt' END)>recorded THEN RAISE EXCEPTION 'reported occurrence cannot be in the future' USING ERRCODE='22023';END IF;
 after_row:=eogp.epc_expected(p_org,p_event,p_id,task,p_actor,recorded,head+1,p_action,p_input,before_row);
 t:=jsonb_populate_record(NULL::eogp.event_responsibility_assignments,after_row->'responsibility');p:=jsonb_populate_record(NULL::eogp.event_prerequisites,after_row->'prerequisite');
 IF head=0 THEN INSERT INTO eogp.event_responsibility_assignments SELECT t.*;INSERT INTO eogp.event_prerequisites SELECT p.*;
 ELSE
  IF p_action='edit' THEN UPDATE eogp.event_responsibility_assignments SET task_label=t.task_label,performing_external_party=t.performing_external_party,due_at=t.due_at,updated_at=t.updated_at WHERE organization_id=p_org AND event_id=p_event AND id=task;END IF;
  UPDATE eogp.event_prerequisites SET title=p.title,external_authority_label=p.external_authority_label,due_at=p.due_at,status=p.status,reference_snapshot=p.reference_snapshot WHERE organization_id=p_org AND event_id=p_event AND id=p_id;
 END IF;
 INSERT INTO eogp.event_prerequisite_status_history(id,organization_id,prerequisite_id,previous_status,new_status,actor_membership_id,reason,occurred_at)
  VALUES(history,p_org,p_id,before_row->'prerequisite'->>'status',p.status,p_actor,btrim(p_input->>'reason'),recorded);
 SELECT u.display_name INTO actor_name FROM eogp.organization_memberships member JOIN eogp.users u ON u.id=member.user_id WHERE member.organization_id=p_org AND member.id=p_actor;
 receipt:=jsonb_build_object('commandId',p_command,'kind','prerequisite','eventId',p_event,'prerequisiteId',p_id,'version',head+1,'status',p.status,'retired',p_action='retire','recordedAt',recorded,'recordedByName',actor_name);
 INSERT INTO eogp.external_prerequisite_revisions VALUES(p_org,p_event,p_id,head+1,CASE WHEN head>0 THEN head END,task,m.version,before_row,after_row,p_action='retire',history,p_actor,p_staff,p_command,p_action,actor_name,btrim(p_input->>'reason'),recorded,p_input,receipt);
 PERFORM eogp.epc_emit(p_org,p_actor,p_event,p_action,p_command,receipt);SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_external_prerequisite(p_org,p_actor,p_staff,p_event,p_id,p_command,p_action,p_input,true);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END;
$$;

CREATE FUNCTION eogp.epc_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF TG_TABLE_NAME='external_prerequisite_module_revisions' THEN
  PERFORM eogp.recover_external_prerequisite_module(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id,NEW.event_id,NEW.command_id,NEW.request,true);
 ELSE
  PERFORM eogp.recover_external_prerequisite(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id,NEW.event_id,NEW.prerequisite_id,NEW.command_id,NEW.action,NEW.request,true);
 END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER external_prerequisite_module_complete AFTER INSERT ON eogp.external_prerequisite_module_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.epc_complete();
CREATE CONSTRAINT TRIGGER external_prerequisite_complete AFTER INSERT ON eogp.external_prerequisite_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.epc_complete();

CREATE FUNCTION eogp.read_external_prerequisite_module(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.external_prerequisite_module_revisions;h eogp.external_prerequisite_module_revisions;source jsonb;history jsonb:='[]';more boolean:=false;ev eogp.events;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded module history required' USING ERRCODE='22023';END IF;
 PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event,false);
 SELECT * INTO ev FROM eogp.events WHERE organization_id=p_org AND id=p_event;
 SELECT * INTO r FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;
 IF r.version IS NOT NULL THEN PERFORM eogp.epc_assert_module_record(p_org,p_event,r.version);END IF;
 source:=eogp.epc_module_source(p_org,p_event);
 FOR h IN SELECT * FROM eogp.external_prerequisite_module_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC OFFSET p_offset LIMIT 51 LOOP
  IF jsonb_array_length(history)=50 THEN more:=true;EXIT;END IF;
  PERFORM eogp.epc_assert_module_record(p_org,p_event,h.version);
  history:=history||jsonb_build_array(jsonb_build_object('version',h.version,'enabled',h.enabled,'reason',h.reason,'recordedAt',h.recorded_at,'recordedByName',h.actor_name_snapshot));
 END LOOP;
 PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('eventId',p_event,'title',ev.title,'eventStatus',ev.status,'timezoneName',ev.timezone_name,'version',coalesce(r.version,0),'enabled',coalesce((source->>'enabled')::boolean,false),
  'reviewed',r.version IS NOT NULL AND source IS NOT DISTINCT FROM r.after_source,'sourceChanged',r.version IS NOT NULL AND source IS DISTINCT FROM r.after_source,'sourceFingerprint',eogp.epc_hash(source),
  'canEnable',ev.status NOT IN('cancelled','archived'),'history',history,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.epc_projection(p_org uuid,p_event uuid,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.external_prerequisite_revisions;source jsonb;p jsonb;facts jsonb;
BEGIN
 PERFORM eogp.epc_assert_record(p_org,p_event,p_id,(SELECT max(version) FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND event_id=p_event AND prerequisite_id=p_id));
 SELECT * INTO r FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND event_id=p_event AND prerequisite_id=p_id ORDER BY version DESC LIMIT 1;
 SELECT jsonb_build_object('prerequisite',to_jsonb(pr),'responsibility',to_jsonb(a)) INTO source
  FROM eogp.event_prerequisites pr JOIN eogp.event_responsibility_assignments a ON a.organization_id=pr.organization_id AND a.id=pr.responsibility_assignment_id AND a.event_id=pr.event_id
  WHERE pr.organization_id=p_org AND pr.event_id=p_event AND pr.id=p_id;
 p:=r.after_source->'prerequisite';facts:=p->'reference_snapshot';
 RETURN jsonb_build_object('prerequisiteId',p_id,'version',r.version,'moduleVersion',r.module_version,'legacy',false,'title',p->'title','authorityLabel',p->'external_authority_label','dueAt',p->'due_at',
  'required',facts->'required','status',p->'status','retired',r.retired,'facts',facts,'sourceChanged',source IS DISTINCT FROM r.after_source,'sourceFingerprint',eogp.epc_hash(source),
  'reason',r.reason,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot);
END;
$$;
CREATE FUNCTION eogp.read_external_prerequisite(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE result jsonb;r eogp.external_prerequisite_revisions;h record;history jsonb:='[]';more boolean:=false;legacy eogp.event_prerequisites;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded coordination history required' USING ERRCODE='22023';END IF;
 PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event);
 SELECT * INTO r FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND event_id=p_event AND prerequisite_id=p_id ORDER BY version DESC LIMIT 1;
 IF r.version IS NOT NULL THEN
  result:=eogp.epc_projection(p_org,p_event,p_id);
  FOR h IN SELECT * FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND event_id=p_event AND prerequisite_id=p_id ORDER BY version DESC OFFSET p_offset LIMIT 51 LOOP
   IF jsonb_array_length(history)=50 THEN more:=true;EXIT;END IF;
   PERFORM eogp.epc_assert_record(p_org,p_event,p_id,h.version);
   history:=history||jsonb_build_array(jsonb_build_object('version',h.version,'action',h.action,'reason',h.reason,'recordedAt',h.recorded_at,'recordedByName',h.actor_name_snapshot,
    'title',h.after_source->'prerequisite'->'title','authorityLabel',h.after_source->'prerequisite'->'external_authority_label','dueAt',h.after_source->'prerequisite'->'due_at',
    'status',h.after_source->'prerequisite'->'status','retired',h.retired,'facts',h.after_source->'prerequisite'->'reference_snapshot'));
  END LOOP;
 ELSE
  SELECT * INTO legacy FROM eogp.event_prerequisites WHERE organization_id=p_org AND event_id=p_event AND id=p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'coordination record unavailable' USING ERRCODE='P0002';END IF;
  result:=jsonb_build_object('prerequisiteId',p_id,'legacy',true,'title',legacy.title,'authorityLabel',legacy.external_authority_label,'status',legacy.status,'dueAt',legacy.due_at,'attribution','legacy_current_names_only','referencesWithheld',true);
  FOR h IN SELECT s.id,s.previous_status,s.new_status,s.occurred_at,u.display_name FROM eogp.event_prerequisite_status_history s
   LEFT JOIN eogp.organization_memberships m ON m.organization_id=s.organization_id AND m.id=s.actor_membership_id LEFT JOIN eogp.users u ON u.id=m.user_id
   WHERE s.organization_id=p_org AND s.prerequisite_id=p_id ORDER BY s.occurred_at DESC,s.id DESC OFFSET p_offset LIMIT 51 LOOP
   IF jsonb_array_length(history)=50 THEN more:=true;EXIT;END IF;
   history:=history||jsonb_build_array(jsonb_build_object('status',h.new_status,'previousStatus',h.previous_status,'recordedAt',h.occurred_at,'currentRecorderName',h.display_name));
  END LOOP;
 END IF;
 PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event);
 RETURN result||jsonb_build_object('history',history,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.read_external_prerequisites(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_include_retired boolean DEFAULT false,p_offset integer DEFAULT 0,p_legacy_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r record;item jsonb;items jsonb:='[]';legacy jsonb:='[]';counts jsonb:='{}';required_count integer:=0;active_count integer:=0;seen integer:=0;more boolean:=false;legacy_more boolean:=false;m jsonb;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR p_legacy_offset IS NULL OR p_legacy_offset NOT BETWEEN 0 AND 100000 OR p_include_retired IS NULL THEN RAISE EXCEPTION 'bounded coordination pages required' USING ERRCODE='22023';END IF;
 PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event);m:=eogp.read_external_prerequisite_module(p_org,p_actor,p_staff,p_event,0);
 FOR r IN SELECT * FROM(SELECT DISTINCT ON(prerequisite_id) * FROM eogp.external_prerequisite_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY prerequisite_id,version DESC) heads ORDER BY prerequisite_id LOOP
  item:=eogp.epc_projection(p_org,p_event,r.prerequisite_id);
  IF NOT r.retired THEN
   active_count:=active_count+1;IF(item->>'required')::boolean THEN required_count:=required_count+1;END IF;
   counts:=jsonb_set(counts,ARRAY[item->>'status'],to_jsonb(coalesce((counts->>(item->>'status'))::integer,0)+1));
  END IF;
  IF r.retired AND NOT p_include_retired THEN CONTINUE;END IF;
  seen:=seen+1;IF seen<=p_offset THEN CONTINUE;END IF;
  IF jsonb_array_length(items)=50 THEN more:=true;CONTINUE;END IF;
  items:=items||jsonb_build_array(item-ARRAY['facts','reason']);
 END LOOP;
 FOR r IN SELECT p.* FROM eogp.event_prerequisites p WHERE p.organization_id=p_org AND p.event_id=p_event
  AND NOT EXISTS(SELECT 1 FROM eogp.external_prerequisite_revisions x WHERE x.organization_id=p_org AND x.prerequisite_id=p.id) ORDER BY p.created_at,p.id OFFSET p_legacy_offset LIMIT 51 LOOP
  IF jsonb_array_length(legacy)=50 THEN legacy_more:=true;EXIT;END IF;
  legacy:=legacy||jsonb_build_array(jsonb_build_object('prerequisiteId',r.id,'legacy',true,'title',r.title,'authorityLabel',r.external_authority_label,'status',r.status,'dueAt',r.due_at));
 END LOOP;
 PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,p_event);
 RETURN jsonb_build_object('module',m,'records',items,'legacyRecords',legacy,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'legacyNextOffset',CASE WHEN legacy_more AND p_legacy_offset<=99950 THEN p_legacy_offset+50 END,
  'summary',jsonb_build_object('activeCount',active_count,'requiredCount',required_count,'recordedStatusCounts',counts),'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.list_external_prerequisite_events(p_org uuid,p_actor uuid,p_staff uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r record;items jsonb:='[]';seen integer:=0;more boolean:=false;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded event page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 FOR r IN SELECT id,title,status FROM eogp.events WHERE organization_id=p_org ORDER BY created_at,id LOOP
  IF NOT eogp.readiness_manager(p_org,p_actor,r.id) THEN CONTINUE;END IF;
  seen:=seen+1;IF seen<=p_offset THEN CONTINUE;END IF;
  IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  items:=items||jsonb_build_array(jsonb_build_object('eventId',r.id,'title',r.title,'status',r.status));
 END LOOP;
 FOR r IN SELECT(value->>'eventId')::uuid id FROM jsonb_array_elements(items) LOOP PERFORM eogp.epc_assert_actor(p_org,p_actor,p_staff,r.id);END LOOP;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 RETURN jsonb_build_object('events',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END);
END;
$$;
DO $$ DECLARE routine record;BEGIN
 FOR routine IN SELECT oid::regprocedure::text signature FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND (proname LIKE 'epc\_%' ESCAPE '\' OR proname=ANY(ARRAY['execute_external_prerequisite_module','recover_external_prerequisite_module','execute_external_prerequisite','recover_external_prerequisite','read_external_prerequisite_module','read_external_prerequisite','read_external_prerequisites','list_external_prerequisite_events'])) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine.signature);
 END LOOP;
END;$$;
GRANT EXECUTE ON FUNCTION eogp.execute_external_prerequisite_module(uuid,uuid,uuid,uuid,uuid,jsonb),eogp.recover_external_prerequisite_module(uuid,uuid,uuid,uuid,uuid,jsonb,boolean),eogp.execute_external_prerequisite(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.recover_external_prerequisite(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),eogp.read_external_prerequisite_module(uuid,uuid,uuid,uuid,integer),eogp.read_external_prerequisite(uuid,uuid,uuid,uuid,uuid,integer),eogp.read_external_prerequisites(uuid,uuid,uuid,uuid,boolean,integer,integer),eogp.list_external_prerequisite_events(uuid,uuid,uuid,integer) TO eventor_runtime;
