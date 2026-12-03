-- Same booking history scope; independently report existing proposal preparation authority.
CREATE OR REPLACE FUNCTION eogp.read_booking_date_change_context(p_org uuid,p_booking uuid,p_actor uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE v_source jsonb;v_history jsonb;v_amendment_allowed boolean:=false;
BEGIN
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 IF p_booking IS NULL OR coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid booking date-change context' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 v_source:=eogp.booking_date_change_source(p_org,p_booking);
 SELECT coalesce(jsonb_agg(jsonb_build_object('requestId',r.id,'recordedAt',r.recorded_at,'status','recorded',
  'sourceBookingRevision',r.source_booking_revision,'sourceReferenceStartsAt',r.source_reference_starts_at,
  'proposedReferenceStartsAt',r.proposed_reference_starts_at,'blockCount',r.block_count,
  'sourceChanged',r.source_fingerprint IS DISTINCT FROM v_source->>'sourceFingerprint'
   OR EXISTS(SELECT 1 FROM eogp.booking_date_change_source_bindings binding
    WHERE binding.organization_id=r.organization_id AND binding.booking_id=r.booking_id AND binding.request_id=r.id
     AND binding.source_version_id IS DISTINCT FROM (v_source->>'commercialSourceVersionId')::uuid)) ORDER BY r.recorded_at DESC,r.id),'[]'::jsonb) INTO v_history
 FROM(SELECT * FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=p_booking ORDER BY recorded_at DESC,id LIMIT 51 OFFSET p_offset) r;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 BEGIN
  PERFORM eogp.assert_booking_date_amendment_permission(p_org,p_booking,p_actor);
  -- The independent draft grant can expire while its permission row waits.
  -- Re-evaluate its deadline after the first call has acquired those locks.
  PERFORM eogp.assert_booking_draft_permission(p_org,NULL,p_actor,'booking.draft.manage');
  v_amendment_allowed:=true;
 EXCEPTION WHEN insufficient_privilege THEN v_amendment_allowed:=false;
 END;
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 RETURN jsonb_build_object('bookingId',p_booking,'bookingCode',v_source->>'bookingCode','bookingStatus',v_source->>'bookingStatus',
  'canPrepareAmendment',v_amendment_allowed,'bookingRevision',(v_source->>'bookingRevision')::integer,'canPrepare',(v_source->>'supported')::boolean,
  'referenceStartsAt',v_source->'referenceStartsAt','referenceTimezone',v_source->'referenceTimezone',
  'blocks',CASE WHEN (v_source->>'safeTimeProjection')::boolean AND (v_source->>'spaceCount')::integer<=50 AND (v_source->>'resourceCount')::integer<=100 THEN eogp.booking_date_change_block_projection(v_source->'blocks') ELSE '[]'::jsonb END,
  'requests',CASE WHEN jsonb_array_length(v_history)>50 THEN v_history-50 ELSE v_history END,
  'nextOffset',CASE WHEN jsonb_array_length(v_history)>50 AND p_offset<=99950 THEN p_offset+50 END);
END;
$function$;
