-- ADR0082: provider-owned native geometry. Publication is not capacity approval.
-- Forward265: native drafts, exact review, explicit immutable publication and retained receipts.
CREATE TABLE eogp.venue_layout_edits (
 organization_id uuid NOT NULL,
 revision_id uuid NOT NULL,
 space_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0),
 schema_version integer NOT NULL DEFAULT 1 CHECK(schema_version=1),
 base_revision_id uuid,
 review_id uuid,
 review_session_id uuid REFERENCES eogp.user_sessions(id),
 review_fingerprint text,
 PRIMARY KEY(organization_id,revision_id),
 FOREIGN KEY(organization_id,space_id,revision_id) REFERENCES eogp.venue_space_revisions(organization_id,venue_space_id,id),
 FOREIGN KEY(organization_id,space_id,base_revision_id) REFERENCES eogp.venue_space_revisions(organization_id,venue_space_id,id),
 CHECK((review_id IS NULL AND review_session_id IS NULL AND review_fingerprint IS NULL)
  OR(review_id IS NOT NULL AND review_session_id IS NOT NULL AND review_fingerprint IS NOT NULL AND review_fingerprint ~ '^[a-f0-9]{64}$'))
);
CREATE TABLE eogp.venue_editor_command_receipts (
 organization_id uuid NOT NULL REFERENCES eogp.organizations(id),
 command_id uuid NOT NULL,
 actor_membership_id uuid NOT NULL,
 venue_id uuid NOT NULL,
 space_id uuid,
 operation text NOT NULL CHECK(operation IN('venue.create','space.create','layout.start','layout.save','layout.publish')),
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,command_id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,venue_id) REFERENCES eogp.venues(organization_id,id),
 FOREIGN KEY(organization_id,venue_id,space_id) REFERENCES eogp.venue_spaces(organization_id,venue_id,id)
);
ALTER TABLE eogp.venue_layout_edits ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.venue_layout_edits FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.venue_editor_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.venue_editor_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_native_layout ON eogp.venue_layout_edits
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY tenant_native_layout_receipts ON eogp.venue_editor_command_receipts
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.venue_layout_edits,eogp.venue_editor_command_receipts FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER venue_editor_receipt_append_only BEFORE UPDATE OR DELETE ON eogp.venue_editor_command_receipts
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

CREATE FUNCTION eogp.venue_editor_has_permission(p_org uuid,p_actor uuid,p_venue uuid,p_space uuid,p_write boolean,p_any_scope boolean DEFAULT false)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path=pg_catalog,eogp AS $$
 SELECT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL AND g.scope_kind IN('organization','venue','space')
   AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
   AND(rp.permission_code='venue.manage' OR(NOT p_write AND rp.permission_code='venue.read'))
   AND(p_any_scope OR g.scope_kind='organization' OR(g.scope_kind='venue' AND g.scope_venue_id=p_venue)
    OR(g.scope_kind='space' AND g.scope_space_id=p_space)))
$$;

CREATE FUNCTION eogp.assert_venue_editor_authority(p_org uuid,p_actor uuid,p_session uuid,p_venue uuid,p_space uuid,p_write boolean,p_any_scope boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_session IS NULL OR p_write IS NULL OR p_any_scope IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'actual venue workspace actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u FOR NO KEY UPDATE OF o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active venue workspace session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active venue workspace session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL AND g.scope_kind IN('organization','venue','space')
   AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
   AND(rp.permission_code='venue.manage' OR(NOT p_write AND rp.permission_code='venue.read'))
   AND(p_any_scope OR g.scope_kind='organization' OR(g.scope_kind='venue' AND g.scope_venue_id=p_venue)
    OR(g.scope_kind='space' AND g.scope_space_id=p_space)) FOR SHARE OF g,rp;
 IF NOT FOUND OR NOT eogp.venue_editor_has_permission(p_org,p_actor,p_venue,p_space,p_write,p_any_scope)
  OR NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
   AND revoked_at IS NULL AND expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'current scoped venue authority required' USING ERRCODE='42501';END IF;
END;
$$;

CREATE FUNCTION eogp.assert_venue_editor_final(p_org uuid,p_actor uuid,p_session uuid,p_venue uuid,p_space uuid,p_write boolean,p_active boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,p_venue,p_space,p_write);
 IF p_active THEN
  PERFORM 1 FROM eogp.venues WHERE organization_id=p_org AND id=p_venue AND status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'venue unavailable for new changes' USING ERRCODE='55000';END IF;
  IF p_space IS NOT NULL THEN
   PERFORM 1 FROM eogp.venue_spaces WHERE organization_id=p_org AND venue_id=p_venue AND id=p_space AND status='active' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'space unavailable for new changes' USING ERRCODE='55000';END IF;
  END IF;
 END IF;
 -- State/constraint/row waits must not leave a stale session or expiring grant usable.
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,p_venue,p_space,p_write);
END;
$$;

CREATE FUNCTION eogp.guard_published_native_layout_edit()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM 1 FROM eogp.venue_space_revisions WHERE organization_id=OLD.organization_id AND id=OLD.revision_id
  AND published_at IS NOT NULL FOR SHARE;
 IF FOUND THEN RAISE EXCEPTION 'published native layout metadata is immutable' USING ERRCODE='55000';END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER native_layout_edit_immutable BEFORE UPDATE OR DELETE ON eogp.venue_layout_edits
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_published_native_layout_edit();

-- API geometry validation is server-side in venue-layout.ts; persistence still
-- rejects unknown root/object fields and preserves the native graph's identities.
CREATE FUNCTION eogp.validate_native_venue_document(p_doc jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE layer jsonb; object_value jsonb; shape jsonb;
BEGIN
 IF p_doc IS NULL OR jsonb_typeof(p_doc)<>'object' OR length(p_doc::text)>1048576
  OR NOT(p_doc ?& ARRAY['schemaVersion','viewBox','calibration','layers','objects'])
  OR p_doc-ARRAY['schemaVersion','viewBox','calibration','layers','objects']<>'{}'::jsonb
  OR p_doc->'schemaVersion'<>'1'::jsonb OR jsonb_typeof(p_doc->'viewBox')<>'object'
  OR (p_doc->'viewBox')-ARRAY['width','height']<>'{}'::jsonb
  OR NOT(p_doc->'viewBox' ?& ARRAY['width','height'])
  OR jsonb_typeof(p_doc->'viewBox'->'width')<>'number' OR jsonb_typeof(p_doc->'viewBox'->'height')<>'number'
  OR(p_doc->'viewBox'->>'width')::numeric NOT BETWEEN 1 AND 1000000 OR(p_doc->'viewBox'->>'height')::numeric NOT BETWEEN 1 AND 1000000
  OR jsonb_typeof(p_doc->'layers')<>'array' OR jsonb_typeof(p_doc->'objects')<>'array' THEN
  RAISE EXCEPTION 'invalid native layout document' USING ERRCODE='22023';END IF;
 IF jsonb_array_length(p_doc->'layers') NOT BETWEEN 1 AND 16 OR jsonb_array_length(p_doc->'objects')>1000 THEN
  RAISE EXCEPTION 'native layout graph exceeds bounds' USING ERRCODE='22023';END IF;
 FOR layer IN SELECT value FROM jsonb_array_elements(p_doc->'layers') LOOP
  IF jsonb_typeof(layer)<>'object' OR NOT(layer ?& ARRAY['id','label','visible','locked'])
   OR layer-ARRAY['id','label','visible','locked']<>'{}'::jsonb OR(layer->>'id')::uuid IS NULL
   OR jsonb_typeof(layer->'label')<>'string' OR length(btrim(layer->>'label')) NOT BETWEEN 1 AND 120
   OR jsonb_typeof(layer->'visible')<>'boolean' OR jsonb_typeof(layer->'locked')<>'boolean' THEN
   RAISE EXCEPTION 'invalid native layer' USING ERRCODE='22023';END IF;
 END LOOP;
 IF(SELECT count(DISTINCT(value->>'id')::uuid) FROM jsonb_array_elements(p_doc->'layers'))<>jsonb_array_length(p_doc->'layers') THEN
  RAISE EXCEPTION 'duplicate native layer' USING ERRCODE='22023';END IF;
 FOR object_value IN SELECT value FROM jsonb_array_elements(p_doc->'objects') LOOP
  IF jsonb_typeof(object_value)<>'object' OR NOT(object_value ?& ARRAY['id','layerId','parentId','kind','featureKind','label','number','color','rotation','locked','geometry'])
   OR object_value-ARRAY['id','layerId','parentId','kind','featureKind','label','number','color','rotation','locked','geometry']<>'{}'::jsonb
   OR(object_value->>'id')::uuid IS NULL OR(object_value->>'layerId')::uuid IS NULL
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_doc->'layers') l WHERE(l->>'id')::uuid=(object_value->>'layerId')::uuid)
   OR jsonb_typeof(object_value->'kind')<>'string'
   OR object_value->>'kind' NOT IN('space_boundary','region','feature','row','row_segment','table','seat','floor_position','capacity_pool','label','path')
   OR jsonb_typeof(object_value->'label')<>'string' OR length(btrim(object_value->>'label')) NOT BETWEEN 1 AND 160
   OR jsonb_typeof(object_value->'number')<>'string' OR length(object_value->>'number')>32
   OR jsonb_typeof(object_value->'locked')<>'boolean' OR jsonb_typeof(object_value->'rotation')<>'number'
   OR(object_value->>'rotation')::numeric NOT BETWEEN 0 AND 359.999999 OR jsonb_typeof(object_value->'color')<>'string'
   OR object_value->>'color' !~ '^#[a-fA-F0-9]{6}$' THEN
   RAISE EXCEPTION 'invalid native object' USING ERRCODE='22023';END IF;
  IF object_value->>'kind'='feature' THEN
   IF object_value->>'featureKind' IS NULL OR object_value->>'featureKind' NOT IN('wall','column','entrance','exit','passage','stage','service','other') THEN
    RAISE EXCEPTION 'explicit native feature meaning required' USING ERRCODE='22023';END IF;
  ELSIF object_value->'featureKind'<>'null'::jsonb THEN RAISE EXCEPTION 'feature meaning belongs only to a feature' USING ERRCODE='22023';END IF;
  IF object_value->>'parentId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_doc->'objects') o WHERE(o->>'id')::uuid=(object_value->>'parentId')::uuid) THEN
   RAISE EXCEPTION 'native parent does not exist' USING ERRCODE='22023';END IF;
  shape:=object_value->'geometry';
  IF jsonb_typeof(shape)<>'object' OR shape->>'type' IS NULL THEN RAISE EXCEPTION 'native shape required' USING ERRCODE='22023';END IF;
  IF shape->>'type' IN('rectangle','ellipse') THEN
   IF NOT(shape ?& ARRAY['type','x','y','width','height']) OR shape-ARRAY['type','x','y','width','height']<>'{}'::jsonb THEN
    RAISE EXCEPTION 'invalid native dimensions' USING ERRCODE='22023';END IF;
  ELSIF shape->>'type' IN('polygon','polyline') THEN
   IF NOT(shape ?& ARRAY['type','points']) OR shape-ARRAY['type','points']<>'{}'::jsonb OR jsonb_typeof(shape->'points')<>'array' THEN
    RAISE EXCEPTION 'invalid native points' USING ERRCODE='22023';END IF;
  ELSIF shape->>'type'='point' THEN
   IF NOT(shape ?& ARRAY['type','x','y']) OR shape-ARRAY['type','x','y']<>'{}'::jsonb THEN RAISE EXCEPTION 'invalid native anchor' USING ERRCODE='22023';END IF;
  ELSE RAISE EXCEPTION 'raw or unknown geometry is not supported' USING ERRCODE='22023';END IF;
 END LOOP;
 IF(SELECT count(DISTINCT(value->>'id')::uuid) FROM jsonb_array_elements(p_doc->'objects'))<>jsonb_array_length(p_doc->'objects') THEN
  RAISE EXCEPTION 'duplicate native object' USING ERRCODE='22023';END IF;
 RETURN p_doc;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
 RAISE EXCEPTION 'invalid native value' USING ERRCODE='22023';
END;
$$;

CREATE FUNCTION eogp.recover_venue_editor_command(p_org uuid,p_actor uuid,p_session uuid,p_command uuid,p_operation text,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.venue_editor_command_receipts;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,true,true);
 IF p_command IS NULL OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR p_operation IS NULL THEN
  RAISE EXCEPTION 'stable native command required' USING ERRCODE='22023';END IF;
 SELECT * INTO saved FROM eogp.venue_editor_command_receipts WHERE organization_id=p_org AND command_id=p_command FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF saved.actor_membership_id<>p_actor THEN RAISE EXCEPTION 'native command unavailable' USING ERRCODE='P0002';END IF;
 IF saved.operation<>p_operation OR saved.request_hash<>p_hash THEN RAISE EXCEPTION 'native command already records different choices' USING ERRCODE='P2652';END IF;
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,saved.venue_id,saved.space_id,true,false);
 RETURN saved.receipt;
END;
$$;

CREATE FUNCTION eogp.record_venue_editor_command(p_org uuid,p_actor uuid,p_session uuid,p_command uuid,p_operation text,p_hash text,p_venue uuid,p_space uuid,p_receipt jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE aggregate_uuid uuid:=coalesce((p_receipt->>'revisionId')::uuid,p_space,p_venue);
 aggregate_kind text:=CASE p_operation WHEN 'venue.create' THEN 'venue' WHEN 'space.create' THEN 'venue_space' ELSE 'venue_layout' END;
BEGIN
 INSERT INTO eogp.venue_editor_command_receipts(organization_id,command_id,actor_membership_id,venue_id,space_id,operation,request_hash,receipt)
 VALUES(p_org,p_command,p_actor,p_venue,p_space,p_operation,p_hash,p_receipt);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','venue.editor.'||p_operation||'.v1',aggregate_kind,aggregate_uuid,
  jsonb_build_object('commandId',p_command,'venueId',p_venue,'spaceId',p_space,'revisionId',p_receipt->'revisionId','version',p_receipt->'version'));
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'venue.editor.changed.v1',aggregate_kind,aggregate_uuid,
  jsonb_build_object('operation',p_operation,'venueId',p_venue,'spaceId',p_space,'revisionId',p_receipt->'revisionId'),
  'venue-editor:'||p_command::text);
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,p_venue,p_space,true,true);
 RETURN p_receipt;
END;
$$;

CREATE FUNCTION eogp.assert_venue_editor_command_final(p_org uuid,p_actor uuid,p_session uuid,p_command uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.venue_editor_command_receipts;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,true,true);
 SELECT * INTO saved FROM eogp.venue_editor_command_receipts WHERE organization_id=p_org AND command_id=p_command AND actor_membership_id=p_actor FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'native command unavailable' USING ERRCODE='P0002';END IF;
 -- The new command holds active venue/space locks through this same transaction.
 -- A retained receipt may be read after later retirement, without reactivation.
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,saved.venue_id,saved.space_id,true,false);
END;
$$;

CREATE FUNCTION eogp.create_editor_venue(p_org uuid,p_actor uuid,p_session uuid,p_command uuid,p_name text,p_timezone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE request_hash text; recovered jsonb; venue_uuid uuid:=gen_random_uuid(); venue_code text;
BEGIN
 request_hash:=encode(sha256(convert_to(jsonb_build_array('venue.create',p_name,p_timezone)::text,'UTF8')),'hex');
 recovered:=eogp.recover_venue_editor_command(p_org,p_actor,p_session,p_command,'venue.create',request_hash);
 IF recovered IS NOT NULL THEN RETURN recovered;END IF;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,true,false);
 IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 2 AND 200 OR p_name ~ '[[:cntrl:]]'
  OR p_timezone IS NULL OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_timezone) THEN
  RAISE EXCEPTION 'valid venue name and timezone required' USING ERRCODE='22023';END IF;
 venue_code:='VNU-'||upper(replace(venue_uuid::text,'-',''));
 INSERT INTO eogp.venues(id,organization_id,code,name,timezone_name) VALUES(venue_uuid,p_org,venue_code,btrim(p_name),p_timezone);
 RETURN eogp.record_venue_editor_command(p_org,p_actor,p_session,p_command,'venue.create',request_hash,venue_uuid,NULL,
  jsonb_build_object('venueId',venue_uuid,'code',venue_code,'name',btrim(p_name),'timezoneName',p_timezone));
END;
$$;

CREATE FUNCTION eogp.create_editor_space(p_org uuid,p_actor uuid,p_session uuid,p_command uuid,p_venue uuid,p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE request_hash text; recovered jsonb; space_uuid uuid:=gen_random_uuid(); space_code text;
BEGIN
 request_hash:=encode(sha256(convert_to(jsonb_build_array('space.create',p_venue,p_name)::text,'UTF8')),'hex');
 recovered:=eogp.recover_venue_editor_command(p_org,p_actor,p_session,p_command,'space.create',request_hash);
 IF recovered IS NOT NULL THEN RETURN recovered;END IF;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,p_venue,NULL,true,false);
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,p_venue,NULL,true,true);
 IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 2 AND 200 OR p_name ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'valid room name required' USING ERRCODE='22023';END IF;
 space_code:='ROOM-'||upper(replace(space_uuid::text,'-',''));
 INSERT INTO eogp.venue_spaces(id,organization_id,venue_id,code,name,space_kind)
 VALUES(space_uuid,p_org,p_venue,space_code,btrim(p_name),'room');
 RETURN eogp.record_venue_editor_command(p_org,p_actor,p_session,p_command,'space.create',request_hash,p_venue,space_uuid,
  jsonb_build_object('spaceId',space_uuid,'venueId',p_venue,'code',space_code,'name',btrim(p_name)));
END;
$$;

CREATE FUNCTION eogp.persist_native_venue_document(p_org uuid,p_revision uuid,p_doc jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE layer jsonb; object_value jsonb; layer_uuid uuid; doc jsonb;
BEGIN
 doc:=eogp.validate_native_venue_document(p_doc);
 UPDATE eogp.venue_space_revisions SET geometry=doc,
  content_sha256=encode(sha256(convert_to(jsonb_build_object('geometry',doc,'semanticSnapshot',semantic_snapshot)::text,'UTF8')),'hex')
  WHERE organization_id=p_org AND id=p_revision AND published_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'native draft unavailable' USING ERRCODE='P0002';END IF;
 DELETE FROM eogp.spatial_objects WHERE organization_id=p_org AND layer_id IN
  (SELECT id FROM eogp.spatial_layers WHERE organization_id=p_org AND venue_space_revision_id=p_revision);
 DELETE FROM eogp.spatial_layers WHERE organization_id=p_org AND venue_space_revision_id=p_revision;
 FOR layer IN SELECT value FROM jsonb_array_elements(doc->'layers') LOOP
  layer_uuid:=gen_random_uuid();
  INSERT INTO eogp.spatial_layers(id,organization_id,venue_space_revision_id,code,label,layer_kind,visibility,sort_order)
  VALUES(layer_uuid,p_org,p_revision,layer->>'id',layer->>'label','native',
   jsonb_build_object('staff',true,'guest',false,'editorVisible',layer->'visible','editorLocked',layer->'locked'),
   (SELECT ordinality::integer-1 FROM jsonb_array_elements(doc->'layers') WITH ORDINALITY l WHERE value=layer));
  FOR object_value IN SELECT value FROM jsonb_array_elements(doc->'objects') WHERE value->>'layerId'=layer->>'id' LOOP
   INSERT INTO eogp.spatial_objects(organization_id,layer_id,object_kind,stable_code,geometry,attributes)
   VALUES(p_org,layer_uuid,object_value->>'kind',object_value->>'id',object_value->'geometry',
    (object_value-ARRAY['id','layerId','kind','geometry'])||jsonb_build_object('nativeOrder',
     (SELECT ordinality::integer-1 FROM jsonb_array_elements(doc->'objects') WITH ORDINALITY o WHERE value=object_value)));
  END LOOP;
 END LOOP;
END;
$$;

CREATE FUNCTION eogp.read_venue_editor_workspace(p_org uuid,p_actor uuid,p_session uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE items jsonb; item jsonb; can_create boolean;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,false,true);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid venue page' USING ERRCODE='22023';END IF;
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,false,true);
 can_create:=eogp.venue_editor_has_permission(p_org,p_actor,NULL,NULL,true,false);
 SELECT coalesce(jsonb_agg(value ORDER BY venue_name,id),'[]'::jsonb) INTO items FROM(
  SELECT v.name venue_name,v.id,jsonb_build_object('venueId',v.id,'code',v.code,'name',v.name,'timezoneName',v.timezone_name,
   'canCreateSpace',v.status='active' AND eogp.venue_editor_has_permission(p_org,p_actor,v.id,NULL,true)) value
  FROM eogp.venues v WHERE v.organization_id=p_org
   AND(eogp.venue_editor_has_permission(p_org,p_actor,v.id,NULL,false) OR EXISTS(
    SELECT 1 FROM eogp.venue_spaces s WHERE s.organization_id=p_org AND s.venue_id=v.id
     AND eogp.venue_editor_has_permission(p_org,p_actor,v.id,s.id,false)))
  ORDER BY v.name,v.id OFFSET p_offset LIMIT 51) page;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,false,true);
 FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
  IF NOT eogp.venue_editor_has_permission(p_org,p_actor,(item->>'venueId')::uuid,NULL,false) AND NOT EXISTS(
   SELECT 1 FROM eogp.venue_spaces s WHERE s.organization_id=p_org AND s.venue_id=(item->>'venueId')::uuid
    AND eogp.venue_editor_has_permission(p_org,p_actor,s.venue_id,s.id,false)) THEN
   RAISE EXCEPTION 'venue list authority changed' USING ERRCODE='42501';END IF;
 END LOOP;
 RETURN jsonb_build_object('canCreateVenue',can_create AND eogp.venue_editor_has_permission(p_org,p_actor,NULL,NULL,true),
  'defaultTimezone',(SELECT default_timezone FROM eogp.organizations WHERE id=p_org),
  'venues',(SELECT coalesce(jsonb_agg(value ORDER BY n),'[]'::jsonb) FROM jsonb_array_elements(items) WITH ORDINALITY entries(value,n) WHERE n<=50),
  'nextOffset',CASE WHEN jsonb_array_length(items)>50 THEN p_offset+50 END);
END;
$$;

CREATE FUNCTION eogp.read_venue_editor_spaces(p_org uuid,p_actor uuid,p_session uuid,p_venue uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE items jsonb; item jsonb; venue eogp.venues;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,false,true);
 IF p_venue IS NULL OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid space page' USING ERRCODE='22023';END IF;
 SELECT * INTO venue FROM eogp.venues v WHERE v.organization_id=p_org AND v.id=p_venue AND
  (eogp.venue_editor_has_permission(p_org,p_actor,v.id,NULL,false) OR EXISTS(SELECT 1 FROM eogp.venue_spaces s
   WHERE s.organization_id=p_org AND s.venue_id=v.id AND eogp.venue_editor_has_permission(p_org,p_actor,v.id,s.id,false))) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'venue unavailable' USING ERRCODE='P0002';END IF;
 SET CONSTRAINTS ALL IMMEDIATE;
 SELECT coalesce(jsonb_agg(value ORDER BY space_name,id),'[]'::jsonb) INTO items FROM(
  SELECT s.name space_name,s.id,jsonb_build_object('spaceId',s.id,'venueId',s.venue_id,'code',s.code,'name',s.name,
   'canManage',venue.status='active' AND s.status='active' AND eogp.venue_editor_has_permission(p_org,p_actor,p_venue,s.id,true)) value
  FROM eogp.venue_spaces s WHERE s.organization_id=p_org AND s.venue_id=p_venue
   AND eogp.venue_editor_has_permission(p_org,p_actor,p_venue,s.id,false)
  ORDER BY s.name,s.id OFFSET p_offset LIMIT 51) page;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,false,true);
 IF NOT eogp.venue_editor_has_permission(p_org,p_actor,p_venue,NULL,false) AND NOT EXISTS(SELECT 1 FROM eogp.venue_spaces s
  WHERE s.organization_id=p_org AND s.venue_id=p_venue AND eogp.venue_editor_has_permission(p_org,p_actor,p_venue,s.id,false)) THEN
  RAISE EXCEPTION 'venue authority changed' USING ERRCODE='42501';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
  IF NOT eogp.venue_editor_has_permission(p_org,p_actor,p_venue,(item->>'spaceId')::uuid,false) THEN
   RAISE EXCEPTION 'space list authority changed' USING ERRCODE='42501';END IF;
 END LOOP;
 RETURN jsonb_build_object('venue',jsonb_build_object('venueId',venue.id,'code',venue.code,'name',venue.name,'timezoneName',venue.timezone_name,
   'canCreateSpace',venue.status='active' AND eogp.venue_editor_has_permission(p_org,p_actor,p_venue,NULL,true)),
  'spaces',(SELECT coalesce(jsonb_agg(value ORDER BY n),'[]'::jsonb) FROM jsonb_array_elements(items) WITH ORDINALITY entries(value,n) WHERE n<=50),
  'nextOffset',CASE WHEN jsonb_array_length(items)>50 THEN p_offset+50 END);
END;
$$;

CREATE FUNCTION eogp.assert_native_venue_graph(p_org uuid,p_revision uuid,p_doc jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE layer jsonb; object_value jsonb; expected_order integer; matches integer; expected_visibility jsonb;
BEGIN
 PERFORM eogp.validate_native_venue_document(p_doc);
 IF EXISTS(SELECT 1 FROM eogp.floor_plan_assets WHERE organization_id=p_org AND venue_space_revision_id=p_revision) THEN
  RAISE EXCEPTION 'source assets require their separate reviewed adoption' USING ERRCODE='P2653';END IF;
 IF(SELECT count(*) FROM eogp.spatial_layers WHERE organization_id=p_org AND venue_space_revision_id=p_revision)<>jsonb_array_length(p_doc->'layers')
  OR(SELECT count(*) FROM eogp.spatial_objects o JOIN eogp.spatial_layers l ON l.organization_id=o.organization_id AND l.id=o.layer_id
   WHERE l.organization_id=p_org AND l.venue_space_revision_id=p_revision)<>jsonb_array_length(p_doc->'objects') THEN
  RAISE EXCEPTION 'native graph changed; reload the draft' USING ERRCODE='P2653';END IF;
 FOR layer,expected_order IN SELECT value,ordinality::integer-1 FROM jsonb_array_elements(p_doc->'layers') WITH ORDINALITY LOOP
  expected_visibility:=jsonb_build_object('staff',true,'guest',false,'editorVisible',layer->'visible','editorLocked',layer->'locked');
  SELECT count(*) INTO matches FROM eogp.spatial_layers WHERE organization_id=p_org AND venue_space_revision_id=p_revision
   AND code=layer->>'id' AND label=layer->>'label' AND layer_kind='native' AND visibility=expected_visibility AND sort_order=expected_order;
  IF matches<>1 THEN RAISE EXCEPTION 'native layer changed; reload the draft' USING ERRCODE='P2653';END IF;
 END LOOP;
 FOR object_value,expected_order IN SELECT value,ordinality::integer-1 FROM jsonb_array_elements(p_doc->'objects') WITH ORDINALITY LOOP
  SELECT count(*) INTO matches FROM eogp.spatial_objects o JOIN eogp.spatial_layers l ON l.organization_id=o.organization_id AND l.id=o.layer_id
   WHERE o.organization_id=p_org AND l.venue_space_revision_id=p_revision AND l.code=object_value->>'layerId'
    AND o.stable_code=object_value->>'id' AND o.object_kind=object_value->>'kind' AND o.geometry=object_value->'geometry'
    AND o.attributes=(object_value-ARRAY['id','layerId','kind','geometry'])||jsonb_build_object('nativeOrder',expected_order);
  IF matches<>1 THEN RAISE EXCEPTION 'native object changed; reload the draft' USING ERRCODE='P2653';END IF;
 END LOOP;
END;
$$;

CREATE FUNCTION eogp.start_editor_layout(p_org uuid,p_actor uuid,p_session uuid,p_command uuid,p_space uuid,p_source uuid DEFAULT NULL,p_source_version integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE request_hash text; recovered jsonb; room eogp.venue_spaces; venue eogp.venues;
 source_revision eogp.venue_space_revisions; source_edit eogp.venue_layout_edits;
 revision_uuid uuid:=gen_random_uuid(); next_number integer; doc jsonb;
BEGIN
 request_hash:=encode(sha256(convert_to(jsonb_build_array('layout.start',p_space,p_source,p_source_version)::text,'UTF8')),'hex');
 recovered:=eogp.recover_venue_editor_command(p_org,p_actor,p_session,p_command,'layout.start',request_hash);
 IF recovered IS NOT NULL THEN RETURN recovered;END IF;
 SELECT * INTO room FROM eogp.venue_spaces s WHERE s.organization_id=p_org AND s.id=p_space
  AND eogp.venue_editor_has_permission(p_org,p_actor,s.venue_id,s.id,true) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'space unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,room.venue_id,room.id,true,true);
 SELECT * INTO venue FROM eogp.venues WHERE organization_id=p_org AND id=room.venue_id FOR SHARE;
 IF p_source IS NULL THEN
  IF p_source_version IS NOT NULL THEN RAISE EXCEPTION 'blank layout has no source version' USING ERRCODE='22023';END IF;
  doc:=jsonb_build_object('schemaVersion',1,'viewBox',jsonb_build_object('width',10000,'height',10000),'calibration',NULL,
   'layers',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'label',
    CASE WHEN(SELECT coalesce(locale_preference,(SELECT default_locale FROM eogp.organizations WHERE id=p_org),'en')
     FROM eogp.users WHERE id=(SELECT user_id FROM eogp.user_sessions WHERE id=p_session))='bs-BA'
     THEN 'Izvorna geometrija' ELSE 'Native geometry' END,'visible',true,'locked',false)),'objects','[]'::jsonb);
 ELSE
  SELECT * INTO source_revision FROM eogp.venue_space_revisions WHERE organization_id=p_org AND venue_space_id=room.id AND id=p_source FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'source layout unavailable' USING ERRCODE='P0002';END IF;
  SELECT * INTO source_edit FROM eogp.venue_layout_edits WHERE organization_id=p_org AND space_id=room.id AND revision_id=p_source FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'earlier layout format needs its separate reviewed adoption' USING ERRCODE='P2653';END IF;
  IF p_source_version IS DISTINCT FROM source_edit.version THEN RAISE EXCEPTION 'source layout changed; reload it' USING ERRCODE='P2651';END IF;
  doc:=source_revision.geometry;PERFORM eogp.assert_native_venue_graph(p_org,p_source,doc);
 END IF;
 SELECT coalesce(max(revision_number),0)+1 INTO next_number FROM eogp.venue_space_revisions WHERE organization_id=p_org AND venue_space_id=room.id;
 INSERT INTO eogp.venue_space_revisions(id,organization_id,venue_space_id,revision_number,source_kind,geometry,semantic_snapshot,content_sha256,created_by_membership_id)
 VALUES(revision_uuid,p_org,room.id,next_number,CASE WHEN p_source IS NULL THEN 'manual' ELSE 'copied' END,doc,
  jsonb_build_object('nativeFormat','eventor-native-v1','venueName',venue.name,'spaceName',room.name,'timezoneName',venue.timezone_name,
   'capacityStatus','not_assessed_by_layout'),repeat('0',64),p_actor);
 INSERT INTO eogp.venue_layout_edits(organization_id,revision_id,space_id,version,base_revision_id)
 VALUES(p_org,revision_uuid,room.id,1,p_source);
 PERFORM eogp.persist_native_venue_document(p_org,revision_uuid,doc);
 PERFORM eogp.assert_native_venue_graph(p_org,revision_uuid,doc);
 RETURN eogp.record_venue_editor_command(p_org,p_actor,p_session,p_command,'layout.start',request_hash,room.venue_id,room.id,
  jsonb_build_object('revisionId',revision_uuid,'revisionNumber',next_number,'version',1));
END;
$$;

CREATE FUNCTION eogp.save_editor_layout(p_org uuid,p_actor uuid,p_session uuid,p_command uuid,p_revision uuid,p_version integer,p_doc jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE request_hash text; recovered jsonb; revision eogp.venue_space_revisions; edit eogp.venue_layout_edits; venue_uuid uuid; doc jsonb;
BEGIN
 request_hash:=encode(sha256(convert_to(jsonb_build_array('layout.save',p_revision,p_version,p_doc)::text,'UTF8')),'hex');
 recovered:=eogp.recover_venue_editor_command(p_org,p_actor,p_session,p_command,'layout.save',request_hash);
 IF recovered IS NOT NULL THEN RETURN recovered;END IF;
 SELECT r.* INTO revision FROM eogp.venue_space_revisions r JOIN eogp.venue_spaces s ON s.organization_id=r.organization_id AND s.id=r.venue_space_id
  WHERE r.organization_id=p_org AND r.id=p_revision AND eogp.venue_editor_has_permission(p_org,p_actor,s.venue_id,s.id,true) FOR UPDATE OF r;
 IF NOT FOUND THEN RAISE EXCEPTION 'native layout unavailable' USING ERRCODE='P0002';END IF;
 SELECT venue_id INTO venue_uuid FROM eogp.venue_spaces WHERE organization_id=p_org AND id=revision.venue_space_id;
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,venue_uuid,revision.venue_space_id,true,true);
 SELECT * INTO edit FROM eogp.venue_layout_edits WHERE organization_id=p_org AND revision_id=p_revision FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'earlier layout format is not editable here' USING ERRCODE='P2653';END IF;
 IF revision.published_at IS NOT NULL OR p_version IS DISTINCT FROM edit.version THEN RAISE EXCEPTION 'layout changed or was published; reload it' USING ERRCODE='P2651';END IF;
 doc:=eogp.validate_native_venue_document(p_doc);
 UPDATE eogp.venue_layout_edits SET version=version+1,review_id=NULL,review_session_id=NULL,review_fingerprint=NULL
  WHERE organization_id=p_org AND revision_id=p_revision;
 PERFORM eogp.persist_native_venue_document(p_org,p_revision,doc);
 PERFORM eogp.assert_native_venue_graph(p_org,p_revision,doc);
 RETURN eogp.record_venue_editor_command(p_org,p_actor,p_session,p_command,'layout.save',request_hash,venue_uuid,revision.venue_space_id,
  jsonb_build_object('revisionId',p_revision,'revisionNumber',revision.revision_number,'version',edit.version+1));
END;
$$;

CREATE FUNCTION eogp.review_editor_layout(p_org uuid,p_actor uuid,p_session uuid,p_revision uuid,p_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE revision eogp.venue_space_revisions; edit eogp.venue_layout_edits; venue_uuid uuid;
 review_uuid uuid:=gen_random_uuid(); fingerprint text; current_hash text; warnings jsonb;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,true,true);
 SELECT r.* INTO revision FROM eogp.venue_space_revisions r JOIN eogp.venue_spaces s ON s.organization_id=r.organization_id AND s.id=r.venue_space_id
  WHERE r.organization_id=p_org AND r.id=p_revision AND eogp.venue_editor_has_permission(p_org,p_actor,s.venue_id,s.id,true) FOR UPDATE OF r;
 IF NOT FOUND THEN RAISE EXCEPTION 'native layout unavailable' USING ERRCODE='P0002';END IF;
 SELECT venue_id INTO venue_uuid FROM eogp.venue_spaces WHERE organization_id=p_org AND id=revision.venue_space_id;
 SELECT * INTO edit FROM eogp.venue_layout_edits WHERE organization_id=p_org AND revision_id=p_revision FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'earlier layout format is not reviewable here' USING ERRCODE='P2653';END IF;
 IF revision.published_at IS NOT NULL OR p_version IS DISTINCT FROM edit.version THEN RAISE EXCEPTION 'layout changed; reload it' USING ERRCODE='P2651';END IF;
 PERFORM eogp.assert_native_venue_graph(p_org,p_revision,revision.geometry);
 current_hash:=encode(sha256(convert_to(jsonb_build_object('geometry',revision.geometry,'semanticSnapshot',revision.semantic_snapshot)::text,'UTF8')),'hex');
 IF current_hash<>revision.content_sha256 THEN RAISE EXCEPTION 'native layout contents changed' USING ERRCODE='P2653';END IF;
 fingerprint:=encode(sha256(convert_to(jsonb_build_array('native-layout-review-v1',p_org,p_actor,p_session,p_revision,edit.version,current_hash)::text,'UTF8')),'hex');
 UPDATE eogp.venue_layout_edits SET review_id=review_uuid,review_session_id=p_session,review_fingerprint=fingerprint
  WHERE organization_id=p_org AND revision_id=p_revision;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','venue.layout_reviewed.v1','venue_layout',p_revision,jsonb_build_object('version',edit.version));
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,venue_uuid,revision.venue_space_id,true,true);
 PERFORM 1 FROM eogp.venue_space_revisions r JOIN eogp.venue_layout_edits m ON m.organization_id=r.organization_id AND m.revision_id=r.id
  WHERE r.organization_id=p_org AND r.id=p_revision AND r.published_at IS NULL AND r.geometry=revision.geometry
   AND r.semantic_snapshot=revision.semantic_snapshot AND r.content_sha256=current_hash AND m.version=edit.version
   AND m.review_id=review_uuid AND m.review_session_id=p_session AND m.review_fingerprint=fingerprint;
 IF NOT FOUND THEN RAISE EXCEPTION 'layout changed during review' USING ERRCODE='P2651';END IF;
 PERFORM eogp.assert_native_venue_graph(p_org,p_revision,revision.geometry);
 warnings:='["CAPACITY_NOT_APPROVED_BY_LAYOUT","EVENT_PLANS_UNCHANGED","STAFF_GEOMETRY_ONLY"]'::jsonb;
 IF revision.geometry->'calibration'='null'::jsonb THEN warnings:=warnings||'"UNCALIBRATED_LOGICAL_COORDINATES"'::jsonb;END IF;
 IF jsonb_array_length(revision.geometry->'objects')=0 THEN warnings:=warnings||'"EMPTY_LAYOUT"'::jsonb;END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(revision.geometry->'objects') o WHERE o->>'kind'='feature' AND o->>'featureKind'='entrance') THEN
  warnings:=warnings||'"NO_ENTRANCE_MARKED"'::jsonb;END IF;
 RETURN jsonb_build_object('revisionId',p_revision,'version',edit.version,'reviewId',review_uuid,'fingerprint',fingerprint,
  'venueName',revision.semantic_snapshot->>'venueName','spaceName',revision.semantic_snapshot->>'spaceName','document',revision.geometry,'warnings',warnings);
END;
$$;

CREATE FUNCTION eogp.publish_editor_layout(p_org uuid,p_actor uuid,p_session uuid,p_command uuid,p_revision uuid,p_version integer,p_review uuid,p_fingerprint text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE request_hash text; recovered jsonb; revision eogp.venue_space_revisions; edit eogp.venue_layout_edits;
 venue_uuid uuid; fingerprint text; current_hash text; published timestamptz;
BEGIN
 request_hash:=encode(sha256(convert_to(jsonb_build_array('layout.publish',p_revision,p_version,p_review,p_fingerprint,p_confirm)::text,'UTF8')),'hex');
 recovered:=eogp.recover_venue_editor_command(p_org,p_actor,p_session,p_command,'layout.publish',request_hash);
 IF recovered IS NOT NULL THEN RETURN recovered;END IF;
 IF p_confirm IS DISTINCT FROM true OR p_review IS NULL OR p_fingerprint IS NULL THEN RAISE EXCEPTION 'explicit native layout confirmation required' USING ERRCODE='22023';END IF;
 SELECT r.* INTO revision FROM eogp.venue_space_revisions r JOIN eogp.venue_spaces s ON s.organization_id=r.organization_id AND s.id=r.venue_space_id
  WHERE r.organization_id=p_org AND r.id=p_revision AND eogp.venue_editor_has_permission(p_org,p_actor,s.venue_id,s.id,true) FOR UPDATE OF r;
 IF NOT FOUND THEN RAISE EXCEPTION 'native layout unavailable' USING ERRCODE='P0002';END IF;
 SELECT venue_id INTO venue_uuid FROM eogp.venue_spaces WHERE organization_id=p_org AND id=revision.venue_space_id;
 SELECT * INTO edit FROM eogp.venue_layout_edits WHERE organization_id=p_org AND revision_id=p_revision FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'earlier layout format is not publishable here' USING ERRCODE='P2653';END IF;
 IF revision.published_at IS NOT NULL OR p_version IS DISTINCT FROM edit.version OR edit.review_id IS DISTINCT FROM p_review
  OR edit.review_session_id IS DISTINCT FROM p_session OR edit.review_fingerprint IS DISTINCT FROM p_fingerprint THEN
  RAISE EXCEPTION 'native layout review changed; review it again' USING ERRCODE='P2651';END IF;
 PERFORM eogp.assert_native_venue_graph(p_org,p_revision,revision.geometry);
 current_hash:=encode(sha256(convert_to(jsonb_build_object('geometry',revision.geometry,'semanticSnapshot',revision.semantic_snapshot)::text,'UTF8')),'hex');
 fingerprint:=encode(sha256(convert_to(jsonb_build_array('native-layout-review-v1',p_org,p_actor,p_session,p_revision,edit.version,current_hash)::text,'UTF8')),'hex');
 IF current_hash<>revision.content_sha256 OR fingerprint<>p_fingerprint THEN RAISE EXCEPTION 'native layout contents changed after review' USING ERRCODE='P2651';END IF;
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,venue_uuid,revision.venue_space_id,true,true);
 PERFORM 1 FROM eogp.venue_space_revisions r JOIN eogp.venue_layout_edits m ON m.organization_id=r.organization_id AND m.revision_id=r.id
  WHERE r.organization_id=p_org AND r.id=p_revision AND r.published_at IS NULL AND r.geometry=revision.geometry
   AND r.semantic_snapshot=revision.semantic_snapshot AND r.content_sha256=current_hash AND m.version=edit.version
   AND m.review_id=p_review AND m.review_session_id=p_session AND m.review_fingerprint=p_fingerprint;
 IF NOT FOUND THEN RAISE EXCEPTION 'native layout changed during final review' USING ERRCODE='P2651';END IF;
 PERFORM eogp.assert_native_venue_graph(p_org,p_revision,revision.geometry);
 UPDATE eogp.venue_layout_edits SET review_id=NULL,review_session_id=NULL,review_fingerprint=NULL WHERE organization_id=p_org AND revision_id=p_revision;
 published:=clock_timestamp();
 UPDATE eogp.venue_space_revisions SET published_at=published WHERE organization_id=p_org AND id=p_revision AND published_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'native layout was already published' USING ERRCODE='P2651';END IF;
 RETURN eogp.record_venue_editor_command(p_org,p_actor,p_session,p_command,'layout.publish',request_hash,venue_uuid,revision.venue_space_id,
  jsonb_build_object('revisionId',p_revision,'revisionNumber',revision.revision_number,'publishedAt',published,'contentHash',current_hash));
END;
$$;

CREATE FUNCTION eogp.read_editor_layouts(p_org uuid,p_actor uuid,p_session uuid,p_space uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE room eogp.venue_spaces; items jsonb; venue_active boolean;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,false,true);
 IF p_space IS NULL OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid layout page' USING ERRCODE='22023';END IF;
 SELECT * INTO room FROM eogp.venue_spaces s WHERE s.organization_id=p_org AND s.id=p_space
  AND eogp.venue_editor_has_permission(p_org,p_actor,s.venue_id,s.id,false) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'space unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,room.venue_id,room.id,false,false);
 SELECT status='active' INTO venue_active FROM eogp.venues WHERE organization_id=p_org AND id=room.venue_id;
 SELECT coalesce(jsonb_agg(value ORDER BY revision_number DESC),'[]'::jsonb) INTO items FROM(
  SELECT r.revision_number,jsonb_build_object('revisionId',r.id,'revisionNumber',r.revision_number,'version',m.version,
   'publishedAt',r.published_at,'supported',m.revision_id IS NOT NULL,'baseRevisionId',m.base_revision_id) value
  FROM eogp.venue_space_revisions r LEFT JOIN eogp.venue_layout_edits m ON m.organization_id=r.organization_id AND m.revision_id=r.id
  WHERE r.organization_id=p_org AND r.venue_space_id=room.id ORDER BY r.revision_number DESC OFFSET p_offset LIMIT 51) page;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,room.venue_id,room.id,false);
 RETURN jsonb_build_object('space',jsonb_build_object('spaceId',room.id,'venueId',room.venue_id,'code',room.code,'name',room.name,
   'canManage',venue_active AND room.status='active' AND eogp.venue_editor_has_permission(p_org,p_actor,room.venue_id,room.id,true)),
  'layouts',(SELECT coalesce(jsonb_agg(value ORDER BY n),'[]'::jsonb) FROM jsonb_array_elements(items) WITH ORDINALITY entries(value,n) WHERE n<=50),
  'nextOffset',CASE WHEN jsonb_array_length(items)>50 THEN p_offset+50 END);
END;
$$;

CREATE FUNCTION eogp.read_editor_layout(p_org uuid,p_actor uuid,p_session uuid,p_revision uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE revision eogp.venue_space_revisions; edit eogp.venue_layout_edits; room eogp.venue_spaces; venue_active boolean; current_hash text;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,NULL,NULL,false,true);
 SELECT r.* INTO revision FROM eogp.venue_space_revisions r JOIN eogp.venue_spaces s ON s.organization_id=r.organization_id AND s.id=r.venue_space_id
  WHERE r.organization_id=p_org AND r.id=p_revision AND eogp.venue_editor_has_permission(p_org,p_actor,s.venue_id,s.id,false) FOR SHARE OF r;
 IF NOT FOUND THEN RAISE EXCEPTION 'native layout unavailable' USING ERRCODE='P0002';END IF;
 SELECT * INTO edit FROM eogp.venue_layout_edits WHERE organization_id=p_org AND revision_id=p_revision FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'earlier layout format is not rendered here' USING ERRCODE='P2653';END IF;
 SELECT * INTO room FROM eogp.venue_spaces WHERE organization_id=p_org AND id=revision.venue_space_id FOR SHARE;
 SELECT status='active' INTO venue_active FROM eogp.venues WHERE organization_id=p_org AND id=room.venue_id FOR SHARE;
 PERFORM eogp.assert_venue_editor_final(p_org,p_actor,p_session,room.venue_id,room.id,false,false);
 PERFORM eogp.assert_native_venue_graph(p_org,p_revision,revision.geometry);
 current_hash:=encode(sha256(convert_to(jsonb_build_object('geometry',revision.geometry,'semanticSnapshot',revision.semantic_snapshot)::text,'UTF8')),'hex');
 IF current_hash<>revision.content_sha256 THEN RAISE EXCEPTION 'native layout contents changed' USING ERRCODE='P2653';END IF;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_session,room.venue_id,room.id,false);
 RETURN jsonb_build_object('revisionId',p_revision,'revisionNumber',revision.revision_number,'version',edit.version,'publishedAt',revision.published_at,
  'supported',true,'baseRevisionId',edit.base_revision_id,'spaceId',room.id,'venueId',room.venue_id,
  'venueName',revision.semantic_snapshot->>'venueName','spaceName',revision.semantic_snapshot->>'spaceName',
  'canManage',venue_active AND room.status='active' AND eogp.venue_editor_has_permission(p_org,p_actor,room.venue_id,room.id,true),'document',revision.geometry);
END;
$$;

-- Own the venue/editor write boundary; retain existing SELECT consumers and owner
-- fixture/command access. No prior data, routine or managed permission is changed.
REVOKE INSERT,UPDATE,DELETE ON eogp.venues,eogp.venue_buildings,eogp.venue_levels,eogp.venue_spaces,
 eogp.venue_space_revisions,eogp.spatial_layers,eogp.spatial_objects FROM eventor_runtime;

REVOKE ALL ON FUNCTION eogp.venue_editor_has_permission(uuid,uuid,uuid,uuid,boolean,boolean),
 eogp.assert_venue_editor_authority(uuid,uuid,uuid,uuid,uuid,boolean,boolean),
 eogp.assert_venue_editor_final(uuid,uuid,uuid,uuid,uuid,boolean,boolean),
 eogp.guard_published_native_layout_edit(),eogp.validate_native_venue_document(jsonb),
 eogp.recover_venue_editor_command(uuid,uuid,uuid,uuid,text,text),
 eogp.record_venue_editor_command(uuid,uuid,uuid,uuid,text,text,uuid,uuid,jsonb),
 eogp.assert_venue_editor_command_final(uuid,uuid,uuid,uuid),
 eogp.create_editor_venue(uuid,uuid,uuid,uuid,text,text),eogp.create_editor_space(uuid,uuid,uuid,uuid,uuid,text),
 eogp.persist_native_venue_document(uuid,uuid,jsonb),eogp.read_venue_editor_workspace(uuid,uuid,uuid,integer),
 eogp.read_venue_editor_spaces(uuid,uuid,uuid,uuid,integer),eogp.assert_native_venue_graph(uuid,uuid,jsonb),
 eogp.start_editor_layout(uuid,uuid,uuid,uuid,uuid,uuid,integer),eogp.save_editor_layout(uuid,uuid,uuid,uuid,uuid,integer,jsonb),
 eogp.review_editor_layout(uuid,uuid,uuid,uuid,integer),eogp.publish_editor_layout(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,boolean),
 eogp.read_editor_layouts(uuid,uuid,uuid,uuid,integer),eogp.read_editor_layout(uuid,uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.create_editor_venue(uuid,uuid,uuid,uuid,text,text),eogp.create_editor_space(uuid,uuid,uuid,uuid,uuid,text),
 eogp.start_editor_layout(uuid,uuid,uuid,uuid,uuid,uuid,integer),eogp.save_editor_layout(uuid,uuid,uuid,uuid,uuid,integer,jsonb),
 eogp.review_editor_layout(uuid,uuid,uuid,uuid,integer),eogp.publish_editor_layout(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,boolean),
 eogp.read_venue_editor_workspace(uuid,uuid,uuid,integer),eogp.read_venue_editor_spaces(uuid,uuid,uuid,uuid,integer),
 eogp.read_editor_layouts(uuid,uuid,uuid,uuid,integer),eogp.read_editor_layout(uuid,uuid,uuid,uuid),
 eogp.assert_venue_editor_command_final(uuid,uuid,uuid,uuid)
 TO eventor_runtime;
