-- ADR0070. Published SQL1–253 is unchanged. No new table, role assignment or catalogue option.

CREATE FUNCTION eogp.commit_guest_import_without_categories_v1(
  p_org uuid, p_event uuid, p_actor uuid, p_batch uuid, p_rows jsonb, p_reuses jsonb, p_distinct_rows integer[],
  p_updates jsonb, p_reference_creations jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, eogp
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
      SELECT id INTO v_participation FROM eogp.event_participations
      WHERE organization_id = p_org AND event_id = p_event AND person_id = v_person;
    ELSE
      IF NOT v_input."rowNumber" = ANY(v_distinct_rows)
        AND EXISTS (SELECT 1 FROM eogp.persons WHERE organization_id = p_org AND status = 'active'
          AND lower(first_name) = lower(v_input.names->>'firstName')
          AND lower(last_name) = lower(v_input.names->>'lastName')) THEN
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
    IF EXISTS (SELECT 1 FROM eogp.event_participations WHERE organization_id = p_org AND event_id = p_event
        AND person_id = v_input."personId") THEN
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
$function$;

CREATE FUNCTION eogp.read_guest_import_without_categories_v1(p_org uuid, p_event uuid, p_actor uuid, p_batch uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, eogp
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
        EXISTS (SELECT 1 FROM eogp.event_participations p
          WHERE p.organization_id = p_org AND p.event_id = p_event AND p.person_id = person.id) AS on_event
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
$function$;

REVOKE ALL ON FUNCTION eogp.commit_guest_import_without_categories_v1(uuid,uuid,uuid,uuid,jsonb,jsonb,integer[],jsonb,jsonb),
 eogp.read_guest_import_without_categories_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_category_import_actor(p_org uuid,p_event uuid,p_actor uuid,p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current category import actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u,o;
 IF NOT FOUND THEN RAISE EXCEPTION 'current category import session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'current category import session required' USING ERRCODE='42501';END IF;
 -- Retain the existing import permission semantics, including existing managed
 -- access. Stabilize current grant/permission evidence across the final check.
 PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL
   AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
  ORDER BY g.id,rp.permission_code FOR SHARE OF g,rp;
 PERFORM eogp.assert_guest_import_permission(p_org,p_event,p_actor);
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'category import session expired while waiting' USING ERRCODE='42501';END IF;
END;
$$;

CREATE FUNCTION eogp.assert_guest_import_category_session(p_org uuid,p_event uuid,p_actor uuid,p_batch uuid,p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE snapshot jsonb;
BEGIN
 IF p_batch IS NOT NULL THEN
  PERFORM eogp.assert_guest_import_batch_permission(p_org,p_event,p_actor,p_batch);
  SELECT mapping_snapshot->'categoryImport' INTO snapshot FROM eogp.guest_import_batches
   WHERE organization_id=p_org AND event_id=p_event AND id=p_batch;
  IF snapshot IS NULL THEN RETURN;END IF;
  IF jsonb_typeof(snapshot) IS DISTINCT FROM 'object' OR snapshot->'version' IS DISTINCT FROM '1'::jsonb
   OR jsonb_typeof(snapshot->'assignments') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'unsupported category import snapshot' USING ERRCODE='P2543';END IF;
 END IF;
 PERFORM eogp.assert_category_import_actor(p_org,p_event,p_actor,p_session);
 PERFORM set_config('app.category_import_session_id',p_session::text,true);
END;
$$;

CREATE FUNCTION eogp.prepare_category_guest_import_preview(p_org uuid,p_event uuid,p_actor uuid,p_source_hash text,p_rows jsonb,
 p_mapping jsonb,p_sheet integer,p_header integer,p_reference_source text,p_reference_column integer,p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prepared jsonb; batch uuid; item jsonb; category eogp.event_guest_categories; v_category_code text; v_row_number integer;
 assignments jsonb:='[]'; diagnostic text; column_number integer;
BEGIN
 PERFORM eogp.assert_category_import_actor(p_org,p_event,p_actor,p_session);
 IF jsonb_typeof(p_mapping) IS DISTINCT FROM 'object' OR jsonb_typeof(p_mapping->'categoryCode') IS DISTINCT FROM 'number'
  OR p_mapping->>'categoryCode' !~ '^[0-9]{1,2}$' THEN RAISE EXCEPTION 'invalid category column' USING ERRCODE='22023';END IF;
 column_number:=(p_mapping->>'categoryCode')::integer;
 IF column_number NOT BETWEEN 1 AND 64 OR column_number=p_reference_column
  OR EXISTS(SELECT 1 FROM jsonb_each(p_mapping-'categoryCode') c WHERE c.value=to_jsonb(column_number)) THEN
  RAISE EXCEPTION 'select a distinct category column' USING ERRCODE='22023';END IF;
 IF p_reference_source IS NOT NULL THEN
  prepared:=eogp.prepare_reference_guest_import_preview(p_org,p_event,p_actor,p_source_hash,p_rows,p_mapping-'categoryCode',
   p_sheet,p_header,p_reference_source,p_reference_column);
 ELSE
  IF p_reference_column IS NOT NULL THEN RAISE EXCEPTION 'reference source required' USING ERRCODE='22023';END IF;
  prepared:=eogp.prepare_mapped_guest_import_preview(p_org,p_event,p_actor,p_source_hash,p_rows,p_mapping-'categoryCode',p_sheet,p_header);
 END IF;
 batch:=(prepared->>'batchId')::uuid;
 FOR item IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
  v_row_number:=(item->>'rowNumber')::integer;category:=NULL;diagnostic:=NULL;
  IF NOT(item ? 'categoryCode') OR jsonb_typeof(item->'categoryCode') NOT IN ('string','null') THEN
   RAISE EXCEPTION 'typed category source required' USING ERRCODE='22023';END IF;
  v_category_code:=nullif(btrim(item->>'categoryCode'),'');
  IF v_category_code IS NOT NULL THEN
   IF v_category_code !~ '^[A-Z0-9][A-Z0-9_-]{0,39}$' THEN diagnostic:='category_invalid';
   ELSE
    SELECT * INTO category FROM eogp.event_guest_categories
     WHERE organization_id=p_org AND event_id=p_event AND event_guest_categories.code=v_category_code FOR SHARE;
    IF NOT FOUND THEN diagnostic:='category_unknown';
    ELSIF category.retired_at IS NOT NULL THEN diagnostic:='category_retired';END IF;
   END IF;
  END IF;
  IF diagnostic IS NOT NULL THEN
   UPDATE eogp.guest_import_rows SET validation_errors=validation_errors||jsonb_build_array(diagnostic)
    WHERE organization_id=p_org AND event_id=p_event AND batch_id=batch AND guest_import_rows.row_number=v_row_number;
  END IF;
  assignments:=assignments||jsonb_build_array(jsonb_build_object('rowNumber',v_row_number,
   'category',CASE WHEN category.id IS NOT NULL AND diagnostic IS NULL THEN
    jsonb_build_object('categoryId',category.id,'code',category.code,'label',category.label) END));
 END LOOP;
 UPDATE eogp.guest_import_batches SET mapping_snapshot=mapping_snapshot||jsonb_build_object('columnsByField',p_mapping,
  'categoryImport',jsonb_build_object('version',1,'assignments',assignments))
  WHERE organization_id=p_org AND event_id=p_event AND id=batch;
 PERFORM eogp.assert_guest_import_category_session(p_org,p_event,p_actor,batch,p_session);
 RETURN prepared;
END;
$$;

-- Preserve public identities: existing cached compatibility calls still enter
-- these guards instead of retaining a reference to a renamed permissive body.
CREATE OR REPLACE FUNCTION eogp.read_guest_import_preview(p_org uuid,p_event uuid,p_actor uuid,p_batch uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE snapshot jsonb; result jsonb; rows jsonb; sid uuid:=nullif(current_setting('app.category_import_session_id',true),'')::uuid;
BEGIN
 PERFORM eogp.assert_guest_import_category_session(p_org,p_event,p_actor,p_batch,sid);
 result:=eogp.read_guest_import_without_categories_v1(p_org,p_event,p_actor,p_batch);
 SELECT mapping_snapshot->'categoryImport' INTO snapshot FROM eogp.guest_import_batches
  WHERE organization_id=p_org AND event_id=p_event AND id=p_batch;
 IF snapshot IS NULL THEN RETURN result;END IF;
 SELECT coalesce(jsonb_agg(r.value||jsonb_build_object('category',a.value->'category') ORDER BY (r.value->>'rowNumber')::integer),'[]')
  INTO rows FROM jsonb_array_elements(result->'rows') r
  JOIN jsonb_array_elements(snapshot->'assignments') a ON a.value->'rowNumber'=r.value->'rowNumber';
 IF jsonb_array_length(rows)<>jsonb_array_length(result->'rows') THEN
  RAISE EXCEPTION 'category preview snapshot changed' USING ERRCODE='P2543';END IF;
 PERFORM eogp.assert_guest_import_category_session(p_org,p_event,p_actor,p_batch,sid);
 RETURN result||jsonb_build_object('rows',rows,'categoryMapping',true);
END;
$$;
CREATE FUNCTION eogp.read_guest_import_preview(p_org uuid,p_event uuid,p_actor uuid,p_batch uuid,p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM set_config('app.category_import_session_id',coalesce(p_session::text,''),true);
 RETURN eogp.read_guest_import_preview(p_org,p_event,p_actor,p_batch);
END;
$$;

CREATE OR REPLACE FUNCTION eogp.commit_reviewed_guest_import(p_org uuid,p_event uuid,p_actor uuid,p_batch uuid,p_rows jsonb,
 p_reuses jsonb,p_distinct_rows integer[],p_updates jsonb,p_reference_creations jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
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
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_updates) u JOIN eogp.event_participations p
    ON p.organization_id=p_org AND p.event_id=p_event AND p.person_id=(u.value->>'personId')::uuid
    WHERE u.value->'rowNumber'=item->'rowNumber') THEN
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
$$;

REVOKE ALL ON FUNCTION eogp.assert_category_import_actor(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.assert_guest_import_category_session(uuid,uuid,uuid,uuid,uuid),
 eogp.prepare_category_guest_import_preview(uuid,uuid,uuid,text,jsonb,jsonb,integer,integer,text,integer,uuid),
 eogp.read_guest_import_preview(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_guest_import_category_session(uuid,uuid,uuid,uuid,uuid),
 eogp.prepare_category_guest_import_preview(uuid,uuid,uuid,text,jsonb,jsonb,integer,integer,text,integer,uuid),
 eogp.read_guest_import_preview(uuid,uuid,uuid,uuid,uuid) TO eventor_runtime;
