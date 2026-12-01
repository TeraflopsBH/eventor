-- Event managers choose only safe publications for their active associations.
CREATE FUNCTION eogp.list_event_partner_disruption_publications(p_org uuid,p_event uuid,p_actor uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE v_rows jsonb;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'organization or actor context mismatch' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');
 IF p_event IS NULL OR coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid partner publication page' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM eogp.events WHERE organization_id=p_org AND id=p_event;
 IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE='P0002';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('publicationId',choice.id,'providerName',choice.provider_name,'sourceNotice',choice.public_snapshot,'createdAt',choice.created_at)
  ORDER BY choice.created_at DESC,choice.id),'[]'::jsonb) INTO v_rows
 FROM(SELECT eligible.* FROM(
  SELECT DISTINCT ON(p.organization_id,p.source_notice_id) p.*,g.grantor_display_name AS provider_name
  FROM eogp.booking_disruption_publications p JOIN eogp.collaboration_grants g ON g.organization_id=p.organization_id AND g.id=p.collaboration_grant_id
  WHERE p.grantee_organization_id=p_org
   AND EXISTS(SELECT 1 FROM eogp.booking_event_links l WHERE l.organization_id=p_org AND l.event_id=p_event AND l.booking_owner_organization_id=p.organization_id AND l.booking_id=p.booking_id AND l.status='active')
   AND NOT EXISTS(SELECT 1 FROM eogp.event_disruption_resolutions r WHERE r.organization_id=p_org AND r.event_id=p_event AND r.source_provider_organization_id=p.organization_id AND r.source_booking_notice_id=p.source_notice_id)
  ORDER BY p.organization_id,p.source_notice_id,p.created_at DESC,p.id
 ) eligible ORDER BY eligible.created_at DESC,eligible.id LIMIT 51 OFFSET p_offset) choice;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','event.partner_disruption_publications.viewed','event',p_event);
 RETURN jsonb_build_object('options',CASE WHEN jsonb_array_length(v_rows)>50 THEN v_rows-50 ELSE v_rows END,'nextOffset',CASE WHEN jsonb_array_length(v_rows)>50 AND p_offset<=99950 THEN p_offset+50 END);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.list_event_partner_disruption_publications(uuid,uuid,uuid,integer) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.list_event_partner_disruption_publications(uuid,uuid,uuid,integer) TO eventor_runtime;
