-- ADR0075: reviewed non-overlapping ongoing Registry event references.
-- Private identity resolution never grants Registry directory or contact access.
CREATE FUNCTION eogp.guest_registry_current_identity_id(p_org uuid,p_person uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,eogp
AS $function$
DECLARE result uuid;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN
  RAISE EXCEPTION 'matching tenant context required' USING ERRCODE='42501';
 END IF;
 SELECT root.id INTO result FROM eogp.persons original
 JOIN eogp.persons root ON root.organization_id=original.organization_id
  AND root.id=coalesce(original.merged_into_person_id,original.id)
 WHERE original.organization_id=p_org AND original.id=p_person
  AND original.status IN('active','archived','merged') AND root.status IN('active','archived');
 RETURN result;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.guest_registry_current_identity_id(uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.event_guest_participation_for_identity(p_org uuid,p_event uuid,p_person uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,eogp
AS $function$
DECLARE root uuid; result uuid; matches integer;
BEGIN
 root:=eogp.guest_registry_current_identity_id(p_org,p_person);
 IF root IS NULL THEN RETURN NULL;END IF;
 SELECT count(*)::integer,(array_agg(participation.id ORDER BY participation.id))[1]
 INTO matches,result FROM eogp.event_participations participation
 JOIN eogp.persons original ON original.organization_id=participation.organization_id
  AND original.id=participation.person_id
 WHERE participation.organization_id=p_org AND participation.event_id=p_event
  AND coalesce(original.merged_into_person_id,original.id)=root;
 IF matches>1 THEN
  RAISE EXCEPTION 'ambiguous identity participation requires separate correction' USING ERRCODE='55000';
 END IF;
 RETURN result;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.event_guest_participation_for_identity(uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Preserve event-first/active-parent ordering. The alias check follows the parent
-- wait, sharing the existing merge/restore serialization without event locks there.
CREATE OR REPLACE FUNCTION eogp.link_registry_person_to_event(p_org uuid, p_event uuid, p_actor uuid, p_person uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_event_status text;
  v_person eogp.persons%ROWTYPE;
  v_participation uuid;
BEGIN
  PERFORM eogp.assert_event_participation_link_permission(p_org, p_event, p_actor);
  SELECT status INTO v_event_status FROM eogp.events WHERE organization_id = p_org AND id = p_event FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE = 'P0002'; END IF;
  IF v_event_status NOT IN ('draft', 'planned', 'scheduled', 'active')
     OR NOT EXISTS (SELECT 1 FROM eogp.event_capability_overrides WHERE organization_id = p_org
                    AND event_id = p_event AND capability_code = 'guest_registry' AND enabled) THEN
    RAISE EXCEPTION 'event guest list has not been enabled or is closed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_person FROM eogp.persons WHERE organization_id = p_org AND id = p_person FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'P0002'; END IF;
  IF v_person.status <> 'active' THEN
    RAISE EXCEPTION 'only active persons can join an event' USING ERRCODE = '55000';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('eligible', 'waitlisted', 'ineligible') THEN
    RAISE EXCEPTION 'invalid initial participation status' USING ERRCODE = '22023';
  END IF;

  PERFORM eogp.assert_event_participation_link_permission(p_org,p_event,p_actor);
  IF eogp.event_guest_participation_for_identity(p_org,p_event,p_person) IS NOT NULL THEN
    RAISE EXCEPTION 'person already participates in this event' USING ERRCODE='23505';
  END IF;

  INSERT INTO eogp.event_participations (
    organization_id, event_id, person_id, status, added_by_membership_id, person_identity_snapshot
  ) VALUES (
    p_org, p_event, p_person, p_status, p_actor, jsonb_build_object(
      'firstName', v_person.first_name, 'lastName', v_person.last_name,
      'displayName', coalesce(nullif(v_person.display_name, ''), nullif(v_person.preferred_name, ''),
                              concat_ws(' ', v_person.first_name, v_person.last_name)),
      'personRevision', v_person.revision
    )
  ) RETURNING id INTO v_participation;

  INSERT INTO eogp.participation_status_history (
    organization_id, event_id, participation_id, new_status, actor_membership_id, reason_code
  ) VALUES (p_org, p_event, v_participation, p_status, p_actor, 'registry_linked');

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind,
    action, aggregate_type, aggregate_id, safe_metadata
  ) VALUES (
    p_org, p_org, p_actor, 'membership', 'guest.registry.linked', 'person', p_person,
    jsonb_build_object('eventId', p_event, 'participationId', v_participation)
  );

  PERFORM eogp.assert_event_participation_link_permission(p_org,p_event,p_actor);
  RETURN jsonb_build_object('participationId', v_participation, 'eventId', p_event, 'status', p_status);
END;
$function$
;

-- Private supported-transfer pipeline, specialized from verified258 owning bodies.
-- Strict public commands keep their own pipeline; the final legacy destination gate
-- below requires the new explicit mode when a retained profile has ongoing records.
CREATE FUNCTION eogp.ongoing_registry_merge_base_impact(p_org uuid, p_actor uuid, p_source eogp.persons, p_destination eogp.persons)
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
    ) THEN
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
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_base_impact(uuid,uuid,eogp.persons,eogp.persons) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.ongoing_registry_merge_label_impact(p_org uuid, p_actor uuid, p_source eogp.persons, p_destination eogp.persons)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE v_result jsonb;v_count integer;v_state text;
BEGIN
 v_result:=eogp.ongoing_registry_merge_base_impact(p_org,p_actor,p_source,p_destination);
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
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_label_impact(uuid,uuid,eogp.persons,eogp.persons) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.ongoing_registry_merge_impact(p_org uuid, p_actor uuid, p_source eogp.persons, p_destination eogp.persons)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE v_result jsonb;v_count integer;v_state text;
BEGIN
 v_result:=eogp.ongoing_registry_merge_label_impact(p_org,p_actor,p_source,p_destination);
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
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_impact(uuid,uuid,eogp.persons,eogp.persons) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.ongoing_registry_merge_identity(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid)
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
  v_impact := eogp.ongoing_registry_merge_impact(p_org, p_actor, v_source, v_destination);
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
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_identity(uuid,uuid,uuid,uuid,integer,integer,text,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.ongoing_registry_merge_contacts(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text)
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
  v_impact:=eogp.ongoing_registry_merge_impact(p_org,p_actor,v_source,v_destination);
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
  v_result:=eogp.ongoing_registry_merge_identity(p_org,p_actor,p_source,p_destination,
    p_source_revision,p_destination_revision,p_reason,p_review);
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
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_contacts(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.ongoing_registry_merge_references(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text)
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
  v_impact:=eogp.ongoing_registry_merge_impact(p_org,p_actor,v_source,v_destination);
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
  v_result:=eogp.ongoing_registry_merge_contacts(p_org,p_actor,p_source,p_destination,
    p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution);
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
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_references(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.ongoing_registry_merge_labels(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_label_resolution text)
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
 v_impact:=eogp.ongoing_registry_merge_impact(p_org,p_actor,v_source,v_destination);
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
 v_result:=eogp.ongoing_registry_merge_references(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_reference_resolution);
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
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_labels(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.ongoing_registry_merge_relationships(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_label_resolution text, p_relationship_resolution text)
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
 v_impact:=eogp.ongoing_registry_merge_impact(p_org,p_actor,v_source,v_destination);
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
 v_result:=eogp.ongoing_registry_merge_labels(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution);
 INSERT INTO eogp.person_merge_relationship_transfers SELECT p_org,(v_result->>'mergeId')::uuid,id,(v_original->(id::text)->>0)::uuid,(v_original->(id::text)->>1)::uuid,eogp.registry_relationship_state_hash_v1(link) FROM eogp.person_relationships link WHERE organization_id=p_org AND id=ANY(v_ids);
 IF cardinality(v_ids)>0 THEN
  UPDATE eogp.person_merge_records SET resolution=resolution||'{"relationships":"moved_unchanged"}'::jsonb WHERE organization_id=p_org AND id=(v_result->>'mergeId')::uuid;
  UPDATE eogp.persons SET revision=revision+1,updated_at=clock_timestamp() WHERE organization_id=p_org AND id=p_destination;
 END IF;
 RETURN v_result;
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_relationships(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.ongoing_registry_merge_apply(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid, p_source_revision integer, p_destination_revision integer, p_reason text, p_review uuid, p_contact_resolution text, p_reference_resolution text, p_label_resolution text, p_relationship_resolution text)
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
 impact:=eogp.ongoing_registry_merge_impact(p_org,p_actor,source_row,destination_row);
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
 result:=eogp.ongoing_registry_merge_relationships(p_org,p_actor,p_source,p_destination,
  p_source_revision,p_destination_revision,p_reason,p_review,
  CASE WHEN matching THEN 'move_to_destination' ELSE p_contact_resolution END,p_reference_resolution,p_label_resolution,p_relationship_resolution);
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
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_apply(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.ongoing_registry_merge_review_projection(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid)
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
  v_impact := eogp.ongoing_registry_merge_impact(p_org, p_actor, v_source, v_destination);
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
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_review_projection(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Carry the existing outstanding-participation archive guard across aliases.
CREATE OR REPLACE FUNCTION eogp.write_guest_registry_person(p_org uuid, p_actor uuid, p_person_id uuid, p_expected_revision integer, p_action text, p_names jsonb, p_create_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_person eogp.persons%ROWTYPE;
  v_first text;
  v_last text;
  v_display text;
  v_preferred text;
BEGIN
  PERFORM eogp.assert_guest_registry_permission(p_org, p_actor, true);
  IF p_action IS NULL OR p_action NOT IN ('create', 'update', 'archive') THEN
    RAISE EXCEPTION 'invalid person operation' USING ERRCODE = '22023';
  END IF;

  IF p_action <> 'create' THEN
    SELECT * INTO v_person FROM eogp.persons WHERE organization_id = p_org AND id = p_person_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'P0002'; END IF;
    IF p_expected_revision IS DISTINCT FROM v_person.revision THEN
      RAISE EXCEPTION 'person revision conflict' USING ERRCODE = '40001';
    END IF;
    IF v_person.status <> 'active' THEN
      RAISE EXCEPTION 'only active persons can be changed' USING ERRCODE = '55000';
    END IF;
  END IF;

  PERFORM eogp.assert_guest_registry_permission(p_org,p_actor,true);
  IF p_action = 'archive' THEN
    IF EXISTS (
      SELECT 1 FROM eogp.event_participations participation
      JOIN eogp.events event ON event.organization_id = participation.organization_id
                           AND event.id = participation.event_id
      WHERE participation.organization_id = p_org AND participation.person_id IN (
        SELECT identity.id FROM eogp.persons identity WHERE identity.organization_id=p_org
          AND (identity.id=p_person_id OR identity.merged_into_person_id=p_person_id))
        AND participation.status IN ('eligible', 'waitlisted')
        AND event.status NOT IN ('completed', 'cancelled', 'archived')
    ) THEN
      RAISE EXCEPTION 'person has outstanding event participation' USING ERRCODE = '55000';
    END IF;
    UPDATE eogp.persons SET status = 'archived', revision = revision + 1, updated_at = clock_timestamp()
    WHERE organization_id = p_org AND id = p_person_id RETURNING * INTO v_person;
  ELSE
    IF jsonb_typeof(p_names) IS DISTINCT FROM 'object' OR p_names = '{}'::jsonb THEN
      RAISE EXCEPTION 'invalid profile fields' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
         SELECT 1 FROM jsonb_each(p_names) f
         WHERE f.key NOT IN ('firstName', 'lastName', 'displayName', 'preferredName')
           OR jsonb_typeof(f.value) NOT IN ('string', 'null')
       ) THEN
      RAISE EXCEPTION 'invalid profile fields' USING ERRCODE = '22023';
    END IF;
    v_first := CASE WHEN p_names ? 'firstName' THEN btrim(p_names->>'firstName') ELSE v_person.first_name END;
    v_last := CASE WHEN p_names ? 'lastName' THEN btrim(p_names->>'lastName') ELSE v_person.last_name END;
    v_display := CASE WHEN p_names ? 'displayName' THEN nullif(btrim(p_names->>'displayName'), '') ELSE v_person.display_name END;
    v_preferred := CASE WHEN p_names ? 'preferredName' THEN nullif(btrim(p_names->>'preferredName'), '') ELSE v_person.preferred_name END;
    IF coalesce(length(v_first), 0) NOT BETWEEN 1 AND 200 OR coalesce(length(v_last), 0) NOT BETWEEN 1 AND 200
       OR length(v_display) > 250 OR length(v_preferred) > 200 THEN
      RAISE EXCEPTION 'invalid profile names' USING ERRCODE = '22023';
    END IF;
    IF p_action = 'create' THEN
      INSERT INTO eogp.persons (id, organization_id, first_name, last_name, display_name, preferred_name, created_by_membership_id)
      VALUES (coalesce(p_create_id, gen_random_uuid()), p_org, v_first, v_last, v_display, v_preferred, p_actor) RETURNING * INTO v_person;
    ELSE
      UPDATE eogp.persons SET first_name = v_first, last_name = v_last,
        display_name = v_display, preferred_name = v_preferred, revision = revision + 1, updated_at = clock_timestamp()
      WHERE organization_id = p_org AND id = p_person_id RETURNING * INTO v_person;
    END IF;
  END IF;

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind,
    action, aggregate_type, aggregate_id, safe_metadata
  ) VALUES (
    p_org, p_org, p_actor, 'membership', 'guest.registry.' || p_action,
    'person', v_person.id, jsonb_build_object('revision', v_person.revision)
  );
  PERFORM eogp.assert_guest_registry_permission(p_org,p_actor,true);
  RETURN jsonb_build_object('personId', v_person.id, 'revision', v_person.revision, 'status', v_person.status);
END;
$function$
;

CREATE FUNCTION eogp.assert_ongoing_registry_merge_authority(p_org uuid,p_actor uuid,p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current access ongoing Registry merge actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u,o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active ongoing Registry merge session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active ongoing Registry merge session required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
 -- Re-evaluate time after the permission helper's owning row waits.
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
   AND revoked_at IS NULL AND expires_at>clock_timestamp())
  OR NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
   ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=p_org AND g.membership_id=p_actor
    AND g.scope_kind='organization' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
    AND rp.permission_code='guest.registry.merge')
  OR NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
   ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=p_org AND g.membership_id=p_actor
    AND g.scope_kind='organization' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
    AND rp.permission_code='guest.registry.manage') THEN
  RAISE EXCEPTION 'ongoing Registry merge authority expired while waiting' USING ERRCODE='42501';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_ongoing_registry_merge_authority(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- Pure current evidence; callers own the outer authority and acquisition order.
CREATE FUNCTION eogp.ongoing_registry_merge_event_state(p_org uuid,p_source uuid,p_destination uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,eogp AS $$
DECLARE facts jsonb;
BEGIN
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'eventId',event.id,'eventCode',event.event_code,'title',event.title,'status',event.status,
  'currentRevision',event.current_revision,'detailsRevision',event.details_revision,
  'participations',(SELECT jsonb_agg(jsonb_build_array(participation.id,participation.person_id,participation.revision,participation.status)
    ORDER BY participation.id) FROM eogp.event_participations participation
   JOIN eogp.persons identity ON identity.organization_id=participation.organization_id AND identity.id=participation.person_id
   WHERE participation.organization_id=p_org AND participation.event_id=event.id
    AND (identity.id IN(p_source,p_destination) OR identity.merged_into_person_id IN(p_source,p_destination)))
 ) ORDER BY event.id),'[]'::jsonb) INTO facts
 FROM eogp.events event WHERE event.organization_id=p_org AND EXISTS(
  SELECT 1 FROM eogp.event_participations participation JOIN eogp.persons identity
   ON identity.organization_id=participation.organization_id AND identity.id=participation.person_id
  WHERE participation.organization_id=p_org AND participation.event_id=event.id
   AND (identity.id IN(p_source,p_destination) OR identity.merged_into_person_id IN(p_source,p_destination)));
 RETURN jsonb_build_object('events',facts,'stateHash',encode(sha256(convert_to(facts::text,'UTF8')),'hex'));
END;
$$;
REVOKE ALL ON FUNCTION eogp.ongoing_registry_merge_event_state(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_ongoing_registry_event_authority(p_org uuid,p_actor uuid,p_events jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE event_info jsonb;event_id uuid;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id()
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current merge actor required' USING ERRCODE='42501';END IF;
 FOR event_info IN SELECT value FROM jsonb_array_elements(p_events) LOOP
  IF event_info->>'status' NOT IN('completed','cancelled','archived') THEN
   event_id:=(event_info->>'eventId')::uuid;
   PERFORM eogp.assert_event_command_permission(p_org,event_id,p_actor,'guest.manage');
   -- The first helper can wait on grant rows. Re-evaluate natural expiry afterwards.
   IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
    ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
    WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL
     AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code='guest.manage'
     AND (g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=event_id))) THEN
    RAISE EXCEPTION 'ongoing event management expired while waiting' USING ERRCODE='42501';END IF;
  END IF;
 END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_ongoing_registry_event_authority(uuid,uuid,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.prepare_ongoing_registry_merge(p_org uuid,p_actor uuid,p_session uuid,p_source uuid,p_destination uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE initial_state jsonb;current_state jsonb;initial_ids uuid[];current_ids uuid[];
BEGIN
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 IF p_source IS NULL OR p_destination IS NULL OR p_source=p_destination THEN
  RAISE EXCEPTION 'choose two profiles' USING ERRCODE='22023';END IF;
 initial_state:=eogp.ongoing_registry_merge_event_state(p_org,p_source,p_destination);
 SELECT coalesce(array_agg((item->>'eventId')::uuid ORDER BY item->>'eventId'),'{}'::uuid[]) INTO initial_ids
 FROM jsonb_array_elements(initial_state->'events') item;
 -- Event-first, then ordered profiles, matching existing link/import acquisition.
 -- Never acquire a newly discovered event after taking the profiles.
 PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=ANY(initial_ids) ORDER BY id FOR SHARE;
 PERFORM 1 FROM eogp.persons WHERE organization_id=p_org AND id IN(p_source,p_destination) ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM eogp.persons WHERE organization_id=p_org AND id IN(p_source,p_destination))<>2 THEN
  RAISE EXCEPTION 'person not found' USING ERRCODE='P0002';END IF;
 current_state:=eogp.ongoing_registry_merge_event_state(p_org,p_source,p_destination);
 SELECT coalesce(array_agg((item->>'eventId')::uuid ORDER BY item->>'eventId'),'{}'::uuid[]) INTO current_ids
 FROM jsonb_array_elements(current_state->'events') item;
 IF current_ids IS DISTINCT FROM initial_ids THEN
  RAISE EXCEPTION 'event references changed while locking; review again' USING ERRCODE='40001';END IF;
 PERFORM eogp.assert_ongoing_registry_event_authority(p_org,p_actor,current_state->'events');
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 RETURN current_state;
END;
$$;
REVOKE ALL ON FUNCTION eogp.prepare_ongoing_registry_merge(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_ongoing_registry_permission(p_org uuid,p_actor uuid,p_permission text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_permission NOT IN('guest.registry.manage','guest.registry.merge','guest.registry.contacts.manage','guest.registry.references.manage','guest.registry.relationships.manage')
  OR p_permission IS NULL THEN RAISE EXCEPTION 'invalid transfer permission' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,p_permission);
 IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.scope_kind='organization'
   AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
   AND rp.permission_code=p_permission) THEN
  RAISE EXCEPTION 'transfer authority expired while waiting' USING ERRCODE='42501';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_ongoing_registry_permission(uuid,uuid,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.preview_ongoing_registry_merge(p_org uuid,p_actor uuid,p_session uuid,p_source uuid,p_destination uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE scope_state jsonb;result jsonb;ongoing_events jsonb;ongoing_count integer;
BEGIN
 scope_state:=eogp.prepare_ongoing_registry_merge(p_org,p_actor,p_session,p_source,p_destination);
 result:=eogp.ongoing_registry_merge_review_projection(p_org,p_actor,p_source,p_destination);
 SELECT count(*)::integer,coalesce(jsonb_agg(item-'participations'-'currentRevision'-'detailsRevision' ORDER BY item->>'eventId'),'[]'::jsonb)
 INTO ongoing_count,ongoing_events FROM jsonb_array_elements(scope_state->'events') item
 WHERE item->>'status' NOT IN('completed','cancelled','archived');
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','guest.registry.ongoing_merge.reviewed','person',p_source,
  jsonb_build_object('reviewId',result->>'reviewId','destinationPersonId',p_destination,'eventStateHash',scope_state->>'stateHash'));
 result:=result||jsonb_build_object('ongoingReferenceReview',true,'ongoingEvents',ongoing_events,'ongoingEventCount',ongoing_count);
 IF (result->>'contactCount')::integer>0 THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.contacts.manage');END IF;
 IF (result->>'referenceCount')::integer>0 THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.references.manage');END IF;
 IF (result->>'relationshipCount')::integer>0 THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.relationships.manage');END IF;
 PERFORM eogp.assert_ongoing_registry_event_authority(p_org,p_actor,scope_state->'events');
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.preview_ongoing_registry_merge(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
-- Grant public entry points only when the complete API/UI/workflow is ready.

CREATE FUNCTION eogp.commit_ongoing_registry_merge(p_org uuid,p_actor uuid,p_session uuid,p_source uuid,p_destination uuid,
 p_source_revision integer,p_destination_revision integer,p_reason text,p_review uuid,p_contact_resolution text,
 p_reference_resolution text,p_label_resolution text,p_relationship_resolution text,p_ongoing_resolution text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE scope_state jsonb;final_state jsonb;result jsonb;request_hash text;retained eogp.person_merge_records;
 merge_id uuid;recovery_events jsonb;recorded_event_ids uuid[];
BEGIN
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 IF p_review IS NULL OR p_ongoing_resolution IS DISTINCT FROM 'preserve_ongoing_event_records' THEN
  RAISE EXCEPTION 'explicit ongoing-reference resolution required' USING ERRCODE='22023';END IF;
 request_hash:=encode(sha256(convert_to(jsonb_build_array(p_actor,p_source,p_destination,p_source_revision,p_destination_revision,
  p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution,p_relationship_resolution,p_ongoing_resolution)::text,'UTF8')),'hex');
 SELECT * INTO retained FROM eogp.person_merge_records WHERE organization_id=p_org AND review_audit_id=p_review
  AND source_person_id=p_source AND destination_person_id=p_destination AND merged_by_membership_id=p_actor
  AND resolution ? 'ongoingMergeRequestHash' FOR SHARE;
 IF FOUND THEN
  IF retained.resolution->>'ongoingMergeRequestHash' IS DISTINCT FROM request_hash THEN
   RAISE EXCEPTION 'ongoing merge recovery choices differ' USING ERRCODE='P2592';END IF;
  SELECT coalesce(array_agg(value::uuid),'{}'::uuid[]) INTO recorded_event_ids
   FROM jsonb_array_elements_text(retained.resolution->'ongoingEventIds');
  PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=ANY(recorded_event_ids) ORDER BY id FOR SHARE;
  SELECT coalesce(jsonb_agg(jsonb_build_object('eventId',id,'status',status) ORDER BY id),'[]'::jsonb)
   INTO recovery_events FROM eogp.events WHERE organization_id=p_org AND id=ANY(recorded_event_ids);
  PERFORM eogp.assert_guest_registry_merge_restore_permission(p_org,p_actor,retained.id);
  IF p_contact_resolution IS NOT NULL THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.contacts.manage');END IF;
  IF p_reference_resolution IS NOT NULL THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.references.manage');END IF;
  IF p_relationship_resolution IS NOT NULL THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.relationships.manage');END IF;
  result:=retained.resolution->'ongoingMergeReceipt';
  PERFORM eogp.assert_ongoing_registry_event_authority(p_org,p_actor,recovery_events);
  PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
  RETURN result;
 END IF;
 scope_state:=eogp.prepare_ongoing_registry_merge(p_org,p_actor,p_session,p_source,p_destination);
 IF NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND aggregate_id=p_source
  AND actor_membership_id=p_actor AND action='guest.registry.ongoing_merge.reviewed'
  AND safe_metadata @> jsonb_build_object('reviewId',p_review,'destinationPersonId',p_destination,'eventStateHash',scope_state->>'stateHash')) THEN
  RAISE EXCEPTION 'ongoing event review changed' USING ERRCODE='P2591';END IF;
 result:=eogp.ongoing_registry_merge_apply(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,
  p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution,p_relationship_resolution);
 merge_id:=(result->>'mergeId')::uuid;
 final_state:=eogp.ongoing_registry_merge_event_state(p_org,p_source,p_destination);
 IF final_state->>'stateHash' IS DISTINCT FROM scope_state->>'stateHash' THEN
  RAISE EXCEPTION 'ongoing event evidence changed during merge' USING ERRCODE='P2591';END IF;
 result:=result||jsonb_build_object('ongoingReferencesPreserved',true);
 UPDATE eogp.person_merge_records SET resolution=resolution||jsonb_build_object(
  'ongoingEventReferences','original_records_preserved','ongoingMergeRequestHash',request_hash,
  'ongoingEventIds',(SELECT coalesce(jsonb_agg(item->'eventId' ORDER BY item->>'eventId'),'[]'::jsonb) FROM jsonb_array_elements(scope_state->'events') item),
  'ongoingMergeReceipt',result) WHERE organization_id=p_org AND id=merge_id;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','guest.registry.ongoing_merge.applied','person_merge',merge_id,
  jsonb_build_object('reviewId',p_review,'eventStateHash',scope_state->>'stateHash'));
 IF p_contact_resolution IS NOT NULL THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.contacts.manage');END IF;
 IF p_reference_resolution IS NOT NULL THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.references.manage');END IF;
 IF p_relationship_resolution IS NOT NULL THEN PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.relationships.manage');END IF;
 PERFORM eogp.assert_ongoing_registry_event_authority(p_org,p_actor,scope_state->'events');
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.commit_ongoing_registry_merge(uuid,uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- New ongoing records reuse existing restoration choices and current authority.
CREATE OR REPLACE FUNCTION eogp.assert_guest_registry_merge_restore_permission(p_org uuid, p_actor uuid, p_merge uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE m eogp.person_merge_records;state jsonb;
BEGIN
 PERFORM eogp.assert_registry_merge_restore_without_relationships(p_org,p_actor,p_merge);
 IF EXISTS(SELECT 1 FROM eogp.person_merge_relationship_transfers WHERE organization_id=p_org AND merge_id=p_merge) THEN PERFORM eogp.assert_guest_registry_relationship_permission(p_org,p_actor,true);END IF;
 SELECT * INTO m FROM eogp.person_merge_records WHERE organization_id=p_org AND id=p_merge;
 IF m.resolution ? 'ongoingEventReferences' THEN
  state:=eogp.ongoing_registry_merge_event_state(p_org,m.source_person_id,m.destination_person_id);
  PERFORM eogp.assert_ongoing_registry_event_authority(p_org,p_actor,state->'events');
  PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.manage');
  PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.merge');
  IF EXISTS(SELECT 1 FROM eogp.person_merge_contact_transfers WHERE organization_id=p_org AND merge_id=p_merge) THEN
   PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.contacts.manage');END IF;
  IF EXISTS(SELECT 1 FROM eogp.person_merge_reference_transfers WHERE organization_id=p_org AND merge_id=p_merge) THEN
   PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.references.manage');END IF;
  IF EXISTS(SELECT 1 FROM eogp.person_merge_relationship_transfers WHERE organization_id=p_org AND merge_id=p_merge) THEN
   PERFORM eogp.assert_ongoing_registry_permission(p_org,p_actor,'guest.registry.relationships.manage');END IF;
 END IF;
END;
$function$
;
CREATE OR REPLACE FUNCTION eogp.restore_guest_registry_merge(p_org uuid, p_actor uuid, p_merge uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE v_merge eogp.person_merge_records%ROWTYPE;v_result jsonb;
BEGIN
 v_merge:=eogp.prepare_registry_merge_relationship_restore(p_org,p_actor,p_merge);
 v_result:=eogp.restore_guest_registry_merge_without_relationships(p_org,p_actor,p_merge);
 PERFORM eogp.return_registry_merge_relationships(p_org,v_merge);
 PERFORM eogp.assert_guest_registry_merge_restore_permission(p_org,p_actor,p_merge);
 RETURN v_result;
END;
$function$
;
CREATE OR REPLACE FUNCTION eogp.restore_guest_registry_merge_reviewed(p_org uuid, p_actor uuid, p_merge uuid, p_review uuid, p_contacts uuid[], p_references uuid[], p_keep_removed boolean, p_resolution text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE v_merge eogp.person_merge_records%ROWTYPE;v_result jsonb;
BEGIN
 v_merge:=eogp.prepare_registry_merge_relationship_restore(p_org,p_actor,p_merge);
 v_result:=eogp.restore_guest_registry_merge_reviewed_without_relationships(p_org,p_actor,p_merge,p_review,p_contacts,p_references,p_keep_removed,p_resolution);
 PERFORM eogp.return_registry_merge_relationships(p_org,v_merge);
 PERFORM eogp.assert_guest_registry_merge_restore_permission(p_org,p_actor,p_merge);
 RETURN v_result;
END;
$function$
;

-- Canonical candidates remain explicit current active-profile choices.
CREATE OR REPLACE FUNCTION eogp.prepare_guest_import_preview(p_org uuid, p_event uuid, p_actor uuid, p_source_hash text, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_event_status text;
  v_batch uuid;
  v_input record;
  v_matches jsonb;
BEGIN
  PERFORM eogp.assert_guest_import_permission(p_org, p_event, p_actor);
  SELECT status INTO v_event_status FROM eogp.events WHERE organization_id = p_org AND id = p_event FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE = 'P0002'; END IF;
  IF v_event_status NOT IN ('draft', 'planned', 'scheduled', 'active')
     OR NOT EXISTS (SELECT 1 FROM eogp.event_capability_overrides WHERE organization_id = p_org
                    AND event_id = p_event AND capability_code = 'guest_registry' AND enabled) THEN
    RAISE EXCEPTION 'event guest list has not been enabled or is closed' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid import rows' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_rows) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'invalid import row count' USING ERRCODE = '22023';
  END IF;
  INSERT INTO eogp.guest_import_batches (organization_id, event_id, state, source_filename, source_sha256, mapping_snapshot, created_by_membership_id)
  VALUES (p_org, p_event, 'ready', 'guest-import.csv', p_source_hash, '{"format":"guest-names-csv-v1"}', p_actor)
  RETURNING id INTO v_batch;

  FOR v_input IN
    SELECT * FROM jsonb_to_recordset(p_rows) AS r(
      "rowNumber" integer, "sourceCiphertext" text, "namesCiphertext" text,
      "firstName" text, "lastName" text, errors jsonb
    )
  LOOP
    IF coalesce(v_input."rowNumber", 0) NOT BETWEEN 2 AND 1048576
       OR jsonb_typeof(v_input.errors) IS DISTINCT FROM 'array'
       OR v_input."sourceCiphertext" IS NULL OR length(v_input."sourceCiphertext") > 25000
       OR v_input."namesCiphertext" IS NULL OR length(v_input."namesCiphertext") > 25000 THEN
      RAISE EXCEPTION 'invalid import row metadata' USING ERRCODE = '22023';
    END IF;
    v_matches := '[]'::jsonb;
    IF NOT (v_input.errors ?| ARRAY['name_required', 'name_invalid', 'column_count', 'cell_not_text']) THEN
      SELECT coalesce(jsonb_agg(candidate.id ORDER BY candidate.id), '[]'::jsonb) INTO v_matches
      FROM (
        SELECT DISTINCT current_identity.id FROM eogp.persons matched
        JOIN eogp.persons current_identity ON current_identity.organization_id=matched.organization_id
          AND current_identity.id=coalesce(matched.merged_into_person_id,matched.id) AND current_identity.status='active'
        WHERE matched.organization_id=p_org AND matched.status IN('active','merged')
          AND lower(matched.first_name)=lower(v_input."firstName") AND lower(matched.last_name)=lower(v_input."lastName")
        ORDER BY current_identity.id LIMIT 20
      ) candidate;
    END IF;
    INSERT INTO eogp.guest_import_rows (
      organization_id, event_id, batch_id, row_number, source_values_ciphertext,
      normalized_values_ciphertext, validation_errors, duplicate_candidates
    ) VALUES (
      p_org, p_event, v_batch, v_input."rowNumber", decode(v_input."sourceCiphertext", 'base64'),
      decode(v_input."namesCiphertext", 'base64'), v_input.errors, v_matches
    );
  END LOOP;

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind,
    action, aggregate_type, aggregate_id, safe_metadata
  ) VALUES (
    p_org, p_org, p_actor, 'membership', 'guest.import.previewed', 'guest_import', v_batch,
    jsonb_build_object('eventId', p_event, 'rowCount', jsonb_array_length(p_rows))
  );
  RETURN jsonb_build_object('batchId', v_batch, 'rowCount', jsonb_array_length(p_rows));
END;
$function$
;
CREATE OR REPLACE FUNCTION eogp.read_guest_import_without_categories_v1(p_org uuid, p_event uuid, p_actor uuid, p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_rows jsonb;
  v_source text;
  v_can_create boolean := false;
BEGIN
  v_source := eogp.assert_guest_import_batch_permission(p_org, p_event, p_actor, p_batch);
  IF NOT EXISTS (SELECT 1 FROM eogp.guest_import_batches
    WHERE organization_id = p_org AND event_id = p_event AND id = p_batch AND state = 'ready'
      AND mapping_snapshot->>'format' = 'guest-names-csv-v1') THEN
    RAISE EXCEPTION 'import preview not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_source IS NOT NULL THEN
    BEGIN
      PERFORM eogp.assert_guest_reference_permission(p_org,p_actor,true);
      v_can_create := true;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'rowNumber', row_number,
    'namesCiphertext', replace(encode(normalized_values_ciphertext, 'base64'), E'\n', ''),
    'errors', validation_errors,
    'duplicateCount', jsonb_array_length(duplicate_candidates),
    'matches', candidates.linkable,
    'updateMatches', candidates.updatable
  ) ORDER BY row_number), '[]'::jsonb)
  INTO v_rows FROM eogp.guest_import_rows import_row
  CROSS JOIN LATERAL (
    SELECT coalesce(jsonb_agg(match.profile ORDER BY match.updated_at DESC, match.id)
             FILTER (WHERE NOT match.on_event), '[]'::jsonb) AS linkable,
           coalesce(jsonb_agg(match.profile || jsonb_build_object(
             'firstName', match.first_name, 'lastName', match.last_name, 'onEvent', match.on_event
           ) ORDER BY match.updated_at DESC, match.id), '[]'::jsonb) AS updatable
    FROM (
      SELECT person.id, person.first_name, person.last_name, person.updated_at,
        jsonb_build_object(
          'personId', person.id, 'revision', person.revision,
          'name', concat_ws(' ', person.first_name, person.last_name),
          'displayName', person.display_name, 'preferredName', person.preferred_name
        ) AS profile,
        (eogp.event_guest_participation_for_identity(p_org,p_event,person.id) IS NOT NULL) AS on_event
      FROM jsonb_array_elements_text(import_row.duplicate_candidates) AS candidate(person_id)
      JOIN eogp.persons person ON person.id = candidate.person_id::uuid
      WHERE person.organization_id = p_org AND person.status = 'active'
        AND import_row.validation_errors = '[]'::jsonb
        AND eogp.guest_import_reference_matches(p_org, person.id, v_source, import_row.reference_match_fingerprint)
    ) match
  ) candidates
  WHERE import_row.organization_id = p_org AND import_row.event_id = p_event AND import_row.batch_id = p_batch;
  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind, action, aggregate_type, aggregate_id
  ) VALUES (p_org, p_org, p_actor, 'membership', 'guest.import.preview_viewed', 'guest_import', p_batch);
  RETURN jsonb_build_object('batchId', p_batch, 'rows', v_rows, 'matchingSource', v_source, 'canCreateReferences', v_can_create);
END;
$function$
;
CREATE OR REPLACE FUNCTION eogp.commit_guest_import_without_categories_v1(p_org uuid, p_event uuid, p_actor uuid, p_batch uuid, p_rows jsonb, p_reuses jsonb, p_distinct_rows integer[], p_updates jsonb, p_reference_creations jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_state text;
  v_count integer;
  v_total integer;
  v_input record;
  v_person uuid;
  v_participation uuid;
  v_saved_choices jsonb;
  v_choices jsonb;
  v_person_revision integer;
  v_reused integer := 0;
  v_distinct_rows integer[];
  v_saved_distinct jsonb;
  v_distinct_count integer;
  v_updated_count integer;
  v_updates jsonb;
  v_saved_updates jsonb;
  v_update_rows integer[];
  v_update jsonb;
  v_profile eogp.persons%ROWTYPE;
  v_names jsonb;
  v_source text;
  v_create_rows integer[];
  v_saved_creates jsonb;
  v_created_count integer;
  v_creation record;
BEGIN
  v_state := eogp.lock_guest_import_batch(p_org, p_event, p_actor, p_batch);
  SELECT mapping_snapshot->>'matchingSource' INTO v_source FROM eogp.guest_import_batches
  WHERE organization_id = p_org AND event_id = p_event AND id = p_batch;
  IF v_source IS NOT NULL AND cardinality(p_distinct_rows) > 0 THEN
    RAISE EXCEPTION 'reference matches do not allow separate profile creation' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p_reuses) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid import duplicate choices' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_reuses) > 500 THEN
    RAISE EXCEPTION 'too many import duplicate choices' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(choice ORDER BY (choice->>'rowNumber')::integer), '[]'::jsonb)
  INTO v_choices FROM jsonb_array_elements(p_reuses) choice;
  SELECT coalesce(array_agg(DISTINCT selected.row_number ORDER BY selected.row_number), ARRAY[]::integer[])
  INTO v_distinct_rows FROM unnest(p_distinct_rows) AS selected(row_number)
  WHERE selected.row_number BETWEEN 2 AND 1048576;
  IF cardinality(p_distinct_rows) IS DISTINCT FROM cardinality(v_distinct_rows)
    OR cardinality(v_distinct_rows) > 500
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_choices) AS choice
      WHERE (choice->>'rowNumber')::integer = ANY(v_distinct_rows)) THEN
    RAISE EXCEPTION 'invalid separate profile choices' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_updates) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid import update choices' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_updates) > 500 THEN
    RAISE EXCEPTION 'too many import update choices' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(choice ORDER BY (choice->>'rowNumber')::integer), '[]'::jsonb),
    coalesce(array_agg((choice->>'rowNumber')::integer), ARRAY[]::integer[])
  INTO v_updates, v_update_rows
  FROM jsonb_array_elements(p_updates) choice;
  IF v_update_rows && v_distinct_rows OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_updates || v_choices) choice
    GROUP BY (choice->>'rowNumber')::integer HAVING count(*) > 1 OR (choice->>'rowNumber')::integer IS NULL
  ) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_updates || v_choices) choice
    GROUP BY (choice->>'personId')::uuid HAVING count(*) > 1 OR (choice->>'personId')::uuid IS NULL
  ) THEN
    RAISE EXCEPTION 'choose a single action per import row and profile' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_reference_creations) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid new reference choices' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(array_agg(DISTINCT selected."rowNumber" ORDER BY selected."rowNumber"),ARRAY[]::integer[])
  INTO v_create_rows
  FROM jsonb_to_recordset(p_reference_creations) selected("rowNumber" integer)
  WHERE selected."rowNumber" BETWEEN 2 AND 1048576;
  IF jsonb_array_length(p_reference_creations) <> cardinality(v_create_rows) OR cardinality(v_create_rows) > 500
    OR v_create_rows && (v_distinct_rows || v_update_rows)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_choices) choice WHERE (choice->>'rowNumber')::integer=ANY(v_create_rows))
    OR (cardinality(v_create_rows)>0 AND v_source IS NULL) THEN
    RAISE EXCEPTION 'invalid new reference choices' USING ERRCODE='22023';
  END IF;
  IF cardinality(v_create_rows)>0 THEN
    PERFORM eogp.assert_guest_reference_permission(p_org,p_actor,true);
  END IF;
  SELECT count(*), count(*) FILTER (WHERE committed_participation_id IS NOT NULL)
  INTO v_total, v_count FROM eogp.guest_import_rows
  WHERE organization_id = p_org AND event_id = p_event AND batch_id = p_batch;
  IF v_state = 'committed' THEN
    SELECT coalesce(mapping_snapshot->'reuseChoices', '[]'::jsonb),
      coalesce(mapping_snapshot->'distinctProfileRows', '[]'::jsonb),
      coalesce(mapping_snapshot->'updateChoices', '[]'::jsonb),
      coalesce(mapping_snapshot->'newReferenceRows','[]'::jsonb)
    INTO v_saved_choices, v_saved_distinct, v_saved_updates, v_saved_creates
    FROM eogp.guest_import_batches WHERE organization_id = p_org AND event_id = p_event AND id = p_batch;
    IF v_saved_choices <> v_choices OR v_saved_distinct <> to_jsonb(v_distinct_rows)
      OR v_saved_updates <> v_updates OR v_saved_creates <> to_jsonb(v_create_rows) THEN
      RAISE EXCEPTION 'import was already committed with different choices' USING ERRCODE = '55000';
    END IF;
    RETURN jsonb_build_object('batchId', p_batch, 'importedCount', v_count, 'skippedCount', v_total - v_count);
  END IF;

  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid import rows' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) FILTER (WHERE duplicate_candidates = '[]'::jsonb OR row_number = ANY(v_distinct_rows || v_update_rows || v_create_rows)),
    count(*) FILTER (WHERE duplicate_candidates <> '[]'::jsonb AND row_number = ANY(v_distinct_rows)),
    count(*) FILTER (WHERE duplicate_candidates <> '[]'::jsonb AND row_number = ANY(v_update_rows)),
    count(*) FILTER (WHERE validation_errors = '["reference_unmatched"]'::jsonb AND row_number = ANY(v_create_rows))
  INTO v_count, v_distinct_count, v_updated_count, v_created_count FROM eogp.guest_import_rows
  WHERE organization_id = p_org AND event_id = p_event AND batch_id = p_batch
    AND (validation_errors = '[]'::jsonb OR (validation_errors = '["reference_unmatched"]'::jsonb AND row_number=ANY(v_create_rows)));
  IF v_distinct_count <> cardinality(v_distinct_rows) THEN
    RAISE EXCEPTION 'separate profiles require valid rows flagged for duplicate review' USING ERRCODE = '55000';
  END IF;
  IF v_updated_count <> cardinality(v_update_rows) THEN
    RAISE EXCEPTION 'profile updates require valid rows flagged for duplicate review' USING ERRCODE = '55000';
  END IF;
  IF v_created_count <> cardinality(v_create_rows) THEN
    RAISE EXCEPTION 'new references require an unmatched staged reference' USING ERRCODE='55000';
  END IF;
  IF (v_count = 0 AND v_choices = '[]'::jsonb) OR jsonb_array_length(p_rows) <> v_count THEN
    RAISE EXCEPTION 'import has no clean rows or its preview changed' USING ERRCODE = '55000';
  END IF;

  -- Serialize import duplicate checks across events in the same organization.
  PERFORM pg_advisory_xact_lock(hashtextextended('guest-import:' || p_org::text, 0));
  FOR v_input IN
    SELECT * FROM jsonb_to_recordset(p_rows) AS input("rowNumber" integer, "namesCiphertext" text, names jsonb)
    ORDER BY "rowNumber"
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM eogp.guest_import_rows
      WHERE organization_id = p_org AND event_id = p_event AND batch_id = p_batch
        AND row_number = v_input."rowNumber" AND committed_participation_id IS NULL
        AND ((validation_errors = '[]'::jsonb
          AND (duplicate_candidates = '[]'::jsonb OR row_number = ANY(v_distinct_rows || v_update_rows)))
          OR (validation_errors = '["reference_unmatched"]'::jsonb AND row_number=ANY(v_create_rows)))
        AND normalized_values_ciphertext = decode(v_input."namesCiphertext", 'base64')
    ) THEN
      RAISE EXCEPTION 'import row no longer matches its preview' USING ERRCODE = '40001';
    END IF;
    IF v_input."rowNumber" = ANY(v_create_rows) THEN
      SELECT * INTO v_creation FROM jsonb_to_recordset(p_reference_creations)
        AS item("rowNumber" integer,"personId" uuid,fingerprint text,ciphertext text)
      WHERE item."rowNumber"=v_input."rowNumber";
      IF v_creation."personId" IS NULL OR NOT EXISTS (
        SELECT 1 FROM eogp.guest_import_rows WHERE organization_id=p_org AND event_id=p_event AND batch_id=p_batch
          AND row_number=v_input."rowNumber" AND reference_match_fingerprint=v_creation.fingerprint
      ) THEN
        RAISE EXCEPTION 'new reference does not match its staged row' USING ERRCODE='40001';
      END IF;
      IF EXISTS (SELECT 1 FROM eogp.person_identifiers WHERE organization_id=p_org
        AND identifier_kind='external-ref-v1:'||v_source AND identifier_hash=v_creation.fingerprint) THEN
        RAISE EXCEPTION 'reference was assigned after import preview' USING ERRCODE='40001';
      END IF;
      v_person := (eogp.write_guest_registry_person(
        p_org,p_actor,NULL,NULL,'create',v_input.names,v_creation."personId")->>'personId')::uuid;
      PERFORM eogp.write_guest_registry_reference(
        p_org,p_actor,v_person,NULL,1,'add',v_source,v_creation.fingerprint,decode(v_creation.ciphertext,'base64'));
      v_participation := NULL;
    ELSIF v_input."rowNumber" = ANY(v_update_rows) THEN
      SELECT choice INTO v_update FROM jsonb_array_elements(v_updates) choice
      WHERE (choice->>'rowNumber')::integer = v_input."rowNumber";
      v_person := (v_update->>'personId')::uuid;
      IF NOT EXISTS (SELECT 1 FROM eogp.guest_import_rows
        WHERE organization_id = p_org AND event_id = p_event AND batch_id = p_batch
          AND row_number = v_input."rowNumber" AND duplicate_candidates ? v_person::text
          AND eogp.guest_import_reference_matches(p_org, v_person, v_source, reference_match_fingerprint)) THEN
        RAISE EXCEPTION 'profile is not available for this import row' USING ERRCODE = '55000';
      END IF;
      SELECT * INTO v_profile FROM eogp.persons
      WHERE organization_id = p_org AND id = v_person AND status = 'active' FOR UPDATE;
      IF NOT FOUND OR v_profile.revision IS DISTINCT FROM (v_update->>'expectedRevision')::integer THEN
        RAISE EXCEPTION 'matching profile changed since review' USING ERRCODE = '40001';
      END IF;
      -- A missing or blank optional cell preserves the existing Registry value.
      v_names := jsonb_strip_nulls(jsonb_build_object(
        'firstName', v_input.names->>'firstName',
        'lastName', v_input.names->>'lastName',
        'displayName', nullif(btrim(v_input.names->>'displayName'), ''),
        'preferredName', nullif(btrim(v_input.names->>'preferredName'), '')
      ));
      IF v_profile.first_name IS NOT DISTINCT FROM v_names->>'firstName'
        AND v_profile.last_name IS NOT DISTINCT FROM v_names->>'lastName'
        AND v_profile.display_name IS NOT DISTINCT FROM coalesce(v_names->>'displayName', v_profile.display_name)
        AND v_profile.preferred_name IS NOT DISTINCT FROM coalesce(v_names->>'preferredName', v_profile.preferred_name) THEN
        RAISE EXCEPTION 'staged row has no profile changes' USING ERRCODE = '55000';
      END IF;
      PERFORM eogp.write_guest_registry_person(p_org, p_actor, v_person, v_profile.revision, 'update', v_names);
      v_participation:=eogp.event_guest_participation_for_identity(p_org,p_event,v_person);
    ELSE
      IF NOT v_input."rowNumber" = ANY(v_distinct_rows)
        AND EXISTS (SELECT 1 FROM eogp.persons matched
          JOIN eogp.persons current_identity ON current_identity.organization_id=matched.organization_id
           AND current_identity.id=coalesce(matched.merged_into_person_id,matched.id) AND current_identity.status='active'
          WHERE matched.organization_id=p_org AND matched.status IN('active','merged')
           AND lower(matched.first_name)=lower(v_input.names->>'firstName')
           AND lower(matched.last_name)=lower(v_input.names->>'lastName')) THEN
        RAISE EXCEPTION 'a matching profile was added after preview' USING ERRCODE = '40001';
      END IF;
      v_person := (eogp.write_guest_registry_person(p_org, p_actor, NULL, NULL, 'create', v_input.names)->>'personId')::uuid;
      v_participation := NULL;
    END IF;
    IF v_participation IS NULL THEN
      v_participation := (eogp.link_registry_person_to_event(p_org, p_event, p_actor, v_person, 'eligible')->>'participationId')::uuid;
    END IF;
    UPDATE eogp.guest_import_rows SET committed_participation_id = v_participation,
      validation_errors = CASE WHEN v_input."rowNumber"=ANY(v_create_rows) THEN '[]'::jsonb ELSE validation_errors END
    WHERE organization_id = p_org AND event_id = p_event AND batch_id = p_batch AND row_number = v_input."rowNumber";
  END LOOP;

  FOR v_input IN
    SELECT * FROM jsonb_to_recordset(v_choices) AS input("rowNumber" integer, "personId" uuid, "expectedRevision" integer)
    ORDER BY "rowNumber"
  LOOP
    IF NOT EXISTS (SELECT 1 FROM eogp.guest_import_rows WHERE organization_id = p_org AND event_id = p_event
        AND batch_id = p_batch AND row_number = v_input."rowNumber" AND committed_participation_id IS NULL
        AND validation_errors = '[]'::jsonb AND duplicate_candidates ? v_input."personId"::text
        AND eogp.guest_import_reference_matches(p_org, v_input."personId", v_source, reference_match_fingerprint)) THEN
      RAISE EXCEPTION 'profile is not available for this import row' USING ERRCODE = '55000';
    END IF;
    SELECT revision INTO v_person_revision FROM eogp.persons
    WHERE organization_id = p_org AND id = v_input."personId" AND status = 'active' FOR UPDATE;
    IF NOT FOUND OR v_person_revision IS DISTINCT FROM v_input."expectedRevision" THEN
      RAISE EXCEPTION 'matching profile changed since review' USING ERRCODE = '40001';
    END IF;
    IF eogp.event_guest_participation_for_identity(p_org,p_event,v_input."personId") IS NOT NULL THEN
      RAISE EXCEPTION 'matching profile already participates in the event' USING ERRCODE = '40001';
    END IF;

    v_participation := (eogp.link_registry_person_to_event(p_org, p_event, p_actor,
      v_input."personId", 'eligible')->>'participationId')::uuid;
    UPDATE eogp.guest_import_rows SET committed_participation_id = v_participation
    WHERE organization_id = p_org AND event_id = p_event AND batch_id = p_batch AND row_number = v_input."rowNumber";
    v_reused := v_reused + 1;
  END LOOP;
  v_count := v_count + v_reused;

  UPDATE eogp.guest_import_batches SET state = 'committed', committed_at = clock_timestamp(),
      mapping_snapshot = mapping_snapshot || jsonb_build_object('reuseChoices', v_choices, 'distinctProfileRows', v_distinct_rows, 'updateChoices', v_updates, 'newReferenceRows', v_create_rows)
  WHERE organization_id = p_org AND event_id = p_event AND id = p_batch;
  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind,
    action, aggregate_type, aggregate_id, safe_metadata
  ) VALUES (
    p_org, p_org, p_actor, 'membership', 'guest.import.committed', 'guest_import', p_batch,
    jsonb_build_object('eventId', p_event, 'importedCount', v_count, 'reusedCount', v_reused, 'distinctProfileCount', v_distinct_count,
      'updatedCount', v_updated_count, 'referenceCreatedCount', v_created_count, 'skippedCount', v_total - v_count)
  );
  RETURN jsonb_build_object('batchId', p_batch, 'importedCount', v_count, 'skippedCount', v_total - v_count);
END;
$function$
;
CREATE OR REPLACE FUNCTION eogp.commit_reviewed_guest_import(p_org uuid, p_event uuid, p_actor uuid, p_batch uuid, p_rows jsonb, p_reuses jsonb, p_distinct_rows integer[], p_updates jsonb, p_reference_creations jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE snapshot jsonb; state text; item jsonb; current_category eogp.event_guest_categories; participation eogp.event_participations;
 result jsonb; selected_rows integer[]; count_categories integer; sid uuid:=nullif(current_setting('app.category_import_session_id',true),'')::uuid;
BEGIN
 PERFORM eogp.assert_guest_import_batch_permission(p_org,p_event,p_actor,p_batch);
 SELECT mapping_snapshot->'categoryImport' INTO snapshot FROM eogp.guest_import_batches
  WHERE organization_id=p_org AND event_id=p_event AND id=p_batch;
 IF snapshot IS NULL THEN
  RETURN eogp.commit_guest_import_without_categories_v1(p_org,p_event,p_actor,p_batch,p_rows,p_reuses,p_distinct_rows,p_updates,p_reference_creations);
 END IF;
 PERFORM eogp.assert_guest_import_category_session(p_org,p_event,p_actor,p_batch,sid);
 state:=eogp.lock_guest_import_batch(p_org,p_event,p_actor,p_batch);
 SELECT coalesce(array_agg(DISTINCT n),'{}') INTO selected_rows FROM (
  SELECT (value->>'rowNumber')::integer AS n FROM jsonb_array_elements(p_rows)
  UNION SELECT (value->>'rowNumber')::integer FROM jsonb_array_elements(p_reuses)
 ) selected;
 IF cardinality(selected_rows)<>(SELECT count(*) FROM jsonb_array_elements(snapshot->'assignments') a
  WHERE (a.value->>'rowNumber')::integer=ANY(selected_rows))
  OR cardinality(selected_rows)<>(SELECT count(DISTINCT (a.value->>'rowNumber')::integer) FROM jsonb_array_elements(snapshot->'assignments') a
   WHERE (a.value->>'rowNumber')::integer=ANY(selected_rows)) THEN
  RAISE EXCEPTION 'selected category snapshot changed' USING ERRCODE='P2543';END IF;
 IF state<>'committed' THEN
  -- Event is locked before category rows, matching current catalogue commands.
  FOR item IN SELECT a.value FROM jsonb_array_elements(snapshot->'assignments') a
   WHERE (a.value->>'rowNumber')::integer=ANY(selected_rows) AND a.value->'category'<>'null'::jsonb
   ORDER BY a.value->'category'->>'categoryId',(a.value->>'rowNumber')::integer LOOP
   SELECT * INTO current_category FROM eogp.event_guest_categories WHERE organization_id=p_org AND event_id=p_event
    AND id=(item->'category'->>'categoryId')::uuid FOR SHARE;
   IF NOT FOUND OR current_category.retired_at IS NOT NULL
    OR current_category.code IS DISTINCT FROM item->'category'->>'code'
    OR current_category.label IS DISTINCT FROM item->'category'->>'label' THEN
    RAISE EXCEPTION 'reviewed category changed; prepare another preview' USING ERRCODE='P2541';END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_updates) u
    WHERE u.value->'rowNumber'=item->'rowNumber'
     AND eogp.event_guest_participation_for_identity(p_org,p_event,(u.value->>'personId')::uuid) IS NOT NULL) THEN
    RAISE EXCEPTION 'edit an existing roster category separately' USING ERRCODE='P2542';END IF;
  END LOOP;
 END IF;
 result:=eogp.commit_guest_import_without_categories_v1(p_org,p_event,p_actor,p_batch,p_rows,p_reuses,p_distinct_rows,p_updates,p_reference_creations);
 IF state<>'committed' THEN
  FOR item IN SELECT a.value FROM jsonb_array_elements(snapshot->'assignments') a
   WHERE (a.value->>'rowNumber')::integer=ANY(selected_rows) AND a.value->'category'<>'null'::jsonb
   ORDER BY (a.value->>'rowNumber')::integer LOOP
   SELECT p.* INTO participation FROM eogp.guest_import_rows r JOIN eogp.event_participations p
    ON p.organization_id=r.organization_id AND p.event_id=r.event_id AND p.id=r.committed_participation_id
    WHERE r.organization_id=p_org AND r.event_id=p_event AND r.batch_id=p_batch AND r.row_number=(item->>'rowNumber')::integer;
   IF NOT FOUND THEN RAISE EXCEPTION 'committed category row unavailable' USING ERRCODE='P2543';END IF;
   PERFORM eogp.set_event_guest_category(p_org,p_event,p_actor,participation.id,participation.revision,(item->'category'->>'categoryId')::uuid);
  END LOOP;
 END IF;
 SELECT count(*) INTO count_categories FROM jsonb_array_elements(snapshot->'assignments') a JOIN eogp.guest_import_rows r
  ON r.organization_id=p_org AND r.event_id=p_event AND r.batch_id=p_batch AND r.row_number=(a.value->>'rowNumber')::integer
  WHERE r.committed_participation_id IS NOT NULL AND a.value->'category'<>'null'::jsonb;
 IF state<>'committed' THEN
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
   VALUES(p_org,p_org,p_actor,'membership','guest.import.categories_applied','guest_import',p_batch,
    jsonb_build_object('eventId',p_event,'categorizedRows',count_categories));
 END IF;
 PERFORM eogp.assert_guest_import_category_session(p_org,p_event,p_actor,p_batch,sid);
 IF jsonb_array_length(p_reference_creations)>0 THEN PERFORM eogp.assert_guest_reference_permission(p_org,p_actor,true);END IF;
 RETURN result||jsonb_build_object('categorizedRows',count_categories);
END;
$function$
;

-- New plans carry reference/version evidence only. Historical plans stay NULL;
-- never manufacture a historical recipient snapshot or overwrite external evidence.
ALTER TABLE eogp.invitation_revisions ADD COLUMN recipient_identity_context jsonb
 CHECK(recipient_identity_context IS NULL OR(jsonb_typeof(recipient_identity_context)='object'
  AND (recipient_identity_context->'version' IS NOT DISTINCT FROM '1'::jsonb)
  AND recipient_identity_context ?& ARRAY['version','originalPersonId','personId','contactId','contactRevision','sourceMergeId','contactKind']));
ALTER TABLE eogp.event_notification_recipients ADD COLUMN recipient_identity_context jsonb
 CHECK(recipient_identity_context IS NULL OR(jsonb_typeof(recipient_identity_context)='object'
  AND (recipient_identity_context->'version' IS NOT DISTINCT FROM '1'::jsonb)
  AND recipient_identity_context ?& ARRAY['version','originalPersonId','personId','contactId','contactRevision','sourceMergeId','contactKind']));

CREATE FUNCTION eogp.prepare_guest_recipient_identity_context(p_org uuid,p_original uuid,p_root uuid,
 p_contact uuid,p_contact_revision integer,p_invitation boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE contact eogp.person_contact_points;source_merge uuid;original_status text;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN
  RAISE EXCEPTION 'matching recipient tenant required' USING ERRCODE='42501';END IF;
 IF p_invitation IS NULL THEN RAISE EXCEPTION 'recipient purpose required' USING ERRCODE='22023';END IF;
 -- Audience construction may span many profiles: do not acquire parent locks in
 -- row-result order. Pin the exact selected contact; changed selection is stale.
 SELECT * INTO contact FROM eogp.person_contact_points WHERE organization_id=p_org AND id=p_contact FOR SHARE;
 IF NOT FOUND OR contact.person_id IS DISTINCT FROM p_root OR contact.revision IS DISTINCT FROM p_contact_revision
  OR NOT contact.is_verified OR contact.contact_consent<>'permitted' OR(p_invitation AND NOT contact.is_primary)
  OR eogp.guest_registry_current_identity_id(p_org,p_original) IS DISTINCT FROM p_root
  OR NOT EXISTS(SELECT 1 FROM eogp.persons WHERE organization_id=p_org AND id=p_root AND (status='active' OR(NOT p_invitation AND status='archived'))) THEN
  RAISE EXCEPTION 'selected recipient changed; prepare a fresh plan' USING ERRCODE='40001';END IF;
 SELECT status INTO original_status FROM eogp.persons WHERE organization_id=p_org AND id=p_original;
 IF original_status IS NULL OR (original_status NOT IN('active','merged') AND (p_invitation OR original_status<>'archived')) THEN
  RAISE EXCEPTION 'recipient identity is unavailable' USING ERRCODE='55000';END IF;
 IF original_status='merged' THEN
  SELECT id INTO source_merge FROM eogp.person_merge_records WHERE organization_id=p_org
   AND source_person_id=p_original AND destination_person_id=p_root AND restored_at IS NULL;
  IF source_merge IS NULL THEN RAISE EXCEPTION 'recipient identity requires correction' USING ERRCODE='55000';END IF;
 END IF;
 RETURN jsonb_build_object('version',1,'originalPersonId',p_original,'personId',p_root,'contactId',p_contact,
  'contactRevision',p_contact_revision,'sourceMergeId',source_merge,'contactKind',contact.contact_kind);
END;
$$;
REVOKE ALL ON FUNCTION eogp.prepare_guest_recipient_identity_context(uuid,uuid,uuid,uuid,integer,boolean)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.guest_recipient_identity_context_valid(p_org uuid,p_original uuid,p_context jsonb,
 p_destination_hash text,p_planned_at timestamptz,p_invitation boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE root uuid;source_merge uuid;original_status text;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RETURN false;END IF;
 IF p_context IS NULL THEN
  -- Preserve the existing non-merge compatibility path. An identity merge after
  -- a historical plan invalidates it permanently, including after restoration.
  RETURN p_planned_at IS NOT NULL AND EXISTS(SELECT 1 FROM eogp.persons WHERE organization_id=p_org AND id=p_original AND (status='active' OR(NOT p_invitation AND status='archived')))
   AND NOT EXISTS(SELECT 1 FROM eogp.person_merge_records
   WHERE organization_id=p_org AND (source_person_id=p_original OR destination_person_id=p_original)
    AND merged_at>=p_planned_at);
 END IF;
 IF jsonb_typeof(p_context)<>'object' OR p_context->'version' IS DISTINCT FROM '1'::jsonb
  OR (p_context->>'originalPersonId')::uuid IS DISTINCT FROM p_original THEN RETURN false;END IF;
 root:=eogp.guest_registry_current_identity_id(p_org,p_original);
 IF root IS NULL OR root IS DISTINCT FROM (p_context->>'personId')::uuid
  OR NOT EXISTS(SELECT 1 FROM eogp.persons WHERE organization_id=p_org AND id=root AND (status='active' OR(NOT p_invitation AND status='archived'))) THEN RETURN false;END IF;
 SELECT status INTO original_status FROM eogp.persons WHERE organization_id=p_org AND id=p_original;
 IF original_status IS NULL OR (original_status NOT IN('active','merged') AND (p_invitation OR original_status<>'archived')) THEN RETURN false;END IF;
 IF original_status='merged' THEN
  SELECT id INTO source_merge FROM eogp.person_merge_records WHERE organization_id=p_org
   AND source_person_id=p_original AND destination_person_id=root AND restored_at IS NULL;
  IF source_merge IS NULL THEN RETURN false;END IF;
 END IF;
 IF source_merge IS DISTINCT FROM (p_context->>'sourceMergeId')::uuid THEN RETURN false;END IF;
 RETURN EXISTS(SELECT 1 FROM eogp.person_contact_points contact WHERE contact.organization_id=p_org
  AND contact.id=(p_context->>'contactId')::uuid AND contact.person_id=root
  AND contact.revision=(p_context->>'contactRevision')::integer AND contact.contact_kind=p_context->>'contactKind'
  AND contact.normalized_value_hash=p_destination_hash AND contact.is_verified AND contact.contact_consent='permitted'
  AND (NOT p_invitation OR contact.is_primary));
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION eogp.guest_recipient_identity_context_valid(uuid,uuid,jsonb,text,timestamptz,boolean)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Legacy13 issuance remains unchanged; the actual-session overload owns fresh canonical plans.
CREATE FUNCTION eogp.issue_guest_invitation_with_registry_identity(p_organization_id uuid, p_event_id uuid, p_participation_id uuid, p_invitation_id uuid, p_actor_membership_id uuid, p_schedule_revision_id uuid, p_rsvp_policy_revision_id uuid, p_locale text, p_presentation_snapshot_ciphertext bytea, p_token_sha256 text, p_capability_ciphertext bytea, p_expires_at timestamp with time zone, p_idempotency_key_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_invitation eogp.invitations%ROWTYPE;
  v_revision_id uuid;
  v_link_id uuid;
  v_delivery_id uuid;
  v_revision_number integer;
  v_person_id uuid;
  v_destination bytea;
  v_destination_hash text;
  v_config_id uuid;
  v_recipient_context jsonb;v_contact_id uuid;v_contact_revision integer;v_recipient_root uuid;
  v_member_status text;
  v_existing eogp.invitation_deliveries%ROWTYPE;
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id
     OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor_membership_id THEN
    RAISE EXCEPTION 'organization or staff actor context mismatch' USING ERRCODE='42501';
  END IF;
  IF p_token_sha256 IS NULL OR p_token_sha256 !~ '^[0-9a-f]{64}$'
     OR p_idempotency_key_sha256 IS NULL OR p_idempotency_key_sha256 !~ '^[0-9a-f]{64}$'
     OR p_capability_ciphertext IS NULL OR octet_length(p_capability_ciphertext)<=32
     OR substring(p_capability_ciphertext FROM 1 FOR 4)<>convert_to('ECP1','UTF8')
     OR p_presentation_snapshot_ciphertext IS NULL OR octet_length(p_presentation_snapshot_ciphertext)<=31
     OR substring(p_presentation_snapshot_ciphertext FROM 1 FOR 3)<>convert_to('EV1','UTF8')
     OR p_locale IS NULL OR p_locale NOT IN ('bs-BA','en')
     OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp()
     OR p_expires_at>clock_timestamp()+interval '180 days' THEN
    RAISE EXCEPTION 'invalid guest invitation issuance request' USING ERRCODE='22023';
  END IF;

  SELECT status INTO v_member_status
    FROM eogp.organization_memberships
   WHERE organization_id=p_organization_id AND id=p_actor_membership_id
   FOR SHARE;
  IF NOT FOUND OR v_member_status<>'active' THEN
    RAISE EXCEPTION 'active staff membership is required' USING ERRCODE='42501';
  END IF;

  PERFORM 1
    FROM eogp.user_role_grants user_grant
    JOIN eogp.role_permissions role_permission
      ON role_permission.organization_id=user_grant.organization_id
     AND role_permission.role_id=user_grant.role_id
   WHERE user_grant.organization_id=p_organization_id
     AND user_grant.membership_id=p_actor_membership_id
     AND user_grant.revoked_at IS NULL
     AND (user_grant.expires_at IS NULL OR user_grant.expires_at>clock_timestamp())
     AND role_permission.permission_code='invitation.manage'
     AND (
       user_grant.scope_kind='organization'
       OR (user_grant.scope_kind='event' AND user_grant.scope_event_id=p_event_id)
     )
   FOR SHARE OF user_grant,role_permission;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation.manage permission is required for this event' USING ERRCODE='42501';
  END IF;

  -- Serialize retries of the same idempotency key without taking a delivery
  -- row lock before the participation -> invitation -> link lock order. A
  -- worker authorizing SMTP takes invitation -> link -> delivery; locking
  -- the delivery here first would create a reissue/authorization deadlock.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_organization_id::text || ':' || p_idempotency_key_sha256,0
  ));

  SELECT * INTO v_existing
    FROM eogp.invitation_deliveries
   WHERE organization_id=p_organization_id
     AND idempotency_key_sha256=p_idempotency_key_sha256;
  IF FOUND THEN
    -- Idempotency keys are unique per tenant, not per event. The API digest
    -- binds the key to membership, event and participation; this database
    -- guard independently prevents cross-event replay and explicit reissue
    -- requests for a different invitation.
    IF v_existing.event_id IS DISTINCT FROM p_event_id
       OR (p_invitation_id IS NOT NULL AND v_existing.invitation_id IS DISTINCT FROM p_invitation_id) THEN
      RAISE EXCEPTION 'guest invitation idempotency key was reused for a different request'
        USING ERRCODE='22023';
    END IF;
    RETURN jsonb_build_object(
      'invitationId',v_existing.invitation_id,
      'deliveryId',v_existing.id,
      'status',v_existing.status,
      'created',false
    );
  END IF;

  SELECT participation.person_id INTO v_person_id
    FROM eogp.event_participations participation
    JOIN eogp.events event
      ON event.organization_id=participation.organization_id
     AND event.id=participation.event_id
   WHERE participation.organization_id=p_organization_id
     AND participation.event_id=p_event_id
     AND participation.id=p_participation_id
     AND participation.status='eligible'
     AND event.status IN ('planned','scheduled','active')
   FOR UPDATE OF participation;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'eligible event participation not found' USING ERRCODE='P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM eogp.event_schedule_revisions schedule
     WHERE schedule.organization_id=p_organization_id
       AND schedule.event_id=p_event_id
       AND schedule.id=p_schedule_revision_id
       AND schedule.id=eogp.current_event_schedule_revision_id(p_organization_id,p_event_id)
  ) THEN
    RAISE EXCEPTION 'the current event schedule revision is required' USING ERRCODE='55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM eogp.rsvp_policy_revisions policy
     WHERE policy.organization_id=p_organization_id
       AND policy.event_id=p_event_id
       AND policy.id=p_rsvp_policy_revision_id
       AND policy.state='published'
  ) THEN
    RAISE EXCEPTION 'a published RSVP policy revision is required' USING ERRCODE='55000';
  END IF;

  SELECT contact.encrypted_value,contact.normalized_value_hash,contact.id,contact.revision,contact.person_id
    INTO v_destination,v_destination_hash,v_contact_id,v_contact_revision,v_recipient_root
    FROM eogp.person_contact_points contact
   WHERE contact.organization_id=p_organization_id
     AND contact.person_id=eogp.guest_registry_current_identity_id(p_organization_id,v_person_id)
     AND contact.contact_kind='email'
     AND contact.is_primary=true
     AND contact.is_verified=true
     AND contact.contact_consent='permitted'
   ORDER BY contact.updated_at DESC,contact.id
   LIMIT 1;
  IF v_destination IS NULL THEN
    RAISE EXCEPTION 'guest has no verified primary email with permitted contact consent'
      USING ERRCODE='55000';
  END IF;

  v_recipient_context:=eogp.prepare_guest_recipient_identity_context(p_organization_id,v_person_id,v_recipient_root,v_contact_id,v_contact_revision,true);

  SELECT head.revision_id INTO v_config_id
    FROM eogp.organization_delivery_config_heads head
    JOIN eogp.organization_delivery_config_revisions config
      ON config.organization_id=head.organization_id AND config.id=head.revision_id
   WHERE head.organization_id=p_organization_id
     AND head.channel='email' AND head.delivery_enabled=true
     AND config.provider='smtp'
     AND (config.settings->>'authMode'<>'password' OR config.credentials_ciphertext IS NOT NULL);
  IF v_config_id IS NULL THEN
    RAISE EXCEPTION 'email delivery is not enabled or configured' USING ERRCODE='55000';
  END IF;

  IF p_invitation_id IS NULL AND EXISTS (
    SELECT 1 FROM eogp.invitations existing
     WHERE existing.organization_id=p_organization_id
       AND existing.event_id=p_event_id
       AND existing.participation_id=p_participation_id
       AND existing.status='active'
  ) THEN
    RAISE EXCEPTION 'an active invitation already exists; reissue that invitation instead'
      USING ERRCODE='23505';
  END IF;

  IF p_invitation_id IS NULL THEN
    INSERT INTO eogp.invitations(
      organization_id,event_id,participation_id,status,current_revision_number,
      issued_at,created_by_membership_id
    ) VALUES (
      p_organization_id,p_event_id,p_participation_id,'draft',0,
      NULL,p_actor_membership_id
    ) RETURNING * INTO v_invitation;
  ELSE
    SELECT * INTO v_invitation
      FROM eogp.invitations invitation
     WHERE invitation.organization_id=p_organization_id
       AND invitation.event_id=p_event_id
       AND invitation.id=p_invitation_id
       AND invitation.participation_id=p_participation_id
       AND invitation.status IN ('active','draft')
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'active invitation to reissue was not found' USING ERRCODE='P0002';
    END IF;
  END IF;

  SELECT COALESCE(max(revision_number),0)+1 INTO v_revision_number
    FROM eogp.invitation_revisions
   WHERE organization_id=p_organization_id AND invitation_id=v_invitation.id;

  INSERT INTO eogp.invitation_revisions(
    organization_id,event_id,invitation_id,revision_number,schedule_revision_id,
    rsvp_policy_revision_id,locale,presentation_snapshot_ciphertext,
    issued_at,created_by_membership_id,recipient_identity_context
  ) VALUES (
    p_organization_id,p_event_id,v_invitation.id,v_revision_number,p_schedule_revision_id,
    p_rsvp_policy_revision_id,p_locale,p_presentation_snapshot_ciphertext,
    clock_timestamp(),p_actor_membership_id,v_recipient_context
  ) RETURNING id INTO v_revision_id;

  INSERT INTO eogp.invitation_links(
    organization_id,event_id,invitation_id,invitation_revision_id,
    token_sha256,expires_at
  ) VALUES (
    p_organization_id,p_event_id,v_invitation.id,v_revision_id,
    p_token_sha256,p_expires_at
  ) RETURNING id INTO v_link_id;

  IF p_invitation_id IS NOT NULL THEN
    UPDATE eogp.invitation_links
       SET revoked_at=clock_timestamp(),replaced_by_link_id=v_link_id
     WHERE organization_id=p_organization_id
       AND event_id=p_event_id AND invitation_id=v_invitation.id
       AND id<>v_link_id AND revoked_at IS NULL;
  END IF;

  UPDATE eogp.invitations
     SET status='active',current_revision_number=v_revision_number,
         issued_at=COALESCE(issued_at,clock_timestamp()),revoked_at=NULL
   WHERE organization_id=p_organization_id AND id=v_invitation.id;

  INSERT INTO eogp.invitation_deliveries(
    organization_id,event_id,invitation_id,invitation_revision_id,
    channel,destination_ciphertext,destination_hash,status,
    idempotency_key_sha256,capability_ciphertext,delivery_config_revision_id
  ) VALUES (
    p_organization_id,p_event_id,v_invitation.id,v_revision_id,
    'email',v_destination,v_destination_hash,'queued',
    p_idempotency_key_sha256,p_capability_ciphertext,v_config_id
  ) RETURNING id INTO v_delivery_id;

  INSERT INTO eogp.invitation_delivery_tenant_queue(organization_id,available_at)
  VALUES (p_organization_id,clock_timestamp())
  ON CONFLICT (organization_id) DO UPDATE
    SET available_at=least(eogp.invitation_delivery_tenant_queue.available_at,EXCLUDED.available_at),
        updated_at=clock_timestamp();

  INSERT INTO eogp.audit_events(
    organization_id,actor_organization_id,actor_membership_id,actor_kind,
    action,aggregate_type,aggregate_id,safe_metadata
  ) VALUES (
    p_organization_id,p_organization_id,p_actor_membership_id,'membership',
    CASE WHEN p_invitation_id IS NULL THEN 'guest.invitation.issued' ELSE 'guest.invitation.reissued' END,
    'invitation',v_invitation.id,
    jsonb_build_object('eventId',p_event_id,'participationId',p_participation_id,
      'revisionId',v_revision_id,'linkId',v_link_id,'deliveryId',v_delivery_id)
  );

  RETURN jsonb_build_object(
    'invitationId',v_invitation.id,'invitationRevisionId',v_revision_id,
    'linkId',v_link_id,'deliveryId',v_delivery_id,'status','queued','created',true
  );
END;
$function$
;
REVOKE ALL ON FUNCTION eogp.issue_guest_invitation_with_registry_identity(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,bytea,text,bytea,timestamptz,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.assert_guest_invitation_issue_authority(p_org uuid,p_actor uuid,p_session uuid,p_event uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current access guest invitation issue actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u,o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active guest invitation issue session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active guest invitation issue session required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'invitation.manage');
 -- Re-evaluate time after the permission helper's owning row waits.
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
   AND revoked_at IS NULL AND expires_at>clock_timestamp())
  OR NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
   ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=p_org AND g.membership_id=p_actor
    AND (g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event)) AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
    AND rp.permission_code='invitation.manage') THEN
  RAISE EXCEPTION 'guest invitation issue authority expired while waiting' USING ERRCODE='42501';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_guest_invitation_issue_authority(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.issue_guest_invitation(p_organization_id uuid,p_event_id uuid,p_participation_id uuid,p_invitation_id uuid,
 p_actor_membership_id uuid,p_schedule_revision_id uuid,p_rsvp_policy_revision_id uuid,p_locale text,p_presentation_snapshot_ciphertext bytea,
 p_token_sha256 text,p_capability_ciphertext bytea,p_expires_at timestamptz,p_idempotency_key_sha256 text,p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE result jsonb;
BEGIN
 PERFORM eogp.assert_guest_invitation_issue_authority(p_organization_id,p_actor_membership_id,p_session,p_event_id);
 result:=eogp.issue_guest_invitation_with_registry_identity(p_organization_id,p_event_id,p_participation_id,p_invitation_id,
  p_actor_membership_id,p_schedule_revision_id,p_rsvp_policy_revision_id,p_locale,p_presentation_snapshot_ciphertext,
  p_token_sha256,p_capability_ciphertext,p_expires_at,p_idempotency_key_sha256);
 PERFORM eogp.assert_guest_invitation_issue_authority(p_organization_id,p_actor_membership_id,p_session,p_event_id);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.issue_guest_invitation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,bytea,text,bytea,timestamptz,text,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Claim and final submission both retain exact recipient context; no silent retarget.
CREATE OR REPLACE FUNCTION eogp.claim_invitation_email_delivery(p_organization_id uuid)
 RETURNS TABLE(delivery_id uuid, invitation_id uuid, invitation_revision_id uuid, capability_ciphertext bytea, recipient_ciphertext bytea, credentials_ciphertext bytea, smtp_settings jsonb, sender_email text, sender_name text, reply_to text, event_title text, starts_at timestamp with time zone, timezone_name text, locale text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_delivery eogp.invitation_deliveries%ROWTYPE;
  v_next timestamptz;
BEGIN
  IF session_user<>'eventor_worker'
     OR eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'invitation email claim requires worker role and matching tenant context'
      USING ERRCODE='42501';
  END IF;
  UPDATE eogp.invitation_deliveries
     SET status='uncertain',lease_expires_at=NULL,failure_code='SMTP_UNKNOWN'
   WHERE organization_id=p_organization_id AND status='sending'
     AND lease_expires_at<=clock_timestamp();

  -- A reissue revokes the previous link and advances the invitation revision.
  -- Never send a queued message for an obsolete or revoked capability.
  UPDATE eogp.invitation_deliveries delivery
     SET status='suppressed',failure_code='INVITATION_OR_RECIPIENT_NO_LONGER_ELIGIBLE'
   WHERE delivery.organization_id=p_organization_id
     AND delivery.status='queued'
     AND NOT EXISTS (
       SELECT 1
         FROM eogp.invitations invitation
         JOIN eogp.invitation_revisions revision
           ON revision.organization_id=invitation.organization_id
          AND revision.event_id=invitation.event_id
          AND revision.invitation_id=invitation.id
         JOIN eogp.invitation_links link
           ON link.organization_id=revision.organization_id
          AND link.event_id=revision.event_id
          AND link.invitation_id=revision.invitation_id
          AND link.invitation_revision_id=revision.id
         JOIN eogp.events event
           ON event.organization_id=invitation.organization_id
          AND event.id=invitation.event_id
        WHERE invitation.organization_id=delivery.organization_id
          AND invitation.id=delivery.invitation_id
          AND invitation.status='active'
          AND invitation.current_revision_number=revision.revision_number
          AND revision.id=delivery.invitation_revision_id
          AND event.status NOT IN ('completed','cancelled','archived')
          AND revision.schedule_revision_id=eogp.current_event_schedule_revision_id(event.organization_id,event.id)
          AND link.revoked_at IS NULL
          AND link.expires_at>clock_timestamp()
          AND EXISTS (
            SELECT 1
              FROM eogp.event_participations participation
              JOIN eogp.person_contact_points contact
                ON contact.organization_id=participation.organization_id
               AND contact.person_id=eogp.guest_registry_current_identity_id(delivery.organization_id,participation.person_id)
             WHERE participation.organization_id=delivery.organization_id
               AND participation.event_id=delivery.event_id
               AND participation.id=invitation.participation_id
               AND contact.contact_kind='email'
               AND contact.normalized_value_hash=delivery.destination_hash
               AND contact.is_primary=true AND contact.is_verified=true
               AND contact.contact_consent='permitted' AND eogp.guest_recipient_identity_context_valid(delivery.organization_id,participation.person_id,
                revision.recipient_identity_context,delivery.destination_hash,coalesce(revision.issued_at,revision.created_at),true)
          )
     );

  SELECT delivery.* INTO v_delivery
    FROM eogp.invitation_deliveries delivery
    JOIN eogp.invitations invitation
      ON invitation.organization_id=delivery.organization_id
     AND invitation.id=delivery.invitation_id
    JOIN eogp.invitation_revisions revision
      ON revision.organization_id=delivery.organization_id
     AND revision.id=delivery.invitation_revision_id
     AND revision.invitation_id=invitation.id
    JOIN eogp.invitation_links link
      ON link.organization_id=delivery.organization_id
     AND link.invitation_id=invitation.id
     AND link.invitation_revision_id=revision.id
    JOIN eogp.events event
      ON event.organization_id=invitation.organization_id
     AND event.id=invitation.event_id
    JOIN eogp.event_participations participation
      ON participation.organization_id=delivery.organization_id
     AND participation.event_id=delivery.event_id
     AND participation.id=invitation.participation_id
    JOIN eogp.person_contact_points contact
      ON contact.organization_id=participation.organization_id
     AND contact.person_id=eogp.guest_registry_current_identity_id(delivery.organization_id,participation.person_id)
     AND contact.contact_kind='email'
     AND contact.normalized_value_hash=delivery.destination_hash
     AND contact.is_primary=true AND contact.is_verified=true
     AND contact.contact_consent='permitted' AND eogp.guest_recipient_identity_context_valid(delivery.organization_id,participation.person_id,
                revision.recipient_identity_context,delivery.destination_hash,coalesce(revision.issued_at,revision.created_at),true)
   WHERE delivery.organization_id=p_organization_id
     AND delivery.status='queued' AND delivery.next_attempt_at<=clock_timestamp()
     AND invitation.status='active'
     AND invitation.current_revision_number=revision.revision_number
     AND event.status NOT IN ('completed','cancelled','archived')
     AND revision.schedule_revision_id=eogp.current_event_schedule_revision_id(event.organization_id,event.id)
     AND link.revoked_at IS NULL AND link.expires_at>clock_timestamp()
   ORDER BY delivery.next_attempt_at,delivery.queued_at,delivery.id
   FOR UPDATE OF delivery SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN
    SELECT min(CASE WHEN status='queued' THEN next_attempt_at ELSE lease_expires_at END)
      INTO v_next FROM eogp.invitation_deliveries
     WHERE organization_id=p_organization_id AND status IN ('queued','sending');
    IF v_next IS NULL THEN
      DELETE FROM eogp.invitation_delivery_tenant_queue WHERE organization_id=p_organization_id;
    ELSE
      UPDATE eogp.invitation_delivery_tenant_queue SET available_at=v_next,updated_at=clock_timestamp()
       WHERE organization_id=p_organization_id;
    END IF;
    RETURN;
  END IF;
  UPDATE eogp.invitation_deliveries
     SET status='sending',attempt_count=attempt_count+1,
         lease_expires_at=clock_timestamp()+interval '5 minutes'
   WHERE organization_id=p_organization_id AND id=v_delivery.id;

  RETURN QUERY
  SELECT v_delivery.id,v_delivery.invitation_id,v_delivery.invitation_revision_id,
         v_delivery.capability_ciphertext,v_delivery.destination_ciphertext,
         config.credentials_ciphertext,config.settings,
         config.settings->>'senderEmail',config.settings->>'senderName',
         config.settings->>'replyTo',event.title,schedule.starts_at,schedule.timezone_name,
         revision.locale
    FROM eogp.organization_delivery_config_revisions config
    JOIN eogp.invitation_revisions revision
      ON revision.organization_id=v_delivery.organization_id AND revision.id=v_delivery.invitation_revision_id
    JOIN eogp.events event
      ON event.organization_id=v_delivery.organization_id AND event.id=v_delivery.event_id
    JOIN eogp.event_schedule_revisions schedule
      ON schedule.organization_id=revision.organization_id AND schedule.id=revision.schedule_revision_id
   WHERE config.organization_id=p_organization_id
     AND config.id=v_delivery.delivery_config_revision_id;
END;
$function$
;
CREATE OR REPLACE FUNCTION eogp.authorize_invitation_email_submission(p_organization_id uuid, p_delivery_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_delivery eogp.invitation_deliveries%ROWTYPE;
  v_invitation eogp.invitations%ROWTYPE;
  v_link eogp.invitation_links%ROWTYPE;
  original_person uuid;bound_person uuid;context jsonb;
BEGIN
  IF session_user<>'eventor_worker'
     OR eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'invitation email authorization requires worker role and matching tenant context'
      USING ERRCODE='42501';
  END IF;

  SELECT * INTO v_delivery FROM eogp.invitation_deliveries
   WHERE organization_id=p_organization_id AND id=p_delivery_id;
  IF NOT FOUND OR v_delivery.status<>'sending'
     OR v_delivery.lease_expires_at<=clock_timestamp() THEN
    RETURN false;
  END IF;

  SELECT participation.person_id,revision.recipient_identity_context INTO original_person,context
   FROM eogp.invitations invitation JOIN eogp.event_participations participation
    ON participation.organization_id=invitation.organization_id AND participation.event_id=invitation.event_id
     AND participation.id=invitation.participation_id
   JOIN eogp.invitation_revisions revision ON revision.organization_id=invitation.organization_id
    AND revision.invitation_id=invitation.id AND revision.id=v_delivery.invitation_revision_id
   WHERE invitation.organization_id=p_organization_id AND invitation.id=v_delivery.invitation_id;
  IF NOT FOUND THEN RETURN false;END IF;
  BEGIN bound_person:=coalesce((context->>'personId')::uuid,original_person);
  EXCEPTION WHEN invalid_text_representation THEN RETURN false;END;
  -- Acquire identity before capability locks: an issuer already holding a
  -- contact/invitation must not form a parent/contact/capability lock cycle.
  PERFORM 1 FROM eogp.persons WHERE organization_id=p_organization_id AND id IN(original_person,bound_person) ORDER BY id FOR SHARE;
  PERFORM 1 FROM eogp.person_contact_points WHERE organization_id=p_organization_id AND person_id=bound_person
   AND normalized_value_hash=v_delivery.destination_hash ORDER BY id FOR SHARE;

  SELECT * INTO v_invitation FROM eogp.invitations
   WHERE organization_id=p_organization_id AND id=v_delivery.invitation_id
   FOR SHARE;
  IF NOT FOUND OR v_invitation.status<>'active'
     OR v_invitation.current_revision_number<>(
       SELECT revision.revision_number FROM eogp.invitation_revisions revision
        WHERE revision.organization_id=p_organization_id
          AND revision.id=v_delivery.invitation_revision_id
          AND revision.invitation_id=v_invitation.id
     ) THEN
    RETURN false;
  END IF;

  SELECT * INTO v_link FROM eogp.invitation_links
   WHERE organization_id=p_organization_id
     AND invitation_id=v_delivery.invitation_id
     AND invitation_revision_id=v_delivery.invitation_revision_id
   FOR SHARE;
  IF NOT FOUND OR v_link.revoked_at IS NOT NULL
     OR v_link.expires_at<=clock_timestamp() THEN
    RETURN false;
  END IF;

  -- Recheck the delivery after obtaining the capability locks. A revocation
  -- that committed first is visible here; otherwise this authorization wins.
  PERFORM 1 FROM eogp.invitation_deliveries
   WHERE organization_id=p_organization_id AND id=p_delivery_id
     AND status='sending' AND lease_expires_at>clock_timestamp()
   FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  RETURN EXISTS (
    SELECT 1
      FROM eogp.events event
      JOIN eogp.event_schedule_revisions schedule
        ON schedule.organization_id=event.organization_id
       AND schedule.event_id=event.id
      JOIN eogp.invitation_revisions revision
        ON revision.organization_id=event.organization_id
       AND revision.event_id=event.id
       AND revision.id=v_delivery.invitation_revision_id
       AND revision.invitation_id=v_invitation.id
      JOIN eogp.rsvp_policy_revisions policy
        ON policy.organization_id=revision.organization_id
       AND policy.event_id=revision.event_id
       AND policy.id=revision.rsvp_policy_revision_id
      JOIN eogp.event_participations participation
        ON participation.organization_id=event.organization_id
       AND participation.event_id=event.id
      JOIN eogp.person_contact_points contact
        ON contact.organization_id=participation.organization_id
       AND contact.person_id=eogp.guest_registry_current_identity_id(p_organization_id,participation.person_id)
     WHERE event.organization_id=p_organization_id
       AND event.id=v_delivery.event_id
       AND event.status NOT IN ('completed','cancelled','archived')
       AND schedule.id=revision.schedule_revision_id
       AND schedule.id=eogp.current_event_schedule_revision_id(p_organization_id,event.id)
       AND policy.state='published'
       AND participation.id=v_invitation.participation_id
       AND participation.status='eligible'
       AND contact.contact_kind='email'
       AND contact.normalized_value_hash=v_delivery.destination_hash
       AND contact.is_primary AND contact.is_verified
       AND contact.contact_consent='permitted' AND eogp.guest_recipient_identity_context_valid(p_organization_id,participation.person_id,
        revision.recipient_identity_context,v_delivery.destination_hash,coalesce(revision.issued_at,revision.created_at),true)
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION eogp.list_guest_invitation_participations(p_organization_id uuid, p_event_id uuid, p_actor_membership_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id
     OR nullif(current_setting('app.actor_membership_id', true), '')::uuid
          IS DISTINCT FROM p_actor_membership_id THEN
    RAISE EXCEPTION 'organization or staff actor context mismatch' USING ERRCODE='42501';
  END IF;
  -- Hold the membership and grant/permission rows until this read transaction
  -- completes so a concurrent deactivation or permission revocation cannot
  -- commit while participant and RSVP data are being projected.
  PERFORM 1
    FROM eogp.organization_memberships membership
   WHERE membership.organization_id=p_organization_id
     AND membership.id=p_actor_membership_id
     AND membership.status='active'
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'active organization membership is required' USING ERRCODE='42501';
  END IF;

  PERFORM 1
    FROM eogp.user_role_grants user_grant
    JOIN eogp.role_permissions role_permission
      ON role_permission.organization_id=user_grant.organization_id
     AND role_permission.role_id=user_grant.role_id
   WHERE user_grant.organization_id=p_organization_id
     AND user_grant.membership_id=p_actor_membership_id
     AND user_grant.revoked_at IS NULL
     AND (user_grant.expires_at IS NULL OR user_grant.expires_at>clock_timestamp())
     AND role_permission.permission_code='invitation.manage'
     AND (user_grant.scope_kind='organization'
       OR (user_grant.scope_kind='event' AND user_grant.scope_event_id=p_event_id))
   FOR SHARE OF user_grant,role_permission;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation.manage permission is required for this event' USING ERRCODE='42501';
  END IF;

  SELECT COALESCE(jsonb_agg(participation_row ORDER BY participation_row->>'displayName'), '[]'::jsonb)
    INTO v_result
    FROM (
      SELECT jsonb_build_object(
        'participationId', participation.id,
        'displayName', COALESCE(participation.person_identity_snapshot->>'displayName',
          NULLIF(person.display_name,''), NULLIF(person.preferred_name,''), concat_ws(' ',person.first_name,person.last_name)),
        'participationCode', participation.participation_code,
        'categoryCode', participation.category_code,
        'status', participation.status,
        'emailReady', EXISTS (
          SELECT 1 FROM eogp.person_contact_points contact
           WHERE contact.organization_id=participation.organization_id
             AND contact.person_id=eogp.guest_registry_current_identity_id(p_organization_id,participation.person_id)
             AND contact.contact_kind='email'
             AND contact.is_primary=true
             AND contact.is_verified=true
             AND contact.contact_consent='permitted'
        ),
        'invitationId', invitation.id,
        'invitationStatus', invitation.status,
        'invitationRevisionNumber', invitation.current_revision_number,
        'deliveryStatus', delivery.status,
        'currentResponseId', response.id,
        'currentResponse', response.response,
        'responseReceivedAt', response.received_at
      ) AS participation_row
      FROM eogp.event_participations participation
      JOIN eogp.persons person
        ON person.organization_id=participation.organization_id
       AND person.id=participation.person_id
      LEFT JOIN LATERAL (
        SELECT candidate.id, candidate.status, candidate.current_revision_number
          FROM eogp.invitations candidate
         WHERE candidate.organization_id=participation.organization_id
           AND candidate.event_id=participation.event_id
           AND candidate.participation_id=participation.id
         ORDER BY candidate.created_at DESC
         LIMIT 1
      ) invitation ON true
      LEFT JOIN LATERAL (
        SELECT candidate.status
          FROM eogp.invitation_deliveries candidate
         WHERE candidate.organization_id=participation.organization_id
           AND candidate.event_id=participation.event_id
           AND candidate.invitation_id=invitation.id
         ORDER BY candidate.queued_at DESC
         LIMIT 1
      ) delivery ON true
      LEFT JOIN LATERAL (
        SELECT candidate.id, candidate.response, candidate.received_at
          FROM eogp.rsvp_responses candidate
         WHERE candidate.organization_id=participation.organization_id
           AND candidate.event_id=participation.event_id
           AND candidate.participation_id=participation.id
         ORDER BY candidate.sequence_number DESC
         LIMIT 1
      ) response ON true
      WHERE participation.organization_id=p_organization_id
        AND participation.event_id=p_event_id
        AND EXISTS(SELECT 1 FROM eogp.persons current_identity WHERE current_identity.organization_id=p_organization_id
          AND current_identity.id=eogp.guest_registry_current_identity_id(p_organization_id,person.id) AND current_identity.status='active')
    ) participations;
  RETURN v_result;
END;
$function$
;

-- Fresh future notification audiences bind exact current contact evidence.
CREATE OR REPLACE FUNCTION eogp.process_event_notification_outbox(p_batch_size integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_item record;
  v_decision record;
  v_template_revision_id uuid;
  v_campaign_id uuid;
  v_custom_ids uuid[];
  v_audience text;
  v_purpose text;
  v_attempt integer;
  v_sqlstate text;
  v_prepared integer := 0;
  v_deferred integer := 0;
  v_dead_lettered integer := 0;
  v_processed integer := 0;
  v_inserted_count integer;
BEGIN
  IF session_user <> 'eventor_worker' THEN
    RAISE EXCEPTION 'notification outbox processing requires eventor_worker'
      USING ERRCODE = '42501';
  END IF;
  IF eogp.current_organization_id() IS NULL THEN
    RAISE EXCEPTION 'tenant context is required for notification outbox processing'
      USING ERRCODE = '42501';
  END IF;
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 100 THEN
    RAISE EXCEPTION 'notification outbox batch size must be between 1 and 100'
      USING ERRCODE = '22023';
  END IF;

  FOR v_item IN
    SELECT outbox.*
      FROM eogp.outbox_events AS outbox
     WHERE outbox.organization_id = eogp.current_organization_id()
       AND outbox.topic = 'event.change.notification_requested'
       AND outbox.published_at IS NULL
       AND outbox.dead_lettered_at IS NULL
       AND outbox.available_at <= clock_timestamp()
     ORDER BY outbox.available_at, outbox.occurred_at, outbox.id
     FOR UPDATE SKIP LOCKED
     LIMIT p_batch_size
  LOOP
    v_processed := v_processed + 1;
    v_attempt := v_item.attempt_count + 1;
    v_campaign_id := NULL;
    v_inserted_count := 0;

    BEGIN
      IF jsonb_typeof(v_item.payload) IS DISTINCT FROM 'object'
         OR nullif(v_item.payload ->> 'eventDecisionId','') IS NULL
         OR nullif(v_item.payload ->> 'decisionKind','') IS NULL
         OR nullif(v_item.payload ->> 'audienceKind','') IS NULL THEN
        RAISE EXCEPTION 'invalid event notification outbox payload'
          USING ERRCODE = '22023';
      END IF;

      BEGIN
        v_custom_ids := ARRAY(
          SELECT value::uuid
            FROM jsonb_array_elements_text(
              coalesce(v_item.payload -> 'customParticipationIds','[]'::jsonb)
            ) AS item(value)
        );
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'invalid custom audience identifier payload'
          USING ERRCODE = '22023';
      END;

      v_audience := v_item.payload ->> 'audienceKind';
      IF v_audience NOT IN (
        'accepted_tentative','all_active_invitees','all_previously_invited','custom'
      ) THEN
        RAISE EXCEPTION 'unsupported event notification audience'
          USING ERRCODE = '22023';
      END IF;
      IF (v_audience = 'custom' AND cardinality(v_custom_ids) = 0)
         OR (v_audience <> 'custom' AND cardinality(v_custom_ids) > 0) THEN
        RAISE EXCEPTION 'custom audience identifiers do not match audience kind'
          USING ERRCODE = '22023';
      END IF;

      SELECT
        decision.id,
        decision.event_id,
        decision.decision_kind,
        decision.replacement_schedule_revision_id,
        decision.executed_by_organization_id,
        decision.executed_by_membership_id,
        schedule.reconfirmation_policy
        INTO v_decision
        FROM eogp.event_decisions AS decision
        LEFT JOIN eogp.event_schedule_revisions AS schedule
          ON schedule.organization_id = decision.organization_id
         AND schedule.event_id = decision.event_id
         AND schedule.id = decision.replacement_schedule_revision_id
       WHERE decision.organization_id = v_item.organization_id
         AND decision.id = (v_item.payload ->> 'eventDecisionId')::uuid
         AND decision.event_id = v_item.aggregate_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'event decision referenced by notification outbox was not found'
          USING ERRCODE = 'P0002';
      END IF;
      IF v_decision.decision_kind <> v_item.payload ->> 'decisionKind' THEN
        RAISE EXCEPTION 'event notification decision kind does not match its decision row'
          USING ERRCODE = '23514';
      END IF;

      v_purpose := CASE v_decision.decision_kind
        WHEN 'cancelled' THEN 'event_cancellation'
        WHEN 'postponed' THEN 'event_postponement'
        WHEN 'rescheduled' THEN
          CASE
            WHEN coalesce(v_decision.reconfirmation_policy,'none') = 'none'
              THEN 'schedule_update'
            ELSE 'rsvp_reconfirmation'
          END
      END;
      IF v_purpose IS NULL THEN
        RAISE EXCEPTION 'unsupported event decision notification purpose'
          USING ERRCODE = '22023';
      END IF;

      SELECT revision.id
        INTO v_template_revision_id
        FROM eogp.notification_template_revisions AS revision
        JOIN eogp.notification_templates AS template
          ON template.organization_id = revision.organization_id
         AND template.id = revision.template_id
       WHERE revision.organization_id = v_item.organization_id
         AND template.purpose = v_purpose
         AND template.status = 'active'
         AND revision.state = 'published'
       ORDER BY (revision.locale = 'bs-BA') DESC,
                revision.revision_number DESC,
                revision.created_at DESC
       LIMIT 1;

      IF v_template_revision_id IS NULL THEN
        RAISE EXCEPTION 'no published notification template is configured for this purpose'
          USING ERRCODE = '55000';
      END IF;

      INSERT INTO eogp.event_notification_campaigns (
        organization_id, event_id, event_decision_id, purpose, audience_kind,
        status, template_revision_id, audience_rules_snapshot,
        created_by_organization_id, created_by_membership_id
      ) VALUES (
        v_item.organization_id,
        v_decision.event_id,
        v_decision.id,
        v_purpose,
        v_audience,
        'previewed',
        v_template_revision_id,
        jsonb_build_object(
          'source', 'event.change.notification_requested',
          'outboxEventId', v_item.id,
          'eventDecisionId', v_decision.id,
          'decisionKind', v_decision.decision_kind,
          'audienceKind', v_audience,
          'customParticipationIds', to_jsonb(v_custom_ids),
          'replacementScheduleRevisionId', v_decision.replacement_schedule_revision_id,
          'contactEligibility', 'verified_and_permitted_email_or_phone',
          'snapshotSemantics', 'previewed_pending_operator_confirmation',
          'preparedAt', clock_timestamp()
        ),
        v_decision.executed_by_organization_id,
        v_decision.executed_by_membership_id
      )
      ON CONFLICT (organization_id, event_decision_id, purpose) DO NOTHING
      RETURNING id INTO v_campaign_id;

      IF v_campaign_id IS NOT NULL THEN
        WITH latest_rsvp AS (
          SELECT DISTINCT ON (response.participation_id)
            response.participation_id,
            response.response
          FROM eogp.rsvp_responses AS response
          WHERE response.organization_id = v_item.organization_id
            AND response.event_id = v_decision.event_id
          ORDER BY response.participation_id,
                   response.sequence_number DESC,
                   response.received_at DESC,
                   response.id DESC
        ),
        latest_invitation AS (
          SELECT DISTINCT ON (invitation.participation_id)
            invitation.participation_id,
            invitation.id AS invitation_id,
            invitation.status
          FROM eogp.invitations AS invitation
          WHERE invitation.organization_id = v_item.organization_id
            AND invitation.event_id = v_decision.event_id
          ORDER BY invitation.participation_id,
                   invitation.created_at DESC,
                   invitation.id DESC
        ),
        latest_previously_issued_invitation AS (
          SELECT DISTINCT ON (invitation.participation_id)
            invitation.participation_id,
            invitation.id AS invitation_id
          FROM eogp.invitations AS invitation
          WHERE invitation.organization_id = v_item.organization_id
            AND invitation.event_id = v_decision.event_id
            AND invitation.issued_at IS NOT NULL
          ORDER BY invitation.participation_id,
                   invitation.issued_at DESC,
                   invitation.created_at DESC,
                   invitation.id DESC
        ),
        candidates AS (
          SELECT
            participation.id AS participation_id,
            participation.person_id,
            CASE
              WHEN v_audience = 'all_previously_invited'
                THEN coalesce(previous_invitation.invitation_id, invitation.invitation_id)
              ELSE invitation.invitation_id
            END AS invitation_id,
            CASE v_audience
              WHEN 'accepted_tentative' THEN 'latest_rsvp_accepted_or_tentative'
              WHEN 'all_active_invitees' THEN 'active_invitation'
              WHEN 'all_previously_invited' THEN 'previously_invited'
              ELSE 'custom_selection'
            END AS qualification_reason
          FROM eogp.event_participations AS participation
          LEFT JOIN latest_rsvp AS response
            ON response.participation_id = participation.id
          LEFT JOIN latest_invitation AS invitation
            ON invitation.participation_id = participation.id
          LEFT JOIN latest_previously_issued_invitation AS previous_invitation
            ON previous_invitation.participation_id = participation.id
          WHERE participation.organization_id = v_item.organization_id
            AND participation.event_id = v_decision.event_id
            AND participation.status IN ('eligible','waitlisted')
            AND (
              (v_audience = 'accepted_tentative'
                AND response.response IN ('accepted','tentative'))
              OR
              (v_audience = 'all_active_invitees'
                AND invitation.status = 'active')
              OR
              (v_audience = 'all_previously_invited'
                AND previous_invitation.invitation_id IS NOT NULL)
              OR
              (v_audience = 'custom'
                AND participation.id = ANY(v_custom_ids))
            )
        ),
        contact_choices AS (
          SELECT DISTINCT ON (candidate.participation_id, contact.contact_kind)
            candidate.participation_id,
            candidate.invitation_id,
            candidate.qualification_reason,
            contact.contact_kind,
            contact.encrypted_value,
            contact.normalized_value_hash,
            candidate.person_id AS original_person_id,contact.person_id AS recipient_person_id,
            contact.id AS contact_id,contact.revision AS contact_revision
          FROM candidates AS candidate
          JOIN eogp.person_contact_points AS contact
            ON contact.organization_id = v_item.organization_id
           AND contact.person_id = eogp.guest_registry_current_identity_id(v_item.organization_id,candidate.person_id)
          WHERE contact.contact_kind IN ('email','phone')
            AND contact.is_verified
            AND contact.contact_consent = 'permitted'
          ORDER BY candidate.participation_id,
                   contact.contact_kind,
                   contact.is_primary DESC,
                   contact.updated_at DESC,
                   contact.id
        )
        INSERT INTO eogp.event_notification_recipients (
          organization_id, event_id, campaign_id, participation_id,
          invitation_id, qualification_reason, channel,
          destination_ciphertext, destination_hash,recipient_identity_context
        )
        SELECT
          v_item.organization_id,
          v_decision.event_id,
          v_campaign_id,
          choice.participation_id,
          choice.invitation_id,
          choice.qualification_reason,
          CASE choice.contact_kind WHEN 'email' THEN 'email' ELSE 'sms' END,
          choice.encrypted_value,
          choice.normalized_value_hash,
          eogp.prepare_guest_recipient_identity_context(v_item.organization_id,choice.original_person_id,
           choice.recipient_person_id,choice.contact_id,choice.contact_revision,false)
        FROM contact_choices AS choice;
        GET DIAGNOSTICS v_inserted_count = ROW_COUNT;

        WITH latest_invitation AS (
          SELECT DISTINCT ON (invitation.participation_id)
            invitation.participation_id,
            invitation.id AS invitation_id
          FROM eogp.invitations AS invitation
          WHERE invitation.organization_id = v_item.organization_id
            AND invitation.event_id = v_decision.event_id
          ORDER BY invitation.participation_id,
                   invitation.created_at DESC,
                   invitation.id DESC
        ),
        candidates AS (
          SELECT
            participation.id AS participation_id,
            invitation.invitation_id
          FROM eogp.event_participations AS participation
          LEFT JOIN latest_invitation AS invitation
            ON invitation.participation_id = participation.id
          LEFT JOIN LATERAL (
            SELECT response.response
              FROM eogp.rsvp_responses AS response
             WHERE response.organization_id = participation.organization_id
               AND response.event_id = participation.event_id
               AND response.participation_id = participation.id
             ORDER BY response.sequence_number DESC,
                      response.received_at DESC,
                      response.id DESC
             LIMIT 1
          ) AS latest_response ON true
          WHERE participation.organization_id = v_item.organization_id
            AND participation.event_id = v_decision.event_id
            AND participation.status IN ('eligible','waitlisted')
            AND (
              (v_audience = 'accepted_tentative'
                AND latest_response.response IN ('accepted','tentative'))
              OR
              (v_audience = 'all_active_invitees'
                AND invitation.invitation_id IS NOT NULL
                AND EXISTS (
                  SELECT 1 FROM eogp.invitations active_invitation
                   WHERE active_invitation.organization_id = participation.organization_id
                     AND active_invitation.event_id = participation.event_id
                     AND active_invitation.id = invitation.invitation_id
                     AND active_invitation.status = 'active'
                ))
              OR
              (v_audience = 'all_previously_invited'
                AND EXISTS (
                  SELECT 1 FROM eogp.invitations previous_invitation
                   WHERE previous_invitation.organization_id = participation.organization_id
                     AND previous_invitation.event_id = participation.event_id
                     AND previous_invitation.participation_id = participation.id
                     AND previous_invitation.issued_at IS NOT NULL
                ))
              OR
              (v_audience = 'custom' AND participation.id = ANY(v_custom_ids))
            )
            AND NOT EXISTS (
              SELECT 1
                FROM eogp.person_contact_points AS contact
               WHERE contact.organization_id = participation.organization_id
                 AND contact.person_id = eogp.guest_registry_current_identity_id(participation.organization_id,participation.person_id)
                 AND contact.contact_kind IN ('email','phone')
                 AND contact.is_verified
                 AND contact.contact_consent = 'permitted'
            )
        )
        INSERT INTO eogp.event_notification_exclusions (
          organization_id, event_id, campaign_id, participation_id,
          invitation_id, exclusion_reason,
          actor_organization_id, actor_membership_id
        )
        SELECT
          v_item.organization_id,
          v_decision.event_id,
          v_campaign_id,
          candidate.participation_id,
          candidate.invitation_id,
          'no_verified_permitted_contact',
          v_decision.executed_by_organization_id,
          v_decision.executed_by_membership_id
        FROM candidates AS candidate;

        UPDATE eogp.event_notification_campaigns
           SET recipient_count = v_inserted_count
         WHERE organization_id = v_item.organization_id
           AND id = v_campaign_id;
        v_prepared := v_prepared + 1;
      END IF;

      UPDATE eogp.outbox_events
         SET claimed_at = clock_timestamp(),
             published_at = clock_timestamp(),
             attempt_count = attempt_count + 1,
             last_error_code = NULL
       WHERE organization_id = v_item.organization_id
         AND id = v_item.id;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE;
      v_attempt := v_item.attempt_count + 1;
      IF v_attempt >= 12 THEN
        UPDATE eogp.outbox_events
           SET attempt_count = v_attempt,
               claimed_at = NULL,
               dead_lettered_at = clock_timestamp(),
               last_error_code = 'sqlstate_' || coalesce(v_sqlstate,'unknown')
         WHERE organization_id = v_item.organization_id
           AND id = v_item.id;
        v_dead_lettered := v_dead_lettered + 1;
      ELSE
        UPDATE eogp.outbox_events
           SET attempt_count = v_attempt,
               claimed_at = NULL,
               available_at = clock_timestamp()
                 + make_interval(secs => least(3600, (30 * power(2, least(v_attempt - 1, 7)))::integer)),
               last_error_code = 'sqlstate_' || coalesce(v_sqlstate,'unknown')
         WHERE organization_id = v_item.organization_id
           AND id = v_item.id;
        v_deferred := v_deferred + 1;
      END IF;
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'processed', v_processed,
    'campaignPreviewsPrepared', v_prepared,
    'deferred', v_deferred,
    'deadLettered', v_dead_lettered
  );
END;
$function$
;

CREATE FUNCTION eogp.authorize_notification_email_submission(p_org uuid,p_attempt uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE job record;bound_person uuid;
BEGIN
 IF session_user<>'eventor_worker' OR p_org IS DISTINCT FROM eogp.current_organization_id() THEN
  RAISE EXCEPTION 'notification submission requires matching worker tenant' USING ERRCODE='42501';END IF;
 SELECT recipient.recipient_identity_context AS context,recipient.destination_hash,recipient.created_at AS planned_at,
  recipient.channel,participation.person_id,attempt.campaign_id INTO job
 FROM eogp.event_notification_delivery_attempts attempt JOIN eogp.event_notification_recipients recipient
  ON recipient.organization_id=attempt.organization_id AND recipient.campaign_id=attempt.campaign_id AND recipient.id=attempt.recipient_id
 JOIN eogp.event_participations participation ON participation.organization_id=recipient.organization_id
  AND participation.event_id=recipient.event_id AND participation.id=recipient.participation_id
 WHERE attempt.organization_id=p_org AND attempt.id=p_attempt;
 IF NOT FOUND OR job.channel<>'email' OR(job.context IS NOT NULL AND job.context->>'contactKind' IS DISTINCT FROM 'email') THEN RETURN false;END IF;
 BEGIN bound_person:=coalesce((job.context->>'personId')::uuid,job.person_id);
 EXCEPTION WHEN invalid_text_representation THEN RETURN false;END;
 -- Same parent-first authorization ordering as invitation submission. No open
 -- transaction spans SMTP; this is the existing authorization winner point.
 PERFORM 1 FROM eogp.persons WHERE organization_id=p_org AND id IN(job.person_id,bound_person) ORDER BY id FOR SHARE;
 PERFORM 1 FROM eogp.person_contact_points WHERE organization_id=p_org AND person_id=bound_person
  AND normalized_value_hash=job.destination_hash ORDER BY id FOR SHARE;
 PERFORM 1 FROM eogp.event_notification_campaigns WHERE organization_id=p_org AND id=job.campaign_id
  AND status IN('queued','sending') FOR SHARE;
 IF NOT FOUND THEN RETURN false;END IF;
 PERFORM 1 FROM eogp.event_notification_delivery_attempt_claims WHERE organization_id=p_org AND attempt_id=p_attempt
  AND lease_expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RETURN false;END IF;
 RETURN EXISTS(SELECT 1 FROM eogp.event_notification_delivery_attempt_claims claim WHERE claim.organization_id=p_org
  AND claim.attempt_id=p_attempt AND claim.lease_expires_at>clock_timestamp())
  AND coalesce((SELECT status='sending' FROM eogp.event_notification_delivery_attempt_events
   WHERE organization_id=p_org AND attempt_id=p_attempt ORDER BY created_at DESC,id DESC LIMIT 1),false)
  AND eogp.guest_recipient_identity_context_valid(p_org,job.person_id,job.context,job.destination_hash,job.planned_at,false);
END;
$$;
REVOKE ALL ON FUNCTION eogp.authorize_notification_email_submission(uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.authorize_notification_email_submission(uuid,uuid) TO eventor_worker;

-- A stale recipient context is a permanent pre-submission failure, never an SMTP retry.
CREATE OR REPLACE FUNCTION eogp.complete_email_delivery_attempt(p_organization_id uuid, p_attempt_id uuid, p_outcome text, p_failure_code text DEFAULT NULL::text, p_provider_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_attempt eogp.event_notification_delivery_attempts%ROWTYPE;
  v_campaign_id uuid;
  v_retry boolean := false;
  v_pending integer;
  v_sent integer;
  v_failed integer;
  v_uncertain integer;
  v_final_status text;
  v_next_available timestamptz;
BEGIN
  IF session_user<>'eventor_worker'
     OR eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'delivery completion requires worker role and matching tenant context'
      USING ERRCODE='42501';
  END IF;
  IF p_outcome NOT IN ('sent','failed','uncertain') THEN
    RAISE EXCEPTION 'unsupported delivery outcome' USING ERRCODE='22023';
  END IF;
  IF p_outcome='failed' AND (p_failure_code IS NULL OR p_failure_code NOT IN (
    'SMTP_CONNECTION','SMTP_TIMEOUT','SMTP_4XX','SMTP_5XX','SMTP_TLS',
    'SMTP_TEMPLATE_INVALID','CONTACT_CIPHERTEXT_INVALID',
    'DELIVERY_CREDENTIALS_INVALID','SMTP_UNKNOWN','RECIPIENT_CONTEXT_CHANGED'
  )) THEN
    RAISE EXCEPTION 'unsupported SMTP failure classification' USING ERRCODE='22023';
  END IF;

  SELECT campaign_id INTO v_campaign_id
    FROM eogp.event_notification_delivery_attempts
   WHERE organization_id=p_organization_id AND id=p_attempt_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'delivery attempt not found' USING ERRCODE='P0002';
  END IF;
  PERFORM 1 FROM eogp.event_notification_campaigns
   WHERE organization_id=p_organization_id AND id=v_campaign_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'notification campaign not found' USING ERRCODE='P0002';
  END IF;

  SELECT attempt.* INTO v_attempt
    FROM eogp.event_notification_delivery_attempts attempt
    JOIN eogp.event_notification_delivery_attempt_claims claim
      ON claim.organization_id=attempt.organization_id AND claim.attempt_id=attempt.id
   WHERE attempt.organization_id=p_organization_id AND attempt.id=p_attempt_id
     AND claim.lease_expires_at>clock_timestamp()
   FOR UPDATE OF attempt,claim;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'delivery attempt is not actively claimed' USING ERRCODE='55000';
  END IF;

  INSERT INTO eogp.event_notification_delivery_attempt_events(
    organization_id,attempt_id,status,provider_name,provider_message_reference,failure_code
  ) VALUES (
    p_organization_id,p_attempt_id,p_outcome,'smtp',
    left(p_provider_reference,500),
    CASE WHEN p_outcome='sent' THEN NULL ELSE coalesce(p_failure_code,'SMTP_UNKNOWN') END
  );
  DELETE FROM eogp.event_notification_delivery_attempt_claims
   WHERE organization_id=p_organization_id AND attempt_id=p_attempt_id;

  v_retry := p_outcome='failed'
    AND p_failure_code IN ('SMTP_CONNECTION','SMTP_TIMEOUT','SMTP_4XX')
    AND v_attempt.attempt_number<5;

  IF v_retry THEN
    INSERT INTO eogp.event_notification_delivery_attempts(
      organization_id,campaign_id,recipient_id,attempt_number,status,next_attempt_at
    ) VALUES (
      p_organization_id,v_attempt.campaign_id,v_attempt.recipient_id,
      v_attempt.attempt_number+1,'queued',
      clock_timestamp()+make_interval(secs=>least(3600,60*(2^least(v_attempt.attempt_number,5))::integer))
    );
  END IF;

  SELECT count(*) FILTER (WHERE latest.status IN ('queued','sending')),
         count(*) FILTER (WHERE latest.status IN ('sent','delivered')),
         count(*) FILTER (WHERE latest.status IN ('failed','bounced')),
         count(*) FILTER (WHERE latest.status='uncertain')
    INTO v_pending,v_sent,v_failed,v_uncertain
    FROM (
      SELECT DISTINCT ON (attempt.recipient_id)
             coalesce(last_event.status,attempt.status) AS status
        FROM eogp.event_notification_delivery_attempts attempt
        LEFT JOIN LATERAL (
          SELECT event.status FROM eogp.event_notification_delivery_attempt_events event
           WHERE event.organization_id=attempt.organization_id AND event.attempt_id=attempt.id
           ORDER BY event.created_at DESC,event.id DESC LIMIT 1
        ) last_event ON true
       WHERE attempt.organization_id=p_organization_id AND attempt.campaign_id=v_campaign_id
       ORDER BY attempt.recipient_id,attempt.attempt_number DESC
    ) latest;

  SELECT min(CASE WHEN coalesce(latest.status,attempt.status)='queued'
                  THEN attempt.next_attempt_at ELSE claim.lease_expires_at END)
    INTO v_next_available
    FROM eogp.event_notification_delivery_attempts attempt
    JOIN eogp.event_notification_campaigns campaign
      ON campaign.organization_id=attempt.organization_id AND campaign.id=attempt.campaign_id
    LEFT JOIN eogp.event_notification_delivery_attempt_claims claim
      ON claim.organization_id=attempt.organization_id AND claim.attempt_id=attempt.id
    LEFT JOIN LATERAL (
      SELECT event.status FROM eogp.event_notification_delivery_attempt_events event
       WHERE event.organization_id=attempt.organization_id AND event.attempt_id=attempt.id
       ORDER BY event.created_at DESC,event.id DESC LIMIT 1
    ) latest ON true
   WHERE attempt.organization_id=p_organization_id
     AND campaign.status IN ('queued','sending')
     AND coalesce(latest.status,attempt.status) IN ('queued','sending');

  IF v_pending=0 THEN
    v_final_status:=CASE
      WHEN v_failed=0 AND v_uncertain=0 THEN 'completed'
      WHEN v_sent>0 OR v_uncertain>0 THEN 'partial'
      ELSE 'failed'
    END;
    UPDATE eogp.event_notification_campaigns
       SET status=v_final_status,delivery_completed_at=clock_timestamp()
     WHERE organization_id=p_organization_id AND id=v_campaign_id
       AND status IN ('queued','sending');
  END IF;

  IF v_next_available IS NULL THEN
    DELETE FROM eogp.email_delivery_tenant_queue
     WHERE organization_id=p_organization_id;
  ELSE
    INSERT INTO eogp.email_delivery_tenant_queue(organization_id,available_at)
    VALUES (p_organization_id,v_next_available)
    ON CONFLICT (organization_id) DO UPDATE
      SET available_at=EXCLUDED.available_at;
  END IF;

  RETURN jsonb_build_object(
    'attemptId',p_attempt_id,'outcome',p_outcome,'retryScheduled',v_retry,
    'campaignStatus',coalesce(v_final_status,'sending')
  );
END;
$function$
;

CREATE FUNCTION eogp.assert_notification_recipient_contexts(p_org uuid,p_campaign uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN
  RAISE EXCEPTION 'matching campaign tenant required' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM eogp.event_notification_recipients recipient JOIN eogp.event_participations participation
  ON participation.organization_id=recipient.organization_id AND participation.event_id=recipient.event_id AND participation.id=recipient.participation_id
  WHERE recipient.organization_id=p_org AND recipient.campaign_id=p_campaign
   AND NOT eogp.guest_recipient_identity_context_valid(p_org,participation.person_id,recipient.recipient_identity_context,
    recipient.destination_hash,recipient.created_at,false)) THEN
  RAISE EXCEPTION 'notification recipient context changed; this plan cannot be submitted' USING ERRCODE='55000';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_notification_recipient_contexts(uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE OR REPLACE FUNCTION eogp.confirm_event_notification_campaign(p_organization_id uuid, p_campaign_id uuid, p_actor_membership_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_campaign eogp.event_notification_campaigns%ROWTYPE;
  v_event_status text;
  v_actual_recipient_count integer;
  v_decision_kind text;
  v_new_status text;
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'organization context mismatch' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_campaign
    FROM eogp.event_notification_campaigns
   WHERE organization_id = p_organization_id
     AND id = p_campaign_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'notification campaign not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM eogp.assert_event_command_permission(
    p_organization_id, v_campaign.event_id, p_actor_membership_id,
    'event.notifications.send'
  );

  IF v_campaign.status <> 'previewed' THEN
    RAISE EXCEPTION 'only a previewed notification campaign can be confirmed'
      USING ERRCODE = '55000';
  END IF;

  SELECT event.status, decision.decision_kind
    INTO v_event_status, v_decision_kind
    FROM eogp.events AS event
    JOIN eogp.event_decisions AS decision
      ON decision.organization_id = event.organization_id
     AND decision.event_id = event.id
   WHERE event.organization_id = p_organization_id
     AND event.id = v_campaign.event_id
     AND decision.id = v_campaign.event_decision_id
     AND NOT EXISTS (
       SELECT 1 FROM eogp.event_decisions AS newer
        WHERE newer.organization_id = decision.organization_id
          AND newer.event_id = decision.event_id
          AND (newer.effective_at, newer.id) > (decision.effective_at, decision.id)
     )
   FOR UPDATE OF event;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'campaign decision is no longer the current event decision'
      USING ERRCODE = '55000';
  END IF;

  IF (v_decision_kind = 'cancelled' AND v_event_status <> 'cancelled')
     OR (v_decision_kind = 'postponed' AND v_event_status <> 'postponed')
     OR (v_decision_kind = 'rescheduled' AND v_event_status IN ('cancelled','completed','archived')) THEN
    RAISE EXCEPTION 'campaign decision no longer matches the event lifecycle'
      USING ERRCODE = '55000';
  END IF;

  SELECT count(*)::integer
    INTO v_actual_recipient_count
    FROM eogp.event_notification_recipients
   WHERE organization_id = p_organization_id
     AND campaign_id = p_campaign_id;
  IF v_campaign.recipient_count IS DISTINCT FROM v_actual_recipient_count THEN
    RAISE EXCEPTION 'campaign recipient snapshot is incomplete or inconsistent'
      USING ERRCODE = '55000';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM eogp.notification_template_revisions AS revision
      JOIN eogp.notification_templates AS template
        ON template.organization_id = revision.organization_id
       AND template.id = revision.template_id
     WHERE revision.organization_id = p_organization_id
       AND revision.id = v_campaign.template_revision_id
       AND revision.state = 'published'
       AND template.status = 'active'
  ) THEN
    RAISE EXCEPTION 'campaign template revision is no longer published and active'
      USING ERRCODE = '55000';
  END IF;

  UPDATE eogp.event_notification_campaigns
     SET status = 'confirmed',
         confirmed_by_organization_id = p_organization_id,
         confirmed_by_membership_id = p_actor_membership_id,
         confirmed_at = clock_timestamp()
   WHERE organization_id = p_organization_id
     AND id = p_campaign_id;

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind,
    action, aggregate_type, aggregate_id, safe_metadata
  ) VALUES (
    p_organization_id, p_organization_id, p_actor_membership_id, 'membership',
    'event.notification_campaign.confirmed', 'event_notification_campaign', p_campaign_id,
    jsonb_build_object(
      'eventId', v_campaign.event_id,
      'eventDecisionId', v_campaign.event_decision_id,
      'purpose', v_campaign.purpose,
      'audienceKind', v_campaign.audience_kind,
      'recipientCount', v_actual_recipient_count,
      'templateRevisionId', v_campaign.template_revision_id
    )
  );

  PERFORM eogp.assert_notification_recipient_contexts(p_organization_id,p_campaign_id);
  PERFORM eogp.assert_event_command_permission(p_organization_id,v_campaign.event_id,p_actor_membership_id,'event.notifications.send');

  RETURN jsonb_build_object(
    'campaignId', p_campaign_id,
    'eventId', v_campaign.event_id,
    'status', 'confirmed',
    'recipientCount', v_actual_recipient_count,
    'confirmedAt', clock_timestamp(),
    'deliveryQueued', false
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.queue_event_notification_campaign(p_organization_id uuid, p_campaign_id uuid, p_actor_membership_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_campaign eogp.event_notification_campaigns%ROWTYPE;
  v_config_revision_id uuid;
  v_event_status text;
  v_decision_kind text;
  v_recipient_count integer;
  v_email_count integer;
  v_sms_count integer;
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'organization context mismatch' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_campaign FROM eogp.event_notification_campaigns
   WHERE organization_id=p_organization_id AND id=p_campaign_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'notification campaign not found' USING ERRCODE='P0002'; END IF;
  PERFORM eogp.assert_event_command_permission(
    p_organization_id,v_campaign.event_id,p_actor_membership_id,'event.notifications.send'
  );
  IF v_campaign.status<>'confirmed' THEN
    RAISE EXCEPTION 'only a confirmed campaign can be queued' USING ERRCODE='55000';
  END IF;

  SELECT head.revision_id INTO v_config_revision_id
    FROM eogp.organization_delivery_config_heads head
    JOIN eogp.organization_delivery_config_revisions revision
      ON revision.organization_id=head.organization_id AND revision.id=head.revision_id
   WHERE head.organization_id=p_organization_id AND head.channel='email'
     AND head.delivery_enabled=true AND revision.provider='smtp'
     AND (revision.settings->>'authMode'<>'password' OR revision.credentials_ciphertext IS NOT NULL);
  IF v_config_revision_id IS NULL THEN
    RAISE EXCEPTION 'organization SMTP delivery is not enabled; send a successful test email first'
      USING ERRCODE='55000';
  END IF;

  SELECT count(*)::integer,
         count(*) FILTER (WHERE channel='email')::integer,
         count(*) FILTER (WHERE channel='sms')::integer
    INTO v_recipient_count,v_email_count,v_sms_count
    FROM eogp.event_notification_recipients
   WHERE organization_id=p_organization_id AND campaign_id=p_campaign_id;
  IF v_campaign.recipient_count IS DISTINCT FROM v_recipient_count THEN
    RAISE EXCEPTION 'campaign recipient snapshot is incomplete or inconsistent' USING ERRCODE='55000';
  END IF;
  IF v_email_count=0 THEN
    RAISE EXCEPTION 'campaign has no email recipients; no SMS provider is configured' USING ERRCODE='55000';
  END IF;

  SELECT event.status,decision.decision_kind
    INTO v_event_status,v_decision_kind
    FROM eogp.events event
    JOIN eogp.event_decisions decision
      ON decision.organization_id=event.organization_id AND decision.event_id=event.id
   WHERE event.organization_id=p_organization_id AND event.id=v_campaign.event_id
     AND decision.id=v_campaign.event_decision_id
     AND NOT EXISTS (
       SELECT 1 FROM eogp.event_decisions newer
        WHERE newer.organization_id=decision.organization_id AND newer.event_id=decision.event_id
          AND (newer.effective_at,newer.id)>(decision.effective_at,decision.id)
     )
   FOR UPDATE OF event;
  IF NOT FOUND
     OR (v_decision_kind='cancelled' AND v_event_status<>'cancelled')
     OR (v_decision_kind='postponed' AND v_event_status<>'postponed')
     OR (v_decision_kind='rescheduled' AND v_event_status IN ('cancelled','completed','archived')) THEN
    RAISE EXCEPTION 'campaign decision is no longer current for this event' USING ERRCODE='55000';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM eogp.notification_template_revisions revision
    JOIN eogp.notification_templates template
      ON template.organization_id=revision.organization_id AND template.id=revision.template_id
    WHERE revision.organization_id=p_organization_id
      AND revision.id=v_campaign.template_revision_id
      AND revision.state='published' AND template.status='active'
  ) THEN
    RAISE EXCEPTION 'campaign template is no longer active and published' USING ERRCODE='55000';
  END IF;

  UPDATE eogp.event_notification_campaigns
     SET status='queued',delivery_config_revision_id=v_config_revision_id,
         queued_by_organization_id=p_organization_id,
         queued_by_membership_id=p_actor_membership_id,
         queued_at=clock_timestamp()
   WHERE organization_id=p_organization_id AND id=p_campaign_id;

  INSERT INTO eogp.event_notification_delivery_attempts(
    organization_id,campaign_id,recipient_id,attempt_number,status,next_attempt_at,failure_code
  )
  SELECT recipient.organization_id,recipient.campaign_id,recipient.id,1,
         CASE WHEN recipient.channel='email' THEN 'queued' ELSE 'suppressed' END,
         clock_timestamp(),
         CASE WHEN recipient.channel='email' THEN NULL ELSE 'SMS_CHANNEL_NOT_CONFIGURED' END
    FROM eogp.event_notification_recipients recipient
   WHERE recipient.organization_id=p_organization_id AND recipient.campaign_id=p_campaign_id;

  INSERT INTO eogp.email_delivery_tenant_queue(organization_id,available_at)
  VALUES (p_organization_id,clock_timestamp())
  ON CONFLICT (organization_id) DO UPDATE
    SET available_at=least(eogp.email_delivery_tenant_queue.available_at,EXCLUDED.available_at);

  INSERT INTO eogp.audit_events(
    organization_id,actor_organization_id,actor_membership_id,actor_kind,
    action,aggregate_type,aggregate_id,safe_metadata
  ) VALUES (
    p_organization_id,p_organization_id,p_actor_membership_id,'membership',
    'event.notification_campaign.queued','event_notification_campaign',p_campaign_id,
    jsonb_build_object('deliveryConfigRevisionId',v_config_revision_id,
      'emailRecipientCount',v_email_count,'smsSuppressedCount',v_sms_count)
  );

  PERFORM eogp.assert_notification_recipient_contexts(p_organization_id,p_campaign_id);
  PERFORM eogp.assert_event_command_permission(p_organization_id,v_campaign.event_id,p_actor_membership_id,'event.notifications.send');

  RETURN jsonb_build_object(
    'campaignId',p_campaign_id,'status','queued',
    'emailRecipientCount',v_email_count,'smsSuppressedCount',v_sms_count,
    'deliveryConfigRevisionId',v_config_revision_id,'queuedAt',clock_timestamp()
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION eogp.claim_next_email_delivery(p_organization_id uuid)
 RETURNS TABLE(attempt_id uuid, campaign_id uuid, recipient_id uuid, destination_ciphertext bytea, credentials_ciphertext bytea, smtp_settings jsonb, sender_email text, sender_name text, reply_to text, subject_template text, body_template text, event_title text, event_code text, event_status text, decision_kind text, campaign_purpose text, starts_at timestamp with time zone, ends_at timestamp with time zone, timezone_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_attempt record;
  v_campaign_id uuid;
  v_expired record;
  v_next_available timestamptz;
  v_campaign_rows integer;
BEGIN
  IF session_user<>'eventor_worker'
     OR eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'delivery claim requires worker role and matching tenant context'
      USING ERRCODE='42501';
  END IF;

  -- A process that died while talking to SMTP leaves an ambiguous result.
  -- Expire its lease into the immutable history; never auto-send it again.
  FOR v_expired IN
    SELECT claim.organization_id,claim.attempt_id,attempt.campaign_id
      FROM eogp.event_notification_delivery_attempt_claims claim
      JOIN eogp.event_notification_delivery_attempts attempt
        ON attempt.organization_id=claim.organization_id AND attempt.id=claim.attempt_id
     WHERE claim.organization_id=p_organization_id
       AND claim.lease_expires_at<=clock_timestamp()
     FOR UPDATE OF claim SKIP LOCKED
  LOOP
    INSERT INTO eogp.event_notification_delivery_attempt_events(
      organization_id,attempt_id,status,provider_name,failure_code
    ) VALUES (
      p_organization_id,v_expired.attempt_id,'uncertain','smtp','SMTP_UNKNOWN'
    );
    DELETE FROM eogp.event_notification_delivery_attempt_claims
     WHERE organization_id=p_organization_id AND attempt_id=v_expired.attempt_id;
  END LOOP;

  UPDATE eogp.event_notification_campaigns campaign
     SET status='partial',delivery_completed_at=clock_timestamp()
   WHERE campaign.organization_id=p_organization_id
     AND campaign.status='sending'
     AND NOT EXISTS (
       SELECT 1
         FROM eogp.event_notification_delivery_attempts attempt
         LEFT JOIN LATERAL (
           SELECT event.status FROM eogp.event_notification_delivery_attempt_events event
            WHERE event.organization_id=attempt.organization_id AND event.attempt_id=attempt.id
            ORDER BY event.created_at DESC,event.id DESC LIMIT 1
         ) latest ON true
        WHERE attempt.organization_id=campaign.organization_id
          AND attempt.campaign_id=campaign.id
          AND coalesce(latest.status,attempt.status) IN ('queued','sending')
     );

  SELECT campaign.id INTO v_campaign_id
    FROM eogp.event_notification_campaigns campaign
   WHERE campaign.organization_id=p_organization_id
     AND campaign.status IN ('queued','sending')
     AND EXISTS (
       SELECT 1
         FROM eogp.event_notification_delivery_attempts attempt
         JOIN eogp.event_notification_recipients recipient
           ON recipient.organization_id=attempt.organization_id
          AND recipient.campaign_id=attempt.campaign_id
          AND recipient.id=attempt.recipient_id
        WHERE attempt.organization_id=campaign.organization_id
          AND attempt.campaign_id=campaign.id
          AND attempt.status='queued'
          AND attempt.next_attempt_at<=clock_timestamp()
          AND recipient.channel='email'
          AND NOT EXISTS (
            SELECT 1 FROM eogp.event_notification_delivery_attempt_events event
             WHERE event.organization_id=attempt.organization_id AND event.attempt_id=attempt.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM eogp.event_notification_delivery_attempt_claims claim
             WHERE claim.organization_id=attempt.organization_id AND claim.attempt_id=attempt.id
          )
     )
   ORDER BY campaign.queued_at,campaign.id
   FOR UPDATE OF campaign SKIP LOCKED
   LIMIT 1;

  IF NOT FOUND THEN
    SELECT min(CASE WHEN coalesce(latest.status,attempt.status)='queued'
                    THEN attempt.next_attempt_at ELSE claim.lease_expires_at END)
      INTO v_next_available
      FROM eogp.event_notification_delivery_attempts attempt
      JOIN eogp.event_notification_campaigns campaign
        ON campaign.organization_id=attempt.organization_id AND campaign.id=attempt.campaign_id
      LEFT JOIN eogp.event_notification_delivery_attempt_claims claim
        ON claim.organization_id=attempt.organization_id AND claim.attempt_id=attempt.id
      LEFT JOIN LATERAL (
        SELECT event.status FROM eogp.event_notification_delivery_attempt_events event
         WHERE event.organization_id=attempt.organization_id AND event.attempt_id=attempt.id
         ORDER BY event.created_at DESC,event.id DESC LIMIT 1
      ) latest ON true
     WHERE attempt.organization_id=p_organization_id
       AND campaign.status IN ('queued','sending')
       AND coalesce(latest.status,attempt.status) IN ('queued','sending');
    IF v_next_available IS NULL THEN
      DELETE FROM eogp.email_delivery_tenant_queue
       WHERE organization_id=p_organization_id;
    ELSE
      UPDATE eogp.email_delivery_tenant_queue
         SET available_at=v_next_available
       WHERE organization_id=p_organization_id;
    END IF;
    RETURN;
  END IF;

  SELECT attempt.id AS attempt_id,attempt.organization_id,attempt.campaign_id,
         attempt.recipient_id,campaign.event_id,campaign.template_revision_id,
         campaign.delivery_config_revision_id
    INTO v_attempt
    FROM eogp.event_notification_delivery_attempts attempt
    JOIN eogp.event_notification_campaigns campaign
      ON campaign.organization_id=attempt.organization_id AND campaign.id=attempt.campaign_id
    JOIN eogp.event_notification_recipients recipient
      ON recipient.organization_id=attempt.organization_id AND recipient.campaign_id=attempt.campaign_id
     AND recipient.id=attempt.recipient_id
    WHERE attempt.organization_id=p_organization_id
      AND attempt.campaign_id=v_campaign_id
      AND attempt.status='queued' AND attempt.next_attempt_at<=clock_timestamp()
      AND campaign.status IN ('queued','sending')
      AND recipient.channel='email'
      AND NOT EXISTS (
        SELECT 1 FROM eogp.event_notification_delivery_attempt_events event
         WHERE event.organization_id=attempt.organization_id AND event.attempt_id=attempt.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM eogp.event_notification_delivery_attempt_claims claim
         WHERE claim.organization_id=attempt.organization_id AND claim.attempt_id=attempt.id
      )
    ORDER BY attempt.next_attempt_at,attempt.id
    FOR UPDATE OF attempt SKIP LOCKED
    LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  INSERT INTO eogp.event_notification_delivery_attempt_claims(
    organization_id,attempt_id,lease_expires_at
  ) VALUES (
    p_organization_id,v_attempt.attempt_id,clock_timestamp()+interval '5 minutes'
  );

  -- Serialize the transition against an administrator cancelling a queued
  -- campaign. Do not create a sending event or return a job if cancellation won.
  UPDATE eogp.event_notification_campaigns
     SET status='sending',delivery_started_at=coalesce(delivery_started_at,clock_timestamp())
   WHERE organization_id=p_organization_id AND id=v_attempt.campaign_id
     AND status IN ('queued','sending');
  GET DIAGNOSTICS v_campaign_rows=ROW_COUNT;
  IF v_campaign_rows=0 THEN
    DELETE FROM eogp.event_notification_delivery_attempt_claims
     WHERE organization_id=p_organization_id AND attempt_id=v_attempt.attempt_id;
    RETURN;
  END IF;

  INSERT INTO eogp.event_notification_delivery_attempt_events(
    organization_id,attempt_id,status,provider_name
  ) VALUES (p_organization_id,v_attempt.attempt_id,'sending','smtp');

  IF NOT EXISTS(SELECT 1 FROM eogp.event_notification_recipients recipient JOIN eogp.event_participations participation
    ON participation.organization_id=recipient.organization_id AND participation.event_id=recipient.event_id
     AND participation.id=recipient.participation_id
   WHERE recipient.organization_id=p_organization_id AND recipient.id=v_attempt.recipient_id
    AND eogp.guest_recipient_identity_context_valid(p_organization_id,participation.person_id,recipient.recipient_identity_context,
     recipient.destination_hash,recipient.created_at,false)) THEN
   PERFORM eogp.complete_email_delivery_attempt(p_organization_id,v_attempt.attempt_id,'failed','RECIPIENT_CONTEXT_CHANGED',NULL);
   RETURN;
  END IF;


  SELECT min(CASE WHEN coalesce(latest.status,attempt.status)='queued'
                  THEN attempt.next_attempt_at ELSE claim.lease_expires_at END)
    INTO v_next_available
    FROM eogp.event_notification_delivery_attempts attempt
    JOIN eogp.event_notification_campaigns campaign
      ON campaign.organization_id=attempt.organization_id AND campaign.id=attempt.campaign_id
    LEFT JOIN eogp.event_notification_delivery_attempt_claims claim
      ON claim.organization_id=attempt.organization_id AND claim.attempt_id=attempt.id
    LEFT JOIN LATERAL (
      SELECT event.status FROM eogp.event_notification_delivery_attempt_events event
       WHERE event.organization_id=attempt.organization_id AND event.attempt_id=attempt.id
       ORDER BY event.created_at DESC,event.id DESC LIMIT 1
    ) latest ON true
   WHERE attempt.organization_id=p_organization_id
     AND campaign.status IN ('queued','sending')
     AND coalesce(latest.status,attempt.status) IN ('queued','sending');
  UPDATE eogp.email_delivery_tenant_queue
     SET available_at=coalesce(v_next_available,clock_timestamp()+interval '5 minutes')
   WHERE organization_id=p_organization_id;

  RETURN QUERY
  SELECT v_attempt.attempt_id,campaign.id,recipient.id,
         recipient.destination_ciphertext,config.credentials_ciphertext,
         config.settings,config.settings->>'senderEmail',
         config.settings->>'senderName',config.settings->>'replyTo',
         template.subject_template,template.body_template,event.title,event.event_code,event.status,
         decision.decision_kind,campaign.purpose,
         schedule.starts_at,schedule.ends_at,schedule.timezone_name
    FROM eogp.event_notification_campaigns campaign
    JOIN eogp.event_notification_recipients recipient
      ON recipient.organization_id=campaign.organization_id AND recipient.campaign_id=campaign.id
     AND recipient.id=v_attempt.recipient_id
    JOIN eogp.organization_delivery_config_revisions config
      ON config.organization_id=campaign.organization_id
     AND config.id=campaign.delivery_config_revision_id
    JOIN eogp.notification_template_revisions template
      ON template.organization_id=campaign.organization_id AND template.id=campaign.template_revision_id
    JOIN eogp.events event
      ON event.organization_id=campaign.organization_id AND event.id=campaign.event_id
    LEFT JOIN eogp.event_decisions decision
      ON decision.organization_id=campaign.organization_id AND decision.event_id=campaign.event_id
     AND decision.id=campaign.event_decision_id
    LEFT JOIN eogp.event_schedule_revisions schedule
      ON schedule.organization_id=decision.organization_id
     AND schedule.event_id=decision.event_id
     AND schedule.id=decision.replacement_schedule_revision_id
   WHERE campaign.organization_id=p_organization_id AND campaign.id=v_attempt.campaign_id;
END;
$function$
;

CREATE FUNCTION eogp.recover_ongoing_registry_merge(p_org uuid,p_actor uuid,p_session uuid,p_source uuid,p_destination uuid,
 p_source_revision integer,p_destination_revision integer,p_reason text,p_review uuid,p_contact_resolution text,
 p_reference_resolution text,p_label_resolution text,p_relationship_resolution text,p_ongoing_resolution text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM eogp.assert_ongoing_registry_merge_authority(p_org,p_actor,p_session);
 PERFORM 1 FROM eogp.person_merge_records WHERE organization_id=p_org AND review_audit_id=p_review
  AND source_person_id=p_source AND destination_person_id=p_destination AND merged_by_membership_id=p_actor
  AND resolution ? 'ongoingMergeRequestHash' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'retained ongoing merge receipt unavailable' USING ERRCODE='P2591';END IF;
 RETURN eogp.commit_ongoing_registry_merge(p_org,p_actor,p_session,p_source,p_destination,p_source_revision,p_destination_revision,
  p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution,p_relationship_resolution,p_ongoing_resolution);
END;
$$;
REVOKE ALL ON FUNCTION eogp.recover_ongoing_registry_merge(uuid,uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,text)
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
  )||CASE WHEN merge.resolution ? 'ongoingEventReferences' THEN jsonb_build_object('ongoingReferencesPreserved',true) ELSE '{}'::jsonb END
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
  RETURN jsonb_build_object(
    'merges', CASE WHEN jsonb_array_length(v_rows) > 50 THEN v_rows - 50 ELSE v_rows END,
    'nextOffset', CASE WHEN jsonb_array_length(v_rows) > 50 AND p_offset < 100000 THEN p_offset + 50 END
  );
END;
$function$
;

-- Actual-session command/cached-response authorizer: no data or implicit issue.
GRANT EXECUTE ON FUNCTION eogp.assert_guest_invitation_issue_authority(uuid,uuid,uuid,uuid) TO eventor_runtime;

-- Complete staff command boundary for isolated end-to-end validation. No new
-- business permission, role assignment or managed baseline is provisioned.
GRANT EXECUTE ON FUNCTION eogp.preview_ongoing_registry_merge(uuid,uuid,uuid,uuid,uuid),
 eogp.commit_ongoing_registry_merge(uuid,uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,text),
 eogp.recover_ongoing_registry_merge(uuid,uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,text),
 eogp.issue_guest_invitation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,bytea,text,bytea,timestamptz,text,uuid)
 TO eventor_runtime;

-- PostgreSQL wraps base64 at 76 characters; retain canonical wire encoding
-- without weakening the public API validator or changing capability scope.
CREATE OR REPLACE FUNCTION eogp.resolve_guest_invitation(p_token_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_organization_id uuid;
  v_link_id uuid;
  v_result jsonb;
BEGIN
  IF p_token_sha256 IS NULL OR p_token_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid guest invitation capability' USING ERRCODE = '22023';
  END IF;

  SELECT lookup.organization_id, lookup.invitation_link_id
    INTO v_organization_id, v_link_id
    FROM eogp.guest_invitation_capability_lookup lookup
   WHERE lookup.token_sha256 = p_token_sha256;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest invitation not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM set_config('app.organization_id', v_organization_id::text, true);

  SELECT jsonb_build_object(
    'organizationId', invitation.organization_id,
    'invitationId', invitation.id,
    'invitationRevisionId', revision.id,
    'eventId', event.id,
    'eventTitle', event.title,
    'eventStatus', event.status,
    'startsAt', schedule.starts_at,
    'endsAt', schedule.ends_at,
    'timezone', schedule.timezone_name,
    'locale', revision.locale,
    'presentationSnapshotCiphertext', replace(encode(revision.presentation_snapshot_ciphertext, 'base64'), chr(10), ''),
    'allowedResponses', policy.allowed_responses,
    'responseDeadline', policy.response_deadline,
    'responseChangeAllowed', policy.response_change_allowed,
    'currentResponse', (
      SELECT response.response
        FROM eogp.rsvp_responses response
       WHERE response.organization_id = invitation.organization_id
         AND response.event_id = invitation.event_id
         AND response.participation_id = invitation.participation_id
       ORDER BY response.sequence_number DESC
       LIMIT 1
    )
  )
    INTO v_result
    FROM eogp.invitation_links link
    JOIN eogp.invitations invitation
      ON invitation.organization_id = link.organization_id
     AND invitation.event_id = link.event_id
     AND invitation.id = link.invitation_id
    JOIN eogp.event_participations participation
      ON participation.organization_id = invitation.organization_id
     AND participation.event_id = invitation.event_id
     AND participation.id = invitation.participation_id
    JOIN eogp.invitation_revisions revision
      ON revision.organization_id = link.organization_id
     AND revision.event_id = link.event_id
     AND revision.invitation_id = link.invitation_id
     AND revision.id = link.invitation_revision_id
    JOIN eogp.events event
      ON event.organization_id = invitation.organization_id
     AND event.id = invitation.event_id
    JOIN eogp.event_schedule_revisions schedule
      ON schedule.organization_id = revision.organization_id
     AND schedule.event_id = revision.event_id
     AND schedule.id = revision.schedule_revision_id
    JOIN eogp.rsvp_policy_revisions policy
      ON policy.organization_id = revision.organization_id
     AND policy.event_id = revision.event_id
     AND policy.id = revision.rsvp_policy_revision_id
   WHERE link.organization_id = v_organization_id
     AND link.id = v_link_id
     AND link.token_sha256 = p_token_sha256
     AND link.revoked_at IS NULL
     AND link.expires_at > clock_timestamp()
     AND invitation.status = 'active'
     AND participation.status = 'eligible'
     AND invitation.current_revision_number = revision.revision_number
     AND revision.issued_at IS NOT NULL
     AND policy.state = 'published'
     AND revision.schedule_revision_id = eogp.current_event_schedule_revision_id(v_organization_id,event.id)
     AND event.status NOT IN ('completed', 'cancelled', 'archived');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest invitation is expired, revoked or unavailable'
      USING ERRCODE = '55000';
  END IF;

  RETURN v_result;
END;
$function$
;

-- Do not offer an already represented event in the existing Registry picker.
CREATE OR REPLACE FUNCTION eogp.list_registry_linkable_events(p_org uuid, p_actor uuid, p_person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_event record;
  v_result jsonb := '[]'::jsonb;
BEGIN
  PERFORM eogp.assert_guest_registry_permission(p_org, p_actor, false);
  IF NOT EXISTS (SELECT 1 FROM eogp.persons WHERE organization_id = p_org AND id = p_person AND status = 'active') THEN
    RAISE EXCEPTION 'active person not found' USING ERRCODE = 'P0002';
  END IF;
  FOR v_event IN
    SELECT e.id, e.title, e.event_code FROM eogp.events e
    JOIN eogp.event_capability_overrides capability
      ON capability.organization_id = e.organization_id AND capability.event_id = e.id
      AND capability.capability_code = 'guest_registry' AND capability.enabled
    WHERE e.organization_id = p_org AND e.status IN ('draft', 'planned', 'scheduled', 'active')
      AND eogp.event_guest_participation_for_identity(p_org,e.id,p_person) IS NULL
    ORDER BY e.updated_at DESC, e.id
  LOOP
    BEGIN
      PERFORM eogp.assert_event_command_permission(p_org, v_event.id, p_actor, 'guest.manage');
      v_result := v_result || jsonb_build_array(jsonb_build_object(
        'eventId', v_event.id, 'title', v_event.title, 'eventCode', v_event.event_code
      ));
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
  RETURN v_result;
END;
$function$
;

-- Guest invitation links and booking action capabilities are distinct actor
-- identities. Preserve the booking FK and every existing actor class; never
-- manufacture a booking capability merely to record a guest RSVP audit.
ALTER TABLE eogp.audit_events ADD COLUMN actor_guest_invitation_link_id uuid;
ALTER TABLE eogp.audit_events ADD CONSTRAINT audit_events_guest_invitation_link_fk
 FOREIGN KEY(organization_id,actor_guest_invitation_link_id) REFERENCES eogp.invitation_links(organization_id,id)
 DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE eogp.audit_events DROP CONSTRAINT audit_events_actor_identity_check;
ALTER TABLE eogp.audit_events ADD CONSTRAINT audit_events_actor_identity_check CHECK(
 (actor_kind='membership' AND actor_organization_id IS NOT NULL AND actor_membership_id IS NOT NULL
  AND actor_service_principal_id IS NULL AND actor_external_capability_id IS NULL AND actor_guest_invitation_link_id IS NULL)
 OR(actor_kind='service_principal' AND actor_organization_id IS NOT NULL AND actor_membership_id IS NULL
  AND actor_service_principal_id IS NOT NULL AND actor_external_capability_id IS NULL AND actor_guest_invitation_link_id IS NULL)
 OR(actor_kind='external_capability' AND actor_organization_id IS NULL AND actor_membership_id IS NULL AND actor_service_principal_id IS NULL
  AND ((actor_external_capability_id IS NOT NULL AND actor_guest_invitation_link_id IS NULL)
    OR(actor_external_capability_id IS NULL AND actor_guest_invitation_link_id IS NOT NULL)))
 OR(actor_kind='system' AND actor_organization_id IS NULL AND actor_membership_id IS NULL
  AND actor_service_principal_id IS NULL AND actor_external_capability_id IS NULL AND actor_guest_invitation_link_id IS NULL)
);

CREATE OR REPLACE FUNCTION eogp.submit_guest_invitation_rsvp(p_token_sha256 text, p_idempotency_key_sha256 text, p_request_sha256 text, p_response text, p_notes_restricted_ciphertext bytea DEFAULT NULL::bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'eogp'
AS $function$
DECLARE
  v_organization_id uuid;
  v_link_id uuid;
  v_participation_id uuid;
  v_link eogp.invitation_links%ROWTYPE;
  v_invitation eogp.invitations%ROWTYPE;
  v_revision eogp.invitation_revisions%ROWTYPE;
  v_policy eogp.rsvp_policy_revisions%ROWTYPE;
  v_schedule_id uuid;
  v_existing_request_sha256 text;
  v_existing_response jsonb;
  v_previous_response text;
  v_sequence_number integer;
  v_response_id uuid;
  v_now timestamptz := clock_timestamp();
  v_result jsonb;
BEGIN
  IF p_token_sha256 IS NULL OR p_token_sha256 !~ '^[0-9a-f]{64}$'
     OR p_idempotency_key_sha256 IS NULL OR p_idempotency_key_sha256 !~ '^[0-9a-f]{64}$'
     OR p_request_sha256 IS NULL OR p_request_sha256 !~ '^[0-9a-f]{64}$'
     OR p_response IS NULL OR p_response NOT IN ('accepted', 'declined', 'tentative') THEN
    RAISE EXCEPTION 'invalid guest RSVP request' USING ERRCODE = '22023';
  END IF;
  IF p_notes_restricted_ciphertext IS NOT NULL
     AND (octet_length(p_notes_restricted_ciphertext) <= 32
          OR substring(p_notes_restricted_ciphertext FROM 1 FOR 4) <> convert_to('ECP1', 'UTF8')) THEN
    RAISE EXCEPTION 'guest RSVP note must use the ECP1 encrypted envelope'
      USING ERRCODE = '22023';
  END IF;

  SELECT lookup.organization_id, lookup.invitation_link_id
    INTO v_organization_id, v_link_id
    FROM eogp.guest_invitation_capability_lookup lookup
   WHERE lookup.token_sha256 = p_token_sha256;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest invitation not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM set_config('app.organization_id', v_organization_id::text, true);

  -- Match issuance/reissue lock order: participation, invitation, then link.
  -- This read discovers the immutable participation identifier only; mutable state
  -- is reloaded under row locks before the capability is accepted.
  SELECT invitation.participation_id
    INTO v_participation_id
    FROM eogp.invitation_links link
    JOIN eogp.invitations invitation
      ON invitation.organization_id = link.organization_id
     AND invitation.event_id = link.event_id
     AND invitation.id = link.invitation_id
   WHERE link.organization_id = v_organization_id
     AND link.id = v_link_id
     AND link.token_sha256 = p_token_sha256;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest invitation not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1
    FROM eogp.event_participations participation
   WHERE participation.organization_id = v_organization_id
     AND participation.id = v_participation_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest participation not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT invitation.*
    INTO v_invitation
    FROM eogp.invitations invitation
   WHERE invitation.organization_id = v_organization_id
     AND invitation.participation_id = v_participation_id
     AND invitation.id = (
       SELECT link.invitation_id
         FROM eogp.invitation_links link
        WHERE link.organization_id = v_organization_id
          AND link.id = v_link_id
          AND link.token_sha256 = p_token_sha256
     )
   FOR UPDATE;
  IF NOT FOUND OR v_invitation.status <> 'active' THEN
    RAISE EXCEPTION 'guest invitation is not active' USING ERRCODE = '55000';
  END IF;

  SELECT link.*
    INTO v_link
    FROM eogp.invitation_links link
   WHERE link.organization_id = v_organization_id
     AND link.id = v_link_id
     AND link.invitation_id = v_invitation.id
     AND link.token_sha256 = p_token_sha256
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest invitation not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_link.revoked_at IS NOT NULL OR v_link.expires_at <= v_now THEN
    RAISE EXCEPTION 'guest invitation is expired or revoked' USING ERRCODE = '55000';
  END IF;

  SELECT revision.*
    INTO v_revision
    FROM eogp.invitation_revisions revision
   WHERE revision.organization_id = v_organization_id
     AND revision.event_id = v_link.event_id
     AND revision.invitation_id = v_link.invitation_id
     AND revision.id = v_link.invitation_revision_id;
  IF NOT FOUND OR v_revision.issued_at IS NULL
     OR v_revision.revision_number <> v_invitation.current_revision_number THEN
    RAISE EXCEPTION 'guest invitation revision is no longer current' USING ERRCODE = '55000';
  END IF;

  SELECT policy.*
    INTO v_policy
    FROM eogp.rsvp_policy_revisions policy
   WHERE policy.organization_id = v_organization_id
     AND policy.event_id = v_revision.event_id
     AND policy.id = v_revision.rsvp_policy_revision_id;
  IF NOT FOUND OR v_policy.state <> 'published'
     OR NOT (v_policy.allowed_responses ? p_response) THEN
    RAISE EXCEPTION 'RSVP response is not allowed by the published policy'
      USING ERRCODE = '55000';
  END IF;

  -- A capability issued for an obsolete schedule or inactive event must not
  -- remain usable after an executed event decision.
  IF NOT EXISTS (
    SELECT 1
      FROM eogp.events event
      JOIN eogp.event_schedule_revisions schedule
        ON schedule.organization_id = event.organization_id
       AND schedule.event_id = event.id
     WHERE event.organization_id = v_organization_id
       AND event.id = v_invitation.event_id
       AND event.status NOT IN ('completed','cancelled','archived')
       AND schedule.id = v_revision.schedule_revision_id
       AND schedule.id = eogp.current_event_schedule_revision_id(v_organization_id,event.id)
  ) OR NOT EXISTS (
    SELECT 1
      FROM eogp.event_participations participation
     WHERE participation.organization_id = v_organization_id
       AND participation.event_id = v_invitation.event_id
       AND participation.id = v_invitation.participation_id
       AND participation.status = 'eligible'
  ) THEN
    RAISE EXCEPTION 'guest invitation capability is no longer valid for the current event state'
      USING ERRCODE = '55000';
  END IF;

  -- Cached responses are replayable only while the bearer capability remains live.
  SELECT record.request_sha256, record.response_body
    INTO v_existing_request_sha256, v_existing_response
    FROM eogp.guest_invitation_rsvp_idempotency record
   WHERE record.organization_id = v_organization_id
     AND record.invitation_link_id = v_link_id
     AND record.idempotency_key_sha256 = p_idempotency_key_sha256
   FOR UPDATE;
  IF FOUND THEN
    IF v_existing_request_sha256 <> p_request_sha256 THEN
      RAISE EXCEPTION 'guest RSVP idempotency key was reused with a different request'
        USING ERRCODE = '55000';
    END IF;
    RETURN jsonb_set(v_existing_response, '{replayed}', 'true'::jsonb, true);
  END IF;

  SELECT response.response
    INTO v_previous_response
    FROM eogp.rsvp_responses response
   WHERE response.organization_id = v_organization_id
     AND response.event_id = v_invitation.event_id
     AND response.participation_id = v_invitation.participation_id
   ORDER BY response.sequence_number DESC
   LIMIT 1;
  IF FOUND AND NOT v_policy.response_change_allowed THEN
    RAISE EXCEPTION 'RSVP changes are not allowed by the published policy'
      USING ERRCODE = '55000';
  END IF;
  IF v_policy.response_deadline IS NOT NULL
     AND v_policy.response_deadline <= v_now
     AND v_previous_response IS NOT NULL
     AND v_policy.late_change_requires_staff THEN
    RAISE EXCEPTION 'late RSVP changes require staff assistance' USING ERRCODE = '55000';
  END IF;

  SELECT COALESCE(max(response.sequence_number), 0) + 1
    INTO v_sequence_number
    FROM eogp.rsvp_responses response
   WHERE response.organization_id = v_organization_id
     AND response.participation_id = v_invitation.participation_id;

  INSERT INTO eogp.rsvp_responses (
    organization_id, event_id, participation_id, invitation_id,
    invitation_revision_id, schedule_revision_id, sequence_number,
    response, source_channel, respondent_kind, received_at, invitation_link_id,
    notes_restricted_ciphertext
  ) VALUES (
    v_organization_id, v_invitation.event_id, v_invitation.participation_id,
    v_invitation.id, v_revision.id, v_revision.schedule_revision_id,
    v_sequence_number, p_response, 'invitation_link', 'guest', v_now, v_link.id,
    p_notes_restricted_ciphertext
  ) RETURNING id INTO v_response_id;

  v_result := jsonb_build_object(
    'invitationId', v_invitation.id,
    'responseId', v_response_id,
    'response', p_response,
    'receivedAt', v_now,
    'replayed', false
  );

  INSERT INTO eogp.guest_invitation_rsvp_idempotency (
    organization_id, invitation_link_id, idempotency_key_sha256,
    request_sha256, response_body
  ) VALUES (
    v_organization_id, v_link.id, p_idempotency_key_sha256,
    p_request_sha256, v_result
  );

  INSERT INTO eogp.audit_events (
    organization_id, actor_guest_invitation_link_id, actor_kind, action, aggregate_type, aggregate_id,
    reason_code, safe_metadata, occurred_at
  ) VALUES (
    v_organization_id, v_link.id, 'external_capability', 'guest.rsvp.submitted',
    'invitation', v_invitation.id, 'guest_submitted_rsvp',
    jsonb_build_object('response', p_response, 'responseId', v_response_id),
    v_now
  );

  RETURN v_result;
END;
$function$
;

-- Retain the old transfer pipeline, with an explicit destination/alias ongoing gate.
CREATE OR REPLACE FUNCTION eogp.guest_registry_merge_impact_without_labels(
  p_org uuid, p_actor uuid, p_source eogp.persons, p_destination eogp.persons
) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, eogp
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
  -- The legacy command cannot bypass the separately reviewed ongoing mode by
  -- selecting an unlinked source and an ongoing destination (including aliases).
  IF EXISTS (
    SELECT 1 FROM eogp.event_participations participation
    JOIN eogp.persons identity ON identity.organization_id=participation.organization_id AND identity.id=participation.person_id
    JOIN eogp.events event ON event.organization_id=participation.organization_id AND event.id=participation.event_id
    WHERE participation.organization_id=p_org AND event.status NOT IN('completed','cancelled','archived')
      AND (identity.id=p_destination.id OR identity.merged_into_person_id=p_destination.id)
  ) THEN
    RETURN jsonb_build_object('blocker','ongoing_event_review_required');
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
      participation.status AS participation_status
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
    IF v_link.status NOT IN ('completed', 'cancelled', 'archived') THEN
      RETURN jsonb_build_object('blocker', 'source_has_linked_records');
    END IF;
    IF EXISTS (
      SELECT 1 FROM eogp.event_participations other
      JOIN eogp.persons person ON person.organization_id = other.organization_id AND person.id = other.person_id
      WHERE other.organization_id = p_org AND other.event_id = v_link.event_id
        AND (other.person_id = p_destination.id OR person.merged_into_person_id = p_destination.id)
    ) THEN
      RETURN jsonb_build_object('blocker', 'event_history_overlap');
    END IF;
    v_count := v_count + 1;
    -- Bind the review to the exact preserved participation references without storing them in audit metadata.
    v_reference := encode(sha256(convert_to(coalesce(v_reference, '') || v_link.id::text, 'UTF8')), 'hex');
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
$function$;
