import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdirSync,openSync,closeSync,existsSync} from 'node:fs';
import net from 'node:net';
import pg from 'pg';
import argon2 from 'argon2';
import {runVenueLayoutHttpScenario} from './venue-layout-http-smoke.mjs';
import {runVenueLayoutContention} from './venue-layout-contention-smoke.mjs';
import {runVenueCapacityHttpScenario} from './venue-capacity-http-smoke.mjs';
import {runVenueCapacityContention} from './venue-capacity-contention-smoke.mjs';

assert.ok(process.argv.includes('--synthetic-only'),'Explicitly select an idle synthetic donor and pass --synthetic-only');
const required=key=>{assert.ok(process.env[key],`Missing ${key}`);return process.env[key];};
const donor=required('MIGRATOR_URL').split('/').at(-1);assert.match(donor,/^eventor(?:_[a-z0-9_]+)?$/);
const capacityMode=process.argv.includes('--capacity');
const database=(capacityMode?'eventor_venue_capacity_':'eventor_venue_layout_')+randomBytes(8).toString('hex'),env={...process.env},directory=capacityMode?'.eventor-dev/venue-capacity':'.eventor-dev/venue-layout';mkdirSync(directory,{recursive:true});
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=required(key).replace(/\/[^/]*$/,'/'+database);
const runtime=process.env.RUNTIME_URL??required('DATABASE_URL_RUNTIME');env.RUNTIME_URL=runtime.replace(/\/[^/]*$/,'/'+database);
env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;env.EVENTOR_RUNTIME_DATABASE_URL=env.RUNTIME_URL;env.EVENTOR_AUTH_DATABASE_URL=env.AUTH_URL;
Object.assign(env,{EVENTOR_ALLOWED_ORIGINS:'http://localhost:4173',HOST:'127.0.0.1',PORT:'18180',EVENTOR_API_PROXY_TARGET:'http://127.0.0.1:18180'});
for(const key of ['EVENTOR_AUTH_FINGERPRINT_KEY','EVENTOR_PUBLIC_INQUIRY_FINGERPRINT_KEY','EVENTOR_FIELD_ENCRYPTION_KEY','EVENTOR_CONTACT_ENCRYPTION_KEY','EVENTOR_DELIVERY_CREDENTIALS_KEY','EVENTOR_BOOKING_CAPABILITY_KEY'])env[key]=randomBytes(32).toString('base64');
const admin=new pg.Client({connectionString:required('ADMIN_URL')});await admin.connect();
let created=false,owner,step,cancelled=false;const services=[],logs=[];
const cancel=()=>{cancelled=true;step?.kill('SIGTERM');};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
async function idle(port){await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(port,'127.0.0.1',()=>server.close(resolve));});}
async function run(command,args){assert.equal(cancelled,false);const result=await new Promise((resolve,reject)=>{
 step=spawn(command,args,{env,stdio:'inherit'});step.once('error',reject);step.once('exit',(code,signal)=>resolve({code,signal}));
});step=undefined;assert.equal(result.code,0,`${command} failed (${result.signal??result.code})`);}
function service(command,args,name){const log=openSync(directory+'/'+name+'.log','w');logs.push(log);const child=spawn(command,args,{env,stdio:['ignore',log,log]});services.push(child);return child;}
async function ready(child,url){for(let attempt=0;attempt<100;attempt++){
 assert.equal(cancelled,false);assert.equal(child.exitCode,null,'Isolated native-layout service stopped; inspect its private log');
 try{if((await fetch(url)).status===401)return;}catch{}await new Promise(resolve=>setTimeout(resolve,100));
}throw Error('Isolated native-layout service did not become ready');}
async function stop(child){if(child.exitCode!==null||child.signalCode!==null)return;await new Promise(resolve=>{
 const timer=setTimeout(()=>child.kill('SIGKILL'),5000);child.once('exit',()=>{clearTimeout(timer);resolve();});child.kill('SIGTERM');
});}
try{
 await idle(18180);await idle(4173);assert.ok(existsSync('apps/api/dist/src/main.js')&&existsSync('apps/staff-web/dist/index.html'),'Build API and staff web before starting this stable harness');
 const fresh=process.argv.includes('--fresh-database');
 if(!fresh)assert.equal(Number((await admin.query('SELECT count(*) n FROM pg_stat_activity WHERE datname=$1',[donor])).rows[0].n),0,'Synthetic donor is busy; no sessions were disconnected');
 await admin.query(fresh?`CREATE DATABASE "${database}" OWNER eventor_owner`:`CREATE DATABASE "${database}" TEMPLATE "${donor}" OWNER eventor_owner`);created=true;
 await run('bash',['scripts/db/migrate.sh']);
 await run('psql',[env.ADMIN_URL,'-X','-q','-v','ON_ERROR_STOP=1','-f','tests/database/venue_layout_runtime_smoke.sql']);
 if(capacityMode)await run('psql',[env.ADMIN_URL,'-X','-q','-v','ON_ERROR_STOP=1','-f','tests/database/venue_capacity_runtime_smoke.sql']);
 owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();
 const fixture={kind:'eventor-native-layout-owned-v1',org:randomUUID(),otherOrg:randomUUID(),origin:'http://localhost:4173'};
 const tag=randomBytes(6).toString('hex'),password=await argon2.hash('CI-only-password-2026',{type:argon2.argon2id});
 await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[fixture.org]);
 await owner.query("INSERT INTO eogp.organizations(id,slug,name,default_locale) VALUES($1,$2,'Synthetic native layout provider','en')",[fixture.org,'ci-native-layout-'+tag]);
 await owner.query("SELECT set_config('app.organization_id',$1,true)",[fixture.otherOrg]);
 await owner.query("INSERT INTO eogp.organizations(id,slug,name,default_locale) VALUES($1,$2,'Synthetic unrelated provider','en')",[fixture.otherOrg,'ci-native-other-'+tag]);
 for(const side of ['A','B','C','D']){
  const org=side==='D'?fixture.otherOrg:fixture.org;
  fixture['user'+side]=randomUUID();fixture['actor'+side]=randomUUID();fixture['role'+side]=randomUUID();fixture['email'+side]=`ci-native-${side.toLowerCase()}-${tag}@example.invalid`;
  await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,fixture['actor'+side]]);
  await owner.query("INSERT INTO eogp.users(id,email,display_name,password_hash,email_verified_at,locale_preference) VALUES($1,$2,$3,$4,clock_timestamp(),'en')",[fixture['user'+side],fixture['email'+side],'Synthetic native '+side,password]);
  await owner.query('INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES($1,$2,$3)',[fixture['actor'+side],org,fixture['user'+side]]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic native authority',$4)",[fixture['role'+side],org,'CI-NATIVE-'+side,side==='B'?'venue':'organization']);
  await owner.query('INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,$3)',[org,fixture['role'+side],side==='B'?'venue.read':side==='C'?'event.manage':'venue.manage']);
  if(side!=='B')await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,fixture['actor'+side],fixture['role'+side]]);
 }
 await owner.query('COMMIT');
 const api=service(process.execPath,['apps/api/dist/src/main.js'],'api');await ready(api,'http://127.0.0.1:18180/auth/session');
 const web=service(process.execPath,['apps/staff-web/node_modules/vite/bin/vite.js','preview','apps/staff-web','--host','127.0.0.1','--port','4173','--strictPort'],'web');await ready(web,'http://localhost:4173/api/auth/session');
 await runVenueLayoutHttpScenario({base:'http://127.0.0.1:18180',fixture,owner});
 if(capacityMode){await runVenueCapacityHttpScenario({base:'http://127.0.0.1:18180',fixture,owner});await runVenueCapacityContention({base:'http://127.0.0.1:18180',fixture,owner,env});}
 else await runVenueLayoutContention({base:'http://127.0.0.1:18180',fixture,owner,env});
 if(process.argv.includes('--browser')){env.EVENTOR_VENUE_LAYOUT_FIXTURE=JSON.stringify(fixture);await run('bash',['scripts/dev/run-browser-smoke.sh',capacityMode?'venue-capacity':'venue-layout']);}
 console.log('PASS owned '+(capacityMode?'capacity initial':'native-layout initial')+' journey; only owned services and database are finalized');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await Promise.all(services.map(stop));
 if(owner){try{await owner.query('ROLLBACK');}finally{await owner.end();}}
 if(created)await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);await admin.end();for(const log of logs)closeSync(log);
}
