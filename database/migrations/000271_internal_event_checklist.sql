-- ADR0088. Unpublished candidate; SQL1–270 is frozen.
-- Current work stays in canonical event_responsibility_assignments.
CREATE TABLE eogp.event_checklist_commands (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,actor_membership_id uuid NOT NULL,
 staff_session_id uuid NOT NULL,command_id uuid NOT NULL,task_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('create','update','cancel','acknowledge','start','block','resume','complete')),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),receipt jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),finished_at timestamptz,
 PRIMARY KEY(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CONSTRAINT checklist_command_task_fk FOREIGN KEY(organization_id,event_id,task_id) REFERENCES eogp.event_responsibility_assignments(organization_id,event_id,id) DEFERRABLE INITIALLY DEFERRED,
 CHECK((receipt IS NULL)=(finished_at IS NULL)),CHECK(finished_at IS NULL OR finished_at>=created_at)
);
CREATE TABLE eogp.event_checklist_metadata (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,task_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
 assignment_epoch uuid NOT NULL,assignee_name_snapshot text,
 acknowledged_by_membership_id uuid,acknowledged_at timestamptz,started_at timestamptz,completed_at timestamptz,
 last_actor_membership_id uuid NOT NULL,last_command_id uuid NOT NULL,
 PRIMARY KEY(organization_id,task_id),UNIQUE(organization_id,event_id,task_id),
 FOREIGN KEY(organization_id,event_id,task_id) REFERENCES eogp.event_responsibility_assignments(organization_id,event_id,id),
 FOREIGN KEY(organization_id,acknowledged_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,last_actor_membership_id,last_command_id) REFERENCES eogp.event_checklist_commands(organization_id,actor_membership_id,command_id),
 CHECK((acknowledged_at IS NULL)=(acknowledged_by_membership_id IS NULL)),
 CHECK(started_at IS NULL OR acknowledged_at IS NOT NULL),CHECK(completed_at IS NULL OR acknowledged_at IS NOT NULL)
);
CREATE TABLE eogp.event_checklist_history (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,task_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 action text NOT NULL,reason text NOT NULL,snapshot jsonb NOT NULL,actor_name_snapshot text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,task_id,revision),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,task_id) REFERENCES eogp.event_checklist_metadata(organization_id,event_id,task_id),
 FOREIGN KEY(organization_id,actor_membership_id,command_id) REFERENCES eogp.event_checklist_commands(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id)
);
DO $$ DECLARE selected text;BEGIN
 FOREACH selected IN ARRAY ARRAY['event_checklist_commands','event_checklist_metadata','event_checklist_history'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',selected);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',selected);
  EXECUTE format('CREATE POLICY tenant_isolation ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',selected);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',selected);
 END LOOP;
END $$;

CREATE FUNCTION eogp.assert_checklist_staff(p_org uuid,p_actor uuid,p_staff uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'actual checklist actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:checklist:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_staff AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u FOR NO KEY UPDATE OF o;
 IF NOT FOUND THEN RAISE EXCEPTION 'current checklist session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_staff AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM eogp.user_sessions s WHERE s.id=p_staff
  AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'checklist session expired during a wait' USING ERRCODE='42501';END IF;
END;
$$;
CREATE FUNCTION eogp.checklist_manager(p_org uuid,p_actor uuid,p_event uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'actual checklist actor required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL
   AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code='task.assign'
   AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event)) FOR SHARE OF g,rp;
 IF NOT FOUND THEN RETURN false;END IF;
 -- A locked grant can expire while this SELECT waits without any row update.
 RETURN EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL
   AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code='task.assign'
   AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event)));
END;
$$;
-- This is a qualification query, never impersonation of another actor.
-- Role retirement intentionally retains existing grant semantics (ADR0074).
CREATE FUNCTION eogp.checklist_member_qualified(p_org uuid,p_member uuid,p_event uuid,p_task uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'checklist tenant required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
  JOIN eogp.user_role_grants g ON g.organization_id=m.organization_id AND g.membership_id=m.id
  JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE m.organization_id=p_org AND m.id=p_member AND m.status='active' AND u.status='active'
   AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code='task.perform'
   AND(g.scope_kind='organization' OR(p_task IS NOT NULL AND g.scope_kind='task' AND g.scope_task_event_id=p_event AND g.scope_task_id=p_task))
  FOR SHARE OF m,u,g,rp;
 IF NOT FOUND THEN RETURN false;END IF;
 RETURN EXISTS(SELECT 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
  JOIN eogp.user_role_grants g ON g.organization_id=m.organization_id AND g.membership_id=m.id
  JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE m.organization_id=p_org AND m.id=p_member AND m.status='active' AND u.status='active'
   AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code='task.perform'
   AND(g.scope_kind='organization' OR(p_task IS NOT NULL AND g.scope_kind='task' AND g.scope_task_event_id=p_event AND g.scope_task_id=p_task)));
END;
$$;
CREATE FUNCTION eogp.assert_checklist_task(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_manage boolean,p_write boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE manager boolean;event_status text;
BEGIN
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 manager:=eogp.checklist_manager(p_org,p_actor,p_event);
 IF p_manage OR p_task IS NULL THEN
  IF NOT manager THEN RAISE EXCEPTION 'current task assignment authority required' USING ERRCODE='42501';END IF;
 ELSIF NOT manager AND NOT eogp.checklist_member_qualified(p_org,p_actor,p_event,p_task) THEN
  RAISE EXCEPTION 'current assigned task authority required' USING ERRCODE='42501';END IF;
 SELECT status INTO event_status FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'checklist unavailable' USING ERRCODE='P0002';END IF;
 IF p_write AND event_status IN('cancelled','archived') THEN RAISE EXCEPTION 'event checklist is read only' USING ERRCODE='55000';END IF;
 IF p_task IS NOT NULL THEN
  PERFORM 1 FROM eogp.event_responsibility_assignments a JOIN eogp.event_checklist_metadata m
   ON m.organization_id=a.organization_id AND m.task_id=a.id AND m.event_id=a.event_id
   WHERE a.organization_id=p_org AND a.event_id=p_event AND a.id=p_task
    AND(manager OR(a.performing_party_kind='organization' AND a.performing_organization_id=p_org AND a.performing_membership_id=p_actor));
  IF NOT FOUND THEN RAISE EXCEPTION 'checklist task unavailable' USING ERRCODE='P0002';END IF;
 END IF;
END;
$$;
CREATE FUNCTION eogp.checklist_task_snapshot(p_org uuid,p_task uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT jsonb_build_object('taskId',a.id,'eventId',a.event_id,'taskCode',a.task_code,'label',a.task_label,
  'dueAt',a.due_at,'status',a.status,'assigneeMembershipId',a.performing_membership_id,'assigneeName',m.assignee_name_snapshot,
  'revision',m.revision,'assignmentEpoch',m.assignment_epoch,'acknowledgedByMembershipId',m.acknowledged_by_membership_id,
  'acknowledgedAt',m.acknowledged_at,'startedAt',m.started_at,'completedAt',m.completed_at,'evidenceNote',a.evidence_reference->>'note')
 FROM eogp.event_responsibility_assignments a JOIN eogp.event_checklist_metadata m ON m.organization_id=a.organization_id AND m.task_id=a.id
 WHERE a.organization_id=p_org AND a.id=p_task AND p_org=eogp.current_organization_id();
$$;
CREATE FUNCTION eogp.assert_checklist_graph(p_org uuid,p_task uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE a eogp.event_responsibility_assignments;m eogp.event_checklist_metadata;h eogp.event_checklist_history;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'checklist tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM eogp.event_responsibility_assignments WHERE organization_id=p_org AND id=p_task;
 SELECT * INTO m FROM eogp.event_checklist_metadata WHERE organization_id=p_org AND task_id=p_task;
 SELECT * INTO h FROM eogp.event_checklist_history WHERE organization_id=p_org AND task_id=p_task ORDER BY revision DESC LIMIT 1;
 IF a.id IS NULL OR m.task_id IS NULL OR h.task_id IS NULL OR m.event_id IS DISTINCT FROM a.event_id
  OR a.accountable_party_kind<>'event_owner' OR a.accountable_organization_id IS NOT NULL OR a.accountable_external_party IS NOT NULL
  OR a.performing_party_kind IS DISTINCT FROM (CASE WHEN a.performing_membership_id IS NULL THEN 'event_owner' ELSE 'organization' END)
  OR a.performing_organization_id IS DISTINCT FROM (CASE WHEN a.performing_membership_id IS NOT NULL THEN p_org END)
  OR a.performing_external_party IS NOT NULL OR a.grant_owner_organization_id IS NOT NULL OR a.collaboration_grant_id IS NOT NULL
  OR a.approver_organization_id IS NOT NULL OR a.approver_membership_id IS NOT NULL
  OR a.informed_parties<>'[]'::jsonb OR a.permitted_projection<>'{}'::jsonb
  OR m.revision IS DISTINCT FROM h.revision OR m.last_actor_membership_id IS DISTINCT FROM h.actor_membership_id
  OR m.last_command_id IS DISTINCT FROM h.command_id OR h.snapshot IS DISTINCT FROM eogp.checklist_task_snapshot(p_org,p_task)
  OR(a.performing_membership_id IS NULL AND(m.assignee_name_snapshot IS NOT NULL OR m.acknowledged_at IS NOT NULL))
  OR(m.acknowledged_at IS NOT NULL AND m.acknowledged_by_membership_id IS DISTINCT FROM a.performing_membership_id)
  OR(a.status='completed') IS DISTINCT FROM(m.completed_at IS NOT NULL)
  OR a.status NOT IN('not_started','in_progress','blocked','completed','cancelled') THEN
  RAISE EXCEPTION 'checklist canonical history mismatch' USING ERRCODE='P2712';END IF;
END;
$$;

CREATE FUNCTION eogp.guard_checklist_canonical()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM eogp.event_checklist_metadata WHERE organization_id=OLD.organization_id AND task_id=OLD.id) THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'checklist task history cannot be deleted' USING ERRCODE='55000';END IF;
  IF to_jsonb(NEW)-ARRAY['task_label','performing_party_kind','performing_organization_id','performing_membership_id','due_at','status','evidence_reference','updated_at']
   IS DISTINCT FROM to_jsonb(OLD)-ARRAY['task_label','performing_party_kind','performing_organization_id','performing_membership_id','due_at','status','evidence_reference','updated_at']
   OR NOT EXISTS(SELECT 1 FROM eogp.event_checklist_commands c WHERE c.organization_id=OLD.organization_id AND c.event_id=OLD.event_id AND c.task_id=OLD.id
    AND c.actor_membership_id=nullif(current_setting('app.actor_membership_id',true),'')::uuid AND c.finished_at IS NULL AND c.kind<>'create') THEN
   RAISE EXCEPTION 'explicit checklist command required' USING ERRCODE='42501';END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;
END;
$$;
CREATE TRIGGER checklist_canonical_guard BEFORE UPDATE OR DELETE ON eogp.event_responsibility_assignments
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_checklist_canonical();
CREATE FUNCTION eogp.guard_checklist_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 IF TG_TABLE_NAME='event_checklist_history' THEN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'checklist history is immutable' USING ERRCODE='55000';END IF;
  IF NOT EXISTS(SELECT 1 FROM eogp.event_checklist_commands c WHERE c.organization_id=NEW.organization_id AND c.event_id=NEW.event_id
   AND c.task_id=NEW.task_id AND c.actor_membership_id=NEW.actor_membership_id AND c.command_id=NEW.command_id
   AND c.staff_session_id=NEW.staff_session_id AND c.kind=NEW.action AND c.finished_at IS NULL
   AND c.actor_membership_id=nullif(current_setting('app.actor_membership_id',true),'')::uuid) THEN
   RAISE EXCEPTION 'original checklist history command required' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'checklist provenance cannot be deleted' USING ERRCODE='55000';END IF;
 IF TG_TABLE_NAME='event_checklist_commands' THEN
  IF OLD.finished_at IS NOT NULL OR NEW.finished_at IS NULL OR NEW.receipt IS NULL
   OR to_jsonb(NEW)-ARRAY['receipt','finished_at'] IS DISTINCT FROM to_jsonb(OLD)-ARRAY['receipt','finished_at'] THEN
   RAISE EXCEPTION 'checklist receipt is immutable' USING ERRCODE='55000';END IF;
 ELSE
  IF TG_OP='UPDATE' AND(NEW.organization_id,NEW.event_id,NEW.task_id,NEW.revision) IS DISTINCT FROM(OLD.organization_id,OLD.event_id,OLD.task_id,OLD.revision+1) THEN
   RAISE EXCEPTION 'next checklist revision required' USING ERRCODE='P2711';END IF;
  IF NOT EXISTS(SELECT 1 FROM eogp.event_checklist_commands c WHERE c.organization_id=NEW.organization_id AND c.event_id=NEW.event_id
   AND c.task_id=NEW.task_id AND c.actor_membership_id=NEW.last_actor_membership_id AND c.command_id=NEW.last_command_id AND c.finished_at IS NULL
   AND c.actor_membership_id=nullif(current_setting('app.actor_membership_id',true),'')::uuid
   AND((TG_OP='INSERT' AND c.kind='create') OR(TG_OP='UPDATE' AND c.kind<>'create'))) THEN
   RAISE EXCEPTION 'original checklist command required' USING ERRCODE='42501';END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER checklist_history_immutable BEFORE INSERT OR UPDATE OR DELETE ON eogp.event_checklist_history FOR EACH ROW EXECUTE FUNCTION eogp.guard_checklist_private();
CREATE TRIGGER checklist_receipt_immutable BEFORE UPDATE OR DELETE ON eogp.event_checklist_commands FOR EACH ROW EXECUTE FUNCTION eogp.guard_checklist_private();
CREATE TRIGGER checklist_metadata_guard BEFORE INSERT OR UPDATE OR DELETE ON eogp.event_checklist_metadata FOR EACH ROW EXECUTE FUNCTION eogp.guard_checklist_private();

CREATE FUNCTION eogp.recover_event_checklist(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_command uuid,p_kind text,p_request jsonb,p_current boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE c eogp.event_checklist_commands;h eogp.event_checklist_history;fresh_snapshot jsonb;expected_receipt jsonb;
BEGIN
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 SELECT * INTO c FROM eogp.event_checklist_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF c.command_id IS NULL OR c.finished_at IS NULL OR c.event_id IS DISTINCT FROM p_event OR c.kind IS DISTINCT FROM p_kind
  OR c.request IS DISTINCT FROM jsonb_build_object('taskId',p_task,'details',p_request) THEN
  RAISE EXCEPTION 'checklist command meaning differs or receipt is unavailable' USING ERRCODE='P2711';END IF;
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,c.task_id,p_kind IN('create','update','cancel'),p_current);
 IF p_kind NOT IN('create','update','cancel') THEN
  IF NOT eogp.checklist_member_qualified(p_org,p_actor,p_event,c.task_id) OR NOT EXISTS(SELECT 1 FROM eogp.event_responsibility_assignments
   WHERE organization_id=p_org AND id=c.task_id AND performing_membership_id=p_actor AND performing_organization_id=p_org) THEN
   RAISE EXCEPTION 'current assigned performer required' USING ERRCODE='42501';END IF;
 END IF;
 PERFORM eogp.assert_checklist_graph(p_org,c.task_id);
 SELECT * INTO h FROM eogp.event_checklist_history WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF h.task_id IS DISTINCT FROM c.task_id OR h.revision::text IS DISTINCT FROM c.receipt->>'revision' OR h.action IS DISTINCT FROM c.kind
  OR h.staff_session_id IS DISTINCT FROM c.staff_session_id OR h.snapshot->>'status' IS DISTINCT FROM c.receipt->>'status' THEN
  RAISE EXCEPTION 'checklist receipt provenance mismatch' USING ERRCODE='P2712';END IF;
 expected_receipt:=jsonb_build_object('commandId',c.command_id,'action',c.kind,'eventId',c.event_id,'taskId',c.task_id,
  'revision',h.revision,'status',h.snapshot->'status','recordedAt',h.recorded_at,'recordedByName',h.actor_name_snapshot,
  'assignmentChanged',c.kind='create' OR(c.kind='update' AND h.snapshot->>'assignmentEpoch' IS DISTINCT FROM(
   SELECT snapshot->>'assignmentEpoch' FROM eogp.event_checklist_history WHERE organization_id=p_org AND task_id=c.task_id AND revision=h.revision-1)));
 IF c.receipt IS DISTINCT FROM expected_receipt THEN RAISE EXCEPTION 'checklist receipt does not match its exact original facts' USING ERRCODE='P2712';END IF;
 IF p_current THEN
  -- Original receipt recovery is independent of later delivery retention.
  -- Fresh commands must prove both intents after every final effect.
  IF NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_membership_id=p_actor
   AND action='event.checklist.'||c.kind AND aggregate_type='event_responsibility_assignment' AND aggregate_id=c.task_id
   AND safe_metadata=jsonb_build_object('commandId',p_command,'eventId',p_event,'revision',h.revision))
  OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.checklist.changed.v1'
   AND aggregate_type='event' AND aggregate_id=p_event AND idempotency_key='checklist:'||p_actor::text||':'||p_command::text
   AND payload=jsonb_build_object('commandId',p_command,'taskId',c.task_id,'revision',h.revision,'action',c.kind)) THEN
   RAISE EXCEPTION 'checklist publication provenance unavailable' USING ERRCODE='P2712';END IF;
  fresh_snapshot:=eogp.checklist_task_snapshot(p_org,c.task_id);
  IF fresh_snapshot IS DISTINCT FROM h.snapshot THEN RAISE EXCEPTION 'checklist changed during final effects' USING ERRCODE='P2711';END IF;
  IF (c.receipt->>'assignmentChanged')::boolean AND fresh_snapshot->>'assigneeMembershipId' IS NOT NULL
   AND NOT eogp.checklist_member_qualified(p_org,(fresh_snapshot->>'assigneeMembershipId')::uuid,p_event,c.task_id) THEN
   RAISE EXCEPTION 'assignee qualification expired during final effects' USING ERRCODE='42501';END IF;
 END IF;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 RETURN c.receipt;
END;
$$;

CREATE FUNCTION eogp.execute_event_checklist(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_command uuid,p_kind text,p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE a eogp.event_responsibility_assignments;m eogp.event_checklist_metadata;c eogp.event_checklist_commands;
 selected_task uuid;selected_member uuid;selected_name text;selected_due timestamptz;selected_label text;actor_name text;
 next_status text;reason text;note text;keys text[];expected integer;assignment_changed boolean:=false;
 snap jsonb;result jsonb;at_time timestamptz:=clock_timestamp();
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN('create','update','cancel','acknowledge','start','block','resume','complete')
  OR p_command IS NULL OR p_request IS NULL OR jsonb_typeof(p_request)<>'object'
  OR(p_kind='create') IS DISTINCT FROM(p_task IS NULL) THEN
  RAISE EXCEPTION 'explicit checklist command required' USING ERRCODE='22023';END IF;
 keys:=CASE p_kind WHEN 'create' THEN ARRAY['label','dueAt','assigneeMembershipId','reason']
  WHEN 'update' THEN ARRAY['expectedRevision','label','dueAt','assigneeMembershipId','reason','acknowledgedReassignment']
  WHEN 'cancel' THEN ARRAY['expectedRevision','reason'] WHEN 'acknowledge' THEN ARRAY['expectedRevision','reason']
  ELSE ARRAY['expectedRevision','reason','evidenceNote'] END;
 IF NOT(p_request ?& keys) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_request) k WHERE NOT(k=ANY(keys)))
  OR jsonb_typeof(p_request->'reason') IS DISTINCT FROM 'string' OR length(btrim(p_request->>'reason')) NOT BETWEEN 2 AND 2000
  OR(p_request->>'reason') ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'documented checklist fields and reason required' USING ERRCODE='22023';END IF;
 reason:=btrim(p_request->>'reason');
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 SELECT * INTO c FROM eogp.event_checklist_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF FOUND THEN
  result:=eogp.recover_event_checklist(p_org,p_actor,p_staff,p_event,p_task,p_command,p_kind,p_request,false);
  RETURN jsonb_build_object('receipt',result,'createdNow',false);
 END IF;
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,p_kind IN('create','update','cancel'),true);
 selected_task:=coalesce(p_task,gen_random_uuid());
 IF p_kind<>'create' THEN
  IF jsonb_typeof(p_request->'expectedRevision') IS DISTINCT FROM 'number' OR (p_request->>'expectedRevision')!~'^[1-9][0-9]{0,8}$' THEN
   RAISE EXCEPTION 'expected checklist revision required' USING ERRCODE='22023';END IF;
  expected:=(p_request->>'expectedRevision')::integer;
  SELECT * INTO m FROM eogp.event_checklist_metadata WHERE organization_id=p_org AND task_id=p_task FOR UPDATE;
  SELECT * INTO a FROM eogp.event_responsibility_assignments WHERE organization_id=p_org AND id=p_task FOR UPDATE;
  PERFORM eogp.assert_checklist_graph(p_org,p_task);
  IF m.revision IS DISTINCT FROM expected THEN RAISE EXCEPTION 'checklist task changed' USING ERRCODE='P2711';END IF;
  IF a.status IN('completed','cancelled') THEN RAISE EXCEPTION 'completed or cancelled checklist history is read only' USING ERRCODE='55000';END IF;
 END IF;
 IF p_kind IN('create','update') THEN
  IF jsonb_typeof(p_request->'label') IS DISTINCT FROM 'string' OR length(btrim(p_request->>'label')) NOT BETWEEN 1 AND 250
   OR(p_request->>'label')~'[[:cntrl:]]' OR jsonb_typeof(p_request->'dueAt') NOT IN('string','null')
   OR jsonb_typeof(p_request->'assigneeMembershipId') NOT IN('string','null') THEN
   RAISE EXCEPTION 'bounded checklist label, due instant and assignee required' USING ERRCODE='22023';END IF;
  selected_label:=btrim(p_request->>'label');selected_due:=(p_request->>'dueAt')::timestamptz;
  IF p_request->>'dueAt' IS NOT NULL AND(p_request->>'dueAt')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
   RAISE EXCEPTION 'explicit checklist due instant required' USING ERRCODE='22023';END IF;
  IF selected_due IS NOT NULL AND NOT isfinite(selected_due) THEN RAISE EXCEPTION 'finite checklist due instant required' USING ERRCODE='22023';END IF;
  selected_member:=(p_request->>'assigneeMembershipId')::uuid;
  assignment_changed:=p_kind='create' OR selected_member IS DISTINCT FROM a.performing_membership_id;
  IF assignment_changed AND selected_member IS NOT NULL AND NOT eogp.checklist_member_qualified(p_org,selected_member,p_event,p_task) THEN
   RAISE EXCEPTION 'qualified internal assignee required' USING ERRCODE='42501';END IF;
  IF p_kind='update' AND(jsonb_typeof(p_request->'acknowledgedReassignment') IS DISTINCT FROM 'boolean'
   OR(assignment_changed AND p_request->>'acknowledgedReassignment'<>'true')) THEN
   RAISE EXCEPTION 'explicit reassignment reset acknowledgement required' USING ERRCODE='22023';END IF;
  IF selected_member IS NOT NULL THEN
   SELECT u.display_name INTO selected_name FROM eogp.organization_memberships member JOIN eogp.users u ON u.id=member.user_id
    WHERE member.organization_id=p_org AND member.id=selected_member;
  END IF;
 ELSE
  selected_member:=a.performing_membership_id;
 END IF;
 IF p_kind NOT IN('create','update','cancel') THEN
  IF a.performing_party_kind<>'organization' OR a.performing_organization_id IS DISTINCT FROM p_org OR selected_member IS DISTINCT FROM p_actor
   OR NOT eogp.checklist_member_qualified(p_org,p_actor,p_event,p_task) THEN
   RAISE EXCEPTION 'current assigned performer required' USING ERRCODE='42501';END IF;
  IF p_kind='acknowledge' THEN
   IF m.acknowledged_at IS NOT NULL OR a.status<>'not_started' THEN RAISE EXCEPTION 'current assignment already acknowledged or started' USING ERRCODE='55000';END IF;
  ELSE
   IF m.acknowledged_by_membership_id IS DISTINCT FROM p_actor OR m.acknowledged_at IS NULL THEN
    RAISE EXCEPTION 'acknowledge the current assignment first' USING ERRCODE='P2713';END IF;
   IF jsonb_typeof(p_request->'evidenceNote') NOT IN('string','null') OR length(p_request->>'evidenceNote')>4000
    OR(p_request->>'evidenceNote')~'[[:cntrl:]]' THEN RAISE EXCEPTION 'bounded plain text evidence required' USING ERRCODE='22023';END IF;
   note:=nullif(btrim(p_request->>'evidenceNote'),'');
   next_status:=CASE WHEN p_kind='start' AND a.status='not_started' THEN 'in_progress'
    WHEN p_kind='block' AND a.status IN('not_started','in_progress') THEN 'blocked'
    WHEN p_kind='resume' AND a.status='blocked' THEN 'in_progress'
    WHEN p_kind='complete' AND a.status IN('in_progress','blocked') THEN 'completed' END;
   IF next_status IS NULL THEN RAISE EXCEPTION 'invalid checklist progress transition' USING ERRCODE='55000';END IF;
  END IF;
 END IF;
 -- A preceding public read can have made deferred checks immediate. Re-arm
 -- only this command's own pending-row checks before inserting its journal.
 SET CONSTRAINTS eogp.checklist_command_task_fk,eogp.checklist_command_complete DEFERRED;
 INSERT INTO eogp.event_checklist_commands(organization_id,event_id,actor_membership_id,staff_session_id,command_id,task_id,kind,request)
 VALUES(p_org,p_event,p_actor,p_staff,p_command,selected_task,p_kind,jsonb_build_object('taskId',p_task,'details',p_request));
 at_time:=clock_timestamp();
 IF p_kind='create' THEN
  INSERT INTO eogp.event_responsibility_assignments(id,organization_id,event_id,task_code,task_label,accountable_party_kind,
   performing_party_kind,performing_organization_id,performing_membership_id,due_at,created_by_membership_id)
  VALUES(selected_task,p_org,p_event,'TASK-'||selected_task::text,selected_label,'event_owner',
   CASE WHEN selected_member IS NULL THEN 'event_owner' ELSE 'organization' END,
   CASE WHEN selected_member IS NOT NULL THEN p_org END,selected_member,selected_due,p_actor);
  INSERT INTO eogp.event_checklist_metadata(organization_id,event_id,task_id,revision,assignment_epoch,assignee_name_snapshot,last_actor_membership_id,last_command_id)
  VALUES(p_org,p_event,selected_task,1,gen_random_uuid(),selected_name,p_actor,p_command);
 ELSE
  IF p_kind='update' THEN
   UPDATE eogp.event_responsibility_assignments SET task_label=selected_label,due_at=selected_due,
    performing_party_kind=CASE WHEN selected_member IS NULL THEN 'event_owner' ELSE 'organization' END,
    performing_organization_id=CASE WHEN selected_member IS NOT NULL THEN p_org END,performing_membership_id=selected_member,
    status=CASE WHEN assignment_changed THEN 'not_started' ELSE status END,
    evidence_reference=CASE WHEN assignment_changed THEN '{}'::jsonb ELSE evidence_reference END,updated_at=at_time
    WHERE organization_id=p_org AND id=p_task;
  ELSIF p_kind='cancel' THEN
   UPDATE eogp.event_responsibility_assignments SET status='cancelled',updated_at=at_time WHERE organization_id=p_org AND id=p_task;
  ELSIF p_kind<>'acknowledge' THEN
   UPDATE eogp.event_responsibility_assignments SET status=next_status,evidence_reference=jsonb_build_object('schemaVersion',1,'note',note),updated_at=at_time
    WHERE organization_id=p_org AND id=p_task;
  END IF;
  UPDATE eogp.event_checklist_metadata SET revision=revision+1,last_actor_membership_id=p_actor,last_command_id=p_command,
   assignment_epoch=CASE WHEN assignment_changed THEN gen_random_uuid() ELSE assignment_epoch END,
   assignee_name_snapshot=CASE WHEN p_kind='update' THEN selected_name ELSE assignee_name_snapshot END,
   acknowledged_by_membership_id=CASE WHEN assignment_changed THEN NULL WHEN p_kind='acknowledge' THEN p_actor ELSE acknowledged_by_membership_id END,
   acknowledged_at=CASE WHEN assignment_changed THEN NULL WHEN p_kind='acknowledge' THEN at_time ELSE acknowledged_at END,
   started_at=CASE WHEN assignment_changed THEN NULL WHEN p_kind IN('start','resume') THEN coalesce(started_at,at_time) ELSE started_at END,
   completed_at=CASE WHEN p_kind='complete' THEN at_time ELSE completed_at END
   WHERE organization_id=p_org AND task_id=p_task;
 END IF;
 snap:=eogp.checklist_task_snapshot(p_org,selected_task);
 SELECT u.display_name INTO actor_name FROM eogp.organization_memberships member JOIN eogp.users u ON u.id=member.user_id
  WHERE member.organization_id=p_org AND member.id=p_actor;
 INSERT INTO eogp.event_checklist_history(organization_id,event_id,task_id,revision,actor_membership_id,staff_session_id,command_id,action,reason,snapshot,actor_name_snapshot,recorded_at)
 VALUES(p_org,p_event,selected_task,(snap->>'revision')::integer,p_actor,p_staff,p_command,p_kind,reason,snap,actor_name,at_time);
 result:=jsonb_build_object('commandId',p_command,'action',p_kind,'eventId',p_event,'taskId',selected_task,'revision',snap->'revision',
  'status',snap->'status','recordedAt',at_time,'recordedByName',actor_name,'assignmentChanged',assignment_changed);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.checklist.'||p_kind,'event_responsibility_assignment',selected_task,
  jsonb_build_object('commandId',p_command,'eventId',p_event,'revision',snap->'revision'));
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.checklist.changed.v1','event',p_event,jsonb_build_object('commandId',p_command,'taskId',selected_task,'revision',snap->'revision','action',p_kind),
  'checklist:'||p_actor::text||':'||p_command::text);
 UPDATE eogp.event_checklist_commands SET receipt=result,finished_at=clock_timestamp()
  WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_event_checklist(p_org,p_actor,p_staff,p_event,p_task,p_command,p_kind,p_request,true);
 RETURN jsonb_build_object('receipt',result,'createdNow',true);
END;
$$;

CREATE FUNCTION eogp.check_checklist_command_complete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE c eogp.event_checklist_commands;
BEGIN
 SELECT * INTO c FROM eogp.event_checklist_commands WHERE organization_id=NEW.organization_id AND actor_membership_id=NEW.actor_membership_id AND command_id=NEW.command_id;
 IF c.receipt IS NULL OR c.finished_at IS NULL THEN RAISE EXCEPTION 'complete checklist command required' USING ERRCODE='P2712';END IF;
 PERFORM eogp.recover_event_checklist(c.organization_id,c.actor_membership_id,c.staff_session_id,c.event_id,(c.request->>'taskId')::uuid,c.command_id,c.kind,c.request->'details',true);
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER checklist_command_complete AFTER INSERT OR UPDATE ON eogp.event_checklist_commands
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_checklist_command_complete();

CREATE FUNCTION eogp.list_event_checklist_events(p_org uuid,p_actor uuid,p_staff uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE rows jsonb;result jsonb;
BEGIN
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'bounded checklist offset required' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('eventId',id,'title',title,'status',status) ORDER BY created_at DESC,id),'[]') INTO rows FROM(
  SELECT e.id,e.title,e.status,e.created_at FROM eogp.events e WHERE e.organization_id=p_org AND(
   eogp.checklist_manager(p_org,p_actor,e.id) OR EXISTS(SELECT 1 FROM eogp.event_responsibility_assignments a JOIN eogp.event_checklist_metadata m
    ON m.organization_id=a.organization_id AND m.task_id=a.id WHERE a.organization_id=p_org AND a.event_id=e.id
     AND a.performing_organization_id=p_org AND a.performing_membership_id=p_actor AND eogp.checklist_member_qualified(p_org,p_actor,e.id,a.id)))
   ORDER BY e.created_at DESC,e.id LIMIT 51 OFFSET p_offset) selected;
 result:=jsonb_build_object('events',CASE WHEN jsonb_array_length(rows)>50 THEN rows-50 ELSE rows END,
  'nextOffset',CASE WHEN jsonb_array_length(rows)>50 THEN p_offset+50 END);
 SET CONSTRAINTS ALL IMMEDIATE;PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 -- Expiry can happen during query/commit effects; reauthorize every projected event.
 PERFORM 1 FROM jsonb_array_elements(result->'events') item WHERE NOT(
  eogp.checklist_manager(p_org,p_actor,(item->>'eventId')::uuid) OR EXISTS(SELECT 1 FROM eogp.event_responsibility_assignments a JOIN eogp.event_checklist_metadata m
   ON m.organization_id=a.organization_id AND m.task_id=a.id WHERE a.organization_id=p_org AND a.event_id=(item->>'eventId')::uuid
    AND a.performing_membership_id=p_actor AND a.performing_organization_id=p_org AND eogp.checklist_member_qualified(p_org,p_actor,a.event_id,a.id)));
 IF FOUND THEN RAISE EXCEPTION 'checklist index authority expired' USING ERRCODE='42501';END IF;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.read_event_checklist(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE manager boolean;rows jsonb;result jsonb;event_row eogp.events;item jsonb;
BEGIN
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);manager:=eogp.checklist_manager(p_org,p_actor,p_event);
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'bounded checklist offset required' USING ERRCODE='22023';END IF;
 -- A performer first proves that this exact event contains assigned, authorized work.
 IF NOT manager AND NOT EXISTS(SELECT 1 FROM eogp.event_responsibility_assignments a JOIN eogp.event_checklist_metadata m
  ON m.organization_id=a.organization_id AND m.task_id=a.id WHERE a.organization_id=p_org AND a.event_id=p_event
   AND a.performing_organization_id=p_org AND a.performing_membership_id=p_actor AND eogp.checklist_member_qualified(p_org,p_actor,p_event,a.id)) THEN
  RAISE EXCEPTION 'checklist unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO event_row FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'checklist unavailable' USING ERRCODE='P0002';END IF;
 SELECT coalesce(jsonb_agg(snapshot ORDER BY created_at,task_id),'[]') INTO rows FROM(
  SELECT eogp.checklist_task_snapshot(p_org,a.id) snapshot,a.created_at,a.id task_id FROM eogp.event_responsibility_assignments a
   JOIN eogp.event_checklist_metadata m ON m.organization_id=a.organization_id AND m.task_id=a.id
   WHERE a.organization_id=p_org AND a.event_id=p_event AND(manager OR(a.performing_organization_id=p_org AND a.performing_membership_id=p_actor
    AND eogp.checklist_member_qualified(p_org,p_actor,p_event,a.id))) ORDER BY a.created_at,a.id LIMIT 51 OFFSET p_offset) selected;
 result:=jsonb_build_object('eventId',p_event,'title',event_row.title,'timezoneName',event_row.timezone_name,'eventStatus',event_row.status,
  'canAssign',manager,'readOnly',event_row.status IN('cancelled','archived'),'asOf',clock_timestamp(),
  'tasks',CASE WHEN jsonb_array_length(rows)>50 THEN rows-50 ELSE rows END,'nextOffset',CASE WHEN jsonb_array_length(rows)>50 THEN p_offset+50 END,
  'hasOtherResponsibilities',CASE WHEN manager THEN EXISTS(SELECT 1 FROM eogp.event_responsibility_assignments a WHERE a.organization_id=p_org AND a.event_id=p_event
   AND NOT EXISTS(SELECT 1 FROM eogp.event_checklist_metadata m WHERE m.organization_id=p_org AND m.task_id=a.id)) ELSE false END);
 SET CONSTRAINTS ALL IMMEDIATE;PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 IF manager AND NOT eogp.checklist_manager(p_org,p_actor,p_event) THEN RAISE EXCEPTION 'checklist coordination authority expired' USING ERRCODE='42501';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(result->'tasks') LOOP
  PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,(item->>'taskId')::uuid,false,false);
 END LOOP;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.read_event_checklist_task(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE rows jsonb;result jsonb;manager boolean;epoch text;
BEGIN
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,false,false);PERFORM eogp.assert_checklist_graph(p_org,p_task);
 manager:=eogp.checklist_manager(p_org,p_actor,p_event);
 SELECT assignment_epoch::text INTO epoch FROM eogp.event_checklist_metadata WHERE organization_id=p_org AND task_id=p_task;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'bounded checklist offset required' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('revision',revision,'action',action,'reason',reason,'snapshot',snapshot,
  'recordedAt',recorded_at,'recordedByName',actor_name_snapshot) ORDER BY revision DESC),'[]') INTO rows FROM(
   SELECT * FROM eogp.event_checklist_history WHERE organization_id=p_org AND task_id=p_task
    AND(manager OR snapshot->>'assignmentEpoch'=epoch) ORDER BY revision DESC LIMIT 51 OFFSET p_offset) selected;
 result:=jsonb_build_object('task',eogp.checklist_task_snapshot(p_org,p_task),'history',CASE WHEN jsonb_array_length(rows)>50 THEN rows-50 ELSE rows END,
  'nextOffset',CASE WHEN jsonb_array_length(rows)>50 THEN p_offset+50 END,'canAssign',eogp.checklist_manager(p_org,p_actor,p_event),
  'canPerform',eogp.checklist_member_qualified(p_org,p_actor,p_event,p_task) AND EXISTS(SELECT 1 FROM eogp.event_responsibility_assignments
   WHERE organization_id=p_org AND id=p_task AND performing_organization_id=p_org AND performing_membership_id=p_actor));
 SET CONSTRAINTS ALL IMMEDIATE;PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,false,false);
 IF manager AND NOT eogp.checklist_manager(p_org,p_actor,p_event) THEN RAISE EXCEPTION 'checklist history authority expired' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_checklist_graph(p_org,p_task);
 IF result->'task' IS DISTINCT FROM eogp.checklist_task_snapshot(p_org,p_task) THEN
  RAISE EXCEPTION 'checklist changed during final read effects' USING ERRCODE='P2711';END IF;
 result:=jsonb_set(result,'{canAssign}',to_jsonb(eogp.checklist_manager(p_org,p_actor,p_event)));
 result:=jsonb_set(result,'{canPerform}',to_jsonb(eogp.checklist_member_qualified(p_org,p_actor,p_event,p_task) AND EXISTS(
  SELECT 1 FROM eogp.event_responsibility_assignments WHERE organization_id=p_org AND id=p_task AND performing_organization_id=p_org AND performing_membership_id=p_actor)));
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.list_event_checklist_members(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_task uuid,p_query text DEFAULT '',p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE rows jsonb;result jsonb;item jsonb;
BEGIN
 PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,true,false);
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR p_query IS NULL OR length(p_query)>100 OR p_query~'[[:cntrl:]]' THEN
  RAISE EXCEPTION 'bounded checklist member query required' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('membershipId',id,'displayName',display_name) ORDER BY lower(display_name),id),'[]') INTO rows FROM(
  SELECT m.id,u.display_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
  WHERE m.organization_id=p_org AND position(lower(p_query) in lower(u.display_name))>0 AND eogp.checklist_member_qualified(p_org,m.id,p_event,p_task)
   ORDER BY lower(u.display_name),m.id LIMIT 51 OFFSET p_offset) selected;
 result:=jsonb_build_object('members',CASE WHEN jsonb_array_length(rows)>50 THEN rows-50 ELSE rows END,'nextOffset',CASE WHEN jsonb_array_length(rows)>50 THEN p_offset+50 END);
 SET CONSTRAINTS ALL IMMEDIATE;PERFORM eogp.assert_checklist_task(p_org,p_actor,p_staff,p_event,p_task,true,false);
 FOR item IN SELECT value FROM jsonb_array_elements(result->'members') LOOP
  IF NOT eogp.checklist_member_qualified(p_org,(item->>'membershipId')::uuid,p_event,p_task) THEN RAISE EXCEPTION 'member qualification expired' USING ERRCODE='42501';END IF;
 END LOOP;
 RETURN result;
END;
$$;

-- Exact new routine inventory only: no old routine body, owner or ACL changes.
DO $$ DECLARE routine record;BEGIN
 FOR routine IN SELECT oid::regprocedure signature FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND proname=ANY(ARRAY[
  'assert_checklist_staff','checklist_manager','checklist_member_qualified','assert_checklist_task','checklist_task_snapshot','assert_checklist_graph',
  'guard_checklist_canonical','guard_checklist_private','recover_event_checklist','execute_event_checklist','check_checklist_command_complete',
  'list_event_checklist_events','read_event_checklist','read_event_checklist_task','list_event_checklist_members']) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine.signature);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION eogp.list_event_checklist_events(uuid,uuid,uuid,integer),
 eogp.read_event_checklist(uuid,uuid,uuid,uuid,integer),eogp.read_event_checklist_task(uuid,uuid,uuid,uuid,uuid,integer),
 eogp.list_event_checklist_members(uuid,uuid,uuid,uuid,uuid,text,integer),
 eogp.execute_event_checklist(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb),
 eogp.recover_event_checklist(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean) TO eventor_runtime;
