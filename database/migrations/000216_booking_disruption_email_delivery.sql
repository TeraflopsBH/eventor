-- Explicit provider notice delivery remains independent of notice recording,
-- booking/event decisions, partner publication, acknowledgement and guest mail.
-- No recipient policy, sender configuration or delivery is enabled here.
ALTER TABLE eogp.booking_disruption_notices ADD CONSTRAINT booking_disruption_email_notice_scope UNIQUE(organization_id,booking_id,id);
CREATE TABLE eogp.booking_disruption_email_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,booking_id uuid NOT NULL,notice_id uuid NOT NULL,contact_id uuid NOT NULL,
 delivery_config_revision_id uuid NOT NULL,requested_by_membership_id uuid NOT NULL,
 booking_code_snapshot text NOT NULL,notice_code_snapshot text NOT NULL,reason_category_snapshot text NOT NULL,public_summary_snapshot text NOT NULL,
 affected_from_snapshot timestamptz,affected_until_snapshot timestamptz,notice_issued_at_snapshot timestamptz NOT NULL,
 contact_role_snapshot text NOT NULL CHECK(contact_role_snapshot IN ('requester','organizer','contracting_party','payer','billing_contact','authorized_booking_contact')),
 contact_display_name_ciphertext bytea NOT NULL CHECK(octet_length(contact_display_name_ciphertext)>32 AND substring(contact_display_name_ciphertext FROM 1 FOR 4)=convert_to('ECP1','UTF8')),
 recipient_ciphertext bytea NOT NULL CHECK(octet_length(recipient_ciphertext)>32 AND substring(recipient_ciphertext FROM 1 FOR 4)=convert_to('ECP1','UTF8')),
 locale text NOT NULL CHECK(locale IN ('en','bs-BA')),renderer_version integer NOT NULL DEFAULT 1 CHECK(renderer_version=1),
 delivery_revision integer NOT NULL CHECK(delivery_revision BETWEEN 1 AND 2147483646),supersedes_delivery_id uuid,
 review_fingerprint text NOT NULL CHECK(review_fingerprint~'^[a-f0-9]{64}$'),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','sent','failed','uncertain')),
 attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 5),active_attempt_id uuid,lease_expires_at timestamptz,
 next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),last_failure_code text,provider_message_reference text,sent_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,id),UNIQUE(organization_id,booking_id,id),UNIQUE(organization_id,booking_id,notice_id,contact_id,id),UNIQUE(organization_id,notice_id,contact_id,delivery_revision),
 CHECK(supersedes_delivery_id IS DISTINCT FROM id),
 CHECK((status='sending')=(active_attempt_id IS NOT NULL AND lease_expires_at IS NOT NULL)),
 CHECK((active_attempt_id IS NULL)=(lease_expires_at IS NULL)),CHECK((status='sent')=(sent_at IS NOT NULL)),
 CHECK(affected_from_snapshot IS NULL OR isfinite(affected_from_snapshot)),CHECK(affected_until_snapshot IS NULL OR isfinite(affected_until_snapshot)),
 CHECK(affected_from_snapshot IS NULL OR affected_until_snapshot IS NULL OR affected_until_snapshot>affected_from_snapshot),
 FOREIGN KEY(organization_id,booking_id,notice_id,contact_id,supersedes_delivery_id) REFERENCES eogp.booking_disruption_email_deliveries(organization_id,booking_id,notice_id,contact_id,id),
 FOREIGN KEY(organization_id,booking_id) REFERENCES eogp.booking_records(organization_id,id),
 FOREIGN KEY(organization_id,booking_id,notice_id) REFERENCES eogp.booking_disruption_notices(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,booking_id,contact_id) REFERENCES eogp.booking_party_contacts(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,delivery_config_revision_id) REFERENCES eogp.organization_delivery_config_revisions(organization_id,id),
 FOREIGN KEY(organization_id,requested_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
CREATE TABLE eogp.booking_disruption_email_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,delivery_id uuid NOT NULL,
 attempt_number integer NOT NULL CHECK(attempt_number BETWEEN 1 AND 5),
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),lease_expires_at timestamptz NOT NULL,
 UNIQUE(organization_id,delivery_id,id),UNIQUE(organization_id,delivery_id,attempt_number),
 FOREIGN KEY(organization_id,delivery_id) REFERENCES eogp.booking_disruption_email_deliveries(organization_id,id),
 CHECK(isfinite(lease_expires_at) AND lease_expires_at>claimed_at)
);
ALTER TABLE eogp.booking_disruption_email_deliveries ADD CONSTRAINT booking_disruption_email_active_attempt
 FOREIGN KEY(organization_id,id,active_attempt_id) REFERENCES eogp.booking_disruption_email_attempts(organization_id,delivery_id,id);
CREATE TABLE eogp.booking_disruption_email_results (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,delivery_id uuid NOT NULL,attempt_id uuid NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('sent','failed','uncertain')),failure_code text,provider_message_reference text,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),service_principal_id uuid NOT NULL,
 UNIQUE(organization_id,attempt_id),
 FOREIGN KEY(organization_id,delivery_id,attempt_id) REFERENCES eogp.booking_disruption_email_attempts(organization_id,delivery_id,id),
 FOREIGN KEY(organization_id,service_principal_id) REFERENCES eogp.service_principals(organization_id,id),
 CHECK(failure_code IS NULL OR failure_code~'^[A-Z][A-Z0-9_]{1,79}$'),
 CHECK(provider_message_reference IS NULL OR length(provider_message_reference)<=998)
);
ALTER TABLE eogp.booking_disruption_email_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_disruption_email_deliveries FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_disruption_email_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_disruption_email_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_disruption_email_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_disruption_email_results FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_disruption_email_deliveries_owner ON eogp.booking_disruption_email_deliveries TO eventor_owner USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY booking_disruption_email_attempts_owner ON eogp.booking_disruption_email_attempts TO eventor_owner USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY booking_disruption_email_results_owner ON eogp.booking_disruption_email_results TO eventor_owner USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.booking_disruption_email_deliveries,eogp.booking_disruption_email_attempts,eogp.booking_disruption_email_results FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE TRIGGER booking_disruption_email_attempts_append_only BEFORE UPDATE OR DELETE ON eogp.booking_disruption_email_attempts FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
CREATE TRIGGER booking_disruption_email_results_append_only BEFORE UPDATE OR DELETE ON eogp.booking_disruption_email_results FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
CREATE TRIGGER booking_disruption_email_deliveries_no_delete BEFORE DELETE ON eogp.booking_disruption_email_deliveries FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
CREATE FUNCTION eogp.guard_booking_disruption_email_payload() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF ROW(NEW.id,NEW.organization_id,NEW.booking_id,NEW.notice_id,NEW.contact_id,NEW.delivery_config_revision_id,NEW.requested_by_membership_id,
  NEW.booking_code_snapshot,NEW.notice_code_snapshot,NEW.reason_category_snapshot,NEW.public_summary_snapshot,NEW.affected_from_snapshot,NEW.affected_until_snapshot,
  NEW.notice_issued_at_snapshot,NEW.contact_role_snapshot,NEW.contact_display_name_ciphertext,NEW.recipient_ciphertext,NEW.locale,NEW.renderer_version,NEW.review_fingerprint,NEW.delivery_revision,NEW.supersedes_delivery_id,NEW.created_at) IS DISTINCT FROM
  ROW(OLD.id,OLD.organization_id,OLD.booking_id,OLD.notice_id,OLD.contact_id,OLD.delivery_config_revision_id,OLD.requested_by_membership_id,
  OLD.booking_code_snapshot,OLD.notice_code_snapshot,OLD.reason_category_snapshot,OLD.public_summary_snapshot,OLD.affected_from_snapshot,OLD.affected_until_snapshot,
  OLD.notice_issued_at_snapshot,OLD.contact_role_snapshot,OLD.contact_display_name_ciphertext,OLD.recipient_ciphertext,OLD.locale,OLD.renderer_version,OLD.review_fingerprint,OLD.delivery_revision,OLD.supersedes_delivery_id,OLD.created_at) THEN
  RAISE EXCEPTION 'reviewed notice delivery payload is immutable' USING ERRCODE='55000';END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER booking_disruption_email_payload_immutable BEFORE UPDATE ON eogp.booking_disruption_email_deliveries FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_disruption_email_payload();
REVOKE ALL ON FUNCTION eogp.guard_booking_disruption_email_payload() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
-- A failed, definitely unsent job can be explicitly superseded after a new
-- review. A queued/sending/uncertain/submitted cohort cannot silently resend.
CREATE UNIQUE INDEX booking_disruption_email_one_active ON eogp.booking_disruption_email_deliveries(organization_id,notice_id,contact_id) WHERE status IN ('queued','sending','uncertain','sent');
CREATE TABLE eogp.booking_disruption_email_reconciliations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,booking_id uuid NOT NULL,delivery_id uuid NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('confirmed_sent','confirmed_not_sent')),
 reason_ciphertext bytea NOT NULL CHECK(octet_length(reason_ciphertext) BETWEEN 33 AND 8031 AND substring(reason_ciphertext FROM 1 FOR 3)=decode('455631','hex')),
 provider_message_reference text CHECK(provider_message_reference IS NULL OR length(provider_message_reference)<=998),
 recorded_by_membership_id uuid NOT NULL,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,delivery_id),
 FOREIGN KEY(organization_id,booking_id,delivery_id) REFERENCES eogp.booking_disruption_email_deliveries(organization_id,booking_id,id),
 FOREIGN KEY(organization_id,recorded_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
ALTER TABLE eogp.booking_disruption_email_reconciliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.booking_disruption_email_reconciliations FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_disruption_email_reconciliations_owner ON eogp.booking_disruption_email_reconciliations TO eventor_owner USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE TRIGGER booking_disruption_email_reconciliations_append_only BEFORE UPDATE OR DELETE ON eogp.booking_disruption_email_reconciliations FOR EACH ROW EXECUTE FUNCTION eogp.reject_append_only_mutation();
REVOKE ALL ON eogp.booking_disruption_email_reconciliations FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.guard_booking_disruption_email_chain() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE p eogp.booking_disruption_email_deliveries%ROWTYPE;
BEGIN
 IF NEW.supersedes_delivery_id IS NULL THEN
  IF NEW.delivery_revision<>1 THEN RAISE EXCEPTION 'first notice delivery must start its own history' USING ERRCODE='23514';END IF;
 ELSE
  SELECT * INTO p FROM eogp.booking_disruption_email_deliveries WHERE organization_id=NEW.organization_id AND booking_id=NEW.booking_id AND notice_id=NEW.notice_id AND contact_id=NEW.contact_id AND id=NEW.supersedes_delivery_id;
  IF NOT FOUND OR p.status<>'failed' OR NEW.delivery_revision<>p.delivery_revision+1 THEN RAISE EXCEPTION 'notice delivery replacement must follow a definitely failed predecessor' USING ERRCODE='23514';END IF;
 END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER booking_disruption_email_chain BEFORE INSERT ON eogp.booking_disruption_email_deliveries FOR EACH ROW EXECUTE FUNCTION eogp.guard_booking_disruption_email_chain();
REVOKE ALL ON FUNCTION eogp.guard_booking_disruption_email_chain() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE INDEX booking_disruption_email_ready ON eogp.booking_disruption_email_deliveries(organization_id,next_attempt_at,created_at,id) WHERE status='queued';
CREATE INDEX booking_disruption_email_expired_lease ON eogp.booking_disruption_email_deliveries(organization_id,lease_expires_at) WHERE status='sending';
CREATE TABLE eogp.booking_disruption_email_tenant_queue (
 organization_id uuid PRIMARY KEY REFERENCES eogp.organizations(id),available_at timestamptz NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON eogp.booking_disruption_email_tenant_queue FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT SELECT ON eogp.booking_disruption_email_tenant_queue TO eventor_worker;

-- Internal source facts only. Staff commands must authorize before calling and
-- explicitly project/decrypt the selected booking contact; never return this
-- object or SMTP configuration wholesale from an API.
CREATE FUNCTION eogp.booking_disruption_email_source(p_org uuid,p_booking uuid,p_notice uuid,p_contact uuid,p_locale text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE b eogp.booking_records%ROWTYPE;c eogp.booking_party_contacts%ROWTYPE;
 v_notice jsonb;v_config uuid;v_enabled boolean;v_provider text;v_sender_email text;v_sender_name text;v_reply_to text;v_credentials boolean;v_valid boolean;v_data jsonb;
BEGIN
 IF p_locale IS NULL OR p_locale NOT IN ('en','bs-BA') THEN RAISE EXCEPTION 'choose a supported notice language' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT b FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking;
 SELECT * INTO STRICT c FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=p_booking AND id=p_contact;
 SELECT jsonb_build_object('noticeId',id,'noticeCode',notice_code,'reasonCategory',reason_category,'publicSummary',public_summary,
  'affectedFrom',affected_from,'affectedUntil',affected_until,'issuedAt',issued_at) INTO STRICT v_notice
 FROM eogp.booking_disruption_notices WHERE organization_id=p_org AND booking_id=p_booking AND id=p_notice;
 SELECT head.revision_id,head.delivery_enabled,config.provider,config.settings->>'senderEmail',config.settings->>'senderName',config.settings->>'replyTo',
  (config.settings->>'authMode'='none' OR config.credentials_ciphertext IS NOT NULL)
 INTO v_config,v_enabled,v_provider,v_sender_email,v_sender_name,v_reply_to,v_credentials
 FROM eogp.organization_delivery_config_heads head JOIN eogp.organization_delivery_config_revisions config
  ON config.organization_id=head.organization_id AND config.id=head.revision_id
 WHERE head.organization_id=p_org AND head.channel='email';
 v_valid:=octet_length(c.display_name_ciphertext)>32 AND substring(c.display_name_ciphertext FROM 1 FOR 4)=convert_to('ECP1','UTF8') AND c.email_hash IS NOT NULL AND c.email_ciphertext IS NOT NULL AND octet_length(c.email_ciphertext)>32
  AND substring(c.email_ciphertext FROM 1 FOR 4)=convert_to('ECP1','UTF8')
  AND v_config IS NOT NULL AND coalesce(v_enabled,false) AND v_provider='smtp' AND coalesce(v_credentials,false)
  AND length(v_sender_email) BETWEEN 3 AND 320 AND v_sender_email!~'[[:cntrl:]]'
  AND length(coalesce(nullif(v_sender_name,''),v_sender_email)) BETWEEN 1 AND 320 AND coalesce(nullif(v_sender_name,''),v_sender_email)!~'[[:cntrl:]]'
  AND length(b.booking_code) BETWEEN 1 AND 80 AND b.booking_code!~'[[:cntrl:]]'
  AND length(v_notice->>'noticeCode') BETWEEN 1 AND 80 AND (v_notice->>'noticeCode')!~'[[:cntrl:]]'
  AND length(v_notice->>'publicSummary') BETWEEN 1 AND 2000
  AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(jsonb_build_array(v_notice->'affectedFrom',v_notice->'affectedUntil',v_notice->'issuedAt')) item
   WHERE item<>'null'::jsonb AND (NOT isfinite((item#>>'{}')::timestamptz) OR extract(year FROM (item#>>'{}')::timestamptz) NOT BETWEEN 1 AND 9999));
 v_data:=jsonb_build_object('organizationId',p_org,'bookingId',b.id,'bookingCode',b.booking_code,'bookingRevision',b.revision_number,'bookingStatus',b.status,
  'notice',v_notice,'contactId',c.id,'partyRole',c.party_role,'contactDisplayNameCiphertext',encode(c.display_name_ciphertext,'hex'),
  'recipientCiphertext',encode(c.email_ciphertext,'hex'),'recipientHash',c.email_hash,
  'deliveryConfigRevisionId',v_config,'deliveryEnabled',coalesce(v_enabled,false),'senderEmail',v_sender_email,'senderName',v_sender_name,'replyTo',v_reply_to,
  'locale',p_locale,'rendererVersion',1,'supported',coalesce(v_valid,false));
 RETURN v_data||jsonb_build_object('sourceFingerprint',encode(sha256(convert_to(v_data::text,'UTF8')),'hex'));
END;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_disruption_email_source(uuid,uuid,uuid,uuid,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_booking_disruption_email_worker(p_org uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF session_user<>'eventor_worker' OR eogp.current_organization_id() IS DISTINCT FROM p_org THEN
  RAISE EXCEPTION 'notice delivery requires the worker role and matching tenant context' USING ERRCODE='42501';END IF;
END;
$function$;
CREATE FUNCTION eogp.refresh_booking_disruption_email_queue(p_org uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $function$
DECLARE v_next timestamptz;
BEGIN
 -- Serialize the snapshot-and-index refresh until commit. Otherwise a stale
 -- completion could delete the wake-up of a concurrently committed new job.
 PERFORM pg_advisory_xact_lock(hashtextextended('booking-disruption-email-index:'||p_org::text,0));
 SELECT min(CASE WHEN status='queued' THEN next_attempt_at ELSE lease_expires_at END) INTO v_next
 FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND status IN ('queued','sending');
 IF v_next IS NULL THEN DELETE FROM eogp.booking_disruption_email_tenant_queue WHERE organization_id=p_org;
 ELSE INSERT INTO eogp.booking_disruption_email_tenant_queue(organization_id,available_at) VALUES(p_org,v_next)
 ON CONFLICT(organization_id) DO UPDATE SET available_at=EXCLUDED.available_at,updated_at=clock_timestamp();END IF;
END;
$function$;
CREATE FUNCTION eogp.discover_pending_booking_disruption_email_tenants()
RETURNS TABLE(organization_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 IF session_user<>'eventor_worker' THEN RAISE EXCEPTION 'notice discovery requires the worker role' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT q.organization_id FROM eogp.booking_disruption_email_tenant_queue q WHERE q.available_at<=clock_timestamp() ORDER BY q.available_at,q.organization_id LIMIT 1000;
END;
$function$;
CREATE FUNCTION eogp.claim_booking_disruption_email(p_org uuid)
RETURNS TABLE(delivery_id uuid,attempt_id uuid,recipient_ciphertext bytea,credentials_ciphertext bytea,smtp_settings jsonb,message_facts jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE d eogp.booking_disruption_email_deliveries%ROWTYPE;
 v_service uuid;v_attempt uuid;v_until timestamptz;v_head uuid;v_enabled boolean;v_contact bytea;v_reason text;v_count integer;
BEGIN
 PERFORM eogp.assert_booking_disruption_email_worker(p_org);
 INSERT INTO eogp.service_principals(organization_id,code,display_name,purpose)
 VALUES(p_org,'booking-disruption-email-worker','Booking notice email worker','Deliver explicitly reviewed booking notice emails')
 ON CONFLICT(organization_id,code) DO NOTHING;
 SELECT id INTO STRICT v_service FROM eogp.service_principals WHERE organization_id=p_org AND code='booking-disruption-email-worker';
 FOR d IN SELECT * FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND status='sending' AND lease_expires_at<=clock_timestamp()
  ORDER BY lease_expires_at,id LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
  INSERT INTO eogp.booking_disruption_email_results(organization_id,delivery_id,attempt_id,outcome,failure_code,service_principal_id)
  VALUES(p_org,d.id,d.active_attempt_id,'uncertain','DELIVERY_LEASE_EXPIRED',v_service);
  UPDATE eogp.booking_disruption_email_deliveries SET status='uncertain',active_attempt_id=NULL,lease_expires_at=NULL,last_failure_code='DELIVERY_LEASE_EXPIRED',updated_at=clock_timestamp() WHERE organization_id=p_org AND id=d.id;
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_service_principal_id,actor_kind,action,aggregate_type,aggregate_id,reason_code,safe_metadata)
  VALUES(p_org,p_org,v_service,'service_principal','booking.disruption_email.uncertain','booking_disruption_notice',d.notice_id,'DELIVERY_LEASE_EXPIRED',jsonb_build_object('deliveryId',d.id,'attemptId',d.active_attempt_id));
 END LOOP;
 FOR v_count IN 1..100 LOOP
  SELECT * INTO d FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND status='queued' AND next_attempt_at<=clock_timestamp() AND attempt_count<5
  ORDER BY next_attempt_at,created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  EXIT WHEN NOT FOUND;
  SELECT revision_id,delivery_enabled INTO v_head,v_enabled FROM eogp.organization_delivery_config_heads WHERE organization_id=p_org AND channel='email' FOR SHARE;
  SELECT email_ciphertext INTO v_contact FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=d.booking_id AND id=d.contact_id FOR SHARE;
  v_reason:=CASE WHEN NOT coalesce(v_enabled,false) THEN 'SMTP_DELIVERY_DISABLED'
   WHEN v_head IS DISTINCT FROM d.delivery_config_revision_id THEN 'SMTP_CONFIGURATION_CHANGED'
   WHEN v_contact IS DISTINCT FROM d.recipient_ciphertext THEN 'BOOKING_CONTACT_CHANGED' END;
  IF v_reason IS NOT NULL THEN
   UPDATE eogp.booking_disruption_email_deliveries SET status='failed',last_failure_code=v_reason,updated_at=clock_timestamp() WHERE organization_id=p_org AND id=d.id;
   INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_service_principal_id,actor_kind,action,aggregate_type,aggregate_id,reason_code,safe_metadata)
   VALUES(p_org,p_org,v_service,'service_principal','booking.disruption_email.blocked','booking_disruption_notice',d.notice_id,v_reason,jsonb_build_object('deliveryId',d.id));
   CONTINUE;
  END IF;
  v_attempt:=gen_random_uuid();v_until:=clock_timestamp()+interval '5 minutes';
  INSERT INTO eogp.booking_disruption_email_attempts(id,organization_id,delivery_id,attempt_number,lease_expires_at)
  VALUES(v_attempt,p_org,d.id,d.attempt_count+1,v_until);
  UPDATE eogp.booking_disruption_email_deliveries SET status='sending',attempt_count=attempt_count+1,active_attempt_id=v_attempt,lease_expires_at=v_until,updated_at=clock_timestamp() WHERE organization_id=p_org AND id=d.id;
  PERFORM eogp.refresh_booking_disruption_email_queue(p_org);
  RETURN QUERY SELECT d.id,v_attempt,d.recipient_ciphertext,config.credentials_ciphertext,config.settings,
   jsonb_build_object('rendererVersion',d.renderer_version,'locale',d.locale,'senderLabel',coalesce(nullif(config.settings->>'senderName',''),config.settings->>'senderEmail'),
    'bookingCode',d.booking_code_snapshot,'noticeCode',d.notice_code_snapshot,'publicSummary',d.public_summary_snapshot,
    'issuedAt',d.notice_issued_at_snapshot,'affectedFrom',d.affected_from_snapshot,'affectedUntil',d.affected_until_snapshot)
  FROM eogp.organization_delivery_config_revisions config WHERE config.organization_id=p_org AND config.id=d.delivery_config_revision_id;
  RETURN;
 END LOOP;
 PERFORM eogp.refresh_booking_disruption_email_queue(p_org);
END;
$function$;
CREATE FUNCTION eogp.complete_booking_disruption_email(p_org uuid,p_delivery uuid,p_attempt uuid,p_outcome text,p_failure text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE d eogp.booking_disruption_email_deliveries%ROWTYPE;v_service uuid;v_retry boolean:=false;v_when timestamptz;
BEGIN
 PERFORM eogp.assert_booking_disruption_email_worker(p_org);
 IF p_outcome IS NULL OR p_outcome NOT IN ('sent','failed','uncertain') OR p_attempt IS NULL OR p_delivery IS NULL
  OR (p_failure IS NOT NULL AND p_failure NOT IN ('SMTP_CONNECTION','SMTP_TIMEOUT','SMTP_4XX','SMTP_5XX','SMTP_TLS','SMTP_TEMPLATE_INVALID','CONTACT_CIPHERTEXT_INVALID','DELIVERY_CREDENTIALS_INVALID','SMTP_UNKNOWN'))
  OR (p_reference IS NOT NULL AND length(p_reference)>998) THEN RAISE EXCEPTION 'invalid booking notice delivery result' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT d FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND id=p_delivery FOR UPDATE;
 IF d.status<>'sending' OR d.active_attempt_id IS DISTINCT FROM p_attempt OR d.lease_expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'booking notice delivery attempt is no longer current' USING ERRCODE='55000';END IF;
 v_when:=clock_timestamp();
 SELECT id INTO STRICT v_service FROM eogp.service_principals WHERE organization_id=p_org AND code='booking-disruption-email-worker';
 INSERT INTO eogp.booking_disruption_email_results(organization_id,delivery_id,attempt_id,outcome,failure_code,provider_message_reference,service_principal_id)
 VALUES(p_org,d.id,p_attempt,p_outcome,CASE WHEN p_outcome='sent' THEN NULL ELSE coalesce(p_failure,'SMTP_UNKNOWN') END,p_reference,v_service);
 -- Only explicitly classified definite transient rejection may retry. Unknown
 -- acceptance and expired leases remain uncertain until separate review.
 v_retry:=p_outcome='failed' AND coalesce(p_failure IN ('SMTP_CONNECTION','SMTP_TIMEOUT','SMTP_4XX'),false) AND d.attempt_count<5;
 UPDATE eogp.booking_disruption_email_deliveries SET status=CASE WHEN v_retry THEN 'queued' ELSE p_outcome END,
  active_attempt_id=NULL,lease_expires_at=NULL,next_attempt_at=CASE WHEN v_retry THEN v_when+make_interval(secs=>least(3600,60*(2^(d.attempt_count-1))::integer)) ELSE next_attempt_at END,
  last_failure_code=CASE WHEN p_outcome='sent' THEN NULL ELSE coalesce(p_failure,'SMTP_UNKNOWN') END,
  provider_message_reference=p_reference,sent_at=CASE WHEN p_outcome='sent' THEN v_when END,updated_at=v_when
 WHERE organization_id=p_org AND id=d.id;
 PERFORM eogp.refresh_booking_disruption_email_queue(p_org);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_service_principal_id,actor_kind,action,aggregate_type,aggregate_id,reason_code,safe_metadata)
 VALUES(p_org,p_org,v_service,'service_principal','booking.disruption_email.'||p_outcome,'booking_disruption_notice',d.notice_id,
  CASE WHEN p_outcome='sent' THEN NULL ELSE coalesce(p_failure,'SMTP_UNKNOWN') END,jsonb_build_object('deliveryId',d.id,'attemptId',p_attempt,'retryScheduled',v_retry));
 RETURN jsonb_build_object('deliveryId',d.id,'attemptId',p_attempt,'status',CASE WHEN v_retry THEN 'queued' ELSE p_outcome END,'retryScheduled',v_retry);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.assert_booking_disruption_email_worker(uuid),eogp.refresh_booking_disruption_email_queue(uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.discover_pending_booking_disruption_email_tenants(),eogp.claim_booking_disruption_email(uuid),eogp.complete_booking_disruption_email(uuid,uuid,uuid,text,text,text) FROM PUBLIC,eventor_runtime,eventor_auth;
GRANT EXECUTE ON FUNCTION eogp.discover_pending_booking_disruption_email_tenants(),eogp.claim_booking_disruption_email(uuid),eogp.complete_booking_disruption_email(uuid,uuid,uuid,text,text,text) TO eventor_worker;

CREATE FUNCTION eogp.assert_booking_disruption_email_permission(p_org uuid,p_booking uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
BEGIN
 PERFORM eogp.assert_booking_cancellation_permission(p_org,p_booking,p_actor,'booking.manage');
 IF p_booking IS NULL THEN RAISE EXCEPTION 'booking is required' USING ERRCODE='22023';END IF;
END;
$function$;
CREATE FUNCTION eogp.booking_disruption_email_review_hash(p_actor uuid,p_source jsonb,p_prior jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $function$
 SELECT encode(sha256(convert_to(jsonb_build_object('version',1,'actor',p_actor,'sourceFingerprint',p_source->>'sourceFingerprint','prior',p_prior)::text,'UTF8')),'hex');
$function$;
CREATE FUNCTION eogp.booking_disruption_email_receipt(d eogp.booking_disruption_email_deliveries)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
 SELECT jsonb_build_object('deliveryId',d.id,'noticeId',d.notice_id,'contactId',d.contact_id,'status',d.status,'attemptCount',d.attempt_count,
  'createdAt',d.created_at,'updatedAt',d.updated_at,'submissionRecordedAt',d.sent_at,'failureCode',d.last_failure_code,'deliveryRevision',d.delivery_revision,'supersedesDeliveryId',d.supersedes_delivery_id);
$function$;
CREATE FUNCTION eogp.list_booking_disruption_email_contacts(p_org uuid,p_booking uuid,p_actor uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE v_found boolean;v_rows jsonb;
BEGIN
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid booking contact page' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;v_found:=FOUND;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF NOT v_found THEN RAISE EXCEPTION 'booking not found' USING ERRCODE='P0002';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('contactId',c.id,'partyRole',c.party_role,'displayNameCiphertext',encode(c.display_name_ciphertext,'hex'),
  'emailCiphertext',encode(c.email_ciphertext,'hex'),'isPrimary',c.is_primary) ORDER BY c.is_primary DESC,c.created_at,c.id),'[]'::jsonb) INTO v_rows
 FROM(SELECT * FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=p_booking ORDER BY is_primary DESC,created_at,id LIMIT 51 OFFSET p_offset) c;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','booking.disruption_email.contacts_viewed','booking',p_booking);
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 RETURN jsonb_build_object('contacts',CASE WHEN jsonb_array_length(v_rows)>50 THEN v_rows-50 ELSE v_rows END,'nextOffset',CASE WHEN jsonb_array_length(v_rows)>50 AND p_offset<=99950 THEN p_offset+50 END);
END;
$function$;
CREATE FUNCTION eogp.preview_booking_disruption_email(p_org uuid,p_booking uuid,p_actor uuid,p_notice uuid,p_contact uuid,p_locale text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE v_source jsonb;d eogp.booking_disruption_email_deliveries%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF p_notice IS NULL OR p_contact IS NULL THEN RAISE EXCEPTION 'choose a notice and booking contact' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=p_booking AND id=p_contact FOR SHARE;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 v_source:=eogp.booking_disruption_email_source(p_org,p_booking,p_notice,p_contact,p_locale);
 SELECT * INTO d FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND booking_id=p_booking AND notice_id=p_notice AND contact_id=p_contact ORDER BY delivery_revision DESC,id DESC LIMIT 1;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.disruption_email.reviewed','booking_disruption_notice',p_notice,jsonb_build_object('contactId',p_contact));
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 RETURN jsonb_build_object('bookingId',p_booking,'bookingCode',v_source->>'bookingCode','contactId',p_contact,'partyRole',v_source->>'partyRole',
  'contactDisplayNameCiphertext',v_source->>'contactDisplayNameCiphertext','recipientCiphertext',v_source->>'recipientCiphertext',
  'supported',coalesce((v_source->>'supported')::boolean,false),'sender',jsonb_build_object('name',v_source->>'senderName','email',v_source->>'senderEmail','replyTo',v_source->>'replyTo'),
  'canQueue',coalesce((v_source->>'supported')::boolean,false) AND(d.id IS NULL OR d.status='failed'),
  'existingDelivery',CASE WHEN d.id IS NULL THEN NULL ELSE eogp.booking_disruption_email_receipt(d) END,
  'facts',jsonb_build_object('rendererVersion',1,'locale',p_locale,'senderLabel',coalesce(nullif(v_source->>'senderName',''),v_source->>'senderEmail'),
   'bookingCode',v_source->>'bookingCode','noticeCode',v_source#>>'{notice,noticeCode}','publicSummary',v_source#>>'{notice,publicSummary}',
   'issuedAt',v_source#>'{notice,issuedAt}','affectedFrom',v_source#>'{notice,affectedFrom}','affectedUntil',v_source#>'{notice,affectedUntil}'),
  'reviewFingerprint',eogp.booking_disruption_email_review_hash(p_actor,v_source,CASE WHEN d.id IS NULL THEN NULL ELSE to_jsonb(d) END));
END;
$function$;
CREATE FUNCTION eogp.queue_booking_disruption_email(p_org uuid,p_booking uuid,p_actor uuid,p_notice uuid,p_contact uuid,p_locale text,p_fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE v_source jsonb;d eogp.booking_disruption_email_deliveries%ROWTYPE;v_job eogp.booking_disruption_email_deliveries%ROWTYPE;
BEGIN
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF p_notice IS NULL OR p_contact IS NULL OR p_fingerprint IS NULL OR p_fingerprint!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'a reviewed notice and booking contact are required' USING ERRCODE='22023';END IF;
 -- Serialize staff queue/reconciliation by cohort before source locks; contact
 -- SHARE locks remain compatible with worker claim, preventing lock inversion.
 PERFORM pg_advisory_xact_lock(hashtextextended('booking-disruption-email:'||p_org::text||':'||p_booking::text||':'||p_notice::text||':'||p_contact::text,0));
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 PERFORM 1 FROM eogp.booking_party_contacts WHERE organization_id=p_org AND booking_id=p_booking AND id=p_contact FOR SHARE;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 PERFORM 1 FROM eogp.booking_records WHERE organization_id=p_org AND id=p_booking FOR SHARE;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 PERFORM 1 FROM eogp.booking_disruption_notices WHERE organization_id=p_org AND booking_id=p_booking AND id=p_notice FOR SHARE;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 PERFORM 1 FROM eogp.organization_delivery_config_heads WHERE organization_id=p_org AND channel='email' FOR SHARE;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 v_source:=eogp.booking_disruption_email_source(p_org,p_booking,p_notice,p_contact,p_locale);
 SELECT * INTO d FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND booking_id=p_booking AND notice_id=p_notice AND contact_id=p_contact ORDER BY delivery_revision DESC,id DESC LIMIT 1 FOR UPDATE;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF eogp.booking_disruption_email_review_hash(p_actor,v_source,CASE WHEN d.id IS NULL THEN NULL ELSE to_jsonb(d) END) IS DISTINCT FROM p_fingerprint THEN
  RAISE EXCEPTION 'booking notice delivery review changed' USING ERRCODE='40001';END IF;
 IF NOT coalesce((v_source->>'supported')::boolean,false) OR(d.id IS NOT NULL AND d.status<>'failed') THEN
  RAISE EXCEPTION 'this notice recipient requires a new eligible delivery review' USING ERRCODE='55000';END IF;
 INSERT INTO eogp.booking_disruption_email_deliveries(organization_id,booking_id,notice_id,contact_id,delivery_config_revision_id,requested_by_membership_id,
  booking_code_snapshot,notice_code_snapshot,reason_category_snapshot,public_summary_snapshot,affected_from_snapshot,affected_until_snapshot,notice_issued_at_snapshot,
  contact_role_snapshot,contact_display_name_ciphertext,recipient_ciphertext,locale,review_fingerprint,delivery_revision,supersedes_delivery_id)
 VALUES(p_org,p_booking,p_notice,p_contact,(v_source->>'deliveryConfigRevisionId')::uuid,p_actor,
  v_source->>'bookingCode',v_source#>>'{notice,noticeCode}',v_source#>>'{notice,reasonCategory}',v_source#>>'{notice,publicSummary}',
  (v_source#>>'{notice,affectedFrom}')::timestamptz,(v_source#>>'{notice,affectedUntil}')::timestamptz,(v_source#>>'{notice,issuedAt}')::timestamptz,
  v_source->>'partyRole',decode(v_source->>'contactDisplayNameCiphertext','hex'),decode(v_source->>'recipientCiphertext','hex'),p_locale,p_fingerprint,coalesce(d.delivery_revision,0)+1,d.id) RETURNING * INTO v_job;
 PERFORM eogp.refresh_booking_disruption_email_queue(p_org);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.disruption_email.queued','booking_disruption_notice',p_notice,jsonb_build_object('deliveryId',v_job.id,'contactId',p_contact,'supersedesDeliveryId',d.id));
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 RETURN eogp.booking_disruption_email_receipt(v_job);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.booking_disruption_email_review_hash(uuid,jsonb,jsonb),eogp.booking_disruption_email_receipt(eogp.booking_disruption_email_deliveries) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
REVOKE ALL ON FUNCTION eogp.assert_booking_disruption_email_permission(uuid,uuid,uuid),eogp.list_booking_disruption_email_contacts(uuid,uuid,uuid,integer),
 eogp.preview_booking_disruption_email(uuid,uuid,uuid,uuid,uuid,text),eogp.queue_booking_disruption_email(uuid,uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.assert_booking_disruption_email_permission(uuid,uuid,uuid),eogp.list_booking_disruption_email_contacts(uuid,uuid,uuid,integer),
 eogp.preview_booking_disruption_email(uuid,uuid,uuid,uuid,uuid,text),eogp.queue_booking_disruption_email(uuid,uuid,uuid,uuid,uuid,text,text) TO eventor_runtime;

CREATE FUNCTION eogp.list_booking_disruption_email_history(p_org uuid,p_booking uuid,p_actor uuid,p_notice uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE v_found boolean;v_rows jsonb;
BEGIN
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF p_notice IS NULL OR coalesce(p_offset,-1) NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid notice delivery page' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM eogp.booking_disruption_notices WHERE organization_id=p_org AND booking_id=p_booking AND id=p_notice FOR SHARE;v_found:=FOUND;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF NOT v_found THEN RAISE EXCEPTION 'booking notice not found' USING ERRCODE='P0002';END IF;
 SELECT coalesce(jsonb_agg(eogp.booking_disruption_email_receipt(d) ORDER BY created_at DESC,id),'[]'::jsonb) INTO v_rows
 FROM(SELECT * FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND booking_id=p_booking AND notice_id=p_notice ORDER BY created_at DESC,id LIMIT 51 OFFSET p_offset) d;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 RETURN jsonb_build_object('deliveries',CASE WHEN jsonb_array_length(v_rows)>50 THEN v_rows-50 ELSE v_rows END,'nextOffset',CASE WHEN jsonb_array_length(v_rows)>50 AND p_offset<=99950 THEN p_offset+50 END);
END;
$function$;
CREATE FUNCTION eogp.read_booking_disruption_email_detail(p_org uuid,p_booking uuid,p_actor uuid,p_delivery uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE d eogp.booking_disruption_email_deliveries%ROWTYPE;v_found boolean;v_attempts jsonb;r eogp.booking_disruption_email_reconciliations%ROWTYPE;v_sender text;
BEGIN
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF p_delivery IS NULL THEN RAISE EXCEPTION 'delivery is required' USING ERRCODE='22023';END IF;
 SELECT * INTO d FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND booking_id=p_booking AND id=p_delivery FOR SHARE;v_found:=FOUND;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF NOT v_found THEN RAISE EXCEPTION 'booking notice delivery not found' USING ERRCODE='P0002';END IF;
 SELECT coalesce(nullif(settings->>'senderName',''),settings->>'senderEmail') INTO STRICT v_sender FROM eogp.organization_delivery_config_revisions WHERE organization_id=p_org AND id=d.delivery_config_revision_id;
 SELECT * INTO r FROM eogp.booking_disruption_email_reconciliations WHERE organization_id=p_org AND booking_id=p_booking AND delivery_id=d.id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('attemptId',a.id,'attemptNumber',a.attempt_number,'claimedAt',a.claimed_at,'leaseExpiresAt',a.lease_expires_at,
  'outcome',result.outcome,'failureCode',result.failure_code,'providerMessageReference',result.provider_message_reference,'recordedAt',result.recorded_at) ORDER BY a.attempt_number),'[]'::jsonb) INTO v_attempts
 FROM eogp.booking_disruption_email_attempts a LEFT JOIN eogp.booking_disruption_email_results result
  ON result.organization_id=a.organization_id AND result.delivery_id=a.delivery_id AND result.attempt_id=a.id
 WHERE a.organization_id=p_org AND a.delivery_id=d.id;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.disruption_email.private_read','booking_disruption_notice',d.notice_id,jsonb_build_object('deliveryId',d.id));
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 RETURN jsonb_build_object('delivery',eogp.booking_disruption_email_receipt(d),'partyRole',d.contact_role_snapshot,
  'contactDisplayNameCiphertext',encode(d.contact_display_name_ciphertext,'hex'),'recipientCiphertext',encode(d.recipient_ciphertext,'hex'),
  'requestedByMembershipId',d.requested_by_membership_id,'providerMessageReference',d.provider_message_reference,'attempts',v_attempts,
  'facts',jsonb_build_object('rendererVersion',d.renderer_version,'locale',d.locale,'senderLabel',v_sender,'bookingCode',d.booking_code_snapshot,
   'noticeCode',d.notice_code_snapshot,'publicSummary',d.public_summary_snapshot,'issuedAt',d.notice_issued_at_snapshot,'affectedFrom',d.affected_from_snapshot,'affectedUntil',d.affected_until_snapshot),
  'reconciliation',CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('reconciliationId',r.id,'outcome',r.outcome,'recordedAt',r.recorded_at,
   'recordedByMembershipId',r.recorded_by_membership_id,'reasonCiphertext',encode(r.reason_ciphertext,'hex'),'providerMessageReference',r.provider_message_reference) END,
  'canReconcile',d.status='uncertain' AND r.id IS NULL,
  'reviewFingerprint',encode(sha256(convert_to(jsonb_build_object('version',1,'actor',p_actor,'delivery',to_jsonb(d),'reconciliationId',r.id)::text,'UTF8')),'hex'));
END;
$function$;
CREATE FUNCTION eogp.reconcile_booking_disruption_email(p_org uuid,p_booking uuid,p_actor uuid,p_delivery uuid,p_outcome text,p_fingerprint text,p_reason bytea,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $function$
DECLARE d eogp.booking_disruption_email_deliveries%ROWTYPE;r eogp.booking_disruption_email_reconciliations%ROWTYPE;v_hash text;v_when timestamptz;
BEGIN
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF p_delivery IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('confirmed_sent','confirmed_not_sent') OR p_fingerprint IS NULL OR p_fingerprint!~'^[a-f0-9]{64}$'
  OR p_reason IS NULL OR octet_length(p_reason) NOT BETWEEN 33 AND 8031 OR substring(p_reason FROM 1 FOR 3)<>decode('455631','hex')
  OR (p_reference IS NOT NULL AND(length(p_reference)>998 OR p_reference~'[[:cntrl:]]')) THEN
  RAISE EXCEPTION 'reviewed delivery evidence and a private explanation are required' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT d FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND booking_id=p_booking AND id=p_delivery;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking-disruption-email:'||p_org::text||':'||p_booking::text||':'||d.notice_id::text||':'||d.contact_id::text,0));
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 SELECT * INTO STRICT d FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND booking_id=p_booking AND id=p_delivery FOR UPDATE;
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 SELECT * INTO r FROM eogp.booking_disruption_email_reconciliations WHERE organization_id=p_org AND booking_id=p_booking AND delivery_id=d.id;
 v_hash:=encode(sha256(convert_to(jsonb_build_object('version',1,'actor',p_actor,'delivery',to_jsonb(d),'reconciliationId',r.id)::text,'UTF8')),'hex');
 IF v_hash IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'delivery review changed' USING ERRCODE='40001';END IF;
 IF d.status<>'uncertain' OR r.id IS NOT NULL THEN RAISE EXCEPTION 'only an unresolved uncertain delivery can be reconciled' USING ERRCODE='55000';END IF;
 v_when:=clock_timestamp();
 INSERT INTO eogp.booking_disruption_email_reconciliations(organization_id,booking_id,delivery_id,outcome,reason_ciphertext,provider_message_reference,recorded_by_membership_id,recorded_at)
 VALUES(p_org,p_booking,d.id,p_outcome,p_reason,p_reference,p_actor,v_when) RETURNING * INTO r;
 UPDATE eogp.booking_disruption_email_deliveries SET status=CASE WHEN p_outcome='confirmed_sent' THEN 'sent' ELSE 'failed' END,
  last_failure_code=CASE WHEN p_outcome='confirmed_sent' THEN NULL ELSE 'OPERATOR_CONFIRMED_NOT_SENT' END,
  provider_message_reference=p_reference,sent_at=CASE WHEN p_outcome='confirmed_sent' THEN v_when END,updated_at=v_when
 WHERE organization_id=p_org AND id=d.id RETURNING * INTO d;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','booking.disruption_email.reconciled','booking_disruption_notice',d.notice_id,
  jsonb_build_object('deliveryId',d.id,'reconciliationId',r.id,'outcome',p_outcome));
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 RETURN eogp.booking_disruption_email_receipt(d);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.list_booking_disruption_email_history(uuid,uuid,uuid,uuid,integer),eogp.read_booking_disruption_email_detail(uuid,uuid,uuid,uuid),
 eogp.reconcile_booking_disruption_email(uuid,uuid,uuid,uuid,text,text,bytea,text) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.list_booking_disruption_email_history(uuid,uuid,uuid,uuid,integer),eogp.read_booking_disruption_email_detail(uuid,uuid,uuid,uuid),
 eogp.reconcile_booking_disruption_email(uuid,uuid,uuid,uuid,text,text,bytea,text) TO eventor_runtime;

-- The API validates/decrypts the immutable private review before recording an
-- operator outcome. Acquire the cohort lock before that review's row SHARE
-- lock, so a concurrent reconciliation cannot invert those locks.
CREATE FUNCTION eogp.lock_booking_disruption_email_reconciliation(p_org uuid,p_booking uuid,p_actor uuid,p_delivery uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE v_notice uuid;v_contact uuid;
BEGIN
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
 IF p_delivery IS NULL THEN RAISE EXCEPTION 'delivery is required' USING ERRCODE='22023';END IF;
 SELECT notice_id,contact_id INTO STRICT v_notice,v_contact FROM eogp.booking_disruption_email_deliveries WHERE organization_id=p_org AND booking_id=p_booking AND id=p_delivery;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking-disruption-email:'||p_org::text||':'||p_booking::text||':'||v_notice::text||':'||v_contact::text,0));
 PERFORM eogp.assert_booking_disruption_email_permission(p_org,p_booking,p_actor);
END;
$function$;
REVOKE ALL ON FUNCTION eogp.lock_booking_disruption_email_reconciliation(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION eogp.lock_booking_disruption_email_reconciliation(uuid,uuid,uuid,uuid) TO eventor_runtime;
