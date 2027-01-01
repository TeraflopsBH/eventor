-- ADR0101. Reviewed internal event handover; isolated local acceptance recorded separately.
-- Coordination evidence only; no owning-domain mutation or permission grant.
CREATE TABLE eogp.event_handover_revisions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 previous_version integer,handover_id uuid NOT NULL,offer_version integer NOT NULL,
 action text NOT NULL CHECK(action IN('offer','accept','decline','withdraw')),
 stage text NOT NULL CHECK(stage IN('offered','accepted','declined','withdrawn')),
 outgoing_membership_id uuid NOT NULL,incoming_membership_id uuid NOT NULL,
 outgoing_name_snapshot text NOT NULL,incoming_name_snapshot text NOT NULL,
 source_snapshot jsonb,checklist_document jsonb,source_fingerprint text NOT NULL CHECK(source_fingerprint~'^[a-f0-9]{64}$'),
 review_fingerprint text NOT NULL CHECK(review_fingerprint~'^[a-f0-9]{64}$'),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 actor_name_snapshot text NOT NULL,reason text NOT NULL,recorded_at timestamptz NOT NULL CHECK(isfinite(recorded_at)),request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 FOREIGN KEY(organization_id,event_id,previous_version) REFERENCES eogp.event_handover_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,event_id,offer_version) REFERENCES eogp.event_handover_revisions(organization_id,event_id,version) DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(organization_id,outgoing_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,incoming_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),
 CHECK(outgoing_membership_id<>incoming_membership_id),
 CHECK((action='offer' AND offer_version=version AND source_snapshot IS NOT NULL AND checklist_document IS NOT NULL)
  OR(action<>'offer' AND offer_version<version AND source_snapshot IS NULL AND checklist_document IS NULL)),
 CHECK(jsonb_typeof(request)='object' AND jsonb_typeof(receipt)='object')
);
ALTER TABLE eogp.event_handover_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_handover_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON eogp.event_handover_revisions USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.event_handover_revisions FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER handover_history_immutable BEFORE UPDATE OR DELETE ON eogp.event_handover_revisions FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history();
CREATE INDEX handover_identity_idx ON eogp.event_handover_revisions(organization_id,event_id,handover_id,version DESC);
CREATE UNIQUE INDEX handover_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.handover.offer.v1','event.handover.accept.v1','event.handover.decline.v1','event.handover.withdraw.v1');
CREATE TRIGGER guard_handover_audit_writer BEFORE INSERT ON eogp.audit_events FOR EACH ROW
 WHEN(NEW.action IN('event.handover.offer.v1','event.handover.accept.v1','event.handover.decline.v1','event.handover.withdraw.v1')) EXECUTE FUNCTION eogp.guard_timetable_audit_writer();

CREATE FUNCTION eogp.handover_hash(p_value jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(p_value::text,'UTF8')),'hex');
$$;
CREATE FUNCTION eogp.handover_actor(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_write boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,p_write);
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:handover:'||p_org::text||':'||p_event::text,0));
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,p_write);
END;
$$;
CREATE FUNCTION eogp.handover_items(p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE item jsonb;ids uuid[]:='{}';id uuid;result jsonb:='[]';
BEGIN
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'explicit handover checklist required' USING ERRCODE='22023';END IF;
 IF jsonb_array_length(p_items)>50 THEN RAISE EXCEPTION 'at most fifty explicit handover items supported' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'explicit handover item required' USING ERRCODE='22023';END IF;
  IF NOT(item ?& ARRAY['itemId','label','state','note']) OR item-ARRAY['itemId','label','state','note']<>'{}'::jsonb
   OR jsonb_typeof(item->'itemId') IS DISTINCT FROM 'string' OR(item->>'itemId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR jsonb_typeof(item->'label') IS DISTINCT FROM 'string' OR length(btrim(item->>'label')) NOT BETWEEN 2 AND 200 OR(item->>'label')~'[[:cntrl:]]'
   OR jsonb_typeof(item->'state') IS DISTINCT FROM 'string' OR item->>'state' NOT IN('open','addressed')
   OR(item->'note'<>'null'::jsonb AND(jsonb_typeof(item->'note') IS DISTINCT FROM 'string' OR length(btrim(item->>'note')) NOT BETWEEN 2 AND 2000 OR(item->>'note')~'[[:cntrl:]]'))
  THEN RAISE EXCEPTION 'strict ordinary handover item fields required' USING ERRCODE='22023';END IF;
  id:=(item->>'itemId')::uuid;IF id=ANY(ids) THEN RAISE EXCEPTION 'distinct handover item identities required' USING ERRCODE='22023';END IF;ids:=array_append(ids,id);
  result:=result||jsonb_build_array(jsonb_build_object('itemId',id,'label',btrim(item->>'label'),'state',item->'state','note',CASE WHEN item->'note'<>'null'::jsonb THEN btrim(item->>'note') END));
 END LOOP;
 RETURN result;
END;
$$;

-- Peer qualification does not change the actual actor/session or grant access.
CREATE FUNCTION eogp.handover_peers(p_org uuid,p_event uuid,p_outgoing uuid,p_incoming uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE member uuid;needed text;at_time timestamptz;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() OR p_outgoing IS NULL OR p_incoming IS NULL OR p_outgoing=p_incoming THEN RAISE EXCEPTION 'distinct same-tenant handover participants required' USING ERRCODE='42501';END IF;
 FOR member IN SELECT id FROM unnest(ARRAY[p_outgoing,p_incoming]) selected(id) ORDER BY id LOOP
  PERFORM 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=member AND m.status='active' AND u.status='active' FOR SHARE OF m,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'currently active handover participant required' USING ERRCODE='42501';END IF;
  FOREACH needed IN ARRAY ARRAY['event.manage','task.assign'] LOOP
   PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
    WHERE g.organization_id=p_org AND g.membership_id=member AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code=needed
     AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event)) FOR SHARE OF g,rp;
   IF NOT FOUND THEN RAISE EXCEPTION 'current independently qualified handover participants required' USING ERRCODE='42501';END IF;
  END LOOP;
 END LOOP;
 at_time:=clock_timestamp();
 IF EXISTS(SELECT 1 FROM unnest(ARRAY[p_outgoing,p_incoming]) selected(id) WHERE NOT EXISTS(
  SELECT 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id JOIN eogp.organizations o ON o.id=m.organization_id
   WHERE m.organization_id=p_org AND m.id=selected.id AND m.status='active' AND u.status='active' AND o.status='active'
    AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['event.manage','task.assign']) required(code) WHERE NOT EXISTS(
     SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
      WHERE g.organization_id=p_org AND g.membership_id=m.id AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>at_time) AND rp.permission_code=required.code
       AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event))))))
 THEN RAISE EXCEPTION 'handover qualification expired after participant wait' USING ERRCODE='42501';END IF;
END;
$$;


CREATE FUNCTION eogp.handover_source(p_org uuid,p_event uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE ev eogp.events;t record;issue eogp.event_issue_revisions;actual eogp.event_cue_actual_revisions;
 plan eogp.event_timetable_revisions;plan_head eogp.event_timetable_revisions;sheet eogp.event_run_sheet_revisions;sheet_head eogp.event_run_sheet_revisions;
 tasks jsonb:='[]';issues jsonb:='[]';actuals jsonb:='[]';cues jsonb:='[]';cue jsonb;item jsonb;current_actual jsonb;result jsonb;
 live_plan jsonb;live_sheet jsonb;sheet_valid boolean:=false;plan_document jsonb;sheet_document jsonb;count_now integer;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'handover tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO ev FROM eogp.events WHERE organization_id=p_org AND id=p_event;
 IF NOT FOUND THEN RAISE EXCEPTION 'handover event unavailable' USING ERRCODE='P0002';END IF;
 -- Reject every oversized collection before building any snapshot arrays.
 SELECT count(DISTINCT task_id) INTO count_now FROM eogp.event_cue_actual_revisions WHERE organization_id=p_org AND event_id=p_event;
 IF count_now>5000 THEN RAISE EXCEPTION 'complete handover actual inventory exceeds supported bound' USING ERRCODE='P2843';END IF;
 SELECT count(DISTINCT issue_id) INTO count_now FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=p_event;
 IF count_now>5000 THEN RAISE EXCEPTION 'complete handover issue inventory exceeds supported bound' USING ERRCODE='P2843';END IF;
 SELECT count(*) INTO count_now FROM eogp.event_checklist_metadata WHERE organization_id=p_org AND event_id=p_event;
 IF count_now>5000 THEN RAISE EXCEPTION 'complete handover task inventory exceeds supported bound' USING ERRCODE='P2843';END IF;
 FOR t IN SELECT task_id FROM eogp.event_checklist_metadata WHERE organization_id=p_org AND event_id=p_event ORDER BY task_id LOOP
  PERFORM eogp.assert_checklist_graph(p_org,t.task_id);
  tasks:=tasks||jsonb_build_array(eogp.checklist_task_snapshot(p_org,t.task_id)-'evidenceNote');
 END LOOP;
 SELECT * INTO plan_head FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;
 SELECT * INTO plan FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published' ORDER BY version DESC LIMIT 1;
 IF plan.version IS NOT NULL THEN
  PERFORM eogp.assert_timetable_graph(p_org,p_event,plan.version);
  live_plan:=eogp.timetable_source(p_org,p_event,eogp.timetable_windows(p_org,p_event,plan.version));
  plan_document:=jsonb_build_object('version',plan.version,'planningFormat',plan.planning_format,'sourceFingerprint',plan.source_fingerprint,
   'windows',eogp.timetable_windows(p_org,p_event,plan.version),'placedTasks',plan.source_snapshot->'placedTasks','dependencyDocument',plan.dependency_document,
   'sourceChanged',plan.source_snapshot IS DISTINCT FROM live_plan,'currentStructureFingerprint',eogp.handover_hash(live_plan),
   'recordedAt',plan.recorded_at,'recordedByName',plan.actor_name_snapshot);
 END IF;
 SELECT * INTO sheet_head FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;
 SELECT * INTO sheet FROM eogp.event_run_sheet_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published' ORDER BY version DESC LIMIT 1;
 IF sheet.version IS NOT NULL THEN
  PERFORM eogp.assert_run_sheet_record(p_org,p_event,sheet.version);
  BEGIN live_sheet:=eogp.run_sheet_source(p_org,p_event,sheet.timetable_version,true);sheet_valid:=true;
  EXCEPTION WHEN SQLSTATE 'P2751' THEN live_sheet:=eogp.run_sheet_source(p_org,p_event,sheet.timetable_version,false);END;
  sheet_document:=jsonb_build_object('version',sheet.version,'timetableVersion',sheet.timetable_version,'sourceFingerprint',sheet.source_fingerprint,
   'sourceChanged',NOT sheet_valid OR sheet.source_snapshot IS DISTINCT FROM live_sheet,'currentStructureFingerprint',eogp.handover_hash(live_sheet),
   'recordedAt',sheet.recorded_at,'recordedByName',sheet.actor_name_snapshot);
 END IF;
 FOR actual IN SELECT * FROM(SELECT DISTINCT ON(task_id) * FROM eogp.event_cue_actual_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY task_id,revision DESC) latest ORDER BY task_id LOOP
  PERFORM eogp.assert_cue_actual_record(p_org,p_event,actual.task_id,actual.revision);
  actuals:=actuals||jsonb_build_array(actual.receipt||jsonb_build_object('taskLabel',(SELECT value->'label' FROM jsonb_array_elements(tasks) value WHERE value->>'taskId'=actual.task_id::text),'currentPublication',actual.publication_version IS NOT DISTINCT FROM sheet.version,
   'inCurrentCueList',EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(sheet.cue_document,'[]')) c WHERE(c->>'taskId')::uuid=actual.task_id)));
 END LOOP;
 FOR cue IN SELECT value FROM jsonb_array_elements(coalesce(sheet.cue_document,'[]')) LOOP
  SELECT value INTO current_actual FROM jsonb_array_elements(actuals) WHERE value->>'taskId'=cue->>'taskId' AND value->'currentPublication'='true'::jsonb;
  SELECT value INTO item FROM jsonb_array_elements(coalesce(sheet.source_snapshot#>'{source,placedTasks}','[]')) WHERE value->>'taskId'=cue->>'taskId';
  cues:=cues||jsonb_build_array(cue||jsonb_build_object('publicationVersion',sheet.version,'taskLabel',item->'label','actual',current_actual,'status',coalesce(current_actual->>'status','pending')));
 END LOOP;
 FOR issue IN SELECT * FROM(SELECT DISTINCT ON(issue_id) * FROM eogp.event_issue_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY issue_id,version DESC) latest ORDER BY issue_id LOOP
  PERFORM eogp.assert_operational_issue_record(p_org,issue.actor_membership_id,issue.command_id,false);
  issues:=issues||jsonb_build_array(eogp.operational_issue_summary(issue));
 END LOOP;
 result:=jsonb_build_object('schemaVersion',1,'scope','internal_handover_v1',
  'event',eogp.operational_issue_source(p_org,p_event,NULL)||jsonb_build_object('timezone',ev.timezone_name),
  'plan',jsonb_build_object('headVersion',coalesce(plan_head.version,0),'headStage',plan_head.stage,'published',plan_document),
  'runSheet',jsonb_build_object('headVersion',coalesce(sheet_head.version,0),'headStage',sheet_head.stage,'published',sheet_document),
  'tasks',tasks,'cues',cues,'actuals',actuals,'issues',issues,
  'counts',jsonb_build_object('tasks',jsonb_array_length(tasks),'openTasks',(SELECT count(*) FROM jsonb_array_elements(tasks) v WHERE v->>'status' NOT IN('completed','cancelled')),
   'cues',jsonb_array_length(cues),'openCues',(SELECT count(*) FROM jsonb_array_elements(cues) v WHERE v->>'status' NOT IN('completed','skipped')),
   'actuals',jsonb_array_length(actuals),'earlierOpenActuals',(SELECT count(*) FROM jsonb_array_elements(actuals) v WHERE v->>'status' IN('started','held') AND(v->'currentPublication'='false'::jsonb OR v->'inCurrentCueList'='false'::jsonb)),
   'issues',jsonb_array_length(issues),'openIssues',(SELECT count(*) FROM jsonb_array_elements(issues) v WHERE v->>'stage'<>'closed')));
 IF octet_length(result::text)>16777216 THEN RAISE EXCEPTION 'complete handover source exceeds supported snapshot size' USING ERRCODE='P2843';END IF;
 RETURN result;
END;
$$;

CREATE FUNCTION eogp.handover_source_page(p_source jsonb,p_section text,p_offset integer) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE items jsonb;total integer;
BEGIN
 IF p_section IS NULL OR p_section NOT IN('tasks','cues','actuals','issues') OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded handover source page required' USING ERRCODE='22023';END IF;
 IF jsonb_typeof(p_source->p_section) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'complete supported handover source required' USING ERRCODE='22023';END IF;
 total:=jsonb_array_length(p_source->p_section);
 SELECT coalesce(jsonb_agg(value ORDER BY ordinal),'[]') INTO items FROM(SELECT value,ordinal FROM jsonb_array_elements(p_source->p_section) WITH ORDINALITY selected(value,ordinal) ORDER BY ordinal OFFSET p_offset LIMIT 50) page;
 RETURN(p_source-ARRAY['tasks','cues','actuals','issues'])||jsonb_build_object('sourceFingerprint',eogp.handover_hash(p_source),'section',p_section,'items',items,'total',total,'offset',p_offset,'nextOffset',CASE WHEN total>p_offset+50 AND p_offset<=99950 THEN p_offset+50 END);
END;
$$;


CREATE FUNCTION eogp.handover_validate(p_action text,p_input jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE keys text[];
BEGIN
 keys:=CASE p_action WHEN 'preview' THEN ARRAY['expectedVersion','incomingMembershipId','items']
  WHEN 'offer' THEN ARRAY['expectedVersion','incomingMembershipId','items','sourceFingerprint','reviewFingerprint','reviewed','acknowledgedOutstanding','reason']
  WHEN 'accept' THEN ARRAY['expectedVersion','sourceFingerprint','reviewFingerprint','reviewed','acknowledgedOutstanding','reason']
  WHEN 'decline' THEN ARRAY['expectedVersion','sourceFingerprint','reviewed','reason'] WHEN 'withdraw' THEN ARRAY['expectedVersion','sourceFingerprint','reviewed','reason'] END;
 IF keys IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'documented explicit handover command required' USING ERRCODE='22023';END IF;
 IF NOT(p_input ?& keys) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE k<>ALL(keys))
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$' OR(p_input->>'expectedVersion')::integer>=999999999
 THEN RAISE EXCEPTION 'strict handover fields and current version required' USING ERRCODE='22023';END IF;
 IF p_action IN('preview','offer') THEN
  IF jsonb_typeof(p_input->'incomingMembershipId') IS DISTINCT FROM 'string' OR(p_input->>'incomingMembershipId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RAISE EXCEPTION 'explicit incoming member required' USING ERRCODE='22023';END IF;
  PERFORM eogp.handover_items(p_input->'items');
 END IF;
 IF p_action<>'preview' AND(p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p_input->'reason') IS DISTINCT FROM 'string'
  OR length(btrim(p_input->>'reason')) NOT BETWEEN 2 AND 2000 OR(p_input->>'reason')~'[[:cntrl:]]'
  OR jsonb_typeof(p_input->'sourceFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'sourceFingerprint')!~'^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'explicit reviewed handover evidence required' USING ERRCODE='22023';END IF;
 IF p_action IN('offer','accept') AND(p_input->'acknowledgedOutstanding' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p_input->'reviewFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'reviewFingerprint')!~'^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'exact handover review and outstanding-work acknowledgement required' USING ERRCODE='22023';END IF;
END;
$$;
CREATE FUNCTION eogp.handover_offer_document(p_org uuid,p_event uuid,p_head integer,p_outgoing uuid,p_outgoing_name text,p_incoming uuid,p_incoming_name text,p_items jsonb,p_source_fingerprint text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
 SELECT jsonb_build_object('organizationId',p_org,'eventId',p_event,'expectedVersion',p_head,'outgoingMembershipId',p_outgoing,'outgoingName',p_outgoing_name,
  'incomingMembershipId',p_incoming,'incomingName',p_incoming_name,'items',eogp.handover_items(p_items),'sourceFingerprint',p_source_fingerprint);
$$;
CREATE FUNCTION eogp.handover_accept_fingerprint(p_org uuid,p_event uuid,p_id uuid,p_head integer,p_offer integer,p_offer_review text,p_source text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
 SELECT eogp.handover_hash(jsonb_build_object('organizationId',p_org,'eventId',p_event,'handoverId',p_id,'expectedVersion',p_head,'offerVersion',p_offer,
  'offerReviewFingerprint',p_offer_review,'sourceFingerprint',p_source,'action','accept'));
$$;
CREATE FUNCTION eogp.preview_event_handover(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_input jsonb,p_section text DEFAULT 'tasks',p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head eogp.event_handover_revisions;version_now integer;incoming uuid;source jsonb;document jsonb;out_name text;in_name text;
BEGIN
 PERFORM eogp.handover_validate('preview',p_input);PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,true);
 SELECT * INTO head FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;version_now:=coalesce(head.version,0);
 IF version_now IS DISTINCT FROM(p_input->>'expectedVersion')::integer OR head.stage='offered' THEN RAISE EXCEPTION 'review the current handover head; an open offer must be decided or withdrawn' USING ERRCODE='P2841';END IF;
 incoming:=(p_input->>'incomingMembershipId')::uuid;PERFORM eogp.handover_peers(p_org,p_event,p_actor,incoming);
 SELECT u.display_name INTO out_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 SELECT u.display_name INTO in_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=incoming;
 source:=eogp.handover_source(p_org,p_event);
 document:=eogp.handover_offer_document(p_org,p_event,version_now,p_actor,out_name,incoming,in_name,p_input->'items',eogp.handover_hash(source));
 PERFORM eogp.handover_peers(p_org,p_event,p_actor,incoming);PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,true);
 RETURN jsonb_build_object('eventId',p_event,'headVersion',version_now,'document',document,'reviewFingerprint',eogp.handover_hash(document),'source',eogp.handover_source_page(source,p_section,p_offset),'openChecklistCount',(SELECT count(*) FROM jsonb_array_elements(document->'items') item WHERE item->>'state'='open'),'asOf',clock_timestamp());
END;
$$;

CREATE FUNCTION eogp.assert_handover_record(p_org uuid,p_event uuid,p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_handover_revisions;prior eogp.event_handover_revisions;offer eogp.event_handover_revisions;expected_review text;expected_receipt jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'handover tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'recorded handover unavailable' USING ERRCODE='P2842';END IF;
 PERFORM eogp.handover_validate(r.action,r.request);
 IF r.request->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text OR r.stage IS DISTINCT FROM(CASE r.action WHEN 'offer' THEN 'offered' WHEN 'accept' THEN 'accepted' WHEN 'decline' THEN 'declined' WHEN 'withdraw' THEN 'withdrawn' END)
  OR r.reason IS DISTINCT FROM btrim(r.request->>'reason') THEN RAISE EXCEPTION 'recorded handover request meaning differs' USING ERRCODE='P2842';END IF;
 IF r.version>1 THEN
  SELECT * INTO prior FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.version-1;
  IF NOT FOUND OR prior.recorded_at>r.recorded_at THEN RAISE EXCEPTION 'handover revision chain differs' USING ERRCODE='P2842';END IF;
 END IF;
 IF r.action='offer' THEN
  IF r.actor_membership_id<>r.outgoing_membership_id OR r.incoming_membership_id IS DISTINCT FROM(r.request->>'incomingMembershipId')::uuid
   OR r.offer_version<>r.version OR r.checklist_document IS DISTINCT FROM eogp.handover_items(r.request->'items')
   OR eogp.handover_hash(r.source_snapshot) IS DISTINCT FROM r.source_fingerprint OR r.source_snapshot#>>'{event,eventId}' IS DISTINCT FROM p_event::text
   OR r.request->>'sourceFingerprint' IS DISTINCT FROM r.source_fingerprint OR(prior.version IS NOT NULL AND prior.stage='offered')
   OR EXISTS(SELECT 1 FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event AND handover_id=r.handover_id AND version<r.version)
  THEN RAISE EXCEPTION 'recorded offered source/checklist/identity differs' USING ERRCODE='P2842';END IF;
  expected_review:=eogp.handover_hash(eogp.handover_offer_document(p_org,p_event,r.version-1,r.outgoing_membership_id,r.outgoing_name_snapshot,r.incoming_membership_id,r.incoming_name_snapshot,r.checklist_document,r.source_fingerprint));
 ELSE
  SELECT * INTO offer FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.offer_version;
  IF prior.stage IS DISTINCT FROM 'offered' OR prior.handover_id IS DISTINCT FROM r.handover_id OR offer.action IS DISTINCT FROM 'offer' OR offer.handover_id IS DISTINCT FROM r.handover_id
   OR ROW(r.outgoing_membership_id,r.incoming_membership_id,r.outgoing_name_snapshot,r.incoming_name_snapshot,r.source_fingerprint) IS DISTINCT FROM ROW(offer.outgoing_membership_id,offer.incoming_membership_id,offer.outgoing_name_snapshot,offer.incoming_name_snapshot,offer.source_fingerprint)
   OR r.request->>'sourceFingerprint' IS DISTINCT FROM offer.source_fingerprint
   OR(r.action IN('accept','decline') AND r.actor_membership_id<>offer.incoming_membership_id)
  THEN RAISE EXCEPTION 'recorded handover decision identity differs' USING ERRCODE='P2842';END IF;
  PERFORM eogp.assert_handover_record(p_org,p_event,offer.version);
  expected_review:=CASE WHEN r.action='accept' THEN eogp.handover_accept_fingerprint(p_org,p_event,r.handover_id,r.version-1,offer.version,offer.review_fingerprint,offer.source_fingerprint) ELSE offer.review_fingerprint END;
 END IF;
 expected_receipt:=jsonb_build_object('commandId',r.command_id,'eventId',p_event,'handoverId',r.handover_id,'version',r.version,'offerVersion',r.offer_version,'stage',r.stage,
  'outgoingMembershipId',r.outgoing_membership_id,'incomingMembershipId',r.incoming_membership_id,'sourceFingerprint',r.source_fingerprint,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot);
 IF r.review_fingerprint IS DISTINCT FROM expected_review OR(r.action IN('offer','accept') AND r.request->>'reviewFingerprint' IS DISTINCT FROM expected_review) OR r.receipt IS DISTINCT FROM expected_receipt
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id AND actor_kind='membership' AND action='event.handover.'||r.action||'.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt)
  OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.handover.changed.v1' AND aggregate_type='event' AND aggregate_id=p_event AND payload=r.receipt AND idempotency_key='handover:'||r.actor_membership_id::text||':'||r.command_id::text)
 THEN RAISE EXCEPTION 'recorded handover review/receipt/audit/outbox differs' USING ERRCODE='P2842';END IF;
END;
$$;

CREATE FUNCTION eogp.assert_handover_current(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r eogp.event_handover_revisions;offer eogp.event_handover_revisions;
BEGIN
 PERFORM eogp.assert_handover_record(p_org,p_event,p_version);
 SELECT * INTO r FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 IF r.actor_membership_id IS DISTINCT FROM p_actor OR r.staff_session_id IS DISTINCT FROM p_staff OR p_version IS DISTINCT FROM(SELECT max(version) FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event) THEN RAISE EXCEPTION 'current actual handover head/session differs' USING ERRCODE='P2841';END IF;
 PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,r.action IN('offer','accept'));
 IF r.action='withdraw' AND p_actor<>r.outgoing_membership_id THEN PERFORM eogp.assert_staff_event_replay_permission(p_org,NULL,p_actor,'organization.manage');END IF;
 IF r.action IN('offer','accept') THEN
  PERFORM eogp.handover_peers(p_org,p_event,r.outgoing_membership_id,r.incoming_membership_id);
  IF eogp.handover_hash(eogp.handover_source(p_org,p_event)) IS DISTINCT FROM r.source_fingerprint THEN RAISE EXCEPTION 'canonical handover source changed; review a new offer' USING ERRCODE='P2841';END IF;
  PERFORM eogp.handover_peers(p_org,p_event,r.outgoing_membership_id,r.incoming_membership_id);
 END IF;
 PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,r.action IN('offer','accept'));
END;
$$;
CREATE FUNCTION eogp.recover_event_handover(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r eogp.event_handover_revisions;
BEGIN
 PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,false);
 SELECT * INTO r FROM eogp.event_handover_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND OR r.event_id IS DISTINCT FROM p_event OR r.handover_id IS DISTINCT FROM p_id OR r.action IS DISTINCT FROM p_action OR r.request IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'original handover command meaning differs' USING ERRCODE='P2841';END IF;
 PERFORM eogp.assert_handover_record(p_org,p_event,r.version);
 IF r.action='withdraw' AND p_actor<>r.outgoing_membership_id THEN PERFORM eogp.assert_staff_event_replay_permission(p_org,NULL,p_actor,'organization.manage');END IF;
 IF p_current THEN PERFORM eogp.assert_handover_current(p_org,p_actor,p_staff,p_event,r.version);END IF;
 PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,false);RETURN r.receipt;
END;
$$;

CREATE FUNCTION eogp.execute_event_handover(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid,p_command uuid,p_action text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head eogp.event_handover_revisions;offer eogp.event_handover_revisions;version_now integer;incoming uuid;outgoing uuid;out_name text;in_name text;actor_name text;
 source jsonb;items jsonb;review text;fingerprint text;offer_version integer;stage text;preview jsonb;recorded timestamptz;receipt jsonb;
BEGIN
 IF p_id IS NULL OR p_command IS NULL OR p_action IS NULL OR p_action NOT IN('offer','accept','decline','withdraw') THEN RAISE EXCEPTION 'explicit handover identity/action required' USING ERRCODE='22023';END IF;
 PERFORM eogp.handover_validate(p_action,p_input);PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,false);
 IF EXISTS(SELECT 1 FROM eogp.event_handover_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RETURN jsonb_build_object('createdNow',false,'receipt',eogp.recover_event_handover(p_org,p_actor,p_staff,p_event,p_id,p_command,p_action,p_input,false));END IF;
 SELECT * INTO head FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;version_now:=coalesce(head.version,0);
 IF version_now IS DISTINCT FROM(p_input->>'expectedVersion')::integer THEN RAISE EXCEPTION 'handover head changed' USING ERRCODE='P2841';END IF;
 IF p_action='offer' THEN
  IF EXISTS(SELECT 1 FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event AND handover_id=p_id) THEN RAISE EXCEPTION 'handover identities cannot be reused' USING ERRCODE='55000';END IF;
  preview:=eogp.preview_event_handover(p_org,p_actor,p_staff,p_event,p_input-ARRAY['sourceFingerprint','reviewFingerprint','reviewed','acknowledgedOutstanding','reason']);
  IF p_input->>'sourceFingerprint' IS DISTINCT FROM preview#>>'{document,sourceFingerprint}' OR p_input->>'reviewFingerprint' IS DISTINCT FROM preview->>'reviewFingerprint' THEN RAISE EXCEPTION 'review the exact current handover source/participants/checklist' USING ERRCODE='P2841';END IF;
  source:=eogp.handover_source(p_org,p_event);items:=preview#>'{document,items}';fingerprint:=p_input->>'sourceFingerprint';review:=p_input->>'reviewFingerprint';offer_version:=version_now+1;
  outgoing:=p_actor;incoming:=(preview#>>'{document,incomingMembershipId}')::uuid;out_name:=preview#>>'{document,outgoingName}';in_name:=preview#>>'{document,incomingName}';stage:='offered';
 ELSE
  IF head.stage IS DISTINCT FROM 'offered' OR head.handover_id IS DISTINCT FROM p_id OR p_input->>'sourceFingerprint' IS DISTINCT FROM head.source_fingerprint THEN RAISE EXCEPTION 'current named open handover offer required' USING ERRCODE='P2841';END IF;
  PERFORM eogp.assert_handover_record(p_org,p_event,head.version);
  SELECT * INTO offer FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event AND version=head.offer_version;
  outgoing:=offer.outgoing_membership_id;incoming:=offer.incoming_membership_id;out_name:=offer.outgoing_name_snapshot;in_name:=offer.incoming_name_snapshot;offer_version:=offer.version;fingerprint:=offer.source_fingerprint;
  IF p_action IN('accept','decline') AND p_actor<>incoming THEN RAISE EXCEPTION 'only the named incoming coordinator can decide this handover' USING ERRCODE='42501';END IF;
  IF p_action='withdraw' AND p_actor<>outgoing THEN PERFORM eogp.assert_staff_event_replay_permission(p_org,NULL,p_actor,'organization.manage');END IF;
  IF p_action='accept' THEN
   PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,true);PERFORM eogp.handover_peers(p_org,p_event,outgoing,incoming);
   IF eogp.handover_hash(eogp.handover_source(p_org,p_event)) IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'canonical source changed; review a new handover offer' USING ERRCODE='P2841';END IF;
   review:=eogp.handover_accept_fingerprint(p_org,p_event,p_id,version_now,offer.version,offer.review_fingerprint,offer.source_fingerprint);
   IF p_input->>'reviewFingerprint' IS DISTINCT FROM review THEN RAISE EXCEPTION 'review this exact current incoming handover' USING ERRCODE='P2841';END IF;
  ELSE review:=offer.review_fingerprint;END IF;
  stage:=CASE p_action WHEN 'accept' THEN 'accepted' WHEN 'decline' THEN 'declined' ELSE 'withdrawn' END;
 END IF;
 recorded:=clock_timestamp();SELECT u.display_name INTO actor_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'handoverId',p_id,'version',version_now+1,'offerVersion',offer_version,'stage',stage,
  'outgoingMembershipId',outgoing,'incomingMembershipId',incoming,'sourceFingerprint',fingerprint,'recordedAt',recorded,'recordedByName',actor_name);
 SET CONSTRAINTS handover_complete DEFERRED;
 INSERT INTO eogp.event_handover_revisions VALUES(p_org,p_event,version_now+1,CASE WHEN version_now>0 THEN version_now END,p_id,offer_version,p_action,stage,outgoing,incoming,out_name,in_name,source,items,fingerprint,review,p_actor,p_staff,p_command,actor_name,btrim(p_input->>'reason'),recorded,p_input,receipt);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata) VALUES(p_org,p_org,p_actor,'membership','event.handover.'||p_action||'.v1','event',p_event,receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key) VALUES(p_org,'event.handover.changed.v1','event',p_event,receipt,'handover:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;PERFORM eogp.assert_handover_current(p_org,p_actor,p_staff,p_event,version_now+1);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END;
$$;
CREATE FUNCTION eogp.check_handover_complete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM eogp.assert_handover_current(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id,NEW.event_id,NEW.version);RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER handover_complete AFTER INSERT ON eogp.event_handover_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_handover_complete();


CREATE FUNCTION eogp.handover_summary(p_row eogp.event_handover_revisions) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('handoverId',p_row.handover_id,'version',p_row.version,'offerVersion',p_row.offer_version,'stage',p_row.stage,
  'outgoingMembershipId',p_row.outgoing_membership_id,'incomingMembershipId',p_row.incoming_membership_id,'outgoingName',p_row.outgoing_name_snapshot,'incomingName',p_row.incoming_name_snapshot,
  'sourceFingerprint',p_row.source_fingerprint,'recordedAt',p_row.recorded_at,'recordedByName',p_row.actor_name_snapshot);
$$;
CREATE FUNCTION eogp.read_event_handovers(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE ev eogp.events;head eogp.event_handover_revisions;r eogp.event_handover_revisions;items jsonb:='[]';more boolean:=false;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded handover page required' USING ERRCODE='22023';END IF;
 PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,false);SELECT * INTO ev FROM eogp.events WHERE organization_id=p_org AND id=p_event;
 SELECT * INTO head FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;
 FOR r IN SELECT * FROM(SELECT DISTINCT ON(handover_id) * FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY handover_id,version DESC) latest ORDER BY version DESC OFFSET p_offset LIMIT 51 LOOP
  IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  PERFORM eogp.assert_handover_record(p_org,p_event,r.version);items:=items||jsonb_build_array(eogp.handover_summary(r));
 END LOOP;
 PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('eventId',p_event,'title',ev.title,'timezone',ev.timezone_name,'eventStatus',ev.status,'headVersion',coalesce(head.version,0),
  'readOnly',ev.status IN('cancelled','archived'),'canOffer',ev.status NOT IN('cancelled','archived') AND head.stage IS DISTINCT FROM 'offered',
  'openOffer',CASE WHEN head.stage='offered' THEN eogp.handover_summary(head) END,'handovers',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.read_event_handover(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid,p_section text DEFAULT 'tasks',p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_handover_revisions;offer eogp.event_handover_revisions;current_source jsonb;unavailable text;current_fingerprint text;source_changed boolean;
 qualified boolean:=false;administrator boolean:=false;writable boolean;can_accept boolean;history jsonb;actor_after boolean;
BEGIN
 PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,false);
 SELECT * INTO r FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event AND handover_id=p_id ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'handover unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_handover_record(p_org,p_event,r.version);SELECT * INTO offer FROM eogp.event_handover_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.offer_version;
 BEGIN current_source:=eogp.handover_source(p_org,p_event);current_fingerprint:=eogp.handover_hash(current_source);
 EXCEPTION WHEN SQLSTATE 'P2843' THEN unavailable:='source_limit';END;
 source_changed:=current_fingerprint IS DISTINCT FROM offer.source_fingerprint;
 IF r.stage='offered' THEN
  BEGIN PERFORM eogp.handover_peers(p_org,p_event,r.outgoing_membership_id,r.incoming_membership_id);qualified:=true;EXCEPTION WHEN insufficient_privilege THEN qualified:=false;END;
  BEGIN PERFORM eogp.assert_staff_event_replay_permission(p_org,NULL,p_actor,'organization.manage');administrator:=true;EXCEPTION WHEN insufficient_privilege THEN administrator:=false;END;
 END IF;
 writable:=(SELECT status NOT IN('cancelled','archived') FROM eogp.events WHERE organization_id=p_org AND id=p_event);
 IF r.stage='offered' THEN BEGIN PERFORM eogp.handover_peers(p_org,p_event,r.outgoing_membership_id,r.incoming_membership_id);qualified:=true;EXCEPTION WHEN insufficient_privilege THEN qualified:=false;END;END IF;
 can_accept:=r.stage='offered' AND p_actor=r.incoming_membership_id AND qualified AND writable AND NOT source_changed;
 SELECT coalesce(jsonb_agg(eogp.handover_summary(h)||jsonb_build_object('action',h.action,'reason',h.reason) ORDER BY h.version),'[]') INTO history FROM eogp.event_handover_revisions h WHERE h.organization_id=p_org AND h.event_id=p_event AND h.handover_id=p_id;
 PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,false);
 RETURN eogp.handover_summary(r)||jsonb_build_object('items',offer.checklist_document,'openChecklistCount',(SELECT count(*) FROM jsonb_array_elements(offer.checklist_document) item WHERE item->>'state'='open'),
  'source',eogp.handover_source_page(offer.source_snapshot,p_section,p_offset),'sourceChanged',source_changed,'currentSourceFingerprint',current_fingerprint,'currentSourceUnavailable',unavailable,
  'participantsQualified',qualified,'canAccept',can_accept,'canDecline',r.stage='offered' AND p_actor=r.incoming_membership_id,
  'canWithdraw',r.stage='offered' AND(p_actor=r.outgoing_membership_id OR administrator),
  'acceptFingerprint',CASE WHEN can_accept THEN eogp.handover_accept_fingerprint(p_org,p_event,p_id,r.version,offer.version,offer.review_fingerprint,offer.source_fingerprint) END,'history',history,'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.list_event_handover_members(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_q text DEFAULT '',p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE candidate record;item jsonb;items jsonb:='[]';seen integer:=0;more boolean:=false;
BEGIN
 IF p_q IS NULL OR length(p_q)>100 OR p_q~'[[:cntrl:]]' OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded handover member lookup required' USING ERRCODE='22023';END IF;
 PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,false);
 FOR candidate IN SELECT m.id,u.display_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
  WHERE m.organization_id=p_org AND m.status='active' AND u.status='active' AND m.id<>p_actor AND u.display_name ILIKE '%'||p_q||'%'
   AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['event.manage','task.assign']) required(code) WHERE NOT EXISTS(
    SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=p_org AND g.membership_id=m.id AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code=required.code
     AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event)))) ORDER BY u.display_name,m.id LOOP
  BEGIN PERFORM eogp.handover_peers(p_org,p_event,p_actor,candidate.id);EXCEPTION WHEN insufficient_privilege THEN CONTINUE;END;
  seen:=seen+1;IF seen<=p_offset THEN CONTINUE;END IF;IF jsonb_array_length(items)=50 THEN more:=true;EXIT;END IF;
  items:=items||jsonb_build_array(jsonb_build_object('membershipId',candidate.id,'displayName',candidate.display_name));
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
  BEGIN PERFORM eogp.handover_peers(p_org,p_event,p_actor,(item->>'membershipId')::uuid);
  EXCEPTION WHEN insufficient_privilege THEN RAISE EXCEPTION 'handover member qualifications changed during lookup' USING ERRCODE='P2841';END;
 END LOOP;
 PERFORM eogp.handover_actor(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('members',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
END;
$$;

DO $$ DECLARE routine record;BEGIN
 FOR routine IN SELECT oid::regprocedure::text signature FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND proname IN('handover_hash','handover_actor','handover_items','handover_peers','handover_source','handover_source_page','handover_validate','handover_offer_document','handover_accept_fingerprint','preview_event_handover','assert_handover_record','assert_handover_current','recover_event_handover','execute_event_handover','check_handover_complete','handover_summary','read_event_handovers','read_event_handover','list_event_handover_members') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine.signature);
 END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION eogp.preview_event_handover(uuid,uuid,uuid,uuid,jsonb,text,integer),eogp.execute_event_handover(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.recover_event_handover(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),eogp.read_event_handovers(uuid,uuid,uuid,uuid,integer),eogp.read_event_handover(uuid,uuid,uuid,uuid,uuid,text,integer),eogp.list_event_handover_members(uuid,uuid,uuid,uuid,text,integer) TO eventor_runtime;
