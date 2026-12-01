-- Explicit organizer intentions; no effective event/booking decision is inferred.
ALTER TABLE eogp.event_disruption_resolutions
 ADD COLUMN response_plan_revision integer NOT NULL DEFAULT 0 CHECK(response_plan_revision>=0),
 ADD CONSTRAINT event_disruption_receipt_event_key UNIQUE(organization_id,event_id,id);
CREATE TABLE eogp.event_disruption_response_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 event_id uuid NOT NULL,
 receipt_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 resolution_kind text NOT NULL CHECK(resolution_kind IN ('relocate','amend_booking','postpone','cancel_event','unresolved')),
 previous_status text NOT NULL CHECK(previous_status IN ('received','acknowledged','in_progress')),
 previous_resolution_kind text NOT NULL CHECK(previous_resolution_kind IN ('relocate','amend_booking','postpone','cancel_event','unresolved')),
 recorded_by_membership_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,receipt_id,revision),
 FOREIGN KEY(organization_id,event_id,receipt_id) REFERENCES eogp.event_disruption_resolutions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,recorded_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
ALTER TABLE eogp.event_disruption_response_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_disruption_response_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY event_disruption_response_plans_owner ON eogp.event_disruption_response_plans TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE TRIGGER event_disruption_response_plans_append_only BEFORE UPDATE OR DELETE ON eogp.event_disruption_response_plans
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
REVOKE ALL ON eogp.event_disruption_response_plans FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE OR REPLACE FUNCTION eogp.event_disruption_receipt_projection(p_receipt eogp.event_disruption_resolutions)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT jsonb_build_object('noticeId',p_receipt.id,'eventId',p_receipt.event_id,'sourceProviderOrganizationId',p_receipt.source_provider_organization_id,
  'sourceBookingNoticeId',p_receipt.source_booking_notice_id,'status',p_receipt.status,'resolutionKind',p_receipt.resolution_kind,
  'responsePlanRevision',p_receipt.response_plan_revision,'createdAt',p_receipt.created_at,'acknowledgedAt',p_receipt.acknowledged_at,
  'sourceNotice',CASE WHEN p_receipt.source_notice_snapshot->'snapshotVersion'='1'::jsonb THEN jsonb_build_object(
   'noticeCode',p_receipt.source_notice_snapshot->'noticeCode','reasonCategory',p_receipt.source_notice_snapshot->'reasonCategory',
   'publicSummary',p_receipt.source_notice_snapshot->'publicSummary','affectedFrom',p_receipt.source_notice_snapshot->'affectedFrom',
   'affectedUntil',p_receipt.source_notice_snapshot->'affectedUntil','issuedAt',p_receipt.source_notice_snapshot->'issuedAt') END);
$function$;

CREATE OR REPLACE FUNCTION eogp.acknowledge_event_disruption(p_org uuid,p_notice uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE v_event uuid;v_receipt eogp.event_disruption_resolutions%ROWTYPE;
BEGIN
 v_event:=eogp.assert_event_disruption_receipt_permission(p_org,p_notice,p_actor);
 SELECT * INTO STRICT v_receipt FROM eogp.event_disruption_resolutions WHERE organization_id=p_org AND id=p_notice FOR UPDATE;
 PERFORM eogp.assert_event_command_permission(p_org,v_event,p_actor,'event.manage');
 IF v_receipt.acknowledged_at IS NULL THEN
  UPDATE eogp.event_disruption_resolutions SET status=CASE WHEN status='received' THEN 'acknowledged' ELSE status END,acknowledged_by_membership_id=p_actor,acknowledged_at=clock_timestamp()
   WHERE organization_id=p_org AND id=p_notice RETURNING * INTO v_receipt;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','event.disruption_notice.acknowledged','event_disruption_notice',p_notice,jsonb_build_object('eventId',v_event));
 END IF;
 -- Later resolution states and the first acknowledgement are never rewound by retries.
 RETURN eogp.event_disruption_receipt_projection(v_receipt);
END;
$function$;

CREATE FUNCTION eogp.assert_event_disruption_response_permission(p_org uuid,p_event uuid,p_actor uuid,p_receipt uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 -- The explicit event scope permits authorization before looking up a receipt.
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');
 PERFORM 1 FROM eogp.event_disruption_resolutions WHERE organization_id=p_org AND event_id=p_event AND id=p_receipt;
 IF NOT FOUND THEN RAISE EXCEPTION 'event receipt not found' USING ERRCODE='P0002';END IF;
END;
$function$;

CREATE FUNCTION eogp.record_event_disruption_response_plan(p_org uuid,p_event uuid,p_actor uuid,p_receipt uuid,p_expected_revision integer,p_kind text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE r eogp.event_disruption_resolutions%ROWTYPE;
BEGIN
 PERFORM eogp.assert_event_disruption_response_permission(p_org,p_event,p_actor,p_receipt);
 IF p_expected_revision IS NULL OR p_expected_revision<0 OR p_expected_revision>=2147483647
  OR p_kind IS NULL OR p_kind NOT IN ('relocate','amend_booking','postpone','cancel_event','unresolved') THEN
  RAISE EXCEPTION 'invalid response plan' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT r FROM eogp.event_disruption_resolutions WHERE organization_id=p_org AND event_id=p_event AND id=p_receipt FOR UPDATE;
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');
 IF r.status NOT IN ('received','acknowledged','in_progress') OR r.resolved_at IS NOT NULL THEN
  RAISE EXCEPTION 'terminal receipt cannot accept a response plan' USING ERRCODE='55000';END IF;
 IF r.response_plan_revision<>p_expected_revision THEN RAISE EXCEPTION 'response plan revision is stale' USING ERRCODE='40001';END IF;
 INSERT INTO eogp.event_disruption_response_plans(organization_id,event_id,receipt_id,revision,resolution_kind,previous_status,previous_resolution_kind,recorded_by_membership_id)
 VALUES(p_org,p_event,p_receipt,p_expected_revision+1,p_kind,r.status,r.resolution_kind,p_actor);
 UPDATE eogp.event_disruption_resolutions SET response_plan_revision=p_expected_revision+1,status='in_progress',resolution_kind=p_kind
 WHERE organization_id=p_org AND id=p_receipt RETURNING * INTO r;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.disruption_response.planned','event_disruption_notice',p_receipt,
  jsonb_build_object('eventId',p_event,'revision',r.response_plan_revision,'resolutionKind',p_kind));
 RETURN eogp.event_disruption_receipt_projection(r);
END;
$function$;

CREATE FUNCTION eogp.list_event_disruption_response_plans(p_org uuid,p_event uuid,p_actor uuid,p_receipt uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE r eogp.event_disruption_resolutions%ROWTYPE;v_rows jsonb;
BEGIN
 PERFORM eogp.assert_event_disruption_response_permission(p_org,p_event,p_actor,p_receipt);
 IF coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid response history page' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT r FROM eogp.event_disruption_resolutions WHERE organization_id=p_org AND event_id=p_event AND id=p_receipt FOR SHARE;
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');
 SELECT coalesce(jsonb_agg(jsonb_build_object('revision',revision,'resolutionKind',resolution_kind,'previousStatus',previous_status,'previousResolutionKind',previous_resolution_kind,'createdAt',created_at) ORDER BY revision DESC),'[]'::jsonb)
 INTO v_rows FROM(SELECT revision,resolution_kind,previous_status,previous_resolution_kind,created_at FROM eogp.event_disruption_response_plans
  WHERE organization_id=p_org AND receipt_id=p_receipt ORDER BY revision DESC LIMIT 51 OFFSET p_offset) plans;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','event.disruption_response.history_viewed','event_disruption_notice',p_receipt);
 RETURN jsonb_build_object('receipt',eogp.event_disruption_receipt_projection(r),'plans',CASE WHEN jsonb_array_length(v_rows)>50 THEN v_rows-50 ELSE v_rows END,
  'nextOffset',CASE WHEN jsonb_array_length(v_rows)>50 AND p_offset<=99950 THEN p_offset+50 END);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_event_disruption_response_permission(uuid,uuid,uuid,uuid),
 eogp.record_event_disruption_response_plan(uuid,uuid,uuid,uuid,integer,text),eogp.list_event_disruption_response_plans(uuid,uuid,uuid,uuid,integer)
 FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_event_disruption_response_permission(uuid,uuid,uuid,uuid),
 eogp.record_event_disruption_response_plan(uuid,uuid,uuid,uuid,integer,text),eogp.list_event_disruption_response_plans(uuid,uuid,uuid,uuid,integer) TO eventor_runtime;
