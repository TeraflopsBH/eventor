-- ADR0084: reviewed internal source approval and canonical event-owned plan copies.
-- No booking/inventory/module/allocation mutation or collaboration self-grant.


-- projection.sql
-- Preparation for forward267. Private projection construction only; no authority grant.
CREATE FUNCTION eogp.project_native_event_plan(p_native jsonb,p_capacity jsonb,p_layers uuid[])
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE doc jsonb; capacity jsonb; layers jsonb; objects jsonb; limits jsonb;
BEGIN
 doc:=eogp.validate_native_venue_document(p_native);
 -- Match the existing typed boundary's UUID/color normalization without changing
 -- source labels, measurements or order. The caller verifies the original graph.
 SELECT coalesce(jsonb_agg(value||jsonb_build_object('id',(value->>'id')::uuid::text) ORDER BY n),'[]'::jsonb) INTO layers
  FROM jsonb_array_elements(doc->'layers') WITH ORDINALITY source(value,n);
 SELECT coalesce(jsonb_agg(value||jsonb_build_object('id',(value->>'id')::uuid::text,'layerId',(value->>'layerId')::uuid::text,
  'parentId',(value->>'parentId')::uuid::text,'color',lower(value->>'color')) ORDER BY n),'[]'::jsonb) INTO objects
  FROM jsonb_array_elements(doc->'objects') WITH ORDINALITY source(value,n);
 doc:=jsonb_set(jsonb_set(doc,'{layers}',layers),'{objects}',objects);
 capacity:=eogp.validate_venue_capacity_document(p_capacity,doc);
 IF p_layers IS NULL OR cardinality(p_layers)>16
  OR EXISTS(SELECT 1 FROM unnest(p_layers) id WHERE id IS NULL)
  OR (SELECT count(DISTINCT id) FROM unnest(p_layers) id)<>cardinality(p_layers) THEN
  RAISE EXCEPTION 'bounded unique explicit native layers required' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_layers) id WHERE NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(doc->'layers') source WHERE (source->>'id')::uuid=id)) THEN
  RAISE EXCEPTION 'selected layer is not in the exact native source' USING ERRCODE='22023';END IF;
 IF cardinality(p_layers)=0 THEN
  RETURN jsonb_build_object('schemaVersion',1,'document',NULL,
   'capacity',jsonb_build_object('overallCapacity',capacity->'overallCapacity','limits','[]'::jsonb));
 END IF;
 SELECT coalesce(jsonb_agg(value ORDER BY n),'[]'::jsonb) INTO layers
  FROM jsonb_array_elements(doc->'layers') WITH ORDINALITY source(value,n)
  WHERE (value->>'id')::uuid=ANY(p_layers);
 SELECT coalesce(jsonb_agg(value ORDER BY n),'[]'::jsonb) INTO objects
  FROM jsonb_array_elements(doc->'objects') WITH ORDINALITY source(value,n)
  WHERE (value->>'layerId')::uuid=ANY(p_layers);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(objects) child
  WHERE child->>'parentId' IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM jsonb_array_elements(objects) parent WHERE (parent->>'id')::uuid=(child->>'parentId')::uuid)) THEN
  RAISE EXCEPTION 'review the missing native parent layer explicitly' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(value ORDER BY n),'[]'::jsonb) INTO limits
  FROM jsonb_array_elements(capacity->'limits') WITH ORDINALITY approved(value,n)
  WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(objects) copied WHERE (copied->>'id')::uuid=(approved.value->>'objectId')::uuid);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(limits) child
  WHERE child->>'includedInObjectId' IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM jsonb_array_elements(limits) parent WHERE (parent->>'objectId')::uuid=(child->>'includedInObjectId')::uuid)) THEN
  RAISE EXCEPTION 'review the enclosing capacity layer explicitly' USING ERRCODE='22023';END IF;
 RETURN jsonb_build_object('schemaVersion',1,
  'document',jsonb_build_object('schemaVersion',1,'viewBox',doc->'viewBox','calibration',doc->'calibration','layers',layers,'objects',objects),
  'capacity',jsonb_build_object('overallCapacity',capacity->'overallCapacity','limits',limits));
END;
$$;
REVOKE ALL ON FUNCTION eogp.project_native_event_plan(jsonb,jsonb,uuid[]) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- actor.sql
-- Private actual-session envelope for event-owned plan reads/commands.
-- Source-scoped venue authority remains a separate requirement for adoption.
CREATE FUNCTION eogp.assert_native_event_plan_actor(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF p_org IS NULL OR p_actor IS NULL OR p_staff_session IS NULL OR p_event IS NULL
  OR eogp.current_organization_id() IS DISTINCT FROM p_org
  OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN
  RAISE EXCEPTION 'actual event planning actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
  ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_staff_session AND s.organization_id=p_org AND s.membership_id=p_actor
   AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
   AND m.status='active' AND u.status='active' AND o.status='active'
  FOR SHARE OF m,u FOR NO KEY UPDATE OF o;
 IF NOT FOUND THEN RAISE EXCEPTION 'active event planning session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_staff_session AND organization_id=p_org AND membership_id=p_actor
  AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active event planning session required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_event_command_permission(p_org,p_event,p_actor,'event.manage');
 -- Re-evaluate clocks after grant/session row waits in the existing helper.
 IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp
  ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL
   AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND rp.permission_code='event.manage'
   AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event)))
  OR NOT EXISTS(SELECT 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m
   ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
   JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
   WHERE s.id=p_staff_session AND s.organization_id=p_org AND s.membership_id=p_actor
    AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
    AND m.status='active' AND u.status='active' AND o.status='active') THEN
  RAISE EXCEPTION 'current scoped event planning authority required' USING ERRCODE='42501';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_native_event_plan_actor(uuid,uuid,uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- target.sql
-- Current target context for exact review. No event/module mutation.
CREATE FUNCTION eogp.read_native_event_plan_target(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_write boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE event_row eogp.events; session_row eogp.event_sessions; schedule_row eogp.event_schedule_revisions;
 modules jsonb; guest_registry boolean; result jsonb;
BEGIN
 IF p_write IS NULL THEN RAISE EXCEPTION 'explicit planning context required' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,p_event);
 SELECT * INTO event_row FROM eogp.events WHERE organization_id=p_org AND id=p_event FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'event planning target unavailable' USING ERRCODE='P0002';END IF;
 SELECT * INTO session_row FROM eogp.event_sessions
  WHERE organization_id=p_org AND event_id=p_event AND id=p_event_session FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'event planning session unavailable' USING ERRCODE='P0002';END IF;
 IF p_write AND(event_row.status NOT IN('draft','planned') OR session_row.status<>'planned') THEN
  RAISE EXCEPTION 'planning adoption requires a planned session on a draft or planned event' USING ERRCODE='55000';END IF;
 SELECT * INTO schedule_row FROM eogp.event_schedule_revisions
  WHERE organization_id=p_org AND event_id=p_event AND revision_number=event_row.current_revision FOR SHARE;
 IF NOT FOUND AND p_write THEN RAISE EXCEPTION 'current event schedule unavailable for review' USING ERRCODE='P2671';END IF;
 PERFORM 1 FROM eogp.event_capability_sets WHERE organization_id=p_org AND event_id=p_event FOR SHARE;
 PERFORM 1 FROM eogp.event_capability_revisions r JOIN eogp.event_capability_sets s
  ON s.organization_id=r.organization_id AND s.id=r.capability_set_id
  WHERE s.organization_id=p_org AND s.event_id=p_event FOR SHARE OF r;
 PERFORM 1 FROM eogp.event_capability_overrides WHERE organization_id=p_org AND event_id=p_event FOR SHARE;
 modules:=jsonb_build_object(
  'sets',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'revision',current_revision_number) ORDER BY id),'[]'::jsonb)
   FROM eogp.event_capability_sets WHERE organization_id=p_org AND event_id=p_event),
  'revisions',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'setId',r.capability_set_id,'revision',r.revision_number,'state',r.state,'capabilities',r.capabilities) ORDER BY r.id),'[]'::jsonb)
   FROM eogp.event_capability_revisions r JOIN eogp.event_capability_sets s ON s.organization_id=r.organization_id AND s.id=r.capability_set_id
   WHERE s.organization_id=p_org AND s.event_id=p_event),
  'overrides',(SELECT coalesce(jsonb_agg(jsonb_build_object('code',capability_code,'enabled',enabled) ORDER BY capability_code),'[]'::jsonb)
   FROM eogp.event_capability_overrides WHERE organization_id=p_org AND event_id=p_event));
 SELECT enabled INTO guest_registry FROM eogp.event_capability_overrides
  WHERE organization_id=p_org AND event_id=p_event AND capability_code='guest_registry';
 result:=jsonb_build_object('eventId',event_row.id,'eventCode',event_row.event_code,'eventTitle',event_row.title,'eventStatus',event_row.status,
  'eventDetailsRevision',event_row.details_revision,'scheduleRevision',event_row.current_revision,'scheduleRevisionId',schedule_row.id,
  'eventStartsAt',schedule_row.starts_at,'eventEndsAt',schedule_row.ends_at,'eventTimezoneName',event_row.timezone_name,
  'sessionId',session_row.id,'sessionCode',session_row.code,'sessionTitle',session_row.title,'sessionStatus',session_row.status,
  'sessionDetailsRevision',session_row.details_revision,'sessionStartsAt',session_row.starts_at,'sessionEndsAt',session_row.ends_at,
  'sessionTimezoneName',session_row.timezone_name,'guestRegistryEnabled',coalesce(guest_registry,false),
  'capabilitiesHash',encode(sha256(convert_to(modules::text,'UTF8')),'hex'));
 PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,p_event);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION eogp.read_native_event_plan_target(uuid,uuid,uuid,uuid,uuid,boolean) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- provenance.sql
-- Forward267. Existing snapshots own geometry; these rows retain authority/review.
CREATE TABLE eogp.event_native_plan_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
 event_id uuid NOT NULL, session_id uuid NOT NULL, plan_version integer NOT NULL CHECK(plan_version>0), previous_approval_id uuid,
 venue_id uuid NOT NULL, space_id uuid NOT NULL, source_revision_id uuid NOT NULL, capacity_confirmation_id uuid NOT NULL,
 source_content_sha256 text NOT NULL CHECK(source_content_sha256 ~ '^[a-f0-9]{64}$'),
 capacity_sha256 text NOT NULL CHECK(capacity_sha256 ~ '^[a-f0-9]{64}$'),
 layer_ids uuid[] NOT NULL CHECK(cardinality(layer_ids)<=16 AND array_position(layer_ids,NULL) IS NULL),
 allocation_mode text NOT NULL CHECK(allocation_mode IN('zone','precise_position','capacity_pool')),
 proposal_sha256 text NOT NULL CHECK(proposal_sha256 ~ '^[a-f0-9]{64}$'), review_id uuid NOT NULL,
 share_id uuid NOT NULL, snapshot_id uuid NOT NULL, binding_id uuid NOT NULL,
 approved_by_membership_id uuid NOT NULL, reviewer_name_snapshot text NOT NULL, approval_staff_session_id uuid NOT NULL,
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(), sealed_at timestamptz,
 command_id uuid NOT NULL, request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 withdrawn_at timestamptz, withdrawn_by_membership_id uuid, withdrawal_staff_session_id uuid, withdrawal_command_id uuid,
 withdrawal_request_hash text CHECK(withdrawal_request_hash ~ '^[a-f0-9]{64}$'),
 withdrawal_reason text CHECK(length(btrim(withdrawal_reason)) BETWEEN 2 AND 2000 AND withdrawal_reason !~ '[[:cntrl:]]'),
 withdrawal_receipt jsonb CHECK(jsonb_typeof(withdrawal_receipt)='object'),
 UNIQUE(organization_id,id), UNIQUE(organization_id,event_id,session_id,id), UNIQUE(organization_id,event_id,session_id,plan_version),
 UNIQUE(organization_id,share_id), UNIQUE(organization_id,snapshot_id), UNIQUE(organization_id,binding_id),
 UNIQUE(organization_id,command_id), UNIQUE(organization_id,withdrawal_command_id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,event_id,session_id,previous_approval_id) REFERENCES eogp.event_native_plan_approvals(organization_id,event_id,session_id,id),
 FOREIGN KEY(organization_id,venue_id,space_id) REFERENCES eogp.venue_spaces(organization_id,venue_id,id),
 FOREIGN KEY(organization_id,space_id,source_revision_id) REFERENCES eogp.venue_space_revisions(organization_id,venue_space_id,id),
 FOREIGN KEY(organization_id,source_revision_id,capacity_confirmation_id) REFERENCES eogp.venue_capacity_confirmations(organization_id,revision_id,id),
 FOREIGN KEY(organization_id,approved_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,withdrawn_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 CHECK((plan_version=1)=(previous_approval_id IS NULL)),
 CHECK(sealed_at IS NULL OR sealed_at>=approved_at),
 CHECK(num_nonnulls(withdrawn_at,withdrawn_by_membership_id,withdrawal_staff_session_id,withdrawal_command_id,withdrawal_request_hash,withdrawal_reason,withdrawal_receipt) IN(0,7)),
 CHECK(withdrawn_at IS NULL OR(sealed_at IS NOT NULL AND withdrawn_at>=sealed_at))
);
CREATE TABLE eogp.event_native_plan_reviews (
 organization_id uuid NOT NULL, event_id uuid NOT NULL, session_id uuid NOT NULL,
 staff_session_id uuid NOT NULL REFERENCES eogp.user_sessions(id) ON DELETE CASCADE,
 actor_membership_id uuid NOT NULL, review_id uuid NOT NULL DEFAULT gen_random_uuid(), expected_approval_id uuid,
 proposal jsonb NOT NULL CHECK(jsonb_typeof(proposal)='object'), proposal_sha256 text NOT NULL CHECK(proposal_sha256 ~ '^[a-f0-9]{64}$'),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'), reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,event_id,session_id,staff_session_id), UNIQUE(organization_id,review_id),
 FOREIGN KEY(organization_id,event_id,session_id) REFERENCES eogp.event_sessions(organization_id,event_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,event_id,session_id,expected_approval_id) REFERENCES eogp.event_native_plan_approvals(organization_id,event_id,session_id,id)
);
ALTER TABLE eogp.event_native_plan_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_native_plan_approvals FORCE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_native_plan_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE eogp.event_native_plan_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_native_plan_approval ON eogp.event_native_plan_approvals
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
CREATE POLICY tenant_native_plan_review ON eogp.event_native_plan_reviews
 USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id());
REVOKE ALL ON eogp.event_native_plan_approvals,eogp.event_native_plan_reviews FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
CREATE FUNCTION eogp.guard_native_event_plan_approval()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'native event planning history is retained' USING ERRCODE='55000';END IF;
 IF OLD.sealed_at IS NULL AND NEW.sealed_at IS NOT NULL AND
  (to_jsonb(NEW)-'sealed_at') IS NOT DISTINCT FROM(to_jsonb(OLD)-'sealed_at') THEN RETURN NEW;END IF;
 IF OLD.sealed_at IS NOT NULL AND OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL AND
  (to_jsonb(NEW)-ARRAY['withdrawn_at','withdrawn_by_membership_id','withdrawal_staff_session_id','withdrawal_command_id','withdrawal_request_hash','withdrawal_reason','withdrawal_receipt'])
   IS NOT DISTINCT FROM(to_jsonb(OLD)-ARRAY['withdrawn_at','withdrawn_by_membership_id','withdrawal_staff_session_id','withdrawal_command_id','withdrawal_request_hash','withdrawal_reason','withdrawal_receipt']) THEN RETURN NEW;END IF;
 RAISE EXCEPTION 'native approval facts are immutable except sealing and attributed one-way withdrawal' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER native_event_plan_approval_history BEFORE UPDATE OR DELETE ON eogp.event_native_plan_approvals
 FOR EACH ROW EXECUTE FUNCTION eogp.guard_native_event_plan_approval();
CREATE FUNCTION eogp.require_native_event_plan_sealed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM eogp.event_native_plan_approvals WHERE organization_id=NEW.organization_id AND id=NEW.id AND sealed_at IS NOT NULL) THEN
  RAISE EXCEPTION 'native event planning copy must be sealed in its creating transaction' USING ERRCODE='P2671';END IF;
 PERFORM eogp.assert_native_event_plan_graph(NEW.organization_id,NEW.id);
 RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER native_event_plan_sealed AFTER INSERT OR UPDATE ON eogp.event_native_plan_approvals
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.require_native_event_plan_sealed();
REVOKE ALL ON FUNCTION eogp.guard_native_event_plan_approval(),eogp.require_native_event_plan_sealed()
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;

-- The old grant mode remains cross-organization. No collaboration self-grant is added.
DO $constraint$
DECLARE names text[];
BEGIN
 SELECT array_agg(conname ORDER BY conname) INTO names FROM pg_constraint
  WHERE conrelid='eogp.venue_snapshot_shares'::regclass AND contype='c'
   AND pg_get_constraintdef(oid)='CHECK ((organization_id <> event_owner_organization_id))';
 IF cardinality(names) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'unexpected original venue-share ownership constraint';END IF;
 EXECUTE format('ALTER TABLE eogp.venue_snapshot_shares DROP CONSTRAINT %I',names[1]);
END;
$constraint$;
ALTER TABLE eogp.venue_snapshot_shares ALTER COLUMN collaboration_grant_id DROP NOT NULL;
ALTER TABLE eogp.venue_snapshot_shares ADD COLUMN native_approval_id uuid,
 ADD CONSTRAINT venue_share_native_approval_fk FOREIGN KEY(organization_id,native_approval_id)
  REFERENCES eogp.event_native_plan_approvals(organization_id,id),
 ADD CONSTRAINT venue_share_exclusive_authority CHECK(
  (organization_id<>event_owner_organization_id AND collaboration_grant_id IS NOT NULL AND native_approval_id IS NULL)
  OR(organization_id=event_owner_organization_id AND collaboration_grant_id IS NULL AND native_approval_id IS NOT NULL));


-- proposal.sql
-- Private current-fact construction. Callers separately enforce the current-pin CAS.
-- p_expected is a recorded choice; it is never a client-supplied authority bypass.
CREATE FUNCTION eogp.build_native_event_plan_proposal(
 p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,
 p_revision uuid,p_capacity uuid,p_layers uuid[],p_mode text,p_expected uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE target jsonb; source jsonb; capacity_row eogp.venue_capacity_confirmations; capacity_doc jsonb;
 projection jsonb; layer_links jsonb; object_links jsonb; selected_layers jsonb;
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN('zone','precise_position','capacity_pool') THEN
  RAISE EXCEPTION 'select an existing allocation mode explicitly' USING ERRCODE='22023';END IF;
 target:=eogp.read_native_event_plan_target(p_org,p_actor,p_staff_session,p_event,p_event_session,true);
 IF EXISTS(SELECT 1 FROM eogp.event_session_spaces b WHERE b.organization_id=p_org AND b.event_id=p_event AND b.session_id=p_event_session
  AND NOT EXISTS(SELECT 1 FROM eogp.event_native_plan_approvals a WHERE a.organization_id=b.organization_id
   AND a.event_id=b.event_id AND a.session_id=b.session_id AND a.binding_id=b.id)) THEN
  RAISE EXCEPTION 'existing unrelated planning bindings require a separate reviewed correction' USING ERRCODE='P2671';END IF;
 -- Serialize changes to already-existing allocation facts before inspecting
 -- them. Event/session locks also serialize new rows through their parent FKs.
 PERFORM 1 FROM eogp.event_allocation_revisions WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session ORDER BY id FOR UPDATE;
 PERFORM 1 FROM eogp.event_allocation_runs WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session ORDER BY id FOR UPDATE;
 PERFORM 1 FROM eogp.event_allocation_locks WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM eogp.event_allocation_revisions WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session
  AND state NOT IN('superseded','withdrawn'))
  OR EXISTS(SELECT 1 FROM eogp.event_allocation_runs WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND status IN('queued','running'))
  OR EXISTS(SELECT 1 FROM eogp.event_allocation_locks WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND released_at IS NULL) THEN
  RAISE EXCEPTION 'active allocation must be resolved before replacing a planning pin' USING ERRCODE='55000';END IF;
 source:=eogp.read_venue_capacity_source(p_org,p_actor,p_staff_session,p_revision,true,true);
 SELECT * INTO capacity_row FROM eogp.venue_capacity_confirmations
  WHERE organization_id=p_org AND revision_id=p_revision ORDER BY capacity_version DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND OR capacity_row.id IS DISTINCT FROM p_capacity THEN
  RAISE EXCEPTION 'review the current explicit capacity for this exact source' USING ERRCODE='P2671';END IF;
 capacity_doc:=eogp.validate_venue_capacity_document(capacity_row.capacity_document,source->'document');
 IF capacity_row.source_content_sha256 IS DISTINCT FROM source->>'sourceHash'
  OR capacity_row.capacity_sha256 IS DISTINCT FROM encode(sha256(convert_to(capacity_doc::text,'UTF8')),'hex') THEN
  RAISE EXCEPTION 'exact capacity provenance changed' USING ERRCODE='P2671';END IF;
 projection:=eogp.project_native_event_plan(source->'document',capacity_doc,p_layers);
 SELECT coalesce(jsonb_agg(value->'id' ORDER BY n),'[]'::jsonb) INTO selected_layers
  FROM jsonb_array_elements(coalesce(projection->'document'->'layers','[]'::jsonb)) WITH ORDINALITY selected(value,n);
 SELECT coalesce(jsonb_agg(jsonb_build_object('nativeId',(selected.value->>'id')::uuid,'sourceLayerId',l.id) ORDER BY selected.n),'[]'::jsonb)
  INTO layer_links FROM jsonb_array_elements(coalesce(projection->'document'->'layers','[]'::jsonb)) WITH ORDINALITY selected(value,n)
  JOIN eogp.spatial_layers l ON l.organization_id=p_org AND l.venue_space_revision_id=p_revision AND lower(l.code)=selected.value->>'id';
 SELECT coalesce(jsonb_agg(jsonb_build_object('nativeId',(selected.value->>'id')::uuid,'sourceObjectId',o.id,'sourceLayerId',l.id) ORDER BY selected.n),'[]'::jsonb)
  INTO object_links FROM jsonb_array_elements(coalesce(projection->'document'->'objects','[]'::jsonb)) WITH ORDINALITY selected(value,n)
  JOIN eogp.spatial_layers l ON l.organization_id=p_org AND l.venue_space_revision_id=p_revision AND lower(l.code)=selected.value->>'layerId'
  JOIN eogp.spatial_objects o ON o.organization_id=l.organization_id AND o.layer_id=l.id AND lower(o.stable_code)=selected.value->>'id';
 IF jsonb_array_length(layer_links)<>jsonb_array_length(coalesce(projection->'document'->'layers','[]'::jsonb))
  OR jsonb_array_length(object_links)<>jsonb_array_length(coalesce(projection->'document'->'objects','[]'::jsonb)) THEN
  RAISE EXCEPTION 'selected native source mapping changed' USING ERRCODE='P2671';END IF;
 PERFORM eogp.assert_native_event_plan_authority(p_org,p_actor,p_staff_session,p_event,(source->>'venueId')::uuid,(source->>'spaceId')::uuid);
 RETURN jsonb_build_object('schemaVersion',1,'target',target,'expectedApprovalId',p_expected,'allocationMode',p_mode,'layerIds',selected_layers,
  'source',jsonb_build_object('venueId',source->'venueId','spaceId',source->'spaceId','revisionId',p_revision,
   'sourceHash',source->'sourceHash','venueName',source->'venueName','spaceName',source->'spaceName',
   'capacityConfirmationId',capacity_row.id,'capacityHash',capacity_row.capacity_sha256,
   'capacityConfirmedAt',capacity_row.confirmed_at,'capacityConfirmedByName',capacity_row.reviewer_name_snapshot),
  'projection',projection,'sourceLinks',jsonb_build_object('layers',layer_links,'objects',object_links));
END;
$$;
REVOKE ALL ON FUNCTION eogp.build_native_event_plan_proposal(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],text,uuid)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- graph.sql
-- Verify the retained event-owned copy independently of later provider changes.
CREATE FUNCTION eogp.assert_native_event_plan_graph(p_org uuid,p_approval uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_native_plan_approvals; share eogp.venue_snapshot_shares; snapshot eogp.event_venue_snapshots;
 proposal jsonb; layers jsonb; objects jsonb; layer_links jsonb; object_links jsonb; expected_layers jsonb;
 item jsonb; link jsonb; matches integer;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'event planning tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND id=p_approval;
 IF NOT FOUND THEN RAISE EXCEPTION 'native approval unavailable' USING ERRCODE='P2671';END IF;
 SELECT * INTO snapshot FROM eogp.event_venue_snapshots WHERE organization_id=p_org AND id=saved.snapshot_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'approved event copy missing' USING ERRCODE='P2671';END IF;
 proposal:=snapshot.snapshot_content->'proposal';
 IF jsonb_typeof(proposal) IS DISTINCT FROM 'object'
  OR snapshot.snapshot_content IS DISTINCT FROM jsonb_build_object('schemaVersion',1,'kind','native-event-plan','approvalId',saved.id,'proposal',proposal)
  OR encode(sha256(convert_to(proposal::text,'UTF8')),'hex') IS DISTINCT FROM saved.proposal_sha256
  OR snapshot.event_id<>saved.event_id OR snapshot.share_owner_organization_id<>p_org OR snapshot.snapshot_share_id<>saved.share_id
  OR snapshot.source_organization_id<>p_org OR snapshot.source_space_revision_id<>saved.source_revision_id
  OR snapshot.source_content_sha256<>saved.source_content_sha256 OR snapshot.created_by_membership_id<>saved.approved_by_membership_id
  OR snapshot.copied_at<>saved.approved_at THEN RAISE EXCEPTION 'approved event copy changed' USING ERRCODE='P2671';END IF;
 IF proposal->'source'->>'venueId' IS DISTINCT FROM saved.venue_id::text
  OR proposal->'source'->>'spaceId' IS DISTINCT FROM saved.space_id::text
  OR proposal->'source'->>'revisionId' IS DISTINCT FROM saved.source_revision_id::text
  OR proposal->'source'->>'sourceHash' IS DISTINCT FROM saved.source_content_sha256
  OR proposal->'source'->>'capacityConfirmationId' IS DISTINCT FROM saved.capacity_confirmation_id::text
  OR proposal->'source'->>'capacityHash' IS DISTINCT FROM saved.capacity_sha256
  OR proposal->'target'->>'eventId' IS DISTINCT FROM saved.event_id::text
  OR proposal->'target'->>'sessionId' IS DISTINCT FROM saved.session_id::text
  OR proposal->>'expectedApprovalId' IS DISTINCT FROM saved.previous_approval_id::text
  OR proposal->>'allocationMode' IS DISTINCT FROM saved.allocation_mode
  OR proposal->'layerIds' IS DISTINCT FROM to_jsonb(saved.layer_ids) THEN RAISE EXCEPTION 'approval provenance changed' USING ERRCODE='P2671';END IF;
 layers:=coalesce(proposal->'projection'->'document'->'layers','[]'::jsonb);
 objects:=coalesce(proposal->'projection'->'document'->'objects','[]'::jsonb);
 layer_links:=proposal->'sourceLinks'->'layers';object_links:=proposal->'sourceLinks'->'objects';
 IF jsonb_typeof(layer_links) IS DISTINCT FROM 'array' OR jsonb_typeof(object_links) IS DISTINCT FROM 'array'
  OR jsonb_array_length(layer_links)<>jsonb_array_length(layers) OR jsonb_array_length(object_links)<>jsonb_array_length(objects)
  OR (SELECT count(DISTINCT value->>'nativeId') FROM jsonb_array_elements(layer_links))<>jsonb_array_length(layers)
  OR (SELECT count(DISTINCT value->>'sourceLayerId') FROM jsonb_array_elements(layer_links))<>jsonb_array_length(layers)
  OR (SELECT count(DISTINCT value->>'nativeId') FROM jsonb_array_elements(object_links))<>jsonb_array_length(objects)
  OR (SELECT count(DISTINCT value->>'sourceObjectId') FROM jsonb_array_elements(object_links))<>jsonb_array_length(objects) THEN
  RAISE EXCEPTION 'approved source links changed' USING ERRCODE='P2671';END IF;
 SELECT coalesce(jsonb_agg(value->'sourceLayerId' ORDER BY n),'[]'::jsonb) INTO expected_layers
  FROM jsonb_array_elements(layer_links) WITH ORDINALITY links(value,n);
 SELECT * INTO share FROM eogp.venue_snapshot_shares WHERE organization_id=p_org AND id=saved.share_id;
 IF NOT FOUND OR share.native_approval_id IS DISTINCT FROM saved.id OR share.event_owner_organization_id<>p_org
  OR share.event_id<>saved.event_id OR share.venue_space_revision_id<>saved.source_revision_id OR share.collaboration_grant_id IS NOT NULL
  OR share.approved_layers<>expected_layers OR share.approved_resources<>'[]'::jsonb OR share.source_content_sha256<>saved.source_content_sha256
  OR share.expires_at IS NOT NULL OR share.approved_by_membership_id<>saved.approved_by_membership_id OR share.approved_at<>saved.approved_at THEN
  RAISE EXCEPTION 'internal source approval changed' USING ERRCODE='P2671';END IF;
 IF saved.withdrawn_at IS NULL THEN
  IF share.status<>'active' OR share.status_changed_by_membership_id IS NOT NULL OR share.status_change_reason_code IS NOT NULL THEN
   RAISE EXCEPTION 'internal source approval status changed' USING ERRCODE='P2671';END IF;
 ELSE
  IF share.status<>'revoked' OR share.status_changed_by_membership_id IS DISTINCT FROM saved.withdrawn_by_membership_id
   OR share.status_change_reason_code IS DISTINCT FROM 'staff_withdrawal' THEN RAISE EXCEPTION 'withdrawal attribution changed' USING ERRCODE='P2671';END IF;
 END IF;
 IF (SELECT count(*) FROM eogp.event_venue_snapshot_layers WHERE organization_id=p_org AND snapshot_id=saved.snapshot_id)<>jsonb_array_length(layers)
  OR(SELECT count(*) FROM eogp.event_venue_snapshot_objects WHERE organization_id=p_org AND snapshot_id=saved.snapshot_id)<>jsonb_array_length(objects)
  OR EXISTS(SELECT 1 FROM eogp.event_venue_snapshot_resources WHERE organization_id=p_org AND snapshot_id=saved.snapshot_id) THEN
  RAISE EXCEPTION 'approved event projection size changed' USING ERRCODE='P2671';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(layers) LOOP
  SELECT value INTO link FROM jsonb_array_elements(layer_links) WHERE value->>'nativeId'=item->>'id';
  IF NOT FOUND THEN RAISE EXCEPTION 'approved layer link missing' USING ERRCODE='P2671';END IF;
  SELECT count(*) INTO matches FROM eogp.event_venue_snapshot_layers
   WHERE organization_id=p_org AND event_id=saved.event_id AND snapshot_id=saved.snapshot_id
    AND source_layer_id=(link->>'sourceLayerId')::uuid AND layer_code=item->>'id' AND layer_snapshot=item;
  IF matches<>1 THEN RAISE EXCEPTION 'approved copied layer changed' USING ERRCODE='P2671';END IF;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(objects) LOOP
  SELECT value INTO link FROM jsonb_array_elements(object_links) WHERE value->>'nativeId'=item->>'id';
  IF NOT FOUND THEN RAISE EXCEPTION 'approved object link missing' USING ERRCODE='P2671';END IF;
  SELECT count(*) INTO matches FROM eogp.event_venue_snapshot_objects o JOIN eogp.event_venue_snapshot_layers l
   ON l.organization_id=o.organization_id AND l.snapshot_id=o.snapshot_id AND l.id=o.snapshot_layer_id
   WHERE o.organization_id=p_org AND o.snapshot_id=saved.snapshot_id AND o.source_object_id=(link->>'sourceObjectId')::uuid
    AND l.source_layer_id=(link->>'sourceLayerId')::uuid AND l.layer_code=item->>'layerId'
    AND o.object_kind=item->>'kind' AND o.object_snapshot=item;
  IF matches<>1 THEN RAISE EXCEPTION 'approved copied object changed' USING ERRCODE='P2671';END IF;
 END LOOP;
 SELECT count(*) INTO matches FROM eogp.event_session_spaces WHERE organization_id=p_org AND event_venue_snapshot_id=saved.snapshot_id;
 IF matches<>1 OR NOT EXISTS(SELECT 1 FROM eogp.event_session_spaces WHERE organization_id=p_org AND id=saved.binding_id
  AND event_id=saved.event_id AND session_id=saved.session_id AND event_venue_snapshot_id=saved.snapshot_id AND snapshot_object_id IS NULL
  AND allocation_mode=saved.allocation_mode AND created_at=saved.approved_at AND created_by_membership_id=saved.approved_by_membership_id) THEN
  RAISE EXCEPTION 'approved session planning binding changed' USING ERRCODE='P2671';END IF;
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_native_event_plan_graph(uuid,uuid) FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- share-guards.sql
-- Narrow internal branches; legacy cross-organization guards remain separate.
CREATE FUNCTION eogp.read_native_event_plan_proof_proposal(p_org uuid,p_approval uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_native_plan_approvals; proposal jsonb;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'native approval tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND id=p_approval;
 IF NOT FOUND THEN RAISE EXCEPTION 'native approval unavailable' USING ERRCODE='P2671';END IF;
 IF saved.sealed_at IS NULL THEN
  SELECT r.proposal INTO proposal FROM eogp.event_native_plan_reviews r WHERE r.organization_id=p_org
   AND r.event_id=saved.event_id AND r.session_id=saved.session_id AND r.staff_session_id=saved.approval_staff_session_id
   AND r.actor_membership_id=saved.approved_by_membership_id AND r.review_id=saved.review_id AND r.proposal_sha256=saved.proposal_sha256;
 ELSE
  SELECT s.snapshot_content->'proposal' INTO proposal FROM eogp.event_venue_snapshots s WHERE s.organization_id=p_org AND s.id=saved.snapshot_id;
 END IF;
 IF proposal IS NULL OR jsonb_typeof(proposal)<>'object' OR encode(sha256(convert_to(proposal::text,'UTF8')),'hex')<>saved.proposal_sha256 THEN
  RAISE EXCEPTION 'native approval proposal changed' USING ERRCODE='P2671';END IF;
 RETURN proposal;
END;
$$;
CREATE FUNCTION eogp.assert_native_event_plan_share(p_new jsonb,p_old jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE org uuid:=(p_new->>'organization_id')::uuid; saved eogp.event_native_plan_approvals; proposal jsonb; layers jsonb;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM org THEN RAISE EXCEPTION 'native share tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=org AND id=(p_new->>'native_approval_id')::uuid;
 IF NOT FOUND THEN RAISE EXCEPTION 'exact internal approval required' USING ERRCODE='42501';END IF;
 proposal:=eogp.read_native_event_plan_proof_proposal(org,saved.id);
 SELECT coalesce(jsonb_agg(value->'sourceLayerId' ORDER BY n),'[]'::jsonb) INTO layers
  FROM jsonb_array_elements(proposal->'sourceLinks'->'layers') WITH ORDINALITY links(value,n);
 IF p_new->>'id' IS DISTINCT FROM saved.share_id::text OR p_new->>'event_owner_organization_id' IS DISTINCT FROM org::text
  OR p_new->>'event_id' IS DISTINCT FROM saved.event_id::text OR p_new->>'venue_space_revision_id' IS DISTINCT FROM saved.source_revision_id::text
  OR p_new->>'collaboration_grant_id' IS NOT NULL OR p_new->'approved_layers' IS DISTINCT FROM layers
  OR p_new->'approved_resources' IS DISTINCT FROM '[]'::jsonb OR p_new->>'source_content_sha256' IS DISTINCT FROM saved.source_content_sha256
  OR p_new->>'expires_at' IS NOT NULL OR p_new->>'approved_by_membership_id' IS DISTINCT FROM saved.approved_by_membership_id::text
  OR(p_new->>'approved_at')::timestamptz IS DISTINCT FROM saved.approved_at THEN
  RAISE EXCEPTION 'internal source share must match its exact approval' USING ERRCODE='42501';END IF;
 IF p_old IS NULL THEN
  IF saved.sealed_at IS NOT NULL OR saved.withdrawn_at IS NOT NULL OR p_new->>'status' IS DISTINCT FROM 'active'
   OR p_new->>'status_changed_by_membership_id' IS NOT NULL OR p_new->>'status_change_reason_code' IS NOT NULL THEN
   RAISE EXCEPTION 'new internal source approval must be active and unsealed' USING ERRCODE='55000';END IF;
  PERFORM eogp.assert_native_event_plan_actor(org,saved.approved_by_membership_id,saved.approval_staff_session_id,saved.event_id);
  PERFORM eogp.assert_venue_editor_authority(org,saved.approved_by_membership_id,saved.approval_staff_session_id,saved.venue_id,saved.space_id,true);
  IF NOT EXISTS(SELECT 1 FROM eogp.venues v JOIN eogp.venue_spaces s ON s.organization_id=v.organization_id AND s.venue_id=v.id
   WHERE v.organization_id=org AND v.id=saved.venue_id AND s.id=saved.space_id AND v.status='active' AND s.status='active') THEN
   RAISE EXCEPTION 'source unavailable for new approval' USING ERRCODE='55000';END IF;
 ELSE
  IF p_old->>'status' IS DISTINCT FROM 'active' OR p_new->>'status' IS DISTINCT FROM 'revoked'
   OR(p_new-ARRAY['status','status_changed_by_membership_id','status_change_reason_code'])
    IS DISTINCT FROM(p_old-ARRAY['status','status_changed_by_membership_id','status_change_reason_code'])
   OR saved.sealed_at IS NULL OR saved.withdrawn_at IS NULL
   OR p_new->>'status_changed_by_membership_id' IS DISTINCT FROM saved.withdrawn_by_membership_id::text
   OR p_new->>'status_change_reason_code' IS DISTINCT FROM 'staff_withdrawal' THEN
   RAISE EXCEPTION 'internal approval needs exact attributed one-way withdrawal' USING ERRCODE='55000';END IF;
  PERFORM eogp.assert_venue_editor_authority(org,saved.withdrawn_by_membership_id,saved.withdrawal_staff_session_id,saved.venue_id,saved.space_id,true);
 END IF;
END;
$$;
CREATE FUNCTION eogp.audit_native_event_plan_share(p_new jsonb,p_old jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM eogp.assert_native_event_plan_share(p_new,p_old);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,reason_code,safe_metadata)
 VALUES((p_new->>'organization_id')::uuid,(p_new->>'organization_id')::uuid,
  CASE WHEN p_old IS NULL THEN(p_new->>'approved_by_membership_id')::uuid ELSE(p_new->>'status_changed_by_membership_id')::uuid END,'membership',
  CASE WHEN p_old IS NULL THEN 'venue.snapshot.shared' ELSE 'venue.snapshot.share.revoked' END,'venue_snapshot_share',(p_new->>'id')::uuid,
  CASE WHEN p_old IS NULL THEN NULL ELSE p_new->>'status_change_reason_code' END,
  jsonb_build_object('nativeApprovalId',p_new->'native_approval_id','eventId',p_new->'event_id','venueSpaceRevisionId',p_new->'venue_space_revision_id','sourceContentSha256',p_new->'source_content_sha256'));
END;
$$;
REVOKE ALL ON FUNCTION eogp.read_native_event_plan_proof_proposal(uuid,uuid),eogp.assert_native_event_plan_share(jsonb,jsonb),eogp.audit_native_event_plan_share(jsonb,jsonb)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- copy-guards.sql
CREATE FUNCTION eogp.assert_native_event_plan_usable(p_org uuid,p_snapshot uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_native_plan_approvals; current_id uuid; source record; capacity_row eogp.venue_capacity_confirmations;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'event plan tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND snapshot_id=p_snapshot;
 IF NOT FOUND OR saved.withdrawn_at IS NOT NULL THEN RAISE EXCEPTION 'current source approval required' USING ERRCODE='P2671';END IF;
 SELECT id INTO current_id FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND event_id=saved.event_id AND session_id=saved.session_id ORDER BY plan_version DESC LIMIT 1;
 IF current_id IS DISTINCT FROM saved.id OR NOT EXISTS(SELECT 1 FROM eogp.venue_snapshot_shares
  WHERE organization_id=p_org AND id=saved.share_id AND native_approval_id=saved.id AND status='active') THEN
  RAISE EXCEPTION 'planning pin is no longer current' USING ERRCODE='P2671';END IF;
 SELECT r.geometry,r.semantic_snapshot,r.content_sha256 INTO source FROM eogp.venue_space_revisions r
  JOIN eogp.venue_spaces s ON s.organization_id=r.organization_id AND s.id=r.venue_space_id
  JOIN eogp.venues v ON v.organization_id=s.organization_id AND v.id=s.venue_id
  JOIN eogp.venue_layout_edits n ON n.organization_id=r.organization_id AND n.revision_id=r.id
  WHERE r.organization_id=p_org AND r.id=saved.source_revision_id AND s.id=saved.space_id AND v.id=saved.venue_id
   AND r.published_at IS NOT NULL AND s.status='active' AND v.status='active' FOR SHARE OF r,s,v,n;
 IF NOT FOUND OR source.content_sha256 IS DISTINCT FROM saved.source_content_sha256 THEN RAISE EXCEPTION 'source is unavailable for new operational use' USING ERRCODE='P2671';END IF;
 SELECT * INTO capacity_row FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND revision_id=saved.source_revision_id ORDER BY capacity_version DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND OR capacity_row.id IS DISTINCT FROM saved.capacity_confirmation_id OR capacity_row.capacity_sha256 IS DISTINCT FROM saved.capacity_sha256
  OR capacity_row.source_content_sha256 IS DISTINCT FROM saved.source_content_sha256 THEN RAISE EXCEPTION 'source capacity approval changed' USING ERRCODE='P2671';END IF;
 IF saved.sealed_at IS NULL THEN
  -- Only the creating owner command can see this private, uncommitted proof.
  -- Avoid rescanning the complete graph for every inserted child; final checks
  -- validate the completed graph and current source after all effects.
  PERFORM eogp.assert_native_event_plan_actor(p_org,saved.approved_by_membership_id,saved.approval_staff_session_id,saved.event_id);
  PERFORM eogp.assert_venue_editor_authority(p_org,saved.approved_by_membership_id,saved.approval_staff_session_id,saved.venue_id,saved.space_id,true);
 ELSE
  PERFORM eogp.assert_native_venue_graph(p_org,saved.source_revision_id,source.geometry);
  IF encode(sha256(convert_to(jsonb_build_object('geometry',source.geometry,'semanticSnapshot',source.semantic_snapshot)::text,'UTF8')),'hex')<>saved.source_content_sha256
   OR encode(sha256(convert_to(capacity_row.capacity_document::text,'UTF8')),'hex')<>saved.capacity_sha256 THEN
   RAISE EXCEPTION 'current source facts changed' USING ERRCODE='P2671';END IF;
  PERFORM eogp.assert_native_event_plan_graph(p_org,saved.id);
 END IF;
END;
$$;
CREATE FUNCTION eogp.audit_native_event_plan_copy(p_new jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE org uuid:=(p_new->>'organization_id')::uuid; saved eogp.event_native_plan_approvals; proposal jsonb;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM org THEN RAISE EXCEPTION 'native copy tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=org AND snapshot_id=(p_new->>'id')::uuid;
 IF NOT FOUND OR saved.sealed_at IS NOT NULL OR saved.withdrawn_at IS NOT NULL THEN RAISE EXCEPTION 'exact unsealed internal copy approval required' USING ERRCODE='42501';END IF;
 PERFORM eogp.assert_native_event_plan_usable(org,saved.snapshot_id);
 proposal:=eogp.read_native_event_plan_proof_proposal(org,saved.id);
 IF p_new->>'event_id' IS DISTINCT FROM saved.event_id::text OR p_new->>'share_owner_organization_id' IS DISTINCT FROM org::text
  OR p_new->>'snapshot_share_id' IS DISTINCT FROM saved.share_id::text OR p_new->>'source_organization_id' IS DISTINCT FROM org::text
  OR p_new->>'source_space_revision_id' IS DISTINCT FROM saved.source_revision_id::text OR p_new->>'source_content_sha256' IS DISTINCT FROM saved.source_content_sha256
  OR p_new->>'created_by_membership_id' IS DISTINCT FROM saved.approved_by_membership_id::text OR(p_new->>'copied_at')::timestamptz IS DISTINCT FROM saved.approved_at
  OR p_new->'snapshot_content' IS DISTINCT FROM jsonb_build_object('schemaVersion',1,'kind','native-event-plan','approvalId',saved.id,'proposal',proposal) THEN
  RAISE EXCEPTION 'copy does not match exact reviewed internal projection' USING ERRCODE='42501';END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(org,org,saved.approved_by_membership_id,'membership','venue.snapshot.copied','event_venue_snapshot',saved.snapshot_id,
  jsonb_build_object('nativeApprovalId',saved.id,'shareId',saved.share_id,'sourceSpaceRevisionId',saved.source_revision_id,'sourceContentSha256',saved.source_content_sha256));
END;
$$;
CREATE FUNCTION eogp.guard_native_event_plan_child()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_native_plan_approvals; proposal jsonb; expected jsonb; link jsonb;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM NEW.organization_id THEN RAISE EXCEPTION 'event projection tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=NEW.organization_id AND snapshot_id=NEW.snapshot_id;
 IF NOT FOUND THEN RETURN NEW;END IF;
 IF saved.sealed_at IS NOT NULL OR saved.withdrawn_at IS NOT NULL THEN RAISE EXCEPTION 'sealed native event copies cannot gain children' USING ERRCODE='55000';END IF;
 proposal:=eogp.read_native_event_plan_proof_proposal(saved.organization_id,saved.id);
 IF TG_TABLE_NAME='event_venue_snapshot_layers' THEN
  SELECT value INTO expected FROM jsonb_array_elements(coalesce(proposal->'projection'->'document'->'layers','[]'::jsonb)) WHERE value->>'id'=NEW.layer_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'unreviewed native layer' USING ERRCODE='42501';END IF;
  SELECT value INTO link FROM jsonb_array_elements(proposal->'sourceLinks'->'layers') WHERE value->>'nativeId'=expected->>'id';
  IF NOT FOUND OR NEW.event_id<>saved.event_id OR NEW.source_layer_id IS DISTINCT FROM(link->>'sourceLayerId')::uuid OR NEW.layer_snapshot IS DISTINCT FROM expected
   OR EXISTS(SELECT 1 FROM eogp.event_venue_snapshot_layers WHERE organization_id=saved.organization_id AND snapshot_id=saved.snapshot_id AND(source_layer_id=NEW.source_layer_id OR layer_code=NEW.layer_code)) THEN
   RAISE EXCEPTION 'copied layer must match its unique reviewed source' USING ERRCODE='42501';END IF;
 ELSIF TG_TABLE_NAME='event_venue_snapshot_objects' THEN
  SELECT value INTO expected FROM jsonb_array_elements(coalesce(proposal->'projection'->'document'->'objects','[]'::jsonb)) WHERE value->>'id'=NEW.object_snapshot->>'id';
  IF NOT FOUND THEN RAISE EXCEPTION 'unreviewed native object' USING ERRCODE='42501';END IF;
  SELECT value INTO link FROM jsonb_array_elements(proposal->'sourceLinks'->'objects') WHERE value->>'nativeId'=expected->>'id';
  IF NOT FOUND OR NEW.source_object_id IS DISTINCT FROM(link->>'sourceObjectId')::uuid OR NEW.object_kind IS DISTINCT FROM expected->>'kind' OR NEW.object_snapshot IS DISTINCT FROM expected
   OR NOT EXISTS(SELECT 1 FROM eogp.event_venue_snapshot_layers WHERE organization_id=saved.organization_id AND snapshot_id=saved.snapshot_id AND id=NEW.snapshot_layer_id
    AND source_layer_id=(link->>'sourceLayerId')::uuid AND layer_code=expected->>'layerId')
   OR EXISTS(SELECT 1 FROM eogp.event_venue_snapshot_objects WHERE organization_id=saved.organization_id AND snapshot_id=saved.snapshot_id AND(source_object_id=NEW.source_object_id OR object_snapshot->>'id'=expected->>'id')) THEN
   RAISE EXCEPTION 'copied object must match its unique reviewed source/layer' USING ERRCODE='42501';END IF;
 ELSE
  RAISE EXCEPTION 'resource copies require their separately reviewed binding workflow' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END;
$$;
CREATE FUNCTION eogp.guard_native_event_plan_binding()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_native_plan_approvals;
BEGIN
 IF TG_OP<>'INSERT' THEN
  IF EXISTS(SELECT 1 FROM eogp.event_native_plan_approvals WHERE organization_id=OLD.organization_id AND(binding_id=OLD.id OR snapshot_id=OLD.event_venue_snapshot_id)) THEN
   RAISE EXCEPTION 'native planning bindings preserve history' USING ERRCODE='55000';END IF;
  IF TG_OP='DELETE' THEN RETURN OLD;END IF;
 END IF;
 IF eogp.current_organization_id() IS DISTINCT FROM NEW.organization_id THEN RAISE EXCEPTION 'event binding tenant required' USING ERRCODE='42501';END IF;
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=NEW.organization_id AND snapshot_id=NEW.event_venue_snapshot_id;
 IF NOT FOUND THEN RETURN NEW;END IF;
 IF TG_OP<>'INSERT' OR saved.sealed_at IS NOT NULL OR saved.withdrawn_at IS NOT NULL OR NEW.id<>saved.binding_id
  OR NEW.event_id<>saved.event_id OR NEW.session_id<>saved.session_id OR NEW.snapshot_object_id IS NOT NULL
  OR NEW.allocation_mode<>saved.allocation_mode OR NEW.created_by_membership_id<>saved.approved_by_membership_id OR NEW.created_at<>saved.approved_at THEN
  RAISE EXCEPTION 'only the exact approved initial session binding is allowed' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER aa_native_plan_layer_guard BEFORE INSERT ON eogp.event_venue_snapshot_layers FOR EACH ROW EXECUTE FUNCTION eogp.guard_native_event_plan_child();
CREATE TRIGGER aa_native_plan_object_guard BEFORE INSERT ON eogp.event_venue_snapshot_objects FOR EACH ROW EXECUTE FUNCTION eogp.guard_native_event_plan_child();
CREATE TRIGGER aa_native_plan_resource_guard BEFORE INSERT ON eogp.event_venue_snapshot_resources FOR EACH ROW EXECUTE FUNCTION eogp.guard_native_event_plan_child();
CREATE TRIGGER aa_native_plan_binding_guard BEFORE INSERT OR UPDATE OR DELETE ON eogp.event_session_spaces FOR EACH ROW EXECUTE FUNCTION eogp.guard_native_event_plan_binding();
REVOKE ALL ON FUNCTION eogp.assert_native_event_plan_usable(uuid,uuid),eogp.audit_native_event_plan_copy(jsonb),eogp.guard_native_event_plan_child(),eogp.guard_native_event_plan_binding()
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- commands.sql
CREATE FUNCTION eogp.assert_native_event_plan_authority(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_venue uuid,p_space uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,p_event);
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_staff_session,p_venue,p_space,true);
 IF NOT eogp.venue_editor_has_permission(p_org,p_actor,p_venue,p_space,true)
  OR NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions r ON r.organization_id=g.organization_id AND r.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp())
    AND r.permission_code='event.manage' AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=p_event)))
  OR NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_staff_session AND organization_id=p_org AND membership_id=p_actor
   AND revoked_at IS NULL AND expires_at>clock_timestamp()) THEN RAISE EXCEPTION 'current source and event authority required' USING ERRCODE='42501';END IF;
END;
$$;
CREATE FUNCTION eogp.review_native_event_plan(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,
 p_revision uuid,p_capacity uuid,p_layers uuid[],p_mode text,p_expected uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE proposal jsonb; proposal_hash text; computed_fingerprint text; current_id uuid; review_uuid uuid:=gen_random_uuid();
BEGIN
 proposal:=eogp.build_native_event_plan_proposal(p_org,p_actor,p_staff_session,p_event,p_event_session,p_revision,p_capacity,p_layers,p_mode,p_expected);
 SELECT id INTO current_id FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session ORDER BY plan_version DESC LIMIT 1;
 IF current_id IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'planning pin changed; reload and review' USING ERRCODE='P2671';END IF;
 proposal_hash:=encode(sha256(convert_to(proposal::text,'UTF8')),'hex');
 computed_fingerprint:=encode(sha256(convert_to(jsonb_build_array('native-event-plan-v1',p_org,p_actor,p_staff_session,p_event,p_event_session,current_id,proposal_hash)::text,'UTF8')),'hex');
 INSERT INTO eogp.event_native_plan_reviews(organization_id,event_id,session_id,staff_session_id,actor_membership_id,review_id,expected_approval_id,proposal,proposal_sha256,fingerprint)
 VALUES(p_org,p_event,p_event_session,p_staff_session,p_actor,review_uuid,current_id,proposal,proposal_hash,computed_fingerprint)
 ON CONFLICT(organization_id,event_id,session_id,staff_session_id) DO UPDATE SET actor_membership_id=EXCLUDED.actor_membership_id,review_id=EXCLUDED.review_id,
  expected_approval_id=EXCLUDED.expected_approval_id,proposal=EXCLUDED.proposal,proposal_sha256=EXCLUDED.proposal_sha256,fingerprint=EXCLUDED.fingerprint,reviewed_at=clock_timestamp();
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.native_plan.reviewed','event_session',p_event_session,jsonb_build_object('reviewId',review_uuid,'sourceRevisionId',p_revision,'capacityConfirmationId',p_capacity,'expectedApprovalId',current_id));
 SET CONSTRAINTS ALL IMMEDIATE;
 IF eogp.build_native_event_plan_proposal(p_org,p_actor,p_staff_session,p_event,p_event_session,p_revision,p_capacity,p_layers,p_mode,p_expected) IS DISTINCT FROM proposal
  OR(SELECT id FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session ORDER BY plan_version DESC LIMIT 1) IS DISTINCT FROM current_id
  OR NOT EXISTS(SELECT 1 FROM eogp.event_native_plan_reviews r WHERE r.organization_id=p_org AND r.event_id=p_event AND r.session_id=p_event_session AND r.staff_session_id=p_staff_session
   AND r.review_id=review_uuid AND r.proposal_sha256=proposal_hash AND r.fingerprint=computed_fingerprint) THEN RAISE EXCEPTION 'planning review changed during final effects' USING ERRCODE='P2671';END IF;
 PERFORM eogp.assert_native_event_plan_authority(p_org,p_actor,p_staff_session,p_event,(proposal->'source'->>'venueId')::uuid,(proposal->'source'->>'spaceId')::uuid);
 RETURN jsonb_build_object('reviewId',review_uuid,'fingerprint',computed_fingerprint,'proposal',proposal-'sourceLinks');
END;
$$;
CREATE FUNCTION eogp.assert_native_event_plan_command_final(p_org uuid,p_actor uuid,p_staff_session uuid,p_command uuid,p_require_current boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_native_plan_approvals; proposal jsonb;
BEGIN
 IF p_require_current IS NULL THEN RAISE EXCEPTION 'explicit internal final-check mode required' USING ERRCODE='22023';END IF;
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND command_id=p_command;
 IF NOT FOUND OR saved.approved_by_membership_id<>p_actor THEN RAISE EXCEPTION 'native plan command unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_native_event_plan_authority(p_org,p_actor,p_staff_session,saved.event_id,saved.venue_id,saved.space_id);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_native_event_plan_graph(p_org,saved.id);
 IF p_require_current THEN
  IF saved.sealed_at IS NULL OR saved.withdrawn_at IS NOT NULL OR
   (SELECT id FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND event_id=saved.event_id AND session_id=saved.session_id ORDER BY plan_version DESC LIMIT 1) IS DISTINCT FROM saved.id THEN
   RAISE EXCEPTION 'new planning pin changed during final effects' USING ERRCODE='P2671';END IF;
  proposal:=eogp.build_native_event_plan_proposal(p_org,p_actor,p_staff_session,saved.event_id,saved.session_id,saved.source_revision_id,saved.capacity_confirmation_id,saved.layer_ids,saved.allocation_mode,saved.previous_approval_id);
  IF proposal IS DISTINCT FROM eogp.read_native_event_plan_proof_proposal(p_org,saved.id) THEN RAISE EXCEPTION 'approved current planning context changed' USING ERRCODE='P2671';END IF;
 END IF;
 PERFORM eogp.assert_native_event_plan_authority(p_org,p_actor,p_staff_session,saved.event_id,saved.venue_id,saved.space_id);
END;
$$;
CREATE FUNCTION eogp.adopt_native_event_plan(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,
 p_revision uuid,p_capacity uuid,p_layers uuid[],p_mode text,p_expected uuid,p_review uuid,p_fingerprint text,p_command uuid,p_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_native_plan_approvals; reviewed eogp.event_native_plan_reviews; proposal jsonb; request_digest text; proposal_hash text;
 current_id uuid; next_version integer; approval_uuid uuid:=gen_random_uuid(); share_uuid uuid:=gen_random_uuid(); snapshot_uuid uuid:=gen_random_uuid(); binding_uuid uuid:=gen_random_uuid();
 at_time timestamptz; reviewer_name text; result jsonb; physical_layers jsonb; canonical_layers uuid[]; item jsonb; link jsonb; target_layer uuid;
BEGIN
 PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,p_event);
 IF p_command IS NULL OR p_confirmed IS DISTINCT FROM true THEN RAISE EXCEPTION 'explicit stable adoption command required' USING ERRCODE='22023';END IF;
 request_digest:=encode(sha256(convert_to(jsonb_build_array(p_event,p_event_session,p_revision,p_capacity,p_layers,p_mode,p_expected,p_review,p_fingerprint,p_confirmed)::text,'UTF8')),'hex');
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND command_id=p_command;
 IF FOUND THEN
  IF saved.approved_by_membership_id<>p_actor THEN RAISE EXCEPTION 'native plan command unavailable' USING ERRCODE='P0002';END IF;
  IF saved.request_hash<>request_digest THEN RAISE EXCEPTION 'adoption command records different choices' USING ERRCODE='P2672';END IF;
  PERFORM eogp.assert_native_event_plan_command_final(p_org,p_actor,p_staff_session,p_command,false);
  RETURN jsonb_build_object('receipt',saved.receipt,'createdNow',false);
 END IF;
 proposal:=eogp.build_native_event_plan_proposal(p_org,p_actor,p_staff_session,p_event,p_event_session,p_revision,p_capacity,p_layers,p_mode,p_expected);
 SELECT id,plan_version+1 INTO current_id,next_version FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session ORDER BY plan_version DESC LIMIT 1;
 IF current_id IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'planning pin changed; review again' USING ERRCODE='P2671';END IF;next_version:=coalesce(next_version,1);
 proposal_hash:=encode(sha256(convert_to(proposal::text,'UTF8')),'hex');
 SELECT * INTO reviewed FROM eogp.event_native_plan_reviews WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND staff_session_id=p_staff_session FOR UPDATE;
 IF NOT FOUND OR reviewed.actor_membership_id<>p_actor OR reviewed.review_id IS DISTINCT FROM p_review OR reviewed.fingerprint IS DISTINCT FROM p_fingerprint
  OR reviewed.expected_approval_id IS DISTINCT FROM current_id OR reviewed.proposal_sha256 IS DISTINCT FROM proposal_hash OR reviewed.proposal IS DISTINCT FROM proposal THEN
  RAISE EXCEPTION 'exact actual-session adoption review required' USING ERRCODE='P2671';END IF;
 SELECT coalesce(jsonb_agg(value->'sourceLayerId' ORDER BY n),'[]'::jsonb) INTO physical_layers FROM jsonb_array_elements(proposal->'sourceLinks'->'layers') WITH ORDINALITY links(value,n);
 SELECT coalesce(array_agg(value::uuid ORDER BY n),'{}'::uuid[]) INTO canonical_layers FROM jsonb_array_elements_text(proposal->'layerIds') WITH ORDINALITY layers(value,n);
 SELECT u.display_name INTO reviewer_name FROM eogp.users u JOIN eogp.organization_memberships m ON m.user_id=u.id WHERE m.organization_id=p_org AND m.id=p_actor;
 at_time:=clock_timestamp();
 result:=jsonb_build_object('approvalId',approval_uuid,'snapshotId',snapshot_uuid,'bindingId',binding_uuid,'planVersion',next_version,'previousApprovalId',current_id,
  'sourceRevisionId',p_revision,'capacityConfirmationId',p_capacity,'approvedAt',at_time,'approvedByMembershipId',p_actor,'approvedByName',reviewer_name,'status','recorded');
 -- Preflight source helpers flush constraints. Defer only this new graph seal
 -- while its reserved canonical rows are created; never defer legacy checks.
 SET CONSTRAINTS native_event_plan_sealed DEFERRED;
 INSERT INTO eogp.event_native_plan_approvals(id,organization_id,event_id,session_id,plan_version,previous_approval_id,venue_id,space_id,source_revision_id,capacity_confirmation_id,
  source_content_sha256,capacity_sha256,layer_ids,allocation_mode,proposal_sha256,review_id,share_id,snapshot_id,binding_id,approved_by_membership_id,reviewer_name_snapshot,approval_staff_session_id,approved_at,command_id,request_hash,receipt)
 VALUES(approval_uuid,p_org,p_event,p_event_session,next_version,current_id,(proposal->'source'->>'venueId')::uuid,(proposal->'source'->>'spaceId')::uuid,p_revision,p_capacity,
  proposal->'source'->>'sourceHash',proposal->'source'->>'capacityHash',canonical_layers,p_mode,proposal_hash,p_review,share_uuid,snapshot_uuid,binding_uuid,p_actor,reviewer_name,p_staff_session,at_time,p_command,request_digest,result);
 INSERT INTO eogp.venue_snapshot_shares(id,organization_id,venue_space_revision_id,event_owner_organization_id,event_id,collaboration_grant_id,approved_layers,approved_resources,source_content_sha256,
  approved_by_membership_id,approved_at,native_approval_id)
 VALUES(share_uuid,p_org,p_revision,p_org,p_event,NULL,physical_layers,'[]',proposal->'source'->>'sourceHash',p_actor,at_time,approval_uuid);
 INSERT INTO eogp.event_venue_snapshots(id,organization_id,event_id,share_owner_organization_id,snapshot_share_id,source_organization_id,source_space_revision_id,source_content_sha256,snapshot_content,copied_at,created_by_membership_id)
 VALUES(snapshot_uuid,p_org,p_event,p_org,share_uuid,p_org,p_revision,proposal->'source'->>'sourceHash',jsonb_build_object('schemaVersion',1,'kind','native-event-plan','approvalId',approval_uuid,'proposal',proposal),at_time,p_actor);
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(proposal->'projection'->'document'->'layers','[]'::jsonb)) LOOP
  SELECT value INTO link FROM jsonb_array_elements(proposal->'sourceLinks'->'layers') WHERE value->>'nativeId'=item->>'id';
  INSERT INTO eogp.event_venue_snapshot_layers(organization_id,event_id,snapshot_id,source_layer_id,layer_code,layer_snapshot)
  VALUES(p_org,p_event,snapshot_uuid,(link->>'sourceLayerId')::uuid,item->>'id',item);
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(proposal->'projection'->'document'->'objects','[]'::jsonb)) LOOP
  SELECT value INTO link FROM jsonb_array_elements(proposal->'sourceLinks'->'objects') WHERE value->>'nativeId'=item->>'id';
  SELECT id INTO target_layer FROM eogp.event_venue_snapshot_layers WHERE organization_id=p_org AND snapshot_id=snapshot_uuid AND layer_code=item->>'layerId';
  INSERT INTO eogp.event_venue_snapshot_objects(organization_id,snapshot_id,snapshot_layer_id,source_object_id,object_kind,object_snapshot)
  VALUES(p_org,snapshot_uuid,target_layer,(link->>'sourceObjectId')::uuid,item->>'kind',item);
 END LOOP;
 INSERT INTO eogp.event_session_spaces(id,organization_id,event_id,session_id,event_venue_snapshot_id,snapshot_object_id,allocation_mode,created_at,created_by_membership_id)
 VALUES(binding_uuid,p_org,p_event,p_event_session,snapshot_uuid,NULL,p_mode,at_time,p_actor);
 PERFORM eogp.assert_native_event_plan_graph(p_org,approval_uuid);
 UPDATE eogp.event_native_plan_approvals SET sealed_at=clock_timestamp() WHERE organization_id=p_org AND id=approval_uuid;
 DELETE FROM eogp.event_native_plan_reviews WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND staff_session_id=p_staff_session AND review_id=p_review;
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.native_plan.changed.v1','event_session',p_event_session,jsonb_build_object('eventId',p_event,'sessionId',p_event_session,'approvalId',approval_uuid,'planVersion',next_version),'native-event-plan:adopt:'||p_command::text);
 PERFORM eogp.assert_native_event_plan_command_final(p_org,p_actor,p_staff_session,p_command,true);
 RETURN jsonb_build_object('receipt',result,'createdNow',true);
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_native_event_plan_authority(uuid,uuid,uuid,uuid,uuid,uuid),
 eogp.review_native_event_plan(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],text,uuid),
 eogp.assert_native_event_plan_command_final(uuid,uuid,uuid,uuid,boolean),
 eogp.adopt_native_event_plan(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],text,uuid,uuid,text,uuid,boolean)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- withdraw.sql
CREATE FUNCTION eogp.assert_native_event_plan_withdrawal_final(p_org uuid,p_actor uuid,p_staff_session uuid,p_command uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_native_plan_approvals;
BEGIN
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND withdrawal_command_id=p_command;
 IF NOT FOUND OR saved.withdrawn_by_membership_id<>p_actor THEN RAISE EXCEPTION 'source withdrawal command unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_staff_session,saved.venue_id,saved.space_id,true);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_native_event_plan_graph(p_org,saved.id);
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_staff_session,saved.venue_id,saved.space_id,true);
END;
$$;
CREATE FUNCTION eogp.withdraw_native_event_plan(p_org uuid,p_actor uuid,p_staff_session uuid,p_approval uuid,p_command uuid,p_reason text,p_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE saved eogp.event_native_plan_approvals; recovered eogp.event_native_plan_approvals; request_digest text; at_time timestamptz; actor_name text; result jsonb;
BEGIN
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_staff_session,NULL,NULL,true,true);
 IF p_command IS NULL OR p_confirmed IS DISTINCT FROM true OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 2 AND 2000 OR p_reason ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'explicit source withdrawal and plain recorded reason required' USING ERRCODE='22023';END IF;
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND id=p_approval;
 IF NOT FOUND THEN RAISE EXCEPTION 'source approval unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_staff_session,saved.venue_id,saved.space_id,true);
 request_digest:=encode(sha256(convert_to(jsonb_build_array(p_approval,p_reason,p_confirmed)::text,'UTF8')),'hex');
 SELECT * INTO recovered FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND withdrawal_command_id=p_command;
 IF FOUND THEN
  IF recovered.withdrawn_by_membership_id<>p_actor THEN RAISE EXCEPTION 'source withdrawal command unavailable' USING ERRCODE='P0002';END IF;
  IF recovered.id<>p_approval OR recovered.withdrawal_request_hash<>request_digest THEN RAISE EXCEPTION 'withdrawal command records different choices' USING ERRCODE='P2672';END IF;
  PERFORM eogp.assert_native_event_plan_withdrawal_final(p_org,p_actor,p_staff_session,p_command);
  RETURN jsonb_build_object('receipt',recovered.withdrawal_receipt,'createdNow',false);
 END IF;
 -- Existing share status commands lock share first; never invert this order.
 PERFORM 1 FROM eogp.venue_snapshot_shares WHERE organization_id=p_org AND id=saved.share_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'source share unavailable' USING ERRCODE='P2671';END IF;
 SELECT * INTO saved FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND id=p_approval FOR UPDATE;
 IF saved.sealed_at IS NULL OR saved.withdrawn_at IS NOT NULL THEN RAISE EXCEPTION 'source approval is already unavailable' USING ERRCODE='P2671';END IF;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_staff_session,saved.venue_id,saved.space_id,true);
 SELECT u.display_name INTO actor_name FROM eogp.users u JOIN eogp.organization_memberships m ON m.user_id=u.id WHERE m.organization_id=p_org AND m.id=p_actor;
 at_time:=clock_timestamp();
 result:=jsonb_build_object('approvalId',saved.id,'withdrawnAt',at_time,'withdrawnByMembershipId',p_actor,'withdrawnByName',actor_name,'status','withdrawn');
 SET CONSTRAINTS native_event_plan_sealed DEFERRED;
 UPDATE eogp.event_native_plan_approvals SET withdrawn_at=at_time,withdrawn_by_membership_id=p_actor,withdrawal_staff_session_id=p_staff_session,
  withdrawal_command_id=p_command,withdrawal_request_hash=request_digest,withdrawal_reason=p_reason,withdrawal_receipt=result
  WHERE organization_id=p_org AND id=saved.id;
 UPDATE eogp.venue_snapshot_shares SET status='revoked',status_changed_by_membership_id=p_actor,status_change_reason_code='staff_withdrawal'
  WHERE organization_id=p_org AND id=saved.share_id;
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
 VALUES(p_org,'event.native_plan.withdrawn.v1','event_session',saved.session_id,jsonb_build_object('eventId',saved.event_id,'sessionId',saved.session_id,'approvalId',saved.id),'native-event-plan:withdraw:'||p_command::text);
 PERFORM eogp.assert_native_event_plan_withdrawal_final(p_org,p_actor,p_staff_session,p_command);
 RETURN jsonb_build_object('receipt',result,'createdNow',true);
END;
$$;
REVOKE ALL ON FUNCTION eogp.assert_native_event_plan_withdrawal_final(uuid,uuid,uuid,uuid),eogp.withdraw_native_event_plan(uuid,uuid,uuid,uuid,uuid,text,boolean)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- read.sql
CREATE FUNCTION eogp.read_native_event_plan(p_org uuid,p_actor uuid,p_staff_session uuid,p_event uuid,p_event_session uuid,p_selected uuid DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE target jsonb; current_row eogp.event_native_plan_approvals; selected eogp.event_native_plan_approvals;
 proposal jsonb; selection jsonb; bindings jsonb; history jsonb; more boolean; source_state text; blocked text; can_adopt boolean; can_withdraw boolean;
BEGIN
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'invalid planning history page' USING ERRCODE='22023';END IF;
 target:=eogp.read_native_event_plan_target(p_org,p_actor,p_staff_session,p_event,p_event_session,false);
 SELECT * INTO current_row FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session ORDER BY plan_version DESC LIMIT 1;
 IF p_selected IS NULL THEN selected:=current_row;ELSE
  SELECT * INTO selected FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND id=p_selected;
  IF NOT FOUND THEN RAISE EXCEPTION 'planning approval unavailable' USING ERRCODE='P0002';END IF;
 END IF;
 IF selected.id IS NOT NULL THEN
  PERFORM eogp.assert_native_event_plan_graph(p_org,selected.id);
  proposal:=eogp.read_native_event_plan_proof_proposal(p_org,selected.id);
  IF selected.withdrawn_at IS NOT NULL THEN source_state:='withdrawn';
  ELSIF selected.id<>current_row.id THEN source_state:='superseded';
  ELSIF(SELECT id FROM eogp.venue_capacity_confirmations WHERE organization_id=p_org AND revision_id=selected.source_revision_id ORDER BY capacity_version DESC LIMIT 1) IS DISTINCT FROM selected.capacity_confirmation_id THEN source_state:='capacity_changed';
  ELSE
   BEGIN PERFORM eogp.assert_native_event_plan_usable(p_org,selected.snapshot_id);source_state:='current';
   EXCEPTION WHEN SQLSTATE 'P2671' OR SQLSTATE 'P2653' THEN source_state:='source_unavailable';END;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('nativeObjectId',object_snapshot->'id','snapshotObjectId',id) ORDER BY object_snapshot->>'id'),'[]'::jsonb)
   INTO bindings FROM eogp.event_venue_snapshot_objects WHERE organization_id=p_org AND snapshot_id=selected.snapshot_id;
  can_withdraw:=selected.withdrawn_at IS NULL AND eogp.venue_editor_has_permission(p_org,p_actor,selected.venue_id,selected.space_id,true);
  selection:=jsonb_build_object('receipt',selected.receipt,'proposal',proposal-'sourceLinks','objectBindings',bindings,'withdrawal',selected.withdrawal_receipt,
   'sourceState',source_state,'isCurrent',selected.id=current_row.id,'canWithdraw',can_withdraw);
 END IF;
 SELECT coalesce(jsonb_agg(value ORDER BY version DESC),'[]'::jsonb) INTO history FROM(
  SELECT plan_version version,jsonb_build_object('receipt',receipt,'withdrawal',withdrawal_receipt) value FROM eogp.event_native_plan_approvals
   WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session ORDER BY plan_version DESC LIMIT 50 OFFSET p_offset) page;
 SELECT EXISTS(SELECT 1 FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session OFFSET p_offset+50) INTO more;
 IF EXISTS(SELECT 1 FROM eogp.event_session_spaces b WHERE b.organization_id=p_org AND b.event_id=p_event AND b.session_id=p_event_session
  AND NOT EXISTS(SELECT 1 FROM eogp.event_native_plan_approvals a WHERE a.organization_id=b.organization_id AND a.event_id=b.event_id AND a.session_id=b.session_id AND a.binding_id=b.id)) THEN blocked:='legacy_bindings';
 ELSIF EXISTS(SELECT 1 FROM eogp.event_allocation_revisions WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND state NOT IN('superseded','withdrawn'))
  OR EXISTS(SELECT 1 FROM eogp.event_allocation_runs WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND status IN('queued','running'))
  OR EXISTS(SELECT 1 FROM eogp.event_allocation_locks WHERE organization_id=p_org AND event_id=p_event AND session_id=p_event_session AND released_at IS NULL) THEN blocked:='active_allocation';END IF;
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','event.native_plan.read','event_session',p_event_session,jsonb_build_object('selectedApprovalId',selected.id));
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_native_event_plan_actor(p_org,p_actor,p_staff_session,p_event);
 IF eogp.read_native_event_plan_target(p_org,p_actor,p_staff_session,p_event,p_event_session,false) IS DISTINCT FROM target THEN
  RAISE EXCEPTION 'target context changed during planning read' USING ERRCODE='P2671';END IF;
 can_adopt:=target->>'eventStatus' IN('draft','planned') AND target->>'sessionStatus'='planned' AND blocked IS NULL
  AND eogp.venue_editor_has_permission(p_org,p_actor,NULL,NULL,true,true);
 IF selection IS NOT NULL THEN selection:=jsonb_set(selection,'{canWithdraw}',to_jsonb(selected.withdrawn_at IS NULL AND eogp.venue_editor_has_permission(p_org,p_actor,selected.venue_id,selected.space_id,true)));END IF;
 RETURN jsonb_build_object('target',target,'currentApprovalId',current_row.id,'selected',selection,'history',history,
  'nextOffset',CASE WHEN more THEN p_offset+50 ELSE NULL END,'replacementBlockedReason',blocked,'canAdopt',can_adopt);
END;
$$;
CREATE FUNCTION eogp.list_native_event_plan_source_approvals(p_org uuid,p_actor uuid,p_staff_session uuid,p_revision uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE source record; items jsonb; more boolean;
BEGIN
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'invalid source usage page' USING ERRCODE='22023';END IF;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_staff_session,NULL,NULL,true,true);
 SELECT s.venue_id,s.id space_id INTO source FROM eogp.venue_space_revisions r JOIN eogp.venue_spaces s ON s.organization_id=r.organization_id AND s.id=r.venue_space_id
  WHERE r.organization_id=p_org AND r.id=p_revision FOR SHARE OF r,s;
 IF NOT FOUND THEN RAISE EXCEPTION 'source revision unavailable' USING ERRCODE='P0002';END IF;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_staff_session,source.venue_id,source.space_id,true);
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
 VALUES(p_org,p_org,p_actor,'membership','venue.native_plan.uses.read','venue_layout',p_revision,jsonb_build_object('offset',p_offset));
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM eogp.assert_venue_editor_authority(p_org,p_actor,p_staff_session,source.venue_id,source.space_id,true);
 -- Target labels are optional and checked after all waiting/audit effects.
 -- Mere source management never becomes a target event directory.
 SELECT coalesce(jsonb_agg(value ORDER BY approved_at DESC,id),'[]'::jsonb) INTO items FROM(
  SELECT a.approved_at,a.id,jsonb_build_object('receipt',a.receipt,'withdrawal',a.withdrawal_receipt,'withdrawalReason',a.withdrawal_reason,
   'isCurrent',a.id=(SELECT latest.id FROM eogp.event_native_plan_approvals latest WHERE latest.organization_id=a.organization_id AND latest.event_id=a.event_id AND latest.session_id=a.session_id ORDER BY plan_version DESC LIMIT 1),
   'target',CASE WHEN EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions r ON r.organization_id=g.organization_id AND r.role_id=g.role_id
    WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND r.permission_code='event.manage'
     AND(g.scope_kind='organization' OR(g.scope_kind='event' AND g.scope_event_id=a.event_id)))
    AND s.snapshot_content->'proposal'->'target'->>'eventId'=a.event_id::text AND s.snapshot_content->'proposal'->'target'->>'sessionId'=a.session_id::text
    AND encode(sha256(convert_to((s.snapshot_content->'proposal')::text,'UTF8')),'hex')=a.proposal_sha256
    THEN jsonb_build_object('eventId',a.event_id,'sessionId',a.session_id,'eventTitle',s.snapshot_content->'proposal'->'target'->'eventTitle','sessionTitle',s.snapshot_content->'proposal'->'target'->'sessionTitle') ELSE NULL END) value
  FROM eogp.event_native_plan_approvals a LEFT JOIN eogp.event_venue_snapshots s ON s.organization_id=a.organization_id AND s.id=a.snapshot_id
  WHERE a.organization_id=p_org AND a.source_revision_id=p_revision ORDER BY a.approved_at DESC,a.id LIMIT 50 OFFSET p_offset) page;
 SELECT EXISTS(SELECT 1 FROM eogp.event_native_plan_approvals WHERE organization_id=p_org AND source_revision_id=p_revision OFFSET p_offset+50) INTO more;
 RETURN jsonb_build_object('revisionId',p_revision,'approvals',items,'nextOffset',CASE WHEN more THEN p_offset+50 ELSE NULL END);
END;
$$;
REVOKE ALL ON FUNCTION eogp.read_native_event_plan(uuid,uuid,uuid,uuid,uuid,uuid,integer),eogp.list_native_event_plan_source_approvals(uuid,uuid,uuid,uuid,integer)
 FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;


-- legacy-branches.sql
-- Assert the original266 body, insert one early internal branch and preserve every legacy byte/attribute.

DO $patch$
DECLARE original record; current_meta record; definition text; body text; point integer;
 branch text:=$native_branch$  IF EXISTS(SELECT 1 FROM eogp.event_native_plan_approvals
    WHERE organization_id=p_organization_id AND snapshot_id=p_snapshot_id) THEN
    PERFORM eogp.assert_native_event_plan_usable(p_organization_id,p_snapshot_id);
    RETURN;
  END IF;
$native_branch$;
BEGIN
 SELECT p.oid,p.prosrc,p.proowner,p.proacl,p.prolang,p.prosecdef,p.proleakproof,p.proisstrict,p.proparallel,p.provolatile,p.procost,p.prorows,p.proconfig,p.proargnames
  INTO original FROM pg_proc p WHERE p.oid='eogp.assert_event_venue_snapshot_usable(uuid,uuid)'::regprocedure;
 IF encode(sha256(convert_to(original.prosrc,'UTF8')),'hex')<>'5a15ac0dcba64602a088fc0c818dc49a3a265a2e8eb352e0bed7561240430b12' THEN
  RAISE EXCEPTION 'unexpected original body for eogp.assert_event_venue_snapshot_usable(uuid,uuid)';END IF;
 point:=strpos(original.prosrc,E'\nBEGIN\n');IF point=0 THEN RAISE EXCEPTION 'original guard entry missing';END IF;
 body:=substr(original.prosrc,1,point+6)||branch||substr(original.prosrc,point+7);
 definition:=pg_get_functiondef(original.oid);
 IF length(definition)-length(replace(definition,original.prosrc,''))<>length(original.prosrc) THEN
  RAISE EXCEPTION 'original guard definition is not uniquely embedded';END IF;
 EXECUTE replace(definition,original.prosrc,body);
 SELECT p.oid,p.prosrc,p.proowner,p.proacl,p.prolang,p.prosecdef,p.proleakproof,p.proisstrict,p.proparallel,p.provolatile,p.procost,p.prorows,p.proconfig,p.proargnames
  INTO current_meta FROM pg_proc p WHERE p.oid='eogp.assert_event_venue_snapshot_usable(uuid,uuid)'::regprocedure;
 IF current_meta.prosrc IS DISTINCT FROM body OR(current_meta.oid,current_meta.proowner,current_meta.proacl,current_meta.prolang,current_meta.prosecdef,current_meta.proleakproof,current_meta.proisstrict,current_meta.proparallel,current_meta.provolatile,current_meta.procost,current_meta.prorows,current_meta.proconfig,current_meta.proargnames)
  IS DISTINCT FROM(original.oid,original.proowner,original.proacl,original.prolang,original.prosecdef,original.proleakproof,original.proisstrict,original.proparallel,original.provolatile,original.procost,original.prorows,original.proconfig,original.proargnames) THEN
  RAISE EXCEPTION 'legacy guard attributes or exact preserved body changed';END IF;
END;
$patch$;


DO $patch$
DECLARE original record; current_meta record; definition text; body text; point integer;
 branch text:=$native_branch$  IF NEW.share_owner_organization_id=NEW.organization_id THEN
    PERFORM eogp.audit_native_event_plan_copy(to_jsonb(NEW));
    RETURN NEW;
  END IF;
$native_branch$;
BEGIN
 SELECT p.oid,p.prosrc,p.proowner,p.proacl,p.prolang,p.prosecdef,p.proleakproof,p.proisstrict,p.proparallel,p.provolatile,p.procost,p.prorows,p.proconfig,p.proargnames
  INTO original FROM pg_proc p WHERE p.oid='eogp.enforce_event_venue_snapshot_grant()'::regprocedure;
 IF encode(sha256(convert_to(original.prosrc,'UTF8')),'hex')<>'8747a09df6865f2d66ac209cfa504bc42ce0359287ef10f5f6a4fb4866531cb6' THEN
  RAISE EXCEPTION 'unexpected original body for eogp.enforce_event_venue_snapshot_grant()';END IF;
 point:=strpos(original.prosrc,E'\nBEGIN\n');IF point=0 THEN RAISE EXCEPTION 'original guard entry missing';END IF;
 body:=substr(original.prosrc,1,point+6)||branch||substr(original.prosrc,point+7);
 definition:=pg_get_functiondef(original.oid);
 IF length(definition)-length(replace(definition,original.prosrc,''))<>length(original.prosrc) THEN
  RAISE EXCEPTION 'original guard definition is not uniquely embedded';END IF;
 EXECUTE replace(definition,original.prosrc,body);
 SELECT p.oid,p.prosrc,p.proowner,p.proacl,p.prolang,p.prosecdef,p.proleakproof,p.proisstrict,p.proparallel,p.provolatile,p.procost,p.prorows,p.proconfig,p.proargnames
  INTO current_meta FROM pg_proc p WHERE p.oid='eogp.enforce_event_venue_snapshot_grant()'::regprocedure;
 IF current_meta.prosrc IS DISTINCT FROM body OR(current_meta.oid,current_meta.proowner,current_meta.proacl,current_meta.prolang,current_meta.prosecdef,current_meta.proleakproof,current_meta.proisstrict,current_meta.proparallel,current_meta.provolatile,current_meta.procost,current_meta.prorows,current_meta.proconfig,current_meta.proargnames)
  IS DISTINCT FROM(original.oid,original.proowner,original.proacl,original.prolang,original.prosecdef,original.proleakproof,original.proisstrict,original.proparallel,original.provolatile,original.procost,original.prorows,original.proconfig,original.proargnames) THEN
  RAISE EXCEPTION 'legacy guard attributes or exact preserved body changed';END IF;
END;
$patch$;


DO $patch$
DECLARE original record; current_meta record; definition text; body text; point integer;
 branch text:=$native_branch$  IF NEW.native_approval_id IS NOT NULL THEN
    IF TG_OP='INSERT' THEN
      PERFORM eogp.audit_native_event_plan_share(to_jsonb(NEW),NULL);
    ELSE
      PERFORM eogp.audit_native_event_plan_share(to_jsonb(NEW),to_jsonb(OLD));
    END IF;
    RETURN NEW;
  END IF;
$native_branch$;
BEGIN
 SELECT p.oid,p.prosrc,p.proowner,p.proacl,p.prolang,p.prosecdef,p.proleakproof,p.proisstrict,p.proparallel,p.provolatile,p.procost,p.prorows,p.proconfig,p.proargnames
  INTO original FROM pg_proc p WHERE p.oid='eogp.enforce_venue_snapshot_share_grant()'::regprocedure;
 IF encode(sha256(convert_to(original.prosrc,'UTF8')),'hex')<>'427641431a4fb1a789bf56afc7d9b9cad9481db3453d70455bef9346926415a4' THEN
  RAISE EXCEPTION 'unexpected original body for eogp.enforce_venue_snapshot_share_grant()';END IF;
 point:=strpos(original.prosrc,E'\nBEGIN\n');IF point=0 THEN RAISE EXCEPTION 'original guard entry missing';END IF;
 body:=substr(original.prosrc,1,point+6)||branch||substr(original.prosrc,point+7);
 definition:=pg_get_functiondef(original.oid);
 IF length(definition)-length(replace(definition,original.prosrc,''))<>length(original.prosrc) THEN
  RAISE EXCEPTION 'original guard definition is not uniquely embedded';END IF;
 EXECUTE replace(definition,original.prosrc,body);
 SELECT p.oid,p.prosrc,p.proowner,p.proacl,p.prolang,p.prosecdef,p.proleakproof,p.proisstrict,p.proparallel,p.provolatile,p.procost,p.prorows,p.proconfig,p.proargnames
  INTO current_meta FROM pg_proc p WHERE p.oid='eogp.enforce_venue_snapshot_share_grant()'::regprocedure;
 IF current_meta.prosrc IS DISTINCT FROM body OR(current_meta.oid,current_meta.proowner,current_meta.proacl,current_meta.prolang,current_meta.prosecdef,current_meta.proleakproof,current_meta.proisstrict,current_meta.proparallel,current_meta.provolatile,current_meta.procost,current_meta.prorows,current_meta.proconfig,current_meta.proargnames)
  IS DISTINCT FROM(original.oid,original.proowner,original.proacl,original.prolang,original.prosecdef,original.proleakproof,original.proisstrict,original.proparallel,original.provolatile,original.procost,original.prorows,original.proconfig,original.proargnames) THEN
  RAISE EXCEPTION 'legacy guard attributes or exact preserved body changed';END IF;
END;
$patch$;


DO $patch$
DECLARE original record; current_meta record; definition text; body text; point integer;
 branch text:=$native_branch$  IF NEW.native_approval_id IS NOT NULL THEN
    PERFORM eogp.assert_native_event_plan_share(to_jsonb(NEW),NULL);
    RETURN NEW;
  END IF;
$native_branch$;
BEGIN
 SELECT p.oid,p.prosrc,p.proowner,p.proacl,p.prolang,p.prosecdef,p.proleakproof,p.proisstrict,p.proparallel,p.provolatile,p.procost,p.prorows,p.proconfig,p.proargnames
  INTO original FROM pg_proc p WHERE p.oid='eogp.require_venue_snapshot_share_action()'::regprocedure;
 IF encode(sha256(convert_to(original.prosrc,'UTF8')),'hex')<>'8f8b96d8dfa712638d70992189eab6ad3421f0098521592d41bc936cc324fcef' THEN
  RAISE EXCEPTION 'unexpected original body for eogp.require_venue_snapshot_share_action()';END IF;
 point:=strpos(original.prosrc,E'\nBEGIN\n');IF point=0 THEN RAISE EXCEPTION 'original guard entry missing';END IF;
 body:=substr(original.prosrc,1,point+6)||branch||substr(original.prosrc,point+7);
 definition:=pg_get_functiondef(original.oid);
 IF length(definition)-length(replace(definition,original.prosrc,''))<>length(original.prosrc) THEN
  RAISE EXCEPTION 'original guard definition is not uniquely embedded';END IF;
 EXECUTE replace(definition,original.prosrc,body);
 SELECT p.oid,p.prosrc,p.proowner,p.proacl,p.prolang,p.prosecdef,p.proleakproof,p.proisstrict,p.proparallel,p.provolatile,p.procost,p.prorows,p.proconfig,p.proargnames
  INTO current_meta FROM pg_proc p WHERE p.oid='eogp.require_venue_snapshot_share_action()'::regprocedure;
 IF current_meta.prosrc IS DISTINCT FROM body OR(current_meta.oid,current_meta.proowner,current_meta.proacl,current_meta.prolang,current_meta.prosecdef,current_meta.proleakproof,current_meta.proisstrict,current_meta.proparallel,current_meta.provolatile,current_meta.procost,current_meta.prorows,current_meta.proconfig,current_meta.proargnames)
  IS DISTINCT FROM(original.oid,original.proowner,original.proacl,original.prolang,original.prosecdef,original.proleakproof,original.proisstrict,original.proparallel,original.provolatile,original.procost,original.prorows,original.proconfig,original.proargnames) THEN
  RAISE EXCEPTION 'legacy guard attributes or exact preserved body changed';END IF;
END;
$patch$;



-- runtime-grants.sql
GRANT EXECUTE ON FUNCTION
    eogp.read_native_event_plan(uuid,uuid,uuid,uuid,uuid,uuid,integer),
    eogp.review_native_event_plan(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],text,uuid),
    eogp.adopt_native_event_plan(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid[],text,uuid,uuid,text,uuid,boolean),
    eogp.assert_native_event_plan_command_final(uuid,uuid,uuid,uuid,boolean),
    eogp.list_native_event_plan_source_approvals(uuid,uuid,uuid,uuid,integer),
    eogp.withdraw_native_event_plan(uuid,uuid,uuid,uuid,uuid,text,boolean),
    eogp.assert_native_event_plan_withdrawal_final(uuid,uuid,uuid,uuid) TO eventor_runtime;
