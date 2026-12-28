import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import pg from 'pg';
import {admissionFixture} from './admission-fixture.mjs';
import {verifyAdmissionMonitorDomain} from './admission-monitor-domain-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
const name='eventor_admission_'+randomBytes(8).toString('hex'),env={...process.env};
function url(value,database){assert.ok(/^postgres(?:ql)?:\/\//.test(value));assert.match(database,/^(postgres|eventor_admission_[a-f0-9]{16})$/);return value.replace(/\/[^/?]*(\?.*)?$/,(_,q)=>'/'+database+(q??''));}
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=url(env[key],name);
env.RUNTIME_URL=url(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,name);env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
const admin=new pg.Client({connectionString:url(process.env.ADMIN_URL,'postgres')}),folder=await mkdtemp('/tmp/eventor-monitor-migrations-');let created=false,owner,child,cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
async function run(command,args){assert.equal(cancelled,false);await new Promise((resolve,reject)=>{child=spawn(command,args,{env:{...env,MIGRATIONS_DIR:folder},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(command+' failed '+code)));});child=undefined;}
async function capture(){const rows={};for(const {name:table} of(await owner.query("SELECT tablename name FROM pg_tables WHERE schemaname='eogp' ORDER BY tablename")).rows)rows[table]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${table} t`)).rows[0].rows;
 return{rows,relations:(await owner.query("SELECT c.relname,c.relowner,c.relacl::text,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN('r','p') ORDER BY c.relname")).rows,
 routines:(await owner.query("SELECT p.oid::regprocedure::text signature,pg_get_functiondef(p.oid) definition,p.proacl::text acl,p.proowner FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' AND p.prokind IN('f','p') ORDER BY signature")).rows,
 indexes:(await owner.query("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='eogp' ORDER BY indexname")).rows};}
try{
 await admin.connect();assert.equal((await admin.query('SELECT current_database() name')).rows[0].name,'postgres');await admin.query(`CREATE DATABASE "${name}" OWNER eventor_owner`);created=true;
 for(const file of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)<='000269')await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await run('bash',['scripts/db/migrate.sh']);owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 const f=await admissionFixture(owner,{live:true}),before=await capture();
 assert.equal(before.rows.schema_migrations.find(r=>r.version==='000269').checksum_sha256,'44a45165242073a0d17bd6bd7252ab557530873e7ad6dc73b98e025c3407ba5b');
 const file='000270_supervisory_admission_monitor.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await run('bash',['scripts/db/migrate.sh']);const after=await capture();
 for(const [table,rows]of Object.entries(before.rows))if(table!=='schema_migrations')assert.deepEqual(after.rows[table],rows,table+' changed during migration');
 assert.deepEqual(after.rows.schema_migrations.filter(r=>r.version<='000269'),before.rows.schema_migrations);
 assert.equal(after.rows.schema_migrations.find(r=>r.version==='000270').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 assert.deepEqual(after.relations.filter(r=>before.relations.some(b=>b.relname===r.relname)),before.relations);
 assert.deepEqual(after.routines.filter(r=>before.routines.some(b=>b.signature===r.signature)),before.routines);
 assert.deepEqual(after.indexes.filter(r=>before.indexes.some(b=>b.indexname===r.indexname)),before.indexes);
 const oldIndexNames=new Set(before.indexes.map(i=>i.indexname));assert.deepEqual(after.indexes.filter(i=>!oldIndexNames.has(i.indexname)&&!i.indexname.startsWith('admission_monitor_')).map(i=>i.indexname),['outbox_admission_monitor_source_idx']);
 const additions=after.routines.filter(r=>!before.routines.some(b=>b.signature===r.signature));assert.equal(additions.length,2);
 for(const r of additions)for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,r.signature])).rows[0].allowed,role==='eventor_runtime'&&r.signature==='eogp.read_admission_monitor(uuid,uuid,uuid,uuid,uuid,bigint,boolean)');
 for(const table of ['admission_monitor_heads','admission_monitor_publications']){assert.equal(after.relations.find(r=>r.relname===table).relforcerowsecurity,true);for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const permission of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await owner.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,'eogp.'+table,permission])).rows[0].allowed,false);}
 console.log('PASS populated269 data, ledger, canonical owners/ACL/RLS, original routines and indexes preserved; exact one runtime entry point/private publications/index delta');
 await verifyAdmissionMonitorDomain(owner,env,f);
 if(process.argv.includes('--http')||process.argv.includes('--browser')){const {verifyAdmissionMonitorHttp}=await import('./admission-monitor-http-smoke.mjs');await verifyAdmissionMonitorHttp(owner,env,{browser:process.argv.includes('--browser')});}
 console.log('PASS owned admission monitor candidate; exact/post integration and remaining Cockpit acceptance are separate');
}finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);if(owner)await owner.end();if(created)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});}
