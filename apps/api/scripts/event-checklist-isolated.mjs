import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import pg from 'pg';
import {checklistFixture,seedChecklistPredecessor} from './event-checklist-fixture.mjs';
import {verifyChecklistDomain} from './event-checklist-domain-smoke.mjs';
import {verifyChecklistContention} from './event-checklist-contention-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
assert.ok(!(process.argv.includes('--browser-only')&&(process.argv.includes('--browser')||process.argv.includes('--http'))),'Choose focused --browser-only or the complete --browser/--http checks; do not combine them');
const name='eventor_checklist_'+randomBytes(8).toString('hex'),env={...process.env};
function url(value,database){assert.ok(/^postgres(?:ql)?:\/\//.test(value));assert.match(database,/^(postgres|eventor_checklist_[a-f0-9]{16})$/);return value.replace(/\/[^/?]*(\?.*)?$/,(_,q)=>'/'+database+(q??''));}
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=url(env[key],name);
env.RUNTIME_URL=url(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,name);env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
const admin=new pg.Client({connectionString:url(process.env.ADMIN_URL,'postgres')}),folder=await mkdtemp('/tmp/eventor-checklist-migrations-');let made=false,owner,child,cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
async function migrate(){assert.equal(cancelled,false);await new Promise((resolve,reject)=>{child=spawn('bash',['scripts/db/migrate.sh'],{env:{...env,MIGRATIONS_DIR:folder},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('migrations failed '+code)));});child=undefined;}
async function capture(){
 const data={};for(const {tablename}of(await owner.query("SELECT tablename FROM pg_tables WHERE schemaname='eogp' ORDER BY tablename")).rows)
  data[tablename]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${tablename} t`)).rows[0].rows;
 return{data,relations:(await owner.query("SELECT c.relname,c.relowner,c.relacl::text,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c WHERE c.relnamespace='eogp'::regnamespace AND c.relkind IN('r','p') ORDER BY c.relname")).rows,
  columns:(await owner.query("SELECT c.relname,a.attnum,a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attacl::text,pg_get_expr(d.adbin,d.adrelid) default_expression FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE c.relnamespace='eogp'::regnamespace AND c.relkind IN('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum")).rows,
  routines:(await owner.query("SELECT oid,oid::regprocedure::text signature,pg_get_functiondef(oid) definition,proacl::text acl,proowner FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND prokind IN('f','p') ORDER BY signature")).rows,
  indexes:(await owner.query("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='eogp' ORDER BY indexname")).rows,
  constraints:(await owner.query("SELECT oid,conname,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE connamespace='eogp'::regnamespace ORDER BY oid")).rows,
  policies:(await owner.query("SELECT * FROM pg_policies WHERE schemaname='eogp' ORDER BY tablename,policyname")).rows,
  triggers:(await owner.query("SELECT t.oid,c.relname,t.tgname,pg_get_triggerdef(t.oid) definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='eogp'::regnamespace AND NOT t.tgisinternal ORDER BY t.oid")).rows};
}
try{
 await admin.connect();assert.equal((await admin.query('SELECT current_database() name')).rows[0].name,'postgres');await admin.query(`CREATE DATABASE "${name}" OWNER eventor_owner`);made=true;
 for(const file of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)<='000270')await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await migrate();owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 const f=await checklistFixture(owner),partner=await checklistFixture(owner),legacy=await seedChecklistPredecessor(owner,f,partner),before=await capture();
 assert.equal(before.data.schema_migrations.find(r=>r.version==='000270').checksum_sha256,'324fda0f813b5963aa5355310313c185a7aaf4cb7e3946aa20f625201a9fa0df');
 const file='000271_internal_event_checklist.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();const after=await capture();
 for(const [table,rows]of Object.entries(before.data))if(table!=='schema_migrations')assert.deepEqual(after.data[table],rows,table+' changed during forward271');
 assert.deepEqual(after.data.schema_migrations.filter(r=>r.version<='000270'),before.data.schema_migrations);
 assert.equal(after.data.schema_migrations.find(r=>r.version==='000271').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 const oldTables=new Set(Object.keys(before.data));
 assert.deepEqual(after.relations.filter(r=>oldTables.has(r.relname)),before.relations);assert.deepEqual(after.columns.filter(r=>oldTables.has(r.relname)),before.columns);
 assert.deepEqual(after.policies.filter(r=>oldTables.has(r.tablename)),before.policies);
 for(const key of ['routines','constraints','triggers'])assert.deepEqual(after[key].filter(r=>before[key].some(b=>b.oid===r.oid)),before[key],key+' changed');
 assert.deepEqual(after.indexes.filter(r=>before.indexes.some(b=>b.indexname===r.indexname)),before.indexes);
 assert.deepEqual(after.relations.filter(r=>!oldTables.has(r.relname)).map(r=>r.relname),['event_checklist_commands','event_checklist_history','event_checklist_metadata']);
 assert.deepEqual(after.triggers.filter(r=>oldTables.has(r.relname)&&!before.triggers.some(b=>b.oid===r.oid)).map(r=>r.tgname),['checklist_canonical_guard']);
 const newRoutines=after.routines.filter(r=>!before.routines.some(b=>b.oid===r.oid));assert.equal(newRoutines.length,15);
 const allowed=new Set(['list_event_checklist_events','read_event_checklist','read_event_checklist_task','list_event_checklist_members','execute_event_checklist','recover_event_checklist']);
 for(const routine of newRoutines)for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query('SELECT has_function_privilege($1,$2,\'EXECUTE\') allowed',[role,routine.signature])).rows[0].allowed,role==='eventor_runtime'&&allowed.has(routine.signature.split('(')[0].split('.')[1]));
 for(const table of ['event_checklist_commands','event_checklist_history','event_checklist_metadata'])for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const code of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await owner.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,'eogp.'+table,code])).rows[0].allowed,false);
 for(const table of ['event_checklist_commands','event_checklist_history','event_checklist_metadata']){
  const relation=after.relations.find(r=>r.relname===table);assert.equal(relation.relrowsecurity,true);assert.equal(relation.relforcerowsecurity,true);
  assert.equal(relation.relowner,before.relations.find(r=>r.relname==='event_responsibility_assignments').relowner);
  const policies=after.policies.filter(r=>r.tablename===table);assert.equal(policies.length,1);assert.equal(policies[0].policyname,'tenant_isolation');
 }
 console.log('PASS populated270 legacy internal/delegated/approver/prerequisite data, ledger, original columns/owners/ACL/RLS/policies/routines/indexes/constraints/triggers preserved; exact3 private tables/15 routines/6 runtime entries and one canonical trigger, no backfill or grant change');
 // The assertions above remain the exact populated270->271 contract.
 // Current built clients may also call newer endpoints. Apply only the later
 // migration tail to this owned database before behavioral/API/browser checks.
 const later=(await readdir('database/migrations')).filter(v=>/^\d{6}_.*\.sql$/.test(v)&&v.slice(0,6)>'000271').sort();
 if(later.length){for(const next of later)await symlink(process.cwd()+'/database/migrations/'+next,folder+'/'+next);await migrate();console.log('PASS exact271 preservation precedes owned current migration-tail upgrade for current API/browser regression');}
 const focused=process.argv.includes('--browser-only'),browser=focused||process.argv.includes('--browser');
 if(!focused){await verifyChecklistDomain(owner,f,partner,legacy);await verifyChecklistContention(owner,env);}
 if(process.argv.includes('--http')||browser){const {verifyChecklistHttp}=await import('./event-checklist-http-smoke.mjs');await verifyChecklistHttp(owner,env,{browser,browserOnly:focused});}
 if(focused)console.log('PASS owned preservation/focused built browsers; full domain/HTTP/final-effect suites were SKIPPED in this focused run and remain required before integration');
 else console.log('PASS owned checklist preservation/domain/contention'+(process.argv.includes('--http')||browser?'/real HTTP/final cache effects':'')+(browser?'/both built browsers':'')+' candidate; exact/post integration and remaining EPW acceptance are separate');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);
 if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}
 if(made)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});
}
