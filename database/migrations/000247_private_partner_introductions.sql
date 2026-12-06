-- Explicit identity sharing only. Existing collaboration grants remain the
-- sole authority for booking links and disruption projections (ADR0064).
CREATE TABLE eogp.collaboration_partner_introductions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES eogp.organizations(id),
 captured_name text NOT NULL CHECK(length(btrim(captured_name))>0),
 token_sha256 text NOT NULL UNIQUE CHECK(token_sha256 ~ '^[0-9a-f]{64}$'),
 derivation_nonce text NOT NULL CHECK(length(derivation_nonce) BETWEEN 8 AND 200),
 issued_by_membership_id uuid NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at)),
 revoked_at timestamptz,
 revoked_by_membership_id uuid,
 UNIQUE(organization_id,id),
 FOREIGN KEY(organization_id,issued_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,revoked_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 CHECK(expires_at>issued_at),
 CHECK((revoked_at IS NULL)=(revoked_by_membership_id IS NULL)),
 CHECK(revoked_at IS NULL OR (isfinite(revoked_at) AND revoked_at>=issued_at))
);
ALTER TABLE eogp.collaboration_partner_introductions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.collaboration_partner_introductions FORCE ROW LEVEL SECURITY;
CREATE POLICY collaboration_partner_introductions_tenant ON eogp.collaboration_partner_introductions
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.collaboration_partner_introductions FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Like the existing private capability lookup, this exact-hash index has no
-- application table privileges or directory operation. Its deliberately shared
-- projection avoids switching into the recipient's tenant context altogether.
CREATE TABLE eogp.collaboration_partner_introduction_lookup (
 token_sha256 text PRIMARY KEY CHECK(token_sha256 ~ '^[0-9a-f]{64}$'),
 organization_id uuid NOT NULL,
 introduction_id uuid NOT NULL UNIQUE,
 captured_name text NOT NULL,
 issued_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 UNIQUE(organization_id,introduction_id),
 FOREIGN KEY(organization_id,introduction_id) REFERENCES eogp.collaboration_partner_introductions(organization_id,id)
);
REVOKE ALL ON eogp.collaboration_partner_introduction_lookup FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.guard_partner_introduction() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'partner introduction history cannot be removed' USING ERRCODE='55000';END IF;
 IF ROW(NEW.id,NEW.organization_id,NEW.captured_name,NEW.token_sha256,NEW.derivation_nonce,NEW.issued_by_membership_id,NEW.issued_at,NEW.expires_at)
  IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.captured_name,OLD.token_sha256,OLD.derivation_nonce,OLD.issued_by_membership_id,OLD.issued_at,OLD.expires_at)
  OR (OLD.revoked_at IS NOT NULL AND ROW(NEW.revoked_at,NEW.revoked_by_membership_id) IS DISTINCT FROM ROW(OLD.revoked_at,OLD.revoked_by_membership_id)) THEN
  RAISE EXCEPTION 'partner introduction facts and first revocation are immutable' USING ERRCODE='55000';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER collaboration_partner_introduction_history BEFORE UPDATE OR DELETE ON eogp.collaboration_partner_introductions
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_partner_introduction();

CREATE FUNCTION eogp.guard_partner_introduction_lookup() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'partner introduction lookup history cannot be removed' USING ERRCODE='55000';END IF;
 IF TG_OP='UPDATE' AND ROW(NEW.token_sha256,NEW.organization_id,NEW.introduction_id,NEW.captured_name,NEW.issued_at,NEW.expires_at)
  IS DISTINCT FROM ROW(OLD.token_sha256,OLD.organization_id,OLD.introduction_id,OLD.captured_name,OLD.issued_at,OLD.expires_at) THEN
  RAISE EXCEPTION 'partner introduction lookup identity is immutable' USING ERRCODE='55000';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.collaboration_partner_introductions i
  WHERE i.organization_id=NEW.organization_id AND i.id=NEW.introduction_id AND i.token_sha256=NEW.token_sha256
   AND ROW(i.captured_name,i.issued_at,i.expires_at,i.revoked_at) IS NOT DISTINCT FROM ROW(NEW.captured_name,NEW.issued_at,NEW.expires_at,NEW.revoked_at)) THEN
  RAISE EXCEPTION 'partner introduction lookup requires its exact shared projection' USING ERRCODE='23514';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER collaboration_partner_introduction_lookup_exact BEFORE INSERT OR UPDATE OR DELETE ON eogp.collaboration_partner_introduction_lookup
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_partner_introduction_lookup();
CREATE FUNCTION eogp.index_partner_introduction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF TG_OP='INSERT' THEN
  INSERT INTO eogp.collaboration_partner_introduction_lookup(token_sha256,organization_id,introduction_id,captured_name,issued_at,expires_at,revoked_at)
  VALUES(NEW.token_sha256,NEW.organization_id,NEW.id,NEW.captured_name,NEW.issued_at,NEW.expires_at,NEW.revoked_at);
 ELSE
  UPDATE eogp.collaboration_partner_introduction_lookup SET revoked_at=NEW.revoked_at WHERE token_sha256=NEW.token_sha256;
  IF NOT FOUND THEN RAISE EXCEPTION 'partner introduction lookup is missing' USING ERRCODE='23514';END IF;
 END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER collaboration_partner_introduction_index AFTER INSERT OR UPDATE ON eogp.collaboration_partner_introductions
 FOR EACH ROW EXECUTE FUNCTION eogp.index_partner_introduction();

CREATE FUNCTION eogp.partner_introduction_metadata(p_intro eogp.collaboration_partner_introductions,p_actor uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=pg_catalog,eogp AS $function$
 SELECT jsonb_build_object('introductionId',p_intro.id,'organizationId',p_intro.organization_id,'capturedName',p_intro.captured_name,
  'issuedAt',p_intro.issued_at,'expiresAt',p_intro.expires_at,'revokedAt',p_intro.revoked_at,
  'canRecover',p_intro.issued_by_membership_id=p_actor AND p_intro.revoked_at IS NULL AND p_intro.expires_at>clock_timestamp(),
  'canRevoke',p_intro.revoked_at IS NULL);
$function$;
CREATE FUNCTION eogp.assert_partner_introduction_receipt(p_org uuid,p_actor uuid,p_hash text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.collaboration_partner_introductions%ROWTYPE;
BEGIN
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 SELECT * INTO i FROM eogp.collaboration_partner_introductions WHERE organization_id=p_org AND token_sha256=p_hash FOR SHARE;
 IF i.id IS NULL OR i.issued_by_membership_id IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'partner link is unavailable to this issuer' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 IF i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'partner link is no longer available' USING ERRCODE='55000';END IF;
END;
$function$;
CREATE FUNCTION eogp.issue_partner_introduction(p_org uuid,p_actor uuid,p_hash text,p_nonce text,p_expires timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.collaboration_partner_introductions%ROWTYPE;shared_name text;
BEGIN
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 p_expires:=date_trunc('milliseconds',p_expires);
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR coalesce(length(p_nonce),0) NOT BETWEEN 8 AND 200
  OR p_nonce ~ '[[:cntrl:]]' OR p_expires IS NULL OR NOT isfinite(p_expires) OR p_expires<=clock_timestamp() THEN
  RAISE EXCEPTION 'a valid partner link and explicit future expiry are required' USING ERRCODE='22023';END IF;
 SELECT * INTO i FROM eogp.collaboration_partner_introductions WHERE organization_id=p_org AND token_sha256=p_hash FOR UPDATE;
 IF FOUND THEN
  IF ROW(i.issued_by_membership_id,i.derivation_nonce,i.expires_at) IS DISTINCT FROM ROW(p_actor,p_nonce,p_expires) THEN
   RAISE EXCEPTION 'partner link issuance key was reused' USING ERRCODE='23505';END IF;
  PERFORM eogp.assert_partner_introduction_receipt(p_org,p_actor,p_hash);
  RETURN eogp.partner_introduction_metadata(i,p_actor);
 END IF;
 SELECT name INTO STRICT shared_name FROM eogp.organizations WHERE id=p_org FOR SHARE;
 INSERT INTO eogp.collaboration_partner_introductions(organization_id,captured_name,token_sha256,derivation_nonce,issued_by_membership_id,expires_at)
 VALUES(p_org,shared_name,p_hash,p_nonce,p_actor,p_expires) RETURNING * INTO i;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','collaboration.partner_introduction.issued','partner_introduction',i.id,jsonb_build_object('expiresAt',i.expires_at));
 PERFORM eogp.assert_partner_introduction_receipt(p_org,p_actor,p_hash);
 RETURN eogp.partner_introduction_metadata(i,p_actor);
END;
$function$;
CREATE FUNCTION eogp.read_partner_introductions(p_org uuid,p_actor uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE rows jsonb;more boolean;
BEGIN
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 IF coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid partner introduction page' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(eogp.partner_introduction_metadata(page::eogp.collaboration_partner_introductions,p_actor) ORDER BY page.issued_at DESC,page.id DESC),'[]'::jsonb) INTO rows
 FROM(SELECT * FROM eogp.collaboration_partner_introductions WHERE organization_id=p_org ORDER BY issued_at DESC,id DESC LIMIT 50 OFFSET p_offset) page;
 SELECT EXISTS(SELECT 1 FROM eogp.collaboration_partner_introductions WHERE organization_id=p_org ORDER BY issued_at DESC,id DESC LIMIT 1 OFFSET p_offset+50) INTO more;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','collaboration.partner_introduction.listed','organization',p_org,jsonb_build_object('offset',p_offset));
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 RETURN jsonb_build_object('organizationId',p_org,'introductions',rows,'nextOffset',CASE WHEN more THEN p_offset+50 END);
END;
$function$;
CREATE FUNCTION eogp.read_partner_introduction_link_material(p_org uuid,p_actor uuid,p_intro uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.collaboration_partner_introductions%ROWTYPE;
BEGIN
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 SELECT * INTO i FROM eogp.collaboration_partner_introductions WHERE organization_id=p_org AND id=p_intro FOR SHARE;
 IF i.id IS NULL THEN RAISE EXCEPTION 'partner introduction not found' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_partner_introduction_receipt(p_org,p_actor,i.token_sha256);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','collaboration.partner_introduction.link_recovered','partner_introduction',i.id,'{}');
 PERFORM eogp.assert_partner_introduction_receipt(p_org,p_actor,i.token_sha256);
 RETURN jsonb_build_object('receipt',eogp.partner_introduction_metadata(i,p_actor),'derivationNonce',i.derivation_nonce,'expectedTokenHash',i.token_sha256);
END;
$function$;
CREATE FUNCTION eogp.assert_partner_introduction_management_receipt(p_org uuid,p_actor uuid,p_intro uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 PERFORM 1 FROM eogp.collaboration_partner_introductions WHERE organization_id=p_org AND id=p_intro FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'partner introduction not found' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
END;
$function$;
CREATE FUNCTION eogp.revoke_partner_introduction(p_org uuid,p_actor uuid,p_intro uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.collaboration_partner_introductions%ROWTYPE;
BEGIN
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 SELECT * INTO i FROM eogp.collaboration_partner_introductions WHERE organization_id=p_org AND id=p_intro FOR UPDATE;
 IF i.id IS NULL THEN RAISE EXCEPTION 'partner introduction not found' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 IF i.revoked_at IS NULL THEN
  UPDATE eogp.collaboration_partner_introductions SET revoked_at=clock_timestamp(),revoked_by_membership_id=p_actor WHERE organization_id=p_org AND id=p_intro RETURNING * INTO i;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','collaboration.partner_introduction.revoked','partner_introduction',i.id,'{}');
 END IF;
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 RETURN eogp.partner_introduction_metadata(i,p_actor);
END;
$function$;

-- A provenance pointer, not a second grant/review/approval ledger. Its nonce
-- prevents duplicate canonical proposals even after the ordinary cache expires.
CREATE TABLE eogp.booking_collaboration_introduction_proposals (
 organization_id uuid NOT NULL,
 grant_id uuid NOT NULL,
 booking_id uuid NOT NULL,
 introduction_id uuid NOT NULL,
 recipient_organization_id uuid NOT NULL,
 proposal_kind text NOT NULL CHECK(proposal_kind IN('booking_link','disruption_notice')),
 review_fingerprint text NOT NULL CHECK(review_fingerprint ~ '^[0-9a-f]{64}$'),
 command_nonce text NOT NULL CHECK(length(command_nonce) BETWEEN 8 AND 200),
 proposed_by_membership_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,grant_id),
 UNIQUE(organization_id,proposed_by_membership_id,proposal_kind,command_nonce),
 FOREIGN KEY(organization_id,recipient_organization_id,grant_id) REFERENCES eogp.collaboration_grants(organization_id,grantee_organization_id,id),
 FOREIGN KEY(organization_id,booking_id) REFERENCES eogp.booking_records(organization_id,id),
 FOREIGN KEY(recipient_organization_id,introduction_id) REFERENCES eogp.collaboration_partner_introduction_lookup(organization_id,introduction_id),
 FOREIGN KEY(organization_id,proposed_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 CHECK(organization_id<>recipient_organization_id)
);
ALTER TABLE eogp.booking_collaboration_introduction_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_collaboration_introduction_proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_collaboration_introduction_parties ON eogp.booking_collaboration_introduction_proposals
 USING(eogp.current_organization_id() IN(organization_id,recipient_organization_id))
 WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_collaboration_introduction_proposals FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.guard_introduced_collaboration_proposal() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'partner introduction proposal history is immutable' USING ERRCODE='55000';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.collaboration_grants g WHERE g.organization_id=NEW.organization_id AND g.id=NEW.grant_id
  AND g.grantee_organization_id=NEW.recipient_organization_id AND g.scope_kind='booking' AND g.scope_booking_id=NEW.booking_id
  AND g.scope_venue_id IS NULL AND g.scope_space_id IS NULL
  AND g.proposed_by_membership_id=NEW.proposed_by_membership_id AND g.projection='{}'::jsonb
  AND g.allowed_actions=CASE WHEN NEW.proposal_kind='booking_link' THEN ARRAY['booking.event.link'] ELSE ARRAY['booking.disruption.read'] END) THEN
  RAISE EXCEPTION 'introduction provenance requires its exact canonical grant' USING ERRCODE='23514';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER booking_collaboration_introduction_proposal_history BEFORE INSERT OR UPDATE OR DELETE ON eogp.booking_collaboration_introduction_proposals
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_introduced_collaboration_proposal();

CREATE FUNCTION eogp.partner_introduction_review_fingerprint(p_intro eogp.collaboration_partner_introduction_lookup,p_org uuid,p_actor uuid,p_booking uuid,p_kind text,p_purpose text,p_from timestamptz,p_until timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT encode(sha256(convert_to(jsonb_build_object('version',1,'introductionId',p_intro.introduction_id,'recipient',p_intro.organization_id,
  'capturedName',p_intro.captured_name,'sharedAt',extract(epoch FROM p_intro.issued_at),'expiresAt',extract(epoch FROM p_intro.expires_at),
  'provider',p_org,'actor',p_actor,'booking',p_booking,'kind',p_kind,'purpose',btrim(p_purpose),
  'validFrom',extract(epoch FROM p_from),'validUntil',extract(epoch FROM p_until))::text,'UTF8')),'hex');
$function$;
CREATE FUNCTION eogp.preview_booking_partner_introduction(p_org uuid,p_booking uuid,p_actor uuid,p_hash text,p_kind text,p_purpose text,p_from timestamptz,p_until timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.collaboration_partner_introduction_lookup%ROWTYPE;code text;fingerprint text;
BEGIN
 PERFORM eogp.assert_booking_collaboration_proposal_permission(p_org,p_booking,p_actor);
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_kind IS NULL OR p_kind NOT IN('booking_link','disruption_notice')
  OR coalesce(length(btrim(p_purpose)),0) NOT BETWEEN 1 AND 1000 OR p_purpose ~ '[[:cntrl:]]'
  OR p_from IS NULL OR NOT isfinite(p_from) OR (p_until IS NOT NULL AND (NOT isfinite(p_until) OR p_until<=p_from)) THEN
  RAISE EXCEPTION 'a valid introduction and exact proposal meaning are required' USING ERRCODE='22023';END IF;
 SELECT * INTO i FROM eogp.collaboration_partner_introduction_lookup WHERE token_sha256=p_hash FOR SHARE;
 IF i.introduction_id IS NULL OR i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'partner introduction is unavailable' USING ERRCODE='P0002';END IF;
 IF i.organization_id=p_org THEN RAISE EXCEPTION 'a different partner organization is required' USING ERRCODE='22023';END IF;
 SELECT booking_code INTO STRICT code FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking;
 fingerprint:=eogp.partner_introduction_review_fingerprint(i,p_org,p_actor,p_booking,p_kind,p_purpose,p_from,p_until);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','collaboration.partner_introduction.reviewed','booking',p_booking,jsonb_build_object('introductionId',i.introduction_id,'proposalKind',p_kind));
 PERFORM eogp.assert_booking_collaboration_proposal_permission(p_org,p_booking,p_actor);
 IF i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'partner introduction expired during review' USING ERRCODE='P0002';END IF;
 RETURN jsonb_build_object('introductionId',i.introduction_id,'recipientOrganizationId',i.organization_id,'recipientDisplayName',i.captured_name,
  'sharedAt',i.issued_at,'expiresAt',i.expires_at,'bookingId',p_booking,'bookingCode',code,'proposalKind',p_kind,'purpose',btrim(p_purpose),
  'validFrom',p_from,'validUntil',p_until,'allowedActions',CASE WHEN p_kind='booking_link' THEN ARRAY['booking.event.link'] ELSE ARRAY['booking.disruption.read'] END,
  'reviewFingerprint',fingerprint);
END;
$function$;

CREATE FUNCTION eogp.assert_introduced_collaboration_receipt(p_org uuid,p_booking uuid,p_actor uuid,p_kind text,p_nonce text,p_fresh boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE proof eogp.booking_collaboration_introduction_proposals%ROWTYPE;i eogp.collaboration_partner_introduction_lookup%ROWTYPE;g eogp.collaboration_grants%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_collaboration_proposal_permission(p_org,p_booking,p_actor);
 SELECT * INTO proof FROM eogp.booking_collaboration_introduction_proposals WHERE organization_id=p_org AND booking_id=p_booking
  AND proposed_by_membership_id=p_actor AND proposal_kind=p_kind AND command_nonce=p_nonce FOR SHARE;
 IF proof.grant_id IS NULL THEN RAISE EXCEPTION 'retained introduced proposal is unavailable' USING ERRCODE='P0002';END IF;
 IF p_fresh IS NULL THEN RAISE EXCEPTION 'explicit receipt mode required' USING ERRCODE='22023';END IF;
 SELECT * INTO g FROM eogp.collaboration_grants WHERE organization_id=p_org AND id=proof.grant_id FOR SHARE;
 SELECT * INTO i FROM eogp.collaboration_partner_introduction_lookup WHERE organization_id=proof.recipient_organization_id AND introduction_id=proof.introduction_id FOR SHARE;
 IF g.id IS NULL OR i.introduction_id IS NULL OR g.scope_kind IS DISTINCT FROM 'booking' OR g.scope_booking_id IS DISTINCT FROM p_booking
  OR g.scope_venue_id IS NOT NULL OR g.scope_space_id IS NOT NULL OR g.grantee_organization_id IS DISTINCT FROM proof.recipient_organization_id
  OR g.proposed_by_membership_id IS DISTINCT FROM p_actor OR g.projection IS DISTINCT FROM '{}'::jsonb
  OR g.allowed_actions IS DISTINCT FROM (CASE WHEN p_kind='booking_link' THEN ARRAY['booking.event.link'] ELSE ARRAY['booking.disruption.read'] END)
  OR eogp.partner_introduction_review_fingerprint(i,p_org,p_actor,p_booking,p_kind,g.purpose,g.valid_from,g.valid_until) IS DISTINCT FROM proof.review_fingerprint THEN
  RAISE EXCEPTION 'retained introduced proposal meaning changed' USING ERRCODE='55000';END IF;
 IF p_fresh AND (i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp()) THEN RAISE EXCEPTION 'partner introduction expired before proposal completion' USING ERRCODE='55000';END IF;
 PERFORM eogp.assert_booking_collaboration_proposal_permission(p_org,p_booking,p_actor);
 IF p_fresh AND i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'partner introduction expired before receipt completion' USING ERRCODE='55000';END IF;
END;
$function$;

CREATE FUNCTION eogp.propose_booking_partner_introduction(p_org uuid,p_booking uuid,p_actor uuid,p_grant uuid,p_hash text,p_kind text,p_purpose text,p_from timestamptz,p_until timestamptz,p_fingerprint text,p_nonce text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE proof eogp.booking_collaboration_introduction_proposals%ROWTYPE;i eogp.collaboration_partner_introduction_lookup%ROWTYPE;g eogp.collaboration_grants%ROWTYPE;review jsonb;
BEGIN
 PERFORM eogp.assert_booking_collaboration_proposal_permission(p_org,p_booking,p_actor);
 IF p_kind IS NULL OR p_kind NOT IN('booking_link','disruption_notice') OR coalesce(length(p_nonce),0) NOT BETWEEN 8 AND 200
  OR p_nonce ~ '[[:cntrl:]]' OR p_fingerprint IS NULL OR p_fingerprint !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'exact introduced proposal intent required' USING ERRCODE='22023';END IF;
 SELECT * INTO proof FROM eogp.booking_collaboration_introduction_proposals WHERE organization_id=p_org AND proposed_by_membership_id=p_actor
  AND proposal_kind=p_kind AND command_nonce=p_nonce FOR UPDATE;
 IF FOUND THEN
  SELECT * INTO i FROM eogp.collaboration_partner_introduction_lookup WHERE organization_id=proof.recipient_organization_id AND introduction_id=proof.introduction_id;
  IF proof.booking_id IS DISTINCT FROM p_booking OR i.token_sha256 IS DISTINCT FROM p_hash OR proof.review_fingerprint IS DISTINCT FROM p_fingerprint
   OR eogp.partner_introduction_review_fingerprint(i,p_org,p_actor,p_booking,p_kind,p_purpose,p_from,p_until) IS DISTINCT FROM p_fingerprint THEN
   RAISE EXCEPTION 'introduced proposal key was reused with different meaning' USING ERRCODE='23505';END IF;
  PERFORM eogp.assert_introduced_collaboration_receipt(p_org,p_booking,p_actor,p_kind,p_nonce,false);
  SELECT * INTO STRICT g FROM eogp.collaboration_grants WHERE organization_id=p_org AND id=proof.grant_id;
  RETURN eogp.collaboration_grant_metadata(g)||jsonb_build_object('_freshEffect',false);
 END IF;
 review:=eogp.preview_booking_partner_introduction(p_org,p_booking,p_actor,p_hash,p_kind,p_purpose,p_from,p_until);
 IF review->>'reviewFingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'partner introduction review is stale' USING ERRCODE='40001';END IF;
 IF p_grant IS NULL THEN RAISE EXCEPTION 'proposal identity required' USING ERRCODE='22023';END IF;
 IF p_kind='booking_link' THEN
  PERFORM eogp.propose_booking_collaboration(p_org,p_booking,p_actor,p_grant,(review->>'recipientOrganizationId')::uuid,p_purpose,p_from,p_until);
 ELSE
  PERFORM eogp.propose_booking_disruption_sharing(p_org,p_booking,p_actor,p_grant,(review->>'recipientOrganizationId')::uuid,p_purpose,p_from,p_until);
 END IF;
 INSERT INTO eogp.booking_collaboration_introduction_proposals(organization_id,grant_id,booking_id,introduction_id,recipient_organization_id,proposal_kind,review_fingerprint,command_nonce,proposed_by_membership_id)
 VALUES(p_org,p_grant,p_booking,(review->>'introductionId')::uuid,(review->>'recipientOrganizationId')::uuid,p_kind,p_fingerprint,p_nonce,p_actor);
 PERFORM eogp.assert_introduced_collaboration_receipt(p_org,p_booking,p_actor,p_kind,p_nonce,true);
 SELECT * INTO STRICT g FROM eogp.collaboration_grants WHERE organization_id=p_org AND id=p_grant;
 RETURN eogp.collaboration_grant_metadata(g)||jsonb_build_object('_freshEffect',true);
END;
$function$;

-- Existing lifecycle names retain their original meanings. An introduction name
-- is separate evidence and never fabricates recipient acceptance or its name.
CREATE OR REPLACE FUNCTION eogp.collaboration_grant_metadata(p_grant eogp.collaboration_grants)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT jsonb_build_object('grantId',p_grant.id,'grantorOrganizationId',p_grant.organization_id,'granteeOrganizationId',p_grant.grantee_organization_id,
  'grantorDisplayName',p_grant.grantor_display_name,'granteeDisplayName',p_grant.grantee_display_name,
  'canAccept',p_grant.grantee_organization_id=eogp.current_organization_id() AND p_grant.status='proposed' AND p_grant.valid_from<=statement_timestamp() AND (p_grant.valid_until IS NULL OR p_grant.valid_until>statement_timestamp()),
  'canRevoke',p_grant.organization_id=eogp.current_organization_id() AND p_grant.status IN('proposed','active'),
  'scopeKind',p_grant.scope_kind,'venueId',p_grant.scope_venue_id,'spaceId',p_grant.scope_space_id,'bookingId',p_grant.scope_booking_id,
  'purpose',p_grant.purpose,'allowedActions',p_grant.allowed_actions,'status',p_grant.status,'validFrom',p_grant.valid_from,'validUntil',p_grant.valid_until,
  'effective',p_grant.status='active' AND p_grant.valid_from<=statement_timestamp() AND (p_grant.valid_until IS NULL OR p_grant.valid_until>statement_timestamp()),
  'acceptedAt',p_grant.accepted_at,'revokedAt',p_grant.revoked_at,'createdAt',p_grant.created_at,
  'granteeIntroduction',(SELECT jsonb_build_object('displayName',i.captured_name,'sharedAt',i.issued_at)
   FROM eogp.booking_collaboration_introduction_proposals p JOIN eogp.collaboration_partner_introduction_lookup i
    ON i.organization_id=p.recipient_organization_id AND i.introduction_id=p.introduction_id
   WHERE p.organization_id=p_grant.organization_id AND p.grant_id=p_grant.id AND p.recipient_organization_id=p_grant.grantee_organization_id));
$function$;

REVOKE ALL ON FUNCTION eogp.guard_partner_introduction(),eogp.guard_partner_introduction_lookup(),eogp.index_partner_introduction(),
 eogp.partner_introduction_metadata(eogp.collaboration_partner_introductions,uuid),eogp.guard_introduced_collaboration_proposal(),
 eogp.partner_introduction_review_fingerprint(eogp.collaboration_partner_introduction_lookup,uuid,uuid,uuid,text,text,timestamptz,timestamptz),
 eogp.assert_partner_introduction_receipt(uuid,uuid,text),eogp.issue_partner_introduction(uuid,uuid,text,text,timestamptz),
 eogp.assert_partner_introduction_management_receipt(uuid,uuid,uuid),
 eogp.read_partner_introductions(uuid,uuid,integer),eogp.read_partner_introduction_link_material(uuid,uuid,uuid),eogp.revoke_partner_introduction(uuid,uuid,uuid),
 eogp.preview_booking_partner_introduction(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz),
 eogp.assert_introduced_collaboration_receipt(uuid,uuid,uuid,text,text,boolean),
 eogp.propose_booking_partner_introduction(uuid,uuid,uuid,uuid,text,text,text,timestamptz,timestamptz,text,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_partner_introduction_receipt(uuid,uuid,text),eogp.issue_partner_introduction(uuid,uuid,text,text,timestamptz),
 eogp.assert_partner_introduction_management_receipt(uuid,uuid,uuid),
 eogp.read_partner_introductions(uuid,uuid,integer),eogp.read_partner_introduction_link_material(uuid,uuid,uuid),eogp.revoke_partner_introduction(uuid,uuid,uuid),
 eogp.preview_booking_partner_introduction(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz),
 eogp.assert_introduced_collaboration_receipt(uuid,uuid,uuid,text,text,boolean),
 eogp.propose_booking_partner_introduction(uuid,uuid,uuid,uuid,text,text,text,timestamptz,timestamptz,text,text)
 TO eventor_runtime;
