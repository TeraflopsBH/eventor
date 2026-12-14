\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
SELECT set_config('app.organization_id','22222222-2222-4222-8222-222222222222',true);
CREATE FUNCTION pg_temp.fail_category_import_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.action='guest.import.categories_applied' AND current_setting('app.ci_fail_category_import',true)='yes' THEN
  RAISE EXCEPTION 'synthetic final category audit fault' USING ERRCODE='P2599';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER ci_fail_category_import BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_category_import_audit();
DO $test$
DECLARE org uuid:='22222222-2222-4222-8222-222222222222'; actor uuid:=gen_random_uuid(); account uuid:=gen_random_uuid(); role_id uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 event_id uuid; foreign_event uuid; event_role uuid:=gen_random_uuid(); vip uuid; ordinary uuid; final_category uuid; batch uuid; prepared jsonb; preview jsonb; receipt jsonb; again jsonb;
 input_rows jsonb; commit_rows jsonb; mapping jsonb:='{"firstName":1,"lastName":2,"categoryCode":3}'; before_counts jsonb; after_counts jsonb;
 suffix text:=gen_random_uuid()::text; retained_guest uuid; empty_batch uuid;category_batch uuid;existing_person uuid;old_display text;profile_revision integer;update_choice jsonb;
BEGIN
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(account,'category-'||account||'@example.invalid','Synthetic category importer','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(actor,org,account);
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CAT-'||role_id,'Synthetic category importer','organization');
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code)
 SELECT org,role_id,c FROM unnest(ARRAY['event.manage','guest.manage','guest.read','guest.registry.read','guest.registry.manage']) c;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id)
 VALUES(org,actor,role_id,'organization','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb');
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at,created_at)
 VALUES(sid,account,org,actor,encode(sha256(convert_to(sid::text,'UTF8')),'hex'),repeat('a',64),clock_timestamp()+interval '1 hour',clock_timestamp()-interval '1 minute');
 PERFORM set_config('app.actor_membership_id',actor::text,true);
 event_id:=(eogp.create_organizer_event(org,actor,'CAT-'||suffix,'Synthetic category import event',NULL,
  '2031-01-18T10:00:00Z','2031-01-18T12:00:00Z','Europe/Sarajevo','{}','{}')->>'eventId')::uuid;
 PERFORM eogp.enable_event_guest_registry(org,event_id,actor);
 -- Normal importer authority may be split between organization Registry access
 -- and an independently assigned event-scoped guest-management role.
 DELETE FROM eogp.role_permissions rp WHERE rp.organization_id=org AND rp.permission_code IN ('guest.read','guest.manage')
  AND rp.role_id IN (SELECT g.role_id FROM eogp.user_role_grants g WHERE g.organization_id=org AND g.membership_id=actor AND g.scope_kind='organization');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(event_role,org,'CATE-'||event_role,'Synthetic scoped importer','event');
 INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) SELECT org,event_role,c FROM unnest(ARRAY['guest.read','guest.manage']) c;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id)
 VALUES(org,actor,event_role,'event',event_id,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb');

 vip:=(eogp.write_event_guest_category(org,event_id,actor,NULL,'VIP','Synthetic VIP')->>'categoryId')::uuid;
 ordinary:=(eogp.write_event_guest_category(org,event_id,actor,NULL,'ORDINARY','Synthetic ordinary')->>'categoryId')::uuid;
 -- SQL fixtures use opaque synthetic marker bytes. Real HTTP/browser tests own
 -- authenticated source/normalized-value encryption and decryption coverage.
 input_rows:=jsonb_build_array(jsonb_build_object('rowNumber',2,'firstName','Synthetic','lastName','VIP-'||suffix,'categoryCode','VIP',
  'sourceCiphertext',encode(convert_to('synthetic source2','UTF8'),'base64'),'namesCiphertext',encode(convert_to('synthetic names2','UTF8'),'base64'),'errors','[]'::jsonb),
  jsonb_build_object('rowNumber',3,'firstName','Synthetic','lastName','Blank-'||suffix,'categoryCode',NULL,
  'sourceCiphertext',encode(convert_to('synthetic source3','UTF8'),'base64'),'namesCiphertext',encode(convert_to('synthetic names3','UTF8'),'base64'),'errors','[]'::jsonb));
 foreign_event:=(eogp.create_organizer_event(org,actor,'CAT-FOREIGN-'||suffix,'Synthetic unassigned event',NULL,
  '2032-01-18T10:00:00Z','2032-01-18T12:00:00Z','UTC','{}','{}')->>'eventId')::uuid;
 BEGIN PERFORM eogp.prepare_category_guest_import_preview(org,foreign_event,actor,repeat('a',64),input_rows,mapping,NULL,NULL,NULL,NULL,sid);RAISE EXCEPTION 'event-scoped importer crossed event';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM eogp.prepare_category_guest_import_preview(org,event_id,actor,repeat('a',64),input_rows,mapping,NULL,NULL,'CI_CATEGORY',4,sid);RAISE EXCEPTION 'category import implied reference access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 prepared:=eogp.prepare_category_guest_import_preview(org,event_id,actor,repeat('a',64),input_rows,mapping,NULL,NULL,NULL,NULL,sid);batch:=(prepared->>'batchId')::uuid;
 PERFORM set_config('app.category_import_session_id','',true);
 BEGIN PERFORM eogp.read_guest_import_preview(org,event_id,actor,batch);RAISE EXCEPTION 'legacy read bypassed actual session';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 preview:=eogp.read_guest_import_preview(org,event_id,actor,batch,sid);
 IF preview->'categoryMapping'<>'true'::jsonb OR preview->'rows'->0->'category'->>'categoryId'<>vip::text
  OR preview->'rows'->1->'category'<>'null'::jsonb THEN RAISE EXCEPTION 'category preview missing';END IF;
 commit_rows:=jsonb_build_array(jsonb_build_object('rowNumber',2,'namesCiphertext',input_rows->0->>'namesCiphertext',
  'names',jsonb_build_object('firstName','Synthetic','lastName','VIP-'||suffix,'displayName',NULL,'preferredName',NULL)),
  jsonb_build_object('rowNumber',3,'namesCiphertext',input_rows->1->>'namesCiphertext',
  'names',jsonb_build_object('firstName','Synthetic','lastName','Blank-'||suffix,'displayName',NULL,'preferredName',NULL)));
 PERFORM set_config('app.category_import_session_id','',true);
 BEGIN PERFORM eogp.commit_reviewed_guest_import(org,event_id,actor,batch,commit_rows,'[]','{}','[]','[]');RAISE EXCEPTION 'legacy commit bypassed actual session';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM eogp.assert_guest_import_category_session(org,event_id,actor,batch,sid);
 receipt:=eogp.commit_reviewed_guest_import(org,event_id,actor,batch,commit_rows,'[]','{}','[]','[]');
 IF receipt->>'categorizedRows'<>'1' OR receipt->>'importedCount'<>'2' THEN RAISE EXCEPTION 'wrong import counts';END IF;
 SELECT committed_participation_id INTO retained_guest FROM eogp.guest_import_rows WHERE organization_id=org AND batch_id=batch AND row_number=2;
 IF NOT EXISTS(SELECT 1 FROM eogp.event_participations WHERE organization_id=org AND id=retained_guest AND category_id=vip AND category_code='VIP') THEN RAISE EXCEPTION 'category not applied';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.guest_import_rows r JOIN eogp.event_participations p ON p.id=r.committed_participation_id
  WHERE r.organization_id=org AND r.batch_id=batch AND r.row_number=3 AND p.category_id IS NULL) THEN RAISE EXCEPTION 'blank category was assigned';END IF;
 PERFORM eogp.set_event_guest_category(org,event_id,actor,retained_guest,(SELECT revision FROM eogp.event_participations WHERE id=retained_guest),ordinary);
 PERFORM eogp.write_event_guest_category(org,event_id,actor,vip,NULL,NULL);
 again:=eogp.commit_reviewed_guest_import(org,event_id,actor,batch,commit_rows,'[]','{}','[]','[]');
 IF again IS DISTINCT FROM receipt OR NOT EXISTS(SELECT 1 FROM eogp.event_participations WHERE id=retained_guest AND category_id=ordinary) THEN RAISE EXCEPTION 'recovery reapplied old category';END IF;
 IF (SELECT count(*) FROM eogp.audit_events WHERE organization_id=org AND aggregate_id=batch AND action='guest.import.categories_applied')<>1 THEN RAISE EXCEPTION 'duplicate category effect';END IF;
 -- Exact row diagnostics, without creating or guessing catalogue options.
 input_rows:=jsonb_build_array(input_rows->0||'{"categoryCode":"UNKNOWN"}',input_rows->1||'{"categoryCode":"VIP"}',
  input_rows->0||'{"rowNumber":4,"categoryCode":"vip"}');
 prepared:=eogp.prepare_category_guest_import_preview(org,event_id,actor,repeat('b',64),input_rows,mapping,NULL,NULL,NULL,NULL,sid);empty_batch:=(prepared->>'batchId')::uuid;
 IF NOT EXISTS(SELECT 1 FROM eogp.guest_import_rows WHERE batch_id=empty_batch AND row_number=2 AND validation_errors ? 'category_unknown')
  OR NOT EXISTS(SELECT 1 FROM eogp.guest_import_rows WHERE batch_id=empty_batch AND row_number=3 AND validation_errors ? 'category_retired')
  OR NOT EXISTS(SELECT 1 FROM eogp.guest_import_rows WHERE batch_id=empty_batch AND row_number=4 AND validation_errors ? 'category_invalid') THEN RAISE EXCEPTION 'category diagnostics missing';END IF;
 BEGIN PERFORM eogp.prepare_category_guest_import_preview(org,event_id,actor,repeat('b',64),input_rows,mapping||'{"categoryCode":1}',NULL,NULL,NULL,NULL,sid);RAISE EXCEPTION 'overlapping mapping accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 -- A retired category after preview cannot leave even a new Registry profile.
 input_rows:=jsonb_build_array(input_rows->0||jsonb_build_object('lastName','Drift-'||suffix,'categoryCode','ORDINARY'));
 commit_rows:=jsonb_build_array(commit_rows->0||jsonb_build_object('names',jsonb_build_object('firstName','Synthetic','lastName','Drift-'||suffix)));
 prepared:=eogp.prepare_category_guest_import_preview(org,event_id,actor,repeat('c',64),input_rows,mapping,NULL,NULL,NULL,NULL,sid);batch:=(prepared->>'batchId')::uuid;
 PERFORM eogp.write_event_guest_category(org,event_id,actor,ordinary,NULL,NULL);
 PERFORM eogp.assert_guest_import_category_session(org,event_id,actor,batch,sid);
 BEGIN PERFORM eogp.commit_reviewed_guest_import(org,event_id,actor,batch,commit_rows,'[]','{}','[]','[]');RAISE EXCEPTION 'retired preview committed';EXCEPTION WHEN SQLSTATE 'P2541' THEN NULL;END;
 IF EXISTS(SELECT 1 FROM eogp.persons WHERE organization_id=org AND last_name='Drift-'||suffix) THEN RAISE EXCEPTION 'category drift left a profile';END IF;
 -- Final audit failure rolls back Registry, roster, categories, batch and audit.
 final_category:=(eogp.write_event_guest_category(org,event_id,actor,NULL,'FINAL','Synthetic final category')->>'categoryId')::uuid;
 input_rows:=jsonb_build_array(input_rows->0||jsonb_build_object('lastName','Final-'||suffix,'categoryCode','FINAL'));
 commit_rows:=jsonb_build_array(commit_rows->0||jsonb_build_object('names',jsonb_build_object('firstName','Synthetic','lastName','Final-'||suffix)));
 prepared:=eogp.prepare_category_guest_import_preview(org,event_id,actor,repeat('d',64),input_rows,mapping,NULL,NULL,NULL,NULL,sid);batch:=(prepared->>'batchId')::uuid;
 PERFORM eogp.assert_guest_import_category_session(org,event_id,actor,batch,sid);
 SELECT jsonb_build_array((SELECT count(*) FROM eogp.persons WHERE organization_id=org),(SELECT count(*) FROM eogp.event_participations WHERE organization_id=org),(SELECT count(*) FROM eogp.audit_events WHERE organization_id=org)) INTO before_counts;
 PERFORM set_config('app.ci_fail_category_import','yes',true);
 BEGIN PERFORM eogp.commit_reviewed_guest_import(org,event_id,actor,batch,commit_rows,'[]','{}','[]','[]');RAISE EXCEPTION 'final audit fault committed';EXCEPTION WHEN SQLSTATE 'P2599' THEN NULL;END;
 PERFORM set_config('app.ci_fail_category_import','no',true);
 SELECT jsonb_build_array((SELECT count(*) FROM eogp.persons WHERE organization_id=org),(SELECT count(*) FROM eogp.event_participations WHERE organization_id=org),(SELECT count(*) FROM eogp.audit_events WHERE organization_id=org)) INTO after_counts;
 IF before_counts IS DISTINCT FROM after_counts OR NOT EXISTS(SELECT 1 FROM eogp.guest_import_batches WHERE id=batch AND state='ready') THEN RAISE EXCEPTION 'late failure left partial category import';END IF;
 -- An existing participation cannot be recategorized through a profile update.
 SELECT person_id INTO existing_person FROM eogp.event_participations WHERE id=retained_guest;
 SELECT display_name,revision INTO old_display,profile_revision FROM eogp.persons WHERE id=existing_person;
 input_rows:=jsonb_build_array(input_rows->0||jsonb_build_object('lastName','VIP-'||suffix,'categoryCode','FINAL'));
 commit_rows:=jsonb_build_array(commit_rows->0||jsonb_build_object('names',jsonb_build_object('firstName','Synthetic','lastName','VIP-'||suffix,'displayName','Synthetic reviewed update')));
 update_choice:=jsonb_build_array(jsonb_build_object('rowNumber',2,'personId',existing_person,'expectedRevision',profile_revision));
 prepared:=eogp.prepare_category_guest_import_preview(org,event_id,actor,repeat('e',64),input_rows,mapping,NULL,NULL,NULL,NULL,sid);batch:=(prepared->>'batchId')::uuid;
 PERFORM eogp.assert_guest_import_category_session(org,event_id,actor,batch,sid);
 BEGIN PERFORM eogp.commit_reviewed_guest_import(org,event_id,actor,batch,commit_rows,'[]','{}',update_choice,'[]');RAISE EXCEPTION 'existing participation recategorized';EXCEPTION WHEN SQLSTATE 'P2542' THEN NULL;END;
 IF NOT EXISTS(SELECT 1 FROM eogp.persons WHERE id=existing_person AND display_name IS NOT DISTINCT FROM old_display AND revision=profile_revision) THEN RAISE EXCEPTION 'blocked category update changed Registry';END IF;
 input_rows:=jsonb_build_array(input_rows->0||'{"categoryCode":null}');
 prepared:=eogp.prepare_category_guest_import_preview(org,event_id,actor,repeat('f',64),input_rows,mapping,NULL,NULL,NULL,NULL,sid);batch:=(prepared->>'batchId')::uuid;
 PERFORM eogp.assert_guest_import_category_session(org,event_id,actor,batch,sid);
 again:=eogp.commit_reviewed_guest_import(org,event_id,actor,batch,commit_rows,'[]','{}',update_choice,'[]');
 IF again->>'categorizedRows'<>'0' OR NOT EXISTS(SELECT 1 FROM eogp.event_participations WHERE id=retained_guest AND category_id=ordinary) THEN RAISE EXCEPTION 'blank category changed existing participation';END IF;
 category_batch:=batch;
 -- Legacy mapped batches retain their original response and session contract.
 input_rows:=jsonb_build_array(((input_rows->0)-'categoryCode')||jsonb_build_object('lastName','Legacy-'||suffix));
 commit_rows:=jsonb_build_array(commit_rows->0||jsonb_build_object('names',jsonb_build_object('firstName','Synthetic','lastName','Legacy-'||suffix)));
 PERFORM set_config('app.category_import_session_id','',true);
 prepared:=eogp.prepare_mapped_guest_import_preview(org,event_id,actor,repeat('a',64),input_rows,mapping-'categoryCode',NULL,NULL);batch:=(prepared->>'batchId')::uuid;
 preview:=eogp.read_guest_import_preview(org,event_id,actor,batch);
 IF preview ? 'categoryMapping' OR preview->'rows'->0 ? 'category' THEN RAISE EXCEPTION 'legacy preview shape changed';END IF;
 again:=eogp.commit_reviewed_guest_import(org,event_id,actor,batch,commit_rows,'[]','{}','[]','[]');
 IF again ? 'categorizedRows' THEN RAISE EXCEPTION 'legacy receipt shape changed';END IF;
 batch:=category_batch;PERFORM set_config('app.category_import_session_id',sid::text,true);
 UPDATE eogp.user_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=sid;
 BEGIN PERFORM eogp.commit_reviewed_guest_import(org,event_id,actor,batch,commit_rows,'[]','{}','[]','[]');RAISE EXCEPTION 'expired session committed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF has_function_privilege('eventor_runtime','eogp.commit_guest_import_without_categories_v1(uuid,uuid,uuid,uuid,jsonb,jsonb,integer[],jsonb,jsonb)','EXECUTE')
  OR has_function_privilege('eventor_auth','eogp.prepare_category_guest_import_preview(uuid,uuid,uuid,text,jsonb,jsonb,integer,integer,text,integer,uuid)','EXECUTE') THEN RAISE EXCEPTION 'private category authority exposed';END IF;
END;
$test$;
ROLLBACK;
