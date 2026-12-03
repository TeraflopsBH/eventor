-- Prepare a proposal, never a replacement booking or an effective amendment.
CREATE TABLE eogp.booking_date_amendment_preparations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,booking_id uuid NOT NULL,request_id uuid NOT NULL,
 source_version_id uuid NOT NULL,source_snapshot_id uuid NOT NULL,source_draft_revision_id uuid NOT NULL,
 amendment_draft_id uuid NOT NULL,prepared_draft_revision_id uuid NOT NULL,
 original_values_sha256 text NOT NULL CHECK(original_values_sha256~'^[a-f0-9]{64}$'),
 preparation_fingerprint text NOT NULL CHECK(preparation_fingerprint~'^[a-f0-9]{64}$'),
 prepared_values_sha256 text NOT NULL CHECK(prepared_values_sha256~'^[a-f0-9]{64}$'),
 prepared_by_membership_id uuid NOT NULL,prepared_at timestamptz NOT NULL DEFAULT clock_timestamp()
  CHECK(isfinite(prepared_at) AND extract(year FROM prepared_at) BETWEEN 1 AND 9999),
 UNIQUE(organization_id,id),UNIQUE(organization_id,booking_id,request_id),UNIQUE(organization_id,amendment_draft_id),
 FOREIGN KEY(organization_id,booking_id,request_id) REFERENCES eogp.booking_date_change_requests(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,source_version_id) REFERENCES eogp.booking_commercial_source_versions(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,source_snapshot_id) REFERENCES eogp.booking_confirmed_snapshots(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,source_draft_revision_id) REFERENCES eogp.booking_draft_revisions(organization_id,id),
 FOREIGN KEY(organization_id,amendment_draft_id,prepared_draft_revision_id) REFERENCES eogp.booking_draft_revisions(organization_id,draft_id,id),
 FOREIGN KEY(organization_id,prepared_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
ALTER TABLE eogp.booking_date_amendment_preparations ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_date_amendment_preparations FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_date_amendment_preparations_owner ON eogp.booking_date_amendment_preparations TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_date_amendment_preparations FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_date_amendment_preparations_append_only BEFORE UPDATE OR DELETE ON eogp.booking_date_amendment_preparations
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

CREATE FUNCTION eogp.assert_booking_date_amendment_permission(p_org uuid,p_booking uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 PERFORM eogp.assert_booking_draft_permission(p_org,NULL,p_actor,'booking.draft.manage');
 IF p_booking IS NULL THEN RAISE EXCEPTION 'booking is required' USING ERRCODE='22023';END IF;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_date_amendment_permission(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Internal encrypted projection: the API must explicitly allowlist preview
-- fields. Write orchestration takes the booking update lock before decryption,
-- avoiding a shared-to-update lock upgrade between competing preparations.
CREATE FUNCTION eogp.read_booking_date_amendment_preparation(p_org uuid,p_booking uuid,p_request uuid,p_actor uuid,p_for_write boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE b eogp.booking_records%ROWTYPE;r eogp.booking_date_change_requests%ROWTYPE;d eogp.booking_drafts%ROWTYPE;
 original eogp.booking_draft_revisions%ROWTYPE;existing jsonb;source jsonb;preview jsonb;spaces jsonb;resources jsonb;data jsonb;
 source_version uuid;delta interval;target_start timestamptz;target_end timestamptz;original_hash text;line_count integer;valid boolean;
BEGIN
 PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
 IF p_request IS NULL OR p_for_write IS NULL THEN RAISE EXCEPTION 'exact preparation scope is required' USING ERRCODE='22023';END IF;
 IF p_for_write THEN SELECT * INTO b FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR UPDATE;
 ELSE SELECT * INTO b FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;END IF;
 valid:=FOUND;PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
 IF NOT valid THEN RAISE EXCEPTION 'booking not found' USING ERRCODE='P0002';END IF;
 SELECT * INTO r FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=p_booking AND id=p_request FOR SHARE;
 valid:=FOUND;PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
 IF NOT valid THEN RAISE EXCEPTION 'date-change request not found' USING ERRCODE='P0002';END IF;
 SELECT jsonb_build_object('preparationId',p.id,'draftId',p.amendment_draft_id,'preparedRevisionId',p.prepared_draft_revision_id,
  'draftStatus',draft.status,'currentRevisionNumber',draft.current_revision_number,'preparedAt',p.prepared_at)
 INTO existing FROM eogp.booking_date_amendment_preparations p JOIN eogp.booking_drafts draft ON draft.organization_id=p.organization_id AND draft.id=p.amendment_draft_id
 WHERE p.organization_id=p_org AND p.booking_id=p_booking AND p.request_id=p_request;
 IF existing IS NOT NULL THEN
  PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
  RETURN jsonb_build_object('bookingId',p_booking,'bookingCode',b.booking_code,'requestId',p_request,'canPrepare',false,'existingDraft',existing,'advisoryOnly',true);
 END IF;
 source:=eogp.booking_date_change_source(p_org,p_booking);
 IF NOT coalesce((source->>'supported')::boolean,false) THEN RAISE EXCEPTION 'a supported current initial booking source is required' USING ERRCODE='55000';END IF;
 SELECT source_version_id INTO source_version FROM eogp.booking_date_change_source_bindings WHERE organization_id=p_org AND booking_id=p_booking AND request_id=p_request;
 IF source_version IS NULL OR source_version IS DISTINCT FROM (source->>'commercialSourceVersionId')::uuid
  OR r.source_snapshot_id IS DISTINCT FROM (source->>'sourceSnapshotId')::uuid OR r.source_booking_revision<>b.revision_number
  OR r.source_fingerprint IS DISTINCT FROM source->>'sourceFingerprint' THEN
  RAISE EXCEPTION 'date-change source changed; record a fresh reviewed request' USING ERRCODE='40001';END IF;
 -- Original revisions are immutable. Do not lock their aggregate after taking
 -- the booking lock: original confirmation retries lock draft before booking.
 SELECT revision.* INTO original FROM eogp.booking_offer_revisions offer JOIN eogp.booking_draft_revisions revision ON revision.organization_id=offer.organization_id AND revision.id=offer.draft_revision_id
 WHERE offer.organization_id=p_org AND offer.id=b.source_offer_revision_id AND offer.state='accepted';
 IF NOT FOUND THEN RAISE EXCEPTION 'recorded original draft lineage is unavailable' USING ERRCODE='55000';END IF;
 SELECT * INTO d FROM eogp.booking_drafts WHERE organization_id=p_org AND id=original.draft_id;
 IF NOT FOUND OR d.status<>'confirmed' OR d.current_revision_number<>original.revision_number
  OR original.requested_start IS NULL OR original.requested_end IS NULL OR NOT isfinite(original.requested_start) OR NOT isfinite(original.requested_end)
  OR extract(year FROM original.requested_start) NOT BETWEEN 1 AND 9999 OR extract(year FROM original.requested_end) NOT BETWEEN 1 AND 9999
  OR original.requested_end<=original.requested_start OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=original.timezone_name)
  OR original.values_snapshot->>'encryption' IS DISTINCT FROM 'ECP1' OR original.values_snapshot->>'contactKind' IS DISTINCT FROM 'other'
  OR original.values_snapshot->>'schemaVersion' IS DISTINCT FROM '1' OR jsonb_typeof(original.values_snapshot->'schemaVersion') IS DISTINCT FROM 'number'
  OR jsonb_typeof(original.values_snapshot->'ciphertextBase64') IS DISTINCT FROM 'string' THEN
  RAISE EXCEPTION 'original draft requires supported reviewed dates and encrypted answers' USING ERRCODE='55000';END IF;
 delta:=r.proposed_reference_starts_at-r.source_reference_starts_at;
 target_start:=original.requested_start+delta;target_end:=original.requested_end+delta;
 IF NOT isfinite(target_start) OR NOT isfinite(target_end) OR target_start<=clock_timestamp() OR target_end<=target_start
  OR extract(year FROM target_start) NOT BETWEEN 1 AND 9999 OR extract(year FROM target_end) NOT BETWEEN 1 AND 9999 THEN
  RAISE EXCEPTION 'the proposed requested window requires a fresh future review' USING ERRCODE='55000';END IF;
 IF EXISTS(SELECT 1 FROM eogp.booking_draft_space_lines line JOIN eogp.venue_spaces space ON space.organization_id=line.organization_id AND space.id=line.venue_space_id
  WHERE line.organization_id=p_org AND line.draft_revision_id=original.id AND (line.notes IS NOT NULL OR space.status<>'active'
   OR (line.requested_capacity IS NOT NULL AND space.capacity IS NOT NULL AND line.requested_capacity>space.capacity))) THEN
  RAISE EXCEPTION 'original space configuration requires explicit source review' USING ERRCODE='55000';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('sourceSpaceLineId',line.id,'venueSpaceId',line.venue_space_id,'blockKind',line.block_kind,
  'startsAt',block.proposed_starts_at,'endsAt',block.proposed_ends_at,'requestedCapacity',line.requested_capacity) ORDER BY line.id),'[]'::jsonb)
 INTO spaces FROM eogp.booking_draft_space_lines line
 JOIN eogp.venue_space_time_blocks actual ON actual.organization_id=line.organization_id AND actual.booking_id=p_booking AND actual.venue_space_id=line.venue_space_id
  AND actual.starts_at=line.starts_at AND actual.ends_at=line.ends_at AND actual.status='confirmed'
 JOIN eogp.booking_date_change_blocks block ON block.organization_id=actual.organization_id AND block.booking_id=actual.booking_id AND block.request_id=p_request AND block.source_space_block_id=actual.id
 WHERE line.organization_id=p_org AND line.draft_revision_id=original.id;
 SELECT count(*) INTO line_count FROM eogp.booking_draft_space_lines WHERE organization_id=p_org AND draft_revision_id=original.id;
 IF line_count>50 OR jsonb_array_length(spaces)<>line_count OR line_count<>(SELECT count(*) FROM eogp.booking_date_change_blocks WHERE organization_id=p_org AND request_id=p_request AND source_space_block_id IS NOT NULL) THEN
  RAISE EXCEPTION 'space reservation lineage requires explicit source review' USING ERRCODE='55000';END IF;
 IF EXISTS(SELECT 1 FROM eogp.booking_resource_lines line JOIN eogp.resource_types type ON type.organization_id=line.organization_id AND type.id=line.resource_type_id
  WHERE line.organization_id=p_org AND line.draft_revision_id=original.id AND (NOT type.reservable OR line.requested_quantity<=0
   OR line.requested_quantity::text IN ('NaN','Infinity','-Infinity') OR jsonb_typeof(line.value_snapshot)<>'object')) THEN
  RAISE EXCEPTION 'resource configuration requires explicit source review' USING ERRCODE='55000';END IF;
 IF EXISTS((SELECT resource_type_id,line_code,label_snapshot,requested_quantity::text,value_snapshot::text FROM eogp.booking_resource_lines WHERE organization_id=p_org AND draft_revision_id=original.id)
  EXCEPT ALL(SELECT resource_type_id,line_code,label_snapshot,requested_quantity::text,value_snapshot::text FROM eogp.booking_resource_lines WHERE organization_id=p_org AND booking_id=p_booking))
 OR EXISTS((SELECT resource_type_id,line_code,label_snapshot,requested_quantity::text,value_snapshot::text FROM eogp.booking_resource_lines WHERE organization_id=p_org AND booking_id=p_booking)
  EXCEPT ALL(SELECT resource_type_id,line_code,label_snapshot,requested_quantity::text,value_snapshot::text FROM eogp.booking_resource_lines WHERE organization_id=p_org AND draft_revision_id=original.id)) THEN
  RAISE EXCEPTION 'resource contract lineage requires explicit source review' USING ERRCODE='55000';END IF;
 IF EXISTS(SELECT 1 FROM eogp.booking_resource_lines line WHERE line.organization_id=p_org AND line.booking_id=p_booking
  AND (NOT EXISTS(SELECT 1 FROM eogp.resource_reservations res WHERE res.organization_id=p_org AND res.booking_id=p_booking AND res.booking_resource_line_id=line.id AND res.status='confirmed')
   OR EXISTS(SELECT 1 FROM eogp.resource_reservations res WHERE res.organization_id=p_org AND res.booking_id=p_booking AND res.booking_resource_line_id=line.id AND res.status='confirmed'
    GROUP BY res.starts_at,res.ends_at HAVING sum(res.quantity)::numeric<>line.requested_quantity))) THEN
  RAISE EXCEPTION 'resource reservation lineage requires explicit source review' USING ERRCODE='55000';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('sourceResourceLineId',id,'resourceTypeId',resource_type_id,'lineCode',line_code,'label',label_snapshot,
  'requestedQuantity',requested_quantity,'values',value_snapshot) ORDER BY id),'[]'::jsonb) INTO resources FROM eogp.booking_resource_lines WHERE organization_id=p_org AND draft_revision_id=original.id;
 IF jsonb_array_length(resources)>100 THEN RAISE EXCEPTION 'too many resource lines for supported preparation' USING ERRCODE='55000';END IF;
 preview:=eogp.preview_booking_date_change(p_org,p_booking,p_actor,r.proposed_reference_starts_at);
 original_hash:=encode(sha256(convert_to(original.values_snapshot::text,'UTF8')),'hex');
 data:=jsonb_build_object('purpose','booking_date_amendment_draft','version',1,'actor',p_actor,'requestId',p_request,'sourceVersionId',source_version,
  'sourceSnapshotId',r.source_snapshot_id,'sourceDraftRevisionId',original.id,'originalValuesSha256',original_hash,'availabilityReview',preview->>'reviewFingerprint',
  'requestedStart',target_start,'requestedEnd',target_end,'timezone',original.timezone_name,'spaceLines',spaces,'resourceLines',resources);
 PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
 RETURN jsonb_build_object('bookingId',p_booking,'bookingCode',b.booking_code,'requestId',p_request,'canPrepare',(preview->>'available')::boolean,'existingDraft',NULL,'advisoryOnly',true,
  'sourceVersionId',source_version,'sourceSnapshotId',r.source_snapshot_id,'sourceDraftId',original.draft_id,'sourceDraftRevisionId',original.id,'sourceFormRevisionId',original.source_form_revision_id,
  'sourceValuesSnapshot',original.values_snapshot,'originalValuesSha256',original_hash,'requestedStart',target_start,'requestedEnd',target_end,'timezone',original.timezone_name,
  'spaceLines',spaces,'resourceLines',resources,'blocks',preview->'blocks','reviewFingerprint',encode(sha256(convert_to(data::text,'UTF8')),'hex'));
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_date_amendment_preparation(uuid,uuid,uuid,uuid,boolean) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_booking_date_amendment_preparation(uuid,uuid,uuid,uuid,boolean) TO eventor_runtime;

CREATE FUNCTION eogp.guard_booking_date_amendment_preparation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE context jsonb;draft eogp.booking_drafts%ROWTYPE;revision eogp.booking_draft_revisions%ROWTYPE;expected jsonb;actual jsonb;
BEGIN
 PERFORM eogp.assert_booking_date_amendment_permission(NEW.organization_id,NEW.booking_id,NEW.prepared_by_membership_id);
 context:=eogp.read_booking_date_amendment_preparation(NEW.organization_id,NEW.booking_id,NEW.request_id,NEW.prepared_by_membership_id,true);
 IF NOT coalesce((context->>'canPrepare')::boolean,false) OR context->'existingDraft'<>'null'::jsonb
  OR ROW(NEW.source_version_id,NEW.source_snapshot_id,NEW.source_draft_revision_id,NEW.original_values_sha256,NEW.preparation_fingerprint)
   IS DISTINCT FROM ROW((context->>'sourceVersionId')::uuid,(context->>'sourceSnapshotId')::uuid,(context->>'sourceDraftRevisionId')::uuid,context->>'originalValuesSha256',context->>'reviewFingerprint') THEN
  RAISE EXCEPTION 'preparation must retain the exact reviewed source' USING ERRCODE='23514';END IF;
 SELECT * INTO STRICT draft FROM eogp.booking_drafts WHERE organization_id=NEW.organization_id AND id=NEW.amendment_draft_id;
 SELECT * INTO STRICT revision FROM eogp.booking_draft_revisions WHERE organization_id=NEW.organization_id AND draft_id=draft.id AND id=NEW.prepared_draft_revision_id;
 IF draft.id=(context->>'sourceDraftId')::uuid OR draft.status<>'draft' OR draft.current_revision_number<>1 OR draft.source_inquiry_id IS NOT NULL
  OR draft.created_by_membership_id<>NEW.prepared_by_membership_id OR revision.created_by_membership_id<>NEW.prepared_by_membership_id OR revision.revision_number<>1
  OR revision.source_form_revision_id IS DISTINCT FROM (context->>'sourceFormRevisionId')::uuid
  OR revision.requested_start IS DISTINCT FROM (context->>'requestedStart')::timestamptz OR revision.requested_end IS DISTINCT FROM (context->>'requestedEnd')::timestamptz
  OR revision.timezone_name IS DISTINCT FROM context->>'timezone' OR EXISTS(SELECT 1 FROM eogp.booking_offers WHERE organization_id=NEW.organization_id AND draft_id=draft.id)
  OR NEW.prepared_values_sha256 IS DISTINCT FROM encode(sha256(convert_to(revision.values_snapshot::text,'UTF8')),'hex') THEN
  RAISE EXCEPTION 'preparation must create a separate matching first proposal revision' USING ERRCODE='23514';END IF;
 SELECT coalesce(jsonb_agg(item-'sourceSpaceLineId' ORDER BY (item-'sourceSpaceLineId')::text),'[]'::jsonb) INTO expected FROM jsonb_array_elements(context->'spaceLines') item;
 SELECT coalesce(jsonb_agg(item ORDER BY item::text),'[]'::jsonb) INTO actual FROM(SELECT jsonb_build_object('venueSpaceId',venue_space_id,'blockKind',block_kind,'startsAt',starts_at,'endsAt',ends_at,'requestedCapacity',requested_capacity) item
  FROM eogp.booking_draft_space_lines WHERE organization_id=NEW.organization_id AND draft_revision_id=revision.id) lines;
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'prepared space lines must match the reviewed shift' USING ERRCODE='23514';END IF;
 SELECT coalesce(jsonb_agg(item-'sourceResourceLineId' ORDER BY (item-'sourceResourceLineId')::text),'[]'::jsonb) INTO expected FROM jsonb_array_elements(context->'resourceLines') item;
 SELECT coalesce(jsonb_agg(item ORDER BY item::text),'[]'::jsonb) INTO actual FROM(SELECT jsonb_build_object('resourceTypeId',resource_type_id,'lineCode',line_code,'label',label_snapshot,'requestedQuantity',requested_quantity,'values',value_snapshot) item
  FROM eogp.booking_resource_lines WHERE organization_id=NEW.organization_id AND draft_revision_id=revision.id) lines;
 IF actual IS DISTINCT FROM expected OR EXISTS(SELECT 1 FROM eogp.booking_resource_lines WHERE organization_id=NEW.organization_id AND draft_revision_id=revision.id
  AND (approved_quantity IS NOT NULL OR delivered_quantity IS NOT NULL OR unit_amount IS NOT NULL OR line_total IS NOT NULL)) THEN
  RAISE EXCEPTION 'prepared resources retain planned configuration only' USING ERRCODE='23514';END IF;
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.guard_booking_date_amendment_preparation() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_date_amendment_preparations_exact BEFORE INSERT ON eogp.booking_date_amendment_preparations
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_date_amendment_preparation();

CREATE FUNCTION eogp.create_booking_date_amendment_draft(p_org uuid,p_booking uuid,p_request uuid,p_actor uuid,p_fingerprint text,p_values bytea,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE context jsonb;draft_id uuid:=gen_random_uuid();revision_id uuid:=gen_random_uuid();preparation_id uuid:=gen_random_uuid();envelope jsonb;line jsonb;
BEGIN
 PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
 IF p_fingerprint IS NULL OR p_fingerprint!~'^[a-f0-9]{64}$' OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 2000
  OR p_values IS NULL OR octet_length(p_values)<=32 OR substring(p_values FROM 1 FOR 4)<>convert_to('ECP1','UTF8') THEN
  RAISE EXCEPTION 'reviewed proposal values and reason are required' USING ERRCODE='22023';END IF;
 context:=eogp.read_booking_date_amendment_preparation(p_org,p_booking,p_request,p_actor,true);
 IF context->'existingDraft'<>'null'::jsonb THEN RAISE EXCEPTION 'this date request already has a retained preparation' USING ERRCODE='55000';END IF;
 IF NOT coalesce((context->>'canPrepare')::boolean,false) THEN RAISE EXCEPTION 'replacement availability needs a fresh review' USING ERRCODE='55000';END IF;
 IF p_fingerprint IS DISTINCT FROM context->>'reviewFingerprint' THEN RAISE EXCEPTION 'proposal review changed; refresh before preparing' USING ERRCODE='40001';END IF;
 envelope:=jsonb_build_object('schemaVersion',1,'encryption','ECP1','contactKind','other','ciphertextBase64',encode(p_values,'base64'));
 INSERT INTO eogp.booking_drafts(id,organization_id,source_inquiry_id,created_by_membership_id,status,current_revision_number)
 VALUES(draft_id,p_org,NULL,p_actor,'draft',0);
 INSERT INTO eogp.booking_draft_revisions(id,organization_id,draft_id,revision_number,source_form_revision_id,values_snapshot,requested_start,requested_end,timezone_name,change_reason,created_by_membership_id)
 VALUES(revision_id,p_org,draft_id,1,(context->>'sourceFormRevisionId')::uuid,envelope,(context->>'requestedStart')::timestamptz,(context->>'requestedEnd')::timestamptz,context->>'timezone',btrim(p_reason),p_actor);
 FOR line IN SELECT value FROM jsonb_array_elements(context->'spaceLines') LOOP
  INSERT INTO eogp.booking_draft_space_lines(organization_id,draft_revision_id,venue_space_id,block_kind,starts_at,ends_at,requested_capacity)
  VALUES(p_org,revision_id,(line->>'venueSpaceId')::uuid,line->>'blockKind',(line->>'startsAt')::timestamptz,(line->>'endsAt')::timestamptz,(line->>'requestedCapacity')::integer);
 END LOOP;
 FOR line IN SELECT value FROM jsonb_array_elements(context->'resourceLines') LOOP
  INSERT INTO eogp.booking_resource_lines(organization_id,draft_revision_id,resource_type_id,line_code,label_snapshot,requested_quantity,value_snapshot)
  VALUES(p_org,revision_id,(line->>'resourceTypeId')::uuid,line->>'lineCode',line->>'label',(line->>'requestedQuantity')::numeric,line->'values');
 END LOOP;
 UPDATE eogp.booking_drafts SET current_revision_number=1,updated_at=clock_timestamp() WHERE organization_id=p_org AND id=draft_id;
 INSERT INTO eogp.booking_date_amendment_preparations(id,organization_id,booking_id,request_id,source_version_id,source_snapshot_id,source_draft_revision_id,amendment_draft_id,prepared_draft_revision_id,
  original_values_sha256,preparation_fingerprint,prepared_values_sha256,prepared_by_membership_id)
 VALUES(preparation_id,p_org,p_booking,p_request,(context->>'sourceVersionId')::uuid,(context->>'sourceSnapshotId')::uuid,(context->>'sourceDraftRevisionId')::uuid,draft_id,revision_id,
  context->>'originalValuesSha256',p_fingerprint,encode(sha256(convert_to(envelope::text,'UTF8')),'hex'),p_actor);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,reason_code,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.draft_prepared','booking_record',p_booking,'booking_date_amendment_prepared',
  jsonb_build_object('preparationId',preparation_id,'requestId',p_request,'draftId',draft_id,'draftRevisionId',revision_id,'sourceVersionId',context->>'sourceVersionId','effectiveAmendment',false));
 PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
 IF (context->>'requestedStart')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'proposed requested window expired while preparing' USING ERRCODE='55000';END IF;
 RETURN jsonb_build_object('preparationId',preparation_id,'bookingId',p_booking,'bookingCode',context->>'bookingCode','requestId',p_request,'draftId',draft_id,'draftRevisionId',revision_id,'draftRevisionNumber',1,'status','draft','effectiveAmendment',false);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.create_booking_date_amendment_draft(uuid,uuid,uuid,uuid,text,bytea,text) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.create_booking_date_amendment_draft(uuid,uuid,uuid,uuid,text,bytea,text) TO eventor_runtime;

CREATE FUNCTION eogp.assert_booking_date_amendment_receipt(p_org uuid,p_booking uuid,p_request uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
 PERFORM 1 FROM eogp.booking_date_amendment_preparations WHERE organization_id=p_org AND booking_id=p_booking AND request_id=p_request FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'retained preparation is unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_date_amendment_receipt(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_booking_date_amendment_receipt(uuid,uuid,uuid,uuid) TO eventor_runtime;

CREATE FUNCTION eogp.guard_booking_amendment_preparation_purpose() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE revision_id uuid;
BEGIN
 IF TG_TABLE_SCHEMA<>'eogp' OR TG_TABLE_NAME NOT IN ('booking_records','external_action_capabilities') THEN RAISE EXCEPTION 'unsupported preparation purpose guard' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM NEW.organization_id THEN RAISE EXCEPTION 'preparation purpose tenant mismatch' USING ERRCODE='42501';END IF;
 IF TG_TABLE_NAME='booking_records' THEN revision_id:=NEW.source_offer_revision_id;
 ELSE
  IF NEW.action_code<>'offer_accept' THEN RETURN NEW;END IF;
  revision_id:=NEW.offer_revision_id;
 END IF;
 IF EXISTS(SELECT 1 FROM eogp.booking_offer_revisions revision
  JOIN eogp.booking_draft_revisions draft_revision ON draft_revision.organization_id=revision.organization_id AND draft_revision.id=revision.draft_revision_id
  JOIN eogp.booking_date_amendment_preparations prep ON prep.organization_id=revision.organization_id AND prep.amendment_draft_id=draft_revision.draft_id
  WHERE revision.organization_id=NEW.organization_id AND revision.id=revision_id) THEN
  RAISE EXCEPTION 'an amendment proposal requires its reviewed delivery and replacement workflow' USING ERRCODE='55000';END IF;
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.guard_booking_amendment_preparation_purpose() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_records_amendment_purpose BEFORE INSERT ON eogp.booking_records FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_amendment_preparation_purpose();
CREATE TRIGGER external_capabilities_amendment_purpose BEFORE INSERT ON eogp.external_action_capabilities FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_amendment_preparation_purpose();

-- New purpose-guard waits cannot return an expired ordinary offer/grant.
CREATE OR REPLACE FUNCTION eogp.issue_booking_offer(
  p_organization_id uuid,
  p_offer_id uuid,
  p_actor_membership_id uuid,
  p_capability_token_sha256 text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_offer eogp.booking_offers%ROWTYPE;
  v_revision eogp.booking_offer_revisions%ROWTYPE;
  v_draft_status text;
  v_current_draft_revision_number integer;
  v_offer_draft_id uuid;
  v_price_state text;
  v_price_effective_from timestamptz;
  v_price_effective_until timestamptz;
  v_approval_state text;
  v_policy_status text;
  v_capability_id uuid := gen_random_uuid();
BEGIN
  PERFORM eogp.assert_booking_commercial_permission(
    p_organization_id,p_actor_membership_id,ARRAY['booking.manage']::text[]
  );
  IF p_capability_token_sha256 IS NULL OR p_capability_token_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'offer capability token fingerprint is invalid' USING ERRCODE = '22023';
  END IF;

  SELECT offer.draft_id,draft.status,draft.current_revision_number
    INTO v_offer_draft_id,v_draft_status,v_current_draft_revision_number
    FROM eogp.booking_offers offer
    JOIN eogp.booking_drafts draft
      ON draft.organization_id=offer.organization_id
     AND draft.id=offer.draft_id
   WHERE offer.organization_id=p_organization_id AND offer.id=p_offer_id
   FOR UPDATE OF draft;
  IF NOT FOUND OR v_draft_status <> 'draft' THEN
    RAISE EXCEPTION 'offer draft is no longer editable' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_offer
    FROM eogp.booking_offers
   WHERE organization_id=p_organization_id AND id=p_offer_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking offer not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_revision
    FROM eogp.booking_offer_revisions
   WHERE organization_id=p_organization_id AND offer_id=p_offer_id
   ORDER BY revision_number DESC
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND OR v_revision.state <> 'draft' THEN
    RAISE EXCEPTION 'only the latest prepared offer revision can be issued'
      USING ERRCODE = '55000';
  END IF;
  IF v_revision.valid_until IS NULL OR v_revision.valid_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'offer validity deadline must be in the future'
      USING ERRCODE = '22023';
  END IF;
  IF v_revision.terms_snapshot->>'taxBasis' = 'to_be_confirmed' THEN
    RAISE EXCEPTION 'tax basis must be confirmed before issuing a customer offer'
      USING ERRCODE = '55000';
  END IF;
  IF v_revision.approval_policy_revision_id IS NULL THEN
    RAISE EXCEPTION 'a published approval policy revision must be selected before issuing an offer'
      USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM eogp.booking_draft_revisions dr
     WHERE dr.organization_id=p_organization_id
       AND dr.id=v_revision.draft_revision_id
       AND dr.draft_id=v_offer.draft_id
       AND dr.revision_number=v_current_draft_revision_number
  ) THEN
    RAISE EXCEPTION 'offer is based on a stale draft revision' USING ERRCODE = '40001';
  END IF;

  SELECT revision.state,revision.effective_from,revision.effective_until
    INTO v_price_state,v_price_effective_from,v_price_effective_until
    FROM eogp.booking_price_list_revisions revision
   WHERE revision.organization_id=p_organization_id
     AND revision.id=v_revision.price_list_revision_id
   FOR SHARE;
  IF NOT FOUND OR v_price_state <> 'published'
     OR (v_price_effective_from IS NOT NULL AND v_price_effective_from > clock_timestamp())
     OR (v_price_effective_until IS NOT NULL AND v_price_effective_until <= v_revision.valid_until) THEN
    RAISE EXCEPTION 'the pinned price-list revision is no longer effective for the offer period'
      USING ERRCODE = '55000';
  END IF;

  SELECT policy_revision.state,policy.status
    INTO v_approval_state,v_policy_status
    FROM eogp.booking_approval_policy_revisions policy_revision
    JOIN eogp.booking_approval_policies policy
      ON policy.organization_id=policy_revision.organization_id
     AND policy.id=policy_revision.policy_id
   WHERE policy_revision.organization_id=p_organization_id
     AND policy_revision.id=v_revision.approval_policy_revision_id
   FOR SHARE OF policy_revision,policy;
  IF NOT FOUND OR v_approval_state <> 'published' OR v_policy_status <> 'active' THEN
    RAISE EXCEPTION 'the pinned approval policy is no longer published and active'
      USING ERRCODE = '55000';
  END IF;

  PERFORM eogp.assert_booking_commercial_permission(p_organization_id,p_actor_membership_id,ARRAY['booking.manage']::text[]);
  IF v_revision.valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'offer validity expired while issuing' USING ERRCODE='55000';END IF;

  INSERT INTO eogp.external_action_capabilities (
    id,organization_id,offer_revision_id,action_code,token_sha256,
    expires_at,max_uses,created_by_membership_id
  ) VALUES (
    v_capability_id,p_organization_id,v_revision.id,'offer_accept',
    p_capability_token_sha256,v_revision.valid_until,1,p_actor_membership_id
  );

  -- The purpose guard may wait on preparation metadata. Check the actual
  -- deadline before setting issued_at, as well as before returning a token.
  PERFORM eogp.assert_booking_commercial_permission(p_organization_id,p_actor_membership_id,ARRAY['booking.manage']::text[]);
  IF v_revision.valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'offer validity expired while issuing' USING ERRCODE='55000';END IF;

  UPDATE eogp.booking_offer_revisions
     SET state='issued',issued_at=clock_timestamp()
   WHERE organization_id=p_organization_id AND id=v_revision.id;
  UPDATE eogp.booking_offers SET status='issued'
   WHERE organization_id=p_organization_id AND id=p_offer_id;

  INSERT INTO eogp.audit_events (
    organization_id,actor_organization_id,actor_membership_id,actor_kind,
    action,aggregate_type,aggregate_id,reason_code,safe_metadata
  ) VALUES (
    p_organization_id,p_organization_id,p_actor_membership_id,'membership',
    'booking.offer.issued','booking_offer',p_offer_id,'offer_issued',
    jsonb_build_object(
      'offerRevisionId',v_revision.id,
      'revisionNumber',v_revision.revision_number,
      'validUntil',v_revision.valid_until,
      'externalCapabilityId',v_capability_id
    )
  );

  PERFORM eogp.assert_booking_commercial_permission(p_organization_id,p_actor_membership_id,ARRAY['booking.manage']::text[]);
  IF v_revision.valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'offer validity expired while issuing' USING ERRCODE='55000';END IF;

  RETURN jsonb_build_object(
    'offerId',p_offer_id,
    'offerRevisionId',v_revision.id,
    'revisionNumber',v_revision.revision_number,
    'state','issued',
    'validUntil',v_revision.valid_until,
    'capabilityId',v_capability_id
  );
END;
$function$;
