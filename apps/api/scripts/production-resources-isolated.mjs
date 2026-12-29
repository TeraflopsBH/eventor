import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import pg from 'pg';
import {verifyResourceAnalysis} from './production-resources-analysis-smoke.mjs';
import {verifyResourceContention} from './production-resources-contention-smoke.mjs';
import {verifyResourceLifecycle} from './production-resources-lifecycle-smoke.mjs';
import {verifyResourceEnvelope} from './production-resources-envelope-smoke.mjs';
import {createResourcePlanningFixture,verifyResourceSource} from './production-resources-source-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
assert.ok(process.argv.slice(2).every(a=>['--synthetic-only','--http','--browser','--browser-only'].includes(a)),'Use supported explicit verification modes');
assert.ok(!(process.argv.includes('--browser-only')&&(process.argv.includes('--browser')||process.argv.includes('--http'))),'Focused browsers skip backend and cannot be combined with full mode');
const name='eventor_manual_'+randomBytes(8).toString('hex'),env={...process.env};
function owned(value,database){assert.ok(/^postgres(?:ql)?:\/\//.test(value));assert.match(database,/^(postgres|eventor_manual_[a-f0-9]{16})$/);return value.replace(/\/[^/?]*(\?.*)?$/,(_,q)=>'/'+database+(q??''));}
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=owned(env[key],name);
env.RUNTIME_URL=owned(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,name);env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
const admin=new pg.Client({connectionString:owned(process.env.ADMIN_URL,'postgres')}),folder=await mkdtemp('/tmp/eventor-resource-migrations-');let made=false,owner,child,cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
async function run(cmd,args,extra={}){assert.equal(cancelled,false);await new Promise((resolve,reject)=>{child=spawn(cmd,args,{env:{...env,...extra},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(cmd+' failed '+code)));});child=undefined;}
const migrate=()=>run('bash',['scripts/db/migrate.sh'],{MIGRATIONS_DIR:folder});
async function capture(){
 const data={};for(const {tablename}of(await owner.query("SELECT tablename FROM pg_tables WHERE schemaname='eogp' ORDER BY tablename")).rows)
  data[tablename]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${tablename} t`)).rows[0].rows;
 return{data,relations:(await owner.query("SELECT c.relname,c.relowner,c.relacl::text,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c WHERE c.relnamespace='eogp'::regnamespace AND c.relkind IN('r','p') ORDER BY c.relname")).rows,
  columns:(await owner.query("SELECT c.relname,a.attnum,a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attacl::text,pg_get_expr(d.adbin,d.adrelid) default_expression FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE c.relnamespace='eogp'::regnamespace AND c.relkind IN('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum")).rows,
  routines:(await owner.query("SELECT oid,oid::regprocedure::text signature,pg_get_functiondef(oid) definition,proacl::text acl,proowner FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND prokind IN('f','p') ORDER BY signature")).rows,
  indexes:(await owner.query("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='eogp' ORDER BY indexname")).rows,
  constraints:(await owner.query("SELECT oid,conname,contype,conrelid::regclass::text relation,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE connamespace='eogp'::regnamespace ORDER BY oid")).rows,
  policies:(await owner.query("SELECT * FROM pg_policies WHERE schemaname='eogp' ORDER BY tablename,policyname")).rows,
  triggers:(await owner.query("SELECT t.oid,c.relname,t.tgname,pg_get_triggerdef(t.oid) definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='eogp'::regnamespace AND NOT t.tgisinternal ORDER BY t.oid")).rows};
}
try{
 await admin.connect();assert.equal((await admin.query('SELECT current_database() name')).rows[0].name,'postgres');await admin.query(`CREATE DATABASE "${name}" OWNER eventor_owner`);made=true;
 const migrations=(await readdir('database/migrations')).filter(f=>/^\d{6}_.*\.sql$/.test(f)).sort();
 for(const file of migrations.filter(f=>f.slice(0,6)<'000074'))await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await migrate();await run('psql',[env.AUTH_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/seed_auth_test_users.sql']);await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/migration_smoke.sql']);
 for(const file of migrations.filter(f=>f.slice(0,6)>='000074'&&f.slice(0,6)<='000276'))await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();
 owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 await createResourcePlanningFixture(owner,{withSource:false});await owner.query('RESET ROLE');const before=await capture();
 const file='000277_reviewed_production_resources.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();const after=await capture();
 for(const [table,rows]of Object.entries(before.data))if(table!=='schema_migrations')assert.deepEqual(after.data[table],rows,table+' original rows changed');
 assert.deepEqual(after.data.schema_migrations.filter(r=>r.version<='000276'),before.data.schema_migrations);
 assert.equal(after.data.schema_migrations.find(r=>r.version==='000277').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 assert.equal(before.data.schema_migrations.find(r=>r.version==='000276').checksum_sha256,'cda47df2e4ebefd778232de546356e415268ee408d997bf477b8699c3ad10ecf');
 const tables=['event_resource_plan_items','event_resource_plan_revisions'].sort();
 for(const key of ['relations','columns','policies'])assert.deepEqual(after[key].filter(r=>!tables.includes(r.relname??r.tablename)),before[key],key+' old definitions changed');
 for(const previous of before.routines)assert.deepEqual(after.routines.find(r=>r.oid===previous.oid),previous,previous.signature+' changed');
 for(const key of ['constraints','triggers'])assert.deepEqual(after[key].filter(r=>before[key].some(b=>b.oid===r.oid)),before[key]);
 assert.ok(after.constraints.filter(r=>!before.constraints.some(b=>b.oid===r.oid)).every(r=>tables.some(t=>r.relation==='eogp.'+t)));
 assert.deepEqual(after.indexes.filter(r=>before.indexes.some(b=>b.indexname===r.indexname)),before.indexes);assert.equal(after.indexes.length-before.indexes.length,6);
 assert.deepEqual(after.relations.filter(r=>tables.includes(r.relname)).map(r=>r.relname),tables);
 assert.deepEqual(after.policies.filter(r=>tables.includes(r.tablename)).map(r=>[r.tablename,r.policyname]),tables.map(t=>[t,'tenant_isolation']));
 assert.deepEqual(after.triggers.filter(r=>!before.triggers.some(b=>b.oid===r.oid)).map(r=>r.tgname).sort(),['resource_plan_immutable','resource_plan_immutable','guard_resource_plan_audit_writer','resource_plan_complete','resource_plan_item_complete'].sort());
 const routines=after.routines.filter(r=>!before.routines.some(b=>b.oid===r.oid));assert.equal(routines.length,11);const entries=new Set(['execute_resource_plan','recover_resource_plan','preview_resource_plan','read_resource_plan','list_resource_plan_bookings']);
 for(const routine of routines)for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,routine.signature])).rows[0].allowed,role==='eventor_runtime'&&entries.has(routine.signature.split('(')[0].split('.')[1]));
 for(const table of tables){const row=after.relations.find(r=>r.relname===table);assert.equal(row.relrowsecurity,true);assert.equal(row.relforcerowsecurity,true);for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await owner.query("SELECT has_table_privilege($1,$2,$3) OR CASE WHEN $3='DELETE' THEN false ELSE has_any_column_privilege($1,$2,$3) END allowed",[role,'eogp.'+table,privilege])).rows[0].allowed,false);}
 console.log('PASS populated276 real confirmed booking/task/timetable originals and all ledger/row/object/owner/ACL/RLS/policy definitions preserved; exactly2 private forced-RLS tables/6 indexes/5 triggers/11 routines/5 runtime entries, no grants or backfill');
 for(const later of(await readdir('database/migrations')).filter(f=>/^\d{6}_.*\.sql$/.test(f)&&f.slice(0,6)>'000277').sort())await symlink(process.cwd()+'/database/migrations/'+later,folder+'/'+later);
 await migrate();console.log('PASS exact277 preservation precedes current migration tail for current resource regression');
 const focused=process.argv.includes('--browser-only');if(!focused){await verifyResourceAnalysis(owner);await verifyResourceSource(owner);await verifyResourceContention(owner,env);await verifyResourceEnvelope(owner);await verifyResourceLifecycle(owner,env);}
 if(focused||process.argv.includes('--http')||process.argv.includes('--browser')){const {verifyResourceHttp}=await import('./production-resources-http-smoke.mjs');await verifyResourceHttp(owner,env,{browser:focused||process.argv.includes('--browser'),browserOnly:focused});}
 console.log(focused?'PASS focused resource preservation/current browsers only; backend SKIPPED':'PASS requested owned resource preservation/source/domain suites; remaining acceptance gates stay explicit');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}if(made)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});
}
