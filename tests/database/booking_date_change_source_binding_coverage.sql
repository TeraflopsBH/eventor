\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE org uuid;n bigint:=0;counted bigint;
BEGIN
 IF to_regclass('eogp.booking_date_change_source_bindings') IS NULL THEN RAISE EXCEPTION 'date source binding schema is required';END IF;
 FOR org IN SELECT organization_id FROM eogp.platform_admin_organizations ORDER BY organization_id LOOP
  PERFORM set_config('app.organization_id',org::text,true);
  IF EXISTS(SELECT 1 FROM eogp.booking_date_change_requests request
   JOIN eogp.booking_commercial_source_versions version ON version.organization_id=request.organization_id
    AND version.booking_id=request.booking_id AND version.initial_snapshot_id=request.source_snapshot_id
    AND version.version_number=1 AND version.source_kind='initial_snapshot'
   LEFT JOIN eogp.booking_date_change_source_bindings binding ON binding.organization_id=request.organization_id
    AND binding.booking_id=request.booking_id AND binding.request_id=request.id AND binding.source_version_id=version.id
    AND binding.source_snapshot_id=request.source_snapshot_id
   WHERE request.organization_id=org AND binding.request_id IS NULL) THEN
   RAISE EXCEPTION 'compatible date request source was not indexed exactly';
  END IF;
  IF EXISTS(SELECT 1 FROM eogp.booking_date_change_source_bindings binding
   JOIN eogp.booking_date_change_requests request ON request.organization_id=binding.organization_id
    AND request.booking_id=binding.booking_id AND request.id=binding.request_id
   JOIN eogp.booking_commercial_source_versions version ON version.organization_id=binding.organization_id
    AND version.booking_id=binding.booking_id AND version.id=binding.source_version_id
   WHERE binding.organization_id=org AND (binding.source_snapshot_id IS DISTINCT FROM request.source_snapshot_id
    OR binding.source_snapshot_id IS DISTINCT FROM version.initial_snapshot_id)) THEN
   RAISE EXCEPTION 'source binding changed original snapshot evidence';
  END IF;
  SELECT count(*) INTO counted FROM eogp.booking_date_change_source_bindings WHERE organization_id=org;
  n:=n+counted;
 END LOOP;
 RAISE NOTICE 'PASS exact date-request commercial source coverage: % bindings',n;
END;
$test$;
ROLLBACK;
