-- ADR0085: manual placement uses confirmed copied capacity, never drawn numbers.
-- Published migrations1–267 remain unchanged. Helpers are private; command grants
-- and the canonical revision workflow are added in this same forward migration.

CREATE FUNCTION eogp.manual_allocation_targets(
 p_projection jsonb,p_bindings jsonb,p_mode text,p_room uuid,p_room_label text
) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE objects jsonb; limits jsonb; result jsonb:='[]'; lim jsonb; obj jsonb;
 ancestor jsonb; cursor_id text; next_id text; counted text[]; visited text[];
 zones text[]; tables text[]; ambiguous boolean; binding text;
 object_map jsonb; limit_map jsonb; binding_map jsonb;
BEGIN
 IF p_room IS NULL OR p_mode IS NULL OR p_mode NOT IN('zone','precise_position','capacity_pool')
  OR p_projection->>'schemaVersion' IS DISTINCT FROM '1'
  OR jsonb_typeof(p_projection->'capacity'->'limits') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_bindings) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'invalid confirmed allocation projection' USING ERRCODE='22023';END IF;
 IF coalesce(p_projection->'document','null'::jsonb)='null'::jsonb THEN
  IF p_mode='zone' THEN RETURN jsonb_build_array(jsonb_build_object(
   'targetId','room','snapshotObjectId',NULL,'kind','room','label',p_room_label,'number','',
   'capacity',p_projection->'capacity'->'overallCapacity','countingLimitIds','[]'::jsonb,
   'scopes',jsonb_build_object('room',p_room,'zone',NULL,'table',NULL),'blockedReason',NULL));END IF;
  RETURN result;
 END IF;
 objects:=p_projection->'document'->'objects';limits:=p_projection->'capacity'->'limits';
 IF jsonb_typeof(objects) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'invalid copied allocation objects' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_object_agg(value->>'id',value),'{}') INTO object_map FROM jsonb_array_elements(objects);
 SELECT coalesce(jsonb_object_agg(value->>'objectId',value),'{}') INTO limit_map FROM jsonb_array_elements(limits);
 SELECT coalesce(jsonb_object_agg(value->>'nativeObjectId',value->'snapshotObjectId'),'{}') INTO binding_map FROM jsonb_array_elements(p_bindings);
 FOR lim IN SELECT value FROM jsonb_array_elements(limits) LOOP
  obj:=object_map->(lim->>'objectId');
  IF obj IS NULL THEN RAISE EXCEPTION 'confirmed capacity object is missing' USING ERRCODE='22023';END IF;
  IF NOT ((p_mode='zone' AND obj->>'kind' IN('region','row','row_segment','table'))
    OR(p_mode='precise_position' AND obj->>'kind' IN('seat','floor_position'))
    OR(p_mode='capacity_pool' AND obj->>'kind'='capacity_pool')) THEN CONTINUE;END IF;
  counted:=ARRAY[]::text[];cursor_id:=lim->>'objectId';
  WHILE cursor_id IS NOT NULL LOOP
   IF cursor_id=ANY(counted) THEN RAISE EXCEPTION 'cyclic capacity inclusion' USING ERRCODE='22023';END IF;
   counted:=array_append(counted,cursor_id);
   IF NOT limit_map ? cursor_id THEN RAISE EXCEPTION 'missing explicit capacity inclusion' USING ERRCODE='22023';END IF;
   next_id:=limit_map->cursor_id->>'includedInObjectId';
   cursor_id:=next_id;
  END LOOP;
  visited:=ARRAY[]::text[];zones:=ARRAY[]::text[];tables:=ARRAY[]::text[];
  ambiguous:=false;ancestor:=obj;
  LOOP
   cursor_id:=ancestor->>'id';
   IF cursor_id IS NULL OR cursor_id=ANY(visited) THEN RAISE EXCEPTION 'invalid native parent chain' USING ERRCODE='22023';END IF;
   visited:=array_append(visited,cursor_id);
   IF ancestor->>'kind'='region' THEN zones:=array_append(zones,cursor_id);END IF;
   IF ancestor->>'kind'='table' THEN tables:=array_append(tables,cursor_id);END IF;
   IF limit_map ? cursor_id
    AND NOT cursor_id=ANY(counted) THEN ambiguous:=true;END IF;
   next_id:=ancestor->>'parentId';EXIT WHEN next_id IS NULL;
   ancestor:=object_map->next_id;
   IF ancestor IS NULL THEN RAISE EXCEPTION 'missing native parent' USING ERRCODE='22023';END IF;
  END LOOP;
  binding:=binding_map->>(obj->>'id');
  IF binding IS NULL THEN RAISE EXCEPTION 'missing canonical copied target' USING ERRCODE='22023';END IF;
  result:=result||jsonb_build_array(jsonb_build_object(
   'targetId',obj->>'id','snapshotObjectId',binding,'kind',obj->>'kind','label',obj->>'label','number',obj->>'number',
   'capacity',lim->'capacity','countingLimitIds',to_jsonb(counted),
   'scopes',jsonb_build_object('room',p_room,'zone',CASE WHEN cardinality(zones)=1 THEN zones[1] END,
    'table',CASE WHEN cardinality(tables)=1 THEN tables[1] END),
   'blockedReason',CASE WHEN ambiguous THEN 'capacity_ancestry' END));
 END LOOP;
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.manual_allocation_targets(jsonb,jsonb,text,uuid,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.analyze_manual_allocation(p_model jsonb,p_assignments jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE placements jsonb; issues jsonb:='[]'; item jsonb; guest jsonb; target jsonb;
 rule jsonb; protected jsonb; limit_row jsonb; occupied integer; ceiling integer;
 unassigned jsonb; usage jsonb:='[]'; missing_scope boolean; violated boolean; severity text;
 roster_map jsonb; target_map jsonb; assigned_map jsonb; counts_map jsonb;group_fact jsonb;scope_name text;scope_count integer;placed_count integer;
BEGIN
 IF jsonb_typeof(p_assignments) IS DISTINCT FROM 'array' OR jsonb_array_length(p_assignments)>5000 THEN
  RAISE EXCEPTION 'at most5000 explicit guest placements are supported' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_assignments) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT item ?& ARRAY['participationId','targetId']
   OR (SELECT count(*) FROM jsonb_object_keys(item))<>2 OR jsonb_typeof(item->'participationId')<>'string'
   OR jsonb_typeof(item->'targetId')<>'string' OR item->>'participationId' !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN
   RAISE EXCEPTION 'invalid explicit guest placement' USING ERRCODE='22023';END IF;
 END LOOP;
 SELECT coalesce(jsonb_agg(jsonb_build_object('participationId',lower(value->>'participationId'),
  'targetId',lower(value->>'targetId')) ORDER BY lower(value->>'participationId')),'[]')
 INTO placements FROM jsonb_array_elements(p_assignments);
 IF (SELECT count(*) FROM jsonb_array_elements(placements))<>(SELECT count(DISTINCT value->>'participationId') FROM jsonb_array_elements(placements)) THEN
  RAISE EXCEPTION 'place each guest at most once' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_object_agg(value->>'participationId',value),'{}') INTO roster_map FROM jsonb_array_elements(p_model->'roster');
 SELECT coalesce(jsonb_object_agg(value->>'targetId',value),'{}') INTO target_map FROM jsonb_array_elements(p_model->'targets');
 SELECT coalesce(jsonb_object_agg(value->>'participationId',value->'targetId'),'{}') INTO assigned_map FROM jsonb_array_elements(placements);
 FOR item IN SELECT value FROM jsonb_array_elements(placements) LOOP
  guest:=roster_map->(item->>'participationId');target:=target_map->(item->>'targetId');
  IF guest IS NULL OR guest->>'status'<>'eligible' THEN
   issues:=issues||jsonb_build_array(jsonb_build_object('severity','error','code','guest_ineligible','participationId',item->>'participationId'));END IF;
  IF target IS NULL THEN
   issues:=issues||jsonb_build_array(jsonb_build_object('severity','error','code','target_unavailable','participationId',item->>'participationId','targetId',item->>'targetId'));
  ELSIF target->>'blockedReason' IS NOT NULL THEN
   issues:=issues||jsonb_build_array(jsonb_build_object('severity','error','code',target->>'blockedReason','targetId',item->>'targetId'));END IF;
  IF (p_model->'blockedGuestIds') ? (item->>'participationId') THEN
   issues:=issues||jsonb_build_array(jsonb_build_object('severity','error','code','overlapping_guest','participationId',item->>'participationId'));END IF;
 END LOOP;
 IF coalesce((p_model->>'overlappingRoom')::boolean,false) AND jsonb_array_length(placements)>0 THEN
  issues:=issues||jsonb_build_array(jsonb_build_object('severity','error','code','overlapping_room'));END IF;
 occupied:=jsonb_array_length(placements);ceiling:=(p_model->'source'->'projection'->'capacity'->>'overallCapacity')::integer;
 IF occupied>ceiling THEN issues:=issues||jsonb_build_array(jsonb_build_object('severity','error','code','overall_capacity'));END IF;
 SELECT coalesce(jsonb_object_agg(object_id,occupants),'{}') INTO counts_map FROM(
  SELECT chain.object_id,count(*) occupants FROM jsonb_array_elements(placements) placement
   CROSS JOIN LATERAL jsonb_array_elements_text(target_map->(placement.value->>'targetId')->'countingLimitIds') chain(object_id)
  GROUP BY chain.object_id) counted;
 FOR limit_row IN SELECT value FROM jsonb_array_elements(p_model->'source'->'projection'->'capacity'->'limits') LOOP
  occupied:=coalesce((counts_map->>(limit_row->>'objectId'))::integer,0);
  usage:=usage||jsonb_build_array(jsonb_build_object('objectId',limit_row->>'objectId','count',occupied,'capacity',limit_row->'capacity'));
  IF occupied>(limit_row->>'capacity')::integer THEN
   issues:=issues||jsonb_build_array(jsonb_build_object('severity','error','code','target_capacity','limitId',limit_row->>'objectId'));END IF;
 END LOOP;
 FOR protected IN SELECT value FROM jsonb_array_elements(p_model->'locks') LOOP
  IF assigned_map->>(protected->>'participationId') IS DISTINCT FROM protected->>'targetId' THEN
   issues:=issues||jsonb_build_array(jsonb_build_object('severity','error','code','locked_placement','participationId',protected->>'participationId'));END IF;
 END LOOP;
 FOR rule IN SELECT value FROM jsonb_array_elements(p_model->'rules') LOOP
  severity:=CASE WHEN rule->>'priority'='required' THEN 'error' ELSE 'warning' END;
  -- The first manual workflow does not invent inherited group membership.
  -- An affected rule with unrepresented parent membership needs correction.
  WITH RECURSIVE ancestry AS (
   SELECT value->>'groupId' child,value->>'parentGroupId' parent,ARRAY[value->>'groupId'] seen
    FROM jsonb_array_elements(coalesce(p_model->'groups','[]'))
   UNION ALL SELECT a.child,g.value->>'parentGroupId',a.seen||(g.value->>'groupId') FROM ancestry a
    JOIN jsonb_array_elements(coalesce(p_model->'groups','[]')) g ON g.value->>'groupId'=a.parent
    WHERE a.parent IS NOT NULL AND NOT a.parent=ANY(a.seen)
  ) SELECT EXISTS(SELECT 1 FROM ancestry a JOIN jsonb_array_elements(p_model->'roster') person ON(person.value->'groupIds') ? a.child
   JOIN jsonb_array_elements(placements) placed ON placed.value->>'participationId'=person.value->>'participationId'
   WHERE a.parent IN(rule->>'firstGroupId',rule->>'secondGroupId') AND NOT ((person.value->'groupIds') ? a.parent)) INTO violated;
  IF violated THEN
   issues:=issues||jsonb_build_array(jsonb_build_object('severity',severity,'code','group_hierarchy_unavailable','ruleId',rule->>'ruleId'));
  END IF;
  -- Only explicit active group membership and the represented spatial scope
  -- participate. Unassigned guests gain no implied target; no notes/VIP inference.
  WITH placed AS MATERIALIZED (
   SELECT candidate.value->'scopes'->>(rule->>'scope') scope,person.value->'groupIds' groups
   FROM jsonb_array_elements(placements) placement
   JOIN jsonb_array_elements(p_model->'roster') person ON person.value->>'participationId'=placement.value->>'participationId'
   JOIN jsonb_array_elements(p_model->'targets') candidate ON candidate.value->>'targetId'=placement.value->>'targetId'
  ), first_scopes AS (SELECT DISTINCT scope FROM placed WHERE groups ? (rule->>'firstGroupId')),
   second_scopes AS (SELECT DISTINCT scope FROM placed WHERE groups ? (rule->>'secondGroupId'))
  SELECT EXISTS(SELECT 1 FROM first_scopes) AND EXISTS(SELECT 1 FROM second_scopes)
    AND(EXISTS(SELECT 1 FROM first_scopes WHERE scope IS NULL) OR EXISTS(SELECT 1 FROM second_scopes WHERE scope IS NULL)),
   EXISTS(SELECT 1 FROM first_scopes) AND EXISTS(SELECT 1 FROM second_scopes) AND CASE WHEN rule->>'condition'='together'
    THEN (SELECT count(*) FROM(SELECT scope FROM first_scopes UNION SELECT scope FROM second_scopes) distinct_scopes WHERE scope IS NOT NULL)>1
    ELSE EXISTS(SELECT 1 FROM first_scopes JOIN second_scopes USING(scope)) END
   INTO missing_scope,violated;
  IF missing_scope OR violated THEN issues:=issues||jsonb_build_array(jsonb_build_object('severity',severity,
   'code',CASE WHEN missing_scope THEN 'rule_scope_unavailable' ELSE 'placement_rule' END,'ruleId',rule->>'ruleId'));END IF;
 END LOOP;
 FOR group_fact IN SELECT value FROM jsonb_array_elements(coalesce(p_model->'groups','[]')) WHERE value->>'placementPreference' IS NOT NULL LOOP
  scope_name:=CASE group_fact->>'placementPreference' WHEN 'same_table' THEN 'table' WHEN 'same_zone' THEN 'zone' END;
  SELECT count(*),count(DISTINCT target_map->(placement.value->>'targetId')->'scopes'->>scope_name),
   coalesce(bool_or(target_map->(placement.value->>'targetId')->'scopes'->>scope_name IS NULL),false)
   INTO placed_count,scope_count,missing_scope FROM jsonb_array_elements(placements) placement
   WHERE (roster_map->(placement.value->>'participationId')->'groupIds') ? (group_fact->>'groupId');
  IF placed_count>1 AND(scope_name IS NULL OR missing_scope OR scope_count>1) THEN
   issues:=issues||jsonb_build_array(jsonb_build_object('severity','warning','code',CASE WHEN scope_name IS NULL THEN 'group_preference_unmodeled' ELSE 'group_preference' END,'groupId',group_fact->>'groupId'));
  END IF;
 END LOOP;
 SELECT coalesce(jsonb_agg(person.value-'rootPersonId' ORDER BY person.value->>'participationId'),'[]') INTO unassigned
  FROM jsonb_array_elements(p_model->'roster') person WHERE person.value->>'status'='eligible'
   AND NOT assigned_map ? (person.value->>'participationId');
 RETURN jsonb_build_object('valid',NOT EXISTS(SELECT 1 FROM jsonb_array_elements(issues) WHERE value->>'severity'='error'),
  'assignments',placements,'issues',issues,'unassigned',unassigned,'usage',jsonb_build_object(
   'overall',jsonb_build_object('count',jsonb_array_length(placements),'capacity',ceiling),'limits',usage));
END;
$$;
REVOKE ALL ON FUNCTION eogp.analyze_manual_allocation(jsonb,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Canonical allocation tables continue to own revisions, placements and locks.
-- These private rows retain actual-session command/review provenance only.
ALTER TABLE eogp.event_allocation_revisions ADD COLUMN manual_workflow_version smallint CHECK(manual_workflow_version=1);
ALTER TABLE eogp.event_allocations ADD COLUMN manual_workflow_version smallint CHECK(manual_workflow_version=1);
CREATE TABLE eogp.event_manual_allocation_commands (
 organization_id uuid NOT NULL,actor_membership_id uuid NOT NULL,command_id uuid NOT NULL,
 staff_session_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid,
 kind text NOT NULL CHECK(kind IN('seating.enable','draft.save','plan.publish','draft.discard','plan.withdraw','placement.lock','placement.unlock')),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 receipt jsonb CHECK(jsonb_typeof(receipt)='object'),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),finished_at timestamptz,
 PRIMARY KEY(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 CHECK((kind='seating.enable')=(session_id IS NULL)),CHECK((finished_at IS NULL)=(receipt IS NULL)),
 CHECK(finished_at IS NULL OR finished_at>=created_at)
);
CREATE TABLE eogp.event_manual_allocation_reviews (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid NOT NULL,review_id uuid NOT NULL DEFAULT gen_random_uuid(),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,draft_revision_id uuid NOT NULL,expected_published_revision_id uuid,
 context_hash text NOT NULL CHECK(context_hash ~ '^[a-f0-9]{64}$'),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),analysis jsonb NOT NULL CHECK(jsonb_typeof(analysis)='object'),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,review_id),UNIQUE(organization_id,event_id,session_id,review_id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,event_id,session_id,draft_revision_id) REFERENCES eogp.event_allocation_revisions(organization_id,event_id,session_id,id),
 FOREIGN KEY(organization_id,event_id,session_id,expected_published_revision_id) REFERENCES eogp.event_allocation_revisions(organization_id,event_id,session_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
CREATE TABLE eogp.event_manual_allocation_metadata (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid NOT NULL,revision_id uuid NOT NULL,
 source_approval_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN('draft','published')),
 context_hash text NOT NULL CHECK(context_hash ~ '^[a-f0-9]{64}$'),
 command_id uuid NOT NULL,actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,actor_name_snapshot text NOT NULL,
 review_id uuid,sealed_at timestamptz,
 PRIMARY KEY(organization_id,revision_id),UNIQUE(organization_id,event_id,session_id,revision_id),UNIQUE(organization_id,review_id),
 UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,session_id,revision_id) REFERENCES eogp.event_allocation_revisions(organization_id,event_id,session_id,id),
 FOREIGN KEY(organization_id,event_id,session_id,source_approval_id) REFERENCES eogp.event_native_plan_approvals(organization_id,event_id,session_id,id),
 FOREIGN KEY(organization_id,event_id,session_id,review_id) REFERENCES eogp.event_manual_allocation_reviews(organization_id,event_id,session_id,review_id),
 FOREIGN KEY(organization_id,actor_membership_id,command_id) REFERENCES eogp.event_manual_allocation_commands(organization_id,actor_membership_id,command_id),
 CHECK((kind='published')=(review_id IS NOT NULL))
);
ALTER TABLE eogp.event_manual_allocation_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_manual_allocation_commands FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_manual_allocation_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_manual_allocation_reviews FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_manual_allocation_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_manual_allocation_metadata FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_manual_commands ON eogp.event_manual_allocation_commands
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY tenant_manual_reviews ON eogp.event_manual_allocation_reviews
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY tenant_manual_metadata ON eogp.event_manual_allocation_metadata
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.event_manual_allocation_commands,eogp.event_manual_allocation_reviews,eogp.event_manual_allocation_metadata
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_manual_allocation_session(p_org uuid,p_actor uuid,p_staff_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_org IS NULL OR p_actor IS NULL OR p_staff_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'actual allocation actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:manual-allocation:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_staff_session AND s.organization_id=p_org AND s.membership_id=p_actor
   AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u FOR NO KEY UPDATE OF o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active allocation session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_staff_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active allocation session required' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_staff_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active') THEN
  RAISE EXCEPTION 'allocation session expired during a wait' USING ERRCODE='42501';END IF;
END;
$$;
CREATE FUNCTION eogp.assert_manual_allocation_actor(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM eogp.assert_manual_allocation_session(p_org,p_actor,p_staff_session);
 IF p_event IS NULL THEN RAISE EXCEPTION 'event scope required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'allocation.manage');
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'guest.read');
 IF (SELECT count(DISTINCT rp.permission_code) FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL
   AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
   AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event))
   AND rp.permission_code IN('allocation.manage','guest.read'))<>2 THEN
  RAISE EXCEPTION 'current allocation and guest-read authority required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_manual_allocation_session(p_org,p_actor,p_staff_session);
END;
$$;
CREATE FUNCTION eogp.manual_allocation_person_root(p_org uuid,p_person uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE current_id uuid:=p_person;next_id uuid;seen uuid[]:=ARRAY[]::uuid[];
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'allocation tenant required' USING ERRCODE='42501';END IF;
 LOOP
  IF current_id IS NULL OR current_id=ANY(seen) THEN RAISE EXCEPTION 'unsupported identity chain' USING ERRCODE='P2682';END IF;
  seen:=array_append(seen,current_id);
  SELECT merged_into_person_id INTO next_id FROM eogp.persons WHERE organization_id=p_org AND id=current_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'allocation identity unavailable' USING ERRCODE='P2682';END IF;
  IF next_id IS NULL THEN RETURN current_id;END IF;current_id:=next_id;
 END LOOP;
END;
$$;
CREATE FUNCTION eogp.build_manual_allocation_model(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_operational boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE event_row eogp.events;session_row eogp.event_sessions;approval eogp.event_native_plan_approvals;
 proposal jsonb;bindings jsonb;targets jsonb;roster jsonb;rules jsonb;locks jsonb;modules jsonb;result jsonb;groups jsonb;lock_history_hash text;
 seating boolean;registry boolean;source_current boolean:=true;block text;overlap boolean:=false;blocked_guests jsonb:='[]';
BEGIN
 IF p_operational IS NULL THEN RAISE EXCEPTION 'explicit allocation intent required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);
 -- Serialize new manual heads, then lock affected event/session contexts in
 -- identifier order. Concurrent schedule edits cannot change overlap facts.
 PERFORM 1 FROM eogp.events e WHERE e.organization_id=p_org AND(e.id=p_event OR EXISTS(
  SELECT 1 FROM eogp.event_allocation_revisions r WHERE r.organization_id=p_org AND r.event_id=e.id AND r.state='published')) ORDER BY e.id FOR UPDATE;
 PERFORM 1 FROM eogp.event_sessions s WHERE s.organization_id=p_org AND((s.event_id=p_event AND s.id=p_event_session) OR EXISTS(
  SELECT 1 FROM eogp.event_allocation_revisions r WHERE r.organization_id=p_org AND r.event_id=s.event_id AND r.session_id=s.id AND r.state='published')) ORDER BY s.event_id,s.id FOR UPDATE;
 SELECT * INTO event_row FROM eogp.events WHERE organization_id=p_org AND id=p_event;
 SELECT * INTO session_row FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_event AND id=p_event_session;
 IF event_row.id IS NULL OR session_row.id IS NULL THEN RAISE EXCEPTION 'allocation session unavailable' USING ERRCODE='P0002';END IF;
 PERFORM 1 FROM eogp.event_capability_sets WHERE organization_id=p_org AND event_id=p_event ORDER BY id FOR UPDATE;
 PERFORM 1 FROM eogp.event_capability_revisions r JOIN eogp.event_capability_sets s
  ON s.organization_id=r.organization_id AND s.id=r.capability_set_id WHERE s.organization_id=p_org AND s.event_id=p_event ORDER BY r.id FOR SHARE OF r;
 PERFORM 1 FROM eogp.event_capability_overrides WHERE organization_id=p_org AND event_id=p_event ORDER BY id FOR UPDATE;
 SELECT coalesce(bool_or(enabled) FILTER(WHERE capability_code='seating'),false),coalesce(bool_or(enabled) FILTER(WHERE capability_code='guest_registry'),false)
  INTO seating,registry FROM eogp.event_capability_overrides WHERE organization_id=p_org AND event_id=p_event;
 modules:=jsonb_build_object('sets',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'revision',current_revision_number) ORDER BY id),'[]') FROM eogp.event_capability_sets WHERE organization_id=p_org AND event_id=p_event),
  'revisions',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'setId',r.capability_set_id,'revision',r.revision_number,'state',r.state,'capabilities',r.capabilities) ORDER BY r.id),'[]') FROM eogp.event_capability_revisions r JOIN eogp.event_capability_sets s ON s.organization_id=r.organization_id AND s.id=r.capability_set_id WHERE s.organization_id=p_org AND s.event_id=p_event),
  'overrides',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',capability_code,'enabled',enabled,
   'changedAt',to_char(changed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) ORDER BY capability_code),'[]') FROM eogp.event_capability_overrides WHERE organization_id=p_org AND event_id=p_event));
 IF NOT registry THEN block:='guest_registry_disabled';ELSIF NOT seating THEN block:='seating_disabled';
 ELSIF event_row.status NOT IN('draft','planned','scheduled','active') OR session_row.status NOT IN('planned','scheduled','active') THEN block:='closed_context';
 ELSIF session_row.starts_at IS NULL OR session_row.ends_at IS NULL THEN block:='incomplete_schedule';END IF;
 IF EXISTS(SELECT 1 FROM eogp.event_allocation_revisions r WHERE r.organization_id=p_org AND r.event_id=p_event AND r.session_id=p_event_session
   AND r.state NOT IN('superseded','withdrawn') AND NOT EXISTS(SELECT 1 FROM eogp.event_manual_allocation_metadata m WHERE m.organization_id=p_org AND m.revision_id=r.id))
  OR EXISTS(SELECT 1 FROM eogp.event_allocation_runs WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND status IN('queued','running'))
  OR EXISTS(SELECT 1 FROM eogp.event_session_spaces b WHERE b.organization_id=p_org AND b.event_id=p_event AND b.session_id=p_event_session
   AND NOT EXISTS(SELECT 1 FROM eogp.event_native_plan_approvals a WHERE a.organization_id=p_org AND a.binding_id=b.id)) THEN block:='legacy_allocation';END IF;
 SELECT * INTO approval FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session ORDER BY plan_version DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'adopt a reviewed internal event plan first' USING ERRCODE='P2682';END IF;
 PERFORM 1 FROM eogp.venue_snapshot_shares shared JOIN eogp.venue_space_revisions r
  ON r.organization_id=shared.organization_id AND r.id=shared.venue_space_revision_id
  WHERE shared.organization_id=p_org AND r.venue_space_id=approval.space_id AND shared.event_owner_organization_id<>p_org AND shared.status='active'
  ORDER BY shared.id FOR SHARE OF shared;
 IF FOUND THEN block:='external_shared_plan';END IF;
 BEGIN PERFORM eogp.assert_native_event_plan_usable(p_org,approval.snapshot_id);
 EXCEPTION WHEN SQLSTATE 'P2671' THEN source_current:=false;block:='source_unusable';END;
 IF p_operational AND block IS NOT NULL THEN RAISE EXCEPTION 'allocation context is not operational: %',block USING ERRCODE='P2681';END IF;
 proposal:=eogp.read_native_event_plan_proof_proposal(p_org,approval.id);
 SELECT coalesce(jsonb_agg(jsonb_build_object('nativeObjectId',object_snapshot->>'id','snapshotObjectId',id) ORDER BY id),'[]')
  INTO bindings FROM eogp.event_venue_snapshot_objects WHERE organization_id=p_org AND snapshot_id=approval.snapshot_id;
 targets:=eogp.manual_allocation_targets(proposal->'projection',bindings,approval.allocation_mode,approval.space_id,proposal->'source'->>'spaceName');
 PERFORM 1 FROM eogp.event_participations WHERE organization_id=p_org AND event_id=p_event ORDER BY id FOR SHARE;
 PERFORM 1 FROM eogp.guest_groups WHERE organization_id=p_org AND event_id=p_event ORDER BY id FOR UPDATE;
 PERFORM 1 FROM eogp.guest_group_memberships WHERE organization_id=p_org AND event_id=p_event ORDER BY group_id,participation_id FOR SHARE;
 PERFORM 1 FROM eogp.guest_group_placement_rules WHERE organization_id=p_org AND event_id=p_event ORDER BY id FOR SHARE;
 IF (SELECT count(*) FROM eogp.event_participations WHERE organization_id=p_org AND event_id=p_event)>5000
  OR(SELECT count(*) FROM eogp.guest_group_placement_rules WHERE organization_id=p_org AND event_id=p_event AND retired_at IS NULL)>200 THEN
  RAISE EXCEPTION 'initial manual workspace supports5000 roster records and200 active rules' USING ERRCODE='P2682';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('participationId',g.id,'participationCode',g.participation_code,'displayName',g.display_name,'status',g.status,'revision',g.revision,
  'rootPersonId',eogp.manual_allocation_person_root(p_org,p.person_id),
  'groupIds',(SELECT coalesce(jsonb_agg(m.group_id ORDER BY m.group_id),'[]') FROM eogp.guest_group_memberships m JOIN eogp.guest_groups active ON active.organization_id=m.organization_id AND active.id=m.group_id WHERE m.organization_id=p_org AND m.event_id=p_event AND m.participation_id=g.id AND active.retired_at IS NULL)) ORDER BY g.id),'[]')
  INTO roster FROM eogp.event_guest_roster_rows g JOIN eogp.event_participations p ON p.organization_id=g.organization_id AND p.id=g.id WHERE g.organization_id=p_org AND g.event_id=p_event;
 SELECT coalesce(jsonb_agg(jsonb_build_object('ruleId',r.id,'firstGroupId',r.first_group_id,'secondGroupId',r.second_group_id,'scope',r.placement_scope,'condition',r.condition,'priority',r.priority) ORDER BY r.id),'[]')
  INTO rules FROM eogp.guest_group_placement_rules r JOIN eogp.guest_groups a ON a.organization_id=r.organization_id AND a.id=r.first_group_id
  JOIN eogp.guest_groups b ON b.organization_id=r.organization_id AND b.id=r.second_group_id WHERE r.organization_id=p_org AND r.event_id=p_event AND r.retired_at IS NULL AND a.retired_at IS NULL AND b.retired_at IS NULL;
 SELECT coalesce(jsonb_agg(jsonb_build_object('groupId',id,'code',group_code,'label',name,'revision',revision,'parentGroupId',parent_group_id,
  'placementPreference',placement_preference,'expectedSize',expected_size) ORDER BY id),'[]') INTO groups
  FROM eogp.guest_groups WHERE organization_id=p_org AND event_id=p_event AND retired_at IS NULL;
 PERFORM 1 FROM eogp.event_allocation_locks WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session ORDER BY id FOR UPDATE;
 SELECT encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_object('id',id,'guestId',participation_id,
  'createdAt',to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'releasedAt',to_char(released_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) ORDER BY id),'[]')::text,'UTF8')),'hex')
  INTO lock_history_hash FROM eogp.event_allocation_locks WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session;
 IF EXISTS(SELECT 1 FROM eogp.event_allocation_locks l WHERE l.organization_id=p_org AND l.event_id=p_event AND l.session_id=p_event_session AND l.released_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM eogp.event_manual_allocation_commands c WHERE c.organization_id=p_org AND c.kind='placement.lock' AND c.receipt->>'lockId'=l.id::text)) THEN
  IF p_operational THEN RAISE EXCEPTION 'legacy assignment locks require separate correction' USING ERRCODE='P2682';END IF;block:='legacy_allocation';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('lockId',l.id,'participationId',l.participation_id,'targetId',c.receipt->>'targetId','reason',l.lock_reason,
  'lockedAt',to_char(l.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'lockedByName',c.receipt->>'lockedByName') ORDER BY l.id),'[]') INTO locks
  FROM eogp.event_allocation_locks l JOIN eogp.event_manual_allocation_commands c ON c.organization_id=l.organization_id AND c.kind='placement.lock' AND c.receipt->>'lockId'=l.id::text
  WHERE l.organization_id=p_org AND l.event_id=p_event AND l.session_id=p_event_session AND l.released_at IS NULL;
 -- No inferred physical equivalence across revisions: the initial workflow
 -- blocks simultaneous occupied plans in this room. Guest conflicts are checked
 -- across other published sessions using the current Registry identity root.
 SELECT EXISTS(SELECT 1 FROM eogp.event_allocation_revisions r JOIN eogp.event_sessions s ON s.organization_id=r.organization_id AND s.id=r.session_id
  JOIN eogp.events e ON e.organization_id=r.organization_id AND e.id=r.event_id
  JOIN eogp.event_venue_snapshots snap ON snap.organization_id=r.organization_id AND snap.id=r.event_venue_snapshot_id
  JOIN eogp.venue_space_revisions source ON source.organization_id=snap.source_organization_id AND source.id=snap.source_space_revision_id
  WHERE r.organization_id=p_org AND r.state='published' AND r.session_id<>p_event_session AND source.venue_space_id=approval.space_id
   AND e.status IN('draft','planned','scheduled','active') AND s.status IN('planned','scheduled','active')
   AND(s.starts_at IS NULL OR s.ends_at IS NULL OR tstzrange(s.starts_at,s.ends_at,'[)')&&tstzrange(session_row.starts_at,session_row.ends_at,'[)'))
   AND EXISTS(SELECT 1 FROM eogp.event_allocations a WHERE a.organization_id=p_org AND a.allocation_revision_id=r.id AND a.assignment_state<>'released')) INTO overlap;
 SELECT coalesce(jsonb_agg(person.value->'participationId' ORDER BY person.value->>'participationId'),'[]') INTO blocked_guests
  FROM jsonb_array_elements(roster) person WHERE EXISTS(
   SELECT 1 FROM eogp.event_allocations a JOIN eogp.event_allocation_revisions r ON r.organization_id=a.organization_id AND r.id=a.allocation_revision_id
    JOIN eogp.event_sessions s ON s.organization_id=r.organization_id AND s.id=r.session_id JOIN eogp.events e ON e.organization_id=r.organization_id AND e.id=r.event_id
    JOIN eogp.event_participations p ON p.organization_id=a.organization_id AND p.id=a.participation_id
   WHERE a.organization_id=p_org AND r.state='published' AND r.session_id<>p_event_session AND a.assignment_state<>'released'
    AND e.status IN('draft','planned','scheduled','active') AND s.status IN('planned','scheduled','active')
    AND(s.starts_at IS NULL OR s.ends_at IS NULL OR tstzrange(s.starts_at,s.ends_at,'[)')&&tstzrange(session_row.starts_at,session_row.ends_at,'[)'))
    AND eogp.manual_allocation_person_root(p_org,p.person_id)::text=person.value->>'rootPersonId');
 result:=jsonb_build_object('eventId',p_event,'eventTitle',event_row.title,'eventStatus',event_row.status,'eventRevision',event_row.details_revision,'scheduleRevision',event_row.current_revision,
  'sessionId',p_event_session,'sessionTitle',session_row.title,'sessionStatus',session_row.status,'sessionRevision',session_row.details_revision,
  'startsAt',to_char(session_row.starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'endsAt',to_char(session_row.ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'timezoneName',session_row.timezone_name,
  'seatingEnabled',seating,'guestRegistryEnabled',registry,'capabilitiesHash',encode(sha256(convert_to(modules::text,'UTF8')),'hex'),
  'source',jsonb_build_object('approvalId',approval.id,'snapshotId',approval.snapshot_id,'sourceRevisionId',approval.source_revision_id,'spaceId',approval.space_id,
   'spaceName',proposal->'source'->>'spaceName','allocationMode',approval.allocation_mode,'projection',proposal->'projection'),
  'targets',targets,'roster',roster,'rules',rules,'groups',groups,'locks',locks,'lockHistoryHash',lock_history_hash,'sourceCurrent',source_current,'operationalBlock',block,
  'overlappingRoom',overlap,'blockedGuestIds',blocked_guests);
 PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);
 RETURN result||jsonb_build_object('contextHash',encode(sha256(convert_to(result::text,'UTF8')),'hex'));
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_manual_allocation_session(uuid,uuid,uuid),eogp.assert_manual_allocation_actor(uuid,uuid,uuid,uuid),
 eogp.manual_allocation_person_root(uuid,uuid),eogp.build_manual_allocation_model(uuid,uuid,uuid,uuid,uuid,boolean)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.manual_allocation_heads(p_org uuid,p_event uuid,p_event_session uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,eogp AS $$
 SELECT jsonb_build_object('expectedHeadRevisionId',(SELECT r.id FROM eogp.event_allocation_revisions r
  JOIN eogp.event_manual_allocation_metadata m ON m.organization_id=r.organization_id AND m.revision_id=r.id
  WHERE r.organization_id=p_org AND r.event_id=p_event AND r.session_id=p_event_session ORDER BY r.revision_number DESC LIMIT 1),
 'expectedPublishedRevisionId',(SELECT r.id FROM eogp.event_allocation_revisions r
  JOIN eogp.event_manual_allocation_metadata m ON m.organization_id=r.organization_id AND m.revision_id=r.id
  WHERE r.organization_id=p_org AND r.event_id=p_event AND r.session_id=p_event_session AND r.state='published' ORDER BY r.revision_number DESC LIMIT 1));
$$;
CREATE FUNCTION eogp.assert_manual_allocation_heads(p_org uuid,p_event uuid,p_event_session uuid,p_head uuid,p_published uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE heads jsonb;
BEGIN
 heads:=eogp.manual_allocation_heads(p_org,p_event,p_event_session);
 IF heads->>'expectedHeadRevisionId' IS DISTINCT FROM p_head::text OR heads->>'expectedPublishedRevisionId' IS DISTINCT FROM p_published::text THEN
  RAISE EXCEPTION 'allocation head changed; reload before saving or publishing' USING ERRCODE='P2681';END IF;
END;
$$;
CREATE FUNCTION eogp.manual_allocation_model_projection(p_model jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
 SELECT jsonb_set(p_model-ARRAY['eventRevision','scheduleRevision','sessionRevision','capabilitiesHash','lockHistoryHash'],'{roster}',
  (SELECT coalesce(jsonb_agg(value-'rootPersonId' ORDER BY value->>'participationId'),'[]') FROM jsonb_array_elements(p_model->'roster')));
$$;
CREATE FUNCTION eogp.assert_manual_allocation_revision_graph(p_org uuid,p_revision uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE revision eogp.event_allocation_revisions;metadata eogp.event_manual_allocation_metadata;
 model jsonb;proof jsonb;analysis jsonb;placements jsonb;bindings jsonb;expected_targets jsonb;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'allocation tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO revision FROM eogp.event_allocation_revisions WHERE organization_id=p_org AND id=p_revision;
 SELECT * INTO metadata FROM eogp.event_manual_allocation_metadata WHERE organization_id=p_org AND revision_id=p_revision;
 IF revision.id IS NULL OR metadata.revision_id IS NULL OR metadata.sealed_at IS NULL OR revision.rules_snapshot->>'workflowVersion' IS DISTINCT FROM '1'
  OR revision.manual_workflow_version IS DISTINCT FROM 1
  OR revision.created_by_membership_id IS DISTINCT FROM metadata.actor_membership_id
  OR revision.rules_snapshot->>'commandId' IS DISTINCT FROM metadata.command_id::text
  OR NOT EXISTS(SELECT 1 FROM eogp.event_native_plan_approvals a WHERE a.organization_id=p_org AND a.id=metadata.source_approval_id AND a.snapshot_id=revision.event_venue_snapshot_id) THEN
  RAISE EXCEPTION 'sealed manual allocation revision required' USING ERRCODE='P2682';END IF;
 proof:=eogp.read_native_event_plan_proof_proposal(p_org,metadata.source_approval_id);
 PERFORM eogp.assert_native_event_plan_graph(p_org,metadata.source_approval_id);
 model:=jsonb_set(revision.rules_snapshot->'model','{source,projection}',proof->'projection');
 IF model->'source'->>'approvalId' IS DISTINCT FROM metadata.source_approval_id::text
  OR model->'source'->>'snapshotId' IS DISTINCT FROM revision.event_venue_snapshot_id::text
  OR model->>'eventId' IS DISTINCT FROM revision.event_id::text OR model->>'sessionId' IS DISTINCT FROM revision.session_id::text
  OR model->>'contextHash' IS DISTINCT FROM metadata.context_hash
  OR encode(sha256(convert_to((model-'contextHash')::text,'UTF8')),'hex') IS DISTINCT FROM metadata.context_hash THEN
  RAISE EXCEPTION 'captured allocation context changed' USING ERRCODE='P2682';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('nativeObjectId',object_snapshot->>'id','snapshotObjectId',id) ORDER BY id),'[]') INTO bindings
  FROM eogp.event_venue_snapshot_objects WHERE organization_id=p_org AND snapshot_id=revision.event_venue_snapshot_id;
 expected_targets:=eogp.manual_allocation_targets(proof->'projection',bindings,proof->>'allocationMode',(proof->'source'->>'spaceId')::uuid,proof->'source'->>'spaceName');
 IF expected_targets IS DISTINCT FROM model->'targets' THEN RAISE EXCEPTION 'captured targets do not match approved copied plan' USING ERRCODE='P2682';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('participationId',a.participation_id,'targetId',a.constraints_snapshot->>'targetId') ORDER BY a.participation_id::text),'[]') INTO placements
  FROM eogp.event_allocations a WHERE a.organization_id=p_org AND a.allocation_revision_id=p_revision;
 analysis:=eogp.analyze_manual_allocation(model,placements);
 IF analysis IS DISTINCT FROM revision.rules_snapshot->'analysis' OR analysis->>'valid'<>'true' THEN
  RAISE EXCEPTION 'captured placements or diagnostics changed' USING ERRCODE='P2682';END IF;
 IF EXISTS(SELECT 1 FROM eogp.event_allocations a LEFT JOIN LATERAL(
  SELECT value FROM jsonb_array_elements(model->'targets') WHERE value->>'targetId'=a.constraints_snapshot->>'targetId') target ON true
  WHERE a.organization_id=p_org AND a.allocation_revision_id=p_revision AND(
   target.value IS NULL OR a.event_venue_snapshot_id IS DISTINCT FROM revision.event_venue_snapshot_id
   OR a.manual_workflow_version IS DISTINCT FROM 1
   OR a.snapshot_object_id::text IS DISTINCT FROM target.value->>'snapshotObjectId'
   OR a.zone_code IS DISTINCT FROM CASE WHEN target.value->>'targetId'='room' THEN 'room' END
   OR a.allocation_kind IS DISTINCT FROM CASE model->'source'->>'allocationMode' WHEN 'precise_position' THEN 'position' WHEN 'capacity_pool' THEN 'capacity_pool' ELSE 'zone' END
   OR a.assignment_state IS DISTINCT FROM CASE metadata.kind WHEN 'published' THEN 'committed' ELSE 'proposed' END
   OR a.seat_label IS DISTINCT FROM CASE WHEN model->'source'->>'allocationMode'='precise_position' THEN nullif(target.value->>'number','') END
   OR a.constraints_snapshot IS DISTINCT FROM jsonb_build_object('workflowVersion',1,'targetId',target.value->>'targetId','scopes',target.value->'scopes'))) THEN
  RAISE EXCEPTION 'canonical allocation row does not match captured target' USING ERRCODE='P2682';END IF;
END;
$$;
CREATE FUNCTION eogp.read_manual_allocation_revision_data(p_org uuid,p_revision uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE revision eogp.event_allocation_revisions;metadata eogp.event_manual_allocation_metadata;model jsonb;proof jsonb;changes jsonb;
BEGIN
 PERFORM eogp.assert_manual_allocation_revision_graph(p_org,p_revision);
 SELECT * INTO revision FROM eogp.event_allocation_revisions WHERE organization_id=p_org AND id=p_revision;
 SELECT * INTO metadata FROM eogp.event_manual_allocation_metadata WHERE organization_id=p_org AND revision_id=p_revision;
 proof:=eogp.read_native_event_plan_proof_proposal(p_org,metadata.source_approval_id);
 model:=jsonb_set(revision.rules_snapshot->'model','{source,projection}',proof->'projection');
 SELECT coalesce(jsonb_agg(jsonb_build_object('commandId',command_id,'action',kind,'recordedAt',receipt->>'recordedAt',
  'recordedByName',receipt->>'recordedByName','reason',request->>'reason','revisionId',receipt->>'revisionId',
  'participationId',receipt->>'participationId','targetId',receipt->>'targetId','lockId',receipt->>'lockId') ORDER BY created_at,command_id),'[]') INTO changes
  FROM eogp.event_manual_allocation_commands WHERE organization_id=p_org AND event_id=revision.event_id AND session_id=revision.session_id AND finished_at IS NOT NULL
   AND(receipt->>'revisionId'=p_revision::text OR request->>'expectedHeadRevisionId'=p_revision::text OR request->>'expectedPublishedRevisionId'=p_revision::text);
 RETURN jsonb_build_object('revisionId',revision.id,'revisionNumber',revision.revision_number,'kind',metadata.kind,'state',revision.state,
  'recordedAt',to_char(revision.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'recordedByName',metadata.actor_name_snapshot,
  'modelSnapshot',eogp.manual_allocation_model_projection(model),'analysis',revision.rules_snapshot->'analysis',
  'acknowledgedUnassignedIds',coalesce(revision.rules_snapshot->'acknowledgedUnassignedIds','[]'::jsonb),'changes',changes);
END;
$$;
CREATE FUNCTION eogp.begin_manual_allocation_command(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_command uuid,p_kind text,p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prior eogp.event_manual_allocation_commands;digest text;
BEGIN
 IF p_command IS NULL OR p_kind IS NULL OR p_request IS NULL OR jsonb_typeof(p_request)<>'object' THEN
  RAISE EXCEPTION 'explicit allocation command required' USING ERRCODE='22023';END IF;
 SET CONSTRAINTS manual_command_completed,manual_revision_completed,manual_metadata_completed DEFERRED;
 IF p_kind='seating.enable' THEN
  PERFORM eogp.assert_manual_allocation_session(p_org,p_actor,p_staff_session);
  PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,p_event);
 ELSE PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);END IF;
 digest:=encode(sha256(convert_to(jsonb_build_object('eventId',p_event,'sessionId',p_event_session,'kind',p_kind,'request',p_request)::text,'UTF8')),'hex');
 SELECT * INTO prior FROM eogp.event_manual_allocation_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command FOR UPDATE;
 IF FOUND THEN
  IF prior.request_hash IS DISTINCT FROM digest OR prior.kind IS DISTINCT FROM p_kind OR prior.event_id IS DISTINCT FROM p_event OR prior.session_id IS DISTINCT FROM p_event_session THEN
   RAISE EXCEPTION 'allocation command identifier has another meaning' USING ERRCODE='23505';END IF;
  IF prior.finished_at IS NULL OR prior.receipt IS NULL THEN RAISE EXCEPTION 'allocation command is incomplete' USING ERRCODE='P2682';END IF;
  RETURN prior.receipt;
 END IF;
 INSERT INTO eogp.event_manual_allocation_commands(organization_id,actor_membership_id,command_id,staff_session_id,event_id,session_id,kind,request,request_hash)
 VALUES(p_org,p_actor,p_command,p_staff_session,p_event,p_event_session,p_kind,p_request,digest);
 RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION eogp.manual_allocation_heads(uuid,uuid,uuid),eogp.assert_manual_allocation_heads(uuid,uuid,uuid,uuid,uuid),
 eogp.manual_allocation_model_projection(jsonb),eogp.assert_manual_allocation_revision_graph(uuid,uuid),eogp.read_manual_allocation_revision_data(uuid,uuid),
 eogp.begin_manual_allocation_command(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.list_manual_allocation_events(p_org uuid,p_actor uuid,p_staff_session uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE result jsonb;item jsonb;more boolean;
BEGIN
 PERFORM eogp.assert_manual_allocation_session(p_org,p_actor,p_staff_session);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid allocation page' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('eventId',e.id,'eventCode',e.event_code,'title',e.title,'status',e.status) ORDER BY e.updated_at DESC,e.id),'[]') INTO result
  FROM(SELECT e.* FROM eogp.events e WHERE e.organization_id=p_org AND(SELECT count(DISTINCT rp.permission_code)
   FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
    AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=e.id)) AND rp.permission_code IN('allocation.manage','guest.read'))=2
   ORDER BY e.updated_at DESC,e.id LIMIT 51 OFFSET p_offset)e;
 more:=jsonb_array_length(result)>50;IF more THEN result:=result-50;END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(result) LOOP PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,(item->>'eventId')::uuid);END LOOP;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','event.manual_allocation.events_read','organization',p_org);
 SET CONSTRAINTS ALL IMMEDIATE;
 FOR item IN SELECT value FROM jsonb_array_elements(result) LOOP PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,(item->>'eventId')::uuid);END LOOP;
 PERFORM eogp.assert_manual_allocation_session(p_org,p_actor,p_staff_session);
 RETURN jsonb_build_object('events',result,'nextOffset',CASE WHEN more THEN p_offset+50 END);
END;
$$;
CREATE FUNCTION eogp.list_manual_allocation_sessions(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE result jsonb;more boolean;
BEGIN
 PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid allocation page' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('sessionId',id,'title',title,'status',status,
  'startsAt',to_char(starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'endsAt',to_char(ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'timezoneName',timezone_name) ORDER BY starts_at NULLS LAST,id),'[]') INTO result
  FROM(SELECT * FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_event ORDER BY starts_at NULLS LAST,id LIMIT 51 OFFSET p_offset)s;
 more:=jsonb_array_length(result)>50;IF more THEN result:=result-50;END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','event.manual_allocation.sessions_read','event',p_event);
 SET CONSTRAINTS ALL IMMEDIATE;PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);
 RETURN jsonb_build_object('sessions',result,'nextOffset',CASE WHEN more THEN p_offset+50 END);
END;
$$;
CREATE FUNCTION eogp.read_manual_allocation_workspace(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE model jsonb;heads jsonb;draft_data jsonb;published_data jsonb;history jsonb;head_state text;more boolean;block text;result jsonb;
BEGIN
 PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid allocation page' USING ERRCODE='22023';END IF;
 BEGIN model:=eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,p_event,p_event_session,false);
 EXCEPTION WHEN SQLSTATE 'P2682' THEN block:='unsupported_context';END;
 heads:=eogp.manual_allocation_heads(p_org,p_event,p_event_session);
 IF model IS NOT NULL THEN block:=model->>'operationalBlock';END IF;
 SELECT state INTO head_state FROM eogp.event_allocation_revisions WHERE organization_id=p_org AND id=(heads->>'expectedHeadRevisionId')::uuid;
 IF head_state='draft' THEN draft_data:=eogp.read_manual_allocation_revision_data(p_org,(heads->>'expectedHeadRevisionId')::uuid);END IF;
 IF heads->>'expectedPublishedRevisionId' IS NOT NULL THEN published_data:=eogp.read_manual_allocation_revision_data(p_org,(heads->>'expectedPublishedRevisionId')::uuid);END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('revisionId',r.id,'revisionNumber',r.revision_number,'kind',r.kind,'state',r.state,
  'recordedAt',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'recordedByName',r.actor_name_snapshot) ORDER BY r.revision_number DESC),'[]') INTO history
  FROM(SELECT r.id,r.revision_number,r.state,r.created_at,m.kind,m.actor_name_snapshot FROM eogp.event_allocation_revisions r
   JOIN eogp.event_manual_allocation_metadata m ON m.organization_id=r.organization_id AND m.revision_id=r.id
   WHERE r.organization_id=p_org AND r.event_id=p_event AND r.session_id=p_event_session ORDER BY r.revision_number DESC LIMIT 51 OFFSET p_offset)r;
 more:=jsonb_array_length(history)>50;IF more THEN history:=history-50;END IF;
 result:=heads||jsonb_build_object('model',CASE WHEN model IS NOT NULL THEN eogp.manual_allocation_model_projection(model) END,
  'blockedReason',block,'draft',draft_data,'published',published_data,'history',history,'nextOffset',CASE WHEN more THEN p_offset+50 END);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','event.manual_allocation.workspace_read','event_session',p_event_session);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);
 IF eogp.manual_allocation_heads(p_org,p_event,p_event_session) IS DISTINCT FROM heads
  OR(model IS NOT NULL AND eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,p_event,p_event_session,false)->>'contextHash' IS DISTINCT FROM model->>'contextHash') THEN
  RAISE EXCEPTION 'allocation workspace changed during read' USING ERRCODE='P2681';END IF;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.read_manual_allocation_revision(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_revision uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE result jsonb;
BEGIN
 PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);
 IF NOT EXISTS(SELECT 1 FROM eogp.event_manual_allocation_metadata WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND revision_id=p_revision) THEN
  RAISE EXCEPTION 'manual revision unavailable' USING ERRCODE='P0002';END IF;
 result:=eogp.read_manual_allocation_revision_data(p_org,p_revision);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.manual_allocation.history_read','event_session',p_event_session,jsonb_build_object('revisionId',p_revision));
 SET CONSTRAINTS ALL IMMEDIATE;PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.preview_manual_allocation(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_head uuid,p_published uuid,p_context_hash text,p_assignments jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE model jsonb;result jsonb;
BEGIN
 model:=eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,p_event,p_event_session,true);
 PERFORM eogp.assert_manual_allocation_heads(p_org,p_event,p_event_session,p_head,p_published);
 IF p_context_hash IS DISTINCT FROM model->>'contextHash' THEN RAISE EXCEPTION 'reload the current allocation context' USING ERRCODE='P2681';END IF;
 result:=eogp.analyze_manual_allocation(model,p_assignments);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','event.manual_allocation.previewed','event_session',p_event_session);
 SET CONSTRAINTS ALL IMMEDIATE;
 IF eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,p_event,p_event_session,true)->>'contextHash' IS DISTINCT FROM p_context_hash THEN
  RAISE EXCEPTION 'allocation context changed during preview' USING ERRCODE='P2681';END IF;
 PERFORM eogp.assert_manual_allocation_heads(p_org,p_event,p_event_session,p_head,p_published);RETURN result;
END;
$$;
CREATE FUNCTION eogp.read_event_seating_state(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE enabled boolean;event_status text;
BEGIN
 PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,p_event);
 SELECT e.status,coalesce(o.enabled,false) INTO event_status,enabled FROM eogp.events e LEFT JOIN eogp.event_capability_overrides o
  ON o.organization_id=e.organization_id AND o.event_id=e.id AND o.capability_code='seating' WHERE e.organization_id=p_org AND e.id=p_event FOR SHARE OF e;
 IF NOT FOUND THEN RAISE EXCEPTION 'event unavailable' USING ERRCODE='P0002';END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','event.seating.state_read','event',p_event);
 SET CONSTRAINTS ALL IMMEDIATE;PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,p_event);
 RETURN jsonb_build_object('eventId',p_event,'enabled',enabled,'canEnable',NOT enabled AND event_status IN('draft','planned','scheduled','active'));
END;
$$;
REVOKE ALL ON FUNCTION eogp.list_manual_allocation_events(uuid,uuid,uuid,integer),eogp.list_manual_allocation_sessions(uuid,uuid,uuid,uuid,integer),
 eogp.read_manual_allocation_workspace(uuid,uuid,uuid,uuid,uuid,integer),eogp.read_manual_allocation_revision(uuid,uuid,uuid,uuid,uuid,uuid),
 eogp.preview_manual_allocation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.read_event_seating_state(uuid,uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


CREATE FUNCTION eogp.finish_manual_allocation_command(p_org uuid,p_actor uuid,p_staff_session uuid,p_command uuid,p_receipt jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_manual_allocation_commands;
BEGIN
 SELECT * INTO saved FROM eogp.event_manual_allocation_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command FOR UPDATE;
 IF NOT FOUND OR saved.finished_at IS NOT NULL OR saved.staff_session_id IS DISTINCT FROM p_staff_session
  OR p_receipt->>'action' IS DISTINCT FROM saved.kind OR p_receipt->>'commandId' IS DISTINCT FROM p_command::text
  OR p_receipt->>'eventId' IS DISTINCT FROM saved.event_id::text OR p_receipt->>'sessionId' IS DISTINCT FROM saved.session_id::text THEN
  RAISE EXCEPTION 'original allocation command required' USING ERRCODE='42501';END IF;
 UPDATE eogp.event_manual_allocation_commands SET receipt=p_receipt,finished_at=clock_timestamp()
  WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.manual_allocation.'||saved.kind,
  CASE WHEN saved.session_id IS NULL THEN 'event' ELSE 'event_session' END,coalesce(saved.session_id,saved.event_id),
  jsonb_build_object('commandId',p_command,'eventId',saved.event_id,'sessionId',saved.session_id,
   'revisionId',p_receipt->'revisionId','lockId',p_receipt->'lockId'));
 IF saved.kind<>'seating.enable' OR p_receipt->>'changed'='true' THEN
  INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
  VALUES(p_org,'event.manual_allocation.changed.v1',CASE WHEN saved.session_id IS NULL THEN 'event' ELSE 'event_session' END,
   coalesce(saved.session_id,saved.event_id),jsonb_build_object('action',saved.kind,'eventId',saved.event_id,'sessionId',saved.session_id,
    'revisionId',p_receipt->'revisionId','lockId',p_receipt->'lockId'),
   'manual-allocation:'||p_actor::text||':'||p_command::text);
 END IF;
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_manual_allocation_command_final(p_org,p_actor,p_staff_session,p_command,true);
 RETURN jsonb_build_object('receipt',p_receipt,'createdNow',true);
END;
$$;
CREATE FUNCTION eogp.insert_manual_allocation_revision(p_org uuid,p_actor uuid,p_staff_session uuid,p_command uuid,p_kind text,p_model jsonb,p_analysis jsonb,p_review uuid,p_ack jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE new_revision_id uuid:=gen_random_uuid();ordinal integer;actor_name text;at_time timestamptz:=clock_timestamp();
 target_map jsonb;source jsonb:=p_model->'source';saved_model jsonb;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN('draft','published') OR p_analysis->>'valid' IS DISTINCT FROM 'true' THEN
  RAISE EXCEPTION 'validated manual revision required' USING ERRCODE='22023';END IF;
 SELECT u.display_name INTO actor_name FROM eogp.users u JOIN eogp.organization_memberships m ON m.user_id=u.id
  WHERE m.organization_id=p_org AND m.id=p_actor;
 SELECT coalesce(max(revision_number),0)+1 INTO ordinal FROM eogp.event_allocation_revisions
  WHERE organization_id=p_org AND event_id=(p_model->>'eventId')::uuid AND session_id=(p_model->>'sessionId')::uuid;
 -- Keep geometry in its canonical copied snapshot. Historical reads restore
 -- the exact immutable projection through source_approval_id, never a master.
 saved_model:=jsonb_set(p_model,'{source,projection}','null'::jsonb);
 INSERT INTO eogp.event_allocation_revisions(id,organization_id,event_id,session_id,revision_number,event_venue_snapshot_id,rules_snapshot,state,created_by_membership_id,created_at,manual_workflow_version)
 VALUES(new_revision_id,p_org,(p_model->>'eventId')::uuid,(p_model->>'sessionId')::uuid,ordinal,(source->>'snapshotId')::uuid,
  jsonb_build_object('workflowVersion',1,'commandId',p_command,'model',saved_model,'analysis',p_analysis,'acknowledgedUnassignedIds',p_ack),p_kind,p_actor,at_time,1);
 INSERT INTO eogp.event_manual_allocation_metadata(organization_id,event_id,session_id,revision_id,source_approval_id,kind,context_hash,
  command_id,actor_membership_id,staff_session_id,actor_name_snapshot,review_id)
 VALUES(p_org,(p_model->>'eventId')::uuid,(p_model->>'sessionId')::uuid,new_revision_id,(source->>'approvalId')::uuid,p_kind,p_model->>'contextHash',
  p_command,p_actor,p_staff_session,actor_name,p_review);
 SELECT coalesce(jsonb_object_agg(value->>'targetId',value),'{}') INTO target_map FROM jsonb_array_elements(p_model->'targets');
 -- One statement preserves every row guard/FK and the final complete graph
 -- check, while avoiding a separate plan and target scan for every guest.
 WITH placements AS MATERIALIZED (
  SELECT value item,target_map->(value->>'targetId') target FROM jsonb_array_elements(p_analysis->'assignments')
 ) INSERT INTO eogp.event_allocations(organization_id,event_id,session_id,allocation_revision_id,event_venue_snapshot_id,participation_id,
   snapshot_object_id,zone_code,seat_label,allocation_kind,assignment_state,constraints_snapshot,manual_workflow_version)
  SELECT p_org,(p_model->>'eventId')::uuid,(p_model->>'sessionId')::uuid,new_revision_id,(source->>'snapshotId')::uuid,(item->>'participationId')::uuid,
   (target->>'snapshotObjectId')::uuid,CASE WHEN target->>'targetId'='room' THEN 'room' END,
   CASE WHEN source->>'allocationMode'='precise_position' THEN nullif(target->>'number','') END,
   CASE source->>'allocationMode' WHEN 'precise_position' THEN 'position' WHEN 'capacity_pool' THEN 'capacity_pool' ELSE 'zone' END,
   CASE p_kind WHEN 'published' THEN 'committed' ELSE 'proposed' END,
   jsonb_build_object('workflowVersion',1,'targetId',target->>'targetId','scopes',target->'scopes'),1
  FROM placements ORDER BY item->>'participationId';
 UPDATE eogp.event_manual_allocation_metadata SET sealed_at=clock_timestamp() WHERE organization_id=p_org AND revision_id=new_revision_id;
 PERFORM eogp.assert_manual_allocation_revision_graph(p_org,new_revision_id);
 RETURN jsonb_build_object('commandId',p_command,'eventId',p_model->'eventId','sessionId',p_model->'sessionId',
  'action',CASE p_kind WHEN 'published' THEN 'plan.publish' ELSE 'draft.save' END,'revisionId',new_revision_id,'revisionNumber',ordinal,
  'sourceApprovalId',source->'approvalId','assignedCount',jsonb_array_length(p_analysis->'assignments'),'unassignedCount',jsonb_array_length(p_analysis->'unassigned'),
  'recordedAt',to_char(at_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'recordedByName',actor_name);
END;
$$;
CREATE FUNCTION eogp.enable_event_seating(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_command uuid,p_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prior jsonb;changed boolean;event_row eogp.events;actor_name text;receipt jsonb;
BEGIN
 IF p_confirmed IS DISTINCT FROM true THEN RAISE EXCEPTION 'explicit seating enablement required' USING ERRCODE='22023';END IF;
 prior:=eogp.begin_manual_allocation_command(p_org,p_actor,p_staff_session,p_event,NULL,p_command,'seating.enable',jsonb_build_object('confirmed',p_confirmed));
 IF prior IS NOT NULL THEN
  PERFORM eogp.assert_manual_allocation_command_final(p_org,p_actor,p_staff_session,p_command,false);
  RETURN jsonb_build_object('receipt',prior,'createdNow',false);END IF;
 SELECT * INTO event_row FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'event unavailable' USING ERRCODE='P0002';END IF;
 IF event_row.status NOT IN('draft','planned','scheduled','active') THEN RAISE EXCEPTION 'event is read only in this phase' USING ERRCODE='55000';END IF;
 PERFORM 1 FROM eogp.event_capability_overrides WHERE organization_id=p_org AND event_id=p_event AND capability_code='seating' FOR UPDATE;
 SELECT NOT coalesce((SELECT enabled FROM eogp.event_capability_overrides WHERE organization_id=p_org AND event_id=p_event AND capability_code='seating'),false) INTO changed;
 IF changed THEN
  INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,reason,changed_by_membership_id)
  VALUES(p_org,p_event,'seating',true,'explicit_staff_seating_enablement',p_actor)
  ON CONFLICT(organization_id,event_id,capability_code) DO UPDATE SET enabled=true,reason=EXCLUDED.reason,changed_by_membership_id=p_actor,changed_at=clock_timestamp();
 END IF;
 SELECT u.display_name INTO actor_name FROM eogp.users u JOIN eogp.organization_memberships m ON m.user_id=u.id WHERE m.organization_id=p_org AND m.id=p_actor;
 receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'action','seating.enable','enabled',true,'changed',changed,
  'recordedAt',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'recordedByName',actor_name);
 RETURN eogp.finish_manual_allocation_command(p_org,p_actor,p_staff_session,p_command,receipt);
END;
$$;
CREATE FUNCTION eogp.save_manual_allocation(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_command uuid,
 p_head uuid,p_published uuid,p_context_hash text,p_assignments jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prior jsonb;model jsonb;analysis jsonb;receipt jsonb;
BEGIN
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 2 AND 2000 OR p_reason ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'record a reason for the saved placement choices' USING ERRCODE='22023';END IF;
 prior:=eogp.begin_manual_allocation_command(p_org,p_actor,p_staff_session,p_event,p_event_session,p_command,'draft.save',
  jsonb_build_object('expectedHeadRevisionId',p_head,'expectedPublishedRevisionId',p_published,'expectedContextHash',p_context_hash,'assignments',p_assignments,'reason',p_reason));
 IF prior IS NOT NULL THEN PERFORM eogp.assert_manual_allocation_command_final(p_org,p_actor,p_staff_session,p_command,false);RETURN jsonb_build_object('receipt',prior,'createdNow',false);END IF;
 model:=eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,p_event,p_event_session,true);
 PERFORM eogp.assert_manual_allocation_heads(p_org,p_event,p_event_session,p_head,p_published);
 IF p_context_hash IS DISTINCT FROM model->>'contextHash' THEN RAISE EXCEPTION 'allocation context changed; reload before saving' USING ERRCODE='P2681';END IF;
 analysis:=eogp.analyze_manual_allocation(model,p_assignments);
 IF analysis->>'valid' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'placements violate current capacity, eligibility, locks or required rules' USING ERRCODE='P2683';END IF;
 UPDATE eogp.event_allocation_revisions SET state='superseded' WHERE organization_id=p_org AND id=p_head AND state='draft';
 receipt:=eogp.insert_manual_allocation_revision(p_org,p_actor,p_staff_session,p_command,'draft',model,analysis,NULL,'[]'::jsonb);
 RETURN eogp.finish_manual_allocation_command(p_org,p_actor,p_staff_session,p_command,receipt);
END;
$$;
CREATE FUNCTION eogp.review_manual_allocation(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,
 p_head uuid,p_published uuid,p_context_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE model jsonb;draft eogp.event_allocation_revisions;metadata eogp.event_manual_allocation_metadata;analysis jsonb;
 review_id uuid:=gen_random_uuid();fingerprint text;before_assignments jsonb:='[]';at_time timestamptz:=clock_timestamp();result jsonb;
BEGIN
 model:=eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,p_event,p_event_session,true);
 PERFORM eogp.assert_manual_allocation_heads(p_org,p_event,p_event_session,p_head,p_published);
 SELECT * INTO draft FROM eogp.event_allocation_revisions WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND id=p_head AND state='draft' FOR UPDATE;
 SELECT * INTO metadata FROM eogp.event_manual_allocation_metadata WHERE organization_id=p_org AND revision_id=p_head;
 IF draft.id IS NULL OR metadata.revision_id IS NULL OR p_context_hash IS DISTINCT FROM model->>'contextHash' OR metadata.context_hash IS DISTINCT FROM p_context_hash THEN
  RAISE EXCEPTION 'save a draft against the current context before review' USING ERRCODE='P2681';END IF;
 PERFORM eogp.assert_manual_allocation_revision_graph(p_org,p_head);
 analysis:=eogp.analyze_manual_allocation(model,draft.rules_snapshot->'analysis'->'assignments');
 IF analysis->>'valid' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'current required placement checks failed' USING ERRCODE='P2683';END IF;
 IF p_published IS NOT NULL THEN
  PERFORM eogp.assert_manual_allocation_revision_graph(p_org,p_published);
  SELECT rules_snapshot->'analysis'->'assignments' INTO before_assignments FROM eogp.event_allocation_revisions WHERE organization_id=p_org AND id=p_published;
 END IF;
 at_time:=clock_timestamp();
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('reviewId',review_id,'actorId',p_actor,'staffSessionId',p_staff_session,'draftId',p_head,
  'publishedId',p_published,'contextHash',p_context_hash,'analysis',analysis)::text,'UTF8')),'hex');
 INSERT INTO eogp.event_manual_allocation_reviews(organization_id,event_id,session_id,review_id,actor_membership_id,staff_session_id,draft_revision_id,expected_published_revision_id,context_hash,fingerprint,analysis,reviewed_at)
 VALUES(p_org,p_event,p_event_session,review_id,p_actor,p_staff_session,p_head,p_published,p_context_hash,fingerprint,analysis,at_time);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.manual_allocation.reviewed','event_session',p_event_session,jsonb_build_object('reviewId',review_id,'draftRevisionId',p_head));
 result:=jsonb_build_object('reviewId',review_id,'fingerprint',fingerprint,'draftRevisionId',p_head,'expectedPublishedRevisionId',p_published,
  'contextHash',p_context_hash,'analysis',analysis,'before',before_assignments,'after',analysis->'assignments',
  'reviewedAt',to_char(at_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
 SET CONSTRAINTS ALL IMMEDIATE;
 IF eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,p_event,p_event_session,true)->>'contextHash' IS DISTINCT FROM p_context_hash THEN
  RAISE EXCEPTION 'allocation context changed during review' USING ERRCODE='P2681';END IF;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.publish_manual_allocation(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_command uuid,
 p_head uuid,p_published uuid,p_context_hash text,p_review uuid,p_fingerprint text,p_ack jsonb,p_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prior jsonb;model jsonb;review eogp.event_manual_allocation_reviews;draft eogp.event_allocation_revisions;receipt jsonb;actual_ack jsonb;expected_ack jsonb;
BEGIN
 IF p_confirmed IS DISTINCT FROM true OR jsonb_typeof(p_ack) IS DISTINCT FROM 'array' OR jsonb_array_length(p_ack)>5000 THEN
  RAISE EXCEPTION 'explicit publication and exact unassigned acknowledgement required' USING ERRCODE='22023';END IF;
 prior:=eogp.begin_manual_allocation_command(p_org,p_actor,p_staff_session,p_event,p_event_session,p_command,'plan.publish',
  jsonb_build_object('expectedHeadRevisionId',p_head,'expectedPublishedRevisionId',p_published,'expectedContextHash',p_context_hash,
   'reviewId',p_review,'fingerprint',p_fingerprint,'acknowledgedUnassignedIds',p_ack,'confirmed',p_confirmed));
 IF prior IS NOT NULL THEN PERFORM eogp.assert_manual_allocation_command_final(p_org,p_actor,p_staff_session,p_command,false);RETURN jsonb_build_object('receipt',prior,'createdNow',false);END IF;
 model:=eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,p_event,p_event_session,true);
 PERFORM eogp.assert_manual_allocation_heads(p_org,p_event,p_event_session,p_head,p_published);
 SELECT * INTO review FROM eogp.event_manual_allocation_reviews WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND review_id=p_review FOR UPDATE;
 SELECT * INTO draft FROM eogp.event_allocation_revisions WHERE organization_id=p_org AND id=p_head AND state='draft' FOR UPDATE;
 IF review.review_id IS NULL OR draft.id IS NULL OR review.actor_membership_id IS DISTINCT FROM p_actor OR review.staff_session_id IS DISTINCT FROM p_staff_session
  OR review.draft_revision_id IS DISTINCT FROM p_head OR review.expected_published_revision_id IS DISTINCT FROM p_published
  OR review.context_hash IS DISTINCT FROM p_context_hash OR p_context_hash IS DISTINCT FROM model->>'contextHash' OR review.fingerprint IS DISTINCT FROM p_fingerprint
  OR review.reviewed_at<clock_timestamp()-interval '15 minutes'
  OR EXISTS(SELECT 1 FROM eogp.event_manual_allocation_metadata WHERE organization_id=p_org AND review_id=p_review) THEN
  RAISE EXCEPTION 'current actor-bound allocation review required' USING ERRCODE='P2681';END IF;
 PERFORM eogp.assert_manual_allocation_revision_graph(p_org,p_head);
 IF (SELECT context_hash FROM eogp.event_manual_allocation_metadata WHERE organization_id=p_org AND revision_id=p_head) IS DISTINCT FROM p_context_hash THEN
  RAISE EXCEPTION 'saved draft context no longer matches the review' USING ERRCODE='P2681';END IF;
 IF eogp.analyze_manual_allocation(model,draft.rules_snapshot->'analysis'->'assignments') IS DISTINCT FROM review.analysis OR review.analysis->>'valid'<>'true' THEN
  RAISE EXCEPTION 'reviewed placement checks changed' USING ERRCODE='P2681';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_ack) WHERE jsonb_typeof(value)<>'string' OR value#>>'{}' !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') THEN
  RAISE EXCEPTION 'unassigned acknowledgement requires exact guest identifiers' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(lower(value#>>'{}') ORDER BY lower(value#>>'{}')),'[]') INTO actual_ack FROM jsonb_array_elements(p_ack);
 SELECT coalesce(jsonb_agg(value->'participationId' ORDER BY value->>'participationId'),'[]') INTO expected_ack FROM jsonb_array_elements(review.analysis->'unassigned');
 IF actual_ack IS DISTINCT FROM expected_ack THEN RAISE EXCEPTION 'acknowledge the exact reviewed unassigned list' USING ERRCODE='P2684';END IF;
 UPDATE eogp.event_allocation_revisions SET state='superseded' WHERE organization_id=p_org AND id IN(p_head,p_published);
 receipt:=eogp.insert_manual_allocation_revision(p_org,p_actor,p_staff_session,p_command,'published',model,review.analysis,p_review,actual_ack);
 RETURN eogp.finish_manual_allocation_command(p_org,p_actor,p_staff_session,p_command,receipt);
END;
$$;
REVOKE ALL ON FUNCTION eogp.finish_manual_allocation_command(uuid,uuid,uuid,uuid,jsonb),
 eogp.insert_manual_allocation_revision(uuid,uuid,uuid,uuid,text,jsonb,jsonb,uuid,jsonb),
 eogp.enable_event_seating(uuid,uuid,uuid,uuid,uuid,boolean),
 eogp.save_manual_allocation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text),
 eogp.review_manual_allocation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text),
 eogp.publish_manual_allocation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,text,jsonb,boolean)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.guard_manual_allocation_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE command eogp.event_manual_allocation_commands;owned boolean;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.manual_workflow_version IS NULL THEN RETURN NEW;END IF;
  IF NEW.rules_snapshot->>'workflowVersion' IS DISTINCT FROM '1' OR NOT NEW.rules_snapshot ? 'commandId' THEN
   RAISE EXCEPTION 'explicit manual revision provenance required' USING ERRCODE='42501';END IF;
  SELECT * INTO command FROM eogp.event_manual_allocation_commands WHERE organization_id=NEW.organization_id
   AND actor_membership_id=NEW.created_by_membership_id AND command_id=(NEW.rules_snapshot->>'commandId')::uuid AND finished_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'private manual revision command required' USING ERRCODE='42501';END IF;
  IF command.event_id IS DISTINCT FROM NEW.event_id OR command.session_id IS DISTINCT FROM NEW.session_id
   OR command.kind NOT IN('draft.save','plan.publish') OR NEW.state IS DISTINCT FROM (CASE command.kind WHEN 'draft.save' THEN 'draft' ELSE 'published' END)
   OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM command.actor_membership_id THEN
   RAISE EXCEPTION 'private manual revision command required' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 SELECT EXISTS(SELECT 1 FROM eogp.event_manual_allocation_metadata WHERE organization_id=OLD.organization_id AND revision_id=OLD.id) INTO owned;
 IF NOT owned THEN
  IF TG_OP='UPDATE' AND NEW.manual_workflow_version IS DISTINCT FROM OLD.manual_workflow_version THEN
   RAISE EXCEPTION 'legacy allocation conversion is unsupported' USING ERRCODE='42501';END IF;
  IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'manual revision history cannot be deleted' USING ERRCODE='55000';END IF;
 IF to_jsonb(NEW)-'state' IS DISTINCT FROM to_jsonb(OLD)-'state' THEN RAISE EXCEPTION 'manual revision contents are immutable' USING ERRCODE='55000';END IF;
 SELECT * INTO command FROM eogp.event_manual_allocation_commands WHERE organization_id=OLD.organization_id
  AND actor_membership_id=nullif(current_setting('app.actor_membership_id',true),'')::uuid
  AND event_id=OLD.event_id AND session_id=OLD.session_id AND finished_at IS NULL
  AND((kind='draft.save' AND OLD.state='draft' AND NEW.state='superseded' AND request->>'expectedHeadRevisionId'=OLD.id::text)
   OR(kind='plan.publish' AND OLD.state IN('draft','published') AND NEW.state='superseded' AND OLD.id::text IN(request->>'expectedHeadRevisionId',request->>'expectedPublishedRevisionId'))
   OR(kind='draft.discard' AND OLD.state='draft' AND NEW.state='withdrawn' AND request->>'expectedHeadRevisionId'=OLD.id::text)
   OR(kind='plan.withdraw' AND OLD.state='published' AND NEW.state='withdrawn' AND request->>'expectedPublishedRevisionId'=OLD.id::text));
 IF NOT FOUND THEN RAISE EXCEPTION 'explicit manual revision transition required' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;
$$;
CREATE FUNCTION eogp.guard_manual_allocation_row()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE org uuid;selected_revision uuid;metadata eogp.event_manual_allocation_metadata;command eogp.event_manual_allocation_commands;
BEGIN
 IF TG_OP='INSERT' THEN org:=NEW.organization_id;selected_revision:=NEW.allocation_revision_id;ELSE org:=OLD.organization_id;selected_revision:=OLD.allocation_revision_id;END IF;
 SELECT * INTO metadata FROM eogp.event_manual_allocation_metadata WHERE organization_id=org AND revision_id=selected_revision;
 IF NOT FOUND THEN
  IF TG_OP='INSERT' AND NEW.manual_workflow_version IS NOT NULL THEN RAISE EXCEPTION 'manual placement provenance required' USING ERRCODE='42501';END IF;
  IF TG_OP='UPDATE' AND NEW.manual_workflow_version IS DISTINCT FROM OLD.manual_workflow_version THEN RAISE EXCEPTION 'legacy placement conversion is unsupported' USING ERRCODE='42501';END IF;
  IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;
 END IF;
 IF TG_OP<>'INSERT' OR metadata.sealed_at IS NOT NULL THEN RAISE EXCEPTION 'manual placement history is immutable' USING ERRCODE='55000';END IF;
 SELECT * INTO command FROM eogp.event_manual_allocation_commands WHERE organization_id=org AND actor_membership_id=metadata.actor_membership_id
  AND command_id=metadata.command_id AND finished_at IS NULL;
 IF NOT FOUND OR NEW.manual_workflow_version IS DISTINCT FROM 1 OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM metadata.actor_membership_id THEN
  RAISE EXCEPTION 'original private placement command required' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;
$$;
CREATE FUNCTION eogp.guard_manual_allocation_metadata()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE command eogp.event_manual_allocation_commands;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'manual allocation provenance cannot be deleted' USING ERRCODE='55000';END IF;
 IF TG_OP='UPDATE' AND(OLD.sealed_at IS NOT NULL OR NEW.sealed_at IS NULL OR to_jsonb(NEW)-'sealed_at' IS DISTINCT FROM to_jsonb(OLD)-'sealed_at') THEN
  RAISE EXCEPTION 'manual allocation provenance is immutable' USING ERRCODE='55000';END IF;
 SELECT * INTO command FROM eogp.event_manual_allocation_commands WHERE organization_id=NEW.organization_id AND actor_membership_id=NEW.actor_membership_id AND command_id=NEW.command_id AND finished_at IS NULL;
 IF NOT FOUND OR command.staff_session_id IS DISTINCT FROM NEW.staff_session_id OR command.event_id IS DISTINCT FROM NEW.event_id OR command.session_id IS DISTINCT FROM NEW.session_id
  OR command.kind IS DISTINCT FROM (CASE NEW.kind WHEN 'draft' THEN 'draft.save' ELSE 'plan.publish' END)
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM NEW.actor_membership_id THEN
  RAISE EXCEPTION 'original private revision provenance required' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;
$$;
CREATE FUNCTION eogp.guard_manual_allocation_journal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'recorded manual command cannot be deleted' USING ERRCODE='55000';END IF;
 IF OLD.finished_at IS NOT NULL OR NEW.finished_at IS NULL OR NEW.receipt IS NULL
  OR to_jsonb(NEW)-ARRAY['receipt','finished_at'] IS DISTINCT FROM to_jsonb(OLD)-ARRAY['receipt','finished_at']
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM OLD.actor_membership_id THEN
  RAISE EXCEPTION 'recorded manual command is immutable' USING ERRCODE='55000';END IF;
 RETURN NEW;
END;
$$;
CREATE FUNCTION eogp.guard_manual_allocation_review()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN RAISE EXCEPTION 'manual review history is immutable' USING ERRCODE='55000';END;
$$;
CREATE FUNCTION eogp.guard_manual_allocation_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE command eogp.event_manual_allocation_commands;owned boolean;
BEGIN
 IF TG_OP='INSERT' THEN
  SELECT * INTO command FROM eogp.event_manual_allocation_commands WHERE organization_id=NEW.organization_id
   AND actor_membership_id=NEW.locked_by_membership_id AND kind='placement.lock' AND finished_at IS NULL
   AND event_id=NEW.event_id AND session_id=NEW.session_id AND request->>'participationId'=NEW.participation_id::text;
  IF NOT FOUND THEN RETURN NEW;END IF;
  IF nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM NEW.locked_by_membership_id THEN
   RAISE EXCEPTION 'actual placement lock command required' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 SELECT EXISTS(SELECT 1 FROM eogp.event_manual_allocation_commands WHERE organization_id=OLD.organization_id AND kind='placement.lock' AND receipt->>'lockId'=OLD.id::text) INTO owned;
 IF NOT owned THEN IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'manual lock history cannot be deleted' USING ERRCODE='55000';END IF;
 IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR to_jsonb(NEW)-'released_at' IS DISTINCT FROM to_jsonb(OLD)-'released_at' THEN
  RAISE EXCEPTION 'only explicit one-time lock release is supported' USING ERRCODE='55000';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.event_manual_allocation_commands WHERE organization_id=OLD.organization_id
  AND actor_membership_id=nullif(current_setting('app.actor_membership_id',true),'')::uuid AND kind='placement.unlock' AND finished_at IS NULL
  AND event_id=OLD.event_id AND session_id=OLD.session_id AND request->>'expectedLockId'=OLD.id::text) THEN
  RAISE EXCEPTION 'explicit authorized unlock command required' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;
$$;
CREATE FUNCTION eogp.check_manual_allocation_complete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE current_command eogp.event_manual_allocation_commands;
BEGIN
 IF TG_TABLE_NAME='event_manual_allocation_commands' THEN
  SELECT * INTO current_command FROM eogp.event_manual_allocation_commands WHERE organization_id=NEW.organization_id AND actor_membership_id=NEW.actor_membership_id AND command_id=NEW.command_id;
  IF current_command.finished_at IS NULL OR current_command.receipt IS NULL THEN RAISE EXCEPTION 'unfinished manual command cannot commit' USING ERRCODE='55000';END IF;
 ELSIF TG_TABLE_NAME='event_manual_allocation_metadata' THEN
  PERFORM eogp.assert_manual_allocation_revision_graph(NEW.organization_id,NEW.revision_id);
 ELSE
  IF NEW.manual_workflow_version=1 THEN
   PERFORM eogp.assert_manual_allocation_revision_graph(NEW.organization_id,NEW.id);END IF;
 END IF;
 RETURN NULL;
END;
$$;
CREATE TRIGGER manual_revision_guard BEFORE INSERT OR UPDATE OR DELETE ON eogp.event_allocation_revisions FOR EACH ROW EXECUTE FUNCTION eogp.guard_manual_allocation_revision();
CREATE TRIGGER manual_row_guard BEFORE INSERT OR UPDATE OR DELETE ON eogp.event_allocations FOR EACH ROW EXECUTE FUNCTION eogp.guard_manual_allocation_row();
CREATE TRIGGER manual_metadata_guard BEFORE INSERT OR UPDATE OR DELETE ON eogp.event_manual_allocation_metadata FOR EACH ROW EXECUTE FUNCTION eogp.guard_manual_allocation_metadata();
CREATE TRIGGER manual_journal_guard BEFORE UPDATE OR DELETE ON eogp.event_manual_allocation_commands FOR EACH ROW EXECUTE FUNCTION eogp.guard_manual_allocation_journal();
CREATE TRIGGER manual_review_guard BEFORE UPDATE OR DELETE ON eogp.event_manual_allocation_reviews FOR EACH ROW EXECUTE FUNCTION eogp.guard_manual_allocation_review();
CREATE TRIGGER manual_lock_guard BEFORE INSERT OR UPDATE OR DELETE ON eogp.event_allocation_locks FOR EACH ROW EXECUTE FUNCTION eogp.guard_manual_allocation_lock();
CREATE CONSTRAINT TRIGGER manual_command_completed AFTER INSERT OR UPDATE ON eogp.event_manual_allocation_commands DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_manual_allocation_complete();
CREATE CONSTRAINT TRIGGER manual_metadata_completed AFTER INSERT OR UPDATE ON eogp.event_manual_allocation_metadata DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_manual_allocation_complete();
CREATE CONSTRAINT TRIGGER manual_revision_completed AFTER INSERT OR UPDATE ON eogp.event_allocation_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_manual_allocation_complete();
CREATE UNIQUE INDEX manual_current_publication ON eogp.event_allocation_revisions(organization_id,event_id,session_id)
 WHERE state='published' AND manual_workflow_version=1;
CREATE UNIQUE INDEX manual_precise_position_exclusive ON eogp.event_allocations(organization_id,allocation_revision_id,snapshot_object_id)
 WHERE allocation_kind='position' AND assignment_state IN('committed','locked') AND manual_workflow_version=1;
REVOKE ALL ON FUNCTION eogp.guard_manual_allocation_revision(),eogp.guard_manual_allocation_row(),eogp.guard_manual_allocation_metadata(),
 eogp.guard_manual_allocation_journal(),eogp.guard_manual_allocation_review(),eogp.guard_manual_allocation_lock(),eogp.check_manual_allocation_complete()
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- There were no staff allocation commands before this boundary. Preserve every
-- legacy row without inferred ownership; runtime reads and writes now use the
-- explicitly scoped command/projection entry points rather than tenant-only DML.
REVOKE ALL ON eogp.event_allocation_revisions,eogp.event_allocation_runs,eogp.event_allocations,eogp.event_allocation_locks FROM eventor_runtime;

CREATE FUNCTION eogp.lock_manual_allocation_cleanup_context(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE event_status text;session_status text;
BEGIN
 PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);
 SELECT status INTO event_status FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR UPDATE;
 SELECT status INTO session_status FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_event AND id=p_event_session FOR UPDATE;
 IF event_status IS NULL OR session_status IS NULL THEN RAISE EXCEPTION 'allocation session unavailable' USING ERRCODE='P0002';END IF;
 IF event_status NOT IN('draft','planned','scheduled','active') OR session_status NOT IN('planned','scheduled','active') THEN
  RAISE EXCEPTION 'closed allocation plans are read only' USING ERRCODE='55000';END IF;
END;
$$;
CREATE FUNCTION eogp.change_manual_allocation_state(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_command uuid,
 p_head uuid,p_published uuid,p_kind text,p_reason text,p_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prior jsonb;revision_id uuid;actor_name text;receipt jsonb;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN('draft.discard','plan.withdraw') OR p_confirmed IS DISTINCT FROM true OR p_reason IS NULL
  OR length(btrim(p_reason)) NOT BETWEEN 2 AND 2000 OR p_reason ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'explicit reasoned allocation action required' USING ERRCODE='22023';END IF;
 prior:=eogp.begin_manual_allocation_command(p_org,p_actor,p_staff_session,p_event,p_event_session,p_command,p_kind,
  jsonb_build_object('expectedHeadRevisionId',p_head,'expectedPublishedRevisionId',p_published,'reason',p_reason,'confirmed',p_confirmed));
 IF prior IS NOT NULL THEN PERFORM eogp.assert_manual_allocation_command_final(p_org,p_actor,p_staff_session,p_command,false);RETURN jsonb_build_object('receipt',prior,'createdNow',false);END IF;
 PERFORM eogp.lock_manual_allocation_cleanup_context(p_org,p_actor,p_staff_session,p_event,p_event_session);
 PERFORM eogp.assert_manual_allocation_heads(p_org,p_event,p_event_session,p_head,p_published);
 IF p_kind='draft.discard' THEN
  SELECT r.id INTO revision_id FROM eogp.event_allocation_revisions r JOIN eogp.event_manual_allocation_metadata m ON m.organization_id=r.organization_id AND m.revision_id=r.id
   WHERE r.organization_id=p_org AND r.event_id=p_event AND r.session_id=p_event_session AND r.id=p_head AND r.state='draft';
 ELSE
  IF EXISTS(SELECT 1 FROM eogp.event_allocation_revisions r JOIN eogp.event_manual_allocation_metadata m ON m.organization_id=r.organization_id AND m.revision_id=r.id
   WHERE r.organization_id=p_org AND r.event_id=p_event AND r.session_id=p_event_session AND r.state='draft') THEN
   RAISE EXCEPTION 'discard the working draft before withdrawing the published plan' USING ERRCODE='P2681';END IF;
  IF EXISTS(SELECT 1 FROM eogp.event_allocation_locks WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND released_at IS NULL) THEN
   RAISE EXCEPTION 'explicitly unlock protected placements before withdrawal' USING ERRCODE='P2681';END IF;
  SELECT r.id INTO revision_id FROM eogp.event_allocation_revisions r JOIN eogp.event_manual_allocation_metadata m ON m.organization_id=r.organization_id AND m.revision_id=r.id
   WHERE r.organization_id=p_org AND r.event_id=p_event AND r.session_id=p_event_session AND r.id=p_published AND r.state='published';
 END IF;
 IF revision_id IS NULL THEN RAISE EXCEPTION 'current manual revision required' USING ERRCODE='P2681';END IF;
 PERFORM eogp.assert_manual_allocation_revision_graph(p_org,revision_id);
 UPDATE eogp.event_allocation_revisions SET state='withdrawn' WHERE organization_id=p_org AND id=revision_id;
 SELECT u.display_name INTO actor_name FROM eogp.users u JOIN eogp.organization_memberships m ON m.user_id=u.id WHERE m.organization_id=p_org AND m.id=p_actor;
 receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'sessionId',p_event_session,'action',p_kind,'revisionId',revision_id,
  'recordedAt',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'recordedByName',actor_name);
 RETURN eogp.finish_manual_allocation_command(p_org,p_actor,p_staff_session,p_command,receipt);
END;
$$;
CREATE FUNCTION eogp.change_manual_allocation_lock(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_command uuid,
 p_head uuid,p_published uuid,p_kind text,p_participation uuid,p_target text,p_expected_lock uuid,p_reason text,p_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prior jsonb;model jsonb;published eogp.event_allocation_revisions;current_lock eogp.event_allocation_locks;
 lock_id uuid;actor_name text;locker_name text;receipt jsonb;at_time timestamptz;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN('placement.lock','placement.unlock') OR p_participation IS NULL OR p_target IS NULL OR p_confirmed IS DISTINCT FROM true
  OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 2 AND 2000 OR p_reason ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'explicit reasoned placement lock action required' USING ERRCODE='22023';END IF;
 prior:=eogp.begin_manual_allocation_command(p_org,p_actor,p_staff_session,p_event,p_event_session,p_command,p_kind,
  jsonb_build_object('expectedHeadRevisionId',p_head,'expectedPublishedRevisionId',p_published,'participationId',p_participation,
   'targetId',p_target,'expectedLockId',p_expected_lock,'reason',p_reason,'confirmed',p_confirmed));
 IF prior IS NOT NULL THEN PERFORM eogp.assert_manual_allocation_command_final(p_org,p_actor,p_staff_session,p_command,false);RETURN jsonb_build_object('receipt',prior,'createdNow',false);END IF;
 IF p_kind='placement.lock' THEN model:=eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,p_event,p_event_session,true);
 ELSE PERFORM eogp.lock_manual_allocation_cleanup_context(p_org,p_actor,p_staff_session,p_event,p_event_session);END IF;
 PERFORM eogp.assert_manual_allocation_heads(p_org,p_event,p_event_session,p_head,p_published);
 SELECT * INTO published FROM eogp.event_allocation_revisions r WHERE r.organization_id=p_org AND r.event_id=p_event AND r.session_id=p_event_session AND r.id=p_published AND r.state='published' FOR UPDATE;
 IF published.id IS NULL THEN RAISE EXCEPTION 'current published manual plan required' USING ERRCODE='P2681';END IF;
 PERFORM eogp.assert_manual_allocation_revision_graph(p_org,p_published);
 IF NOT EXISTS(SELECT 1 FROM eogp.event_allocations WHERE organization_id=p_org AND allocation_revision_id=p_published AND participation_id=p_participation AND constraints_snapshot->>'targetId'=lower(p_target)) THEN
  RAISE EXCEPTION 'review the actual published placement before locking or unlocking' USING ERRCODE='P2681';END IF;
 SELECT * INTO current_lock FROM eogp.event_allocation_locks WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND participation_id=p_participation AND released_at IS NULL FOR UPDATE;
 IF current_lock.id IS DISTINCT FROM p_expected_lock THEN RAISE EXCEPTION 'placement lock changed' USING ERRCODE='P2681';END IF;
 SELECT u.display_name INTO actor_name FROM eogp.users u JOIN eogp.organization_memberships m ON m.user_id=u.id WHERE m.organization_id=p_org AND m.id=p_actor;
 at_time:=clock_timestamp();
 IF p_kind='placement.lock' THEN
  IF current_lock.id IS NOT NULL THEN RAISE EXCEPTION 'placement is already protected' USING ERRCODE='P2681';END IF;
  IF eogp.analyze_manual_allocation(model,published.rules_snapshot->'analysis'->'assignments')->>'valid' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'published placements require correction before another lock' USING ERRCODE='P2683';END IF;
  lock_id:=gen_random_uuid();locker_name:=actor_name;
  INSERT INTO eogp.event_allocation_locks(id,organization_id,event_id,session_id,participation_id,locked_by_membership_id,lock_reason,created_at)
  VALUES(lock_id,p_org,p_event,p_event_session,p_participation,p_actor,p_reason,at_time);
 ELSE
  IF current_lock.id IS NULL THEN RAISE EXCEPTION 'current placement lock required' USING ERRCODE='P2681';END IF;
  SELECT c.receipt->>'lockedByName' INTO locker_name FROM eogp.event_manual_allocation_commands c WHERE c.organization_id=p_org AND c.kind='placement.lock' AND c.receipt->>'lockId'=current_lock.id::text;
  IF NOT FOUND THEN RAISE EXCEPTION 'legacy lock requires separate correction' USING ERRCODE='P2682';END IF;
  lock_id:=current_lock.id;
  UPDATE eogp.event_allocation_locks SET released_at=at_time WHERE organization_id=p_org AND id=lock_id;
 END IF;
 receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'sessionId',p_event_session,'action',p_kind,'lockId',lock_id,
  'participationId',p_participation,'targetId',lower(p_target),'lockedByName',locker_name,
  'recordedAt',to_char(at_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'recordedByName',actor_name);
 RETURN eogp.finish_manual_allocation_command(p_org,p_actor,p_staff_session,p_command,receipt);
END;
$$;
CREATE FUNCTION eogp.assert_manual_allocation_command_final(p_org uuid,p_actor uuid,p_staff_session uuid,p_command uuid,p_require_current boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_manual_allocation_commands;revision eogp.event_allocation_revisions;metadata eogp.event_manual_allocation_metadata;
 model jsonb;heads jsonb;lock_row eogp.event_allocation_locks;scope_heads jsonb;event_status text;
BEGIN
 IF p_require_current IS NULL THEN RAISE EXCEPTION 'explicit allocation final-check intent required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_manual_allocation_session(p_org,p_actor,p_staff_session);
 SELECT * INTO saved FROM eogp.event_manual_allocation_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND OR saved.finished_at IS NULL OR saved.receipt IS NULL THEN RAISE EXCEPTION 'recorded allocation command required' USING ERRCODE='P2682';END IF;
 IF saved.kind='seating.enable' THEN
  PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,saved.event_id);
  IF p_require_current THEN
   SELECT status INTO event_status FROM eogp.events WHERE organization_id=p_org AND id=saved.event_id FOR UPDATE;
   IF event_status NOT IN('draft','planned','scheduled','active') OR NOT EXISTS(SELECT 1 FROM eogp.event_capability_overrides WHERE organization_id=p_org AND event_id=saved.event_id AND capability_code='seating' AND enabled) THEN
    RAISE EXCEPTION 'seating enablement context changed during commit' USING ERRCODE='P2681';END IF;
  END IF;
  PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,saved.event_id);RETURN;
 END IF;
 PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,saved.event_id);
 IF saved.receipt ? 'revisionId' THEN
  PERFORM eogp.assert_manual_allocation_revision_graph(p_org,(saved.receipt->>'revisionId')::uuid);
  SELECT * INTO revision FROM eogp.event_allocation_revisions WHERE organization_id=p_org AND id=(saved.receipt->>'revisionId')::uuid;
  SELECT * INTO metadata FROM eogp.event_manual_allocation_metadata WHERE organization_id=p_org AND revision_id=revision.id;
  IF revision.event_id IS DISTINCT FROM saved.event_id OR revision.session_id IS DISTINCT FROM saved.session_id
   OR(saved.kind IN('draft.save','plan.publish') AND(metadata.command_id IS DISTINCT FROM p_command OR metadata.actor_membership_id IS DISTINCT FROM p_actor)) THEN
   RAISE EXCEPTION 'allocation receipt does not match its revision' USING ERRCODE='P2682';END IF;
 END IF;
 IF saved.kind IN('placement.lock','placement.unlock') THEN
  SELECT * INTO lock_row FROM eogp.event_allocation_locks WHERE organization_id=p_org AND id=(saved.receipt->>'lockId')::uuid;
  IF NOT FOUND OR lock_row.event_id IS DISTINCT FROM saved.event_id OR lock_row.session_id IS DISTINCT FROM saved.session_id
   OR lock_row.participation_id::text IS DISTINCT FROM saved.receipt->>'participationId' THEN
   RAISE EXCEPTION 'allocation lock receipt is unavailable' USING ERRCODE='P2682';END IF;
  PERFORM eogp.assert_manual_allocation_revision_graph(p_org,(saved.request->>'expectedPublishedRevisionId')::uuid);
 END IF;
 IF p_require_current THEN
  heads:=eogp.manual_allocation_heads(p_org,saved.event_id,saved.session_id);
  IF saved.kind IN('draft.save','plan.publish') THEN
   model:=eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,saved.event_id,saved.session_id,true);
   IF heads->>'expectedHeadRevisionId' IS DISTINCT FROM revision.id::text OR revision.state IS DISTINCT FROM (CASE saved.kind WHEN 'plan.publish' THEN 'published' ELSE 'draft' END)
    OR model->>'contextHash' IS DISTINCT FROM metadata.context_hash
    OR eogp.analyze_manual_allocation(model,revision.rules_snapshot->'analysis'->'assignments') IS DISTINCT FROM revision.rules_snapshot->'analysis' THEN
    RAISE EXCEPTION 'manual allocation changed during final commit effects' USING ERRCODE='P2681';END IF;
   IF saved.kind='plan.publish' AND heads->>'expectedPublishedRevisionId' IS DISTINCT FROM revision.id::text THEN
    RAISE EXCEPTION 'published allocation head changed' USING ERRCODE='P2681';END IF;
   IF saved.kind='plan.publish' AND NOT EXISTS(SELECT 1 FROM eogp.event_manual_allocation_reviews r
    WHERE r.organization_id=p_org AND r.review_id=metadata.review_id
     AND r.actor_membership_id=p_actor AND r.staff_session_id=saved.staff_session_id
     AND r.fingerprint=saved.request->>'fingerprint' AND r.context_hash=metadata.context_hash
     AND r.reviewed_at>=clock_timestamp()-interval '15 minutes') THEN
    RAISE EXCEPTION 'manual publication review expired during final effects' USING ERRCODE='P2681';END IF;
   IF saved.kind='draft.save' AND heads->>'expectedPublishedRevisionId' IS DISTINCT FROM saved.request->>'expectedPublishedRevisionId' THEN
    RAISE EXCEPTION 'published baseline changed during draft save' USING ERRCODE='P2681';END IF;
  ELSIF saved.kind IN('draft.discard','plan.withdraw') THEN
   PERFORM eogp.lock_manual_allocation_cleanup_context(p_org,p_actor,p_staff_session,saved.event_id,saved.session_id);
   IF revision.state<>'withdrawn' OR heads->>'expectedHeadRevisionId' IS DISTINCT FROM saved.request->>'expectedHeadRevisionId'
    OR(saved.kind='draft.discard' AND heads->>'expectedPublishedRevisionId' IS DISTINCT FROM saved.request->>'expectedPublishedRevisionId')
    OR(saved.kind='plan.withdraw' AND heads->>'expectedPublishedRevisionId' IS NOT NULL) THEN
    RAISE EXCEPTION 'allocation cleanup changed during commit' USING ERRCODE='P2681';END IF;
  ELSE
   PERFORM eogp.assert_manual_allocation_heads(p_org,saved.event_id,saved.session_id,(saved.request->>'expectedHeadRevisionId')::uuid,(saved.request->>'expectedPublishedRevisionId')::uuid);
   IF saved.kind='placement.lock' THEN
    model:=eogp.build_manual_allocation_model(p_org,p_actor,p_staff_session,saved.event_id,saved.session_id,true);
    IF lock_row.released_at IS NOT NULL THEN RAISE EXCEPTION 'new lock was released during commit' USING ERRCODE='P2681';END IF;
   ELSE
    PERFORM eogp.lock_manual_allocation_cleanup_context(p_org,p_actor,p_staff_session,saved.event_id,saved.session_id);
    IF lock_row.released_at IS NULL THEN RAISE EXCEPTION 'unlock was not recorded' USING ERRCODE='P2681';END IF;
   END IF;
  END IF;
 END IF;
 PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,saved.event_id);
END;
$$;
CREATE FUNCTION eogp.recover_manual_allocation_command(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_command uuid,p_kind text,p_request jsonb,p_require_current boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_manual_allocation_commands;digest text;
BEGIN
 IF p_kind='seating.enable' THEN PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,p_event);
 ELSE PERFORM eogp.assert_manual_allocation_actor(p_org,p_actor,p_staff_session,p_event);END IF;
 SELECT * INTO saved FROM eogp.event_manual_allocation_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 digest:=encode(sha256(convert_to(jsonb_build_object('eventId',p_event,'sessionId',p_event_session,'kind',p_kind,'request',p_request)::text,'UTF8')),'hex');
 IF NOT FOUND OR saved.finished_at IS NULL THEN RAISE EXCEPTION 'original recorded command required' USING ERRCODE='P2682';END IF;
 IF saved.kind IS DISTINCT FROM p_kind OR saved.event_id IS DISTINCT FROM p_event OR saved.session_id IS DISTINCT FROM p_event_session OR saved.request_hash IS DISTINCT FROM digest THEN
  RAISE EXCEPTION 'allocation command identifier has another meaning' USING ERRCODE='23505';END IF;
 PERFORM eogp.assert_manual_allocation_command_final(p_org,p_actor,p_staff_session,p_command,p_require_current);
 RETURN saved.receipt;
END;
$$;
REVOKE ALL ON FUNCTION eogp.lock_manual_allocation_cleanup_context(uuid,uuid,uuid,uuid,uuid),
 eogp.change_manual_allocation_state(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,boolean),
 eogp.change_manual_allocation_lock(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,text,uuid,text,boolean),
 eogp.assert_manual_allocation_command_final(uuid,uuid,uuid,uuid,boolean),
 eogp.recover_manual_allocation_command(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

GRANT EXECUTE ON FUNCTION eogp.list_manual_allocation_events(uuid,uuid,uuid,integer),eogp.list_manual_allocation_sessions(uuid,uuid,uuid,uuid,integer),
 eogp.read_manual_allocation_workspace(uuid,uuid,uuid,uuid,uuid,integer),eogp.read_manual_allocation_revision(uuid,uuid,uuid,uuid,uuid,uuid),
 eogp.preview_manual_allocation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.read_event_seating_state(uuid,uuid,uuid,uuid),
 eogp.enable_event_seating(uuid,uuid,uuid,uuid,uuid,boolean),eogp.save_manual_allocation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text),
 eogp.review_manual_allocation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text),eogp.publish_manual_allocation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,text,jsonb,boolean),
 eogp.change_manual_allocation_state(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,boolean),
 eogp.change_manual_allocation_lock(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,text,uuid,text,boolean),
 eogp.recover_manual_allocation_command(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean)
 TO eventor_runtime;
