import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import pg from 'pg';
import {checklistFixture,seedChecklistPredecessor} from './event-checklist-fixture.mjs';
import {verifyTaskAccessDomain} from './task-access-domain-smoke.mjs';
import {verifyTimetableDomain} from './production-timetable-domain-smoke.mjs';
import {verifyProductionDependencyAnalysis} from './production-dependencies-analysis-smoke.mjs';
import {verifyProductionDependencyDomain} from './production-dependencies-domain-smoke.mjs';
import {verifyProductionDependencyContention} from './production-dependencies-contention-smoke.mjs';
import {verifyProductionDependencyEnvelope} from './production-dependencies-envelope-smoke.mjs';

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
 for(const file of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)<='000273')await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await migrate();owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 const f=await checklistFixture(owner),partner=await checklistFixture(owner),legacy=await seedChecklistPredecessor(owner,f,partner);
 await verifyTaskAccessDomain(owner,f,partner,legacy);
 const predecessor=await checklistFixture(owner),predecessorPartner=await checklistFixture(owner);
 const predecessorLegacy=await seedChecklistPredecessor(owner,predecessor,predecessorPartner);
 await verifyTimetableDomain(owner,predecessor,predecessorPartner,predecessorLegacy);const before=await capture();
 assert.equal(before.data.schema_migrations.find(r=>r.version==='000271').checksum_sha256,'6cb03d89f443cdc8f544ba6a909432a63648bf0a4088b7032d3f676c4ff88fb6');
 const file='000274_reviewed_production_dependencies.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();const after=await capture();
 for(const [table,rows]of Object.entries(before.data))if(table!=='schema_migrations'){
  const sort=items=>[...items].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const actual=table==='event_timetable_revisions'?after.data[table].map(({planning_format,dependency_document,...original})=>{assert.equal(planning_format,1);assert.deepEqual(dependency_document,{schemaVersion:1,links:[]});return original;}):after.data[table];
  assert.deepEqual(sort(actual),sort(rows),table+' original column values changed during forward274');
 }
 assert.deepEqual(after.data.schema_migrations.filter(r=>r.version<='000273'),before.data.schema_migrations);
 assert.equal(after.data.schema_migrations.find(r=>r.version==='000274').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 assert.equal(before.data.schema_migrations.find(r=>r.version==='000273').checksum_sha256,'3f0a1c13533dd6726941fd7b28518d5372bf83b8cbacf290fc905f21d59cc9f7');
 assert.deepEqual(after.relations,before.relations);assert.deepEqual(after.policies,before.policies);assert.deepEqual(after.indexes,before.indexes);
 const addedColumns=after.columns.filter(r=>!before.columns.some(b=>b.relname===r.relname&&b.attnum===r.attnum));
 assert.deepEqual(addedColumns.map(r=>[r.relname,r.attname]),[['event_timetable_revisions','planning_format'],['event_timetable_revisions','dependency_document']]);
 assert.deepEqual(after.columns.filter(r=>!addedColumns.includes(r)),before.columns);
 const changed=new Set(['eogp.assert_timetable_graph(uuid,uuid,integer)','eogp.read_event_timetable(uuid,uuid,uuid,uuid,integer,integer,integer)']);
 for(const previous of before.routines){const current=after.routines.find(r=>r.oid===previous.oid);assert.ok(current,previous.signature);
  if(changed.has(previous.signature)){assert.equal(current.signature,previous.signature);assert.equal(current.acl,previous.acl);assert.equal(current.proowner,previous.proowner);assert.notEqual(current.definition,previous.definition);}
  else assert.deepEqual(current,previous,previous.signature+' changed');
 }
 for(const key of ['constraints','triggers'])assert.deepEqual(after[key].filter(r=>before[key].some(b=>b.oid===r.oid)),before[key]);
 const addedConstraints=after.constraints.filter(r=>!before.constraints.some(b=>b.oid===r.oid));
 assert.deepEqual(addedConstraints.map(r=>r.contype).sort(),['c','c','n','n']);
 assert.ok(addedConstraints.every(r=>r.relation==='eogp.event_timetable_revisions'));
 assert.deepEqual(addedConstraints.filter(r=>r.contype==='n').map(r=>r.definition).sort(),['NOT NULL dependency_document','NOT NULL planning_format']);
 assert.ok(addedConstraints.some(r=>r.contype==='c'&&r.definition.includes('planning_format')));
 assert.ok(addedConstraints.some(r=>r.contype==='c'&&r.definition.includes('jsonb_typeof(dependency_document)')));
 for(const column of addedColumns)assert.equal(column.attnotnull,true);

 assert.deepEqual(after.triggers.filter(r=>!before.triggers.some(b=>b.oid===r.oid)).map(r=>[r.relname,r.tgname]),[['event_timetable_revisions','production_plan_format_guard']]);
 const routines=after.routines.filter(r=>!before.routines.some(b=>b.oid===r.oid));assert.equal(routines.length,7);
 const allowed=new Set(['execute_production_plan','preview_production_plan','read_production_plan']);
 for(const routine of routines)for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,routine.signature])).rows[0].allowed,role==='eventor_runtime'&&allowed.has(routine.signature.split('(')[0].split('.')[1]));
 for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await owner.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,'eogp.event_timetable_revisions',privilege])).rows[0].allowed,false);
 console.log('PASS populated273 every original column/row/receipt/ledger/owner/ACL/RLS/policy/index and untouched routine/constraint/trigger preserved; explicit two legacy-default columns/two checks/two PostgreSQL18 NOT NULL constraints/one format guard/seven new routines/three runtime entries and only two reviewed routine replacements');
 for(const later of(await readdir('database/migrations')).filter(f=>/^\d{6}_.*\.sql$/.test(f)&&f.slice(0,6)>'000274').sort())await symlink(process.cwd()+'/database/migrations/'+later,folder+'/'+later);
 await migrate();console.log('PASS exact274 preservation precedes owned current migration tail for current API/browser regression');
 const focused=process.argv.includes('--browser-only');
 if(!focused){await verifyProductionDependencyAnalysis(owner);await verifyProductionDependencyDomain(owner);await verifyProductionDependencyContention(owner,env);await verifyProductionDependencyEnvelope(owner);}
 if(focused||process.argv.includes('--http')||process.argv.includes('--browser')){const {verifyProductionDependencyHttp}=await import('./production-dependencies-http-smoke.mjs');await verifyProductionDependencyHttp(owner,env,{browser:focused||process.argv.includes('--browser'),browserOnly:focused});}
 console.log(focused?'PASS focused populated preservation/current dependency browsers only; domain/contention/HTTP/final-cache suites SKIPPED and remain required':'PASS owned requested complete dependency suites; exact/post integration remains separate');

}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);
 if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}
 if(made)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});
}
