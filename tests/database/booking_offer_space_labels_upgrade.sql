\set ON_ERROR_STOP on
\if :owner_check
SET ROLE eventor_owner;
DO $test$
DECLARE f record;current_revision jsonb;current_offer jsonb;ledger text;
BEGIN
 SELECT * INTO STRICT f FROM public.ci_offer_space_label_upgrade;
 PERFORM set_config('app.organization_id',f.org::text,true);
 SELECT to_jsonb(r) INTO current_revision FROM eogp.booking_offer_revisions r WHERE organization_id=f.org AND id=f.revision;
 SELECT to_jsonb(o) INTO current_offer FROM eogp.booking_offers o WHERE organization_id=f.org AND id=f.offer;
 SELECT md5(jsonb_agg(to_jsonb(m) ORDER BY m.version)::text) INTO ledger FROM eogp.schema_migrations m WHERE version::integer<=230;
 IF current_revision IS DISTINCT FROM f.old_revision OR current_offer IS DISTINCT FROM f.old_offer OR ledger IS DISTINCT FROM f.old_ledger THEN
  RAISE EXCEPTION '231 changed old commercial evidence or ledger';END IF;
 IF jsonb_array_length(f.old_projection#>'{terms,spaces}')=0 OR f.old_projection#>>'{terms,spaces,0,name}' IS NULL THEN
  RAISE EXCEPTION 'genuine published230 issued display fixture missing';END IF;
END;
$test$;
RESET ROLE;
\else
DO $test$
DECLARE f record;projection jsonb;space jsonb;
BEGIN
 SELECT * INTO STRICT f FROM public.ci_offer_space_label_upgrade;
 projection:=eogp.get_public_booking_offer_with_capability(f.offer,f.token_hash);
 IF jsonb_array_length(projection#>'{terms,spaces}')<>jsonb_array_length(f.old_projection#>'{terms,spaces}') THEN
  RAISE EXCEPTION 'unknown historical labels removed space lines';END IF;
 FOR space IN SELECT value FROM jsonb_array_elements(projection#>'{terms,spaces}') LOOP
  IF space->'code' IS DISTINCT FROM 'null'::jsonb OR space->'name' IS DISTINCT FROM 'null'::jsonb THEN
   RAISE EXCEPTION 'historical labels inferred from current catalogue';END IF;
 END LOOP;
 IF projection-'terms' IS DISTINCT FROM f.old_projection-'terms'
  OR (projection->'terms')-'spaces' IS DISTINCT FROM (f.old_projection->'terms')-'spaces' THEN
  RAISE EXCEPTION 'unrelated public commercial facts changed';END IF;
END;
$test$;
\endif
