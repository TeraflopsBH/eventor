-- ADR0102. UNPUBLISHED candidate285; complete workflow acceptance pending.
CREATE TABLE eogp.checklist_template_revisions (
 organization_id uuid NOT NULL,template_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 previous_version integer,action text NOT NULL CHECK(action IN('save','publish','retire')),
 stage text NOT NULL CHECK(stage IN('draft','published','retired')),document jsonb NOT NULL,
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,actor_name_snapshot text NOT NULL,
 command_id uuid NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,reason text NOT NULL,
 recorded_at timestamptz NOT NULL CHECK(isfinite(recorded_at)),
 PRIMARY KEY(organization_id,template_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id) REFERENCES eogp.organizations(id),
 FOREIGN KEY(organization_id,template_id,previous_version) REFERENCES eogp.checklist_template_revisions(organization_id,template_id,version),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),
 CHECK(jsonb_typeof(document)='object' AND jsonb_typeof(request)='object' AND jsonb_typeof(receipt)='object'),
 CHECK(stage=CASE action WHEN 'save' THEN 'draft' WHEN 'publish' THEN 'published' ELSE 'retired' END)
);
CREATE TABLE eogp.checklist_template_applications (
 organization_id uuid NOT NULL,id uuid NOT NULL,event_id uuid NOT NULL,template_id uuid NOT NULL,publication_version integer NOT NULL,
 template_head_version integer NOT NULL,event_source jsonb NOT NULL,children jsonb NOT NULL,
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,actor_name_snapshot text NOT NULL,
 command_id uuid NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,reason text NOT NULL,
 recorded_at timestamptz NOT NULL CHECK(isfinite(recorded_at)),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,event_id,template_id,publication_version),
 UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 FOREIGN KEY(organization_id,template_id,publication_version) REFERENCES eogp.checklist_template_revisions(organization_id,template_id,version),
 FOREIGN KEY(organization_id,template_id,template_head_version) REFERENCES eogp.checklist_template_revisions(organization_id,template_id,version),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(jsonb_typeof(event_source)='object' AND jsonb_typeof(children)='array'),
 CHECK(jsonb_array_length(children) BETWEEN 1 AND 50),
 CHECK(template_head_version>=publication_version),
 CHECK(jsonb_typeof(request)='object' AND jsonb_typeof(receipt)='object')
);
DO $$ DECLARE selected text;BEGIN
 FOREACH selected IN ARRAY ARRAY['checklist_template_revisions','checklist_template_applications'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',selected);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',selected);
  EXECUTE format('CREATE POLICY tenant_isolation ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',selected);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',selected);
  EXECUTE format('CREATE TRIGGER checklist_template_history_immutable BEFORE UPDATE OR DELETE ON eogp.%I FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history()',selected);
 END LOOP;
END $$;
CREATE UNIQUE INDEX checklist_template_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.checklist_template.save.v1','event.checklist_template.publish.v1','event.checklist_template.retire.v1','event.checklist_template.apply.v1');
CREATE TRIGGER guard_checklist_template_audit_writer BEFORE INSERT ON eogp.audit_events FOR EACH ROW
 WHEN(NEW.action IN('event.checklist_template.save.v1','event.checklist_template.publish.v1','event.checklist_template.retire.v1','event.checklist_template.apply.v1')) EXECUTE FUNCTION eogp.guard_timetable_audit_writer();


CREATE FUNCTION eogp.checklist_template_hash(p_value jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$ SELECT encode(sha256(convert_to(p_value::text,'UTF8')),'hex'); $$;

CREATE FUNCTION eogp.checklist_template_text(p_value jsonb,p_min integer,p_max integer) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE result text;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'ordinary template text required' USING ERRCODE='22023';END IF;
 result:=btrim(p_value#>>'{}');
 IF length(result) NOT BETWEEN p_min AND p_max OR result~'[[:cntrl:]]' THEN RAISE EXCEPTION 'invalid ordinary template text' USING ERRCODE='22023';END IF;
 RETURN result;
END $$;

CREATE FUNCTION eogp.checklist_template_document(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE item jsonb;items jsonb:='[]';identity uuid;seen uuid[]:='{}';offset_seconds integer;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR p_value-ARRAY['title','items']<>'{}' OR NOT(p_value?&ARRAY['title','items'])
  OR jsonb_typeof(p_value->'items') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'explicit template document required' USING ERRCODE='22023';END IF;
 IF jsonb_array_length(p_value->'items') NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'one to fifty template declarations required' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_value->'items') LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR item-ARRAY['itemId','label','dueOffsetSeconds']<>'{}'
   OR NOT(item?&ARRAY['itemId','label','dueOffsetSeconds']) OR jsonb_typeof(item->'itemId') IS DISTINCT FROM 'string'
   OR(item->>'itemId')!~'^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$' THEN RAISE EXCEPTION 'explicit stable template item required' USING ERRCODE='22023';END IF;
  identity:=(item->>'itemId')::uuid;
  IF identity=ANY(seen) THEN RAISE EXCEPTION 'duplicate template declaration identity' USING ERRCODE='22023';END IF;seen:=array_append(seen,identity);
  offset_seconds:=NULL;
  IF item->'dueOffsetSeconds'<>'null'::jsonb THEN
   IF jsonb_typeof(item->'dueOffsetSeconds') IS DISTINCT FROM 'number' OR(item->>'dueOffsetSeconds')!~'^-?(0|[1-9][0-9]{0,7})$'
    THEN RAISE EXCEPTION 'explicit elapsed whole seconds required' USING ERRCODE='22023';END IF;
   offset_seconds:=(item->>'dueOffsetSeconds')::integer;
   IF offset_seconds NOT BETWEEN -31536000 AND 31536000 THEN RAISE EXCEPTION 'elapsed due offset exceeds supported bound' USING ERRCODE='22023';END IF;
  END IF;
  items:=items||jsonb_build_array(jsonb_build_object('itemId',identity,'label',eogp.checklist_template_text(item->'label',2,200),'dueOffsetSeconds',offset_seconds));
 END LOOP;
 RETURN jsonb_build_object('title',eogp.checklist_template_text(p_value->'title',2,160),'items',items);
END $$;

CREATE FUNCTION eogp.checklist_template_actor(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid DEFAULT NULL,p_write boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE required text[];code text;now_at timestamptz;
BEGIN
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 required:=CASE WHEN p_event IS NULL THEN ARRAY['organization.manage'] ELSE ARRAY['event.manage','task.assign'] END;
 IF p_event IS NOT NULL THEN PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,p_write);END IF;
 IF p_event IS NULL THEN PERFORM eogp.assert_staff_event_replay_permission(p_org,NULL,p_actor,'organization.manage');END IF;
 -- All required grants are locked before one common fresh-clock evaluation.
 PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND rp.permission_code=ANY(required)
   AND g.revoked_at IS NULL AND(g.scope_kind='organization' OR(p_event IS NOT NULL AND g.scope_kind='event' AND g.scope_event_id=p_event))
  ORDER BY g.id,rp.permission_code FOR SHARE OF g,rp;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 now_at:=clock_timestamp();
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_staff AND organization_id=p_org AND membership_id=p_actor AND revoked_at IS NULL AND expires_at>now_at) THEN RAISE EXCEPTION 'current template session expired during a wait' USING ERRCODE='42501';END IF;
 FOREACH code IN ARRAY required LOOP
  IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>now_at)
    AND rp.permission_code=code AND(g.scope_kind='organization' OR(p_event IS NOT NULL AND g.scope_kind='event' AND g.scope_event_id=p_event)))
   THEN RAISE EXCEPTION 'current template authority expired during a wait' USING ERRCODE='42501';END IF;
 END LOOP;
END $$;

CREATE FUNCTION eogp.checklist_template_source(p_org uuid,p_event uuid,p_excluded uuid[] DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE ev eogp.events;s eogp.event_schedule_revisions;inventory jsonb;total integer;effective_schedule uuid;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() OR p_excluded IS NULL THEN RAISE EXCEPTION 'actual template source scope required' USING ERRCODE='42501';END IF;
 SELECT * INTO ev FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'template target unavailable' USING ERRCODE='P0002';END IF;
 IF ev.status='postponed' THEN
  SELECT replacement_schedule_revision_id INTO effective_schedule FROM eogp.event_decisions WHERE organization_id=p_org AND event_id=p_event AND decision_kind IN('postponed','rescheduled') ORDER BY effective_at DESC,id DESC LIMIT 1;
  IF effective_schedule IS NULL THEN RAISE EXCEPTION 'postponed target has no resolved replacement date' USING ERRCODE='P2854';END IF;
 END IF;
 SELECT * INTO s FROM eogp.event_schedule_revisions WHERE organization_id=p_org AND event_id=p_event AND revision_number=ev.current_revision;
 IF NOT FOUND OR NOT isfinite(s.starts_at) OR NOT isfinite(s.ends_at) THEN RAISE EXCEPTION 'canonical finite target schedule required' USING ERRCODE='P2851';END IF;
 IF ev.status='postponed' AND effective_schedule IS DISTINCT FROM s.id THEN RAISE EXCEPTION 'postponed target schedule is inconsistent' USING ERRCODE='P2851';END IF;
 SELECT count(*) INTO total FROM eogp.event_checklist_metadata WHERE organization_id=p_org AND event_id=p_event AND NOT(task_id=ANY(p_excluded));
 IF total>5000 THEN RAISE EXCEPTION 'complete target task inventory exceeds supported bound' USING ERRCODE='P2853';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('taskId',task_id,'revision',revision) ORDER BY task_id),'[]') INTO inventory
  FROM eogp.event_checklist_metadata WHERE organization_id=p_org AND event_id=p_event AND NOT(task_id=ANY(p_excluded));
 RETURN jsonb_build_object('eventId',p_event,'currentRevision',ev.current_revision,'detailsRevision',ev.details_revision,'title',ev.title,
  'status',ev.status,'timezone',ev.timezone_name,'schedule',jsonb_build_object('id',s.id,'startsAt',s.starts_at,'endsAt',s.ends_at),'taskInventory',inventory);
END $$;

CREATE FUNCTION eogp.checklist_template_resolve(p_document jsonb,p_source jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE item jsonb;items jsonb:='[]';due timestamptz;
BEGIN
 PERFORM eogp.checklist_template_document(p_document);
 FOR item IN SELECT value FROM jsonb_array_elements(p_document->'items') LOOP
  due:=NULL;
  IF item->'dueOffsetSeconds'<>'null'::jsonb THEN due:=(p_source#>>'{schedule,startsAt}')::timestamptz+make_interval(secs=>(item->>'dueOffsetSeconds')::integer);END IF;
  IF due IS NOT NULL AND NOT isfinite(due) THEN RAISE EXCEPTION 'resolved deadline outside supported range' USING ERRCODE='22023';END IF;
  items:=items||jsonb_build_array(item||jsonb_build_object('dueAt',due));
 END LOOP;
 RETURN items;
END $$;


CREATE FUNCTION eogp.checklist_template_review(p_org uuid,p_actor uuid,p_id uuid,p_version integer,p_document jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT eogp.checklist_template_hash(jsonb_build_object('purpose','ordinary_checklist_publication_v1','organizationId',p_org,'actorMembershipId',p_actor,'templateId',p_id,'expectedVersion',p_version,'document',p_document));
$$;

CREATE FUNCTION eogp.checklist_template_receipt(p_row eogp.checklist_template_revisions) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
 SELECT jsonb_build_object('commandId',p_row.command_id,'templateId',p_row.template_id,'version',p_row.version,'stage',p_row.stage,
  'recordedAt',p_row.recorded_at,'recordedByName',p_row.actor_name_snapshot);
$$;

CREATE FUNCTION eogp.assert_checklist_template_record(p_org uuid,p_id uuid,p_version integer,p_effects boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_revisions;previous eogp.checklist_template_revisions;input jsonb;fields text[];
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'template tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=p_id AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'template revision unavailable' USING ERRCODE='P0002';END IF;
 input:=r.request->'input';
 fields:=CASE r.action WHEN 'save' THEN ARRAY['expectedVersion','document','reason'] WHEN 'publish' THEN ARRAY['expectedVersion','reviewFingerprint','reviewed','reason'] ELSE ARRAY['expectedVersion','reviewed','reason'] END;
 IF r.request IS DISTINCT FROM jsonb_build_object('action',r.action,'input',input) OR jsonb_typeof(input) IS DISTINCT FROM 'object'
  OR input-fields<>'{}' OR NOT(input?&fields) OR jsonb_typeof(input->'expectedVersion') IS DISTINCT FROM 'number'
  OR input->>'expectedVersion' IS DISTINCT FROM (r.version-1)::text OR r.reason IS DISTINCT FROM eogp.checklist_template_text(input->'reason',2,2000)
  OR r.document IS DISTINCT FROM eogp.checklist_template_document(r.document) OR r.receipt IS DISTINCT FROM eogp.checklist_template_receipt(r)
  THEN RAISE EXCEPTION 'template revision evidence invalid' USING ERRCODE='P2852';END IF;
 IF r.version>1 THEN
  SELECT * INTO previous FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=p_id AND version=r.version-1;
  IF NOT FOUND OR previous.stage='retired' THEN RAISE EXCEPTION 'template predecessor invalid' USING ERRCODE='P2852';END IF;
 ELSIF r.action<>'save' THEN RAISE EXCEPTION 'template must begin with an explicit draft' USING ERRCODE='P2852';END IF;
 IF r.action='save' THEN
  IF r.document IS DISTINCT FROM eogp.checklist_template_document(input->'document') THEN RAISE EXCEPTION 'saved template declaration differs' USING ERRCODE='P2852';END IF;
 ELSE
  IF input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR r.document IS DISTINCT FROM previous.document THEN RAISE EXCEPTION 'reviewed template meaning changed' USING ERRCODE='P2852';END IF;
  IF r.action='publish' AND(previous.stage<>'draft' OR input->>'reviewFingerprint' IS DISTINCT FROM eogp.checklist_template_review(p_org,r.actor_membership_id,p_id,previous.version,previous.document))
   THEN RAISE EXCEPTION 'exact template publication review invalid' USING ERRCODE='P2852';END IF;
 END IF;
 IF p_effects AND(NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_membership_id=r.actor_membership_id AND actor_organization_id=p_org AND actor_kind='membership'
   AND action='event.checklist_template.'||r.action||'.v1' AND aggregate_type='checklist_template' AND aggregate_id=p_id AND safe_metadata=r.receipt)
  OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.checklist_template.changed.v1' AND aggregate_type='checklist_template' AND aggregate_id=p_id
   AND payload=r.receipt AND idempotency_key='checklist-template:'||r.actor_membership_id::text||':'||r.command_id::text)) THEN RAISE EXCEPTION 'template command effects incomplete' USING ERRCODE='P2852';END IF;
END $$;

CREATE FUNCTION eogp.assert_checklist_template_current(p_org uuid,p_actor uuid,p_staff uuid,p_id uuid,p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_revisions;
BEGIN
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff);
 PERFORM eogp.assert_checklist_template_record(p_org,p_id,p_version,true);
 SELECT * INTO r FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=p_id AND version=p_version;
 IF r.actor_membership_id<>p_actor OR r.staff_session_id<>p_staff OR p_version IS DISTINCT FROM(SELECT max(version) FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=p_id)
  THEN RAISE EXCEPTION 'template changed during completion' USING ERRCODE='P2851';END IF;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff);
END $$;

CREATE FUNCTION eogp.recover_checklist_template(p_org uuid,p_actor uuid,p_staff uuid,p_id uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_revisions;
BEGIN
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff);
 SELECT * INTO r FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF r.template_id IS DISTINCT FROM p_id OR r.request IS DISTINCT FROM jsonb_build_object('action',p_action,'input',p_input) THEN RAISE EXCEPTION 'original template command meaning differs' USING ERRCODE='P2851';END IF;
 PERFORM eogp.assert_checklist_template_record(p_org,p_id,r.version,false);
 IF p_current THEN PERFORM eogp.assert_checklist_template_current(p_org,p_actor,p_staff,p_id,r.version);END IF;
 RETURN r.receipt;
END $$;

CREATE FUNCTION eogp.execute_checklist_template(p_org uuid,p_actor uuid,p_staff uuid,p_id uuid,p_command uuid,p_action text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_revisions;head eogp.checklist_template_revisions;fields text[];expected integer;original jsonb;
BEGIN
 IF p_id IS NULL OR p_command IS NULL OR p_action IS NULL OR p_action NOT IN('save','publish','retire') THEN RAISE EXCEPTION 'explicit template command required' USING ERRCODE='22023';END IF;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff);
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:checklist-template:'||p_org::text||':'||p_id::text,0));
 original:=eogp.recover_checklist_template(p_org,p_actor,p_staff,p_id,p_command,p_action,p_input,false);
 IF original IS NOT NULL THEN RETURN jsonb_build_object('createdNow',false,'receipt',original);END IF;
 fields:=CASE p_action WHEN 'save' THEN ARRAY['expectedVersion','document','reason'] WHEN 'publish' THEN ARRAY['expectedVersion','reviewFingerprint','reviewed','reason'] ELSE ARRAY['expectedVersion','reviewed','reason'] END;
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input-fields<>'{}' OR NOT(p_input?&fields)
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$'
  THEN RAISE EXCEPTION 'documented template command fields required' USING ERRCODE='22023';END IF;
 expected:=(p_input->>'expectedVersion')::integer;
 IF expected>999999998 THEN RAISE EXCEPTION 'template revision range exceeded' USING ERRCODE='22023';END IF;
 SELECT * INTO head FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=p_id ORDER BY version DESC LIMIT 1;
 IF expected<>coalesce(head.version,0) OR head.stage='retired' THEN RAISE EXCEPTION 'template changed or retired' USING ERRCODE='P2851';END IF;
 IF head.version IS NOT NULL THEN PERFORM eogp.assert_checklist_template_record(p_org,p_id,head.version);END IF;
 r.document:=CASE WHEN p_action='save' THEN eogp.checklist_template_document(p_input->'document') ELSE head.document END;
 IF p_action<>'save' AND(head.version IS NULL OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb) THEN RAISE EXCEPTION 'explicit current template review required' USING ERRCODE='22023';END IF;
 IF p_action='publish' AND(head.stage<>'draft' OR p_input->>'reviewFingerprint' IS DISTINCT FROM eogp.checklist_template_review(p_org,p_actor,p_id,head.version,head.document)) THEN RAISE EXCEPTION 'template review changed' USING ERRCODE='P2851';END IF;
 r.organization_id:=p_org;r.template_id:=p_id;r.version:=expected+1;r.previous_version:=head.version;r.action:=p_action;
 r.stage:=CASE p_action WHEN 'save' THEN 'draft' WHEN 'publish' THEN 'published' ELSE 'retired' END;
 r.actor_membership_id:=p_actor;r.staff_session_id:=p_staff;r.command_id:=p_command;
 SELECT u.display_name INTO r.actor_name_snapshot FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 r.request:=jsonb_build_object('action',p_action,'input',p_input);r.reason:=eogp.checklist_template_text(p_input->'reason',2,2000);r.recorded_at:=clock_timestamp();r.receipt:=eogp.checklist_template_receipt(r);
 SET CONSTRAINTS checklist_template_complete DEFERRED;
 INSERT INTO eogp.checklist_template_revisions SELECT r.*;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','event.checklist_template.'||p_action||'.v1','checklist_template',p_id,r.receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
  VALUES(p_org,'event.checklist_template.changed.v1','checklist_template',p_id,r.receipt,'checklist-template:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_checklist_template_current(p_org,p_actor,p_staff,p_id,r.version);
 RETURN jsonb_build_object('createdNow',true,'receipt',r.receipt);
END $$;

CREATE FUNCTION eogp.checklist_template_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN PERFORM eogp.assert_checklist_template_current(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id,NEW.template_id,NEW.version);RETURN NULL;END $$;
CREATE CONSTRAINT TRIGGER checklist_template_complete AFTER INSERT ON eogp.checklist_template_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.checklist_template_complete();


CREATE FUNCTION eogp.read_checklist_template(p_org uuid,p_actor uuid,p_staff uuid,p_id uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head eogp.checklist_template_revisions;published eogp.checklist_template_revisions;r eogp.checklist_template_revisions;history jsonb:='[]';more boolean:=false;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded template history page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff);
 SELECT * INTO head FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=p_id ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'template unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_checklist_template_record(p_org,p_id,head.version);
 SELECT * INTO published FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=p_id AND stage='published' ORDER BY version DESC LIMIT 1;
 IF published.version IS NOT NULL THEN PERFORM eogp.assert_checklist_template_record(p_org,p_id,published.version);END IF;
 FOR r IN SELECT * FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=p_id ORDER BY version DESC OFFSET p_offset LIMIT 51 LOOP
  IF jsonb_array_length(history)=50 THEN more:=true;EXIT;END IF;
  PERFORM eogp.assert_checklist_template_record(p_org,p_id,r.version);
  history:=history||jsonb_build_array(eogp.checklist_template_receipt(r)||jsonb_build_object('action',r.action,'reason',r.reason,'document',r.document));
 END LOOP;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff);
 RETURN jsonb_build_object('templateId',p_id,'headVersion',head.version,'stage',head.stage,'document',head.document,
  'publishedVersion',published.version,'publishedDocument',published.document,'history',history,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,
  'reviewFingerprint',CASE WHEN head.stage='draft' THEN eogp.checklist_template_review(p_org,p_actor,p_id,head.version,head.document) END,
  'canPublish',head.stage='draft','canEdit',head.stage<>'retired','canRetire',head.stage<>'retired','asOf',clock_timestamp());
END $$;

CREATE FUNCTION eogp.list_checklist_templates(p_org uuid,p_actor uuid,p_staff uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_revisions;items jsonb:='[]';more boolean:=false;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded template page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff);
 FOR r IN SELECT * FROM(SELECT DISTINCT ON(template_id) * FROM eogp.checklist_template_revisions WHERE organization_id=p_org ORDER BY template_id,version DESC) latest ORDER BY recorded_at DESC,template_id OFFSET p_offset LIMIT 51 LOOP
  IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  PERFORM eogp.assert_checklist_template_record(p_org,r.template_id,r.version);
  items:=items||jsonb_build_array(eogp.checklist_template_receipt(r)||jsonb_build_object('title',r.document->'title','itemCount',jsonb_array_length(r.document->'items')));
 END LOOP;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff);
 RETURN jsonb_build_object('templates',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END $$;

CREATE FUNCTION eogp.read_checklist_template_context(p_org uuid,p_actor uuid,p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE can_manage boolean:=false;
BEGIN
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 BEGIN PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff);can_manage:=true;EXCEPTION WHEN insufficient_privilege THEN can_manage:=false;END;
 PERFORM eogp.assert_checklist_staff(p_org,p_actor,p_staff);
 RETURN jsonb_build_object('canManage',can_manage);
END $$;


CREATE FUNCTION eogp.checklist_template_application_review(p_org uuid,p_actor uuid,p_event uuid,p_template uuid,p_head integer,p_publication integer,p_document jsonb,p_source jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT eogp.checklist_template_hash(jsonb_build_object('purpose','ordinary_checklist_application_v1','organizationId',p_org,'actorMembershipId',p_actor,
  'eventId',p_event,'templateId',p_template,'templateHeadVersion',p_head,'publicationVersion',p_publication,'document',p_document,'source',p_source));
$$;

CREATE FUNCTION eogp.preview_checklist_template_application(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_template uuid,p_publication integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head eogp.checklist_template_revisions;published eogp.checklist_template_revisions;source jsonb;previous_count integer;already boolean;
BEGIN
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,p_event,true);
 SELECT * INTO head FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=p_template ORDER BY version DESC LIMIT 1;
 SELECT * INTO published FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=p_template AND stage='published' ORDER BY version DESC LIMIT 1;
 IF head.version IS NULL OR head.stage='retired' OR p_publication IS NULL OR published.version IS DISTINCT FROM p_publication THEN RAISE EXCEPTION 'current published template required' USING ERRCODE='P2851';END IF;
 PERFORM eogp.assert_checklist_template_record(p_org,p_template,head.version);
 PERFORM eogp.assert_checklist_template_record(p_org,p_template,p_publication);
 source:=eogp.checklist_template_source(p_org,p_event);
 SELECT count(*) INTO previous_count FROM eogp.checklist_template_applications WHERE organization_id=p_org AND event_id=p_event AND template_id=p_template;
 already:=EXISTS(SELECT 1 FROM eogp.checklist_template_applications WHERE organization_id=p_org AND event_id=p_event AND template_id=p_template AND publication_version=p_publication);
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,p_event,true);
 RETURN jsonb_build_object('eventId',p_event,'templateId',p_template,'templateHeadVersion',head.version,'publicationVersion',p_publication,'document',published.document,
  'source',source-'taskInventory','sourceFingerprint',eogp.checklist_template_hash(source),'existingTaskCount',jsonb_array_length(source->'taskInventory'),
  'items',eogp.checklist_template_resolve(published.document,source),'previousApplicationCount',previous_count,'alreadyApplied',already,
  'reviewFingerprint',eogp.checklist_template_application_review(p_org,p_actor,p_event,p_template,head.version,p_publication,published.document,source),'asOf',clock_timestamp());
END $$;

CREATE FUNCTION eogp.checklist_template_application_receipt(p_row eogp.checklist_template_applications) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
 SELECT jsonb_build_object('commandId',p_row.command_id,'applicationId',p_row.id,'eventId',p_row.event_id,'templateId',p_row.template_id,
  'publicationVersion',p_row.publication_version,'recordedAt',p_row.recorded_at,'recordedByName',p_row.actor_name_snapshot,
  'tasks',(SELECT coalesce(jsonb_agg(jsonb_build_object('itemId',child->'itemId','taskId',child->'receipt'->'taskId','commandId',child->'receipt'->'commandId') ORDER BY ordinal),'[]') FROM jsonb_array_elements(p_row.children) WITH ORDINALITY selected(child,ordinal)));
$$;

CREATE FUNCTION eogp.assert_checklist_template_application_record(p_org uuid,p_actor uuid,p_staff uuid,p_id uuid,p_effects boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_applications;published eogp.checklist_template_revisions;child jsonb;item jsonb;children_receipt jsonb;canonical eogp.event_checklist_commands;history eogp.event_checklist_history;index_now integer:=0;resolved jsonb;fields text[]:=ARRAY['expectedTemplateVersion','publicationVersion','sourceFingerprint','reviewFingerprint','reviewed','acknowledgedNewTasks','reason'];
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'application tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.checklist_template_applications WHERE organization_id=p_org AND id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'template application unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_checklist_template_record(p_org,r.template_id,r.publication_version,false);
 SELECT * INTO published FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=r.template_id AND version=r.publication_version;
 IF published.stage<>'published' OR jsonb_typeof(r.request) IS DISTINCT FROM 'object' OR r.request-fields<>'{}' OR NOT(r.request?&fields)
  OR r.request->'reviewed' IS DISTINCT FROM 'true'::jsonb OR r.request->'acknowledgedNewTasks' IS DISTINCT FROM 'true'::jsonb
  OR r.request->'expectedTemplateVersion' IS DISTINCT FROM to_jsonb(r.template_head_version) OR r.request->'publicationVersion' IS DISTINCT FROM to_jsonb(r.publication_version)
  OR r.request->>'sourceFingerprint' IS DISTINCT FROM eogp.checklist_template_hash(r.event_source)
  OR r.request->>'reviewFingerprint' IS DISTINCT FROM eogp.checklist_template_application_review(p_org,r.actor_membership_id,r.event_id,r.template_id,r.template_head_version,r.publication_version,published.document,r.event_source)
  OR r.reason IS DISTINCT FROM eogp.checklist_template_text(r.request->'reason',2,2000) OR r.receipt IS DISTINCT FROM eogp.checklist_template_application_receipt(r)
  OR r.event_source->>'eventId' IS DISTINCT FROM r.event_id::text OR jsonb_typeof(r.event_source->'taskInventory') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'template application evidence invalid' USING ERRCODE='P2852';END IF;
 PERFORM eogp.assert_checklist_template_record(p_org,r.template_id,r.template_head_version,false);
 IF r.template_head_version<r.publication_version OR EXISTS(SELECT 1 FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=r.template_id AND version=r.template_head_version AND stage='retired')
  OR r.publication_version IS DISTINCT FROM(SELECT max(version) FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=r.template_id AND stage='published' AND version<=r.template_head_version)
  OR(SELECT count(DISTINCT value->>'commandId') FROM jsonb_array_elements(r.children))<>jsonb_array_length(r.children)
  OR(SELECT count(DISTINCT value->'receipt'->>'taskId') FROM jsonb_array_elements(r.children))<>jsonb_array_length(r.children)
  THEN RAISE EXCEPTION 'original publication/independent child identities invalid' USING ERRCODE='P2852';END IF;
 resolved:=eogp.checklist_template_resolve(published.document,r.event_source);
 IF jsonb_array_length(r.children)<>jsonb_array_length(resolved) THEN RAISE EXCEPTION 'template application is incomplete' USING ERRCODE='P2852';END IF;
 FOR child IN SELECT value FROM jsonb_array_elements(r.children) LOOP
  item:=resolved->index_now;index_now:=index_now+1;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(r.event_source->'taskInventory') old WHERE old->'taskId'=child->'receipt'->'taskId') THEN RAISE EXCEPTION 'a template cannot reuse an existing target task' USING ERRCODE='P2852';END IF;
  IF jsonb_typeof(child) IS DISTINCT FROM 'object' OR child-ARRAY['itemId','commandId','request','receipt','snapshot']<>'{}'
   OR NOT(child?&ARRAY['itemId','commandId','request','receipt','snapshot']) OR child->'itemId' IS DISTINCT FROM item->'itemId'
   OR child->'request' IS DISTINCT FROM jsonb_build_object('label',item->'label','dueAt',item->'dueAt','assigneeMembershipId',NULL,'reason',r.reason)
   OR child->'commandId' IS DISTINCT FROM child->'receipt'->'commandId'
   OR child->'snapshot'->>'revision' IS DISTINCT FROM '1' OR child->'snapshot'->>'status' IS DISTINCT FROM 'not_started'
   OR child->'snapshot'->'assigneeMembershipId' IS DISTINCT FROM 'null'::jsonb OR child->'snapshot'->'evidenceNote' IS DISTINCT FROM 'null'::jsonb
   THEN RAISE EXCEPTION 'canonical template child binding invalid' USING ERRCODE='P2852';END IF;
  IF p_actor=r.actor_membership_id THEN
   children_receipt:=eogp.recover_event_checklist(p_org,p_actor,p_staff,r.event_id,NULL,(child->>'commandId')::uuid,'create',child->'request',p_effects);
  ELSE
   IF p_effects THEN RAISE EXCEPTION 'original applying actor required for fresh effects' USING ERRCODE='42501';END IF;
   -- A different current coordinator reads safe original provenance, never
   -- impersonates the previous actor or receives later private task evidence.
   SELECT * INTO canonical FROM eogp.event_checklist_commands WHERE organization_id=p_org AND actor_membership_id=r.actor_membership_id AND command_id=(child->>'commandId')::uuid;
   SELECT * INTO history FROM eogp.event_checklist_history WHERE organization_id=p_org AND actor_membership_id=r.actor_membership_id AND command_id=(child->>'commandId')::uuid;
   PERFORM eogp.assert_checklist_graph(p_org,(child->'receipt'->>'taskId')::uuid);
   IF canonical.finished_at IS NULL OR canonical.kind IS DISTINCT FROM 'create' OR canonical.event_id IS DISTINCT FROM r.event_id OR canonical.staff_session_id IS DISTINCT FROM r.staff_session_id
    OR canonical.task_id IS DISTINCT FROM(child->'receipt'->>'taskId')::uuid OR canonical.request IS DISTINCT FROM jsonb_build_object('taskId',NULL,'details',child->'request')
    OR history.action IS DISTINCT FROM 'create' OR history.revision IS DISTINCT FROM 1 OR history.task_id IS DISTINCT FROM canonical.task_id
    THEN RAISE EXCEPTION 'original canonical create binding invalid' USING ERRCODE='P2852';END IF;
   children_receipt:=jsonb_build_object('commandId',canonical.command_id,'action','create','eventId',r.event_id,'taskId',canonical.task_id,'revision',1,
    'status',history.snapshot->'status','recordedAt',history.recorded_at,'recordedByName',history.actor_name_snapshot,'assignmentChanged',true);
   IF canonical.receipt IS DISTINCT FROM children_receipt THEN RAISE EXCEPTION 'original canonical receipt differs' USING ERRCODE='P2852';END IF;
  END IF;
  IF children_receipt IS DISTINCT FROM child->'receipt' OR NOT EXISTS(SELECT 1 FROM eogp.event_checklist_history h
   WHERE h.organization_id=p_org AND h.actor_membership_id=r.actor_membership_id AND h.command_id=(child->>'commandId')::uuid
    AND h.staff_session_id=r.staff_session_id AND h.snapshot=child->'snapshot') THEN RAISE EXCEPTION 'canonical application receipt provenance invalid' USING ERRCODE='P2852';END IF;
 END LOOP;
 IF p_effects AND(NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_membership_id=r.actor_membership_id AND actor_organization_id=p_org AND actor_kind='membership'
  AND action='event.checklist_template.apply.v1' AND aggregate_type='event' AND aggregate_id=r.event_id AND safe_metadata=r.receipt)
  OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.checklist_template.applied.v1' AND aggregate_type='event' AND aggregate_id=r.event_id
   AND payload=r.receipt AND idempotency_key='checklist-template-apply:'||r.actor_membership_id::text||':'||r.command_id::text)) THEN RAISE EXCEPTION 'application effects incomplete' USING ERRCODE='P2852';END IF;
END $$;

CREATE FUNCTION eogp.assert_checklist_template_application_current(p_org uuid,p_actor uuid,p_staff uuid,p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_applications;head eogp.checklist_template_revisions;child jsonb;excluded uuid[]:='{}';published integer;
BEGIN
 SELECT * INTO r FROM eogp.checklist_template_applications WHERE organization_id=p_org AND id=p_id;
 IF NOT FOUND OR r.actor_membership_id<>p_actor OR r.staff_session_id<>p_staff THEN RAISE EXCEPTION 'actual original applying session required' USING ERRCODE='42501';END IF;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,r.event_id,true);
 PERFORM eogp.assert_checklist_template_application_record(p_org,p_actor,p_staff,p_id,true);
 SELECT * INTO head FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=r.template_id ORDER BY version DESC LIMIT 1;
 SELECT max(version) INTO published FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=r.template_id AND stage='published';
 IF head.version<>r.template_head_version OR head.stage='retired' OR published<>r.publication_version THEN RAISE EXCEPTION 'published template changed during application' USING ERRCODE='P2851';END IF;
 FOR child IN SELECT value FROM jsonb_array_elements(r.children) LOOP
  excluded:=array_append(excluded,(child->'receipt'->>'taskId')::uuid);
  IF eogp.checklist_task_snapshot(p_org,(child->'receipt'->>'taskId')::uuid) IS DISTINCT FROM child->'snapshot' THEN RAISE EXCEPTION 'new canonical task changed during application' USING ERRCODE='P2851';END IF;
 END LOOP;
 IF r.event_source IS DISTINCT FROM eogp.checklist_template_source(p_org,r.event_id,excluded) THEN RAISE EXCEPTION 'target changed during application' USING ERRCODE='P2851';END IF;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,r.event_id,true);
END $$;

CREATE FUNCTION eogp.recover_checklist_template_application(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_template uuid,p_command uuid,p_input jsonb,p_current boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_applications;
BEGIN
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,p_event,false);
 SELECT * INTO r FROM eogp.checklist_template_applications WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF r.event_id IS DISTINCT FROM p_event OR r.template_id IS DISTINCT FROM p_template OR r.request IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'original application meaning differs' USING ERRCODE='P2851';END IF;
 PERFORM eogp.assert_checklist_template_application_record(p_org,p_actor,p_staff,r.id,false);
 IF p_current THEN PERFORM eogp.assert_checklist_template_application_current(p_org,p_actor,p_staff,r.id);END IF;
 RETURN r.receipt;
END $$;

CREATE FUNCTION eogp.execute_checklist_template_application(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_template uuid,p_command uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_applications;preview jsonb;source jsonb;child jsonb;item jsonb;request jsonb;result jsonb;child_id uuid;original jsonb;
 fields text[]:=ARRAY['expectedTemplateVersion','publicationVersion','sourceFingerprint','reviewFingerprint','reviewed','acknowledgedNewTasks','reason'];
BEGIN
 IF p_template IS NULL OR p_event IS NULL OR p_command IS NULL THEN RAISE EXCEPTION 'explicit target application required' USING ERRCODE='22023';END IF;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,p_event,false);
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:checklist-template:'||p_org::text||':'||p_template::text,0));
 original:=eogp.recover_checklist_template_application(p_org,p_actor,p_staff,p_event,p_template,p_command,p_input,false);
 IF original IS NOT NULL THEN RETURN jsonb_build_object('createdNow',false,'receipt',original);END IF;
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input-fields<>'{}' OR NOT(p_input?&fields)
  OR jsonb_typeof(p_input->'expectedTemplateVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedTemplateVersion')!~'^[1-9][0-9]{0,8}$'
  OR jsonb_typeof(p_input->'publicationVersion') IS DISTINCT FROM 'number' OR(p_input->>'publicationVersion')!~'^[1-9][0-9]{0,8}$'
  OR jsonb_typeof(p_input->'sourceFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'sourceFingerprint')!~'^[a-f0-9]{64}$'
  OR jsonb_typeof(p_input->'reviewFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'reviewFingerprint')!~'^[a-f0-9]{64}$'
  OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR p_input->'acknowledgedNewTasks' IS DISTINCT FROM 'true'::jsonb
  THEN RAISE EXCEPTION 'exact documented application review required' USING ERRCODE='22023';END IF;
 preview:=eogp.preview_checklist_template_application(p_org,p_actor,p_staff,p_event,p_template,(p_input->>'publicationVersion')::integer);
 IF preview->'alreadyApplied'='true'::jsonb OR preview->'templateHeadVersion' IS DISTINCT FROM p_input->'expectedTemplateVersion'
  OR preview->'sourceFingerprint' IS DISTINCT FROM p_input->'sourceFingerprint' OR preview->'reviewFingerprint' IS DISTINCT FROM p_input->'reviewFingerprint'
  THEN RAISE EXCEPTION 'target/template changed or publication already applied' USING ERRCODE='P2851';END IF;
 source:=eogp.checklist_template_source(p_org,p_event);
 r.organization_id:=p_org;r.id:=gen_random_uuid();r.event_id:=p_event;r.template_id:=p_template;r.publication_version:=(p_input->>'publicationVersion')::integer;
 r.template_head_version:=(p_input->>'expectedTemplateVersion')::integer;r.event_source:=source;r.actor_membership_id:=p_actor;r.staff_session_id:=p_staff;r.command_id:=p_command;r.request:=p_input;
 r.reason:=eogp.checklist_template_text(p_input->'reason',2,2000);r.children:='[]';
 SELECT u.display_name INTO r.actor_name_snapshot FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 FOR item IN SELECT value FROM jsonb_array_elements(preview->'items') LOOP
  child_id:=gen_random_uuid();request:=jsonb_build_object('label',item->'label','dueAt',item->'dueAt','assigneeMembershipId',NULL,'reason',r.reason);
  result:=eogp.execute_event_checklist(p_org,p_actor,p_staff,p_event,NULL,child_id,'create',request);
  IF result->'createdNow' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'new independent canonical task required' USING ERRCODE='P2852';END IF;
  child:=jsonb_build_object('itemId',item->'itemId','commandId',child_id,'request',request,'receipt',result->'receipt','snapshot',eogp.checklist_task_snapshot(p_org,(result->'receipt'->>'taskId')::uuid));
  r.children:=r.children||jsonb_build_array(child);
 END LOOP;
 r.recorded_at:=clock_timestamp();r.receipt:=eogp.checklist_template_application_receipt(r);
 SET CONSTRAINTS checklist_template_application_complete DEFERRED;
 INSERT INTO eogp.checklist_template_applications SELECT r.*;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','event.checklist_template.apply.v1','event',p_event,r.receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
  VALUES(p_org,'event.checklist_template.applied.v1','event',p_event,r.receipt,'checklist-template-apply:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_checklist_template_application_current(p_org,p_actor,p_staff,r.id);
 RETURN jsonb_build_object('createdNow',true,'receipt',r.receipt);
END $$;

CREATE FUNCTION eogp.checklist_template_application_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN PERFORM eogp.assert_checklist_template_application_current(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id,NEW.id);RETURN NULL;END $$;
CREATE CONSTRAINT TRIGGER checklist_template_application_complete AFTER INSERT ON eogp.checklist_template_applications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.checklist_template_application_complete();


CREATE FUNCTION eogp.list_event_checklist_templates(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r record;items jsonb:='[]';more boolean:=false;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded published template page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,p_event,false);
 FOR r IN WITH heads AS(SELECT DISTINCT ON(template_id) template_id,version,stage FROM eogp.checklist_template_revisions WHERE organization_id=p_org ORDER BY template_id,version DESC)
  SELECT published.*,heads.version head_version FROM heads CROSS JOIN LATERAL(SELECT * FROM eogp.checklist_template_revisions p WHERE p.organization_id=p_org AND p.template_id=heads.template_id AND p.stage='published' ORDER BY version DESC LIMIT 1) published
  WHERE heads.stage<>'retired' ORDER BY published.recorded_at DESC,published.template_id OFFSET p_offset LIMIT 51 LOOP
  IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  PERFORM eogp.assert_checklist_template_record(p_org,r.template_id,r.version);
  items:=items||jsonb_build_array(jsonb_build_object('templateId',r.template_id,'templateHeadVersion',r.head_version,'publicationVersion',r.version,
   'title',r.document->'title','itemCount',jsonb_array_length(r.document->'items'),'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot));
 END LOOP;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('templates',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END $$;

CREATE FUNCTION eogp.list_checklist_template_applications(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_applications;items jsonb:='[]';more boolean:=false;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded application history page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,p_event,false);
 FOR r IN SELECT * FROM eogp.checklist_template_applications WHERE organization_id=p_org AND event_id=p_event ORDER BY recorded_at DESC,id OFFSET p_offset LIMIT 51 LOOP
  IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  PERFORM eogp.assert_checklist_template_application_record(p_org,p_actor,p_staff,r.id,false);
  items:=items||jsonb_build_array(r.receipt);
 END LOOP;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('applications',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END $$;

CREATE FUNCTION eogp.read_checklist_template_application(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.checklist_template_applications;published eogp.checklist_template_revisions;
BEGIN
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,p_event,false);
 SELECT * INTO r FROM eogp.checklist_template_applications WHERE organization_id=p_org AND event_id=p_event AND id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'application unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_checklist_template_application_record(p_org,p_actor,p_staff,p_id,false);
 SELECT * INTO published FROM eogp.checklist_template_revisions WHERE organization_id=p_org AND template_id=r.template_id AND version=r.publication_version;
 PERFORM eogp.checklist_template_actor(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('receipt',r.receipt,'document',published.document,'source',r.event_source-'taskInventory',
  'items',eogp.checklist_template_resolve(published.document,r.event_source),'reason',r.reason,'asOf',clock_timestamp());
END $$;

DO $$ DECLARE routine record;BEGIN
 FOR routine IN SELECT oid::regprocedure::text signature FROM pg_proc WHERE pronamespace='eogp'::regnamespace
  AND proname IN('assert_checklist_template_application_current','assert_checklist_template_application_record','assert_checklist_template_current','assert_checklist_template_record','checklist_template_actor','checklist_template_application_complete','checklist_template_application_receipt','checklist_template_application_review','checklist_template_complete','checklist_template_document','checklist_template_hash','checklist_template_receipt','checklist_template_resolve','checklist_template_review','checklist_template_source','checklist_template_text','execute_checklist_template','execute_checklist_template_application','list_checklist_template_applications','list_checklist_templates','list_event_checklist_templates','preview_checklist_template_application','read_checklist_template','read_checklist_template_application','read_checklist_template_context','recover_checklist_template','recover_checklist_template_application') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine.signature);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION eogp.execute_checklist_template(uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.recover_checklist_template(uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),eogp.read_checklist_template(uuid,uuid,uuid,uuid,integer),eogp.list_checklist_templates(uuid,uuid,uuid,integer) ,eogp.preview_checklist_template_application(uuid,uuid,uuid,uuid,uuid,integer),eogp.execute_checklist_template_application(uuid,uuid,uuid,uuid,uuid,uuid,jsonb),eogp.recover_checklist_template_application(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean),eogp.list_event_checklist_templates(uuid,uuid,uuid,uuid,integer),eogp.list_checklist_template_applications(uuid,uuid,uuid,uuid,integer),eogp.read_checklist_template_application(uuid,uuid,uuid,uuid,uuid),eogp.read_checklist_template_context(uuid,uuid,uuid) TO eventor_runtime;
