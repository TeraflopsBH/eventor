-- Working ADR0068. Additive safe-copy boundary; published SQL1–251 is unchanged.
CREATE UNIQUE INDEX audit_event_draft_copy_nonce_idx ON eogp.audit_events
 (organization_id,actor_membership_id,(safe_metadata->>'copyNonceHash'))
 WHERE action='event.draft_copied.v1';

CREATE FUNCTION eogp.assert_event_draft_copy_authority(p_org uuid,p_actor uuid,p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current event copy actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s
  JOIN eogp.organization_memberships m ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF s,m,u,o;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org
  AND membership_id=p_actor AND revoked_at IS NULL AND expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'current event copy session required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'event.manage');
 IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.scope_kind='organization'
   AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code='event.manage') THEN
  RAISE EXCEPTION 'current organization event creation authority required' USING ERRCODE='42501';END IF;
END;
$function$;

CREATE FUNCTION eogp.event_draft_copy_source(p_org uuid,p_source uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE e eogp.events; s eogp.event_schedule_revisions; outlines jsonb; evidence jsonb; n integer; fingerprint text;
BEGIN
 SELECT * INTO e FROM eogp.events WHERE organization_id=p_org AND id=p_source;
 IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE='P0002';END IF;
 SELECT * INTO s FROM eogp.event_schedule_revisions WHERE organization_id=p_org AND event_id=p_source ORDER BY revision_number DESC LIMIT 1;
 SELECT count(*) INTO n FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_source;
 IF n>200 THEN RAISE EXCEPTION 'source program exceeds the supported copy review limit' USING ERRCODE='P2524';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('sessionId',id,'code',code,'title',title,'status',status,'detailsRevision',details_revision,'copyable',code ~ '^[A-Z0-9][A-Z0-9_-]{1,79}$' AND title=btrim(title) AND length(title) BETWEEN 2 AND 250) ORDER BY id),'[]'::jsonb),
  coalesce(jsonb_agg(jsonb_build_array(id,code,title,status,details_revision,extract(epoch FROM starts_at),extract(epoch FROM ends_at),timezone_name) ORDER BY id),'[]'::jsonb)
 INTO outlines,evidence FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_source;
 fingerprint:=encode(sha256(convert_to(jsonb_build_array('event-draft-copy-v1',p_org,p_actor,e.id,e.event_code,e.title,e.description_internal,
  e.status,e.details_revision,e.current_revision,e.timezone_name,s.id,s.revision_number,extract(epoch FROM s.starts_at),extract(epoch FROM s.ends_at),s.timezone_name,evidence)::text,'UTF8')),'hex');
 RETURN jsonb_build_object('sourceEventId',e.id,'eventCode',e.event_code,'title',e.title,'descriptionInternal',e.description_internal,
  'status',e.status,'detailsRevision',e.details_revision,'currentRevision',e.current_revision,'timezoneName',e.timezone_name,
  'startsAt',s.starts_at,'endsAt',s.ends_at,'scheduleTimezoneName',s.timezone_name,'sessions',outlines,'reviewFingerprint',fingerprint,
  'maximumSelectedSessions',100);
END;
$function$;

CREATE FUNCTION eogp.read_event_draft_copy_context(p_org uuid,p_source uuid,p_actor uuid,p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE result jsonb;
BEGIN
 PERFORM eogp.assert_event_draft_copy_authority(p_org,p_actor,p_session);
 PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_source FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE='P0002';END IF;
 PERFORM 1 FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_source ORDER BY id FOR SHARE;
 result:=eogp.event_draft_copy_source(p_org,p_source,p_actor);
 PERFORM eogp.assert_event_draft_copy_authority(p_org,p_actor,p_session);
 RETURN result;
END;
$function$;

CREATE FUNCTION eogp.read_event_draft_copy_receipt(p_org uuid,p_source uuid,p_actor uuid,p_session uuid,p_nonce text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE metadata jsonb;
BEGIN
 PERFORM eogp.assert_event_draft_copy_authority(p_org,p_actor,p_session);
 IF p_nonce IS NULL OR length(p_nonce) NOT BETWEEN 8 AND 200 THEN RAISE EXCEPTION 'invalid event copy request key' USING ERRCODE='22023';END IF;
 SELECT safe_metadata INTO metadata FROM eogp.audit_events WHERE organization_id=p_org AND actor_membership_id=p_actor
  AND action='event.draft_copied.v1' AND safe_metadata->>'copyNonceHash'=encode(sha256(convert_to(p_nonce,'UTF8')),'hex');
 IF metadata IS NULL THEN RAISE EXCEPTION 'event copy receipt not found' USING ERRCODE='P0002';END IF;
 IF metadata->>'sourceEventId' IS DISTINCT FROM p_source::text THEN RAISE EXCEPTION 'event copy request key already used' USING ERRCODE='P2522';END IF;
 PERFORM eogp.assert_event_draft_copy_authority(p_org,p_actor,p_session);
 RETURN metadata->'receipt';
END;
$function$;

CREATE FUNCTION eogp.copy_organizer_event_draft(p_org uuid,p_source uuid,p_actor uuid,p_session uuid,p_nonce text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE context jsonb; metadata jsonb; request_hash text; nonce_hash text; created jsonb; copied jsonb:='[]'::jsonb;
 selected uuid[]; outline record; session_result jsonb; receipt jsonb; starts_at timestamptz; ends_at timestamptz;
BEGIN
 PERFORM eogp.assert_event_draft_copy_authority(p_org,p_actor,p_session);
 IF p_nonce IS NULL OR length(p_nonce) NOT BETWEEN 8 AND 200 OR jsonb_typeof(p_input) IS DISTINCT FROM 'object'
  OR (SELECT count(*) FROM jsonb_object_keys(p_input))<>10
  OR NOT(p_input ?& ARRAY['reviewFingerprint','eventCode','title','startsAt','endsAt','timezoneName','copyDescription','sessionIds','reviewed','resolution'])
  OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR p_input->>'resolution' IS DISTINCT FROM 'copy_selected_into_separate_draft'
  OR jsonb_typeof(p_input->'reviewFingerprint') IS DISTINCT FROM 'string' OR p_input->>'reviewFingerprint' !~ '^[0-9a-f]{64}$'
  OR jsonb_typeof(p_input->'eventCode') IS DISTINCT FROM 'string' OR length(p_input->>'eventCode') NOT BETWEEN 2 AND 80
  OR jsonb_typeof(p_input->'title') IS DISTINCT FROM 'string' OR length(p_input->>'title') NOT BETWEEN 2 AND 250
  OR jsonb_typeof(p_input->'startsAt') IS DISTINCT FROM 'string' OR jsonb_typeof(p_input->'endsAt') IS DISTINCT FROM 'string'
  OR jsonb_typeof(p_input->'timezoneName') IS DISTINCT FROM 'string' OR length(p_input->>'timezoneName') NOT BETWEEN 1 AND 80
  OR jsonb_typeof(p_input->'copyDescription') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(p_input->'sessionIds') IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'invalid event copy review or choices' USING ERRCODE='22023';END IF;
 IF jsonb_array_length(p_input->'sessionIds')>100 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_input->'sessionIds') value
  WHERE jsonb_typeof(value)<>'string' OR value#>>'{}' !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$') THEN
  RAISE EXCEPTION 'invalid selected session outlines' USING ERRCODE='22023';END IF;
 SELECT coalesce(array_agg(value::uuid),'{}'::uuid[]) INTO selected FROM jsonb_array_elements_text(p_input->'sessionIds');
 IF cardinality(selected)<>(SELECT count(DISTINCT requested.session_id) FROM unnest(selected) AS requested(session_id)) THEN RAISE EXCEPTION 'duplicate selected session outline' USING ERRCODE='22023';END IF;
 IF p_input->>'startsAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$'
  OR p_input->>'endsAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$' THEN
  RAISE EXCEPTION 'absolute event dates required' USING ERRCODE='22023';END IF;
 BEGIN starts_at:=(p_input->>'startsAt')::timestamptz;ends_at:=(p_input->>'endsAt')::timestamptz;
 EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'invalid new event timing' USING ERRCODE='22023';END;
 IF NOT isfinite(starts_at) OR NOT isfinite(ends_at) OR ends_at<=starts_at THEN RAISE EXCEPTION 'invalid new event timing' USING ERRCODE='22023';END IF;
 request_hash:=encode(sha256(convert_to(jsonb_build_array(p_source,p_input)::text,'UTF8')),'hex');
 nonce_hash:=encode(sha256(convert_to(p_nonce,'UTF8')),'hex');
 PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_source FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_event_draft_copy_authority(p_org,p_actor,p_session);
 SELECT safe_metadata INTO metadata FROM eogp.audit_events WHERE organization_id=p_org AND actor_membership_id=p_actor
  AND action='event.draft_copied.v1' AND safe_metadata->>'copyNonceHash'=nonce_hash;
 IF metadata IS NOT NULL THEN
  IF metadata->>'requestHash' IS DISTINCT FROM request_hash THEN RAISE EXCEPTION 'event copy request key already used' USING ERRCODE='P2522';END IF;
  RETURN metadata->'receipt';
 END IF;
 PERFORM 1 FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_source ORDER BY id FOR SHARE;
 context:=eogp.event_draft_copy_source(p_org,p_source,p_actor);
 IF context->>'reviewFingerprint' IS DISTINCT FROM p_input->>'reviewFingerprint' THEN
  RAISE EXCEPTION 'event source changed; review again' USING ERRCODE='P2521';END IF;
 IF EXISTS(SELECT 1 FROM unnest(selected) AS requested(session_id) WHERE NOT EXISTS(SELECT 1 FROM eogp.event_sessions es
  WHERE es.organization_id=p_org AND es.event_id=p_source AND es.id=requested.session_id)) THEN
  RAISE EXCEPTION 'selected session is not in the reviewed source' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_source AND id=ANY(selected)
  AND (code !~ '^[A-Z0-9][A-Z0-9_-]{1,79}$' OR title<>btrim(title) OR length(title) NOT BETWEEN 2 AND 250)) THEN
  RAISE EXCEPTION 'selected legacy session outline needs separate correction' USING ERRCODE='P2523';END IF;
 created:=eogp.create_organizer_event(p_org,p_actor,p_input->>'eventCode',p_input->>'title',
  CASE WHEN (p_input->>'copyDescription')::boolean THEN context->>'descriptionInternal' ELSE NULL END,
  starts_at,ends_at,p_input->>'timezoneName','{}'::jsonb,'{}'::jsonb);
 FOR outline IN SELECT id,code,title FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_source AND id=ANY(selected) ORDER BY id LOOP
  session_result:=eogp.create_organizer_event_session(p_org,(created->>'eventId')::uuid,p_actor,outline.code,outline.title,NULL,NULL);
  copied:=copied||jsonb_build_array(jsonb_build_object('sourceSessionId',outline.id,'sessionId',session_result->>'sessionId'));
 END LOOP;
 receipt:=jsonb_build_object('sourceEventId',p_source,'eventId',created->>'eventId','createdAs','draft','copiedSessions',copied,'descriptionCopied',(p_input->>'copyDescription')::boolean);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,reason_code,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.draft_copied.v1','event',(created->>'eventId')::uuid,'reviewed_event_draft_copy',
  jsonb_build_object('sourceEventId',p_source,'copyNonceHash',nonce_hash,'requestHash',request_hash,'reviewFingerprint',p_input->>'reviewFingerprint','receipt',receipt));
 PERFORM eogp.assert_event_draft_copy_authority(p_org,p_actor,p_session);
 RETURN receipt;
END;
$function$;

REVOKE ALL ON FUNCTION eogp.assert_event_draft_copy_authority(uuid,uuid,uuid),eogp.event_draft_copy_source(uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.read_event_draft_copy_context(uuid,uuid,uuid,uuid),
 eogp.read_event_draft_copy_receipt(uuid,uuid,uuid,uuid,text),eogp.copy_organizer_event_draft(uuid,uuid,uuid,uuid,text,jsonb)
 FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_event_draft_copy_context(uuid,uuid,uuid,uuid),
 eogp.read_event_draft_copy_receipt(uuid,uuid,uuid,uuid,text),eogp.copy_organizer_event_draft(uuid,uuid,uuid,uuid,text,jsonb) TO eventor_runtime;
