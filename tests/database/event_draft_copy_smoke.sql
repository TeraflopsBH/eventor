\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','22222222-2222-4222-8222-222222222222',true);
SELECT set_config('app.actor_membership_id','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',true);
CREATE FUNCTION pg_temp.event_copy_source_rows(p_org uuid,p_event uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t record; rows jsonb; result jsonb:='{}';
BEGIN
 FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN pg_catalog.pg_class r ON r.relname=c.table_name
  JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace AND n.nspname=c.table_schema
  WHERE c.table_schema='eogp' AND c.column_name='event_id' AND r.relkind IN ('r','p')
   AND EXISTS(SELECT 1 FROM information_schema.columns o WHERE o.table_schema=c.table_schema AND o.table_name=c.table_name AND o.column_name='organization_id') LOOP
  EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),''[]''::jsonb) FROM eogp.%I r WHERE organization_id=$1 AND event_id=$2',t.table_name) INTO rows USING p_org,p_event;
  result:=result||jsonb_build_object(t.table_name,rows);
 END LOOP;
 RETURN result||jsonb_build_object('event',(SELECT to_jsonb(e) FROM eogp.events e WHERE organization_id=p_org AND id=p_event));
END;
$$;
CREATE FUNCTION pg_temp.event_copy_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.action='event.draft_copied.v1' AND current_setting('app.ci_event_copy_fail',true)='yes' THEN
  RAISE EXCEPTION 'synthetic late copy audit failure' USING ERRCODE='P2529';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER ci_event_copy_fail BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION pg_temp.event_copy_fail_audit();
DO $test$
DECLARE org uuid:='22222222-2222-4222-8222-222222222222';actor uuid:='bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
 sid uuid:=gen_random_uuid();src jsonb;session_a jsonb;session_b jsonb;review jsonb;body jsonb;receipt jsonb;other jsonb;before_source jsonb;dest uuid;
 token text:=gen_random_uuid()::text;nonce text:=gen_random_uuid()::text;key text;rows jsonb;v_count integer;old_fingerprint text;before_failure jsonb;after_failure jsonb;
 restricted_actor uuid:='79000000-0000-4000-8000-000000000092';restricted_session uuid:=gen_random_uuid();restricted_role uuid:=gen_random_uuid();
BEGIN
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 VALUES(sid,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',org,actor,encode(sha256(convert_to(token,'UTF8')),'hex'),repeat('a',64),clock_timestamp()+interval '1 hour');
 src:=eogp.create_organizer_event(org,actor,'COPY-SOURCE-'||token,'Synthetic source event','Synthetic internal description',
  '2031-01-10T10:00:00Z','2031-01-10T12:00:00Z','Europe/Sarajevo','{"fixture":"must-not-copy"}','{"fixture":"must-not-copy"}');
 session_a:=eogp.create_organizer_event_session(org,(src->>'eventId')::uuid,actor,'SESSION-A','Synthetic selected outline','2031-01-10T10:05:23.456Z','2031-01-10T10:35:45.678Z');
 session_b:=eogp.create_organizer_event_session(org,(src->>'eventId')::uuid,actor,'SESSION-B','Synthetic unselected outline',NULL,NULL);
 review:=eogp.read_event_draft_copy_context(org,(src->>'eventId')::uuid,actor,sid);
 IF jsonb_array_length(review->'sessions')<>2 THEN RAISE EXCEPTION 'missing source session review';END IF;
 old_fingerprint:=review->>'reviewFingerprint';
 PERFORM set_config('TimeZone','Pacific/Auckland',true);
 IF eogp.read_event_draft_copy_context(org,(src->>'eventId')::uuid,actor,sid)->>'reviewFingerprint' IS DISTINCT FROM old_fingerprint THEN RAISE EXCEPTION 'timezone-sensitive source fingerprint';END IF;
 PERFORM set_config('TimeZone','UTC',true);
 body:=jsonb_build_object('reviewFingerprint',old_fingerprint,'eventCode','COPY-NEW-'||token,'title','Synthetic separate draft',
  'startsAt','2032-02-10T09:00:00Z','endsAt','2032-02-10T12:00:00Z','timezoneName','UTC','copyDescription',true,
  'sessionIds',jsonb_build_array(session_a->>'sessionId'),'reviewed',true,'resolution','copy_selected_into_separate_draft');
 before_source:=pg_temp.event_copy_source_rows(org,(src->>'eventId')::uuid);
 receipt:=eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,nonce,body);dest:=(receipt->>'eventId')::uuid;
 IF dest=(src->>'eventId')::uuid OR receipt->>'createdAs'<>'draft' OR jsonb_array_length(receipt->'copiedSessions')<>1 THEN RAISE EXCEPTION 'invalid new draft receipt';END IF;
 IF pg_temp.event_copy_source_rows(org,(src->>'eventId')::uuid) IS DISTINCT FROM before_source THEN RAISE EXCEPTION 'source event/history was modified';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.events WHERE organization_id=org AND id=dest AND status='draft' AND description_internal='Synthetic internal description' AND details_revision=1 AND current_revision=1 AND timezone_name='UTC') THEN RAISE EXCEPTION 'wrong new draft defaults';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.event_sessions WHERE organization_id=org AND event_id=dest AND id<>(session_a->>'sessionId')::uuid
  AND code='SESSION-A' AND title='Synthetic selected outline' AND status='planned' AND starts_at IS NULL AND ends_at IS NULL AND timezone_name='UTC' AND details_revision=1) THEN RAISE EXCEPTION 'source timing/status/identity inherited';END IF;
 IF (SELECT count(*) FROM eogp.event_sessions WHERE organization_id=org AND event_id=dest)<>1 THEN RAISE EXCEPTION 'unselected session copied';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.event_schedule_revisions WHERE organization_id=org AND event_id=dest AND revision_number=1
  AND starts_at='2032-02-10T09:00:00Z' AND ends_at='2032-02-10T12:00:00Z' AND venue_summary='{}'
  AND NOT(schedule_snapshot ? 'fixture')) THEN RAISE EXCEPTION 'old schedule/venue facts copied';END IF;
 rows:=pg_temp.event_copy_source_rows(org,dest);
 FOR key IN SELECT jsonb_object_keys(rows) LOOP
  IF key NOT IN ('event','event_sessions','event_schedule_revisions','event_capability_sets') AND rows->key<>'[]'::jsonb THEN RAISE EXCEPTION 'unsupported event children copied: %',key;END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM eogp.event_capability_sets cs JOIN eogp.event_capability_revisions cr ON cr.organization_id=cs.organization_id AND cr.capability_set_id=cs.id
  WHERE cs.organization_id=org AND cs.event_id=dest AND (cr.capabilities<>'{}' OR cr.state<>'draft')) THEN RAISE EXCEPTION 'capabilities or publication copied';END IF;
 IF EXISTS(SELECT 1 FROM eogp.user_role_grants WHERE organization_id=org AND scope_event_id=dest) THEN RAISE EXCEPTION 'role copied';END IF;
 IF eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,nonce,body) IS DISTINCT FROM receipt THEN RAISE EXCEPTION 'exact replay changed receipt';END IF;
 IF eogp.read_event_draft_copy_receipt(org,(src->>'eventId')::uuid,actor,sid,nonce) IS DISTINCT FROM receipt THEN RAISE EXCEPTION 'retained receipt unavailable';END IF;
 BEGIN PERFORM eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,nonce,body||'{"title":"Different choice"}');RAISE EXCEPTION 'reused nonce accepted';EXCEPTION WHEN SQLSTATE 'P2522' THEN NULL;END;
 -- Old exact receipt remains recoverable after independent source edits.
 UPDATE eogp.events SET title='Independent source edit',details_revision=details_revision+1 WHERE organization_id=org AND id=(src->>'eventId')::uuid;
 IF eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,nonce,body) IS DISTINCT FROM receipt THEN RAISE EXCEPTION 'source edit broke retained receipt';END IF;
 BEGIN PERFORM eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,gen_random_uuid()::text,body);RAISE EXCEPTION 'stale source accepted';EXCEPTION WHEN SQLSTATE 'P2521' THEN NULL;END;
 review:=eogp.read_event_draft_copy_context(org,(src->>'eventId')::uuid,actor,sid);body:=body||jsonb_build_object('reviewFingerprint',review->>'reviewFingerprint','eventCode','COPY-EMPTY-'||token,'copyDescription',false,'sessionIds','[]'::jsonb);
 other:=eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,gen_random_uuid()::text,body);
 IF (SELECT description_internal FROM eogp.events WHERE organization_id=org AND id=(other->>'eventId')::uuid) IS NOT NULL OR jsonb_array_length(other->'copiedSessions')<>0 THEN RAISE EXCEPTION 'default-off choices ignored';END IF;
 BEGIN PERFORM eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,gen_random_uuid()::text,body||jsonb_build_object('eventCode','COPY-BAD-'||token,'sessionIds',jsonb_build_array(gen_random_uuid())));RAISE EXCEPTION 'foreign outline selected';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 SELECT count(*) INTO v_count FROM eogp.events WHERE organization_id=org;
 BEGIN PERFORM eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,gen_random_uuid()::text,body);RAISE EXCEPTION 'duplicate code accepted';EXCEPTION WHEN unique_violation THEN NULL;END;
 IF (SELECT count(*) FROM eogp.events WHERE organization_id=org)<>v_count THEN RAISE EXCEPTION 'failed copy left a draft';END IF;
 -- Source session changes invalidate the entire reviewed source before any copy.
 PERFORM eogp.update_organizer_event_session(org,(src->>'eventId')::uuid,(session_a->>'sessionId')::uuid,actor,1,'Independent outline edit','2031-01-10T10:05:23.456Z','2031-01-10T10:35:45.678Z');
 BEGIN PERFORM eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,gen_random_uuid()::text,body||jsonb_build_object('eventCode','COPY-STALE-'||token));RAISE EXCEPTION 'stale session source accepted';EXCEPTION WHEN SQLSTATE 'P2521' THEN NULL;END;
 review:=eogp.read_event_draft_copy_context(org,(src->>'eventId')::uuid,actor,sid);body:=body||jsonb_build_object('reviewFingerprint',review->>'reviewFingerprint','eventCode','COPY-ROLLBACK-'||token,'sessionIds',jsonb_build_array(session_a->>'sessionId'));
 SELECT jsonb_build_array((SELECT count(*) FROM eogp.events WHERE organization_id=org),(SELECT count(*) FROM eogp.event_sessions WHERE organization_id=org),
  (SELECT count(*) FROM eogp.event_schedule_revisions WHERE organization_id=org),(SELECT count(*) FROM eogp.event_capability_sets WHERE organization_id=org),
  (SELECT count(*) FROM eogp.event_capability_revisions WHERE organization_id=org),(SELECT count(*) FROM eogp.audit_events WHERE organization_id=org)) INTO before_failure;
 before_source:=pg_temp.event_copy_source_rows(org,(src->>'eventId')::uuid);
 PERFORM set_config('app.ci_event_copy_fail','yes',true);
 BEGIN PERFORM eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,gen_random_uuid()::text,body);RAISE EXCEPTION 'audit fault did not abort';EXCEPTION WHEN SQLSTATE 'P2529' THEN NULL;END;
 PERFORM set_config('app.ci_event_copy_fail','no',true);
 SELECT jsonb_build_array((SELECT count(*) FROM eogp.events WHERE organization_id=org),(SELECT count(*) FROM eogp.event_sessions WHERE organization_id=org),
  (SELECT count(*) FROM eogp.event_schedule_revisions WHERE organization_id=org),(SELECT count(*) FROM eogp.event_capability_sets WHERE organization_id=org),
  (SELECT count(*) FROM eogp.event_capability_revisions WHERE organization_id=org),(SELECT count(*) FROM eogp.audit_events WHERE organization_id=org)) INTO after_failure;
 IF before_failure IS DISTINCT FROM after_failure OR pg_temp.event_copy_source_rows(org,(src->>'eventId')::uuid) IS DISTINCT FROM before_source THEN RAISE EXCEPTION 'late audit failure left partial copy or changed source';END IF;
 BEGIN PERFORM eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,gen_random_uuid()::text,body||jsonb_build_object('reviewed','true'::text));RAISE EXCEPTION 'coerced review accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 INSERT INTO eogp.event_sessions(organization_id,event_id,code,title,timezone_name)
 SELECT org,(src->>'eventId')::uuid,'BOUND-'||n,'Synthetic bounded source '||n,'UTC' FROM generate_series(1,201) n;
 BEGIN PERFORM eogp.read_event_draft_copy_context(org,(src->>'eventId')::uuid,actor,sid);RAISE EXCEPTION 'oversized source silently truncated';EXCEPTION WHEN SQLSTATE 'P2524' THEN NULL;END;
 DELETE FROM eogp.event_sessions WHERE organization_id=org AND event_id=(src->>'eventId')::uuid AND code LIKE 'BOUND-%';
 -- Legacy outlines remain visible but cannot be silently normalized during copy.
 UPDATE eogp.event_sessions SET code='legacy lower',title=' Legacy title ' WHERE organization_id=org AND id=(session_b->>'sessionId')::uuid;
 review:=eogp.read_event_draft_copy_context(org,(src->>'eventId')::uuid,actor,sid);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(review->'sessions') v WHERE v->>'sessionId'=session_b->>'sessionId' AND v->'copyable'='false'::jsonb) THEN RAISE EXCEPTION 'unsupported outline advertised as copyable';END IF;
 BEGIN PERFORM eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,gen_random_uuid()::text,body||jsonb_build_object('reviewFingerprint',review->>'reviewFingerprint','eventCode','COPY-LEGACY-'||token,'sessionIds',jsonb_build_array(session_b->>'sessionId')));RAISE EXCEPTION 'legacy outline silently normalized';EXCEPTION WHEN SQLSTATE 'P2523' THEN NULL;END;
 -- Event-only access can manage its source but cannot create a separate event.
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(restricted_role,org,'COPY-EVENT-ONLY-'||token,'Synthetic event-only copy actor','event');
 INSERT INTO eogp.role_permissions VALUES(org,restricted_role,'event.manage');
 INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id)
 VALUES(gen_random_uuid(),org,restricted_actor,restricted_role,'event',(src->>'eventId')::uuid,actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 VALUES(restricted_session,'79000000-0000-4000-8000-000000000091',org,restricted_actor,encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'),repeat('b',64),clock_timestamp()+interval '1 hour');
 PERFORM set_config('app.actor_membership_id',restricted_actor::text,true);
 PERFORM eogp.assert_event_command_permission(org,(src->>'eventId')::uuid,restricted_actor,'event.manage');
 BEGIN PERFORM eogp.read_event_draft_copy_context(org,(src->>'eventId')::uuid,restricted_actor,restricted_session);RAISE EXCEPTION 'event-only copy allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.actor_membership_id',actor::text,true);
 BEGIN PERFORM eogp.read_event_draft_copy_context(org,(src->>'eventId')::uuid,actor,restricted_session);RAISE EXCEPTION 'foreign session accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE id=sid;
 BEGIN PERFORM eogp.copy_organizer_event_draft(org,(src->>'eventId')::uuid,actor,sid,nonce,body);RAISE EXCEPTION 'revoked session replay accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF has_function_privilege('eventor_runtime','eogp.assert_event_draft_copy_authority(uuid,uuid,uuid)','EXECUTE')
  OR has_function_privilege('eventor_runtime','eogp.event_draft_copy_source(uuid,uuid,uuid)','EXECUTE')
  OR has_function_privilege('eventor_auth','eogp.copy_organizer_event_draft(uuid,uuid,uuid,uuid,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'private copy helper exposed';END IF;
END;
$test$;
ROLLBACK;
