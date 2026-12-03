-- The existing price-list reader already projects createdAt, but the catalogue
-- never stored it. Preserve unknown historical creation rather than backfilling
-- from a revision/audit/integration timestamp. Only subsequent inserts default.
ALTER TABLE eogp.booking_price_lists ADD COLUMN created_at timestamptz
 CHECK(created_at IS NULL OR (isfinite(created_at) AND extract(year FROM created_at) BETWEEN 1 AND 9999));
ALTER TABLE eogp.booking_price_lists ALTER COLUMN created_at SET DEFAULT clock_timestamp();
COMMENT ON COLUMN eogp.booking_price_lists.created_at IS 'Actual catalogue insertion time from227 onward; historical unknown values remain NULL.';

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

-- Preserve the existing collection projection/predicate while rejecting expired
-- authority after its catalogue read, including the restored createdAt field.
CREATE OR REPLACE FUNCTION eogp.get_booking_price_lists(p_organization_id uuid,p_actor_membership_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,eogp
AS $function$
DECLARE v_result jsonb;
BEGIN
  IF eogp.current_organization_id() IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'organization context mismatch' USING ERRCODE='42501';
  END IF;
  PERFORM eogp.assert_booking_commercial_permission(
    p_organization_id,p_actor_membership_id,ARRAY['booking.manage']::text[]
  );
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'priceListId',p.id,'code',p.code,'name',p.name,'scopeKind',p.scope_kind,
    'scopeVenueId',p.scope_venue_id,'scopeSpaceId',p.scope_space_id,
    'status',p.status,'createdAt',p.created_at,
    'latestRevisionId',(SELECT r.id FROM eogp.booking_price_list_revisions r
      WHERE r.organization_id=p.organization_id AND r.price_list_id=p.id
      ORDER BY r.revision_number DESC LIMIT 1),
    'revisions',(SELECT coalesce(jsonb_agg(jsonb_build_object(
      'revisionId',r.id,'revisionNumber',r.revision_number,'currency',r.currency,
      'taxBasis',r.tax_basis,'taxProfileRevisionId',r.tax_profile_revision_id,'state',r.state,'effectiveFrom',r.effective_from,
      'effectiveUntil',r.effective_until,'publishedAt',r.published_at,'createdAt',r.created_at,
      'items',(SELECT coalesce(jsonb_agg(jsonb_build_object(
        'itemCode',i.item_code,'label',i.label,'unit',i.unit,'unitAmount',i.unit_amount,
        'taxCode',i.tax_code,'quantityMin',i.quantity_min,'quantityMax',i.quantity_max
      ) ORDER BY i.item_code),'[]'::jsonb)
      FROM eogp.booking_price_items i
      WHERE i.organization_id=r.organization_id AND i.price_list_revision_id=r.id)
    ) ORDER BY r.revision_number DESC),'[]'::jsonb)
    FROM eogp.booking_price_list_revisions r
    WHERE r.organization_id=p.organization_id AND r.price_list_id=p.id)
  ) ORDER BY p.code),'[]'::jsonb)
  INTO v_result
  FROM eogp.booking_price_lists p
  WHERE p.organization_id=p_organization_id;
  PERFORM eogp.assert_booking_commercial_permission(
    p_organization_id,p_actor_membership_id,ARRAY['booking.manage']::text[]
  );
  IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
    ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
    WHERE g.organization_id=p_organization_id AND g.membership_id=p_actor_membership_id
      AND g.scope_kind='organization' AND g.revoked_at IS NULL
      AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
      AND rp.permission_code='booking.manage') THEN
    RAISE EXCEPTION 'current booking commercial permission is required' USING ERRCODE='42501';
  END IF;
  RETURN v_result;
END;
$function$;
