import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readdir,mkdtemp,symlink,rm} from 'node:fs/promises';
import pg from 'pg';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit synthetic donor selection required');
const required=key=>{assert.ok(process.env[key],`Missing ${key}`);return process.env[key];};
const donor=required('MIGRATOR_URL').split('/').at(-1);assert.match(donor,/^eventor(?:_[a-z0-9_]+)?$/);
const database='eventor_setup_preserve_'+randomBytes(8).toString('hex'),folder=await mkdtemp('/tmp/eventor-setup-preserve-');
const url=value=>value.replace(/\/[^/]*$/,'/'+database),admin=new pg.Client({connectionString:required('ADMIN_URL')});await admin.connect();
let clone,created=false;
async function command(command,args,env=process.env){const status=await new Promise((resolve,reject)=>{const child=spawn(command,args,{env,stdio:'ignore'});child.once('error',reject);child.once('exit',resolve);});assert.equal(status,0,`${command} preservation prerequisite failed`);}
const routines=async()=>(await clone.query("SELECT p.oid::text,p.proname,p.pronargs,pg_get_function_identity_arguments(p.oid) args,pg_get_functiondef(p.oid) body,p.proacl::text acl,p.proowner::text owner FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' ORDER BY p.oid")).rows;
const tables=async()=>(await clone.query("SELECT c.oid::text,c.relname,c.relacl::text,c.relowner::text owner,c.relrowsecurity,c.relforcerowsecurity,coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) FROM pg_policy p WHERE p.polrelid=c.oid),'[]'::jsonb) policies FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN('r','p') ORDER BY c.oid")).rows;
const columns=async()=>(await clone.query("SELECT c.relname,a.attname,a.attnum,a.atttypid::text,a.atttypmod,a.attnotnull,a.attgenerated,a.attidentity,pg_get_expr(d.adbin,d.adrelid) default_expr FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname='eogp' AND c.relkind IN('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum")).rows;
const constraints=async()=>(await clone.query("SELECT c.oid::text,r.relname,c.conname,pg_get_constraintdef(c.oid) definition FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='eogp' ORDER BY c.oid")).rows;
async function data(list){const values=[];for(const table of list){if(table.relname==='schema_migrations')continue;assert.match(table.relname,/^[a-z0-9_]+$/);
 values.push({name:table.relname,...(await clone.query(`SELECT count(*)::text count,md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' ORDER BY to_jsonb(t)::text),'')) checksum FROM eogp."${table.relname}" t`)).rows[0]});
}return values;}
async function migrate(directory){await command('bash',['scripts/db/migrate.sh'],{...process.env,DATABASE_URL:url(required('MIGRATOR_URL')),...(directory?{MIGRATIONS_DIR:directory}:{})});}
try{
 const fresh=process.argv.includes('--fresh-predecessor');
 if(!fresh)assert.equal(Number((await admin.query('SELECT count(*) n FROM pg_stat_activity WHERE datname=$1',[donor])).rows[0].n),0,'Donor busy; no sessions were disconnected');
 for(const file of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)<='000263')await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await admin.query(fresh?`CREATE DATABASE "${database}" OWNER eventor_owner`:`CREATE DATABASE "${database}" TEMPLATE "${donor}" OWNER eventor_owner`);created=true;
 clone=new pg.Client({connectionString:url(required('ADMIN_URL'))});await clone.connect();await migrate(folder);
 if(fresh){await command('psql',[url(required('AUTH_URL')),'-X','-q','-v','ON_ERROR_STOP=1','-f','tests/database/seed_auth_test_users.sql']);
  await command('psql',[url(required('MIGRATOR_URL')),'-X','-q','-v','ON_ERROR_STOP=1','-c','SET ROLE eventor_owner','-f','database/tests/rls_and_constraints.sql']);}
 await clone.query('BEGIN');await clone.query('SET LOCAL ROLE eventor_owner');
 await clone.query(`DO $fixture$
 DECLARE org uuid:=gen_random_uuid();account uuid:=gen_random_uuid();actor uuid:=gen_random_uuid();role_id uuid:=gen_random_uuid();created jsonb;
 BEGIN
  PERFORM set_config('app.organization_id',org::text,true);PERFORM set_config('app.actor_membership_id',actor::text,true);
  INSERT INTO eogp.organizations(id,slug,name) VALUES(org,'ci-setup-preserve-'||org,'Synthetic setup predecessor');
  INSERT INTO eogp.users(id,email,display_name) VALUES(account,'ci-setup-preserve-'||account||'@example.invalid','Synthetic predecessor manager');
  INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES(actor,org,account);
  INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES(role_id,org,'CI-SETUP-PRESERVE','Synthetic predecessor role','organization');
  INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES(org,role_id,'event.manage');
  INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES(org,actor,role_id,'organization',actor);
  created:=eogp.create_organizer_event(org,actor,'SYNTHETIC-OLD','Synthetic preserved event',NULL,'2035-01-01T10:00:00Z','2035-01-01T11:00:00Z','UTC','{}','{}');
  PERFORM eogp.create_organizer_event_session(org,(created->>'eventId')::uuid,actor,'SYNTHETIC-OLD-SESSION','Synthetic preserved session','2035-01-01T10:10:00Z','2035-01-01T10:40:00Z');
  PERFORM eogp.enable_event_guest_registry(org,(created->>'eventId')::uuid,actor);
 END;
 $fixture$`);await clone.query('COMMIT');
 const oldRoutines=await routines(),oldTables=await tables(),oldColumns=await columns(),oldConstraints=await constraints(),before=await data(oldTables);
 const oldNames=new Set(oldTables.map(t=>t.relname)),ledger=(await clone.query('SELECT * FROM eogp.schema_migrations ORDER BY version')).rows;assert.equal(ledger.at(-1).version,'000263');
 // Preserve this exact migration boundary even after newer migrations are added.
 const targetFiles=(await readdir('database/migrations')).filter(file=>/^000264_.*\.sql$/.test(file));
 assert.equal(targetFiles.length,1,'Expected one exact forward migration');
 await symlink(process.cwd()+'/database/migrations/'+targetFiles[0],folder+'/'+targetFiles[0]);
 await migrate(folder);
 const nextRoutines=await routines();for(const old of oldRoutines)assert.deepEqual(nextRoutines.find(item=>item.oid===old.oid),old,`Existing routine changed: ${old.proname}`);
 const added=nextRoutines.filter(item=>!oldRoutines.some(old=>old.oid===item.oid));
 assert.deepEqual(added.map(item=>item.proname).sort(),['apply_event_setup','assert_event_setup_authority','assert_event_setup_final','discard_event_setup','read_event_setup','review_event_setup','save_event_setup','set_event_setup_preference','validate_event_setup_input']);
 const nextTables=await tables();assert.deepEqual(nextTables.filter(item=>oldNames.has(item.relname)),oldTables,'Existing table owner/ACL/RLS/policies changed');
 const newTables=nextTables.filter(item=>!oldNames.has(item.relname));assert.deepEqual(newTables.map(item=>item.relname).sort(),['event_setup_drafts','event_setup_preferences']);
 for(const table of newTables){assert.equal(table.owner,oldTables.find(item=>item.relname==='events').owner);assert.ok(table.relrowsecurity&&table.relforcerowsecurity);assert.equal(table.policies.length,1);
  assert.equal(Number((await clone.query(`SELECT count(*) n FROM eogp.${table.relname}`)).rows[0].n),0,'Migration backfilled private setup');
  assert.equal((await clone.query("SELECT count(*)::integer n FROM aclexplode(coalesce((SELECT relacl FROM pg_class WHERE oid=$1::oid),acldefault('r',(SELECT relowner FROM pg_class WHERE oid=$1::oid)))) WHERE grantee=0",[table.oid])).rows[0].n,0,'PUBLIC table grant');
  for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await clone.query('SELECT has_table_privilege($1,$2::oid,$3) allowed',[role,table.oid,privilege])).rows[0].allowed,false,`${role} direct ${privilege} on ${table.relname}`);
 }
 const callable=new Set(['assert_event_setup_final','read_event_setup','save_event_setup','set_event_setup_preference','review_event_setup','apply_event_setup','discard_event_setup']);
 const applicationOwner=oldRoutines.find(item=>item.proname==='create_organizer_event').owner;
 for(const routine of added){assert.equal(routine.owner,applicationOwner);assert.equal((await clone.query("SELECT count(*)::integer n FROM aclexplode(coalesce((SELECT proacl FROM pg_proc WHERE oid=$1::oid),acldefault('f',(SELECT proowner FROM pg_proc WHERE oid=$1::oid)))) WHERE grantee=0",[routine.oid])).rows[0].n,0);
  for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await clone.query("SELECT has_function_privilege($1,$2::oid,'EXECUTE') allowed",[role,routine.oid])).rows[0].allowed,role==='eventor_runtime'&&callable.has(routine.proname),`Unexpected ${role} execute on ${routine.proname}`);
 }
 assert.deepEqual((await columns()).filter(item=>oldNames.has(item.relname)),oldColumns,'Existing columns changed');
 assert.deepEqual((await constraints()).filter(item=>oldNames.has(item.relname)),oldConstraints,'Existing constraints changed');
 assert.deepEqual(await data(oldTables),before,'Existing populated row digests changed');
 const nextLedger=(await clone.query('SELECT * FROM eogp.schema_migrations ORDER BY version')).rows;assert.deepEqual(nextLedger.slice(0,-1),ledger);assert.equal(nextLedger.at(-1).version,'000264');
 console.log(`PASS populated263 forward264 (${fresh?'fresh seeded predecessor':'retained donor clone'}): ${oldTables.length} table data/owner/ACL/RLS/policies, columns, constraints, old ledger and all ${oldRoutines.length} prior routine identities/bodies/owners/ACL unchanged; exactly2 private tables and9 narrow routines added, no backfill/direct runtime table grants`);
}finally{await clone?.end();if(created)await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});}
