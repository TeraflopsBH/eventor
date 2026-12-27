-- ADR0086: separate explicit purposes under existing permission codes.
-- UNPUBLISHED. No published SQL1–268 edits. Device/credential/gate commands and
-- their narrow grants are completed in this same forward before acceptance.

CREATE TABLE eogp.event_admission_purposes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid,
 membership_id uuid NOT NULL,purpose text NOT NULL CHECK(purpose IN('pass_issuer','gate_operator')),
 actions text[] NOT NULL,expires_at timestamptz NOT NULL,
 created_by_membership_id uuid NOT NULL,created_by_staff_session_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz,revoked_by_membership_id uuid,revoke_reason text,
 UNIQUE(organization_id,id),UNIQUE(organization_id,event_id,id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,created_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,revoked_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 CHECK(membership_id<>created_by_membership_id),
 CHECK(isfinite(expires_at) AND expires_at>created_at),
 CHECK(cardinality(actions) BETWEEN 1 AND 3 AND array_ndims(actions)=1
  AND array_lower(actions,1)=1 AND array_position(actions,NULL) IS NULL),
 CHECK(purpose<>'pass_issuer' OR cardinality(actions)=
  (CASE WHEN 'issue'=ANY(actions) THEN 1 ELSE 0 END
   +CASE WHEN 'revoke'=ANY(actions) THEN 1 ELSE 0 END
   +CASE WHEN 'replace'=ANY(actions) THEN 1 ELSE 0 END)),
 CHECK((purpose='pass_issuer' AND actions<@ARRAY['issue','revoke','replace']::text[])
  OR(purpose='gate_operator' AND actions=ARRAY['validate','arrive']::text[])),
 CHECK((revoked_at IS NULL AND revoked_by_membership_id IS NULL AND revoke_reason IS NULL)
  OR(revoked_at IS NOT NULL AND revoked_at>=created_at AND revoked_by_membership_id IS NOT NULL
   AND revoke_reason IS NOT NULL AND length(btrim(revoke_reason)) BETWEEN 2 AND 2000))
);
ALTER TABLE eogp.event_admission_purposes ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_admission_purposes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_admission_purposes ON eogp.event_admission_purposes
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.event_admission_purposes FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Qualification of another member never calls an actor-bound routine with a
-- substituted GUC. Infinity means at least one current indefinite base grant.
CREATE FUNCTION eogp.admission_permission_ceiling(p_org uuid,p_member uuid,p_event uuid,p_code text)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE ceiling timestamptz;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org OR p_event IS NULL
  OR p_code IS NULL OR p_code NOT IN('event.manage','checkin.manage','guest.read') THEN
  RAISE EXCEPTION 'explicit admission qualification scope required' USING ERRCODE='42501';END IF;
 -- Lock current qualification before measuring its remaining lifetime. Recompute
 -- with clock_timestamp after waits: a previously selected grant may expire.
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
 JOIN eogp.organizations o ON o.id=m.organization_id
 WHERE m.organization_id=p_org AND m.id=p_member AND m.status='active' AND u.status='active' AND o.status='active'
 FOR SHARE OF m,u,o;
 IF NOT FOUND THEN RETURN NULL;END IF;
 PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
 WHERE g.organization_id=p_org AND g.membership_id=p_member AND g.revoked_at IS NULL
  AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event))
  AND rp.permission_code=p_code FOR SHARE OF g,rp;
 SELECT CASE WHEN bool_or(g.expires_at IS NULL) THEN 'infinity'::timestamptz ELSE max(g.expires_at) END INTO ceiling
 FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id
 JOIN eogp.organizations o ON o.id=m.organization_id
 JOIN eogp.user_role_grants g ON g.organization_id=m.organization_id AND g.membership_id=m.id
 JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
 WHERE m.organization_id=p_org AND m.id=p_member AND m.status='active' AND u.status='active' AND o.status='active'
  AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
  AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event)) AND rp.permission_code=p_code;
 RETURN ceiling;
END;
$$;
REVOKE ALL ON FUNCTION eogp.admission_permission_ceiling(uuid,uuid,uuid,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_admission_staff_session(p_org uuid,p_actor uuid,p_staff uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_org IS NULL OR p_actor IS NULL OR p_staff IS NULL OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'actual admission staff actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
 WHERE s.id=p_staff AND s.organization_id=p_org AND s.membership_id=p_actor
  AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND m.status='active' AND u.status='active' AND o.status='active'
 FOR SHARE OF m,u,o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active admission staff session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_staff AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'admission session expired during wait' USING ERRCODE='42501';END IF;
 -- The session lock itself can wait; never rely on its pre-wait clock predicate.
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_staff AND s.organization_id=p_org AND s.membership_id=p_actor
   AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
   AND m.status='active' AND u.status='active' AND o.status='active') THEN
  RAISE EXCEPTION 'admission session expired after lock' USING ERRCODE='42501';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_admission_staff_session(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_admission_supervisor(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_issuer boolean DEFAULT false)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE ceiling timestamptz;part timestamptz;code text;
BEGIN
 IF p_event IS NULL OR p_issuer IS NULL THEN RAISE EXCEPTION 'explicit supervisor scope required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 FOR code IN SELECT unnest(CASE WHEN p_issuer THEN ARRAY['event.manage','checkin.manage','guest.read'] ELSE ARRAY['event.manage','checkin.manage'] END) LOOP
  PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,code);
  part:=eogp.admission_permission_ceiling(p_org,p_actor,p_event,code);
  IF part IS NULL THEN RAISE EXCEPTION 'current admission supervision authority required' USING ERRCODE='42501';END IF;
  ceiling:=least(ceiling,part);
 END LOOP;
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 IF ceiling IS NULL OR ceiling<=clock_timestamp() THEN RAISE EXCEPTION 'admission supervision expired' USING ERRCODE='42501';END IF;
 RETURN ceiling;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_admission_supervisor(uuid,uuid,uuid,uuid,boolean) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.admission_purpose_ceiling(p_org uuid,p_actor uuid,p_event uuid,p_session uuid,p_action text,p_purpose uuid)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE duty eogp.event_admission_purposes;ceiling timestamptz;part timestamptz;member uuid;code text;expected text;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor
  OR p_event IS NULL OR p_session IS NULL OR p_purpose IS NULL
  OR p_action IS NULL OR p_action NOT IN('issue','revoke','replace','validate','arrive') THEN
  RAISE EXCEPTION 'explicit admission purpose required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 expected:=CASE WHEN p_action IN('issue','revoke','replace') THEN 'pass_issuer' ELSE 'gate_operator' END;
 SELECT * INTO duty FROM eogp.event_admission_purposes WHERE organization_id=p_org AND id=p_purpose
  AND event_id=p_event AND membership_id=p_actor AND purpose=expected
  AND(session_id IS NULL OR session_id=p_session) AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR NOT p_action=ANY(duty.actions) THEN RETURN NULL;END IF;
 ceiling:=duty.expires_at;
 FOREACH member IN ARRAY ARRAY[duty.membership_id,duty.created_by_membership_id] LOOP
  FOR code IN SELECT unnest(CASE WHEN expected='pass_issuer' THEN ARRAY['checkin.manage','guest.read'] ELSE ARRAY['checkin.manage'] END) LOOP
   part:=eogp.admission_permission_ceiling(p_org,member,p_event,code);
   IF part IS NULL THEN RETURN NULL;END IF;ceiling:=least(ceiling,part);
  END LOOP;
 END LOOP;
 part:=eogp.admission_permission_ceiling(p_org,duty.created_by_membership_id,p_event,'event.manage');
 IF part IS NULL THEN RETURN NULL;END IF;
 ceiling:=least(ceiling,part);
 IF ceiling<=clock_timestamp() THEN RETURN NULL;END IF;
 RETURN ceiling;
END;
$$;
REVOKE ALL ON FUNCTION eogp.admission_purpose_ceiling(uuid,uuid,uuid,uuid,text,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Private command provenance. Only metadata belongs here; never a presented
-- pass, token, device secret or generated digest. Runtime grants come with the
-- complete admission journey, not with this unpublished foundation.
CREATE TABLE eogp.event_admission_commands (
 organization_id uuid NOT NULL,actor_membership_id uuid NOT NULL,command_id uuid NOT NULL,
 staff_session_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid,
 kind text NOT NULL CHECK(kind IN('purpose.assign','purpose.revoke')),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 receipt jsonb CHECK(jsonb_typeof(receipt)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),finished_at timestamptz,
 PRIMARY KEY(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES eogp.events(organization_id,id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 CHECK((finished_at IS NULL)=(receipt IS NULL)),CHECK(finished_at IS NULL OR finished_at>=created_at)
);
ALTER TABLE eogp.event_admission_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_admission_commands FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_admission_commands ON eogp.event_admission_commands
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.event_admission_commands FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
ALTER TABLE eogp.event_admission_purposes
 ADD COLUMN created_command_id uuid NOT NULL,
 ADD COLUMN revoked_command_id uuid,
 ADD UNIQUE(organization_id,created_by_membership_id,created_command_id),
 ADD FOREIGN KEY(organization_id,created_by_membership_id,created_command_id)
  REFERENCES eogp.event_admission_commands(organization_id,actor_membership_id,command_id),
 ADD FOREIGN KEY(organization_id,revoked_by_membership_id,revoked_command_id)
  REFERENCES eogp.event_admission_commands(organization_id,actor_membership_id,command_id),
 ADD CHECK((revoked_at IS NULL)=(revoked_command_id IS NULL));

CREATE FUNCTION eogp.guard_admission_purpose()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE command eogp.event_admission_commands;actor uuid;v_command_id uuid;v_kind text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'admission purpose history is retained' USING ERRCODE='55000';END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'new admission purpose cannot be revoked' USING ERRCODE='55000';END IF;
  actor:=NEW.created_by_membership_id;v_command_id:=NEW.created_command_id;v_kind:='purpose.assign';
 ELSE
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL
   OR to_jsonb(NEW)-ARRAY['revoked_at','revoked_by_membership_id','revoke_reason','revoked_command_id']
    IS DISTINCT FROM to_jsonb(OLD)-ARRAY['revoked_at','revoked_by_membership_id','revoke_reason','revoked_command_id'] THEN
   RAISE EXCEPTION 'admission purpose scope and history are immutable' USING ERRCODE='55000';END IF;
  actor:=NEW.revoked_by_membership_id;v_command_id:=NEW.revoked_command_id;v_kind:='purpose.revoke';
 END IF;
 SELECT * INTO command FROM eogp.event_admission_commands c WHERE c.organization_id=NEW.organization_id
  AND c.actor_membership_id=actor AND c.command_id=v_command_id AND c.event_id=NEW.event_id
  AND c.session_id IS NOT DISTINCT FROM NEW.session_id AND c.kind=v_kind AND c.finished_at IS NULL;
 IF NOT FOUND OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM actor THEN
  RAISE EXCEPTION 'original admission purpose command required' USING ERRCODE='42501';END IF;
 IF v_kind='purpose.assign' AND(command.staff_session_id IS DISTINCT FROM NEW.created_by_staff_session_id
  OR command.request IS DISTINCT FROM jsonb_build_object('membershipId',NEW.membership_id,'purpose',NEW.purpose,
   'actions',to_jsonb(NEW.actions),'expiresAt',to_char(NEW.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))) THEN
  RAISE EXCEPTION 'assigned purpose differs from reviewed command' USING ERRCODE='55000';END IF;
 IF v_kind='purpose.revoke' AND command.request IS DISTINCT FROM jsonb_build_object('purposeId',NEW.id,'reason',NEW.revoke_reason) THEN
  RAISE EXCEPTION 'revoked purpose differs from command' USING ERRCODE='55000';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER admission_purpose_guard BEFORE INSERT OR UPDATE OR DELETE ON eogp.event_admission_purposes
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_admission_purpose();

CREATE FUNCTION eogp.guard_admission_command()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'admission command history is retained' USING ERRCODE='55000';END IF;
 IF OLD.finished_at IS NOT NULL OR NEW.finished_at IS NULL OR NEW.receipt IS NULL
  OR to_jsonb(NEW)-ARRAY['receipt','finished_at'] IS DISTINCT FROM to_jsonb(OLD)-ARRAY['receipt','finished_at']
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM OLD.actor_membership_id THEN
  RAISE EXCEPTION 'admission command is immutable' USING ERRCODE='55000';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER admission_command_guard BEFORE UPDATE OR DELETE ON eogp.event_admission_commands
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_admission_command();

CREATE FUNCTION eogp.check_admission_command_complete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE command eogp.event_admission_commands;purpose eogp.event_admission_purposes;
BEGIN
 SELECT * INTO command FROM eogp.event_admission_commands c WHERE c.organization_id=NEW.organization_id
  AND c.actor_membership_id=NEW.actor_membership_id AND c.command_id=NEW.command_id;
 IF command.finished_at IS NULL OR command.receipt IS NULL THEN
  RAISE EXCEPTION 'unfinished admission command cannot commit' USING ERRCODE='55000';END IF;
 IF command.kind NOT IN('purpose.assign','purpose.revoke') THEN PERFORM eogp.check_online_admission_effect(command);RETURN NULL;END IF;
 SELECT * INTO purpose FROM eogp.event_admission_purposes p WHERE p.organization_id=command.organization_id
  AND p.id=(command.receipt->>'purposeId')::uuid AND p.event_id=command.event_id
  AND p.session_id IS NOT DISTINCT FROM command.session_id;
 IF NOT FOUND OR command.receipt IS DISTINCT FROM jsonb_build_object('commandId',command.command_id,
  'action',command.kind,'eventId',command.event_id,'sessionId',command.session_id,'purposeId',purpose.id,
  'recordedAt',to_char((CASE WHEN command.kind='purpose.assign' THEN purpose.created_at ELSE purpose.revoked_at END) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
  OR(command.kind='purpose.assign' AND(purpose.created_by_membership_id IS DISTINCT FROM command.actor_membership_id
   OR purpose.created_command_id IS DISTINCT FROM command.command_id))
  OR(command.kind='purpose.revoke' AND(purpose.revoked_by_membership_id IS DISTINCT FROM command.actor_membership_id
   OR purpose.revoked_command_id IS DISTINCT FROM command.command_id)) THEN
  RAISE EXCEPTION 'admission command has no exact purpose effect' USING ERRCODE='55000';END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER admission_command_completed AFTER INSERT OR UPDATE ON eogp.event_admission_commands
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.check_admission_command_complete();

CREATE FUNCTION eogp.begin_admission_purpose_command(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,
 p_command uuid,p_kind text,p_request jsonb,p_issuer boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prior eogp.event_admission_commands;
BEGIN
 IF p_command IS NULL OR p_kind IS NULL OR p_kind NOT IN('purpose.assign','purpose.revoke')
  OR p_request IS NULL OR jsonb_typeof(p_request)<>'object' THEN
  RAISE EXCEPTION 'explicit admission purpose command required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,p_issuer);
 SET CONSTRAINTS admission_command_completed DEFERRED;
 SELECT * INTO prior FROM eogp.event_admission_commands WHERE organization_id=p_org
  AND actor_membership_id=p_actor AND command_id=p_command FOR UPDATE;
 IF FOUND THEN
  IF prior.kind IS DISTINCT FROM p_kind OR prior.event_id IS DISTINCT FROM p_event
   OR prior.session_id IS DISTINCT FROM p_session OR prior.request IS DISTINCT FROM p_request THEN
   RAISE EXCEPTION 'admission command identifier has another meaning' USING ERRCODE='23505';END IF;
  IF prior.finished_at IS NULL THEN RAISE EXCEPTION 'admission command is incomplete' USING ERRCODE='55000';END IF;
  RETURN prior.receipt;
 END IF;
 INSERT INTO eogp.event_admission_commands(organization_id,actor_membership_id,command_id,staff_session_id,event_id,session_id,kind,request)
 VALUES(p_org,p_actor,p_command,p_staff,p_event,p_session,p_kind,p_request);
 RETURN NULL;
END;
$$;

CREATE FUNCTION eogp.finish_admission_purpose_command(p_org uuid,p_actor uuid,p_staff uuid,p_command uuid,p_purpose uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE command eogp.event_admission_commands;purpose eogp.event_admission_purposes;v_receipt jsonb;
 ceiling timestamptz;part timestamptz;code text;
BEGIN
 SELECT * INTO command FROM eogp.event_admission_commands c WHERE c.organization_id=p_org
  AND c.actor_membership_id=p_actor AND c.command_id=p_command FOR UPDATE;
 IF NOT FOUND OR command.finished_at IS NOT NULL OR command.staff_session_id IS DISTINCT FROM p_staff THEN
  RAISE EXCEPTION 'original admission purpose command required' USING ERRCODE='42501';END IF;
 SELECT * INTO purpose FROM eogp.event_admission_purposes WHERE organization_id=p_org AND id=p_purpose FOR SHARE;
 IF NOT FOUND OR purpose.event_id IS DISTINCT FROM command.event_id OR purpose.session_id IS DISTINCT FROM command.session_id THEN
  RAISE EXCEPTION 'exact admission purpose required' USING ERRCODE='55000';END IF;
 v_receipt:=jsonb_build_object('commandId',p_command,'action',command.kind,'eventId',command.event_id,
  'sessionId',command.session_id,'purposeId',purpose.id,
  'recordedAt',to_char((CASE WHEN command.kind='purpose.assign' THEN purpose.created_at ELSE purpose.revoked_at END) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
 UPDATE eogp.event_admission_commands SET receipt=v_receipt,finished_at=clock_timestamp()
 WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.admission.'||command.kind,'event',command.event_id,
  jsonb_build_object('commandId',p_command,'purposeId',p_purpose,'sessionId',command.session_id));
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.admission.purpose_changed.v1','event',command.event_id,
  jsonb_build_object('action',command.kind,'purposeId',p_purpose,'sessionId',command.session_id),
  'admission-purpose:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 ceiling:=eogp.assert_admission_supervisor(p_org,p_actor,p_staff,command.event_id,command.kind='purpose.assign' AND purpose.purpose='pass_issuer');
 IF command.kind='purpose.assign' THEN
  FOR code IN SELECT unnest(CASE WHEN purpose.purpose='pass_issuer' THEN ARRAY['checkin.manage','guest.read'] ELSE ARRAY['checkin.manage'] END) LOOP
   part:=eogp.admission_permission_ceiling(p_org,purpose.membership_id,purpose.event_id,code);
   IF part IS NULL THEN RAISE EXCEPTION 'assignee lost admission qualification' USING ERRCODE='42501';END IF;
   ceiling:=least(ceiling,part);
  END LOOP;
  IF purpose.expires_at>ceiling OR purpose.expires_at<=clock_timestamp() THEN
   RAISE EXCEPTION 'admission assignment exceeds current supporting authority' USING ERRCODE='42501';END IF;
 END IF;
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 IF ceiling<=clock_timestamp() THEN RAISE EXCEPTION 'admission authority expired at completion' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('receipt',v_receipt,'createdNow',true);
END;
$$;

CREATE FUNCTION eogp.assign_admission_purpose(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,
 p_command uuid,p_member uuid,p_purpose text,p_actions text[],p_expires timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prior jsonb;request jsonb;actions text[];ceiling timestamptz;part timestamptz;code text;purpose_id uuid;
BEGIN
 IF p_member IS NULL OR p_member=p_actor OR p_purpose IS NULL OR p_purpose NOT IN('pass_issuer','gate_operator')
  OR p_actions IS NULL OR cardinality(p_actions) NOT BETWEEN 1 AND 3 OR array_ndims(p_actions)<>1
  OR array_position(p_actions,NULL) IS NOT NULL OR p_expires IS NULL OR NOT isfinite(p_expires) THEN
  RAISE EXCEPTION 'explicit other qualified member, purpose, actions and finite expiry required' USING ERRCODE='22023';END IF;
 SELECT array_agg(value ORDER BY value) INTO actions FROM unnest(p_actions) value;
 IF cardinality(actions)<>(SELECT count(DISTINCT value) FROM unnest(actions) value)
  OR(p_purpose='pass_issuer' AND NOT actions<@ARRAY['issue','revoke','replace']::text[])
  OR(p_purpose='gate_operator' AND actions<>ARRAY['arrive','validate']::text[]) THEN
  RAISE EXCEPTION 'explicit purpose action allowlist required' USING ERRCODE='22023';END IF;
 -- Store canonical gate order to preserve the private table invariant.
 IF p_purpose='gate_operator' THEN actions:=ARRAY['validate','arrive'];END IF;
 request:=jsonb_build_object('membershipId',p_member,'purpose',p_purpose,'actions',to_jsonb(actions),'expiresAt',to_char(p_expires AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
 prior:=eogp.begin_admission_purpose_command(p_org,p_actor,p_staff,p_event,p_session,p_command,'purpose.assign',request,p_purpose='pass_issuer');
 IF prior IS NOT NULL THEN
  SET CONSTRAINTS ALL IMMEDIATE;
  PERFORM eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,p_purpose='pass_issuer');
  RETURN jsonb_build_object('receipt',prior,'createdNow',false);
 END IF;
 ceiling:=eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,p_purpose='pass_issuer');
 FOR code IN SELECT unnest(CASE WHEN p_purpose='pass_issuer' THEN ARRAY['checkin.manage','guest.read'] ELSE ARRAY['checkin.manage'] END) LOOP
  part:=eogp.admission_permission_ceiling(p_org,p_member,p_event,code);
  IF part IS NULL THEN RAISE EXCEPTION 'assignee lacks current admission qualification' USING ERRCODE='42501';END IF;
  ceiling:=least(ceiling,part);
 END LOOP;
 IF p_expires>ceiling OR p_expires<=clock_timestamp() THEN
  RAISE EXCEPTION 'admission assignment exceeds current supporting authority' USING ERRCODE='42501';END IF;
 INSERT INTO eogp.event_admission_purposes(organization_id,event_id,session_id,membership_id,purpose,actions,expires_at,
  created_by_membership_id,created_by_staff_session_id,created_command_id)
 VALUES(p_org,p_event,p_session,p_member,p_purpose,actions,p_expires,p_actor,p_staff,p_command) RETURNING id INTO purpose_id;
 RETURN eogp.finish_admission_purpose_command(p_org,p_actor,p_staff,p_command,purpose_id);
END;
$$;

CREATE FUNCTION eogp.revoke_admission_purpose(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_command uuid,p_purpose uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE purpose eogp.event_admission_purposes;prior jsonb;request jsonb;
BEGIN
 PERFORM eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,false);
 IF p_purpose IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 2 AND 2000 THEN
  RAISE EXCEPTION 'purpose and reason required' USING ERRCODE='22023';END IF;
 SELECT * INTO purpose FROM eogp.event_admission_purposes WHERE organization_id=p_org AND event_id=p_event AND id=p_purpose FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'admission purpose not found' USING ERRCODE='P0002';END IF;
 request:=jsonb_build_object('purposeId',p_purpose,'reason',btrim(p_reason));
 prior:=eogp.begin_admission_purpose_command(p_org,p_actor,p_staff,p_event,purpose.session_id,p_command,'purpose.revoke',request,false);
 IF prior IS NOT NULL THEN
  SET CONSTRAINTS ALL IMMEDIATE;
  PERFORM eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,false);
  RETURN jsonb_build_object('receipt',prior,'createdNow',false);
 END IF;
 IF purpose.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'admission purpose is already revoked' USING ERRCODE='55000';END IF;
 UPDATE eogp.event_admission_purposes SET revoked_at=clock_timestamp(),revoked_by_membership_id=p_actor,
  revoke_reason=btrim(p_reason),revoked_command_id=p_command WHERE organization_id=p_org AND id=p_purpose;
 RETURN eogp.finish_admission_purpose_command(p_org,p_actor,p_staff,p_command,p_purpose);
END;
$$;
REVOKE ALL ON FUNCTION eogp.guard_admission_purpose(),eogp.guard_admission_command(),eogp.check_admission_command_complete(),
 eogp.begin_admission_purpose_command(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean),
 eogp.finish_admission_purpose_command(uuid,uuid,uuid,uuid,uuid),
 eogp.assign_admission_purpose(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text[],timestamptz),
 eogp.revoke_admission_purpose(uuid,uuid,uuid,uuid,uuid,uuid,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- Recent sign-in is a fact of this session lineage, not users.last_authenticated_at
-- (another device) or created_at (workspace switching creates a new session).
-- Existing sessions keep NULL; no invented proof or legacy backfill.
ALTER TABLE eogp.user_sessions ADD COLUMN authenticated_at timestamptz,
 ADD CHECK(authenticated_at IS NULL OR(isfinite(authenticated_at) AND authenticated_at<=created_at));
-- Preserve SQL94's exact column boundary; no created_at/identity UPDATE grant.
GRANT SELECT(authenticated_at),INSERT(authenticated_at) ON eogp.user_sessions TO eventor_auth;
CREATE FUNCTION eogp.guard_staff_authentication_time()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF NEW.authenticated_at IS DISTINCT FROM OLD.authenticated_at THEN
  RAISE EXCEPTION 'session authentication time is immutable' USING ERRCODE='55000';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER staff_authentication_time_guard BEFORE UPDATE ON eogp.user_sessions
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_staff_authentication_time();
REVOKE ALL ON FUNCTION eogp.guard_staff_authentication_time() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.assert_admission_recent_signin(p_org uuid,p_actor uuid,p_staff uuid)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE proof timestamptz;expiry timestamptz;ceiling timestamptz;
BEGIN
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 SELECT authenticated_at,expires_at INTO proof,expiry FROM eogp.user_sessions
  WHERE organization_id=p_org AND membership_id=p_actor AND id=p_staff FOR SHARE;
 ceiling:=least(proof+interval '15 minutes',expiry);
 IF proof IS NULL OR proof>clock_timestamp() OR ceiling<=clock_timestamp() THEN
  RAISE EXCEPTION 'recent sign-in required for admission credential management' USING ERRCODE='42501';END IF;
 RETURN ceiling;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_admission_recent_signin(uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Canonical stations remain SQL14 entities. Immutable configurations pin the
-- exact window and explicitly selected purpose assignments used by each lease.
CREATE TABLE eogp.admission_station_revisions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid NOT NULL,station_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),opens_at timestamptz NOT NULL,closes_at timestamptz NOT NULL,
 enabled boolean NOT NULL,operator_purpose_ids uuid[] NOT NULL,validation_limit_per_minute integer NOT NULL CHECK(validation_limit_per_minute>0),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 2 AND 2000),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,station_id,revision),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,event_id,station_id) REFERENCES eogp.checkin_stations(organization_id,event_id,id),
 FOREIGN KEY(organization_id,actor_membership_id,command_id) REFERENCES eogp.event_admission_commands(organization_id,actor_membership_id,command_id),
 CHECK(isfinite(opens_at) AND isfinite(closes_at) AND closes_at>opens_at),
 CHECK(cardinality(operator_purpose_ids) BETWEEN 0 AND 100)
);
CREATE TABLE eogp.admission_station_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid NOT NULL,station_id uuid NOT NULL,
 label text NOT NULL CHECK(length(btrim(label)) BETWEEN 2 AND 120),token_sha256 text NOT NULL UNIQUE CHECK(token_sha256~'^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 created_by_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 revoked_at timestamptz,revoked_by_membership_id uuid,revoked_command_id uuid,revoke_reason text,
 UNIQUE(organization_id,id),UNIQUE(organization_id,event_id,session_id,station_id,id),UNIQUE(organization_id,created_by_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,event_id,station_id) REFERENCES eogp.checkin_stations(organization_id,event_id,id),
 FOREIGN KEY(organization_id,created_by_membership_id,command_id) REFERENCES eogp.event_admission_commands(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,revoked_by_membership_id,revoked_command_id) REFERENCES eogp.event_admission_commands(organization_id,actor_membership_id,command_id),
 CHECK(isfinite(expires_at) AND expires_at>created_at),
 CHECK((revoked_at IS NULL AND revoked_by_membership_id IS NULL AND revoked_command_id IS NULL AND revoke_reason IS NULL)
  OR(revoked_at IS NOT NULL AND revoked_at>=created_at AND revoked_by_membership_id IS NOT NULL AND revoked_command_id IS NOT NULL
   AND revoke_reason IS NOT NULL AND length(btrim(revoke_reason)) BETWEEN 2 AND 2000))
);
CREATE TABLE eogp.admission_operator_leases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid NOT NULL,
 station_id uuid NOT NULL,station_revision integer NOT NULL,device_id uuid NOT NULL,purpose_id uuid NOT NULL,
 source_hash text NOT NULL CHECK(source_hash~'^[a-f0-9]{64}$'),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),expires_at timestamptz NOT NULL,ended_at timestamptz,ended_command_id uuid,ended_by_membership_id uuid,
 UNIQUE(organization_id,id),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,station_id,station_revision) REFERENCES eogp.admission_station_revisions(organization_id,station_id,revision),
 FOREIGN KEY(organization_id,event_id,session_id,station_id,device_id) REFERENCES eogp.admission_station_devices(organization_id,event_id,session_id,station_id,id),
 FOREIGN KEY(organization_id,event_id,purpose_id) REFERENCES eogp.event_admission_purposes(organization_id,event_id,id),
 FOREIGN KEY(organization_id,actor_membership_id,command_id) REFERENCES eogp.event_admission_commands(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,ended_by_membership_id,ended_command_id) REFERENCES eogp.event_admission_commands(organization_id,actor_membership_id,command_id),
 CHECK(isfinite(expires_at) AND expires_at>opened_at AND expires_at<=opened_at+interval '15 minutes'),
 CHECK((ended_at IS NULL)=(ended_command_id IS NULL)),CHECK((ended_at IS NULL)=(ended_by_membership_id IS NULL)),CHECK(ended_at IS NULL OR ended_at>=opened_at)
);
DO $$ DECLARE table_name text;BEGIN
 FOREACH table_name IN ARRAY ARRAY['admission_station_revisions','admission_station_devices','admission_operator_leases'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('CREATE POLICY tenant_online_admission ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',table_name);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',table_name);
 END LOOP;
END;$$;
ALTER TABLE eogp.event_admission_commands DROP CONSTRAINT event_admission_commands_kind_check,
 ADD CHECK(kind IN('purpose.assign','purpose.revoke','station.configure','device.enroll','device.revoke','lease.open','lease.end','pass.issue','pass.revoke','pass.replace','gate.arrive'));

CREATE FUNCTION eogp.assert_online_admission_context(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,p_open boolean)
RETURNS eogp.event_sessions LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE event eogp.events;session eogp.event_sessions;code text;
BEGIN
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'checkin.manage');
 SELECT * INTO event FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR SHARE;
 IF NOT FOUND OR event.status NOT IN('scheduled','active') THEN RAISE EXCEPTION 'scheduled or active admission event required' USING ERRCODE='55000';END IF;
 SELECT * INTO session FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_event AND id=p_session FOR SHARE;
 IF NOT FOUND OR session.status NOT IN('scheduled','active') OR session.starts_at IS NULL OR session.ends_at IS NULL THEN
  RAISE EXCEPTION 'scheduled admission session with an explicit window required' USING ERRCODE='55000';END IF;
 -- Match the canonical operational-module override boundary, locking existing
 -- rows and the event so module disable/cancellation cannot cross the commit.
 PERFORM 1 FROM eogp.event_capability_sets WHERE organization_id=p_org AND event_id=p_event ORDER BY id FOR SHARE;
 PERFORM 1 FROM eogp.event_capability_overrides WHERE organization_id=p_org AND event_id=p_event ORDER BY id FOR SHARE;
 FOREACH code IN ARRAY ARRAY['guest_registry','checkin'] LOOP
  IF NOT EXISTS(SELECT 1 FROM eogp.event_capability_overrides WHERE organization_id=p_org AND event_id=p_event
   AND capability_code=code AND enabled) THEN RAISE EXCEPTION 'required admission module is disabled' USING ERRCODE='55000';END IF;
 END LOOP;
 IF p_open AND NOT(session.starts_at<=clock_timestamp() AND session.ends_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'admission session window is closed' USING ERRCODE='55000';END IF;
 IF eogp.admission_permission_ceiling(p_org,p_actor,p_event,'checkin.manage') IS NULL THEN RAISE EXCEPTION 'admission event scope expired after source wait' USING ERRCODE='42501';END IF;
 RETURN session;
END;
$$;
CREATE FUNCTION eogp.assert_online_admission_station(p_org uuid,p_event uuid,p_session uuid,p_station uuid,p_open boolean)
RETURNS eogp.admission_station_revisions LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE station eogp.checkin_stations;config eogp.admission_station_revisions;ceiling timestamptz;part timestamptz;code text;
BEGIN
 SELECT * INTO station FROM eogp.checkin_stations WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND id=p_station FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'admission station unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO config FROM eogp.admission_station_revisions WHERE organization_id=p_org AND station_id=p_station ORDER BY revision DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND OR station.status<>'active' OR NOT config.enabled THEN RAISE EXCEPTION 'admission station disabled' USING ERRCODE='55000';END IF;
 FOREACH code IN ARRAY ARRAY['event.manage','checkin.manage'] LOOP
  part:=eogp.admission_permission_ceiling(p_org,config.actor_membership_id,p_event,code);
  IF part IS NULL THEN RAISE EXCEPTION 'station assignment supporting authority lost' USING ERRCODE='42501';END IF;
  ceiling:=least(ceiling,part);
 END LOOP;
 IF ceiling<=clock_timestamp() OR(p_open AND NOT(config.opens_at<=clock_timestamp() AND config.closes_at>clock_timestamp())) THEN
  RAISE EXCEPTION 'admission station window or supporting authority expired' USING ERRCODE='42501';END IF;
 config.closes_at:=least(config.closes_at,ceiling);
 RETURN config;
END;
$$;
CREATE FUNCTION eogp.assert_online_admission_device(p_org uuid,p_event uuid,p_session uuid,p_station uuid,p_device uuid,p_digest text)
RETURNS eogp.admission_station_devices LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE device eogp.admission_station_devices;part timestamptz;ceiling timestamptz;code text;
BEGIN
 SELECT * INTO device FROM eogp.admission_station_devices WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session
  AND station_id=p_station AND id=p_device AND token_sha256=p_digest FOR SHARE;
 IF NOT FOUND OR device.revoked_at IS NOT NULL OR device.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'registered admission device required' USING ERRCODE='42501';END IF;
 FOREACH code IN ARRAY ARRAY['event.manage','checkin.manage'] LOOP
  part:=eogp.admission_permission_ceiling(p_org,device.created_by_membership_id,p_event,code);
  IF part IS NULL THEN RAISE EXCEPTION 'device enrollment supporting authority lost' USING ERRCODE='42501';END IF;
  ceiling:=least(ceiling,part);
 END LOOP;
 IF ceiling<=clock_timestamp() THEN RAISE EXCEPTION 'device supporting authority expired' USING ERRCODE='42501';END IF;
 device.expires_at:=least(device.expires_at,ceiling);
 RETURN device;
END;
$$;
CREATE FUNCTION eogp.assert_online_admission_lease(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,p_lease uuid,p_digest text)
RETURNS eogp.admission_operator_leases LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE lease eogp.admission_operator_leases;config eogp.admission_station_revisions;device eogp.admission_station_devices;ceiling timestamptz;
BEGIN
 PERFORM eogp.assert_online_admission_context(p_org,p_actor,p_staff,p_event,p_session,true);
 SELECT * INTO lease FROM eogp.admission_operator_leases WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session
  AND id=p_lease AND actor_membership_id=p_actor AND staff_session_id=p_staff FOR SHARE;
 IF NOT FOUND OR lease.ended_at IS NOT NULL OR lease.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'current personal admission lease required' USING ERRCODE='42501';END IF;
 config:=eogp.assert_online_admission_station(p_org,p_event,p_session,lease.station_id,true);
 device:=eogp.assert_online_admission_device(p_org,p_event,p_session,lease.station_id,lease.device_id,p_digest);
 ceiling:=eogp.admission_purpose_ceiling(p_org,p_actor,p_event,p_session,'arrive',lease.purpose_id);
 IF ceiling IS NULL OR lease.station_revision<>config.revision OR NOT lease.purpose_id=ANY(config.operator_purpose_ids)
  OR lease.source_hash IS DISTINCT FROM eogp.online_admission_lease_source(p_org,p_event,p_session,p_actor,lease.purpose_id,lease.station_id,lease.device_id)
  OR least(lease.expires_at,ceiling,config.closes_at)<=clock_timestamp() THEN
  RAISE EXCEPTION 'admission lease or exact assignment is no longer current' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 IF least(lease.expires_at,ceiling,config.closes_at)<=clock_timestamp() THEN RAISE EXCEPTION 'admission lease expired after wait' USING ERRCODE='42501';END IF;
 lease.expires_at:=least(lease.expires_at,ceiling,config.closes_at,device.expires_at,
  (SELECT expires_at FROM eogp.user_sessions WHERE id=p_staff),
  (SELECT ends_at FROM eogp.event_sessions WHERE organization_id=p_org AND id=p_session));
 IF lease.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'admission lease effective lifetime expired' USING ERRCODE='42501';END IF;
 RETURN lease;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_online_admission_context(uuid,uuid,uuid,uuid,uuid,boolean),
 eogp.assert_online_admission_station(uuid,uuid,uuid,uuid,boolean),
 eogp.assert_online_admission_device(uuid,uuid,uuid,uuid,uuid,text),
 eogp.assert_online_admission_lease(uuid,uuid,uuid,uuid,uuid,uuid,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE TABLE eogp.admission_credential_details (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid NOT NULL,credential_id uuid NOT NULL,
 valid_from timestamptz NOT NULL,actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 PRIMARY KEY(organization_id,credential_id),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,credential_id) REFERENCES eogp.admission_credentials(organization_id,event_id,id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,actor_membership_id,command_id) REFERENCES eogp.event_admission_commands(organization_id,actor_membership_id,command_id),
 CHECK(isfinite(valid_from))
);
CREATE TABLE eogp.admission_credential_transitions (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid NOT NULL,
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 previous_credential_id uuid,new_credential_id uuid,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 2 AND 2000),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,event_id,previous_credential_id) REFERENCES eogp.admission_credentials(organization_id,event_id,id),
 FOREIGN KEY(organization_id,event_id,new_credential_id) REFERENCES eogp.admission_credentials(organization_id,event_id,id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,actor_membership_id,command_id) REFERENCES eogp.event_admission_commands(organization_id,actor_membership_id,command_id),
 CHECK(num_nonnulls(previous_credential_id,new_credential_id)>0),CHECK(previous_credential_id IS DISTINCT FROM new_credential_id)
);
CREATE TABLE eogp.admission_validation_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid NOT NULL,
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,request_id uuid NOT NULL,lease_id uuid NOT NULL,
 input_sha256 text CHECK(input_sha256~'^[a-f0-9]{64}$'),credential_id uuid,context_hash text CHECK(context_hash~'^[a-f0-9]{64}$'),
 outcome text NOT NULL CHECK(outcome IN('ready','duplicate','invalid')),reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),expires_at timestamptz NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,actor_membership_id,request_id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,lease_id) REFERENCES eogp.admission_operator_leases(organization_id,id),
 FOREIGN KEY(organization_id,event_id,credential_id) REFERENCES eogp.admission_credentials(organization_id,event_id,id),
 CHECK(expires_at>reviewed_at AND expires_at<=reviewed_at+interval '2 minutes'),
 CHECK(outcome='invalid' OR(credential_id IS NOT NULL AND context_hash IS NOT NULL))
);
CREATE TABLE eogp.admission_arrival_effects (
 organization_id uuid NOT NULL,event_id uuid NOT NULL,session_id uuid NOT NULL,
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 review_id uuid NOT NULL,attempt_id uuid NOT NULL,attendance_id uuid,disposition text NOT NULL CHECK(disposition IN('accepted','duplicate')),
 PRIMARY KEY(organization_id,actor_membership_id,command_id),UNIQUE(organization_id,attempt_id),UNIQUE(organization_id,attendance_id),
 FOREIGN KEY(organization_id,actor_membership_id,command_id) REFERENCES eogp.event_admission_commands(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,review_id) REFERENCES eogp.admission_validation_reviews(organization_id,id),
 FOREIGN KEY(organization_id,event_id,session_id,attempt_id) REFERENCES eogp.checkin_attempts(organization_id,event_id,session_id,id),
 FOREIGN KEY(organization_id,attendance_id) REFERENCES eogp.attendance_records(organization_id,id),
 CHECK((disposition='accepted')=(attendance_id IS NOT NULL))
);
DO $$ DECLARE table_name text;BEGIN
 FOREACH table_name IN ARRAY ARRAY['admission_credential_details','admission_credential_transitions','admission_validation_reviews','admission_arrival_effects'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('CREATE POLICY tenant_online_admission ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',table_name);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',table_name);
 END LOOP;
END;$$;
-- New operations prove exact station/session identity. Do not rewrite mismatched
-- predecessor attempts: NOT VALID preserves history while checking new writes.
ALTER TABLE eogp.checkin_stations ADD CONSTRAINT checkin_stations_exact_session_uq UNIQUE(organization_id,event_id,session_id,id);
ALTER TABLE eogp.checkin_attempts ADD CONSTRAINT checkin_attempts_exact_station_session_fk
 FOREIGN KEY(organization_id,event_id,session_id,station_id) REFERENCES eogp.checkin_stations(organization_id,event_id,session_id,id) NOT VALID;

CREATE FUNCTION eogp.online_admission_keys(p_body jsonb,p_keys text[])
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_body IS NULL OR jsonb_typeof(p_body)<>'object' OR NOT p_body ?& p_keys
  OR (SELECT count(*) FROM jsonb_object_keys(p_body))<>cardinality(p_keys) THEN
  RAISE EXCEPTION 'only exact documented admission fields are accepted' USING ERRCODE='22023';END IF;
END;
$$;
CREATE FUNCTION eogp.online_admission_timestamp(p_time timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
 SELECT to_char(p_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
$$;
CREATE FUNCTION eogp.begin_online_admission_command(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,p_command uuid,p_kind text,p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prior eogp.event_admission_commands;
BEGIN
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 IF p_command IS NULL OR p_request IS NULL OR jsonb_typeof(p_request)<>'object'
  OR p_kind IS NULL OR p_kind NOT IN('station.configure','device.enroll','device.revoke','lease.open','lease.end','pass.issue','pass.revoke','pass.replace','gate.arrive') THEN
  RAISE EXCEPTION 'explicit supported online admission command required' USING ERRCODE='22023';END IF;
 SET CONSTRAINTS admission_command_completed DEFERRED;
 SELECT * INTO prior FROM eogp.event_admission_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command FOR UPDATE;
 IF FOUND THEN
  IF prior.kind IS DISTINCT FROM p_kind OR prior.event_id IS DISTINCT FROM p_event OR prior.session_id IS DISTINCT FROM p_session OR prior.request IS DISTINCT FROM p_request THEN
   RAISE EXCEPTION 'admission command identifier has another meaning' USING ERRCODE='23505';END IF;
  IF prior.finished_at IS NULL THEN RAISE EXCEPTION 'admission command incomplete' USING ERRCODE='55000';END IF;
  RETURN prior.receipt;
 END IF;
 INSERT INTO eogp.event_admission_commands(organization_id,actor_membership_id,command_id,staff_session_id,event_id,session_id,kind,request)
 VALUES(p_org,p_actor,p_command,p_staff,p_event,p_session,p_kind,p_request);
 RETURN NULL;
END;
$$;

CREATE FUNCTION eogp.authorize_online_admission_command(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,p_kind text,p_body jsonb,p_device_digest text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE ceiling timestamptz;config eogp.admission_station_revisions;
BEGIN
 PERFORM eogp.assert_online_admission_context(p_org,p_actor,p_staff,p_event,p_session,p_kind IN('lease.open','gate.arrive'));
 IF p_kind IN('station.configure','device.enroll','device.revoke') THEN
  PERFORM eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,false);
 ELSIF p_kind IN('pass.issue','pass.revoke','pass.replace') THEN
  PERFORM eogp.assert_admission_recent_signin(p_org,p_actor,p_staff);
  PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'checkin.manage');
  PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'guest.read');
  ceiling:=eogp.admission_purpose_ceiling(p_org,p_actor,p_event,p_session,split_part(p_kind,'.',2),(p_body->>'purposeId')::uuid);
  IF ceiling IS NULL OR ceiling<=clock_timestamp() THEN RAISE EXCEPTION 'explicit current issuer action assignment required' USING ERRCODE='42501';END IF;
 ELSIF p_kind='lease.open' THEN
  config:=eogp.assert_online_admission_station(p_org,p_event,p_session,(p_body->>'stationId')::uuid,true);
  PERFORM eogp.assert_online_admission_device(p_org,p_event,p_session,config.station_id,(p_body->>'deviceId')::uuid,p_device_digest);
  ceiling:=eogp.admission_purpose_ceiling(p_org,p_actor,p_event,p_session,'arrive',(p_body->>'purposeId')::uuid);
  IF ceiling IS NULL OR ceiling<=clock_timestamp() OR NOT (p_body->>'purposeId')::uuid=ANY(config.operator_purpose_ids) THEN
   RAISE EXCEPTION 'explicit current station assignment required' USING ERRCODE='42501';END IF;
 ELSIF p_kind='lease.end' THEN
  IF NOT EXISTS(SELECT 1 FROM eogp.admission_operator_leases WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session
   AND id=(p_body->>'leaseId')::uuid AND actor_membership_id=p_actor AND staff_session_id=p_staff) THEN
   RAISE EXCEPTION 'own original lease required' USING ERRCODE='42501';END IF;
 ELSIF p_kind='gate.arrive' THEN
  PERFORM eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,(p_body->>'leaseId')::uuid,p_device_digest);
 ELSE RAISE EXCEPTION 'unsupported admission action' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
END;
$$;
REVOKE ALL ON FUNCTION eogp.online_admission_keys(jsonb,text[]),eogp.online_admission_timestamp(timestamptz),
 eogp.begin_online_admission_command(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb),
 eogp.authorize_online_admission_command(uuid,uuid,uuid,uuid,uuid,text,jsonb,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.online_admission_credential_context(p_org uuid,p_event uuid,p_session uuid,p_credential uuid,p_valid_now boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET TimeZone='UTC' AS $$
DECLARE credential eogp.admission_credentials;details eogp.admission_credential_details;person eogp.event_participations;subject uuid;
BEGIN
 SELECT participation_id INTO subject FROM eogp.admission_credentials WHERE organization_id=p_org AND event_id=p_event AND id=p_credential;
 IF subject IS NULL THEN RETURN NULL;END IF;
 -- Same canonical participant-before-credential order for issue, replacement,
 -- eligibility correction, validation and simultaneous gates.
 SELECT * INTO person FROM eogp.event_participations WHERE organization_id=p_org AND event_id=p_event AND id=subject FOR UPDATE;
 SELECT * INTO credential FROM eogp.admission_credentials WHERE organization_id=p_org AND event_id=p_event AND id=p_credential FOR UPDATE;
 SELECT * INTO details FROM eogp.admission_credential_details WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND credential_id=p_credential;
 IF NOT FOUND OR credential.credential_kind<>'admission_qr' OR person.status<>'eligible' THEN RETURN NULL;END IF;
 IF p_valid_now AND(credential.status<>'active' OR credential.expires_at IS NULL OR credential.expires_at<=clock_timestamp()
  OR details.valid_from>clock_timestamp()) THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('participationId',person.id,'credentialId',credential.id,'expiresAt',credential.expires_at,
  'guestName',person.person_identity_snapshot->>'displayName',
  'contextHash',encode(sha256(convert_to(jsonb_build_object('participation',to_jsonb(person),'credential',to_jsonb(credential),'scope',to_jsonb(details))::text,'UTF8')),'hex'));
END;
$$;

CREATE FUNCTION eogp.validate_online_admission(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,p_lease uuid,p_device_digest text,p_request uuid,p_input_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE lease eogp.admission_operator_leases;prior eogp.admission_validation_reviews;review eogp.admission_validation_reviews;
 credential uuid;context jsonb;outcome text;ceiling timestamptz;now_at timestamptz;first_at timestamptz;budget integer;
BEGIN
 lease:=eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,p_lease,p_device_digest);
 IF p_request IS NULL OR(p_input_digest IS NOT NULL AND p_input_digest!~'^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'bounded admission validation request required' USING ERRCODE='22023';END IF;
 SELECT validation_limit_per_minute INTO budget FROM eogp.admission_station_revisions WHERE organization_id=p_org AND station_id=lease.station_id AND revision=lease.station_revision;
 INSERT INTO eogp.admission_validation_windows(organization_id,device_id,actor_membership_id,window_started_at,validation_count)
 VALUES(p_org,lease.device_id,p_actor,clock_timestamp(),1)
 ON CONFLICT(organization_id,device_id,actor_membership_id) DO UPDATE SET
  window_started_at=CASE WHEN admission_validation_windows.window_started_at+interval '1 minute'<=clock_timestamp() THEN clock_timestamp() ELSE admission_validation_windows.window_started_at END,
  validation_count=CASE WHEN admission_validation_windows.window_started_at+interval '1 minute'<=clock_timestamp() THEN 1 ELSE admission_validation_windows.validation_count+1 END
 WHERE admission_validation_windows.window_started_at+interval '1 minute'<=clock_timestamp() OR admission_validation_windows.validation_count<budget;
 IF NOT FOUND THEN RAISE EXCEPTION 'reviewed station validation budget reached' USING ERRCODE='P2691';END IF;
 SELECT * INTO prior FROM eogp.admission_validation_reviews WHERE organization_id=p_org AND actor_membership_id=p_actor AND request_id=p_request FOR SHARE;
 IF FOUND THEN
  IF prior.staff_session_id<>p_staff OR prior.lease_id<>p_lease OR prior.event_id<>p_event OR prior.session_id<>p_session
   OR prior.input_sha256 IS DISTINCT FROM p_input_digest THEN RAISE EXCEPTION 'validation request has another meaning' USING ERRCODE='23505';END IF;
  review:=prior;
 ELSE
  SELECT id INTO credential FROM eogp.admission_credentials WHERE organization_id=p_org AND event_id=p_event AND token_sha256=p_input_digest;
  context:=eogp.online_admission_credential_context(p_org,p_event,p_session,credential,true);
  outcome:='invalid';
  IF context IS NOT NULL THEN
   SELECT min(recorded_at) INTO first_at FROM eogp.attendance_records WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND participation_id=(context->>'participationId')::uuid;
   outcome:=CASE WHEN first_at IS NULL THEN 'ready' ELSE 'duplicate' END;
  END IF;
  now_at:=clock_timestamp();ceiling:=least(now_at+interval '2 minutes',lease.expires_at,(context->>'expiresAt')::timestamptz,
   (SELECT closes_at FROM eogp.admission_station_revisions WHERE organization_id=p_org AND station_id=lease.station_id AND revision=lease.station_revision));
  INSERT INTO eogp.admission_validation_reviews(organization_id,event_id,session_id,actor_membership_id,staff_session_id,request_id,lease_id,
   input_sha256,credential_id,context_hash,outcome,reviewed_at,expires_at)
  VALUES(p_org,p_event,p_session,p_actor,p_staff,p_request,p_lease,p_input_digest,CASE WHEN context IS NOT NULL THEN credential END,
   context->>'contextHash',outcome,now_at,ceiling) RETURNING * INTO review;
  IF outcome='invalid' THEN
   INSERT INTO eogp.checkin_attempts(organization_id,event_id,session_id,station_id,outcome,idempotency_key,actor_membership_id,safe_result)
   VALUES(p_org,p_event,p_session,lease.station_id,'invalid','validation:'||p_request::text,p_actor,jsonb_build_object('disposition','invalid'));
  END IF;
 END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.admission.validated','event_session',p_session,jsonb_build_object('reviewId',review.id,'stationId',lease.station_id));
 SET CONSTRAINTS ALL IMMEDIATE;
 lease:=eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,p_lease,p_device_digest);
 IF review.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'admission review expired' USING ERRCODE='55000';END IF;
 IF review.outcome='invalid' THEN RETURN jsonb_build_object('outcome','invalid','reviewId',NULL,'expiresAt',eogp.online_admission_timestamp(review.expires_at),'guestName',NULL,'firstArrivedAt',NULL);END IF;
 context:=eogp.online_admission_credential_context(p_org,p_event,p_session,review.credential_id,true);
 IF context IS NULL OR context->>'contextHash' IS DISTINCT FROM review.context_hash THEN RAISE EXCEPTION 'presented pass context changed; validate again' USING ERRCODE='55000';END IF;
 SELECT min(recorded_at) INTO first_at FROM eogp.attendance_records WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND participation_id=(context->>'participationId')::uuid;
 -- A repeated validation can discover another gate's committed arrival; it can
 -- never return a cached personal projection or grant attendance by itself.
 PERFORM eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,p_lease,p_device_digest);
 IF review.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'admission review expired after context wait' USING ERRCODE='55000';END IF;
 RETURN jsonb_build_object('outcome',CASE WHEN first_at IS NULL THEN 'ready' ELSE 'duplicate' END,'reviewId',review.id,
  'expiresAt',eogp.online_admission_timestamp(least(review.expires_at,lease.expires_at)),'guestName',context->>'guestName',
  'firstArrivedAt',eogp.online_admission_timestamp(first_at));
END;
$$;
REVOKE ALL ON FUNCTION eogp.online_admission_credential_context(uuid,uuid,uuid,uuid,boolean),
 eogp.validate_online_admission(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,text)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.check_online_admission_effect(p_command eogp.event_admission_commands)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE effect boolean:=false;
BEGIN
 IF p_command.receipt->>'commandId' IS DISTINCT FROM p_command.command_id::text
  OR p_command.receipt->>'action' IS DISTINCT FROM p_command.kind
  OR p_command.receipt->>'eventId' IS DISTINCT FROM p_command.event_id::text
  OR p_command.receipt->>'sessionId' IS DISTINCT FROM p_command.session_id::text THEN
  RAISE EXCEPTION 'admission receipt scope differs from command' USING ERRCODE='55000';END IF;
 CASE p_command.kind
 WHEN 'station.configure' THEN SELECT EXISTS(SELECT 1 FROM eogp.admission_station_revisions WHERE organization_id=p_command.organization_id
  AND actor_membership_id=p_command.actor_membership_id AND command_id=p_command.command_id AND station_id=(p_command.receipt->>'stationId')::uuid
  AND revision=(p_command.receipt->>'revision')::integer) INTO effect;
 WHEN 'device.enroll' THEN SELECT EXISTS(SELECT 1 FROM eogp.admission_station_devices WHERE organization_id=p_command.organization_id
  AND created_by_membership_id=p_command.actor_membership_id AND command_id=p_command.command_id AND id=(p_command.receipt->>'deviceId')::uuid) INTO effect;
 WHEN 'device.revoke' THEN SELECT EXISTS(SELECT 1 FROM eogp.admission_station_devices WHERE organization_id=p_command.organization_id
  AND revoked_by_membership_id=p_command.actor_membership_id AND revoked_command_id=p_command.command_id AND id=(p_command.receipt->>'deviceId')::uuid) INTO effect;
 WHEN 'lease.open' THEN SELECT EXISTS(SELECT 1 FROM eogp.admission_operator_leases WHERE organization_id=p_command.organization_id
  AND actor_membership_id=p_command.actor_membership_id AND command_id=p_command.command_id AND id=(p_command.receipt->>'leaseId')::uuid) INTO effect;
 WHEN 'lease.end' THEN SELECT EXISTS(SELECT 1 FROM eogp.admission_operator_leases WHERE organization_id=p_command.organization_id
  AND ended_by_membership_id=p_command.actor_membership_id AND ended_command_id=p_command.command_id AND id=(p_command.receipt->>'leaseId')::uuid) INTO effect;
 WHEN 'pass.issue','pass.revoke','pass.replace' THEN SELECT EXISTS(SELECT 1 FROM eogp.admission_credential_transitions WHERE organization_id=p_command.organization_id
  AND actor_membership_id=p_command.actor_membership_id AND command_id=p_command.command_id
  AND new_credential_id IS NOT DISTINCT FROM (p_command.receipt->>'credentialId')::uuid
  AND previous_credential_id IS NOT DISTINCT FROM (p_command.receipt->>'previousCredentialId')::uuid) INTO effect;
 WHEN 'gate.arrive' THEN SELECT EXISTS(SELECT 1 FROM eogp.admission_arrival_effects WHERE organization_id=p_command.organization_id
  AND actor_membership_id=p_command.actor_membership_id AND command_id=p_command.command_id
  AND attempt_id=(p_command.receipt->>'attemptId')::uuid AND attendance_id IS NOT DISTINCT FROM (p_command.receipt->>'attendanceId')::uuid
  AND disposition=p_command.receipt->>'disposition') INTO effect;
 ELSE RAISE EXCEPTION 'unsupported admission effect' USING ERRCODE='55000';END CASE;
 IF NOT effect THEN RAISE EXCEPTION 'admission command has no exact recorded effect' USING ERRCODE='55000';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.check_online_admission_effect(eogp.event_admission_commands) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.online_gate_assignment_ceiling(p_org uuid,p_event uuid,p_session uuid,p_purpose uuid)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE duty eogp.event_admission_purposes;ceiling timestamptz;part timestamptz;member uuid;
BEGIN
 SELECT * INTO duty FROM eogp.event_admission_purposes WHERE organization_id=p_org AND event_id=p_event AND id=p_purpose
  AND purpose='gate_operator' AND(session_id IS NULL OR session_id=p_session) AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 ceiling:=duty.expires_at;
 FOREACH member IN ARRAY ARRAY[duty.membership_id,duty.created_by_membership_id] LOOP
  part:=eogp.admission_permission_ceiling(p_org,member,p_event,'checkin.manage');IF part IS NULL THEN RETURN NULL;END IF;
  ceiling:=least(ceiling,part);
 END LOOP;
 part:=eogp.admission_permission_ceiling(p_org,duty.created_by_membership_id,p_event,'event.manage');IF part IS NULL THEN RETURN NULL;END IF;
 ceiling:=least(ceiling,part);IF ceiling<=clock_timestamp() THEN RETURN NULL;END IF;RETURN ceiling;
END;
$$;
REVOKE ALL ON FUNCTION eogp.online_gate_assignment_ceiling(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.execute_online_admission(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,p_command uuid,p_kind text,p_body jsonb,p_device_digest text,p_generated_digest text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE prior jsonb;v_receipt jsonb;session eogp.event_sessions;config eogp.admission_station_revisions;previous_config eogp.admission_station_revisions;
 station eogp.checkin_stations;device eogp.admission_station_devices;lease eogp.admission_operator_leases;previous_lease eogp.admission_operator_leases;
 credential eogp.admission_credentials;participant eogp.event_participations;review eogp.admission_validation_reviews;
 context jsonb;current_ids jsonb;requested_ids uuid[];item uuid;target uuid;new_id uuid;old_id uuid;
 ceiling timestamptz;part timestamptz;now_at timestamptz;opens timestamptz;closes timestamptz;expiry timestamptz;first_at timestamptz;
 code text;support uuid;action text;attempt_id uuid;attendance_id uuid;disposition text;version integer;
BEGIN
 CASE p_kind
 WHEN 'station.configure' THEN PERFORM eogp.online_admission_keys(p_body,ARRAY['stationId','expectedRevision','name','opensAt','closesAt','operatorPurposeIds','acknowledgedLeaseIds','validationLimitPerMinute','reason','enabled','confirmed']);
 WHEN 'device.enroll' THEN PERFORM eogp.online_admission_keys(p_body,ARRAY['stationId','expectedRevision','label','expiresAt','confirmed']);
 WHEN 'device.revoke' THEN PERFORM eogp.online_admission_keys(p_body,ARRAY['deviceId','reason','confirmed']);
 WHEN 'lease.open' THEN PERFORM eogp.online_admission_keys(p_body,ARRAY['stationId','deviceId','purposeId','expectedPreviousLeaseId','durationSeconds']);
 WHEN 'lease.end' THEN PERFORM eogp.online_admission_keys(p_body,ARRAY['leaseId']);
 WHEN 'pass.issue','pass.replace' THEN PERFORM eogp.online_admission_keys(p_body,ARRAY['purposeId','participationId','expectedCredentialId','validFrom','expiresAt','reason','confirmed']);
 WHEN 'pass.revoke' THEN PERFORM eogp.online_admission_keys(p_body,ARRAY['purposeId','participationId','expectedCredentialId','reason','confirmed']);
 WHEN 'gate.arrive' THEN PERFORM eogp.online_admission_keys(p_body,ARRAY['leaseId','reviewId','confirmed']);
 ELSE RAISE EXCEPTION 'unsupported admission action' USING ERRCODE='22023';END CASE;
 IF p_body ? 'confirmed' AND p_body->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'explicit admission confirmation required' USING ERRCODE='22023';END IF;
 IF p_body ? 'reason' AND(jsonb_typeof(p_body->'reason') IS DISTINCT FROM 'string' OR length(btrim(p_body->>'reason')) NOT BETWEEN 2 AND 2000 OR p_body->>'reason'~'[[:cntrl:]]') THEN
  RAISE EXCEPTION 'bounded admission reason required' USING ERRCODE='22023';END IF;
 PERFORM eogp.authorize_online_admission_command(p_org,p_actor,p_staff,p_event,p_session,p_kind,p_body,p_device_digest);
 prior:=eogp.begin_online_admission_command(p_org,p_actor,p_staff,p_event,p_session,p_command,p_kind,p_body);
 IF prior IS NOT NULL THEN
  SET CONSTRAINTS ALL IMMEDIATE;
  PERFORM eogp.authorize_online_admission_command(p_org,p_actor,p_staff,p_event,p_session,p_kind,p_body,p_device_digest);
  RETURN jsonb_build_object('receipt',prior,'createdNow',false);
 END IF;
 session:=eogp.assert_online_admission_context(p_org,p_actor,p_staff,p_event,p_session,p_kind IN('lease.open','gate.arrive'));
 now_at:=clock_timestamp();
 v_receipt:=jsonb_build_object('commandId',p_command,'action',p_kind,'eventId',p_event,'sessionId',p_session,'recordedAt',eogp.online_admission_timestamp(now_at));
 CASE p_kind
 WHEN 'station.configure' THEN
  target:=(p_body->>'stationId')::uuid;
  IF jsonb_typeof(p_body->'validationLimitPerMinute') IS DISTINCT FROM 'number' OR (p_body->>'validationLimitPerMinute') !~ '^[0-9]+$' OR (p_body->>'validationLimitPerMinute')::numeric NOT BETWEEN 1 AND 2147483647 THEN RAISE EXCEPTION 'explicit positive station validation budget required' USING ERRCODE='22023';END IF;
  IF jsonb_typeof(p_body->'operatorPurposeIds') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body->'operatorPurposeIds')>100
   OR jsonb_typeof(p_body->'acknowledgedLeaseIds') IS DISTINCT FROM 'array' OR jsonb_typeof(p_body->'enabled') IS DISTINCT FROM 'boolean'
   OR jsonb_typeof(p_body->'name') IS DISTINCT FROM 'string' OR length(btrim(p_body->>'name')) NOT BETWEEN 2 AND 120
   OR p_body->>'name'~'[[:cntrl:]]' THEN RAISE EXCEPTION 'invalid bounded station configuration' USING ERRCODE='22023';END IF;
  opens:=(p_body->>'opensAt')::timestamptz;closes:=(p_body->>'closesAt')::timestamptz;
  ceiling:=eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,false);
  IF opens IS NULL OR closes IS NULL OR NOT isfinite(opens) OR NOT isfinite(closes) OR opens<session.starts_at OR closes>session.ends_at
   OR closes<=opens OR closes<=clock_timestamp() OR closes>ceiling THEN RAISE EXCEPTION 'station window exceeds session or supporting authority' USING ERRCODE='22023';END IF;
  SELECT coalesce(array_agg(value::uuid ORDER BY value::uuid),ARRAY[]::uuid[]) INTO requested_ids FROM jsonb_array_elements_text(p_body->'operatorPurposeIds');
  IF cardinality(requested_ids)<>(SELECT count(DISTINCT value) FROM unnest(requested_ids) value) THEN RAISE EXCEPTION 'duplicate station assignment' USING ERRCODE='22023';END IF;
  FOREACH item IN ARRAY requested_ids LOOP IF eogp.online_gate_assignment_ceiling(p_org,p_event,p_session,item) IS NULL THEN
   RAISE EXCEPTION 'qualified current gate assignment required' USING ERRCODE='42501';END IF;END LOOP;
  IF target IS NULL THEN
   IF (p_body->>'expectedRevision')::integer IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'new station revision must be zero' USING ERRCODE='55000';END IF;
   target:=gen_random_uuid();version:=1;
   INSERT INTO eogp.checkin_stations(id,organization_id,event_id,session_id,station_code,display_name,status)
   VALUES(target,p_org,p_event,p_session,'GATE-'||target::text,btrim(p_body->>'name'),CASE WHEN(p_body->>'enabled')::boolean THEN 'active' ELSE 'disabled' END);
  ELSE
   SELECT * INTO station FROM eogp.checkin_stations WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND id=target FOR UPDATE;
   IF NOT FOUND OR station.status='retired' THEN RAISE EXCEPTION 'station unavailable' USING ERRCODE='42501';END IF;
   SELECT * INTO previous_config FROM eogp.admission_station_revisions WHERE organization_id=p_org AND station_id=target ORDER BY revision DESC LIMIT 1;
   IF NOT FOUND OR previous_config.revision IS DISTINCT FROM (p_body->>'expectedRevision')::integer THEN RAISE EXCEPTION 'station revision changed' USING ERRCODE='55000';END IF;
   version:=previous_config.revision+1;
   UPDATE eogp.checkin_stations SET display_name=btrim(p_body->>'name'),status=CASE WHEN(p_body->>'enabled')::boolean THEN 'active' ELSE 'disabled' END WHERE organization_id=p_org AND id=target;
  END IF;
  SELECT coalesce(jsonb_agg(id::text ORDER BY id),'[]') INTO current_ids FROM eogp.admission_operator_leases WHERE organization_id=p_org AND station_id=target AND ended_at IS NULL AND expires_at>clock_timestamp();
  IF current_ids IS DISTINCT FROM (SELECT coalesce(jsonb_agg(value ORDER BY value),'[]') FROM jsonb_array_elements_text(p_body->'acknowledgedLeaseIds')) THEN
   RAISE EXCEPTION 'review the exact affected station leases' USING ERRCODE='55000';END IF;
  INSERT INTO eogp.admission_station_revisions(organization_id,event_id,session_id,station_id,revision,opens_at,closes_at,enabled,operator_purpose_ids,validation_limit_per_minute,reason,actor_membership_id,staff_session_id,command_id)
  VALUES(p_org,p_event,p_session,target,version,opens,closes,(p_body->>'enabled')::boolean,requested_ids,(p_body->>'validationLimitPerMinute')::integer,btrim(p_body->>'reason'),p_actor,p_staff,p_command);
  v_receipt:=v_receipt||jsonb_build_object('stationId',target,'revision',version);
 WHEN 'device.enroll' THEN
  config:=eogp.assert_online_admission_station(p_org,p_event,p_session,(p_body->>'stationId')::uuid,false);
  IF config.revision IS DISTINCT FROM (p_body->>'expectedRevision')::integer OR p_generated_digest IS NULL OR p_generated_digest!~'^[a-f0-9]{64}$'
   OR jsonb_typeof(p_body->'label') IS DISTINCT FROM 'string' OR length(btrim(p_body->>'label')) NOT BETWEEN 2 AND 120 OR p_body->>'label'~'[[:cntrl:]]' THEN
   RAISE EXCEPTION 'exact station revision and bounded device enrollment required' USING ERRCODE='22023';END IF;
  expiry:=(p_body->>'expiresAt')::timestamptz;ceiling:=eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,false);
  IF expiry IS NULL OR NOT isfinite(expiry) OR expiry<=clock_timestamp() OR expiry>least(config.closes_at,ceiling) THEN
   RAISE EXCEPTION 'device expiry exceeds station or supporting authority' USING ERRCODE='22023';END IF;
  INSERT INTO eogp.admission_station_devices(organization_id,event_id,session_id,station_id,label,token_sha256,expires_at,created_by_membership_id,staff_session_id,command_id)
  VALUES(p_org,p_event,p_session,config.station_id,btrim(p_body->>'label'),p_generated_digest,expiry,p_actor,p_staff,p_command) RETURNING id INTO target;
  v_receipt:=v_receipt||jsonb_build_object('deviceId',target,'stationId',config.station_id,'expiresAt',eogp.online_admission_timestamp(expiry));
 WHEN 'device.revoke' THEN
  SELECT * INTO device FROM eogp.admission_station_devices WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND id=(p_body->>'deviceId')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'device unavailable' USING ERRCODE='42501';END IF;
  IF device.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'device already revoked' USING ERRCODE='55000';END IF;
  UPDATE eogp.admission_station_devices SET revoked_at=clock_timestamp(),revoked_by_membership_id=p_actor,revoked_command_id=p_command,revoke_reason=btrim(p_body->>'reason') WHERE organization_id=p_org AND id=device.id;
  v_receipt:=v_receipt||jsonb_build_object('deviceId',device.id,'stationId',device.station_id);
 WHEN 'lease.open' THEN
  IF jsonb_typeof(p_body->'durationSeconds') IS DISTINCT FROM 'number' OR p_body->>'durationSeconds' !~ '^[0-9]{1,3}$' OR (p_body->>'durationSeconds')::integer NOT BETWEEN 1 AND 900 THEN
   RAISE EXCEPTION 'explicit lease duration up to15 minutes required' USING ERRCODE='22023';END IF;
  config:=eogp.assert_online_admission_station(p_org,p_event,p_session,(p_body->>'stationId')::uuid,true);
  device:=eogp.assert_online_admission_device(p_org,p_event,p_session,config.station_id,(p_body->>'deviceId')::uuid,p_device_digest);
  SELECT * INTO previous_lease FROM eogp.admission_operator_leases WHERE organization_id=p_org AND device_id=device.id AND ended_at IS NULL AND expires_at>clock_timestamp() ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;
  IF previous_lease.id IS DISTINCT FROM (p_body->>'expectedPreviousLeaseId')::uuid THEN RAISE EXCEPTION 'review the current operator lease before changing it' USING ERRCODE='55000';END IF;
  ceiling:=eogp.admission_purpose_ceiling(p_org,p_actor,p_event,p_session,'arrive',(p_body->>'purposeId')::uuid);
  FOREACH support IN ARRAY ARRAY[config.actor_membership_id,device.created_by_membership_id] LOOP
   FOREACH code IN ARRAY ARRAY['event.manage','checkin.manage'] LOOP
    part:=eogp.admission_permission_ceiling(p_org,support,p_event,code);IF part IS NULL THEN RAISE EXCEPTION 'lease supporting authority unavailable' USING ERRCODE='42501';END IF;ceiling:=least(ceiling,part);
   END LOOP;
  END LOOP;
  IF previous_lease.id IS NOT NULL THEN UPDATE eogp.admission_operator_leases SET ended_at=clock_timestamp(),ended_command_id=p_command,ended_by_membership_id=p_actor WHERE organization_id=p_org AND id=previous_lease.id;END IF;
  now_at:=clock_timestamp();expiry:=least(now_at+make_interval(secs=>(p_body->>'durationSeconds')::integer),ceiling,device.expires_at,config.closes_at,session.ends_at,
   (SELECT expires_at FROM eogp.user_sessions WHERE id=p_staff));
  IF expiry<=now_at THEN RAISE EXCEPTION 'lease authority expired' USING ERRCODE='42501';END IF;
  INSERT INTO eogp.admission_operator_leases(organization_id,event_id,session_id,station_id,station_revision,device_id,purpose_id,source_hash,actor_membership_id,staff_session_id,command_id,opened_at,expires_at)
  VALUES(p_org,p_event,p_session,config.station_id,config.revision,device.id,(p_body->>'purposeId')::uuid,eogp.online_admission_lease_source(p_org,p_event,p_session,p_actor,(p_body->>'purposeId')::uuid,config.station_id,device.id),p_actor,p_staff,p_command,now_at,expiry) RETURNING id INTO target;
  v_receipt:=v_receipt||jsonb_build_object('leaseId',target,'stationId',config.station_id,'deviceId',device.id,'expiresAt',eogp.online_admission_timestamp(expiry));
 WHEN 'lease.end' THEN
  lease:=eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,(p_body->>'leaseId')::uuid,p_device_digest);
  UPDATE eogp.admission_operator_leases SET ended_at=clock_timestamp(),ended_command_id=p_command,ended_by_membership_id=p_actor WHERE organization_id=p_org AND id=lease.id;
  v_receipt:=v_receipt||jsonb_build_object('leaseId',lease.id,'stationId',lease.station_id);
 WHEN 'pass.issue','pass.replace','pass.revoke' THEN
  SELECT * INTO participant FROM eogp.event_participations WHERE organization_id=p_org AND event_id=p_event AND id=(p_body->>'participationId')::uuid FOR UPDATE;
  IF NOT FOUND OR(p_kind<>'pass.revoke' AND participant.status<>'eligible') THEN RAISE EXCEPTION 'eligible event participation required' USING ERRCODE='55000';END IF;
  SELECT * INTO credential FROM eogp.admission_credentials WHERE organization_id=p_org AND event_id=p_event AND participation_id=participant.id AND status='active' FOR UPDATE;
  old_id:=credential.id;
  IF old_id IS DISTINCT FROM (p_body->>'expectedCredentialId')::uuid OR(p_kind='pass.issue' AND old_id IS NOT NULL)
   OR(p_kind<>'pass.issue' AND old_id IS NULL) THEN RAISE EXCEPTION 'current active credential changed' USING ERRCODE='55000';END IF;
  IF old_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM eogp.admission_credential_details WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND credential_id=old_id) THEN
   RAISE EXCEPTION 'legacy or other-session credential requires its separate correction' USING ERRCODE='55000';END IF;
  IF old_id IS NOT NULL THEN UPDATE eogp.admission_credentials SET status='revoked',revoked_at=clock_timestamp() WHERE organization_id=p_org AND id=old_id;END IF;
  new_id:=NULL;
  IF p_kind<>'pass.revoke' THEN
   opens:=(p_body->>'validFrom')::timestamptz;expiry:=(p_body->>'expiresAt')::timestamptz;
   IF p_generated_digest IS NULL OR p_generated_digest!~'^[a-f0-9]{64}$' OR opens IS NULL OR expiry IS NULL
    OR NOT isfinite(opens) OR NOT isfinite(expiry) OR opens<session.starts_at OR expiry>session.ends_at
    OR expiry<=greatest(opens,clock_timestamp()) THEN RAISE EXCEPTION 'explicit pass validity within this session required' USING ERRCODE='22023';END IF;
   INSERT INTO eogp.admission_credentials(organization_id,event_id,participation_id,credential_kind,token_sha256,expires_at,issued_by_membership_id)
   VALUES(p_org,p_event,participant.id,'admission_qr',p_generated_digest,expiry,p_actor) RETURNING id INTO new_id;
   INSERT INTO eogp.admission_credential_details(organization_id,event_id,session_id,credential_id,valid_from,actor_membership_id,staff_session_id,command_id)
   VALUES(p_org,p_event,p_session,new_id,opens,p_actor,p_staff,p_command);
  END IF;
  INSERT INTO eogp.admission_credential_transitions(organization_id,event_id,session_id,actor_membership_id,staff_session_id,command_id,previous_credential_id,new_credential_id,reason)
  VALUES(p_org,p_event,p_session,p_actor,p_staff,p_command,old_id,new_id,btrim(p_body->>'reason'));
  v_receipt:=v_receipt||jsonb_build_object('credentialId',new_id,'previousCredentialId',old_id,'participationId',participant.id,'expiresAt',eogp.online_admission_timestamp(expiry));
 WHEN 'gate.arrive' THEN
  lease:=eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,(p_body->>'leaseId')::uuid,p_device_digest);
  SELECT * INTO review FROM eogp.admission_validation_reviews WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND id=(p_body->>'reviewId')::uuid
   AND actor_membership_id=p_actor AND staff_session_id=p_staff AND lease_id=lease.id FOR SHARE;
  IF NOT FOUND OR review.outcome='invalid' OR review.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'current exact admission review required' USING ERRCODE='55000';END IF;
  context:=eogp.online_admission_credential_context(p_org,p_event,p_session,review.credential_id,true);
  IF context IS NULL OR context->>'contextHash' IS DISTINCT FROM review.context_hash THEN RAISE EXCEPTION 'pass or eligibility changed; validate again' USING ERRCODE='55000';END IF;
  SELECT min(recorded_at) INTO first_at FROM eogp.attendance_records WHERE organization_id=p_org AND event_id=p_event AND session_id=p_session AND participation_id=(context->>'participationId')::uuid;
  disposition:=CASE WHEN first_at IS NULL THEN 'accepted' ELSE 'duplicate' END;
  INSERT INTO eogp.checkin_attempts(organization_id,event_id,session_id,station_id,admission_credential_id,outcome,idempotency_key,actor_membership_id,safe_result)
  VALUES(p_org,p_event,p_session,lease.station_id,review.credential_id,disposition,'arrival:'||p_actor::text||':'||p_command::text,p_actor,jsonb_build_object('disposition',disposition)) RETURNING id INTO attempt_id;
  IF disposition='accepted' THEN
   INSERT INTO eogp.attendance_records(organization_id,event_id,session_id,participation_id,checkin_attempt_id,attendance_action,attendance_state,actor_membership_id)
   VALUES(p_org,p_event,p_session,(context->>'participationId')::uuid,attempt_id,'arrived','present',p_actor) RETURNING id,recorded_at INTO attendance_id,first_at;
  END IF;
  INSERT INTO eogp.admission_arrival_effects(organization_id,event_id,session_id,actor_membership_id,staff_session_id,command_id,review_id,attempt_id,attendance_id,disposition)
  VALUES(p_org,p_event,p_session,p_actor,p_staff,p_command,review.id,attempt_id,attendance_id,disposition);
  v_receipt:=v_receipt||jsonb_build_object('attemptId',attempt_id,'attendanceId',attendance_id,'disposition',disposition,'firstArrivedAt',eogp.online_admission_timestamp(first_at));
 END CASE;
 UPDATE eogp.event_admission_commands SET receipt=v_receipt,finished_at=clock_timestamp()
 WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.admission.'||p_kind,'event_session',p_session,jsonb_build_object('commandId',p_command,'action',p_kind));
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.admission.changed.v1','event_session',p_session,jsonb_build_object('commandId',p_command,'action',p_kind),'online-admission:'||p_actor::text||':'||p_command::text);
 SET CONSTRAINTS ALL IMMEDIATE;
 -- New effects and cached command replies both require a final current-source
 -- check. Ending a lease intentionally invalidates that same lease.
 IF p_kind<>'lease.end' THEN PERFORM eogp.authorize_online_admission_command(p_org,p_actor,p_staff,p_event,p_session,p_kind,p_body,p_device_digest);
 ELSE PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);END IF;
 IF p_kind='gate.arrive' THEN
  context:=eogp.online_admission_credential_context(p_org,p_event,p_session,review.credential_id,true);
  IF context IS NULL OR context->>'contextHash' IS DISTINCT FROM review.context_hash OR review.expires_at<=clock_timestamp() THEN
   RAISE EXCEPTION 'admission review expired or changed during final effects' USING ERRCODE='55000';END IF;
  PERFORM eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,lease.id,p_device_digest);
 ELSIF p_kind='lease.open' THEN PERFORM eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,target,p_device_digest);
 ELSIF p_kind='device.enroll' AND expiry<=clock_timestamp() THEN RAISE EXCEPTION 'enrollment expired during effects' USING ERRCODE='55000';
 ELSIF p_kind='station.configure' AND closes<=clock_timestamp() THEN RAISE EXCEPTION 'station window expired during effects' USING ERRCODE='55000';
 ELSIF p_kind IN('pass.issue','pass.replace') THEN
  context:=eogp.online_admission_credential_context(p_org,p_event,p_session,new_id,false);
  IF context IS NULL OR expiry<=clock_timestamp() THEN RAISE EXCEPTION 'pass source expired or changed during effects' USING ERRCODE='55000';END IF;
 END IF;
 IF p_kind='station.configure' THEN
  FOREACH item IN ARRAY requested_ids LOOP IF eogp.online_gate_assignment_ceiling(p_org,p_event,p_session,item) IS NULL THEN
   RAISE EXCEPTION 'station operator qualification changed during effects' USING ERRCODE='42501';END IF;END LOOP;
 END IF;
 RETURN jsonb_build_object('receipt',v_receipt,'createdNow',true);
END;
$$;
REVOKE ALL ON FUNCTION eogp.execute_online_admission(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.guard_online_admission_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE command eogp.event_admission_commands;actor uuid;v_command_id uuid;allowed text[];
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'online admission history is retained' USING ERRCODE='55000';END IF;
 IF TG_TABLE_NAME='admission_station_devices' THEN
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL
   OR to_jsonb(NEW)-ARRAY['revoked_at','revoked_by_membership_id','revoked_command_id','revoke_reason'] IS DISTINCT FROM to_jsonb(OLD)-ARRAY['revoked_at','revoked_by_membership_id','revoked_command_id','revoke_reason'] THEN
   RAISE EXCEPTION 'registered device history is immutable' USING ERRCODE='55000';END IF;
  actor:=NEW.revoked_by_membership_id;v_command_id:=NEW.revoked_command_id;allowed:=ARRAY['device.revoke'];
 ELSIF TG_TABLE_NAME='admission_operator_leases' THEN
  IF OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL
   OR to_jsonb(NEW)-ARRAY['ended_at','ended_by_membership_id','ended_command_id'] IS DISTINCT FROM to_jsonb(OLD)-ARRAY['ended_at','ended_by_membership_id','ended_command_id'] THEN
   RAISE EXCEPTION 'operator lease history is immutable' USING ERRCODE='55000';END IF;
  actor:=NEW.ended_by_membership_id;v_command_id:=NEW.ended_command_id;allowed:=ARRAY['lease.open','lease.end'];
 ELSE RAISE EXCEPTION 'online admission history is immutable' USING ERRCODE='55000';END IF;
 SELECT * INTO command FROM eogp.event_admission_commands c WHERE c.organization_id=NEW.organization_id
  AND c.actor_membership_id=actor AND c.command_id=v_command_id AND c.kind=ANY(allowed) AND c.finished_at IS NULL;
 IF NOT FOUND OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM actor THEN
  RAISE EXCEPTION 'original online admission transition required' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;
$$;
DO $$ DECLARE table_name text;BEGIN
 FOREACH table_name IN ARRAY ARRAY['admission_station_revisions','admission_station_devices','admission_operator_leases','admission_credential_details','admission_credential_transitions','admission_validation_reviews','admission_arrival_effects'] LOOP
  EXECUTE format('CREATE TRIGGER online_admission_history_guard BEFORE UPDATE OR DELETE ON eogp.%I FOR EACH ROW EXECUTE FUNCTION eogp.guard_online_admission_history()',table_name);
 END LOOP;
END;$$;
REVOKE ALL ON FUNCTION eogp.guard_online_admission_history() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.guard_online_admission_credential()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM eogp.admission_credential_details WHERE organization_id=OLD.organization_id AND credential_id=OLD.id) THEN
  IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'issued admission credential is retained' USING ERRCODE='55000';END IF;
 IF OLD.status<>'active' OR NEW.status<>'revoked' OR NEW.revoked_at IS NULL OR NEW.revoked_at<OLD.issued_at
  OR to_jsonb(NEW)-ARRAY['status','revoked_at'] IS DISTINCT FROM to_jsonb(OLD)-ARRAY['status','revoked_at'] THEN
  RAISE EXCEPTION 'issued credential meaning is immutable' USING ERRCODE='55000';END IF;
 -- Preserve SQL28's canonical event-cancellation suppression exactly. It can
 -- revoke, never issue, change a digest, restore validity or erase attendance.
 IF EXISTS(SELECT 1 FROM eogp.events WHERE organization_id=OLD.organization_id AND id=OLD.event_id AND status='cancelled') THEN RETURN NEW;END IF;
 IF NOT EXISTS(SELECT 1 FROM eogp.event_admission_commands WHERE organization_id=OLD.organization_id AND event_id=OLD.event_id
  AND actor_membership_id=nullif(current_setting('app.actor_membership_id',true),'')::uuid AND finished_at IS NULL AND kind IN('pass.revoke','pass.replace')
  AND request->>'expectedCredentialId'=OLD.id::text AND request->>'participationId'=OLD.participation_id::text) THEN
  RAISE EXCEPTION 'explicit current credential transition required' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER online_admission_credential_guard BEFORE UPDATE OR DELETE ON eogp.admission_credentials
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_online_admission_credential();
REVOKE ALL ON FUNCTION eogp.guard_online_admission_credential() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.recover_online_admission(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,p_command uuid,p_kind text,p_body jsonb,p_device_digest text,p_fresh boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_admission_commands;normalized jsonb;actions text[];ceiling timestamptz;
 review eogp.admission_validation_reviews;context jsonb;lease eogp.admission_operator_leases;device eogp.admission_station_devices;
BEGIN
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 SELECT * INTO saved FROM eogp.event_admission_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command FOR SHARE;
 IF NOT FOUND OR saved.finished_at IS NULL OR saved.event_id IS DISTINCT FROM p_event OR saved.kind IS DISTINCT FROM p_kind THEN
  RAISE EXCEPTION 'original completed admission command required' USING ERRCODE='55000';END IF;
 normalized:=p_body;
 IF p_kind='purpose.assign' THEN
  PERFORM eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,p_body->>'purpose'='pass_issuer');
  SELECT array_agg(value ORDER BY value) INTO actions FROM jsonb_array_elements_text(p_body->'actions');
  IF p_body->>'purpose'='gate_operator' THEN actions:=ARRAY['validate','arrive'];END IF;
  normalized:=jsonb_build_object('membershipId',(p_body->>'membershipId')::uuid,'purpose',p_body->>'purpose','actions',to_jsonb(actions),
   'expiresAt',eogp.online_admission_timestamp((p_body->>'expiresAt')::timestamptz));
 ELSIF p_kind='purpose.revoke' THEN
  PERFORM eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,false);
  normalized:=jsonb_build_object('purposeId',(p_body->>'purposeId')::uuid,'reason',btrim(p_body->>'reason'));
 ELSE PERFORM eogp.authorize_online_admission_command(p_org,p_actor,p_staff,p_event,p_session,p_kind,p_body,p_device_digest);END IF;
 IF saved.request IS DISTINCT FROM normalized OR(p_kind<>'purpose.revoke' AND saved.session_id IS DISTINCT FROM p_session) THEN
  RAISE EXCEPTION 'admission recovery has another meaning' USING ERRCODE='23505';END IF;
 -- Flush deferred cache/effect checks before the final current-source checks.
 SET CONSTRAINTS ALL IMMEDIATE;
 IF p_fresh THEN
  IF saved.staff_session_id IS DISTINCT FROM p_staff THEN RAISE EXCEPTION 'original admission staff session required' USING ERRCODE='42501';END IF;
  IF p_kind='gate.arrive' THEN
   SELECT * INTO review FROM eogp.admission_validation_reviews WHERE organization_id=p_org AND id=(p_body->>'reviewId')::uuid AND actor_membership_id=p_actor AND staff_session_id=p_staff;
   context:=eogp.online_admission_credential_context(p_org,p_event,p_session,review.credential_id,true);
   IF review.expires_at<=clock_timestamp() OR context IS NULL OR context->>'contextHash' IS DISTINCT FROM review.context_hash THEN RAISE EXCEPTION 'admission review expired during commit' USING ERRCODE='55000';END IF;
   PERFORM eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,(p_body->>'leaseId')::uuid,p_device_digest);
  ELSIF p_kind='lease.open' THEN PERFORM eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,(saved.receipt->>'leaseId')::uuid,p_device_digest);
  ELSIF p_kind IN('pass.issue','pass.replace') THEN
   IF NOT EXISTS(SELECT 1 FROM eogp.admission_credentials WHERE organization_id=p_org AND id=(saved.receipt->>'credentialId')::uuid AND status='active' AND expires_at>clock_timestamp()) THEN RAISE EXCEPTION 'issued pass changed during commit' USING ERRCODE='55000';END IF;
   IF eogp.online_admission_credential_context(p_org,p_event,p_session,(saved.receipt->>'credentialId')::uuid,false) IS NULL THEN RAISE EXCEPTION 'issued pass eligibility changed during commit' USING ERRCODE='55000';END IF;
  ELSIF p_kind='device.enroll' THEN
   SELECT * INTO device FROM eogp.admission_station_devices WHERE organization_id=p_org AND id=(saved.receipt->>'deviceId')::uuid FOR SHARE;
   IF NOT FOUND OR device.revoked_at IS NOT NULL OR device.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'enrolled device changed during commit' USING ERRCODE='55000';END IF;
   PERFORM eogp.assert_online_admission_station(p_org,p_event,p_session,device.station_id,false);
  ELSIF p_kind='purpose.assign' THEN
   SELECT expires_at INTO ceiling FROM eogp.event_admission_purposes WHERE organization_id=p_org AND id=(saved.receipt->>'purposeId')::uuid AND revoked_at IS NULL;
   IF ceiling IS NULL OR ceiling<=clock_timestamp() THEN RAISE EXCEPTION 'assigned purpose expired during commit' USING ERRCODE='42501';END IF;
  END IF;
 END IF;
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 IF p_kind IN('purpose.assign','purpose.revoke') THEN
  PERFORM eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,p_kind='purpose.assign' AND p_body->>'purpose'='pass_issuer');
 ELSE
  PERFORM eogp.authorize_online_admission_command(p_org,p_actor,p_staff,p_event,p_session,p_kind,p_body,p_device_digest);
 END IF;
 IF p_kind='gate.arrive' THEN
  lease:=eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,(p_body->>'leaseId')::uuid,p_device_digest);
  IF p_fresh AND review.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'admission review expired after final checks' USING ERRCODE='55000';END IF;
 END IF;
 RETURN saved.receipt;
END;
$$;
REVOKE ALL ON FUNCTION eogp.recover_online_admission(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text,boolean) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

CREATE FUNCTION eogp.online_admission_workspace(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid DEFAULT NULL,p_session uuid DEFAULT NULL,p_device_digest text DEFAULT NULL,p_offset integer DEFAULT 0,p_gate_only boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE result jsonb;rows jsonb;stations jsonb;devices jsonb;purposes jsonb;members jsonb;roster jsonb;own_purposes jsonb;
 item jsonb;supervisor boolean;issuer boolean:=false;history jsonb;ceiling timestamptz;session eogp.event_sessions;
BEGIN
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid admission page' USING ERRCODE='22023';END IF;
 IF p_event IS NULL THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('eventId',e.id,'title',e.title,'status',e.status) ORDER BY e.updated_at DESC,e.id),'[]') INTO rows
  FROM(SELECT e.* FROM eogp.events e WHERE e.organization_id=p_org AND EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
    AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=e.id)) AND rp.permission_code='checkin.manage') ORDER BY e.updated_at DESC,e.id LIMIT 51 OFFSET p_offset)e;
  FOR item IN SELECT value FROM jsonb_array_elements(rows) LOOP PERFORM eogp.assert_event_command_permission(p_org,(item->>'eventId')::uuid,p_actor,'checkin.manage');END LOOP;
  result:=jsonb_build_object('events',CASE WHEN jsonb_array_length(rows)>50 THEN rows-50 ELSE rows END,'nextOffset',CASE WHEN jsonb_array_length(rows)>50 THEN p_offset+50 END);
 ELSIF p_session IS NULL THEN
  PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'checkin.manage');
  SELECT coalesce(jsonb_agg(jsonb_build_object('sessionId',id,'title',title,'status',status,'startsAt',eogp.online_admission_timestamp(starts_at),'endsAt',eogp.online_admission_timestamp(ends_at)) ORDER BY starts_at,id),'[]') INTO rows
   FROM(SELECT * FROM eogp.event_sessions WHERE organization_id=p_org AND event_id=p_event ORDER BY starts_at,id LIMIT 51 OFFSET p_offset)s;
  result:=jsonb_build_object('sessions',CASE WHEN jsonb_array_length(rows)>50 THEN rows-50 ELSE rows END,'nextOffset',CASE WHEN jsonb_array_length(rows)>50 THEN p_offset+50 END);
 ELSE
  session:=eogp.assert_online_admission_context(p_org,p_actor,p_staff,p_event,p_session,false);
  PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'checkin.manage');
  supervisor:=NOT p_gate_only AND eogp.admission_permission_ceiling(p_org,p_actor,p_event,'event.manage') IS NOT NULL;
  SELECT coalesce(jsonb_agg(jsonb_build_object('purposeId',d.id,'purpose',d.purpose,'actions',to_jsonb(d.actions),'expiresAt',eogp.online_admission_timestamp(d.expires_at)) ORDER BY d.created_at,d.id),'[]') INTO own_purposes
   FROM eogp.event_admission_purposes d WHERE d.organization_id=p_org AND d.event_id=p_event AND d.membership_id=p_actor
    AND(d.session_id IS NULL OR d.session_id=p_session) AND d.revoked_at IS NULL AND d.expires_at>clock_timestamp()
    AND(NOT p_gate_only OR d.purpose='gate_operator')
    AND EXISTS(SELECT 1 FROM unnest(d.actions) action WHERE eogp.admission_purpose_ceiling(p_org,p_actor,p_event,p_session,action,d.id) IS NOT NULL);
  issuer:=EXISTS(SELECT 1 FROM jsonb_array_elements(own_purposes) value WHERE value->>'purpose'='pass_issuer');
  SELECT coalesce(jsonb_agg(jsonb_build_object('stationId',s.id,'name',s.display_name,'revision',c.revision,'enabled',c.enabled,'opensAt',eogp.online_admission_timestamp(c.opens_at),
   'closesAt',eogp.online_admission_timestamp(c.closes_at),'validationLimitPerMinute',c.validation_limit_per_minute,'operatorPurposeIds',CASE WHEN supervisor THEN to_jsonb(c.operator_purpose_ids) ELSE
    (SELECT coalesce(jsonb_agg(value->>'purposeId'),'[]') FROM jsonb_array_elements(own_purposes) value WHERE (value->>'purposeId')::uuid=ANY(c.operator_purpose_ids)) END,
   'activeLeaseIds',CASE WHEN supervisor THEN(SELECT coalesce(jsonb_agg(id::text ORDER BY id),'[]') FROM eogp.admission_operator_leases l WHERE l.organization_id=p_org AND l.station_id=s.id AND l.ended_at IS NULL AND l.expires_at>clock_timestamp()) ELSE '[]'::jsonb END) ORDER BY s.display_name,s.id),'[]') INTO stations
   FROM eogp.checkin_stations s JOIN LATERAL(SELECT * FROM eogp.admission_station_revisions c WHERE c.organization_id=s.organization_id AND c.station_id=s.id ORDER BY revision DESC LIMIT 1)c ON true
   WHERE s.organization_id=p_org AND s.event_id=p_event AND s.session_id=p_session AND(supervisor OR EXISTS(SELECT 1 FROM jsonb_array_elements(own_purposes) value WHERE value->>'purpose'='gate_operator' AND(value->>'purposeId')::uuid=ANY(c.operator_purpose_ids)));
  SELECT coalesce(jsonb_agg(jsonb_build_object('deviceId',d.id,'stationId',d.station_id,'label',d.label,'expiresAt',eogp.online_admission_timestamp(d.expires_at),'revoked',d.revoked_at IS NOT NULL,
   'thisDevice',coalesce(d.token_sha256=p_device_digest,false),'previousLeaseId',(SELECT id FROM eogp.admission_operator_leases l WHERE l.organization_id=p_org AND l.device_id=d.id AND l.ended_at IS NULL AND l.expires_at>clock_timestamp() ORDER BY opened_at DESC LIMIT 1),
   'ownLease',(SELECT eogp.online_admission_lease_projection(p_org,p_actor,p_staff,p_event,p_session,l.id,p_device_digest) FROM eogp.admission_operator_leases l WHERE l.organization_id=p_org AND l.device_id=d.id AND l.actor_membership_id=p_actor AND l.staff_session_id=p_staff AND l.ended_at IS NULL AND l.expires_at>clock_timestamp() ORDER BY opened_at DESC LIMIT 1)) ORDER BY d.created_at,d.id),'[]') INTO devices
   FROM eogp.admission_station_devices d WHERE d.organization_id=p_org AND d.event_id=p_event AND d.session_id=p_session AND(supervisor OR d.token_sha256=p_device_digest);
  members:='[]';purposes:='[]';roster:='[]';
  IF supervisor THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('membershipId',m.id,'name',u.display_name,'canIssue',eogp.admission_permission_ceiling(p_org,m.id,p_event,'guest.read') IS NOT NULL) ORDER BY u.display_name,m.id),'[]') INTO members
    FROM(SELECT m.* FROM eogp.organization_memberships m WHERE m.organization_id=p_org AND m.id<>p_actor AND m.status='active'
     AND eogp.admission_permission_ceiling(p_org,m.id,p_event,'checkin.manage') IS NOT NULL ORDER BY m.id LIMIT 100)m JOIN eogp.users u ON u.id=m.user_id;
   SELECT coalesce(jsonb_agg(jsonb_build_object('purposeId',d.id,'membershipId',d.membership_id,'name',u.display_name,'purpose',d.purpose,'actions',to_jsonb(d.actions),
    'expiresAt',eogp.online_admission_timestamp(d.expires_at),'revoked',d.revoked_at IS NOT NULL) ORDER BY d.created_at,d.id),'[]') INTO purposes
    FROM eogp.event_admission_purposes d JOIN eogp.organization_memberships m ON m.organization_id=d.organization_id AND m.id=d.membership_id JOIN eogp.users u ON u.id=m.user_id
    WHERE d.organization_id=p_org AND d.event_id=p_event AND(d.session_id IS NULL OR d.session_id=p_session);
  END IF;
  IF issuer THEN
   PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'guest.read');
   SELECT coalesce(jsonb_agg(jsonb_build_object('participationId',p.id,'name',p.person_identity_snapshot->>'displayName','status',p.status,
    'activeCredentialId',a.id,'credentialKind',a.credential_kind,'supportedCredential',a.id IS NULL OR EXISTS(SELECT 1 FROM eogp.admission_credential_details x WHERE x.organization_id=p_org AND x.session_id=p_session AND x.credential_id=a.id),
    'expiresAt',eogp.online_admission_timestamp(a.expires_at)) ORDER BY p.id),'[]') INTO roster
    FROM(SELECT * FROM eogp.event_participations WHERE organization_id=p_org AND event_id=p_event ORDER BY id LIMIT 101 OFFSET p_offset)p
    LEFT JOIN eogp.admission_credentials a ON a.organization_id=p.organization_id AND a.event_id=p.event_id AND a.participation_id=p.id AND a.status='active';
  END IF;
  SELECT coalesce(jsonb_agg(h.receipt ORDER BY h.created_at DESC,h.command_id),'[]') INTO history FROM(
   SELECT c.receipt,c.created_at,c.command_id FROM eogp.event_admission_commands c WHERE c.organization_id=p_org AND c.event_id=p_event
    AND c.session_id=p_session AND c.actor_membership_id=p_actor AND c.finished_at IS NOT NULL AND(
     (supervisor AND c.kind IN('purpose.assign','purpose.revoke','station.configure','device.enroll','device.revoke'))
     OR(NOT p_gate_only AND issuer AND c.kind IN('pass.issue','pass.revoke','pass.replace')
      AND eogp.admission_purpose_ceiling(p_org,p_actor,p_event,p_session,split_part(c.kind,'.',2),(c.request->>'purposeId')::uuid) IS NOT NULL)
     OR(c.kind IN('gate.arrive','lease.open') AND EXISTS(SELECT 1 FROM eogp.admission_operator_leases l
      JOIN eogp.admission_station_devices d ON d.organization_id=l.organization_id AND d.id=l.device_id
      JOIN eogp.checkin_stations st ON st.organization_id=l.organization_id AND st.id=l.station_id
      JOIN LATERAL(SELECT * FROM eogp.admission_station_revisions sc WHERE sc.organization_id=l.organization_id AND sc.station_id=l.station_id ORDER BY revision DESC LIMIT 1) sc ON true
      WHERE l.organization_id=p_org AND l.id=(CASE WHEN c.kind='gate.arrive' THEN c.request->>'leaseId' ELSE c.receipt->>'leaseId' END)::uuid
       AND l.actor_membership_id=p_actor AND l.staff_session_id=p_staff AND l.ended_at IS NULL AND l.expires_at>clock_timestamp()
       AND d.token_sha256=p_device_digest AND d.revoked_at IS NULL AND d.expires_at>clock_timestamp()
       AND st.status='active' AND sc.enabled AND sc.revision=l.station_revision AND l.purpose_id=ANY(sc.operator_purpose_ids)
       AND sc.opens_at<=clock_timestamp() AND sc.closes_at>clock_timestamp()
       AND l.source_hash=eogp.online_admission_lease_source(p_org,p_event,p_session,p_actor,l.purpose_id,l.station_id,l.device_id)
       AND eogp.admission_purpose_ceiling(p_org,p_actor,p_event,p_session,'arrive',l.purpose_id) IS NOT NULL)))
   ORDER BY c.created_at DESC,c.command_id LIMIT 20)h;
  result:=jsonb_build_object('supervisor',supervisor,'canAssignIssuer',supervisor AND eogp.admission_permission_ceiling(p_org,p_actor,p_event,'guest.read') IS NOT NULL,'history',history,'ownPurposes',own_purposes,'purposes',purposes,'members',members,'stations',stations,'devices',devices,
   'guests',CASE WHEN jsonb_array_length(roster)>100 THEN roster-100 ELSE roster END,'nextGuestOffset',CASE WHEN jsonb_array_length(roster)>100 THEN p_offset+100 END,
   'session',jsonb_build_object('sessionId',session.id,'title',session.title,'startsAt',eogp.online_admission_timestamp(session.starts_at),'endsAt',eogp.online_admission_timestamp(session.ends_at),'timezoneName',session.timezone_name),
   'serverTime',eogp.online_admission_timestamp(clock_timestamp()),'privacyResetSeconds',30);
 END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id)
 VALUES(p_org,p_org,p_actor,'membership','event.admission.workspace_read',CASE WHEN p_event IS NULL THEN 'organization' ELSE 'event' END,coalesce(p_event,p_org));
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 IF p_event IS NOT NULL THEN
  PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'checkin.manage');
  ceiling:=eogp.admission_permission_ceiling(p_org,p_actor,p_event,'checkin.manage');
  IF supervisor THEN ceiling:=least(ceiling,eogp.assert_admission_supervisor(p_org,p_actor,p_staff,p_event,false));END IF;
  IF issuer THEN
   PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'guest.read');
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(own_purposes) duty(value) WHERE duty.value->>'purpose'='pass_issuer'
    AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(duty.value->'actions') action(code) WHERE eogp.admission_purpose_ceiling(p_org,p_actor,p_event,p_session,action.code,(duty.value->>'purposeId')::uuid) IS NOT NULL)) THEN
    RAISE EXCEPTION 'issuer purpose expired during workspace read' USING ERRCODE='42501';END IF;
  END IF;
  IF ceiling IS NULL OR ceiling<=clock_timestamp() THEN RAISE EXCEPTION 'admission workspace authority expired' USING ERRCODE='42501';END IF;
 ELSE FOR item IN SELECT value FROM jsonb_array_elements(rows) LOOP
  IF eogp.admission_permission_ceiling(p_org,p_actor,(item->>'eventId')::uuid,'checkin.manage') IS NULL THEN RAISE EXCEPTION 'admission event authority expired' USING ERRCODE='42501';END IF;
 END LOOP;END IF;
 IF history IS NOT NULL THEN
  FOR item IN SELECT value FROM jsonb_array_elements(history) LOOP
   IF item->>'action'='gate.arrive' THEN
    PERFORM eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,
     (SELECT (request->>'leaseId')::uuid FROM eogp.event_admission_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=(item->>'commandId')::uuid),p_device_digest);
   ELSIF item->>'action'='lease.open' THEN
    PERFORM eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,(item->>'leaseId')::uuid,p_device_digest);
   END IF;
  END LOOP;
 END IF;
 PERFORM eogp.assert_admission_staff_session(p_org,p_actor,p_staff);
 IF p_session IS NOT NULL THEN result:=jsonb_set(result,'{serverTime}',to_jsonb(eogp.online_admission_timestamp(clock_timestamp())));END IF;
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.online_admission_workspace(uuid,uuid,uuid,uuid,uuid,text,integer,boolean) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- Activation is a single bounded forward: canonical raw runtime access closes
-- alongside the six reviewed staff-session-bound entry points. No new codes.
REVOKE ALL ON eogp.admission_credentials,eogp.checkin_stations,eogp.checkin_attempts,eogp.attendance_records FROM eventor_runtime;
GRANT EXECUTE ON FUNCTION eogp.assign_admission_purpose(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text[],timestamptz),
 eogp.revoke_admission_purpose(uuid,uuid,uuid,uuid,uuid,uuid,text),
 eogp.execute_online_admission(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text,text),
 eogp.recover_online_admission(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text,boolean),
 eogp.validate_online_admission(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,text),
 eogp.online_admission_workspace(uuid,uuid,uuid,uuid,uuid,text,integer,boolean) TO eventor_runtime;


CREATE FUNCTION eogp.online_admission_lease_projection(p_org uuid,p_actor uuid,p_staff uuid,p_event uuid,p_session uuid,p_lease uuid,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE lease eogp.admission_operator_leases;
BEGIN
 lease:=eogp.assert_online_admission_lease(p_org,p_actor,p_staff,p_event,p_session,p_lease,p_digest);
 RETURN jsonb_build_object('leaseId',lease.id,'expiresAt',eogp.online_admission_timestamp(lease.expires_at),'purposeId',lease.purpose_id);
EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '55000' THEN RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION eogp.online_admission_lease_projection(uuid,uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- Lease provenance is limited to this event/session, its two required modules,
-- and actual operator/supporting assignments. No global authority inventory or
-- new permission is introduced. Locale/activity and unrelated devices do not
-- change this source; a changed operational basis requires explicit renewal.
CREATE FUNCTION eogp.online_admission_lease_source(p_org uuid,p_event uuid,p_session uuid,p_actor uuid,p_purpose uuid,p_station uuid,p_device uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET TimeZone='UTC' AS $$
DECLARE creators uuid[];members uuid[];basis jsonb;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'admission source organization mismatch' USING ERRCODE='42501';END IF;
 SELECT ARRAY[
  (SELECT created_by_membership_id FROM eogp.event_admission_purposes WHERE organization_id=p_org AND event_id=p_event AND id=p_purpose),
  (SELECT actor_membership_id FROM eogp.admission_station_revisions WHERE organization_id=p_org AND station_id=p_station ORDER BY revision DESC LIMIT 1),
  (SELECT created_by_membership_id FROM eogp.admission_station_devices WHERE organization_id=p_org AND id=p_device)] INTO creators;
 members:=array_append(creators,p_actor);
 basis:=jsonb_build_object(
  'event',(SELECT jsonb_build_object('id',id,'status',status,'scheduleRevision',current_revision,'detailsRevision',details_revision) FROM eogp.events WHERE organization_id=p_org AND id=p_event),
  'session',(SELECT jsonb_build_object('id',s.id,'status',s.status,'revision',s.details_revision,'startsAt',s.starts_at,'endsAt',s.ends_at,'timezoneName',s.timezone_name) FROM eogp.event_sessions s WHERE organization_id=p_org AND event_id=p_event AND id=p_session),
  'modules',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY capability_code),'[]') FROM eogp.event_capability_overrides c WHERE organization_id=p_org AND event_id=p_event AND capability_code IN('checkin','guest_registry')),
  'members',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'revision',m.access_revision,'status',m.status,'userStatus',u.status) ORDER BY m.id),'[]') FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=ANY(members)),
  'support',(SELECT coalesce(jsonb_agg(jsonb_build_object('grant',to_jsonb(g),'permission',rp.permission_code,'permissionGrantedAt',rp.granted_at) ORDER BY g.id,rp.permission_code),'[]')
   FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=ANY(members) AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
    AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event))
    AND(rp.permission_code='checkin.manage' OR(rp.permission_code='event.manage' AND g.membership_id=ANY(creators)))));
 RETURN encode(sha256(convert_to(basis::text,'UTF8')),'hex');
END;
$$;
REVOKE ALL ON FUNCTION eogp.online_admission_lease_source(uuid,uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- Private latest-window counter, not attendance or a second operational aggregate.
-- The reviewed station value is explicit: no deployment/default number is
-- inferred from illustrative design examples. Invalid and repeated committed
-- validations count too; rejected/rolled-back transactions confer no admission.
CREATE TABLE eogp.admission_validation_windows (
 organization_id uuid NOT NULL,device_id uuid NOT NULL,actor_membership_id uuid NOT NULL,
 window_started_at timestamptz NOT NULL,validation_count integer NOT NULL CHECK(validation_count>0),
 PRIMARY KEY(organization_id,device_id,actor_membership_id),
 FOREIGN KEY(organization_id,device_id) REFERENCES eogp.admission_station_devices(organization_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
ALTER TABLE eogp.admission_validation_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.admission_validation_windows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_admission_validation_windows ON eogp.admission_validation_windows
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.admission_validation_windows FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
