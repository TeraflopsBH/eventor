-- Date-only amendment fulfillment and exact current/retained source adapters
-- (ADR0063). Forward migration; published migrations 1–245 remain unchanged.
ALTER TABLE eogp.booking_amendment_offer_issues ADD CONSTRAINT booking_amendment_issues_book_id_unique UNIQUE(organization_id,booking_id,id);
ALTER TABLE eogp.booking_commercial_source_versions ADD COLUMN amendment_issue_id uuid;
ALTER TABLE eogp.booking_commercial_source_versions ADD CONSTRAINT commercial_source_amendment_issue_fk
 FOREIGN KEY(organization_id,booking_id,amendment_issue_id) REFERENCES eogp.booking_amendment_offer_issues(organization_id,booking_id,id);
ALTER TABLE eogp.booking_commercial_source_versions DROP CONSTRAINT booking_commercial_source_versions_version_number_check;
ALTER TABLE eogp.booking_commercial_source_versions DROP CONSTRAINT booking_commercial_source_versions_source_kind_check;
ALTER TABLE eogp.booking_commercial_source_versions ADD CONSTRAINT commercial_source_supported_shape CHECK(
 (version_number=1 AND source_kind='initial_snapshot' AND amendment_issue_id IS NULL)
 OR (version_number=2 AND source_kind='amendment_offer' AND amendment_issue_id IS NOT NULL));

CREATE TABLE eogp.booking_amendment_effects (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,booking_id uuid NOT NULL,issue_id uuid NOT NULL,
 prior_source_version_id uuid NOT NULL,source_version_id uuid NOT NULL,
 actor_membership_id uuid NOT NULL,prior_booking_revision integer NOT NULL CHECK(prior_booking_revision>0),
 booking_revision integer NOT NULL CHECK(booking_revision=prior_booking_revision+1),
 intent_sha256 text NOT NULL CHECK(intent_sha256~'^[a-f0-9]{64}$'),
 review_fingerprint text NOT NULL CHECK(review_fingerprint~'^[a-f0-9]{64}$'),
 customer_decision_id uuid NOT NULL,evidence_fingerprint text NOT NULL CHECK(evidence_fingerprint~'^[a-f0-9]{64}$'),
 commercial_snapshot jsonb NOT NULL CHECK(jsonb_typeof(commercial_snapshot)='object'),
 snapshot_sha256 text NOT NULL CHECK(snapshot_sha256~'^[a-f0-9]{64}$'),
 original_reference_starts_at timestamptz NOT NULL CHECK(isfinite(original_reference_starts_at)),
 proposed_reference_starts_at timestamptz NOT NULL CHECK(isfinite(proposed_reference_starts_at)),
 old_space_ids uuid[] NOT NULL,old_resource_ids uuid[] NOT NULL,new_space_ids uuid[] NOT NULL,new_resource_ids uuid[] NOT NULL,
 applied_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(applied_at)),
 UNIQUE(organization_id,id),UNIQUE(organization_id,booking_id,id),UNIQUE(organization_id,booking_id,issue_id),UNIQUE(organization_id,booking_id,source_version_id),
 FOREIGN KEY(organization_id,booking_id,issue_id) REFERENCES eogp.booking_amendment_offer_issues(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,prior_source_version_id) REFERENCES eogp.booking_commercial_source_versions(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,source_version_id) REFERENCES eogp.booking_commercial_source_versions(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,customer_decision_id) REFERENCES eogp.booking_offer_decision_history(organization_id,id),
 CHECK(prior_source_version_id<>source_version_id),CHECK(cardinality(old_space_ids)>0),
 CHECK(cardinality(old_space_ids)=cardinality(new_space_ids)),CHECK(cardinality(old_resource_ids)=cardinality(new_resource_ids))
);
ALTER TABLE eogp.booking_amendment_effects ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_amendment_effects FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_amendment_effects_owner ON eogp.booking_amendment_effects TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_amendment_effects FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_amendment_effects_append_only BEFORE UPDATE OR DELETE ON eogp.booking_amendment_effects
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

-- Check fresh hold insertions after natural-key receipt recovery. Existing
-- primitive retries keep their original identity without creating a new hold.
CREATE FUNCTION eogp.guard_applied_amendment_hold_target() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE draft_id uuid;
BEGIN
 IF NEW.status='held' AND NEW.booking_draft_revision_id IS NOT NULL THEN
  PERFORM eogp.lock_booking_draft_reservation_parent(NEW.organization_id,NEW.booking_draft_revision_id);
  SELECT revision.draft_id INTO draft_id FROM eogp.booking_draft_revisions revision
  WHERE revision.organization_id=NEW.organization_id AND revision.id=NEW.booking_draft_revision_id;
  IF EXISTS(SELECT 1 FROM eogp.booking_amendment_effects effect JOIN eogp.booking_amendment_offer_issues issue
   ON issue.organization_id=effect.organization_id AND issue.id=effect.issue_id AND issue.booking_id=effect.booking_id
   WHERE issue.organization_id=NEW.organization_id AND (issue.commercial_context->>'draftId')::uuid=draft_id) THEN
   RAISE EXCEPTION 'an applied amendment proposal cannot receive new reservation holds' USING ERRCODE='55000';END IF;
 END IF;
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.guard_applied_amendment_hold_target() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
-- Alphabetical BEFORE order retains the draft parent before capacity/catalog
-- triggers even for owning direct hold insertions.
CREATE TRIGGER amendment_proposal_hold_scope BEFORE INSERT ON eogp.resource_reservations
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_applied_amendment_hold_target();
CREATE TRIGGER amendment_proposal_hold_scope BEFORE INSERT ON eogp.venue_space_time_blocks
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_applied_amendment_hold_target();

-- Confirmed-booking writers must also retain their parent before inventory.
-- Otherwise their later booking FK wait can cycle with apply's book -> pool.
-- Retain existing scopes, natural receipts, future-expiry checks and ACLs.
DO $booking_reservation_parent_order$
DECLARE signature text;definition text;marker text:=$marker$    IF p_booking_draft_revision_id IS NOT NULL THEN
      PERFORM eogp.lock_booking_draft_reservation_parent(p_organization_id,p_booking_draft_revision_id);
    END IF;
$marker$;addition text:=$addition$    IF p_booking_id IS NOT NULL THEN
      PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_organization_id AND id=p_booking_id FOR SHARE;
    END IF;
$addition$;
BEGIN
 FOREACH signature IN ARRAY ARRAY[
  'eogp.reserve_pooled_resource(uuid,uuid,uuid,uuid,uuid,timestamptz,timestamptz,integer,timestamptz,text)',
  'eogp.reserve_resource_unit(uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text)'
 ] LOOP
  definition:=pg_get_functiondef(signature::regprocedure);
  IF (length(definition)-length(replace(definition,marker,'')))/length(marker)<>1 THEN RAISE EXCEPTION 'unexpected reservation parent owner: %',signature;END IF;
  EXECUTE replace(definition,marker,marker||addition);
 END LOOP;
END;
$booking_reservation_parent_order$;

CREATE FUNCTION eogp.booking_amendment_commercial_document(p_org uuid,p_issue uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
 SELECT jsonb_build_object('customerTerms',r.terms_snapshot||jsonb_build_object('offerId',i.offer_id,'offerRevisionId',r.id,
  'draftRevisionId',r.draft_revision_id,'customerAcceptedAt',r.accepted_at,'amendmentIssueId',i.id,'amendmentContext',i.customer_preview),
  'price',jsonb_build_object('currency',r.currency,'subtotal',r.subtotal,'taxAmount',r.tax_amount,'totalAmount',r.total_amount,'terms',r.terms_snapshot),
  'cancellationPolicyRevisionId',r.cancellation_policy_revision_id)
 FROM eogp.booking_amendment_offer_issues i JOIN eogp.booking_offer_revisions r ON r.organization_id=i.organization_id AND r.offer_id=i.offer_id AND r.id=i.offer_revision_id
 WHERE i.organization_id=p_org AND i.id=p_issue AND i.public_access_enabled AND r.state='accepted' AND eogp.current_organization_id()=p_org;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_amendment_commercial_document(uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE OR REPLACE FUNCTION eogp.guard_initial_booking_commercial_source() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF NEW.source_kind='initial_snapshot' AND NEW.version_number=1 AND NEW.amendment_issue_id IS NULL THEN
  IF NOT EXISTS(SELECT 1 FROM eogp.booking_records b JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=b.organization_id AND s.booking_id=b.id
   WHERE b.organization_id=NEW.organization_id AND b.id=NEW.booking_id AND s.id=NEW.initial_snapshot_id
    AND b.source_offer_revision_id=NEW.offer_revision_id AND s.offer_revision_id=NEW.offer_revision_id) THEN
   RAISE EXCEPTION 'commercial source must reference the matching recorded initial snapshot' USING ERRCODE='23514';END IF;
 ELSIF NEW.source_kind='amendment_offer' AND NEW.version_number=2 THEN
  IF NOT EXISTS(SELECT 1 FROM eogp.booking_amendment_offer_issues i JOIN eogp.booking_commercial_source_versions base
   ON base.organization_id=i.organization_id AND base.booking_id=i.booking_id AND base.id=i.source_version_id
   WHERE i.organization_id=NEW.organization_id AND i.booking_id=NEW.booking_id AND i.id=NEW.amendment_issue_id AND i.public_access_enabled
    AND i.offer_revision_id=NEW.offer_revision_id AND base.version_number=1 AND base.source_kind='initial_snapshot' AND base.initial_snapshot_id=NEW.initial_snapshot_id) THEN
   RAISE EXCEPTION 'amendment source requires exact published initial-source lineage' USING ERRCODE='23514';END IF;
 ELSE RAISE EXCEPTION 'unsupported commercial source' USING ERRCODE='23514';END IF;
 RETURN NEW;
END;
$function$;

-- A current-terms projection has its own identity; never impersonate an
-- original booking_confirmed_snapshots row with amended financial terms.
CREATE FUNCTION eogp.lock_booking_current_commercial_terms(p_org uuid,p_booking uuid)
RETURNS TABLE(organization_id uuid,booking_id uuid,source_version_id uuid,source_kind text,initial_snapshot_id uuid,offer_revision_id uuid,
 cancellation_policy_revision_id uuid,customer_terms_snapshot jsonb,price_snapshot jsonb,snapshot_sha256 text,recorded_at timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE b eogp.booking_records%ROWTYPE;v eogp.booking_commercial_source_versions%ROWTYPE;s eogp.booking_confirmed_snapshots%ROWTYPE;e eogp.booking_amendment_effects%ROWTYPE;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL THEN RAISE EXCEPTION 'exact commercial source scope required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'commercial source tenant mismatch' USING ERRCODE='42501';END IF;
 SELECT book.* INTO b FROM eogp.booking_records book WHERE book.organization_id=p_org AND book.id=p_booking FOR SHARE;IF NOT FOUND THEN RETURN;END IF;
 SELECT version.* INTO v FROM eogp.booking_commercial_source_heads h JOIN eogp.booking_commercial_source_versions version
 ON version.organization_id=h.organization_id AND version.booking_id=h.booking_id AND version.id=h.current_version_id
 WHERE h.organization_id=p_org AND h.booking_id=p_booking FOR SHARE OF h,version;
 SELECT original.* INTO s FROM eogp.booking_confirmed_snapshots original WHERE original.organization_id=p_org AND original.booking_id=p_booking FOR SHARE;
 IF s.id IS NULL THEN IF v.id IS NOT NULL THEN RAISE EXCEPTION 'recorded commercial source is inconsistent' USING ERRCODE='55000';END IF;RETURN;END IF;
 IF v.id IS NULL OR (v.source_kind='initial_snapshot' AND v.version_number=1 AND v.initial_snapshot_id=s.id AND v.offer_revision_id=s.offer_revision_id AND v.offer_revision_id=b.source_offer_revision_id) THEN
  RETURN QUERY SELECT p_org,p_booking,v.id,'initial_snapshot'::text,s.id,s.offer_revision_id,s.cancellation_policy_revision_id,s.customer_terms_snapshot,s.price_snapshot,s.snapshot_sha256,s.created_at;
 ELSIF v.source_kind='amendment_offer' AND v.version_number=2 AND v.initial_snapshot_id=s.id THEN
  SELECT effect.* INTO e FROM eogp.booking_amendment_effects effect WHERE effect.organization_id=p_org AND effect.booking_id=p_booking AND effect.source_version_id=v.id AND effect.issue_id=v.amendment_issue_id;
  IF e.id IS NULL OR NOT EXISTS(SELECT 1 FROM eogp.booking_amendment_offer_issues i WHERE i.organization_id=p_org AND i.booking_id=p_booking AND i.id=e.issue_id AND i.offer_revision_id=v.offer_revision_id)
   OR e.snapshot_sha256<>encode(sha256(convert_to(e.commercial_snapshot::text,'UTF8')),'hex') THEN RAISE EXCEPTION 'amendment commercial source is inconsistent' USING ERRCODE='55000';END IF;
  RETURN QUERY SELECT p_org,p_booking,v.id,v.source_kind,s.id,v.offer_revision_id,(e.commercial_snapshot->>'cancellationPolicyRevisionId')::uuid,
   e.commercial_snapshot->'customerTerms',e.commercial_snapshot->'price',e.snapshot_sha256,e.applied_at;
 ELSE RAISE EXCEPTION 'unsupported current commercial source' USING ERRCODE='55000';END IF;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.lock_booking_current_commercial_terms(uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Adapt the current-term owners, preserving their initial behavior,
-- signatures/ACLs and historical replay branches. The projection is not an
-- original snapshot row and deliberately has no fabricated snapshot id.
DO $adapt_current_terms$
DECLARE signature text;definition text;
BEGIN
 FOREACH signature IN ARRAY ARRAY[
  'eogp.preview_booking_cancellation(uuid,uuid,uuid,integer,uuid)',
  'eogp.execute_booking_cancellation(uuid,uuid,uuid,uuid,integer,text)',
  'eogp.assert_booking_cancellation_request_policy(uuid,uuid)',
  'eogp.decide_booking_cancellation_request(uuid,uuid,uuid,uuid,text,text)',
  'eogp.enforce_booking_cancellation_pinned_policy()'
 ] LOOP
  definition:=pg_get_functiondef(signature::regprocedure);
  IF position('eogp.lock_supported_current_cancellation_snapshot(' IN definition)=0 THEN RAISE EXCEPTION 'unexpected current cancellation owner: %',signature;END IF;
  definition:=replace(definition,'eogp.lock_supported_current_cancellation_snapshot(','eogp.lock_booking_current_commercial_terms(');
  definition:=replace(definition,'v_snapshot eogp.booking_confirmed_snapshots%ROWTYPE','v_snapshot record');
  EXECUTE definition;
 END LOOP;
END;
$adapt_current_terms$;

CREATE OR REPLACE FUNCTION eogp.lock_initial_booking_source_for_registration(p_org uuid,p_booking uuid)
RETURNS eogp.booking_commercial_source_versions LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE terms record;version eogp.booking_commercial_source_versions%ROWTYPE;
BEGIN
 SELECT * INTO terms FROM eogp.lock_booking_current_commercial_terms(p_org,p_booking);
 IF NOT FOUND OR terms.source_version_id IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO STRICT version FROM eogp.booking_commercial_source_versions WHERE organization_id=p_org AND booking_id=p_booking AND id=terms.source_version_id FOR SHARE;
 RETURN version;
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.assert_booking_cancellation_request_current_source(p_org uuid,p_booking uuid,p_request uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE terms record;observed eogp.booking_commercial_source_versions%ROWTYPE;
BEGIN
 IF p_request IS NULL THEN RAISE EXCEPTION 'exact cancellation approval source scope is required' USING ERRCODE='22023';END IF;
 SELECT * INTO terms FROM eogp.lock_booking_current_commercial_terms(p_org,p_booking);
 IF NOT FOUND THEN RAISE EXCEPTION 'cancellation source is unavailable' USING ERRCODE='55000';END IF;
 SELECT version.* INTO observed FROM eogp.booking_cancellation_request_sources source JOIN eogp.booking_commercial_source_versions version
 ON version.organization_id=source.organization_id AND version.booking_id=source.booking_id AND version.id=source.observed_source_version_id
 WHERE source.organization_id=p_org AND source.booking_id=p_booking AND source.request_id=p_request FOR SHARE OF version;
 IF NOT FOUND THEN
  IF terms.source_kind='initial_snapshot' THEN RETURN;END IF;
 ELSIF observed.id=terms.source_version_id OR (terms.source_version_id IS NULL AND observed.source_kind='initial_snapshot' AND observed.version_number=1
  AND observed.initial_snapshot_id=terms.initial_snapshot_id AND observed.offer_revision_id=terms.offer_revision_id) THEN RETURN;
 END IF;
 RAISE EXCEPTION 'cancellation request source changed; a fresh request review is required' USING ERRCODE='40001';
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.assert_booking_cancellation_capability_current_source(p_org uuid,p_booking uuid,p_capability uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE terms record;observed eogp.booking_commercial_source_versions%ROWTYPE;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL OR p_capability IS NULL THEN RAISE EXCEPTION 'exact cancellation request capability source scope is required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'cancellation request capability source tenant mismatch' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.external_action_capabilities WHERE organization_id=p_org AND booking_id=p_booking AND id=p_capability AND action_code='booking_cancellation_request') THEN RAISE EXCEPTION 'request capability source is unavailable' USING ERRCODE='P0002';END IF;
 SELECT * INTO terms FROM eogp.lock_booking_current_commercial_terms(p_org,p_booking);
 IF NOT FOUND THEN RAISE EXCEPTION 'cancellation source is unavailable' USING ERRCODE='55000';END IF;
 SELECT version.* INTO observed FROM eogp.booking_cancellation_capability_sources source JOIN eogp.booking_commercial_source_versions version
 ON version.organization_id=source.organization_id AND version.booking_id=source.booking_id AND version.id=source.observed_source_version_id
 WHERE source.organization_id=p_org AND source.booking_id=p_booking AND source.capability_id=p_capability FOR SHARE OF version;
 IF NOT FOUND THEN
  IF terms.source_kind='initial_snapshot' THEN RETURN;END IF;
 ELSIF observed.id=terms.source_version_id OR (terms.source_version_id IS NULL AND observed.source_kind='initial_snapshot' AND observed.version_number=1
  AND observed.initial_snapshot_id=terms.initial_snapshot_id AND observed.offer_revision_id=terms.offer_revision_id) THEN RETURN;
 END IF;
 RAISE EXCEPTION 'cancellation link source changed; a fresh link is required' USING ERRCODE='40001';
END;
$function$;

CREATE OR REPLACE FUNCTION eogp.read_retained_initial_booking_policy(p_org uuid,p_booking uuid,p_version uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE policy_id uuid;
BEGIN
 IF p_org IS NULL OR p_booking IS NULL THEN RAISE EXCEPTION 'exact retained booking policy scope is required' USING ERRCODE='22023';END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'retained policy tenant mismatch' USING ERRCODE='42501';END IF;
 IF p_version IS NULL THEN
  SELECT cancellation_policy_revision_id INTO policy_id FROM eogp.booking_confirmed_snapshots WHERE organization_id=p_org AND booking_id=p_booking;
 ELSE
  SELECT CASE WHEN v.source_kind='initial_snapshot' AND v.version_number=1 AND v.offer_revision_id=s.offer_revision_id AND v.offer_revision_id=b.source_offer_revision_id THEN s.cancellation_policy_revision_id
   WHEN v.source_kind='amendment_offer' AND v.version_number=2 AND e.issue_id=v.amendment_issue_id AND encode(sha256(convert_to(e.commercial_snapshot::text,'UTF8')),'hex')=e.snapshot_sha256
    THEN (e.commercial_snapshot->>'cancellationPolicyRevisionId')::uuid END INTO policy_id
  FROM eogp.booking_commercial_source_versions v JOIN eogp.booking_records b ON b.organization_id=v.organization_id AND b.id=v.booking_id
  JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=v.organization_id AND s.booking_id=v.booking_id AND s.id=v.initial_snapshot_id
  LEFT JOIN eogp.booking_amendment_effects e ON e.organization_id=v.organization_id AND e.booking_id=v.booking_id AND e.source_version_id=v.id
  WHERE v.organization_id=p_org AND v.booking_id=p_booking AND v.id=p_version;
 END IF;
 RETURN policy_id;
END;
$function$;

-- Fresh execution must check the request's recorded source even when the new
-- agreement happens to retain the same policy. Committed effect retries return
-- before this guard, preserving their original receipt.
DO $fresh_cancellation$
DECLARE definition text;marker text:='  IF v_booking.status<>''confirmed'' THEN';
BEGIN
 definition:=pg_get_functiondef('eogp.execute_booking_cancellation(uuid,uuid,uuid,uuid,integer,text)'::regprocedure);
 IF position(marker IN definition)=0 THEN RAISE EXCEPTION 'unexpected cancellation execution marker';END IF;
 definition:=replace(definition,marker,'  PERFORM eogp.assert_booking_cancellation_request_current_source(p_organization_id,p_booking_id,p_cancellation_request_id);'||chr(10)||marker);
 EXECUTE definition;
END;
$fresh_cancellation$;

CREATE FUNCTION eogp.guard_booking_amendment_effect() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE evidence jsonb;issue eogp.booking_amendment_offer_issues%ROWTYPE;version eogp.booking_commercial_source_versions%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(NEW.organization_id,NEW.actor_membership_id,ARRAY['booking.confirm']);
 SELECT * INTO STRICT issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=NEW.organization_id AND booking_id=NEW.booking_id AND id=NEW.issue_id AND public_access_enabled;
 SELECT * INTO STRICT version FROM eogp.booking_commercial_source_versions WHERE organization_id=NEW.organization_id AND booking_id=NEW.booking_id AND id=NEW.source_version_id;
 evidence:=eogp.read_booking_amendment_commercial_evidence(NEW.organization_id,NEW.issue_id,NEW.actor_membership_id);
 IF NOT coalesce((evidence->>'commercialEvidenceComplete')::boolean,false) OR NEW.evidence_fingerprint IS DISTINCT FROM evidence->>'evidenceFingerprint'
  OR NEW.customer_decision_id IS DISTINCT FROM (evidence->'customerDecision'->>'decisionHistoryId')::uuid
  OR (NEW.commercial_snapshot#>>'{customerTerms,customerAcceptedAt}')::timestamptz IS DISTINCT FROM (evidence->'customerDecision'->>'decidedAt')::timestamptz
  OR NEW.prior_source_version_id IS DISTINCT FROM issue.source_version_id OR version.amendment_issue_id IS DISTINCT FROM issue.id
  OR version.source_kind<>'amendment_offer' OR version.version_number<>2
  OR NEW.commercial_snapshot IS DISTINCT FROM eogp.booking_amendment_commercial_document(NEW.organization_id,NEW.issue_id)
  OR NEW.snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(NEW.commercial_snapshot::text,'UTF8')),'hex') THEN
  RAISE EXCEPTION 'effect requires the exact acknowledged and approved agreement' USING ERRCODE='23514';END IF;
 PERFORM eogp.assert_booking_commercial_permission_current(NEW.organization_id,NEW.actor_membership_id,ARRAY['booking.confirm']);
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.guard_booking_amendment_effect() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_amendment_effects_exact BEFORE INSERT ON eogp.booking_amendment_effects
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_amendment_effect();

CREATE FUNCTION eogp.guard_booking_commercial_head_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF TG_OP='DELETE' OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.booking_id IS DISTINCT FROM OLD.booking_id THEN
  RAISE EXCEPTION 'commercial source head identity cannot be removed or rewritten' USING ERRCODE='55000';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_amendment_effects e JOIN eogp.booking_commercial_source_versions v
  ON v.organization_id=e.organization_id AND v.booking_id=e.booking_id AND v.id=e.source_version_id
  JOIN eogp.booking_records b ON b.organization_id=e.organization_id AND b.id=e.booking_id
  WHERE e.organization_id=NEW.organization_id AND e.booking_id=NEW.booking_id AND e.prior_source_version_id=OLD.current_version_id
   AND e.source_version_id=NEW.current_version_id AND v.source_kind='amendment_offer' AND v.version_number=2
   AND b.revision_number=e.booking_revision AND b.status='confirmed') THEN
  RAISE EXCEPTION 'head transition requires its complete same-booking amendment effect' USING ERRCODE='23514';END IF;
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.guard_booking_commercial_head_transition() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
DROP TRIGGER booking_commercial_source_heads_initial_only ON eogp.booking_commercial_source_heads;
CREATE TRIGGER booking_commercial_source_heads_effect_only BEFORE UPDATE OR DELETE ON eogp.booking_commercial_source_heads
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_commercial_head_transition();

CREATE FUNCTION eogp.assert_booking_amendment_effect_complete(p_org uuid,p_version uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE e eogp.booking_amendment_effects%ROWTYPE;delta interval;actual jsonb;expected jsonb;
BEGIN
 SELECT * INTO e FROM eogp.booking_amendment_effects WHERE organization_id=p_org AND source_version_id=p_version;
 IF e.id IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org OR NOT EXISTS(
  SELECT 1 FROM eogp.booking_commercial_source_heads h JOIN eogp.booking_records b ON b.organization_id=h.organization_id AND b.id=h.booking_id
  WHERE h.organization_id=p_org AND h.booking_id=e.booking_id AND h.current_version_id=e.source_version_id AND b.revision_number=e.booking_revision AND b.status='confirmed') THEN
  RAISE EXCEPTION 'amendment source requires its committed head/effect/booking transition' USING ERRCODE='23514';END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_amendment_offer_issues issue JOIN eogp.booking_drafts draft
  ON draft.organization_id=issue.organization_id AND draft.id=(issue.commercial_context->>'draftId')::uuid
  JOIN eogp.booking_draft_revisions revision ON revision.organization_id=draft.organization_id AND revision.draft_id=draft.id AND revision.revision_number=draft.current_revision_number
  WHERE issue.organization_id=p_org AND issue.id=e.issue_id AND draft.status='confirmed' AND revision.id=(issue.commercial_context->>'draftRevisionId')::uuid) THEN
  RAISE EXCEPTION 'applied amendment requires its exact confirmed proposal draft' USING ERRCODE='23514';END IF;
 delta:=e.proposed_reference_starts_at-e.original_reference_starts_at;
 IF (SELECT array_agg(old_id.id ORDER BY old_id.id) FROM unnest(e.old_space_ids) AS old_id(id)) IS DISTINCT FROM (SELECT array_agg(block.source_space_block_id ORDER BY block.source_space_block_id) FROM eogp.booking_date_change_blocks block JOIN eogp.booking_amendment_offer_issues issue ON issue.organization_id=block.organization_id AND issue.booking_id=block.booking_id AND (issue.commercial_context->>'requestId')::uuid=block.request_id WHERE issue.organization_id=p_org AND issue.id=e.issue_id AND block.source_space_block_id IS NOT NULL) THEN
  RAISE EXCEPTION 'effect must retain the entire reviewed original space footprint' USING ERRCODE='23514';END IF;
 IF (SELECT array_agg(old_id.id ORDER BY old_id.id) FROM unnest(e.old_resource_ids) AS old_id(id)) IS DISTINCT FROM (SELECT array_agg(block.source_resource_reservation_id ORDER BY block.source_resource_reservation_id) FROM eogp.booking_date_change_blocks block JOIN eogp.booking_amendment_offer_issues issue ON issue.organization_id=block.organization_id AND issue.booking_id=block.booking_id AND (issue.commercial_context->>'requestId')::uuid=block.request_id WHERE issue.organization_id=p_org AND issue.id=e.issue_id AND block.source_resource_reservation_id IS NOT NULL) THEN
  RAISE EXCEPTION 'effect must retain the entire reviewed original resource footprint' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM unnest(e.old_space_ids) AS old_id(id) WHERE NOT EXISTS(SELECT 1 FROM eogp.venue_space_time_blocks r WHERE r.organization_id=p_org AND r.booking_id=e.booking_id AND r.id=old_id.id AND r.status='released'))
  OR EXISTS(SELECT 1 FROM unnest(e.old_resource_ids) AS old_id(id) WHERE NOT EXISTS(SELECT 1 FROM eogp.resource_reservations r WHERE r.organization_id=p_org AND r.booking_id=e.booking_id AND r.id=old_id.id AND r.status='released')) THEN
  RAISE EXCEPTION 'original protection must remain as released historical rows' USING ERRCODE='23514';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_array(venue_space_id,starts_at+delta,ends_at+delta) ORDER BY venue_space_id,starts_at,ends_at),'[]') INTO expected
 FROM eogp.venue_space_time_blocks WHERE organization_id=p_org AND booking_id=e.booking_id AND id=ANY(e.old_space_ids);
 SELECT coalesce(jsonb_agg(jsonb_build_array(venue_space_id,starts_at,ends_at) ORDER BY venue_space_id,starts_at,ends_at),'[]') INTO actual
 FROM eogp.venue_space_time_blocks WHERE organization_id=p_org AND booking_id=e.booking_id AND status='confirmed' AND id=ANY(e.new_space_ids);
 IF actual IS DISTINCT FROM expected OR (SELECT count(*) FROM eogp.venue_space_time_blocks WHERE organization_id=p_org AND booking_id=e.booking_id AND status='confirmed')<>cardinality(e.new_space_ids) THEN
  RAISE EXCEPTION 'replacement space protection does not match the approved shift' USING ERRCODE='23514';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_array(resource_pool_id,resource_unit_id,booking_resource_line_id,quantity,starts_at+delta,ends_at+delta)
  ORDER BY resource_pool_id,resource_unit_id,booking_resource_line_id,starts_at,ends_at,quantity),'[]') INTO expected
 FROM eogp.resource_reservations WHERE organization_id=p_org AND booking_id=e.booking_id AND id=ANY(e.old_resource_ids);
 SELECT coalesce(jsonb_agg(jsonb_build_array(resource_pool_id,resource_unit_id,booking_resource_line_id,quantity,starts_at,ends_at)
  ORDER BY resource_pool_id,resource_unit_id,booking_resource_line_id,starts_at,ends_at,quantity),'[]') INTO actual
 FROM eogp.resource_reservations WHERE organization_id=p_org AND booking_id=e.booking_id AND status='confirmed' AND id=ANY(e.new_resource_ids);
 IF actual IS DISTINCT FROM expected OR (SELECT count(*) FROM eogp.resource_reservations WHERE organization_id=p_org AND booking_id=e.booking_id AND status='confirmed')<>cardinality(e.new_resource_ids) THEN
  RAISE EXCEPTION 'replacement resource protection does not match the approved shift' USING ERRCODE='23514';END IF;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_amendment_effect_complete(uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.check_booking_amendment_source_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF NEW.source_kind='amendment_offer' THEN PERFORM eogp.assert_booking_amendment_effect_complete(NEW.organization_id,NEW.id);END IF;
 RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.check_booking_amendment_source_complete() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE CONSTRAINT TRIGGER booking_amendment_source_complete AFTER INSERT ON eogp.booking_commercial_source_versions
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_booking_amendment_source_complete();

CREATE FUNCTION eogp.booking_amendment_effect_receipt(p_org uuid,p_effect uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
 SELECT jsonb_build_object('bookingId',e.booking_id,'issueId',e.issue_id,'effectId',e.id,'sourceVersionId',e.source_version_id,
  'sourceVersionNumber',2,'bookingRevision',e.booking_revision,'appliedAt',e.applied_at,'effectiveAmendment',true)
 FROM eogp.booking_amendment_effects e WHERE e.organization_id=p_org AND e.id=p_effect AND eogp.current_organization_id()=p_org;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_amendment_effect_receipt(uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.booking_amendment_apply_context(p_org uuid,p_issue uuid,p_actor uuid,p_for_write boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;b eogp.booking_records%ROWTYPE;r eogp.booking_date_change_requests%ROWTYPE;
 review jsonb;source jsonb;target jsonb;data jsonb;effect uuid;current_draft uuid;current_draft_status text;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 IF p_issue IS NULL OR p_for_write IS NULL THEN RAISE EXCEPTION 'exact amendment apply scope required' USING ERRCODE='22023';END IF;
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND id=p_issue AND public_access_enabled;
 IF NOT FOUND THEN RAISE EXCEPTION 'published amendment issue not found' USING ERRCODE='P0002';END IF;
 IF p_for_write THEN SELECT * INTO b FROM eogp.booking_records WHERE organization_id=p_org AND id=issue.booking_id FOR UPDATE;
 ELSE SELECT * INTO b FROM eogp.booking_records WHERE organization_id=p_org AND id=issue.booking_id FOR SHARE;END IF;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 SELECT id INTO effect FROM eogp.booking_amendment_effects WHERE organization_id=p_org AND booking_id=issue.booking_id AND issue_id=p_issue;
 IF effect IS NOT NULL THEN RETURN jsonb_build_object('bookingId',b.id,'issueId',issue.id,'appliedReceipt',eogp.booking_amendment_effect_receipt(p_org,effect),'canApply',false);END IF;
 PERFORM 1 FROM eogp.booking_commercial_source_heads h JOIN eogp.booking_commercial_source_versions v
 ON v.organization_id=h.organization_id AND v.booking_id=h.booking_id AND v.id=h.current_version_id
 WHERE h.organization_id=p_org AND h.booking_id=b.id FOR SHARE OF h,v;
 SELECT * INTO STRICT r FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=b.id AND id=(issue.commercial_context->>'requestId')::uuid FOR SHARE;
 IF p_for_write THEN
  PERFORM 1 FROM eogp.booking_drafts WHERE organization_id=p_org AND id=(issue.commercial_context->>'draftId')::uuid FOR UPDATE;
  PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=issue.offer_id FOR UPDATE;
  PERFORM 1 FROM eogp.booking_offer_revisions WHERE organization_id=p_org AND id=issue.offer_revision_id FOR UPDATE;
 END IF;
 review:=eogp.read_booking_amendment_source_review(p_org,p_issue,p_actor);
 SELECT dr.id,d.status INTO current_draft,current_draft_status FROM eogp.booking_drafts d JOIN eogp.booking_draft_revisions dr
 ON dr.organization_id=d.organization_id AND dr.draft_id=d.id AND dr.revision_number=d.current_revision_number
 WHERE d.organization_id=p_org AND d.id=(issue.commercial_context->>'draftId')::uuid;
 IF current_draft_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'only an active proposal draft may be fulfilled' USING ERRCODE='55000';END IF;
 IF current_draft IS DISTINCT FROM (issue.commercial_context->>'draftRevisionId')::uuid THEN RAISE EXCEPTION 'proposal draft changed; review the exact current proposal' USING ERRCODE='40001';END IF;
 source:=eogp.booking_date_change_source(p_org,b.id);
 IF coalesce((review->>'eligibleForReplacementReview')::boolean,false) THEN target:=eogp.booking_amendment_target_availability(p_org,b.id,source,r.proposed_reference_starts_at,(issue.commercial_context->>'draftId')::uuid);END IF;
 data:=jsonb_build_object('purpose','booking_amendment_apply','schemaVersion',1,'actor',p_actor,'bookingId',b.id,'bookingRevision',b.revision_number,
  'issueId',issue.id,'offerId',issue.offer_id,'offerRevisionId',issue.offer_revision_id,'sourceVersionId',issue.source_version_id,
  'recordedEvidenceFingerprint',review->'recordedEvidenceFingerprint','sourceFingerprint',source->>'sourceFingerprint','target',target);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 RETURN jsonb_build_object('bookingId',b.id,'issueId',issue.id,'offerId',issue.offer_id,'offerRevisionId',issue.offer_revision_id,
  'bookingRevision',b.revision_number,'customerPreview',issue.customer_preview,'sourceReview',review,'available',coalesce((target->>'available')::boolean,false),
  'canApply',coalesce((review->>'eligibleForReplacementReview')::boolean,false) AND coalesce((target->>'available')::boolean,false),
  'reviewFingerprint',encode(sha256(convert_to(data::text,'UTF8')),'hex'),'appliedReceipt',NULL,'effectiveAmendment',false);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_amendment_apply_context(uuid,uuid,uuid,boolean) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Reuse the existing capacity calculation, excluding only holds on revisions
-- of this server-resolved amendment proposal. Those holds are reconciled by
-- the same apply transaction. No caller-selected unrelated exclusion exists.
DO $amendment_availability$
DECLARE definition text;marker text:='occupied.booking_id IS DISTINCT FROM p_booking';position_begin integer;
BEGIN
 definition:=pg_get_functiondef('eogp.booking_date_change_target(uuid,uuid,jsonb,timestamptz)'::regprocedure);
 IF (length(definition)-length(replace(definition,marker,'')))/length(marker)<>4 THEN RAISE EXCEPTION 'unexpected target availability owner';END IF;
 definition:=regexp_replace(definition,'^CREATE OR REPLACE FUNCTION eogp.booking_date_change_target[(][^)]*[)]',
  'CREATE FUNCTION eogp.booking_amendment_target_availability(p_org uuid,p_booking uuid,p_source jsonb,p_target timestamptz,p_proposal_draft uuid)');
 definition:=replace(definition,marker,marker||' AND NOT EXISTS(SELECT 1 FROM eogp.booking_draft_revisions own_revision WHERE own_revision.organization_id=occupied.organization_id AND own_revision.id=occupied.booking_draft_revision_id AND own_revision.draft_id=p_proposal_draft)');
 position_begin:=position('BEGIN' IN definition);
 IF position_begin=0 THEN RAISE EXCEPTION 'unexpected target availability body';END IF;
 definition:=overlay(definition placing 'BEGIN'||chr(10)||
  ' IF NOT EXISTS(SELECT 1 FROM eogp.booking_date_amendment_preparations WHERE organization_id=p_org AND booking_id=p_booking AND amendment_draft_id=p_proposal_draft) THEN RAISE EXCEPTION ''exact amendment proposal required for capacity exclusion'' USING ERRCODE=''42501'';END IF;'||chr(10)
  FROM position_begin FOR 5);
 EXECUTE definition;
END;
$amendment_availability$;
REVOKE ALL ON FUNCTION eogp.booking_amendment_target_availability(uuid,uuid,jsonb,timestamptz,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.apply_booking_amendment_engine(p_org uuid,p_issue uuid,p_actor uuid,p_expected_revision integer,p_review text,p_intent text,p_hold_lifetime interval DEFAULT interval '5 minutes')
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE context jsonb;fresh jsonb;issue eogp.booking_amendment_offer_issues%ROWTYPE;r eogp.booking_date_change_requests%ROWTYPE;
 prior eogp.booking_records%ROWTYPE;existing eogp.booking_amendment_effects%ROWTYPE;old_resource record;line_id uuid;lock_id uuid;
 effect_id uuid:=gen_random_uuid();version_id uuid:=gen_random_uuid();hold_id uuid;held_until timestamptz;document jsonb;delta interval;
 old_spaces uuid[];old_resources uuid[];new_spaces uuid[]:='{}';new_resources uuid[]:='{}';resource_mapping jsonb:='{}';mapping record;changed integer;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 IF p_expected_revision IS NULL OR p_expected_revision<1 OR p_review IS NULL OR p_review!~'^[a-f0-9]{64}$' OR p_intent IS NULL OR p_intent!~'^[a-f0-9]{64}$'
  OR p_hold_lifetime IS NULL OR extract(year FROM p_hold_lifetime)<>0 OR extract(month FROM p_hold_lifetime)<>0 OR extract(day FROM p_hold_lifetime)<>0
  OR extract(epoch FROM p_hold_lifetime)<=0 OR extract(epoch FROM p_hold_lifetime)>300 THEN
  RAISE EXCEPTION 'exact reviewed amendment intent is required' USING ERRCODE='22023';END IF;
 context:=eogp.booking_amendment_apply_context(p_org,p_issue,p_actor,true);
 IF context->'appliedReceipt'<>'null'::jsonb THEN
  SELECT * INTO STRICT existing FROM eogp.booking_amendment_effects WHERE organization_id=p_org AND booking_id=(context->>'bookingId')::uuid AND issue_id=p_issue;
  IF existing.actor_membership_id<>p_actor OR existing.prior_booking_revision<>p_expected_revision OR existing.intent_sha256<>p_intent OR existing.review_fingerprint<>p_review THEN
   RAISE EXCEPTION 'amendment already applied with a different recorded intent' USING ERRCODE='40001';END IF;
  RETURN eogp.booking_amendment_effect_receipt(p_org,existing.id)||jsonb_build_object('_freshEffect',false);
 END IF;
 SELECT * INTO STRICT issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND id=p_issue;
 SELECT * INTO STRICT prior FROM eogp.booking_records WHERE organization_id=p_org AND id=issue.booking_id;
 SELECT * INTO STRICT r FROM eogp.booking_date_change_requests WHERE organization_id=p_org AND booking_id=prior.id AND id=(issue.commercial_context->>'requestId')::uuid;
 IF prior.revision_number<>p_expected_revision OR context->>'reviewFingerprint' IS DISTINCT FROM p_review THEN
  RAISE EXCEPTION 'amendment apply review changed' USING ERRCODE='40001';END IF;
 IF NOT coalesce((context->>'canApply')::boolean,false) THEN RAISE EXCEPTION 'agreement, source and replacement availability require review' USING ERRCODE='55000';END IF;
 -- Protect metadata affecting the supported source before inventory locks.
 PERFORM 1 FROM eogp.venues v WHERE v.organization_id=p_org AND (EXISTS(
  SELECT 1 FROM eogp.venue_spaces s JOIN eogp.venue_space_time_blocks b ON b.organization_id=s.organization_id AND b.venue_space_id=s.id
  WHERE s.organization_id=v.organization_id AND s.venue_id=v.id AND b.booking_id=prior.id AND b.status='confirmed') OR EXISTS(
  SELECT 1 FROM eogp.resource_reservations x LEFT JOIN eogp.resource_units u ON u.organization_id=x.organization_id AND u.id=x.resource_unit_id
  JOIN eogp.resource_pools p ON p.organization_id=x.organization_id AND p.id=coalesce(x.resource_pool_id,u.resource_pool_id)
  WHERE x.organization_id=v.organization_id AND p.venue_id=v.id AND x.booking_id=prior.id AND x.status='confirmed')) ORDER BY v.id FOR SHARE OF v;
 PERFORM 1 FROM eogp.resource_types t WHERE t.organization_id=p_org AND EXISTS(
  SELECT 1 FROM eogp.resource_reservations x LEFT JOIN eogp.resource_units u ON u.organization_id=x.organization_id AND u.id=x.resource_unit_id
  JOIN eogp.resource_pools p ON p.organization_id=x.organization_id AND p.id=coalesce(x.resource_pool_id,u.resource_pool_id)
  WHERE x.organization_id=t.organization_id AND p.resource_type_id=t.id AND x.booking_id=prior.id AND x.status='confirmed') ORDER BY t.id FOR SHARE OF t;
 -- All revisions of this exact logical proposal are serialized by its draft.
 -- Include their old holds in the lock union before reconciling them.
 PERFORM 1 FROM eogp.resource_units u WHERE u.organization_id=p_org AND EXISTS(
  SELECT 1 FROM eogp.resource_reservations x WHERE x.organization_id=u.organization_id AND x.resource_unit_id=u.id
   AND ((x.booking_id=prior.id AND x.status='confirmed') OR (x.status='held' AND x.booking_draft_revision_id IN(
    SELECT id FROM eogp.booking_draft_revisions WHERE organization_id=p_org AND draft_id=(issue.commercial_context->>'draftId')::uuid)))) ORDER BY u.id FOR UPDATE OF u;
 PERFORM 1 FROM eogp.resource_pools p WHERE p.organization_id=p_org AND p.id IN(
  SELECT coalesce(x.resource_pool_id,u.resource_pool_id) FROM eogp.resource_reservations x LEFT JOIN eogp.resource_units u ON u.organization_id=x.organization_id AND u.id=x.resource_unit_id
  WHERE x.organization_id=p_org AND ((x.booking_id=prior.id AND x.status='confirmed') OR (x.status='held' AND x.booking_draft_revision_id IN(
   SELECT id FROM eogp.booking_draft_revisions WHERE organization_id=p_org AND draft_id=(issue.commercial_context->>'draftId')::uuid)))) ORDER BY p.id FOR UPDATE OF p;
 FOR lock_id IN SELECT l.id FROM eogp.booking_resource_lines l WHERE l.organization_id=p_org AND (l.booking_id=prior.id OR l.draft_revision_id IN(
  SELECT id FROM eogp.booking_draft_revisions WHERE organization_id=p_org AND draft_id=(issue.commercial_context->>'draftId')::uuid)) ORDER BY l.id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||':resource-line:'||lock_id::text,0));
  PERFORM 1 FROM eogp.booking_resource_lines WHERE organization_id=p_org AND id=lock_id FOR UPDATE;
 END LOOP;
 PERFORM 1 FROM eogp.venue_spaces s WHERE s.organization_id=p_org AND EXISTS(SELECT 1 FROM eogp.venue_space_time_blocks b
  WHERE b.organization_id=s.organization_id AND b.venue_space_id=s.id AND ((b.booking_id=prior.id AND b.status='confirmed') OR (b.status='held' AND b.booking_draft_revision_id IN(
   SELECT id FROM eogp.booking_draft_revisions WHERE organization_id=p_org AND draft_id=(issue.commercial_context->>'draftId')::uuid)))) ORDER BY s.id FOR UPDATE OF s;
 fresh:=eogp.booking_amendment_apply_context(p_org,p_issue,p_actor,true);
 IF fresh->>'reviewFingerprint' IS DISTINCT FROM p_review OR NOT coalesce((fresh->>'canApply')::boolean,false) THEN
  RAISE EXCEPTION 'replacement availability or source changed while acquiring protection' USING ERRCODE='40001';END IF;
 PERFORM 1 FROM eogp.venue_space_time_blocks WHERE organization_id=p_org AND booking_id=prior.id AND status='confirmed' ORDER BY id FOR UPDATE;
 PERFORM 1 FROM eogp.resource_reservations WHERE organization_id=p_org AND booking_id=prior.id AND status='confirmed' ORDER BY id FOR UPDATE;
 SELECT array_agg(id ORDER BY id) INTO old_spaces FROM eogp.venue_space_time_blocks WHERE organization_id=p_org AND booking_id=prior.id AND status='confirmed';
 SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO old_resources FROM eogp.resource_reservations WHERE organization_id=p_org AND booking_id=prior.id AND status='confirmed';
 delta:=r.proposed_reference_starts_at-r.source_reference_starts_at;
 held_until:=least(clock_timestamp()+p_hold_lifetime,r.source_reference_starts_at,r.proposed_reference_starts_at);
 IF held_until<=clock_timestamp() THEN RAISE EXCEPTION 'replacement dates expired' USING ERRCODE='55000';END IF;
 -- These releases cannot be observed as committed without the entire effect.
 UPDATE eogp.venue_space_time_blocks SET status=CASE WHEN expires_at<=clock_timestamp() THEN 'expired' ELSE 'released' END,updated_at=clock_timestamp()
 WHERE organization_id=p_org AND status='held' AND booking_draft_revision_id IN(SELECT id FROM eogp.booking_draft_revisions WHERE organization_id=p_org AND draft_id=(issue.commercial_context->>'draftId')::uuid);
 UPDATE eogp.resource_reservations SET status=CASE WHEN expires_at<=clock_timestamp() THEN 'expired' ELSE 'released' END
 WHERE organization_id=p_org AND status='held' AND booking_draft_revision_id IN(SELECT id FROM eogp.booking_draft_revisions WHERE organization_id=p_org AND draft_id=(issue.commercial_context->>'draftId')::uuid);
 UPDATE eogp.venue_space_time_blocks SET status='released',updated_at=clock_timestamp() WHERE organization_id=p_org AND id=ANY(old_spaces);
 UPDATE eogp.resource_reservations SET status='released' WHERE organization_id=p_org AND id=ANY(old_resources);
 FOR old_resource IN SELECT * FROM eogp.venue_space_time_blocks WHERE organization_id=p_org AND id=ANY(old_spaces) ORDER BY id LOOP
  hold_id:=gen_random_uuid();
  INSERT INTO eogp.venue_space_time_blocks(id,organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,starts_at,ends_at,expires_at,idempotency_key,actor_membership_id)
  VALUES(hold_id,p_org,old_resource.venue_space_id,(issue.commercial_context->>'draftRevisionId')::uuid,'draft_hold','held',old_resource.starts_at+delta,old_resource.ends_at+delta,held_until,effect_id::text||':space:'||old_resource.id::text,p_actor);
  new_spaces:=array_append(new_spaces,hold_id);
 END LOOP;
 FOR old_resource IN SELECT * FROM eogp.resource_reservations WHERE organization_id=p_org AND id=ANY(old_resources) ORDER BY id LOOP
  WITH original_lines AS(SELECT l.*,row_number() OVER(PARTITION BY resource_type_id,requested_quantity,value_snapshot ORDER BY id) position FROM eogp.booking_resource_lines l WHERE organization_id=p_org AND booking_id=prior.id),
  proposal_lines AS(SELECT l.*,row_number() OVER(PARTITION BY resource_type_id,requested_quantity,value_snapshot ORDER BY id) position FROM eogp.booking_resource_lines l WHERE organization_id=p_org AND draft_revision_id=(issue.commercial_context->>'draftRevisionId')::uuid)
  SELECT proposed.id INTO line_id FROM original_lines original JOIN proposal_lines proposed ON proposed.resource_type_id=original.resource_type_id AND proposed.requested_quantity=original.requested_quantity AND proposed.value_snapshot=original.value_snapshot AND proposed.position=original.position
  WHERE original.id=old_resource.booking_resource_line_id AND original.approved_quantity IS NOT NULL AND original.approved_quantity>=old_resource.quantity;
  IF NOT FOUND THEN RAISE EXCEPTION 'replacement resource line lineage requires review' USING ERRCODE='23514';END IF;
  hold_id:=gen_random_uuid();
  INSERT INTO eogp.resource_reservations(id,organization_id,resource_pool_id,resource_unit_id,booking_draft_revision_id,booking_resource_line_id,quantity,starts_at,ends_at,status,expires_at,idempotency_key)
  VALUES(hold_id,p_org,old_resource.resource_pool_id,old_resource.resource_unit_id,(issue.commercial_context->>'draftRevisionId')::uuid,line_id,old_resource.quantity,old_resource.starts_at+delta,old_resource.ends_at+delta,'held',held_until,effect_id::text||':resource:'||old_resource.id::text);
  new_resources:=array_append(new_resources,hold_id);resource_mapping:=resource_mapping||jsonb_build_object(hold_id::text,old_resource.booking_resource_line_id);
 END LOOP;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.replacement_held','booking_record',prior.id,jsonb_build_object('issueId',p_issue,'effectId',effect_id,'spaceCount',cardinality(new_spaces),'resourceCount',cardinality(new_resources)));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 UPDATE eogp.venue_space_time_blocks SET booking_draft_revision_id=NULL,booking_id=prior.id,reservation_kind='booking',status='confirmed',expires_at=NULL,updated_at=clock_timestamp()
 WHERE organization_id=p_org AND id=ANY(new_spaces) AND status='held' AND expires_at>clock_timestamp();GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>cardinality(new_spaces) THEN RAISE EXCEPTION 'replacement space hold expired before conversion' USING ERRCODE='23P01';END IF;
 FOR mapping IN SELECT * FROM jsonb_each_text(resource_mapping) LOOP
  UPDATE eogp.resource_reservations SET booking_draft_revision_id=NULL,booking_id=prior.id,booking_resource_line_id=mapping.value::uuid,status='confirmed',expires_at=NULL
  WHERE organization_id=p_org AND id=mapping.key::uuid AND status='held' AND expires_at>clock_timestamp();GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 THEN RAISE EXCEPTION 'replacement resource hold expired before conversion' USING ERRCODE='23P01';END IF;
 END LOOP;
 document:=eogp.booking_amendment_commercial_document(p_org,p_issue);
 UPDATE eogp.booking_records SET revision_number=revision_number+1 WHERE organization_id=p_org AND id=prior.id;
 INSERT INTO eogp.booking_commercial_source_versions(id,organization_id,booking_id,version_number,source_kind,initial_snapshot_id,offer_revision_id,amendment_issue_id)
 SELECT version_id,p_org,prior.id,2,'amendment_offer',base.initial_snapshot_id,issue.offer_revision_id,issue.id FROM eogp.booking_commercial_source_versions base WHERE base.organization_id=p_org AND base.booking_id=prior.id AND base.id=issue.source_version_id;
 INSERT INTO eogp.booking_amendment_effects(id,organization_id,booking_id,issue_id,prior_source_version_id,source_version_id,actor_membership_id,prior_booking_revision,booking_revision,intent_sha256,review_fingerprint,customer_decision_id,evidence_fingerprint,commercial_snapshot,snapshot_sha256,original_reference_starts_at,proposed_reference_starts_at,old_space_ids,old_resource_ids,new_space_ids,new_resource_ids)
 SELECT effect_id,p_org,prior.id,p_issue,issue.source_version_id,version_id,p_actor,prior.revision_number,prior.revision_number+1,p_intent,p_review,
  (evidence->'customerDecision'->>'decisionHistoryId')::uuid,evidence->>'evidenceFingerprint',document,encode(sha256(convert_to(document::text,'UTF8')),'hex'),r.source_reference_starts_at,r.proposed_reference_starts_at,old_spaces,old_resources,new_spaces,new_resources
 FROM(SELECT eogp.read_booking_amendment_commercial_evidence(p_org,p_issue,p_actor) evidence) proof;
 UPDATE eogp.booking_commercial_source_heads SET current_version_id=version_id WHERE organization_id=p_org AND booking_id=prior.id AND current_version_id=issue.source_version_id;
 GET DIAGNOSTICS changed=ROW_COUNT;IF changed<>1 THEN RAISE EXCEPTION 'current source changed before apply' USING ERRCODE='40001';END IF;
 UPDATE eogp.booking_drafts SET status='confirmed',updated_at=clock_timestamp()
 WHERE organization_id=p_org AND id=(issue.commercial_context->>'draftId')::uuid AND status='draft';
 GET DIAGNOSTICS changed=ROW_COUNT;IF changed<>1 THEN RAISE EXCEPTION 'proposal draft changed before fulfillment completion' USING ERRCODE='40001';END IF;
 SET CONSTRAINTS eogp.booking_amendment_source_complete IMMEDIATE;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.applied','booking_record',prior.id,jsonb_build_object('issueId',p_issue,'effectId',effect_id,'sourceVersionId',version_id,'bookingRevision',prior.revision_number+1));
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'booking.amendment.applied','booking_record',prior.id,jsonb_build_object('bookingId',prior.id,'effectId',effect_id,'bookingRevision',prior.revision_number+1),effect_id::text);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 IF r.source_reference_starts_at<=clock_timestamp() OR r.proposed_reference_starts_at<=clock_timestamp() THEN RAISE EXCEPTION 'replacement dates expired before completion' USING ERRCODE='55000';END IF;
 RETURN eogp.booking_amendment_effect_receipt(p_org,effect_id)||jsonb_build_object('_freshEffect',true);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.apply_booking_amendment_engine(uuid,uuid,uuid,integer,text,text,interval) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

DO $current_source_reader$
DECLARE definition text;old_select text;new_select text;old_guard text;new_guard text;
BEGIN
 definition:=pg_get_functiondef('eogp.read_booking_commercial_source(uuid,uuid,uuid)'::regprocedure);
 old_select:='snapshot.cancellation_policy_revision_id,snapshot.snapshot_sha256,snapshot.created_at source_recorded_at,snapshot.price_snapshot,';
 new_select:='CASE WHEN version.source_kind=''initial_snapshot'' THEN snapshot.cancellation_policy_revision_id ELSE (effect.commercial_snapshot->>''cancellationPolicyRevisionId'')::uuid END cancellation_policy_revision_id,
  CASE WHEN version.source_kind=''initial_snapshot'' THEN snapshot.snapshot_sha256 ELSE effect.snapshot_sha256 END snapshot_sha256,
  snapshot.created_at source_recorded_at,
  CASE WHEN version.source_kind=''initial_snapshot'' THEN snapshot.price_snapshot ELSE effect.commercial_snapshot->''price'' END price_snapshot,';
 old_guard:='v_source.version_number<>1 OR v_source.source_kind<>''initial_snapshot'' OR v_source.offer_revision_id IS DISTINCT FROM b.source_offer_revision_id';
 new_guard:='NOT ((v_source.version_number=1 AND v_source.source_kind=''initial_snapshot'' AND v_source.offer_revision_id=b.source_offer_revision_id)
   OR (v_source.version_number=2 AND v_source.source_kind=''amendment_offer'' AND EXISTS(
    SELECT 1 FROM eogp.booking_amendment_effects effect JOIN eogp.booking_commercial_source_versions base
     ON base.organization_id=effect.organization_id AND base.booking_id=effect.booking_id AND base.id=effect.prior_source_version_id
    WHERE effect.organization_id=p_org AND effect.booking_id=p_booking AND effect.source_version_id=v_source.id
     AND base.version_number=1 AND base.source_kind=''initial_snapshot'' AND base.offer_revision_id=b.source_offer_revision_id
     AND effect.snapshot_sha256=v_source.snapshot_sha256 AND effect.snapshot_sha256=encode(sha256(convert_to(effect.commercial_snapshot::text,''UTF8'')),''hex''))))';
 IF position(old_select IN definition)=0 OR position(old_guard IN definition)=0 THEN RAISE EXCEPTION 'unexpected commercial source reader';END IF;
 definition:=replace(definition,old_select,new_select);
 definition:=replace(definition,' WHERE head.organization_id=p_org AND head.booking_id=p_booking',
  ' LEFT JOIN eogp.booking_amendment_effects effect ON effect.organization_id=version.organization_id AND effect.booking_id=version.booking_id AND effect.source_version_id=version.id AND effect.issue_id=version.amendment_issue_id'||chr(10)||' WHERE head.organization_id=p_org AND head.booking_id=p_booking');
 definition:=replace(definition,old_guard,new_guard);EXECUTE definition;
END;
$current_source_reader$;

DO $registration_effect_terms$
DECLARE definition text;marker text;
BEGIN
 definition:=pg_get_functiondef('eogp.guard_booking_cancellation_source_record()'::regprocedure);
 marker:='JOIN eogp.booking_confirmed_snapshots s ON s.organization_id=effect.organization_id AND s.booking_id=effect.booking_id AND s.id=v.initial_snapshot_id';
 IF position(marker IN definition)=0 THEN RAISE EXCEPTION 'unexpected cancellation source registration guard';END IF;
 definition:=replace(definition,marker,'JOIN eogp.lock_booking_current_commercial_terms(NEW.organization_id,NEW.booking_id) s ON s.source_version_id=v.id');
 marker:='AND (effect.commercial_consequence_snapshot->''confirmedPriceSnapshot'')::text IS NOT DISTINCT FROM s.price_snapshot::text);';
 IF position(marker IN definition)=0 THEN RAISE EXCEPTION 'unexpected effect price observation guard';END IF;
 definition:=replace(definition,marker,marker||chr(10)||'  valid:=valid AND (NEW.basis<>''legacy_effect_match'' OR v.source_kind=''initial_snapshot'');');
 EXECUTE definition;
END;
$registration_effect_terms$;

DO $registration_effect_capture$
DECLARE definition text;marker text;
BEGIN
 definition:=pg_get_functiondef('eogp.register_booking_cancellation_source_record(uuid,uuid,text,uuid,text)'::regprocedure);
 marker:='JOIN eogp.booking_confirmed_snapshots s'||chr(10)||'   ON s.organization_id=effect.organization_id AND s.booking_id=effect.booking_id AND s.id=v.initial_snapshot_id';
 IF position(marker IN definition)=0 THEN RAISE EXCEPTION 'unexpected cancellation effect observation owner';END IF;
 definition:=replace(definition,marker,'JOIN eogp.lock_booking_current_commercial_terms(p_org,p_booking) s ON s.source_version_id=v.id');
 marker:='IF NOT valid THEN RETURN NULL;END IF;';
 IF position(marker IN definition)=0 THEN RAISE EXCEPTION 'unexpected cancellation effect observation validation';END IF;
 definition:=replace(definition,marker,'IF NOT valid OR (p_basis=''legacy_effect_match'' AND v.source_kind<>''initial_snapshot'') THEN RETURN NULL;END IF;');
 EXECUTE definition;
END;
$registration_effect_capture$;

DO $initial_registration_retry$
DECLARE definition text;marker text:='IF v_head IS DISTINCT FROM v.id THEN';
BEGIN
 definition:=pg_get_functiondef('eogp.initialize_booking_commercial_source(uuid,uuid,uuid)'::regprocedure);
 IF position(marker IN definition)=0 THEN RAISE EXCEPTION 'unexpected initial source registration retry';END IF;
 definition:=replace(definition,marker,'IF v_head IS DISTINCT FROM v.id AND NOT EXISTS(SELECT 1 FROM eogp.booking_amendment_effects effect JOIN eogp.booking_commercial_source_versions current_version ON current_version.organization_id=effect.organization_id AND current_version.booking_id=effect.booking_id AND current_version.id=effect.source_version_id WHERE effect.organization_id=p_org AND effect.booking_id=p_booking AND effect.prior_source_version_id=v.id AND current_version.id=v_head AND current_version.source_kind=''amendment_offer'' AND current_version.version_number=2) THEN');
 EXECUTE definition;
END;
$initial_registration_retry$;

CREATE FUNCTION eogp.read_booking_amendment_fulfillment(p_org uuid,p_offer uuid,p_issue uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;context jsonb;reasons jsonb;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND offer_id=p_offer AND id=p_issue AND public_access_enabled;
 IF NOT FOUND THEN RAISE EXCEPTION 'published amendment issue not found' USING ERRCODE='P0002';END IF;
 context:=eogp.booking_amendment_apply_context(p_org,p_issue,p_actor,false);
 reasons:=coalesce(context->'sourceReview'->'reasonCodes','[]'::jsonb);
 IF context->'appliedReceipt'='null'::jsonb AND coalesce((context->'sourceReview'->>'eligibleForReplacementReview')::boolean,false)
  AND NOT (context->>'available')::boolean THEN reasons:=reasons||'"replacement_unavailable"'::jsonb;END IF;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 RETURN jsonb_build_object('bookingId',issue.booking_id,'offerId',p_offer,'issueId',issue.id,'offerRevisionId',issue.offer_revision_id,
  'customerPreview',issue.customer_preview,'bookingRevision',coalesce(context->'bookingRevision',context->'appliedReceipt'->'bookingRevision'),'canApply',context->'canApply',
  'available',coalesce(context->'available','false'::jsonb),'reasonCodes',reasons,'reviewFingerprint',context->'reviewFingerprint',
  'appliedReceipt',context->'appliedReceipt','reviewedAt',clock_timestamp(),'createsHold',false);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_fulfillment(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.fulfill_booking_amendment(p_org uuid,p_offer uuid,p_issue uuid,p_actor uuid,p_expected_revision integer,p_review text,p_intent text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 IF NOT EXISTS(SELECT 1 FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND offer_id=p_offer AND id=p_issue AND public_access_enabled) THEN
  RAISE EXCEPTION 'published amendment issue not found' USING ERRCODE='P0002';END IF;
 RETURN eogp.apply_booking_amendment_engine(p_org,p_issue,p_actor,p_expected_revision,p_review,p_intent,interval '5 minutes');
END;
$function$;
REVOKE ALL ON FUNCTION eogp.fulfill_booking_amendment(uuid,uuid,uuid,uuid,integer,text,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_booking_amendment_apply_receipt(p_org uuid,p_offer uuid,p_issue uuid,p_actor uuid,p_for_new boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE issue eogp.booking_amendment_offer_issues%ROWTYPE;effect eogp.booking_amendment_effects%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 SELECT * INTO issue FROM eogp.booking_amendment_offer_issues WHERE organization_id=p_org AND offer_id=p_offer AND id=p_issue AND public_access_enabled;
 IF NOT FOUND THEN RAISE EXCEPTION 'published amendment issue not found' USING ERRCODE='P0002';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=issue.booking_id FOR SHARE;
 SELECT * INTO effect FROM eogp.booking_amendment_effects WHERE organization_id=p_org AND booking_id=issue.booking_id AND issue_id=p_issue AND actor_membership_id=p_actor;
 IF NOT FOUND THEN RAISE EXCEPTION 'recorded amendment apply receipt not found' USING ERRCODE='P0002';END IF;
 IF p_for_new IS NULL THEN RAISE EXCEPTION 'receipt purpose is required' USING ERRCODE='22023';END IF;
 IF p_for_new THEN
  PERFORM eogp.assert_booking_amendment_effect_complete(p_org,effect.source_version_id);
 END IF;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.confirm']);
 IF p_for_new AND (effect.original_reference_starts_at<=clock_timestamp() OR effect.proposed_reference_starts_at<=clock_timestamp()) THEN
  RAISE EXCEPTION 'replacement dates expired before receipt completion' USING ERRCODE='55000';END IF;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_amendment_apply_receipt(uuid,uuid,uuid,uuid,boolean) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Only the purpose-bound API wrappers are executable by the application role.
-- The table, effect proof and raw engine remain private.

DO $fulfillment_navigation_hint$
DECLARE definition text;marker text:=' RETURN data||';
BEGIN
 definition:=pg_get_functiondef('eogp.read_booking_amendment_approval_review(uuid,uuid,uuid,uuid)'::regprocedure);
 IF position(marker IN definition)=0 OR position('can_approve boolean:=false' IN definition)=0 THEN RAISE EXCEPTION 'unexpected approval review hint owner';END IF;
 definition:=replace(definition,'can_approve boolean:=false','can_approve boolean:=false;can_fulfill boolean:=false');
 definition:=replace(definition,marker,' BEGIN PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY[''booking.confirm'']);can_fulfill:=true;EXCEPTION WHEN insufficient_privilege THEN can_fulfill:=false;END;'||chr(10)||
  ' PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY[''booking.manage'',''booking.approve'',''booking.confirm'']);'||chr(10)||marker);
 definition:=replace(definition,'''canApprove'',can_approve','''canFulfill'',can_fulfill,''canApprove'',can_approve');EXECUTE definition;
END;
$fulfillment_navigation_hint$;

DO $closed_approval_writer$
DECLARE definition text;marker text:='  INSERT INTO eogp.booking_offer_approval_decisions';
BEGIN
 definition:=pg_get_functiondef('eogp.decide_booking_offer_approval(uuid,uuid,uuid,uuid,text,text,text)'::regprocedure);
 IF position(marker IN definition)=0 THEN RAISE EXCEPTION 'unexpected canonical approval insert owner';END IF;
 definition:=replace(definition,marker,'  IF EXISTS(SELECT 1 FROM eogp.booking_amendment_effects effect JOIN eogp.booking_amendment_offer_issues issue ON issue.organization_id=effect.organization_id AND issue.booking_id=effect.booking_id AND issue.id=effect.issue_id WHERE issue.organization_id=p_organization_id AND issue.offer_id=p_offer_id AND issue.offer_revision_id=p_offer_revision_id) THEN RAISE EXCEPTION ''an applied amendment cannot receive a fresh approval decision'' USING ERRCODE=''55000'';END IF;'||chr(10)||marker);
 EXECUTE definition;
END;
$closed_approval_writer$;

GRANT EXECUTE ON FUNCTION eogp.read_booking_amendment_fulfillment(uuid,uuid,uuid,uuid),
 eogp.fulfill_booking_amendment(uuid,uuid,uuid,uuid,integer,text,text),
 eogp.assert_booking_amendment_apply_receipt(uuid,uuid,uuid,uuid,boolean) TO eventor_runtime;
