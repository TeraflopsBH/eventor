import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import pg from 'pg';

assert.ok(process.argv.includes('--synthetic-only'),'Select an idle synthetic donor and pass --synthetic-only');
const required=name=>{assert.ok(process.env[name],`Missing ${name}`);return process.env[name];};
const donor=required('MIGRATOR_URL').split('/').at(-1);assert.match(donor,/^eventor(?:_[a-z0-9_]+)?$/);
const name='eventor_postgres_integration_'+randomBytes(8).toString('hex');
const admin=new pg.Client({connectionString:required('ADMIN_URL')});await admin.connect();
const env={...process.env,EVENTOR_DISPOSABLE_POSTGRES_DATABASE:name};
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=required(key).replace(/\/[^/]*$/,'/'+name);
env.DATABASE_URL=env.MIGRATOR_URL;
let created=false,child,cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
async function run(command,args,taskEnv=env){
 assert.equal(cancelled,false,'Isolated integration cancelled');
 const result=await new Promise((resolve,reject)=>{
  child=spawn(command,args,{env:taskEnv,stdio:'inherit'});child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));
 });child=undefined;assert.equal(result.code,0,`${command} failed (${result.signal??result.code})`);
}
try{
 assert.equal(Number((await admin.query('SELECT count(*) n FROM pg_stat_activity WHERE datname=$1',[donor])).rows[0].n),0,'Synthetic donor is busy; no sessions were disconnected');
 await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${donor}" OWNER eventor_owner`);created=true;
 await run('bash',['scripts/db/migrate.sh']);
 const fixture=new pg.Client({connectionString:env.ADMIN_URL});await fixture.connect();
 try{assert.equal((await fixture.query("SELECT count(*)::integer n FROM eogp.users WHERE id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' AND status='active'")).rows[0].n,1,'Synthetic donor needs the standard migration-smoke staff fixture');}
 finally{await fixture.end();}
 const tests={...env};
 // pg accepts the @/ Unix-socket shorthand; the session test also uses the
 // standard URL parser. A host query preserves the actual Unix socket while
 // giving that parser a complete authority. Never enable TCP on the cluster.
 if(process.env.PGHOST?.startsWith('/'))for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL']){
  const url=new URL(tests[key].replace(/@(?=\/)/,'@localhost'));url.searchParams.set('host',process.env.PGHOST);tests[key]=url.toString();
 }
 await run(process.execPath,['--test','apps/api/dist/test/booking-offer-email-worker.integration.test.js','apps/api/dist/test/session-auth-postgres.integration.test.js'],tests);
 console.log('PASS explicitly named isolated PostgreSQL worker and session integrations; owned clone removed by finalizer');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);
 if(created)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();
}
