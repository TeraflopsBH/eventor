import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import pg from 'pg';
import {externalFixture} from './external-prerequisite-fixture.mjs';
import {checklistFixture,seedChecklistPredecessor} from './event-checklist-fixture.mjs';
import {verifyExternalContention} from './external-prerequisite-contention-smoke.mjs';
import {verifyExternalEnvelope} from './external-prerequisite-envelope-smoke.mjs';
import {verifyExternalDomain} from './external-prerequisite-domain-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
assert.ok(process.argv.slice(2).every(a=>['--synthetic-only','--http','--browser','--browser-only'].includes(a)),'Use supported explicit verification modes');
assert.ok(!(process.argv.includes('--browser-only')&&(process.argv.includes('--browser')||process.argv.includes('--http'))),'Focused browser verification cannot replace full backend acceptance');
const name='eventor_manual_'+randomBytes(8).toString('hex'),env={...process.env};
function owned(value,database){assert.ok(/^postgres(?:ql)?:\/\//.test(value));assert.match(database,/^(postgres|eventor_manual_[a-f0-9]{16})$/);return value.replace(/\/[^/?]*(\?.*)?$/,(_,q)=>'/'+database+(q??''));}
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=owned(env[key],name);
env.RUNTIME_URL=owned(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,name);env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
const admin=new pg.Client({connectionString:owned(process.env.ADMIN_URL,'postgres')}),folder=await mkdtemp('/tmp/eventor-external-migrations-');let made=false,owner,child,cancelled=false;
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
 for(const file of migrations.filter(f=>f.slice(0,6)<='000278'))await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();
 owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 const predecessor=await externalFixture(owner),partner=await checklistFixture(owner),legacy=await seedChecklistPredecessor(owner,predecessor,partner);
 await predecessor.owner(async()=>{
  await owner.query("INSERT INTO eogp.event_prerequisite_status_history(organization_id,prerequisite_id,previous_status,new_status,actor_membership_id,reason,occurred_at) VALUES($1,$2,NULL,'not_started',NULL,'Synthetic legacy restricted reason',clock_timestamp())",[predecessor.org,legacy.prerequisite]);
  await owner.query("SELECT set_config('app.actor_membership_id',$1,true)",[predecessor.actors.preparer.member]);
  const other=(await owner.query("SELECT eogp.create_organizer_event($1,$2,'SYN-LEGACY-OTHER','Synthetic other legacy event',NULL,'2032-01-02 10:00Z','2032-01-02 12:00Z','Europe/Sarajevo','{}','{}') result",[predecessor.org,predecessor.actors.preparer.member])).rows[0].result.eventId;
  await owner.query("INSERT INTO eogp.event_responsibility_assignments(organization_id,event_id,task_code,task_label,accountable_party_kind,performing_party_kind,created_by_membership_id) VALUES($1,$2,'SYN-LEGACY-CROSS','Synthetic untouched cross-event legacy source','event_owner','event_owner',$3) RETURNING id",[predecessor.org,other,predecessor.actors.preparer.member]).then(async r=>owner.query("INSERT INTO eogp.event_prerequisites(organization_id,event_id,responsibility_assignment_id,requirement_code,title,reference_snapshot) VALUES($1,$2,$3,'SYN-CROSS-LEGACY','Synthetic retained mismatched-event reference','{\"restrictedSyntheticReference\":true}')",[predecessor.org,predecessor.eventId,r.rows[0].id]));
 });await owner.query('RESET ROLE');const before=await capture();
 const file='000279_external_prerequisite_coordination.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();const after=await capture();
 for(const [table,rows]of Object.entries(before.data))if(table!=='schema_migrations')assert.deepEqual(after.data[table],rows,table+' original rows changed');
 assert.deepEqual(after.data.schema_migrations.filter(r=>r.version<='000278'),before.data.schema_migrations);
 assert.equal(after.data.schema_migrations.find(r=>r.version==='000279').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 assert.equal(before.data.schema_migrations.find(r=>r.version==='000278').checksum_sha256,'e4b55dbbf879b293b77963d3a4efcf46b99116cc350522bc0767edf1276eb5af');
 const tables=['external_prerequisite_module_revisions','external_prerequisite_revisions'],closed=['event_prerequisites','event_prerequisite_status_history'];
 for(const key of ['columns','policies'])assert.deepEqual(after[key].filter(r=>!tables.includes(r.relname??r.tablename)),before[key],key+' old definitions changed');
 assert.deepEqual(after.relations.filter(r=>!tables.includes(r.relname)&&!closed.includes(r.relname)),before.relations.filter(r=>!closed.includes(r.relname)));
 for(const table of closed){const old=before.relations.find(r=>r.relname===table),now=after.relations.find(r=>r.relname===table);assert.deepEqual({...now,relacl:old.relacl},old,table+' changed beyond intended ACL closure');}
 for(const previous of before.routines)assert.deepEqual(after.routines.find(r=>r.oid===previous.oid),previous,previous.signature+' changed');
 for(const key of ['constraints','triggers'])assert.deepEqual(after[key].filter(r=>before[key].some(b=>b.oid===r.oid)),before[key]);
 assert.ok(after.constraints.filter(r=>!before.constraints.some(b=>b.oid===r.oid)).every(r=>tables.some(t=>r.relation==='eogp.'+t)));
 assert.deepEqual(after.indexes.filter(r=>before.indexes.some(b=>b.indexname===r.indexname)),before.indexes);assert.equal(after.indexes.length-before.indexes.length,7);
 assert.deepEqual(after.relations.filter(r=>tables.includes(r.relname)).map(r=>r.relname),tables);
 assert.deepEqual(after.policies.filter(r=>tables.includes(r.tablename)).map(r=>[r.tablename,r.policyname]),tables.map(t=>[t,'tenant_isolation']));
 assert.deepEqual(after.triggers.filter(r=>!before.triggers.some(b=>b.oid===r.oid)).map(r=>r.tgname).sort(),['external_prerequisite_module_immutable','external_prerequisite_immutable','guard_external_prerequisite_audit_writer','external_prerequisite_module_complete','external_prerequisite_complete'].sort());
 const routines=after.routines.filter(r=>!before.routines.some(b=>b.oid===r.oid)),entries=new Set(['execute_external_prerequisite_module','recover_external_prerequisite_module','execute_external_prerequisite','recover_external_prerequisite','read_external_prerequisite_module','read_external_prerequisite','read_external_prerequisites','list_external_prerequisite_events']);assert.equal(routines.length,20);
 for(const routine of routines)for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,routine.signature])).rows[0].allowed,role==='eventor_runtime'&&entries.has(routine.signature.split('(')[0].split('.')[1]));
 for(const table of [...tables,...closed]){const row=after.relations.find(r=>r.relname===table);assert.equal(row.relrowsecurity,true);assert.equal(row.relforcerowsecurity,true);for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await owner.query("SELECT has_table_privilege($1,$2,$3) OR CASE WHEN $3='DELETE' THEN false ELSE has_any_column_privilege($1,$2,$3) END allowed",[role,'eogp.'+table,privilege])).rows[0].allowed,false);}
 console.log('PASS populated278 canonical ordinary/delegated/approver/external facts and all old rows/objects preserved; intended2-table ACL closure only,2 private forced-RLS journals/7 indexes/5 triggers/20 routines/8 runtime entries');
 // Preserve the exact279 footprint above before exercising the current application tail.
 for(const tail of migrations.filter(f=>f.slice(0,6)>'000279'))await symlink(process.cwd()+'/database/migrations/'+tail,folder+'/'+tail);
 await migrate();
 const focused=process.argv.includes('--browser-only');
 if(!focused){await verifyExternalDomain(owner,predecessor);await verifyExternalContention(owner,env);await verifyExternalEnvelope(owner);}
 if(focused||process.argv.includes('--http')||process.argv.includes('--browser')){const {verifyExternalHttp}=await import('./external-prerequisite-http-smoke.mjs');await verifyExternalHttp(owner,env,{browser:focused||process.argv.includes('--browser'),browserOnly:focused});}
 console.log(focused?'PASS focused external prerequisite preservation/current browsers only; domain SKIPPED':'PASS requested owned external prerequisite preservation/domain suites; remaining acceptance stays explicit');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}if(made)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});
}
