\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
CREATE FUNCTION pg_temp.fail_label_restoration_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.action='guest.registry.label_restoration.applied' AND current_setting('app.ci_fail_label_restoration',true)='yes' THEN RAISE EXCEPTION 'synthetic final restoration fault' USING ERRCODE='P2599';END IF;RETURN NEW;END;$$;
CREATE TRIGGER ci_fail_label_restoration BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_label_restoration_audit();
DO $test$
DECLARE org uuid:='10000000-0000-0000-0000-00000000000a';actor uuid:=gen_random_uuid();account uuid:=gen_random_uuid();v_role uuid:=gen_random_uuid();sid uuid:=gen_random_uuid();
 source uuid;destination uuid;returned uuid;kept uuid;removed uuid;other uuid;review jsonb;receipt jsonb;again jsonb;v_merge uuid;revision integer;assigned_at timestamptz;journal jsonb;v_contact uuid:=gen_random_uuid();v_reference uuid:=gen_random_uuid();third_person uuid;relationship uuid;relationship_state text;permission text;
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(account,'label-restore-'||account::text||'@example.invalid','Synthetic restoration operator','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,org,account,'active');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(v_role,org,'CI-RESTORE-'||left(v_role::text,8),'Synthetic restoration role','organization');
 INSERT INTO eogp.role_permissions SELECT org,v_role,c FROM unnest(ARRAY['guest.registry.read','guest.registry.manage','guest.registry.merge','guest.registry.contacts.manage','guest.registry.references.manage','guest.registry.relationships.manage']) c;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,v_role,'organization',actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at,created_at)
 VALUES(sid,account,org,actor,repeat('8',64),repeat('9',64),clock_timestamp()+interval '1 hour',clock_timestamp()-interval '1 minute');
 source:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"Label correction source"}')->>'personId')::uuid;
 destination:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"Label correction destination"}')->>'personId')::uuid;
 returned:=(eogp.write_registry_label(org,actor,NULL,'Synthetic returned '||sid::text)->>'labelId')::uuid;
 kept:=(eogp.write_registry_label(org,actor,NULL,'Synthetic kept '||sid::text)->>'labelId')::uuid;
 removed:=(eogp.write_registry_label(org,actor,NULL,'Synthetic removed '||sid::text)->>'labelId')::uuid;
 other:=(eogp.write_registry_label(org,actor,NULL,'Synthetic unrelated '||sid::text)->>'labelId')::uuid;
 PERFORM eogp.set_registry_person_labels(org,actor,source,1,ARRAY[returned,kept,removed]);
 PERFORM eogp.set_registry_person_labels(org,actor,destination,1,ARRAY[other]);
 INSERT INTO eogp.person_contact_points(id,organization_id,person_id,contact_kind,normalized_value_hash,encrypted_value,contact_consent)
 VALUES(v_contact,org,source,'email',repeat('e',64),convert_to('ECP1'||repeat('synthetic-current-label-',4),'UTF8'),'permitted');
 INSERT INTO eogp.person_identifiers(id,organization_id,person_id,identifier_kind,identifier_hash,encrypted_value)
 VALUES(v_reference,org,source,'external-ref-v1:CURRENT-LABEL',repeat('e',64),convert_to('ECP1'||repeat('synthetic-current-label-',4),'UTF8'));
 third_person:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"Related current-label profile"}')->>'personId')::uuid;
 relationship:=(eogp.write_guest_registry_relationship(org,actor,source,NULL,third_person,'assistant','directed')->>'relationshipId')::uuid;
 SELECT eogp.registry_relationship_state_hash_v1(r) INTO relationship_state FROM eogp.person_relationships r WHERE r.organization_id=org AND r.id=relationship;
 review:=eogp.preview_guest_registry_merge(org,actor,source,destination);
 receipt:=eogp.commit_guest_registry_merge(org,actor,source,destination,2,2,'duplicate_profile',(review->>'reviewId')::uuid,'move_to_destination','move_to_destination','move_to_destination','move_to_destination');
 v_merge:=(receipt->>'mergeId')::uuid;
 SELECT jsonb_agg(to_jsonb(t) ORDER BY label_id) INTO journal FROM eogp.person_merge_label_transfers t WHERE organization_id=org AND merge_id=v_merge;
 SELECT p.revision INTO revision FROM eogp.persons p WHERE organization_id=org AND id=destination;
 PERFORM eogp.set_registry_person_labels(org,actor,destination,revision,ARRAY[kept,other]);
 SELECT p.revision INTO revision FROM eogp.persons p WHERE organization_id=org AND id=destination;
 PERFORM eogp.set_registry_person_labels(org,actor,destination,revision,ARRAY[returned,kept,other]);
 SELECT a.added_at INTO assigned_at FROM eogp.registry_person_label_assignments a WHERE organization_id=org AND person_id=destination AND label_id=returned;
 PERFORM eogp.write_registry_label(org,actor,returned,NULL);
 BEGIN PERFORM eogp.restore_guest_registry_merge(org,actor,v_merge);RAISE EXCEPTION 'strict restore accepted changed labels';EXCEPTION WHEN SQLSTATE 'P1911' THEN NULL;END;
 PERFORM eogp.write_guest_registry_contact(org,actor,destination,v_contact,(SELECT c.revision FROM eogp.person_contact_points c WHERE c.organization_id=org AND c.id=v_contact),NULL,NULL,NULL,'withdrawn',false);
 FOREACH permission IN ARRAY ARRAY['guest.registry.contacts.manage','guest.registry.references.manage','guest.registry.relationships.manage'] LOOP
  DELETE FROM eogp.role_permissions WHERE organization_id=org AND role_id=v_role AND permission_code=permission;
  BEGIN PERFORM eogp.preview_current_registry_label_restoration(org,actor,v_merge,sid);RAISE EXCEPTION 'missing independent field authority accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  INSERT INTO eogp.role_permissions VALUES(org,v_role,permission);
 END LOOP;
 BEGIN
  PERFORM eogp.write_guest_registry_relationship(org,actor,destination,relationship,NULL,NULL,NULL);
  BEGIN PERFORM eogp.preview_current_registry_label_restoration(org,actor,v_merge,sid);RAISE EXCEPTION 'ended relationship reopened';EXCEPTION WHEN SQLSTATE 'P1921' THEN NULL;END;
  RAISE EXCEPTION 'roll back synthetic relationship edit' USING ERRCODE='P2598';
 EXCEPTION WHEN SQLSTATE 'P2598' THEN NULL;END;
 review:=eogp.preview_current_registry_label_restoration(org,actor,v_merge,sid);
 IF review->>'currentLabelReview'<>'true' OR (review->>'missingLabelCount')::integer<>1 OR jsonb_array_length(review->'labels')<>3 THEN RAISE EXCEPTION 'current label review missing';END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(review->'labels') x WHERE (x->>'labelId')::uuid=returned AND (x->>'changed')::boolean AND (x->>'retired')::boolean) THEN RAISE EXCEPTION 'readded retired assignment not marked changed';END IF;
 BEGIN PERFORM eogp.restore_current_registry_labels(org,actor,v_merge,sid,(review->>'reviewId')::uuid,ARRAY[v_contact],ARRAY[v_reference],false,ARRAY[removed],true,'synthetic-label-restore');RAISE EXCEPTION 'missing label recreated';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM eogp.restore_current_registry_labels(org,actor,v_merge,sid,(review->>'reviewId')::uuid,ARRAY[v_contact],ARRAY[v_reference],false,ARRAY[returned],false,'synthetic-label-restore');RAISE EXCEPTION 'missing acknowledgement accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 -- Definition edits invalidate the review even without a profile revision change.
 PERFORM eogp.write_registry_label(org,actor,kept,NULL);
 BEGIN PERFORM eogp.restore_current_registry_labels(org,actor,v_merge,sid,(review->>'reviewId')::uuid,ARRAY[v_contact],ARRAY[v_reference],false,ARRAY[returned],true,'synthetic-label-restore');RAISE EXCEPTION 'stale definition accepted';EXCEPTION WHEN SQLSTATE 'P2551' THEN NULL;END;
 review:=eogp.preview_current_registry_label_restoration(org,actor,v_merge,sid);
 PERFORM set_config('TimeZone','Pacific/Auckland',true);
 PERFORM set_config('app.ci_fail_label_restoration','yes',true);
 BEGIN PERFORM eogp.restore_current_registry_labels(org,actor,v_merge,sid,(review->>'reviewId')::uuid,ARRAY[v_contact],ARRAY[v_reference],false,ARRAY[returned],true,'synthetic-label-restore');RAISE EXCEPTION 'final fault ignored';EXCEPTION WHEN SQLSTATE 'P2599' THEN NULL;END;
 IF NOT EXISTS(SELECT 1 FROM eogp.persons WHERE organization_id=org AND id=source AND status='merged') OR EXISTS(SELECT 1 FROM eogp.person_merge_restoration_records WHERE organization_id=org AND merge_id=v_merge) THEN RAISE EXCEPTION 'partial restoration escaped';END IF;
 PERFORM set_config('app.ci_fail_label_restoration','no',true);
 receipt:=eogp.restore_current_registry_labels(org,actor,v_merge,sid,(review->>'reviewId')::uuid,ARRAY[v_contact],ARRAY[v_reference],false,ARRAY[returned],true,'synthetic-label-restore');
 IF NOT EXISTS(SELECT 1 FROM eogp.registry_person_label_assignments WHERE organization_id=org AND person_id=source AND label_id=returned AND added_at=assigned_at AND added_by_membership_id=actor)
 OR EXISTS(SELECT 1 FROM eogp.registry_person_label_assignments WHERE organization_id=org AND label_id=removed)
 OR (SELECT count(*) FROM eogp.registry_person_label_assignments WHERE organization_id=org AND person_id=destination AND label_id IN(kept,other))<>2 THEN RAISE EXCEPTION 'current classification ownership or attribution lost';END IF;
 IF (SELECT eogp.registry_relationship_state_hash_v1(r) FROM eogp.person_relationships r WHERE r.organization_id=org AND r.id=relationship) IS DISTINCT FROM relationship_state THEN RAISE EXCEPTION 'unchanged relationship attribution lost';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.person_contact_points WHERE organization_id=org AND id=v_contact AND person_id=source AND contact_consent='withdrawn') OR NOT EXISTS(SELECT 1 FROM eogp.person_identifiers WHERE organization_id=org AND id=v_reference AND person_id=source) THEN RAISE EXCEPTION 'current contact/reference facts not returned';END IF;
 IF (SELECT jsonb_agg(to_jsonb(t) ORDER BY label_id) FROM eogp.person_merge_label_transfers t WHERE organization_id=org AND merge_id=v_merge) IS DISTINCT FROM journal THEN RAISE EXCEPTION 'transfer journal changed';END IF;
 SELECT p.revision INTO revision FROM eogp.persons p WHERE organization_id=org AND id=source;
 PERFORM eogp.set_registry_person_labels(org,actor,source,revision,'{}');
 again:=eogp.restore_current_registry_labels(org,actor,v_merge,sid,(review->>'reviewId')::uuid,ARRAY[v_contact],ARRAY[v_reference],false,ARRAY[returned],true,'synthetic-label-restore');
 IF again IS DISTINCT FROM receipt THEN RAISE EXCEPTION 'retained receipt changed';END IF;
 IF EXISTS(SELECT 1 FROM eogp.registry_person_label_assignments WHERE organization_id=org AND person_id=source) THEN RAISE EXCEPTION 'retained retry recreated later removed labels';END IF;
 BEGIN PERFORM eogp.restore_current_registry_labels(org,actor,v_merge,sid,(review->>'reviewId')::uuid,ARRAY[v_contact],ARRAY[v_reference],false,'{}',true,'synthetic-label-restore');RAISE EXCEPTION 'changed receipt choices accepted';EXCEPTION WHEN SQLSTATE 'P2552' THEN NULL;END;
 UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE id=sid;
 BEGIN PERFORM eogp.restore_current_registry_labels(org,actor,v_merge,sid,(review->>'reviewId')::uuid,ARRAY[v_contact],ARRAY[v_reference],false,ARRAY[returned],true,'synthetic-label-restore');RAISE EXCEPTION 'revoked receipt access accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF has_function_privilege('eventor_runtime','eogp.current_registry_label_restoration_state(uuid,eogp.person_merge_records)','EXECUTE') OR has_function_privilege('eventor_auth','eogp.restore_current_registry_labels(uuid,uuid,uuid,uuid,uuid,uuid[],uuid[],boolean,uuid[],boolean,text)','EXECUTE') THEN RAISE EXCEPTION 'private ACL expanded';END IF;
END;
$test$;
ROLLBACK;
