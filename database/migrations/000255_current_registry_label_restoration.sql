-- ADR0071: an explicit current-label correction; all strict legacy entry points remain unchanged.
CREATE UNIQUE INDEX registry_label_restoration_one_effect ON eogp.audit_events(organization_id,aggregate_id)
 WHERE action='guest.registry.label_restoration.applied';

CREATE FUNCTION eogp.assert_current_label_restoration_authority(p_org uuid,p_actor uuid,p_merge uuid,p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current restoration actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u,o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active restoration session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active restoration session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL
   AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()) ORDER BY g.id,rp.permission_code FOR SHARE OF g,rp;
 PERFORM eogp.assert_guest_registry_merge_restore_permission(p_org,p_actor,p_merge);
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'restoration session expired while waiting' USING ERRCODE='42501';END IF;
END;
$$;

CREATE FUNCTION eogp.current_registry_label_restoration_state(p_org uuid,p_merge eogp.person_merge_records)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE labels jsonb;state_hash text;
BEGIN
 -- Caller first holds merge, ordered parents and unchanged relationship locks.
 IF p_merge.restored_at IS NOT NULL THEN RAISE EXCEPTION 'merge already restored' USING ERRCODE='55000';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.person_merge_label_transfers WHERE organization_id=p_org AND merge_id=p_merge.id) THEN
  RAISE EXCEPTION 'no transferred labels to review' USING ERRCODE='P2551';END IF;
 IF EXISTS(SELECT 1 FROM eogp.registry_person_label_assignments WHERE organization_id=p_org AND person_id=p_merge.source_person_id) THEN
  RAISE EXCEPTION 'merged source has unexpected labels' USING ERRCODE='P2551';END IF;
 PERFORM 1 FROM eogp.registry_labels WHERE organization_id=p_org AND id IN(
  SELECT label_id FROM eogp.person_merge_label_transfers WHERE organization_id=p_org AND merge_id=p_merge.id) ORDER BY id FOR SHARE;
 PERFORM 1 FROM eogp.registry_person_label_assignments WHERE organization_id=p_org AND person_id=p_merge.destination_person_id
  AND label_id IN(SELECT label_id FROM eogp.person_merge_label_transfers WHERE organization_id=p_org AND merge_id=p_merge.id)
  ORDER BY label_id FOR UPDATE;
 SELECT coalesce(jsonb_agg(jsonb_build_object('labelId',t.label_id,'label',l.label,'retired',l.retired_at IS NOT NULL,
  'missing',a.label_id IS NULL,'changed',a.label_id IS NULL OR eogp.guest_registry_label_assignment_hash_v1(a) IS DISTINCT FROM t.transferred_state_sha256,
  'assignedAt',a.added_at,'assignmentFingerprint',CASE WHEN a.label_id IS NOT NULL THEN eogp.guest_registry_label_assignment_hash_v1(a) END,
  'definitionRetiredAt',extract(epoch from l.retired_at)) ORDER BY t.label_id),'[]'::jsonb) INTO labels
 FROM eogp.person_merge_label_transfers t JOIN eogp.registry_labels l ON l.organization_id=t.organization_id AND l.id=t.label_id
 LEFT JOIN eogp.registry_person_label_assignments a ON a.organization_id=t.organization_id AND a.label_id=t.label_id AND a.person_id=p_merge.destination_person_id
 WHERE t.organization_id=p_org AND t.merge_id=p_merge.id;
 -- Display timestamps follow the SQL session; review evidence uses only canonical epoch-based fingerprints.
 state_hash:=encode(sha256(convert_to(jsonb_build_array(p_merge.id,
  (SELECT jsonb_agg(item-'assignedAt' ORDER BY item->>'labelId') FROM jsonb_array_elements(labels) item))::text,'UTF8')),'hex');
 RETURN jsonb_build_object('labels',labels,'stateHash',state_hash,'missingLabelCount',
  (SELECT count(*) FROM jsonb_array_elements(labels) item WHERE (item->>'missing')::boolean));
END;
$$;
REVOKE ALL ON FUNCTION eogp.current_registry_label_restoration_state(uuid,eogp.person_merge_records) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.preview_current_registry_label_restoration(p_org uuid,p_actor uuid,p_merge uuid,p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE m eogp.person_merge_records;base jsonb;labels jsonb;links jsonb;
BEGIN
 PERFORM eogp.assert_current_label_restoration_authority(p_org,p_actor,p_merge,p_session);
 m:=eogp.prepare_registry_merge_relationship_restore(p_org,p_actor,p_merge);
 labels:=eogp.current_registry_label_restoration_state(p_org,m);
 -- The private predecessor is the original reviewed current contact/reference owner (184).
 base:=eogp.preview_guest_registry_merge_restoration_without_labels(p_org,p_actor,p_merge);
 SELECT coalesce(jsonb_agg(item),'[]'::jsonb) INTO links FROM jsonb_array_elements(
  CASE WHEN EXISTS(SELECT 1 FROM eogp.person_merge_relationship_transfers WHERE organization_id=p_org AND merge_id=p_merge)
   THEN eogp.read_guest_registry_relationships(p_org,p_actor,m.destination_person_id)->'relationships' ELSE '[]'::jsonb END) item
 WHERE EXISTS(SELECT 1 FROM eogp.person_merge_relationship_transfers WHERE organization_id=p_org AND merge_id=p_merge AND relationship_id=(item->>'relationshipId')::uuid);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','guest.registry.label_restoration.reviewed','person_merge',p_merge,
  jsonb_build_object('reviewId',base->>'reviewId','labelStateHash',labels->>'stateHash','missingLabelCount',labels->'missingLabelCount'));
 PERFORM eogp.assert_current_label_restoration_authority(p_org,p_actor,p_merge,p_session);
 RETURN base||jsonb_build_object('labels',(SELECT jsonb_agg(item-'assignmentFingerprint'-'definitionRetiredAt') FROM jsonb_array_elements(labels->'labels') item),
  'relationships',links,'currentLabelReview',true,'missingLabelCount',labels->'missingLabelCount');
END;
$$;

CREATE FUNCTION eogp.restore_current_registry_labels(p_org uuid,p_actor uuid,p_merge uuid,p_session uuid,p_review uuid,
 p_contacts uuid[],p_references uuid[],p_keep_removed_references boolean,p_labels uuid[],p_keep_removed_labels boolean,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE m eogp.person_merge_records;labels jsonb;retained eogp.audit_events;result jsonb;payload_hash text;key_hash text;kept jsonb;removed jsonb;n integer;
BEGIN
 PERFORM eogp.assert_current_label_restoration_authority(p_org,p_actor,p_merge,p_session);
 IF p_review IS NULL OR p_contacts IS NULL OR p_references IS NULL OR p_labels IS NULL OR p_keep_removed_labels IS NULL
  OR p_keep_removed_references IS NULL OR p_key IS NULL OR length(p_key) NOT BETWEEN 8 AND 200
  OR array_position(p_labels,NULL) IS NOT NULL OR cardinality(p_labels)<>(SELECT count(DISTINCT id) FROM unnest(p_labels) id)
  OR cardinality(p_labels)>100 THEN RAISE EXCEPTION 'invalid label restoration choices' USING ERRCODE='22023';END IF;
 key_hash:=encode(sha256(convert_to(p_key,'UTF8')),'hex');
 payload_hash:=encode(sha256(convert_to(jsonb_build_array(p_review,
  (SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM unnest(p_contacts) x),
  (SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM unnest(p_references) x),p_keep_removed_references,
  (SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM unnest(p_labels) x),p_keep_removed_labels)::text,'UTF8')),'hex');
 SELECT * INTO m FROM eogp.person_merge_records WHERE organization_id=p_org AND id=p_merge FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'merge not found' USING ERRCODE='P0002';END IF;
 SELECT * INTO retained FROM eogp.audit_events WHERE organization_id=p_org AND aggregate_id=p_merge AND action='guest.registry.label_restoration.applied';
 IF FOUND THEN
  IF retained.actor_membership_id IS DISTINCT FROM p_actor OR retained.safe_metadata->>'keyHash' IS DISTINCT FROM key_hash
   OR retained.safe_metadata->>'payloadHash' IS DISTINCT FROM payload_hash THEN
   RAISE EXCEPTION 'restoration already records different choices' USING ERRCODE='P2552';END IF;
  PERFORM eogp.assert_current_label_restoration_authority(p_org,p_actor,p_merge,p_session);
  RETURN retained.safe_metadata->'receipt';
 END IF;
 m:=eogp.prepare_registry_merge_relationship_restore(p_org,p_actor,p_merge);
 labels:=eogp.current_registry_label_restoration_state(p_org,m);
 IF NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND aggregate_id=p_merge
  AND actor_membership_id=p_actor AND action='guest.registry.label_restoration.reviewed'
  AND safe_metadata @> jsonb_build_object('reviewId',p_review,'labelStateHash',labels->>'stateHash')) THEN
  RAISE EXCEPTION 'current label restoration review changed' USING ERRCODE='P2551';END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_labels) chosen(id) WHERE NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(labels->'labels') item WHERE (item->>'labelId')::uuid=chosen.id AND NOT (item->>'missing')::boolean))
  OR ((labels->>'missingLabelCount')::integer>0 AND NOT p_keep_removed_labels) THEN
  RAISE EXCEPTION 'select only existing current labels and acknowledge removed labels' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(item->'labelId'),'[]') INTO kept FROM jsonb_array_elements(labels->'labels') item
  WHERE NOT (item->>'missing')::boolean AND NOT ((item->>'labelId')::uuid=ANY(p_labels));
 SELECT coalesce(jsonb_agg(item->'labelId'),'[]') INTO removed FROM jsonb_array_elements(labels->'labels') item WHERE (item->>'missing')::boolean;
 -- Full current-record review validation and immutable correction evidence remain in the canonical predecessor.
 result:=eogp.restore_guest_registry_merge_reviewed_without_labels(p_org,p_actor,p_merge,p_review,p_contacts,p_references,p_keep_removed_references,'return_selected_current_records');
 UPDATE eogp.registry_person_label_assignments SET person_id=m.source_person_id
  WHERE organization_id=p_org AND person_id=m.destination_person_id AND label_id=ANY(p_labels);
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>cardinality(p_labels) THEN RAISE EXCEPTION 'current label assignments changed' USING ERRCODE='P2551';END IF;
 IF n>0 THEN UPDATE eogp.persons SET revision=revision+1,updated_at=clock_timestamp() WHERE organization_id=p_org AND id=m.destination_person_id;END IF;
 PERFORM eogp.return_registry_merge_relationships(p_org,m);
 result:=result||jsonb_build_object('labelRestoration',jsonb_build_object('returnedLabelIds',to_jsonb(p_labels),'keptLabelIds',kept,'removedLabelIds',removed));
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','guest.registry.label_restoration.applied','person_merge',p_merge,
  jsonb_build_object('reviewId',p_review,'keyHash',key_hash,'payloadHash',payload_hash,'receipt',result,'labelStateHash',labels->>'stateHash'));
 PERFORM eogp.assert_current_label_restoration_authority(p_org,p_actor,p_merge,p_session);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_current_label_restoration_authority(uuid,uuid,uuid,uuid),
 eogp.preview_current_registry_label_restoration(uuid,uuid,uuid,uuid),
 eogp.restore_current_registry_labels(uuid,uuid,uuid,uuid,uuid,uuid[],uuid[],boolean,uuid[],boolean,text) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_current_label_restoration_authority(uuid,uuid,uuid,uuid),
 eogp.preview_current_registry_label_restoration(uuid,uuid,uuid,uuid),
 eogp.restore_current_registry_labels(uuid,uuid,uuid,uuid,uuid,uuid[],uuid[],boolean,uuid[],boolean,text) TO eventor_runtime;

CREATE FUNCTION eogp.list_current_registry_merge_history(p_org uuid,p_actor uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE result jsonb;entries jsonb;
BEGIN
 result:=eogp.list_guest_registry_merges(p_org,p_actor,p_offset);
 SELECT coalesce(jsonb_agg(entry||CASE WHEN a.id IS NOT NULL THEN jsonb_build_object('labelRestoration',a.safe_metadata#>'{receipt,labelRestoration}') ELSE '{}'::jsonb END ORDER BY ord),'[]'::jsonb)
 INTO entries FROM jsonb_array_elements(result->'merges') WITH ORDINALITY items(entry,ord)
 LEFT JOIN eogp.audit_events a ON a.organization_id=p_org AND a.aggregate_id=(entry->>'mergeId')::uuid AND a.action='guest.registry.label_restoration.applied';
 PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
 RETURN result||jsonb_build_object('merges',entries);
END;
$$;
REVOKE ALL ON FUNCTION eogp.list_current_registry_merge_history(uuid,uuid,integer) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.list_current_registry_merge_history(uuid,uuid,integer) TO eventor_runtime;
