-- Explicit completion refers to an actual owning event decision; it never
-- executes that decision, infers acknowledgement or settles a provider booking.
CREATE TABLE eogp.event_disruption_completion_evidence (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,event_id uuid NOT NULL,receipt_id uuid NOT NULL,event_decision_id uuid NOT NULL,
 response_plan_revision integer CHECK(response_plan_revision>0),
 previous_status text NOT NULL CHECK(previous_status IN ('received','acknowledged','in_progress')),
 previous_resolution_kind text NOT NULL CHECK(previous_resolution_kind IN ('relocate','amend_booking','postpone','cancel_event','unresolved')),
 resolution_kind text NOT NULL CHECK(resolution_kind IN ('postpone','cancel_event')),
 review_fingerprint text NOT NULL CHECK(review_fingerprint~'^[a-f0-9]{64}$'),
 recorded_by_membership_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,receipt_id),
 FOREIGN KEY(organization_id,event_id,receipt_id) REFERENCES eogp.event_disruption_resolutions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,event_id,event_decision_id) REFERENCES eogp.event_decisions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,receipt_id,response_plan_revision) REFERENCES eogp.event_disruption_response_plans(organization_id,receipt_id,revision),
 FOREIGN KEY(organization_id,recorded_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
ALTER TABLE eogp.event_disruption_completion_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_disruption_completion_evidence FORCE ROW LEVEL SECURITY;
CREATE POLICY event_disruption_completion_evidence_owner ON eogp.event_disruption_completion_evidence TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE TRIGGER event_disruption_completion_evidence_append_only BEFORE UPDATE OR DELETE ON eogp.event_disruption_completion_evidence
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
REVOKE ALL ON eogp.event_disruption_completion_evidence FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.guard_event_disruption_completion_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE v_kind text;
BEGIN
 SELECT CASE WHEN d.decision_kind='cancelled' THEN 'cancel_event' ELSE 'postpone' END INTO v_kind
 FROM eogp.event_decisions d JOIN eogp.event_change_requests r
  ON r.organization_id=d.organization_id AND r.event_id=d.event_id AND r.id=d.source_change_request_id
 WHERE d.organization_id=NEW.organization_id AND d.event_id=NEW.event_id AND d.id=NEW.event_decision_id AND r.status='executed';
 IF v_kind IS DISTINCT FROM NEW.resolution_kind THEN RAISE EXCEPTION 'executed same-event decision required' USING ERRCODE='23514';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER event_disruption_completion_evidence_decision BEFORE INSERT ON eogp.event_disruption_completion_evidence
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_event_disruption_completion_evidence();

CREATE FUNCTION eogp.guard_event_disruption_completed_projection() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE v_proof eogp.event_disruption_completion_evidence%ROWTYPE;
BEGIN
 SELECT * INTO v_proof FROM eogp.event_disruption_completion_evidence WHERE organization_id=OLD.organization_id AND receipt_id=OLD.id;
 IF v_proof.id IS NOT NULL THEN
  IF NEW.status<>'resolved' OR NEW.resolution_kind IS DISTINCT FROM v_proof.resolution_kind
   OR NEW.resolved_by_membership_id IS DISTINCT FROM v_proof.recorded_by_membership_id OR NEW.resolved_at IS DISTINCT FROM v_proof.recorded_at
   OR NEW.response_plan_revision IS DISTINCT FROM coalesce(v_proof.response_plan_revision,0) THEN
   RAISE EXCEPTION 'completed disruption evidence is retained' USING ERRCODE='55000';END IF;
 END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER event_disruption_completed_projection_guard BEFORE UPDATE ON eogp.event_disruption_resolutions
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_event_disruption_completed_projection();

CREATE FUNCTION eogp.event_disruption_decision_projection(p_org uuid,p_event uuid,p_decision uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT jsonb_build_object('decisionId',d.id,'changeRequestId',d.source_change_request_id,'decisionKind',d.decision_kind,
  'reasonCode',d.reason_code,'publicMessage',d.public_message,'effectiveAt',d.effective_at,
  'originalSchedule',eogp.event_change_schedule_projection(p_org,p_event,d.original_schedule_revision_id),
  'replacementSchedule',eogp.event_change_schedule_projection(p_org,p_event,d.replacement_schedule_revision_id))
 FROM eogp.event_decisions d WHERE d.organization_id=p_org AND d.event_id=p_event AND d.id=p_decision;
$function$;
CREATE FUNCTION eogp.event_disruption_completion_fingerprint(p_org uuid,p_event uuid,p_actor uuid,p_receipt uuid,p_decision uuid)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
 SELECT encode(sha256(convert_to(jsonb_build_object('actor',p_actor,'receipt',to_jsonb(r),'event',to_jsonb(e),'decision',to_jsonb(d))::text,'UTF8')),'hex')
 FROM eogp.event_disruption_resolutions r JOIN eogp.events e ON e.organization_id=r.organization_id AND e.id=r.event_id
 JOIN eogp.event_decisions d ON d.organization_id=r.organization_id AND d.event_id=r.event_id AND d.id=p_decision
 WHERE r.organization_id=p_org AND r.event_id=p_event AND r.id=p_receipt;
$function$;
CREATE FUNCTION eogp.read_event_disruption_completion(p_org uuid,p_event uuid,p_actor uuid,p_receipt uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE r eogp.event_disruption_resolutions%ROWTYPE;e eogp.events%ROWTYPE;v_proof eogp.event_disruption_completion_evidence%ROWTYPE;v_rows jsonb;v_open boolean;
BEGIN
 PERFORM eogp.assert_event_disruption_response_permission(p_org,p_event,p_actor,p_receipt);
 IF coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid completion evidence page' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT r FROM eogp.event_disruption_resolutions WHERE organization_id=p_org AND event_id=p_event AND id=p_receipt FOR SHARE;
 SELECT * INTO STRICT e FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 PERFORM eogp.assert_event_disruption_response_permission(p_org,p_event,p_actor,p_receipt);
 SELECT * INTO v_proof FROM eogp.event_disruption_completion_evidence WHERE organization_id=p_org AND event_id=p_event AND receipt_id=p_receipt;
 v_open:=r.status IN ('received','acknowledged','in_progress') AND r.resolved_at IS NULL AND v_proof.id IS NULL;
 SELECT coalesce(jsonb_agg(jsonb_build_object('decision',eogp.event_disruption_decision_projection(p_org,p_event,d.id),
  'resolutionKind',CASE WHEN d.decision_kind='cancelled' THEN 'cancel_event' ELSE 'postpone' END,
  'reviewFingerprint',eogp.event_disruption_completion_fingerprint(p_org,p_event,p_actor,p_receipt,d.id)) ORDER BY d.effective_at DESC,d.id),'[]'::jsonb) INTO v_rows
 FROM(SELECT d.* FROM eogp.event_decisions d JOIN eogp.event_change_requests request
  ON request.organization_id=d.organization_id AND request.event_id=d.event_id AND request.id=d.source_change_request_id
  WHERE v_open AND d.organization_id=p_org AND d.event_id=p_event AND request.status='executed'
  ORDER BY d.effective_at DESC,d.id LIMIT 51 OFFSET p_offset) d;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','event.disruption_completion.reviewed','event_disruption_notice',p_receipt);
 RETURN jsonb_build_object('receipt',eogp.event_disruption_receipt_projection(r),'eventTitle',e.title,'eventRevision',e.current_revision,'eventStatus',e.status,
  'canRecordCompletion',v_open,'resolvedAt',r.resolved_at,
  'completion',CASE WHEN v_proof.id IS NULL THEN NULL ELSE jsonb_build_object('completionId',v_proof.id,'recordedAt',v_proof.recorded_at,
   'reviewedPlanRevision',coalesce(v_proof.response_plan_revision,0),'previousStatus',v_proof.previous_status,'previousResolutionKind',v_proof.previous_resolution_kind,
   'resolutionKind',v_proof.resolution_kind,'decision',eogp.event_disruption_decision_projection(p_org,p_event,v_proof.event_decision_id)) END,
  'decisions',CASE WHEN jsonb_array_length(v_rows)>50 THEN v_rows-50 ELSE v_rows END,
  'nextOffset',CASE WHEN jsonb_array_length(v_rows)>50 AND p_offset<=99950 THEN p_offset+50 END);
END;
$function$;
CREATE FUNCTION eogp.record_event_disruption_completion(p_org uuid,p_event uuid,p_actor uuid,p_receipt uuid,p_expected_revision integer,p_decision uuid,p_fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE r eogp.event_disruption_resolutions%ROWTYPE;v_kind text;v_proof eogp.event_disruption_completion_evidence%ROWTYPE;
BEGIN
 PERFORM eogp.assert_event_disruption_response_permission(p_org,p_event,p_actor,p_receipt);
 IF p_expected_revision IS NULL OR p_expected_revision<0 OR p_decision IS NULL OR p_fingerprint IS NULL OR p_fingerprint!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'invalid completion review' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT r FROM eogp.event_disruption_resolutions WHERE organization_id=p_org AND event_id=p_event AND id=p_receipt FOR UPDATE;
 PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 PERFORM eogp.assert_event_disruption_response_permission(p_org,p_event,p_actor,p_receipt);
 IF r.status NOT IN ('received','acknowledged','in_progress') OR r.resolved_at IS NOT NULL THEN RAISE EXCEPTION 'response is already terminal' USING ERRCODE='55000';END IF;
 IF r.response_plan_revision<>p_expected_revision THEN RAISE EXCEPTION 'response plan changed after review' USING ERRCODE='40001';END IF;
 SELECT CASE WHEN d.decision_kind='cancelled' THEN 'cancel_event' ELSE 'postpone' END INTO v_kind
 FROM eogp.event_decisions d JOIN eogp.event_change_requests request
  ON request.organization_id=d.organization_id AND request.event_id=d.event_id AND request.id=d.source_change_request_id
 WHERE d.organization_id=p_org AND d.event_id=p_event AND d.id=p_decision AND request.status='executed';
 IF NOT FOUND THEN RAISE EXCEPTION 'executed same-event decision not found' USING ERRCODE='P0002';END IF;
 IF eogp.event_disruption_completion_fingerprint(p_org,p_event,p_actor,p_receipt,p_decision) IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'completion review changed' USING ERRCODE='40001';END IF;
 INSERT INTO eogp.event_disruption_completion_evidence(organization_id,event_id,receipt_id,event_decision_id,response_plan_revision,previous_status,previous_resolution_kind,resolution_kind,review_fingerprint,recorded_by_membership_id)
 VALUES(p_org,p_event,p_receipt,p_decision,nullif(r.response_plan_revision,0),r.status,r.resolution_kind,v_kind,p_fingerprint,p_actor) RETURNING * INTO v_proof;
 UPDATE eogp.event_disruption_resolutions SET status='resolved',resolution_kind=v_kind,resolved_by_membership_id=p_actor,resolved_at=v_proof.recorded_at WHERE organization_id=p_org AND event_id=p_event AND id=p_receipt;
 PERFORM eogp.assert_event_disruption_response_permission(p_org,p_event,p_actor,p_receipt);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.disruption_completion.recorded','event_disruption_notice',p_receipt,jsonb_build_object('completionId',v_proof.id,'eventDecisionId',p_decision,'reviewedPlanRevision',p_expected_revision,'resolutionKind',v_kind));
 RETURN jsonb_build_object('completionId',v_proof.id,'noticeId',p_receipt,'eventId',p_event,'eventDecisionId',p_decision,'status','resolved','resolutionKind',v_kind,'resolvedAt',v_proof.recorded_at);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.guard_event_disruption_completion_evidence(),eogp.guard_event_disruption_completed_projection(),
 eogp.event_disruption_decision_projection(uuid,uuid,uuid),eogp.event_disruption_completion_fingerprint(uuid,uuid,uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.read_event_disruption_completion(uuid,uuid,uuid,uuid,integer),
 eogp.record_event_disruption_completion(uuid,uuid,uuid,uuid,integer,uuid,text) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_event_disruption_completion(uuid,uuid,uuid,uuid,integer),
 eogp.record_event_disruption_completion(uuid,uuid,uuid,uuid,integer,uuid,text) TO eventor_runtime;
