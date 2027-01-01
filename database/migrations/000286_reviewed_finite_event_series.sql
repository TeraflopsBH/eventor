-- ADR0103 additive candidate286. Published1–285 stays byte-for-byte frozen.
CREATE TABLE eogp.event_series_applications (
 organization_id uuid NOT NULL REFERENCES eogp.organizations(id),series_id uuid NOT NULL,
 version integer NOT NULL CHECK(version BETWEEN 1 AND 100),command_id uuid NOT NULL,
 actor_name_snapshot text NOT NULL,actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL REFERENCES eogp.user_sessions(id),
 configuration jsonb NOT NULL,request jsonb NOT NULL,resolved jsonb NOT NULL,children jsonb NOT NULL,receipt jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,series_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 CHECK(jsonb_typeof(configuration)='object' AND jsonb_typeof(request)='object' AND jsonb_typeof(receipt)='object'),
 CHECK(jsonb_typeof(children)='array' AND jsonb_array_length(children) BETWEEN 1 AND 100),CHECK(isfinite(recorded_at))
);
CREATE TABLE eogp.event_series_occurrences (
 organization_id uuid NOT NULL,series_id uuid NOT NULL,ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 100),
 application_version integer NOT NULL,event_id uuid NOT NULL,creation_receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,series_id,ordinal),UNIQUE(organization_id,event_id),
 FOREIGN KEY(organization_id,series_id,application_version) REFERENCES eogp.event_series_applications(organization_id,series_id,version),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 CHECK(jsonb_typeof(creation_receipt)='object')
);
DO $$ DECLARE selected text;BEGIN
 FOREACH selected IN ARRAY ARRAY['event_series_applications','event_series_occurrences'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',selected);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',selected);
  EXECUTE format('CREATE POLICY tenant_isolation ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',selected);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',selected);
  EXECUTE format('CREATE TRIGGER event_series_immutable BEFORE UPDATE OR DELETE ON eogp.%I FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history()',selected);
 END LOOP;
END $$;
CREATE UNIQUE INDEX event_series_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action='event.series.applied.v1';
CREATE TRIGGER guard_event_series_audit_writer BEFORE INSERT ON eogp.audit_events FOR EACH ROW
 WHEN(NEW.action='event.series.applied.v1') EXECUTE FUNCTION eogp.guard_timetable_audit_writer();


CREATE FUNCTION eogp.event_series_hash(p_value jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
 SELECT encode(sha256(convert_to(p_value::text,'UTF8')),'hex');
$$;

CREATE FUNCTION eogp.event_series_object(p_value jsonb,p_keys text[]) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
BEGIN
 IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
  OR NOT(p_value ?& p_keys) OR p_value-p_keys<>'{}'::jsonb THEN
  RAISE EXCEPTION 'only complete documented series fields are accepted' USING ERRCODE='22023';END IF;
END;
$$;

CREATE FUNCTION eogp.event_series_integer(p_value jsonb,p_min integer,p_max integer) RETURNS integer
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE n numeric;
BEGIN
 IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'number' OR p_value::text !~ '^[0-9]+$' THEN
  RAISE EXCEPTION 'invalid whole series number' USING ERRCODE='22023';END IF;
 n:=p_value::text::numeric;
 IF n<p_min OR n>p_max THEN RAISE EXCEPTION 'series number exceeds supported bounds' USING ERRCODE='22023';END IF;
 RETURN n::integer;
END;
$$;

CREATE FUNCTION eogp.event_series_text(p_value jsonb,p_min integer,p_max integer) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE s text:=p_value#>>'{}';
BEGIN
 IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'string' OR s IS DISTINCT FROM btrim(s)
  OR length(s) NOT BETWEEN p_min AND p_max OR s ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'invalid series text' USING ERRCODE='22023';END IF;
 RETURN s;
END;
$$;

CREATE FUNCTION eogp.event_series_local(p_value jsonb) RETURNS timestamp
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE s text:=eogp.event_series_text(p_value,16,16);t timestamp;
BEGIN
 IF s !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$' THEN
  RAISE EXCEPTION 'exact local series minute required' USING ERRCODE='22023';END IF;
 BEGIN t:=s::timestamp;EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RAISE EXCEPTION 'invalid local series calendar minute' USING ERRCODE='22023';END;
 IF NOT isfinite(t) OR extract(year FROM t) NOT BETWEEN 1970 AND 2100 OR to_char(t,'YYYY-MM-DD"T"HH24:MI')<>s THEN
  RAISE EXCEPTION 'local series years1970–2100 required' USING ERRCODE='22023';END IF;
 RETURN t;
END;
$$;

CREATE FUNCTION eogp.validate_event_series_configuration(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE count_value integer;interval_value integer;factor integer;start_value timestamp;item jsonb;ordinal_value integer;
 seen integer[]:='{}';previous integer:=0;zone text;
BEGIN
 PERFORM eogp.event_series_object(p_value,ARRAY['title','timezoneName','startsAtLocal','frequency','interval','count','durationSeconds','exclusions','overrides']);
 PERFORM eogp.event_series_text(p_value->'title',2,250);
 zone:=eogp.event_series_text(p_value->'timezoneName',2,80);
 IF zone ~ '^[+-]' OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=zone) THEN
  RAISE EXCEPTION 'named series timezone required' USING ERRCODE='22023';END IF;
 start_value:=eogp.event_series_local(p_value->'startsAtLocal');
 IF jsonb_typeof(p_value->'frequency') IS DISTINCT FROM 'string' OR p_value->>'frequency' NOT IN('daily','weekly') THEN
  RAISE EXCEPTION 'daily or weekly recurrence required' USING ERRCODE='22023';END IF;
 factor:=CASE WHEN p_value->>'frequency'='weekly' THEN 7 ELSE 1 END;
 interval_value:=eogp.event_series_integer(p_value->'interval',1,52);count_value:=eogp.event_series_integer(p_value->'count',1,100);
 PERFORM eogp.event_series_integer(p_value->'durationSeconds',1,604800);
 IF extract(year FROM start_value+make_interval(days=>(count_value-1)*interval_value*factor))>2100 THEN
  RAISE EXCEPTION 'recurrence exceeds supported year2100' USING ERRCODE='22023';END IF;
 IF jsonb_typeof(p_value->'exclusions') IS DISTINCT FROM 'array' OR jsonb_array_length(p_value->'exclusions')>count_value
  OR jsonb_typeof(p_value->'overrides') IS DISTINCT FROM 'array' OR jsonb_array_length(p_value->'overrides')>count_value THEN
  RAISE EXCEPTION 'invalid bounded series exceptions' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_value->'exclusions') LOOP
  ordinal_value:=eogp.event_series_integer(item,1,count_value);
  IF ordinal_value<=previous THEN RAISE EXCEPTION 'exclusions require unique ascending ordinals' USING ERRCODE='22023';END IF;
  previous:=ordinal_value;
 END LOOP;
 previous:=0;
 FOR item IN SELECT value FROM jsonb_array_elements(p_value->'overrides') LOOP
  PERFORM eogp.event_series_object(item,ARRAY['ordinal','startsAtLocal','title','durationSeconds']);
  ordinal_value:=eogp.event_series_integer(item->'ordinal',1,count_value);
  IF ordinal_value<=previous THEN RAISE EXCEPTION 'overrides require unique ascending ordinals' USING ERRCODE='22023';END IF;
  previous:=ordinal_value;PERFORM eogp.event_series_local(item->'startsAtLocal');
  PERFORM eogp.event_series_text(item->'title',2,250);PERFORM eogp.event_series_integer(item->'durationSeconds',1,604800);
 END LOOP;
 RETURN p_value;
END;
$$;

CREATE FUNCTION eogp.event_series_choices(p_series uuid,p_configuration jsonb,p_choices jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE config jsonb:=eogp.validate_event_series_configuration(p_configuration);item jsonb;override_value jsonb;ordinal_value integer;previous integer:=0;
 local_value timestamp;start_value timestamptz;duration_value integer;title_value text;result jsonb:='[]';start_text text;
BEGIN
 IF p_series IS NULL OR p_choices IS NULL OR jsonb_typeof(p_choices) IS DISTINCT FROM 'array' OR jsonb_array_length(p_choices)>100 THEN
  RAISE EXCEPTION 'bounded explicit series choices required' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_choices) LOOP
  PERFORM eogp.event_series_object(item,ARRAY['ordinal','startsAt']);
  ordinal_value:=eogp.event_series_integer(item->'ordinal',1,(config->>'count')::integer);
  IF ordinal_value<=previous OR config->'exclusions' @> jsonb_build_array(ordinal_value) THEN
   RAISE EXCEPTION 'choices require ascending nonexcluded distinct ordinals' USING ERRCODE='22023';END IF;
  previous:=ordinal_value;
  SELECT value INTO override_value FROM jsonb_array_elements(config->'overrides') WHERE (value->>'ordinal')::integer=ordinal_value;
  local_value:=CASE WHEN override_value IS NOT NULL THEN eogp.event_series_local(override_value->'startsAtLocal') ELSE eogp.event_series_local(config->'startsAtLocal')+
   make_interval(days=>(ordinal_value-1)*(config->>'interval')::integer*CASE WHEN config->>'frequency'='weekly' THEN 7 ELSE 1 END) END;
  duration_value:=coalesce((override_value->>'durationSeconds')::integer,(config->>'durationSeconds')::integer);
  title_value:=coalesce(override_value->>'title',config->>'title');start_text:=eogp.event_series_text(item->'startsAt',20,20);
  IF start_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$' THEN
   RAISE EXCEPTION 'exact UTC series candidate required' USING ERRCODE='22023';END IF;
  BEGIN start_value:=start_text::timestamptz;EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
   RAISE EXCEPTION 'invalid exact UTC series candidate' USING ERRCODE='22023';END;
  IF to_char(start_value,'YYYY-MM-DD"T"HH24:MI:SS"Z"') IS DISTINCT FROM start_text THEN
   RAISE EXCEPTION 'canonical exact UTC series candidate required' USING ERRCODE='22023';END IF;
  IF NOT isfinite(start_value) OR start_value AT TIME ZONE (config->>'timezoneName') IS DISTINCT FROM local_value THEN
   RAISE EXCEPTION 'series candidate does not match current timezone/local minute' USING ERRCODE='P2864';END IF;
  result:=result||jsonb_build_array(jsonb_build_object('ordinal',ordinal_value,'title',title_value,
   'startsAtLocal',to_char(local_value,'YYYY-MM-DD"T"HH24:MI'),'durationSeconds',duration_value,
   'startsAt',start_value,'endsAt',start_value+make_interval(secs=>duration_value),
   'eventCode','SR'||upper(replace(p_series::text,'-',''))||'-'||lpad(ordinal_value::text,3,'0')));
 END LOOP;
 RETURN result;
END;
$$;

CREATE FUNCTION eogp.assert_event_series_authority(p_org uuid,p_actor uuid,p_session uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE checked_at timestamptz;
BEGIN
 -- Reuse the closed actual-session event-creation lock protocol; no legacy grants change.
 PERFORM eogp.assert_event_setup_authority(p_org,p_actor,p_session);
 checked_at:=clock_timestamp();
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.organization_id=p_org AND s.id=p_session AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>checked_at AND m.status='active' AND u.status='active' AND o.status='active')
  OR NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.scope_kind='organization' AND g.revoked_at IS NULL
    AND(g.expires_at IS NULL OR g.expires_at>checked_at) AND rp.permission_code='event.manage') THEN
  RAISE EXCEPTION 'current selected session and organization event creation authority required' USING ERRCODE='42501';END IF;
END;
$$;


CREATE FUNCTION eogp.event_series_source(p_org uuid,p_series uuid,p_before integer DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT jsonb_build_object('seriesId',p_series,'version',coalesce((SELECT max(version) FROM eogp.event_series_applications
  WHERE organization_id=p_org AND series_id=p_series AND(p_before IS NULL OR version<p_before)),0),
 'created',coalesce((SELECT jsonb_agg(jsonb_build_object('ordinal',ordinal,'eventId',event_id) ORDER BY ordinal)
  FROM eogp.event_series_occurrences WHERE organization_id=p_org AND series_id=p_series
   AND(p_before IS NULL OR application_version<p_before)),'[]'::jsonb));
$$;

CREATE FUNCTION eogp.preview_event_series(p_org uuid,p_actor uuid,p_session uuid,p_series uuid,p_configuration jsonb,p_choices jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE config jsonb;resolved jsonb;source jsonb;original jsonb;fingerprint text;conflicts jsonb;
BEGIN
 PERFORM eogp.assert_event_series_authority(p_org,p_actor,p_session);
 IF p_series IS NULL THEN RAISE EXCEPTION 'series identity required' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:series:'||p_org::text||':'||p_series::text,0));
 config:=eogp.validate_event_series_configuration(p_configuration);resolved:=eogp.event_series_choices(p_series,config,p_choices);
 SELECT configuration INTO original FROM eogp.event_series_applications WHERE organization_id=p_org AND series_id=p_series ORDER BY version LIMIT 1;
 IF original IS NOT NULL AND original IS DISTINCT FROM config THEN RAISE EXCEPTION 'series configuration is immutable; use independent owning edits' USING ERRCODE='P2861';END IF;
 source:=eogp.event_series_source(p_org,p_series);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(resolved) choice JOIN eogp.event_series_occurrences prior
  ON prior.organization_id=p_org AND prior.series_id=p_series AND prior.ordinal=(choice->>'ordinal')::integer) THEN
  RAISE EXCEPTION 'an occurrence already has an independent event' USING ERRCODE='P2861';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('firstOrdinal',a.value->'ordinal','secondOrdinal',b.value->'ordinal')
  ORDER BY (a.value->>'ordinal')::integer,(b.value->>'ordinal')::integer),'[]'::jsonb) INTO conflicts
  FROM jsonb_array_elements(resolved) a CROSS JOIN jsonb_array_elements(resolved) b
  WHERE (a.value->>'ordinal')::integer<(b.value->>'ordinal')::integer
   AND (a.value->>'startsAt')::timestamptz<(b.value->>'endsAt')::timestamptz
   AND (b.value->>'startsAt')::timestamptz<(a.value->>'endsAt')::timestamptz;
 fingerprint:=eogp.event_series_hash(jsonb_build_array('event-series-review-v1',p_org,p_actor,p_session,p_series,source,config,resolved));
 PERFORM eogp.assert_event_series_authority(p_org,p_actor,p_session);
 RETURN jsonb_build_object('seriesId',p_series,'expectedVersion',(source->>'version')::integer,'configuration',config,'created',source->'created',
  'sourceFingerprint',eogp.event_series_hash(source),'reviewFingerprint',fingerprint,'selected',resolved,'overlaps',conflicts,
  'canApply',jsonb_array_length(resolved)>0,'asOf',clock_timestamp());
END;
$$;

CREATE FUNCTION eogp.assert_event_series_record(p_org uuid,p_series uuid,p_version integer,p_current boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_series_applications;child jsonb;chosen jsonb;original jsonb;expected jsonb;index_value integer:=0;source jsonb;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'series tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_series_applications WHERE organization_id=p_org AND series_id=p_series AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'series application unavailable' USING ERRCODE='P0002';END IF;
 source:=eogp.event_series_source(p_org,p_series,p_version);
 IF r.request->'expectedVersion' IS DISTINCT FROM to_jsonb(p_version-1) OR (source->>'version')::integer<>p_version-1
  OR r.configuration IS DISTINCT FROM (SELECT configuration FROM eogp.event_series_applications WHERE organization_id=p_org AND series_id=p_series ORDER BY version LIMIT 1)
  OR r.configuration IS DISTINCT FROM r.request->'configuration' OR r.request->'reviewed' IS DISTINCT FROM 'true'::jsonb
  OR r.request->'acknowledgedIndependentDrafts' IS DISTINCT FROM 'true'::jsonb
  OR r.request->>'sourceFingerprint' IS DISTINCT FROM eogp.event_series_hash(source)
  OR r.request->>'reviewFingerprint' IS DISTINCT FROM eogp.event_series_hash(jsonb_build_array('event-series-review-v1',p_org,r.actor_membership_id,r.staff_session_id,p_series,source,r.configuration,r.resolved))
  OR jsonb_array_length(r.resolved)<>jsonb_array_length(r.children)
  OR(SELECT count(*) FROM eogp.event_series_occurrences WHERE organization_id=p_org AND series_id=p_series AND application_version=p_version)<>jsonb_array_length(r.children)
  OR(SELECT count(DISTINCT value->>'ordinal') FROM jsonb_array_elements(r.children))<>jsonb_array_length(r.children)
  OR(SELECT count(DISTINCT value->'receipt'->>'eventId') FROM jsonb_array_elements(r.children))<>jsonb_array_length(r.children) THEN
  RAISE EXCEPTION 'incomplete original series source or occurrence seals' USING ERRCODE='P2862';END IF;
 FOR child IN SELECT value FROM jsonb_array_elements(r.children) LOOP
  chosen:=r.resolved->index_value;index_value:=index_value+1;original:=child->'receipt';
  expected:=jsonb_build_object('eventId',original->'eventId','eventCode',chosen->'eventCode','title',chosen->'title',
   'descriptionInternal',NULL,'status','draft','detailsRevision',1,'currentRevision',1,'scheduleRevisionId',original->'scheduleRevisionId',
   'startsAt',chosen->'startsAt','endsAt',chosen->'endsAt','timezoneName',r.configuration->'timezoneName');
  IF child->'ordinal' IS DISTINCT FROM chosen->'ordinal' OR original IS DISTINCT FROM expected
   OR NOT EXISTS(SELECT 1 FROM eogp.event_series_occurrences o WHERE o.organization_id=p_org AND o.series_id=p_series
    AND o.ordinal=(child->>'ordinal')::integer AND o.application_version=p_version AND o.event_id=(original->>'eventId')::uuid AND o.creation_receipt=original)
   OR NOT EXISTS(SELECT 1 FROM eogp.events e WHERE e.organization_id=p_org AND e.id=(original->>'eventId')::uuid AND e.created_by_membership_id=r.actor_membership_id)
   OR NOT EXISTS(SELECT 1 FROM eogp.event_schedule_revisions s WHERE s.organization_id=p_org AND s.event_id=(original->>'eventId')::uuid
    AND s.id=(original->>'scheduleRevisionId')::uuid AND s.revision_number=1 AND s.starts_at=(chosen->>'startsAt')::timestamptz
    AND s.ends_at=(chosen->>'endsAt')::timestamptz AND s.timezone_name=r.configuration->>'timezoneName')
   OR NOT EXISTS(SELECT 1 FROM eogp.audit_events a WHERE a.organization_id=p_org AND a.actor_membership_id=r.actor_membership_id
    AND a.action='event.created' AND a.aggregate_type='event' AND a.aggregate_id=(original->>'eventId')::uuid
    AND a.safe_metadata=jsonb_build_object('eventCode',chosen->'eventCode','detailsRevision',1,'scheduleRevision',1)) THEN
   RAISE EXCEPTION 'canonical independent event creation evidence incomplete' USING ERRCODE='P2862';END IF;
  IF p_current AND(NOT EXISTS(SELECT 1 FROM eogp.events e WHERE e.organization_id=p_org AND e.id=(original->>'eventId')::uuid
    AND e.event_code=chosen->>'eventCode' AND e.title=chosen->>'title' AND e.description_internal IS NULL AND e.status='draft'
    AND e.details_revision=1 AND e.current_revision=1 AND e.timezone_name=r.configuration->>'timezoneName')
   OR EXISTS(SELECT 1 FROM eogp.event_capability_overrides o WHERE o.organization_id=p_org AND o.event_id=(original->>'eventId')::uuid)
   OR NOT EXISTS(SELECT 1 FROM eogp.event_capability_sets s JOIN eogp.event_capability_revisions v
    ON v.organization_id=s.organization_id AND v.capability_set_id=s.id AND v.revision_number=s.current_revision_number
    WHERE s.organization_id=p_org AND s.event_id=(original->>'eventId')::uuid AND s.current_revision_number=1 AND v.capabilities='{}' AND v.state='draft')) THEN
   RAISE EXCEPTION 'new canonical draft changed during series application' USING ERRCODE='P2861';END IF;
 END LOOP;
 expected:=jsonb_build_object('seriesId',r.series_id,'version',r.version,'commandId',r.command_id,'recordedAt',r.recorded_at,
  'created',r.children,'recordedByName',r.actor_name_snapshot,'reason',r.request->'reason');
 IF r.receipt IS DISTINCT FROM expected OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org
  AND actor_membership_id=r.actor_membership_id AND actor_kind='membership' AND action='event.series.applied.v1' AND aggregate_type='event_series'
  AND aggregate_id=p_series AND safe_metadata=r.receipt)
  OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.series.applied.v1' AND aggregate_type='event_series'
   AND aggregate_id=p_series AND payload=r.receipt AND idempotency_key='event-series:'||r.actor_membership_id::text||':'||r.command_id::text) THEN
  RAISE EXCEPTION 'series receipt/audit/outbox effects incomplete' USING ERRCODE='P2862';END IF;
 IF p_current AND((SELECT max(version) FROM eogp.event_series_applications WHERE organization_id=p_org AND series_id=p_series)<>p_version
  OR r.resolved IS DISTINCT FROM eogp.event_series_choices(p_series,r.configuration,r.request->'choices')) THEN
  RAISE EXCEPTION 'series head or timezone source changed during application' USING ERRCODE='P2861';END IF;
END;
$$;

CREATE FUNCTION eogp.recover_event_series(p_org uuid,p_actor uuid,p_session uuid,p_series uuid,p_command uuid,p_input jsonb,p_current boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_series_applications;
BEGIN
 PERFORM eogp.assert_event_series_authority(p_org,p_actor,p_session);
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:series:'||p_org::text||':'||p_series::text,0));
 SELECT * INTO r FROM eogp.event_series_applications WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND THEN RAISE EXCEPTION 'original series command unavailable' USING ERRCODE='P0002';END IF;
 IF r.series_id IS DISTINCT FROM p_series OR r.request IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'series command records different choices' USING ERRCODE='P2861';END IF;
 PERFORM eogp.assert_event_series_record(p_org,p_series,r.version,p_current);
 PERFORM eogp.assert_event_series_authority(p_org,p_actor,p_session);
 RETURN r.receipt;
END;
$$;

CREATE FUNCTION eogp.execute_event_series(p_org uuid,p_actor uuid,p_session uuid,p_series uuid,p_command uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE prepared jsonb;r eogp.event_series_applications;choice jsonb;created jsonb;children_value jsonb:='[]';ordinal_value integer;
BEGIN
 PERFORM eogp.assert_event_series_authority(p_org,p_actor,p_session);
 IF p_series IS NULL OR p_command IS NULL THEN RAISE EXCEPTION 'series and command identities required' USING ERRCODE='22023';END IF;
 PERFORM eogp.event_series_object(p_input,ARRAY['configuration','choices','expectedVersion','sourceFingerprint','reviewFingerprint','reviewed','acknowledgedIndependentDrafts','reason']);
 PERFORM eogp.event_series_integer(p_input->'expectedVersion',0,99);PERFORM eogp.event_series_text(p_input->'reason',2,2000);
 IF p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR p_input->'acknowledgedIndependentDrafts' IS DISTINCT FROM 'true'::jsonb THEN
  RAISE EXCEPTION 'explicit independent-draft review required' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:series:'||p_org::text||':'||p_series::text,0));
 SELECT * INTO r FROM eogp.event_series_applications WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF FOUND THEN RETURN jsonb_build_object('createdNow',false,'receipt',eogp.recover_event_series(p_org,p_actor,p_session,p_series,p_command,p_input,false));END IF;
 prepared:=eogp.preview_event_series(p_org,p_actor,p_session,p_series,p_input->'configuration',p_input->'choices');
 IF p_input->'expectedVersion' IS DISTINCT FROM prepared->'expectedVersion'
  OR p_input->'sourceFingerprint' IS DISTINCT FROM prepared->'sourceFingerprint' OR p_input->'reviewFingerprint' IS DISTINCT FROM prepared->'reviewFingerprint'
  OR prepared->'canApply' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'series review changed or contains no new selected occurrence' USING ERRCODE='P2861';END IF;
 FOR choice IN SELECT value FROM jsonb_array_elements(prepared->'selected') LOOP
  created:=eogp.create_organizer_event(p_org,p_actor,choice->>'eventCode',choice->>'title',NULL,
   (choice->>'startsAt')::timestamptz,(choice->>'endsAt')::timestamptz,p_input->'configuration'->>'timezoneName','{}','{}');
  children_value:=children_value||jsonb_build_array(jsonb_build_object('ordinal',choice->'ordinal','receipt',created));
 END LOOP;
 r.organization_id:=p_org;r.series_id:=p_series;r.version:=(prepared->>'expectedVersion')::integer+1;r.command_id:=p_command;
 SELECT u.display_name INTO r.actor_name_snapshot FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 r.actor_membership_id:=p_actor;r.staff_session_id:=p_session;r.configuration:=p_input->'configuration';r.request:=p_input;
 r.resolved:=prepared->'selected';r.children:=children_value;r.recorded_at:=clock_timestamp();
 r.receipt:=jsonb_build_object('seriesId',p_series,'version',r.version,'commandId',p_command,'recordedAt',r.recorded_at,'created',children_value,'recordedByName',r.actor_name_snapshot,'reason',p_input->'reason');
 SET CONSTRAINTS event_series_complete DEFERRED;
 INSERT INTO eogp.event_series_applications VALUES(r.*);
 FOR choice IN SELECT value FROM jsonb_array_elements(children_value) LOOP
  INSERT INTO eogp.event_series_occurrences(organization_id,series_id,ordinal,application_version,event_id,creation_receipt)
   VALUES(p_org,p_series,(choice->>'ordinal')::integer,r.version,(choice->'receipt'->>'eventId')::uuid,choice->'receipt');
 END LOOP;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','event.series.applied.v1','event_series',p_series,r.receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
  VALUES(p_org,'event.series.applied.v1','event_series',p_series,r.receipt,'event-series:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_event_series_record(p_org,p_series,r.version,true);PERFORM eogp.assert_event_series_authority(p_org,p_actor,p_session);
 RETURN jsonb_build_object('createdNow',true,'receipt',r.receipt);
END;
$$;

CREATE FUNCTION eogp.event_series_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 PERFORM eogp.assert_event_series_record(NEW.organization_id,NEW.series_id,NEW.version,true);
 PERFORM eogp.assert_event_series_authority(NEW.organization_id,NEW.actor_membership_id,NEW.staff_session_id);
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER event_series_complete AFTER INSERT ON eogp.event_series_applications
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.event_series_complete();


CREATE FUNCTION eogp.read_event_series(p_org uuid,p_actor uuid,p_session uuid,p_series uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_series_applications;history jsonb;
BEGIN
 PERFORM eogp.assert_event_series_authority(p_org,p_actor,p_session);
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:series:'||p_org::text||':'||p_series::text,0));
 SELECT * INTO r FROM eogp.event_series_applications WHERE organization_id=p_org AND series_id=p_series ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'series unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_event_series_record(p_org,p_series,version,false) FROM eogp.event_series_applications WHERE organization_id=p_org AND series_id=p_series ORDER BY version;
 SELECT jsonb_agg(receipt ORDER BY version) INTO history FROM eogp.event_series_applications WHERE organization_id=p_org AND series_id=p_series;
 PERFORM eogp.assert_event_series_authority(p_org,p_actor,p_session);
 RETURN jsonb_build_object('seriesId',p_series,'version',r.version,'configuration',r.configuration,
  'created',eogp.event_series_source(p_org,p_series)->'created','history',history,'asOf',clock_timestamp());
END;
$$;

CREATE FUNCTION eogp.list_event_series(p_org uuid,p_actor uuid,p_session uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE result jsonb;n integer;
BEGIN
 PERFORM eogp.assert_event_series_authority(p_org,p_actor,p_session);
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'invalid series page offset' USING ERRCODE='22023';END IF;
 WITH latest AS(SELECT DISTINCT ON(series_id) * FROM eogp.event_series_applications WHERE organization_id=p_org ORDER BY series_id,version DESC),
 page AS(SELECT * FROM latest ORDER BY recorded_at DESC,series_id LIMIT 50 OFFSET p_offset)
 SELECT coalesce(jsonb_agg(jsonb_build_object('seriesId',series_id,'version',version,'title',configuration->'title',
  'timezoneName',configuration->'timezoneName','count',configuration->'count','createdCount',(SELECT count(*) FROM eogp.event_series_occurrences o WHERE o.organization_id=p_org AND o.series_id=page.series_id),
  'recordedAt',recorded_at,'recordedByName',actor_name_snapshot) ORDER BY recorded_at DESC,series_id),'[]'::jsonb),count(*) INTO result,n FROM page;
 IF n=50 AND p_offset+50>100000 AND(SELECT count(DISTINCT series_id) FROM eogp.event_series_applications WHERE organization_id=p_org)>p_offset+50 THEN
  RAISE EXCEPTION 'series listing exceeds supported complete paging bound' USING ERRCODE='P2863';END IF;
 PERFORM eogp.assert_event_series_authority(p_org,p_actor,p_session);
 RETURN jsonb_build_object('series',result,'nextOffset',CASE WHEN n=50 AND p_offset+50<=100000 THEN p_offset+50 ELSE NULL END,'asOf',clock_timestamp());
END;
$$;

DO $$ DECLARE routine record;BEGIN
 FOR routine IN SELECT oid::regprocedure::text signature FROM pg_proc WHERE pronamespace='eogp'::regnamespace
 AND proname IN('assert_event_series_authority','assert_event_series_record','event_series_choices','event_series_complete','event_series_hash','event_series_integer','event_series_local','event_series_object','event_series_source','event_series_text','execute_event_series','list_event_series','preview_event_series','read_event_series','recover_event_series','validate_event_series_configuration') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine.signature);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION eogp.preview_event_series(uuid,uuid,uuid,uuid,jsonb,jsonb),eogp.execute_event_series(uuid,uuid,uuid,uuid,uuid,jsonb),eogp.recover_event_series(uuid,uuid,uuid,uuid,uuid,jsonb,boolean),eogp.read_event_series(uuid,uuid,uuid,uuid),eogp.list_event_series(uuid,uuid,uuid,integer) TO eventor_runtime;
