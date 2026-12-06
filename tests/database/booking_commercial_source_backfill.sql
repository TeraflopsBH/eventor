\set ON_ERROR_STOP on
-- Preserve exact initial-anchor coverage after 217, including the populated
-- 216 upgrade. Later reviewed versions may own the head without replacing it.
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE org uuid;expected bigint:=0;actual bigint:=0;n bigint;has_amendments boolean:=to_regclass('eogp.booking_amendment_effects') IS NOT NULL;
BEGIN
 FOR org IN SELECT organization_id FROM eogp.platform_admin_organizations ORDER BY organization_id LOOP
  PERFORM set_config('app.organization_id',org::text,true);
  SELECT count(*) INTO n FROM eogp.booking_confirmed_snapshots s
  JOIN eogp.booking_records b ON b.organization_id=s.organization_id AND b.id=s.booking_id
   AND b.source_offer_revision_id=s.offer_revision_id WHERE s.organization_id=org;
  expected:=expected+n;
  SELECT count(*) INTO n FROM eogp.booking_commercial_source_versions WHERE organization_id=org AND version_number=1 AND source_kind='initial_snapshot';
  actual:=actual+n;
  IF EXISTS(SELECT 1 FROM eogp.booking_confirmed_snapshots s
   JOIN eogp.booking_records b ON b.organization_id=s.organization_id AND b.id=s.booking_id AND b.source_offer_revision_id=s.offer_revision_id
   LEFT JOIN eogp.booking_commercial_source_versions v ON v.organization_id=s.organization_id AND v.booking_id=s.booking_id
    AND v.initial_snapshot_id=s.id AND v.offer_revision_id=s.offer_revision_id AND v.version_number=1 AND v.source_kind='initial_snapshot'
   LEFT JOIN eogp.booking_commercial_source_heads h ON h.organization_id=v.organization_id AND h.booking_id=v.booking_id
   WHERE s.organization_id=org AND (v.id IS NULL OR h.current_version_id IS NULL)) THEN
   RAISE EXCEPTION 'compatible original evidence was omitted or incorrectly bound';END IF;
  IF EXISTS(SELECT 1 FROM eogp.booking_commercial_source_versions v
   LEFT JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=v.organization_id AND s.booking_id=v.booking_id AND s.id=v.initial_snapshot_id AND s.offer_revision_id=v.offer_revision_id
   LEFT JOIN eogp.booking_records b ON b.organization_id=v.organization_id AND b.id=v.booking_id AND b.source_offer_revision_id=v.offer_revision_id
   WHERE v.organization_id=org AND v.version_number=1 AND v.source_kind='initial_snapshot' AND (s.id IS NULL OR b.id IS NULL)) THEN
   RAISE EXCEPTION 'source ledger fabricated incompatible original evidence';END IF;
  IF EXISTS(SELECT 1 FROM eogp.booking_commercial_source_versions v WHERE v.organization_id=org AND NOT(
   (v.version_number=1 AND v.source_kind='initial_snapshot') OR (has_amendments AND v.version_number=2 AND v.source_kind='amendment_offer'))) THEN
   RAISE EXCEPTION 'source ledger contains an unsupported version or kind';END IF;
  IF has_amendments THEN
   -- Kept in a conditional branch so the same initial-coverage test also runs
   -- at the historical217 boundary, before amendment tables/columns exist.
   IF EXISTS(SELECT 1 FROM eogp.booking_commercial_source_versions v
    LEFT JOIN eogp.booking_amendment_effects e ON e.organization_id=v.organization_id AND e.booking_id=v.booking_id AND e.source_version_id=v.id AND e.issue_id=v.amendment_issue_id
    LEFT JOIN eogp.booking_commercial_source_versions base ON base.organization_id=v.organization_id AND base.booking_id=v.booking_id AND base.id=e.prior_source_version_id AND base.version_number=1 AND base.source_kind='initial_snapshot' AND base.initial_snapshot_id=v.initial_snapshot_id
    LEFT JOIN eogp.booking_amendment_offer_issues issue ON issue.organization_id=v.organization_id AND issue.booking_id=v.booking_id AND issue.id=e.issue_id AND issue.offer_revision_id=v.offer_revision_id AND issue.source_version_id=base.id AND issue.public_access_enabled
    LEFT JOIN eogp.booking_commercial_source_heads h ON h.organization_id=v.organization_id AND h.booking_id=v.booking_id AND h.current_version_id=v.id
    WHERE v.organization_id=org AND v.version_number=2 AND (e.id IS NULL OR base.id IS NULL OR issue.id IS NULL OR h.current_version_id IS NULL
     OR e.snapshot_sha256<>encode(sha256(convert_to(e.commercial_snapshot::text,'UTF8')),'hex')
     OR e.commercial_snapshot IS DISTINCT FROM eogp.booking_amendment_commercial_document(org,issue.id))) THEN
    RAISE EXCEPTION 'replacement source lacks its exact original anchor, issue, effect or current head';END IF;
   IF EXISTS(SELECT 1 FROM eogp.booking_amendment_effects e LEFT JOIN eogp.booking_commercial_source_versions v
    ON v.organization_id=e.organization_id AND v.booking_id=e.booking_id AND v.id=e.source_version_id AND v.amendment_issue_id=e.issue_id AND v.version_number=2 AND v.source_kind='amendment_offer'
    WHERE e.organization_id=org AND v.id IS NULL) THEN RAISE EXCEPTION 'amendment effect lacks its typed source version';END IF;
  END IF;
 END LOOP;
 IF actual<>expected THEN RAISE EXCEPTION 'initial source ledger coverage differs from compatible original evidence';END IF;
 RAISE NOTICE 'PASS compatible initial sources: %; exact immutable anchor/head coverage and reviewed replacement lineage, no invented evidence',expected;
END;
$test$;
ROLLBACK;
