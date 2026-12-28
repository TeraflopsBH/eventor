-- Bounded supervisory monitor. Domain attendance remains canonical SQL14/269.
-- Delivery positions describe committed outbox publication, not attendance or
-- client authority. No permission code, automatic grant or mail-worker change.
CREATE TABLE eogp.admission_monitor_heads (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,last_position bigint NOT NULL DEFAULT 0 CHECK(last_position>=0),
 PRIMARY KEY(organization_id,event_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id)
);
CREATE TABLE eogp.admission_monitor_publications (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,position bigint NOT NULL CHECK(position>0),source_outbox_id uuid NOT NULL,
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,
 PRIMARY KEY(organization_id,event_id,position),UNIQUE(organization_id,source_outbox_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.admission_monitor_heads(organization_id,event_id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
 -- No session FK: normal expired-session cleanup must preserve attribution.
 -- Outbox retention must not erase this minimal publication receipt.
);
DO $$DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['admission_monitor_heads','admission_monitor_publications'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY tenant_admission_monitor ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',t);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',t);
 END LOOP;
END;$$;
CREATE FUNCTION eogp.guard_admission_monitor_publication()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN RAISE EXCEPTION 'outbox publication receipts are append-only' USING ERRCODE='55000';END;$$;
REVOKE ALL ON FUNCTION eogp.guard_admission_monitor_publication() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER admission_monitor_publications_immutable BEFORE UPDATE OR DELETE ON eogp.admission_monitor_publications
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_admission_monitor_publication();
CREATE INDEX outbox_admission_monitor_source_idx ON eogp.outbox_events(organization_id,aggregate_type,aggregate_id,occurred_at,id)
 WHERE topic IN('event.admission.changed.v1','event.admission.purpose_changed.v1');

CREATE FUNCTION eogp.read_admission_monitor(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,
 p_since bigint DEFAULT NULL,p_summary boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE session eogp.event_sessions;source record;position bigint;original_position bigint;result jsonb;as_of timestamptz;
BEGIN
 IF p_summary IS NULL OR(p_since IS NOT NULL AND p_since<0) THEN RAISE EXCEPTION 'explicit bounded monitor request required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,false);
 session:=eogp.assert_online_admission_context(p_org,p_actor,p_staff,p_event,p_session,false);
 INSERT INTO eogp.admission_monitor_heads(organization_id,event_id) VALUES(p_org,p_event) ON CONFLICT DO NOTHING;
 SELECT last_position INTO position FROM eogp.admission_monitor_heads WHERE organization_id=p_org AND event_id=p_event FOR UPDATE;
 original_position:=position;
 -- The organization-access lock taken above serializes collectors until commit.
 -- Always collect previously unseen committed rows: source occurrence time/UUID
 -- is NOT a delivery cursor. A late commit with an older timestamp is not lost.
 FOR source IN SELECT o.id FROM eogp.outbox_events o
  WHERE o.organization_id=p_org AND o.available_at<=clock_timestamp() AND o.topic IN('event.admission.changed.v1','event.admission.purpose_changed.v1')
   AND((o.aggregate_type='event' AND o.aggregate_id=p_event) OR(o.aggregate_type='event_session' AND o.aggregate_id IN
    (SELECT id FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_event)))
   AND NOT EXISTS(SELECT 1 FROM eogp.admission_monitor_publications m WHERE m.organization_id=p_org AND m.source_outbox_id=o.id)
  ORDER BY o.occurred_at,o.id LIMIT 200 FOR SHARE OF o LOOP
  position:=position+1;
  INSERT INTO eogp.admission_monitor_publications(organization_id,event_id,position,source_outbox_id,actor_membership_id,staff_session_id)
   VALUES(p_org,p_event,position,source.id,p_actor,p_staff);
 END LOOP;
 IF position<>original_position THEN
  UPDATE eogp.admission_monitor_heads SET last_position=position WHERE organization_id=p_org AND event_id=p_event;
 END IF;
 as_of:=clock_timestamp();
 IF p_summary THEN
  -- One statement snapshot for every displayed count/list. Distinct guest
  -- participation records are counted, never inferred unique physical people.
  SELECT jsonb_build_object(
   'definition','initial-arrivals-v1',
   'arrivalTotalAvailable',NOT EXISTS(SELECT 1 FROM eogp.attendance_records WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND attendance_action='correction'),
   'session',jsonb_build_object('sessionId',session.id,'title',session.title,'startsAt',eogp.online_admission_timestamp(session.starts_at),
    'endsAt',eogp.online_admission_timestamp(session.ends_at),'timezoneName',session.timezone_name),
   'counts',jsonb_build_object(
    'eligible',(SELECT count(*)::integer FROM eogp.event_participations WHERE organization_id=p_org AND event_id=p_event AND status='eligible'),
    'everArrived',CASE WHEN EXISTS(SELECT 1 FROM eogp.attendance_records WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND attendance_action='correction') THEN NULL ELSE(SELECT count(DISTINCT participation_id)::integer FROM eogp.attendance_records WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND attendance_action IN('arrived','manual_arrival')) END,
    'duplicateValidations',(SELECT count(*)::integer FROM eogp.admission_validation_reviews WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND outcome='duplicate'),
    'duplicateAttempts',(SELECT count(*)::integer FROM eogp.checkin_attempts WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND outcome='duplicate'),
    'invalidAttempts',(SELECT count(*)::integer FROM eogp.checkin_attempts WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND outcome='invalid'),
    'rejectedAttempts',(SELECT count(*)::integer FROM eogp.checkin_attempts WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND outcome IN('rejected','event_cancelled','capability_disabled')),
    'otherAttendanceRecords',(SELECT count(*)::integer FROM eogp.attendance_records WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND attendance_action NOT IN('arrived','manual_arrival'))),
   'stations',(SELECT coalesce(jsonb_agg(value ORDER BY name,station_id),'[]') FROM(
    SELECT s.display_name name,s.id station_id,jsonb_build_object('stationId',s.id,'name',s.display_name,'revision',c.revision,'enabled',s.status='active' AND c.enabled,
     'opensAt',eogp.online_admission_timestamp(c.opens_at),'closesAt',eogp.online_admission_timestamp(c.closes_at),
     'recordedDevices',(SELECT count(*)::integer FROM eogp.admission_station_devices d WHERE d.organization_id=p_org AND d.event_id=p_event AND d.session_id=p_session AND d.station_id=s.id AND d.revoked_at IS NULL AND d.expires_at>as_of),
     'recordedLeaseWindows',(SELECT count(*)::integer FROM eogp.admission_operator_leases l WHERE l.organization_id=p_org AND l.event_id=p_event AND l.session_id=p_session AND l.station_id=s.id AND l.ended_at IS NULL AND l.expires_at>as_of)) value
    FROM eogp.checkin_stations s JOIN LATERAL(SELECT * FROM eogp.admission_station_revisions c WHERE c.organization_id=s.organization_id AND c.station_id=s.id ORDER BY revision DESC LIMIT 1)c ON true
    WHERE s.organization_id=p_org AND s.event_id=p_event AND s.session_id=p_session ORDER BY s.display_name,s.id LIMIT 100)station),
   'stationsTruncated',(SELECT count(*)>100 FROM eogp.checkin_stations s WHERE s.organization_id=p_org AND s.event_id=p_event AND s.session_id=p_session
    AND EXISTS(SELECT 1 FROM eogp.admission_station_revisions c WHERE c.organization_id=p_org AND c.station_id=s.id))
  ) INTO result;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
   VALUES(p_org,p_org,p_actor,'membership','event.admission.monitor_read','event_session',p_session);
 ELSE result:='{}'::jsonb;
 END IF;
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,false);
 PERFORM eogp.assert_online_admission_context(p_org,p_actor,p_staff,p_event,p_session,false);
 RETURN result||jsonb_build_object('cursor',position::text,'changed',p_since IS NULL OR p_since<>position,
  'resetRequired',p_since IS NOT NULL AND p_since>position,'asOf',eogp.online_admission_timestamp(as_of));
END;$$;
REVOKE ALL ON FUNCTION eogp.read_admission_monitor(uuid,uuid,uuid,uuid,uuid,bigint,boolean) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_admission_monitor(uuid,uuid,uuid,uuid,uuid,bigint,boolean) TO eventor_runtime;
