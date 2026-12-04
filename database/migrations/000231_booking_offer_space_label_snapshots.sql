-- Preserve recorded commercial display meaning; historical labels remain unknown.
DO $migration$
DECLARE definition text;old_fragment text;new_fragment text;
BEGIN
 SELECT pg_get_functiondef('eogp.save_booking_offer_revision(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,timestamptz,jsonb,jsonb,numeric,text,boolean)'::regprocedure) INTO definition;
 old_fragment:=$old$  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'venueSpaceId',line.venue_space_id,
    'blockKind',line.block_kind,
    'startsAt',line.starts_at,
    'endsAt',line.ends_at,
    'requestedCapacity',line.requested_capacity
  ) ORDER BY line.starts_at,line.id),'[]'::jsonb)
    INTO v_space_lines
    FROM eogp.booking_draft_space_lines line
   WHERE line.organization_id=p_organization_id
     AND line.draft_revision_id=p_draft_revision_id;$old$;
 new_fragment:=$new$  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'venueSpaceId',line.venue_space_id,
    'venueSpaceCode',space.code,
    'venueSpaceName',space.name,
    'blockKind',line.block_kind,
    'startsAt',line.starts_at,
    'endsAt',line.ends_at,
    'requestedCapacity',line.requested_capacity
  ) ORDER BY line.starts_at,line.id),'[]'::jsonb)
    INTO v_space_lines
    FROM eogp.booking_draft_space_lines line
    JOIN eogp.venue_spaces space ON space.organization_id=line.organization_id AND space.id=line.venue_space_id
   WHERE line.organization_id=p_organization_id
     AND line.draft_revision_id=p_draft_revision_id;
  PERFORM eogp.assert_booking_commercial_permission_current(
    p_organization_id,p_actor_membership_id,ARRAY['booking.manage']::text[]
  );
  IF p_valid_until<=clock_timestamp() THEN
    RAISE EXCEPTION 'offer validity expired during space-label review' USING ERRCODE='55000';
  END IF;$new$;
 IF (length(definition)-length(replace(definition,old_fragment,'')))/length(old_fragment)<>1 THEN
  RAISE EXCEPTION 'expected exactly one canonical offer space snapshot fragment';
 END IF;
 EXECUTE replace(definition,old_fragment,new_fragment);
END;
$migration$;

CREATE OR REPLACE FUNCTION eogp.get_public_booking_offer_with_capability(
  p_offer_id uuid,
  p_token_sha256 text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog,eogp
AS $function$
DECLARE
  v_organization_id uuid;
  v_capability_id uuid;
  v_result jsonb;
BEGIN
  IF p_offer_id IS NULL OR p_token_sha256 IS NULL
     OR p_token_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid booking offer capability'
      USING ERRCODE = '22023';
  END IF;

  SELECT lookup.organization_id,lookup.capability_id
    INTO v_organization_id,v_capability_id
    FROM eogp.booking_offer_capability_lookup lookup
   WHERE lookup.token_sha256=p_token_sha256;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking offer capability not found'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM set_config('app.organization_id',v_organization_id::text,true);

  IF NOT EXISTS (
    SELECT 1
      FROM eogp.external_action_capabilities capability
     WHERE capability.organization_id=v_organization_id
       AND capability.id=v_capability_id
       AND capability.token_sha256=p_token_sha256
       AND capability.action_code='offer_accept'
       AND capability.offer_revision_id IS NOT NULL
       AND capability.revoked_at IS NULL
       AND capability.use_count < capability.max_uses
  ) THEN
    RAISE EXCEPTION 'booking offer capability is no longer active'
      USING ERRCODE = '55000';
  END IF;

  SELECT jsonb_build_object(
    'offerId',offer.id,
    'customerLocale',coalesce(inquiry.customer_locale,organization.default_locale,'en'),
    'status',CASE
      WHEN revision.valid_until IS NOT NULL AND revision.valid_until<=clock_timestamp()
        THEN 'expired'
      ELSE 'issued'
    END,
    'revisionNumber',revision.revision_number,
    'currency',revision.currency,
    'subtotal',revision.subtotal,
    'taxAmount',revision.tax_amount,
    'totalAmount',revision.total_amount,
    'validUntil',revision.valid_until,
    'terms',jsonb_build_object(
      'requestedStart',revision.terms_snapshot->'requestedStart',
      'requestedEnd',revision.terms_snapshot->'requestedEnd',
      'timezone',revision.terms_snapshot->'timezone',
      'taxBasis',revision.terms_snapshot->>'taxBasis',
      'lineItems',(
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'label',items.item->>'label',
          'unit',items.item->>'unit',
          'quantity',(items.item->>'quantity')::numeric,
          'unitAmount',(items.item->>'unitAmount')::numeric,
          'lineTotal',(items.item->>'lineTotal')::numeric
        ) ORDER BY items.ordinality),'[]'::jsonb)
          FROM jsonb_array_elements(coalesce(revision.terms_snapshot->'lineItems','[]'::jsonb))
               WITH ORDINALITY AS items(item,ordinality)
      ),
      'adjustments',(
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'label',adjustments.adjustment->>'label',
          'kind',adjustments.adjustment->>'kind',
          'amount',(adjustments.adjustment->>'amount')::numeric
        ) ORDER BY adjustments.ordinality),'[]'::jsonb)
          FROM jsonb_array_elements(coalesce(revision.terms_snapshot->'adjustments','[]'::jsonb))
               WITH ORDINALITY AS adjustments(adjustment,ordinality)
      ),
      'spaces',(
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'code',nullif(line.line->>'venueSpaceCode',''),
          'name',nullif(line.line->>'venueSpaceName',''),
          'blockKind',line.line->>'blockKind',
          'startsAt',line.line->'startsAt',
          'endsAt',line.line->'endsAt',
          'requestedCapacity',line.line->'requestedCapacity'
        ) ORDER BY line.ordinality),'[]'::jsonb)
          FROM jsonb_array_elements(coalesce(revision.terms_snapshot->'spaceLines','[]'::jsonb))
               WITH ORDINALITY AS line(line,ordinality)
      ),
      'resources',(
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'label',resources.resource->>'label',
          'requestedQuantity',(resources.resource->>'requestedQuantity')::numeric
        ) ORDER BY resources.ordinality),'[]'::jsonb)
          FROM jsonb_array_elements(coalesce(revision.terms_snapshot->'resourceLines','[]'::jsonb))
               WITH ORDINALITY AS resources(resource,ordinality)
      ),
      'cancellationTerms',revision.terms_snapshot->>'cancellationTerms'
    )
  )
    INTO v_result
    FROM eogp.booking_offers offer
    JOIN eogp.booking_offer_revisions revision
      ON revision.organization_id=offer.organization_id
     AND revision.offer_id=offer.id
    JOIN eogp.booking_drafts draft
      ON draft.organization_id=offer.organization_id
     AND draft.id=offer.draft_id
    LEFT JOIN eogp.booking_inquiries inquiry
      ON inquiry.organization_id=draft.organization_id
     AND inquiry.id=draft.source_inquiry_id
    JOIN eogp.organizations organization
      ON organization.id=offer.organization_id
    JOIN eogp.external_action_capabilities capability
      ON capability.organization_id=revision.organization_id
     AND capability.offer_revision_id=revision.id
     AND capability.id=v_capability_id
   WHERE offer.organization_id=v_organization_id
     AND offer.id=p_offer_id
     AND revision.id=capability.offer_revision_id
     AND revision.state='issued'
     AND offer.status='issued'
     AND revision.revision_number=(
       SELECT max(latest.revision_number)
         FROM eogp.booking_offer_revisions latest
        WHERE latest.organization_id=v_organization_id
          AND latest.offer_id=p_offer_id
     );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'the issued offer is not available for customer review'
      USING ERRCODE = 'P0002';
  END IF;
  RETURN v_result;
END;
$function$;
