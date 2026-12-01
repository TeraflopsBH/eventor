-- Detail-only navigation hint; existing mutation/replay guards remain authoritative.
CREATE OR REPLACE FUNCTION eogp.read_staff_collaboration_grant(p_org uuid,p_actor uuid,p_grant uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE v_grant eogp.collaboration_grants%ROWTYPE;v_can_publish boolean:=false;
BEGIN
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 SELECT * INTO v_grant FROM eogp.collaboration_grants WHERE id=p_grant AND (organization_id=p_org OR grantee_organization_id=p_org);
 IF NOT FOUND THEN RAISE EXCEPTION 'collaboration grant not found' USING ERRCODE='P0002';END IF;
 -- Advisory source capability uses authorization inventory only; no booking/source record is read.
 IF v_grant.organization_id=p_org AND v_grant.scope_kind='booking' AND v_grant.status='active'
  AND v_grant.valid_from<=clock_timestamp() AND (v_grant.valid_until IS NULL OR v_grant.valid_until>clock_timestamp())
  AND v_grant.allowed_actions=ARRAY['booking.disruption.read']::text[] AND v_grant.projection='{}'::jsonb THEN
  BEGIN
   PERFORM eogp.assert_booking_cancellation_permission(p_org,v_grant.scope_booking_id,p_actor,'booking.manage');
   v_can_publish:=true;
  EXCEPTION WHEN insufficient_privilege THEN v_can_publish:=false;
  END;
 END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','collaboration.grant.viewed','collaboration_grant',p_grant);
 RETURN eogp.collaboration_grant_metadata(v_grant)||jsonb_build_object('canPublishBookingNotice',v_can_publish,'projection',v_grant.projection,'reviewFingerprint',eogp.collaboration_grant_review_fingerprint(v_grant));
END;
$function$;
