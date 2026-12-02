\set ON_ERROR_STOP on
-- Run as the migration owner after 217, including a populated 216 upgrade.
-- Enumerate through the existing private index; keep tenant-owner RLS active.
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE org uuid;expected bigint:=0;actual bigint:=0;n bigint;
BEGIN
 FOR org IN SELECT organization_id FROM eogp.platform_admin_organizations ORDER BY organization_id LOOP
  PERFORM set_config('app.organization_id',org::text,true);
  SELECT count(*) INTO n FROM eogp.booking_confirmed_snapshots s
  JOIN eogp.booking_records b ON b.organization_id=s.organization_id AND b.id=s.booking_id
   AND b.source_offer_revision_id=s.offer_revision_id WHERE s.organization_id=org;
  expected:=expected+n;
  SELECT count(*) INTO n FROM eogp.booking_commercial_source_versions WHERE organization_id=org;
  actual:=actual+n;
  IF EXISTS(SELECT 1 FROM eogp.booking_confirmed_snapshots s
   JOIN eogp.booking_records b ON b.organization_id=s.organization_id AND b.id=s.booking_id
    AND b.source_offer_revision_id=s.offer_revision_id
   LEFT JOIN eogp.booking_commercial_source_versions v ON v.organization_id=s.organization_id
    AND v.booking_id=s.booking_id AND v.initial_snapshot_id=s.id AND v.offer_revision_id=s.offer_revision_id
    AND v.version_number=1 AND v.source_kind='initial_snapshot'
   LEFT JOIN eogp.booking_commercial_source_heads h ON h.organization_id=v.organization_id
    AND h.booking_id=v.booking_id AND h.current_version_id=v.id
   WHERE s.organization_id=org AND (v.id IS NULL OR h.current_version_id IS NULL)) THEN
   RAISE EXCEPTION 'compatible original evidence was omitted or incorrectly bound';
  END IF;
  IF EXISTS(SELECT 1 FROM eogp.booking_commercial_source_versions v
   LEFT JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=v.organization_id AND s.booking_id=v.booking_id
    AND s.id=v.initial_snapshot_id AND s.offer_revision_id=v.offer_revision_id
   LEFT JOIN eogp.booking_records b ON b.organization_id=v.organization_id AND b.id=v.booking_id
    AND b.source_offer_revision_id=v.offer_revision_id
   WHERE v.organization_id=org AND (s.id IS NULL OR b.id IS NULL)) THEN
   RAISE EXCEPTION 'source ledger fabricated incompatible original evidence';
  END IF;
 END LOOP;
 IF actual<>expected THEN RAISE EXCEPTION 'source ledger coverage differs from compatible original evidence';END IF;
 RAISE NOTICE 'PASS compatible initial sources: %; exact version/head coverage, no invented evidence',expected;
END;
$test$;
ROLLBACK;
