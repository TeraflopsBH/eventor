-- ADR0094. Unpublished candidate: complete workflow is still in progress.
-- Published SQL1–276 is frozen. No reservation or booking is created here.
CREATE TABLE eogp.event_resource_plan_revisions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 stage text NOT NULL CHECK(stage IN('draft','reviewed','published','withdrawn')),booking_id uuid NOT NULL,timetable_version integer NOT NULL,withdrawn_publication_version integer,
 line_document jsonb NOT NULL CHECK(jsonb_typeof(line_document)='array' AND jsonb_array_length(line_document)<=200),
 source_snapshot jsonb NOT NULL,source_fingerprint text NOT NULL CHECK(source_fingerprint~'^[a-f0-9]{64}$'),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,actor_name_snapshot text NOT NULL,reason text NOT NULL,
 recorded_at timestamptz NOT NULL CHECK(isfinite(recorded_at)),request jsonb NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,event_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,booking_id) REFERENCES eogp.booking_records(organization_id,id),
 FOREIGN KEY(organization_id,event_id,timetable_version) REFERENCES eogp.event_timetable_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,event_id,withdrawn_publication_version) REFERENCES eogp.event_resource_plan_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK((stage='withdrawn')=(withdrawn_publication_version IS NOT NULL)),CHECK(withdrawn_publication_version<version)
);
CREATE TABLE eogp.event_resource_plan_items (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,version integer NOT NULL,line_id uuid NOT NULL,ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 200),
 task_id uuid NOT NULL,reservation_id uuid NOT NULL,quantity integer NOT NULL CHECK(quantity>0),starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,event_id,version,line_id),UNIQUE(organization_id,event_id,version,ordinal),
 FOREIGN KEY(organization_id,event_id,version) REFERENCES eogp.event_resource_plan_revisions(organization_id,event_id,version),
 FOREIGN KEY(organization_id,event_id,task_id) REFERENCES eogp.event_responsibility_assignments(organization_id,event_id,id),
 FOREIGN KEY(organization_id,reservation_id) REFERENCES eogp.resource_reservations(organization_id,id),
 CHECK(isfinite(starts_at) AND isfinite(ends_at) AND ends_at>starts_at)
);
CREATE INDEX resource_plan_booking_idx ON eogp.event_resource_plan_revisions(organization_id,booking_id,event_id,version DESC) WHERE stage IN('published','withdrawn');
DO $$ DECLARE name text;BEGIN
 FOREACH name IN ARRAY ARRAY['event_resource_plan_revisions','event_resource_plan_items'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',name);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',name);
  EXECUTE format('CREATE POLICY tenant_isolation ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',name);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',name);
  EXECUTE format('CREATE TRIGGER resource_plan_immutable BEFORE UPDATE OR DELETE ON eogp.%I FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history()',name);
 END LOOP;
END $$;
CREATE TRIGGER guard_resource_plan_audit_writer BEFORE INSERT ON eogp.audit_events
 FOR EACH ROW WHEN(NEW.action IN('event.resource_plan.draft.v1','event.resource_plan.reviewed.v1','event.resource_plan.published.v1','event.resource_plan.withdrawn.v1'))
 EXECUTE FUNCTION eogp.guard_timetable_audit_writer();
CREATE UNIQUE INDEX resource_plan_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId'))
 WHERE action IN('event.resource_plan.draft.v1','event.resource_plan.reviewed.v1','event.resource_plan.published.v1','event.resource_plan.withdrawn.v1');

CREATE FUNCTION eogp.validate_resource_plan_lines(p_lines jsonb,p_source jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE item jsonb;normalized_window jsonb;line_id uuid;reservation uuid;seen uuid[]:='{}';result jsonb:='[]';
BEGIN
 IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines)>200 THEN RAISE EXCEPTION 'at most200 explicit resource requirements required' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT(item ?& ARRAY['lineId','taskId','reservationId','quantity','startsAt','endsAt'])
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(item) k WHERE k NOT IN('lineId','taskId','reservationId','quantity','startsAt','endsAt'))
   OR jsonb_typeof(item->'lineId') IS DISTINCT FROM 'string' OR(item->>'lineId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR jsonb_typeof(item->'reservationId') IS DISTINCT FROM 'string' OR(item->>'reservationId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number' OR(item->>'quantity')!~'^[1-9][0-9]{0,8}$' THEN RAISE EXCEPTION 'strict resource line identity and positive whole quantity required' USING ERRCODE='22023';END IF;
  line_id:=(item->>'lineId')::uuid;reservation:=(item->>'reservationId')::uuid;
  normalized_window:=eogp.validate_timetable_windows(jsonb_build_array(jsonb_build_object('taskId',item->'taskId','startsAt',item->'startsAt','endsAt',item->'endsAt')))->0;
  IF line_id=ANY(seen) OR(normalized_window->>'endsAt')::timestamptz<=(normalized_window->>'startsAt')::timestamptz
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_source->'timetable'->'windows') t WHERE(t->>'taskId')::uuid=(normalized_window->>'taskId')::uuid)
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_source->'reservations') r WHERE(r->>'reservationId')::uuid=reservation) THEN RAISE EXCEPTION 'unique requirement, placed task, known reservation and positive use normalized_window required' USING ERRCODE='22023';END IF;
  seen:=array_append(seen,line_id);
  result:=result||jsonb_build_array(normalized_window||jsonb_build_object('lineId',line_id,'reservationId',reservation,'quantity',(item->>'quantity')::integer));
 END LOOP;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.analyze_resource_plan(p_org uuid,p_source jsonb,p_lines jsonb,p_external jsonb DEFAULT '[]')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE lines jsonb;item jsonb;task jsonb;reservation jsonb;windows jsonb;resources jsonb;diagnostics jsonb:='[]';total integer:=0;peak bigint;selected uuid;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'resource planning tenant required' USING ERRCODE='42501';END IF;
 -- Never silently truncate another published plan's consumption.
 IF jsonb_typeof(p_external) IS DISTINCT FROM 'array' OR jsonb_array_length(p_external)>10000 THEN RAISE EXCEPTION 'resource coordination scale needs a supported review' USING ERRCODE='P2771';END IF;
 lines:=eogp.validate_resource_plan_lines(p_lines,p_source);
 SELECT jsonb_object_agg(value->>'taskId',value) INTO windows FROM jsonb_array_elements(p_source->'timetable'->'windows');
 SELECT jsonb_object_agg(value->>'reservationId',value) INTO resources FROM jsonb_array_elements(p_source->'reservations');
 FOR item IN SELECT value FROM jsonb_array_elements(lines) LOOP
  task:=windows->(item->>'taskId');reservation:=resources->(item->>'reservationId');
  IF coalesce((reservation->>'usable')::boolean,false) IS NOT TRUE THEN
   total:=total+1;IF jsonb_array_length(diagnostics)<400 THEN diagnostics:=diagnostics||jsonb_build_array(jsonb_build_object('code','source_unavailable','lineId',item->'lineId'));END IF;
  END IF;
  IF(item->>'startsAt')::timestamptz>(task->>'startsAt')::timestamptz OR(item->>'endsAt')::timestamptz<(task->>'endsAt')::timestamptz
   OR((task->>'startsAt')::timestamptz=(task->>'endsAt')::timestamptz AND(item->>'endsAt')::timestamptz<=(task->>'startsAt')::timestamptz) THEN
   total:=total+1;IF jsonb_array_length(diagnostics)<400 THEN diagnostics:=diagnostics||jsonb_build_array(jsonb_build_object('code','task_coverage_gap','lineId',item->'lineId'));END IF;
  END IF;
  IF(item->>'startsAt')::timestamptz<(reservation->>'startsAt')::timestamptz OR(item->>'endsAt')::timestamptz>(reservation->>'endsAt')::timestamptz THEN
   total:=total+1;IF jsonb_array_length(diagnostics)<400 THEN diagnostics:=diagnostics||jsonb_build_array(jsonb_build_object('code','reservation_window_gap','lineId',item->'lineId'));END IF;
  END IF;
 END LOOP;
 FOR selected IN SELECT DISTINCT(value->>'reservationId')::uuid FROM jsonb_array_elements(lines) LOOP
  reservation:=resources->selected::text;
  -- Group same-instant deltas before summing: adjacent half-open uses do not overlap.
  WITH demands AS(
   SELECT value,true own FROM jsonb_array_elements(lines) WHERE(value->>'reservationId')::uuid=selected
   UNION ALL SELECT value,false FROM jsonb_array_elements(p_external) WHERE(value->>'reservationId')::uuid=selected
  ),edges AS(
   SELECT(value->>'startsAt')::timestamptz at,(value->>'quantity')::bigint delta,CASE WHEN own THEN(value->>'quantity')::bigint ELSE 0 END own_delta FROM demands
   UNION ALL
   SELECT(value->>'endsAt')::timestamptz,-(value->>'quantity')::bigint,CASE WHEN own THEN-(value->>'quantity')::bigint ELSE 0 END FROM demands
  ), grouped AS(SELECT at,sum(delta) delta,sum(own_delta) own_delta FROM edges GROUP BY at),running AS(SELECT sum(delta) OVER(ORDER BY at) usage,sum(own_delta) OVER(ORDER BY at) own_usage FROM grouped)
  SELECT coalesce(max(usage) FILTER(WHERE own_usage>0),0) INTO peak FROM running;
  IF peak>(reservation->>'quantity')::integer THEN
   total:=total+1;IF jsonb_array_length(diagnostics)<400 THEN diagnostics:=diagnostics||jsonb_build_array(jsonb_build_object('code','quantity_conflict','reservationId',selected));END IF;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('lines',lines,'feasible',total=0,'diagnosticCount',total,'diagnosticsTruncated',total>400,'diagnostics',diagnostics);
END;
$$;
REVOKE ALL ON FUNCTION eogp.validate_resource_plan_lines(jsonb,jsonb),eogp.analyze_resource_plan(uuid,jsonb,jsonb,jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.resource_plan_source(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_timetable integer,p_booking uuid,p_lock boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE timetable jsonb;booking jsonb;reservations jsonb;row_count integer;
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 timetable:=eogp.run_sheet_source(p_org,p_event,p_timetable,true);
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_event_links WHERE organization_id=p_org AND event_id=p_event AND booking_owner_organization_id=p_org AND booking_id=p_booking AND status='active') THEN RAISE EXCEPTION 'current own linked booking required' USING ERRCODE='P2771';END IF;
 IF p_lock THEN
  -- Source locks never wait while holding planning locks. Owning reservation
  -- commands retain their established lock order and retry semantics.
  BEGIN
   PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE NOWAIT;
   PERFORM 1 FROM eogp.booking_commercial_source_heads WHERE organization_id=p_org AND booking_id=p_booking FOR SHARE NOWAIT;
   PERFORM 1 FROM eogp.resource_reservations WHERE organization_id=p_org AND booking_id=p_booking ORDER BY id FOR SHARE NOWAIT;
   PERFORM 1 FROM eogp.resource_units u WHERE u.organization_id=p_org AND EXISTS(SELECT 1 FROM eogp.resource_reservations r WHERE r.organization_id=p_org AND r.booking_id=p_booking AND r.resource_unit_id=u.id) ORDER BY u.id FOR SHARE NOWAIT;
   PERFORM 1 FROM eogp.resource_pools p WHERE p.organization_id=p_org AND EXISTS(SELECT 1 FROM eogp.resource_reservations r LEFT JOIN eogp.resource_units u ON u.organization_id=r.organization_id AND u.id=r.resource_unit_id WHERE r.organization_id=p_org AND r.booking_id=p_booking AND coalesce(r.resource_pool_id,u.resource_pool_id)=p.id) ORDER BY p.id FOR SHARE NOWAIT;
   PERFORM 1 FROM eogp.resource_types kind WHERE kind.organization_id=p_org AND EXISTS(SELECT 1 FROM eogp.resource_reservations r LEFT JOIN eogp.resource_units u ON u.organization_id=r.organization_id AND u.id=r.resource_unit_id JOIN eogp.resource_pools pool ON pool.organization_id=r.organization_id AND pool.id=coalesce(r.resource_pool_id,u.resource_pool_id) WHERE r.organization_id=p_org AND r.booking_id=p_booking AND pool.resource_type_id=kind.id) ORDER BY kind.id FOR SHARE NOWAIT;
   PERFORM 1 FROM eogp.venues venue WHERE venue.organization_id=p_org AND EXISTS(SELECT 1 FROM eogp.resource_reservations r LEFT JOIN eogp.resource_units u ON u.organization_id=r.organization_id AND u.id=r.resource_unit_id JOIN eogp.resource_pools pool ON pool.organization_id=r.organization_id AND pool.id=coalesce(r.resource_pool_id,u.resource_pool_id) WHERE r.organization_id=p_org AND r.booking_id=p_booking AND pool.venue_id=venue.id) ORDER BY venue.id FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'resource source is changing; refresh and retry' USING ERRCODE='P2771';END;
 END IF;
 SELECT jsonb_build_object('bookingId',b.id,'code',b.booking_code,'revision',b.revision_number,'sourceVersionId',v.id,'sourceKind',v.source_kind,'sourceVersion',v.version_number)
 INTO booking FROM eogp.booking_records b JOIN eogp.booking_commercial_source_heads h ON h.organization_id=b.organization_id AND h.booking_id=b.id
 JOIN eogp.booking_commercial_source_versions v ON v.organization_id=h.organization_id AND v.booking_id=h.booking_id AND v.id=h.current_version_id
 WHERE b.organization_id=p_org AND b.id=p_booking AND b.status='confirmed' AND v.source_kind IN('initial_snapshot','amendment_offer');
 IF booking IS NULL THEN RAISE EXCEPTION 'supported confirmed booking source required' USING ERRCODE='P2771';END IF;
 SELECT count(*) INTO row_count FROM eogp.resource_reservations WHERE organization_id=p_org AND booking_id=p_booking;
 IF row_count>200 THEN RAISE EXCEPTION 'resource source exceeds supported200 reservation envelope' USING ERRCODE='P2771';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('reservationId',r.id,'poolId',pool.id,'unitId',unit.id,'typeId',kind.id,
  'venueId',venue.id,'venueName',venue.name,'poolCode',pool.code,'poolName',pool.name,'poolCapacity',pool.capacity,'typeName',kind.name,'unitLabel',kind.unit_label,'unitCode',unit.unit_code,
  'quantity',r.quantity,'startsAt',r.starts_at,'endsAt',r.ends_at,'status',r.status,
  'usable',r.status='confirmed' AND r.quantity<=pool.capacity AND pool.status='active' AND venue.status='active' AND kind.reservable AND(unit.id IS NULL OR(unit.status='available' AND r.quantity=1))) ORDER BY r.id),'[]')
 INTO reservations FROM eogp.resource_reservations r LEFT JOIN eogp.resource_units unit ON unit.organization_id=r.organization_id AND unit.id=r.resource_unit_id
 JOIN eogp.resource_pools pool ON pool.organization_id=r.organization_id AND pool.id=coalesce(r.resource_pool_id,unit.resource_pool_id)
 JOIN eogp.resource_types kind ON kind.organization_id=pool.organization_id AND kind.id=pool.resource_type_id
 JOIN eogp.venues venue ON venue.organization_id=pool.organization_id AND venue.id=pool.venue_id WHERE r.organization_id=p_org AND r.booking_id=p_booking;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 RETURN jsonb_build_object('timetable',timetable,'booking',booking,'reservations',reservations);
EXCEPTION WHEN SQLSTATE 'P2751' THEN RAISE EXCEPTION 'resource timetable sources changed' USING ERRCODE='P2771';
END;
$$;
REVOKE ALL ON FUNCTION eogp.resource_plan_source(uuid,uuid,uuid,uuid,integer,uuid,boolean) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.resource_plan_other_demands(p_org uuid,p_event uuid,p_booking uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'resource tenant required' USING ERRCODE='42501';END IF;
 WITH candidates AS(SELECT DISTINCT event_id FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND booking_id=p_booking AND event_id<>p_event),heads AS(
  SELECT head.* FROM candidates c CROSS JOIN LATERAL(SELECT r.* FROM eogp.event_resource_plan_revisions r WHERE r.organization_id=p_org AND r.event_id=c.event_id AND r.stage IN('published','withdrawn') ORDER BY version DESC LIMIT 1) head
 ),limited AS(
  SELECT i.reservation_id,i.quantity,i.starts_at,i.ends_at FROM heads h JOIN eogp.event_resource_plan_items i ON i.organization_id=h.organization_id AND i.event_id=h.event_id AND i.version=h.version
  WHERE h.stage='published' AND h.booking_id=p_booking ORDER BY i.event_id,i.ordinal LIMIT 10001
 ) SELECT coalesce(jsonb_agg(jsonb_build_object('reservationId',reservation_id,'quantity',quantity,'startsAt',starts_at,'endsAt',ends_at)),'[]') INTO result FROM limited;
 IF jsonb_array_length(result)>10000 THEN RAISE EXCEPTION 'resource coordination scale requires a supported review' USING ERRCODE='P2771';END IF;
 RETURN result;
END;
$$;
CREATE FUNCTION eogp.assert_resource_plan_record(p_org uuid,p_event uuid,p_version integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_resource_plan_revisions;previous eogp.event_resource_plan_revisions;publication eogp.event_resource_plan_revisions;items jsonb;expected jsonb;analysis jsonb;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'resource tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'resource plan history unavailable' USING ERRCODE='P2772';END IF;
 SELECT * INTO previous FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event AND version=p_version-1;
 SELECT coalesce(jsonb_agg(jsonb_build_object('lineId',line_id,'taskId',task_id,'reservationId',reservation_id,'quantity',quantity,'startsAt',starts_at,'endsAt',ends_at) ORDER BY ordinal),'[]') INTO items
 FROM eogp.event_resource_plan_items WHERE organization_id=p_org AND event_id=p_event AND version=p_version;
 -- Compare through the established instant normalizer, preserving all six digits.
 items:=eogp.validate_resource_plan_lines(items,r.source_snapshot);
 expected:=jsonb_build_object('commandId',r.command_id,'eventId',p_event,'version',r.version,'stage',r.stage,'bookingId',r.booking_id,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'sourceFingerprint',r.source_fingerprint,'withdrawnPublicationVersion',r.withdrawn_publication_version);
 analysis:=eogp.analyze_resource_plan(p_org,r.source_snapshot,r.line_document);
 IF r.source_snapshot->'timetable' IS DISTINCT FROM eogp.run_sheet_source(p_org,p_event,r.timetable_version,false)
  OR(r.source_snapshot->'booking'->>'bookingId')::uuid IS DISTINCT FROM r.booking_id
  OR NOT EXISTS(SELECT 1 FROM eogp.booking_commercial_source_versions WHERE organization_id=p_org AND booking_id=r.booking_id AND id=(r.source_snapshot->'booking'->>'sourceVersionId')::uuid)
  OR r.line_document IS DISTINCT FROM items OR r.line_document IS DISTINCT FROM eogp.validate_resource_plan_lines(r.line_document,r.source_snapshot)
  OR r.source_fingerprint IS DISTINCT FROM eogp.run_sheet_fingerprint(r.source_snapshot,r.line_document)
  OR r.receipt IS DISTINCT FROM expected OR r.reason IS DISTINCT FROM btrim(r.request->'input'->>'reason')
  OR r.request->'input'->>'expectedVersion' IS DISTINCT FROM(r.version-1)::text OR(r.version>1 AND previous.version IS NULL)
  OR r.request->>'action' IS DISTINCT FROM(CASE r.stage WHEN 'draft' THEN 'save' WHEN 'reviewed' THEN 'review' WHEN 'published' THEN 'publish' ELSE 'withdraw' END)
  OR(r.stage='draft' AND(r.line_document IS DISTINCT FROM eogp.validate_resource_plan_lines(r.request->'input'->'lines',r.source_snapshot)
   OR r.request->'input'->>'timetableVersion' IS DISTINCT FROM r.timetable_version::text OR(r.request->'input'->>'bookingId')::uuid IS DISTINCT FROM r.booking_id))
  OR(r.stage IN('reviewed','published') AND(previous.stage IS DISTINCT FROM(CASE r.stage WHEN 'reviewed' THEN 'draft' ELSE 'reviewed' END)
   OR previous.source_snapshot IS DISTINCT FROM r.source_snapshot OR previous.line_document IS DISTINCT FROM r.line_document
   OR r.request->'input'->>'sourceFingerprint' IS DISTINCT FROM r.source_fingerprint OR NOT(analysis->>'feasible')::boolean))
  OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=p_org AND actor_organization_id=p_org AND actor_membership_id=r.actor_membership_id AND actor_kind='membership'
   AND action='event.resource_plan.'||r.stage||'.v1' AND aggregate_type='event' AND aggregate_id=p_event AND safe_metadata=r.receipt) THEN RAISE EXCEPTION 'resource plan provenance differs' USING ERRCODE='P2772';END IF;
 IF r.stage='withdrawn' THEN
  SELECT * INTO publication FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event AND version<r.version AND stage IN('published','withdrawn') ORDER BY version DESC LIMIT 1;
  IF publication.stage IS DISTINCT FROM 'published' OR publication.version IS DISTINCT FROM r.withdrawn_publication_version
   OR publication.line_document IS DISTINCT FROM r.line_document OR publication.source_snapshot IS DISTINCT FROM r.source_snapshot
   OR r.request->'input'->>'publicationVersion' IS DISTINCT FROM publication.version::text THEN RAISE EXCEPTION 'exact active resource publication withdrawal differs' USING ERRCODE='P2772';END IF;
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.resource_plan_other_demands(uuid,uuid,uuid),eogp.assert_resource_plan_record(uuid,uuid,integer) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.recover_resource_plan(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_resource_plan_revisions;source jsonb;analysis jsonb;
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 SELECT * INTO r FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND OR r.event_id IS DISTINCT FROM p_event OR r.request IS DISTINCT FROM jsonb_build_object('action',p_action,'input',p_input) THEN RAISE EXCEPTION 'original resource plan meaning differs' USING ERRCODE='P2771';END IF;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,r.booking_id,p_actor,'booking.manage');
 PERFORM eogp.assert_resource_plan_record(p_org,p_event,r.version);
 IF p_current THEN
  IF r.version IS DISTINCT FROM(SELECT max(version) FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event) THEN RAISE EXCEPTION 'resource plan final head changed' USING ERRCODE='P2771';END IF;
  IF r.stage<>'withdrawn' THEN
   source:=eogp.resource_plan_source(p_org,p_actor,p_staff,p_event,r.timetable_version,r.booking_id,true);
   IF source IS DISTINCT FROM r.source_snapshot THEN RAISE EXCEPTION 'resource plan sources changed' USING ERRCODE='P2771';END IF;
   analysis:=eogp.analyze_resource_plan(p_org,source,r.line_document,eogp.resource_plan_other_demands(p_org,p_event,r.booking_id));
   IF r.stage IN('reviewed','published') AND NOT(analysis->>'feasible')::boolean THEN RAISE EXCEPTION 'resource quantity or coverage changed' USING ERRCODE='P2771';END IF;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=p_org AND topic='event.resource_plan.changed.v1' AND aggregate_type='event' AND aggregate_id=p_event AND payload=r.receipt AND idempotency_key='resource-plan:'||p_actor::text||':'||p_command::text) THEN RAISE EXCEPTION 'resource plan outbox differs' USING ERRCODE='P2772';END IF;
 END IF;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 PERFORM eogp.assert_booking_cancellation_permission(p_org,r.booking_id,p_actor,'booking.manage');
 RETURN r.receipt;
END;
$$;
CREATE FUNCTION eogp.execute_resource_plan(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_resource_plan_revisions;publication eogp.event_resource_plan_revisions;head integer;booking uuid;pin integer;withdrawn integer;source jsonb;lines jsonb;analysis jsonb;fingerprint text;next_stage text;recorded timestamptz;actor_name text;receipt jsonb;keys text[];
BEGIN
 IF p_command IS NULL OR p_action IS NULL OR p_action NOT IN('save','review','publish','withdraw') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'documented resource plan command required' USING ERRCODE='22023';END IF;
 keys:=CASE p_action WHEN 'save' THEN ARRAY['expectedVersion','timetableVersion','bookingId','lines','reason'] WHEN 'withdraw' THEN ARRAY['expectedVersion','publicationVersion','reason'] ELSE ARRAY['expectedVersion','sourceFingerprint','reason'] END;
 IF NOT(p_input ?& keys) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE NOT(k=ANY(keys)))
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$'
  OR jsonb_typeof(p_input->'reason') IS DISTINCT FROM 'string' OR length(btrim(p_input->>'reason')) NOT BETWEEN 2 AND 2000 OR(p_input->>'reason')~'[[:cntrl:]]' THEN RAISE EXCEPTION 'strict resource plan input required' USING ERRCODE='22023';END IF;
 IF p_action='save' AND(jsonb_typeof(p_input->'bookingId') IS DISTINCT FROM 'string' OR(p_input->>'bookingId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  OR jsonb_typeof(p_input->'timetableVersion') IS DISTINCT FROM 'number' OR(p_input->>'timetableVersion')!~'^[1-9][0-9]{0,8}$')
  OR p_action='withdraw' AND(jsonb_typeof(p_input->'publicationVersion') IS DISTINCT FROM 'number' OR(p_input->>'publicationVersion')!~'^[1-9][0-9]{0,8}$')
  OR p_action IN('review','publish') AND(jsonb_typeof(p_input->'sourceFingerprint') IS DISTINCT FROM 'string' OR(p_input->>'sourceFingerprint')!~'^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'strict resource source/version required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF EXISTS(SELECT 1 FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command) THEN RETURN jsonb_build_object('createdNow',false,'receipt',eogp.recover_resource_plan(p_org,p_actor,p_staff,p_event,p_command,p_action,p_input,false));END IF;
 IF p_action='withdraw' THEN
  PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'resource event unavailable' USING ERRCODE='P0002';END IF;
 ELSE PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,true);END IF;
 SELECT coalesce(max(version),0) INTO head FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event;
 IF head<>(p_input->>'expectedVersion')::integer OR head>=999999999 THEN RAISE EXCEPTION 'resource plan head changed' USING ERRCODE='P2771';END IF;
 IF head>0 THEN SELECT * INTO r FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event AND version=head;PERFORM eogp.assert_resource_plan_record(p_org,p_event,head);END IF;
 IF p_action='save' THEN booking:=(p_input->>'bookingId')::uuid;pin:=(p_input->>'timetableVersion')::integer;next_stage:='draft';
 ELSIF p_action='withdraw' THEN
  SELECT * INTO publication FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event AND stage IN('published','withdrawn') ORDER BY version DESC LIMIT 1;
  IF publication.stage IS DISTINCT FROM 'published' OR publication.version IS DISTINCT FROM(p_input->>'publicationVersion')::integer THEN RAISE EXCEPTION 'exact active resource publication required' USING ERRCODE='P2771';END IF;
  booking:=publication.booking_id;pin:=publication.timetable_version;source:=publication.source_snapshot;lines:=publication.line_document;withdrawn:=publication.version;next_stage:='withdrawn';
 ELSE
  IF r.stage IS DISTINCT FROM(CASE p_action WHEN 'review' THEN 'draft' ELSE 'reviewed' END) THEN RAISE EXCEPTION 'explicit resource draft review/publication required' USING ERRCODE='P2771';END IF;
  booking:=r.booking_id;pin:=r.timetable_version;lines:=r.line_document;next_stage:=CASE p_action WHEN 'review' THEN 'reviewed' ELSE 'published' END;
 END IF;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,booking,p_actor,'booking.manage');
 -- Only this new planning namespace is serialized; no booking reservation is made.
 PERFORM pg_advisory_xact_lock(hashtextextended('resource-plan:'||p_org::text||':'||booking::text,0));
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 PERFORM eogp.assert_booking_cancellation_permission(p_org,booking,p_actor,'booking.manage');
 IF p_action<>'withdraw' THEN
  source:=eogp.resource_plan_source(p_org,p_actor,p_staff,p_event,pin,booking,true);
  IF p_action='save' THEN lines:=eogp.validate_resource_plan_lines(p_input->'lines',source);END IF;
  analysis:=eogp.analyze_resource_plan(p_org,source,lines,eogp.resource_plan_other_demands(p_org,p_event,booking));
  IF p_action<>'save' AND(NOT(analysis->>'feasible')::boolean OR source IS DISTINCT FROM r.source_snapshot) THEN RAISE EXCEPTION 'current resource coverage, quantity and exact sources required' USING ERRCODE='P2771';END IF;
 END IF;
 fingerprint:=eogp.run_sheet_fingerprint(source,lines);
 IF p_action IN('review','publish') AND(fingerprint IS DISTINCT FROM r.source_fingerprint OR fingerprint IS DISTINCT FROM p_input->>'sourceFingerprint') THEN RAISE EXCEPTION 'exact resource source review required' USING ERRCODE='P2771';END IF;
 SELECT u.display_name INTO actor_name FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_actor;
 recorded:=clock_timestamp();receipt:=jsonb_build_object('commandId',p_command,'eventId',p_event,'version',head+1,'stage',next_stage,'bookingId',booking,'recordedAt',recorded,'recordedByName',actor_name,'sourceFingerprint',fingerprint,'withdrawnPublicationVersion',withdrawn);
 SET CONSTRAINTS resource_plan_complete,resource_plan_item_complete DEFERRED;
 INSERT INTO eogp.event_resource_plan_revisions VALUES(p_org,p_event,head+1,next_stage,booking,pin,withdrawn,lines,source,fingerprint,p_actor,p_staff,p_command,actor_name,btrim(p_input->>'reason'),recorded,jsonb_build_object('action',p_action,'input',p_input),receipt);
 INSERT INTO eogp.event_resource_plan_items SELECT p_org,p_event,head+1,(value->>'lineId')::uuid,ordinal::integer,(value->>'taskId')::uuid,(value->>'reservationId')::uuid,(value->>'quantity')::integer,(value->>'startsAt')::timestamptz,(value->>'endsAt')::timestamptz FROM jsonb_array_elements(lines) WITH ORDINALITY item(value,ordinal);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata) VALUES(p_org,p_org,p_actor,'membership','event.resource_plan.'||next_stage||'.v1','event',p_event,receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key) VALUES(p_org,'event.resource_plan.changed.v1','event',p_event,receipt,'resource-plan:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.recover_resource_plan(p_org,p_actor,p_staff,p_event,p_command,p_action,p_input,true);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END;
$$;
CREATE FUNCTION eogp.check_resource_plan_complete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_resource_plan_revisions;
BEGIN
 IF TG_TABLE_NAME='event_resource_plan_items' THEN
  IF NEW.ordinal IS DISTINCT FROM(SELECT max(ordinal) FROM eogp.event_resource_plan_items WHERE organization_id=NEW.organization_id AND event_id=NEW.event_id AND version=NEW.version) THEN RETURN NULL;END IF;
 END IF;
 SELECT * INTO r FROM eogp.event_resource_plan_revisions WHERE organization_id=NEW.organization_id AND event_id=NEW.event_id AND version=NEW.version;
 PERFORM eogp.recover_resource_plan(r.organization_id,r.actor_membership_id,r.staff_session_id,r.event_id,r.command_id,r.request->>'action',r.request->'input',true);RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER resource_plan_complete AFTER INSERT ON eogp.event_resource_plan_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_resource_plan_complete();
CREATE CONSTRAINT TRIGGER resource_plan_item_complete AFTER INSERT ON eogp.event_resource_plan_items DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_resource_plan_complete();
REVOKE ALL ON FUNCTION eogp.recover_resource_plan(uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),eogp.execute_resource_plan(uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.check_resource_plan_complete() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
-- Runtime entries are granted only with the remaining complete read/preview contract below.

CREATE FUNCTION eogp.preview_resource_plan(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head integer;source jsonb;lines jsonb;analysis jsonb;
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR NOT(p_input ?& ARRAY['expectedVersion','bookingId','timetableVersion','lines'])
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE k NOT IN('expectedVersion','bookingId','timetableVersion','lines'))
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$'
  OR jsonb_typeof(p_input->'timetableVersion') IS DISTINCT FROM 'number' OR(p_input->>'timetableVersion')!~'^[1-9][0-9]{0,8}$'
  OR jsonb_typeof(p_input->'bookingId') IS DISTINCT FROM 'string' OR(p_input->>'bookingId')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RAISE EXCEPTION 'strict resource preview required' USING ERRCODE='22023';END IF;
 SELECT coalesce(max(version),0) INTO head FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event;
 IF head<>(p_input->>'expectedVersion')::integer THEN RAISE EXCEPTION 'resource preview head changed' USING ERRCODE='P2771';END IF;
 source:=eogp.resource_plan_source(p_org,p_actor,p_staff,p_event,(p_input->>'timetableVersion')::integer,(p_input->>'bookingId')::uuid,false);
 lines:=eogp.validate_resource_plan_lines(p_input->'lines',source);analysis:=eogp.analyze_resource_plan(p_org,source,lines,eogp.resource_plan_other_demands(p_org,p_event,(p_input->>'bookingId')::uuid));
 IF source IS DISTINCT FROM eogp.resource_plan_source(p_org,p_actor,p_staff,p_event,(p_input->>'timetableVersion')::integer,(p_input->>'bookingId')::uuid,false) THEN RAISE EXCEPTION 'resource preview source changed' USING ERRCODE='P2771';END IF;
 RETURN jsonb_build_object('expectedVersion',head,'source',source,'lines',lines,'analysis',analysis,'fingerprint',eogp.run_sheet_fingerprint(source,lines),'advisoryOnly',true,'asOf',clock_timestamp());
END;
$$;
CREATE FUNCTION eogp.list_resource_plan_bookings(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE entry record;result jsonb:='[]';counted integer:=0;item jsonb;
BEGIN
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'bounded booking source page required' USING ERRCODE='22023';END IF;
 FOR entry IN SELECT b.id,b.booking_code FROM eogp.booking_records b WHERE b.organization_id=p_org AND b.status='confirmed'
  AND EXISTS(SELECT 1 FROM eogp.booking_event_links l WHERE l.organization_id=p_org AND l.event_id=p_event AND l.booking_owner_organization_id=p_org AND l.booking_id=b.id AND l.status='active')
  ORDER BY b.id OFFSET p_offset LIMIT 51 LOOP
  counted:=counted+1;IF counted=51 THEN EXIT;END IF;
  BEGIN PERFORM eogp.assert_booking_cancellation_permission(p_org,entry.id,p_actor,'booking.manage');
   result:=result||jsonb_build_array(jsonb_build_object('bookingId',entry.id,'code',entry.booking_code));
  EXCEPTION WHEN insufficient_privilege THEN CONTINUE;END;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(result) LOOP PERFORM eogp.assert_booking_cancellation_permission(p_org,(item->>'bookingId')::uuid,p_actor,'booking.manage');END LOOP;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);
 RETURN jsonb_build_object('bookings',result,'nextOffset',CASE WHEN counted=51 AND p_offset<=99950 THEN p_offset+50 END);
END;
$$;
CREATE FUNCTION eogp.read_resource_plan(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_version integer DEFAULT NULL,p_booking uuid DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.event_resource_plan_revisions;publication eogp.event_resource_plan_revisions;head integer;pin integer;selected uuid;source jsonb;valid boolean:=false;history jsonb:='[]';entry record;allowed boolean;result jsonb;
BEGIN
 PERFORM eogp.read_event_checklist(p_org,p_actor,p_staff,p_event,0);
 BEGIN PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);EXCEPTION WHEN insufficient_privilege THEN RETURN jsonb_build_object('canManage',false);END;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR(p_version IS NOT NULL AND p_version<1) THEN RAISE EXCEPTION 'bounded resource history required' USING ERRCODE='22023';END IF;
 SELECT coalesce(max(version),0) INTO head FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event;
 IF head>0 OR p_version IS NOT NULL THEN
  SELECT * INTO r FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event AND version=coalesce(p_version,head);
  IF NOT FOUND THEN RAISE EXCEPTION 'resource revision unavailable' USING ERRCODE='P0002';END IF;
  PERFORM eogp.assert_booking_cancellation_permission(p_org,r.booking_id,p_actor,'booking.manage');PERFORM eogp.assert_resource_plan_record(p_org,p_event,r.version);
 END IF;
 SELECT * INTO publication FROM eogp.event_resource_plan_revisions WHERE organization_id=p_org AND event_id=p_event AND stage IN('published','withdrawn') ORDER BY version DESC LIMIT 1;
 SELECT max(version) INTO pin FROM eogp.event_timetable_revisions WHERE organization_id=p_org AND event_id=p_event AND stage='published';selected:=coalesce(p_booking,r.booking_id);
 IF selected IS NOT NULL THEN
  PERFORM eogp.assert_booking_cancellation_permission(p_org,selected,p_actor,'booking.manage');
  IF pin IS NOT NULL THEN BEGIN source:=eogp.resource_plan_source(p_org,p_actor,p_staff,p_event,pin,selected,false);valid:=true;EXCEPTION WHEN SQLSTATE 'P2771' THEN source:=NULL;END;END IF;
 END IF;
 FOR entry IN SELECT h.* FROM eogp.event_resource_plan_revisions h WHERE organization_id=p_org AND event_id=p_event ORDER BY version DESC OFFSET p_offset LIMIT 50 LOOP
  allowed:=true;BEGIN PERFORM eogp.assert_booking_cancellation_permission(p_org,entry.booking_id,p_actor,'booking.manage');EXCEPTION WHEN insufficient_privilege THEN allowed:=false;END;
  IF allowed THEN history:=history||jsonb_build_array(jsonb_build_object('version',entry.version,'stage',entry.stage,'bookingId',entry.booking_id,'recordedAt',entry.recorded_at,'recordedByName',entry.actor_name_snapshot,'reason',entry.reason,'superseded',entry.stage='published' AND entry.version<publication.version));END IF;
 END LOOP;
 result:=jsonb_build_object('canManage',true,'headVersion',head,'activePublishedVersion',CASE WHEN publication.stage='published' THEN publication.version END,
  'eventStatus',(SELECT status FROM eogp.events WHERE organization_id=p_org AND id=p_event),'currentTimetableVersion',pin,'selectedBookingId',selected,'currentSource',source,'currentSourceValid',valid,
  'revision',CASE WHEN r.version IS NOT NULL THEN jsonb_build_object('version',r.version,'stage',r.stage,'bookingId',r.booking_id,'timetableVersion',r.timetable_version,'lines',r.line_document,'source',r.source_snapshot,'sourceFingerprint',r.source_fingerprint,'withdrawnPublicationVersion',r.withdrawn_publication_version,'recordedAt',r.recorded_at,'recordedByName',r.actor_name_snapshot,'reason',r.reason) END,
  'analysis',CASE WHEN r.version IS NOT NULL AND r.stage<>'withdrawn' AND valid AND r.source_snapshot IS NOT DISTINCT FROM source THEN eogp.analyze_resource_plan(p_org,r.source_snapshot,r.line_document,eogp.resource_plan_other_demands(p_org,p_event,r.booking_id)) END,
  'sourceChanged',r.version IS NOT NULL AND(NOT valid OR r.source_snapshot IS DISTINCT FROM source),'history',history,'historyNextOffset',CASE WHEN head>p_offset+50 AND p_offset<=99950 THEN p_offset+50 END,'asOf',clock_timestamp());
 IF r.version IS NOT NULL THEN PERFORM eogp.assert_booking_cancellation_permission(p_org,r.booking_id,p_actor,'booking.manage');END IF;
 IF selected IS NOT NULL THEN PERFORM eogp.assert_booking_cancellation_permission(p_org,selected,p_actor,'booking.manage');END IF;
 -- Every retained historical label still needs current source-reading authority.
 FOR entry IN SELECT value FROM jsonb_array_elements(history) LOOP PERFORM eogp.assert_booking_cancellation_permission(p_org,(entry.value->>'bookingId')::uuid,p_actor,'booking.manage');END LOOP;
 PERFORM eogp.assert_timetable_planner(p_org,p_actor,p_staff,p_event,false);RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.preview_resource_plan(uuid,uuid,uuid,uuid,jsonb),eogp.list_resource_plan_bookings(uuid,uuid,uuid,uuid,integer),eogp.read_resource_plan(uuid,uuid,uuid,uuid,integer,uuid,integer) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.execute_resource_plan(uuid,uuid,uuid,uuid,uuid,text,jsonb),eogp.recover_resource_plan(uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),eogp.preview_resource_plan(uuid,uuid,uuid,uuid,jsonb),eogp.list_resource_plan_bookings(uuid,uuid,uuid,uuid,integer),eogp.read_resource_plan(uuid,uuid,uuid,uuid,integer,uuid,integer) TO eventor_runtime;
