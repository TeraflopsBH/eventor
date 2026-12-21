import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readdir,mkdtemp,symlink,rm} from 'node:fs/promises';
import pg from 'pg';
assert.ok(process.argv.includes('--synthetic-only'),'Select an idle synthetic donor explicitly');
const required=key=>{assert.ok(process.env[key],`Missing ${key}`);return process.env[key];};
const donor=required('MIGRATOR_URL').split('/').at(-1);assert.match(donor,/^eventor(?:_[a-z0-9_]+)?$/);
const database='eventor_venue_preserve_'+randomBytes(8).toString('hex'),folder=await mkdtemp('/tmp/eventor-venue-preserve-');
const url=value=>value.replace(/\/[^/]*$/,'/'+database),admin=new pg.Client({connectionString:required('ADMIN_URL').replace(/\/[^/]*$/,'/postgres')});await admin.connect();
let clone,created=false;
const changedTables=new Set(['venues','venue_buildings','venue_levels','venue_spaces','venue_space_revisions','spatial_layers','spatial_objects']);
const newNames=new Set(['venue_layout_edits','venue_editor_command_receipts']);
const callable=new Set(['assert_venue_editor_command_final','create_editor_venue','create_editor_space','start_editor_layout','save_editor_layout','review_editor_layout','publish_editor_layout','read_venue_editor_workspace','read_venue_editor_spaces','read_editor_layouts','read_editor_layout']);
const addedNames=['venue_editor_has_permission','assert_venue_editor_authority','assert_venue_editor_final','guard_published_native_layout_edit','validate_native_venue_document','recover_venue_editor_command','record_venue_editor_command','assert_venue_editor_command_final','create_editor_venue','create_editor_space','persist_native_venue_document','read_venue_editor_workspace','read_venue_editor_spaces','assert_native_venue_graph','start_editor_layout','save_editor_layout','review_editor_layout','publish_editor_layout','read_editor_layouts','read_editor_layout'].sort();
async function command(name,args,env=process.env){const code=await new Promise((resolve,reject)=>{const child=spawn(name,args,{env,stdio:'ignore'});child.once('error',reject);child.once('exit',resolve);});assert.equal(code,0,`${name} preservation prerequisite failed`);}
async function migrate(directory){await command('bash',['scripts/db/migrate.sh'],{...process.env,DATABASE_URL:url(required('MIGRATOR_URL')),...(directory?{MIGRATIONS_DIR:directory}:{})});}
const routines=async()=>(await clone.query("SELECT p.oid::text,p.proname,pg_get_function_identity_arguments(p.oid) args,pg_get_functiondef(p.oid) body,p.proacl::text acl,p.proowner::text owner FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' ORDER BY p.oid")).rows;
const tables=async()=>(await clone.query(`SELECT c.oid::text,c.relname,c.relowner::text owner,c.relrowsecurity,c.relforcerowsecurity,
 coalesce((SELECT jsonb_agg(jsonb_build_object('grantee',coalesce(g.rolname,'PUBLIC'),'grantor',r.rolname,'privilege',a.privilege_type,'grantable',a.is_grantable)
 ORDER BY coalesce(g.rolname,'PUBLIC'),r.rolname,a.privilege_type,a.is_grantable)
 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a LEFT JOIN pg_roles g ON g.oid=a.grantee JOIN pg_roles r ON r.oid=a.grantor),'[]'::jsonb) acl,
 coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) FROM pg_policy p WHERE p.polrelid=c.oid),'[]'::jsonb) policies
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN('r','p') ORDER BY c.oid`)).rows;
const columns=async()=>(await clone.query("SELECT c.relname,a.attname,a.attnum,a.atttypid::text,a.atttypmod,a.attnotnull,a.attgenerated,a.attidentity,a.attacl::text acl,pg_get_expr(d.adbin,d.adrelid) default_expr FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname='eogp' AND c.relkind IN('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum")).rows;
const constraints=async()=>(await clone.query("SELECT c.oid::text,r.relname,c.conname,pg_get_constraintdef(c.oid) definition FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='eogp' ORDER BY c.oid")).rows;
const triggers=async()=>(await clone.query("SELECT t.oid::text,c.relname,t.tgfoid::text,t.tgname,t.tgenabled::text,t.tgisinternal,t.tgconstraint::text constraint_oid,pg_get_triggerdef(t.oid,true) definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' ORDER BY t.oid")).rows;
const indexes=async()=>(await clone.query("SELECT i.indexrelid::text oid,c.relname,i.indisunique,i.indisvalid,i.indisready,pg_get_indexdef(i.indexrelid) definition FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' ORDER BY i.indexrelid")).rows;
async function data(list){const rows=[];for(const t of list){if(t.relname==='schema_migrations')continue;assert.match(t.relname,/^[a-z0-9_]+$/);rows.push({name:t.relname,...(await clone.query(`SELECT count(*)::text count,md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' ORDER BY to_jsonb(x)::text),'')) digest FROM eogp."${t.relname}" x`)).rows[0]});}return rows;}
try{
 const fresh=process.argv.includes('--fresh-predecessor');
 if(!fresh)assert.equal(Number((await admin.query('SELECT count(*) n FROM pg_stat_activity WHERE datname=$1',[donor])).rows[0].n),0,'Donor busy; no sessions were disconnected');
 for(const file of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)<='000264')await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await admin.query(fresh?`CREATE DATABASE "${database}" OWNER eventor_owner`:`CREATE DATABASE "${database}" TEMPLATE "${donor}" OWNER eventor_owner`);created=true;
 clone=new pg.Client({connectionString:url(required('ADMIN_URL'))});await clone.connect();await migrate(folder);
 if(fresh){await command('psql',[url(required('AUTH_URL')),'-X','-q','-v','ON_ERROR_STOP=1','-f','tests/database/seed_auth_test_users.sql']);await command('psql',[url(required('MIGRATOR_URL')),'-X','-q','-v','ON_ERROR_STOP=1','-c','SET ROLE eventor_owner','-f','database/tests/rls_and_constraints.sql']);}
 await clone.query('BEGIN');await clone.query('SET LOCAL ROLE eventor_owner');
 await clone.query(`DO $fixture$
 DECLARE org uuid:=gen_random_uuid();account uuid:=gen_random_uuid();actor uuid:=gen_random_uuid();role_id uuid:=gen_random_uuid();created jsonb;
  venue uuid:=gen_random_uuid();space uuid:=gen_random_uuid();revision uuid:=gen_random_uuid();layer uuid:=gen_random_uuid();session_id uuid:=gen_random_uuid();
 BEGIN
  PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
  INSERT INTO eogp.organizations(id,slug,name) VALUES(org,'ci-native-preserve-'||org,'Synthetic native predecessor');
  INSERT INTO eogp.users(id,email,display_name) VALUES(account,'ci-native-preserve-'||account||'@example.invalid','Synthetic predecessor manager');
  INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(actor,org,account);
  INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CI-NATIVE-PRESERVE','Synthetic predecessor role','organization');
  INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(org,role_id,'event.manage'),(org,role_id,'venue.manage');
  INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,role_id,'organization',actor);
  INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at)
   VALUES(session_id,account,org,actor,encode(sha256(convert_to(session_id::text,'UTF8')),'hex'),repeat('2',64),clock_timestamp()+interval '2 hours');
  created:=eogp.create_organizer_event(org,actor,'SYNTHETIC-OLD','Synthetic preserved event',NULL,'2035-01-01T10:00:00Z','2035-01-01T11:00:00Z','UTC','{}','{}');
  PERFORM eogp.create_organizer_event_session(org,(created->>'eventId')::uuid,actor,'SYNTHETIC-OLD-SESSION','Synthetic preserved session','2035-01-01T10:10:00Z','2035-01-01T10:40:00Z');
  PERFORM eogp.enable_event_guest_registry(org,(created->>'eventId')::uuid,actor);
  INSERT INTO eogp.venues(id,organization_id,code,name) VALUES(venue,org,'CI-NATIVE-OLD','Synthetic retained venue');
  INSERT INTO eogp.venue_spaces(id,organization_id,venue_id,code,name) VALUES(space,org,venue,'CI-NATIVE-OLD-ROOM','Synthetic retained room');
  INSERT INTO eogp.venue_space_revisions(id,organization_id,venue_space_id,revision_number,geometry,semantic_snapshot,content_sha256,created_by_membership_id)
   VALUES(revision,org,space,1,'{"legacy":"synthetic-unrendered"}','{"provenance":"synthetic-legacy"}',repeat('e',64),actor);
  INSERT INTO eogp.floor_plan_assets(organization_id,venue_space_revision_id,storage_key,media_type,content_sha256,byte_length)
   VALUES(org,revision,'synthetic/private/unrendered-source.svg','image/svg+xml',repeat('f',64),17);
  INSERT INTO eogp.spatial_layers(id,organization_id,venue_space_revision_id,code,label,layer_kind,visibility)
   VALUES(layer,org,revision,'OLD-SOURCE','Synthetic retained source layer','background','{"staff":true,"restricted":true,"public":false}');
  INSERT INTO eogp.spatial_objects(organization_id,layer_id,object_kind,stable_code,geometry,attributes)
   VALUES(org,layer,'feature','SYNTHETIC-OLD-FEATURE','{"legacy":"unrendered"}','{"sourceAnnotation":"unconfirmed"}');
  UPDATE eogp.venue_space_revisions SET published_at=clock_timestamp() WHERE organization_id=org AND id=revision;
 END;
 $fixture$`);await clone.query('COMMIT');
 const legacy=(await clone.query("SELECT o.id org,m.id actor,s.id session,r.venue_space_id space,r.id revision FROM eogp.organizations o JOIN eogp.organization_memberships m ON m.organization_id=o.id JOIN eogp.user_sessions s ON s.organization_id=o.id AND s.membership_id=m.id JOIN eogp.venue_space_revisions r ON r.organization_id=o.id WHERE o.slug LIKE 'ci-native-preserve-%'")).rows;assert.equal(legacy.length,1);
 const oldRoutines=await routines(),oldTables=await tables(),oldColumns=await columns(),oldConstraints=await constraints(),oldTriggers=await triggers(),oldIndexes=await indexes(),before=await data(oldTables);
 const oldNames=new Set(oldTables.map(t=>t.relname)),ledger=(await clone.query('SELECT * FROM eogp.schema_migrations ORDER BY version')).rows;assert.equal(ledger.at(-1).version,'000264');
 const expectedTables=oldTables.map(t=>{
  if(!changedTables.has(t.relname))return t;
  assert.equal(t.acl.filter(a=>a.grantee==='eventor_runtime'&&['INSERT','UPDATE','DELETE'].includes(a.privilege)).length,3,`Unexpected predecessor writer ACL on ${t.relname}`);
  return {...t,acl:t.acl.filter(a=>!(a.grantee==='eventor_runtime'&&['INSERT','UPDATE','DELETE'].includes(a.privilege)))};
 });
 // Preserve this exact migration boundary even after newer migrations are added.
 const targetFiles=(await readdir('database/migrations')).filter(file=>/^000265_.*\.sql$/.test(file));
 assert.equal(targetFiles.length,1,'Expected one exact forward migration');
 await symlink(process.cwd()+'/database/migrations/'+targetFiles[0],folder+'/'+targetFiles[0]);
 await migrate(folder);
 const nextRoutines=await routines();for(const old of oldRoutines)assert.deepEqual(nextRoutines.find(r=>r.oid===old.oid),old,`Original routine changed: ${old.proname}`);
 const added=nextRoutines.filter(r=>!oldRoutines.some(o=>o.oid===r.oid));assert.deepEqual(added.map(r=>r.proname).sort(),addedNames);
 const nextTables=await tables();assert.deepEqual(nextTables.filter(t=>oldNames.has(t.relname)),expectedTables,'Table security changed beyond the seven declared runtime DML revokes');
 const addedTables=nextTables.filter(t=>!oldNames.has(t.relname));assert.deepEqual(addedTables.map(t=>t.relname).sort(),[...newNames].sort());
 for(const t of addedTables){assert.equal(t.owner,oldTables.find(t=>t.relname==='venues').owner);assert.ok(t.relrowsecurity&&t.relforcerowsecurity);assert.equal(t.policies.length,1);assert.equal(Number((await clone.query(`SELECT count(*) n FROM eogp.${t.relname}`)).rows[0].n),0,'Native migration backfilled private metadata');assert.ok(!t.acl.some(a=>a.grantee==='PUBLIC'));
  for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await clone.query('SELECT has_table_privilege($1,$2::oid,$3) allowed',[role,t.oid,privilege])).rows[0].allowed,false,`${role} direct ${privilege} on ${t.relname}`);
 }
 for(const name of changedTables){const t=nextTables.find(t=>t.relname===name);assert.equal((await clone.query("SELECT has_table_privilege('eventor_runtime',$1::oid,'SELECT') allowed",[t.oid])).rows[0].allowed,true);for(const privilege of ['INSERT','UPDATE'])assert.equal((await clone.query("SELECT has_any_column_privilege('eventor_runtime',$1::oid,$2) allowed",[t.oid,privilege])).rows[0].allowed,false);assert.equal((await clone.query("SELECT has_table_privilege('eventor_runtime',$1::oid,'DELETE') allowed",[t.oid])).rows[0].allowed,false);}
 const applicationOwner=oldRoutines.find(r=>r.proname==='create_organizer_event').owner;
 for(const r of added){assert.equal(r.owner,applicationOwner);assert.equal((await clone.query("SELECT count(*)::integer n FROM aclexplode(coalesce((SELECT proacl FROM pg_proc WHERE oid=$1::oid),acldefault('f',(SELECT proowner FROM pg_proc WHERE oid=$1::oid)))) WHERE grantee=0",[r.oid])).rows[0].n,0);for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await clone.query("SELECT has_function_privilege($1,$2::oid,'EXECUTE') allowed",[role,r.oid])).rows[0].allowed,role==='eventor_runtime'&&callable.has(r.proname),`Unexpected ${role} execution of ${r.proname}`);}
 assert.deepEqual((await columns()).filter(c=>oldNames.has(c.relname)),oldColumns,'Original columns/defaults/column ACL changed');
 const nextConstraints=await constraints();assert.deepEqual(nextConstraints.filter(c=>oldNames.has(c.relname)),oldConstraints,'Original constraints changed');
 const newConstraintIds=new Set(nextConstraints.filter(c=>newNames.has(c.relname)).map(c=>c.oid));
 const nextTriggers=await triggers();for(const old of oldTriggers)assert.deepEqual(nextTriggers.find(t=>t.oid===old.oid),old,'Original trigger changed');
 for(const t of nextTriggers.filter(t=>!oldTriggers.some(o=>o.oid===t.oid)))assert.ok(newNames.has(t.relname)||(t.tgisinternal&&newConstraintIds.has(t.constraint_oid)),'Unexpected added trigger on '+t.relname);
 const nextIndexes=await indexes();for(const old of oldIndexes)assert.deepEqual(nextIndexes.find(i=>i.oid===old.oid),old,'Original index changed');for(const i of nextIndexes.filter(i=>!oldIndexes.some(o=>o.oid===i.oid)))assert.ok(newNames.has(i.relname),'Unexpected added index on old table');
 assert.deepEqual(await data(oldTables),before,'Original populated rows changed');const nextLedger=(await clone.query('SELECT * FROM eogp.schema_migrations ORDER BY version')).rows;assert.deepEqual(nextLedger.slice(0,-1),ledger);assert.equal(nextLedger.at(-1).version,'000265');
 await clone.query('BEGIN');await clone.query('SET LOCAL ROLE eventor_runtime');await clone.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[legacy[0].org,legacy[0].actor]);
 const history=(await clone.query('SELECT eogp.read_editor_layouts($1::uuid,$2::uuid,$3::uuid,$4::uuid) value',[legacy[0].org,legacy[0].actor,legacy[0].session,legacy[0].space])).rows[0].value;assert.equal(history.layouts.length,1);assert.equal(history.layouts[0].supported,false);
 try{await clone.query('SELECT eogp.read_editor_layout($1::uuid,$2::uuid,$3::uuid,$4::uuid)',[legacy[0].org,legacy[0].actor,legacy[0].session,legacy[0].revision]);assert.fail('Legacy source geometry was silently rendered');}catch(error){assert.equal(error.code,'P2653');}finally{await clone.query('ROLLBACK');}
 assert.deepEqual(await data(oldTables),before,'Legacy read changed retained data');
 console.log(`PASS populated264 forward265 (${fresh?'fresh seeded predecessor':'retained donor clone'}): ${oldTables.length} old table data/owner/RLS/policies, column ACL/defaults, constraints/triggers/indexes/ledger and ${oldRoutines.length} old routines unchanged; exactly7 runtime DML revokes,2 empty private tables,20 new routines/11 runtime entry points, no backfill or legacy-source rendering`);
}finally{await clone?.end();if(created)await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});}
