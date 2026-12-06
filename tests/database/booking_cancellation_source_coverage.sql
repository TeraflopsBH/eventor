\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
CREATE TEMP TABLE ci_retained_cancellation_sources(organization_id uuid,booking_id uuid,version_id uuid,policy_id uuid,price jsonb,PRIMARY KEY(organization_id,booking_id,version_id)) ON COMMIT DROP;
DO $test$
DECLARE org uuid;expected bigint;actual bigint;total bigint:=0;has_amendments boolean:=to_regclass('eogp.booking_amendment_effects') IS NOT NULL;
BEGIN
 FOR org IN SELECT organization_id FROM eogp.platform_admin_organizations ORDER BY organization_id LOOP
  PERFORM set_config('app.organization_id',org::text,true);
  INSERT INTO ci_retained_cancellation_sources
  SELECT v.organization_id,v.booking_id,v.id,s.cancellation_policy_revision_id,s.price_snapshot
  FROM eogp.booking_commercial_source_versions v
  JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=v.organization_id AND s.booking_id=v.booking_id AND s.id=v.initial_snapshot_id AND s.offer_revision_id=v.offer_revision_id
  JOIN eogp.booking_records b ON b.organization_id=s.organization_id AND b.id=s.booking_id AND b.source_offer_revision_id=s.offer_revision_id
  WHERE v.organization_id=org AND v.version_number=1 AND v.source_kind='initial_snapshot';
  IF has_amendments THEN
   INSERT INTO ci_retained_cancellation_sources
   SELECT v.organization_id,v.booking_id,v.id,(e.commercial_snapshot->>'cancellationPolicyRevisionId')::uuid,e.commercial_snapshot->'price'
   FROM eogp.booking_commercial_source_versions v
   JOIN eogp.booking_amendment_effects e ON e.organization_id=v.organization_id AND e.booking_id=v.booking_id AND e.source_version_id=v.id AND e.issue_id=v.amendment_issue_id
   JOIN eogp.booking_amendment_offer_issues i ON i.organization_id=v.organization_id AND i.booking_id=v.booking_id AND i.id=e.issue_id AND i.offer_revision_id=v.offer_revision_id AND i.public_access_enabled
   JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=v.organization_id AND s.booking_id=v.booking_id AND s.id=v.initial_snapshot_id
   JOIN eogp.booking_records b ON b.organization_id=s.organization_id AND b.id=s.booking_id AND b.source_offer_revision_id=s.offer_revision_id
   WHERE v.organization_id=org AND v.version_number=2 AND v.source_kind='amendment_offer'
    AND e.snapshot_sha256=encode(sha256(convert_to(e.commercial_snapshot::text,'UTF8')),'hex')
    AND e.commercial_snapshot IS NOT DISTINCT FROM eogp.booking_amendment_commercial_document(org,i.id);
  END IF;
  -- Retained effect evidence follows its recorded version, not today's head.
  -- DISTINCT preserves one effect when two valid source documents are equal.
  SELECT count(DISTINCT e.id) INTO expected FROM eogp.booking_cancellation_effects e
  JOIN ci_retained_cancellation_sources s ON s.organization_id=e.organization_id AND s.booking_id=e.booking_id
   AND e.policy_revision_id=s.policy_id AND (e.commercial_consequence_snapshot->'confirmedPriceSnapshot')::text IS NOT DISTINCT FROM s.price::text
  WHERE e.organization_id=org;
  SELECT count(*) INTO actual FROM eogp.booking_cancellation_effect_sources WHERE organization_id=org;
  IF actual<>expected THEN RAISE EXCEPTION 'compatible effect source coverage differs for tenant %',org;END IF;
  IF EXISTS(SELECT 1 FROM eogp.booking_cancellation_effect_sources r
   JOIN eogp.booking_cancellation_effects e ON e.organization_id=r.organization_id AND e.booking_id=r.booking_id AND e.id=r.effect_id
   LEFT JOIN ci_retained_cancellation_sources s ON s.organization_id=r.organization_id AND s.booking_id=r.booking_id AND s.version_id=r.observed_source_version_id
   WHERE r.organization_id=org AND (s.version_id IS NULL OR e.policy_revision_id IS DISTINCT FROM s.policy_id
    OR (e.commercial_consequence_snapshot->'confirmedPriceSnapshot')::text IS DISTINCT FROM s.price::text)) THEN
   RAISE EXCEPTION 'registered effect source does not match its retained evidence';END IF;
  IF EXISTS(SELECT 1 FROM eogp.booking_cancellation_capability_sources r
   JOIN eogp.external_action_capabilities c ON c.organization_id=r.organization_id AND c.booking_id=r.booking_id AND c.id=r.capability_id
   WHERE r.organization_id=org AND c.action_code NOT IN ('booking_cancellation_request','booking_cancellation_status')) THEN
   RAISE EXCEPTION 'unrelated capability acquired cancellation source metadata';END IF;
  total:=total+actual;
 END LOOP;
 RAISE NOTICE 'PASS compatible cancellation effect sources: %; exact retained initial/replacement coverage across all indexed tenants under forced owner RLS',total;
END;$test$;
ROLLBACK;
