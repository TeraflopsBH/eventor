-- ADR0072, unpublished implementation. Email proof extends the existing staff invitation aggregate.
CREATE TABLE eogp.staff_email_enrollments (
 organization_id uuid NOT NULL,invitation_id uuid NOT NULL,
 recipient_identity_sha256 text NOT NULL CHECK(recipient_identity_sha256 ~ '^[a-f0-9]{64}$'),
 locale text NOT NULL CHECK(locale IN ('en','bs-BA')),
 public_app_base_url text NOT NULL CHECK(length(public_app_base_url) BETWEEN 9 AND 2048 AND public_app_base_url LIKE 'https://%'),
 delivery_config_revision_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','submitted','failed','uncertain','cancelled')),
 attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 5),
 active_attempt_id uuid,lease_expires_at timestamptz,next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_failure_code text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,invitation_id),
 FOREIGN KEY(organization_id,invitation_id) REFERENCES eogp.organization_staff_invitations(organization_id,id),
 FOREIGN KEY(organization_id,delivery_config_revision_id) REFERENCES eogp.organization_delivery_config_revisions(organization_id,id),
 CHECK((status='sending')=(active_attempt_id IS NOT NULL AND lease_expires_at IS NOT NULL)),
 CHECK(lease_expires_at IS NULL OR isfinite(lease_expires_at)),CHECK(isfinite(next_attempt_at)),
 CHECK(last_failure_code IS NULL OR last_failure_code IN ('SMTP_CONNECTION','SMTP_TIMEOUT','SMTP_4XX','SMTP_5XX','SMTP_TLS',
  'SMTP_TEMPLATE_INVALID','CONTACT_CIPHERTEXT_INVALID','DELIVERY_CREDENTIALS_INVALID','SMTP_UNKNOWN','SMTP_DELIVERY_DISABLED',
  'SMTP_CONFIGURATION_CHANGED','ENROLLMENT_UNAVAILABLE','DELIVERY_LEASE_EXPIRED','PROOF_KEY_CHANGED','PUBLIC_ADDRESS_CHANGED'))
);
ALTER TABLE eogp.staff_email_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.staff_email_enrollments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON eogp.staff_email_enrollments
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.staff_email_enrollments FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE TABLE eogp.staff_enrollment_email_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,invitation_id uuid NOT NULL,
 attempt_number integer NOT NULL CHECK(attempt_number BETWEEN 1 AND 5),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease_expires_at timestamptz NOT NULL CHECK(isfinite(lease_expires_at)),
 UNIQUE(organization_id,invitation_id,id),UNIQUE(organization_id,invitation_id,attempt_number),
 FOREIGN KEY(organization_id,invitation_id) REFERENCES eogp.staff_email_enrollments(organization_id,invitation_id)
);
CREATE TABLE eogp.staff_enrollment_email_results (
 organization_id uuid NOT NULL,invitation_id uuid NOT NULL,attempt_id uuid NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('submitted','failed','uncertain')),failure_code text,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(organization_id,invitation_id,attempt_id),
 FOREIGN KEY(organization_id,invitation_id,attempt_id) REFERENCES eogp.staff_enrollment_email_attempts(organization_id,invitation_id,id)
);
ALTER TABLE eogp.staff_enrollment_email_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.staff_enrollment_email_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.staff_enrollment_email_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.staff_enrollment_email_results FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON eogp.staff_enrollment_email_attempts USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY tenant_isolation ON eogp.staff_enrollment_email_results USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.staff_enrollment_email_attempts,eogp.staff_enrollment_email_results FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER staff_enrollment_attempts_append_only BEFORE UPDATE OR DELETE ON eogp.staff_enrollment_email_attempts FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
CREATE TRIGGER staff_enrollment_results_append_only BEFORE UPDATE OR DELETE ON eogp.staff_enrollment_email_results FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
CREATE TRIGGER staff_email_enrollments_no_delete BEFORE DELETE ON eogp.staff_email_enrollments FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
CREATE FUNCTION eogp.guard_staff_email_enrollment_payload() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF ROW(NEW.organization_id,NEW.invitation_id,NEW.recipient_identity_sha256,NEW.locale,NEW.public_app_base_url,NEW.delivery_config_revision_id,NEW.created_at)
 IS DISTINCT FROM ROW(OLD.organization_id,OLD.invitation_id,OLD.recipient_identity_sha256,OLD.locale,OLD.public_app_base_url,OLD.delivery_config_revision_id,OLD.created_at) THEN
  RAISE EXCEPTION 'email enrollment identity and delivery snapshot are immutable' USING ERRCODE='55000';END IF;
 IF OLD.accepted_user_id IS NOT NULL AND ROW(NEW.accepted_user_id,NEW.acceptance_intent_sha256,NEW.created_account)
 IS DISTINCT FROM ROW(OLD.accepted_user_id,OLD.acceptance_intent_sha256,OLD.created_account) THEN
  RAISE EXCEPTION 'email proof-use evidence is immutable' USING ERRCODE='55000';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER staff_email_enrollments_payload BEFORE UPDATE ON eogp.staff_email_enrollments FOR EACH ROW EXECUTE FUNCTION eogp.guard_staff_email_enrollment_payload();
REVOKE ALL ON FUNCTION eogp.guard_staff_email_enrollment_payload() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE TABLE eogp.staff_enrollment_email_tenant_queue (
 organization_id uuid PRIMARY KEY REFERENCES eogp.organizations(id),available_at timestamptz NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON eogp.staff_enrollment_email_tenant_queue FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TABLE eogp.staff_enrollment_attempt_windows (
 fingerprint text PRIMARY KEY CHECK(fingerprint ~ '^[a-f0-9]{64}$'),window_started_at timestamptz NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 61)
);
REVOKE ALL ON eogp.staff_enrollment_attempt_windows FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE UNIQUE INDEX staff_email_enrollment_one_acceptance ON eogp.audit_events(organization_id,aggregate_id)
 WHERE action='organization.staff_enrollment.accepted';

-- A fresh session is required for management, never inferred from an actor ID.
CREATE FUNCTION eogp.assert_staff_email_enrollment_issuer(p_org uuid,p_actor uuid,p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 PERFORM eogp.assert_staff_invitation_recipient_session(p_org,p_actor,p_session);
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
END;
$$;
CREATE FUNCTION eogp.refresh_staff_enrollment_email_queue(p_org uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE next_time timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:staff-enrollment-email:'||p_org::text,0));
 SELECT min(CASE WHEN status='queued' THEN next_attempt_at ELSE lease_expires_at END) INTO next_time
 FROM eogp.staff_email_enrollments WHERE organization_id=p_org AND status IN ('queued','sending');
 IF next_time IS NULL THEN DELETE FROM eogp.staff_enrollment_email_tenant_queue WHERE organization_id=p_org;
 ELSE INSERT INTO eogp.staff_enrollment_email_tenant_queue(organization_id,available_at) VALUES(p_org,next_time)
  ON CONFLICT(organization_id) DO UPDATE SET available_at=EXCLUDED.available_at,updated_at=clock_timestamp();END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.refresh_staff_enrollment_email_queue(uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Explicitly separate email-control proof from every legacy invitation projection/recovery path.
CREATE OR REPLACE FUNCTION eogp.read_staff_membership_invitations(p_org uuid,p_actor uuid,p_offset integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE items jsonb;
BEGIN
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid invitation offset' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(item ORDER BY issued_at DESC,id DESC),'[]'::jsonb) INTO items FROM (
  SELECT i.id,i.issued_at,eogp.staff_invitation_metadata(i,p_actor)||jsonb_build_object(
   'recipientCiphertext',replace(encode(i.recipient_ciphertext,'base64'),E'\n',''),'recipientFingerprint',i.recipient_fingerprint) AS item
  FROM eogp.organization_staff_invitations i WHERE i.organization_id=p_org AND NOT EXISTS(SELECT 1 FROM eogp.staff_email_enrollments e WHERE e.organization_id=i.organization_id AND e.invitation_id=i.id) ORDER BY i.issued_at DESC,i.id DESC LIMIT 51 OFFSET p_offset
 ) page;
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 RETURN jsonb_build_object('invitations',CASE WHEN jsonb_array_length(items)>50 THEN items-50 ELSE items END,
  'nextOffset',CASE WHEN jsonb_array_length(items)>50 AND p_offset<100000 THEN p_offset+50 END);
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.read_staff_invitation_link_material(p_org uuid,p_actor uuid,p_invitation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.organization_staff_invitations%ROWTYPE;
BEGIN
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=p_org AND id=p_invitation FOR SHARE;
 IF i.id IS NULL OR i.issued_by_membership_id IS DISTINCT FROM p_actor OR EXISTS(SELECT 1 FROM eogp.staff_email_enrollments e WHERE e.organization_id=p_org AND e.invitation_id=p_invitation) THEN
  RAISE EXCEPTION 'staff invitation link is unavailable to this issuer' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 IF i.accepted_at IS NOT NULL OR i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'staff invitation link is no longer available' USING ERRCODE='55000';END IF;
 RETURN eogp.staff_invitation_metadata(i,p_actor)||jsonb_build_object('derivationNonce',i.derivation_nonce,'tokenSha256',i.token_sha256,
  'recipientFingerprint',i.recipient_fingerprint,'recipientCiphertext',replace(encode(i.recipient_ciphertext,'base64'),E'\n',''),
  'replacesInvitationId',i.replaces_invitation_id);
END;
$function$;

-- Private proof-use evidence authorizes late binding only for a newly created
-- email-purpose companion. Legacy NULL recipients can never acquire it.
ALTER TABLE eogp.staff_email_enrollments ADD COLUMN accepted_user_id uuid REFERENCES eogp.users(id),
 ADD COLUMN acceptance_intent_sha256 text CHECK(acceptance_intent_sha256 ~ '^[a-f0-9]{64}$'),
 ADD COLUMN created_account boolean,
 ADD CONSTRAINT staff_email_enrollment_proof_tuple CHECK(
  (accepted_user_id IS NULL AND acceptance_intent_sha256 IS NULL AND created_account IS NULL) OR
  (accepted_user_id IS NOT NULL AND acceptance_intent_sha256 IS NOT NULL AND created_account IS NOT NULL));
CREATE OR REPLACE FUNCTION eogp.guard_staff_invitation_identity() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'staff invitation history is retained' USING ERRCODE='55000';END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.id,NEW.organization_id,NEW.recipient_fingerprint,NEW.recipient_ciphertext,
   NEW.token_sha256,NEW.derivation_nonce,NEW.issued_by_membership_id,NEW.issued_at,NEW.expires_at,NEW.replaces_invitation_id)
   IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.recipient_fingerprint,OLD.recipient_ciphertext,
   OLD.token_sha256,OLD.derivation_nonce,OLD.issued_by_membership_id,OLD.issued_at,OLD.expires_at,OLD.replaces_invitation_id)
   OR ((OLD.accepted_at IS NOT NULL OR OLD.revoked_at IS NOT NULL) AND NEW IS DISTINCT FROM OLD) THEN
   RAISE EXCEPTION 'staff invitation identity and terminal history are immutable' USING ERRCODE='55000';END IF;
  IF NEW.recipient_user_id IS DISTINCT FROM OLD.recipient_user_id AND NOT (
   OLD.recipient_user_id IS NULL AND OLD.accepted_at IS NULL AND OLD.revoked_at IS NULL
   AND NEW.accepted_at IS NOT NULL AND EXISTS(SELECT 1 FROM eogp.staff_email_enrollments e JOIN eogp.users u ON u.id=e.accepted_user_id
    WHERE e.organization_id=NEW.organization_id AND e.invitation_id=NEW.id AND e.accepted_user_id=NEW.recipient_user_id
     AND e.acceptance_intent_sha256 IS NOT NULL AND u.status='active'
     AND e.recipient_identity_sha256=encode(sha256(convert_to(lower(u.email),'UTF8')),'hex')
     AND (NOT e.created_account OR u.email_verified_at IS NOT NULL))) THEN
   RAISE EXCEPTION 'staff invitation identity is immutable without exact enrollment proof' USING ERRCODE='55000';END IF;
 END IF;
 IF NEW.accepted_membership_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM eogp.organization_memberships m
  WHERE m.organization_id=NEW.organization_id AND m.id=NEW.accepted_membership_id AND m.user_id=NEW.recipient_user_id) THEN
  RAISE EXCEPTION 'accepted membership must retain the invited identity' USING ERRCODE='23514';END IF;
 RETURN NEW;
END;
$function$;

CREATE FUNCTION eogp.staff_email_enrollment_receipt(p_org uuid,p_invitation uuid,p_actor uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path=pg_catalog,eogp AS $$
 SELECT (eogp.staff_invitation_metadata(i,p_actor)-'canRecover')||jsonb_build_object('canRecover',false,
  'locale',e.locale,'deliveryStatus',e.status,'attemptCount',e.attempt_count,'lastFailureCode',e.last_failure_code)
 FROM eogp.organization_staff_invitations i JOIN eogp.staff_email_enrollments e ON e.organization_id=i.organization_id AND e.invitation_id=i.id
 WHERE i.organization_id=p_org AND i.id=p_invitation;
$$;
CREATE FUNCTION eogp.read_staff_email_enrollments(p_org uuid,p_actor uuid,p_session uuid,p_offset integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE items jsonb;config_id uuid;enabled boolean;
BEGIN
 PERFORM eogp.assert_staff_email_enrollment_issuer(p_org,p_actor,p_session);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid enrollment offset' USING ERRCODE='22023';END IF;
 SELECT revision_id,delivery_enabled INTO config_id,enabled FROM eogp.organization_delivery_config_heads WHERE organization_id=p_org AND channel='email' FOR SHARE;
 SELECT coalesce(jsonb_agg(item ORDER BY issued_at DESC,id DESC),'[]'::jsonb) INTO items FROM (
  SELECT i.id,i.issued_at,eogp.staff_email_enrollment_receipt(p_org,i.id,p_actor)||jsonb_build_object(
   'recipientCiphertext',replace(encode(i.recipient_ciphertext,'base64'),E'\n',''),'recipientFingerprint',i.recipient_fingerprint) item
  FROM eogp.organization_staff_invitations i JOIN eogp.staff_email_enrollments e ON e.organization_id=i.organization_id AND e.invitation_id=i.id
  WHERE i.organization_id=p_org ORDER BY i.issued_at DESC,i.id DESC LIMIT 51 OFFSET p_offset) page;
 PERFORM eogp.assert_staff_email_enrollment_issuer(p_org,p_actor,p_session);
 RETURN jsonb_build_object('organizationId',p_org,'deliveryEnabled',coalesce(enabled,false),'deliveryConfigRevisionId',config_id,
  'invitations',CASE WHEN jsonb_array_length(items)>50 THEN items-50 ELSE items END,
  'nextOffset',CASE WHEN jsonb_array_length(items)>50 AND p_offset<100000 THEN p_offset+50 END);
END;
$$;
CREATE FUNCTION eogp.queue_staff_email_enrollment(p_org uuid,p_actor uuid,p_session uuid,p_hash text,p_nonce text,p_fp text,
 p_cipher bytea,p_email text,p_expires timestamptz,p_replaces uuid,p_locale text,p_base text,p_config uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE i eogp.organization_staff_invitations%ROWTYPE;e eogp.staff_email_enrollments%ROWTYPE;receipt jsonb;config_id uuid;enabled boolean;
BEGIN
 PERFORM eogp.assert_staff_email_enrollment_issuer(p_org,p_actor,p_session);
 IF p_email IS NULL OR length(p_email)>254 OR p_email<>lower(btrim(p_email)) OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  OR p_locale IS NULL OR p_locale NOT IN ('en','bs-BA') OR p_base IS NULL OR p_base NOT LIKE 'https://%' OR length(p_base)>2048 THEN
  RAISE EXCEPTION 'invalid email enrollment' USING ERRCODE='22023';END IF;
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=p_org AND issued_by_membership_id=p_actor AND derivation_nonce=p_nonce FOR UPDATE;
 IF i.id IS NOT NULL THEN
  SELECT * INTO e FROM eogp.staff_email_enrollments WHERE organization_id=p_org AND invitation_id=i.id;
  IF e.invitation_id IS NULL OR ROW(i.token_sha256,i.recipient_fingerprint,i.expires_at,i.replaces_invitation_id,e.locale,e.public_app_base_url,e.delivery_config_revision_id,e.recipient_identity_sha256)
   IS DISTINCT FROM ROW(p_hash,p_fp,date_trunc('milliseconds',p_expires),p_replaces,p_locale,p_base,p_config,encode(sha256(convert_to(p_email,'UTF8')),'hex')) THEN
   RAISE EXCEPTION 'email enrollment issuance meaning changed' USING ERRCODE='55000';END IF;
  PERFORM eogp.assert_staff_email_enrollment_issuer(p_org,p_actor,p_session);
  RETURN eogp.staff_email_enrollment_receipt(p_org,i.id,p_actor);
 END IF;
 -- Replacement is explicitly the same purpose; never attach proof semantics to legacy history.
 IF p_replaces IS NOT NULL AND NOT EXISTS(SELECT 1 FROM eogp.staff_email_enrollments WHERE organization_id=p_org AND invitation_id=p_replaces) THEN
  RAISE EXCEPTION 'email enrollment replacement unavailable' USING ERRCODE='55000';END IF;
 SELECT revision_id,delivery_enabled INTO config_id,enabled FROM eogp.organization_delivery_config_heads WHERE organization_id=p_org AND channel='email' FOR SHARE;
 IF NOT coalesce(enabled,false) OR p_config IS DISTINCT FROM config_id THEN RAISE EXCEPTION 'current enabled email configuration required' USING ERRCODE='55000';END IF;
 receipt:=eogp.issue_staff_membership_invitation(p_org,p_actor,p_hash,p_nonce,p_fp,p_cipher,p_email,p_expires,p_replaces);
 INSERT INTO eogp.staff_email_enrollments(organization_id,invitation_id,recipient_identity_sha256,locale,public_app_base_url,delivery_config_revision_id)
  VALUES(p_org,(receipt->>'invitationId')::uuid,encode(sha256(convert_to(p_email,'UTF8')),'hex'),p_locale,p_base,p_config);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','organization.staff_enrollment.queued','staff_invitation',(receipt->>'invitationId')::uuid,
   jsonb_build_object('locale',p_locale,'deliveryConfigRevisionId',p_config));
 PERFORM eogp.refresh_staff_enrollment_email_queue(p_org);
 PERFORM eogp.assert_staff_email_enrollment_issuer(p_org,p_actor,p_session);
 IF p_expires<=clock_timestamp() THEN RAISE EXCEPTION 'email enrollment expired before queue completed' USING ERRCODE='42501';END IF;
 RETURN eogp.staff_email_enrollment_receipt(p_org,(receipt->>'invitationId')::uuid,p_actor);
END;
$$;

-- Reserved in a separate committed API transaction before lookup or hashing.
-- Pseudonymous per-client and per-proof keys share this bounded rolling window;
-- no raw address, IP, token or credential material is stored.
CREATE FUNCTION eogp.reserve_staff_enrollment_attempt(p_fingerprint text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE n integer;
BEGIN
 IF p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'invalid enrollment attempt binding' USING ERRCODE='22023';END IF;
 DELETE FROM eogp.staff_enrollment_attempt_windows WHERE fingerprint IN
  (SELECT fingerprint FROM eogp.staff_enrollment_attempt_windows WHERE window_started_at<clock_timestamp()-interval '2 minutes' ORDER BY fingerprint LIMIT 100 FOR UPDATE SKIP LOCKED);
 INSERT INTO eogp.staff_enrollment_attempt_windows(fingerprint,window_started_at,attempts) VALUES(p_fingerprint,clock_timestamp(),1)
 ON CONFLICT(fingerprint) DO UPDATE SET window_started_at=CASE WHEN staff_enrollment_attempt_windows.window_started_at<=clock_timestamp()-interval '1 minute' THEN clock_timestamp() ELSE staff_enrollment_attempt_windows.window_started_at END,
  attempts=CASE WHEN staff_enrollment_attempt_windows.window_started_at<=clock_timestamp()-interval '1 minute' THEN 1 ELSE least(61,staff_enrollment_attempt_windows.attempts+1) END RETURNING attempts INTO n;
 RETURN n<=60;
END;
$$;
CREATE FUNCTION eogp.staff_email_enrollment_review_hash(i eogp.organization_staff_invitations,p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('email-proven-staff-enrollment-v1',i.id,i.organization_id,p_name,i.token_sha256,
  i.recipient_fingerprint,extract(epoch FROM i.expires_at),i.issued_by_membership_id)::text,'UTF8')),'hex');
$$;
CREATE FUNCTION eogp.review_staff_email_enrollment(p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE org uuid;inv uuid;i eogp.organization_staff_invitations%ROWTYPE;e eogp.staff_email_enrollments%ROWTYPE;org_name text;
BEGIN
 SELECT organization_id,invitation_id INTO org,inv FROM eogp.staff_invitation_token_lookup WHERE token_sha256=p_hash;
 IF org IS NULL THEN RAISE EXCEPTION 'email enrollment unavailable' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||org::text,0));
 PERFORM set_config('app.organization_id',org::text,true);
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=org AND id=inv FOR SHARE;
 SELECT * INTO e FROM eogp.staff_email_enrollments WHERE organization_id=org AND invitation_id=inv FOR SHARE;
 IF e.invitation_id IS NULL OR i.revoked_at IS NOT NULL OR i.accepted_at IS NOT NULL THEN RAISE EXCEPTION 'email enrollment unavailable' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_staff_invitation_issuer(org,i.issued_by_membership_id);
 SELECT name INTO org_name FROM eogp.organizations WHERE id=org AND status='active';
 IF org_name IS NULL OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'email enrollment unavailable' USING ERRCODE='42501';END IF;
 -- No global-account existence/status projection, even to the proof holder.
 RETURN jsonb_build_object('organizationId',org,'invitationId',inv,'organizationName',org_name,'expiresAt',i.expires_at,'locale',e.locale,
  'reviewFingerprint',eogp.staff_email_enrollment_review_hash(i,org_name),'recipientCiphertext',replace(encode(i.recipient_ciphertext,'base64'),E'\n',''),
  'recipientFingerprint',i.recipient_fingerprint,'recipientIdentitySha256',e.recipient_identity_sha256);
END;
$$;
CREATE FUNCTION eogp.accept_staff_email_enrollment(p_hash text,p_review text,p_nonce text,p_intent text,
 p_email text,p_display text,p_password_hash text,p_source_org uuid DEFAULT NULL,p_actor uuid DEFAULT NULL,p_session uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE org uuid;inv uuid;lock_org uuid;i eogp.organization_staff_invitations%ROWTYPE;e eogp.staff_email_enrollments%ROWTYPE;
 target_user uuid;new_member uuid;org_name text;created_user boolean:=false;result jsonb;actual_user uuid;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR p_review IS NULL OR p_review !~ '^[a-f0-9]{64}$'
  OR p_intent IS NULL OR p_intent !~ '^[a-f0-9]{64}$' OR coalesce(length(p_nonce),0) NOT BETWEEN 8 AND 200 OR p_nonce ~ '[[:cntrl:]]'
  OR p_email IS NULL OR p_email<>lower(btrim(p_email)) OR length(p_email)>254
  OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'invalid email enrollment acceptance' USING ERRCODE='22023';END IF;
 SELECT organization_id,invitation_id INTO org,inv FROM eogp.staff_invitation_token_lookup WHERE token_sha256=p_hash;
 IF org IS NULL THEN RAISE EXCEPTION 'email enrollment unavailable' USING ERRCODE='42501';END IF;
 FOR lock_org IN SELECT DISTINCT id FROM unnest(ARRAY[org,p_source_org]) id WHERE id IS NOT NULL ORDER BY id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||lock_org::text,0));END LOOP;
 IF p_source_org IS NOT NULL THEN actual_user:=eogp.assert_staff_invitation_recipient_session(p_source_org,p_actor,p_session);
 ELSIF p_actor IS NOT NULL OR p_session IS NOT NULL THEN RAISE EXCEPTION 'invalid enrollment session' USING ERRCODE='42501';END IF;
 PERFORM set_config('app.organization_id',org::text,true);
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=org AND id=inv FOR UPDATE;
 SELECT * INTO e FROM eogp.staff_email_enrollments WHERE organization_id=org AND invitation_id=inv FOR UPDATE;
 IF e.invitation_id IS NULL OR i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp()
  OR e.recipient_identity_sha256 IS DISTINCT FROM encode(sha256(convert_to(p_email,'UTF8')),'hex') THEN RAISE EXCEPTION 'email enrollment unavailable' USING ERRCODE='42501';END IF;
 IF i.accepted_at IS NOT NULL THEN
  IF i.acceptance_nonce IS DISTINCT FROM p_nonce OR i.accepted_review_sha256 IS DISTINCT FROM p_review OR e.acceptance_intent_sha256 IS DISTINCT FROM p_intent
   OR (p_source_org IS NOT NULL AND actual_user IS DISTINCT FROM e.accepted_user_id) OR (p_source_org IS NULL AND NOT e.created_account) THEN
   RAISE EXCEPTION 'email enrollment acceptance meaning changed' USING ERRCODE='55000';END IF;
  IF p_source_org IS NOT NULL THEN
   PERFORM set_config('app.organization_id',p_source_org::text,true);
   PERFORM eogp.assert_staff_invitation_recipient_session(p_source_org,p_actor,p_session);
   PERFORM set_config('app.organization_id',org::text,true);
  END IF;
  RETURN (eogp.staff_invitation_acceptance_receipt(i)-'_tokenSha256'-'_reviewFingerprint'-'_acceptanceNonce')||jsonb_build_object('createdAccount',e.created_account);
 END IF;
 PERFORM eogp.assert_staff_invitation_issuer(org,i.issued_by_membership_id);
 SELECT name INTO org_name FROM eogp.organizations WHERE id=org AND status='active';
 IF org_name IS NULL OR p_review IS DISTINCT FROM eogp.staff_email_enrollment_review_hash(i,org_name) THEN RAISE EXCEPTION 'email enrollment review changed' USING ERRCODE='P2501';END IF;
 -- Valid proof precedes the global identity lock and any account reservation.
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:staff-enrollment-identity:'||e.recipient_identity_sha256,0));
 SELECT id INTO target_user FROM eogp.users WHERE lower(email)=p_email FOR SHARE;
 IF p_source_org IS NULL THEN
  IF target_user IS NOT NULL OR i.recipient_user_id IS NOT NULL THEN RAISE EXCEPTION 'sign in with your existing account or contact the installation administrator' USING ERRCODE='P2561';END IF;
  IF p_display IS NULL OR length(btrim(p_display)) NOT BETWEEN 1 AND 250 OR p_display ~ '[[:cntrl:]]'
   OR p_password_hash IS NULL OR length(p_password_hash)>512 OR p_password_hash NOT LIKE '$argon2id$%' THEN RAISE EXCEPTION 'invalid enrollment credentials' USING ERRCODE='22023';END IF;
  INSERT INTO eogp.users(email,display_name,password_hash,status,is_platform_admin,email_verified_at)
   VALUES(p_email,btrim(p_display),p_password_hash,'active',false,clock_timestamp()) RETURNING id INTO target_user;
  created_user:=true;
 ELSE
  IF target_user IS NULL OR target_user IS DISTINCT FROM actual_user OR (i.recipient_user_id IS NOT NULL AND i.recipient_user_id IS DISTINCT FROM actual_user)
   OR NOT EXISTS(SELECT 1 FROM eogp.users WHERE id=target_user AND status='active') THEN RAISE EXCEPTION 'email enrollment unavailable' USING ERRCODE='42501';END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM eogp.organization_memberships WHERE organization_id=org AND user_id=target_user) THEN
  RAISE EXCEPTION 'review existing organization membership separately' USING ERRCODE='55000';END IF;
 INSERT INTO eogp.organization_memberships(organization_id,user_id,status,joined_at) VALUES(org,target_user,'active',clock_timestamp()) RETURNING id INTO new_member;
 UPDATE eogp.staff_email_enrollments SET accepted_user_id=target_user,acceptance_intent_sha256=p_intent,created_account=created_user WHERE organization_id=org AND invitation_id=inv;
 UPDATE eogp.organization_staff_invitations SET recipient_user_id=target_user,accepted_at=clock_timestamp(),accepted_membership_id=new_member,
  accepted_organization_name=org_name,acceptance_nonce=p_nonce,accepted_review_sha256=p_review WHERE organization_id=org AND id=inv RETURNING * INTO i;
 -- The proven recipient accepts their own membership, as in ADR0066.
 -- This records identity/consent, never a fictitious prior staff session or a
 -- booking capability. The existing deferred audit membership FK still applies.
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(org,org,new_member,'membership','organization.staff_enrollment.accepted','staff_invitation',inv,
   jsonb_build_object('membershipId',new_member,'createdAccount',created_user,'reviewFingerprint',p_review,
    'authenticationMethod',CASE WHEN created_user THEN 'email_control_proof' ELSE 'existing_staff_session_and_email_proof' END));
 IF p_source_org IS NOT NULL THEN
  PERFORM set_config('app.organization_id',p_source_org::text,true);
  PERFORM eogp.assert_staff_invitation_recipient_session(p_source_org,p_actor,p_session);
  PERFORM set_config('app.organization_id',org::text,true);
 END IF;
 PERFORM eogp.assert_staff_invitation_issuer(org,i.issued_by_membership_id);
 IF i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'email enrollment expired before acceptance completed' USING ERRCODE='42501';END IF;
 result:=(eogp.staff_invitation_acceptance_receipt(i)-'_tokenSha256'-'_reviewFingerprint'-'_acceptanceNonce')||jsonb_build_object('createdAccount',created_user);
 RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION eogp.assert_staff_email_enrollment_issuer(uuid,uuid,uuid),eogp.staff_email_enrollment_receipt(uuid,uuid,uuid),
 eogp.staff_email_enrollment_review_hash(eogp.organization_staff_invitations,text),
 eogp.read_staff_email_enrollments(uuid,uuid,uuid,integer),
 eogp.queue_staff_email_enrollment(uuid,uuid,uuid,text,text,text,bytea,text,timestamptz,uuid,text,text,uuid),
 eogp.reserve_staff_enrollment_attempt(text),eogp.review_staff_email_enrollment(text),
 eogp.accept_staff_email_enrollment(text,text,text,text,text,text,text,uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_staff_email_enrollments(uuid,uuid,uuid,integer),
 eogp.queue_staff_email_enrollment(uuid,uuid,uuid,text,text,text,bytea,text,timestamptz,uuid,text,text,uuid),
 eogp.reserve_staff_enrollment_attempt(text),eogp.review_staff_email_enrollment(text),
 eogp.accept_staff_email_enrollment(text,text,text,text,text,text,text,uuid,uuid,uuid) TO eventor_runtime;

CREATE FUNCTION eogp.discover_pending_staff_enrollment_email_tenants() RETURNS TABLE(organization_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF session_user<>'eventor_worker' THEN RAISE EXCEPTION 'enrollment discovery requires worker' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT q.organization_id FROM eogp.staff_enrollment_email_tenant_queue q WHERE q.available_at<=clock_timestamp() ORDER BY q.available_at,q.organization_id LIMIT 1000;
END;
$$;
CREATE FUNCTION eogp.assert_staff_enrollment_email_worker(p_org uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF session_user<>'eventor_worker' OR eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'enrollment delivery requires worker and tenant context' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
END;
$$;
CREATE FUNCTION eogp.claim_staff_enrollment_email(p_org uuid)
RETURNS TABLE(invitation_id uuid,attempt_id uuid,recipient_ciphertext bytea,credentials_ciphertext bytea,smtp_settings jsonb,message_facts jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE e eogp.staff_email_enrollments%ROWTYPE;i eogp.organization_staff_invitations%ROWTYPE;attempt uuid;until_time timestamptz;reason text;
 config_id uuid;enabled boolean;org_name text;n integer;service uuid;
BEGIN
 PERFORM eogp.assert_staff_enrollment_email_worker(p_org);
 INSERT INTO eogp.service_principals(organization_id,code,display_name,purpose) VALUES(p_org,'staff-enrollment-email-worker','Staff enrollment email worker','Deliver explicitly requested staff enrollment email') ON CONFLICT(organization_id,code) DO NOTHING;
 SELECT id INTO STRICT service FROM eogp.service_principals WHERE organization_id=p_org AND code='staff-enrollment-email-worker';
 FOR e IN SELECT * FROM eogp.staff_email_enrollments WHERE organization_id=p_org AND status='sending' AND lease_expires_at<=clock_timestamp()
  ORDER BY lease_expires_at,staff_email_enrollments.invitation_id LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
  INSERT INTO eogp.staff_enrollment_email_results(organization_id,invitation_id,attempt_id,outcome,failure_code)
   VALUES(p_org,e.invitation_id,e.active_attempt_id,'uncertain','DELIVERY_LEASE_EXPIRED');
  UPDATE eogp.staff_email_enrollments SET status='uncertain',active_attempt_id=NULL,lease_expires_at=NULL,last_failure_code='DELIVERY_LEASE_EXPIRED',updated_at=clock_timestamp()
   WHERE organization_id=p_org AND staff_email_enrollments.invitation_id=e.invitation_id;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_service_principal_id,actor_kind,action,aggregate_type,aggregate_id,reason_code,safe_metadata)
   VALUES(p_org,p_org,service,'service_principal','organization.staff_enrollment.email_result','staff_invitation',e.invitation_id,'DELIVERY_LEASE_EXPIRED',
    jsonb_build_object('attemptId',e.active_attempt_id,'outcome','uncertain','retryScheduled',false));
 END LOOP;
 FOR n IN 1..100 LOOP
  SELECT * INTO e FROM eogp.staff_email_enrollments WHERE organization_id=p_org AND status='queued' AND next_attempt_at<=clock_timestamp() AND attempt_count<5
   ORDER BY next_attempt_at,created_at,staff_email_enrollments.invitation_id LIMIT 1 FOR UPDATE SKIP LOCKED;
  EXIT WHEN NOT FOUND;
  SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=p_org AND id=e.invitation_id FOR SHARE;
  SELECT revision_id,delivery_enabled INTO config_id,enabled FROM eogp.organization_delivery_config_heads WHERE organization_id=p_org AND channel='email' FOR SHARE;
  reason:=CASE WHEN i.revoked_at IS NOT NULL OR i.accepted_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN 'ENROLLMENT_UNAVAILABLE'
   WHEN NOT coalesce(enabled,false) THEN 'SMTP_DELIVERY_DISABLED' WHEN config_id IS DISTINCT FROM e.delivery_config_revision_id THEN 'SMTP_CONFIGURATION_CHANGED' END;
  IF reason IS NULL THEN
   BEGIN PERFORM eogp.assert_staff_invitation_issuer(p_org,i.issued_by_membership_id);
   EXCEPTION WHEN insufficient_privilege THEN reason:='ENROLLMENT_UNAVAILABLE';END;
  END IF;
  SELECT name INTO org_name FROM eogp.organizations WHERE id=p_org AND status='active';
  IF reason IS NOT NULL OR org_name IS NULL THEN
   UPDATE eogp.staff_email_enrollments SET status=CASE WHEN reason='ENROLLMENT_UNAVAILABLE' OR org_name IS NULL THEN 'cancelled' ELSE 'failed' END,
    last_failure_code=coalesce(reason,'ENROLLMENT_UNAVAILABLE'),updated_at=clock_timestamp() WHERE organization_id=p_org AND staff_email_enrollments.invitation_id=e.invitation_id;
   INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_service_principal_id,actor_kind,action,aggregate_type,aggregate_id,reason_code)
    VALUES(p_org,p_org,service,'service_principal','organization.staff_enrollment.email_blocked','staff_invitation',e.invitation_id,coalesce(reason,'ENROLLMENT_UNAVAILABLE'));
   CONTINUE;
  END IF;
  attempt:=gen_random_uuid();until_time:=least(i.expires_at,clock_timestamp()+interval '5 minutes');
  INSERT INTO eogp.staff_enrollment_email_attempts(id,organization_id,invitation_id,attempt_number,lease_expires_at) VALUES(attempt,p_org,e.invitation_id,e.attempt_count+1,until_time);
  UPDATE eogp.staff_email_enrollments SET status='sending',active_attempt_id=attempt,lease_expires_at=until_time,attempt_count=attempt_count+1,updated_at=clock_timestamp()
   WHERE organization_id=p_org AND staff_email_enrollments.invitation_id=e.invitation_id;
  PERFORM eogp.refresh_staff_enrollment_email_queue(p_org);
  RETURN QUERY SELECT e.invitation_id,attempt,i.recipient_ciphertext,c.credentials_ciphertext,c.settings,
   jsonb_build_object('organizationId',p_org,'membershipId',i.issued_by_membership_id,'nonce',i.derivation_nonce,'expiresAt',i.expires_at,
    'recipientFingerprint',i.recipient_fingerprint,'replacesInvitationId',i.replaces_invitation_id,'tokenSha256',i.token_sha256,
    'locale',e.locale,'publicAppBaseUrl',e.public_app_base_url,'organizationName',org_name)
   FROM eogp.organization_delivery_config_revisions c WHERE c.organization_id=p_org AND c.id=e.delivery_config_revision_id;
  RETURN;
 END LOOP;
 PERFORM eogp.refresh_staff_enrollment_email_queue(p_org);
END;
$$;
CREATE FUNCTION eogp.assert_staff_enrollment_email_submission(p_org uuid,p_invitation uuid,p_attempt uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE e eogp.staff_email_enrollments%ROWTYPE;i eogp.organization_staff_invitations%ROWTYPE;
BEGIN
 PERFORM eogp.assert_staff_enrollment_email_worker(p_org);
 SELECT * INTO e FROM eogp.staff_email_enrollments WHERE organization_id=p_org AND invitation_id=p_invitation FOR SHARE;
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=p_org AND id=p_invitation FOR SHARE;
 PERFORM eogp.assert_staff_invitation_issuer(p_org,i.issued_by_membership_id);
 PERFORM 1 FROM eogp.organization_delivery_config_heads WHERE organization_id=p_org AND channel='email' AND delivery_enabled AND revision_id=e.delivery_config_revision_id FOR SHARE;
 IF NOT FOUND OR e.status IS DISTINCT FROM 'sending' OR e.active_attempt_id IS DISTINCT FROM p_attempt OR e.lease_expires_at<=clock_timestamp()
  OR i.revoked_at IS NOT NULL OR i.accepted_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'email enrollment submission unavailable' USING ERRCODE='42501';END IF;
END;
$$;
CREATE FUNCTION eogp.complete_staff_enrollment_email(p_org uuid,p_invitation uuid,p_attempt uuid,p_outcome text,p_failure text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE e eogp.staff_email_enrollments%ROWTYPE;retry boolean;service uuid;
BEGIN
 PERFORM eogp.assert_staff_enrollment_email_worker(p_org);
 IF p_outcome IS NULL OR p_outcome NOT IN ('submitted','failed','uncertain') OR p_attempt IS NULL
  OR (p_failure IS NOT NULL AND p_failure NOT IN ('SMTP_CONNECTION','SMTP_TIMEOUT','SMTP_4XX','SMTP_5XX','SMTP_TLS','SMTP_TEMPLATE_INVALID',
   'CONTACT_CIPHERTEXT_INVALID','DELIVERY_CREDENTIALS_INVALID','SMTP_UNKNOWN','ENROLLMENT_UNAVAILABLE','PROOF_KEY_CHANGED','PUBLIC_ADDRESS_CHANGED')) THEN
  RAISE EXCEPTION 'invalid enrollment delivery result' USING ERRCODE='22023';END IF;
 SELECT * INTO e FROM eogp.staff_email_enrollments WHERE organization_id=p_org AND invitation_id=p_invitation FOR UPDATE;
 IF e.invitation_id IS NULL OR e.status<>'sending' OR e.active_attempt_id IS DISTINCT FROM p_attempt THEN
  RAISE EXCEPTION 'enrollment delivery attempt is no longer current' USING ERRCODE='55000';END IF;
 IF e.lease_expires_at<=clock_timestamp() THEN p_outcome:='uncertain';p_failure:='SMTP_UNKNOWN';END IF;
 IF p_outcome='submitted' THEN p_failure:=NULL;ELSE p_failure:=coalesce(p_failure,'SMTP_UNKNOWN');END IF;
 retry:=p_outcome='failed' AND p_failure IN ('SMTP_CONNECTION','SMTP_TIMEOUT','SMTP_4XX') AND e.attempt_count<5;
 INSERT INTO eogp.staff_enrollment_email_results(organization_id,invitation_id,attempt_id,outcome,failure_code) VALUES(p_org,p_invitation,p_attempt,p_outcome,p_failure);
 UPDATE eogp.staff_email_enrollments SET status=CASE WHEN retry THEN 'queued' ELSE p_outcome END,active_attempt_id=NULL,lease_expires_at=NULL,
  next_attempt_at=CASE WHEN retry THEN clock_timestamp()+make_interval(secs=>least(3600,60*(2^(e.attempt_count-1))::integer)) ELSE next_attempt_at END,
  last_failure_code=p_failure,updated_at=clock_timestamp() WHERE organization_id=p_org AND invitation_id=p_invitation;
 INSERT INTO eogp.service_principals(organization_id,code,display_name,purpose) VALUES(p_org,'staff-enrollment-email-worker','Staff enrollment email worker','Deliver explicitly requested staff enrollment email') ON CONFLICT(organization_id,code) DO NOTHING;
 SELECT id INTO STRICT service FROM eogp.service_principals WHERE organization_id=p_org AND code='staff-enrollment-email-worker';
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_service_principal_id,actor_kind,action,aggregate_type,aggregate_id,reason_code,safe_metadata)
  VALUES(p_org,p_org,service,'service_principal','organization.staff_enrollment.email_result','staff_invitation',p_invitation,p_failure,
   jsonb_build_object('attemptId',p_attempt,'outcome',p_outcome,'retryScheduled',retry));
 PERFORM eogp.refresh_staff_enrollment_email_queue(p_org);
 RETURN jsonb_build_object('retryScheduled',retry,'outcome',p_outcome);
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_staff_enrollment_email_worker(uuid),eogp.discover_pending_staff_enrollment_email_tenants(),
 eogp.claim_staff_enrollment_email(uuid),eogp.assert_staff_enrollment_email_submission(uuid,uuid,uuid),eogp.complete_staff_enrollment_email(uuid,uuid,uuid,text,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.discover_pending_staff_enrollment_email_tenants(),eogp.claim_staff_enrollment_email(uuid),
 eogp.assert_staff_enrollment_email_submission(uuid,uuid,uuid),eogp.complete_staff_enrollment_email(uuid,uuid,uuid,text,text) TO eventor_worker;

-- Server-only material for exact registration retries, including after an
-- uncertain successful response. No account availability is projected.
CREATE FUNCTION eogp.read_staff_enrollment_registration_material(p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE org uuid;inv uuid;i eogp.organization_staff_invitations%ROWTYPE;e eogp.staff_email_enrollments%ROWTYPE;name text;
BEGIN
 SELECT organization_id,invitation_id INTO org,inv FROM eogp.staff_invitation_token_lookup WHERE token_sha256=p_hash;
 IF org IS NULL THEN RAISE EXCEPTION 'email enrollment unavailable' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||org::text,0));
 PERFORM set_config('app.organization_id',org::text,true);
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=org AND id=inv FOR SHARE;
 SELECT * INTO e FROM eogp.staff_email_enrollments WHERE organization_id=org AND invitation_id=inv FOR SHARE;
 IF e.invitation_id IS NULL OR i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'email enrollment unavailable' USING ERRCODE='42501';END IF;
 IF i.accepted_at IS NULL THEN
  PERFORM eogp.assert_staff_invitation_issuer(org,i.issued_by_membership_id);
  SELECT o.name INTO name FROM eogp.organizations o WHERE id=org AND status='active';
 ELSE name:=i.accepted_organization_name;END IF;
 IF name IS NULL OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'email enrollment unavailable' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('organizationId',org,'invitationId',inv,'organizationName',name,'expiresAt',i.expires_at,'locale',e.locale,
  'reviewFingerprint',coalesce(i.accepted_review_sha256,eogp.staff_email_enrollment_review_hash(i,name)),
  'recipientCiphertext',replace(encode(i.recipient_ciphertext,'base64'),E'\n',''),'recipientFingerprint',i.recipient_fingerprint,'recipientIdentitySha256',e.recipient_identity_sha256);
END;
$$;
REVOKE ALL ON FUNCTION eogp.read_staff_enrollment_registration_material(text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_staff_enrollment_registration_material(text) TO eventor_runtime;
