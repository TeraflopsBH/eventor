-- ADR0081: personal preparatory inputs; canonical events start only on explicit apply.
CREATE TABLE eogp.event_setup_preferences (
 organization_id uuid NOT NULL REFERENCES eogp.organizations(id),
 owner_user_id uuid NOT NULL REFERENCES eogp.users(id),
 mode text NOT NULL CHECK(mode IN('quick','guided','advanced')),
 revision integer NOT NULL CHECK(revision>0),
 PRIMARY KEY(organization_id,owner_user_id),
 FOREIGN KEY(organization_id,owner_user_id) REFERENCES eogp.organization_memberships(organization_id,user_id)
);
CREATE TABLE eogp.event_setup_drafts (
 organization_id uuid NOT NULL REFERENCES eogp.organizations(id),
 id uuid NOT NULL,
 owner_user_id uuid NOT NULL REFERENCES eogp.users(id),
 created_by_membership_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 schema_version integer NOT NULL DEFAULT 1 CHECK(schema_version=1),
 state text NOT NULL CHECK(state IN('editing','applied','discarded')),
 mode text NOT NULL CHECK(mode IN('quick','guided','advanced')),
 step text NOT NULL CHECK(step IN('basics','schedule','needs','review')),
 input jsonb NOT NULL CHECK(jsonb_typeof(input)='object'),
 initial_request_hash text NOT NULL CHECK(initial_request_hash ~ '^[a-f0-9]{64}$'),
 initial_receipt jsonb NOT NULL,
 saved_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 review_id uuid,
 review_session_id uuid REFERENCES eogp.user_sessions(id),
 review_fingerprint text,
 terminal_request_hash text,
 terminal_receipt jsonb,
 event_id uuid,
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,created_by_membership_id,owner_user_id) REFERENCES eogp.organization_memberships(organization_id,id,user_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 CHECK(expires_at>saved_at),
 CHECK(jsonb_typeof(initial_receipt)='object'),
 CHECK(terminal_request_hash IS NULL OR terminal_request_hash ~ '^[a-f0-9]{64}$'),
 CHECK(terminal_receipt IS NULL OR jsonb_typeof(terminal_receipt)='object'),
 CHECK((review_id IS NULL AND review_session_id IS NULL AND review_fingerprint IS NULL)
  OR(state='editing' AND review_id IS NOT NULL AND review_session_id IS NOT NULL AND review_fingerprint IS NOT NULL AND review_fingerprint ~ '^[a-f0-9]{64}$')),
 CHECK((state='editing' AND event_id IS NULL AND terminal_receipt IS NULL AND terminal_request_hash IS NULL)
  OR(state='applied' AND event_id IS NOT NULL AND terminal_receipt IS NOT NULL AND terminal_request_hash IS NOT NULL AND input='{}'::jsonb)
  OR(state='discarded' AND event_id IS NULL AND terminal_receipt IS NOT NULL AND terminal_request_hash IS NOT NULL AND input='{}'::jsonb))
);
CREATE INDEX event_setup_personal_worklist_idx ON eogp.event_setup_drafts(organization_id,owner_user_id,saved_at DESC,id) WHERE state='editing';
ALTER TABLE eogp.event_setup_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_setup_preferences FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_setup_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_setup_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY personal_setup_preferences ON eogp.event_setup_preferences
 USING(organization_id=eogp.current_organization_id() AND owner_user_id=(SELECT m.user_id FROM eogp.organization_memberships m
  WHERE m.organization_id=event_setup_preferences.organization_id AND m.id=nullif(current_setting('app.actor_membership_id',true),'')::uuid))
 WITH CHECK(organization_id=eogp.current_organization_id() AND owner_user_id=(SELECT m.user_id FROM eogp.organization_memberships m
  WHERE m.organization_id=event_setup_preferences.organization_id AND m.id=nullif(current_setting('app.actor_membership_id',true),'')::uuid));
CREATE POLICY personal_setup_drafts ON eogp.event_setup_drafts
 USING(organization_id=eogp.current_organization_id() AND owner_user_id=(SELECT m.user_id FROM eogp.organization_memberships m
  WHERE m.organization_id=event_setup_drafts.organization_id AND m.id=nullif(current_setting('app.actor_membership_id',true),'')::uuid))
 WITH CHECK(organization_id=eogp.current_organization_id() AND owner_user_id=(SELECT m.user_id FROM eogp.organization_memberships m
  WHERE m.organization_id=event_setup_drafts.organization_id AND m.id=nullif(current_setting('app.actor_membership_id',true),'')::uuid));
REVOKE ALL ON eogp.event_setup_preferences,eogp.event_setup_drafts FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_event_setup_authority(p_org uuid,p_actor uuid,p_session uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE actor_user uuid;
BEGIN
 IF p_session IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'current setup actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 SELECT s.user_id INTO actor_user FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_session AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u FOR NO KEY UPDATE OF o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active setup session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active setup session required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,NULL,p_actor,'event.manage');
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_session AND organization_id=p_org AND membership_id=p_actor
   AND revoked_at IS NULL AND expires_at>clock_timestamp()) OR NOT EXISTS(
  SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.scope_kind='organization' AND g.revoked_at IS NULL
   AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code='event.manage') THEN
  RAISE EXCEPTION 'setup authority expired while waiting' USING ERRCODE='42501';END IF;
 RETURN actor_user;
END;
$$;

CREATE FUNCTION eogp.validate_event_setup_input(p_input jsonb,p_complete boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE k text; starts timestamptz; ends timestamptz; zone text; result jsonb;
BEGIN
 IF p_input IS NULL OR jsonb_typeof(p_input)<>'object' OR p_input-ARRAY['title','eventCode','timezoneName','startsAtLocal','endsAtLocal','startsAt','endsAt','guestRegistryEnabled']<>'{}'::jsonb THEN
  RAISE EXCEPTION 'invalid setup input' USING ERRCODE='22023';END IF;
 FOREACH k IN ARRAY ARRAY['title','eventCode','timezoneName','startsAtLocal','endsAtLocal'] LOOP
  IF p_input ? k AND(jsonb_typeof(p_input->k)<>'string' OR p_input->>k ~ '[[:cntrl:]]') THEN
   RAISE EXCEPTION 'invalid setup text' USING ERRCODE='22023';END IF;
 END LOOP;
 IF length(coalesce(p_input->>'title',''))>250 OR coalesce(p_input->>'eventCode','') !~ '^[A-Z0-9][A-Z0-9_-]{1,79}$'
  OR length(coalesce(p_input->>'startsAtLocal',''))>16 OR length(coalesce(p_input->>'endsAtLocal',''))>16
  OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_input->>'timezoneName')
  OR jsonb_typeof(p_input->'guestRegistryEnabled') IS DISTINCT FROM 'boolean' THEN
  RAISE EXCEPTION 'invalid setup details' USING ERRCODE='22023';END IF;
 FOREACH k IN ARRAY ARRAY['startsAt','endsAt'] LOOP
  IF p_input ? k AND jsonb_typeof(p_input->k) NOT IN('string','null') THEN RAISE EXCEPTION 'invalid setup instant' USING ERRCODE='22023';END IF;
  IF length(coalesce(p_input->>k,''))>40 THEN RAISE EXCEPTION 'invalid setup instant' USING ERRCODE='22023';END IF;
  IF p_input->>k IS NOT NULL AND p_input->>k !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
   RAISE EXCEPTION 'explicit absolute setup instant required' USING ERRCODE='22023';END IF;
 END LOOP;
 result:=jsonb_build_object('title',btrim(coalesce(p_input->>'title','')),'eventCode',p_input->>'eventCode','timezoneName',p_input->>'timezoneName',
  'startsAtLocal',coalesce(p_input->>'startsAtLocal',''),'endsAtLocal',coalesce(p_input->>'endsAtLocal',''),
  'startsAt',p_input->>'startsAt','endsAt',p_input->>'endsAt','guestRegistryEnabled',(p_input->>'guestRegistryEnabled')::boolean);
 IF p_complete THEN
  BEGIN starts:=(result->>'startsAt')::timestamptz;ends:=(result->>'endsAt')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'choose valid scheduled instants' USING ERRCODE='22023';END;
  zone:=result->>'timezoneName';
  IF length(result->>'title')<2 OR starts IS NULL OR ends IS NULL OR NOT isfinite(starts) OR NOT isfinite(ends) OR ends<=starts
   OR to_char(starts AT TIME ZONE zone,'YYYY-MM-DD"T"HH24:MI') IS DISTINCT FROM result->>'startsAtLocal'
   OR to_char(ends AT TIME ZONE zone,'YYYY-MM-DD"T"HH24:MI') IS DISTINCT FROM result->>'endsAtLocal' THEN
   RAISE EXCEPTION 'choose valid event details and exact local times' USING ERRCODE='22023';END IF;
 END IF;
 RETURN result;
END;
$$;

CREATE FUNCTION eogp.assert_event_setup_final(p_org uuid,p_actor uuid,p_session uuid,p_draft uuid,p_deadline boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE actor_user uuid; d eogp.event_setup_drafts;
BEGIN
 SET CONSTRAINTS ALL IMMEDIATE;
 actor_user:=eogp.assert_event_setup_authority(p_org,p_actor,p_session);
 IF p_draft IS NOT NULL THEN
  SELECT * INTO d FROM eogp.event_setup_drafts WHERE organization_id=p_org AND id=p_draft AND owner_user_id=actor_user FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'setup unavailable' USING ERRCODE='P0002';END IF;
  IF p_deadline AND d.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'setup draft expired' USING ERRCODE='P2641';END IF;
 END IF;
 -- Row/constraint waits precede the final actual-session and permission check.
 PERFORM eogp.assert_event_setup_authority(p_org,p_actor,p_session);
 IF p_draft IS NOT NULL AND p_deadline AND d.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'setup draft expired' USING ERRCODE='P2641';END IF;
END;
$$;

CREATE FUNCTION eogp.read_event_setup(p_org uuid,p_actor uuid,p_session uuid,p_draft uuid DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE actor_user uuid; d eogp.event_setup_drafts; result jsonb; mode_value text; pref_revision integer; items jsonb;
BEGIN
 actor_user:=eogp.assert_event_setup_authority(p_org,p_actor,p_session);
 IF p_offset IS NULL OR p_offset<0 THEN RAISE EXCEPTION 'invalid setup offset' USING ERRCODE='22023';END IF;
 IF p_draft IS NOT NULL THEN
  SELECT * INTO d FROM eogp.event_setup_drafts WHERE organization_id=p_org AND id=p_draft AND owner_user_id=actor_user FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'setup unavailable' USING ERRCODE='P0002';END IF;
  IF d.state='editing' AND d.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'setup draft expired' USING ERRCODE='P2641';END IF;
  result:=jsonb_build_object('draftId',d.id,'revision',d.revision,'schemaVersion',d.schema_version,'state',d.state,'mode',d.mode,'step',d.step,
   'savedAt',d.saved_at,'expiresAt',d.expires_at,'input',CASE WHEN d.state='editing' THEN d.input END,'receipt',d.terminal_receipt);
  PERFORM eogp.assert_event_setup_final(p_org,p_actor,p_session,p_draft,d.state='editing');
 ELSE
  SELECT mode,revision INTO mode_value,pref_revision FROM eogp.event_setup_preferences WHERE organization_id=p_org AND owner_user_id=actor_user;
  SELECT coalesce(jsonb_agg(item ORDER BY saved_at DESC,id),'[]'::jsonb) INTO items FROM (
   SELECT saved_at,id,jsonb_build_object('draftId',id,'revision',revision,'title',coalesce(input->>'title',terminal_receipt->>'title'),
    'state',state,'eventId',event_id,'mode',mode,'step',step,'savedAt',saved_at,'expiresAt',expires_at) item
   FROM eogp.event_setup_drafts WHERE organization_id=p_org AND owner_user_id=actor_user AND state IN('editing','applied') AND expires_at>clock_timestamp()
   ORDER BY saved_at DESC,id OFFSET p_offset LIMIT 51) page;
  PERFORM eogp.assert_event_setup_final(p_org,p_actor,p_session,NULL,false);
  SELECT coalesce(jsonb_agg(value ORDER BY n),'[]'::jsonb) INTO items FROM jsonb_array_elements(items) WITH ORDINALITY entries(value,n)
   WHERE (value->>'expiresAt')::timestamptz>clock_timestamp();
  result:=jsonb_build_object('mode',coalesce(mode_value,'quick'),'preferenceRevision',coalesce(pref_revision,0),
   'defaultTimezone',(SELECT default_timezone FROM eogp.organizations WHERE id=p_org),
   'drafts',(SELECT coalesce(jsonb_agg(value ORDER BY n),'[]'::jsonb) FROM jsonb_array_elements(items) WITH ORDINALITY entries(value,n) WHERE n<=50),
   'nextOffset',CASE WHEN jsonb_array_length(items)>50 THEN p_offset+50 END);
 END IF;
 RETURN result;
END;
$$;

CREATE FUNCTION eogp.save_event_setup(p_org uuid,p_actor uuid,p_session uuid,p_draft uuid,p_revision integer,p_input jsonb,p_mode text,p_step text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE actor_user uuid; d eogp.event_setup_drafts; input_value jsonb; request_hash text; receipt jsonb; saved timestamptz;
BEGIN
 actor_user:=eogp.assert_event_setup_authority(p_org,p_actor,p_session);
 IF p_draft IS NULL OR p_revision IS NULL OR p_revision<0 OR p_mode IS NULL OR p_mode NOT IN('quick','guided','advanced')
  OR p_step IS NULL OR p_step NOT IN('basics','schedule','needs','review') THEN RAISE EXCEPTION 'invalid setup save' USING ERRCODE='22023';END IF;
 request_hash:=encode(sha256(convert_to(jsonb_build_array(p_input,p_mode,p_step)::text,'UTF8')),'hex');
 SELECT * INTO d FROM eogp.event_setup_drafts WHERE organization_id=p_org AND id=p_draft FOR UPDATE;
 IF FOUND THEN
  IF d.owner_user_id IS DISTINCT FROM actor_user THEN RAISE EXCEPTION 'setup unavailable' USING ERRCODE='P0002';END IF;
  IF p_revision=0 AND d.initial_request_hash=request_hash THEN
   PERFORM eogp.assert_event_setup_final(p_org,p_actor,p_session,p_draft,d.state='editing');RETURN d.initial_receipt;END IF;
  IF d.state<>'editing' THEN RAISE EXCEPTION 'setup is no longer editable' USING ERRCODE='P2642';END IF;
  IF d.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'setup draft expired' USING ERRCODE='P2641';END IF;
  IF d.revision<>p_revision THEN RAISE EXCEPTION 'setup changed; reload current answers' USING ERRCODE='P2642';END IF;
 ELSIF p_revision<>0 THEN RAISE EXCEPTION 'setup unavailable' USING ERRCODE='P0002';
 END IF;
 input_value:=eogp.validate_event_setup_input(p_input||jsonb_build_object('eventCode',coalesce(nullif(upper(btrim(p_input->>'eventCode')),''),
  d.input->>'eventCode','EVT-'||upper(replace(gen_random_uuid()::text,'-','')))),false);
 saved:=clock_timestamp();
 receipt:=jsonb_build_object('draftId',p_draft,'revision',coalesce(d.revision,0)+1,'savedAt',saved,'expiresAt',saved+interval '720 hours');
 IF d.id IS NULL THEN
  BEGIN
   INSERT INTO eogp.event_setup_drafts(organization_id,id,owner_user_id,created_by_membership_id,revision,state,mode,step,input,initial_request_hash,initial_receipt,saved_at,expires_at)
   VALUES(p_org,p_draft,actor_user,p_actor,1,'editing',p_mode,p_step,input_value,request_hash,receipt,saved,saved+interval '720 hours');
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'setup unavailable' USING ERRCODE='P0002';END;
 ELSE
  UPDATE eogp.event_setup_drafts SET revision=revision+1,mode=p_mode,step=p_step,input=input_value,saved_at=saved,expires_at=saved+interval '720 hours',
   review_id=NULL,review_session_id=NULL,review_fingerprint=NULL WHERE organization_id=p_org AND id=p_draft;
 END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.setup_saved.v1','event_setup',p_draft,jsonb_build_object('revision',receipt->'revision'));
 PERFORM eogp.assert_event_setup_final(p_org,p_actor,p_session,p_draft,true);
 RETURN receipt;
END;
$$;

CREATE FUNCTION eogp.set_event_setup_preference(p_org uuid,p_actor uuid,p_session uuid,p_revision integer,p_mode text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE actor_user uuid; current_revision integer;
BEGIN
 actor_user:=eogp.assert_event_setup_authority(p_org,p_actor,p_session);
 IF p_revision IS NULL OR p_revision<0 OR p_mode IS NULL OR p_mode NOT IN('quick','guided','advanced') THEN RAISE EXCEPTION 'invalid setup preference' USING ERRCODE='22023';END IF;
 SELECT revision INTO current_revision FROM eogp.event_setup_preferences WHERE organization_id=p_org AND owner_user_id=actor_user FOR UPDATE;
 IF coalesce(current_revision,0)<>p_revision THEN RAISE EXCEPTION 'setup preference changed' USING ERRCODE='P2642';END IF;
 INSERT INTO eogp.event_setup_preferences(organization_id,owner_user_id,mode,revision) VALUES(p_org,actor_user,p_mode,1)
 ON CONFLICT(organization_id,owner_user_id) DO UPDATE SET mode=excluded.mode,revision=event_setup_preferences.revision+1;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.setup_preference_saved.v1','organization',p_org,jsonb_build_object('mode',p_mode,'revision',p_revision+1));
 PERFORM eogp.assert_event_setup_final(p_org,p_actor,p_session,NULL,false);
 RETURN jsonb_build_object('mode',p_mode,'revision',p_revision+1);
END;
$$;

CREATE FUNCTION eogp.review_event_setup(p_org uuid,p_actor uuid,p_session uuid,p_draft uuid,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE actor_user uuid; d eogp.event_setup_drafts; input_value jsonb; fingerprint text; review uuid:=gen_random_uuid();
BEGIN
 actor_user:=eogp.assert_event_setup_authority(p_org,p_actor,p_session);
 SELECT * INTO d FROM eogp.event_setup_drafts WHERE organization_id=p_org AND id=p_draft AND owner_user_id=actor_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'setup unavailable' USING ERRCODE='P0002';END IF;
 IF d.state<>'editing' OR p_revision IS DISTINCT FROM d.revision THEN RAISE EXCEPTION 'setup changed; reload it' USING ERRCODE='P2642';END IF;
 IF d.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'setup draft expired' USING ERRCODE='P2641';END IF;
 input_value:=eogp.validate_event_setup_input(d.input,true);
 IF EXISTS(SELECT 1 FROM eogp.events WHERE organization_id=p_org AND event_code=input_value->>'eventCode') THEN
  RAISE EXCEPTION 'event code is already used; choose another before review' USING ERRCODE='P2644';END IF;
 fingerprint:=encode(sha256(convert_to(jsonb_build_array('event-setup-v1',p_org,actor_user,p_session,d.id,d.revision,input_value)::text,'UTF8')),'hex');
 UPDATE eogp.event_setup_drafts SET review_id=review,review_session_id=p_session,review_fingerprint=fingerprint WHERE organization_id=p_org AND id=p_draft;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.setup_reviewed.v1','event_setup',p_draft,jsonb_build_object('revision',d.revision));
 PERFORM eogp.assert_event_setup_final(p_org,p_actor,p_session,p_draft,true);
 RETURN jsonb_build_object('draftId',d.id,'revision',d.revision,'reviewId',review,'reviewFingerprint',fingerprint,'input',input_value,'expiresAt',d.expires_at);
END;
$$;

CREATE FUNCTION eogp.apply_event_setup(p_org uuid,p_actor uuid,p_session uuid,p_draft uuid,p_revision integer,p_review uuid,p_fingerprint text,p_confirm boolean,p_recover_only boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE actor_user uuid; d eogp.event_setup_drafts; request_hash text; input_value jsonb; receipt jsonb; created jsonb; event_uuid uuid;
BEGIN
 actor_user:=eogp.assert_event_setup_authority(p_org,p_actor,p_session);
 IF p_confirm IS DISTINCT FROM true OR p_review IS NULL OR p_fingerprint IS NULL THEN RAISE EXCEPTION 'explicit setup review required' USING ERRCODE='22023';END IF;
 request_hash:=encode(sha256(convert_to(jsonb_build_array('apply',p_revision,p_review,p_fingerprint,p_confirm)::text,'UTF8')),'hex');
 SELECT * INTO d FROM eogp.event_setup_drafts WHERE organization_id=p_org AND id=p_draft AND owner_user_id=actor_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'setup unavailable' USING ERRCODE='P0002';END IF;
 IF d.state='applied' THEN
  IF d.terminal_request_hash IS DISTINCT FROM request_hash THEN RAISE EXCEPTION 'setup already records different choices' USING ERRCODE='P2643';END IF;
  PERFORM eogp.assert_event_setup_final(p_org,p_actor,p_session,p_draft,false);
  RETURN jsonb_build_object('receipt',d.terminal_receipt,'createdNow',false);
 END IF;
 IF p_recover_only OR d.state<>'editing' OR d.revision IS DISTINCT FROM p_revision OR d.review_id IS DISTINCT FROM p_review
  OR d.review_fingerprint IS DISTINCT FROM p_fingerprint OR d.review_session_id IS DISTINCT FROM p_session THEN
  RAISE EXCEPTION 'setup review changed; review current answers' USING ERRCODE='P2642';END IF;
 IF d.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'setup draft expired' USING ERRCODE='P2641';END IF;
 input_value:=eogp.validate_event_setup_input(d.input,true);
 created:=eogp.create_organizer_event(p_org,p_actor,input_value->>'eventCode',input_value->>'title',NULL,
  (input_value->>'startsAt')::timestamptz,(input_value->>'endsAt')::timestamptz,input_value->>'timezoneName','{}'::jsonb,'{}'::jsonb);
 event_uuid:=(created->>'eventId')::uuid;
 IF (input_value->>'guestRegistryEnabled')::boolean THEN PERFORM eogp.enable_event_guest_registry(p_org,event_uuid,p_actor);END IF;
 receipt:=created||jsonb_build_object('draftId',d.id,'guestRegistryEnabled',(input_value->>'guestRegistryEnabled')::boolean);
 UPDATE eogp.event_setup_drafts SET state='applied',input='{}'::jsonb,terminal_request_hash=request_hash,terminal_receipt=receipt,event_id=event_uuid,
  review_id=NULL,review_session_id=NULL,review_fingerprint=NULL WHERE organization_id=p_org AND id=p_draft;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.setup_applied.v1','event',event_uuid,jsonb_build_object('draftId',p_draft,'revision',d.revision));
 PERFORM eogp.assert_event_setup_final(p_org,p_actor,p_session,p_draft,true);
 RETURN jsonb_build_object('receipt',receipt,'createdNow',true);
END;
$$;

CREATE FUNCTION eogp.discard_event_setup(p_org uuid,p_actor uuid,p_session uuid,p_draft uuid,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE actor_user uuid; d eogp.event_setup_drafts; request_hash text; receipt jsonb;
BEGIN
 actor_user:=eogp.assert_event_setup_authority(p_org,p_actor,p_session);
 request_hash:=encode(sha256(convert_to(jsonb_build_array('discard',p_revision)::text,'UTF8')),'hex');
 SELECT * INTO d FROM eogp.event_setup_drafts WHERE organization_id=p_org AND id=p_draft AND owner_user_id=actor_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'setup unavailable' USING ERRCODE='P0002';END IF;
 IF d.state='discarded' AND d.terminal_request_hash=request_hash THEN
  PERFORM eogp.assert_event_setup_final(p_org,p_actor,p_session,p_draft,false);RETURN d.terminal_receipt;END IF;
 IF d.state<>'editing' OR d.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'setup changed; reload it' USING ERRCODE='P2642';END IF;
 receipt:=jsonb_build_object('draftId',d.id,'state','discarded');
 UPDATE eogp.event_setup_drafts SET state='discarded',input='{}'::jsonb,terminal_request_hash=request_hash,terminal_receipt=receipt,
  review_id=NULL,review_session_id=NULL,review_fingerprint=NULL WHERE organization_id=p_org AND id=p_draft;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.setup_discarded.v1','event_setup',p_draft,jsonb_build_object('revision',d.revision));
 PERFORM eogp.assert_event_setup_final(p_org,p_actor,p_session,p_draft,false);
 RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION
 eogp.assert_event_setup_authority(uuid,uuid,uuid),eogp.validate_event_setup_input(jsonb,boolean),eogp.assert_event_setup_final(uuid,uuid,uuid,uuid,boolean),
 eogp.read_event_setup(uuid,uuid,uuid,uuid,integer),eogp.save_event_setup(uuid,uuid,uuid,uuid,integer,jsonb,text,text),
 eogp.set_event_setup_preference(uuid,uuid,uuid,integer,text),eogp.review_event_setup(uuid,uuid,uuid,uuid,integer),
 eogp.apply_event_setup(uuid,uuid,uuid,uuid,integer,uuid,text,boolean,boolean),eogp.discard_event_setup(uuid,uuid,uuid,uuid,integer)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
GRANT EXECUTE ON FUNCTION
 eogp.assert_event_setup_final(uuid,uuid,uuid,uuid,boolean),eogp.read_event_setup(uuid,uuid,uuid,uuid,integer),
 eogp.save_event_setup(uuid,uuid,uuid,uuid,integer,jsonb,text,text),eogp.set_event_setup_preference(uuid,uuid,uuid,integer,text),
 eogp.review_event_setup(uuid,uuid,uuid,uuid,integer),eogp.apply_event_setup(uuid,uuid,uuid,uuid,integer,uuid,text,boolean,boolean),
 eogp.discard_event_setup(uuid,uuid,uuid,uuid,integer) TO eventor_runtime;
