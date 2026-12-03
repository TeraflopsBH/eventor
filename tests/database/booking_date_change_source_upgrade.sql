\set ON_ERROR_STOP on
SET ROLE eventor_owner;
SET app.organization_id='11111111-1111-4111-8111-111111111111';
SET app.actor_membership_id='aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
SELECT eogp.preview_booking_date_change(eogp.current_organization_id(),'73000000-0000-4000-8000-000000000001','aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa','2027-03-05T10:00:00Z')->>'reviewFingerprint' old_review \gset
SELECT set_config('app.ci_old_date_review', :'old_review',false) AS saved_review \gset
CREATE TEMP TABLE original_date_evidence AS
SELECT md5((SELECT jsonb_agg(to_jsonb(r) ORDER BY id)::text FROM eogp.booking_date_change_requests r)) requests,
 md5((SELECT jsonb_agg(to_jsonb(b) ORDER BY id)::text FROM eogp.booking_date_change_blocks b)) blocks,
 eogp.booking_date_change_source(eogp.current_organization_id(),'73000000-0000-4000-8000-000000000001')->>'sourceFingerprint' material_fingerprint;
DO $test$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_date_change_requests) THEN RAISE EXCEPTION 'nonempty legacy date history is required';END IF;
END;$test$;
\! bash scripts/db/migrate.sh
\if :SHELL_ERROR
 \quit 1
\endif
BEGIN;
DO $test$
DECLARE before original_date_evidence%ROWTYPE;context jsonb;request record;binding jsonb;
BEGIN
 SELECT * INTO STRICT before FROM original_date_evidence;
 IF before.requests IS DISTINCT FROM (SELECT md5(jsonb_agg(to_jsonb(r) ORDER BY id)::text) FROM eogp.booking_date_change_requests r)
  OR before.blocks IS DISTINCT FROM (SELECT md5(jsonb_agg(to_jsonb(b) ORDER BY id)::text) FROM eogp.booking_date_change_blocks b)
  OR before.material_fingerprint IS DISTINCT FROM eogp.booking_date_change_source(eogp.current_organization_id(),'73000000-0000-4000-8000-000000000001')->>'sourceFingerprint' THEN
  RAISE EXCEPTION 'upgrade rewrote original request/block evidence or its material fingerprint';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_date_change_source_bindings) OR EXISTS(
  SELECT 1 FROM eogp.booking_date_change_source_bindings WHERE binding_origin<>'legacy_index') THEN
  RAISE EXCEPTION 'old requests were omitted or falsely labelled as newly reviewed';END IF;
 context:=eogp.read_booking_date_change_context(eogp.current_organization_id(),'73000000-0000-4000-8000-000000000001','aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',0);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(context->'requests') item WHERE (item->>'sourceChanged')::boolean) THEN
  RAISE EXCEPTION 'indexing made unchanged historical source appear changed';END IF;
 BEGIN
  PERFORM eogp.record_booking_date_change(eogp.current_organization_id(),'73000000-0000-4000-8000-000000000001','aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
   '2027-03-05T10:00:00Z',current_setting('app.ci_old_date_review'),decode('455631'||repeat('00',30),'hex'));
  RAISE EXCEPTION 'obsolete review accepted without renewed source-version review';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 FOR request IN SELECT * FROM eogp.booking_date_change_source_bindings LOOP
  SELECT to_jsonb(b) INTO binding FROM eogp.booking_date_change_source_bindings b WHERE request_id=request.request_id;
  PERFORM eogp.bind_booking_date_change_source(request.organization_id,request.booking_id,request.request_id,'legacy_index');
  IF binding IS DISTINCT FROM (SELECT to_jsonb(b) FROM eogp.booking_date_change_source_bindings b WHERE request_id=request.request_id) THEN
   RAISE EXCEPTION 'idempotent indexing changed provenance or registration time';END IF;
 END LOOP;
END;
$test$;
ROLLBACK;
