-- ADR0100. UNPUBLISHED candidate283; no activation or verification credit.
-- Canonical plan facts and explicit conjunctive thresholds; no stage bypass.
CREATE FUNCTION eogp.ppa_conditions_validate(p_conditions jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE item jsonb;ids uuid[]:='{}';id uuid;
BEGIN
 IF jsonb_typeof(p_conditions) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'explicit condition array required' USING ERRCODE='22023';END IF;
 IF jsonb_array_length(p_conditions) NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'one to ten explicit conditions required' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_conditions) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'explicit condition object required' USING ERRCODE='22023';END IF;
  IF NOT(item ?& ARRAY['conditionId','fact','operator','threshold']) OR item-ARRAY['conditionId','fact','operator','threshold']<>'{}'::jsonb
   OR jsonb_typeof(item->'conditionId') IS DISTINCT FROM 'string' OR(item->>'conditionId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR jsonb_typeof(item->'fact') IS DISTINCT FROM 'string' OR item->>'fact' NOT IN('windowCount','unplannedTaskCount')
   OR jsonb_typeof(item->'operator') IS DISTINCT FROM 'string' OR item->>'operator' NOT IN('at_least','at_most')
   OR jsonb_typeof(item->'threshold') IS DISTINCT FROM 'number' OR(item->>'threshold')!~'^(0|[1-9][0-9]{0,8})$'
  THEN RAISE EXCEPTION 'allowlisted typed condition required' USING ERRCODE='22023';END IF;
  id:=(item->>'conditionId')::uuid;
  IF id=ANY(ids) THEN RAISE EXCEPTION 'distinct stable condition identities required' USING ERRCODE='22023';END IF;
  ids:=array_append(ids,id);
 END LOOP;
END;
$$;

CREATE FUNCTION eogp.ppa_conditions_evaluate(p_conditions jsonb,p_facts jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE item jsonb;trace jsonb:='[]';actual integer;required integer;satisfied boolean;all_met boolean:=true;key text;
BEGIN
 PERFORM eogp.ppa_conditions_validate(p_conditions);
 IF jsonb_typeof(p_facts) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'explicit typed condition facts required' USING ERRCODE='22023';END IF;
 IF NOT(p_facts ?& ARRAY['windowCount','unplannedTaskCount']) OR p_facts-ARRAY['windowCount','unplannedTaskCount']<>'{}'::jsonb THEN RAISE EXCEPTION 'exact allowlisted facts required' USING ERRCODE='22023';END IF;
 FOREACH key IN ARRAY ARRAY['windowCount','unplannedTaskCount'] LOOP
  IF jsonb_typeof(p_facts->key) IS DISTINCT FROM 'number' OR(p_facts->>key)!~'^(0|[1-9][0-9]{0,8})$' THEN RAISE EXCEPTION 'nonnegative integer condition fact required' USING ERRCODE='22023';END IF;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(p_conditions) LOOP
  actual:=(p_facts->>(item->>'fact'))::integer;required:=(item->>'threshold')::integer;
  satisfied:=CASE item->>'operator' WHEN 'at_least' THEN actual>=required WHEN 'at_most' THEN actual<=required END;
  all_met:=all_met AND satisfied;trace:=trace||jsonb_build_array(item||jsonb_build_object('actual',actual,'satisfied',satisfied));
 END LOOP;
 RETURN jsonb_build_object('facts',p_facts,'allSatisfied',all_met,'conditions',trace);
END;
$$;

CREATE FUNCTION eogp.ppa_conditions_subject(p_org uuid,p_event uuid,p_version integer,p_document jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r eogp.event_timetable_revisions;facts jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'approval tenant required' USING ERRCODE='42501';END IF;
 IF p_document->'format' IS DISTINCT FROM '3'::jsonb THEN RETURN NULL;END IF;
 SELECT * INTO r FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 IF NOT FOUND OR r.planning_format<>2 OR r.source_snapshot->'inventoryLimited' IS DISTINCT FROM 'false'::jsonb
  OR r.source_snapshot->'invalidPlacedCount' IS DISTINCT FROM '0'::jsonb THEN RAISE EXCEPTION 'complete canonical production facts required' USING ERRCODE='P2801';END IF;
 PERFORM eogp.assert_timetable_graph(p_org,p_event,p_version);
 facts:=jsonb_build_object('windowCount',jsonb_array_length(eogp.timetable_windows(p_org,p_event,p_version)),'unplannedTaskCount',r.source_snapshot->'unplannedCount');
 RETURN eogp.ppa_conditions_evaluate(p_document->'conditions',facts)||jsonb_build_object('planVersion',p_version,'sourceFingerprint',r.source_fingerprint);
END;
$$;

CREATE FUNCTION eogp.ppa_conditions_assert(p_org uuid,p_event uuid,p_version integer,p_document jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_document->'format'='3'::jsonb AND(eogp.ppa_conditions_subject(p_org,p_event,p_version,p_document)->'allSatisfied') IS DISTINCT FROM 'true'::jsonb
 THEN RAISE EXCEPTION 'reviewed subject does not satisfy every configured publication condition' USING ERRCODE='P2801';END IF;
END;
$$;

CREATE FUNCTION eogp.preview_production_approval_conditions(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE preview jsonb;evaluation jsonb;
BEGIN
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,true,true);
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'explicit synthetic condition review required' USING ERRCODE='22023';END IF;
 IF NOT(p_input ?& ARRAY['policy','facts']) OR p_input-ARRAY['policy','facts']<>'{}'::jsonb OR p_input#>'{policy,format}' IS DISTINCT FROM '3'::jsonb
 THEN RAISE EXCEPTION 'exact conditional policy and synthetic facts required' USING ERRCODE='22023';END IF;
 preview:=eogp.preview_production_approval_policy(p_org,p_actor,p_staff,p_event,p_input->'policy');
 evaluation:=eogp.ppa_conditions_evaluate(p_input#>'{policy,conditions}',p_input->'facts');
 PERFORM eogp.ppa_actor(p_org,p_actor,p_staff,p_event,true,true);
 RETURN jsonb_build_object('preview',preview,'synthetic',true,'evaluation',evaluation);
END;
$$;

DO $$ DECLARE routine record;BEGIN
 FOR routine IN SELECT oid::regprocedure::text signature FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND proname IN('ppa_conditions_validate','ppa_conditions_evaluate','ppa_conditions_subject','ppa_conditions_assert','preview_production_approval_conditions') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine.signature);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION eogp.preview_production_approval_conditions(uuid,uuid,uuid,uuid,jsonb) TO eventor_runtime;


-- Exact reviewed body replacements; original function identities and ACLs retained.

CREATE OR REPLACE FUNCTION eogp.ppa_validate(p_action text,p_input jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE keys text[];item jsonb;n integer;
BEGIN
 keys:=CASE p_action WHEN 'preview' THEN ARRAY['expectedVersion','enabled','reviewerMembershipIds','quorum']
  WHEN 'policy' THEN ARRAY['expectedVersion','enabled','reviewerMembershipIds','quorum','reviewFingerprint','reviewed','reason']
  WHEN 'submit' THEN ARRAY['expectedVersion','expectedPolicyVersion','expectedPlanVersion','sourceFingerprint','validUntil','reviewed','reason']
  WHEN 'decide' THEN ARRAY['expectedVersion','decision','reviewed','reason']
  WHEN 'withdraw' THEN ARRAY['expectedVersion','reviewed','reason'] WHEN 'execute' THEN ARRAY['expectedVersion','reviewed','reason'] END;
 IF p_action IN('preview','policy') AND p_input ? 'format' THEN keys:=ARRAY['expectedVersion','enabled','format','stages']||CASE WHEN p_action='policy' THEN ARRAY['reviewFingerprint','reviewed','reason'] ELSE '{}'::text[] END;END IF;
 IF p_action IN('preview','policy') AND p_input->'format'='3'::jsonb THEN keys:=keys||ARRAY['conditions'];END IF;
 IF p_action='decide' AND(p_input ? 'stageId' OR p_input ? 'stageFingerprint') THEN keys:=keys||ARRAY['stageId','stageFingerprint'];END IF;
 IF keys IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'documented approval action required' USING ERRCODE='22023';END IF;
 IF NOT(p_input ?& keys) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE NOT(k=ANY(keys)))
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$'
  OR(p_input->>'expectedVersion')::integer>=999999999 THEN RAISE EXCEPTION 'strict approval fields/version required' USING ERRCODE='22023';END IF;
 IF p_action<>'preview' AND(p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p_input->'reason') IS DISTINCT FROM 'string'
  OR length(btrim(p_input->>'reason')) NOT BETWEEN 2 AND 2000 OR(p_input->>'reason')~'[[:cntrl:]]') THEN RAISE EXCEPTION 'explicit reviewed approval reason required' USING ERRCODE='22023';END IF;
 IF p_action IN('preview','policy') THEN
  IF p_input ? 'format' THEN
   IF (p_input->'format' IS DISTINCT FROM '2'::jsonb AND p_input->'format' IS DISTINCT FROM '3'::jsonb) OR p_input->'enabled' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'explicit enabled ordered policy format required' USING ERRCODE='22023';END IF;
   PERFORM eogp.ppa_seq_validate(p_input->'stages');
   IF p_input->'format'='3'::jsonb THEN PERFORM eogp.ppa_conditions_validate(p_input->'conditions');END IF;
  ELSE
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
  END IF;
  IF p_action='policy' AND(jsonb_typeof(p_input->'reviewFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'reviewFingerprint')!~'^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'current policy review required' USING ERRCODE='22023';END IF;
 END IF;
 IF p_action='submit' THEN
  IF jsonb_typeof(p_input->'expectedPolicyVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedPolicyVersion')!~'^[1-9][0-9]{0,8}$'
   OR jsonb_typeof(p_input->'expectedPlanVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedPlanVersion')!~'^[1-9][0-9]{0,8}$'
   OR p_input->'expectedVersion'<>'0'::jsonb OR jsonb_typeof(p_input->'sourceFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'sourceFingerprint')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'exact reviewed subject/policy required' USING ERRCODE='22023';END IF;
  PERFORM eogp.readiness_instant(p_input->'validUntil');
 END IF;
 IF p_action IN('preview','policy') AND p_input->'format'='3'::jsonb THEN keys:=keys||ARRAY['conditions'];END IF;
 IF p_action='decide' AND(jsonb_typeof(p_input->'decision') IS DISTINCT FROM 'string' OR p_input->>'decision' NOT IN('approve','reject','return','withdraw')) THEN RAISE EXCEPTION 'explicit independent decision required' USING ERRCODE='22023';END IF;
 IF p_action IN('preview','policy') AND p_input->'format'='3'::jsonb THEN keys:=keys||ARRAY['conditions'];END IF;
 IF p_action='decide' AND p_input ? 'stageId' AND(jsonb_typeof(p_input->'stageId') IS DISTINCT FROM 'string' OR(p_input->>'stageId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR jsonb_typeof(p_input->'stageFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'stageFingerprint')!~'^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'explicit exact stage review required' USING ERRCODE='22023';END IF;
END;
$$;

CREATE OR REPLACE FUNCTION eogp.ppa_seq_basis(p_document jsonb,p_votes jsonb,p_stage uuid) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE stage jsonb;preceding jsonb:='[]';stage_votes jsonb;
BEGIN
 IF (p_document->'format' IS DISTINCT FROM '2'::jsonb AND p_document->'format' IS DISTINCT FROM '3'::jsonb) OR jsonb_typeof(p_document->'stages') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_votes) IS DISTINCT FROM 'array' OR p_stage IS NULL THEN RAISE EXCEPTION 'explicit ordered review basis required' USING ERRCODE='22023';END IF;
 FOR stage IN SELECT value FROM jsonb_array_elements(p_document->'stages') LOOP
  IF stage->>'stageId'=p_stage::text THEN RETURN eogp.ppa_hash(jsonb_build_object('stageId',p_stage,'precedingVotes',preceding));END IF;
  SELECT coalesce(jsonb_agg(value ORDER BY value->>'membershipId'),'[]') INTO stage_votes FROM jsonb_array_elements(p_votes) WHERE value->>'stageId'=stage->>'stageId';
  preceding:=preceding||jsonb_build_array(jsonb_build_object('stageId',stage->'stageId','votes',stage_votes));
 END LOOP;
 RAISE EXCEPTION 'selected review stage unavailable' USING ERRCODE='22023';
END;
$$;

CREATE OR REPLACE FUNCTION eogp.ppa_seq_recorded(p_document jsonb,p_votes jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE stage jsonb;vote jsonb;stages jsonb:='[]';fingerprint text;approvals integer;quorum integer;total integer:=0;all_met boolean:=true;active uuid;stale boolean;overall text;
BEGIN
 IF (p_document->'format' IS DISTINCT FROM '2'::jsonb AND p_document->'format' IS DISTINCT FROM '3'::jsonb) OR jsonb_typeof(p_document->'stages') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_document->'stages')=0 OR jsonb_typeof(p_votes) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'explicit ordered recorded progress required' USING ERRCODE='22023';END IF;
 FOR vote IN SELECT value FROM jsonb_array_elements(p_votes) LOOP
  IF jsonb_typeof(vote) IS DISTINCT FROM 'object' OR NOT(vote ?& ARRAY['membershipId','name','recordedAt','commandId','decision','stageId','stageFingerprint'])
   OR vote-ARRAY['membershipId','name','recordedAt','commandId','decision','stageId','stageFingerprint']<>'{}'::jsonb
   OR vote->>'decision' NOT IN('approve','reject','return','withdraw') OR jsonb_typeof(vote->'decision') IS DISTINCT FROM 'string'
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_document->'stages') s WHERE s->>'stageId'=vote->>'stageId'
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(s->'reviewers') r WHERE r->>'membershipId'=vote->>'membershipId'))
   OR jsonb_typeof(vote->'stageFingerprint') IS DISTINCT FROM 'string' OR(vote->>'stageFingerprint')!~'^[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'recorded stage vote differs from configured scope' USING ERRCODE='22023';END IF;
 END LOOP;
 IF(SELECT count(*) FROM jsonb_array_elements(p_votes))<>(SELECT count(DISTINCT(value->>'stageId',value->>'membershipId')) FROM jsonb_array_elements(p_votes)) THEN RAISE EXCEPTION 'one current vote per stage and member required' USING ERRCODE='22023';END IF;
 FOR stage IN SELECT value FROM jsonb_array_elements(p_document->'stages') LOOP
  fingerprint:=eogp.ppa_seq_basis(p_document,p_votes,(stage->>'stageId')::uuid);quorum:=(stage->>'quorum')::integer;
  SELECT count(*)::integer INTO approvals FROM jsonb_array_elements(p_votes) WHERE value->>'stageId'=stage->>'stageId' AND value->>'decision'='approve' AND value->>'stageFingerprint'=fingerprint;
  SELECT EXISTS(SELECT 1 FROM jsonb_array_elements(p_votes) WHERE value->>'stageId'=stage->>'stageId' AND value->>'decision'='approve' AND value->>'stageFingerprint'<>fingerprint) INTO stale;
  IF approvals<quorum THEN all_met:=false;IF active IS NULL THEN active:=(stage->>'stageId')::uuid;END IF;END IF;
  total:=total+least(approvals,quorum);
  stages:=stages||jsonb_build_array(jsonb_build_object('stageId',stage->'stageId','name',stage->'name','quorum',quorum,'stageFingerprint',fingerprint,'recordedApprovalCount',approvals,'hasStaleApprovals',stale,'recordedSatisfied',approvals>=quorum));
 END LOOP;
 overall:=CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(p_votes) WHERE value->>'decision'='reject') THEN 'rejected'
  WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(p_votes) WHERE value->>'decision'='return') THEN 'returned' WHEN all_met THEN 'approved' ELSE 'under_review' END;
 RETURN jsonb_build_object('stage',overall,'activeStageId',active,'recordedApprovalCount',total,'stages',stages);
END;
$$;

CREATE OR REPLACE FUNCTION eogp.ppa_seq_current_counts(p_org uuid,p_event uuid,p_proposer uuid,p_document jsonb,p_votes jsonb,p_executor uuid DEFAULT NULL,p_potential boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE member uuid;locked uuid[]:='{}';eligible uuid[];at_time timestamptz;recorded jsonb;stage jsonb;row_item jsonb;stages jsonb:='[]';count_now integer;required integer;total integer:=0;all_met boolean:=true;active uuid;fingerprint text;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'approval tenant required' USING ERRCODE='42501';END IF;
 IF p_potential IS NULL OR p_proposer IS NULL OR (p_document->'format' IS DISTINCT FROM '2'::jsonb AND p_document->'format' IS DISTINCT FROM '3'::jsonb) THEN RAISE EXCEPTION 'explicit staged count purpose required' USING ERRCODE='22023';END IF;
 recorded:=eogp.ppa_seq_recorded(p_document,p_votes);
 FOR member IN SELECT DISTINCT(value->>'membershipId')::uuid FROM jsonb_array_elements(p_document->'reviewers') ORDER BY(value->>'membershipId')::uuid LOOP
  IF eogp.ppa_qualified(p_org,member,p_event) THEN locked:=array_append(locked,member);END IF;
 END LOOP;
 at_time:=clock_timestamp();
 SELECT coalesce(array_agg(selected.member ORDER BY selected.member),'{}'::uuid[]) INTO eligible FROM unnest(locked) selected(member)
  JOIN eogp.organization_memberships m ON m.organization_id=p_org AND m.id=selected.member
  JOIN eogp.users u ON u.id=m.user_id JOIN eogp.organizations o ON o.id=m.organization_id
  WHERE m.status='active' AND u.status='active' AND o.status='active' AND selected.member<>p_proposer AND(p_executor IS NULL OR selected.member<>p_executor)
   AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['event.manage','task.assign']) needed(code) WHERE NOT EXISTS(
    SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
     WHERE g.organization_id=p_org AND g.membership_id=m.id AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>at_time)
      AND rp.permission_code=needed.code AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event))));
 FOR stage IN SELECT value FROM jsonb_array_elements(p_document->'stages') LOOP
  required:=(stage->>'quorum')::integer;fingerprint:=eogp.ppa_seq_basis(p_document,p_votes,(stage->>'stageId')::uuid);
  IF p_potential THEN
   SELECT count(*)::integer INTO count_now FROM jsonb_array_elements(stage->'reviewers') r WHERE(r->>'membershipId')::uuid=ANY(eligible);
  ELSE
   SELECT count(*)::integer INTO count_now FROM jsonb_array_elements(p_votes) v WHERE v->>'stageId'=stage->>'stageId'
    AND v->>'decision'='approve' AND v->>'stageFingerprint'=fingerprint AND(v->>'membershipId')::uuid=ANY(eligible);
  END IF;
  IF count_now<required THEN all_met:=false;IF active IS NULL THEN active:=(stage->>'stageId')::uuid;END IF;END IF;
  SELECT value INTO row_item FROM jsonb_array_elements(recorded->'stages') WHERE value->>'stageId'=stage->>'stageId';
  stages:=stages||jsonb_build_array(row_item||jsonb_build_object('currentApprovalCount',count_now,'currentSatisfied',count_now>=required));total:=total+least(count_now,required);
 END LOOP;
 RETURN jsonb_build_object('potential',p_potential,'allCurrentSatisfied',all_met,'activeStageId',active,'currentApprovalCount',total,'stages',stages,'asOf',at_time);
END;
$$;

CREATE OR REPLACE FUNCTION eogp.ppa_policy_document(p_org uuid,p_event uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE reviewers jsonb:='[]';member uuid;label text;ids jsonb;
BEGIN
 IF p_input ? 'format' THEN
  PERFORM eogp.ppa_seq_validate(p_input->'stages');
  SELECT jsonb_agg(to_jsonb(selected.member) ORDER BY selected.member) INTO ids FROM(SELECT DISTINCT lower(m#>>'{}') member FROM jsonb_array_elements(p_input->'stages') s CROSS JOIN LATERAL jsonb_array_elements(s->'reviewerMembershipIds') m) selected;
 ELSE ids:=p_input->'reviewerMembershipIds';END IF;
 FOR member IN SELECT(value#>>'{}')::uuid FROM jsonb_array_elements(ids) ORDER BY(value#>>'{}')::uuid LOOP
  IF NOT eogp.ppa_qualified(p_org,member,p_event) THEN RAISE EXCEPTION 'selected reviewer is no longer independently qualified' USING ERRCODE='P2801';END IF;
  SELECT u.display_name INTO label FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=member;
  reviewers:=reviewers||jsonb_build_array(jsonb_build_object('membershipId',member,'name',label));
 END LOOP;
 FOR member IN SELECT(value->>'membershipId')::uuid FROM jsonb_array_elements(reviewers) LOOP
  IF NOT eogp.ppa_qualified(p_org,member,p_event) THEN RAISE EXCEPTION 'selected reviewer qualification expired after a target wait' USING ERRCODE='P2801';END IF;
 END LOOP;
 IF p_input ? 'format' THEN RETURN eogp.ppa_seq_document(p_input->'stages',reviewers)||CASE WHEN p_input->'format'='3'::jsonb THEN jsonb_build_object('format',3,'conditions',p_input->'conditions') ELSE '{}'::jsonb END;END IF;
 RETURN jsonb_build_object('target','production_plan.publish','enabled',(p_input->>'enabled')::boolean,'reviewers',reviewers,'quorum',(p_input->>'quorum')::integer,'separation','submitter_and_executor');
END;
$$;

CREATE OR REPLACE FUNCTION eogp.ppa_assert_policy(p_org uuid,p_event uuid,p_version integer) RETURNS void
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
  OR(CASE WHEN r.request ? 'format' THEN r.document IS DISTINCT FROM(eogp.ppa_seq_document(r.request->'stages',r.document->'reviewers')||CASE WHEN r.request->'format'='3'::jsonb THEN jsonb_build_object('format',3,'conditions',r.request->'conditions') ELSE '{}'::jsonb END) ELSE (r.document ? 'format' OR r.document->'quorum' IS DISTINCT FROM r.request->'quorum' OR ids IS DISTINCT FROM(SELECT coalesce(jsonb_agg(to_jsonb(lower(value#>>'{}')) ORDER BY lower(value#>>'{}')),'[]') FROM jsonb_array_elements(r.request->'reviewerMembershipIds'))) END)
  OR r.request->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text OR r.request->>'reviewFingerprint' IS DISTINCT FROM r.review_fingerprint
  OR r.review_fingerprint IS DISTINCT FROM eogp.ppa_hash(jsonb_build_object('version',r.version-1,'document',r.document)) OR r.reason IS DISTINCT FROM btrim(r.request->>'reason')
  OR r.receipt IS DISTINCT FROM jsonb_build_object('commandId',r.command_id,'kind','policy','eventId',p_event,'version',r.version,'enabled',r.enabled,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot)
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id AND actor_kind='membership' AND action='event.production_approval.policy.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt)
 THEN RAISE EXCEPTION 'recorded policy meaning differs' USING ERRCODE='P2802';END IF;
END;
$$;

CREATE OR REPLACE FUNCTION eogp.ppa_assert_record(p_org uuid,p_event uuid,p_id uuid,p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.production_approval_revisions;previous eogp.production_approval_revisions;policy eogp.production_approval_policy_revisions;
 subject eogp.event_timetable_revisions;native eogp.event_timetable_revisions;expected_votes jsonb;expected_stage text;transition jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'approval tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'recorded approval unavailable' USING ERRCODE='P2802';END IF;
 PERFORM eogp.ppa_validate(r.action,r.request);PERFORM eogp.ppa_assert_policy(p_org,p_event,r.policy_version);
 SELECT * INTO policy FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.policy_version;
 SELECT * INTO subject FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.plan_version;
 IF NOT policy.enabled OR subject.version IS NULL OR subject.stage<>'reviewed' OR subject.planning_format<>2 OR subject.source_fingerprint IS DISTINCT FROM r.source_fingerprint
  OR r.reason IS DISTINCT FROM btrim(r.request->>'reason') THEN RAISE EXCEPTION 'approval subject/policy meaning differs' USING ERRCODE='P2802';END IF;
 PERFORM eogp.ppa_conditions_assert(p_org,p_event,r.plan_version,policy.document);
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
   IF policy.document ? 'format' THEN
    transition:=eogp.ppa_seq_transition(policy.document,previous.votes,r.actor_membership_id,r.actor_name_snapshot,r.recorded_at,r.command_id,r.request);
    expected_votes:=transition->'votes';expected_stage:=transition->>'stage';
   ELSE
    IF r.request ? 'stageId' OR r.request ? 'stageFingerprint' THEN RAISE EXCEPTION 'legacy decision carries staged fields' USING ERRCODE='P2802';END IF;
    expected_votes:=eogp.ppa_votes(previous.votes,r.actor_membership_id,r.actor_name_snapshot,r.recorded_at,r.command_id,r.request->>'decision');
    expected_stage:=eogp.ppa_recorded_stage(expected_votes,(policy.document->>'quorum')::integer);
   END IF;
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

CREATE OR REPLACE FUNCTION eogp.ppa_current(p_org uuid,p_event uuid,p_id uuid,p_version integer,p_executor uuid DEFAULT NULL,p_published integer DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE r eogp.production_approval_revisions;policy eogp.production_approval_policy_revisions;required integer;
BEGIN
 PERFORM eogp.ppa_assert_record(p_org,p_event,p_id,p_version);
 SELECT * INTO r FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id AND version=p_version;
 SELECT * INTO policy FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC LIMIT 1;
 IF NOT policy.enabled OR policy.version IS DISTINCT FROM r.policy_version THEN RAISE EXCEPTION 'approval policy changed or disabled' USING ERRCODE='P2801';END IF;
 PERFORM eogp.ppa_assert_policy(p_org,p_event,policy.version);
 IF NOT eogp.ppa_subject_current(p_org,p_event,r.plan_version,r.source_fingerprint,p_published) THEN RAISE EXCEPTION 'reviewed publication subject changed' USING ERRCODE='P2801';END IF;
 PERFORM eogp.ppa_conditions_assert(p_org,p_event,r.plan_version,policy.document);
 required:=(policy.document->>'quorum')::integer;
 IF p_executor IS NOT NULL THEN
  IF policy.document ? 'format' THEN
   IF(eogp.ppa_seq_current_counts(p_org,p_event,r.proposer_membership_id,policy.document,r.votes,p_executor,false)->'allCurrentSatisfied') IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'every current independent stage quorum required' USING ERRCODE='P2801';END IF;
  ELSIF eogp.ppa_count(p_org,p_event,r.proposer_membership_id,r.votes,p_executor)<required THEN RAISE EXCEPTION 'current independent execution quorum required' USING ERRCODE='P2801';END IF;
 END IF;
 IF r.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'approval deadline passed' USING ERRCODE='P2801';END IF;
END;
$$;

CREATE OR REPLACE FUNCTION eogp.execute_production_approval(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_id uuid,p_command uuid,p_action text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE previous eogp.production_approval_revisions;policy eogp.production_approval_policy_revisions;plan eogp.event_timetable_revisions;
 head integer;votes jsonb;stage text;proposer uuid;expiry timestamptz;plan_version integer;fingerprint text;recorded timestamptz;label text;receipt jsonb;native_request jsonb;native_receipt jsonb;core jsonb;counts jsonb;transition jsonb;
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
  PERFORM eogp.ppa_conditions_assert(p_org,p_event,plan_version,policy.document);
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
    IF policy.document ? 'format' THEN
     counts:=eogp.ppa_seq_current_counts(p_org,p_event,proposer,policy.document,votes,NULL,false);
     IF p_input->>'decision'<>'withdraw' AND p_input->>'stageId' IS DISTINCT FROM counts->>'activeStageId' THEN RAISE EXCEPTION 'review only the currently eligible stage' USING ERRCODE='P2801';END IF;
     transition:=eogp.ppa_seq_transition(policy.document,votes,p_actor,label,recorded,p_command,p_input);votes:=transition->'votes';stage:=transition->>'stage';
    ELSE
     IF p_input ? 'stageId' OR p_input ? 'stageFingerprint' THEN RAISE EXCEPTION 'legacy policy has no ordered stage' USING ERRCODE='22023';END IF;
     votes:=eogp.ppa_votes(votes,p_actor,label,recorded,p_command,p_input->>'decision');stage:=eogp.ppa_recorded_stage(votes,(policy.document->>'quorum')::integer);
    END IF;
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

CREATE OR REPLACE FUNCTION eogp.ppa_projection(p_org uuid,p_event uuid,p_id uuid,p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.production_approval_revisions;policy eogp.production_approval_policy_revisions;latest_policy integer;status text;count_now integer;can_decide boolean:=false;can_execute boolean:=false;open boolean;ev_status text;counts jsonb;staged boolean;
BEGIN
 SELECT * INTO r FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'approval request unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.ppa_assert_record(p_org,p_event,p_id,r.version);
 SELECT * INTO policy FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event AND version=r.policy_version;
 SELECT max(version) INTO latest_policy FROM eogp.production_approval_policy_revisions WHERE organization_id=p_org AND event_id=p_event;
 SELECT e.status INTO ev_status FROM eogp.events e WHERE e.organization_id=p_org AND e.id=p_event;
 staged:=policy.document ? 'format';status:=r.stage;
 IF staged THEN counts:=eogp.ppa_seq_current_counts(p_org,p_event,r.proposer_membership_id,policy.document,r.votes,NULL,false);count_now:=(counts->>'currentApprovalCount')::integer;ELSE count_now:=eogp.ppa_count(p_org,p_event,r.proposer_membership_id,r.votes);END IF;
 open:=r.stage IN('submitted','under_review','approved');
 IF open THEN
  IF ev_status IN('cancelled','archived') THEN status:='event_closed';
  ELSIF latest_policy IS DISTINCT FROM r.policy_version THEN status:='policy_changed';
  ELSIF NOT eogp.ppa_subject_current(p_org,p_event,r.plan_version,r.source_fingerprint) THEN status:='subject_changed';
  ELSIF r.expires_at<=clock_timestamp() THEN status:='expired';
  ELSIF r.stage='approved' AND count_now<(policy.document->>'quorum')::integer THEN status:='reviewers_changed';END IF;
  IF status IN('submitted','under_review','approved','reviewers_changed') THEN
   can_decide:=p_actor<>r.proposer_membership_id AND EXISTS(SELECT 1 FROM jsonb_array_elements(policy.document->'reviewers') WHERE value->>'membershipId'=p_actor::text);
   IF staged THEN
    can_decide:=can_decide AND(EXISTS(SELECT 1 FROM jsonb_array_elements(policy.document->'stages') s WHERE s->>'stageId'=counts->>'activeStageId' AND EXISTS(SELECT 1 FROM jsonb_array_elements(s->'reviewers') m WHERE m->>'membershipId'=p_actor::text)) OR EXISTS(SELECT 1 FROM jsonb_array_elements(r.votes) v WHERE v->>'membershipId'=p_actor::text AND v->>'decision'='approve'));
    can_execute:=r.stage='approved' AND(eogp.ppa_seq_current_counts(p_org,p_event,r.proposer_membership_id,policy.document,r.votes,p_actor,false)->'allCurrentSatisfied')='true'::jsonb;
   ELSE
    can_execute:=r.stage='approved' AND eogp.ppa_count(p_org,p_event,r.proposer_membership_id,r.votes,p_actor)>=(policy.document->>'quorum')::integer;
   END IF;
  END IF;
 END IF;
 IF staged THEN
  counts:=jsonb_set(counts,'{stages}',(SELECT jsonb_agg(item.value||jsonb_build_object(
   'canReview',can_decide AND(item.value->>'stageId' IS NOT DISTINCT FROM counts->>'activeStageId') AND EXISTS(SELECT 1 FROM jsonb_array_elements(policy.document->'stages') stage WHERE stage->>'stageId'=item.value->>'stageId' AND EXISTS(SELECT 1 FROM jsonb_array_elements(stage->'reviewers') member WHERE member->>'membershipId'=p_actor::text)),
   'canWithdrawVote',can_decide AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.votes) vote WHERE vote->>'stageId'=item.value->>'stageId' AND vote->>'membershipId'=p_actor::text AND vote->>'decision'='approve')) ORDER BY item.position)
   FROM jsonb_array_elements(counts->'stages') WITH ORDINALITY item(value,position)));
 END IF;
 RETURN jsonb_build_object('approvalId',p_id,'version',r.version,'policyVersion',r.policy_version,'planVersion',r.plan_version,'sourceFingerprint',r.source_fingerprint,'proposerMembershipId',r.proposer_membership_id,
  'proposerName',(SELECT actor_name_snapshot FROM eogp.production_approval_revisions WHERE organization_id=p_org AND event_id=p_event AND approval_id=p_id AND version=1),
  'validUntil',r.expires_at,'stage',r.stage,'status',status,'votes',r.votes,'quorum',(policy.document->>'quorum')::integer,'currentApprovalCount',count_now,
  'canDecide',can_decide,'canExecute',can_execute,'canWithdraw',r.stage NOT IN('withdrawn','executed') AND(p_actor=r.proposer_membership_id OR eogp.ppa_admin(p_org,p_actor)),
  'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'reason',r.reason,'nativeReceipt',r.native_receipt)||CASE WHEN staged THEN jsonb_build_object('reviewSequence',counts) ELSE '{}'::jsonb END||CASE WHEN policy.document->'format'='3'::jsonb THEN jsonb_build_object('conditionEvaluation',eogp.ppa_conditions_subject(p_org,p_event,r.plan_version,policy.document)) ELSE '{}'::jsonb END;
END;
$$;

CREATE OR REPLACE FUNCTION eogp.read_production_approvals(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_offset integer DEFAULT 0) RETURNS jsonb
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
 RETURN jsonb_build_object('openRequest',open_request,'policy',policy,'plan',current_plan,'requests',items,'nextOffset',CASE WHEN more AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp())||CASE WHEN policy#>'{document,format}'='3'::jsonb THEN jsonb_build_object('policyConditionEvaluation',CASE WHEN current_plan->>'planningFormat'='2' AND current_plan#>'{revision,version}' IS NOT NULL THEN eogp.ppa_conditions_subject(p_org,p_event,(current_plan#>>'{revision,version}')::integer,policy->'document') END) ELSE '{}'::jsonb END;
END;
$$;
