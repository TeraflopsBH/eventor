-- Only deliberately published safe records may cross the tenant boundary.
-- Application roles retain no raw table access; scoped commands enforce event authority.
CREATE POLICY booking_disruption_publications_recipient ON eogp.booking_disruption_publications
 FOR SELECT TO eventor_owner USING (
 grantee_organization_id=eogp.current_organization_id()
 AND EXISTS(SELECT 1 FROM eogp.collaboration_grants g WHERE g.organization_id=booking_disruption_publications.organization_id
  AND g.id=booking_disruption_publications.collaboration_grant_id AND g.grantee_organization_id=eogp.current_organization_id()
  AND g.scope_kind='booking' AND g.scope_booking_id=booking_disruption_publications.booking_id AND g.status='active'
  AND g.allowed_actions=ARRAY['booking.disruption.read']::text[] AND g.projection='{}'::jsonb
  AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
 AND EXISTS(SELECT 1 FROM eogp.booking_event_links l WHERE l.organization_id=eogp.current_organization_id()
  AND l.booking_owner_organization_id=booking_disruption_publications.organization_id
  AND l.booking_id=booking_disruption_publications.booking_id AND l.status='active')
);

CREATE FUNCTION eogp.assert_partner_disruption_receipt(p_org uuid,p_event uuid,p_actor uuid,p_publication uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE p eogp.booking_disruption_publications%ROWTYPE;g eogp.collaboration_grants%ROWTYPE;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'organization or actor context mismatch' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');
 IF p_event IS NULL OR p_publication IS NULL THEN RAISE EXCEPTION 'event and publication required' USING ERRCODE='22023';END IF;
 -- Same event-first order as association ending; copies and endings serialize wholly.
 PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE='P0002';END IF;
 SELECT * INTO p FROM eogp.booking_disruption_publications WHERE id=p_publication AND grantee_organization_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'partner publication not available' USING ERRCODE='P0002';END IF;
 SELECT * INTO g FROM eogp.collaboration_grants WHERE organization_id=p.organization_id AND id=p.collaboration_grant_id AND grantee_organization_id=p_org FOR UPDATE;
 IF NOT FOUND OR g.scope_kind<>'booking' OR g.scope_booking_id IS DISTINCT FROM p.booking_id OR g.status<>'active'
  OR g.valid_from>clock_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp())
  OR g.allowed_actions IS DISTINCT FROM ARRAY['booking.disruption.read']::text[] OR g.projection IS DISTINCT FROM '{}'::jsonb THEN
  RAISE EXCEPTION 'accepted exact public notice sharing scope required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.booking_event_links WHERE organization_id=p_org AND event_id=p_event
  AND booking_owner_organization_id=p.organization_id AND booking_id=p.booking_id AND status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active exact booking association required' USING ERRCODE='55000';END IF;
END;
$function$;

CREATE FUNCTION eogp.receive_partner_disruption(p_org uuid,p_event uuid,p_actor uuid,p_publication uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE p eogp.booking_disruption_publications%ROWTYPE;r eogp.event_disruption_resolutions%ROWTYPE;
BEGIN
 PERFORM eogp.assert_partner_disruption_receipt(p_org,p_event,p_actor,p_publication);
 SELECT * INTO STRICT p FROM eogp.booking_disruption_publications WHERE id=p_publication AND grantee_organization_id=p_org;
 SELECT * INTO r FROM eogp.event_disruption_resolutions WHERE organization_id=p_org AND event_id=p_event
  AND source_provider_organization_id=p.organization_id AND source_booking_notice_id=p.source_notice_id;
 IF NOT FOUND THEN
  INSERT INTO eogp.event_disruption_resolutions(organization_id,event_id,source_provider_organization_id,source_booking_notice_id,source_notice_snapshot,grant_owner_organization_id,collaboration_grant_id)
  VALUES(p_org,p_event,p.organization_id,p.source_notice_id,p.public_snapshot,p.organization_id,p.collaboration_grant_id) RETURNING * INTO r;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','event.disruption_notice.received','event_disruption_notice',r.id,jsonb_build_object('eventId',p_event,'publicationId',p_publication));
 END IF;
 RETURN eogp.event_disruption_receipt_projection(r);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_partner_disruption_receipt(uuid,uuid,uuid,uuid),eogp.receive_partner_disruption(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_partner_disruption_receipt(uuid,uuid,uuid,uuid),eogp.receive_partner_disruption(uuid,uuid,uuid,uuid) TO eventor_runtime;
