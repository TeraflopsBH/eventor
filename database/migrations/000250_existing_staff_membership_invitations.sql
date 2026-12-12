-- Working ADR0066 implementation: existing staff identities only. Never
-- provision accounts, replace memberships, grant roles or assert verification.
CREATE TABLE eogp.organization_staff_invitations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES eogp.organizations(id),
 recipient_user_id uuid REFERENCES eogp.users(id),
 recipient_fingerprint text NOT NULL CHECK(recipient_fingerprint ~ '^[0-9a-f]{64}$'),
 recipient_ciphertext bytea NOT NULL CHECK(octet_length(recipient_ciphertext) BETWEEN 33 AND 2048
  AND substring(recipient_ciphertext FROM 1 FOR 4)=convert_to('ECP1','UTF8')),
 token_sha256 text NOT NULL UNIQUE CHECK(token_sha256 ~ '^[0-9a-f]{64}$'),
 derivation_nonce text NOT NULL CHECK(length(derivation_nonce) BETWEEN 8 AND 200 AND derivation_nonce !~ '[[:cntrl:]]'),
 issued_by_membership_id uuid NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at)),
 replaces_invitation_id uuid,
 revoked_at timestamptz,
 revoked_by_membership_id uuid,
 accepted_at timestamptz,
 accepted_membership_id uuid,
 accepted_organization_name text,
 acceptance_nonce text,
 accepted_review_sha256 text,
 UNIQUE(organization_id,id),
 UNIQUE(organization_id,issued_by_membership_id,derivation_nonce),
 FOREIGN KEY(organization_id,issued_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,revoked_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,accepted_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,replaces_invitation_id) REFERENCES eogp.organization_staff_invitations(organization_id,id),
 CHECK(expires_at>issued_at),
 CHECK(replaces_invitation_id IS DISTINCT FROM id),
 CHECK((revoked_at IS NULL)=(revoked_by_membership_id IS NULL)),
 CHECK(revoked_at IS NULL OR (isfinite(revoked_at) AND revoked_at>=issued_at AND accepted_at IS NULL)),
 CHECK((accepted_at IS NULL AND accepted_membership_id IS NULL AND accepted_organization_name IS NULL AND acceptance_nonce IS NULL AND accepted_review_sha256 IS NULL)
  OR (accepted_at IS NOT NULL AND isfinite(accepted_at) AND accepted_at>=issued_at AND accepted_membership_id IS NOT NULL
   AND accepted_at<expires_at AND recipient_user_id IS NOT NULL AND accepted_organization_name IS NOT NULL
   AND length(btrim(accepted_organization_name))>0 AND acceptance_nonce IS NOT NULL AND accepted_review_sha256 IS NOT NULL
   AND length(acceptance_nonce) BETWEEN 8 AND 200 AND acceptance_nonce !~ '[[:cntrl:]]'
   AND accepted_review_sha256 ~ '^[0-9a-f]{64}$' AND revoked_at IS NULL))
);
CREATE UNIQUE INDEX organization_staff_invitations_pending_address ON eogp.organization_staff_invitations(organization_id,recipient_fingerprint)
 WHERE accepted_at IS NULL AND revoked_at IS NULL;
-- Do not make issuance outcomes depend on private identity alias history.
-- Different authored addresses may capture the same user; acceptance is still
-- serialized by source/target locks and the canonical membership unique key.
ALTER TABLE eogp.organization_staff_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.organization_staff_invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY organization_staff_invitations_tenant ON eogp.organization_staff_invitations
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.organization_staff_invitations FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Exact purpose-bound lookup only; no contact, identity or tenant directory.
CREATE TABLE eogp.staff_invitation_token_lookup (
 token_sha256 text PRIMARY KEY CHECK(token_sha256 ~ '^[0-9a-f]{64}$'),
 organization_id uuid NOT NULL,
 invitation_id uuid NOT NULL,
 UNIQUE(organization_id,invitation_id),
 FOREIGN KEY(organization_id,invitation_id) REFERENCES eogp.organization_staff_invitations(organization_id,id)
);
REVOKE ALL ON eogp.staff_invitation_token_lookup FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.guard_staff_invitation_identity() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'staff invitation history is retained' USING ERRCODE='55000';END IF;
 IF TG_OP='UPDATE' AND (ROW(NEW.id,NEW.organization_id,NEW.recipient_user_id,NEW.recipient_fingerprint,NEW.recipient_ciphertext,
   NEW.token_sha256,NEW.derivation_nonce,NEW.issued_by_membership_id,NEW.issued_at,NEW.expires_at,NEW.replaces_invitation_id)
  IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.recipient_user_id,OLD.recipient_fingerprint,OLD.recipient_ciphertext,
   OLD.token_sha256,OLD.derivation_nonce,OLD.issued_by_membership_id,OLD.issued_at,OLD.expires_at,OLD.replaces_invitation_id)
  OR ((OLD.accepted_at IS NOT NULL OR OLD.revoked_at IS NOT NULL) AND NEW IS DISTINCT FROM OLD)) THEN
  RAISE EXCEPTION 'staff invitation identity and terminal history are immutable' USING ERRCODE='55000';END IF;
 IF NEW.accepted_membership_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM eogp.organization_memberships m
  WHERE m.organization_id=NEW.organization_id AND m.id=NEW.accepted_membership_id AND m.user_id=NEW.recipient_user_id) THEN
  RAISE EXCEPTION 'accepted membership must retain the invited identity' USING ERRCODE='23514';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER organization_staff_invitation_identity BEFORE INSERT OR UPDATE OR DELETE ON eogp.organization_staff_invitations
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_staff_invitation_identity();
CREATE FUNCTION eogp.index_staff_invitation_token() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,eogp AS $function$
BEGIN
 INSERT INTO eogp.staff_invitation_token_lookup(token_sha256,organization_id,invitation_id) VALUES(NEW.token_sha256,NEW.organization_id,NEW.id);
 RETURN NEW;
END;
$function$;
CREATE TRIGGER organization_staff_invitation_index AFTER INSERT ON eogp.organization_staff_invitations
 FOR EACH ROW EXECUTE FUNCTION eogp.index_staff_invitation_token();
CREATE FUNCTION eogp.guard_staff_invitation_lookup() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'staff invitation lookup identity is immutable' USING ERRCODE='55000';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.organization_staff_invitations i WHERE i.organization_id=NEW.organization_id
  AND i.id=NEW.invitation_id AND i.token_sha256=NEW.token_sha256) THEN
  RAISE EXCEPTION 'staff invitation lookup requires its exact source' USING ERRCODE='23514';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER staff_invitation_lookup_identity BEFORE INSERT OR UPDATE OR DELETE ON eogp.staff_invitation_token_lookup
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_staff_invitation_lookup();

-- Private issuer-validity predicate. It never makes the recipient an issuer.
-- Public management commands additionally bind the actual staff actor context.
CREATE FUNCTION eogp.assert_staff_invitation_issuer(p_org uuid,p_issuer uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'staff invitation context mismatch' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.organizations WHERE id=p_org AND status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'staff invitation organization unavailable' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
  WHERE m.organization_id=p_org AND m.id=p_issuer AND m.status='active' AND u.status='active' FOR SHARE OF m,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'current invitation issuer required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_issuer AND g.scope_kind='organization' AND g.revoked_at IS NULL
   AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code='organization.manage' FOR SHARE OF g,rp;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=p_org AND g.membership_id=p_issuer
   AND g.scope_kind='organization' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
   AND rp.permission_code='organization.manage') THEN RAISE EXCEPTION 'current invitation management authority required' USING ERRCODE='42501';END IF;
END;
$function$;
CREATE FUNCTION eogp.staff_invitation_metadata(i eogp.organization_staff_invitations,p_actor uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path=pg_catalog,eogp AS $function$
 SELECT jsonb_build_object('invitationId',i.id,'organizationId',i.organization_id,'issuedAt',i.issued_at,'expiresAt',i.expires_at,
  'revokedAt',i.revoked_at,'acceptedAt',i.accepted_at,'acceptedMembershipId',i.accepted_membership_id,
  'canRecover',i.issued_by_membership_id=p_actor AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at>clock_timestamp(),
  'canRevoke',i.revoked_at IS NULL AND i.accepted_at IS NULL,'canReplace',i.accepted_at IS NULL);
$function$;

CREATE FUNCTION eogp.issue_staff_membership_invitation(p_org uuid,p_actor uuid,p_hash text,p_nonce text,p_recipient_fingerprint text,
 p_recipient_ciphertext bytea,p_email text,p_expires timestamptz,p_replaces uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.organization_staff_invitations%ROWTYPE; old_i eogp.organization_staff_invitations%ROWTYPE; target_user uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 p_expires:=date_trunc('milliseconds',p_expires);
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_recipient_fingerprint IS NULL OR p_recipient_fingerprint !~ '^[0-9a-f]{64}$'
  OR coalesce(length(p_nonce),0) NOT BETWEEN 8 AND 200 OR p_nonce ~ '[[:cntrl:]]'
  OR p_recipient_ciphertext IS NULL OR octet_length(p_recipient_ciphertext) NOT BETWEEN 33 AND 2048
  OR substring(p_recipient_ciphertext FROM 1 FOR 4)<>convert_to('ECP1','UTF8')
  OR p_email IS NULL OR p_email<>lower(btrim(p_email)) OR length(p_email) NOT BETWEEN 3 AND 320 OR p_email ~ '[[:cntrl:]]'
  OR p_expires IS NULL OR NOT isfinite(p_expires) THEN RAISE EXCEPTION 'invalid staff invitation' USING ERRCODE='22023';END IF;
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=p_org AND issued_by_membership_id=p_actor AND derivation_nonce=p_nonce FOR UPDATE;
 IF i.id IS NOT NULL THEN
  IF ROW(i.token_sha256,i.recipient_fingerprint,i.expires_at,i.replaces_invitation_id)
   IS DISTINCT FROM ROW(p_hash,p_recipient_fingerprint,p_expires,p_replaces) THEN
   RAISE EXCEPTION 'staff invitation issuance meaning changed' USING ERRCODE='55000';END IF;
  IF i.revoked_at IS NOT NULL OR i.accepted_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN
   RAISE EXCEPTION 'staff invitation link is no longer available' USING ERRCODE='55000';END IF;
  PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
  RETURN eogp.staff_invitation_metadata(i,p_actor);
 END IF;
 IF p_replaces IS NOT NULL THEN
  SELECT * INTO old_i FROM eogp.organization_staff_invitations WHERE organization_id=p_org AND id=p_replaces FOR UPDATE;
  IF old_i.id IS NULL THEN RAISE EXCEPTION 'staff invitation not found' USING ERRCODE='P0002';END IF;
  IF old_i.accepted_at IS NOT NULL OR old_i.recipient_fingerprint IS DISTINCT FROM p_recipient_fingerprint THEN
   RAISE EXCEPTION 'replacement must retain the unaccepted recipient' USING ERRCODE='55000';END IF;
  target_user:=old_i.recipient_user_id;
  IF old_i.revoked_at IS NULL THEN
   UPDATE eogp.organization_staff_invitations SET revoked_at=clock_timestamp(),revoked_by_membership_id=p_actor WHERE organization_id=p_org AND id=p_replaces;
   INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
    VALUES(p_org,p_org,p_actor,'membership','organization.staff_invitation.replaced','staff_invitation',p_replaces);
  END IF;
 ELSE
  -- Never return this lookup result to the issuer or retarget it on nonce replay.
  SELECT id INTO target_user FROM eogp.users WHERE lower(email)=p_email AND status='active' FOR SHARE;
 END IF;
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 IF p_expires<=clock_timestamp() THEN RAISE EXCEPTION 'a future staff invitation expiry is required' USING ERRCODE='22023';END IF;
 INSERT INTO eogp.organization_staff_invitations(organization_id,recipient_user_id,recipient_fingerprint,recipient_ciphertext,token_sha256,
  derivation_nonce,issued_by_membership_id,expires_at,replaces_invitation_id)
  VALUES(p_org,target_user,p_recipient_fingerprint,p_recipient_ciphertext,p_hash,p_nonce,p_actor,p_expires,p_replaces) RETURNING * INTO i;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','organization.staff_invitation.issued','staff_invitation',i.id,
   jsonb_build_object('expiresAt',i.expires_at,'replacesInvitationId',p_replaces));
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 IF p_expires<=clock_timestamp() THEN RAISE EXCEPTION 'staff invitation expired before issuance completed' USING ERRCODE='55000';END IF;
 RETURN eogp.staff_invitation_metadata(i,p_actor);
END;
$function$;

REVOKE ALL ON FUNCTION eogp.guard_staff_invitation_identity(),eogp.index_staff_invitation_token(),eogp.guard_staff_invitation_lookup(),
 eogp.assert_staff_invitation_issuer(uuid,uuid),eogp.staff_invitation_metadata(eogp.organization_staff_invitations,uuid),
 eogp.issue_staff_membership_invitation(uuid,uuid,text,text,text,bytea,text,timestamptz,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.issue_staff_membership_invitation(uuid,uuid,text,text,text,bytea,text,timestamptz,uuid) TO eventor_runtime;

CREATE FUNCTION eogp.read_staff_membership_invitations(p_org uuid,p_actor uuid,p_offset integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE items jsonb;
BEGIN
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid invitation offset' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(item ORDER BY issued_at DESC,id DESC),'[]'::jsonb) INTO items FROM (
  SELECT i.id,i.issued_at,eogp.staff_invitation_metadata(i,p_actor)||jsonb_build_object(
   'recipientCiphertext',replace(encode(i.recipient_ciphertext,'base64'),E'\n',''),'recipientFingerprint',i.recipient_fingerprint) AS item
  FROM eogp.organization_staff_invitations i WHERE i.organization_id=p_org ORDER BY i.issued_at DESC,i.id DESC LIMIT 51 OFFSET p_offset
 ) page;
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 RETURN jsonb_build_object('invitations',CASE WHEN jsonb_array_length(items)>50 THEN items-50 ELSE items END,
  'nextOffset',CASE WHEN jsonb_array_length(items)>50 AND p_offset<100000 THEN p_offset+50 END);
END;
$function$;

CREATE FUNCTION eogp.assert_staff_invitation_issuance_receipt(p_org uuid,p_actor uuid,p_nonce text,p_hash text,
 p_fingerprint text,p_expires timestamptz,p_replaces uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.organization_staff_invitations%ROWTYPE;
BEGIN
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=p_org AND issued_by_membership_id=p_actor AND derivation_nonce=p_nonce FOR SHARE;
 IF i.id IS NULL THEN RAISE EXCEPTION 'staff invitation issuance is unavailable' USING ERRCODE='42501';END IF;
 IF ROW(i.token_sha256,i.recipient_fingerprint,i.expires_at,i.replaces_invitation_id)
  IS DISTINCT FROM ROW(p_hash,p_fingerprint,date_trunc('milliseconds',p_expires),p_replaces) THEN
  RAISE EXCEPTION 'staff invitation issuance meaning changed' USING ERRCODE='55000';END IF;
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 IF i.accepted_at IS NOT NULL OR i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'staff invitation link is no longer available' USING ERRCODE='55000';END IF;
 RETURN i.id;
END;
$function$;

CREATE FUNCTION eogp.read_staff_invitation_link_material(p_org uuid,p_actor uuid,p_invitation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.organization_staff_invitations%ROWTYPE;
BEGIN
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=p_org AND id=p_invitation FOR SHARE;
 IF i.id IS NULL OR i.issued_by_membership_id IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'staff invitation link is unavailable to this issuer' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 IF i.accepted_at IS NOT NULL OR i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'staff invitation link is no longer available' USING ERRCODE='55000';END IF;
 RETURN eogp.staff_invitation_metadata(i,p_actor)||jsonb_build_object('derivationNonce',i.derivation_nonce,'tokenSha256',i.token_sha256,
  'recipientFingerprint',i.recipient_fingerprint,'recipientCiphertext',replace(encode(i.recipient_ciphertext,'base64'),E'\n',''),
  'replacesInvitationId',i.replaces_invitation_id);
END;
$function$;

CREATE FUNCTION eogp.revoke_staff_membership_invitation(p_org uuid,p_actor uuid,p_invitation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.organization_staff_invitations%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=p_org AND id=p_invitation FOR UPDATE;
 IF i.id IS NULL THEN RAISE EXCEPTION 'staff invitation not found' USING ERRCODE='P0002';END IF;
 IF i.accepted_at IS NOT NULL THEN RAISE EXCEPTION 'accepted membership requires its separate access workflow' USING ERRCODE='55000';END IF;
 IF i.revoked_at IS NULL THEN
  UPDATE eogp.organization_staff_invitations SET revoked_at=clock_timestamp(),revoked_by_membership_id=p_actor
   WHERE organization_id=p_org AND id=p_invitation RETURNING * INTO i;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
   VALUES(p_org,p_org,p_actor,'membership','organization.staff_invitation.revoked','staff_invitation',i.id);
 END IF;
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 RETURN eogp.staff_invitation_metadata(i,p_actor);
END;
$function$;

-- Bound to the real source workspace/session; deliberately grants no target
-- authority. Call only while that source context is installed, including the
-- final recheck after target work. No session/token/hash projection is returned.
CREATE FUNCTION eogp.assert_staff_invitation_recipient_session(p_source_org uuid,p_actor uuid,p_session uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE recipient uuid;
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_source_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current staff invitation recipient session required' USING ERRCODE='42501';END IF;
 SELECT s.user_id INTO recipient FROM eogp.user_sessions s
  JOIN eogp.organization_memberships m ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_source_org AND s.membership_id=p_actor
   AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF s,m,u,o;
 IF recipient IS NULL OR NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_source_org
  AND membership_id=p_actor AND user_id=recipient AND revoked_at IS NULL AND expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'current staff invitation recipient session required' USING ERRCODE='42501';END IF;
 RETURN recipient;
END;
$function$;

REVOKE ALL ON FUNCTION eogp.read_staff_membership_invitations(uuid,uuid,integer),
 eogp.assert_staff_invitation_issuance_receipt(uuid,uuid,text,text,text,timestamptz,uuid),
 eogp.read_staff_invitation_link_material(uuid,uuid,uuid),eogp.revoke_staff_membership_invitation(uuid,uuid,uuid),
 eogp.assert_staff_invitation_recipient_session(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_staff_membership_invitations(uuid,uuid,integer),
 eogp.assert_staff_invitation_issuance_receipt(uuid,uuid,text,text,text,timestamptz,uuid),
 eogp.read_staff_invitation_link_material(uuid,uuid,uuid),eogp.revoke_staff_membership_invitation(uuid,uuid,uuid) TO eventor_runtime;

CREATE FUNCTION eogp.staff_invitation_review_state(i eogp.organization_staff_invitations,p_user uuid,p_org_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT encode(sha256(convert_to(jsonb_build_array('staff-membership-invitation-v1',i.id,i.organization_id,i.recipient_user_id,p_user,
  i.token_sha256,i.recipient_fingerprint,p_org_name,extract(epoch FROM i.issued_at),extract(epoch FROM i.expires_at),
  i.issued_by_membership_id)::text,'UTF8')),'hex');
$function$;

CREATE FUNCTION eogp.staff_invitation_acceptance_receipt(i eogp.organization_staff_invitations) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT jsonb_build_object('invitationId',i.id,'organizationId',i.organization_id,'organizationName',i.accepted_organization_name,
  'membershipId',i.accepted_membership_id,'acceptedAt',to_char(i.accepted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  '_tokenSha256',i.token_sha256,'_reviewFingerprint',i.accepted_review_sha256,'_acceptanceNonce',i.acceptance_nonce);
$function$;

CREATE FUNCTION eogp.preview_staff_membership_invitation(p_source_org uuid,p_actor uuid,p_session uuid,p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE
 source_org uuid:=eogp.current_organization_id(); target_org uuid; invitation uuid; recipient uuid; lock_org uuid;
 i eogp.organization_staff_invitations%ROWTYPE; org_name text; result jsonb;
BEGIN
 IF source_org IS NULL OR source_org IS DISTINCT FROM p_source_org OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor
  OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'staff invitation unavailable' USING ERRCODE='42501';END IF;
 SELECT organization_id,invitation_id INTO target_org,invitation FROM eogp.staff_invitation_token_lookup WHERE token_sha256=p_hash;
 IF target_org IS NULL THEN RAISE EXCEPTION 'staff invitation unavailable' USING ERRCODE='42501';END IF;
 -- Stable access-lock order before any source/target authorization row locks.
 FOR lock_org IN SELECT DISTINCT id FROM unnest(ARRAY[source_org,target_org]) id ORDER BY id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||lock_org::text,0));
 END LOOP;
 recipient:=eogp.assert_staff_invitation_recipient_session(source_org,p_actor,p_session);
 PERFORM set_config('app.organization_id',target_org::text,true);
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=target_org AND id=invitation AND token_sha256=p_hash FOR SHARE;
 IF i.id IS NULL OR i.recipient_user_id IS DISTINCT FROM recipient OR i.revoked_at IS NOT NULL OR i.accepted_at IS NOT NULL THEN
  RAISE EXCEPTION 'staff invitation unavailable' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_staff_invitation_issuer(target_org,i.issued_by_membership_id);
 SELECT name INTO org_name FROM eogp.organizations WHERE id=target_org AND status='active';
 IF org_name IS NULL OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'staff invitation unavailable' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM eogp.organization_memberships WHERE organization_id=target_org AND user_id=recipient) THEN
  RAISE EXCEPTION 'review existing organization membership separately' USING ERRCODE='55000';END IF;
 result:=jsonb_build_object('invitationId',i.id,'organizationId',target_org,'organizationName',org_name,'expiresAt',i.expires_at,'_tokenSha256',i.token_sha256,
  'recipientCiphertext',replace(encode(i.recipient_ciphertext,'base64'),E'\n',''),'recipientFingerprint',i.recipient_fingerprint,
  'reviewFingerprint',eogp.staff_invitation_review_state(i,recipient,org_name));
 PERFORM set_config('app.organization_id',source_org::text,true);
 PERFORM eogp.assert_staff_invitation_recipient_session(source_org,p_actor,p_session);
 PERFORM set_config('app.organization_id',target_org::text,true);
 PERFORM eogp.assert_staff_invitation_issuer(target_org,i.issued_by_membership_id);
 IF i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'staff invitation unavailable' USING ERRCODE='42501';END IF;
 PERFORM set_config('app.organization_id',source_org::text,true);
 RETURN result;
EXCEPTION WHEN OTHERS THEN
 PERFORM set_config('app.organization_id',coalesce(source_org::text,''),true);
 RAISE;
END;
$function$;

CREATE FUNCTION eogp.accept_staff_membership_invitation(p_source_org uuid,p_actor uuid,p_session uuid,p_hash text,p_review text,p_nonce text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE
 source_org uuid:=eogp.current_organization_id(); target_org uuid; invitation uuid; recipient uuid; lock_org uuid;
 i eogp.organization_staff_invitations%ROWTYPE; org_name text; new_member uuid; result jsonb;
BEGIN
 IF source_org IS NULL OR source_org IS DISTINCT FROM p_source_org OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor
  OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_review IS NULL OR p_review !~ '^[0-9a-f]{64}$'
  OR coalesce(length(p_nonce),0) NOT BETWEEN 8 AND 200 OR p_nonce ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'invalid staff invitation acceptance' USING ERRCODE='22023';END IF;
 SELECT organization_id,invitation_id INTO target_org,invitation FROM eogp.staff_invitation_token_lookup WHERE token_sha256=p_hash;
 IF target_org IS NULL THEN RAISE EXCEPTION 'staff invitation unavailable' USING ERRCODE='42501';END IF;
 FOR lock_org IN SELECT DISTINCT id FROM unnest(ARRAY[source_org,target_org]) id ORDER BY id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||lock_org::text,0));
 END LOOP;
 recipient:=eogp.assert_staff_invitation_recipient_session(source_org,p_actor,p_session);
 PERFORM set_config('app.organization_id',target_org::text,true);
 SELECT * INTO i FROM eogp.organization_staff_invitations WHERE organization_id=target_org AND id=invitation AND token_sha256=p_hash FOR UPDATE;
 IF i.id IS NULL OR i.recipient_user_id IS DISTINCT FROM recipient THEN RAISE EXCEPTION 'staff invitation unavailable' USING ERRCODE='42501';END IF;
 IF i.accepted_at IS NOT NULL THEN
  IF i.acceptance_nonce IS DISTINCT FROM p_nonce OR i.accepted_review_sha256 IS DISTINCT FROM p_review THEN
   RAISE EXCEPTION 'staff invitation was already accepted with different submission meaning' USING ERRCODE='55000';END IF;
  -- Original effect only: never reinstate a later-suspended/revoked membership,
  -- rerun grants, change account state or require a still-current old issuer.
  result:=eogp.staff_invitation_acceptance_receipt(i);
  PERFORM set_config('app.organization_id',source_org::text,true);
  PERFORM eogp.assert_staff_invitation_recipient_session(source_org,p_actor,p_session);
  RETURN result;
 END IF;
 IF i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'staff invitation unavailable' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_staff_invitation_issuer(target_org,i.issued_by_membership_id);
 SELECT name INTO org_name FROM eogp.organizations WHERE id=target_org AND status='active';
 IF org_name IS NULL OR p_review IS DISTINCT FROM eogp.staff_invitation_review_state(i,recipient,org_name) THEN
  RAISE EXCEPTION 'staff invitation review changed' USING ERRCODE='P2501';END IF;
 IF EXISTS(SELECT 1 FROM eogp.organization_memberships WHERE organization_id=target_org AND user_id=recipient) THEN
  RAISE EXCEPTION 'review existing organization membership separately' USING ERRCODE='55000';END IF;
 INSERT INTO eogp.organization_memberships(organization_id,user_id,status,joined_at)
  VALUES(target_org,recipient,'active',clock_timestamp()) RETURNING id INTO new_member;
 UPDATE eogp.organization_staff_invitations SET accepted_at=clock_timestamp(),accepted_membership_id=new_member,
  accepted_organization_name=org_name,acceptance_nonce=p_nonce,accepted_review_sha256=p_review
  WHERE organization_id=target_org AND id=invitation RETURNING * INTO i;
 -- The identified recipient performs their own acceptance. This is not host
 -- provisioning, issuer impersonation, approval or a fabricated grant actor.
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(target_org,target_org,new_member,'membership','organization.staff_invitation.accepted','staff_invitation',i.id,
   jsonb_build_object('membershipId',new_member,'reviewFingerprint',p_review));
 PERFORM set_config('app.organization_id',source_org::text,true);
 PERFORM eogp.assert_staff_invitation_recipient_session(source_org,p_actor,p_session);
 PERFORM set_config('app.organization_id',target_org::text,true);
 PERFORM eogp.assert_staff_invitation_issuer(target_org,i.issued_by_membership_id);
 IF i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'staff invitation expired before acceptance completed' USING ERRCODE='42501';END IF;
 result:=eogp.staff_invitation_acceptance_receipt(i);
 PERFORM set_config('app.organization_id',source_org::text,true);
 RETURN result;
EXCEPTION WHEN OTHERS THEN
 PERFORM set_config('app.organization_id',coalesce(source_org::text,''),true);
 RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION eogp.staff_invitation_review_state(eogp.organization_staff_invitations,uuid,text),
 eogp.staff_invitation_acceptance_receipt(eogp.organization_staff_invitations),
 eogp.preview_staff_membership_invitation(uuid,uuid,uuid,text),eogp.accept_staff_membership_invitation(uuid,uuid,uuid,text,text,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.preview_staff_membership_invitation(uuid,uuid,uuid,text),
 eogp.accept_staff_membership_invitation(uuid,uuid,uuid,text,text,text) TO eventor_runtime;

-- Per-authenticated-user abuse control, shared across that user's workspaces.
-- No token, address, source IP or membership directory is retained here.
CREATE TABLE eogp.staff_invitation_attempt_windows (
 user_id uuid PRIMARY KEY REFERENCES eogp.users(id),
 window_started_at timestamptz NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 61)
);
REVOKE ALL ON eogp.staff_invitation_attempt_windows FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.reserve_staff_invitation_attempt(p_source_org uuid,p_actor uuid,p_session uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE recipient uuid; count_now integer;
BEGIN
 recipient:=eogp.assert_staff_invitation_recipient_session(p_source_org,p_actor,p_session);
 INSERT INTO eogp.staff_invitation_attempt_windows(user_id,window_started_at,attempts)
  VALUES(recipient,clock_timestamp(),1)
  ON CONFLICT(user_id) DO UPDATE SET
   attempts=CASE WHEN staff_invitation_attempt_windows.window_started_at<=clock_timestamp()-interval '1 minute'
    THEN 1 ELSE least(61,staff_invitation_attempt_windows.attempts+1) END,
   window_started_at=CASE WHEN staff_invitation_attempt_windows.window_started_at<=clock_timestamp()-interval '1 minute'
    THEN clock_timestamp() ELSE staff_invitation_attempt_windows.window_started_at END
  RETURNING attempts INTO count_now;
 RETURN count_now<=60;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.reserve_staff_invitation_attempt(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.reserve_staff_invitation_attempt(uuid,uuid,uuid) TO eventor_runtime;
COMMENT ON FUNCTION eogp.reserve_staff_invitation_attempt(uuid,uuid,uuid) IS
 'Commit the bounded request reservation before resolving/accepting a token; failed token commands must not roll it back. No business authority is granted.';

CREATE FUNCTION eogp.assert_staff_invitation_management_receipt(p_org uuid,p_actor uuid,p_invitation uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'organization.manage');
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
 PERFORM 1 FROM eogp.organization_staff_invitations WHERE organization_id=p_org AND id=p_invitation FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'staff invitation not found' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_staff_invitation_issuer(p_org,p_actor);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_staff_invitation_management_receipt(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_staff_invitation_management_receipt(uuid,uuid,uuid) TO eventor_runtime;
