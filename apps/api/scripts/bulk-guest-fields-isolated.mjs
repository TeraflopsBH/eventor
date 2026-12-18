import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import pg from 'pg';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit synthetic opt-in required');
const required=name=>{assert.ok(process.env[name],`Missing ${name}`);return process.env[name];};
const template=required('MIGRATOR_URL').split('/').at(-1);assert.match(template,/^eventor(?:_[a-z0-9_]+)?$/);
const admin=new pg.Client({connectionString:required('ADMIN_URL')});await admin.connect();
const database='eventor_bulk_fields_'+randomBytes(8).toString('hex'),env={...process.env,EVENTOR_BULK_FIELDS_SYNTHETIC:'1',EVENTOR_BULK_FIELDS_BROWSER:process.argv.includes('--browser')?'1':'0'};
for(const [key,url] of Object.entries({MIGRATOR_URL:required('MIGRATOR_URL'),DATABASE_URL_RUNTIME:process.env.DATABASE_URL_RUNTIME??required('RUNTIME_URL'),AUTH_URL:required('AUTH_URL'),ADMIN_URL:required('ADMIN_URL')}))env[key]=url.replace(/\/[^/]*$/,'/'+database);
env.DATABASE_URL=env.MIGRATOR_URL;
let created=false,child,cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGTERM',cancel);process.once('SIGINT',cancel);
async function run(command,args){assert.equal(cancelled,false);const result=await new Promise((resolve,reject)=>{child=spawn(command,args,{env,stdio:'inherit'});child.on('error',reject);child.on('exit',(code,signal)=>resolve({code,signal}));});child=undefined;assert.equal(result.code,0,`${command} failed (${result.signal??result.code})`);}
try{
 const fresh=process.argv.includes('--fresh-database');
 // CREATE TEMPLATE itself refuses active donors; never terminate donor sessions.
 await admin.query(fresh?`CREATE DATABASE "${database}" OWNER eventor_owner`:`CREATE DATABASE "${database}" TEMPLATE "${template}" OWNER eventor_owner`);created=true;
 await run('bash',['scripts/db/migrate.sh']);
 if(fresh){
  await run('psql',[env.AUTH_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/seed_auth_test_users.sql']);
  await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-c','SET ROLE eventor_owner','-f','database/tests/rls_and_constraints.sql']);
  await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-c',`SET ROLE eventor_owner; DO $fixture$ DECLARE tenant uuid; BEGIN FOR n IN 1..2 LOOP tenant:=gen_random_uuid(); PERFORM set_config('app.organization_id',tenant::text,true); INSERT INTO eogp.organizations(id,slug,name) VALUES(tenant,'ci-bulk-field-auth-'||tenant::text,'Synthetic auth visibility tenant'); END LOOP; END; $fixture$;`]);
  await run('psql',[env.AUTH_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/auth_role_smoke.sql']);
 }
 for(const file of ['event_guest_bulk_groups_smoke.sql','event_guest_bulk_name_reset_smoke.sql','event_rsvp_settings_smoke.sql'])await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/'+file]);
 await run('psql',[env.ADMIN_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/bulk_guest_fields_smoke.sql']);
 await run(process.execPath,['apps/api/scripts/bulk-guest-fields-http-smoke.mjs']);
 console.log('PASS bulk guest field owned-isolation workflow; finalizer removes disposable database');
}finally{process.removeListener('SIGTERM',cancel);process.removeListener('SIGINT',cancel);if(created)await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);await admin.end();}
