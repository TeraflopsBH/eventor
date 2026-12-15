-- ADR0073: explicit current relationship correction. Published strict paths remain unchanged.
CREATE UNIQUE INDEX registry_relationship_restoration_one_effect ON eogp.audit_events(organization_id,aggregate_id)
 WHERE action='guest.registry.relationship_restoration.applied';

CREATE FUNCTION eogp.prepare_current_registry_relationship_restoration(p_org uuid,p_actor uuid,p_merge uuid)
RETURNS eogp.person_merge_records LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE m eogp.person_merge_records;
BEGIN
 PERFORM eogp.assert_guest_registry_merge_restore_permission(p_org,p_actor,p_merge);
 SELECT * INTO m FROM eogp.person_merge_records WHERE organization_id=p_org AND id=p_merge FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'merge not found' USING ERRCODE='P0002';END IF;
 IF m.restored_at IS NOT NULL THEN RAISE EXCEPTION 'merge already restored' USING ERRCODE='55000';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.person_merge_relationship_transfers WHERE organization_id=p_org AND merge_id=p_merge) THEN
  RAISE EXCEPTION 'no transferred relationships to review' USING ERRCODE='P2571';END IF;
 -- Include original related parents in one stable order before journalled rows.
 PERFORM 1 FROM eogp.persons WHERE organization_id=p_org AND id IN(
  SELECT m.source_person_id UNION SELECT m.destination_person_id UNION
  SELECT original_from_person_id FROM eogp.person_merge_relationship_transfers WHERE organization_id=p_org AND merge_id=p_merge UNION
  SELECT original_to_person_id FROM eogp.person_merge_relationship_transfers WHERE organization_id=p_org AND merge_id=p_merge)
 ORDER BY id FOR UPDATE;
 PERFORM 1 FROM eogp.person_relationships WHERE organization_id=p_org AND id IN(
  SELECT relationship_id FROM eogp.person_merge_relationship_transfers WHERE organization_id=p_org AND merge_id=p_merge)
 ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM eogp.person_relationships WHERE organization_id=p_org AND ended_at IS NULL
  AND (from_person_id=m.source_person_id OR to_person_id=m.source_person_id)) THEN
  RAISE EXCEPTION 'merged source has unexpected active relationships' USING ERRCODE='P2571';END IF;
 IF EXISTS(SELECT 1 FROM eogp.person_merge_relationship_transfers t JOIN eogp.person_relationships r
  ON r.organization_id=t.organization_id AND r.id=t.relationship_id WHERE t.organization_id=p_org AND t.merge_id=p_merge
   AND r.ended_at IS NULL AND eogp.registry_relationship_state_hash_v1(r) IS DISTINCT FROM t.transferred_state_sha256) THEN
  RAISE EXCEPTION 'active transferred relationship changed outside the supported lifecycle' USING ERRCODE='P1921';END IF;
 RETURN m;
END;
$$;
CREATE FUNCTION eogp.current_registry_relationship_restoration_state(p_org uuid,p_merge eogp.person_merge_records)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE links jsonb;state_hash text;
BEGIN
 -- Caller holds merge, all ordered original parents and current journalled rows.
 SELECT coalesce(jsonb_agg(jsonb_build_object('relationshipId',t.relationship_id,
  'state',CASE WHEN r.id IS NULL THEN 'missing' WHEN r.ended_at IS NOT NULL THEN 'ended' ELSE 'active' END,
  'kind',r.relationship_kind,'direction',CASE WHEN r.id IS NULL OR (r.from_person_id<>p_merge.destination_person_id AND r.to_person_id<>p_merge.destination_person_id) THEN NULL
   WHEN r.directionality='mutual' THEN 'mutual' WHEN r.from_person_id=p_merge.destination_person_id THEN 'outgoing' ELSE 'incoming' END,
  'relatedPersonId',related.id,'relatedDisplayName',CASE WHEN related.id IS NOT NULL THEN
   coalesce(nullif(related.display_name,''),nullif(related.preferred_name,''),concat_ws(' ',related.first_name,related.last_name)) END,
  'createdAt',r.created_at,'endedAt',r.ended_at,
  '_currentState',CASE WHEN r.id IS NOT NULL THEN eogp.registry_relationship_state_hash_v1(r) END,
  '_expectedState',t.transferred_state_sha256,'_relatedRevision',related.revision,
  '_relatedName',jsonb_build_array(related.first_name,related.last_name,related.display_name,related.preferred_name)) ORDER BY t.relationship_id),'[]'::jsonb)
 INTO links FROM eogp.person_merge_relationship_transfers t
 LEFT JOIN eogp.person_relationships r ON r.organization_id=t.organization_id AND r.id=t.relationship_id
 LEFT JOIN eogp.persons related ON related.organization_id=t.organization_id AND related.id=CASE
  WHEN t.original_from_person_id=p_merge.source_person_id THEN t.original_to_person_id ELSE t.original_from_person_id END
  AND r.id IS NOT NULL AND related.id=CASE WHEN r.from_person_id=p_merge.destination_person_id THEN r.to_person_id
   WHEN r.to_person_id=p_merge.destination_person_id THEN r.from_person_id END
 WHERE t.organization_id=p_org AND t.merge_id=p_merge.id;
 state_hash:=encode(sha256(convert_to(jsonb_build_array(p_merge.id,
  (SELECT jsonb_agg(item-'createdAt'-'endedAt' ORDER BY item->>'relationshipId') FROM jsonb_array_elements(links) item))::text,'UTF8')),'hex');
 RETURN jsonb_build_object('relationships',links,'stateHash',state_hash,
  'endedRelationshipCount',(SELECT count(*) FROM jsonb_array_elements(links) item WHERE item->>'state'='ended'),
  'missingRelationshipCount',(SELECT count(*) FROM jsonb_array_elements(links) item WHERE item->>'state'='missing'));
END;
$$;
CREATE FUNCTION eogp.preview_current_registry_relationship_restoration(p_org uuid,p_actor uuid,p_merge uuid,p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE m eogp.person_merge_records;base jsonb;links jsonb;labels jsonb;
BEGIN
 PERFORM eogp.assert_current_label_restoration_authority(p_org,p_actor,p_merge,p_session);
 m:=eogp.prepare_current_registry_relationship_restoration(p_org,p_actor,p_merge);
 links:=eogp.current_registry_relationship_restoration_state(p_org,m);
 labels:=CASE WHEN EXISTS(SELECT 1 FROM eogp.person_merge_label_transfers WHERE organization_id=p_org AND merge_id=p_merge)
  THEN eogp.current_registry_label_restoration_state(p_org,m)
  ELSE jsonb_build_object('labels','[]'::jsonb,'missingLabelCount',0,'stateHash',encode(sha256(convert_to('no-transferred-labels','UTF8')),'hex')) END;
 base:=eogp.preview_guest_registry_merge_restoration_without_labels(p_org,p_actor,p_merge);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','guest.registry.relationship_restoration.reviewed','person_merge',p_merge,
  jsonb_build_object('reviewId',base->>'reviewId','relationshipStateHash',links->>'stateHash','labelStateHash',labels->>'stateHash'));
 PERFORM eogp.assert_current_label_restoration_authority(p_org,p_actor,p_merge,p_session);
 RETURN base||jsonb_build_object('relationships','[]'::jsonb,'currentLabelReview',true,'currentRelationshipReview',true,
  'labels',coalesce((SELECT jsonb_agg(item-'assignmentFingerprint'-'definitionRetiredAt' ORDER BY item->>'labelId') FROM jsonb_array_elements(labels->'labels') item),'[]'::jsonb),
  'missingLabelCount',labels->'missingLabelCount',
  'currentRelationships',(SELECT jsonb_agg(item-'_currentState'-'_expectedState'-'_relatedRevision'-'_relatedName' ORDER BY item->>'relationshipId') FROM jsonb_array_elements(links->'relationships') item),
  'endedRelationshipCount',links->'endedRelationshipCount','missingRelationshipCount',links->'missingRelationshipCount');
END;
$$;
REVOKE ALL ON FUNCTION eogp.prepare_current_registry_relationship_restoration(uuid,uuid,uuid),
 eogp.current_registry_relationship_restoration_state(uuid,eogp.person_merge_records),
 eogp.preview_current_registry_relationship_restoration(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.preview_current_registry_relationship_restoration(uuid,uuid,uuid,uuid) TO eventor_runtime;

CREATE FUNCTION eogp.restore_current_registry_relationships(p_org uuid,p_actor uuid,p_merge uuid,p_session uuid,p_review uuid,
 p_contacts uuid[],p_references uuid[],p_keep_removed_references boolean,p_labels uuid[],p_keep_removed_labels boolean,
 p_relationships uuid[],p_preserve_ended_missing boolean,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE m eogp.person_merge_records;links jsonb;labels jsonb;retained eogp.audit_events;result jsonb;
 payload_hash text;key_hash text;kept_labels jsonb;removed_labels jsonb;relationship_receipt jsonb;n integer;label_count integer;
BEGIN
 PERFORM eogp.assert_current_label_restoration_authority(p_org,p_actor,p_merge,p_session);
 IF p_review IS NULL OR p_contacts IS NULL OR p_references IS NULL OR p_labels IS NULL OR p_relationships IS NULL
  OR p_keep_removed_references IS NULL OR p_keep_removed_labels IS NULL OR p_preserve_ended_missing IS NULL
  OR coalesce(length(p_key),0) NOT BETWEEN 8 AND 200 OR p_key ~ '[[:cntrl:]]'
  OR array_position(p_contacts,NULL) IS NOT NULL OR array_position(p_references,NULL) IS NOT NULL
  OR array_position(p_labels,NULL) IS NOT NULL OR array_position(p_relationships,NULL) IS NOT NULL
  OR cardinality(p_contacts)<>(SELECT count(DISTINCT x) FROM unnest(p_contacts) x)
  OR cardinality(p_references)<>(SELECT count(DISTINCT x) FROM unnest(p_references) x)
  OR cardinality(p_labels)>100 OR cardinality(p_relationships)>1000
  OR cardinality(p_labels)<>(SELECT count(DISTINCT x) FROM unnest(p_labels) x)
  OR cardinality(p_relationships)<>(SELECT count(DISTINCT x) FROM unnest(p_relationships) x) THEN
  RAISE EXCEPTION 'invalid current relationship restoration choices' USING ERRCODE='22023';END IF;
 key_hash:=encode(sha256(convert_to(p_key,'UTF8')),'hex');
 payload_hash:=encode(sha256(convert_to(jsonb_build_array(p_review,
  (SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM unnest(p_contacts) x),
  (SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM unnest(p_references) x),p_keep_removed_references,
  (SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM unnest(p_labels) x),p_keep_removed_labels,
  (SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM unnest(p_relationships) x),p_preserve_ended_missing)::text,'UTF8')),'hex');
 SELECT * INTO m FROM eogp.person_merge_records WHERE organization_id=p_org AND id=p_merge FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'merge not found' USING ERRCODE='P0002';END IF;
 SELECT * INTO retained FROM eogp.audit_events WHERE organization_id=p_org AND aggregate_id=p_merge AND action='guest.registry.relationship_restoration.applied';
 IF FOUND THEN
  IF retained.actor_membership_id IS DISTINCT FROM p_actor OR retained.safe_metadata->>'keyHash' IS DISTINCT FROM key_hash
   OR retained.safe_metadata->>'payloadHash' IS DISTINCT FROM payload_hash THEN
   RAISE EXCEPTION 'restoration already records different relationship choices' USING ERRCODE='P2572';END IF;
  PERFORM eogp.assert_current_label_restoration_authority(p_org,p_actor,p_merge,p_session);
  RETURN retained.safe_metadata->'receipt';
 END IF;
 m:=eogp.prepare_current_registry_relationship_restoration(p_org,p_actor,p_merge);
 links:=eogp.current_registry_relationship_restoration_state(p_org,m);
 labels:=CASE WHEN EXISTS(SELECT 1 FROM eogp.person_merge_label_transfers WHERE organization_id=p_org AND merge_id=p_merge)
  THEN eogp.current_registry_label_restoration_state(p_org,m)
  ELSE jsonb_build_object('labels','[]'::jsonb,'missingLabelCount',0,'stateHash',encode(sha256(convert_to('no-transferred-labels','UTF8')),'hex')) END;
 IF NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND aggregate_id=p_merge AND actor_membership_id=p_actor
  AND action='guest.registry.relationship_restoration.reviewed' AND safe_metadata @> jsonb_build_object('reviewId',p_review,
   'relationshipStateHash',links->>'stateHash','labelStateHash',labels->>'stateHash')) THEN
  RAISE EXCEPTION 'current relationship restoration review changed' USING ERRCODE='P2571';END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_relationships) chosen(id) WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(links->'relationships') item
  WHERE (item->>'relationshipId')::uuid=chosen.id AND item->>'state'='active'))
  OR (((links->>'endedRelationshipCount')::integer>0 OR (links->>'missingRelationshipCount')::integer>0) AND NOT p_preserve_ended_missing)
  OR EXISTS(SELECT 1 FROM unnest(p_labels) chosen(id) WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(labels->'labels') item
   WHERE (item->>'labelId')::uuid=chosen.id AND NOT (item->>'missing')::boolean))
  OR ((labels->>'missingLabelCount')::integer>0 AND NOT p_keep_removed_labels) THEN
  RAISE EXCEPTION 'select only unchanged active relationships/current labels and acknowledge preserved or removed records' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(item->'labelId' ORDER BY item->>'labelId'),'[]') INTO kept_labels FROM jsonb_array_elements(labels->'labels') item
  WHERE NOT (item->>'missing')::boolean AND NOT ((item->>'labelId')::uuid=ANY(p_labels));
 SELECT coalesce(jsonb_agg(item->'labelId' ORDER BY item->>'labelId'),'[]') INTO removed_labels FROM jsonb_array_elements(labels->'labels') item WHERE (item->>'missing')::boolean;
 SELECT jsonb_build_object('returnedRelationshipIds',to_jsonb(p_relationships),
  'keptRelationshipIds',coalesce(jsonb_agg(item->'relationshipId' ORDER BY item->>'relationshipId') FILTER(WHERE item->>'state'='active' AND NOT ((item->>'relationshipId')::uuid=ANY(p_relationships))),'[]'),
  'endedRelationshipIds',coalesce(jsonb_agg(item->'relationshipId' ORDER BY item->>'relationshipId') FILTER(WHERE item->>'state'='ended'),'[]'),
  'missingRelationshipIds',coalesce(jsonb_agg(item->'relationshipId' ORDER BY item->>'relationshipId') FILTER(WHERE item->>'state'='missing'),'[]'))
 INTO relationship_receipt FROM jsonb_array_elements(links->'relationships') item;
 -- Original184 owns current contact/reference validation and source lifecycle.
 result:=eogp.restore_guest_registry_merge_reviewed_without_labels(p_org,p_actor,p_merge,p_review,p_contacts,p_references,p_keep_removed_references,'return_selected_current_records');
 UPDATE eogp.registry_person_label_assignments SET person_id=m.source_person_id
  WHERE organization_id=p_org AND person_id=m.destination_person_id AND label_id=ANY(p_labels);
 GET DIAGNOSTICS label_count=ROW_COUNT;
 IF label_count<>cardinality(p_labels) THEN RAISE EXCEPTION 'current label assignments changed' USING ERRCODE='P2571';END IF;
 UPDATE eogp.person_relationships r SET from_person_id=t.original_from_person_id,to_person_id=t.original_to_person_id
  FROM eogp.person_merge_relationship_transfers t WHERE t.organization_id=p_org AND t.merge_id=p_merge AND t.relationship_id=ANY(p_relationships)
   AND r.organization_id=t.organization_id AND r.id=t.relationship_id AND r.ended_at IS NULL
   AND eogp.registry_relationship_state_hash_v1(r)=t.transferred_state_sha256;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>cardinality(p_relationships) THEN RAISE EXCEPTION 'current relationship rows changed' USING ERRCODE='P2571';END IF;
 IF n+label_count>0 THEN UPDATE eogp.persons SET revision=revision+1,updated_at=clock_timestamp() WHERE organization_id=p_org AND id=m.destination_person_id;END IF;
 result:=result||jsonb_build_object('labelRestoration',jsonb_build_object('returnedLabelIds',to_jsonb(p_labels),'keptLabelIds',kept_labels,'removedLabelIds',removed_labels),
  'relationshipRestoration',relationship_receipt);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','guest.registry.relationship_restoration.applied','person_merge',p_merge,
  jsonb_build_object('reviewId',p_review,'keyHash',key_hash,'payloadHash',payload_hash,'receipt',result,
   'relationshipStateHash',links->>'stateHash','labelStateHash',labels->>'stateHash'));
 PERFORM eogp.assert_current_label_restoration_authority(p_org,p_actor,p_merge,p_session);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.restore_current_registry_relationships(uuid,uuid,uuid,uuid,uuid,uuid[],uuid[],boolean,uuid[],boolean,uuid[],boolean,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.restore_current_registry_relationships(uuid,uuid,uuid,uuid,uuid,uuid[],uuid[],boolean,uuid[],boolean,uuid[],boolean,text) TO eventor_runtime;


CREATE FUNCTION eogp.list_current_registry_relationship_merge_history(p_org uuid,p_actor uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE result jsonb;entries jsonb;can_read boolean:=true;
BEGIN
 result:=eogp.list_current_registry_merge_history(p_org,p_actor,p_offset);
 BEGIN PERFORM eogp.assert_guest_registry_relationship_permission(p_org,p_actor,true);
 EXCEPTION WHEN insufficient_privilege THEN can_read:=false;END;
 IF NOT can_read THEN RETURN result;END IF;
 SELECT coalesce(jsonb_agg(entry||CASE WHEN a.id IS NOT NULL THEN jsonb_build_object('relationshipRestoration',a.safe_metadata#>'{receipt,relationshipRestoration}',
  'labelRestoration',a.safe_metadata#>'{receipt,labelRestoration}') ELSE '{}'::jsonb END ORDER BY ord),'[]'::jsonb)
 INTO entries FROM jsonb_array_elements(result->'merges') WITH ORDINALITY items(entry,ord)
 LEFT JOIN eogp.audit_events a ON a.organization_id=p_org AND a.aggregate_id=(entry->>'mergeId')::uuid AND a.action='guest.registry.relationship_restoration.applied';
 PERFORM eogp.assert_guest_registry_merge_permission(p_org,p_actor);
 PERFORM eogp.assert_guest_registry_relationship_permission(p_org,p_actor,true);
 RETURN result||jsonb_build_object('merges',entries);
END;
$$;
REVOKE ALL ON FUNCTION eogp.list_current_registry_relationship_merge_history(uuid,uuid,integer) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.list_current_registry_relationship_merge_history(uuid,uuid,integer) TO eventor_runtime;
