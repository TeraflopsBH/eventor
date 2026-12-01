-- Reuse the current-authority guard before returning cached HTTP publication receipts.
CREATE FUNCTION eogp.assert_booking_disruption_publication(p_org uuid,p_booking uuid,p_actor uuid,p_notice uuid,p_grant uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE g eogp.collaboration_grants%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_collaboration_proposal_permission(p_org,p_booking,p_actor);
 SELECT * INTO g FROM eogp.collaboration_grants WHERE organization_id=p_org AND id=p_grant FOR UPDATE;
 IF NOT FOUND OR g.scope_kind<>'booking' OR g.scope_booking_id IS DISTINCT FROM p_booking OR g.status<>'active'
  OR g.valid_from>statement_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=statement_timestamp())
  OR g.allowed_actions IS DISTINCT FROM ARRAY['booking.disruption.read']::text[] OR g.projection IS DISTINCT FROM '{}'::jsonb THEN
  RAISE EXCEPTION 'accepted exact public notice sharing scope required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.booking_disruption_notices WHERE organization_id=p_org AND booking_id=p_booking AND id=p_notice;
 IF NOT FOUND THEN RAISE EXCEPTION 'booking notice not found' USING ERRCODE='P0002';END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.publish_booking_disruption_for_partner(p_org uuid,p_booking uuid,p_actor uuid,p_notice uuid,p_grant uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE g eogp.collaboration_grants%ROWTYPE;n eogp.booking_disruption_notices%ROWTYPE;r eogp.booking_disruption_publications%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_disruption_publication(p_org,p_booking,p_actor,p_notice,p_grant);
 SELECT * INTO g FROM eogp.collaboration_grants WHERE organization_id=p_org AND id=p_grant;
 SELECT * INTO n FROM eogp.booking_disruption_notices WHERE organization_id=p_org AND booking_id=p_booking AND id=p_notice;
 SELECT * INTO r FROM eogp.booking_disruption_publications WHERE organization_id=p_org AND collaboration_grant_id=p_grant AND source_notice_id=p_notice;
 IF NOT FOUND THEN
  INSERT INTO eogp.booking_disruption_publications(organization_id,booking_id,source_notice_id,grantee_organization_id,collaboration_grant_id,public_snapshot)
  VALUES(p_org,p_booking,p_notice,g.grantee_organization_id,p_grant,jsonb_build_object('snapshotVersion',1,'noticeCode',n.notice_code,
   'reasonCategory',n.reason_category,'publicSummary',n.public_summary,'affectedFrom',n.affected_from,'affectedUntil',n.affected_until,'issuedAt',n.issued_at)) RETURNING * INTO r;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','booking.disruption_notice.shared','booking_disruption_publication',r.id,jsonb_build_object('grantId',p_grant,'sourceNoticeId',p_notice));
 END IF;
 RETURN jsonb_build_object('publicationId',r.id,'bookingId',r.booking_id,'sourceNoticeId',r.source_notice_id,
  'granteeOrganizationId',r.grantee_organization_id,'grantId',r.collaboration_grant_id,'sourceNotice',r.public_snapshot,'createdAt',r.created_at);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_disruption_publication(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_booking_disruption_publication(uuid,uuid,uuid,uuid,uuid) TO eventor_runtime;
