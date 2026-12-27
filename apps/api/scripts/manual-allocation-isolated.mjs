import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFile,readdir,mkdtemp,symlink,rm} from 'node:fs/promises';
import pg from 'pg';
import {seedManualPredecessor,captureManual,verifyManualPreservation} from './manual-allocation-preservation.mjs';
import {verifyManualHttp} from './manual-allocation-http-smoke.mjs';
import {verifyManualContention} from './manual-allocation-contention-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
const name='eventor_manual_'+randomBytes(8).toString('hex'),env={...process.env};
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL']){assert.ok(env[key],key);env[key]=env[key].replace(/\/[^/]*$/,'/'+name);}
assert.ok(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME);
env.RUNTIME_URL=(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME).replace(/\/[^/]*$/,'/'+name);env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;env.EVENTOR_MANUAL_ALLOCATION_SYNTHETIC='1';
if(process.argv.includes('--browser'))env.EVENTOR_MANUAL_ALLOCATION_BROWSERS='1';
const admin=new pg.Client({connectionString:process.env.ADMIN_URL.replace(/\/[^/]*$/,'/postgres')});
const folder=await mkdtemp('/tmp/eventor-manual-migrations-');let created=false,owner,child,cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
async function run(command,args,extra={}){assert.equal(cancelled,false);await new Promise((resolve,reject)=>{child=spawn(command,args,{env:{...env,...extra},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(command+' exited '+code)));});child=undefined;}
try{
 await admin.connect();await admin.query(`CREATE DATABASE "${name}" OWNER eventor_owner`);created=true;
 for(const file of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)<='000267')await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await run('bash',['scripts/db/migrate.sh'],{MIGRATIONS_DIR:folder});owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 await seedManualPredecessor(owner);const before=await captureManual(owner);
 await symlink(process.cwd()+'/database/migrations/000268_reviewed_manual_event_allocation.sql',folder+'/000268_reviewed_manual_event_allocation.sql');
 await run('bash',['scripts/db/migrate.sh'],{MIGRATIONS_DIR:folder});const after=await captureManual(owner);await verifyManualPreservation(owner,before,after);
 assert.equal(after.ledger.find(r=>r.version==='000268').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/000268_reviewed_manual_event_allocation.sql')).digest('hex'));
 // Preservation is pinned to exact268; current HTTP code needs subsequent forwards.
 if((await readdir('database/migrations')).some(file=>/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)>'000268'))await run('bash',['scripts/db/migrate.sh'],{MIGRATIONS_DIR:process.cwd()+'/database/migrations'});
 await run(process.execPath,['apps/api/scripts/manual-allocation-analysis-smoke.mjs']);await verifyManualContention(owner,env);await verifyManualHttp(owner,env);
 console.log('PASS owned manual preservation/core/HTTP'+(process.argv.includes('--browser')?'/both built browsers':'')+'; final integration/remaining acceptance gates are separate');
}finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}if(created)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});}
