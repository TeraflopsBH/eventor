\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
<<operational_test>>
DECLARE
 org uuid;account uuid;actor uuid;sid uuid;role_id uuid;event_id uuid;source_id uuid;destination_id uuid;
 source_guest uuid;destination_guest uuid;winner uuid;loser uuid;review jsonb;result jsonb;choices jsonb;
 before_rows jsonb;after_rows jsonb;merge_id uuid;iteration integer;status_result jsonb;history jsonb;alias_merge_id uuid;original_destination uuid;alias_review jsonb;alias_receipt jsonb;limit_source uuid;limit_destination uuid;limit_event uuid;limit_index integer;
BEGIN
 FOR iteration IN 1..2 LOOP
  org:=gen_random_uuid();account:=gen_random_uuid();actor:=gen_random_uuid();sid:=gen_random_uuid();role_id:=gen_random_uuid();event_id:=gen_random_uuid();
  source_id:=gen_random_uuid();destination_id:=gen_random_uuid();source_guest:=gen_random_uuid();destination_guest:=gen_random_uuid();
  PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
  INSERT INTO eogp.organizations(id,slug,name) VALUES(org,'ci-operational-overlap-'||org,'Synthetic operational overlap tenant');
  INSERT INTO eogp.users(id,email,display_name,status) VALUES(account,'ci-operational-overlap-'||account||'@example.invalid','Synthetic overlap reviewer','active');
  INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,org,account,'active');
  INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CI-OVERLAP','Synthetic overlap reviewer','organization');
  INSERT INTO eogp.role_permissions SELECT org,role_id,code FROM unnest(ARRAY['guest.manage','guest.read','guest.registry.read','guest.registry.manage','guest.registry.merge']) code;
  INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,role_id,'organization',actor);
  INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
   VALUES(sid,account,org,actor,encode(sha256(convert_to(sid::text,'UTF8')),'hex'),encode(sha256(convert_to(account::text,'UTF8')),'hex'),clock_timestamp()+interval '1 hour');
  INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES(event_id,org,'CI-OVERLAP','Synthetic ongoing duplicate event',actor);
  INSERT INTO eogp.persons(id,organization_id,first_name,last_name,created_by_membership_id)
   VALUES(source_id,org,'Synthetic','Original source',actor),(destination_id,org,'Synthetic','Original destination',actor);
  INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,added_by_membership_id)
   VALUES(source_guest,org,event_id,source_id,actor),(destination_guest,org,event_id,destination_id,actor);
  alias_merge_id:=NULL;
  IF iteration=2 THEN
   original_destination:=destination_id;destination_id:=gen_random_uuid();
   INSERT INTO eogp.persons(id,organization_id,first_name,last_name,created_by_membership_id) VALUES(destination_id,org,'Synthetic','Existing alias keeper',actor);
   alias_review:=eogp.preview_ongoing_registry_merge(org,actor,sid,original_destination,destination_id);
   IF alias_review->>'blocker' IS NOT NULL THEN RAISE EXCEPTION 'alias preparation refused: %',alias_review;END IF;
   alias_receipt:=eogp.commit_ongoing_registry_merge(org,actor,sid,original_destination,destination_id,1,1,'duplicate_profile',
    (alias_review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,'preserve_ongoing_event_records');
   alias_merge_id:=(alias_receipt->>'mergeId')::uuid;
  END IF;
  winner:=CASE WHEN iteration=1 THEN source_guest ELSE destination_guest END;
  loser:=CASE WHEN iteration=1 THEN destination_guest ELSE source_guest END;
  choices:=jsonb_build_array(jsonb_build_object('eventId',event_id,'participationId',winner));
  review:=eogp.preview_operational_overlap_registry_merge(org,actor,sid,source_id,destination_id,'[]');
  IF review->>'blocker'<>'operational_selection_required' OR(review->>'operationalOverlapEventCount')::integer<>1 THEN
   RAISE EXCEPTION 'initial operational selection missing: %',review;END IF;
  BEGIN
   UPDATE eogp.event_participations SET status='cancelled',revision=revision+1 WHERE id=loser;
   review:=eogp.preview_operational_overlap_registry_merge(org,actor,sid,source_id,destination_id,choices);
   IF review->>'blocker'<>'operational_cancelled_correction_required' THEN RAISE EXCEPTION 'cancelled original record did not require dedicated correction';END IF;
   RAISE SQLSTATE 'P2630';
  EXCEPTION WHEN SQLSTATE 'P2630' THEN NULL;END;
  review:=eogp.preview_operational_overlap_registry_merge(org,actor,sid,source_id,destination_id,choices);
  IF review->>'blocker'<>'operational_selection_required' THEN RAISE EXCEPTION 'non-withdrawn duplicate accepted';END IF;
  PERFORM eogp.update_guest_participation_status(org,event_id,actor,loser,1,'withdrawn');
  review:=eogp.preview_ongoing_registry_merge(org,actor,sid,source_id,destination_id);
  IF review->>'blocker'<>'event_history_overlap' THEN RAISE EXCEPTION 'old mode enabled operational overlap';END IF;
  review:=eogp.preview_operational_overlap_registry_merge(org,actor,sid,source_id,destination_id,choices);
  IF review->>'blocker' IS NOT NULL THEN RAISE EXCEPTION 'valid operational review refused: %',review;END IF;
  SELECT jsonb_agg(to_jsonb(participation) ORDER BY participation.id) INTO before_rows FROM eogp.event_participations participation WHERE participation.organization_id=org;
  result:=eogp.commit_operational_overlap_registry_merge(org,actor,sid,source_id,destination_id,1,1,'duplicate_profile',
   (review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,choices,'preserve_reviewed_operational_record',NULL,'preserve_ongoing_event_records');
  merge_id:=(result->>'mergeId')::uuid;
  IF result->>'operationalRecordsPreserved'<>'true' OR eogp.event_guest_participation_for_identity(org,event_id,source_id) IS DISTINCT FROM winner
   OR eogp.event_guest_participation_for_identity(org,event_id,destination_id) IS DISTINCT FROM winner THEN
   RAISE EXCEPTION 'reviewed operational selection not usable';END IF;
  SELECT jsonb_agg(to_jsonb(participation) ORDER BY participation.id) INTO after_rows FROM eogp.event_participations participation WHERE participation.organization_id=org;
  IF before_rows IS DISTINCT FROM after_rows THEN RAISE EXCEPTION 'merge changed original participation facts';END IF;
  BEGIN
   PERFORM eogp.update_guest_participation_status(org,event_id,actor,loser,2,'ineligible');
   RAISE EXCEPTION 'duplicate record escaped withdrawal';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
  BEGIN
   PERFORM eogp.set_event_guest_bulk_status(org,event_id,actor,'eligible',jsonb_build_array(jsonb_build_object('participationId',loser,'expectedRevision',2)));
   RAISE EXCEPTION 'bulk reactivated duplicate';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
  SELECT item INTO history FROM jsonb_array_elements(eogp.list_guest_registry_merges(org,actor,0)->'merges') item WHERE item->>'mergeId'=merge_id::text;
  IF history->>'operationalRecordsPreserved'<>'true' OR history->'operationalSelections'->0->>'participationId'<>winner::text THEN
   RAISE EXCEPTION 'history omitted authorized operational choice: %',history;END IF;
  DELETE FROM eogp.role_permissions permission WHERE permission.organization_id=org AND permission.role_id=operational_test.role_id AND permission.permission_code IN('guest.manage','guest.read');
  SELECT item INTO history FROM jsonb_array_elements(eogp.list_guest_registry_merges(org,actor,0)->'merges') item WHERE item->>'mergeId'=merge_id::text;
  IF jsonb_array_length(history->'operationalSelections')<>0 THEN RAISE EXCEPTION 'history exposed event details without guest access';END IF;
  INSERT INTO eogp.role_permissions VALUES(org,role_id,'guest.manage'),(org,role_id,'guest.read');
  IF alias_merge_id IS NOT NULL THEN
   BEGIN
    PERFORM eogp.restore_guest_registry_merge(org,actor,alias_merge_id);
    RAISE EXCEPTION 'prior alias restoration invalidated the newer operational resolution';
   EXCEPTION WHEN SQLSTATE 'P2633' THEN NULL;END;
   IF eogp.event_guest_participation_for_identity(org,event_id,destination_id) IS DISTINCT FROM winner THEN
    RAISE EXCEPTION 'refused alias restoration changed the operational choice';END IF;
  END IF;
  status_result:=eogp.update_guest_participation_status(org,event_id,actor,winner,1,'waitlisted');
  PERFORM eogp.restore_guest_registry_merge(org,actor,merge_id);
  IF eogp.event_guest_participation_for_identity(org,event_id,source_id) IS DISTINCT FROM source_guest
   OR eogp.event_guest_participation_for_identity(org,event_id,destination_id) IS DISTINCT FROM destination_guest
   OR(SELECT status FROM eogp.event_participations WHERE id=loser)<>'withdrawn'
   OR(SELECT status FROM eogp.event_participations WHERE id=winner)<>'waitlisted' THEN
   RAISE EXCEPTION 'restoration changed later or withdrawn facts';END IF;
  IF result IS DISTINCT FROM eogp.recover_operational_overlap_registry_merge(org,actor,sid,source_id,destination_id,1,1,'duplicate_profile',
   (review->>'reviewId')::uuid,NULL,NULL,NULL,NULL,choices,'preserve_reviewed_operational_record',NULL,'preserve_ongoing_event_records')
   OR(SELECT status FROM eogp.persons WHERE id=source_id)<>'active' THEN
   RAISE EXCEPTION 'exact retained recovery reapplied merge';END IF;
  IF alias_merge_id IS NOT NULL THEN PERFORM eogp.restore_guest_registry_merge(org,actor,alias_merge_id);
   IF(SELECT status FROM eogp.persons WHERE id=original_destination)<>'active' THEN RAISE EXCEPTION 'prior alias could not be restored after its dependent correction';END IF;END IF;
 END LOOP;
 limit_source:=gen_random_uuid();limit_destination:=gen_random_uuid();
 INSERT INTO eogp.persons(id,organization_id,first_name,last_name,created_by_membership_id)
  VALUES(limit_source,org,'Synthetic','Complete limit source',actor),(limit_destination,org,'Synthetic','Complete limit destination',actor);
 FOR limit_index IN 1..51 LOOP
  limit_event:=gen_random_uuid();
  INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES(limit_event,org,'CI-LIMIT-'||limit_index,'Synthetic complete overlap bound',actor);
  INSERT INTO eogp.event_participations(organization_id,event_id,person_id,added_by_membership_id)
   VALUES(org,limit_event,limit_source,actor),(org,limit_event,limit_destination,actor);
 END LOOP;
 review:=eogp.preview_operational_overlap_registry_merge(org,actor,sid,limit_source,limit_destination,'[]');
 IF review->>'blocker'<>'operational_program_limit' OR(review->>'operationalOverlapEventCount')::integer<>51
  OR jsonb_array_length(review->'operationalOverlapEvents')<>0 THEN RAISE EXCEPTION 'complete program bound was silently truncated: %',review;END IF;
END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
\echo PASS initial explicit operational choices, both original winners, unchanged records, status guards, restoration and retained recovery
