-- Serialize draft reservation writers before catalog acquisition. Preserve the
-- existing state, scope, expiry, FK, idempotency and capacity/exclusion rules.
CREATE FUNCTION eogp.lock_booking_draft_reservation_parent(p_org uuid,p_revision uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE draft_id uuid;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN
  RAISE EXCEPTION 'organization context mismatch' USING ERRCODE='42501';
 END IF;
 SELECT revision.draft_id INTO draft_id FROM eogp.booking_draft_revisions revision
  WHERE revision.organization_id=p_org AND revision.id=p_revision;
 -- Absent targets retain the primitive's existing validation/FK failure.
 IF FOUND THEN
  PERFORM 1 FROM eogp.booking_drafts draft
   WHERE draft.organization_id=p_org AND draft.id=draft_id FOR UPDATE OF draft;
 END IF;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.lock_booking_draft_reservation_parent(uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

DO $patch$
DECLARE target record;definition text;addition text:=$addition$    IF p_booking_draft_revision_id IS NOT NULL THEN
      PERFORM eogp.lock_booking_draft_reservation_parent(p_organization_id,p_booking_draft_revision_id);
    END IF;
$addition$;
BEGIN
 FOR target IN SELECT * FROM (VALUES
  ('eogp.reserve_pooled_resource(uuid,uuid,uuid,uuid,uuid,timestamptz,timestamptz,integer,timestamptz,text)',
   $marker$    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || p_idempotency_key, 0));$marker$),
  ('eogp.reserve_resource_unit(uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text)',
   $marker$    IF (p_booking_draft_revision_id IS NOT NULL AND (p_expires_at IS NULL OR p_expires_at <= clock_timestamp()))$marker$)
 ) patches(signature,marker)
 LOOP
  definition:=pg_get_functiondef(target.signature::regprocedure);
  IF (length(definition)-length(replace(definition,target.marker,'')))/length(target.marker)<>1 THEN
   RAISE EXCEPTION 'expected unique draft reservation parent-order marker';
  END IF;
  -- Both original future-expiry checks occur after the new draft wait.
  EXECUTE replace(definition,target.marker,addition||target.marker);
 END LOOP;
END;
$patch$;
