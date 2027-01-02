-- ADR0104. UNPUBLISHED candidate287; complete workflow acceptance remains pending.
-- Existing notification identities remain canonical. These private sidecars do
-- not grant runtime/worker direct access or feed a structured source to legacy readers.
CREATE TABLE eogp.email_studio_templates (
 organization_id uuid NOT NULL,template_id uuid NOT NULL,created_by_membership_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,template_id),
 FOREIGN KEY(organization_id,template_id) REFERENCES eogp.notification_templates(organization_id,id),
 FOREIGN KEY(organization_id,created_by_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
CREATE TABLE eogp.email_studio_policies (
 organization_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 mode text NOT NULL CHECK(mode IN('single_operator','independent_review')),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,reason text NOT NULL,
 command_id uuid NOT NULL,recorded_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id) REFERENCES eogp.organizations(id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id)
);
CREATE TABLE eogp.email_studio_versions (
 organization_id uuid NOT NULL,template_id uuid NOT NULL,version integer NOT NULL CHECK(version BETWEEN 1 AND 999999999),
 previous_version integer,action text NOT NULL CHECK(action IN('save','submit','approve','return','publish','retire')),
 stage text NOT NULL CHECK(stage IN('draft','in_review','approved','published','retired')),
 title text NOT NULL,source jsonb NOT NULL,source_fingerprint text NOT NULL CHECK(source_fingerprint~'^[a-f0-9]{64}$'),
 notification_revision_id uuid NOT NULL,policy_version integer,
 source_author_membership_id uuid NOT NULL,source_author_user_id uuid NOT NULL,reviewer_membership_id uuid,reviewer_staff_session_id uuid,reviewer_user_id uuid,
 render_manifest jsonb,
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,reason text NOT NULL,
 command_id uuid NOT NULL,recorded_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,template_id,version),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,template_id) REFERENCES eogp.email_studio_templates(organization_id,template_id),
 FOREIGN KEY(organization_id,template_id,previous_version) REFERENCES eogp.email_studio_versions(organization_id,template_id,version),
 FOREIGN KEY(organization_id,template_id,notification_revision_id) REFERENCES eogp.notification_template_revisions(organization_id,template_id,id),
 FOREIGN KEY(organization_id,policy_version) REFERENCES eogp.email_studio_policies(organization_id,version),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,source_author_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(organization_id,reviewer_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(source_author_user_id) REFERENCES eogp.users(id),FOREIGN KEY(reviewer_user_id) REFERENCES eogp.users(id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),FOREIGN KEY(reviewer_staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(previous_version IS NOT DISTINCT FROM CASE WHEN version>1 THEN version-1 END),
 CHECK((reviewer_membership_id IS NULL)=(reviewer_staff_session_id IS NULL)),CHECK((reviewer_membership_id IS NULL)=(reviewer_user_id IS NULL)),
 CHECK(jsonb_typeof(source)='object'),CHECK((action='publish')=(render_manifest IS NOT NULL))
);
CREATE TABLE eogp.email_studio_commands (
 organization_id uuid NOT NULL,actor_membership_id uuid NOT NULL,command_id uuid NOT NULL,
 staff_session_id uuid NOT NULL,target_id uuid NOT NULL,action text NOT NULL,request jsonb NOT NULL,receipt jsonb NOT NULL,
 completion_guard jsonb NOT NULL,recorded_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id) REFERENCES eogp.organizations(id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(jsonb_typeof(request)='object' AND jsonb_typeof(receipt)='object' AND jsonb_typeof(completion_guard)='object')
);
CREATE TABLE eogp.email_studio_test_requests (
 organization_id uuid NOT NULL,id uuid NOT NULL,template_id uuid NOT NULL,publication_version integer NOT NULL,
 notification_revision_id uuid NOT NULL,recipient_user_id uuid NOT NULL,recipient_sha256 text NOT NULL CHECK(recipient_sha256~'^[a-f0-9]{64}$'),
 recipient_ciphertext bytea NOT NULL,config_revision_id uuid NOT NULL,render_output_digest text NOT NULL CHECK(render_output_digest~'^[a-f0-9]{64}$'),
 actor_membership_id uuid NOT NULL,staff_session_id uuid NOT NULL,command_id uuid NOT NULL,
 attempt_id uuid NOT NULL,created_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,
 status text NOT NULL CHECK(status IN('queued','claimed','submitting','submitted','failed','uncertain','cancelled')),
 lease_expires_at timestamptz,submission_boundary_at timestamptz,last_failure_code text,
 uncertainty_acknowledged_at timestamptz,
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,attempt_id),UNIQUE(organization_id,actor_membership_id,command_id),
 FOREIGN KEY(organization_id,template_id,publication_version) REFERENCES eogp.email_studio_versions(organization_id,template_id,version),
 FOREIGN KEY(organization_id,template_id,notification_revision_id) REFERENCES eogp.notification_template_revisions(organization_id,template_id,id),
 FOREIGN KEY(recipient_user_id) REFERENCES eogp.users(id),
 FOREIGN KEY(organization_id,config_revision_id) REFERENCES eogp.organization_delivery_config_revisions(organization_id,id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id),
 FOREIGN KEY(staff_session_id) REFERENCES eogp.user_sessions(id),
 CHECK(isfinite(created_at) AND isfinite(expires_at) AND expires_at>created_at AND expires_at<=created_at+interval '5 minutes'),
 CHECK(lease_expires_at IS NULL OR(isfinite(lease_expires_at) AND lease_expires_at<=expires_at)),
 CHECK(status NOT IN('claimed','submitting','submitted','uncertain') OR lease_expires_at IS NOT NULL),
 CHECK(status NOT IN('queued','claimed','cancelled') OR submission_boundary_at IS NULL),
 CHECK(submission_boundary_at IS NULL OR(lease_expires_at IS NOT NULL AND isfinite(submission_boundary_at))),
 CHECK(status NOT IN('submitting','submitted','uncertain') OR submission_boundary_at IS NOT NULL),
 CHECK(last_failure_code IS NULL OR last_failure_code IN('WORKER_STOPPED','AUTHORITY_CHANGED','SOURCE_CHANGED','CONFIG_CHANGED','SELF_ADDRESS_CHANGED','REQUEST_EXPIRED','LEASE_EXPIRED','MULTIPART_UNSUPPORTED','MANIFEST_CHANGED','SELF_ADDRESS_INVALID','MESSAGE_ID_INVALID','CONTACT_CIPHERTEXT_INVALID','DELIVERY_CREDENTIALS_INVALID','SMTP_CONNECTION','SMTP_TIMEOUT','SMTP_4XX','SMTP_5XX','SMTP_TLS','SMTP_TEMPLATE_INVALID','SMTP_UNKNOWN'))
);
CREATE TABLE eogp.email_studio_test_events (
 organization_id uuid NOT NULL,test_id uuid NOT NULL,sequence integer NOT NULL CHECK(sequence>0),attempt_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('queued','claimed','submission_started','submitted','failed','uncertain','cancelled','uncertainty_acknowledged','late_completion')),
 observed_outcome text CHECK(observed_outcome IN('submitted','failed','uncertain')),failure_code text,
 actor_membership_id uuid,recorded_at timestamptz NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,test_id,sequence),
 FOREIGN KEY(organization_id,test_id,attempt_id) REFERENCES eogp.email_studio_test_requests(organization_id,id,attempt_id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES eogp.organization_memberships(organization_id,id)
);
-- Same closed, non-RLS tenant-discovery queue pattern as existing email adapters.
-- It contains only organization IDs and a next due time, never source or recipients.
CREATE TABLE eogp.email_studio_test_tenants (
 organization_id uuid PRIMARY KEY REFERENCES eogp.organizations(id),available_at timestamptz NOT NULL
);
REVOKE ALL ON eogp.email_studio_test_tenants FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker;
DO $$ DECLARE selected text; BEGIN
 FOREACH selected IN ARRAY ARRAY['email_studio_templates','email_studio_policies','email_studio_versions','email_studio_commands','email_studio_test_requests','email_studio_test_events'] LOOP
  EXECUTE format('ALTER TABLE eogp.%I ENABLE ROW LEVEL SECURITY',selected);
  EXECUTE format('ALTER TABLE eogp.%I FORCE ROW LEVEL SECURITY',selected);
  EXECUTE format('CREATE POLICY tenant_isolation ON eogp.%I USING(organization_id=eogp.current_organization_id()) WITH CHECK(organization_id=eogp.current_organization_id())',selected);
  EXECUTE format('REVOKE ALL ON eogp.%I FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',selected);
  IF selected<>'email_studio_test_requests' THEN EXECUTE format('CREATE TRIGGER email_studio_history_immutable BEFORE UPDATE OR DELETE ON eogp.%I FOR EACH ROW EXECUTE FUNCTION eogp.guard_timetable_history()',selected);END IF;
 END LOOP;
END $$;

CREATE FUNCTION eogp.email_studio_hash(p_value jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT encode(sha256(convert_to(p_value::text,'UTF8')),'hex') $$;
CREATE FUNCTION eogp.email_studio_text(p_value jsonb,p_min integer,p_max integer) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE value text;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'email text required' USING ERRCODE='22023';END IF;
 value:=p_value#>>'{}';
 IF length(value) NOT BETWEEN p_min AND p_max OR value~'[[:cntrl:]]' THEN RAISE EXCEPTION 'invalid email text' USING ERRCODE='22023';END IF;
 RETURN value;
END $$;
CREATE FUNCTION eogp.email_studio_inline(p_value jsonb,p_header boolean,p_plain boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE item jsonb;mark jsonb;kind text;last_rank integer;rank integer;href text;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'array' OR jsonb_array_length(p_value)>(CASE WHEN p_header THEN 30 ELSE 1000 END) THEN RAISE EXCEPTION 'bounded email inline array required' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_value) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'email inline object required' USING ERRCODE='22023';END IF;
  kind:=item->>'type';
  IF kind='hardBreak' THEN
   IF p_header OR item<>'{"type":"hardBreak"}'::jsonb THEN RAISE EXCEPTION 'unsupported email line break' USING ERRCODE='22023';END IF;
   CONTINUE;
  ELSIF kind='text' THEN
   IF item-ARRAY['type','text','marks']<>'{}' OR NOT(item?&ARRAY['type','text','marks']) THEN RAISE EXCEPTION 'documented email text fields required' USING ERRCODE='22023';END IF;
   PERFORM eogp.email_studio_text(item->'text',1,2000);
  ELSIF kind='field' THEN
   IF item-ARRAY['type','id','key','marks']<>'{}' OR NOT(item?&ARRAY['type','id','key','marks'])
    OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string' OR(item->>'id')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR jsonb_typeof(item->'key') IS DISTINCT FROM 'string' OR(item->>'key') NOT IN('organization.name','booking.reference','booking.title','booking.startsAt','booking.endsAt','booking.timezone','booking.publicVenue')
    THEN RAISE EXCEPTION 'supported typed email field required' USING ERRCODE='22023';END IF;
  ELSE RAISE EXCEPTION 'unsupported email inline type' USING ERRCODE='22023';END IF;
  IF jsonb_typeof(item->'marks') IS DISTINCT FROM 'array' OR jsonb_array_length(item->'marks')>5 OR((p_header OR p_plain) AND item->'marks'<>'[]') THEN RAISE EXCEPTION 'unsupported email marks' USING ERRCODE='22023';END IF;
  last_rank:=0;
  FOR mark IN SELECT value FROM jsonb_array_elements(item->'marks') LOOP
   rank:=array_position(ARRAY['bold','italic','underline','strike','link'],mark->>'type');
   IF jsonb_typeof(mark) IS DISTINCT FROM 'object' OR rank IS NULL OR rank<=last_rank THEN RAISE EXCEPTION 'unique canonical email marks required' USING ERRCODE='22023';END IF;
   last_rank:=rank;
   IF rank<5 THEN
    IF mark-ARRAY['type']<>'{}' THEN RAISE EXCEPTION 'unsupported email mark attributes' USING ERRCODE='22023';END IF;
   ELSE
    IF mark-ARRAY['type','href']<>'{}' OR NOT(mark?&ARRAY['type','href']) THEN RAISE EXCEPTION 'documented email link fields required' USING ERRCODE='22023';END IF;
    href:=eogp.email_studio_text(mark->'href',1,2048);
    IF href~'[[:space:]]|%0[aAdD]' OR position(chr(92) in href)>0
     OR(href~*'^mailto:' AND substring(href from 8)~'[][():"]')
     OR NOT(href~*'^https://[^/?#@[:space:]]+(/[^?#[:space:]]*)?$' OR href~*'^mailto:[^@,;<>?#[:space:]]+@[^@,;<>?#[:space:]]+\.[^@,;<>?#[:space:]]+$')
     THEN RAISE EXCEPTION 'public static email link required' USING ERRCODE='22023';END IF;
   END IF;
  END LOOP;
 END LOOP;
END $$;
CREATE FUNCTION eogp.email_studio_blocks(p_value jsonb,p_depth integer DEFAULT 0,p_list boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE item jsonb;kind text;keys text[];
BEGIN
 IF p_depth>8 OR jsonb_typeof(p_value) IS DISTINCT FROM 'array' OR jsonb_array_length(p_value)>200 THEN RAISE EXCEPTION 'bounded email block array required' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_value) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string' OR(item->>'id')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RAISE EXCEPTION 'stable email block identity required' USING ERRCODE='22023';END IF;
  kind:=item->>'type';
  keys:=CASE kind WHEN 'paragraph' THEN ARRAY['type','id','align','content'] WHEN 'heading' THEN ARRAY['type','id','align','level','content'] WHEN 'horizontalRule' THEN ARRAY['type','id'] ELSE ARRAY['type','id','content'] END;
  IF item-keys<>'{}' OR NOT(item?&keys) OR(p_list AND kind IS DISTINCT FROM 'listItem') THEN RAISE EXCEPTION 'documented email block fields required' USING ERRCODE='22023';END IF;
  IF kind IN('paragraph','heading') THEN
   IF jsonb_typeof(item->'align') IS DISTINCT FROM 'string' OR(item->>'align') NOT IN('start','center','end') OR(kind='heading' AND(jsonb_typeof(item->'level') IS DISTINCT FROM 'number' OR item->'level' NOT IN('1'::jsonb,'2'::jsonb,'3'::jsonb))) THEN RAISE EXCEPTION 'unsupported email block formatting' USING ERRCODE='22023';END IF;
   PERFORM eogp.email_studio_inline(item->'content',false);
  ELSIF kind='horizontalRule' THEN NULL;
  ELSIF kind='blockquote' THEN PERFORM eogp.email_studio_blocks(item->'content',p_depth+1);
  ELSIF kind IN('bulletList','orderedList') THEN
   IF item->'content'='[]' THEN RAISE EXCEPTION 'email list item required' USING ERRCODE='22023';END IF;
   PERFORM eogp.email_studio_blocks(item->'content',p_depth+1,true);
  ELSIF kind='listItem' AND p_list THEN
   IF (item#>>'{content,0,type}') IS DISTINCT FROM 'paragraph' THEN RAISE EXCEPTION 'email list begins with paragraph' USING ERRCODE='22023';END IF;
   PERFORM eogp.email_studio_blocks(item->'content',p_depth+1);
  ELSE RAISE EXCEPTION 'unsupported email block type' USING ERRCODE='22023';END IF;
 END LOOP;
END $$;
CREATE FUNCTION eogp.email_studio_document(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
DECLARE node_count integer;block_count integer;field_count integer;unique_ids integer;text_length integer;link_count integer;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR p_value-ARRAY['schemaVersion','purpose','mode','locale','catalogueVersion','subject','preheader','body','plainText']<>'{}'
  OR NOT(p_value?&ARRAY['schemaVersion','purpose','mode','locale','catalogueVersion','subject','preheader','body','plainText'])
  OR p_value->'schemaVersion' IS DISTINCT FROM '1'::jsonb OR p_value->'purpose' IS DISTINCT FROM '"booking_notice"'::jsonb
  OR p_value->'mode' IS DISTINCT FROM '"rich_email"'::jsonb OR p_value->'catalogueVersion' IS DISTINCT FROM '"booking_notice_v1"'::jsonb
  OR p_value->'locale' NOT IN('"en"'::jsonb,'"bs-BA"'::jsonb) OR octet_length(p_value::text)>393216 THEN RAISE EXCEPTION 'documented bounded email document required' USING ERRCODE='22023';END IF;
 PERFORM eogp.email_studio_inline(p_value->'subject',true);PERFORM eogp.email_studio_inline(p_value->'preheader',true);PERFORM eogp.email_studio_blocks(p_value->'body');
 IF p_value->'plainText'='{"mode":"generated"}'::jsonb THEN NULL;
 ELSIF jsonb_typeof(p_value->'plainText')='object' AND(p_value->'plainText')-ARRAY['mode','content']='{}' AND(p_value->'plainText')?&ARRAY['mode','content'] AND p_value#>'{plainText,mode}'='"authored"'::jsonb THEN PERFORM eogp.email_studio_inline(p_value#>'{plainText,content}',false,true);
 ELSE RAISE EXCEPTION 'documented email text alternative required' USING ERRCODE='22023';END IF;
 WITH RECURSIVE tree(value) AS(
  SELECT p_value UNION ALL SELECT child.value FROM tree CROSS JOIN LATERAL(
   SELECT value FROM jsonb_each(CASE WHEN jsonb_typeof(tree.value)='object' THEN tree.value ELSE '{}' END)
   UNION ALL SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(tree.value)='array' THEN tree.value ELSE '[]' END)
  )child
 ) SELECT count(*) FILTER(WHERE value->>'type' IN('paragraph','heading','blockquote','bulletList','orderedList','listItem','horizontalRule','text','field','hardBreak')),
  count(*) FILTER(WHERE value->>'type' IN('paragraph','heading','blockquote','bulletList','orderedList','listItem','horizontalRule')),
  count(*) FILTER(WHERE value?'id'),count(DISTINCT value->>'id') FILTER(WHERE value?'id'),
  coalesce(sum(length(value->>'text')) FILTER(WHERE value->>'type'='text'),0),count(*) FILTER(WHERE value->>'type'='link')
 INTO node_count,block_count,field_count,unique_ids,text_length,link_count FROM tree;
 IF node_count>2000 OR block_count>200 OR field_count<>unique_ids OR text_length>24000 OR link_count>20 THEN RAISE EXCEPTION 'email source limit or identity collision' USING ERRCODE='22023';END IF;
 RETURN p_value;
END $$;

CREATE FUNCTION eogp.email_studio_actor(p_org uuid,p_actor uuid,p_staff uuid,p_delivery boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE code text;required text[]:=ARRAY['organization.manage'];now_at timestamptz;
BEGIN
 IF eogp.current_organization_id() IS DISTINCT FROM p_org OR nullif(current_setting('app.actor_membership_id',true),'')::uuid IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'actual email Studio actor required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM 1 FROM eogp.user_sessions s JOIN eogp.organization_memberships m ON m.organization_id=s.organization_id AND m.id=s.membership_id AND m.user_id=s.user_id
  JOIN eogp.users u ON u.id=s.user_id JOIN eogp.organizations o ON o.id=s.organization_id
  WHERE s.id=p_staff AND s.organization_id=p_org AND s.membership_id=p_actor AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
   AND m.status='active' AND u.status='active' AND o.status='active' FOR SHARE OF m,u FOR NO KEY UPDATE OF o;
 IF NOT FOUND THEN RAISE EXCEPTION 'current email Studio session required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_staff AND organization_id=p_org AND membership_id=p_actor AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF p_delivery THEN required:=array_append(required,'organization.delivery.manage');END IF;
 FOREACH code IN ARRAY required LOOP PERFORM eogp.assert_staff_event_replay_permission(p_org,NULL,p_actor,code);END LOOP;
 PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL AND g.scope_kind='organization' AND rp.permission_code=ANY(required)
  ORDER BY g.id,rp.permission_code FOR SHARE OF g,rp;
 now_at:=clock_timestamp();
 IF NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_staff AND organization_id=p_org AND membership_id=p_actor AND revoked_at IS NULL AND expires_at>now_at) THEN RAISE EXCEPTION 'email Studio session expired during wait' USING ERRCODE='42501';END IF;
 FOREACH code IN ARRAY required LOOP
  IF NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
   WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>now_at) AND g.scope_kind='organization' AND rp.permission_code=code)
   THEN RAISE EXCEPTION 'email Studio authority expired during wait' USING ERRCODE='42501';END IF;
 END LOOP;
END $$;

CREATE FUNCTION eogp.email_studio_is_registered(p_org uuid,p_template uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
 SELECT p_org=eogp.current_organization_id() AND EXISTS(SELECT 1 FROM eogp.email_studio_templates WHERE organization_id=p_org AND template_id=p_template)
$$;
CREATE FUNCTION eogp.guard_email_studio_notification_lineage() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,eogp AS $$
DECLARE row_value jsonb;template uuid;
BEGIN
 -- Check both parents so a registered row cannot escape by renaming or moving.
 -- Existing legacy rows, including any similar code prefix, stay unaffected.
 IF current_user<>'eventor_owner' THEN
  FOR row_value IN SELECT value FROM jsonb_array_elements(jsonb_build_array(CASE WHEN TG_OP<>'INSERT' THEN to_jsonb(OLD) END,CASE WHEN TG_OP<>'DELETE' THEN to_jsonb(NEW) END)) LOOP
   template:=CASE WHEN TG_TABLE_NAME='notification_templates' THEN(row_value->>'id')::uuid ELSE(row_value->>'template_id')::uuid END;
   IF eogp.email_studio_is_registered((row_value->>'organization_id')::uuid,template) THEN RAISE EXCEPTION 'Studio lineage requires owning commands' USING ERRCODE='42501';END IF;
  END LOOP;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $$;
CREATE TRIGGER email_studio_template_writer BEFORE INSERT OR UPDATE OR DELETE ON eogp.notification_templates FOR EACH ROW EXECUTE FUNCTION eogp.guard_email_studio_notification_lineage();
CREATE TRIGGER email_studio_revision_writer BEFORE INSERT OR UPDATE OR DELETE ON eogp.notification_template_revisions FOR EACH ROW EXECUTE FUNCTION eogp.guard_email_studio_notification_lineage();

CREATE FUNCTION eogp.guard_email_studio_legacy_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
DECLARE revision uuid:=(to_jsonb(NEW)->>'template_revision_id')::uuid;
BEGIN
 IF revision IS NOT NULL AND EXISTS(SELECT 1 FROM eogp.email_studio_versions WHERE organization_id=NEW.organization_id AND notification_revision_id=revision) THEN
  RAISE EXCEPTION 'structured email requires a supported owning adapter' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER email_studio_invitation_adapter BEFORE INSERT ON eogp.invitation_revisions FOR EACH ROW EXECUTE FUNCTION eogp.guard_email_studio_legacy_reference();
CREATE TRIGGER email_studio_campaign_adapter BEFORE INSERT OR UPDATE ON eogp.event_notification_campaigns FOR EACH ROW EXECUTE FUNCTION eogp.guard_email_studio_legacy_reference();

CREATE UNIQUE INDEX email_studio_audit_command_idx ON eogp.audit_events(organization_id,actor_membership_id,(safe_metadata->>'commandId')) WHERE action LIKE 'email.studio.%.v1';
CREATE TRIGGER email_studio_audit_writer BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action LIKE 'email.studio.%.v1') EXECUTE FUNCTION eogp.guard_timetable_audit_writer();

CREATE FUNCTION eogp.email_studio_version_receipt(p_row eogp.email_studio_versions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT jsonb_build_object('templateId',p_row.template_id,'version',p_row.version,'action',p_row.action,'stage',p_row.stage,
  'notificationRevisionId',p_row.notification_revision_id,'sourceFingerprint',p_row.source_fingerprint,'policyVersion',p_row.policy_version,
  'actorMembershipId',p_row.actor_membership_id,'commandId',p_row.command_id,'recordedAt',p_row.recorded_at)
$$;
CREATE FUNCTION eogp.email_studio_record_command(p_org uuid,p_actor uuid,p_staff uuid,p_target uuid,p_command uuid,p_action text,p_input jsonb,p_receipt jsonb,p_guard jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN
 SET CONSTRAINTS email_studio_command_complete DEFERRED;
 INSERT INTO eogp.email_studio_commands(organization_id,actor_membership_id,command_id,staff_session_id,target_id,action,request,receipt,completion_guard,recorded_at)
  VALUES(p_org,p_actor,p_command,p_staff,p_target,p_action,p_input,p_receipt,p_guard,clock_timestamp());
 INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata)
  VALUES(p_org,p_org,p_actor,'membership','email.studio.'||p_action||'.v1',CASE WHEN p_action LIKE 'test.%' THEN 'email_studio_test' ELSE 'notification_template' END,p_target,p_receipt);
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key)
  VALUES(p_org,'email.studio.changed.v1',CASE WHEN p_action LIKE 'test.%' THEN 'email_studio_test' ELSE 'notification_template' END,p_target,p_receipt,'email-studio:'||p_actor::text||':'||p_command::text);
END $$;
CREATE FUNCTION eogp.recover_email_studio_command(p_org uuid,p_actor uuid,p_staff uuid,p_target uuid,p_command uuid,p_action text,p_input jsonb,p_current boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.email_studio_commands;
BEGIN
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff,p_action LIKE 'test.%');
 SELECT * INTO r FROM eogp.email_studio_commands WHERE organization_id=p_org AND actor_membership_id=p_actor AND command_id=p_command;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF r.target_id IS DISTINCT FROM p_target OR r.action IS DISTINCT FROM p_action OR r.request IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'original email Studio command meaning differs' USING ERRCODE='P2871';END IF;
 IF p_current THEN
  IF r.staff_session_id IS DISTINCT FROM p_staff THEN RAISE EXCEPTION 'fresh email command session differs' USING ERRCODE='P2871';END IF;
  PERFORM eogp.email_studio_assert_command_current(r);
 END IF;
 IF r.receipt->>'commandId' IS DISTINCT FROM p_command::text THEN RAISE EXCEPTION 'email Studio receipt is incomplete' USING ERRCODE='55000';END IF;
 RETURN r.receipt;
END $$;
CREATE FUNCTION eogp.email_studio_policy_review(p_org uuid,p_actor uuid,p_expected integer,p_mode text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,eogp AS $$
 SELECT eogp.email_studio_hash(jsonb_build_array('email-policy-v1',p_org,p_actor,p_expected,p_mode))
$$;
CREATE FUNCTION eogp.configure_email_studio_policy(p_org uuid,p_actor uuid,p_staff uuid,p_command uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE current_version integer;original jsonb;r eogp.email_studio_policies;receipt jsonb;
BEGIN
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff);
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:email-studio:'||p_org::text,0));
 original:=eogp.recover_email_studio_command(p_org,p_actor,p_staff,p_org,p_command,'policy',p_input);
 IF original IS NOT NULL THEN RETURN jsonb_build_object('createdNow',false,'receipt',original);END IF;
 IF p_command IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input-ARRAY['expectedVersion','mode','reviewFingerprint','reviewed','acknowledgedPolicy','reason']<>'{}'
  OR NOT(p_input?&ARRAY['expectedVersion','mode','reviewFingerprint','reviewed','acknowledgedPolicy','reason'])
  OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number' OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$'
  OR p_input->'mode' NOT IN('"single_operator"'::jsonb,'"independent_review"'::jsonb) OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR p_input->'acknowledgedPolicy' IS DISTINCT FROM 'true'::jsonb
  THEN RAISE EXCEPTION 'explicit documented email publication policy required' USING ERRCODE='22023';END IF;
 SELECT coalesce(max(version),0) INTO current_version FROM eogp.email_studio_policies WHERE organization_id=p_org;
 IF current_version<>(p_input->>'expectedVersion')::integer OR current_version>=999999999 OR p_input->>'reviewFingerprint' IS DISTINCT FROM eogp.email_studio_policy_review(p_org,p_actor,current_version,p_input->>'mode') THEN RAISE EXCEPTION 'email publication policy review changed' USING ERRCODE='P2871';END IF;
 r.organization_id:=p_org;r.version:=current_version+1;r.mode:=p_input->>'mode';r.actor_membership_id:=p_actor;r.staff_session_id:=p_staff;r.command_id:=p_command;r.reason:=eogp.email_studio_text(p_input->'reason',2,2000);r.recorded_at:=clock_timestamp();
 INSERT INTO eogp.email_studio_policies SELECT r.*;
 receipt:=jsonb_build_object('policyVersion',r.version,'mode',r.mode,'actorMembershipId',p_actor,'commandId',p_command,'recordedAt',r.recorded_at);
 PERFORM eogp.email_studio_record_command(p_org,p_actor,p_staff,p_org,p_command,'policy',p_input,receipt,jsonb_build_object('kind','policy','version',r.version));
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END $$;
CREATE FUNCTION eogp.email_studio_review(p_org uuid,p_actor uuid,p_head eogp.email_studio_versions,p_policy eogp.email_studio_policies,p_manifest jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,eogp AS $$
 SELECT eogp.email_studio_hash(jsonb_build_array('rich-email-review-v1',p_org,p_actor,p_head.template_id,p_head.version,p_head.source_fingerprint,p_head.notification_revision_id,
  p_head.source_author_membership_id,p_head.source_author_user_id,p_head.reviewer_membership_id,p_head.reviewer_staff_session_id,p_head.reviewer_user_id,p_policy.version,p_policy.mode,p_manifest))
$$;
CREATE FUNCTION eogp.email_studio_manifest(p_source jsonb,p_manifest jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF jsonb_typeof(p_manifest) IS DISTINCT FROM 'object'
  OR p_manifest-ARRAY['rendererVersion','catalogueVersion','projectionType','profile','locale','subject','preheader','html','text','generatedText','plainTextDiffers','usedFields','outputDigest']<>'{}'
  OR NOT(p_manifest?&ARRAY['rendererVersion','catalogueVersion','projectionType','profile','locale','subject','preheader','html','text','generatedText','plainTextDiffers','usedFields','outputDigest'])
  OR p_manifest->'rendererVersion' IS DISTINCT FROM '"rich_email_v1"'::jsonb OR p_manifest->'catalogueVersion' IS DISTINCT FROM '"booking_notice_v1"'::jsonb
  OR p_manifest->'projectionType' IS DISTINCT FROM '"synthetic_booking_notice_v1"'::jsonb OR p_manifest->'profile' IS DISTINCT FROM '"normal"'::jsonb
  OR p_manifest->'locale' IS DISTINCT FROM p_source->'locale' OR jsonb_typeof(p_manifest->'outputDigest') IS DISTINCT FROM 'string' OR(p_manifest->>'outputDigest')!~'^[a-f0-9]{64}$'
  OR jsonb_typeof(p_manifest->'html') IS DISTINCT FROM 'string' OR octet_length(p_manifest->>'html')>262144
  OR jsonb_typeof(p_manifest->'text') IS DISTINCT FROM 'string' OR octet_length(p_manifest->>'text')>131072 OR length(btrim(p_manifest->>'text'))=0
  OR jsonb_typeof(p_manifest->'generatedText') IS DISTINCT FROM 'string' OR octet_length(p_manifest->>'generatedText')>131072
  OR jsonb_typeof(p_manifest->'plainTextDiffers') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_manifest->'usedFields') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'exact supported synthetic email render manifest required' USING ERRCODE='22023';END IF;
 PERFORM eogp.email_studio_text(p_manifest->'subject',1,300);PERFORM eogp.email_studio_text(p_manifest->'preheader',0,500);
END $$;
CREATE FUNCTION eogp.email_studio_reviewer_current(p_org uuid,p_author uuid,p_author_user uuid,p_reviewer uuid,p_staff uuid,p_expected_reviewer_user uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE reviewer_user uuid;now_at timestamptz;
BEGIN
 SELECT m.user_id INTO reviewer_user FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=p_org AND m.id=p_reviewer AND m.status='active' AND u.status='active' FOR SHARE OF m,u;
 PERFORM 1 FROM eogp.user_sessions WHERE id=p_staff AND organization_id=p_org AND membership_id=p_reviewer FOR SHARE;
 PERFORM 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id
  WHERE g.organization_id=p_org AND g.membership_id=p_reviewer AND g.revoked_at IS NULL AND g.scope_kind='organization' AND rp.permission_code='organization.manage' ORDER BY g.id FOR SHARE OF g,rp;
 now_at:=clock_timestamp();
 IF reviewer_user IS NULL OR p_author_user IS NULL OR reviewer_user=p_author_user OR p_reviewer IS NOT DISTINCT FROM p_author OR(p_expected_reviewer_user IS NOT NULL AND reviewer_user IS DISTINCT FROM p_expected_reviewer_user)
  OR NOT EXISTS(SELECT 1 FROM eogp.user_sessions WHERE id=p_staff AND organization_id=p_org AND membership_id=p_reviewer AND user_id=reviewer_user AND revoked_at IS NULL AND expires_at>now_at)
  OR NOT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=p_org AND g.membership_id=p_reviewer AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>now_at) AND g.scope_kind='organization' AND rp.permission_code='organization.manage')
  THEN RAISE EXCEPTION 'current independent email reviewer required' USING ERRCODE='42501';END IF;
END $$;
CREATE FUNCTION eogp.execute_email_studio_revision(p_org uuid,p_actor uuid,p_staff uuid,p_template uuid,p_command uuid,p_action text,p_input jsonb,p_manifest jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head eogp.email_studio_versions;r eogp.email_studio_versions;policy eogp.email_studio_policies;original jsonb;fields text[];expected integer;receipt jsonb;
BEGIN
 IF p_template IS NULL OR p_command IS NULL OR p_action IS NULL OR p_action NOT IN('save','submit','approve','return','publish','retire') THEN RAISE EXCEPTION 'explicit email Studio command required' USING ERRCODE='22023';END IF;
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff);
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:email-studio:'||p_org::text,0));
 original:=eogp.recover_email_studio_command(p_org,p_actor,p_staff,p_template,p_command,p_action,p_input);
 IF original IS NOT NULL THEN RETURN jsonb_build_object('createdNow',false,'receipt',original);END IF;
 fields:=CASE WHEN p_action='save' THEN ARRAY['expectedVersion','title','source','reason'] ELSE ARRAY['expectedVersion','reviewFingerprint','reviewed','reason'] END;
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input-fields<>'{}' OR NOT(p_input?&fields) OR jsonb_typeof(p_input->'expectedVersion') IS DISTINCT FROM 'number'
  OR(p_input->>'expectedVersion')!~'^(0|[1-9][0-9]{0,8})$' THEN RAISE EXCEPTION 'documented email Studio command fields required' USING ERRCODE='22023';END IF;
 expected:=(p_input->>'expectedVersion')::integer;
 SELECT * INTO head FROM eogp.email_studio_versions WHERE organization_id=p_org AND template_id=p_template ORDER BY version DESC LIMIT 1;
 IF expected<>coalesce(head.version,0) OR expected>=999999999 OR head.stage='retired' THEN RAISE EXCEPTION 'email template changed or retired' USING ERRCODE='P2871';END IF;
 SELECT * INTO policy FROM eogp.email_studio_policies WHERE organization_id=p_org ORDER BY version DESC LIMIT 1;
 IF p_action<>'save' THEN
  IF head.version IS NULL OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'explicit saved email review required' USING ERRCODE='22023';END IF;
  IF p_input->>'reviewFingerprint' IS DISTINCT FROM eogp.email_studio_review(p_org,p_actor,head,policy,p_manifest) THEN RAISE EXCEPTION 'email review changed' USING ERRCODE='P2871';END IF;
 END IF;
 r:=head;r.organization_id:=p_org;r.template_id:=p_template;r.version:=expected+1;r.previous_version:=head.version;r.action:=p_action;
 r.actor_membership_id:=p_actor;r.staff_session_id:=p_staff;r.command_id:=p_command;r.reason:=eogp.email_studio_text(p_input->'reason',2,2000);r.recorded_at:=clock_timestamp();r.render_manifest:=NULL;
 IF p_action='save' THEN
  r.source:=eogp.email_studio_document(p_input->'source');r.title:=eogp.email_studio_text(p_input->'title',2,250);r.source_fingerprint:=eogp.email_studio_hash(r.source);
  r.stage:='draft';r.source_author_membership_id:=p_actor;SELECT user_id INTO r.source_author_user_id FROM eogp.user_sessions WHERE id=p_staff;r.reviewer_membership_id:=NULL;r.reviewer_staff_session_id:=NULL;r.reviewer_user_id:=NULL;r.policy_version:=NULL;r.notification_revision_id:=gen_random_uuid();
  IF head.version IS NULL THEN
   IF EXISTS(SELECT 1 FROM eogp.notification_templates WHERE id=p_template) THEN RAISE EXCEPTION 'email identity unavailable' USING ERRCODE='P2871';END IF;
   INSERT INTO eogp.notification_templates(id,organization_id,code,purpose,status) VALUES(p_template,p_org,'studio_email_'||p_template::text,'booking_notice','active');
   INSERT INTO eogp.email_studio_templates(organization_id,template_id,created_by_membership_id) VALUES(p_org,p_template,p_actor);
  END IF;
  INSERT INTO eogp.notification_template_revisions(id,organization_id,template_id,revision_number,locale,subject_template,body_template,state)
   VALUES(r.notification_revision_id,p_org,p_template,r.version,r.source->>'locale','[Eventor Studio] Unsupported legacy reader','{{studio.rich_email_v1.unsupported}}','draft');
 ELSIF p_action='submit' THEN
  IF policy.version IS NULL OR policy.mode<>'independent_review' OR head.stage NOT IN('draft','in_review','approved') THEN RAISE EXCEPTION 'current independent-review policy and draft required' USING ERRCODE='P2871';END IF;
  PERFORM eogp.email_studio_manifest(r.source,p_manifest);r.stage:='in_review';r.policy_version:=policy.version;r.reviewer_membership_id:=NULL;r.reviewer_staff_session_id:=NULL;r.reviewer_user_id:=NULL;
 ELSIF p_action IN('approve','return') THEN
  IF policy.mode IS DISTINCT FROM 'independent_review' OR head.policy_version IS DISTINCT FROM policy.version OR head.stage NOT IN('in_review','approved') THEN RAISE EXCEPTION 'current submitted email required' USING ERRCODE='P2871';END IF;
  PERFORM eogp.email_studio_reviewer_current(p_org,r.source_author_membership_id,r.source_author_user_id,p_actor,p_staff);
  PERFORM eogp.email_studio_manifest(r.source,p_manifest);
  r.stage:=CASE p_action WHEN 'approve' THEN 'approved' ELSE 'draft' END;r.reviewer_membership_id:=CASE WHEN p_action='approve' THEN p_actor END;r.reviewer_staff_session_id:=CASE WHEN p_action='approve' THEN p_staff END;SELECT CASE WHEN p_action='approve' THEN user_id END INTO r.reviewer_user_id FROM eogp.user_sessions WHERE id=p_staff;
 ELSIF p_action='publish' THEN
  IF policy.version IS NULL OR(policy.mode='single_operator' AND head.stage<>'draft') OR(policy.mode='independent_review' AND(head.stage<>'approved' OR head.policy_version IS DISTINCT FROM policy.version)) THEN RAISE EXCEPTION 'configured current publication review required' USING ERRCODE='P2871';END IF;
  IF policy.mode='independent_review' THEN PERFORM eogp.email_studio_reviewer_current(p_org,r.source_author_membership_id,r.source_author_user_id,r.reviewer_membership_id,r.reviewer_staff_session_id,r.reviewer_user_id);END IF;
  PERFORM eogp.email_studio_document(r.source);PERFORM eogp.email_studio_manifest(r.source,p_manifest);
  r.stage:='published';r.policy_version:=policy.version;r.render_manifest:=p_manifest;
  UPDATE eogp.notification_template_revisions SET state='published',published_at=r.recorded_at WHERE organization_id=p_org AND template_id=p_template AND id=r.notification_revision_id AND state='draft' AND published_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'canonical email draft changed' USING ERRCODE='P2871';END IF;
 ELSE
  r.stage:='retired';UPDATE eogp.notification_templates SET status='retired' WHERE organization_id=p_org AND id=p_template;
 END IF;
 INSERT INTO eogp.email_studio_versions SELECT r.*;receipt:=eogp.email_studio_version_receipt(r);
 PERFORM eogp.email_studio_record_command(p_org,p_actor,p_staff,p_template,p_command,p_action,p_input,receipt,jsonb_build_object('kind','version','version',r.version,'policyVersion',policy.version,'sourceFingerprint',r.source_fingerprint));
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END $$;

CREATE FUNCTION eogp.email_studio_assert_command_current(p_row eogp.email_studio_commands) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE r eogp.email_studio_versions;canonical eogp.notification_template_revisions;policy eogp.email_studio_policies;
BEGIN
 PERFORM eogp.email_studio_actor(p_row.organization_id,p_row.actor_membership_id,p_row.staff_session_id,p_row.action LIKE 'test.%');
 SELECT * INTO policy FROM eogp.email_studio_policies WHERE organization_id=p_row.organization_id ORDER BY version DESC LIMIT 1;
 IF p_row.completion_guard->>'kind'='policy' THEN
  IF policy.version IS DISTINCT FROM(p_row.completion_guard->>'version')::integer OR policy.command_id IS DISTINCT FROM p_row.command_id OR policy.actor_membership_id IS DISTINCT FROM p_row.actor_membership_id OR policy.staff_session_id IS DISTINCT FROM p_row.staff_session_id THEN RAISE EXCEPTION 'email policy completion changed' USING ERRCODE='P2871';END IF;
 ELSIF p_row.completion_guard->>'kind'='version' THEN
  SELECT * INTO r FROM eogp.email_studio_versions WHERE organization_id=p_row.organization_id AND template_id=p_row.target_id ORDER BY version DESC LIMIT 1;
  SELECT * INTO canonical FROM eogp.notification_template_revisions WHERE organization_id=r.organization_id AND template_id=r.template_id AND id=r.notification_revision_id;
  IF r.version IS DISTINCT FROM(p_row.completion_guard->>'version')::integer OR r.command_id IS DISTINCT FROM p_row.command_id OR r.actor_membership_id IS DISTINCT FROM p_row.actor_membership_id OR r.staff_session_id IS DISTINCT FROM p_row.staff_session_id
   OR r.source_fingerprint IS DISTINCT FROM p_row.completion_guard->>'sourceFingerprint' OR r.source_fingerprint IS DISTINCT FROM eogp.email_studio_hash(eogp.email_studio_document(r.source))
   OR policy.version IS DISTINCT FROM(p_row.completion_guard->>'policyVersion')::integer OR p_row.receipt IS DISTINCT FROM eogp.email_studio_version_receipt(r)
   OR canonical.id IS NULL OR canonical.subject_template IS DISTINCT FROM '[Eventor Studio] Unsupported legacy reader' OR canonical.body_template IS DISTINCT FROM '{{studio.rich_email_v1.unsupported}}'
   OR canonical.locale IS DISTINCT FROM r.source->>'locale' OR NOT EXISTS(SELECT 1 FROM eogp.notification_templates WHERE organization_id=r.organization_id AND id=r.template_id AND purpose='booking_notice' AND code='studio_email_'||r.template_id::text AND status=CASE WHEN r.stage='retired' THEN 'retired' ELSE 'active' END)
   THEN RAISE EXCEPTION 'email revision completion changed' USING ERRCODE='P2871';END IF;
  IF r.action='publish' THEN
   PERFORM eogp.email_studio_manifest(r.source,r.render_manifest);
   IF canonical.state<>'published' OR canonical.published_at IS DISTINCT FROM r.recorded_at OR r.policy_version IS DISTINCT FROM policy.version THEN RAISE EXCEPTION 'email publication completion changed' USING ERRCODE='P2871';END IF;
   IF policy.mode='independent_review' THEN PERFORM eogp.email_studio_reviewer_current(r.organization_id,r.source_author_membership_id,r.source_author_user_id,r.reviewer_membership_id,r.reviewer_staff_session_id,r.reviewer_user_id);END IF;
  ELSIF r.action<>'retire' AND(canonical.state<>'draft' OR canonical.published_at IS NOT NULL) THEN RAISE EXCEPTION 'email draft completion changed' USING ERRCODE='P2871';END IF;
  IF r.action='approve' THEN PERFORM eogp.email_studio_reviewer_current(r.organization_id,r.source_author_membership_id,r.source_author_user_id,r.reviewer_membership_id,r.reviewer_staff_session_id,r.reviewer_user_id);END IF;
 ELSIF p_row.completion_guard->>'kind'='test.queue' THEN
  PERFORM eogp.email_studio_assert_test_current(p_row.organization_id,p_row.target_id,p_row.actor_membership_id,p_row.staff_session_id,p_row.command_id);
 ELSIF p_row.completion_guard->>'kind'='test.cancel' THEN
  IF NOT EXISTS(SELECT 1 FROM eogp.email_studio_test_requests WHERE organization_id=p_row.organization_id AND id=p_row.target_id AND actor_membership_id=p_row.actor_membership_id AND status='cancelled' AND submission_boundary_at IS NULL) THEN RAISE EXCEPTION 'email cancellation completion changed' USING ERRCODE='P2871';END IF;
 ELSE RAISE EXCEPTION 'unsupported email completion guard' USING ERRCODE='22023';END IF;
 IF (SELECT count(*) FROM eogp.audit_events WHERE organization_id=p_row.organization_id AND actor_membership_id=p_row.actor_membership_id AND action='email.studio.'||p_row.action||'.v1' AND aggregate_id=p_row.target_id AND safe_metadata=p_row.receipt)<>1
  OR (SELECT count(*) FROM eogp.outbox_events WHERE organization_id=p_row.organization_id AND topic='email.studio.changed.v1' AND aggregate_id=p_row.target_id AND idempotency_key='email-studio:'||p_row.actor_membership_id::text||':'||p_row.command_id::text AND payload=p_row.receipt)<>1
  THEN RAISE EXCEPTION 'email command evidence incomplete' USING ERRCODE='55000';END IF;
 PERFORM eogp.email_studio_actor(p_row.organization_id,p_row.actor_membership_id,p_row.staff_session_id,p_row.action LIKE 'test.%');
 RETURN;
END $$;
CREATE FUNCTION eogp.email_studio_command_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
BEGIN PERFORM eogp.email_studio_assert_command_current(NEW);RETURN NULL;END $$;
CREATE CONSTRAINT TRIGGER email_studio_command_complete AFTER INSERT ON eogp.email_studio_commands DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.email_studio_command_complete();

CREATE FUNCTION eogp.read_email_studio_context(p_org uuid,p_actor uuid,p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE policy eogp.email_studio_policies;self_email text;can_delivery boolean;config uuid;
BEGIN
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff);
 SELECT * INTO policy FROM eogp.email_studio_policies WHERE organization_id=p_org ORDER BY version DESC LIMIT 1;
 SELECT u.email INTO self_email FROM eogp.user_sessions s JOIN eogp.users u ON u.id=s.user_id WHERE s.id=p_staff AND u.email_verified_at IS NOT NULL;
 SELECT EXISTS(SELECT 1 FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=p_org AND g.membership_id=p_actor AND g.revoked_at IS NULL AND(g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND g.scope_kind='organization' AND rp.permission_code='organization.delivery.manage') INTO can_delivery;
 SELECT revision_id INTO config FROM eogp.organization_delivery_config_heads WHERE organization_id=p_org AND channel='email';
 RETURN jsonb_build_object('actorMembershipId',p_actor,'policy',CASE WHEN policy.version IS NOT NULL THEN jsonb_build_object('version',policy.version,'mode',policy.mode,'recordedAt',policy.recorded_at) END,
  'policyChoices',jsonb_build_array(jsonb_build_object('mode','single_operator','reviewFingerprint',eogp.email_studio_policy_review(p_org,p_actor,coalesce(policy.version,0),'single_operator')),jsonb_build_object('mode','independent_review','reviewFingerprint',eogp.email_studio_policy_review(p_org,p_actor,coalesce(policy.version,0),'independent_review'))),
  'verifiedSelfEmail',self_email,'canManageDelivery',can_delivery,'canTestSend',can_delivery AND self_email IS NOT NULL AND config IS NOT NULL,'smtpConfigured',config IS NOT NULL,
  'legacyTemplateCount',(SELECT count(*) FROM eogp.notification_templates t WHERE t.organization_id=p_org AND NOT EXISTS(SELECT 1 FROM eogp.email_studio_templates s WHERE s.organization_id=t.organization_id AND s.template_id=t.id)));
END $$;
CREATE FUNCTION eogp.list_email_studio_templates(p_org uuid,p_actor uuid,p_staff uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE items jsonb;total bigint;
BEGIN
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded email library offset required' USING ERRCODE='22023';END IF;
 SELECT count(*) INTO total FROM eogp.email_studio_templates WHERE organization_id=p_org;
 SELECT coalesce(jsonb_agg(value ORDER BY recorded_at DESC,template_id),'[]') INTO items FROM(
  SELECT v.template_id,v.recorded_at,jsonb_build_object('templateId',v.template_id,'version',v.version,'title',v.title,'locale',v.source->>'locale','stage',v.stage,'recordedAt',v.recorded_at) value
  FROM eogp.email_studio_templates t CROSS JOIN LATERAL(SELECT * FROM eogp.email_studio_versions WHERE organization_id=t.organization_id AND template_id=t.template_id ORDER BY version DESC LIMIT 1)v
  WHERE t.organization_id=p_org ORDER BY v.recorded_at DESC,v.template_id LIMIT 50 OFFSET p_offset
 )page;
 RETURN jsonb_build_object('items',items,'total',total,'offset',p_offset);
END $$;
CREATE FUNCTION eogp.read_email_studio_template(p_org uuid,p_actor uuid,p_staff uuid,p_template uuid,p_offset integer DEFAULT 0,p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head eogp.email_studio_versions;r eogp.email_studio_versions;publication eogp.email_studio_versions;history jsonb;
BEGIN
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR(p_version IS NOT NULL AND p_version NOT BETWEEN 1 AND 999999999) THEN RAISE EXCEPTION 'bounded email revision selection required' USING ERRCODE='22023';END IF;
 SELECT * INTO head FROM eogp.email_studio_versions WHERE organization_id=p_org AND template_id=p_template ORDER BY version DESC LIMIT 1;
 IF head.version IS NULL THEN RAISE EXCEPTION 'email template unavailable' USING ERRCODE='42501';END IF;
 IF p_version IS NULL THEN r:=head;ELSE SELECT * INTO r FROM eogp.email_studio_versions WHERE organization_id=p_org AND template_id=p_template AND version=p_version;END IF;
 IF r.version IS NULL THEN RAISE EXCEPTION 'email template unavailable' USING ERRCODE='42501';END IF;
 PERFORM eogp.email_studio_document(r.source);
 IF r.source_fingerprint IS DISTINCT FROM eogp.email_studio_hash(r.source) THEN RAISE EXCEPTION 'email source evidence incomplete' USING ERRCODE='55000';END IF;
 SELECT * INTO publication FROM eogp.email_studio_versions WHERE organization_id=p_org AND template_id=p_template AND action='publish' ORDER BY version DESC LIMIT 1;
 SELECT coalesce(jsonb_agg(value ORDER BY version DESC),'[]') INTO history FROM(SELECT version,eogp.email_studio_version_receipt(v)||jsonb_build_object('reason',v.reason,'title',v.title) value FROM eogp.email_studio_versions v WHERE organization_id=p_org AND template_id=p_template ORDER BY version DESC LIMIT 50 OFFSET p_offset)page;
 RETURN jsonb_build_object('templateId',p_template,'version',r.version,'headVersion',head.version,'stage',r.stage,'title',r.title,'source',r.source,'sourceFingerprint',r.source_fingerprint,
  'sourceAuthorMembershipId',r.source_author_membership_id,'reviewerMembershipId',r.reviewer_membership_id,'notificationRevisionId',r.notification_revision_id,'policyVersion',r.policy_version,
  'publication',CASE WHEN publication.version IS NOT NULL THEN eogp.email_studio_version_receipt(publication) END,'retired',head.stage='retired','history',history,'historyOffset',p_offset,'historyTotal',head.version);
END $$;
CREATE FUNCTION eogp.prepare_email_studio_review(p_org uuid,p_actor uuid,p_staff uuid,p_template uuid,p_expected integer,p_manifest jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head eogp.email_studio_versions;policy eogp.email_studio_policies;
BEGIN
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff);
 SELECT * INTO head FROM eogp.email_studio_versions WHERE organization_id=p_org AND template_id=p_template ORDER BY version DESC LIMIT 1;
 SELECT * INTO policy FROM eogp.email_studio_policies WHERE organization_id=p_org ORDER BY version DESC LIMIT 1;
 IF head.version IS NULL THEN RAISE EXCEPTION 'email template unavailable' USING ERRCODE='42501';END IF;
 IF p_expected IS DISTINCT FROM head.version OR head.stage='retired' THEN RAISE EXCEPTION 'email review source changed' USING ERRCODE='P2871';END IF;
 IF p_manifest IS NOT NULL THEN PERFORM eogp.email_studio_manifest(head.source,p_manifest);END IF;
 RETURN jsonb_build_object('version',head.version,'sourceFingerprint',head.source_fingerprint,'policyVersion',policy.version,'policyMode',policy.mode,
  'reviewFingerprint',eogp.email_studio_review(p_org,p_actor,head,policy,p_manifest));
END $$;

CREATE FUNCTION eogp.guard_email_studio_test_request() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'email test history is retained' USING ERRCODE='55000';END IF;
 IF (to_jsonb(NEW)-ARRAY['status','lease_expires_at','submission_boundary_at','last_failure_code','uncertainty_acknowledged_at']) IS DISTINCT FROM(to_jsonb(OLD)-ARRAY['status','lease_expires_at','submission_boundary_at','last_failure_code','uncertainty_acknowledged_at'])
  OR(OLD.lease_expires_at IS NOT NULL AND NEW.lease_expires_at IS DISTINCT FROM OLD.lease_expires_at)
  OR(OLD.submission_boundary_at IS NOT NULL AND NEW.submission_boundary_at IS DISTINCT FROM OLD.submission_boundary_at)
  OR(OLD.uncertainty_acknowledged_at IS NOT NULL AND NEW.uncertainty_acknowledged_at IS DISTINCT FROM OLD.uncertainty_acknowledged_at)
  THEN RAISE EXCEPTION 'email test identity and submission facts are immutable' USING ERRCODE='55000';END IF;
 IF NOT(OLD.status=NEW.status OR(OLD.status='queued' AND NEW.status IN('claimed','failed','cancelled')) OR(OLD.status='claimed' AND NEW.status IN('submitting','failed','cancelled')) OR(OLD.status='submitting' AND NEW.status IN('submitted','failed','uncertain'))) THEN RAISE EXCEPTION 'unsupported email test transition' USING ERRCODE='55000';END IF;
 IF NEW.submission_boundary_at IS DISTINCT FROM OLD.submission_boundary_at AND NOT(OLD.status='claimed' AND NEW.status='submitting') THEN RAISE EXCEPTION 'email submission requires current claimed boundary' USING ERRCODE='55000';END IF;
 IF NEW.uncertainty_acknowledged_at IS DISTINCT FROM OLD.uncertainty_acknowledged_at AND OLD.status<>'uncertain' THEN RAISE EXCEPTION 'only uncertainty can be acknowledged' USING ERRCODE='55000';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER email_studio_test_request_guard BEFORE UPDATE OR DELETE ON eogp.email_studio_test_requests FOR EACH ROW EXECUTE FUNCTION eogp.guard_email_studio_test_request();

CREATE FUNCTION eogp.email_studio_refresh_test_queue(p_org uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
DECLARE next_time timestamptz;
BEGIN
 SELECT min(CASE WHEN status='queued' THEN created_at ELSE least(expires_at,lease_expires_at) END) INTO next_time FROM eogp.email_studio_test_requests WHERE organization_id=p_org AND status IN('queued','claimed','submitting');
 IF next_time IS NULL THEN DELETE FROM eogp.email_studio_test_tenants WHERE organization_id=p_org;
 ELSE INSERT INTO eogp.email_studio_test_tenants(organization_id,available_at) VALUES(p_org,next_time) ON CONFLICT(organization_id) DO UPDATE SET available_at=EXCLUDED.available_at;END IF;
END $$;
CREATE FUNCTION eogp.email_studio_test_event(p_org uuid,p_test uuid,p_kind text,p_actor uuid DEFAULT NULL,p_outcome text DEFAULT NULL,p_failure text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE job eogp.email_studio_test_requests;number integer;receipt jsonb;recorded timestamptz:=clock_timestamp();service uuid;
BEGIN
 SELECT * INTO STRICT job FROM eogp.email_studio_test_requests WHERE organization_id=p_org AND id=p_test FOR UPDATE;
 SELECT coalesce(max(sequence),0)+1 INTO number FROM eogp.email_studio_test_events WHERE organization_id=p_org AND test_id=p_test;
 receipt:=jsonb_build_object('testId',p_test,'attemptId',job.attempt_id,'sequence',number,'kind',p_kind,'status',job.status,'observedOutcome',p_outcome,'failureCode',p_failure,'recordedAt',recorded);
 INSERT INTO eogp.email_studio_test_events(organization_id,test_id,sequence,attempt_id,kind,observed_outcome,failure_code,actor_membership_id,recorded_at,receipt) VALUES(p_org,p_test,number,job.attempt_id,p_kind,p_outcome,p_failure,p_actor,recorded,receipt);
 IF p_actor IS NULL THEN
  INSERT INTO eogp.service_principals(organization_id,code,display_name,purpose) VALUES(p_org,'email-studio-worker','Email Studio delivery adapter','Process explicitly requested synthetic self-tests in the existing notification worker') ON CONFLICT(organization_id,code) DO NOTHING;
  SELECT id INTO STRICT service FROM eogp.service_principals WHERE organization_id=p_org AND code='email-studio-worker';
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_service_principal_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata) VALUES(p_org,p_org,service,'service_principal','email.studio.test_event.v1','email_studio_test',p_test,receipt);
 ELSE
  INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata) VALUES(p_org,p_org,p_actor,'membership','email.studio.test_event.v1','email_studio_test',p_test,receipt);
 END IF;
 INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key) VALUES(p_org,'email.studio.test.changed.v1','email_studio_test',p_test,receipt,'email-studio-test:'||p_test::text||':'||number::text);
 RETURN receipt;
END $$;
CREATE FUNCTION eogp.email_studio_self_material(p_org uuid,p_actor uuid,p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE account eogp.users;config eogp.organization_delivery_config_revisions;current_id uuid;
BEGIN
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff,true);
 SELECT u.* INTO account FROM eogp.users u JOIN eogp.user_sessions s ON s.user_id=u.id WHERE s.id=p_staff AND u.status='active' AND u.email_verified_at IS NOT NULL FOR SHARE OF u;
 IF account.id IS NULL OR account.email IS NULL THEN RAISE EXCEPTION 'verified self-address required' USING ERRCODE='42501';END IF;
 SELECT revision_id INTO current_id FROM eogp.organization_delivery_config_heads WHERE organization_id=p_org AND channel='email' FOR SHARE;
 SELECT * INTO config FROM eogp.organization_delivery_config_revisions WHERE organization_id=p_org AND id=current_id FOR SHARE;
 IF config.id IS NULL OR config.provider<>'smtp' OR(config.settings->>'authMode'='password' AND config.credentials_ciphertext IS NULL) THEN RAISE EXCEPTION 'configured SMTP required for explicit self-test' USING ERRCODE='55000';END IF;
 -- The delivery_enabled flag is deliberately neither a prerequisite nor mutated:
 -- this separate reviewed self-test never authorizes ordinary delivery.
 RETURN jsonb_build_object('userId',account.id,'email',lower(account.email),'recipientSha256',encode(sha256(convert_to(lower(account.email),'UTF8')),'hex'),'configRevisionId',config.id);
END $$;
CREATE FUNCTION eogp.email_studio_current_publication(p_org uuid,p_template uuid,p_version integer) RETURNS eogp.email_studio_versions
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE head eogp.email_studio_versions;publication eogp.email_studio_versions;
BEGIN
 SELECT * INTO head FROM eogp.email_studio_versions WHERE organization_id=p_org AND template_id=p_template ORDER BY version DESC LIMIT 1;
 SELECT * INTO publication FROM eogp.email_studio_versions WHERE organization_id=p_org AND template_id=p_template AND action='publish' ORDER BY version DESC LIMIT 1;
 IF head.version IS NULL OR head.stage='retired' OR publication.version IS DISTINCT FROM p_version OR NOT EXISTS(SELECT 1 FROM eogp.notification_templates WHERE organization_id=p_org AND id=p_template AND status='active' AND purpose='booking_notice')
  OR NOT EXISTS(SELECT 1 FROM eogp.notification_template_revisions WHERE organization_id=p_org AND template_id=p_template AND id=publication.notification_revision_id AND state='published' AND published_at=publication.recorded_at)
  THEN RAISE EXCEPTION 'current email publication required' USING ERRCODE='P2871';END IF;
 PERFORM eogp.email_studio_document(publication.source);PERFORM eogp.email_studio_manifest(publication.source,publication.render_manifest);
 IF publication.source_fingerprint IS DISTINCT FROM eogp.email_studio_hash(publication.source) THEN RAISE EXCEPTION 'published email source evidence incomplete' USING ERRCODE='55000';END IF;
 RETURN publication;
END $$;
CREATE FUNCTION eogp.email_studio_uncertain_tests(p_org uuid,p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
 SELECT coalesce(jsonb_agg(id ORDER BY id),'[]') FROM eogp.email_studio_test_requests WHERE organization_id=p_org AND actor_membership_id=p_actor AND status='uncertain' AND uncertainty_acknowledged_at IS NULL
$$;
CREATE FUNCTION eogp.email_studio_test_review_hash(p_org uuid,p_actor uuid,p_staff uuid,p_publication eogp.email_studio_versions,p_material jsonb,p_expires timestamptz,p_uncertain jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
 SELECT eogp.email_studio_hash(jsonb_build_array('studio-self-test-v1',p_org,p_actor,p_staff,p_publication.template_id,p_publication.version,p_publication.notification_revision_id,p_publication.source_fingerprint,p_publication.render_manifest->>'outputDigest',p_material->'userId',p_material->'recipientSha256',p_material->'configRevisionId',extract(epoch FROM p_expires),p_uncertain))
$$;
CREATE FUNCTION eogp.prepare_email_studio_self_test(p_org uuid,p_actor uuid,p_staff uuid,p_template uuid,p_publication integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE material jsonb;publication eogp.email_studio_versions;until_time timestamptz;uncertain jsonb;
BEGIN
 material:=eogp.email_studio_self_material(p_org,p_actor,p_staff);publication:=eogp.email_studio_current_publication(p_org,p_template,p_publication);
 until_time:=date_trunc('second',clock_timestamp())+interval '5 minutes';uncertain:=eogp.email_studio_uncertain_tests(p_org,p_actor);
 RETURN jsonb_build_object('templateId',p_template,'publicationVersion',publication.version,'notificationRevisionId',publication.notification_revision_id,'sourceFingerprint',publication.source_fingerprint,
  'outputDigest',publication.render_manifest->>'outputDigest','verifiedSelfEmail',material->>'email','configRevisionId',material->'configRevisionId','reviewExpiresAt',until_time,
  'unacknowledgedUncertainTestIds',uncertain,'reviewFingerprint',eogp.email_studio_test_review_hash(p_org,p_actor,p_staff,publication,material,until_time,uncertain));
END $$;
CREATE FUNCTION eogp.email_studio_assert_test_current(p_org uuid,p_test uuid,p_actor uuid,p_staff uuid,p_command uuid,p_submission boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE job eogp.email_studio_test_requests;material jsonb;publication eogp.email_studio_versions;
BEGIN
 material:=eogp.email_studio_self_material(p_org,p_actor,p_staff);
 SELECT * INTO job FROM eogp.email_studio_test_requests WHERE organization_id=p_org AND id=p_test FOR UPDATE;
 IF job.id IS NULL OR job.actor_membership_id IS DISTINCT FROM p_actor OR job.staff_session_id IS DISTINCT FROM p_staff OR job.command_id IS DISTINCT FROM p_command
  OR(CASE WHEN p_submission THEN job.status<>'submitting' OR job.submission_boundary_at IS NULL ELSE job.status NOT IN('queued','claimed') OR job.submission_boundary_at IS NOT NULL END) OR job.expires_at<=clock_timestamp()
  OR job.recipient_user_id IS DISTINCT FROM(material->>'userId')::uuid OR job.recipient_sha256 IS DISTINCT FROM material->>'recipientSha256' OR job.config_revision_id IS DISTINCT FROM(material->>'configRevisionId')::uuid
  THEN RAISE EXCEPTION 'current self-test source, address or configuration changed' USING ERRCODE='P2871';END IF;
 publication:=eogp.email_studio_current_publication(p_org,job.template_id,job.publication_version);
 IF job.notification_revision_id IS DISTINCT FROM publication.notification_revision_id OR job.render_output_digest IS DISTINCT FROM publication.render_manifest->>'outputDigest' THEN RAISE EXCEPTION 'current self-test publication changed' USING ERRCODE='P2871';END IF;
END $$;
CREATE FUNCTION eogp.queue_email_studio_self_test(p_org uuid,p_actor uuid,p_staff uuid,p_template uuid,p_test uuid,p_command uuid,p_input jsonb,p_recipient_ciphertext bytea,p_recipient_sha256 text,p_manifest jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE material jsonb;publication eogp.email_studio_versions;original jsonb;until_time timestamptz;uncertain jsonb;acknowledged uuid;job eogp.email_studio_test_requests;receipt jsonb;
BEGIN
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff,true);
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:email-studio:'||p_org::text,0));
 original:=eogp.recover_email_studio_command(p_org,p_actor,p_staff,p_test,p_command,'test.queue',p_input||jsonb_build_object('templateId',p_template));
 IF original IS NOT NULL THEN RETURN jsonb_build_object('createdNow',false,'receipt',original);END IF;
 IF p_test IS NULL OR p_command IS NULL OR p_template IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object'
  OR p_input-ARRAY['publicationVersion','reviewExpiresAt','reviewFingerprint','reviewed','acknowledgedSyntheticSelfOnly','acknowledgedUncertainTestIds','reason']<>'{}'
  OR NOT(p_input?&ARRAY['publicationVersion','reviewExpiresAt','reviewFingerprint','reviewed','acknowledgedSyntheticSelfOnly','acknowledgedUncertainTestIds','reason'])
  OR jsonb_typeof(p_input->'publicationVersion') IS DISTINCT FROM 'number' OR(p_input->>'publicationVersion')!~'^[1-9][0-9]{0,8}$'
  OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb OR p_input->'acknowledgedSyntheticSelfOnly' IS DISTINCT FROM 'true'::jsonb
  OR jsonb_typeof(p_input->'reviewExpiresAt') IS DISTINCT FROM 'string' OR jsonb_typeof(p_input->'acknowledgedUncertainTestIds') IS DISTINCT FROM 'array'
  OR p_recipient_ciphertext IS NULL OR octet_length(p_recipient_ciphertext) NOT BETWEEN 32 AND 8192
  THEN RAISE EXCEPTION 'explicit reviewed synthetic self-test fields required' USING ERRCODE='22023';END IF;
 PERFORM eogp.email_studio_text(p_input->'reason',2,2000);
 until_time:=(p_input->>'reviewExpiresAt')::timestamptz;
 material:=eogp.email_studio_self_material(p_org,p_actor,p_staff);publication:=eogp.email_studio_current_publication(p_org,p_template,(p_input->>'publicationVersion')::integer);uncertain:=eogp.email_studio_uncertain_tests(p_org,p_actor);
 IF NOT isfinite(until_time) OR until_time<=clock_timestamp() OR until_time>clock_timestamp()+interval '5 minutes'
  OR p_recipient_sha256 IS DISTINCT FROM material->>'recipientSha256' OR p_manifest IS DISTINCT FROM publication.render_manifest
  OR p_input->'acknowledgedUncertainTestIds' IS DISTINCT FROM uncertain
  OR p_input->>'reviewFingerprint' IS DISTINCT FROM eogp.email_studio_test_review_hash(p_org,p_actor,p_staff,publication,material,until_time,uncertain)
  THEN RAISE EXCEPTION 'self-test review changed or expired' USING ERRCODE='P2871';END IF;
 IF EXISTS(SELECT 1 FROM eogp.email_studio_test_requests WHERE organization_id=p_org AND actor_membership_id=p_actor AND status IN('queued','claimed','submitting'))
  OR(SELECT count(*) FROM eogp.email_studio_test_requests WHERE organization_id=p_org AND actor_membership_id=p_actor AND created_at>clock_timestamp()-interval '1 minute')>=5
  THEN RAISE EXCEPTION 'self-test already active or request limit reached' USING ERRCODE='P2871';END IF;
 FOR acknowledged IN SELECT value::text::uuid FROM jsonb_array_elements_text(uncertain) LOOP
  UPDATE eogp.email_studio_test_requests SET uncertainty_acknowledged_at=clock_timestamp() WHERE organization_id=p_org AND id=acknowledged;
  PERFORM eogp.email_studio_test_event(p_org,acknowledged,'uncertainty_acknowledged',p_actor);
 END LOOP;
 job.organization_id:=p_org;job.id:=p_test;job.template_id:=p_template;job.publication_version:=publication.version;job.notification_revision_id:=publication.notification_revision_id;
 job.recipient_user_id:=(material->>'userId')::uuid;job.recipient_sha256:=p_recipient_sha256;job.recipient_ciphertext:=p_recipient_ciphertext;job.config_revision_id:=(material->>'configRevisionId')::uuid;job.render_output_digest:=publication.render_manifest->>'outputDigest';
 job.actor_membership_id:=p_actor;job.staff_session_id:=p_staff;job.command_id:=p_command;job.attempt_id:=gen_random_uuid();job.created_at:=clock_timestamp();job.expires_at:=until_time;job.status:='queued';
 INSERT INTO eogp.email_studio_test_requests SELECT job.*;PERFORM eogp.email_studio_test_event(p_org,p_test,'queued',p_actor);
 receipt:=jsonb_build_object('testId',p_test,'templateId',p_template,'publicationVersion',publication.version,'attemptId',job.attempt_id,'status','queued','commandId',p_command,'recordedAt',job.created_at,'acknowledgedUncertainTestIds',uncertain);
 PERFORM eogp.email_studio_record_command(p_org,p_actor,p_staff,p_test,p_command,'test.queue',p_input||jsonb_build_object('templateId',p_template),receipt,jsonb_build_object('kind','test.queue'));
 PERFORM eogp.email_studio_refresh_test_queue(p_org);PERFORM eogp.email_studio_assert_test_current(p_org,p_test,p_actor,p_staff,p_command);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END $$;
CREATE FUNCTION eogp.cancel_email_studio_self_test(p_org uuid,p_actor uuid,p_staff uuid,p_test uuid,p_command uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE job eogp.email_studio_test_requests;original jsonb;receipt jsonb;
BEGIN
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff,true);PERFORM pg_advisory_xact_lock(hashtextextended('eventor:email-studio:'||p_org::text,0));
 original:=eogp.recover_email_studio_command(p_org,p_actor,p_staff,p_test,p_command,'test.cancel',p_input);
 IF original IS NOT NULL THEN RETURN jsonb_build_object('createdNow',false,'receipt',original);END IF;
 IF p_command IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input-ARRAY['reviewed','reason']<>'{}' OR NOT(p_input?&ARRAY['reviewed','reason']) OR p_input->'reviewed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'explicit unsubmitted cancellation required' USING ERRCODE='22023';END IF;
 PERFORM eogp.email_studio_text(p_input->'reason',2,2000);
 SELECT * INTO job FROM eogp.email_studio_test_requests WHERE organization_id=p_org AND id=p_test FOR UPDATE;
 IF job.id IS NULL OR job.actor_membership_id<>p_actor THEN RAISE EXCEPTION 'self-test unavailable' USING ERRCODE='42501';END IF;
 IF job.status NOT IN('queued','claimed') OR job.submission_boundary_at IS NOT NULL THEN RAISE EXCEPTION 'submission cannot be cancelled or undone' USING ERRCODE='P2871';END IF;
 UPDATE eogp.email_studio_test_requests SET status='cancelled' WHERE organization_id=p_org AND id=p_test;
 PERFORM eogp.email_studio_test_event(p_org,p_test,'cancelled',p_actor);
 receipt:=jsonb_build_object('testId',p_test,'status','cancelled','commandId',p_command,'recordedAt',clock_timestamp());
 PERFORM eogp.email_studio_record_command(p_org,p_actor,p_staff,p_test,p_command,'test.cancel',p_input,receipt,jsonb_build_object('kind','test.cancel'));
 PERFORM eogp.email_studio_refresh_test_queue(p_org);PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff,true);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt);
END $$;

CREATE FUNCTION eogp.email_studio_assert_worker(p_org uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF session_user<>'eventor_worker' OR eogp.current_organization_id() IS DISTINCT FROM p_org THEN RAISE EXCEPTION 'email Studio worker and tenant required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||p_org::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('eventor:email-studio:'||p_org::text,0));
END $$;
CREATE FUNCTION eogp.discover_pending_email_studio_test_tenants() RETURNS TABLE(organization_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$
BEGIN
 IF session_user<>'eventor_worker' THEN RAISE EXCEPTION 'email Studio worker discovery required' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT q.organization_id FROM eogp.email_studio_test_tenants q WHERE q.available_at<=clock_timestamp() ORDER BY q.available_at,q.organization_id LIMIT 1000;
END $$;
CREATE FUNCTION eogp.email_studio_worker_material(p_job eogp.email_studio_test_requests,p_submission boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE previous_actor text:=current_setting('app.actor_membership_id',true);material jsonb;
BEGIN
 PERFORM set_config('app.actor_membership_id',p_job.actor_membership_id::text,true);
 BEGIN
  PERFORM eogp.email_studio_assert_test_current(p_job.organization_id,p_job.id,p_job.actor_membership_id,p_job.staff_session_id,p_job.command_id,p_submission);
  material:=eogp.email_studio_self_material(p_job.organization_id,p_job.actor_membership_id,p_job.staff_session_id);
 EXCEPTION WHEN OTHERS THEN PERFORM set_config('app.actor_membership_id',coalesce(previous_actor,''),true);RAISE;END;
 PERFORM set_config('app.actor_membership_id',coalesce(previous_actor,''),true);
 RETURN material;
END $$;
CREATE FUNCTION eogp.claim_email_studio_self_test(p_org uuid)
RETURNS TABLE(test_id uuid,attempt_id uuid,recipient_ciphertext bytea,recipient_sha256 text,credentials_ciphertext bytea,smtp_settings jsonb,source_document jsonb,output_digest text,message_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE job eogp.email_studio_test_requests;material jsonb;publication eogp.email_studio_versions;config eogp.organization_delivery_config_revisions;failure text;
BEGIN
 PERFORM eogp.email_studio_assert_worker(p_org);
 FOR job IN SELECT r.* FROM eogp.email_studio_test_requests r WHERE r.organization_id=p_org AND r.status IN('claimed','submitting') AND least(r.expires_at,r.lease_expires_at)<=clock_timestamp() ORDER BY r.created_at,r.id LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
  UPDATE eogp.email_studio_test_requests SET status=CASE WHEN job.submission_boundary_at IS NULL THEN 'failed' ELSE 'uncertain' END,last_failure_code='LEASE_EXPIRED' WHERE organization_id=p_org AND id=job.id;
  PERFORM eogp.email_studio_test_event(p_org,job.id,CASE WHEN job.submission_boundary_at IS NULL THEN 'failed' ELSE 'uncertain' END,NULL,CASE WHEN job.submission_boundary_at IS NULL THEN 'failed' ELSE 'uncertain' END,'LEASE_EXPIRED');
 END LOOP;
 FOR job IN SELECT r.* FROM eogp.email_studio_test_requests r WHERE r.organization_id=p_org AND r.status='queued' ORDER BY r.created_at,r.id LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
  failure:=NULL;
  IF job.expires_at<=clock_timestamp() THEN failure:='REQUEST_EXPIRED';
  ELSE
   BEGIN material:=eogp.email_studio_worker_material(job);
   EXCEPTION WHEN SQLSTATE '42501' THEN failure:='AUTHORITY_CHANGED';WHEN SQLSTATE 'P2871' THEN failure:='SOURCE_CHANGED';WHEN SQLSTATE '55000' THEN failure:='CONFIG_CHANGED';END;
  END IF;
  IF failure IS NOT NULL THEN
   UPDATE eogp.email_studio_test_requests SET status='failed',last_failure_code=failure WHERE organization_id=p_org AND id=job.id;
   PERFORM eogp.email_studio_test_event(p_org,job.id,'failed',NULL,'failed',failure);CONTINUE;
  END IF;
  publication:=eogp.email_studio_current_publication(p_org,job.template_id,job.publication_version);
  SELECT * INTO STRICT config FROM eogp.organization_delivery_config_revisions WHERE organization_id=p_org AND id=job.config_revision_id;
  UPDATE eogp.email_studio_test_requests SET status='claimed',lease_expires_at=least(expires_at,clock_timestamp()+interval '2 minutes') WHERE organization_id=p_org AND id=job.id RETURNING * INTO job;
  PERFORM eogp.email_studio_test_event(p_org,job.id,'claimed');PERFORM eogp.email_studio_refresh_test_queue(p_org);
  RETURN QUERY SELECT job.id,job.attempt_id,job.recipient_ciphertext,job.recipient_sha256,config.credentials_ciphertext,config.settings,publication.source,job.render_output_digest,'<eventor-studio-'||job.attempt_id::text||'@eventor.invalid>';
  RETURN;
 END LOOP;
 PERFORM eogp.email_studio_refresh_test_queue(p_org);
END $$;
CREATE FUNCTION eogp.email_studio_submission_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE job eogp.email_studio_test_requests;
BEGIN
 IF NEW.kind<>'submission_started' THEN RETURN NULL;END IF;
 PERFORM eogp.email_studio_assert_worker(NEW.organization_id);
 SELECT * INTO STRICT job FROM eogp.email_studio_test_requests WHERE organization_id=NEW.organization_id AND id=NEW.test_id FOR UPDATE;
 IF job.attempt_id IS DISTINCT FROM NEW.attempt_id OR job.status<>'submitting' OR job.submission_boundary_at IS NULL OR least(job.expires_at,job.lease_expires_at)<=clock_timestamp() THEN RAISE EXCEPTION 'self-test submission lease expired during completion' USING ERRCODE='P2871';END IF;
 PERFORM eogp.email_studio_worker_material(job,true);
 IF least(job.expires_at,job.lease_expires_at)<=clock_timestamp() THEN RAISE EXCEPTION 'self-test submission expired during a final wait' USING ERRCODE='P2871';END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER email_studio_submission_complete AFTER INSERT ON eogp.email_studio_test_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eogp.email_studio_submission_complete();
CREATE FUNCTION eogp.begin_email_studio_submission(p_org uuid,p_test uuid,p_attempt uuid,p_output_digest text,p_recipient_sha256 text,p_message_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE job eogp.email_studio_test_requests;
BEGIN
 PERFORM eogp.email_studio_assert_worker(p_org);SET CONSTRAINTS email_studio_submission_complete DEFERRED;
 SELECT * INTO job FROM eogp.email_studio_test_requests WHERE organization_id=p_org AND id=p_test FOR UPDATE;
 IF job.id IS NULL OR job.attempt_id IS DISTINCT FROM p_attempt OR job.status<>'claimed' OR job.submission_boundary_at IS NOT NULL OR least(job.expires_at,job.lease_expires_at)<=clock_timestamp()
  OR job.render_output_digest IS DISTINCT FROM p_output_digest OR job.recipient_sha256 IS DISTINCT FROM p_recipient_sha256 OR p_message_id IS DISTINCT FROM '<eventor-studio-'||p_attempt::text||'@eventor.invalid>' THEN RAISE EXCEPTION 'self-test submission changed or expired' USING ERRCODE='P2871';END IF;
 PERFORM eogp.email_studio_worker_material(job);
 IF least(job.expires_at,job.lease_expires_at)<=clock_timestamp() THEN RAISE EXCEPTION 'self-test submission expired during authority check' USING ERRCODE='P2871';END IF;
 UPDATE eogp.email_studio_test_requests SET status='submitting',submission_boundary_at=clock_timestamp() WHERE organization_id=p_org AND id=p_test;
 PERFORM eogp.email_studio_test_event(p_org,p_test,'submission_started');PERFORM eogp.email_studio_refresh_test_queue(p_org);
 RETURN jsonb_build_object('testId',p_test,'attemptId',p_attempt,'messageId',p_message_id,'submissionBoundaryRecorded',true);
END $$;
CREATE FUNCTION eogp.complete_email_studio_self_test(p_org uuid,p_test uuid,p_attempt uuid,p_outcome text,p_failure text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE job eogp.email_studio_test_requests;existing jsonb;receipt jsonb;
BEGIN
 PERFORM eogp.email_studio_assert_worker(p_org);
 IF p_outcome IS NULL OR p_outcome NOT IN('submitted','failed','uncertain') OR(p_outcome='submitted' AND p_failure IS NOT NULL) OR(p_outcome<>'submitted' AND(p_failure IS NULL OR p_failure NOT IN('WORKER_STOPPED','AUTHORITY_CHANGED','SOURCE_CHANGED','CONFIG_CHANGED','SELF_ADDRESS_CHANGED','REQUEST_EXPIRED','LEASE_EXPIRED','MULTIPART_UNSUPPORTED','MANIFEST_CHANGED','SELF_ADDRESS_INVALID','MESSAGE_ID_INVALID','CONTACT_CIPHERTEXT_INVALID','DELIVERY_CREDENTIALS_INVALID','SMTP_CONNECTION','SMTP_TIMEOUT','SMTP_4XX','SMTP_5XX','SMTP_TLS','SMTP_TEMPLATE_INVALID','SMTP_UNKNOWN'))) THEN RAISE EXCEPTION 'bounded self-test outcome required' USING ERRCODE='22023';END IF;
 SELECT * INTO job FROM eogp.email_studio_test_requests WHERE organization_id=p_org AND id=p_test FOR UPDATE;
 IF job.id IS NULL OR job.attempt_id IS DISTINCT FROM p_attempt OR job.status='queued' OR(p_outcome IN('submitted','uncertain') AND job.submission_boundary_at IS NULL) THEN RAISE EXCEPTION 'self-test attempt unavailable' USING ERRCODE='P2871';END IF;
 SELECT e.receipt INTO existing FROM eogp.email_studio_test_events e WHERE e.organization_id=p_org AND e.test_id=p_test AND e.attempt_id=p_attempt AND e.observed_outcome=p_outcome AND e.failure_code IS NOT DISTINCT FROM p_failure ORDER BY e.sequence DESC LIMIT 1;
 IF existing IS NOT NULL THEN RETURN jsonb_build_object('createdNow',false,'receipt',existing,'retryScheduled',false);END IF;
 -- External evidence remains recordable after expiry/revocation. A late reply
 -- never overwrites uncertainty, cancellation or an earlier result.
 IF job.status IN('submitted','failed','uncertain','cancelled') THEN receipt:=eogp.email_studio_test_event(p_org,p_test,'late_completion',NULL,p_outcome,p_failure);
 ELSE
  UPDATE eogp.email_studio_test_requests SET status=p_outcome,last_failure_code=p_failure WHERE organization_id=p_org AND id=p_test;
  receipt:=eogp.email_studio_test_event(p_org,p_test,p_outcome,NULL,p_outcome,p_failure);
 END IF;
 PERFORM eogp.email_studio_refresh_test_queue(p_org);
 RETURN jsonb_build_object('createdNow',true,'receipt',receipt,'retryScheduled',false);
END $$;
CREATE FUNCTION eogp.read_email_studio_self_tests(p_org uuid,p_actor uuid,p_staff uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp SET timezone='UTC' AS $$
DECLARE items jsonb;total bigint;
BEGIN
 PERFORM eogp.email_studio_actor(p_org,p_actor,p_staff,true);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'bounded self-test history offset required' USING ERRCODE='22023';END IF;
 SELECT count(*) INTO total FROM eogp.email_studio_test_requests WHERE organization_id=p_org AND actor_membership_id=p_actor;
 SELECT coalesce(jsonb_agg(value ORDER BY created_at DESC,id),'[]') INTO items FROM(
  SELECT r.id,r.created_at,jsonb_build_object('testId',r.id,'templateId',r.template_id,'publicationVersion',r.publication_version,'attemptId',r.attempt_id,'status',r.status,'createdAt',r.created_at,'expiresAt',r.expires_at,
   'submissionBoundaryAt',r.submission_boundary_at,'failureCode',r.last_failure_code,'uncertaintyAcknowledgedAt',r.uncertainty_acknowledged_at,
   'history',(SELECT coalesce(jsonb_agg(e.receipt ORDER BY e.sequence),'[]') FROM eogp.email_studio_test_events e WHERE e.organization_id=p_org AND e.test_id=r.id)) value
  FROM eogp.email_studio_test_requests r WHERE r.organization_id=p_org AND r.actor_membership_id=p_actor ORDER BY r.created_at DESC,r.id LIMIT 50 OFFSET p_offset
 )page;
 RETURN jsonb_build_object('items',items,'total',total,'offset',p_offset);
END $$;
DO $$ DECLARE routine regprocedure; BEGIN
 FOR routine IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND proname LIKE '%email_studio%' LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker',routine);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION eogp.email_studio_is_registered(uuid,uuid) TO eventor_runtime;
GRANT EXECUTE ON FUNCTION eogp.read_email_studio_context(uuid,uuid,uuid),eogp.list_email_studio_templates(uuid,uuid,uuid,integer),
 eogp.read_email_studio_template(uuid,uuid,uuid,uuid,integer,integer),eogp.prepare_email_studio_review(uuid,uuid,uuid,uuid,integer,jsonb),
 eogp.configure_email_studio_policy(uuid,uuid,uuid,uuid,jsonb),eogp.execute_email_studio_revision(uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb),
 eogp.recover_email_studio_command(uuid,uuid,uuid,uuid,uuid,text,jsonb,boolean) TO eventor_runtime;
GRANT EXECUTE ON FUNCTION eogp.prepare_email_studio_self_test(uuid,uuid,uuid,uuid,integer),eogp.queue_email_studio_self_test(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,bytea,text,jsonb),
 eogp.cancel_email_studio_self_test(uuid,uuid,uuid,uuid,uuid,jsonb),eogp.read_email_studio_self_tests(uuid,uuid,uuid,integer) TO eventor_runtime;
GRANT EXECUTE ON FUNCTION eogp.discover_pending_email_studio_test_tenants(),eogp.claim_email_studio_self_test(uuid),eogp.begin_email_studio_submission(uuid,uuid,uuid,text,text,text),eogp.complete_email_studio_self_test(uuid,uuid,uuid,text,text) TO eventor_worker;
