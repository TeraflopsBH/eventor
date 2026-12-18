\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
<<probe>>
DECLARE
 org uuid:=gen_random_uuid();actor uuid:=gen_random_uuid();account uuid:=gen_random_uuid();sid uuid:=gen_random_uuid();role_id uuid:=gen_random_uuid();event_id uuid:=gen_random_uuid();
 extra_event uuid:=gen_random_uuid();extra_guest uuid:=gen_random_uuid();mixed_review jsonb;mixed_result jsonb;
 alias_id uuid;alias_review jsonb;alias_result jsonb;main_review jsonb;main_result jsonb;
 source_id uuid;destination_id uuid;review jsonb;result jsonb;replayed jsonb;merge_id uuid;
 reader uuid:=gen_random_uuid();reader_user uuid:=gen_random_uuid();person uuid;guest uuid;guests uuid[]:='{}';field_id uuid;extra uuid;selected jsonb;kind text;
 cipher bytea:=convert_to('ECP1'||repeat('synthetic-protected-field-',3),'UTF8');before jsonb;after jsonb;audits bigint;n integer;
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.organizations(id,slug,name) VALUES(org,'ci-bulk-fields-'||org,'Synthetic bulk field tenant');
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(account,'ci-bulk-fields-'||account||'@example.invalid','Synthetic bulk writer','active'),(reader_user,'ci-bulk-reader-'||reader_user||'@example.invalid','Synthetic bulk reader','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,org,account,'active'),(reader,org,reader_user,'active');
 INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES(event_id,org,'CI-FIELDS','Synthetic bulk event',actor);
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CI-FIELD','Synthetic closed-history reviewer','organization');
 INSERT INTO eogp.role_permissions SELECT org,role_id,c FROM unnest(ARRAY['guest.manage','guest.read','guest.registry.read','guest.registry.manage','guest.registry.merge']) c;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES(org,actor,role_id,'organization',NULL,actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 VALUES(sid,account,org,actor,encode(sha256(convert_to(sid::text,'UTF8')),'hex'),encode(sha256(convert_to(account::text,'UTF8')),'hex'),clock_timestamp()+interval '1 hour');
 FOR n IN 1..3 LOOP
  person:=gen_random_uuid();guest:=gen_random_uuid();guests:=array_append(guests,guest);
  INSERT INTO eogp.persons(id,organization_id,first_name,last_name,display_name,created_by_membership_id) VALUES(person,org,'Synthetic','Bulk '||n,'Synthetic bulk '||n,actor);
  INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,added_by_membership_id) VALUES(guest,org,event_id,person,actor);
 END LOOP;

 SELECT person_id INTO source_id FROM eogp.event_participations WHERE id=guests[1];
 SELECT person_id INTO destination_id FROM eogp.event_participations WHERE id=guests[2];
 UPDATE eogp.events SET status='completed' WHERE id=event_id;
 SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO before FROM eogp.event_participations p WHERE p.organization_id=org;
 review:=eogp.preview_ongoing_registry_merge(org,actor,sid,source_id,destination_id);
 IF review->>'blocker'<>'event_history_overlap' THEN RAISE EXCEPTION 'old ongoing mode permitted overlap';END IF;
 review:=eogp.preview_closed_overlap_registry_merge(org,actor,sid,source_id,destination_id);
 IF review->>'blocker' IS NOT NULL OR (review->>'closedOverlapEventCount')::integer<>1 THEN RAISE EXCEPTION 'closed overlap preview failed: %',review;END IF;
 result:=eogp.commit_closed_overlap_registry_merge(org,actor,sid,source_id,destination_id,1,1,'duplicate_profile',(review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_both_closed_event_records',NULL);
 merge_id:=(result->>'mergeId')::uuid;
 IF (SELECT status FROM eogp.persons WHERE id=source_id)<>'merged' OR result->>'closedOverlapRecordsPreserved'<>'true' THEN RAISE EXCEPTION 'closed overlap merge missing';END IF;
 SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO after FROM eogp.event_participations p WHERE p.organization_id=org;
 IF before IS DISTINCT FROM after THEN RAISE EXCEPTION 'merge rewrote historical participation';END IF;
 PERFORM eogp.assert_closed_overlap_restore_authority(org,actor,sid,merge_id);
 PERFORM eogp.restore_guest_registry_merge(org,actor,merge_id);
 replayed:=eogp.recover_closed_overlap_registry_merge(org,actor,sid,source_id,destination_id,1,1,'duplicate_profile',(review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_both_closed_event_records',NULL);
 IF result IS DISTINCT FROM replayed OR(SELECT status FROM eogp.persons WHERE id=source_id)<>'active' THEN RAISE EXCEPTION 'receipt recovery reapplied a restored merge';END IF;
 SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO after FROM eogp.event_participations p WHERE p.organization_id=org;
 IF before IS DISTINCT FROM after THEN RAISE EXCEPTION 'restoration rewrote historical participation';END IF;

 -- Closed overlaps can coexist with separately managed non-overlapping ongoing
 -- references; their acknowledgement and later facts remain independent.
 INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES(extra_event,org,'CI-MIXED','Synthetic non-overlapping ongoing event',actor);
 INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,added_by_membership_id) VALUES(extra_guest,org,extra_event,source_id,actor);
 BEGIN
  DELETE FROM eogp.role_permissions rp WHERE rp.organization_id=org AND rp.role_id=probe.role_id AND rp.permission_code='guest.manage';
  PERFORM eogp.preview_closed_overlap_registry_merge(org,actor,sid,source_id,destination_id);
  RAISE EXCEPTION 'closed preservation bypassed independent ongoing management';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 mixed_review:=eogp.preview_closed_overlap_registry_merge(org,actor,sid,source_id,destination_id);
 IF mixed_review->>'blocker' IS NOT NULL OR(mixed_review->>'ongoingEventCount')::integer<>1 THEN RAISE EXCEPTION 'mixed reference review failed: %',mixed_review;END IF;
 BEGIN
  PERFORM eogp.commit_closed_overlap_registry_merge(org,actor,sid,source_id,destination_id,(mixed_review->'source'->>'revision')::integer,(mixed_review->'destination'->>'revision')::integer,'duplicate_profile',(mixed_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_both_closed_event_records',NULL);
  RAISE EXCEPTION 'mixed ongoing references needed no separate acknowledgement';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 mixed_result:=eogp.commit_closed_overlap_registry_merge(org,actor,sid,source_id,destination_id,(mixed_review->'source'->>'revision')::integer,(mixed_review->'destination'->>'revision')::integer,'duplicate_profile',(mixed_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_both_closed_event_records','preserve_ongoing_event_records');

 BEGIN
  UPDATE eogp.persons SET status='archived' WHERE id=destination_id;
  PERFORM eogp.set_event_guest_bulk_status(org,extra_event,actor,'waitlisted',jsonb_build_array(jsonb_build_object('participationId',extra_guest,'expectedRevision',1)));
  RAISE EXCEPTION 'archived current root allowed an eligible ongoing status';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 BEGIN
  INSERT INTO eogp.event_participations(organization_id,event_id,person_id,added_by_membership_id) VALUES(org,extra_event,destination_id,actor);
  PERFORM eogp.set_event_guest_bulk_status(org,extra_event,actor,'waitlisted',jsonb_build_array(jsonb_build_object('participationId',extra_guest,'expectedRevision',1)));
  RAISE EXCEPTION 'ambiguous current identity allowed an ongoing status';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 PERFORM eogp.set_event_guest_bulk_status(org,extra_event,actor,'waitlisted',jsonb_build_array(jsonb_build_object('participationId',extra_guest,'expectedRevision',1)));
 SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO before FROM eogp.event_participations p WHERE p.organization_id=org;
 PERFORM eogp.restore_guest_registry_merge(org,actor,(mixed_result->>'mergeId')::uuid);
 SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO after FROM eogp.event_participations p WHERE p.organization_id=org;
 IF before IS DISTINCT FROM after OR(SELECT status FROM eogp.event_participations WHERE id=extra_guest)<>'waitlisted' THEN RAISE EXCEPTION 'restoration rewound a later ongoing guest operation';END IF;

 SELECT person_id INTO alias_id FROM eogp.event_participations WHERE id=guests[3];
 alias_review:=eogp.preview_closed_overlap_registry_merge(org,actor,sid,alias_id,destination_id);
 alias_result:=eogp.commit_closed_overlap_registry_merge(org,actor,sid,alias_id,destination_id,(alias_review->'source'->>'revision')::integer,(alias_review->'destination'->>'revision')::integer,'duplicate_profile',(alias_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_both_closed_event_records',NULL);
 main_review:=eogp.preview_closed_overlap_registry_merge(org,actor,sid,source_id,destination_id);
 IF main_review->>'blocker' IS NOT NULL OR jsonb_array_length(main_review->'closedOverlapEvents'->0->'destinationParticipations')<>2 THEN RAISE EXCEPTION 'destination alias overlap was not reviewed: %',main_review;END IF;
 SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO before FROM eogp.event_participations p WHERE p.organization_id=org;
 main_result:=eogp.commit_closed_overlap_registry_merge(org,actor,sid,source_id,destination_id,(main_review->'source'->>'revision')::integer,(main_review->'destination'->>'revision')::integer,'duplicate_profile',(main_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_both_closed_event_records','preserve_ongoing_event_records');
 PERFORM eogp.restore_guest_registry_merge(org,actor,(main_result->>'mergeId')::uuid);
 SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO after FROM eogp.event_participations p WHERE p.organization_id=org;
 IF before IS DISTINCT FROM after OR(SELECT status FROM eogp.persons WHERE id=alias_id)<>'merged' THEN RAISE EXCEPTION 'destination alias history changed';END IF;
 main_review:=eogp.preview_closed_overlap_registry_merge(org,actor,sid,destination_id,source_id);
 IF main_review->>'blocker'<>'source_has_linked_records' THEN RAISE EXCEPTION 'incoming merge chain guard bypassed';END IF;
 PERFORM eogp.restore_guest_registry_merge(org,actor,(alias_result->>'mergeId')::uuid);
 BEGIN
  UPDATE eogp.user_sessions SET expires_at=clock_timestamp() WHERE id=sid;
  PERFORM eogp.assert_closed_overlap_restore_authority(org,actor,sid,merge_id);
  RAISE EXCEPTION 'expired session allowed new-mode restore/recovery';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 UPDATE eogp.events SET status='active' WHERE id=event_id;
 review:=eogp.preview_closed_overlap_registry_merge(org,actor,sid,source_id,destination_id);
 IF review->>'blocker'<>'event_history_overlap' OR jsonb_array_length(review->'closedOverlapEvents')<>0 THEN RAISE EXCEPTION 'ongoing overlap permitted';END IF;
 IF has_function_privilege('eventor_runtime','eogp.reviewed_registry_merge_apply(uuid,uuid,uuid,uuid,integer,integer,text,uuid,text,text,text,text,boolean)','EXECUTE') THEN RAISE EXCEPTION 'private preservation mode exposed';END IF;
END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
\echo 'PASS initial closed-overlap merge/preserved participation/restore/exact retained recovery/expired authority/ongoing refusal and private-core grants'
