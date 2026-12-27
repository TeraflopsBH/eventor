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
