\set ON_ERROR_STOP on
-- Run as the isolated cluster administrator so the direct runtime grant can be
-- exercised with SET ROLE, then rolled back alongside every synthetic fixture.
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE
 org uuid:='10000000-0000-0000-0000-00000000000a';actor uuid:=gen_random_uuid();account uuid:=gen_random_uuid();role_id uuid:=gen_random_uuid();sid uuid:=gen_random_uuid();
 reader uuid:=gen_random_uuid();reader_user uuid:=gen_random_uuid();revision integer;result jsonb;before jsonb;invalid jsonb;stored jsonb;
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(account,'ci-org-profile-'||account::text||'@example.invalid','Synthetic profile administrator','active'),(reader_user,'ci-org-reader-'||reader_user::text||'@example.invalid','Synthetic profile reader','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,org,account,'active'),(reader,org,reader_user,'active');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CI-ORG-CONTACT-'||role_id::text,'Synthetic profile authority','organization');
 INSERT INTO eogp.role_permissions VALUES(org,role_id,'organization.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,role_id,'organization',actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at) VALUES(sid,account,org,actor,encode(sha256(convert_to(sid::text,'UTF8')),'hex'),encode(sha256(convert_to(account::text,'UTF8')),'hex'),clock_timestamp()+interval '1 hour');
 SELECT settings_revision INTO revision FROM eogp.organizations WHERE id=org;
 IF (SELECT contact_details FROM eogp.organizations WHERE id=org) IS NOT NULL THEN RAISE EXCEPTION 'historical contact details were backfilled';END IF;
 result:=eogp.read_organization_profile(org,actor);
 IF result->'contactDetails' IS DISTINCT FROM '{"email":null,"phone":null,"website":null,"address":null}'::jsonb THEN RAISE EXCEPTION 'empty contacts projection changed';END IF;
 BEGIN
  SET LOCAL ROLE eventor_runtime;
  UPDATE eogp.organizations SET contact_details='{"email":"ci-raw@example.invalid"}' WHERE id=org;
  RAISE EXCEPTION 'runtime table grant bypassed the owning contact command';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM<>'organization contacts require the owning profile command' THEN RAISE;END IF;
 END;
 IF has_function_privilege('eventor_runtime','eogp.guard_organization_contact_write()','EXECUTE')
  OR has_function_privilege('eventor_auth','eogp.update_organization_profile(uuid,uuid,uuid,integer,text,text,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'private profile helper or writer exposed';END IF;
 result:=eogp.update_organization_profile(org,actor,sid,revision,result->>'name',result->>'operatingProfile',result->>'defaultTimezone',jsonb_build_object('email',' ci-team@example.invalid ','phone','Reception +387 00 000 000','website','https://organization.example.invalid/contact','address',E'Synthetic street 1\r\nSynthetic town'));
 IF (result->>'revision')::integer<>revision+1 OR result#>>'{contactDetails,email}'<>'ci-team@example.invalid' OR result#>>'{contactDetails,address}'<>E'Synthetic street 1\nSynthetic town' THEN RAISE EXCEPTION 'contact normalization/revision failed';END IF;
 IF EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=org AND actor_membership_id=actor AND safe_metadata::text LIKE '%ci-team%') THEN RAISE EXCEPTION 'contact values leaked into audit metadata';END IF;
 before:=result;revision:=(result->>'revision')::integer;
 result:=eogp.update_organization_profile(org,actor,sid,revision,result->>'name',result->>'operatingProfile',result->>'defaultTimezone','{}');
 IF result IS DISTINCT FROM before THEN RAISE EXCEPTION 'no-op contact profile changed revision or values';END IF;
 result:=eogp.update_organization_profile(org,actor,sid,revision,result->>'name',result->>'operatingProfile',result->>'defaultTimezone','{"phone":"Reception extension 104"}');
 IF result#>>'{contactDetails,email}'<>'ci-team@example.invalid' OR result#>>'{contactDetails,phone}'<>'Reception extension 104' THEN RAISE EXCEPTION 'omitted contact fields were cleared';END IF;
 BEGIN
  PERFORM eogp.update_organization_profile(org,actor,sid,revision,before->>'name',before->>'operatingProfile',before->>'defaultTimezone','{"email":null}');
  RAISE EXCEPTION 'stale contact edit overwrote newer values';
 EXCEPTION WHEN serialization_failure THEN NULL;END;
 revision:=(result->>'revision')::integer;
 stored:=result->'contactDetails';result:=eogp.update_organization_profile(org,actor,revision,result->>'name',result->>'operatingProfile',result->>'defaultTimezone');
 IF result->'contactDetails' IS DISTINCT FROM stored THEN RAISE EXCEPTION 'legacy writer erased new contact fields';END IF;
 FOR invalid IN SELECT value FROM jsonb_array_elements('[{"email":42},{"smtpPassword":"invalid"},{"website":"javascript:invalid"},{"website":"https://user:secret@example.invalid"},{"email":"invalid"},{"phone":"bad\ncontrol"}]'::jsonb) LOOP
  BEGIN
   PERFORM eogp.update_organization_profile(org,actor,sid,revision,result->>'name',result->>'operatingProfile',result->>'defaultTimezone',invalid);
   RAISE EXCEPTION 'invalid contact patch accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 END LOOP;
 result:=eogp.update_organization_profile(org,actor,sid,revision,result->>'name',result->>'operatingProfile',result->>'defaultTimezone','{"email":null,"website":" "}');
 IF result#>>'{contactDetails,email}' IS NOT NULL OR result#>>'{contactDetails,website}' IS NOT NULL OR result#>>'{contactDetails,phone}'<>'Reception extension 104' THEN RAISE EXCEPTION 'explicit contact clearing lost other values';END IF;
 PERFORM set_config('app.actor_membership_id',reader::text,true);
 IF eogp.read_organization_profile(org,reader)->'contactDetails' IS DISTINCT FROM result->'contactDetails' OR(eogp.read_organization_profile(org,reader)->>'canManage')::boolean THEN RAISE EXCEPTION 'active member business-profile read boundary changed';END IF;
 BEGIN
  PERFORM eogp.update_organization_profile(org,reader,sid,(result->>'revision')::integer,result->>'name',result->>'operatingProfile',result->>'defaultTimezone','{}');
  RAISE EXCEPTION 'reader reused another member session to write';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM eogp.read_organization_profile('10000000-0000-0000-0000-00000000000b',reader);
  RAISE EXCEPTION 'contact profile crossed tenant scope';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
