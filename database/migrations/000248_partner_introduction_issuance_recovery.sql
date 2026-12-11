-- Bind the original issuer command independently of the ordinary response
-- cache and signing key. Changed key/meaning must never mint a second link.
-- Ambiguous prior issuance nonces fail closed; never rewrite retained history.
ALTER TABLE eogp.collaboration_partner_introductions
 ADD CONSTRAINT collaboration_partner_introduction_issuer_nonce
 UNIQUE(organization_id,issued_by_membership_id,derivation_nonce);

CREATE OR REPLACE FUNCTION eogp.issue_partner_introduction(p_org uuid,p_actor uuid,p_hash text,p_nonce text,p_expires timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $function$
DECLARE i eogp.collaboration_partner_introductions%ROWTYPE;shared_name text;
BEGIN
 PERFORM eogp.assert_collaboration_manage_permission(p_org,p_actor);
 p_expires:=date_trunc('milliseconds',p_expires);
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR coalesce(length(p_nonce),0) NOT BETWEEN 8 AND 200
  OR p_nonce ~ '[[:cntrl:]]' OR p_expires IS NULL OR NOT isfinite(p_expires) OR p_expires<=clock_timestamp() THEN
  RAISE EXCEPTION 'a valid partner link and explicit future expiry are required' USING ERRCODE='22023';END IF;
 SELECT * INTO i FROM eogp.collaboration_partner_introductions WHERE organization_id=p_org AND issued_by_membership_id=p_actor AND derivation_nonce=p_nonce FOR UPDATE;
 IF FOUND THEN
  IF ROW(i.token_sha256,i.expires_at) IS DISTINCT FROM ROW(p_hash,p_expires) THEN
   RAISE EXCEPTION 'retained partner issuance context does not match' USING ERRCODE='55000';END IF;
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
