-- Discover the canonical offer for a known draft without manual offer IDs.
-- Draft-only readers receive no commercial reference or additional authority.
CREATE FUNCTION eogp.get_booking_draft_offer_reference(p_org uuid,p_draft uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE offer_id uuid;allowed boolean:=false;
BEGIN
 PERFORM eogp.assert_booking_draft_permission(p_org,p_draft,p_actor,'booking.draft.read');
 IF p_draft IS NULL THEN RAISE EXCEPTION 'draft is required' USING ERRCODE='22023';END IF;
 BEGIN
  PERFORM eogp.assert_booking_commercial_permission(p_org,p_actor,ARRAY['booking.manage']::text[]);
  -- Re-evaluate the actual deadline after the permission locks are acquired.
  PERFORM eogp.assert_booking_commercial_permission(p_org,p_actor,ARRAY['booking.manage']::text[]);
  SELECT id INTO offer_id FROM eogp.booking_offers WHERE organization_id=p_org AND draft_id=p_draft;
  PERFORM eogp.assert_booking_commercial_permission(p_org,p_actor,ARRAY['booking.manage']::text[]);
  allowed:=true;
 EXCEPTION WHEN insufficient_privilege THEN allowed:=false;offer_id:=NULL;
 END;
 PERFORM eogp.assert_booking_draft_permission(p_org,p_draft,p_actor,'booking.draft.read');
 -- These unlocked reads use exactly the existing093/048 organization-grant
 -- predicates after all permission/metadata waits. The helpers retain the
 -- matching row locks; a deadline must not be accepted from before a wait.
 IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.scope_kind='organization'
   AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
   AND rp.permission_code IN ('booking.draft.read','booking.draft.manage')) THEN
  RAISE EXCEPTION 'current draft read authority is required' USING ERRCODE='42501';END IF;
 allowed:=allowed AND EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.scope_kind='organization'
   AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
   AND rp.permission_code='booking.manage');
 IF NOT allowed THEN offer_id:=NULL;END IF;
 RETURN jsonb_build_object('draftId',p_draft,'canManageOffer',allowed,'offerId',offer_id);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.get_booking_draft_offer_reference(uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.get_booking_draft_offer_reference(uuid,uuid,uuid) TO eventor_runtime;
