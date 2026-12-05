-- An explicitly new customer issue only. Previous private credentials stay closed.
ALTER TABLE eogp.booking_amendment_offer_issues
 ADD COLUMN public_access_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN derivation_nonce text,
 ADD CONSTRAINT booking_amendment_publication_derivation CHECK(public_access_enabled=(derivation_nonce IS NOT NULL)),
 ADD CONSTRAINT booking_amendment_derivation_nonce_valid CHECK(derivation_nonce IS NULL OR length(derivation_nonce) BETWEEN 8 AND 200 AND derivation_nonce!~'[[:cntrl:]]');

-- Keep239's private issuer intact. Reuse its owning body with only the explicit
-- immutable publication field/result; this new command has its own narrow ACL.
DO $migration$
DECLARE definition text;anchor text;replacement text;
BEGIN
 definition:=pg_get_functiondef('eogp.issue_booking_amendment_offer(uuid,uuid,uuid,text,text)'::regprocedure);
 anchor:='CREATE OR REPLACE FUNCTION eogp.issue_booking_amendment_offer(';
 IF position(anchor IN definition)<>1 THEN RAISE EXCEPTION 'unexpected private amendment issuer signature';END IF;
 definition:=replace(definition,anchor,'CREATE OR REPLACE FUNCTION eogp.issue_booking_amendment_offer_agreement(');
 anchor:='p_hash text)';replacement:='p_hash text, p_nonce text)';
 IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'unexpected private amendment issuer arguments';END IF;
 definition:=replace(definition,anchor,replacement);
 anchor:=' SELECT p.* INTO prep';
 replacement:=E' IF p_nonce IS NULL OR length(p_nonce) NOT BETWEEN 8 AND 200 OR p_nonce~''[[:cntrl:]]'' THEN RAISE EXCEPTION ''invalid amendment link derivation nonce'' USING ERRCODE=''22023'';END IF;\n'||anchor;
 IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'unexpected private amendment issuer lookup';END IF;
 definition:=replace(definition,anchor,replacement);
 anchor:='token_sha256,expires_at)';replacement:='token_sha256,expires_at,public_access_enabled,derivation_nonce)';
 IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'unexpected private amendment issue columns';END IF;
 definition:=replace(definition,anchor,replacement);
 anchor:='::timestamptz)) RETURNING * INTO issue;';replacement:='::timestamptz),true,p_nonce) RETURNING * INTO issue;';
 IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'unexpected private amendment issue values';END IF;
 definition:=replace(definition,anchor,replacement);
 anchor:='''publicAccessEnabled'',false';replacement:='''publicAccessEnabled'',true';
 IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'unexpected private amendment issue receipt';END IF;
 definition:=replace(definition,anchor,replacement);
 anchor:=' PERFORM eogp.assert_booking_amendment_issue_current(p_org,p_hash,p_actor);';
 replacement:=$publication$
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.offer.published','booking_offer',p_offer,
  jsonb_build_object('issueId',issue.id,'offerRevisionId',issue.offer_revision_id,'capabilityId',result->'capabilityId','publicAccessEnabled',true));
$publication$||anchor;
 IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'unexpected private amendment final check';END IF;
 EXECUTE replace(definition,anchor,replacement);
END;
$migration$;
ALTER FUNCTION eogp.issue_booking_amendment_offer_agreement(uuid,uuid,uuid,text,text,text) SECURITY DEFINER;
REVOKE ALL ON FUNCTION eogp.issue_booking_amendment_offer_agreement(uuid,uuid,uuid,text,text,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.get_public_booking_offer_with_agreement_context(p_offer uuid,p_hash text,p_client_version text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE resolved jsonb;p_org uuid;issue eogp.booking_amendment_offer_issues%ROWTYPE;
BEGIN
 resolved:=eogp.resolve_booking_offer_capability(p_offer,p_hash);p_org:=(resolved->>'organizationId')::uuid;
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND offer_id=p_offer AND token_sha256=p_hash;
 IF issue.id IS NULL THEN RETURN eogp.get_public_booking_offer_with_capability(p_offer,p_hash);END IF;
 IF NOT issue.public_access_enabled THEN RAISE EXCEPTION 'amendment agreement was not published for customer access' USING ERRCODE='55000';END IF;
 IF p_client_version IS DISTINCT FROM 'amendment-v1' THEN RAISE EXCEPTION 'an amendment-aware customer view is required' USING ERRCODE='22023';END IF;
 RETURN eogp.get_public_booking_offer_agreement(p_offer,p_hash);
END;
$function$;

CREATE FUNCTION eogp.decide_booking_offer_with_agreement_context(p_offer uuid,p_hash text,p_decision text,p_key text,p_request text,p_name bytea,p_note bytea,p_reason_code text,p_reason bytea,p_context jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE resolved jsonb;p_org uuid;issue eogp.booking_amendment_offer_issues%ROWTYPE;
BEGIN
 resolved:=eogp.resolve_booking_offer_capability(p_offer,p_hash);p_org:=(resolved->>'organizationId')::uuid;
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND offer_id=p_offer AND token_sha256=p_hash;
 IF issue.id IS NULL THEN
  IF p_context IS NOT NULL THEN RAISE EXCEPTION 'ordinary offer has no amendment context' USING ERRCODE='22023';END IF;
  RETURN eogp.decide_booking_offer_with_capability(p_offer,p_hash,p_decision,p_key,p_request,p_name,p_note,p_reason_code,p_reason);
 END IF;
 IF NOT issue.public_access_enabled THEN RAISE EXCEPTION 'amendment agreement was not published for customer access' USING ERRCODE='55000';END IF;
 RETURN eogp.decide_booking_offer_agreement(p_offer,p_hash,p_decision,p_key,p_request,p_name,p_note,p_reason_code,p_reason,p_context);
END;
$function$;

CREATE FUNCTION eogp.read_booking_amendment_offer_issue_review(p_org uuid,p_offer uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
BEGIN
 RETURN eogp.booking_amendment_agreement_issue_context(p_org,p_offer,p_actor);
END;
$function$;

CREATE FUNCTION eogp.read_booking_amendment_offer_issues(p_org uuid,p_offer uuid,p_actor uuid,p_before uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE prep eogp.booking_date_amendment_preparations%ROWTYPE;before_number integer;entries jsonb;next_id uuid;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 SELECT p.* INTO prep FROM eogp.booking_date_amendment_preparations p JOIN eogp.booking_offers o ON o.organization_id=p.organization_id AND o.draft_id=p.amendment_draft_id WHERE p.organization_id=p_org AND o.id=p_offer;
 IF prep.id IS NULL THEN RAISE EXCEPTION 'amendment offer not found' USING ERRCODE='P0002';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=prep.booking_id FOR SHARE;
 PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=p_offer FOR SHARE;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 IF p_before IS NOT NULL THEN
  SELECT r.revision_number INTO before_number FROM eogp.booking_amendment_offer_issues i JOIN eogp.booking_offer_revisions r ON r.organization_id=i.organization_id AND r.id=i.offer_revision_id
   WHERE i.organization_id=p_org AND i.offer_id=p_offer AND i.id=p_before;
  IF NOT FOUND THEN RAISE EXCEPTION 'amendment issue cursor is outside this offer' USING ERRCODE='22023';END IF;
 END IF;
 SELECT coalesce(jsonb_agg(item ORDER BY revision_number DESC),'[]'::jsonb) INTO entries FROM(
  SELECT r.revision_number,jsonb_build_object('issueId',i.id,'offerRevisionId',i.offer_revision_id,'offerRevisionNumber',r.revision_number,'offerState',r.state,
   'publicAccessEnabled',i.public_access_enabled,'canRequestLink',i.public_access_enabled AND i.issued_by_membership_id=p_actor AND cap.revoked_at IS NULL AND cap.use_count=0 AND cap.expires_at>clock_timestamp(),
   'issuedAt',cap.issued_at,'expiresAt',cap.expires_at,'revokedAt',cap.revoked_at,'useCount',cap.use_count,
   'customerLocale',i.customer_locale,'recipient',jsonb_build_object('eventId',event.id,'contactId',event.contact_id,
    'displayNameCiphertext',encode(event.display_name_ciphertext,'hex'),'emailCiphertext',encode(event.email_ciphertext,'hex')),
   'customerDecision',CASE WHEN i.public_access_enabled AND history.id IS NOT NULL THEN jsonb_build_object('decisionHistoryId',history.id,'decision',history.decision,'decidedAt',history.occurred_at,'displayedLocale',context.displayed_locale) END) item
  FROM eogp.booking_amendment_offer_issues i
  JOIN eogp.booking_offer_revisions r ON r.organization_id=i.organization_id AND r.id=i.offer_revision_id
  JOIN eogp.external_action_capabilities cap ON cap.organization_id=i.organization_id AND cap.offer_revision_id=i.offer_revision_id AND cap.token_sha256=i.token_sha256
  JOIN eogp.booking_amendment_recipient_events event ON event.organization_id=i.organization_id AND event.id=i.recipient_event_id
  LEFT JOIN eogp.booking_amendment_agreement_context_receipts context ON context.organization_id=i.organization_id AND context.issue_id=i.id AND context.capability_id=cap.id
  LEFT JOIN eogp.booking_offer_decision_history history ON history.organization_id=context.organization_id AND history.id=context.decision_history_id
  WHERE i.organization_id=p_org AND i.offer_id=p_offer AND (before_number IS NULL OR r.revision_number<before_number)
  ORDER BY r.revision_number DESC LIMIT 21
 ) page;
 IF jsonb_array_length(entries)=21 THEN next_id:=(entries->19->>'issueId')::uuid;entries:=entries-20;END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.offer_issues.read','booking_offer',p_offer);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 RETURN jsonb_build_object('offerId',p_offer,'bookingId',prep.booking_id,'historicalOnly',true,'entries',entries,'nextBeforeIssueId',next_id);
END;
$function$;

CREATE FUNCTION eogp.revoke_booking_amendment_offer_agreement(p_org uuid,p_offer uuid,p_issue uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
BEGIN
 RETURN eogp.revoke_booking_amendment_offer_issue(p_org,p_offer,p_issue,p_actor);
END;
$function$;

CREATE FUNCTION eogp.assert_booking_amendment_offer_issue_receipt(p_org uuid,p_offer uuid,p_actor uuid,p_hash text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND offer_id=p_offer AND token_sha256=p_hash AND public_access_enabled AND issued_by_membership_id=p_actor;
 IF issue.id IS NULL THEN RAISE EXCEPTION 'exact customer issue receipt not found' USING ERRCODE='P0002';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=issue.booking_id FOR SHARE;
 PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=p_offer FOR SHARE;
 PERFORM 1 FROM eogp.external_action_capabilities WHERE organization_id=p_org AND token_sha256=p_hash FOR SHARE;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.offer_link.receipt_read','booking_offer',p_offer,jsonb_build_object('issueId',issue.id,'offerRevisionId',issue.offer_revision_id));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
END;
$function$;

CREATE FUNCTION eogp.read_booking_amendment_offer_link_material(p_org uuid,p_offer uuid,p_issue uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;cap eogp.external_action_capabilities%ROWTYPE;revision eogp.booking_offer_revisions%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND offer_id=p_offer AND id=p_issue AND public_access_enabled AND issued_by_membership_id=p_actor;
 IF issue.id IS NULL THEN RAISE EXCEPTION 'current issuer link material not found' USING ERRCODE='P0002';END IF;
 PERFORM eogp.lock_booking_amendment_agreement_parents(p_org,issue.id,false);
 SELECT * INTO STRICT cap FROM eogp.external_action_capabilities WHERE organization_id=p_org AND token_sha256=issue.token_sha256 FOR SHARE;
 PERFORM eogp.assert_booking_amendment_issue_current(p_org,issue.token_sha256,p_actor);
 IF cap.revoked_at IS NOT NULL OR cap.use_count>=cap.max_uses OR cap.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'customer link is no longer active' USING ERRCODE='55000';END IF;
 SELECT * INTO STRICT revision FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND id=issue.offer_revision_id;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.offer_link.material_read','booking_offer',p_offer,jsonb_build_object('issueId',issue.id,'offerRevisionId',issue.offer_revision_id));
 PERFORM eogp.assert_booking_amendment_issue_current(p_org,issue.token_sha256,p_actor);
 RETURN jsonb_build_object('derivationNonce',issue.derivation_nonce,'reviewFingerprint',issue.issue_fingerprint,'expectedTokenHash',issue.token_sha256,
  'receipt',jsonb_build_object('issueId',issue.id,'offerId',p_offer,'offerRevisionId',issue.offer_revision_id,'revisionNumber',revision.revision_number,'state','issued',
   'validUntil',revision.valid_until,'capabilityId',cap.id,'bookingId',issue.booking_id,'expiresAt',issue.expires_at,'customerLocale',issue.customer_locale,'publicFingerprint',issue.public_fingerprint,'effectiveAmendment',false,'publicAccessEnabled',true));
END;
$function$;

-- Only reviewed adapters are executable by the API role;239/240 engines and all
-- companion tables remain private. Auth/worker/PUBLIC receive no new authority.
REVOKE ALL ON FUNCTION eogp.get_public_booking_offer_with_agreement_context(uuid,text,text),
 eogp.decide_booking_offer_with_agreement_context(uuid,text,text,text,text,bytea,bytea,text,bytea,jsonb),
 eogp.read_booking_amendment_offer_issue_review(uuid,uuid,uuid),eogp.read_booking_amendment_offer_issues(uuid,uuid,uuid,uuid),
 eogp.revoke_booking_amendment_offer_agreement(uuid,uuid,uuid,uuid),eogp.assert_booking_amendment_offer_issue_receipt(uuid,uuid,uuid,text),
 eogp.read_booking_amendment_offer_link_material(uuid,uuid,uuid,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

GRANT EXECUTE ON FUNCTION eogp.issue_booking_amendment_offer_agreement(uuid,uuid,uuid,text,text,text),
 eogp.get_public_booking_offer_with_agreement_context(uuid,text,text),
 eogp.decide_booking_offer_with_agreement_context(uuid,text,text,text,text,bytea,bytea,text,bytea,jsonb),
 eogp.read_booking_amendment_offer_issue_review(uuid,uuid,uuid),eogp.read_booking_amendment_offer_issues(uuid,uuid,uuid,uuid),
 eogp.revoke_booking_amendment_offer_agreement(uuid,uuid,uuid,uuid),eogp.assert_booking_amendment_offer_issue_receipt(uuid,uuid,uuid,text),
 eogp.read_booking_amendment_offer_link_material(uuid,uuid,uuid,uuid)
 TO eventor_runtime;


-- Retained management must remain reachable without opening a separately
-- protected proposal draft. This locator returns IDs/lifecycle only.
CREATE FUNCTION eogp.read_booking_amendment_issue_reference(p_org uuid,p_booking uuid,p_request uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE target uuid;offer jsonb;allowed boolean:=false;
BEGIN
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 BEGIN
  PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);allowed:=true;
 EXCEPTION WHEN insufficient_privilege THEN allowed:=false;END;
 IF NOT allowed THEN RETURN jsonb_build_object('bookingId',p_booking,'requestId',p_request,'canManageIssues',false,'offer',NULL);END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=p_booking AND id=p_request) THEN RAISE EXCEPTION 'date-change request not found' USING ERRCODE='P0002';END IF;
 SELECT o.id INTO target FROM eogp.booking_date_amendment_preparations p JOIN eogp.booking_offers o ON o.organization_id=p.organization_id AND o.draft_id=p.amendment_draft_id WHERE p.organization_id=p_org AND p.booking_id=p_booking AND p.request_id=p_request;
 IF target IS NOT NULL THEN
  PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=target FOR SHARE;
  SELECT jsonb_build_object('offerId',o.id,'offerRevisionId',r.id,'offerState',o.status) INTO offer FROM eogp.booking_offers o JOIN eogp.booking_offer_revisions r ON r.organization_id=o.organization_id AND r.offer_id=o.id WHERE o.organization_id=p_org AND o.id=target ORDER BY r.revision_number DESC LIMIT 1;
 END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.issue_reference.read','booking',p_booking,jsonb_build_object('requestId',p_request,'offerId',target));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 RETURN jsonb_build_object('bookingId',p_booking,'requestId',p_request,'canManageIssues',true,'offer',offer);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_issue_reference(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_booking_amendment_issue_reference(uuid,uuid,uuid,uuid) TO eventor_runtime;
