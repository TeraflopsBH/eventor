-- Private canonical issuance only. Existing public clients fail closed.
ALTER TABLE eogp.external_action_capabilities ADD CONSTRAINT external_capabilities_org_revision_token_unique UNIQUE(organization_id,offer_revision_id,token_sha256);
CREATE TABLE eogp.booking_amendment_offer_issues (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
 booking_id uuid NOT NULL, offer_id uuid NOT NULL, offer_revision_id uuid NOT NULL,
 source_version_id uuid NOT NULL, recipient_event_id uuid NOT NULL, contact_id uuid NOT NULL,
 issued_by_membership_id uuid NOT NULL,
 commercial_context jsonb NOT NULL CHECK(jsonb_typeof(commercial_context)='object'),
 customer_preview jsonb NOT NULL CHECK(jsonb_typeof(customer_preview)='object'),
 issue_fingerprint text NOT NULL CHECK(issue_fingerprint~'^[a-f0-9]{64}$'),
 public_fingerprint text NOT NULL CHECK(public_fingerprint~'^[a-f0-9]{64}$'),
 contact_fingerprint text NOT NULL CHECK(contact_fingerprint~'^[a-f0-9]{64}$'),
 customer_locale text NOT NULL CHECK(customer_locale IN('en','bs-BA')),
 token_sha256 text NOT NULL CHECK(token_sha256~'^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at)),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(expires_at>recorded_at),
 UNIQUE(organization_id,id), UNIQUE(organization_id,offer_revision_id), UNIQUE(organization_id,token_sha256),
 FOREIGN KEY(organization_id,booking_id) REFERENCES eogp.booking_records(organization_id,id),
 FOREIGN KEY(organization_id,offer_id,offer_revision_id) REFERENCES eogp.booking_offer_revisions(organization_id,offer_id,id),
 FOREIGN KEY(organization_id,booking_id,source_version_id) REFERENCES eogp.booking_commercial_source_versions(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,offer_id,recipient_event_id) REFERENCES eogp.booking_amendment_recipient_events(organization_id,offer_id,id),
 FOREIGN KEY(organization_id,booking_id,contact_id) REFERENCES eogp.booking_party_contacts(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,issued_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,offer_revision_id,token_sha256) REFERENCES eogp.external_action_capabilities(organization_id,offer_revision_id,token_sha256) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE eogp.booking_amendment_offer_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_amendment_offer_issues FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_amendment_offer_issues_owner ON eogp.booking_amendment_offer_issues TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_amendment_offer_issues FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_amendment_offer_issues_append_only BEFORE UPDATE OR DELETE ON eogp.booking_amendment_offer_issues
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

CREATE FUNCTION eogp.booking_amendment_issue_locale(p_org uuid,p_booking uuid)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT coalesce(inquiry.customer_locale,organization.default_locale,'en')
 FROM eogp.booking_records book
 JOIN eogp.organizations organization ON organization.id=book.organization_id
 JOIN eogp.booking_offer_revisions revision ON revision.organization_id=book.organization_id AND revision.id=book.source_offer_revision_id
 JOIN eogp.booking_offers offer ON offer.organization_id=revision.organization_id AND offer.id=revision.offer_id
 JOIN eogp.booking_drafts draft ON draft.organization_id=offer.organization_id AND draft.id=offer.draft_id
 LEFT JOIN eogp.booking_inquiries inquiry ON inquiry.organization_id=draft.organization_id AND inquiry.id=draft.source_inquiry_id
 WHERE book.organization_id=p_org AND book.id=p_booking AND p_org=eogp.current_organization_id();
$function$;

CREATE FUNCTION eogp.guard_booking_amendment_offer_issue() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE ctx jsonb;source jsonb;event eogp.booking_amendment_recipient_events%ROWTYPE;deadline timestamptz;
BEGIN
 ctx:=eogp.booking_amendment_agreement_issue_context(NEW.organization_id,NEW.offer_id,NEW.issued_by_membership_id);
 SELECT * INTO STRICT event FROM eogp.booking_amendment_recipient_events WHERE organization_id=NEW.organization_id AND id=(ctx->'recipient'->>'eventId')::uuid;
 source:=eogp.booking_date_change_source(NEW.organization_id,event.booking_id);
 deadline:=least((ctx->'reviewContext'->>'validUntil')::timestamptz,(ctx->'reviewContext'->>'requestedStart')::timestamptz,(source->>'referenceStartsAt')::timestamptz);
 IF NEW.booking_id IS DISTINCT FROM event.booking_id OR NEW.offer_revision_id IS DISTINCT FROM event.offer_revision_id
  OR NEW.source_version_id IS DISTINCT FROM (ctx->'reviewContext'->>'sourceVersionId')::uuid
  OR NEW.recipient_event_id IS DISTINCT FROM event.id OR NEW.contact_id IS DISTINCT FROM event.contact_id
  OR NEW.commercial_context IS DISTINCT FROM ctx->'reviewContext' OR NEW.customer_preview IS DISTINCT FROM ctx->'customerPreview'
  OR NEW.issue_fingerprint IS DISTINCT FROM ctx->>'reviewFingerprint' OR NEW.contact_fingerprint IS DISTINCT FROM event.contact_fingerprint
  OR NEW.public_fingerprint IS DISTINCT FROM encode(sha256(convert_to(NEW.customer_preview::text,'UTF8')),'hex')
  OR NEW.customer_locale IS DISTINCT FROM eogp.booking_amendment_issue_locale(NEW.organization_id,NEW.booking_id)
  OR NEW.expires_at IS DISTINCT FROM deadline OR deadline<=clock_timestamp() THEN
  RAISE EXCEPTION 'amendment issue requires the exact current reviewed binding' USING ERRCODE='40001';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER booking_amendment_offer_issues_exact BEFORE INSERT ON eogp.booking_amendment_offer_issues
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_amendment_offer_issue();

-- Fresh issue validation remains usable after canonical issuance changes state.
-- Caller owns booking -> request -> proposal draft -> offer locks before this.
CREATE FUNCTION eogp.assert_booking_amendment_issue_current(p_org uuid,p_hash text,p_actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;source jsonb;latest uuid;contact eogp.booking_party_contacts%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 SELECT * INTO STRICT issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND token_sha256=p_hash;
 source:=eogp.booking_date_change_source(p_org,issue.booking_id);
 IF NOT coalesce((source->>'supported')::boolean,false)
  OR source->>'sourceFingerprint' IS DISTINCT FROM (SELECT source_fingerprint FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND id=(issue.commercial_context->>'requestId')::uuid AND booking_id=issue.booking_id)
  OR source->>'commercialSourceVersionId' IS DISTINCT FROM issue.source_version_id::text
  OR source->>'bookingRevision' IS DISTINCT FROM issue.commercial_context->>'bookingRevision' THEN
  RAISE EXCEPTION 'amendment issue source changed' USING ERRCODE='40001';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=issue.booking_id
   AND id=(issue.commercial_context->>'requestId')::uuid)
  OR NOT EXISTS(SELECT 1 FROM eogp.booking_drafts d JOIN eogp.booking_draft_revisions dr ON dr.organization_id=d.organization_id AND dr.draft_id=d.id AND dr.revision_number=d.current_revision_number
   WHERE d.organization_id=p_org AND d.id=(issue.commercial_context->>'draftId')::uuid AND d.status='draft' AND dr.id=(issue.commercial_context->>'draftRevisionId')::uuid)
  OR NOT EXISTS(SELECT 1 FROM eogp.booking_offer_revisions r JOIN eogp.booking_offers o ON o.organization_id=r.organization_id AND o.id=r.offer_id
   WHERE r.organization_id=p_org AND r.id=issue.offer_revision_id AND o.id=issue.offer_id AND r.state='issued' AND o.status='issued'
    AND r.draft_revision_id=(issue.commercial_context->>'draftRevisionId')::uuid
    AND NOT EXISTS(SELECT 1 FROM eogp.booking_offer_revisions newer WHERE newer.organization_id=p_org AND newer.offer_id=o.id AND newer.revision_number>r.revision_number)) THEN
  RAISE EXCEPTION 'amendment issue proposal changed' USING ERRCODE='55000';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||':amendment-recipient:'||issue.offer_id::text,0));
 SELECT id INTO latest FROM eogp.booking_amendment_recipient_events WHERE organization_id=p_org AND offer_id=issue.offer_id ORDER BY event_number DESC LIMIT 1;
 SELECT * INTO contact FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=issue.booking_id AND id=issue.contact_id FOR SHARE;
 IF latest IS DISTINCT FROM issue.recipient_event_id OR contact.id IS NULL
  OR eogp.booking_amendment_recipient_contact_hash(contact.booking_id,contact.id,contact.display_name_ciphertext,contact.email_ciphertext) IS DISTINCT FROM issue.contact_fingerprint THEN
  RAISE EXCEPTION 'amendment issue recipient changed' USING ERRCODE='40001';END IF;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 IF issue.expires_at<=clock_timestamp() OR (source->>'referenceStartsAt')::timestamptz<=clock_timestamp()
  OR (issue.commercial_context->>'requestedStart')::timestamptz<=clock_timestamp() THEN
  RAISE EXCEPTION 'amendment issue deadline expired' USING ERRCODE='55000';END IF;
END;
$function$;

CREATE FUNCTION eogp.issue_booking_amendment_offer(p_org uuid,p_offer uuid,p_actor uuid,p_fingerprint text,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE prep eogp.booking_date_amendment_preparations%ROWTYPE;ctx jsonb;source jsonb;event eogp.booking_amendment_recipient_events%ROWTYPE;
 issue eogp.booking_amendment_offer_issues%ROWTYPE;result jsonb;final_ctx jsonb;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 IF p_offer IS NULL OR p_fingerprint IS NULL OR p_fingerprint!~'^[a-f0-9]{64}$' OR p_hash IS NULL OR p_hash!~'^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'invalid amendment issue request' USING ERRCODE='22023';END IF;
 SELECT p.* INTO prep FROM eogp.booking_date_amendment_preparations p JOIN eogp.booking_offers o ON o.organization_id=p.organization_id AND o.draft_id=p.amendment_draft_id WHERE p.organization_id=p_org AND o.id=p_offer;
 IF prep.id IS NULL THEN RAISE EXCEPTION 'amendment offer not found' USING ERRCODE='P0002';END IF;
 -- Serialize before the context reader takes share locks; concurrent issuers
 -- must not both retain share locks and then try to upgrade the draft/offer.
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=prep.booking_id FOR UPDATE;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 PERFORM 1 FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND id=prep.request_id FOR SHARE;
 PERFORM 1 FROM eogp.booking_drafts WHERE organization_id=p_org AND id=prep.amendment_draft_id FOR UPDATE;
 PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=p_offer FOR UPDATE;
 ctx:=eogp.booking_amendment_agreement_issue_context(p_org,p_offer,p_actor);
 IF ctx->>'reviewFingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'amendment issue requires fresh review' USING ERRCODE='40001';END IF;
 SELECT * INTO STRICT event FROM eogp.booking_amendment_recipient_events WHERE organization_id=p_org AND id=(ctx->'recipient'->>'eventId')::uuid;
 source:=eogp.booking_date_change_source(p_org,prep.booking_id);
 IF NOT coalesce((ctx->'capacityReview'->>'supported')::boolean,false) THEN
  RAISE EXCEPTION 'amendment issuance supports only the unchanged time-shifted physical plan' USING ERRCODE='55000';END IF;
 INSERT INTO eogp.booking_amendment_offer_issues(organization_id,booking_id,offer_id,offer_revision_id,source_version_id,recipient_event_id,contact_id,issued_by_membership_id,
  commercial_context,customer_preview,issue_fingerprint,public_fingerprint,contact_fingerprint,customer_locale,token_sha256,expires_at)
 VALUES(p_org,prep.booking_id,p_offer,event.offer_revision_id,prep.source_version_id,event.id,event.contact_id,p_actor,ctx->'reviewContext',ctx->'customerPreview',p_fingerprint,
  encode(sha256(convert_to((ctx->'customerPreview')::text,'UTF8')),'hex'),event.contact_fingerprint,eogp.booking_amendment_issue_locale(p_org,prep.booking_id),p_hash,
  least((ctx->'reviewContext'->>'validUntil')::timestamptz,(ctx->'reviewContext'->>'requestedStart')::timestamptz,(source->>'referenceStartsAt')::timestamptz)) RETURNING * INTO issue;
 final_ctx:=eogp.booking_amendment_agreement_issue_context(p_org,p_offer,p_actor);
 IF final_ctx->>'reviewFingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'amendment issue context changed' USING ERRCODE='40001';END IF;
 result:=eogp.issue_booking_offer(p_org,p_offer,p_actor,p_hash);
 PERFORM eogp.assert_booking_amendment_issue_current(p_org,p_hash,p_actor);
 RETURN result||jsonb_build_object('issueId',issue.id,'bookingId',issue.booking_id,'expiresAt',issue.expires_at,
  'customerLocale',issue.customer_locale,'publicFingerprint',issue.public_fingerprint,'effectiveAmendment',false,'publicAccessEnabled',false);
END;
$function$;

-- Keep the ordinary booking guard. Only an exact private issue can admit a
-- proposal capability; canonical offer capabilities keep their original shape.
CREATE OR REPLACE FUNCTION eogp.guard_booking_amendment_preparation_purpose() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE revision_id uuid;issue eogp.booking_amendment_offer_issues%ROWTYPE;ctx jsonb;
BEGIN
 IF TG_TABLE_SCHEMA<>'eogp' OR TG_TABLE_NAME NOT IN ('booking_records','external_action_capabilities') THEN RAISE EXCEPTION 'unsupported preparation purpose guard' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM NEW.organization_id THEN RAISE EXCEPTION 'preparation purpose tenant mismatch' USING ERRCODE='42501';END IF;
 IF TG_TABLE_NAME='booking_records' THEN revision_id:=NEW.source_offer_revision_id;
 ELSE
  IF NEW.action_code<>'offer_accept' THEN RETURN NEW;END IF;
  revision_id:=NEW.offer_revision_id;
 END IF;
 IF EXISTS(SELECT 1 FROM eogp.booking_offer_revisions revision
  JOIN eogp.booking_draft_revisions draft_revision ON draft_revision.organization_id=revision.organization_id AND draft_revision.id=revision.draft_revision_id
  JOIN eogp.booking_date_amendment_preparations prep ON prep.organization_id=revision.organization_id AND prep.amendment_draft_id=draft_revision.draft_id
  WHERE revision.organization_id=NEW.organization_id AND revision.id=revision_id) THEN
  IF TG_TABLE_NAME='external_action_capabilities' THEN
   SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=NEW.organization_id AND token_sha256=NEW.token_sha256 AND offer_revision_id=revision_id;
   IF issue.id IS NOT NULL AND NEW.booking_id IS NULL AND NEW.booking_contact_id IS NULL AND NEW.created_by_membership_id=issue.issued_by_membership_id AND NEW.max_uses=1 AND NEW.use_count=0 AND NEW.revoked_at IS NULL THEN
    ctx:=eogp.booking_amendment_agreement_issue_context(NEW.organization_id,issue.offer_id,issue.issued_by_membership_id);
    IF ctx->>'reviewFingerprint' IS DISTINCT FROM issue.issue_fingerprint OR issue.expires_at<=clock_timestamp() THEN
     RAISE EXCEPTION 'amendment capability requires current exact issue context' USING ERRCODE='40001';END IF;
    NEW.expires_at:=issue.expires_at;
    RETURN NEW;
   END IF;
  END IF;
  RAISE EXCEPTION 'an amendment proposal requires its reviewed delivery and replacement workflow' USING ERRCODE='55000';END IF;
 RETURN NEW;
END;
$function$;

CREATE FUNCTION eogp.guard_booking_amendment_issue_capability() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF EXISTS(SELECT 1 FROM eogp.booking_amendment_offer_issues WHERE organization_id=OLD.organization_id AND token_sha256=OLD.token_sha256) THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'amendment credential history is retained' USING ERRCODE='55000';END IF;
  IF (to_jsonb(NEW)-'use_count'-'revoked_at') IS DISTINCT FROM (to_jsonb(OLD)-'use_count'-'revoked_at')
   OR NEW.use_count<OLD.use_count OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
   RAISE EXCEPTION 'amendment credential scope and lifecycle are immutable' USING ERRCODE='55000';END IF;
 ELSIF TG_OP='UPDATE' AND ROW(NEW.organization_id,NEW.offer_revision_id,NEW.action_code,NEW.token_sha256) IS DISTINCT FROM ROW(OLD.organization_id,OLD.offer_revision_id,OLD.action_code,OLD.token_sha256)
  AND EXISTS(SELECT 1 FROM eogp.booking_offer_revisions r JOIN eogp.booking_draft_revisions d ON d.organization_id=r.organization_id AND d.id=r.draft_revision_id
   JOIN eogp.booking_date_amendment_preparations p ON p.organization_id=d.organization_id AND p.amendment_draft_id=d.draft_id
   WHERE r.organization_id=NEW.organization_id AND r.id=NEW.offer_revision_id) THEN
  RAISE EXCEPTION 'ordinary credentials cannot be reassigned to an amendment' USING ERRCODE='55000';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER external_capabilities_amendment_immutable BEFORE UPDATE OR DELETE ON eogp.external_action_capabilities
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_amendment_issue_capability();

CREATE FUNCTION eogp.revoke_booking_amendment_offer_issue(p_org uuid,p_offer uuid,p_issue uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;cap eogp.external_action_capabilities%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND offer_id=p_offer AND id=p_issue;
 IF issue.id IS NULL THEN RAISE EXCEPTION 'amendment issue not found' USING ERRCODE='P0002';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=issue.booking_id FOR SHARE;
 PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=p_offer FOR SHARE;
 SELECT * INTO STRICT cap FROM eogp.external_action_capabilities WHERE organization_id=p_org AND token_sha256=issue.token_sha256 FOR UPDATE;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 UPDATE eogp.external_action_capabilities SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE organization_id=p_org AND id=cap.id RETURNING * INTO cap;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.offer_issue.revoked','booking_offer',p_offer,
  jsonb_build_object('issueId',issue.id,'offerRevisionId',issue.offer_revision_id,'capabilityId',cap.id));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 RETURN jsonb_build_object('issueId',issue.id,'offerId',p_offer,'bookingId',issue.booking_id,'revokedAt',cap.revoked_at,'effectiveAmendment',false);
END;
$function$;

-- Preserve ordinary bodies and signatures. A proposed-only legacy client
-- cannot read or decide an amendment agreement without its full context.
DO $migration$
DECLARE signature regprocedure;definition text;anchor text;replacement text;
BEGIN
 FOREACH signature IN ARRAY ARRAY['eogp.get_public_booking_offer_with_capability(uuid,text)'::regprocedure,
  'eogp.decide_booking_offer_with_capability(uuid,text,text,text,text,bytea,bytea,text,bytea)'::regprocedure] LOOP
  definition:=pg_get_functiondef(signature);
  anchor:='  PERFORM set_config(''app.organization_id'',v_organization_id::text,true);';
  replacement:=anchor||E'\n  IF EXISTS(SELECT 1 FROM eogp.booking_amendment_offer_issues WHERE organization_id=v_organization_id AND token_sha256=p_token_sha256) THEN\n    RAISE EXCEPTION ''amendment agreement requires its exact original and proposed context'' USING ERRCODE=''55000'';\n  END IF;';
  IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'unexpected ordinary offer context anchor';END IF;
  EXECUTE replace(definition,anchor,replacement);
 END LOOP;
END;
$migration$;

REVOKE ALL ON FUNCTION eogp.booking_amendment_issue_locale(uuid,uuid),eogp.guard_booking_amendment_offer_issue(),
 eogp.assert_booking_amendment_issue_current(uuid,text,uuid),eogp.issue_booking_amendment_offer(uuid,uuid,uuid,text,text),
 eogp.guard_booking_amendment_issue_capability(),eogp.revoke_booking_amendment_offer_issue(uuid,uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
