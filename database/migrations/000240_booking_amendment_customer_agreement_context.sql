-- Amendment-aware customer boundary. Legacy public entrypoints stay closed.
-- Migration053 revokes a credential when its revision becomes terminal, before
-- the canonical decision engine subsequently increments its use count. Retain
-- that first revocation instant during the engine's own consume update.
DO $migration$
DECLARE definition text;anchor text;replacement text;
BEGIN
 definition:=pg_get_functiondef('eogp.guard_booking_amendment_issue_capability()'::regprocedure);
 anchor:='  IF (to_jsonb(NEW)-''use_count''-''revoked_at'')';
 replacement:=E'  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT NULL THEN NEW.revoked_at:=OLD.revoked_at;END IF;\n'||anchor;
 IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'unexpected amendment credential immutability anchor';END IF;
 EXECUTE replace(definition,anchor,replacement);
END;
$migration$;
CREATE TABLE eogp.booking_amendment_agreement_context_receipts (
 organization_id uuid NOT NULL, issue_id uuid NOT NULL, capability_id uuid NOT NULL,
 idempotency_key_sha256 text NOT NULL CHECK(idempotency_key_sha256~'^[a-f0-9]{64}$'),
 decision_history_id uuid NOT NULL,
 public_fingerprint text NOT NULL CHECK(public_fingerprint~'^[a-f0-9]{64}$'),
 displayed_locale text NOT NULL CHECK(displayed_locale IN('en','bs-BA')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(recorded_at)),
 PRIMARY KEY(organization_id,capability_id,idempotency_key_sha256),
 UNIQUE(organization_id,decision_history_id),
 FOREIGN KEY(organization_id,issue_id) REFERENCES eogp.booking_amendment_offer_issues(organization_id,id),
 FOREIGN KEY(organization_id,decision_history_id) REFERENCES eogp.booking_offer_decision_history(organization_id,id),
 FOREIGN KEY(organization_id,capability_id,idempotency_key_sha256) REFERENCES eogp.booking_offer_capability_idempotency(organization_id,capability_id,idempotency_key_sha256)
);
ALTER TABLE eogp.booking_amendment_agreement_context_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_amendment_agreement_context_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_amendment_agreement_context_receipts_owner ON eogp.booking_amendment_agreement_context_receipts TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_amendment_agreement_context_receipts FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_amendment_agreement_context_receipts_append_only BEFORE UPDATE OR DELETE ON eogp.booking_amendment_agreement_context_receipts
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

CREATE FUNCTION eogp.guard_booking_amendment_agreement_context_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
BEGIN
 IF NEW.organization_id IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'agreement receipt tenant mismatch' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_amendment_offer_issues issue
  JOIN eogp.external_action_capabilities cap ON cap.organization_id=issue.organization_id AND cap.token_sha256=issue.token_sha256 AND cap.offer_revision_id=issue.offer_revision_id AND cap.action_code='offer_accept'
  JOIN eogp.booking_offer_decision_history history ON history.organization_id=issue.organization_id AND history.offer_id=issue.offer_id AND history.offer_revision_id=issue.offer_revision_id
   AND history.external_capability_id=cap.id AND history.actor_kind='external_capability' AND history.decision IN('accepted','rejected','expired')
  JOIN eogp.booking_offer_capability_idempotency receipt ON receipt.organization_id=cap.organization_id AND receipt.capability_id=cap.id
   AND receipt.response_body->>'offerId'=issue.offer_id::text AND receipt.response_body->>'offerRevisionId'=issue.offer_revision_id::text
   AND receipt.response_body->>'decision'=history.decision AND (receipt.response_body->>'decidedAt')::timestamptz=history.occurred_at
  WHERE issue.organization_id=NEW.organization_id AND issue.id=NEW.issue_id AND cap.id=NEW.capability_id
   AND history.id=NEW.decision_history_id AND receipt.idempotency_key_sha256=NEW.idempotency_key_sha256
   AND issue.public_fingerprint=NEW.public_fingerprint) THEN
  RAISE EXCEPTION 'agreement context receipt requires its exact canonical decision and issue' USING ERRCODE='40001';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER booking_amendment_agreement_context_receipts_exact BEFORE INSERT ON eogp.booking_amendment_agreement_context_receipts
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_amendment_agreement_context_receipt();

-- Copy the canonical228 engine exactly, removing239's legacy-client gate only
-- from this new PRIVATE engine. Existing public function/OID/ACL stay intact.
DO $migration$
DECLARE definition text;gate text;
BEGIN
 definition:=pg_get_functiondef('eogp.decide_booking_offer_with_capability(uuid,text,text,text,text,bytea,bytea,text,bytea)'::regprocedure);
 gate:=E'\n  IF EXISTS(SELECT 1 FROM eogp.booking_amendment_offer_issues WHERE organization_id=v_organization_id AND token_sha256=p_token_sha256) THEN\n    RAISE EXCEPTION ''amendment agreement requires its exact original and proposed context'' USING ERRCODE=''55000'';\n  END IF;';
 IF length(definition)-length(replace(definition,gate,''))<>length(gate) THEN RAISE EXCEPTION 'unexpected canonical decision context gate';END IF;
 definition:=replace(definition,gate,'');
 IF position('CREATE OR REPLACE FUNCTION eogp.decide_booking_offer_with_capability(' IN definition)<>1 THEN RAISE EXCEPTION 'unexpected canonical decision signature';END IF;
 EXECUTE replace(definition,'CREATE OR REPLACE FUNCTION eogp.decide_booking_offer_with_capability(',
  'CREATE OR REPLACE FUNCTION eogp.decide_booking_offer_agreement_engine(');
END;
$migration$;
REVOKE ALL ON FUNCTION eogp.decide_booking_offer_agreement_engine(uuid,text,text,text,text,bytea,bytea,text,bytea) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.lock_booking_amendment_agreement_parents(p_org uuid,p_issue uuid,p_write boolean)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'amendment agreement tenant mismatch' USING ERRCODE='42501';END IF;
 SELECT * INTO STRICT issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND id=p_issue;
 IF p_write THEN
  PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=issue.booking_id FOR UPDATE;
 ELSE
  PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=issue.booking_id FOR SHARE;
 END IF;
 PERFORM 1 FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=issue.booking_id AND id=(issue.commercial_context->>'requestId')::uuid FOR SHARE;
 IF p_write THEN
  PERFORM 1 FROM eogp.booking_drafts WHERE organization_id=p_org AND id=(issue.commercial_context->>'draftId')::uuid FOR UPDATE;
  PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=issue.offer_id FOR UPDATE;
  PERFORM 1 FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND id=issue.offer_revision_id FOR UPDATE;
 ELSE
  PERFORM 1 FROM eogp.booking_drafts WHERE organization_id=p_org AND id=(issue.commercial_context->>'draftId')::uuid FOR SHARE;
  PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=issue.offer_id FOR SHARE;
  PERFORM 1 FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND id=issue.offer_revision_id FOR SHARE;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||':amendment-recipient:'||issue.offer_id::text,0));
 PERFORM 1 FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=issue.booking_id AND id=issue.contact_id FOR SHARE;
END;
$function$;

-- No staff-issuer permission check: valid bearer authority is independent of
-- whether the historical issuer still has a role. This helper never grants it.
CREATE FUNCTION eogp.assert_booking_amendment_agreement_current(p_org uuid,p_issue uuid,p_state text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;source jsonb;latest uuid;contact eogp.booking_party_contacts%ROWTYPE;
BEGIN
 IF p_org IS DISTINCT FROM eogp.current_organization_id() THEN RAISE EXCEPTION 'amendment agreement tenant mismatch' USING ERRCODE='42501';END IF;
 IF p_state IS NULL OR p_state NOT IN('issued','accepted','rejected') THEN RAISE EXCEPTION 'unsupported agreement state' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND id=p_issue;
 source:=eogp.booking_date_change_source(p_org,issue.booking_id);
 IF NOT coalesce((source->>'supported')::boolean,false)
  OR source->>'sourceFingerprint' IS DISTINCT FROM (SELECT source_fingerprint FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND id=(issue.commercial_context->>'requestId')::uuid AND booking_id=issue.booking_id)
  OR source->>'commercialSourceVersionId' IS DISTINCT FROM issue.source_version_id::text
  OR source->>'bookingRevision' IS DISTINCT FROM issue.commercial_context->>'bookingRevision' THEN
  RAISE EXCEPTION 'amendment agreement requires its unchanged current original source' USING ERRCODE='40001';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_drafts d JOIN eogp.booking_draft_revisions dr ON dr.organization_id=d.organization_id AND dr.draft_id=d.id AND dr.revision_number=d.current_revision_number
   WHERE d.organization_id=p_org AND d.id=(issue.commercial_context->>'draftId')::uuid AND d.status='draft' AND dr.id=(issue.commercial_context->>'draftRevisionId')::uuid)
  OR NOT EXISTS(SELECT 1 FROM eogp.booking_offer_revisions r JOIN eogp.booking_offers o ON o.organization_id=r.organization_id AND o.id=r.offer_id
   WHERE r.organization_id=p_org AND r.id=issue.offer_revision_id AND o.id=issue.offer_id AND r.state=p_state AND o.status=p_state
    AND r.draft_revision_id=(issue.commercial_context->>'draftRevisionId')::uuid
    AND NOT EXISTS(SELECT 1 FROM eogp.booking_offer_revisions newer WHERE newer.organization_id=p_org AND newer.offer_id=o.id AND newer.revision_number>r.revision_number)) THEN
  RAISE EXCEPTION 'amendment agreement proposal changed' USING ERRCODE='55000';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||':amendment-recipient:'||issue.offer_id::text,0));
 SELECT id INTO latest FROM eogp.booking_amendment_recipient_events WHERE organization_id=p_org AND offer_id=issue.offer_id ORDER BY event_number DESC LIMIT 1;
 SELECT * INTO contact FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=issue.booking_id AND id=issue.contact_id FOR SHARE;
 IF latest IS DISTINCT FROM issue.recipient_event_id OR contact.id IS NULL
  OR eogp.booking_amendment_recipient_contact_hash(contact.booking_id,contact.id,contact.display_name_ciphertext,contact.email_ciphertext) IS DISTINCT FROM issue.contact_fingerprint THEN
  RAISE EXCEPTION 'amendment agreement recipient requires fresh authorization' USING ERRCODE='40001';END IF;
 IF issue.expires_at<=clock_timestamp() OR (source->>'referenceStartsAt')::timestamptz<=clock_timestamp()
  OR (issue.commercial_context->>'requestedStart')::timestamptz<=clock_timestamp() THEN
  RAISE EXCEPTION 'amendment agreement context expired' USING ERRCODE='55000';END IF;
END;
$function$;

CREATE FUNCTION eogp.get_public_booking_offer_agreement(p_offer uuid,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE resolved jsonb;p_org uuid;issue eogp.booking_amendment_offer_issues%ROWTYPE;cap eogp.external_action_capabilities%ROWTYPE;revision eogp.booking_offer_revisions%ROWTYPE;
BEGIN
 resolved:=eogp.resolve_booking_offer_capability(p_offer,p_hash);p_org:=(resolved->>'organizationId')::uuid;
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND offer_id=p_offer AND token_sha256=p_hash;
 IF issue.id IS NULL THEN RETURN eogp.get_public_booking_offer_with_capability(p_offer,p_hash);END IF;
 PERFORM eogp.lock_booking_amendment_agreement_parents(p_org,issue.id,false);
 PERFORM eogp.assert_booking_amendment_agreement_current(p_org,issue.id,'issued');
 SELECT * INTO STRICT cap FROM eogp.external_action_capabilities WHERE organization_id=p_org AND token_sha256=p_hash FOR SHARE;
 IF cap.action_code<>'offer_accept' OR cap.offer_revision_id IS DISTINCT FROM issue.offer_revision_id
  OR cap.revoked_at IS NOT NULL OR cap.use_count>=cap.max_uses OR cap.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'amendment agreement capability is no longer active' USING ERRCODE='55000';END IF;
 PERFORM eogp.assert_booking_amendment_agreement_current(p_org,issue.id,'issued');
 SELECT * INTO STRICT revision FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND id=issue.offer_revision_id;
 RETURN jsonb_build_object('offerId',p_offer,'customerLocale',issue.customer_locale,'status','issued','revisionNumber',revision.revision_number,
  'currency',revision.currency,'subtotal',revision.subtotal,'taxAmount',revision.tax_amount,'totalAmount',revision.total_amount,
  'validUntil',issue.expires_at,'terms',issue.customer_preview->'proposal'->'terms',
  'amendmentContext',jsonb_build_object('purpose','booking_amendment','fingerprint',issue.public_fingerprint,
   'bookingCode',issue.customer_preview->'bookingCode','original',issue.customer_preview->'original','proposal',issue.customer_preview->'proposal','effectiveAmendment',false));
END;
$function$;

CREATE FUNCTION eogp.decide_booking_offer_agreement(p_offer uuid,p_hash text,p_decision text,p_key text,p_request text,p_name bytea,p_note bytea,p_reason_code text,p_reason bytea,p_context jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE resolved jsonb;p_org uuid;issue eogp.booking_amendment_offer_issues%ROWTYPE;cap eogp.external_action_capabilities%ROWTYPE;
 context_receipt eogp.booking_amendment_agreement_context_receipts%ROWTYPE;result jsonb;history uuid;
BEGIN
 resolved:=eogp.resolve_booking_offer_capability(p_offer,p_hash);p_org:=(resolved->>'organizationId')::uuid;
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND offer_id=p_offer AND token_sha256=p_hash;
 IF issue.id IS NULL THEN
  IF p_context IS NOT NULL THEN RAISE EXCEPTION 'ordinary offer has no amendment context' USING ERRCODE='22023';END IF;
  RETURN eogp.decide_booking_offer_with_capability(p_offer,p_hash,p_decision,p_key,p_request,p_name,p_note,p_reason_code,p_reason);
 END IF;
 IF p_decision IS NULL OR p_decision NOT IN('accepted','rejected') OR p_key IS NULL OR p_key!~'^[a-f0-9]{64}$' OR p_request IS NULL OR p_request!~'^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'invalid amendment agreement decision request' USING ERRCODE='22023';END IF;
 IF NOT coalesce(jsonb_typeof(p_context)='object' AND p_context ?& ARRAY['fingerprint','locale','reviewedOriginalAndProposed']
  AND p_context-'fingerprint'-'locale'-'reviewedOriginalAndProposed'='{}'::jsonb
  AND jsonb_typeof(p_context->'fingerprint')='string' AND jsonb_typeof(p_context->'locale')='string'
  AND p_context->>'fingerprint'=issue.public_fingerprint AND p_context->>'locale' IN('en','bs-BA')
  AND p_context->'reviewedOriginalAndProposed'='true'::jsonb,false) THEN
  RAISE EXCEPTION 'explicit exact original and proposed agreement context is required' USING ERRCODE='22023';END IF;
 -- Retained retries acquire parent locks without imposing current-state or
 -- deadline requirements. Fresh validation follows the exact receipt lookup.
 PERFORM eogp.lock_booking_amendment_agreement_parents(p_org,issue.id,true);
 SELECT * INTO STRICT cap FROM eogp.external_action_capabilities WHERE organization_id=p_org AND token_sha256=p_hash FOR UPDATE;
 IF EXISTS(SELECT 1 FROM eogp.booking_offer_capability_idempotency WHERE organization_id=p_org AND capability_id=cap.id AND idempotency_key_sha256=p_key) THEN
  SELECT * INTO context_receipt FROM eogp.booking_amendment_agreement_context_receipts WHERE organization_id=p_org AND capability_id=cap.id AND idempotency_key_sha256=p_key;
  IF context_receipt.issue_id IS DISTINCT FROM issue.id OR context_receipt.public_fingerprint IS DISTINCT FROM issue.public_fingerprint
   OR context_receipt.displayed_locale IS DISTINCT FROM p_context->>'locale' THEN
   RAISE EXCEPTION 'amendment agreement retry requires its recorded exact context' USING ERRCODE='55000';END IF;
  RETURN eogp.decide_booking_offer_agreement_engine(p_offer,p_hash,p_decision,p_key,p_request,p_name,p_note,p_reason_code,p_reason);
 END IF;
 IF cap.revoked_at IS NOT NULL OR cap.use_count>=cap.max_uses THEN RAISE EXCEPTION 'amendment agreement capability is revoked or already used' USING ERRCODE='55000';END IF;
 -- A fresh expired request can record only canonical expiry, never consent.
 IF cap.expires_at>clock_timestamp() THEN PERFORM eogp.assert_booking_amendment_agreement_current(p_org,issue.id,'issued');END IF;
 result:=eogp.decide_booking_offer_agreement_engine(p_offer,p_hash,p_decision,p_key,p_request,p_name,p_note,p_reason_code,p_reason);
 SELECT id INTO STRICT history FROM eogp.booking_offer_decision_history WHERE organization_id=p_org AND offer_id=p_offer
  AND offer_revision_id=issue.offer_revision_id AND external_capability_id=cap.id AND decision=result->>'decision';
 INSERT INTO eogp.booking_amendment_agreement_context_receipts(organization_id,issue_id,capability_id,idempotency_key_sha256,decision_history_id,public_fingerprint,displayed_locale)
 VALUES(p_org,issue.id,cap.id,p_key,history,issue.public_fingerprint,p_context->>'locale');
 INSERT INTO eogp.audit_events(organization_id,actor_external_capability_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,cap.id,'external_capability','booking.amendment.agreement_context.recorded','booking_offer',p_offer,
  jsonb_build_object('issueId',issue.id,'offerRevisionId',issue.offer_revision_id,'decisionHistoryId',history,'decision',result->>'decision','displayedLocale',p_context->>'locale'));
 IF result->>'decision' IN('accepted','rejected') THEN
  PERFORM eogp.assert_booking_amendment_agreement_current(p_org,issue.id,result->>'decision');
 END IF;
 RETURN result;
END;
$function$;

-- Deliberately private until the complete staff/public API and UI are verified.
REVOKE ALL ON FUNCTION eogp.lock_booking_amendment_agreement_parents(uuid,uuid,boolean),
 eogp.assert_booking_amendment_agreement_current(uuid,uuid,text),eogp.get_public_booking_offer_agreement(uuid,text),
 eogp.decide_booking_offer_agreement(uuid,text,text,text,text,bytea,bytea,text,bytea,jsonb),
 eogp.guard_booking_amendment_agreement_context_receipt()
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
