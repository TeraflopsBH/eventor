-- Explicit source-owned public notice publication; no cross-tenant private-source access.
CREATE FUNCTION eogp.propose_booking_disruption_sharing(p_org uuid,p_booking uuid,p_actor uuid,p_grant uuid,p_recipient uuid,p_purpose text,p_from timestamptz,p_until timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE v_id uuid;v_grant eogp.collaboration_grants%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_collaboration_proposal_permission(p_org,p_booking,p_actor);
 IF p_grant IS NULL OR p_recipient IS NULL OR p_recipient=p_org OR coalesce(length(btrim(p_purpose)),0) NOT BETWEEN 1 AND 1000
  OR p_purpose ~ '[[:cntrl:]]' OR p_from IS NULL OR NOT isfinite(p_from) OR (p_until IS NOT NULL AND (NOT isfinite(p_until) OR p_until<=p_from)) THEN
  RAISE EXCEPTION 'valid recipient, purpose and explicit validity required' USING ERRCODE='22023';END IF;
 v_id:=eogp.propose_collaboration_grant(p_grant,p_recipient,'booking',NULL,NULL,p_booking,btrim(p_purpose),'{}',ARRAY['booking.disruption.read'],p_from,p_until,p_actor);
 SELECT * INTO STRICT v_grant FROM eogp.collaboration_grants WHERE organization_id=p_org AND id=v_id;
 RETURN eogp.collaboration_grant_metadata(v_grant);
END;
$function$;

CREATE TABLE eogp.booking_disruption_publications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 booking_id uuid NOT NULL,
 source_notice_id uuid NOT NULL,
 grantee_organization_id uuid NOT NULL,
 collaboration_grant_id uuid NOT NULL,
 public_snapshot jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,id),
 UNIQUE(organization_id,collaboration_grant_id,source_notice_id),
 FOREIGN KEY(organization_id,booking_id) REFERENCES eogp.booking_records(organization_id,id),
 FOREIGN KEY(organization_id,source_notice_id) REFERENCES eogp.booking_disruption_notices(organization_id,id),
 FOREIGN KEY(organization_id,grantee_organization_id,collaboration_grant_id) REFERENCES eogp.collaboration_grants(organization_id,grantee_organization_id,id),
 CHECK(organization_id<>grantee_organization_id),
 CHECK(jsonb_typeof(public_snapshot)='object' AND public_snapshot->'snapshotVersion' IS NOT DISTINCT FROM '1'::jsonb
  AND public_snapshot ?& ARRAY['snapshotVersion','noticeCode','reasonCategory','publicSummary','affectedFrom','affectedUntil','issuedAt']::text[]
  AND public_snapshot - ARRAY['snapshotVersion','noticeCode','reasonCategory','publicSummary','affectedFrom','affectedUntil','issuedAt']::text[]='{}'::jsonb)
);
ALTER TABLE eogp.booking_disruption_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_disruption_publications FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_disruption_publications_owner ON eogp.booking_disruption_publications
 TO eventor_owner USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE TRIGGER booking_disruption_publications_append_only BEFORE UPDATE OR DELETE ON eogp.booking_disruption_publications
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
REVOKE ALL ON eogp.booking_disruption_publications FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.publish_booking_disruption_for_partner(p_org uuid,p_booking uuid,p_actor uuid,p_notice uuid,p_grant uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE g eogp.collaboration_grants%ROWTYPE;n eogp.booking_disruption_notices%ROWTYPE;r eogp.booking_disruption_publications%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_collaboration_proposal_permission(p_org,p_booking,p_actor);
 SELECT * INTO g FROM eogp.collaboration_grants WHERE organization_id=p_org AND id=p_grant FOR UPDATE;
 IF NOT FOUND OR g.scope_kind<>'booking' OR g.scope_booking_id IS DISTINCT FROM p_booking OR g.status<>'active'
  OR g.valid_from>statement_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=statement_timestamp())
  OR g.allowed_actions IS DISTINCT FROM ARRAY['booking.disruption.read']::text[] OR g.projection IS DISTINCT FROM '{}'::jsonb THEN
  RAISE EXCEPTION 'accepted exact public notice sharing scope required' USING ERRCODE='42501';END IF;
 SELECT * INTO n FROM eogp.booking_disruption_notices WHERE organization_id=p_org AND booking_id=p_booking AND id=p_notice;
 IF NOT FOUND THEN RAISE EXCEPTION 'booking notice not found' USING ERRCODE='P0002';END IF;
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
REVOKE ALL ON FUNCTION eogp.propose_booking_disruption_sharing(uuid,uuid,uuid,uuid,uuid,text,timestamptz,timestamptz),
 eogp.publish_booking_disruption_for_partner(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.propose_booking_disruption_sharing(uuid,uuid,uuid,uuid,uuid,text,timestamptz,timestamptz),
 eogp.publish_booking_disruption_for_partner(uuid,uuid,uuid,uuid,uuid) TO eventor_runtime;
