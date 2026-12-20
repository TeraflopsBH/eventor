import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,rm,chmod} from 'node:fs/promises';
import {resolve} from 'node:path';
import pg from 'pg';
assert.ok(process.argv.includes('--synthetic-only'),'Use --synthetic-only with an idle synthetic donor');
const required=name=>{assert.ok(process.env[name],`Missing ${name}`);return process.env[name];};
const migrator=required('MIGRATOR_URL'),template=migrator.split('/').at(-1);assert.match(template,/^eventor(?:_[a-z0-9_]+)?$/);
const admin=new pg.Client({connectionString:required('ADMIN_URL')});await admin.connect();
const database='eventor_closed_overlap_'+randomBytes(8).toString('hex');let created=false,certDir,child;
const env={...process.env,EVENTOR_CLOSED_OVERLAP_SYNTHETIC:'1'};
if(process.argv.includes('--operational-only'))env.EVENTOR_OPERATIONAL_OVERLAP_ONLY='1';
for(const [target,source] of Object.entries({MIGRATOR_URL:migrator,DATABASE_URL_RUNTIME:process.env.DATABASE_URL_RUNTIME??required('RUNTIME_URL'),AUTH_URL:required('AUTH_URL'),WORKER_URL:required('WORKER_URL'),ADMIN_URL:required('ADMIN_URL')}))env[target]=source.replace(/\/[^/]*$/,'/'+database);
env.DATABASE_URL=env.MIGRATOR_URL;
let cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGTERM',cancel);process.once('SIGINT',cancel);
async function run(command,args,options={}){assert.equal(cancelled,false,'Synthetic acceptance cancelled');const result=await new Promise((resolve,reject)=>{child=spawn(command,args,{env,stdio:'inherit',...options});child.on('error',reject);child.on('exit',(code,signal)=>resolve({code,signal}));});child=undefined;assert.equal(result.code,0,`${command} failed (${result.signal??result.code})`);}
try{
 const fresh=process.argv.includes('--fresh-database');
 for(let n=0;!fresh&&n<100;n++){
  const active=Number((await admin.query('SELECT count(*) n FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[template])).rows[0].n);
  if(active===0)break;
  assert.ok(n<99,'The selected synthetic donor is busy; stop its temporary test services before cloning. No sessions were disconnected.');
  await new Promise(r=>setTimeout(r,100));
 }
 // Never disconnect donor sessions or write to the donor. A busy template fails closed.
 await admin.query(fresh?`CREATE DATABASE "${database}" OWNER eventor_owner`:`CREATE DATABASE "${database}" TEMPLATE "${template}" OWNER eventor_owner`);created=true;
 await run('bash',['scripts/db/migrate.sh']);
 if(fresh)await run('psql',[env.AUTH_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/seed_auth_test_users.sql']);
 if(fresh)await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-c','SET ROLE eventor_owner','-f','database/tests/rls_and_constraints.sql']);
 await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/ongoing_registry_event_references_smoke.sql']);
 await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-c','SET ROLE eventor_owner','-f','tests/database/closed_event_registry_overlap_smoke.sql']);
 await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-c','SET ROLE eventor_owner','-f','tests/database/operational_event_registry_overlap_smoke.sql']);
 // The broad auth smoke expects at least five visible synthetic tenants. The fresh
 // fixture has three; add two ordinary tenant rows without granting any authority.
 if(fresh)await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-c',`SET ROLE eventor_owner; DO $fixture$ DECLARE tenant uuid; BEGIN FOR n IN 1..2 LOOP tenant:=gen_random_uuid(); PERFORM set_config('app.organization_id',tenant::text,true); INSERT INTO eogp.organizations(id,slug,name) VALUES(tenant,'ci-ongoing-auth-'||tenant::text,'Synthetic auth visibility tenant'); END LOOP; END; $fixture$;`]);
 await run('psql',[env.AUTH_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/auth_role_smoke.sql']);
 await mkdir(resolve('.eventor-dev'),{recursive:true,mode:0o700});
 certDir=await mkdtemp(resolve('.eventor-dev/ongoing-registry-tls.'));
 await run('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',certDir+'/key.pem','-out',certDir+'/cert.pem','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:'ignore'});
 await chmod(certDir+'/key.pem',0o600);
 Object.assign(env,{EVENTOR_CLOSED_OVERLAP_CERT:certDir+'/cert.pem',EVENTOR_CLOSED_OVERLAP_CERT_KEY:certDir+'/key.pem',NODE_EXTRA_CA_CERTS:certDir+'/cert.pem',EVENTOR_CLOSED_OVERLAP_BROWSER:process.argv.includes('--browser')?'1':'0'});
 await run(process.execPath,['apps/api/scripts/closed-event-registry-overlap-http-smoke.mjs']);
 console.log(process.argv.includes('--operational-only')?'PASS isolated operational-overlap HTTP subset; broader closed HTTP regressions intentionally not run; owned finalizers applied':'PASS isolated combined closed/operational overlap Registry workflow; temporary services stopped, disposable database removed by finalizer');
}finally{process.removeListener('SIGTERM',cancel);process.removeListener('SIGINT',cancel);if(created)await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);await admin.end();if(certDir)await rm(certDir,{recursive:true,force:true});}
