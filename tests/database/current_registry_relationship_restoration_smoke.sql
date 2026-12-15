\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
CREATE FUNCTION pg_temp.fail_relationship_restoration_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.action='guest.registry.relationship_restoration.applied' AND current_setting('app.ci_fail_relationship_restoration',true)='yes' THEN RAISE EXCEPTION 'synthetic final relationship fault' USING ERRCODE='P2599';END IF;RETURN NEW;END;$$;
CREATE TRIGGER ci_relationship_restoration_audit BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_relationship_restoration_audit();
DO $test$
<<probe>>
DECLARE org uuid:='10000000-0000-0000-0000-00000000000a';actor uuid:=gen_random_uuid();account uuid:=gen_random_uuid();role_id uuid:=gen_random_uuid();sid uuid:=gen_random_uuid();
 source uuid;destination uuid;source2 uuid;destination2 uuid;kept2 uuid;review2 jsonb;merge2 uuid;history jsonb;related uuid[]:='{}';returned uuid;kept uuid;ended uuid;missing uuid;readded uuid;old_ended uuid;unrelated uuid;
 label_return uuid;label_removed uuid;contact uuid:=gen_random_uuid();reference_id uuid:=gen_random_uuid();merge_id uuid;review jsonb;receipt jsonb;again jsonb;journal jsonb;
 initial_timezone text:=current_setting('TimeZone');ended_snapshot jsonb;readded_snapshot jsonb;kept_snapshot jsonb;returned_creation jsonb;revision integer;i integer;permission text;
BEGIN
 IF has_function_privilege('eventor_runtime','eogp.prepare_current_registry_relationship_restoration(uuid,uuid,uuid)','EXECUTE')
  OR has_function_privilege('eventor_runtime','eogp.current_registry_relationship_restoration_state(uuid,eogp.person_merge_records)','EXECUTE')
  OR has_function_privilege('eventor_auth','eogp.preview_current_registry_relationship_restoration(uuid,uuid,uuid,uuid)','EXECUTE')
  OR has_function_privilege('eventor_worker','eogp.restore_current_registry_relationships(uuid,uuid,uuid,uuid,uuid,uuid[],uuid[],boolean,uuid[],boolean,uuid[],boolean,text)','EXECUTE') THEN RAISE EXCEPTION 'restoration helper/application role boundary widened';END IF;
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(account,'ci-relationship-restore-'||account::text||'@example.invalid','Synthetic relationship restorer','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,org,account,'active');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CI-REL-RESTORE-'||left(role_id::text,8),'Synthetic relationship restorer','organization');
 INSERT INTO eogp.role_permissions SELECT org,role_id,c FROM unnest(ARRAY['guest.registry.read','guest.registry.manage','guest.registry.merge','guest.registry.contacts.manage','guest.registry.references.manage','guest.registry.relationships.manage']) c;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,role_id,'organization',actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
 VALUES(sid,account,org,actor,encode(sha256(convert_to(sid::text,'UTF8')),'hex'),repeat('a',64),clock_timestamp()+interval '1 hour');
 source:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"Relationship source"}')->>'personId')::uuid;
 destination:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"Relationship destination"}')->>'personId')::uuid;
 FOR i IN 1..5 LOOP related:=array_append(related,(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create',jsonb_build_object('firstName','Synthetic','lastName','Related '||i))->>'personId')::uuid);END LOOP;
 returned:=(eogp.write_guest_registry_relationship(org,actor,source,NULL,related[1],'assistant','directed')->>'relationshipId')::uuid;
 kept:=(eogp.write_guest_registry_relationship(org,actor,related[2],NULL,source,'delegate','directed')->>'relationshipId')::uuid;
 ended:=(eogp.write_guest_registry_relationship(org,actor,source,NULL,related[3],'colleague','mutual')->>'relationshipId')::uuid;
 missing:=(eogp.write_guest_registry_relationship(org,actor,source,NULL,related[4],'partner','directed')->>'relationshipId')::uuid;
 old_ended:=(eogp.write_guest_registry_relationship(org,actor,source,NULL,related[5],'other','directed')->>'relationshipId')::uuid;
 PERFORM eogp.write_guest_registry_relationship(org,actor,source,old_ended,NULL,NULL,NULL);
 unrelated:=(eogp.write_guest_registry_relationship(org,actor,destination,NULL,related[5],'family','directed')->>'relationshipId')::uuid;
 label_return:=(eogp.write_registry_label(org,actor,NULL,'Returned relationship label '||sid::text)->>'labelId')::uuid;
 label_removed:=(eogp.write_registry_label(org,actor,NULL,'Removed relationship label '||sid::text)->>'labelId')::uuid;
 PERFORM eogp.set_registry_person_labels(org,actor,source,1,ARRAY[label_return,label_removed]);
 INSERT INTO eogp.person_contact_points(id,organization_id,person_id,contact_kind,normalized_value_hash,encrypted_value,contact_consent)
 VALUES(contact,org,source,'email',repeat('e',64),convert_to('ECP1'||repeat('synthetic relationship contact ',3),'UTF8'),'permitted');
 INSERT INTO eogp.person_identifiers(id,organization_id,person_id,identifier_kind,identifier_hash,encrypted_value)
 VALUES(reference_id,org,source,'external-ref-v1:RELATIONSHIP',repeat('f',64),convert_to('ECP1'||repeat('synthetic relationship reference ',3),'UTF8'));
 SELECT to_jsonb(r)-'from_person_id'-'to_person_id' INTO returned_creation FROM eogp.person_relationships r WHERE id=returned;
 review:=eogp.preview_guest_registry_merge(org,actor,source,destination);
 receipt:=eogp.commit_guest_registry_merge(org,actor,source,destination,2,1,'duplicate_profile',(review->>'reviewId')::uuid,'move_to_destination','move_to_destination','move_to_destination','move_to_destination');
 merge_id:=(receipt->>'mergeId')::uuid;
 SELECT jsonb_agg(to_jsonb(t) ORDER BY relationship_id) INTO journal FROM eogp.person_merge_relationship_transfers t WHERE organization_id=org AND t.merge_id=probe.merge_id;
 PERFORM eogp.write_guest_registry_relationship(org,actor,destination,ended,NULL,NULL,NULL);
 DELETE FROM eogp.person_relationships WHERE organization_id=org AND id=missing;
 readded:=(eogp.write_guest_registry_relationship(org,actor,destination,NULL,related[3],'colleague','mutual')->>'relationshipId')::uuid;
 SELECT to_jsonb(r) INTO ended_snapshot FROM eogp.person_relationships r WHERE id=ended;
 SELECT to_jsonb(r) INTO readded_snapshot FROM eogp.person_relationships r WHERE id=readded;
 SELECT to_jsonb(r) INTO kept_snapshot FROM eogp.person_relationships r WHERE id=kept;
 SELECT p.revision INTO revision FROM eogp.persons p WHERE id=destination;
 PERFORM eogp.set_registry_person_labels(org,actor,destination,revision,ARRAY[label_return]);
 BEGIN PERFORM eogp.restore_guest_registry_merge(org,actor,merge_id);RAISE EXCEPTION 'strict restore accepted ended/missing relationships';EXCEPTION WHEN SQLSTATE 'P1921' THEN NULL;END;
 BEGIN PERFORM eogp.preview_current_registry_label_restoration(org,actor,merge_id,sid);RAISE EXCEPTION 'label-only path accepted changed relationships';EXCEPTION WHEN SQLSTATE 'P1921' THEN NULL;END;
 BEGIN
  UPDATE eogp.person_relationships SET relationship_kind='other' WHERE organization_id=org AND id=returned;
  PERFORM eogp.preview_current_registry_relationship_restoration(org,actor,merge_id,sid);
  RAISE EXCEPTION 'unsupported active edit accepted';
 EXCEPTION WHEN SQLSTATE 'P1921' THEN NULL;END;
 FOREACH permission IN ARRAY ARRAY['guest.registry.contacts.manage','guest.registry.references.manage','guest.registry.relationships.manage'] LOOP
  DELETE FROM eogp.role_permissions rp WHERE rp.organization_id=org AND rp.role_id=probe.role_id AND rp.permission_code=permission;
  BEGIN PERFORM eogp.preview_current_registry_relationship_restoration(org,actor,merge_id,sid);RAISE EXCEPTION 'missing field authority accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  INSERT INTO eogp.role_permissions VALUES(org,role_id,permission);
 END LOOP;
 review:=eogp.preview_current_registry_relationship_restoration(org,actor,merge_id,sid);
 IF review->>'currentRelationshipReview'<>'true' OR (review->>'endedRelationshipCount')::integer<>1 OR (review->>'missingRelationshipCount')::integer<>1
  OR jsonb_array_length(review->'currentRelationships')<>4 OR EXISTS(SELECT 1 FROM jsonb_array_elements(review->'currentRelationships') item WHERE (item->>'relationshipId')::uuid=readded) THEN RAISE EXCEPTION 'incorrect current relationship review';END IF;
 BEGIN PERFORM eogp.restore_current_registry_relationships(org,actor,merge_id,sid,(review->>'reviewId')::uuid,ARRAY[contact],ARRAY[reference_id],false,ARRAY[label_return],true,ARRAY[ended],true,'synthetic-current-relationships');RAISE EXCEPTION 'ended relationship reopened';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM eogp.restore_current_registry_relationships(org,actor,merge_id,sid,(review->>'reviewId')::uuid,ARRAY[contact],ARRAY[reference_id],false,ARRAY[label_return],true,ARRAY[returned],false,'synthetic-current-relationships');RAISE EXCEPTION 'missing preservation acknowledgement accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM eogp.restore_current_registry_relationships(org,actor,merge_id,sid,(review->>'reviewId')::uuid,ARRAY[contact],ARRAY[reference_id],false,ARRAY[label_return],true,ARRAY[returned,returned],true,'synthetic-duplicate-relationships');RAISE EXCEPTION 'duplicate relationship choices accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM eogp.restore_current_registry_relationships(org,actor,merge_id,sid,(review->>'reviewId')::uuid,ARRAY[contact],ARRAY[reference_id],false,ARRAY[label_return],true,ARRAY[unrelated],true,'synthetic-unrelated-relationships');RAISE EXCEPTION 'unrelated relationship selected';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 PERFORM set_config('TimeZone','Pacific/Auckland',true);
 PERFORM set_config('app.ci_fail_relationship_restoration','yes',true);
 BEGIN PERFORM eogp.restore_current_registry_relationships(org,actor,merge_id,sid,(review->>'reviewId')::uuid,ARRAY[contact],ARRAY[reference_id],false,ARRAY[label_return],true,ARRAY[returned],true,'synthetic-current-relationships');RAISE EXCEPTION 'final fault ignored';EXCEPTION WHEN SQLSTATE 'P2599' THEN NULL;END;
 IF NOT EXISTS(SELECT 1 FROM eogp.persons WHERE id=source AND status='merged') OR EXISTS(SELECT 1 FROM eogp.person_merge_restoration_records WHERE organization_id=org AND person_merge_restoration_records.merge_id=probe.merge_id) THEN RAISE EXCEPTION 'partial correction escaped rollback';END IF;
 PERFORM set_config('app.ci_fail_relationship_restoration','no',true);
 receipt:=eogp.restore_current_registry_relationships(org,actor,merge_id,sid,(review->>'reviewId')::uuid,ARRAY[contact],ARRAY[reference_id],false,ARRAY[label_return],true,ARRAY[returned],true,'synthetic-current-relationships');
 PERFORM set_config('TimeZone',initial_timezone,true);
 IF NOT EXISTS(SELECT 1 FROM eogp.person_relationships WHERE id=returned AND from_person_id=source AND to_person_id=related[1])
  OR (SELECT to_jsonb(r)-'from_person_id'-'to_person_id' FROM eogp.person_relationships r WHERE id=returned) IS DISTINCT FROM returned_creation
  OR (SELECT to_jsonb(r) FROM eogp.person_relationships r WHERE id=ended) IS DISTINCT FROM ended_snapshot
  OR (SELECT to_jsonb(r) FROM eogp.person_relationships r WHERE id=readded) IS DISTINCT FROM readded_snapshot
  OR (SELECT to_jsonb(r) FROM eogp.person_relationships r WHERE id=kept) IS DISTINCT FROM kept_snapshot
  OR EXISTS(SELECT 1 FROM eogp.person_relationships WHERE id=missing) THEN RAISE EXCEPTION 'relationship identity/ownership/attribution violated';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.person_relationships WHERE id=old_ended AND from_person_id=source AND ended_at IS NOT NULL)
  OR NOT EXISTS(SELECT 1 FROM eogp.person_relationships WHERE id=unrelated AND from_person_id=destination) THEN RAISE EXCEPTION 'unrelated historical relationships changed';END IF;
 IF (SELECT jsonb_agg(to_jsonb(t) ORDER BY relationship_id) FROM eogp.person_merge_relationship_transfers t WHERE organization_id=org AND t.merge_id=probe.merge_id) IS DISTINCT FROM journal THEN RAISE EXCEPTION 'original transfer journal changed';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.person_contact_points WHERE id=contact AND person_id=source) OR NOT EXISTS(SELECT 1 FROM eogp.person_identifiers WHERE id=reference_id AND person_id=source)
  OR NOT EXISTS(SELECT 1 FROM eogp.registry_person_label_assignments WHERE organization_id=org AND person_id=source AND label_id=label_return)
  OR EXISTS(SELECT 1 FROM eogp.registry_person_label_assignments WHERE organization_id=org AND label_id=label_removed) THEN RAISE EXCEPTION 'combined current records were not restored';END IF;
 PERFORM eogp.write_guest_registry_relationship(org,actor,source,returned,NULL,NULL,NULL);
 again:=eogp.restore_current_registry_relationships(org,actor,merge_id,sid,(review->>'reviewId')::uuid,ARRAY[contact],ARRAY[reference_id],false,ARRAY[label_return],true,ARRAY[returned],true,'synthetic-current-relationships');
 IF again IS DISTINCT FROM receipt OR NOT EXISTS(SELECT 1 FROM eogp.person_relationships WHERE id=returned AND ended_at IS NOT NULL) THEN RAISE EXCEPTION 'retained retry reapplied a later relationship edit';END IF;
 BEGIN PERFORM eogp.restore_current_registry_relationships(org,actor,merge_id,sid,(review->>'reviewId')::uuid,ARRAY[contact],ARRAY[reference_id],false,ARRAY[label_return],true,'{}',true,'synthetic-current-relationships');RAISE EXCEPTION 'changed recovery choices accepted';EXCEPTION WHEN SQLSTATE 'P2572' THEN NULL;END;
 history:=eogp.list_current_registry_relationship_merge_history(org,actor,0);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(history->'merges') item WHERE (item->>'mergeId')::uuid=merge_id AND item->'relationshipRestoration'=receipt->'relationshipRestoration') THEN RAISE EXCEPTION 'relationship restoration history missing';END IF;
 DELETE FROM eogp.role_permissions rp WHERE rp.organization_id=org AND rp.role_id=probe.role_id AND rp.permission_code='guest.registry.relationships.manage';
 history:=eogp.list_current_registry_relationship_merge_history(org,actor,0);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(history->'merges') item WHERE item ? 'relationshipRestoration') THEN RAISE EXCEPTION 'field denial exposed relationship correction evidence';END IF;
 INSERT INTO eogp.role_permissions VALUES(org,role_id,'guest.registry.relationships.manage');
 source2:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"No labels source"}')->>'personId')::uuid;
 destination2:=(eogp.write_guest_registry_person(org,actor,NULL,NULL,'create','{"firstName":"Synthetic","lastName":"No labels destination"}')->>'personId')::uuid;
 kept2:=(eogp.write_guest_registry_relationship(org,actor,source2,NULL,related[1],'other','directed')->>'relationshipId')::uuid;
 review2:=eogp.preview_guest_registry_merge(org,actor,source2,destination2);
 merge2:=(eogp.commit_guest_registry_merge(org,actor,source2,destination2,1,1,'duplicate_profile',(review2->>'reviewId')::uuid,'move_to_destination','move_to_destination','move_to_destination','move_to_destination')->>'mergeId')::uuid;
 review2:=eogp.preview_current_registry_relationship_restoration(org,actor,merge2,sid);
 IF jsonb_array_length(review2->'labels')<>0 OR (review2->>'missingLabelCount')::integer<>0 THEN RAISE EXCEPTION 'zero label transfer unsupported';END IF;
 PERFORM eogp.restore_current_registry_relationships(org,actor,merge2,sid,(review2->>'reviewId')::uuid,'{}','{}',false,'{}',false,'{}',false,'synthetic-no-label-keep');
 IF NOT EXISTS(SELECT 1 FROM eogp.persons WHERE id=source2 AND status='active') OR NOT EXISTS(SELECT 1 FROM eogp.person_relationships WHERE id=kept2 AND from_person_id=destination2) THEN RAISE EXCEPTION 'explicit keep without labels failed';END IF;
 UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE id=sid;
 BEGIN PERFORM eogp.restore_current_registry_relationships(org,actor,merge_id,sid,(review->>'reviewId')::uuid,ARRAY[contact],ARRAY[reference_id],false,ARRAY[label_return],true,ARRAY[returned],true,'synthetic-current-relationships');RAISE EXCEPTION 'revoked session recovered private receipt';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
