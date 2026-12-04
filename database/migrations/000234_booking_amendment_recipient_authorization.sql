-- Explicit staff attestation only. No credential, delivery or effective amendment.
CREATE TABLE eogp.booking_amendment_recipient_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL, booking_id uuid NOT NULL, offer_id uuid NOT NULL,
 offer_revision_id uuid NOT NULL, contact_id uuid NOT NULL,
 event_number bigint GENERATED ALWAYS AS IDENTITY,
 action text NOT NULL CHECK(action IN ('authorize','withdraw')),
 previous_event_id uuid,
 commercial_context jsonb NOT NULL CHECK(jsonb_typeof(commercial_context)='object'),
 scope_fingerprint text NOT NULL CHECK(scope_fingerprint~'^[a-f0-9]{64}$'),
 contact_fingerprint text NOT NULL CHECK(contact_fingerprint~'^[a-f0-9]{64}$'),
 display_name_ciphertext bytea NOT NULL, email_ciphertext bytea,
 authorization_confirmed boolean NOT NULL,
 recorded_by_membership_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
  CHECK(isfinite(recorded_at) AND extract(year FROM recorded_at) BETWEEN 1 AND 9999),
 CHECK(authorization_confirmed=(action='authorize')),
 CHECK(action<>'withdraw' OR previous_event_id IS NOT NULL),
 UNIQUE(organization_id,id), UNIQUE(organization_id,offer_id,id), UNIQUE(event_number),
 FOREIGN KEY(organization_id,booking_id,contact_id) REFERENCES eogp.booking_party_contacts(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,offer_id) REFERENCES eogp.booking_offers(organization_id,id),
 FOREIGN KEY(organization_id,offer_revision_id) REFERENCES eogp.booking_offer_revisions(organization_id,id),
 FOREIGN KEY(organization_id,offer_id,previous_event_id) REFERENCES eogp.booking_amendment_recipient_events(organization_id,offer_id,id),
 FOREIGN KEY(organization_id,recorded_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
CREATE INDEX booking_amendment_recipient_events_latest ON eogp.booking_amendment_recipient_events(organization_id,offer_id,event_number DESC);
ALTER TABLE eogp.booking_amendment_recipient_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_amendment_recipient_events FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_amendment_recipient_events_owner ON eogp.booking_amendment_recipient_events TO eventor_owner
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_amendment_recipient_events FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON SEQUENCE eogp.booking_amendment_recipient_events_event_number_seq FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_amendment_recipient_events_append_only BEFORE UPDATE OR DELETE ON eogp.booking_amendment_recipient_events
 FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();

CREATE FUNCTION eogp.booking_amendment_recipient_scope(p_context jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $function$
 SELECT encode(sha256(convert_to((p_context-'reviewFingerprint'-'advisoryOnly'-'effectiveAmendment')::text,'UTF8')),'hex');
$function$;
CREATE FUNCTION eogp.booking_amendment_recipient_contact_hash(p_booking uuid,p_contact uuid,p_name bytea,p_email bytea)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $function$
 SELECT encode(sha256(convert_to(jsonb_build_object('bookingId',p_booking,'contactId',p_contact,
  'name',encode(p_name,'hex'),'email',encode(p_email,'hex'))::text,'UTF8')),'hex');
$function$;
CREATE FUNCTION eogp.booking_amendment_recipient_proof(p_context jsonb,p_latest uuid,p_contact_hash text,p_action text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $function$
 SELECT encode(sha256(convert_to(jsonb_build_object('purpose','booking_amendment_recipient','version',1,
  'reviewFingerprint',p_context->>'reviewFingerprint','latestEventId',p_latest,'contactFingerprint',p_contact_hash,'action',p_action)::text,'UTF8')),'hex');
$function$;
CREATE FUNCTION eogp.booking_amendment_recipient_context(p_org uuid,p_offer uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE context jsonb;
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 context:=eogp.read_booking_amendment_commercial_review(p_org,p_offer,p_actor);
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 RETURN context;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_amendment_recipient_scope(jsonb),
 eogp.booking_amendment_recipient_contact_hash(uuid,uuid,bytea,bytea),
 eogp.booking_amendment_recipient_proof(jsonb,uuid,text,text),
 eogp.booking_amendment_recipient_context(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.guard_booking_amendment_recipient_event()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE context jsonb;latest eogp.booking_amendment_recipient_events%ROWTYPE;contact eogp.booking_party_contacts%ROWTYPE;contact_hash text;
BEGIN
 context:=eogp.booking_amendment_recipient_context(NEW.organization_id,NEW.offer_id,NEW.recorded_by_membership_id);
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.organization_id::text||':amendment-recipient:'||NEW.offer_id::text,0));
 SELECT * INTO latest FROM eogp.booking_amendment_recipient_events WHERE organization_id=NEW.organization_id AND offer_id=NEW.offer_id ORDER BY event_number DESC LIMIT 1;
 IF NEW.action='authorize' THEN
  SELECT * INTO contact FROM eogp.booking_party_contacts WHERE organization_id=NEW.organization_id AND booking_id=(context->>'bookingId')::uuid AND id=NEW.contact_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'exact booking contact required' USING ERRCODE='23514';END IF;
 ELSE
  IF latest.id IS NULL OR latest.action<>'authorize' THEN RAISE EXCEPTION 'recorded selection required' USING ERRCODE='23514';END IF;
  contact.id:=latest.contact_id;contact.display_name_ciphertext:=latest.display_name_ciphertext;contact.email_ciphertext:=latest.email_ciphertext;
 END IF;
 contact_hash:=eogp.booking_amendment_recipient_contact_hash((context->>'bookingId')::uuid,contact.id,contact.display_name_ciphertext,contact.email_ciphertext);
 IF NEW.booking_id IS DISTINCT FROM (context->>'bookingId')::uuid OR NEW.offer_revision_id IS DISTINCT FROM (context->>'offerRevisionId')::uuid
  OR (latest.id IS NOT NULL AND NEW.event_number<=latest.event_number)
  OR NEW.previous_event_id IS DISTINCT FROM latest.id OR NEW.commercial_context IS DISTINCT FROM context
  OR NEW.scope_fingerprint IS DISTINCT FROM eogp.booking_amendment_recipient_scope(context)
  OR NEW.contact_id IS DISTINCT FROM contact.id OR NEW.contact_fingerprint IS DISTINCT FROM contact_hash
  OR NEW.display_name_ciphertext IS DISTINCT FROM contact.display_name_ciphertext OR NEW.email_ciphertext IS DISTINCT FROM contact.email_ciphertext THEN
  RAISE EXCEPTION 'exact recipient authorization context required' USING ERRCODE='23514';END IF;
 PERFORM eogp.assert_booking_commercial_permission_current(NEW.organization_id,NEW.recorded_by_membership_id,ARRAY['booking.manage']);
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION eogp.guard_booking_amendment_recipient_event() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_amendment_recipient_events_exact BEFORE INSERT ON eogp.booking_amendment_recipient_events
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_amendment_recipient_event();

CREATE FUNCTION eogp.read_booking_amendment_recipient_review(p_org uuid,p_offer uuid,p_actor uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE context jsonb;final_context jsonb;latest eogp.booking_amendment_recipient_events%ROWTYPE;
 contacts jsonb;scope_hash text;contact_hash text;latest_now uuid;current_contact eogp.booking_party_contacts%ROWTYPE;
BEGIN
 context:=eogp.booking_amendment_recipient_context(p_org,p_offer,p_actor);
 IF coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid contact page' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||':amendment-recipient:'||p_offer::text,0));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 scope_hash:=eogp.booking_amendment_recipient_scope(context);
 SELECT * INTO latest FROM eogp.booking_amendment_recipient_events WHERE organization_id=p_org AND offer_id=p_offer ORDER BY event_number DESC LIMIT 1;
 SELECT coalesce(jsonb_agg(jsonb_build_object('contactId',c.id,'partyRole',c.party_role,'isPrimary',c.is_primary,
  'displayNameCiphertext',encode(c.display_name_ciphertext,'hex'),'emailCiphertext',encode(c.email_ciphertext,'hex'),
  'selectionFingerprint',eogp.booking_amendment_recipient_proof(context,latest.id,
   eogp.booking_amendment_recipient_contact_hash(c.booking_id,c.id,c.display_name_ciphertext,c.email_ciphertext),'authorize')) ORDER BY c.created_at,c.id),'[]'::jsonb)
 INTO contacts FROM(SELECT * FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=(context->>'bookingId')::uuid ORDER BY created_at,id LIMIT 51 OFFSET p_offset)c;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.recipient_review.read','booking_offer',p_offer);
 SELECT id INTO latest_now FROM eogp.booking_amendment_recipient_events WHERE organization_id=p_org AND offer_id=p_offer ORDER BY event_number DESC LIMIT 1;
 IF latest_now IS DISTINCT FROM latest.id THEN RAISE EXCEPTION 'recipient selection changed' USING ERRCODE='40001';END IF;
 IF latest.id IS NOT NULL THEN
  SELECT * INTO current_contact FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=latest.booking_id AND id=latest.contact_id FOR SHARE;
  contact_hash:=eogp.booking_amendment_recipient_contact_hash(current_contact.booking_id,current_contact.id,current_contact.display_name_ciphertext,current_contact.email_ciphertext);
 END IF;
 final_context:=eogp.booking_amendment_recipient_context(p_org,p_offer,p_actor);
 IF final_context->>'reviewFingerprint' IS DISTINCT FROM context->>'reviewFingerprint' THEN RAISE EXCEPTION 'recipient context changed' USING ERRCODE='40001';END IF;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 RETURN jsonb_build_object('reviewContext',context,'contacts',CASE WHEN jsonb_array_length(contacts)>50 THEN contacts-50 ELSE contacts END,
  'nextOffset',CASE WHEN jsonb_array_length(contacts)>50 AND p_offset<=99950 THEN p_offset+50 END,
  'latestSelection',CASE WHEN latest.id IS NOT NULL THEN jsonb_build_object('eventId',latest.id,'action',latest.action,'contactId',latest.contact_id,
   'offerRevisionId',latest.offer_revision_id,'recordedAt',latest.recorded_at,
   'displayNameCiphertext',encode(latest.display_name_ciphertext,'hex'),'emailCiphertext',encode(latest.email_ciphertext,'hex'),
   'isCurrent',latest.action='authorize' AND latest.scope_fingerprint=scope_hash AND latest.contact_fingerprint=contact_hash) END,
  'withdrawalFingerprint',CASE WHEN latest.action='authorize' THEN eogp.booking_amendment_recipient_proof(context,latest.id,latest.contact_fingerprint,'withdraw') END,
  'requiresExplicitAuthorization',true,'linkIssued',false,'effectiveAmendment',false);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.read_booking_amendment_recipient_review(uuid,uuid,uuid,integer) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.read_booking_amendment_recipient_review(uuid,uuid,uuid,integer) TO eventor_runtime;

CREATE FUNCTION eogp.record_booking_amendment_recipient_authorization(p_org uuid,p_offer uuid,p_actor uuid,p_action text,p_contact uuid,p_proof text,p_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE context jsonb;final_context jsonb;latest eogp.booking_amendment_recipient_events%ROWTYPE;
 contact eogp.booking_party_contacts%ROWTYPE;contact_hash text;expected_proof text;event_id uuid:=gen_random_uuid();recorded timestamptz;
BEGIN
 context:=eogp.booking_amendment_recipient_context(p_org,p_offer,p_actor);
 IF p_action IS NULL OR p_action NOT IN ('authorize','withdraw') OR p_proof IS NULL OR p_proof!~'^[a-f0-9]{64}$'
  OR (p_action='authorize' AND (p_contact IS NULL OR p_confirmed IS DISTINCT FROM true))
  OR (p_action='withdraw' AND (p_contact IS NOT NULL OR p_confirmed IS DISTINCT FROM false)) THEN
  RAISE EXCEPTION 'explicit recipient authorization or withdrawal is required' USING ERRCODE='22023';END IF;
 -- All writers enter through the same commercial lock order, then serialize this journal.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||':amendment-recipient:'||p_offer::text,0));
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 SELECT * INTO latest FROM eogp.booking_amendment_recipient_events WHERE organization_id=p_org AND offer_id=p_offer ORDER BY event_number DESC LIMIT 1;
 IF p_action='authorize' THEN
  SELECT * INTO contact FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=(context->>'bookingId')::uuid AND id=p_contact FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'booking contact not found' USING ERRCODE='P0002';END IF;
  contact_hash:=eogp.booking_amendment_recipient_contact_hash(contact.booking_id,contact.id,contact.display_name_ciphertext,contact.email_ciphertext);
 ELSE
  IF latest.id IS NULL OR latest.action<>'authorize' THEN RAISE EXCEPTION 'no selected recipient to withdraw' USING ERRCODE='55000';END IF;
  contact.id:=latest.contact_id;contact.display_name_ciphertext:=latest.display_name_ciphertext;contact.email_ciphertext:=latest.email_ciphertext;
  contact_hash:=latest.contact_fingerprint;
 END IF;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 expected_proof:=eogp.booking_amendment_recipient_proof(context,latest.id,contact_hash,p_action);
 IF expected_proof IS DISTINCT FROM p_proof THEN RAISE EXCEPTION 'recipient selection requires a fresh review' USING ERRCODE='40001';END IF;
 INSERT INTO eogp.booking_amendment_recipient_events(id,organization_id,booking_id,offer_id,offer_revision_id,contact_id,action,previous_event_id,
  commercial_context,scope_fingerprint,contact_fingerprint,display_name_ciphertext,email_ciphertext,authorization_confirmed,recorded_by_membership_id)
 VALUES(event_id,p_org,(context->>'bookingId')::uuid,p_offer,(context->>'offerRevisionId')::uuid,contact.id,p_action,latest.id,
  context,eogp.booking_amendment_recipient_scope(context),contact_hash,contact.display_name_ciphertext,contact.email_ciphertext,p_confirmed,p_actor)
 RETURNING recorded_at INTO recorded;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.amendment.recipient.'||p_action,'booking_offer',p_offer,
  jsonb_build_object('eventId',event_id,'bookingId',context->'bookingId','offerRevisionId',context->'offerRevisionId','contactId',contact.id,'previousEventId',latest.id));
 final_context:=eogp.booking_amendment_recipient_context(p_org,p_offer,p_actor);
 IF final_context->>'reviewFingerprint' IS DISTINCT FROM context->>'reviewFingerprint' THEN RAISE EXCEPTION 'recipient context changed' USING ERRCODE='40001';END IF;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 RETURN jsonb_build_object('eventId',event_id,'action',p_action,'contactId',contact.id,'offerId',p_offer,
  'offerRevisionId',context->'offerRevisionId','recordedAt',recorded,'linkIssued',false,'effectiveAmendment',false);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.record_booking_amendment_recipient_authorization(uuid,uuid,uuid,text,uuid,text,boolean) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.record_booking_amendment_recipient_authorization(uuid,uuid,uuid,text,uuid,text,boolean) TO eventor_runtime;

CREATE FUNCTION eogp.assert_booking_amendment_recipient_receipt(p_org uuid,p_offer uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
 PERFORM 1 FROM eogp.booking_offers WHERE organization_id=p_org AND id=p_offer FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'offer not found' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_booking_commercial_permission_current(p_org,p_actor,ARRAY['booking.manage']);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_amendment_recipient_receipt(uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_booking_amendment_recipient_receipt(uuid,uuid,uuid) TO eventor_runtime;
