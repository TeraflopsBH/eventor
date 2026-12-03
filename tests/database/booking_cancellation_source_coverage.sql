\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE org uuid;expected bigint;actual bigint;total bigint:=0;
BEGIN
 FOR org IN SELECT organization_id FROM eogp.platform_admin_organizations ORDER BY organization_id LOOP
  PERFORM set_config('app.organization_id',org::text,true);
  SELECT count(*) INTO expected FROM eogp.booking_cancellation_effects e
  JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=e.organization_id AND s.booking_id=e.booking_id
  JOIN eogp.booking_records b ON b.organization_id=s.organization_id AND b.id=s.booking_id AND b.source_offer_revision_id=s.offer_revision_id
  JOIN eogp.booking_commercial_source_versions v ON v.organization_id=s.organization_id AND v.booking_id=s.booking_id AND v.initial_snapshot_id=s.id AND v.offer_revision_id=s.offer_revision_id
  JOIN eogp.booking_commercial_source_heads h ON h.organization_id=v.organization_id AND h.booking_id=v.booking_id AND h.current_version_id=v.id
  WHERE e.organization_id=org AND v.version_number=1 AND v.source_kind='initial_snapshot'
   AND e.policy_revision_id=s.cancellation_policy_revision_id
   AND (e.commercial_consequence_snapshot->'confirmedPriceSnapshot')::text IS NOT DISTINCT FROM s.price_snapshot::text;
  SELECT count(*) INTO actual FROM eogp.booking_cancellation_effect_sources WHERE organization_id=org;
  IF actual<>expected THEN RAISE EXCEPTION 'compatible effect source coverage differs for tenant %',org;END IF;
  IF EXISTS(SELECT 1 FROM eogp.booking_cancellation_effect_sources r
   JOIN eogp.booking_cancellation_effects e ON e.organization_id=r.organization_id AND e.booking_id=r.booking_id AND e.id=r.effect_id
   JOIN eogp.booking_commercial_source_versions v ON v.organization_id=r.organization_id AND v.booking_id=r.booking_id AND v.id=r.observed_source_version_id
   JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=v.organization_id AND s.booking_id=v.booking_id AND s.id=v.initial_snapshot_id
   WHERE r.organization_id=org AND (v.version_number<>1 OR v.source_kind<>'initial_snapshot'
    OR e.policy_revision_id IS DISTINCT FROM s.cancellation_policy_revision_id
    OR (e.commercial_consequence_snapshot->'confirmedPriceSnapshot')::text IS DISTINCT FROM s.price_snapshot::text)) THEN
   RAISE EXCEPTION 'registered effect source does not match its retained evidence';END IF;
  IF EXISTS(SELECT 1 FROM eogp.booking_cancellation_capability_sources r
   JOIN eogp.external_action_capabilities c ON c.organization_id=r.organization_id AND c.booking_id=r.booking_id AND c.id=r.capability_id
   WHERE r.organization_id=org AND c.action_code NOT IN ('booking_cancellation_request','booking_cancellation_status')) THEN
   RAISE EXCEPTION 'unrelated capability acquired cancellation source metadata';END IF;
  total:=total+actual;
 END LOOP;
 RAISE NOTICE 'PASS compatible cancellation effect sources: %; exact coverage across all indexed tenants under forced owner RLS',total;
END;$test$;
ROLLBACK;
