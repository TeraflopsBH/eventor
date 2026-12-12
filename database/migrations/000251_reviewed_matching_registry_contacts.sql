-- Working ADR0067: preserve both records, exact review and current scoped withdrawal.
-- Published SQL1–250 is unchanged. No table, grant catalogue or data backfill.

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

CREATE OR REPLACE FUNCTION eogp.preview_guest_registry_merge(p_org uuid, p_actor uuid, p_source uuid, p_destination uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, eogp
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
  v_impact := eogp.guest_registry_merge_impact(p_org, p_actor, v_source, v_destination);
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
$function$;

CREATE OR REPLACE FUNCTION eogp.read_guest_registry_contacts(p_org uuid, p_actor uuid, p_person uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_contacts jsonb;
  v_can_manage boolean := true;
  v_can_verify boolean := true;
BEGIN
  PERFORM eogp.assert_guest_contact_permission(p_org, p_actor, false);
  IF NOT EXISTS (SELECT 1 FROM eogp.persons WHERE organization_id = p_org AND id = p_person) THEN
    RAISE EXCEPTION 'person not found' USING ERRCODE = 'P0002';
  END IF;
  BEGIN
    PERFORM eogp.assert_guest_contact_permission(p_org, p_actor, true);
  EXCEPTION WHEN insufficient_privilege THEN v_can_manage := false;
  END;

  BEGIN
    PERFORM eogp.assert_guest_contact_verification_permission(p_org, p_actor);
  EXCEPTION WHEN insufficient_privilege THEN v_can_verify := false;
  END;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'contactId', id, 'kind', contact_kind, 'ciphertext', replace(encode(encrypted_value, 'base64'), E'\n', ''),
    'revision', revision, 'consent', contact_consent, 'primary', is_primary, 'verified', is_verified,
    'matchingCount',matching_count,
    'verification', CASE WHEN verified_at IS NOT NULL THEN
      jsonb_build_object('method', verification_method, 'at', verified_at)
    END
  ) ORDER BY is_primary DESC, created_at, id), '[]'::jsonb)
  INTO v_contacts FROM (
    SELECT contact.*,count(*) OVER(PARTITION BY contact_kind,normalized_value_hash)::integer AS matching_count
    FROM eogp.person_contact_points contact
    WHERE organization_id=p_org AND person_id=p_person AND contact_kind IN ('email','phone')
  ) contacts;

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind,
    action, aggregate_type, aggregate_id
  ) VALUES (p_org, p_org, p_actor, 'membership', 'guest.registry.contacts_viewed', 'person', p_person);
  PERFORM eogp.assert_guest_contact_permission(p_org,p_actor,false);
  RETURN jsonb_build_object('contacts', v_contacts, 'canManage', v_can_manage, 'canVerify', v_can_verify);
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.write_guest_registry_contact(
  p_org uuid, p_actor uuid, p_person uuid, p_contact uuid, p_revision integer,
  p_kind text, p_fingerprint text, p_ciphertext bytea, p_consent text, p_primary boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_person_status text;
  v_contact eogp.person_contact_points%ROWTYPE;
  v_kind text;
  v_withdrawn_ids uuid[];
BEGIN
  PERFORM eogp.assert_guest_contact_permission(p_org, p_actor, true);
  SELECT status INTO v_person_status FROM eogp.persons WHERE organization_id = p_org AND id = p_person FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'P0002'; END IF;
  IF v_person_status <> 'active' THEN RAISE EXCEPTION 'contact profile is not active' USING ERRCODE = '55000'; END IF;
  PERFORM eogp.assert_guest_contact_permission(p_org,p_actor,true);

  IF p_consent IS NULL OR p_consent NOT IN ('unknown', 'permitted', 'restricted', 'withdrawn')
     OR p_primary IS NULL OR (p_primary AND p_consent = 'withdrawn') THEN
    RAISE EXCEPTION 'invalid contact preferences' USING ERRCODE = '22023';
  END IF;

  IF p_contact IS NULL THEN
    IF p_kind IS NULL OR p_kind NOT IN ('email', 'phone')
       OR coalesce(p_fingerprint, '') !~ '^[0-9a-f]{64}$'
       OR p_ciphertext IS NULL OR octet_length(p_ciphertext) NOT BETWEEN 33 AND 2048
       OR substring(p_ciphertext from 1 for 4) <> convert_to('ECP1', 'UTF8') THEN
      RAISE EXCEPTION 'invalid encrypted contact' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM eogp.person_contact_points WHERE organization_id = p_org AND person_id = p_person
        AND contact_kind = p_kind AND normalized_value_hash = p_fingerprint) THEN
      RAISE EXCEPTION 'contact value already exists on this profile' USING ERRCODE = '23505';
    END IF;
    v_kind := p_kind;
  ELSE
    SELECT * INTO v_contact FROM eogp.person_contact_points
    WHERE organization_id = p_org AND person_id = p_person AND id = p_contact
      AND contact_kind IN ('email', 'phone')
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'contact not found' USING ERRCODE = 'P0002'; END IF;
    IF p_revision IS DISTINCT FROM v_contact.revision THEN
      RAISE EXCEPTION 'contact revision conflict' USING ERRCODE = '40001';
    END IF;
    PERFORM 1 FROM eogp.person_contact_points
      WHERE organization_id=p_org AND person_id=p_person AND contact_kind=v_contact.contact_kind
       AND normalized_value_hash=v_contact.normalized_value_hash ORDER BY id FOR UPDATE;
    IF p_consent<>'withdrawn' AND EXISTS(SELECT 1 FROM eogp.person_contact_points sibling
      WHERE sibling.organization_id=p_org AND sibling.person_id=p_person AND sibling.contact_kind=v_contact.contact_kind
       AND sibling.normalized_value_hash=v_contact.normalized_value_hash AND sibling.id<>p_contact
       AND (p_consent IS DISTINCT FROM v_contact.contact_consent OR sibling.contact_consent IS DISTINCT FROM p_consent)) THEN
      RAISE EXCEPTION 'matching contact consent requires separate review' USING ERRCODE='P2511';
    END IF;
    v_kind := v_contact.contact_kind;
  END IF;

  IF p_primary AND EXISTS (
    SELECT 1 FROM eogp.person_contact_points WHERE organization_id = p_org AND person_id = p_person
      AND contact_kind = v_kind AND is_primary AND id IS DISTINCT FROM p_contact
  ) THEN
    RAISE EXCEPTION 'clear the current primary contact first' USING ERRCODE = '55000';
  END IF;

  IF p_contact IS NULL THEN
    INSERT INTO eogp.person_contact_points (
      organization_id, person_id, contact_kind, normalized_value_hash, encrypted_value, is_primary, contact_consent
    ) VALUES (p_org, p_person, v_kind, p_fingerprint, p_ciphertext, p_primary, p_consent) RETURNING * INTO v_contact;
  ELSE
    UPDATE eogp.person_contact_points
    SET contact_consent = p_consent, is_primary = p_primary, revision = revision + 1, updated_at = clock_timestamp()
    WHERE organization_id = p_org AND person_id = p_person AND id = p_contact RETURNING * INTO v_contact;
    IF p_consent='withdrawn' THEN
      WITH changed AS (
        UPDATE eogp.person_contact_points SET contact_consent='withdrawn',is_primary=false,
          revision=revision+1,updated_at=clock_timestamp()
        WHERE organization_id=p_org AND person_id=p_person AND contact_kind=v_kind
         AND normalized_value_hash=v_contact.normalized_value_hash AND id<>p_contact
         AND (contact_consent<>'withdrawn' OR is_primary) RETURNING id
      ) SELECT array_agg(id ORDER BY id) INTO v_withdrawn_ids FROM changed;
    END IF;
  END IF;

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind,
    action, aggregate_type, aggregate_id, safe_metadata
  ) VALUES (
    p_org, p_org, p_actor, 'membership',
    CASE WHEN p_contact IS NULL THEN 'guest.registry.contact_added' ELSE 'guest.registry.contact_preferences_updated' END,
    'person', p_person, jsonb_build_object('contactId', v_contact.id, 'kind', v_kind, 'revision', v_contact.revision,
      'withdrawnMatchingContactIds',CASE WHEN p_consent='withdrawn' THEN to_jsonb(ARRAY[v_contact.id]||coalesce(v_withdrawn_ids,ARRAY[]::uuid[])) ELSE '[]'::jsonb END)
  );
  PERFORM eogp.assert_guest_contact_permission(p_org,p_actor,true);
  RETURN jsonb_build_object('contactId', v_contact.id, 'revision', v_contact.revision);
END;
$function$;

CREATE FUNCTION eogp.commit_guest_registry_merge_without_matching_contact_review(p_org uuid,p_actor uuid,p_source uuid,p_destination uuid,p_source_revision integer,p_destination_revision integer,p_reason text,p_review uuid,p_contact_resolution text,p_reference_resolution text,p_label_resolution text,p_relationship_resolution text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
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
 v_impact:=eogp.guest_registry_merge_impact(p_org,p_actor,v_source,v_destination);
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
 v_result:=eogp.commit_guest_registry_merge_without_relationship_transfer(p_org,p_actor,p_source,p_destination,p_source_revision,p_destination_revision,p_reason,p_review,p_contact_resolution,p_reference_resolution,p_label_resolution);
 INSERT INTO eogp.person_merge_relationship_transfers SELECT p_org,(v_result->>'mergeId')::uuid,id,(v_original->(id::text)->>0)::uuid,(v_original->(id::text)->>1)::uuid,eogp.registry_relationship_state_hash_v1(link) FROM eogp.person_relationships link WHERE organization_id=p_org AND id=ANY(v_ids);
 IF cardinality(v_ids)>0 THEN
  UPDATE eogp.person_merge_records SET resolution=resolution||'{"relationships":"moved_unchanged"}'::jsonb WHERE organization_id=p_org AND id=(v_result->>'mergeId')::uuid;
  UPDATE eogp.persons SET revision=revision+1,updated_at=clock_timestamp() WHERE organization_id=p_org AND id=p_destination;
 END IF;
 RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.commit_guest_registry_merge(p_org uuid,p_actor uuid,p_source uuid,p_destination uuid,p_source_revision integer,p_destination_revision integer,p_reason text,p_review uuid,p_contact_resolution text,p_reference_resolution text,p_label_resolution text,p_relationship_resolution text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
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
 impact:=eogp.guest_registry_merge_impact(p_org,p_actor,source_row,destination_row);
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
 result:=eogp.commit_guest_registry_merge_without_matching_contact_review(p_org,p_actor,p_source,p_destination,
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
$function$;
REVOKE ALL ON FUNCTION eogp.commit_guest_registry_merge_without_matching_contact_review(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.commit_guest_registry_merge(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text)
 FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.commit_guest_registry_merge(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text) TO eventor_runtime;
