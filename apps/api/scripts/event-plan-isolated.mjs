import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFile,readdir,mkdtemp,symlink,rm} from 'node:fs/promises';
import pg from 'pg';
import {buildEventPlanProjection} from '../dist/src/event-plan-projection.js';
import {capture,verify} from './event-plan-preservation.mjs';
import {contention} from './event-plan-contention-smoke.mjs';
import {http} from './event-plan-http-smoke.mjs';

assert.ok(process.argv.includes('--synthetic-only'),'Select the development cluster and explicitly pass --synthetic-only');
const required=key=>{assert.ok(process.env[key],`Missing ${key}`);return process.env[key];};
const name='eventor_event_plan_'+randomBytes(8).toString('hex'),env={...process.env};
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=required(key).replace(/\/[^/]*$/,'/'+name);
env.RUNTIME_URL=(process.env.RUNTIME_URL??required('DATABASE_URL_RUNTIME')).replace(/\/[^/]*$/,'/'+name);
env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
const admin=new pg.Client({connectionString:required('ADMIN_URL').replace(/\/[^/]*$/,'/postgres')});
const folder=await mkdtemp('/tmp/eventor-plan-predecessor-');let created=false,c,child,cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
async function run(command,args,selectedEnv=env){
 assert.equal(cancelled,false,'Acceptance cancelled');
 await new Promise((resolve,reject)=>{child=spawn(command,args,{env:selectedEnv,stdio:'inherit'});child.once('error',reject);child.once('exit',(code,signal)=>code===0?resolve():reject(Error(`${command} exit ${code??signal}`)));}).finally(()=>{child=undefined;});
}
const sqlFile=file=>run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-c','SET ROLE eventor_owner','-f',file]);
try{
 await admin.connect();
 for(const file of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)<='000266')await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await admin.query(`CREATE DATABASE "${name}" OWNER eventor_owner`);created=true;
 await run('bash',['scripts/db/migrate.sh'],{...env,MIGRATIONS_DIR:folder});
 c=new pg.Client({connectionString:env.ADMIN_URL});await c.connect();assert.equal((await c.query('SELECT current_database() n')).rows[0].n,name);
 await sqlFile('tests/database/seed_auth_test_users.sql');await sqlFile('database/tests/rls_and_constraints.sql');
 const native=(await readFile('tests/database/venue_capacity_runtime_smoke.sql','utf8')).replace(/^\\echo.*$/gm,'').replace(/ROLLBACK;\s*$/,'COMMIT;');
 assert.ok(native.trim().endsWith('COMMIT;'));await c.query(native);
 const before=await capture(c);
 const signatures=new Set(['eogp.enforce_venue_snapshot_share_grant()','eogp.require_venue_snapshot_share_action()','eogp.enforce_event_venue_snapshot_grant()','eogp.assert_event_venue_snapshot_usable(uuid,uuid)']);
 const targetFiles=(await readdir('database/migrations')).filter(file=>/^000267_.*\.sql$/.test(file));assert.equal(targetFiles.length,1);
 await symlink(process.cwd()+'/database/migrations/'+targetFiles[0],folder+'/'+targetFiles[0]);
 await run('bash',['scripts/db/migrate.sh'],{...env,MIGRATIONS_DIR:folder});
 const after=await capture(c);verify(before,after,signatures);
 const migration=await readFile('database/migrations/000267_reviewed_internal_event_plans.sql');
 assert.equal(after.ledger.find(row=>row.version==='000267')?.checksum_sha256,createHash('sha256').update(migration).digest('hex'));
 const allowed=new Set(['read_native_event_plan','review_native_event_plan','adopt_native_event_plan','assert_native_event_plan_command_final','list_native_event_plan_source_approvals','withdraw_native_event_plan','assert_native_event_plan_withdrawal_final']);
 const added=(await c.query("SELECT p.oid::regprocedure::text signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' AND p.prokind='f'")).rows.filter(row=>!before.functions.has(row.signature));
 assert.equal(added.length,22);
 for(const row of added)for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await c.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,row.signature])).rows[0].allowed,role==='eventor_runtime'&&allowed.has(row.proname),row.signature+' '+role);
 console.log('PASS exact267 ledger and privilege inventory:22 new routines,7 narrow runtime entry points, no auth/worker/helper execution');
 if((await readdir('database/migrations')).some(file=>/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)>'000267'))await run('bash',['scripts/db/migrate.sh']);
 for(const file of ['tests/database/collaboration_lifecycle_audit_smoke.sql','tests/database/staff_collaboration_lifecycle_smoke.sql'])await sqlFile(file);
 const actorTest=(await readFile('tests/database/event_plan_runtime_smoke.sql','utf8')).replace(/ROLLBACK;\s*$/,'COMMIT;');
 await c.query(actorTest);
 await contention(c,env.ADMIN_URL);
 await http(c,env);
 // Keep the independent TypeScript/SQL selection contract exercised with real data.
 const f=(await c.query('SELECT value FROM ci_native_plan_fixture')).rows[0].value;
 await c.query('RESET ROLE');
 const layout=(await c.query('SELECT geometry FROM eogp.venue_space_revisions WHERE organization_id=$1 AND id=$2',[f.org,f.revision])).rows[0].geometry;
 const capacity=(await c.query('SELECT capacity_document FROM eogp.venue_capacity_confirmations WHERE organization_id=$1 AND id=$2',[f.org,f.capacity])).rows[0].capacity_document;
 await c.query('SET ROLE eventor_owner');
 for(const layers of [[],[f.layer],layout.layers.map(layer=>layer.id)])assert.deepEqual((await c.query('SELECT eogp.project_native_event_plan($1,$2,$3) result',[layout,capacity,layers])).rows[0].result,buildEventPlanProjection(layout,capacity,layers));
 console.log('PASS complete isolated internal event-plan SQL/HTTP'+(process.argv.includes('--browser')?'/staff-browser':'')+' journey; only the owned database and temporary services are finalized');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);
 if(c){await c.query('ROLLBACK').catch(()=>{});await c.end();}
 if(created)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});
}
