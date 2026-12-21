-- ADR0083: versioned explicit native-layout capacity judgments and retained receipts.
CREATE TABLE eogp.venue_capacity_confirmations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 venue_id uuid NOT NULL,
 space_id uuid NOT NULL,
 revision_id uuid NOT NULL,
 capacity_version integer NOT NULL CHECK(capacity_version>0),
 previous_confirmation_id uuid,
 source_content_sha256 text NOT NULL CHECK(source_content_sha256 ~ '^[a-f0-9]{64}$'),
 capacity_document jsonb NOT NULL CHECK(jsonb_typeof(capacity_document)='object'),
 capacity_sha256 text NOT NULL CHECK(capacity_sha256 ~ '^[a-f0-9]{64}$'),
 confirmed_by_membership_id uuid NOT NULL,
 reviewer_name_snapshot text NOT NULL,
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 command_id uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 UNIQUE(organization_id,id), UNIQUE(organization_id,revision_id,id),
 UNIQUE(organization_id,revision_id,capacity_version), UNIQUE(organization_id,command_id),
 FOREIGN KEY(organization_id,venue_id,space_id) REFERENCES eogp.venue_spaces(organization_id,venue_id,id),
 FOREIGN KEY(organization_id,space_id,revision_id) REFERENCES eogp.venue_space_revisions(organization_id,venue_space_id,id),
 FOREIGN KEY(organization_id,revision_id,previous_confirmation_id) REFERENCES eogp.venue_capacity_confirmations(organization_id,revision_id,id),
 FOREIGN KEY(organization_id,confirmed_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 CHECK((capacity_version=1)=(previous_confirmation_id IS NULL))
);
CREATE TABLE eogp.venue_capacity_reviews (
 organization_id uuid NOT NULL,
 revision_id uuid NOT NULL,
 session_id uuid NOT NULL REFERENCES eogp.user_sessions(id) ON DELETE CASCADE,
 actor_membership_id uuid NOT NULL,
 review_id uuid NOT NULL DEFAULT gen_random_uuid(),
 expected_confirmation_id uuid,
 source_content_sha256 text NOT NULL CHECK(source_content_sha256 ~ '^[a-f0-9]{64}$'),
 document_sha256 text NOT NULL CHECK(document_sha256 ~ '^[a-f0-9]{64}$'),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,revision_id,session_id), UNIQUE(organization_id,review_id),
 FOREIGN KEY(organization_id,revision_id) REFERENCES eogp.venue_space_revisions(organization_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,revision_id,expected_confirmation_id) REFERENCES eogp.venue_capacity_confirmations(organization_id,revision_id,id)
);
ALTER TABLE eogp.venue_capacity_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.venue_capacity_confirmations FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.venue_capacity_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.venue_capacity_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_venue_capacity ON eogp.venue_capacity_confirmations
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY tenant_venue_capacity_review ON eogp.venue_capacity_reviews
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.venue_capacity_confirmations,eogp.venue_capacity_reviews FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER venue_capacity_confirmation_append_only BEFORE UPDATE OR DELETE ON eogp.venue_capacity_confirmations
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

CREATE FUNCTION eogp.validate_venue_capacity_document(p_doc jsonb,p_native jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE item jsonb; object_uuid uuid; parent_uuid uuid; object_kind text; ids uuid[]:='{}';
 limits jsonb:='[]'; current_uuid uuid; seen uuid[]; next_parent text;
BEGIN
 IF jsonb_typeof(p_doc) IS DISTINCT FROM 'object' OR NOT(p_doc ?& ARRAY['schemaVersion','overallCapacity','sourceReference','overlapTreatment','limits'])
  OR (SELECT count(*) FROM jsonb_object_keys(p_doc))<>5 OR p_doc->'schemaVersion' IS DISTINCT FROM '1'::jsonb
  OR jsonb_typeof(p_doc->'overallCapacity') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'invalid explicit capacity document' USING ERRCODE='22023';END IF;
 IF (p_doc->>'overallCapacity')::numeric NOT BETWEEN 0 AND 1000000 OR trunc((p_doc->>'overallCapacity')::numeric)<>(p_doc->>'overallCapacity')::numeric THEN
  RAISE EXCEPTION 'explicit whole capacity required' USING ERRCODE='22023';END IF;
 FOREACH next_parent IN ARRAY ARRAY['sourceReference','overlapTreatment'] LOOP
  IF jsonb_typeof(p_doc->next_parent) IS DISTINCT FROM 'string' OR length(btrim(p_doc->>next_parent))<2
   OR length(p_doc->>next_parent)>2000 OR (p_doc->>next_parent) ~ '[[:cntrl:]]' THEN
   RAISE EXCEPTION 'capacity source evidence and overlap treatment required' USING ERRCODE='22023';END IF;
 END LOOP;
 IF jsonb_typeof(p_doc->'limits') IS DISTINCT FROM 'array' OR jsonb_array_length(p_doc->'limits')>1000 THEN
  RAISE EXCEPTION 'bounded explicit capacity limits required' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_doc->'limits') LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT(item ?& ARRAY['objectId','capacity','includedInObjectId'])
   OR (SELECT count(*) FROM jsonb_object_keys(item))<>3 OR jsonb_typeof(item->'objectId') IS DISTINCT FROM 'string'
   OR item->>'objectId' !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR jsonb_typeof(item->'capacity') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'invalid capacity object limit' USING ERRCODE='22023';END IF;
  object_uuid:=(item->>'objectId')::uuid;
  IF object_uuid=ANY(ids) THEN RAISE EXCEPTION 'duplicate capacity object' USING ERRCODE='22023';END IF;
  ids:=array_append(ids,object_uuid);
  IF (item->>'capacity')::numeric NOT BETWEEN 0 AND 1000000 OR trunc((item->>'capacity')::numeric)<>(item->>'capacity')::numeric THEN
   RAISE EXCEPTION 'explicit whole object capacity required' USING ERRCODE='22023';END IF;
  SELECT value->>'kind' INTO object_kind FROM jsonb_array_elements(p_native->'objects') WHERE value->>'id'=object_uuid::text;
  IF object_kind IS NULL OR object_kind NOT IN('region','row','row_segment','table','seat','floor_position','capacity_pool')
   OR (object_kind IN('seat','floor_position') AND (item->>'capacity')::numeric<>1) THEN
   RAISE EXCEPTION 'capacity requires an eligible exact-plan object; individual positions have capacity one' USING ERRCODE='22023';END IF;
  parent_uuid:=NULL;
  IF item->'includedInObjectId' IS DISTINCT FROM 'null'::jsonb THEN
   IF jsonb_typeof(item->'includedInObjectId') IS DISTINCT FROM 'string' OR item->>'includedInObjectId' !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN
    RAISE EXCEPTION 'invalid included capacity object' USING ERRCODE='22023';END IF;
   parent_uuid:=(item->>'includedInObjectId')::uuid;
  END IF;
  limits:=limits||jsonb_build_array(jsonb_build_object('objectId',object_uuid,'capacity',(item->>'capacity')::integer,'includedInObjectId',parent_uuid));
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(limits) LOOP
  seen:=ARRAY[(item->>'objectId')::uuid];next_parent:=item->>'includedInObjectId';
  WHILE next_parent IS NOT NULL LOOP
   current_uuid:=next_parent::uuid;
   IF current_uuid=ANY(seen) OR NOT(current_uuid=ANY(ids)) THEN RAISE EXCEPTION 'capacity inclusion cycle or absent parent' USING ERRCODE='22023';END IF;
   seen:=array_append(seen,current_uuid);
   SELECT value->>'includedInObjectId' INTO next_parent FROM jsonb_array_elements(limits) WHERE value->>'objectId'=current_uuid::text;
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('schemaVersion',1,'overallCapacity',(p_doc->>'overallCapacity')::integer,
  'sourceReference',p_doc->>'sourceReference','overlapTreatment',p_doc->>'overlapTreatment','limits',limits);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
 RAISE EXCEPTION 'invalid capacity value' USING ERRCODE='22023';
END;
$$;

CREATE FUNCTION eogp.read_venue_capacity_source(p_org uuid,p_actor uuid,p_session uuid,p_revision uuid,p_write boolean,p_active boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE source record; current_hash text;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,p_write,true);
 SELECT r.geometry,r.semantic_snapshot,r.content_sha256,r.published_at,s.venue_id,s.id space_id INTO source
 FROM eogp.venue_space_revisions r JOIN eogp.venue_spaces s ON s.organization_id=r.organization_id AND s.id=r.venue_space_id
 JOIN eogp.venue_layout_edits n ON n.organization_id=r.organization_id AND n.revision_id=r.id
 WHERE r.organization_id=p_org AND r.id=p_revision FOR SHARE OF r,s,n;
 IF NOT FOUND THEN RAISE EXCEPTION 'native capacity source unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,source.venue_id,source.space_id,p_write,p_active);
 IF source.published_at IS NULL THEN RAISE EXCEPTION 'capacity confirmation needs a published native plan' USING ERRCODE='P2661';END IF;
 PERFORM eogp.assert_native_venue_graph(p_org,p_revision,source.geometry);
 current_hash:=encode(sha256(convert_to(jsonb_build_object('geometry',source.geometry,'semanticSnapshot',source.semantic_snapshot)::text,'UTF8')),'hex');
 IF current_hash<>source.content_sha256 THEN RAISE EXCEPTION 'capacity source changed' USING ERRCODE='P2661';END IF;
 RETURN jsonb_build_object('venueId',source.venue_id,'spaceId',source.space_id,'sourceHash',current_hash,'document',source.geometry,
  'venueName',source.semantic_snapshot->>'venueName','spaceName',source.semantic_snapshot->>'spaceName');
END;
$$;

CREATE FUNCTION eogp.review_venue_capacity(p_org uuid,p_actor uuid,p_session uuid,p_revision uuid,p_expected uuid,p_document jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE source jsonb; doc jsonb; current_id uuid; review_uuid uuid:=gen_random_uuid(); expected_fingerprint text; doc_hash text;
BEGIN
 source:=eogp.read_venue_capacity_source(p_org,p_actor,p_session,p_revision,true,true);
 doc:=eogp.validate_venue_capacity_document(p_document,source->'document');
 SELECT id INTO current_id FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND revision_id=p_revision ORDER BY capacity_version DESC LIMIT 1;
 IF current_id IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'capacity confirmation changed; reload and review' USING ERRCODE='P2661';END IF;
 doc_hash:=encode(sha256(convert_to(doc::text,'UTF8')),'hex');
 expected_fingerprint:=encode(sha256(convert_to(jsonb_build_array('native-capacity-v1',p_org,p_actor,p_session,p_revision,current_id,source->>'sourceHash',doc_hash)::text,'UTF8')),'hex');
 INSERT INTO eogp.venue_capacity_reviews(organization_id,revision_id,session_id,actor_membership_id,review_id,expected_confirmation_id,source_content_sha256,document_sha256,fingerprint)
 VALUES(p_org,p_revision,p_session,p_actor,review_uuid,current_id,source->>'sourceHash',doc_hash,expected_fingerprint)
 ON CONFLICT(organization_id,revision_id,session_id) DO UPDATE SET actor_membership_id=EXCLUDED.actor_membership_id,review_id=EXCLUDED.review_id,
  expected_confirmation_id=EXCLUDED.expected_confirmation_id,source_content_sha256=EXCLUDED.source_content_sha256,document_sha256=EXCLUDED.document_sha256,
  fingerprint=EXCLUDED.fingerprint,reviewed_at=clock_timestamp();
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','venue.capacity.reviewed','venue_layout',p_revision,jsonb_build_object('reviewId',review_uuid,'expectedConfirmationId',current_id));
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,(source->>'venueId')::uuid,(source->>'spaceId')::uuid,true,true);
 IF (SELECT id FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND revision_id=p_revision ORDER BY capacity_version DESC LIMIT 1) IS DISTINCT FROM current_id THEN
  RAISE EXCEPTION 'capacity changed during review' USING ERRCODE='P2661';END IF;
 PERFORM eogp.assert_native_venue_graph(p_org,p_revision,source->'document');
 IF NOT EXISTS(SELECT 1 FROM eogp.venue_capacity_reviews r WHERE r.organization_id=p_org AND r.revision_id=p_revision AND r.session_id=p_session
  AND r.review_id=review_uuid AND r.fingerprint=expected_fingerprint AND r.document_sha256=doc_hash) THEN
  RAISE EXCEPTION 'capacity review changed during final effects' USING ERRCODE='P2661';END IF;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,(source->>'venueId')::uuid,(source->>'spaceId')::uuid,true);
 RETURN jsonb_build_object('reviewId',review_uuid,'fingerprint',expected_fingerprint,'revisionId',p_revision,'expectedConfirmationId',current_id,
  'sourceHash',source->>'sourceHash','venueName',source->>'venueName','spaceName',source->>'spaceName','document',doc);
END;
$$;

CREATE FUNCTION eogp.assert_venue_capacity_command_final(p_org uuid,p_actor uuid,p_session uuid,p_command uuid,p_require_current boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.venue_capacity_confirmations; latest uuid;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,true,true);
 SELECT * INTO saved FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND command_id=p_command;
 IF NOT FOUND OR saved.confirmed_by_membership_id<>p_actor THEN RAISE EXCEPTION 'capacity command unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,saved.venue_id,saved.space_id,true,false);
 IF p_require_current THEN
  SELECT id INTO latest FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND revision_id=saved.revision_id ORDER BY capacity_version DESC LIMIT 1;
  IF latest<>saved.id THEN RAISE EXCEPTION 'capacity changed during confirmation' USING ERRCODE='P2661';END IF;
  PERFORM eogp.assert_native_venue_graph(p_org,saved.revision_id,(SELECT geometry FROM eogp.venue_space_revisions WHERE organization_id=p_org AND id=saved.revision_id));
  PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,saved.venue_id,saved.space_id,true,true);
 END IF;
END;
$$;

CREATE FUNCTION eogp.confirm_venue_capacity(p_org uuid,p_actor uuid,p_session uuid,p_revision uuid,p_command uuid,p_expected uuid,p_review uuid,p_fingerprint text,p_document jsonb,p_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE source jsonb; doc jsonb; saved eogp.venue_capacity_confirmations; reviewed eogp.venue_capacity_reviews;
 current_id uuid; next_version integer; request_hash text; doc_hash text; result jsonb; confirmation_uuid uuid:=gen_random_uuid(); at_time timestamptz; reviewer_name text;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,true,true);
 IF p_command IS NULL OR p_confirmed IS DISTINCT FROM true THEN RAISE EXCEPTION 'explicit stable capacity command required' USING ERRCODE='22023';END IF;
 request_hash:=encode(sha256(convert_to(jsonb_build_array(p_revision,p_expected,p_review,p_fingerprint,p_document,p_confirmed)::text,'UTF8')),'hex');
 SELECT * INTO saved FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND command_id=p_command;
 IF FOUND THEN
  IF saved.confirmed_by_membership_id<>p_actor THEN RAISE EXCEPTION 'capacity command unavailable' USING ERRCODE='P0002';END IF;
  IF saved.request_hash<>request_hash THEN RAISE EXCEPTION 'capacity command records different choices' USING ERRCODE='P2662';END IF;
  PERFORM eogp.assert_venue_capacity_command_final(p_org,p_actor,p_session,p_command,false);RETURN jsonb_build_object('receipt',saved.receipt,'createdNow',false);
 END IF;
 source:=eogp.read_venue_capacity_source(p_org,p_actor,p_session,p_revision,true,true);
 doc:=eogp.validate_venue_capacity_document(p_document,source->'document');doc_hash:=encode(sha256(convert_to(doc::text,'UTF8')),'hex');
 SELECT id,capacity_version+1 INTO current_id,next_version FROM eogp.venue_capacity_confirmations
 WHERE organization_id=p_org AND revision_id=p_revision ORDER BY capacity_version DESC LIMIT 1;
 next_version:=coalesce(next_version,1);
 IF current_id IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'capacity confirmation changed; review again' USING ERRCODE='P2661';END IF;
 SELECT * INTO reviewed FROM eogp.venue_capacity_reviews WHERE organization_id=p_org AND revision_id=p_revision AND session_id=p_session FOR UPDATE;
 IF NOT FOUND OR reviewed.actor_membership_id<>p_actor OR reviewed.review_id IS DISTINCT FROM p_review
  OR reviewed.fingerprint IS DISTINCT FROM p_fingerprint OR reviewed.expected_confirmation_id IS DISTINCT FROM current_id
  OR reviewed.source_content_sha256 IS DISTINCT FROM source->>'sourceHash' OR reviewed.document_sha256<>doc_hash THEN
  RAISE EXCEPTION 'exact current-session capacity review required' USING ERRCODE='P2661';END IF;
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,(source->>'venueId')::uuid,(source->>'spaceId')::uuid,true,true);
 PERFORM eogp.assert_native_venue_graph(p_org,p_revision,source->'document');
 SELECT u.display_name INTO reviewer_name FROM eogp.users u JOIN eogp.organization_memberships m ON m.user_id=u.id WHERE m.organization_id=p_org AND m.id=p_actor;
 at_time:=clock_timestamp();
 result:=jsonb_build_object('confirmationId',confirmation_uuid,'revisionId',p_revision,'capacityVersion',next_version,'confirmedAt',at_time,
  'confirmedByMembershipId',p_actor,'confirmedByName',reviewer_name,'sourceHash',source->>'sourceHash','capacityHash',doc_hash);
 INSERT INTO eogp.venue_capacity_confirmations(id,organization_id,venue_id,space_id,revision_id,capacity_version,previous_confirmation_id,source_content_sha256,
  capacity_document,capacity_sha256,confirmed_by_membership_id,reviewer_name_snapshot,confirmed_at,command_id,request_hash,receipt)
 VALUES(confirmation_uuid,p_org,(source->>'venueId')::uuid,(source->>'spaceId')::uuid,p_revision,next_version,current_id,source->>'sourceHash',doc,doc_hash,p_actor,reviewer_name,at_time,p_command,request_hash,result);
 DELETE FROM eogp.venue_capacity_reviews WHERE organization_id=p_org AND revision_id=p_revision AND session_id=p_session;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','venue.capacity.confirmed','venue_layout',p_revision,jsonb_build_object('confirmationId',confirmation_uuid,'capacityVersion',next_version));
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'venue.capacity.changed.v1','venue_layout',p_revision,jsonb_build_object('revisionId',p_revision,'confirmationId',confirmation_uuid,'capacityVersion',next_version),'venue-capacity:'||p_command::text);
 PERFORM eogp.assert_venue_capacity_command_final(p_org,p_actor,p_session,p_command,true);
 RETURN jsonb_build_object('receipt',result,'createdNow',true);
END;
$$;

CREATE FUNCTION eogp.read_venue_capacity(p_org uuid,p_actor uuid,p_session uuid,p_revision uuid,p_selected uuid DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE source jsonb; current_row eogp.venue_capacity_confirmations; selected_row eogp.venue_capacity_confirmations; history jsonb; more boolean;
BEGIN
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'invalid capacity history page' USING ERRCODE='22023';END IF;
 source:=eogp.read_venue_capacity_source(p_org,p_actor,p_session,p_revision,false,false);
 SELECT * INTO current_row FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND revision_id=p_revision ORDER BY capacity_version DESC LIMIT 1;
 IF p_selected IS NULL THEN selected_row:=current_row;ELSE
  SELECT * INTO selected_row FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND revision_id=p_revision AND id=p_selected;
  IF NOT FOUND THEN RAISE EXCEPTION 'capacity confirmation unavailable' USING ERRCODE='P0002';END IF;
 END IF;
 SELECT coalesce(jsonb_agg(x.receipt ORDER BY x.capacity_version DESC),'[]') INTO history FROM
  (SELECT receipt,capacity_version FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND revision_id=p_revision ORDER BY capacity_version DESC LIMIT 50 OFFSET p_offset) x;
 SELECT EXISTS(SELECT 1 FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND revision_id=p_revision OFFSET p_offset+50) INTO more;
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,(source->>'venueId')::uuid,(source->>'spaceId')::uuid,false,false);
 RETURN jsonb_build_object('revisionId',p_revision,'sourceHash',source->>'sourceHash','currentConfirmationId',current_row.id,
  'selected',CASE WHEN selected_row.id IS NULL THEN NULL ELSE selected_row.receipt||jsonb_build_object('document',selected_row.capacity_document,'previousConfirmationId',selected_row.previous_confirmation_id) END,
  'history',history,'nextOffset',CASE WHEN more THEN p_offset+50 ELSE NULL END,
  'canManage',eogp.venue_editor_has_permission(p_org,p_actor,(source->>'venueId')::uuid,(source->>'spaceId')::uuid,true)
   AND EXISTS(SELECT 1 FROM eogp.venues WHERE organization_id=p_org AND id=(source->>'venueId')::uuid AND status='active')
   AND EXISTS(SELECT 1 FROM eogp.venue_spaces WHERE organization_id=p_org AND id=(source->>'spaceId')::uuid AND status='active'));
END;
$$;

REVOKE ALL ON FUNCTION eogp.validate_venue_capacity_document(jsonb,jsonb),eogp.read_venue_capacity_source(uuid,uuid,uuid,uuid,boolean,boolean),
 eogp.review_venue_capacity(uuid,uuid,uuid,uuid,uuid,jsonb),eogp.assert_venue_capacity_command_final(uuid,uuid,uuid,uuid,boolean),
 eogp.confirm_venue_capacity(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),eogp.read_venue_capacity(uuid,uuid,uuid,uuid,uuid,integer)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.review_venue_capacity(uuid,uuid,uuid,uuid,uuid,jsonb),
 eogp.assert_venue_capacity_command_final(uuid,uuid,uuid,uuid,boolean),eogp.confirm_venue_capacity(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),
 eogp.read_venue_capacity(uuid,uuid,uuid,uuid,uuid,integer) TO eventor_runtime;
