import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import pg from 'pg';
import {productionApprovalFixture} from './production-approval-fixture.mjs';
import {externalFixture} from './external-prerequisite-fixture.mjs';
import {verifyProductionApprovalEnvelope} from './production-approval-envelope-smoke.mjs';
import {verifyProductionApprovalContention} from './production-approval-contention-smoke.mjs';
import {verifyProductionApprovalDomain} from './production-approval-domain-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
assert.ok(process.argv.slice(2).every(a=>['--synthetic-only','--http','--browser','--browser-only','--http-only'].includes(a)),'Use supported explicit verification modes');
assert.ok(!(process.argv.includes('--browser-only')&&(process.argv.includes('--browser')||process.argv.includes('--http'))),'Focused browser verification cannot replace full backend acceptance');
const name='eventor_manual_'+randomBytes(8).toString('hex'),env={...process.env};
function owned(value,database){assert.ok(/^postgres(?:ql)?:\/\//.test(value));assert.match(database,/^(postgres|eventor_manual_[a-f0-9]{16})$/);return value.replace(/\/[^/?]*(\?.*)?$/,(_,q)=>'/'+database+(q??''));}
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=owned(env[key],name);
env.RUNTIME_URL=owned(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,name);env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
const admin=new pg.Client({connectionString:owned(process.env.ADMIN_URL,'postgres')}),folder=await mkdtemp('/tmp/eventor-production-approval-migrations-');let made=false,owner,child,cancelled=false;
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
 for(const file of migrations.filter(f=>f.slice(0,6)<='000279'))await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();
 owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 await productionApprovalFixture(owner).then(async predecessor=>{const reviewed=await predecessor.prepare();const input={expectedVersion:reviewed.headVersion,sourceFingerprint:reviewed.revision.sourceFingerprint,reason:'Synthetic retained279 graph publication'};await predecessor.native('publish',input);});const external=await externalFixture(owner);await external.configure();await external.create();await owner.query('RESET ROLE');const before=await capture();
 assert.ok(before.data.event_timetable_revisions.some(r=>r.stage==='published'&&r.planning_format===1));assert.ok(before.data.event_timetable_revisions.some(r=>r.stage==='published'&&r.planning_format===2));
 const file='000280_reviewed_production_publication_approvals.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();const after=await capture();
 for(const [table,rows]of Object.entries(before.data))if(table!=='schema_migrations')assert.deepEqual(after.data[table],rows,table+' original rows changed');
 assert.deepEqual(after.data.schema_migrations.filter(r=>r.version<='000279'),before.data.schema_migrations);
 assert.equal(after.data.schema_migrations.find(r=>r.version==='000280').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 assert.equal(before.data.schema_migrations.find(r=>r.version==='000279').checksum_sha256,'21452f3692d5bf4330be91f011dba37028c7df3a2129639b31e4c89f2a7ac8e7');
 const tables=['production_approval_policy_revisions','production_approval_revisions'];
 for(const key of ['columns','policies'])assert.deepEqual(after[key].filter(r=>!tables.includes(r.relname??r.tablename)),before[key],key+' old definitions changed');
 assert.deepEqual(after.relations.filter(r=>!tables.includes(r.relname)),before.relations);
 const replaced=new Map([['eogp.execute_event_timetable(uuid,uuid,uuid,uuid,uuid,text,jsonb)','ppa_core_legacy'],['eogp.execute_production_plan(uuid,uuid,uuid,uuid,uuid,text,jsonb)','ppa_core_graph']]);
 for(const previous of before.routines){const now=after.routines.find(r=>r.oid===previous.oid);if(!replaced.has(previous.signature))assert.deepEqual(now,previous,previous.signature+' changed');else{assert.deepEqual({...now,definition:previous.definition},previous,'public writer OID/ACL/owner changed');const core=after.routines.find(r=>r.signature.startsWith('eogp.'+replaced.get(previous.signature)+'('));assert.ok(core);assert.equal(core.definition.replace('eogp.'+replaced.get(previous.signature)+'(',previous.signature.split('(')[0]+'('),previous.definition,'private canonical body drift');}}
 for(const key of ['constraints','triggers'])assert.deepEqual(after[key].filter(r=>before[key].some(b=>b.oid===r.oid)),before[key]);
 assert.ok(after.constraints.filter(r=>!before.constraints.some(b=>b.oid===r.oid)).every(r=>tables.some(t=>r.relation==='eogp.'+t)));
 assert.deepEqual(after.indexes.filter(r=>before.indexes.some(b=>b.indexname===r.indexname)),before.indexes);assert.equal(after.indexes.length-before.indexes.length,6);
 assert.deepEqual(after.relations.filter(r=>tables.includes(r.relname)).map(r=>r.relname),tables);
 assert.deepEqual(after.policies.filter(r=>tables.includes(r.tablename)).map(r=>[r.tablename,r.policyname]),tables.map(t=>[t,'tenant_isolation']));
 const addedTriggers=after.triggers.filter(r=>!before.triggers.some(b=>b.oid===r.oid));assert.deepEqual(addedTriggers.map(t=>t.tgname).sort(),['production_approval_policy_immutable','production_approval_immutable','guard_production_approval_audit_writer','production_approval_policy_complete','production_approval_complete'].sort());
 const routines=after.routines.filter(r=>!before.routines.some(b=>b.oid===r.oid)),entries=new Set(['preview_production_approval_policy','execute_production_approval_policy','recover_production_approval_policy','execute_production_approval','recover_production_approval','read_production_approval_policy','read_production_approval','read_production_approvals','list_production_approval_events','list_production_approval_reviewers']);
 assert.equal(routines.length,28);
 for(const routine of routines)for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,routine.signature])).rows[0].allowed,role==='eventor_runtime'&&entries.has(routine.signature.split('(')[0].split('.')[1]),role+' '+routine.signature);
 for(const table of tables){const row=after.relations.find(r=>r.relname===table);assert.equal(row.relrowsecurity,true);assert.equal(row.relforcerowsecurity,true);for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await owner.query("SELECT has_table_privilege($1,$2,$3) OR CASE WHEN $3='DELETE' THEN false ELSE has_any_column_privilege($1,$2,$3) END allowed",[role,'eogp.'+table,privilege])).rows[0].allowed,false);}
 console.log('PASS populated279 all rows/old objects preserved; exact2 writer body replacements retain original OIDs/ACLs and identical private canonical copies;2 forced-RLS journals/6 indexes/5 triggers/28 routines/10 runtime entries');
 const focused=process.argv.includes('--browser-only');
 if(!focused&&!process.argv.includes('--http-only')){await verifyProductionApprovalDomain(owner);await verifyProductionApprovalContention(owner,env);await verifyProductionApprovalEnvelope(owner);}
 if(focused||process.argv.includes('--http-only')||process.argv.includes('--http')||process.argv.includes('--browser')){const {verifyProductionApprovalHttp}=await import('./production-approval-http-smoke.mjs');await verifyProductionApprovalHttp(owner,env,{browser:focused||process.argv.includes('--browser'),browserOnly:focused});}
 console.log(process.argv.includes('--http-only')?'PASS focused owned production approval HTTP/cache only; domain/contention SKIPPED':focused?'PASS focused production approval browsers only; other acceptance explicitly skipped':'PASS requested production approval owned preservation/domain suites; remaining acceptance stays explicit');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}if(made)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});
}
