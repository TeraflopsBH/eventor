-- A waiting command must recheck grant validity against the clock after obtaining its row lock.
CREATE OR REPLACE FUNCTION eogp.assert_booking_disruption_publication(p_org uuid,p_booking uuid,p_actor uuid,p_notice uuid,p_grant uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE g eogp.collaboration_grants%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_collaboration_proposal_permission(p_org,p_booking,p_actor);
 SELECT * INTO g FROM eogp.collaboration_grants WHERE organization_id=p_org AND id=p_grant FOR UPDATE;
 IF NOT FOUND OR g.scope_kind<>'booking' OR g.scope_booking_id IS DISTINCT FROM p_booking OR g.status<>'active'
  OR g.valid_from>clock_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp())
  OR g.allowed_actions IS DISTINCT FROM ARRAY['booking.disruption.read']::text[] OR g.projection IS DISTINCT FROM '{}'::jsonb THEN
  RAISE EXCEPTION 'accepted exact public notice sharing scope required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.booking_disruption_notices WHERE organization_id=p_org AND booking_id=p_booking AND id=p_notice;
 IF NOT FOUND THEN RAISE EXCEPTION 'booking notice not found' USING ERRCODE='P0002';END IF;
END;
$function$;

