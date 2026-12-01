-- Support approved unknown-date postponement without inventing a schedule.
-- Preserve historical migration 030 and all existing requests/decisions/answers.
ALTER TABLE eogp.event_change_requests
 DROP CONSTRAINT event_change_requests_replacement_schedule_check,
 ADD CONSTRAINT event_change_requests_replacement_schedule_check CHECK (
   (change_kind <> 'reschedule' OR replacement_schedule_revision_id IS NOT NULL)
   AND (change_kind <> 'cancel' OR replacement_schedule_revision_id IS NULL));

CREATE OR REPLACE FUNCTION eogp.submit_event_change_request(
  p_organization_id uuid,
  p_event_id uuid,
  p_actor_membership_id uuid,
  p_change_kind text,
  p_expected_event_revision integer,
  p_reason_code text,
  p_reason_internal_ciphertext bytea,
  p_public_message text,
  p_replacement_schedule jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_event_status text;
  v_current_revision integer;
  v_permission_code text;
  v_replacement_schedule_id uuid;
  v_revision_number integer;
  v_start timestamptz;
  v_end timestamptz;
  v_timezone text;
  v_venue_summary jsonb;
  v_snapshot jsonb;
  v_material_change boolean;
  v_reconfirmation_policy text;
  v_request_id uuid := gen_random_uuid();
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'organization context mismatch' USING ERRCODE = '42501';
  END IF;

  IF p_change_kind IS NULL OR p_change_kind NOT IN ('cancel','postpone','reschedule')
     OR p_expected_event_revision IS NULL OR p_expected_event_revision < 1
     OR p_reason_code IS NULL OR length(btrim(p_reason_code)) < 2
     OR length(p_reason_code) > 100
     OR (p_reason_internal_ciphertext IS NOT NULL AND (
           octet_length(p_reason_internal_ciphertext) < 31
           OR substring(p_reason_internal_ciphertext FROM 1 FOR 3) <> decode('455631','hex')
         )) THEN
    RAISE EXCEPTION 'invalid event change request' USING ERRCODE = '22023';
  END IF;

  IF p_change_kind = 'cancel' THEN
    v_permission_code := 'event.cancellation.initiate';
  ELSE
    v_permission_code := 'event.postponement.manage';
  END IF;
  PERFORM eogp.assert_event_command_permission(
    p_organization_id, p_event_id, p_actor_membership_id, v_permission_code
  );

  SELECT status, current_revision
    INTO v_event_status, v_current_revision
    FROM eogp.events
   WHERE organization_id = p_organization_id
     AND id = p_event_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'event not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_current_revision <> p_expected_event_revision THEN
    RAISE EXCEPTION 'event revision is stale'
      USING ERRCODE = '40001',
            DETAIL = format('expected revision %s, current revision is %s',
                            p_expected_event_revision, v_current_revision);
  END IF;
  IF v_event_status IN ('completed','cancelled','archived') THEN
    RAISE EXCEPTION 'event cannot accept a change request in its current state'
      USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM eogp.event_change_requests
     WHERE organization_id = p_organization_id
       AND event_id = p_event_id
       AND status IN ('submitted','under_review','approved')
  ) THEN
    RAISE EXCEPTION 'another event change request is already awaiting resolution'
      USING ERRCODE = '55000';
  END IF;

  IF p_change_kind = 'reschedule' OR (p_change_kind = 'postpone' AND p_replacement_schedule IS NOT NULL) THEN
    IF jsonb_typeof(p_replacement_schedule) IS DISTINCT FROM 'object'
       OR nullif(p_replacement_schedule ->> 'startsAt','') IS NULL
       OR nullif(p_replacement_schedule ->> 'endsAt','') IS NULL
       OR nullif(btrim(p_replacement_schedule ->> 'timezone'),'') IS NULL THEN
      RAISE EXCEPTION 'postpone/reschedule requires startsAt, endsAt and timezone'
        USING ERRCODE = '22023';
    END IF;

    BEGIN
      v_start := (p_replacement_schedule ->> 'startsAt')::timestamptz;
      v_end := (p_replacement_schedule ->> 'endsAt')::timestamptz;
      v_timezone := p_replacement_schedule ->> 'timezone';
      v_material_change := coalesce((p_replacement_schedule ->> 'materialChange')::boolean,true);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'replacement schedule contains an invalid date, time or boolean'
        USING ERRCODE = '22023';
    END;
    IF v_end <= v_start THEN
      RAISE EXCEPTION 'replacement schedule end must be after its start'
        USING ERRCODE = '22023';
    END IF;

    v_venue_summary := coalesce(p_replacement_schedule -> 'venueSummary','{}'::jsonb);
    IF jsonb_typeof(v_venue_summary) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'replacement venueSummary must be a JSON object'
        USING ERRCODE = '22023';
    END IF;
    v_snapshot := p_replacement_schedule;
    v_reconfirmation_policy := coalesce(
      p_replacement_schedule ->> 'reconfirmationPolicy','accepted_tentative'
    );
    IF v_reconfirmation_policy NOT IN ('none','accepted_tentative','all_active_invitees','all_invited') THEN
      RAISE EXCEPTION 'replacement schedule reconfirmationPolicy is invalid'
        USING ERRCODE = '22023';
    END IF;

    SELECT coalesce(max(revision_number),0) + 1
      INTO v_revision_number
      FROM eogp.event_schedule_revisions
     WHERE organization_id = p_organization_id
       AND event_id = p_event_id;

    INSERT INTO eogp.event_schedule_revisions (
      organization_id, event_id, revision_number, schedule_kind,
      starts_at, ends_at, timezone_name, venue_summary, schedule_snapshot,
      material_change, reconfirmation_policy, created_by_membership_id
    ) VALUES (
      p_organization_id, p_event_id, v_revision_number, 'reschedule',
      v_start, v_end, v_timezone, v_venue_summary, v_snapshot,
      v_material_change, v_reconfirmation_policy, p_actor_membership_id
    )
    RETURNING id INTO v_replacement_schedule_id;
  ELSIF p_replacement_schedule IS NOT NULL THEN
    RAISE EXCEPTION 'replacementSchedule is allowed only for postpone or reschedule requests'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO eogp.event_change_requests (
    id, organization_id, event_id, change_kind, expected_event_revision,
    reason_code, reason_internal_ciphertext, public_message,
    replacement_schedule_revision_id, status,
    initiated_by_organization_id, initiated_by_membership_id
  ) VALUES (
    v_request_id, p_organization_id, p_event_id, p_change_kind,
    p_expected_event_revision, p_reason_code, p_reason_internal_ciphertext,
    p_public_message, v_replacement_schedule_id, 'submitted',
    p_organization_id, p_actor_membership_id
  );

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind,
    action, aggregate_type, aggregate_id, reason_code, safe_metadata
  ) VALUES (
    p_organization_id, p_organization_id, p_actor_membership_id, 'membership',
    'event.change_request.submitted', 'event', p_event_id, p_reason_code,
    jsonb_build_object('changeRequestId',v_request_id,'changeKind',p_change_kind,
                       'expectedEventRevision',p_expected_event_revision)
  );

  RETURN jsonb_build_object(
    'changeRequestId',v_request_id,
    'eventId',p_event_id,
    'changeKind',p_change_kind,
    'status','submitted',
    'expectedEventRevision',p_expected_event_revision,
    'replacementScheduleRevisionId',v_replacement_schedule_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.guard_event_guest_lifecycle_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_event_status text;
  v_required_schedule_id uuid;
  v_invitation_schedule_id uuid;
  v_link_revoked_at timestamptz;
  v_link_expires_at timestamptz;
  v_event_id uuid;
BEGIN
  v_event_id := NEW.event_id;
  SELECT status
    INTO v_event_status
    FROM eogp.events
   WHERE organization_id = NEW.organization_id
     AND id = v_event_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest operation references an unknown event'
      USING ERRCODE = '23503';
  END IF;

  -- Select the latest decision INCLUDING its null replacement; an older known
  -- date must never reopen guest actions after an indefinite postponement.
  SELECT replacement_schedule_revision_id INTO v_required_schedule_id
    FROM eogp.event_decisions
   WHERE organization_id = NEW.organization_id AND event_id = v_event_id
     AND decision_kind IN ('postponed','rescheduled')
   ORDER BY effective_at DESC,id DESC LIMIT 1;

  IF v_event_status = 'postponed' AND v_required_schedule_id IS NULL THEN
    -- Retain delivery outcomes and permit explicit suppression/revocation,
    -- while no new credentials, ordinary sends or RSVP may be created.
    IF TG_TABLE_NAME = 'invitation_deliveries' THEN
      IF TG_OP = 'UPDATE' AND NEW.status NOT IN ('queued','sending') THEN RETURN NEW; END IF;
    END IF;
    IF TG_TABLE_NAME = 'invitation_links' THEN
      IF TG_OP = 'UPDATE' AND NEW.revoked_at IS NOT NULL THEN RETURN NEW; END IF;
    END IF;
    IF TG_TABLE_NAME = 'invitations' AND TG_OP = 'UPDATE' THEN
      IF NEW.status <> 'active' OR (NEW.status IS NOT DISTINCT FROM OLD.status
          AND NEW.current_revision_number = OLD.current_revision_number) THEN RETURN NEW; END IF;
    END IF;
    RAISE EXCEPTION 'postponed event has no replacement schedule for guest activity'
      USING ERRCODE = '55000';
  END IF;

  IF TG_TABLE_NAME = 'invitations' THEN
    IF v_event_status = 'cancelled' THEN
      IF TG_OP = 'INSERT' THEN
        RAISE EXCEPTION 'new invitation activity is disabled for a cancelled event'
          USING ERRCODE = '55000';
      ELSIF NEW.status = 'active' AND OLD.status IS DISTINCT FROM NEW.status THEN
        RAISE EXCEPTION 'an invitation cannot be activated for a cancelled event'
          USING ERRCODE = '55000';
      ELSIF NEW.current_revision_number > OLD.current_revision_number THEN
        RAISE EXCEPTION 'an invitation revision cannot be advanced for a cancelled event'
          USING ERRCODE = '55000';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF v_event_status = 'cancelled' THEN
    IF TG_TABLE_NAME = 'invitation_deliveries' THEN
      -- Cancellation may update existing delivery history to suppressed; it
      -- must not create or retry queued/sending deliveries.
      IF NEW.status NOT IN ('queued','sending') THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'guest invitation and RSVP activity is disabled for a cancelled event'
      USING ERRCODE = '55000';
  END IF;

  IF TG_TABLE_NAME = 'invitation_revisions' THEN
    v_invitation_schedule_id := NEW.schedule_revision_id;
  ELSIF TG_TABLE_NAME IN ('invitation_links','invitation_deliveries') THEN
    SELECT schedule_revision_id
      INTO v_invitation_schedule_id
      FROM eogp.invitation_revisions
     WHERE organization_id = NEW.organization_id
       AND event_id = NEW.event_id
       AND invitation_id = NEW.invitation_id
       AND id = CASE
         WHEN TG_TABLE_NAME = 'invitation_links' THEN NEW.invitation_revision_id
         ELSE NEW.invitation_revision_id
       END;
  ELSIF TG_TABLE_NAME = 'rsvp_responses' THEN
    v_invitation_schedule_id := NEW.schedule_revision_id;
  END IF;

  IF v_event_status = 'postponed' AND v_required_schedule_id IS NULL THEN
    RAISE EXCEPTION 'postponed event has no replacement schedule for guest activity'
      USING ERRCODE = '55000';
  END IF;

  IF v_required_schedule_id IS NOT NULL
     AND v_invitation_schedule_id IS DISTINCT FROM v_required_schedule_id THEN
    IF TG_TABLE_NAME IN ('invitation_revisions','invitation_links','rsvp_responses') THEN
      RAISE EXCEPTION 'guest activity must use the current replacement schedule revision'
        USING ERRCODE = '55000';
    ELSIF TG_TABLE_NAME = 'invitation_deliveries' THEN
      IF NEW.status IN ('queued','sending') THEN
        RAISE EXCEPTION 'guest activity must use the current replacement schedule revision'
          USING ERRCODE = '55000';
      END IF;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'rsvp_responses' THEN
    IF NEW.source_channel = 'invitation_link' THEN
      SELECT revoked_at, expires_at
        INTO v_link_revoked_at, v_link_expires_at
        FROM eogp.invitation_links
       WHERE organization_id = NEW.organization_id
         AND event_id = NEW.event_id
         AND invitation_id = NEW.invitation_id
         AND id = NEW.invitation_link_id;
      IF NOT FOUND OR v_link_revoked_at IS NOT NULL
         OR v_link_expires_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'invitation link is expired or revoked'
          USING ERRCODE = '55000';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.retire_superseded_event_schedule_invites()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, eogp
AS $function$
BEGIN
  IF NEW.decision_kind IN ('postponed','rescheduled') THEN
    UPDATE eogp.invitation_links AS link
       SET revoked_at = clock_timestamp()
      FROM eogp.invitation_revisions AS revision
     WHERE link.organization_id = NEW.organization_id
       AND link.event_id = NEW.event_id
       AND revision.organization_id = link.organization_id
       AND revision.event_id = link.event_id
       AND revision.invitation_id = link.invitation_id
       AND revision.id = link.invitation_revision_id
       AND revision.schedule_revision_id IS DISTINCT FROM NEW.replacement_schedule_revision_id
       AND link.revoked_at IS NULL;

    UPDATE eogp.invitation_deliveries AS delivery
       SET status = 'suppressed',
           failure_code = coalesce(failure_code, 'event_schedule_superseded')
      FROM eogp.invitation_revisions AS revision
     WHERE delivery.organization_id = NEW.organization_id
       AND delivery.event_id = NEW.event_id
       AND revision.organization_id = delivery.organization_id
       AND revision.event_id = delivery.event_id
       AND revision.invitation_id = delivery.invitation_id
       AND revision.id = delivery.invitation_revision_id
       AND revision.schedule_revision_id IS DISTINCT FROM NEW.replacement_schedule_revision_id
       AND delivery.status IN ('queued','failed');
  END IF;
  RETURN NEW;
END;
$function$;


CREATE OR REPLACE FUNCTION eogp.execute_event_change_request(
  p_organization_id uuid,
  p_change_request_id uuid,
  p_actor_membership_id uuid,
  p_expected_event_revision integer,
  p_campaign_audience text DEFAULT NULL,
  p_send_notifications boolean DEFAULT true,
  p_custom_participation_ids uuid[] DEFAULT ARRAY[]::uuid[]
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, eogp
AS $function$
DECLARE
  v_request eogp.event_change_requests%ROWTYPE;
  v_event_status text;
  v_previous_status text;
  v_event_revision integer;
  v_permission_code text;
  v_decision_kind text;
  v_original_schedule_id uuid;
  v_decision_id uuid := gen_random_uuid();
  v_audience text;
  v_future_session_count integer := 0;
  v_custom_count integer := 0;
  v_custom_ids_json jsonb := '[]'::jsonb;
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'organization context mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_expected_event_revision IS NULL OR p_expected_event_revision < 1
     OR (p_custom_participation_ids IS NOT NULL
         AND (array_position(p_custom_participation_ids,NULL::uuid) IS NOT NULL
              OR (cardinality(p_custom_participation_ids) > 0
                  AND cardinality(p_custom_participation_ids) <>
                      (SELECT count(DISTINCT requested.participation_id) FROM unnest(p_custom_participation_ids) AS requested(participation_id))))) THEN
    RAISE EXCEPTION 'invalid event execution parameters' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_request
    FROM eogp.event_change_requests
   WHERE organization_id = p_organization_id
     AND id = p_change_request_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'event change request not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_request.change_kind = 'cancel' THEN
    v_permission_code := 'event.cancellation.execute';
  ELSE
    v_permission_code := 'event.postponement.manage';
  END IF;
  PERFORM eogp.assert_event_command_permission(
    p_organization_id, v_request.event_id, p_actor_membership_id, v_permission_code
  );

  SELECT status, current_revision
    INTO v_event_status, v_event_revision
    FROM eogp.events
   WHERE organization_id = p_organization_id
     AND id = v_request.event_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'event not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_request.status <> 'approved' THEN
    RAISE EXCEPTION 'event change request must be approved before execution'
      USING ERRCODE = '55000';
  END IF;
  IF v_event_revision <> p_expected_event_revision
     OR v_request.expected_event_revision <> p_expected_event_revision THEN
    RAISE EXCEPTION 'event revision is stale; refresh the change preview'
      USING ERRCODE = '40001';
  END IF;
  IF v_event_status IN ('completed','cancelled','archived') THEN
    RAISE EXCEPTION 'event cannot be changed in its current state'
      USING ERRCODE = '55000';
  END IF;

  v_audience := coalesce(
    p_campaign_audience,
    CASE WHEN v_request.change_kind = 'cancel'
         THEN 'all_active_invitees'
         ELSE 'accepted_tentative' END
  );
  IF v_audience NOT IN ('accepted_tentative','all_active_invitees',
                        'all_previously_invited','custom') THEN
    RAISE EXCEPTION 'invalid notification campaign audience'
      USING ERRCODE = '22023';
  END IF;

  IF v_audience = 'custom' THEN
    IF coalesce(cardinality(p_custom_participation_ids),0) = 0 THEN
      RAISE EXCEPTION 'custom audience requires one or more participation IDs'
        USING ERRCODE = '22023';
    END IF;
    SELECT count(DISTINCT participation_id)
      INTO v_custom_count
      FROM eogp.event_participations
     WHERE organization_id = p_organization_id
       AND event_id = v_request.event_id
       AND id = ANY(p_custom_participation_ids);
    IF v_custom_count <> cardinality(p_custom_participation_ids) THEN
      RAISE EXCEPTION 'every custom audience participant must belong to this event'
        USING ERRCODE = '22023';
    END IF;
    v_custom_ids_json := to_jsonb(p_custom_participation_ids);
  ELSIF coalesce(cardinality(p_custom_participation_ids),0) > 0 THEN
    RAISE EXCEPTION 'custom participation IDs require the custom audience kind'
      USING ERRCODE = '22023';
  END IF;

  v_decision_kind := CASE v_request.change_kind
    WHEN 'cancel' THEN 'cancelled'
    WHEN 'postpone' THEN 'postponed'
    WHEN 'reschedule' THEN 'rescheduled'
  END;

  -- Rejected/unexecuted proposals are historical, never effective originals.
  v_original_schedule_id := eogp.current_event_schedule_revision_id(
    p_organization_id,v_request.event_id);

  UPDATE eogp.event_change_requests
     SET status = 'executed',
         resolved_at = coalesce(resolved_at,clock_timestamp())
   WHERE organization_id = p_organization_id
     AND id = v_request.id;

  v_previous_status := v_event_status;
  UPDATE eogp.events
     SET status = CASE v_request.change_kind
           WHEN 'cancel' THEN 'cancelled'
           WHEN 'postpone' THEN 'postponed'
           WHEN 'reschedule' THEN CASE WHEN v_event_status = 'active' THEN 'active' ELSE 'scheduled' END
         END,
         current_revision = current_revision + 1,
         updated_at = clock_timestamp()
   WHERE organization_id = p_organization_id
     AND id = v_request.event_id;

  IF v_request.change_kind = 'cancel' THEN
    UPDATE eogp.event_sessions
       SET status = 'cancelled'
     WHERE organization_id = p_organization_id
       AND event_id = v_request.event_id
       AND status IN ('planned','scheduled','active')
       AND (starts_at IS NULL OR starts_at > clock_timestamp());
    GET DIAGNOSTICS v_future_session_count = ROW_COUNT;
  END IF;

  INSERT INTO eogp.event_decisions (
    id, organization_id, event_id, source_change_request_id, decision_kind,
    original_schedule_revision_id, replacement_schedule_revision_id, reason_code,
    reason_internal_ciphertext, public_message,
    executed_by_organization_id, executed_by_membership_id
  ) VALUES (
    v_decision_id, p_organization_id, v_request.event_id, v_request.id, v_decision_kind,
    v_original_schedule_id, v_request.replacement_schedule_revision_id, v_request.reason_code,
    v_request.reason_internal_ciphertext, v_request.public_message,
    p_organization_id, p_actor_membership_id
  );

  INSERT INTO eogp.event_decision_sessions (
    organization_id, event_id, decision_id, session_id, outcome
  )
  SELECT p_organization_id, v_request.event_id, v_decision_id, session.id,
         CASE
           WHEN v_request.change_kind = 'cancel'
                AND (session.status = 'completed'
                     OR (session.starts_at IS NOT NULL AND session.starts_at <= clock_timestamp()))
             THEN 'unaffected'
           WHEN v_request.change_kind = 'cancel' THEN 'cancelled'
           WHEN v_request.change_kind = 'postpone' THEN 'postponed'
           ELSE 'rescheduled'
         END
    FROM eogp.event_sessions AS session
   WHERE session.organization_id = p_organization_id
     AND session.event_id = v_request.event_id;

  INSERT INTO eogp.event_status_history (
    organization_id, event_id, previous_status, new_status, decision_id,
    actor_membership_id, reason_code
  )
  SELECT p_organization_id, v_request.event_id, v_previous_status, event.status,
         v_decision_id, p_actor_membership_id, v_request.reason_code
    FROM eogp.events AS event
   WHERE event.organization_id = p_organization_id
     AND event.id = v_request.event_id;

  IF p_send_notifications THEN
    INSERT INTO eogp.outbox_events (
      organization_id, topic, aggregate_type, aggregate_id, payload, idempotency_key
    ) VALUES (
      p_organization_id, 'event.change.notification_requested', 'event', v_request.event_id,
      jsonb_build_object(
        'eventDecisionId',v_decision_id,
        'changeRequestId',v_request.id,
        'decisionKind',v_decision_kind,
        'audienceKind',v_audience,
        'customParticipationIds',v_custom_ids_json
      ),
      'event-change:' || v_request.id::text || ':notification'
    )
    ON CONFLICT (organization_id,idempotency_key) DO NOTHING;
  END IF;

  INSERT INTO eogp.audit_events (
    organization_id, actor_organization_id, actor_membership_id, actor_kind,
    action, aggregate_type, aggregate_id, reason_code, safe_metadata
  ) VALUES (
    p_organization_id, p_organization_id, p_actor_membership_id, 'membership',
    'event.change_request.executed', 'event', v_request.event_id, v_request.reason_code,
    jsonb_build_object(
      'changeRequestId',v_request.id,
      'eventDecisionId',v_decision_id,
      'decisionKind',v_decision_kind,
      'notificationRequested',p_send_notifications,
      'audienceKind',CASE WHEN p_send_notifications THEN v_audience ELSE NULL END,
      'futureSessionsCancelled',v_future_session_count
    )
  );

  RETURN jsonb_build_object(
    'eventId',v_request.event_id,
    'changeRequestId',v_request.id,
    'eventDecisionId',v_decision_id,
    'decisionKind',v_decision_kind,
    'status',CASE v_request.change_kind
      WHEN 'cancel' THEN 'cancelled'
      WHEN 'postpone' THEN 'postponed'
      WHEN 'reschedule' THEN CASE WHEN v_previous_status = 'active' THEN 'active' ELSE 'scheduled' END
    END,
    'currentRevision',p_expected_event_revision + 1,
    'notificationRequested',p_send_notifications,
    'notificationAudience',CASE WHEN p_send_notifications THEN v_audience ELSE NULL END,
    'notificationState',CASE WHEN p_send_notifications THEN 'queued_for_dispatch' ELSE 'not_requested' END
  );
END;
$function$;
