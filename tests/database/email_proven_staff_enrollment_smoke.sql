\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE eventor_owner;
CREATE FUNCTION pg_temp.fail_email_enrollment_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.action='organization.staff_enrollment.accepted' AND current_setting('app.ci_fail_email_enrollment',true)='yes' THEN RAISE EXCEPTION 'synthetic enrollment fault' USING ERRCODE='P2599';END IF;RETURN NEW;END;$$;
CREATE TRIGGER ci_email_enrollment_audit BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_email_enrollment_audit();
DO $test$
<<probe>>
DECLARE org uuid:=gen_random_uuid();actor uuid:=gen_random_uuid();account uuid:=gen_random_uuid();role_id uuid:=gen_random_uuid();sid uuid:=gen_random_uuid();cfg uuid:=gen_random_uuid();
 email text:='new-email-proof-'||sid::text||'@example.invalid';cipher bytea:=convert_to('ECP1'||repeat('synthetic enrollment ',3),'UTF8');
 deadline timestamptz:=date_trunc('milliseconds',clock_timestamp()+interval '1 hour');i jsonb;r jsonb;accepted jsonb;again jsonb;legacy jsonb;member uuid;new_user uuid;users_before integer;n integer;
BEGIN
 PERFORM set_config('app.organization_id',org::text,true);
 INSERT INTO eogp.organizations(id,slug,name) VALUES(org,'email-proof-'||org::text,'Synthetic email enrollment organization');
 PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
 INSERT INTO eogp.users(id,email,display_name,status) VALUES(account,'issuer-'||account::text||'@example.invalid','Synthetic enrollment issuer','active');
 INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES(actor,org,account,'active');
 INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CI-ENROLL','Synthetic enrollment issuer','organization');
 INSERT INTO eogp.role_permissions VALUES(org,role_id,'organization.manage');
 INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,role_id,'organization',actor);
 INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
  VALUES(sid,account,org,actor,encode(sha256(convert_to(sid::text,'UTF8')),'hex'),repeat('a',64),deadline);
 INSERT INTO eogp.organization_delivery_config_revisions(id,organization_id,channel,revision,provider,settings,created_by_membership_id)
  VALUES(cfg,org,'email',1,'smtp','{"host":"smtp.example.invalid","port":465,"secure":true,"senderEmail":"staff@example.invalid","senderName":"Synthetic Eventor"}',actor);
 INSERT INTO eogp.organization_delivery_config_heads(organization_id,channel,revision_id,delivery_enabled) VALUES(org,'email',cfg,true);
 i:=eogp.queue_staff_email_enrollment(org,actor,sid,repeat('1',64),'synthetic-email-enrollment',repeat('2',64),cipher,email,deadline,NULL,'bs-BA','https://staff.example.invalid',cfg);
 IF i->>'canRecover'<>'false' OR i ? 'tokenSha256' OR EXISTS(SELECT 1 FROM eogp.users WHERE lower(eogp.users.email)=probe.email) THEN RAISE EXCEPTION 'issuance disclosed proof or reserved identity';END IF;
 BEGIN PERFORM eogp.read_staff_invitation_link_material(org,actor,(i->>'invitationId')::uuid);RAISE EXCEPTION 'legacy recovery disclosed enrollment';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF jsonb_array_length(eogp.read_staff_membership_invitations(org,actor,0)->'invitations')<>0 THEN RAISE EXCEPTION 'email purpose leaked into legacy list';END IF;
 BEGIN PERFORM eogp.queue_staff_email_enrollment(org,actor,sid,repeat('9',64),'synthetic-email-enrollment',repeat('9',64),cipher,email,deadline,NULL,'bs-BA','https://staff.example.invalid',cfg);RAISE EXCEPTION 'changed key meaning silently issued another proof';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 r:=eogp.review_staff_email_enrollment(repeat('1',64));
 PERFORM set_config('app.ci_fail_email_enrollment','yes',true);
 BEGIN PERFORM eogp.accept_staff_email_enrollment(repeat('1',64),r->>'reviewFingerprint','synthetic-acceptance',repeat('3',64),email,'Synthetic new colleague','$argon2id$synthetic-test-only');RAISE EXCEPTION 'final failure ignored';EXCEPTION WHEN SQLSTATE 'P2599' THEN NULL;END;
 IF EXISTS(SELECT 1 FROM eogp.users WHERE lower(eogp.users.email)=probe.email) OR EXISTS(SELECT 1 FROM eogp.organization_staff_invitations WHERE id=(i->>'invitationId')::uuid AND accepted_at IS NOT NULL) THEN RAISE EXCEPTION 'partial account escaped rollback';END IF;
 PERFORM set_config('app.ci_fail_email_enrollment','no',true);
 accepted:=eogp.accept_staff_email_enrollment(repeat('1',64),r->>'reviewFingerprint','synthetic-acceptance',repeat('3',64),email,'Synthetic new colleague','$argon2id$synthetic-test-only');
 member:=(accepted->>'membershipId')::uuid;
 SELECT user_id INTO new_user FROM eogp.organization_memberships WHERE organization_id=org AND id=member;
 IF accepted->>'createdAccount'<>'true' OR NOT EXISTS(SELECT 1 FROM eogp.users WHERE id=new_user AND email_verified_at IS NOT NULL AND NOT is_platform_admin AND status='active')
  OR EXISTS(SELECT 1 FROM eogp.user_role_grants WHERE organization_id=org AND membership_id=member) THEN RAISE EXCEPTION 'new account proof or independent role boundary missing';END IF;
 again:=eogp.accept_staff_email_enrollment(repeat('1',64),r->>'reviewFingerprint','synthetic-acceptance',repeat('3',64),email,'Synthetic new colleague','$argon2id$different-salt-test-only');
 IF again<>accepted THEN RAISE EXCEPTION 'exact recovery changed';END IF;
 IF (SELECT password_hash FROM eogp.users WHERE id=new_user)<>'$argon2id$synthetic-test-only' THEN RAISE EXCEPTION 'retry changed credentials';END IF;
 BEGIN PERFORM eogp.accept_staff_email_enrollment(repeat('1',64),r->>'reviewFingerprint','synthetic-different',repeat('4',64),email,'Other','$argon2id$synthetic-test-only');RAISE EXCEPTION 'changed retry accepted';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 -- A new proof for the same existing address cannot overwrite credentials.
 i:=eogp.queue_staff_email_enrollment(org,actor,sid,repeat('4',64),'synthetic-existing-email',repeat('2',64),cipher,email,deadline,NULL,'en','https://staff.example.invalid',cfg);
 r:=eogp.review_staff_email_enrollment(repeat('4',64));
 BEGIN PERFORM eogp.accept_staff_email_enrollment(repeat('4',64),r->>'reviewFingerprint','synthetic-existing-accept',repeat('5',64),email,'Other','$argon2id$synthetic-overwrite');RAISE EXCEPTION 'existing identity overwritten';EXCEPTION WHEN SQLSTATE 'P2561' THEN NULL;END;
 -- Legacy NULL identity remains frozen, even after the account appears.
 legacy:=eogp.issue_staff_membership_invitation(org,actor,repeat('6',64),'synthetic-legacy-unknown',repeat('7',64),cipher,'legacy-'||email,deadline,NULL);
 BEGIN UPDATE eogp.organization_staff_invitations SET recipient_user_id=new_user WHERE organization_id=org AND id=(legacy->>'invitationId')::uuid;RAISE EXCEPTION 'legacy identity retargeted';EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN PERFORM eogp.review_staff_email_enrollment(repeat('6',64));RAISE EXCEPTION 'legacy token reinterpreted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE id=sid;
 BEGIN PERFORM eogp.read_staff_email_enrollments(org,actor,sid,0);RAISE EXCEPTION 'revoked management session accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 FOR n IN 1..60 LOOP IF NOT eogp.reserve_staff_enrollment_attempt(repeat('8',64)) THEN RAISE EXCEPTION 'premature request limit';END IF;END LOOP;
 IF eogp.reserve_staff_enrollment_attempt(repeat('8',64)) THEN RAISE EXCEPTION 'request limit not enforced';END IF;
 IF has_function_privilege('eventor_runtime','eogp.assert_staff_email_enrollment_issuer(uuid,uuid,uuid)','EXECUTE')
  OR has_table_privilege('eventor_runtime','eogp.staff_email_enrollments','SELECT')
  OR has_function_privilege('eventor_auth','eogp.accept_staff_email_enrollment(text,text,text,text,text,text,text,uuid,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'private enrollment ACL expanded';END IF;
END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
