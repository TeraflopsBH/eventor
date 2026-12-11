\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
DO $test$
DECLARE
 a constant uuid:='10000000-0000-0000-0000-00000000000a';b constant uuid:='10000000-0000-0000-0000-00000000000b';
 booking constant uuid:='f0000000-0000-0000-0000-00000000000a';
 ua uuid:=gen_random_uuid();ub uuid:=gen_random_uuid();uo uuid:=gen_random_uuid();actor_a uuid:=gen_random_uuid();actor_b uuid:=gen_random_uuid();other_b uuid:=gen_random_uuid();
 role_a uuid:=gen_random_uuid();role_b uuid:=gen_random_uuid();book_role uuid:=gen_random_uuid();link_grant uuid:=gen_random_uuid();notice_grant uuid:=gen_random_uuid();intro uuid;
 expiry timestamptz:=date_trunc('milliseconds',clock_timestamp()+interval '1 hour');valid_from timestamptz:=date_trunc('milliseconds',clock_timestamp()-interval '1 minute');
 hash text:=repeat('a',64);original_name text;before_booking jsonb;issued jsonb;listed jsonb;material jsonb;review jsonb;notice_review jsonb;result jsonb;revoked jsonb;accepted jsonb;
 relation text;db_role text;n bigint;before_grants bigint;before_audit bigint;columns text[];
BEGIN
 PERFORM set_config('app.organization_id',a::text,true);PERFORM set_config('app.actor_membership_id',actor_a::text,true);
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(ua,'partner-a-'||ua||'@example.invalid','Synthetic partner provider','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor_a,a,ua,'active');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_a,a,'CI-PARTNER-'||role_a,'Synthetic partner manager','organization'),(book_role,a,'CI-PARTNER-BOOK-'||book_role,'Synthetic booking manager','booking');
 INSERT INTO eogp.role_permissions VALUES(a,role_a,'collaboration.manage'),(a,book_role,'booking.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(a,actor_a,role_a,'organization',actor_a);
 SELECT to_jsonb(record) INTO before_booking FROM eogp.booking_records record WHERE organization_id=a AND id=booking;

 PERFORM set_config('app.organization_id',b::text,true);PERFORM set_config('app.actor_membership_id',actor_b::text,true);
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(ub,'partner-b-'||ub||'@example.invalid','Synthetic partner recipient','active'),(uo,'partner-other-'||uo||'@example.invalid','Synthetic other recipient manager','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor_b,b,ub,'active'),(other_b,b,uo,'active');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_b,b,'CI-PARTNER-'||role_b,'Synthetic recipient manager','organization');
 INSERT INTO eogp.role_permissions VALUES(b,role_b,'collaboration.manage');
 BEGIN
  PERFORM eogp.issue_partner_introduction(b,actor_b,hash,'synthetic-introduction',expiry);RAISE EXCEPTION 'ordinary membership shared partner identity';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(b,actor_b,role_b,'organization',actor_b),(b,other_b,role_b,'organization',actor_b);
 SELECT name INTO original_name FROM eogp.organizations WHERE id=b;
 issued:=eogp.issue_partner_introduction(b,actor_b,hash,'synthetic-introduction',expiry);intro:=(issued->>'introductionId')::uuid;
 IF issued->>'capturedName' IS DISTINCT FROM original_name OR issued->>'canRecover'<>'true' OR issued ? 'tokenSha256' OR issued ? 'derivationNonce'
  OR position(hash IN issued::text)>0 THEN RAISE EXCEPTION 'issuer receipt leaked material or changed identity';END IF;
 IF eogp.issue_partner_introduction(b,actor_b,hash,'synthetic-introduction',expiry) IS DISTINCT FROM issued THEN RAISE EXCEPTION 'issuance replay changed its receipt';END IF;
 IF (SELECT count(*) FROM eogp.audit_events WHERE organization_id=b AND aggregate_id=intro AND action='collaboration.partner_introduction.issued')<>1 THEN RAISE EXCEPTION 'issuance duplicated its audit';END IF;
 listed:=eogp.read_partner_introductions(b,actor_b,0);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(listed->'introductions') item WHERE item->>'introductionId'=intro::text) THEN RAISE EXCEPTION 'issuer list omitted its safe receipt';END IF;
 material:=eogp.read_partner_introduction_link_material(b,actor_b,intro);
 IF material->>'expectedTokenHash' IS DISTINCT FROM hash OR material->>'derivationNonce'<>'synthetic-introduction' THEN RAISE EXCEPTION 'original issuer recovery lost its exact derivation';END IF;
 PERFORM set_config('app.actor_membership_id',other_b::text,true);
 BEGIN
  PERFORM eogp.read_partner_introduction_link_material(b,other_b,intro);RAISE EXCEPTION 'another manager recovered the original issuer link';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 listed:=eogp.read_partner_introductions(b,other_b,0);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(listed->'introductions') item WHERE item->>'introductionId'=intro::text AND item->>'canRecover'='false') THEN RAISE EXCEPTION 'manager history implied original issuer recovery';END IF;
 -- Controlled fixture edit: old explicitly shared names must remain unchanged.
 UPDATE eogp.organizations SET name=original_name||' (synthetic rename)' WHERE id=b;

 FOREACH relation IN ARRAY ARRAY['collaboration_partner_introductions','collaboration_partner_introduction_lookup','booking_collaboration_introduction_proposals'] LOOP
  FOREACH db_role IN ARRAY ARRAY['eventor_runtime','eventor_auth','eventor_worker'] LOOP
   IF has_table_privilege(db_role,'eogp.'||relation,'SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'direct % access widened for %',relation,db_role;END IF;
  END LOOP;
 END LOOP;
 SELECT array_agg(attname::text ORDER BY attnum) INTO columns FROM pg_attribute WHERE attrelid='eogp.collaboration_partner_introduction_lookup'::regclass AND attnum>0 AND NOT attisdropped;
 IF columns IS DISTINCT FROM ARRAY['token_sha256','organization_id','introduction_id','captured_name','issued_at','expires_at','revoked_at'] THEN RAISE EXCEPTION 'shared index gained unreviewed source fields';END IF;
 IF NOT (SELECT relforcerowsecurity FROM pg_class WHERE oid='eogp.collaboration_partner_introductions'::regclass)
  OR NOT (SELECT relforcerowsecurity FROM pg_class WHERE oid='eogp.booking_collaboration_introduction_proposals'::regclass) THEN RAISE EXCEPTION 'tenant/provenance RLS is not forced';END IF;

 PERFORM set_config('app.organization_id',a::text,true);PERFORM set_config('app.actor_membership_id',actor_a::text,true);
 BEGIN
  PERFORM eogp.preview_booking_partner_introduction(a,booking,actor_a,hash,'booking_link','Synthetic partner link',valid_from,NULL);RAISE EXCEPTION 'collaboration-only provider resolved an unmanaged booking';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES(a,actor_a,book_role,'booking',booking,actor_a);
 review:=eogp.preview_booking_partner_introduction(a,booking,actor_a,hash,'booking_link','Synthetic partner link',valid_from,NULL);
 IF review->>'recipientDisplayName' IS DISTINCT FROM original_name OR review->>'recipientOrganizationId' IS DISTINCT FROM b::text
  OR review->'allowedActions' IS DISTINCT FROM '["booking.event.link"]'::jsonb OR eogp.current_organization_id() IS DISTINCT FROM a
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM actor_a THEN RAISE EXCEPTION 'reference review widened identity, actions or tenant context';END IF;
 IF EXISTS(SELECT 1 FROM eogp.collaboration_partner_introductions WHERE organization_id=b) THEN RAISE EXCEPTION 'provider acquired recipient tenant records';END IF;
 PERFORM set_config('TimeZone','America/New_York',true);
 IF eogp.preview_booking_partner_introduction(a,booking,actor_a,hash,'booking_link','Synthetic partner link',valid_from,NULL)->>'reviewFingerprint' IS DISTINCT FROM review->>'reviewFingerprint' THEN RAISE EXCEPTION 'review fingerprint depends on session timezone';END IF;
 PERFORM set_config('TimeZone','UTC',true);
 BEGIN
  PERFORM eogp.preview_booking_partner_introduction(a,booking,actor_a,repeat('b',64),'booking_link','Synthetic partner link',valid_from,NULL);RAISE EXCEPTION 'unknown introduction was resolved';
 EXCEPTION WHEN no_data_found THEN NULL;END;
 BEGIN
  PERFORM eogp.preview_booking_partner_introduction(a,gen_random_uuid(),actor_a,hash,'booking_link','Synthetic partner link',valid_from,NULL);RAISE EXCEPTION 'exact booking role reached another booking';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 SELECT count(*) INTO before_grants FROM eogp.collaboration_grants WHERE organization_id=a;
 SELECT count(*) INTO before_audit FROM eogp.audit_events WHERE organization_id=a;
 BEGIN
  PERFORM eogp.propose_booking_partner_introduction(a,booking,actor_a,link_grant,hash,'booking_link','Synthetic partner link',valid_from,NULL,repeat('0',64),'synthetic-link-proposal');RAISE EXCEPTION 'stale review created a proposal';
 EXCEPTION WHEN serialization_failure THEN NULL;END;
 IF (SELECT count(*) FROM eogp.collaboration_grants WHERE organization_id=a)<>before_grants OR (SELECT count(*) FROM eogp.audit_events WHERE organization_id=a)<>before_audit THEN RAISE EXCEPTION 'stale review left partial effects';END IF;
 result:=eogp.propose_booking_partner_introduction(a,booking,actor_a,link_grant,hash,'booking_link','Synthetic partner link',valid_from,NULL,review->>'reviewFingerprint','synthetic-link-proposal');
 IF result->>'status'<>'proposed' OR result->'acceptedAt' IS DISTINCT FROM 'null'::jsonb OR result->'granteeDisplayName' IS DISTINCT FROM 'null'::jsonb
  OR result->'granteeIntroduction'->>'displayName' IS DISTINCT FROM original_name OR result->>'_freshEffect'<>'true' THEN RAISE EXCEPTION 'introduced proposal fabricated acceptance or lost captured identity';END IF;
 result:=eogp.propose_booking_partner_introduction(a,booking,actor_a,gen_random_uuid(),hash,'booking_link','Synthetic partner link',valid_from,NULL,review->>'reviewFingerprint','synthetic-link-proposal');
 IF result->>'grantId' IS DISTINCT FROM link_grant::text OR result->>'_freshEffect'<>'false' THEN RAISE EXCEPTION 'proposal retry created a second effect';END IF;
 BEGIN
  PERFORM eogp.propose_booking_partner_introduction(a,booking,actor_a,gen_random_uuid(),hash,'booking_link','Changed intent',valid_from,NULL,review->>'reviewFingerprint','synthetic-link-proposal');RAISE EXCEPTION 'same nonce accepted different meaning';
 EXCEPTION WHEN unique_violation THEN NULL;END;
 notice_review:=eogp.preview_booking_partner_introduction(a,booking,actor_a,hash,'disruption_notice','Synthetic notice sharing',valid_from,NULL);
 IF notice_review->>'reviewFingerprint'=review->>'reviewFingerprint' OR notice_review->'allowedActions' IS DISTINCT FROM '["booking.disruption.read"]'::jsonb THEN RAISE EXCEPTION 'grant purposes were combined';END IF;
 result:=eogp.propose_booking_partner_introduction(a,booking,actor_a,notice_grant,hash,'disruption_notice','Synthetic notice sharing',valid_from,NULL,notice_review->>'reviewFingerprint','synthetic-notice-proposal');
 IF result->>'status'<>'proposed' OR result->'allowedActions' IS DISTINCT FROM '["booking.disruption.read"]'::jsonb THEN RAISE EXCEPTION 'notice proposal widened scope';END IF;

 PERFORM set_config('app.organization_id',b::text,true);PERFORM set_config('app.actor_membership_id',actor_b::text,true);
 result:=eogp.read_staff_collaboration_grant(b,actor_b,link_grant);
 accepted:=eogp.accept_reviewed_collaboration_grant(b,actor_b,link_grant,result->>'reviewFingerprint');
 IF accepted->>'status'<>'active' OR accepted->>'granteeDisplayName' IS DISTINCT FROM original_name||' (synthetic rename)'
  OR accepted->'granteeIntroduction'->>'displayName' IS DISTINCT FROM original_name THEN RAISE EXCEPTION 'independent acceptance lost distinct captured names';END IF;
 IF (SELECT status FROM eogp.collaboration_grants WHERE id=notice_grant)<>'proposed' THEN RAISE EXCEPTION 'acceptance widened into another grant';END IF;
 PERFORM set_config('app.actor_membership_id',other_b::text,true);
 revoked:=eogp.revoke_partner_introduction(b,other_b,intro);
 IF revoked->'revokedAt' IS NULL OR revoked->'revokedAt'='null'::jsonb THEN RAISE EXCEPTION 'revocation was not recorded';END IF;
 PERFORM set_config('app.actor_membership_id',actor_b::text,true);
 IF eogp.revoke_partner_introduction(b,actor_b,intro)->'revokedAt' IS DISTINCT FROM revoked->'revokedAt' THEN RAISE EXCEPTION 'revocation rewrote its first instant';END IF;
 IF (SELECT revoked_by_membership_id FROM eogp.collaboration_partner_introductions WHERE id=intro) IS DISTINCT FROM other_b THEN RAISE EXCEPTION 'revocation rewrote its actor';END IF;
 BEGIN
  PERFORM eogp.read_partner_introduction_link_material(b,actor_b,intro);RAISE EXCEPTION 'revoked raw link was recovered';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 BEGIN
  UPDATE eogp.collaboration_partner_introductions SET captured_name='Invented' WHERE id=intro;RAISE EXCEPTION 'captured identity was rewritten';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 BEGIN
  UPDATE eogp.collaboration_partner_introductions SET revoked_at=NULL,revoked_by_membership_id=NULL WHERE id=intro;RAISE EXCEPTION 'introduction was reopened';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 BEGIN
  DELETE FROM eogp.collaboration_partner_introduction_lookup WHERE introduction_id=intro;RAISE EXCEPTION 'lookup history was deleted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;

 PERFORM set_config('app.organization_id',a::text,true);PERFORM set_config('app.actor_membership_id',actor_a::text,true);
 BEGIN
  PERFORM eogp.preview_booking_partner_introduction(a,booking,actor_a,hash,'booking_link','Synthetic partner link',valid_from,NULL);RAISE EXCEPTION 'revoked identity permitted fresh review';
 EXCEPTION WHEN no_data_found THEN NULL;END;
 result:=eogp.propose_booking_partner_introduction(a,booking,actor_a,gen_random_uuid(),hash,'booking_link','Synthetic partner link',valid_from,NULL,review->>'reviewFingerprint','synthetic-link-proposal');
 IF result->>'grantId' IS DISTINCT FROM link_grant::text OR result->>'status'<>'active' OR result->>'_freshEffect'<>'false' THEN RAISE EXCEPTION 'introduction revocation undid the accepted grant or its retained recovery';END IF;
 PERFORM eogp.assert_introduced_collaboration_receipt(a,booking,actor_a,'booking_link','synthetic-link-proposal',false);
 BEGIN
  PERFORM eogp.assert_introduced_collaboration_receipt(a,booking,actor_a,'booking_link','synthetic-link-proposal',true);RAISE EXCEPTION 'fresh completion ignored revoked identity';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 IF (SELECT count(*) FROM eogp.collaboration_grants WHERE organization_id=a)<>before_grants+2
  OR (SELECT count(*) FROM eogp.booking_collaboration_introduction_proposals WHERE organization_id=a AND proposed_by_membership_id=actor_a)<>2 THEN RAISE EXCEPTION 'proposal recovery duplicated its grant/provenance';END IF;
 IF (SELECT to_jsonb(record) FROM eogp.booking_records record WHERE organization_id=a AND id=booking) IS DISTINCT FROM before_booking THEN RAISE EXCEPTION 'identity sharing changed the booking';END IF;
 UPDATE eogp.collaboration_grants SET projection='{"syntheticChanged":true}'::jsonb WHERE organization_id=a AND id=link_grant;
 BEGIN
  PERFORM eogp.assert_introduced_collaboration_receipt(a,booking,actor_a,'booking_link','synthetic-link-proposal',false);RAISE EXCEPTION 'retained receipt silently adopted different grant meaning';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 UPDATE eogp.collaboration_grants SET projection='{}'::jsonb WHERE organization_id=a AND id=link_grant;
 PERFORM eogp.assert_introduced_collaboration_receipt(a,booking,actor_a,'booking_link','synthetic-link-proposal',false);
 BEGIN
  DELETE FROM eogp.booking_collaboration_introduction_proposals WHERE organization_id=a AND grant_id=link_grant;RAISE EXCEPTION 'proposal provenance was deleted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 PERFORM set_config('app.organization_id',gen_random_uuid()::text,true);
 IF EXISTS(SELECT 1 FROM eogp.collaboration_partner_introductions) OR EXISTS(SELECT 1 FROM eogp.booking_collaboration_introduction_proposals) THEN RAISE EXCEPTION 'another tenant acquired introduction/proposal records';END IF;
END;
$test$;
ROLLBACK;
\echo 'PASS private partner identity, exact proposals/acceptance, retained recovery, separate names/history and role/tenant/index boundaries (rollback only).'
