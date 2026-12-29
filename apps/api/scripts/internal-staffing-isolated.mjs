import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import pg from 'pg';
import {verifyProductionCuesDomain} from './production-cues-domain-smoke.mjs';
import {verifyStaffingAnalysis} from './internal-staffing-analysis-smoke.mjs';
import {verifyInternalStaffingDomain} from './internal-staffing-domain-smoke.mjs';
import {verifyStaffingEnvelope} from './internal-staffing-envelope-smoke.mjs';
import {verifyStaffingContention} from './internal-staffing-contention-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
assert.ok(!(process.argv.includes('--browser-only')&&(process.argv.includes('--browser')||process.argv.includes('--http'))),'Choose focused --browser-only or the complete --browser/--http checks; do not combine them');
const name='eventor_manual_'+randomBytes(8).toString('hex'),env={...process.env};
function url(value,database){assert.ok(/^postgres(?:ql)?:\/\//.test(value));assert.match(database,/^(postgres|eventor_manual_[a-f0-9]{16})$/);return value.replace(/\/[^/?]*(\?.*)?$/,(_,q)=>'/'+database+(q??''));}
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
  constraints:(await owner.query("SELECT oid,conname,contype,conrelid::regclass::text relation,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE connamespace='eogp'::regnamespace ORDER BY oid")).rows,
  policies:(await owner.query("SELECT * FROM pg_policies WHERE schemaname='eogp' ORDER BY tablename,policyname")).rows,
  triggers:(await owner.query("SELECT t.oid,c.relname,t.tgname,pg_get_triggerdef(t.oid) definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='eogp'::regnamespace AND NOT t.tgisinternal ORDER BY t.oid")).rows};
}
try{
 await admin.connect();assert.equal((await admin.query('SELECT current_database() name')).rows[0].name,'postgres');await admin.query(`CREATE DATABASE "${name}" OWNER eventor_owner`);made=true;
 for(const file of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)<='000275')await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await migrate();owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 await verifyProductionCuesDomain(owner);const before=await capture();
 const file='000276_internal_staffing_plans.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();const after=await capture();
 for(const [table,rows]of Object.entries(before.data))if(table!=='schema_migrations')assert.deepEqual(after.data[table],rows,table+' original rows changed during forward276');
 assert.deepEqual(after.data.schema_migrations.filter(r=>r.version<='000275'),before.data.schema_migrations);
 assert.equal(after.data.schema_migrations.find(r=>r.version==='000276').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 assert.equal(before.data.schema_migrations.find(r=>r.version==='000275').checksum_sha256,'52404aa3c83532215011d6b5f544a1711a11ec876ee06dbe8fa5001bdb68356a');
 const tables=['event_staffing_responses','event_staffing_revisions'].sort();
 for(const key of ['relations','columns','policies'])assert.deepEqual(after[key].filter(r=>!tables.includes(r.relname??r.tablename)),before[key],key+' old definitions changed');
 for(const previous of before.routines)assert.deepEqual(after.routines.find(r=>r.oid===previous.oid),previous,previous.signature+' changed');
 for(const key of ['constraints','triggers'])assert.deepEqual(after[key].filter(r=>before[key].some(b=>b.oid===r.oid)),before[key]);
 assert.ok(after.constraints.filter(r=>!before.constraints.some(b=>b.oid===r.oid)).every(r=>tables.some(t=>r.relation==='eogp.'+t)));
 assert.deepEqual(after.indexes.filter(r=>before.indexes.some(b=>b.indexname===r.indexname)),before.indexes);
 assert.equal(after.indexes.length-before.indexes.length,5);
 assert.deepEqual(after.relations.filter(r=>tables.includes(r.relname)).map(r=>r.relname),tables);
 assert.deepEqual(after.policies.filter(r=>tables.includes(r.tablename)).map(r=>[r.tablename,r.policyname]),tables.map(t=>[t,'tenant_isolation']));
 assert.deepEqual(after.triggers.filter(r=>!before.triggers.some(b=>b.oid===r.oid)).map(r=>r.tgname).sort(),['staffing_response_complete','guard_staffing_audit_writer','staffing_complete','staffing_immutable','staffing_immutable'].sort());
 const routines=after.routines.filter(r=>!before.routines.some(b=>b.oid===r.oid));assert.equal(routines.length,12);
 const allowed=new Set(['execute_event_staffing','recover_event_staffing','read_event_staffing','preview_event_staffing','read_task_staffing']);
 for(const routine of routines)for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,routine.signature])).rows[0].allowed,role==='eventor_runtime'&&allowed.has(routine.signature.split('(')[0].split('.')[1]));
 for(const table of tables){const row=after.relations.find(r=>r.relname===table);assert.equal(row.relrowsecurity,true);assert.equal(row.relforcerowsecurity,true);
  for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await owner.query("SELECT has_table_privilege($1,$2,$3) OR CASE WHEN $3='DELETE' THEN false ELSE has_any_column_privilege($1,$2,$3) END allowed",[role,'eogp.'+table,privilege])).rows[0].allowed,false);
 }
 console.log('PASS populated275 original rows/receipts/ledger/columns/owners/ACL/RLS/policies/routines/indexes/constraints/triggers unchanged; exactly2 private forced-RLS tables/5 indexes/5 triggers/12 routines/5 runtime entries, no role grants/backfill');
 for(const later of(await readdir('database/migrations')).filter(f=>/^\d{6}_.*\.sql$/.test(f)&&f.slice(0,6)>'000276').sort())await symlink(process.cwd()+'/database/migrations/'+later,folder+'/'+later);
 await migrate();console.log('PASS exact276 preservation precedes owned current migration tail for current API/browser regression');
 const focused=process.argv.includes('--browser-only');
 if(!focused){await verifyStaffingAnalysis(owner);await verifyInternalStaffingDomain(owner);await verifyStaffingContention(owner,env);await verifyStaffingEnvelope(owner);}
 if(focused||process.argv.includes('--http')||process.argv.includes('--browser')){const {verifyStaffingHttp}=await import('./internal-staffing-http-smoke.mjs');await verifyStaffingHttp(owner,env,{browser:focused||process.argv.includes('--browser'),browserOnly:focused});}
 console.log(focused?'PASS focused owned preservation/current staffing browsers only; backend/contention/HTTP SKIPPED':'PASS owned requested complete internal staffing suites; exact/post integration remains separate');

}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);
 if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}
 if(made)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});
}
