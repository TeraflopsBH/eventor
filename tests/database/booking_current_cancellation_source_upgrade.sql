\set ON_ERROR_STOP on
SET ROLE eventor_owner;
SET app.organization_id='11111111-1111-4111-8111-111111111111';
SET app.actor_membership_id='cccccccc-3333-4333-8333-cccccccccccc';
SELECT set_config('app.ci_current_source_upgrade',jsonb_build_object('booking',booking_id,'request',cancellation_request_id)::text,false) saved_scope
 FROM eogp.booking_cancellation_effects WHERE executed_by_membership_id='cccccccc-3333-4333-8333-cccccccccccc' \gset
CREATE TEMP TABLE original_cancellation_receipt AS
SELECT eogp.execute_booking_cancellation(eogp.current_organization_id(),(current_setting('app.ci_current_source_upgrade')::jsonb->>'booking')::uuid,
 (current_setting('app.ci_current_source_upgrade')::jsonb->>'request')::uuid,'cccccccc-3333-4333-8333-cccccccccccc',1,'Synthetic upgrade receipt rehearsal') receipt;
CREATE TEMP TABLE original_current_source_evidence AS
SELECT 'bookings' relation,jsonb_agg(to_jsonb(r) ORDER BY id)::text evidence FROM eogp.booking_records r
UNION ALL SELECT 'requests',jsonb_agg(to_jsonb(r) ORDER BY id)::text FROM eogp.booking_cancellation_requests r
UNION ALL SELECT 'effects',jsonb_agg(to_jsonb(r) ORDER BY id)::text FROM eogp.booking_cancellation_effects r
UNION ALL SELECT 'followups',jsonb_agg(to_jsonb(r) ORDER BY id)::text FROM eogp.booking_cancellation_followups r
UNION ALL SELECT 'snapshots',jsonb_agg(to_jsonb(r) ORDER BY id)::text FROM eogp.booking_confirmed_snapshots r
UNION ALL SELECT 'versions',jsonb_agg(to_jsonb(r) ORDER BY id)::text FROM eogp.booking_commercial_source_versions r
UNION ALL SELECT 'heads',jsonb_agg(to_jsonb(r) ORDER BY booking_id)::text FROM eogp.booking_commercial_source_heads r
UNION ALL SELECT 'request sources',jsonb_agg(to_jsonb(r) ORDER BY request_id)::text FROM eogp.booking_cancellation_request_sources r
UNION ALL SELECT 'effect sources',jsonb_agg(to_jsonb(r) ORDER BY effect_id)::text FROM eogp.booking_cancellation_effect_sources r
UNION ALL SELECT 'capability sources',jsonb_agg(to_jsonb(r) ORDER BY capability_id)::text FROM eogp.booking_cancellation_capability_sources r;
\! bash scripts/db/migrate.sh
\if :SHELL_ERROR
 \quit 1
\endif
BEGIN;
DO $test$
DECLARE receipt jsonb;r record;actual text;table_name text;key_name text;
BEGIN
 receipt:=eogp.execute_booking_cancellation(eogp.current_organization_id(),(current_setting('app.ci_current_source_upgrade')::jsonb->>'booking')::uuid,
  (current_setting('app.ci_current_source_upgrade')::jsonb->>'request')::uuid,'cccccccc-3333-4333-8333-cccccccccccc',1,'Synthetic upgrade receipt rehearsal');
 IF receipt IS DISTINCT FROM (SELECT old.receipt FROM original_cancellation_receipt old) THEN RAISE EXCEPTION 'upgrade reinterpreted an original cancellation receipt';END IF;
 FOR r IN SELECT * FROM original_current_source_evidence LOOP
  table_name:=CASE r.relation WHEN 'bookings' THEN 'booking_records' WHEN 'requests' THEN 'booking_cancellation_requests' WHEN 'effects' THEN 'booking_cancellation_effects'
   WHEN 'followups' THEN 'booking_cancellation_followups' WHEN 'snapshots' THEN 'booking_confirmed_snapshots' WHEN 'versions' THEN 'booking_commercial_source_versions'
   WHEN 'heads' THEN 'booking_commercial_source_heads' WHEN 'request sources' THEN 'booking_cancellation_request_sources'
   WHEN 'effect sources' THEN 'booking_cancellation_effect_sources' WHEN 'capability sources' THEN 'booking_cancellation_capability_sources' END;
  key_name:=CASE r.relation WHEN 'heads' THEN 'booking_id' WHEN 'request sources' THEN 'request_id' WHEN 'effect sources' THEN 'effect_id' WHEN 'capability sources' THEN 'capability_id' ELSE 'id' END;
  EXECUTE format('SELECT jsonb_agg(to_jsonb(row) ORDER BY %I)::text FROM eogp.%I row',key_name,table_name) INTO actual;
  IF actual IS DISTINCT FROM r.evidence THEN RAISE EXCEPTION 'upgrade changed original % evidence',r.relation;END IF;
 END LOOP;
END;$test$;
ROLLBACK;
