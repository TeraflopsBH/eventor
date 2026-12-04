-- Shared customer-visible snapshot projection only; no catalogue/contact/approval reads.
CREATE FUNCTION eogp.project_booking_offer_customer_terms(p_terms jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,eogp AS $function$
 SELECT jsonb_build_object(
      'requestedStart',p_terms->'requestedStart',
      'requestedEnd',p_terms->'requestedEnd',
      'timezone',p_terms->'timezone',
      'taxBasis',p_terms->>'taxBasis',
      'lineItems',(
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'label',items.item->>'label',
          'unit',items.item->>'unit',
          'quantity',(items.item->>'quantity')::numeric,
          'unitAmount',(items.item->>'unitAmount')::numeric,
          'lineTotal',(items.item->>'lineTotal')::numeric
        ) ORDER BY items.ordinality),'[]'::jsonb)
          FROM jsonb_array_elements(coalesce(p_terms->'lineItems','[]'::jsonb))
               WITH ORDINALITY AS items(item,ordinality)
      ),
      'adjustments',(
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'label',adjustments.adjustment->>'label',
          'kind',adjustments.adjustment->>'kind',
          'amount',(adjustments.adjustment->>'amount')::numeric
        ) ORDER BY adjustments.ordinality),'[]'::jsonb)
          FROM jsonb_array_elements(coalesce(p_terms->'adjustments','[]'::jsonb))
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
          FROM jsonb_array_elements(coalesce(p_terms->'spaceLines','[]'::jsonb))
               WITH ORDINALITY AS line(line,ordinality)
      ),
      'resources',(
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'label',resources.resource->>'label',
          'requestedQuantity',(resources.resource->>'requestedQuantity')::numeric
        ) ORDER BY resources.ordinality),'[]'::jsonb)
          FROM jsonb_array_elements(coalesce(p_terms->'resourceLines','[]'::jsonb))
               WITH ORDINALITY AS resources(resource,ordinality)
      ),
      'cancellationTerms',p_terms->>'cancellationTerms'
    );
$function$;
REVOKE ALL ON FUNCTION eogp.project_booking_offer_customer_terms(jsonb) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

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
    'terms',eogp.project_booking_offer_customer_terms(revision.terms_snapshot)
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


CREATE FUNCTION eogp.read_booking_amendment_customer_preview(p_org uuid,p_offer uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE context jsonb;original eogp.booking_offer_revisions%ROWTYPE;proposal eogp.booking_offer_revisions%ROWTYPE;
 preview jsonb;fingerprint text;source jsonb;v_found boolean;
 codes text[]:=ARRAY['booking.manage','booking.approve','booking.confirm']::text[];
BEGIN
 context:=eogp.read_booking_amendment_commercial_review(p_org,p_offer,p_actor);
 -- Original accepted revisions are immutable; no inverted original aggregate row lock.
 SELECT * INTO original FROM eogp.booking_offer_revisions WHERE organization_id=p_org
  AND id=(context->>'sourceOfferRevisionId')::uuid AND draft_revision_id=(context->>'sourceDraftRevisionId')::uuid AND state='accepted';
 v_found:=FOUND;PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found THEN RAISE EXCEPTION 'recorded original terms are unavailable' USING ERRCODE='55000';END IF;
 SELECT * INTO proposal FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND offer_id=p_offer
  AND id=(context->>'offerRevisionId')::uuid AND draft_revision_id=(context->>'draftRevisionId')::uuid AND state='draft';
 v_found:=FOUND;PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT v_found THEN RAISE EXCEPTION 'saved proposal terms require fresh review' USING ERRCODE='40001';END IF;
 preview:=jsonb_build_object('purpose','booking_amendment','bookingCode',context->'bookingCode','proposalOnly',true,
  'original',jsonb_build_object('priceSummary',jsonb_build_object('currency',original.currency,'subtotal',original.subtotal::text,'taxAmount',original.tax_amount::text,'totalAmount',original.total_amount::text),'terms',eogp.project_booking_offer_customer_terms(original.terms_snapshot)),
  'proposal',jsonb_build_object('priceSummary',jsonb_build_object('currency',proposal.currency,'subtotal',proposal.subtotal::text,'taxAmount',proposal.tax_amount::text,'totalAmount',proposal.total_amount::text),'terms',eogp.project_booking_offer_customer_terms(proposal.terms_snapshot)));
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('purpose','booking_amendment_customer_preview','version',1,'commercialReviewFingerprint',context->>'reviewFingerprint','preview',preview)::text,'UTF8')),'hex');
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.customer_preview.read','booking_offer',p_offer,
  jsonb_build_object('bookingId',context->'bookingId','offerRevisionId',context->'offerRevisionId','sourceVersionId',context->'sourceVersionId'));
 source:=eogp.booking_date_change_source(p_org,(context->>'bookingId')::uuid);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,codes);
 IF NOT coalesce((source->>'supported')::boolean,false) OR source->>'commercialSourceVersionId' IS DISTINCT FROM context->>'sourceVersionId'
  OR proposal.valid_until<=clock_timestamp() OR (context->>'requestedStart')::timestamptz<=clock_timestamp()
  OR (source->>'referenceStartsAt')::timestamptz<=clock_timestamp() THEN
  RAISE EXCEPTION 'customer preview requires current original source and future proposal validity' USING ERRCODE='55000';END IF;
 RETURN jsonb_build_object('reviewContext',context,'customerPreview',preview,'reviewFingerprint',fingerprint);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_customer_preview(uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_booking_amendment_customer_preview(uuid,uuid,uuid) TO eventor_runtime;
