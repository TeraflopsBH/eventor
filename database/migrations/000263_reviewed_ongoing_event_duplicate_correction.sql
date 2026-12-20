-- ADR0080: explicit operational selection; original guest/event facts survive.
-- Private primitives only until the complete owning commands below are present.
CREATE FUNCTION eogp.operational_registry_overlap_events(p_org uuid,p_source uuid,p_destination uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,eogp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'eventId',event.id,'eventCode',event.event_code,'eventTitle',event.title,'status',event.status,
  'activeOperationalResolution',EXISTS(
   SELECT 1 FROM eogp.person_merge_records merge
   CROSS JOIN LATERAL jsonb_array_elements(coalesce(merge.resolution->'operationalEventRecords','[]'::jsonb)) choice
   WHERE merge.organization_id=p_org AND merge.destination_person_id=p_destination AND merge.restored_at IS NULL
    AND choice->>'eventId'=event.id::text),
  'participations',(SELECT jsonb_agg(jsonb_build_object(
   'participationId',participation.id,'personId',participation.person_id,'participationCode',participation.participation_code,
   'displayName',participation.person_identity_snapshot->>'displayName',
   'status',participation.status,'revision',participation.revision,
   'outstandingInvitations',(SELECT coalesce(jsonb_agg(jsonb_build_object('invitationId',invitation.id,
    'status',invitation.status,'currentRevision',invitation.current_revision_number) ORDER BY invitation.id),'[]'::jsonb)
    FROM eogp.invitations invitation WHERE invitation.organization_id=p_org AND invitation.event_id=event.id
     AND invitation.participation_id=participation.id AND invitation.status IN('active','draft')),
   'attendanceCount',(SELECT count(*) FROM eogp.attendance_records attendance WHERE attendance.organization_id=p_org
    AND attendance.event_id=event.id AND attendance.participation_id=participation.id),
   'credentialCount',(SELECT count(*) FROM eogp.admission_credentials credential WHERE credential.organization_id=p_org
    AND credential.event_id=event.id AND credential.participation_id=participation.id)
  ) ORDER BY participation.id)
  FROM eogp.event_participations participation JOIN eogp.persons identity
   ON identity.organization_id=participation.organization_id AND identity.id=participation.person_id
  WHERE participation.organization_id=p_org AND participation.event_id=event.id
   AND(identity.id IN(p_source,p_destination) OR identity.merged_into_person_id=p_destination))
 ) ORDER BY event.id),'[]'::jsonb)
 FROM eogp.events event WHERE event.organization_id=p_org AND event.status NOT IN('completed','cancelled','archived')
  AND EXISTS(SELECT 1 FROM eogp.event_participations source WHERE source.organization_id=p_org
   AND source.event_id=event.id AND source.person_id=p_source)
  AND EXISTS(SELECT 1 FROM eogp.event_participations destination JOIN eogp.persons identity
   ON identity.organization_id=destination.organization_id AND identity.id=destination.person_id
   WHERE destination.organization_id=p_org AND destination.event_id=event.id
    AND(identity.id=p_destination OR identity.merged_into_person_id=p_destination));
$$;
REVOKE ALL ON FUNCTION eogp.operational_registry_overlap_events(uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.operational_registry_choices_valid(p_org uuid,p_source uuid,p_destination uuid,p_choices jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,eogp AS $$
DECLARE events jsonb;event_info jsonb;choice jsonb;participation jsonb;chosen uuid;matches integer;
BEGIN
 IF jsonb_typeof(p_choices) IS DISTINCT FROM 'array' THEN RETURN false;END IF;
 events:=eogp.operational_registry_overlap_events(p_org,p_source,p_destination);
 IF jsonb_array_length(events) NOT BETWEEN 1 AND 50
  OR jsonb_array_length(p_choices)<>jsonb_array_length(events) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_choices) item WHERE jsonb_typeof(item)<>'object'
  OR NOT(item ?& ARRAY['eventId','participationId']) OR item-ARRAY['eventId','participationId']<>'{}'::jsonb
  OR jsonb_typeof(item->'eventId')<>'string' OR jsonb_typeof(item->'participationId')<>'string') THEN RETURN false;END IF;
 FOR event_info IN SELECT value FROM jsonb_array_elements(events) LOOP
  IF (event_info->>'activeOperationalResolution')::boolean THEN RETURN false;END IF;
  SELECT count(*) INTO matches FROM jsonb_array_elements(p_choices) item
   WHERE (item->>'eventId')::uuid=(event_info->>'eventId')::uuid;
  IF matches<>1 THEN RETURN false;END IF;
  SELECT item INTO choice FROM jsonb_array_elements(p_choices) item WHERE (item->>'eventId')::uuid=(event_info->>'eventId')::uuid;
  chosen:=(choice->>'participationId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(event_info->'participations') item
   WHERE (item->>'participationId')::uuid=chosen AND item->>'status'<>'cancelled') THEN RETURN false;END IF;
  FOR participation IN SELECT value FROM jsonb_array_elements(event_info->'participations') LOOP
   IF (participation->>'attendanceCount')::integer>0 OR(participation->>'credentialCount')::integer>0 THEN RETURN false;END IF;
   IF (participation->>'participationId')::uuid<>chosen AND(participation->>'status'<>'withdrawn'
    OR jsonb_array_length(participation->'outstandingInvitations')>0) THEN RETURN false;END IF;
  END LOOP;
 END LOOP;
 RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION eogp.operational_registry_choices_valid(uuid,uuid,uuid,jsonb)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Record locks also serialize inserts whose participation foreign keys acquire
-- key-share locks. Re-read prerequisite facts only after those waits complete.
CREATE FUNCTION eogp.prepare_operational_registry_merge(p_org uuid,p_actor uuid,p_session uuid,p_source uuid,p_destination uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE state jsonb;overlap_rows jsonb;
BEGIN
 state:=eogp.prepare_ongoing_registry_merge(p_org,p_actor,p_session,p_source,p_destination);
 PERFORM 1 FROM eogp.event_participations participation JOIN eogp.persons identity
  ON identity.organization_id=participation.organization_id AND identity.id=participation.person_id
  WHERE participation.organization_id=p_org
   AND(identity.id IN(p_source,p_destination) OR identity.merged_into_person_id=p_destination)
  ORDER BY participation.id FOR UPDATE OF participation;
 overlap_rows:=eogp.operational_registry_overlap_events(p_org,p_source,p_destination);
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 PERFORM eogp.assert_ongoing_registry_event_authority(p_org,p_actor,state->'events');
 RETURN state||jsonb_build_object('operationalEvents',overlap_rows,
  'operationalStateHash',encode(sha256(convert_to(jsonb_build_array(state->>'stateHash',overlap_rows)::text,'UTF8')),'hex'));
END;
$$;
REVOKE ALL ON FUNCTION eogp.prepare_operational_registry_merge(uuid,uuid,uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- An operational resolution is usable only while its owning merge is active,
-- with the exact original record set still under this current identity.
CREATE FUNCTION eogp.current_operational_registry_selection(p_org uuid,p_event uuid,p_root uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,eogp AS $$
DECLARE choices jsonb;choice jsonb;actual uuid[];recorded uuid[];chosen uuid;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN
  RAISE EXCEPTION 'matching tenant required' USING ERRCODE='42501';END IF;
 SELECT coalesce(jsonb_agg(item),'[]'::jsonb) INTO choices
 FROM eogp.person_merge_records merge JOIN eogp.persons source
  ON source.organization_id=merge.organization_id AND source.id=merge.source_person_id
 CROSS JOIN LATERAL jsonb_array_elements(coalesce(merge.resolution->'operationalEventRecords','[]'::jsonb)) item
 WHERE merge.organization_id=p_org AND merge.destination_person_id=p_root AND merge.restored_at IS NULL
  AND source.status='merged' AND source.merged_into_person_id=p_root AND item->>'eventId'=p_event::text;
 IF jsonb_array_length(choices)=0 THEN RETURN NULL;END IF;
 IF jsonb_array_length(choices)<>1 THEN
  RAISE EXCEPTION 'ambiguous operational selection requires correction' USING ERRCODE='55000';END IF;
 choice:=choices->0;chosen:=(choice->>'participationId')::uuid;
 SELECT array_agg(participation.id ORDER BY participation.id) INTO actual
 FROM eogp.event_participations participation JOIN eogp.persons identity
  ON identity.organization_id=participation.organization_id AND identity.id=participation.person_id
 WHERE participation.organization_id=p_org AND participation.event_id=p_event
  AND coalesce(identity.merged_into_person_id,identity.id)=p_root;
 SELECT array_agg(value::uuid ORDER BY value::uuid) INTO recorded FROM jsonb_array_elements_text(choice->'participationIds');
 IF actual IS NULL OR chosen IS NULL OR recorded IS NULL OR actual IS DISTINCT FROM recorded OR NOT(chosen=ANY(actual)) OR EXISTS(
  SELECT 1 FROM eogp.event_participations participation WHERE participation.organization_id=p_org
   AND participation.event_id=p_event AND participation.id=ANY(actual)
   AND participation.id<>chosen AND participation.status<>'withdrawn') THEN
  RAISE EXCEPTION 'operational selection changed; separate correction required' USING ERRCODE='55000';END IF;
 RETURN choice;
END;
$$;
REVOKE ALL ON FUNCTION eogp.current_operational_registry_selection(uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE OR REPLACE FUNCTION eogp.event_guest_participation_for_identity(p_org uuid,p_event uuid,p_person uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE root uuid;result uuid;matches integer;choice jsonb;
BEGIN
 root:=eogp.guest_registry_current_identity_id(p_org,p_person);
 IF root IS NULL THEN RETURN NULL;END IF;
 choice:=eogp.current_operational_registry_selection(p_org,p_event,root);
 IF choice IS NOT NULL THEN RETURN (choice->>'participationId')::uuid;END IF;
 SELECT count(*)::integer,(array_agg(participation.id ORDER BY participation.id))[1] INTO matches,result
 FROM eogp.event_participations participation JOIN eogp.persons original
  ON original.organization_id=participation.organization_id AND original.id=participation.person_id
 WHERE participation.organization_id=p_org AND participation.event_id=p_event
  AND coalesce(original.merged_into_person_id,original.id)=root;
 IF matches>1 THEN
  RAISE EXCEPTION 'ambiguous identity participation requires separate correction' USING ERRCODE='55000';END IF;
 RETURN result;
END;
$$;

-- One live transfer pipeline; published signatures delegate with no operational choice.
CREATE FUNCTION eogp.reviewed_registry_merge_base_impact(p_org uuid, p_actor uuid, p_source eogp.persons, p_destination eogp.persons, p_allow_closed_overlap boolean, p_operational_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_link record;
  v_events jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_reference text;
  v_contact_count integer := 0;
  v_contact_reference text;
  v_reference_count integer:=0;
  v_reference_state text;
BEGIN
  IF p_source.status <> 'active' OR p_destination.status <> 'active' THEN
    RETURN jsonb_build_object('blocker', 'inactive_profile');
  END IF;
  IF EXISTS (SELECT 1 FROM eogp.persons WHERE organization_id = p_org AND merged_into_person_id = p_source.id) THEN
    RETURN jsonb_build_object('blocker', 'source_has_linked_records');
  END IF;


  SELECT count(*) INTO v_reference_count FROM eogp.person_identifiers WHERE organization_id=p_org AND person_id=p_source.id;
  IF v_reference_count>0 THEN
    BEGIN
      PERFORM eogp.assert_guest_reference_permission(p_org,p_actor,true);
    EXCEPTION WHEN insufficient_privilege THEN
      RETURN jsonb_build_object('blocker','reference_access_required');
    END;
    IF EXISTS (SELECT 1 FROM eogp.person_identifiers WHERE organization_id=p_org AND person_id=p_source.id
      AND identifier_kind !~ '^external-ref-v1:[A-Z0-9][A-Z0-9_-]{0,39}$') THEN
      RETURN jsonb_build_object('blocker','source_has_linked_records');
    END IF;
    SELECT encode(sha256(convert_to(string_agg(eogp.guest_registry_reference_state_hash_v1(identifier),',' ORDER BY identifier.id),'UTF8')),'hex')
      INTO v_reference_state FROM eogp.person_identifiers identifier
      WHERE identifier.organization_id=p_org AND identifier.person_id IN(p_source.id,p_destination.id)
        AND identifier.identifier_kind ~ '^external-ref-v1:[A-Z0-9][A-Z0-9_-]{0,39}$';
  END IF;
  SELECT count(*) INTO v_contact_count FROM eogp.person_contact_points
  WHERE organization_id=p_org AND person_id=p_source.id;
  IF v_contact_count>0 THEN
    BEGIN
      PERFORM eogp.assert_guest_contact_permission(p_org,p_actor,true);
    EXCEPTION WHEN insufficient_privilege THEN
      RETURN jsonb_build_object('blocker','contact_access_required');
    END;
    IF EXISTS (SELECT 1 FROM eogp.person_contact_points WHERE organization_id=p_org AND person_id=p_source.id
      AND contact_kind NOT IN ('email','phone')) THEN
      RETURN jsonb_build_object('blocker','source_has_linked_records');
    END IF;
    IF EXISTS (SELECT 1 FROM eogp.person_contact_points WHERE organization_id=p_org AND person_id=p_source.id
        GROUP BY contact_kind,normalized_value_hash HAVING count(*)>1)
      OR EXISTS (SELECT 1 FROM eogp.person_contact_points WHERE organization_id=p_org AND person_id=p_source.id
        GROUP BY contact_kind HAVING count(*) FILTER(WHERE is_primary)>1) THEN
      RETURN jsonb_build_object('blocker','contact_conflict');
    END IF;
    IF EXISTS (
      SELECT 1 FROM eogp.person_contact_points source
      JOIN eogp.person_contact_points destination ON destination.organization_id=source.organization_id
        AND destination.person_id=p_destination.id AND destination.contact_kind=source.contact_kind
      WHERE source.organization_id=p_org AND source.person_id=p_source.id
        AND ((destination.normalized_value_hash=source.normalized_value_hash AND destination.contact_consent IS DISTINCT FROM source.contact_consent) OR (source.is_primary AND destination.is_primary))
    ) THEN
      RETURN jsonb_build_object('blocker','contact_conflict');
    END IF;
    -- Contact commands lock their parent profile. Commit locks both parents before recomputing this fingerprint.
    SELECT encode(sha256(convert_to(string_agg(id::text||':'||revision::text||':'||person_id::text,',' ORDER BY id),'UTF8')),'hex')
      INTO v_contact_reference FROM eogp.person_contact_points
      WHERE organization_id=p_org AND person_id IN (p_source.id,p_destination.id);
  END IF;

  FOR v_link IN
    SELECT participation.id, event.id AS event_id, event.event_code, event.title, event.status,
      participation.status AS participation_status, participation.revision AS participation_revision,
       event.current_revision AS event_revision, event.details_revision AS details_revision
    FROM eogp.event_participations participation
    JOIN eogp.events event ON event.organization_id = participation.organization_id AND event.id = participation.event_id
    WHERE participation.organization_id = p_org AND participation.person_id = p_source.id
    ORDER BY participation.id
  LOOP
    BEGIN
      PERFORM eogp.assert_event_guest_list_access(p_org, v_link.event_id, p_actor);
    EXCEPTION WHEN insufficient_privilege THEN
      RETURN jsonb_build_object('blocker', 'event_history_access_required');
    END;
    -- The outer command separately requires management of every ongoing event.
    IF EXISTS (
      SELECT 1 FROM eogp.event_participations other
      JOIN eogp.persons person ON person.organization_id = other.organization_id AND person.id = other.person_id
      WHERE other.organization_id = p_org AND other.event_id = v_link.event_id
        AND (other.person_id = p_destination.id OR person.merged_into_person_id = p_destination.id)
    ) AND (p_allow_closed_overlap IS DISTINCT FROM true OR v_link.status NOT IN ('completed','cancelled','archived'))
      AND NOT(v_link.status NOT IN('completed','cancelled','archived')
       AND eogp.operational_registry_choices_valid(p_org,p_source.id,p_destination.id,p_operational_choices)) THEN
      RETURN jsonb_build_object('blocker', 'event_history_overlap');
    END IF;
    v_count := v_count + 1;
    -- Bind the review to the exact preserved participation references without storing them in audit metadata.
    v_reference := encode(sha256(convert_to(coalesce(v_reference, '') || jsonb_build_array(v_link.id,v_link.participation_revision,v_link.participation_status,v_link.event_id,v_link.event_revision,v_link.details_revision,v_link.status)::text, 'UTF8')), 'hex');
    IF v_count <= 50 THEN
      v_events := v_events || jsonb_build_array(jsonb_build_object(
        'eventId', v_link.event_id, 'eventCode', v_link.event_code, 'eventTitle', v_link.title,
        'eventStatus', v_link.status, 'status', v_link.participation_status
      ));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('historicalEvents', v_events, 'historicalCount', v_count, 'historicalReference', v_reference,
    'contactCount',v_contact_count,'contactReference',v_contact_reference,
    'matchingContactsPresent',EXISTS(SELECT 1 FROM eogp.person_contact_points source
      JOIN eogp.person_contact_points destination ON destination.organization_id=source.organization_id
       AND destination.person_id=p_destination.id AND destination.contact_kind=source.contact_kind
       AND destination.normalized_value_hash=source.normalized_value_hash
      WHERE source.organization_id=p_org AND source.person_id=p_source.id),
    'referenceCount',v_reference_count,'referenceState',v_reference_state);
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.reviewed_registry_merge_base_impact(uuid,uuid,eogp.persons,eogp.persons,boolean,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.reviewed_registry_merge_label_impact(p_org uuid, p_actor uuid, p_source eogp.persons, p_destination eogp.persons, p_allow_closed_overlap boolean, p_operational_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE v_result jsonb;v_count integer;v_state text;
BEGIN
 v_result:=eogp.reviewed_registry_merge_base_impact(p_org,p_actor,p_source,p_destination,p_allow_closed_overlap,p_operational_choices);
 SELECT count(*) INTO v_count FROM eogp.registry_person_label_assignments WHERE organization_id=p_org AND person_id=p_source.id;
 SELECT encode(sha256(convert_to(coalesce(string_agg(jsonb_build_array(eogp.guest_registry_label_assignment_hash_v1(assignment),extract(epoch from label.retired_at))::text,',' ORDER BY assignment.person_id,assignment.label_id),''),'UTF8')),'hex') INTO v_state
 FROM eogp.registry_person_label_assignments assignment JOIN eogp.registry_labels label ON label.organization_id=assignment.organization_id AND label.id=assignment.label_id
 WHERE assignment.organization_id=p_org AND assignment.person_id IN(p_source.id,p_destination.id);
 IF v_count>0 AND NOT (v_result ? 'blocker') AND (SELECT count(*) FROM eogp.registry_person_label_assignments WHERE organization_id=p_org AND person_id IN(p_source.id,p_destination.id))>100 THEN
  v_result:=v_result||jsonb_build_object('blocker','label_limit');
 END IF;
 IF NOT (v_result ? 'blocker') AND EXISTS(
  SELECT 1 FROM eogp.registry_person_label_assignments source JOIN eogp.registry_person_label_assignments destination
   ON destination.organization_id=source.organization_id AND destination.label_id=source.label_id
  WHERE source.organization_id=p_org AND source.person_id=p_source.id AND destination.person_id=p_destination.id
 ) THEN v_result:=v_result||jsonb_build_object('blocker','label_conflict');END IF;
 RETURN v_result||jsonb_build_object('labelCount',v_count,'labelState',v_state);
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.reviewed_registry_merge_label_impact(uuid,uuid,eogp.persons,eogp.persons,boolean,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.reviewed_registry_merge_impact(p_org uuid, p_actor uuid, p_source eogp.persons, p_destination eogp.persons, p_allow_closed_overlap boolean, p_operational_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE v_result jsonb;v_count integer;v_state text;
BEGIN
 v_result:=eogp.reviewed_registry_merge_label_impact(p_org,p_actor,p_source,p_destination,p_allow_closed_overlap,p_operational_choices);
 SELECT count(*) INTO v_count FROM eogp.person_relationships WHERE organization_id=p_org AND ended_at IS NULL AND p_source.id IN(from_person_id,to_person_id);
 IF v_count>0 THEN
  BEGIN PERFORM eogp.assert_guest_registry_relationship_permission(p_org,p_actor,true);
  EXCEPTION WHEN insufficient_privilege THEN RETURN v_result||jsonb_build_object('blocker','relationship_access_required','relationshipCount',0);END;
  IF NOT(v_result ? 'blocker') AND EXISTS(SELECT 1 FROM eogp.person_relationships WHERE organization_id=p_org AND ended_at IS NULL AND p_source.id IN(from_person_id,to_person_id) AND p_destination.id IN(from_person_id,to_person_id)) THEN
   v_result:=v_result||jsonb_build_object('blocker','relationship_self_link');
  END IF;
  IF NOT(v_result ? 'blocker') AND EXISTS(
   SELECT 1 FROM eogp.person_relationships source JOIN eogp.person_relationships destination
    ON destination.organization_id=source.organization_id AND destination.ended_at IS NULL
     AND destination.relationship_kind=source.relationship_kind AND destination.directionality=source.directionality
   WHERE source.organization_id=p_org AND source.ended_at IS NULL AND p_source.id IN(source.from_person_id,source.to_person_id)
    AND destination.from_person_id=CASE WHEN source.directionality='mutual' THEN least(p_destination.id,CASE WHEN source.from_person_id=p_source.id THEN source.to_person_id ELSE source.from_person_id END) ELSE CASE WHEN source.from_person_id=p_source.id THEN p_destination.id ELSE source.from_person_id END END
    AND destination.to_person_id=CASE WHEN source.directionality='mutual' THEN greatest(p_destination.id,CASE WHEN source.from_person_id=p_source.id THEN source.to_person_id ELSE source.from_person_id END) ELSE CASE WHEN source.to_person_id=p_source.id THEN p_destination.id ELSE source.to_person_id END END
  ) THEN v_result:=v_result||jsonb_build_object('blocker','relationship_conflict');END IF;
 END IF;
 SELECT encode(sha256(convert_to(coalesce(string_agg(eogp.registry_relationship_state_hash_v1(link),',' ORDER BY id),''),'UTF8')),'hex') INTO v_state FROM eogp.person_relationships link
 WHERE organization_id=p_org AND ended_at IS NULL AND (p_source.id IN(from_person_id,to_person_id) OR p_destination.id IN(from_person_id,to_person_id));
 RETURN v_result||jsonb_build_object('relationshipCount',v_count,'relationshipState',v_state);
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.reviewed_registry_merge_impact(uuid,uuid,eogp.persons,eogp.persons,boolean,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.reviewed_registry_merge_identity(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_allow_closed_overlap boolean, p_operational_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_source eogp.persons%ROWTYPE;
  v_destination eogp.persons%ROWTYPE;
  v_merge uuid;
  v_impact jsonb;
  v_resolution jsonb;
BEGIN
  PERFORM eogp.assert_guest_registry_merge_permission(p_org, p_actor);
  IF p_source = p_destination OR p_reason IS DISTINCT FROM 'duplicate_profile' THEN
    RAISE EXCEPTION 'invalid guest merge request' USING ERRCODE = '22023';
  END IF;
  -- Both profiles are locked in a stable order, including against linking and contact edits.
  PERFORM 1 FROM eogp.persons WHERE organization_id = p_org AND id IN (p_source, p_destination)
  ORDER BY id FOR UPDATE;
  SELECT * INTO v_source FROM eogp.persons WHERE organization_id = p_org AND id = p_source;
  SELECT * INTO v_destination FROM eogp.persons WHERE organization_id = p_org AND id = p_destination;
  IF v_source.id IS NULL OR v_destination.id IS NULL THEN
    RAISE EXCEPTION 'person not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_source.revision IS DISTINCT FROM p_source_revision OR v_destination.revision IS DISTINCT FROM p_destination_revision THEN
    RAISE EXCEPTION 'person revision conflict' USING ERRCODE = '40001';
  END IF;
  v_impact := eogp.reviewed_registry_merge_impact(p_org, p_actor, v_source, v_destination,p_allow_closed_overlap,p_operational_choices);
  IF v_impact ? 'blocker' OR NOT EXISTS (SELECT 1 FROM eogp.audit_events WHERE organization_id = p_org AND id = p_review
    AND actor_membership_id = p_actor AND aggregate_id = p_source AND action = 'guest.registry.merge_reviewed'
    AND safe_metadata @> jsonb_build_object('destinationPersonId', p_destination, 'sourceRevision', p_source_revision,
      'destinationRevision', p_destination_revision, 'eligible', true)
    AND safe_metadata->>'historicalReference' IS NOT DISTINCT FROM v_impact->>'historicalReference') THEN
    RAISE EXCEPTION 'profiles cannot be merged in their current state' USING ERRCODE = '55000';
  END IF;

  v_resolution := '{"firstName":"destination","lastName":"destination","displayName":"destination","preferredName":"destination"}';
  IF (v_impact->>'historicalCount')::integer > 0 THEN
    v_resolution := v_resolution || '{"eventParticipation":"original_reference_preserved"}'::jsonb;
  END IF;
  INSERT INTO eogp.person_merge_records (
    organization_id, source_person_id, destination_person_id, source_revision, destination_revision,
    resolution, reason_code, merged_by_membership_id, review_audit_id
  ) VALUES (
    p_org, p_source, p_destination, p_source_revision, p_destination_revision,
    v_resolution, p_reason, p_actor, p_review
  ) RETURNING id INTO v_merge;
  UPDATE eogp.persons SET status = 'merged', merged_into_person_id = p_destination,
    revision = revision + 1, updated_at = clock_timestamp()
  WHERE organization_id = p_org AND id = p_source;

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind, action, aggregate_type, aggregate_id, safe_metadata
  ) VALUES (
    p_org, p_org, p_actor, 'membership', 'guest.registry.merged', 'person', p_source,
    jsonb_build_object('mergeId', v_merge, 'destinationPersonId', p_destination, 'reason', p_reason, 'revision', p_source_revision + 1)
  );
  RETURN jsonb_build_object('mergeId', v_merge, 'sourcePersonId', p_source, 'destinationPersonId', p_destination,
    'sourceRevision', p_source_revision + 1, 'status', 'merged');
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.reviewed_registry_merge_identity(uuid,uuid,uuid,uuid,integer,integer,text,uuid,boolean,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.reviewed_registry_merge_contacts(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_allow_closed_overlap boolean, p_operational_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_source eogp.persons%ROWTYPE;
  v_destination eogp.persons%ROWTYPE;
  v_impact jsonb;
  v_contacts uuid[];
  v_result jsonb;
BEGIN
  PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
  IF p_source=p_destination OR p_reason IS DISTINCT FROM 'duplicate_profile' THEN
    RAISE EXCEPTION 'invalid guest merge request' USING ERRCODE='22023';
  END IF;
  IF p_contact_resolution IS NOT NULL AND p_contact_resolution<>'move_to_destination' THEN
    RAISE EXCEPTION 'invalid contact resolution' USING ERRCODE='22023';
  END IF;
  IF p_contact_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_contact_permission(p_org,p_actor,true); END IF;
  PERFORM 1 FROM eogp.persons WHERE organization_id=p_org AND id IN(p_source,p_destination) ORDER BY id FOR UPDATE;
  SELECT * INTO v_source FROM eogp.persons WHERE organization_id=p_org AND id=p_source;
  SELECT * INTO v_destination FROM eogp.persons WHERE organization_id=p_org AND id=p_destination;
  IF v_source.id IS NULL OR v_destination.id IS NULL THEN RAISE EXCEPTION 'person not found' USING ERRCODE='P0002'; END IF;
  IF v_source.revision IS DISTINCT FROM p_source_revision OR v_destination.revision IS DISTINCT FROM p_destination_revision THEN
    RAISE EXCEPTION 'person revision conflict' USING ERRCODE='40001';
  END IF;
  v_impact:=eogp.reviewed_registry_merge_impact(p_org,p_actor,v_source,v_destination,p_allow_closed_overlap,p_operational_choices);
  IF v_impact ? 'blocker' OR NOT EXISTS (
    SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND id=p_review
      AND actor_membership_id=p_actor AND aggregate_id=p_source AND action='guest.registry.merge_reviewed'
      AND safe_metadata @> jsonb_build_object('destinationPersonId',p_destination,'sourceRevision',p_source_revision,
        'destinationRevision',p_destination_revision,'eligible',true)
      AND safe_metadata->>'contactReference' IS NOT DISTINCT FROM v_impact->>'contactReference'
      AND safe_metadata->>'historicalReference' IS NOT DISTINCT FROM v_impact->>'historicalReference'
  ) THEN
    RAISE EXCEPTION 'reviewed profiles or contacts changed' USING ERRCODE='55000';
  END IF;
  IF (v_impact->>'contactCount')::integer>0 AND p_contact_resolution IS DISTINCT FROM 'move_to_destination' THEN
    RAISE EXCEPTION 'explicit contact transfer resolution required' USING ERRCODE='22023';
  END IF;
  SELECT array_agg(id ORDER BY id) INTO v_contacts FROM eogp.person_contact_points
    WHERE organization_id=p_org AND person_id=p_source;
  UPDATE eogp.person_contact_points SET person_id=p_destination,revision=revision+1,updated_at=clock_timestamp()
    WHERE organization_id=p_org AND id=ANY(v_contacts);
  v_result:=eogp.reviewed_registry_merge_identity(p_org,p_actor,p_source,p_destination,
    p_source_revision,p_destination_revision,p_reason,p_review,p_allow_closed_overlap,p_operational_choices);
  INSERT INTO eogp.person_merge_contact_transfers(organization_id,merge_id,contact_id,transferred_revision)
    SELECT p_org,(v_result->>'mergeId')::uuid,id,revision FROM eogp.person_contact_points
    WHERE organization_id=p_org AND id=ANY(v_contacts);
  IF cardinality(v_contacts)>0 THEN
    UPDATE eogp.person_merge_records SET resolution=resolution||'{"contacts":"moved_unchanged"}'::jsonb
      WHERE organization_id=p_org AND id=(v_result->>'mergeId')::uuid;
  END IF;
  RETURN v_result;
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.reviewed_registry_merge_contacts(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,boolean,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.reviewed_registry_merge_references(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_allow_closed_overlap boolean, p_operational_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_source eogp.persons%ROWTYPE; v_destination eogp.persons%ROWTYPE;
  v_impact jsonb; v_references uuid[]; v_result jsonb;
BEGIN
  PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
  IF p_source=p_destination OR p_reason IS DISTINCT FROM 'duplicate_profile'
    OR (p_reference_resolution IS NOT NULL AND p_reference_resolution<>'move_to_destination') THEN
    RAISE EXCEPTION 'invalid Registry merge resolution' USING ERRCODE='22023';
  END IF;
  IF p_reference_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_reference_permission(p_org,p_actor,true); END IF;
  PERFORM 1 FROM eogp.persons WHERE organization_id=p_org AND id IN(p_source,p_destination) ORDER BY id FOR UPDATE;
  SELECT * INTO v_source FROM eogp.persons WHERE organization_id=p_org AND id=p_source;
  SELECT * INTO v_destination FROM eogp.persons WHERE organization_id=p_org AND id=p_destination;
  IF v_source.id IS NULL OR v_destination.id IS NULL THEN RAISE EXCEPTION 'person not found' USING ERRCODE='P0002'; END IF;
  IF v_source.revision IS DISTINCT FROM p_source_revision OR v_destination.revision IS DISTINCT FROM p_destination_revision THEN
    RAISE EXCEPTION 'person revision conflict' USING ERRCODE='40001';
  END IF;
  v_impact:=eogp.reviewed_registry_merge_impact(p_org,p_actor,v_source,v_destination,p_allow_closed_overlap,p_operational_choices);
  IF v_impact ? 'blocker' OR NOT EXISTS (
    SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND id=p_review
      AND actor_membership_id=p_actor AND aggregate_id=p_source AND action='guest.registry.merge_reviewed'
      AND safe_metadata @> jsonb_build_object('destinationPersonId',p_destination,'sourceRevision',p_source_revision,
        'destinationRevision',p_destination_revision,'eligible',true)
      AND safe_metadata->>'referenceState' IS NOT DISTINCT FROM v_impact->>'referenceState'
      AND safe_metadata->>'contactReference' IS NOT DISTINCT FROM v_impact->>'contactReference'
      AND safe_metadata->>'historicalReference' IS NOT DISTINCT FROM v_impact->>'historicalReference'
  ) THEN
    RAISE EXCEPTION 'reviewed Registry references changed' USING ERRCODE='55000';
  END IF;
  IF (v_impact->>'referenceCount')::integer>0 AND p_reference_resolution IS DISTINCT FROM 'move_to_destination' THEN
    RAISE EXCEPTION 'explicit reference transfer resolution required' USING ERRCODE='22023';
  END IF;
  SELECT array_agg(id ORDER BY id) INTO v_references FROM eogp.person_identifiers
    WHERE organization_id=p_org AND person_id=p_source;
  UPDATE eogp.person_identifiers SET person_id=p_destination WHERE organization_id=p_org AND id=ANY(v_references);
  v_result:=eogp.reviewed_registry_merge_contacts(p_org,p_actor,p_source,p_destination,
    p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_allow_closed_overlap,p_operational_choices);
  INSERT INTO eogp.person_merge_reference_transfers(organization_id,merge_id,reference_id,transferred_state_sha256)
    SELECT p_org,(v_result->>'mergeId')::uuid,id,eogp.guest_registry_reference_state_hash_v1(identifier)
    FROM eogp.person_identifiers identifier WHERE organization_id=p_org AND id=ANY(v_references);
  IF cardinality(v_references)>0 THEN
    UPDATE eogp.person_merge_records SET resolution=resolution||'{"references":"moved_unchanged"}'::jsonb
      WHERE organization_id=p_org AND id=(v_result->>'mergeId')::uuid;
    -- Source revision advances in the merge transition; destination reference clients also need invalidation.
    UPDATE eogp.persons SET revision=revision+1,updated_at=clock_timestamp() WHERE organization_id=p_org AND id=p_destination;
  END IF;
  RETURN v_result;
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.reviewed_registry_merge_references(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,boolean,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.reviewed_registry_merge_labels(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_label_resolution text, p_allow_closed_overlap boolean, p_operational_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE v_source eogp.persons%ROWTYPE;v_destination eogp.persons%ROWTYPE;v_impact jsonb;v_labels uuid[];v_result jsonb;
BEGIN
 PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
 IF p_source=p_destination OR p_reason IS DISTINCT FROM 'duplicate_profile'
  OR (p_label_resolution IS NOT NULL AND p_label_resolution<>'move_to_destination')
  OR (p_contact_resolution IS NOT NULL AND p_contact_resolution<>'move_to_destination')
  OR (p_reference_resolution IS NOT NULL AND p_reference_resolution<>'move_to_destination') THEN
  RAISE EXCEPTION 'invalid Registry merge resolution' USING ERRCODE='22023';END IF;
 IF p_contact_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_contact_permission(p_org,p_actor,true);END IF;
 IF p_reference_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_reference_permission(p_org,p_actor,true);END IF;
 PERFORM 1 FROM eogp.persons WHERE organization_id=p_org AND id IN(p_source,p_destination) ORDER BY id FOR UPDATE;
 SELECT * INTO v_source FROM eogp.persons WHERE organization_id=p_org AND id=p_source;
 SELECT * INTO v_destination FROM eogp.persons WHERE organization_id=p_org AND id=p_destination;
 IF v_source.id IS NULL OR v_destination.id IS NULL THEN RAISE EXCEPTION 'person not found' USING ERRCODE='P0002';END IF;
 IF v_source.revision IS DISTINCT FROM p_source_revision OR v_destination.revision IS DISTINCT FROM p_destination_revision THEN RAISE EXCEPTION 'person revision conflict' USING ERRCODE='40001';END IF;
 PERFORM 1 FROM eogp.registry_labels WHERE organization_id=p_org AND id IN(
  SELECT label_id FROM eogp.registry_person_label_assignments WHERE organization_id=p_org AND person_id IN(p_source,p_destination)) ORDER BY id FOR SHARE;
 v_impact:=eogp.reviewed_registry_merge_impact(p_org,p_actor,v_source,v_destination,p_allow_closed_overlap,p_operational_choices);
 IF v_impact ? 'blocker' THEN RAISE EXCEPTION 'Registry merge has unresolved linked records or classifications' USING ERRCODE='55000';END IF;
 IF (v_impact->>'labelCount')::integer>0 THEN
  IF p_label_resolution IS DISTINCT FROM 'move_to_destination' THEN RAISE EXCEPTION 'explicit label transfer resolution required' USING ERRCODE='22023';END IF;
  IF NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND id=p_review
    AND actor_membership_id=p_actor AND action='guest.registry.merge_reviewed' AND aggregate_id=p_source
    AND safe_metadata @> jsonb_build_object('destinationPersonId',p_destination,'sourceRevision',p_source_revision,'destinationRevision',p_destination_revision,'eligible',true)
    AND safe_metadata->>'labelState' IS NOT DISTINCT FROM v_impact->>'labelState') THEN
   RAISE EXCEPTION 'reviewed label assignments changed' USING ERRCODE='40001';END IF;
 END IF;
 SELECT array_agg(label_id ORDER BY label_id) INTO v_labels FROM eogp.registry_person_label_assignments WHERE organization_id=p_org AND person_id=p_source;
 UPDATE eogp.registry_person_label_assignments SET person_id=p_destination WHERE organization_id=p_org AND person_id=p_source;
 v_result:=eogp.reviewed_registry_merge_references(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_reference_resolution,p_allow_closed_overlap,p_operational_choices);
 INSERT INTO eogp.person_merge_label_transfers(organization_id,merge_id,label_id,transferred_state_sha256)
  SELECT p_org,(v_result->>'mergeId')::uuid,label_id,eogp.guest_registry_label_assignment_hash_v1(assignment)
  FROM eogp.registry_person_label_assignments assignment WHERE organization_id=p_org AND person_id=p_destination AND label_id=ANY(v_labels);
 IF cardinality(v_labels)>0 THEN
  UPDATE eogp.person_merge_records SET resolution=resolution||'{"labels":"moved_unchanged"}'::jsonb WHERE organization_id=p_org AND id=(v_result->>'mergeId')::uuid;
  UPDATE eogp.persons SET revision=revision+1,updated_at=clock_timestamp() WHERE organization_id=p_org AND id=p_destination;
 END IF;
 RETURN v_result;
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.reviewed_registry_merge_labels(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,boolean,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.reviewed_registry_merge_relationships(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_label_resolution text, p_relationship_resolution text, p_allow_closed_overlap boolean, p_operational_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE v_source eogp.persons%ROWTYPE;v_destination eogp.persons%ROWTYPE;v_impact jsonb;v_result jsonb;v_original jsonb;v_ids uuid[];
BEGIN
 PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
 IF p_relationship_resolution IS NOT NULL AND p_relationship_resolution<>'move_to_destination' THEN RAISE EXCEPTION 'invalid relationship resolution' USING ERRCODE='22023';END IF;
 IF p_relationship_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_registry_relationship_permission(p_org,p_actor,true);END IF;
 IF p_contact_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_contact_permission(p_org,p_actor,true);END IF;
 IF p_reference_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_reference_permission(p_org,p_actor,true);END IF;
 PERFORM 1 FROM eogp.persons WHERE organization_id=p_org AND id IN(p_source,p_destination) ORDER BY id FOR UPDATE;
 SELECT * INTO v_source FROM eogp.persons WHERE organization_id=p_org AND id=p_source;
 SELECT * INTO v_destination FROM eogp.persons WHERE organization_id=p_org AND id=p_destination;
 IF v_source.id IS NULL OR v_destination.id IS NULL THEN RAISE EXCEPTION 'person not found' USING ERRCODE='P0002';END IF;
 IF v_source.revision IS DISTINCT FROM p_source_revision OR v_destination.revision IS DISTINCT FROM p_destination_revision THEN RAISE EXCEPTION 'person revision conflict' USING ERRCODE='40001';END IF;
 -- Ending an existing link locks its row; creation locks a parent. Hold both boundaries before rechecking.
 PERFORM 1 FROM eogp.person_relationships WHERE organization_id=p_org AND ended_at IS NULL AND (p_source IN(from_person_id,to_person_id) OR p_destination IN(from_person_id,to_person_id)) ORDER BY id FOR UPDATE;
 v_impact:=eogp.reviewed_registry_merge_impact(p_org,p_actor,v_source,v_destination,p_allow_closed_overlap,p_operational_choices);
 IF v_impact ? 'blocker' THEN RAISE EXCEPTION 'unresolved Registry merge records' USING ERRCODE='55000';END IF;
 IF (v_impact->>'relationshipCount')::integer>0 AND p_relationship_resolution IS DISTINCT FROM 'move_to_destination' THEN RAISE EXCEPTION 'explicit relationship transfer required' USING ERRCODE='22023';END IF;
 IF (v_impact->>'relationshipCount')::integer>0 OR p_relationship_resolution IS NOT NULL OR EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND id=p_review AND safe_metadata ? 'relationshipState') THEN
  IF NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND id=p_review AND actor_membership_id=p_actor AND action='guest.registry.merge_reviewed' AND aggregate_id=p_source
   AND safe_metadata @> jsonb_build_object('destinationPersonId',p_destination,'sourceRevision',p_source_revision,'destinationRevision',p_destination_revision,'eligible',true)
   AND safe_metadata->>'relationshipState' IS NOT DISTINCT FROM v_impact->>'relationshipState') THEN RAISE EXCEPTION 'relationship review stale' USING ERRCODE='40001';END IF;
 END IF;
 SELECT array_agg(id ORDER BY id),jsonb_object_agg(id::text,jsonb_build_array(from_person_id,to_person_id)) INTO v_ids,v_original FROM eogp.person_relationships WHERE organization_id=p_org AND ended_at IS NULL AND p_source IN(from_person_id,to_person_id);
 UPDATE eogp.person_relationships SET
  from_person_id=CASE WHEN directionality='mutual' THEN least(p_destination,CASE WHEN from_person_id=p_source THEN to_person_id ELSE from_person_id END) ELSE CASE WHEN from_person_id=p_source THEN p_destination ELSE from_person_id END END,
  to_person_id=CASE WHEN directionality='mutual' THEN greatest(p_destination,CASE WHEN from_person_id=p_source THEN to_person_id ELSE from_person_id END) ELSE CASE WHEN to_person_id=p_source THEN p_destination ELSE to_person_id END END
 WHERE organization_id=p_org AND id=ANY(v_ids);
 v_result:=eogp.reviewed_registry_merge_labels(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution,p_allow_closed_overlap,p_operational_choices);
 INSERT INTO eogp.person_merge_relationship_transfers SELECT p_org,(v_result->>'mergeId')::uuid,id,(v_original->(id::text)->>0)::uuid,(v_original->(id::text)->>1)::uuid,eogp.registry_relationship_state_hash_v1(link) FROM eogp.person_relationships link WHERE organization_id=p_org AND id=ANY(v_ids);
 IF cardinality(v_ids)>0 THEN
  UPDATE eogp.person_merge_records SET resolution=resolution||'{"relationships":"moved_unchanged"}'::jsonb WHERE organization_id=p_org AND id=(v_result->>'mergeId')::uuid;
  UPDATE eogp.persons SET revision=revision+1,updated_at=clock_timestamp() WHERE organization_id=p_org AND id=p_destination;
 END IF;
 RETURN v_result;
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.reviewed_registry_merge_relationships(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,boolean,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.reviewed_registry_merge_apply(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_label_resolution text, p_relationship_resolution text, p_allow_closed_overlap boolean, p_operational_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE source_row eogp.persons%ROWTYPE; destination_row eogp.persons%ROWTYPE; impact jsonb; result jsonb; matching boolean; destination_matches uuid[];
BEGIN
 PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
 IF p_contact_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_contact_permission(p_org,p_actor,true);END IF;
 IF p_reference_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_reference_permission(p_org,p_actor,true);END IF;
 IF p_relationship_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_registry_relationship_permission(p_org,p_actor,true);END IF;
 IF p_source=p_destination THEN RAISE EXCEPTION 'choose two profiles' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM eogp.persons WHERE organization_id=p_org AND id IN(p_source,p_destination) ORDER BY id FOR UPDATE;
 SELECT * INTO source_row FROM eogp.persons WHERE organization_id=p_org AND id=p_source;
 SELECT * INTO destination_row FROM eogp.persons WHERE organization_id=p_org AND id=p_destination;
 IF source_row.id IS NULL OR destination_row.id IS NULL THEN RAISE EXCEPTION 'person not found' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
 IF p_contact_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_contact_permission(p_org,p_actor,true);END IF;
 IF p_reference_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_reference_permission(p_org,p_actor,true);END IF;
 IF p_relationship_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_registry_relationship_permission(p_org,p_actor,true);END IF;
 impact:=eogp.reviewed_registry_merge_impact(p_org,p_actor,source_row,destination_row,p_allow_closed_overlap,p_operational_choices);
 IF impact ? 'blocker' THEN RAISE EXCEPTION 'unresolved Registry merge records' USING ERRCODE='55000';END IF;
 matching:=coalesce((impact->>'matchingContactsPresent')::boolean,false);
 IF matching THEN
  SELECT array_agg(destination.id ORDER BY destination.id) INTO destination_matches FROM eogp.person_contact_points destination
   WHERE destination.organization_id=p_org AND destination.person_id=p_destination AND EXISTS(SELECT 1 FROM eogp.person_contact_points source
    WHERE source.organization_id=p_org AND source.person_id=p_source AND source.contact_kind=destination.contact_kind
     AND source.normalized_value_hash=destination.normalized_value_hash);
  IF p_contact_resolution IS DISTINCT FROM 'retain_matching_contacts' THEN
   RAISE EXCEPTION 'explicit matching contact retention required' USING ERRCODE='P2512';END IF;
  IF NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND id=p_review
    AND actor_membership_id=p_actor AND action='guest.registry.merge_reviewed' AND aggregate_id=p_source
    AND safe_metadata @> jsonb_build_object('destinationPersonId',p_destination,'eligible',true,'matchingContactsPresent',true)) THEN
   RAISE EXCEPTION 'matching contact review stale' USING ERRCODE='40001';END IF;
 ELSIF p_contact_resolution='retain_matching_contacts' THEN
  RAISE EXCEPTION 'matching contact review stale' USING ERRCODE='40001';
 END IF;
 result:=eogp.reviewed_registry_merge_relationships(p_org,p_actor,p_source,p_destination,
  p_source_revision,p_destination_revision,p_reason,p_review,
  CASE WHEN matching THEN 'move_to_destination' ELSE p_contact_resolution END,p_reference_resolution,p_label_resolution,p_relationship_resolution,p_allow_closed_overlap,p_operational_choices);
 IF matching THEN
  -- Expanding this route invalidates editors opened before the matching group existed.
  UPDATE eogp.person_contact_points SET revision=revision+1,updated_at=clock_timestamp()
   WHERE organization_id=p_org AND id=ANY(destination_matches);
  UPDATE eogp.person_merge_records SET resolution=resolution||'{"matchingContacts":"retained_unchanged"}'::jsonb
   WHERE organization_id=p_org AND id=(result->>'mergeId')::uuid;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
   VALUES(p_org,p_org,p_actor,'membership','guest.registry.matching_contacts_retained','person_merge',(result->>'mergeId')::uuid);
 END IF;
 PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
 IF p_contact_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_contact_permission(p_org,p_actor,true);END IF;
 IF p_reference_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_reference_permission(p_org,p_actor,true);END IF;
 IF p_relationship_resolution IS NOT NULL THEN PERFORM eogp.assert_guest_registry_relationship_permission(p_org,p_actor,true);END IF;
 RETURN result;
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.reviewed_registry_merge_apply(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,boolean,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.reviewed_registry_merge_review_projection(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_allow_closed_overlap boolean, p_operational_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_source eogp.persons%ROWTYPE;
  v_destination eogp.persons%ROWTYPE;
  v_review uuid;
  v_impact jsonb;
BEGIN
  PERFORM eogp.assert_guest_registry_merge_permission(p_org, p_actor);
  IF p_source = p_destination THEN RAISE EXCEPTION 'choose two profiles' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_source FROM eogp.persons WHERE organization_id = p_org AND id = p_source;
  SELECT * INTO v_destination FROM eogp.persons WHERE organization_id = p_org AND id = p_destination;
  IF v_source.id IS NULL OR v_destination.id IS NULL THEN
    RAISE EXCEPTION 'person not found' USING ERRCODE = 'P0002';
  END IF;
  v_impact := eogp.reviewed_registry_merge_impact(p_org, p_actor, v_source, v_destination,p_allow_closed_overlap,p_operational_choices);
  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind, action, aggregate_type, aggregate_id, safe_metadata
  ) VALUES (
    p_org, p_org, p_actor, 'membership', 'guest.registry.merge_reviewed', 'person', p_source,
    jsonb_build_object('destinationPersonId', p_destination, 'sourceRevision', v_source.revision,
      'destinationRevision', v_destination.revision, 'eligible', NOT (v_impact ? 'blocker'),
      'matchingContactsPresent',coalesce((v_impact->>'matchingContactsPresent')::boolean,false),
      'historicalReference', v_impact->>'historicalReference','contactReference',v_impact->>'contactReference','referenceState',v_impact->>'referenceState','labelState',v_impact->>'labelState','relationshipState',v_impact->>'relationshipState')
  ) RETURNING id INTO v_review;
  RETURN jsonb_build_object(
    'relationshipCount',coalesce((v_impact->>'relationshipCount')::integer,0),
    'sourceRelationships',CASE WHEN coalesce((v_impact->>'relationshipCount')::integer,0)>0 THEN (SELECT coalesce(jsonb_agg(item),'[]'::jsonb) FROM jsonb_array_elements(eogp.read_guest_registry_relationships(p_org,p_actor,p_source)->'relationships') item WHERE item->>'endedAt' IS NULL) ELSE '[]'::jsonb END,
    'destinationRelationships',CASE WHEN coalesce((v_impact->>'relationshipCount')::integer,0)>0 THEN (SELECT coalesce(jsonb_agg(item),'[]'::jsonb) FROM jsonb_array_elements(eogp.read_guest_registry_relationships(p_org,p_actor,p_destination)->'relationships') item WHERE item->>'endedAt' IS NULL) ELSE '[]'::jsonb END,
    'labelCount',coalesce((v_impact->>'labelCount')::integer,0),
    'sourceLabels',eogp.registry_person_label_projection(p_org,p_source),
    'destinationLabels',eogp.registry_person_label_projection(p_org,p_destination),
    'reviewId', v_review,
    'source', eogp.guest_registry_person_projection(v_source),
    'destination', eogp.guest_registry_person_projection(v_destination),
    'blocker', v_impact->>'blocker',
    'contactCount',coalesce((v_impact->>'contactCount')::integer,0),
    'matchingContactsPresent',coalesce((v_impact->>'matchingContactsPresent')::boolean,false),
    'referenceCount',coalesce((v_impact->>'referenceCount')::integer,0),
    'historicalEvents', coalesce(v_impact->'historicalEvents', '[]'::jsonb),
    'historicalCount', coalesce((v_impact->>'historicalCount')::integer, 0)
  );
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.reviewed_registry_merge_review_projection(uuid,uuid,uuid,uuid,boolean,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE OR REPLACE FUNCTION eogp.reviewed_registry_merge_base_impact(p_org uuid, p_actor uuid, p_source eogp.persons, p_destination eogp.persons, p_allow_closed_overlap boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
BEGIN
 RETURN eogp.reviewed_registry_merge_base_impact(p_org,p_actor,p_source,p_destination,p_allow_closed_overlap,NULL::jsonb);
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.reviewed_registry_merge_label_impact(p_org uuid, p_actor uuid, p_source eogp.persons, p_destination eogp.persons, p_allow_closed_overlap boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
BEGIN
 RETURN eogp.reviewed_registry_merge_label_impact(p_org,p_actor,p_source,p_destination,p_allow_closed_overlap,NULL::jsonb);
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.reviewed_registry_merge_impact(p_org uuid, p_actor uuid, p_source eogp.persons, p_destination eogp.persons, p_allow_closed_overlap boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
BEGIN
 RETURN eogp.reviewed_registry_merge_impact(p_org,p_actor,p_source,p_destination,p_allow_closed_overlap,NULL::jsonb);
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.reviewed_registry_merge_identity(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_allow_closed_overlap boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
BEGIN
 RETURN eogp.reviewed_registry_merge_identity(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_allow_closed_overlap,NULL::jsonb);
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.reviewed_registry_merge_contacts(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_allow_closed_overlap boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
BEGIN
 RETURN eogp.reviewed_registry_merge_contacts(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_allow_closed_overlap,NULL::jsonb);
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.reviewed_registry_merge_references(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_allow_closed_overlap boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
BEGIN
 RETURN eogp.reviewed_registry_merge_references(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_reference_resolution,p_allow_closed_overlap,NULL::jsonb);
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.reviewed_registry_merge_labels(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_label_resolution text, p_allow_closed_overlap boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
BEGIN
 RETURN eogp.reviewed_registry_merge_labels(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution,p_allow_closed_overlap,NULL::jsonb);
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.reviewed_registry_merge_relationships(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_label_resolution text, p_relationship_resolution text, p_allow_closed_overlap boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
BEGIN
 RETURN eogp.reviewed_registry_merge_relationships(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution,p_relationship_resolution,p_allow_closed_overlap,NULL::jsonb);
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.reviewed_registry_merge_apply(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_label_resolution text, p_relationship_resolution text, p_allow_closed_overlap boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
BEGIN
 RETURN eogp.reviewed_registry_merge_apply(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution,p_relationship_resolution,p_allow_closed_overlap,NULL::jsonb);
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.reviewed_registry_merge_review_projection(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_allow_closed_overlap boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
BEGIN
 RETURN eogp.reviewed_registry_merge_review_projection(p_org,p_actor,p_source,p_destination,p_allow_closed_overlap,NULL::jsonb);
END;
$function$
;

-- Individual and bulk status use the same owning guard, before no-op recovery.
CREATE OR REPLACE FUNCTION eogp.update_guest_participation_status(
  p_org uuid, p_event uuid, p_actor uuid, p_participation uuid, p_expected_revision integer, p_status text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_event_status text;
  v_participation eogp.event_participations%ROWTYPE;
  v_person_status text;
  v_identity uuid;
  v_operational_choice jsonb;
BEGIN
  PERFORM eogp.assert_event_command_permission(p_org, p_event, p_actor, 'guest.manage');
  SELECT status INTO v_event_status FROM eogp.events WHERE organization_id = p_org AND id = p_event FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE = 'P0002'; END IF;
  IF v_event_status NOT IN ('draft', 'planned', 'scheduled', 'active') THEN
    RAISE EXCEPTION 'event guest list cannot be changed in this phase' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_participation FROM eogp.event_participations
  WHERE organization_id = p_org AND event_id = p_event AND id = p_participation FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'participation not found' USING ERRCODE = 'P0002'; END IF;
  IF p_expected_revision IS DISTINCT FROM v_participation.revision THEN
    RAISE EXCEPTION 'participation revision conflict' USING ERRCODE = '40001';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('eligible', 'waitlisted', 'ineligible', 'withdrawn') THEN
    RAISE EXCEPTION 'invalid participation status' USING ERRCODE = '22023';
  END IF;
  IF v_participation.status = 'cancelled' THEN
    RAISE EXCEPTION 'cancelled participation cannot be reopened by this command' USING ERRCODE = '55000';
  END IF;
  v_identity:=eogp.guest_registry_current_identity_id(p_org,v_participation.person_id);
  IF v_identity IS NOT NULL THEN
    v_operational_choice:=eogp.current_operational_registry_selection(p_org,p_event,v_identity);
    IF v_operational_choice IS NOT NULL AND (v_operational_choice->>'participationId')::uuid<>p_participation AND p_status<>'withdrawn' THEN
      RAISE EXCEPTION 'duplicate participation must remain withdrawn while its reviewed resolution is active' USING ERRCODE='55000';
    END IF;
  END IF;
  IF v_participation.status = p_status THEN
    RETURN jsonb_build_object('participationId', p_participation, 'status', p_status, 'revision', v_participation.revision);
  END IF;

  IF p_status IN ('eligible', 'waitlisted') THEN
    v_identity:=eogp.guest_registry_current_identity_id(p_org,v_participation.person_id);
    IF v_identity IS NULL THEN RAISE EXCEPTION 'person is no longer active' USING ERRCODE='55000';END IF;
    -- Lock the original and current identity in the same stable order as merge
    -- and restoration; do not acquire a newly discovered parent after waiting.
    PERFORM 1 FROM eogp.persons WHERE organization_id=p_org AND id IN(v_participation.person_id,v_identity) ORDER BY id FOR SHARE;
    IF eogp.guest_registry_current_identity_id(p_org,v_participation.person_id) IS DISTINCT FROM v_identity THEN
      RAISE EXCEPTION 'participation identity changed while waiting' USING ERRCODE='40001';END IF;
    SELECT status INTO v_person_status FROM eogp.persons WHERE organization_id=p_org AND id=v_identity;
    IF v_person_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'person is no longer active' USING ERRCODE = '55000';
    END IF;
  END IF;

  IF p_status IN ('eligible','waitlisted') AND eogp.event_guest_participation_for_identity(p_org,p_event,v_identity) IS DISTINCT FROM p_participation THEN
    RAISE EXCEPTION 'ambiguous participation identity requires separate correction' USING ERRCODE='55000';END IF;

  IF p_status <> 'eligible' AND EXISTS (
    SELECT 1 FROM eogp.invitations
    WHERE organization_id = p_org AND event_id = p_event AND participation_id = p_participation
      AND status IN ('active', 'draft')
  ) THEN
    RAISE EXCEPTION 'revoke the outstanding invitation before changing eligibility' USING ERRCODE = '55000';
  END IF;

  UPDATE eogp.event_participations SET status = p_status, revision = revision + 1, updated_at = clock_timestamp()
  WHERE organization_id = p_org AND event_id = p_event AND id = p_participation;

  INSERT INTO eogp.participation_status_history (
    organization_id, event_id, participation_id, previous_status, new_status, actor_membership_id, reason_code
  ) VALUES (p_org, p_event, p_participation, v_participation.status, p_status, p_actor, 'staff_status_change');

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind, action, aggregate_type, aggregate_id, safe_metadata
  ) VALUES (
    p_org, p_org, p_actor, 'membership', 'guest.participation.status_updated', 'event_participation', p_participation,
    jsonb_build_object('eventId', p_event, 'previousStatus', v_participation.status, 'status', p_status)
  );
  RETURN jsonb_build_object('participationId', p_participation, 'status', p_status, 'revision', v_participation.revision + 1);
END;
$function$;

CREATE FUNCTION eogp.preview_operational_overlap_registry_merge(p_org uuid,p_actor uuid,p_session uuid,p_source uuid,p_destination uuid,p_choices jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE state jsonb;result jsonb;overlap_rows jsonb;closed_rows jsonb;ongoing jsonb;valid boolean;blocker text;overlap_count integer;
BEGIN
 IF jsonb_typeof(p_choices) IS DISTINCT FROM 'array' OR jsonb_array_length(p_choices)>50 THEN
  RAISE EXCEPTION 'bounded explicit operational choices required' USING ERRCODE='22023';END IF;
 state:=eogp.prepare_operational_registry_merge(p_org,p_actor,p_session,p_source,p_destination);
 overlap_rows:=state->'operationalEvents';overlap_count:=jsonb_array_length(overlap_rows);
 valid:=eogp.operational_registry_choices_valid(p_org,p_source,p_destination,p_choices);
 result:=eogp.reviewed_registry_merge_review_projection(p_org,p_actor,p_source,p_destination,true,p_choices);
 IF result->>'blocker' IS NULL OR result->>'blocker'='event_history_overlap' THEN
  IF overlap_count>50 THEN blocker:='operational_program_limit';
  ELSIF overlap_count=0 THEN blocker:='operational_event_overlap_required';
  ELSIF EXISTS(SELECT 1 FROM jsonb_array_elements(overlap_rows) event_info
   CROSS JOIN LATERAL jsonb_array_elements(event_info->'participations') participation
   WHERE (participation->>'attendanceCount')::integer>0 OR(participation->>'credentialCount')::integer>0) THEN
   blocker:='operational_attendance_correction_required';
  ELSIF EXISTS(SELECT 1 FROM jsonb_array_elements(overlap_rows) event_info WHERE(event_info->>'activeOperationalResolution')::boolean) THEN
   blocker:='operational_resolution_correction_required';
  ELSIF EXISTS(SELECT 1 FROM jsonb_array_elements(overlap_rows) event_info CROSS JOIN LATERAL jsonb_array_elements(event_info->'participations') participation WHERE participation->>'status'='cancelled') THEN
   blocker:='operational_cancelled_correction_required';
  ELSIF NOT valid THEN blocker:='operational_selection_required';END IF;
  result:=result||jsonb_build_object('blocker',blocker);
 END IF;
 closed_rows:=eogp.closed_registry_overlap_events(p_org,p_source,p_destination);
 SELECT coalesce(jsonb_agg(item-'participations'-'currentRevision'-'detailsRevision' ORDER BY item->>'eventId'),'[]'::jsonb)
 INTO ongoing FROM jsonb_array_elements(state->'events') item WHERE item->>'status' NOT IN('completed','cancelled','archived');
 -- All operational rows are under independently checked ongoing guest.manage.
 -- Closed rows still require the ordinary completed source-history review.
 IF result->>'blocker' IS NOT NULL THEN closed_rows:='[]'::jsonb;END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','guest.registry.operational_overlap_merge.reviewed','person',p_source,
  jsonb_build_object('reviewId',result->>'reviewId','destinationPersonId',p_destination,
   'operationalStateHash',state->>'operationalStateHash',
   'choicesHash',encode(sha256(convert_to(p_choices::text,'UTF8')),'hex'),'eligible',result->>'blocker' IS NULL));
 IF overlap_count>50 THEN overlap_rows:='[]'::jsonb;END IF;
 result:=result||jsonb_build_object('operationalOverlapReview',true,'operationalOverlapEvents',overlap_rows,
  'operationalOverlapEventCount',overlap_count,'operationalChoices',p_choices,
  'closedOverlapEvents',closed_rows,'closedOverlapEventCount',jsonb_array_length(closed_rows),
  'ongoingEvents',ongoing,'ongoingEventCount',jsonb_array_length(ongoing));
 IF(result->>'contactCount')::integer>0 THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.contacts.manage');END IF;
 IF(result->>'referenceCount')::integer>0 THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.references.manage');END IF;
 IF(result->>'relationshipCount')::integer>0 THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.relationships.manage');END IF;
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_ongoing_registry_event_authority(p_org,p_actor,state->'events');
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.preview_operational_overlap_registry_merge(uuid,uuid,uuid,uuid,uuid,jsonb)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.commit_operational_overlap_registry_merge(p_org uuid,p_actor uuid,p_session uuid,p_source uuid,p_destination uuid,
 p_source_revision integer,p_destination_revision integer,p_reason text,p_review uuid,p_contact_resolution text,
 p_reference_resolution text,p_label_resolution text,p_relationship_resolution text,p_choices jsonb,
 p_operational_resolution text,p_closed_resolution text,p_ongoing_resolution text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE state jsonb;result jsonb;request_hash text;retained eogp.person_merge_records;merge_id uuid;
 events jsonb;event_ids uuid[];closed_rows jsonb;manifest jsonb;event_info jsonb;choice jsonb;current_rows jsonb;
BEGIN
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 IF p_review IS NULL OR jsonb_typeof(p_choices) IS DISTINCT FROM 'array' OR jsonb_array_length(p_choices) NOT BETWEEN 1 AND 50
  OR p_operational_resolution IS DISTINCT FROM 'preserve_reviewed_operational_record'
  OR p_ongoing_resolution IS DISTINCT FROM 'preserve_ongoing_event_records'
  OR(p_closed_resolution IS NOT NULL AND p_closed_resolution<>'preserve_both_closed_event_records') THEN
  RAISE EXCEPTION 'explicit operational and ongoing preservation required' USING ERRCODE='22023';END IF;
 request_hash:=encode(sha256(convert_to(jsonb_build_array(p_actor,p_source,p_destination,p_source_revision,p_destination_revision,
  p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution,p_relationship_resolution,
  p_choices,p_operational_resolution,p_closed_resolution,p_ongoing_resolution)::text,'UTF8')),'hex');
 SELECT * INTO retained FROM eogp.person_merge_records WHERE organization_id=p_org AND review_audit_id=p_review
  AND source_person_id=p_source AND destination_person_id=p_destination AND merged_by_membership_id=p_actor
  AND resolution ? 'operationalOverlapRequestHash' FOR SHARE;
 IF FOUND THEN
  IF retained.resolution->>'operationalOverlapRequestHash' IS DISTINCT FROM request_hash THEN
   RAISE EXCEPTION 'operational recovery choices differ' USING ERRCODE='P2632';END IF;
  SELECT coalesce(array_agg(value::uuid),'{}'::uuid[]) INTO event_ids FROM jsonb_array_elements_text(retained.resolution->'ongoingEventIds');
  PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=ANY(event_ids) ORDER BY id FOR SHARE;
  SELECT coalesce(jsonb_agg(jsonb_build_object('eventId',id,'status',status) ORDER BY id),'[]'::jsonb) INTO events
   FROM eogp.events WHERE organization_id=p_org AND id=ANY(event_ids);
  PERFORM eogp.assert_guest_registry_merge_restore_permission(p_org,p_actor,retained.id);
  result:=retained.resolution->'operationalOverlapReceipt';
 ELSE
  state:=eogp.prepare_operational_registry_merge(p_org,p_actor,p_session,p_source,p_destination);
  IF NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND aggregate_id=p_source AND actor_membership_id=p_actor
   AND action='guest.registry.operational_overlap_merge.reviewed' AND safe_metadata @> jsonb_build_object(
    'reviewId',p_review,'destinationPersonId',p_destination,'operationalStateHash',state->>'operationalStateHash',
    'choicesHash',encode(sha256(convert_to(p_choices::text,'UTF8')),'hex'),'eligible',true)) THEN
   RAISE EXCEPTION 'operational overlap review changed' USING ERRCODE='P2631';END IF;
  IF NOT eogp.operational_registry_choices_valid(p_org,p_source,p_destination,p_choices) THEN
   RAISE EXCEPTION 'operational prerequisites changed' USING ERRCODE='P2631';END IF;
  closed_rows:=eogp.closed_registry_overlap_events(p_org,p_source,p_destination);
  IF jsonb_array_length(closed_rows)>0 AND p_closed_resolution IS DISTINCT FROM 'preserve_both_closed_event_records' THEN
   RAISE EXCEPTION 'separate closed record preservation required' USING ERRCODE='22023';END IF;
  result:=eogp.reviewed_registry_merge_apply(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,
   p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution,p_relationship_resolution,true,p_choices);
  merge_id:=(result->>'mergeId')::uuid;
  IF eogp.ongoing_registry_merge_event_state(p_org,p_source,p_destination)->>'stateHash' IS DISTINCT FROM state->>'stateHash'
   OR NOT eogp.operational_registry_choices_valid(p_org,p_source,p_destination,p_choices) THEN
   RAISE EXCEPTION 'operational evidence changed during merge' USING ERRCODE='P2631';END IF;
  SELECT jsonb_agg(item||jsonb_build_object('participationIds',(
   SELECT jsonb_agg(candidate_participation->'participationId' ORDER BY candidate_participation->>'participationId')
   FROM jsonb_array_elements(state->'operationalEvents') candidate_event
   CROSS JOIN LATERAL jsonb_array_elements(candidate_event->'participations') candidate_participation
   WHERE candidate_event->>'eventId'=item->>'eventId')) ORDER BY item->>'eventId') INTO manifest
   FROM jsonb_array_elements(p_choices) item;
  result:=result||jsonb_build_object('operationalRecordsPreserved',true,'operationalOverlapEventCount',jsonb_array_length(manifest),
   'ongoingReferencesPreserved',true);
  IF jsonb_array_length(closed_rows)>0 THEN result:=result||jsonb_build_object('closedOverlapRecordsPreserved',true,
   'closedOverlapEventCount',jsonb_array_length(closed_rows));END IF;
  UPDATE eogp.person_merge_records SET resolution=resolution||jsonb_build_object(
   'ongoingEventReferences','original_records_preserved','operationalEventRecords',manifest,
   'operationalOverlapRequestHash',request_hash,'operationalOverlapReceipt',result,
   'ongoingEventIds',(SELECT jsonb_agg(item->'eventId' ORDER BY item->>'eventId') FROM jsonb_array_elements(state->'events') item))
   WHERE organization_id=p_org AND id=merge_id;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','guest.registry.operational_overlap_merge.applied','person_merge',merge_id,
   jsonb_build_object('reviewId',p_review,'operationalStateHash',state->>'operationalStateHash','operationalOverlapEventCount',jsonb_array_length(manifest)));
  SET CONSTRAINTS ALL IMMEDIATE;
  IF eogp.ongoing_registry_merge_event_state(p_org,p_source,p_destination)->>'stateHash' IS DISTINCT FROM state->>'stateHash' THEN
   RAISE EXCEPTION 'operational evidence changed at commit' USING ERRCODE='P2631';END IF;
  current_rows:=eogp.operational_registry_overlap_events(p_org,p_source,p_destination);
  FOR event_info IN SELECT value FROM jsonb_array_elements(current_rows) LOOP
   choice:=eogp.current_operational_registry_selection(p_org,(event_info->>'eventId')::uuid,p_destination);
   IF choice IS NULL OR EXISTS(SELECT 1 FROM jsonb_array_elements(event_info->'participations') participation
    WHERE(participation->>'attendanceCount')::integer>0 OR(participation->>'credentialCount')::integer>0
     OR(participation->>'participationId'<>choice->>'participationId' AND jsonb_array_length(participation->'outstandingInvitations')>0)) THEN
    RAISE EXCEPTION 'operational prerequisites changed at commit' USING ERRCODE='P2631';END IF;
  END LOOP;
  events:=state->'events';
 END IF;
 IF p_contact_resolution IS NOT NULL THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.contacts.manage');END IF;
 IF p_reference_resolution IS NOT NULL THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.references.manage');END IF;
 IF p_relationship_resolution IS NOT NULL THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.relationships.manage');END IF;
 PERFORM eogp.assert_ongoing_registry_event_authority(p_org,p_actor,events);
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.commit_operational_overlap_registry_merge(uuid,uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,jsonb,text,text,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.recover_operational_overlap_registry_merge(p_org uuid,p_actor uuid,p_session uuid,p_source uuid,p_destination uuid,
 p_source_revision integer,p_destination_revision integer,p_reason text,p_review uuid,p_contact_resolution text,
 p_reference_resolution text,p_label_resolution text,p_relationship_resolution text,p_choices jsonb,
 p_operational_resolution text,p_closed_resolution text,p_ongoing_resolution text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 IF NOT EXISTS(SELECT 1 FROM eogp.person_merge_records WHERE organization_id=p_org AND review_audit_id=p_review
  AND source_person_id=p_source AND destination_person_id=p_destination AND merged_by_membership_id=p_actor
  AND resolution ? 'operationalOverlapRequestHash') THEN
  RAISE EXCEPTION 'operational overlap receipt unavailable' USING ERRCODE='P2631';END IF;
 RETURN eogp.commit_operational_overlap_registry_merge(p_org,p_actor,p_session,p_source,p_destination,
  p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_reference_resolution,
  p_label_resolution,p_relationship_resolution,p_choices,p_operational_resolution,p_closed_resolution,p_ongoing_resolution);
END;
$$;
REVOKE ALL ON FUNCTION eogp.recover_operational_overlap_registry_merge(uuid,uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,jsonb,text,text,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Reuse the existing conditional API restoration envelope for both reviewed
-- overlap modes; old merge records retain their existing behavior.
CREATE OR REPLACE FUNCTION eogp.assert_closed_overlap_restore_authority(p_org uuid,p_actor uuid,p_session uuid,p_merge uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM eogp.person_merge_records WHERE organization_id=p_org AND id=p_merge
  AND(resolution ? 'closedOverlapRecords' OR resolution ? 'operationalEventRecords')) THEN RETURN;END IF;
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 PERFORM eogp.assert_guest_registry_merge_restore_permission(p_org,p_actor,p_merge);
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
END;
$$;

CREATE FUNCTION eogp.operational_registry_history_events(p_org uuid,p_actor uuid,p_manifest jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE choice jsonb;v_event uuid;item jsonb;result jsonb:='[]'::jsonb;
BEGIN
 FOR choice IN SELECT value FROM jsonb_array_elements(p_manifest) LOOP
  v_event:=(choice->>'eventId')::uuid;
  BEGIN
   PERFORM eogp.assert_event_guest_list_access(p_org,v_event,p_actor);
   SELECT jsonb_build_object('eventId',event.id,'eventTitle',event.title,'eventCode',event.event_code,
    'participationId',participation.id,'participationCode',participation.participation_code,
    'displayName',participation.person_identity_snapshot->>'displayName','status',participation.status) INTO item
   FROM eogp.events event JOIN eogp.event_participations participation
    ON participation.organization_id=event.organization_id AND participation.event_id=event.id
   WHERE event.organization_id=p_org AND event.id=v_event AND participation.id=(choice->>'participationId')::uuid;
   -- The permission helper can wait. Do not project a naturally expired source.
   IF item IS NOT NULL AND EXISTS(SELECT 1 FROM eogp.user_role_grants grant_row JOIN eogp.role_permissions permission
    ON permission.organization_id=grant_row.organization_id AND permission.role_id=grant_row.role_id
    WHERE grant_row.organization_id=p_org AND grant_row.membership_id=p_actor AND grant_row.revoked_at IS NULL
     AND(grant_row.expires_at IS NULL OR grant_row.expires_at>clock_timestamp())
     AND permission.permission_code IN('guest.manage','guest.read')
     AND(grant_row.scope_kind='organization' OR(grant_row.scope_kind='event' AND grant_row.scope_event_id=v_event))) THEN
    result:=result||jsonb_build_array(item);END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
 END LOOP;
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.operational_registry_history_events(uuid,uuid,jsonb)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE OR REPLACE FUNCTION eogp.list_guest_registry_merges(p_org uuid, p_actor uuid, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_rows jsonb;
BEGIN
  PERFORM eogp.assert_guest_registry_merge_permission(p_org, p_actor);
  IF coalesce(p_offset, -1) NOT BETWEEN 0 AND 100000 THEN
    RAISE EXCEPTION 'invalid merge history offset' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'mergeId', merge.id,
    'sourceName', concat_ws(' ', source.first_name, source.last_name),
    'destinationName', concat_ws(' ', destination.first_name, destination.last_name),
    'mergedAt', merge.merged_at, 'restoredAt', merge.restored_at,
    'restorationMode',CASE WHEN merge.restored_at IS NULL THEN NULL WHEN EXISTS(
      SELECT 1 FROM eogp.person_merge_restoration_records correction WHERE correction.organization_id=p_org AND correction.merge_id=merge.id
    ) THEN 'reviewed_current_state' ELSE 'unchanged' END
  )||CASE WHEN merge.resolution ? 'closedOverlapRecords' THEN jsonb_build_object('closedOverlapRecordsPreserved',true,'closedOverlapEventCount',(merge.resolution->'closedOverlapReceipt'->>'closedOverlapEventCount')::integer) ELSE '{}'::jsonb END
    ||CASE WHEN merge.resolution ? 'ongoingEventReferences' THEN jsonb_build_object('ongoingReferencesPreserved',true) ELSE '{}'::jsonb END
    ORDER BY merge.merged_at DESC, merge.id), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT * FROM eogp.person_merge_records WHERE organization_id = p_org
    ORDER BY merged_at DESC, id LIMIT 51 OFFSET p_offset
  ) merge
  JOIN eogp.persons source ON source.organization_id = merge.organization_id AND source.id = merge.source_person_id
  JOIN eogp.persons destination ON destination.organization_id = merge.organization_id AND destination.id = merge.destination_person_id;

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind, action, aggregate_type, aggregate_id
  ) VALUES (p_org, p_org, p_actor, 'membership', 'guest.registry.merge_history_viewed', 'organization', p_org);
  PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
  -- Decorate only after the existing history audit and its deferred effects.
  SET CONSTRAINTS ALL IMMEDIATE;
  SELECT coalesce(jsonb_agg(item||CASE WHEN merge.resolution ? 'operationalEventRecords' THEN
   jsonb_build_object('operationalRecordsPreserved',true,
    'operationalOverlapEventCount',jsonb_array_length(merge.resolution->'operationalEventRecords'),
    'operationalSelections',eogp.operational_registry_history_events(p_org,p_actor,merge.resolution->'operationalEventRecords'))
   ELSE '{}'::jsonb END ORDER BY ordinal),'[]'::jsonb) INTO v_rows
  FROM jsonb_array_elements(v_rows) WITH ORDINALITY row_item(item,ordinal)
  JOIN eogp.person_merge_records merge ON merge.organization_id=p_org AND merge.id=(item->>'mergeId')::uuid;
  PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
  RETURN jsonb_build_object(
    'merges', CASE WHEN jsonb_array_length(v_rows) > 50 THEN v_rows - 50 ELSE v_rows END,
    'nextOffset', CASE WHEN jsonb_array_length(v_rows) > 50 AND p_offset < 100000 THEN p_offset + 50 END
  );
END;
$function$
;

-- Actual-session entry points only; every shared core and projection stays private.
GRANT EXECUTE ON FUNCTION eogp.preview_operational_overlap_registry_merge(uuid,uuid,uuid,uuid,uuid,jsonb),
 eogp.commit_operational_overlap_registry_merge(uuid,uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,jsonb,text,text,text),
 eogp.recover_operational_overlap_registry_merge(uuid,uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,jsonb,text,text,text)
 TO eventor_runtime;

CREATE OR REPLACE FUNCTION eogp.restore_guest_registry_merge_without_contact_transfer(p_org uuid, p_actor uuid, p_merge uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_merge eogp.person_merge_records%ROWTYPE;
  v_revision integer;
BEGIN
  PERFORM eogp.assert_guest_registry_merge_permission(p_org, p_actor);
  SELECT * INTO v_merge FROM eogp.person_merge_records WHERE organization_id = p_org AND id = p_merge FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'guest merge not found' USING ERRCODE = 'P0002'; END IF;
  IF v_merge.restored_at IS NOT NULL THEN
    RETURN jsonb_build_object('mergeId', p_merge, 'sourcePersonId', v_merge.source_person_id,
      'destinationPersonId', v_merge.destination_person_id, 'sourceRevision', v_merge.source_revision + 2, 'status', 'restored');
  END IF;
  -- Every canonical restoration path reaches this lifecycle writer. A prior
  -- alias cannot leave a newer active operational resolution with a partial
  -- identity set. Historical receipt recovery above remains read-only.
  IF EXISTS(SELECT 1 FROM eogp.person_merge_records dependent
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(dependent.resolution->'operationalEventRecords','[]'::jsonb)) selection
    CROSS JOIN LATERAL jsonb_array_elements_text(selection->'participationIds') original_id
    JOIN eogp.event_participations original ON original.organization_id=dependent.organization_id AND original.id=original_id::uuid
    WHERE dependent.organization_id=p_org AND dependent.destination_person_id=v_merge.destination_person_id
     AND dependent.id<>p_merge AND dependent.restored_at IS NULL AND original.person_id=v_merge.source_person_id) THEN
    RAISE EXCEPTION 'restore the dependent operational correction first' USING ERRCODE='P2633';
  END IF;
  UPDATE eogp.persons SET status = 'active', merged_into_person_id = NULL,
    revision = revision + 1, updated_at = clock_timestamp()
  WHERE organization_id = p_org AND id = v_merge.source_person_id
    AND status = 'merged' AND merged_into_person_id = v_merge.destination_person_id AND revision = v_merge.source_revision + 1
  RETURNING revision INTO v_revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'the merged source has changed' USING ERRCODE = '40001'; END IF;

  UPDATE eogp.person_merge_records SET restored_at = clock_timestamp(), restored_by_membership_id = p_actor
  WHERE organization_id = p_org AND id = p_merge;
  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind, action, aggregate_type, aggregate_id, safe_metadata
  ) VALUES (
    p_org, p_org, p_actor, 'membership', 'guest.registry.merge_restored', 'person', v_merge.source_person_id,
    jsonb_build_object('mergeId', p_merge, 'destinationPersonId', v_merge.destination_person_id, 'reason', 'incorrect_match', 'revision', v_revision)
  );
  RETURN jsonb_build_object('mergeId', p_merge, 'sourcePersonId', v_merge.source_person_id,
    'destinationPersonId', v_merge.destination_person_id, 'sourceRevision', v_revision, 'status', 'restored');
END;
$function$;
