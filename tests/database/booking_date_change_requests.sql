\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
SET LOCAL app.organization_id='11111111-1111-4111-8111-111111111111';
SET LOCAL app.actor_membership_id='aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
-- Synthetic exact-booking authority, independent of confirmation or event roles.
INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES
 ('21400000-0000-4000-8000-000000000001',eogp.current_organization_id(),'CI-DATE-REQUEST','CI date request','booking');
INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES
 (eogp.current_organization_id(),'21400000-0000-4000-8000-000000000001','booking.manage');
INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES
 ('21400000-0000-4000-8000-000000000002',eogp.current_organization_id(),'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
 '21400000-0000-4000-8000-000000000001','booking','73000000-0000-4000-8000-000000000001','aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa');
DO $test$
DECLARE o uuid:=eogp.current_organization_id();b uuid:='73000000-0000-4000-8000-000000000001';a uuid:='aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
 v_source jsonb;v_preview jsonb;v_result jsonb;v_context jsonb;v_detail jsonb;v_before jsonb;v_after jsonb;v_request uuid;
BEGIN
 v_source:=eogp.booking_date_change_source(o,b);
 IF v_source->>'supported'<>'true' OR jsonb_array_length(v_source->'blocks')<>3 THEN RAISE EXCEPTION 'canonical confirmed source must be supported';END IF;
 SELECT jsonb_build_object('booking',to_jsonb(r),'spaces',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.venue_space_time_blocks s WHERE organization_id=o AND booking_id=b),
  'resources',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.resource_reservations s WHERE organization_id=o AND booking_id=b),
  'snapshot',(SELECT to_jsonb(s) FROM eogp.booking_confirmed_snapshots s WHERE organization_id=o AND booking_id=b)) INTO v_before FROM eogp.booking_records r WHERE organization_id=o AND id=b;
 v_preview:=eogp.preview_booking_date_change(o,b,a,'2027-03-05T10:00:00Z');
 IF v_preview->>'available'<>'true' OR jsonb_array_length(v_preview->'blocks')<>3 OR v_preview::text~'sourceData|sourceSnapshotHash|sourceReservationId|reasonCiphertext|serial_reference' THEN
  RAISE EXCEPTION 'preview must be available and allowlisted: %',v_preview;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_preview->'blocks') item WHERE
  (item->>'proposedStartsAt')::timestamptz-(item->>'originalStartsAt')::timestamptz<>'31 days'::interval
  OR (item->>'proposedEndsAt')::timestamptz-(item->>'originalEndsAt')::timestamptz<>'31 days'::interval) THEN RAISE EXCEPTION 'relative offsets/durations changed';END IF;
 BEGIN
  PERFORM eogp.record_booking_date_change(o,b,a,'2027-03-05T10:00:00Z',repeat('0',64),decode('455631'||repeat('00',30),'hex'));
  RAISE EXCEPTION 'stale fingerprint accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 -- A real source-label change invalidates the previously issued review.
 UPDATE eogp.venues SET name=name||' changed review' WHERE organization_id=o AND id='10000000-0000-4000-8000-000000000001';
 BEGIN
  PERFORM eogp.record_booking_date_change(o,b,a,'2027-03-05T10:00:00Z',v_preview->>'reviewFingerprint',decode('455631'||repeat('00',30),'hex'));
  RAISE EXCEPTION 'changed source label accepted an old review';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 UPDATE eogp.venues SET name=left(name,length(name)-length(' changed review')) WHERE organization_id=o AND id='10000000-0000-4000-8000-000000000001';
 v_result:=eogp.record_booking_date_change(o,b,a,'2027-03-05T10:00:00Z',v_preview->>'reviewFingerprint',decode('455631'||repeat('00',30),'hex'));
 v_request:=(v_result->>'requestId')::uuid;
 SET CONSTRAINTS ALL IMMEDIATE;
 IF v_result->>'status'<>'recorded' OR v_result::text~'reason|sourceFingerprint' THEN RAISE EXCEPTION 'record result projection incorrect';END IF;
 v_context:=eogp.read_booking_date_change_context(o,b,a,0);
 IF jsonb_array_length(v_context->'requests') NOT BETWEEN 1 AND 50 OR v_context#>>'{requests,0,requestId}'<>v_request::text OR v_context#>>'{requests,0,sourceChanged}'<>'false' OR v_context::text~'reasonCiphertext|sourceData' THEN RAISE EXCEPTION 'history projection incorrect';END IF;
 v_detail:=eogp.read_booking_date_change_detail(o,b,a,v_request);
 IF v_detail->>'reasonCiphertext' IS NULL OR jsonb_array_length(v_detail->'blocks')<>3 THEN RAISE EXCEPTION 'separate private detail missing';END IF;
 BEGIN
  UPDATE eogp.booking_date_change_requests SET booking_code_snapshot='tampered' WHERE id=v_request;
  RAISE EXCEPTION 'immutable request was changed';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN
  DELETE FROM eogp.booking_date_change_blocks WHERE request_id=v_request;
  RAISE EXCEPTION 'immutable intervals were deleted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 SELECT jsonb_build_object('booking',to_jsonb(r),'spaces',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.venue_space_time_blocks s WHERE organization_id=o AND booking_id=b),
  'resources',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.resource_reservations s WHERE organization_id=o AND booking_id=b),
  'snapshot',(SELECT to_jsonb(s) FROM eogp.booking_confirmed_snapshots s WHERE organization_id=o AND booking_id=b)) INTO v_after FROM eogp.booking_records r WHERE organization_id=o AND id=b;
 IF v_after IS DISTINCT FROM v_before THEN RAISE EXCEPTION 'request changed original confirmation or reservations';END IF;
 IF has_function_privilege('eventor_runtime','eogp.booking_date_change_target(uuid,uuid,jsonb,timestamptz)','EXECUTE') OR has_table_privilege('eventor_runtime','eogp.booking_date_change_requests','SELECT') THEN RAISE EXCEPTION 'private storage/helper exposed';END IF;
END;
$test$;
DO $test$
BEGIN
 PERFORM eogp.read_booking_date_change_context('11111111-1111-4111-8111-111111111111','73000000-0000-4000-8000-000000000001','aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',0);
 BEGIN
  PERFORM eogp.read_booking_date_change_context('11111111-1111-4111-8111-111111111111','21400000-0000-4000-8000-000000000099','aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',0);
  RAISE EXCEPTION 'exact-booking grant leaked other booking context';
 EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
END;
$test$;
DO $availability$
DECLARE o uuid:=eogp.current_organization_id();b uuid:='73000000-0000-4000-8000-000000000001';a uuid:='aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';s jsonb;v jsonb;fake jsonb;v_delta interval;
BEGIN
 s:=eogp.booking_date_change_source(o,b);
 -- One-minute shifts overlap the old protection. Only that exact booking's
 -- original reservations are excluded from this hypothetical replacement.
 v:=eogp.booking_date_change_target(o,b,s,(s->>'referenceStartsAt')::timestamptz+interval '1 minute');
 IF v->>'available'<>'true' THEN RAISE EXCEPTION 'own original reservations blocked hypothetical replacement';END IF;
 INSERT INTO eogp.resource_reservations(organization_id,resource_pool_id,booking_draft_revision_id,quantity,starts_at,ends_at,status,expires_at,idempotency_key)
 VALUES(o,'41000000-0000-4000-8000-000000000003','51000000-0000-4000-8000-000000000001',8,'2027-03-05 10:00Z','2027-03-05 11:00Z','held',clock_timestamp()+interval '1 hour','ci-date-request-live-pool');
 v:=eogp.booking_date_change_target(o,b,s,'2027-03-05 10:00Z');
 IF v->>'available'<>'true' THEN RAISE EXCEPTION 'exact capacity should fit';END IF;
 INSERT INTO eogp.resource_units(id,organization_id,resource_pool_id,unit_code) VALUES('21400000-0000-4000-8000-000000000003',o,'41000000-0000-4000-8000-000000000003','CI-DATE-UNIT');
 INSERT INTO eogp.resource_reservations(organization_id,resource_unit_id,booking_draft_revision_id,quantity,starts_at,ends_at,status,expires_at,idempotency_key)
 VALUES(o,'21400000-0000-4000-8000-000000000003','51000000-0000-4000-8000-000000000001',1,'2027-03-05 10:30Z','2027-03-05 11:30Z','held',clock_timestamp()+interval '1 hour','ci-date-request-live-unit');
 v:=eogp.booking_date_change_target(o,b,s,'2027-03-05 10:00Z');
 IF v->>'available'<>'false' THEN RAISE EXCEPTION 'mixed named-unit/pool live holds exceeded capacity unnoticed';END IF;
 UPDATE eogp.resource_reservations SET expires_at=clock_timestamp()-interval '1 second' WHERE organization_id=o AND idempotency_key='ci-date-request-live-unit';
 v:=eogp.booking_date_change_target(o,b,s,'2027-03-05 10:00Z');
 IF v->>'available'<>'true' THEN RAISE EXCEPTION 'expired unit hold still counted';END IF;
 UPDATE eogp.resource_reservations SET starts_at='2027-03-05 11:00Z',ends_at='2027-03-05 12:00Z',expires_at=clock_timestamp()+interval '1 hour' WHERE organization_id=o AND idempotency_key='ci-date-request-live-unit';
 v:=eogp.booking_date_change_target(o,b,s,'2027-03-05 10:00Z');
 IF v->>'available'<>'true' THEN RAISE EXCEPTION 'half-open end/start boundary treated as overlap';END IF;
 -- A private synthetic source exercises simultaneous proposed demand. This
 -- helper has no runtime EXECUTE; public commands always rebuild real source.
 fake:=s||jsonb_build_object('blocks',jsonb_build_array(s#>'{blocks,0}',
  (s#>'{blocks,0}')||jsonb_build_object('sourceReservationId','21400000-0000-4000-8000-000000000088')));
 UPDATE eogp.resource_reservations SET quantity=7 WHERE organization_id=o AND idempotency_key='ci-date-request-live-pool';
 v:=eogp.booking_date_change_target(o,b,fake,'2027-03-05 10:00Z');
 IF v->>'available'<>'false' THEN RAISE EXCEPTION 'joint proposed pool demand was not counted';END IF;
 BEGIN
  PERFORM eogp.booking_date_change_target(o,b,s,'infinity');RAISE EXCEPTION 'infinite date accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL;END;
 BEGIN
  PERFORM eogp.booking_date_change_target(o,b,s,'9999-12-31 23:59Z');RAISE EXCEPTION 'shifted year 10000 accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL;END;
 -- Conservative live holds are not shortened to their expiry during review.
 -- A new request still cannot bypass any actual reservation command.
 v:=eogp.booking_date_change_target(o,b,s,'2027-03-05 10:00Z');
 IF v->>'available'<>'true' THEN RAISE EXCEPTION 'valid residual capacity disappeared';END IF;
 UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=o AND id='21400000-0000-4000-8000-000000000002';
 BEGIN
  PERFORM eogp.read_booking_date_change_context(o,b,a,0);RAISE EXCEPTION 'revoked grant read history';
 EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
END;
$availability$;
ROLLBACK;
\echo 'Booking date requests retain original protection, reviewed offsets and purpose-scoped private history.'
