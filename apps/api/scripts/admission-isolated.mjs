import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import pg from 'pg';
import {admissionFixture} from './admission-fixture.mjs';
import {verifyAdmissionPurposes} from './admission-purpose-smoke.mjs';
import {verifyAdmissionAuthentication} from './admission-authentication-smoke.mjs';
import {verifyAdmissionPurposeContention} from './admission-purpose-contention-smoke.mjs';
import {verifyAdmissionOnlineCore} from './admission-online-core-smoke.mjs';
import {verifyAdmissionHttp} from './admission-http-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
const name='eventor_admission_'+randomBytes(8).toString('hex'),env={...process.env};
function databaseUrl(connection,database){
 assert.equal(typeof connection,'string');assert.ok(/^postgres(?:ql)?:\/\//.test(connection));
 assert.match(database,/^(postgres|eventor_admission_[a-f0-9]{16})$/);
 // pg supports Unix-socket URIs with an empty hostname; WHATWG URL does not.
 assert.ok(/\/[^/?]*(\?.*)?$/.test(connection));
 return connection.replace(/\/[^/?]*(\?.*)?$/,(_,query)=>'/'+database+(query??''));
}
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=databaseUrl(env[key],name);
env.RUNTIME_URL=databaseUrl(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,name);
env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
const admin=new pg.Client({connectionString:databaseUrl(process.env.ADMIN_URL,'postgres')}),folder=await mkdtemp('/tmp/eventor-admission-migrations-');
if(process.argv.includes('--browser'))env.EVENTOR_ADMISSION_BROWSERS='1';
if(process.argv.includes('--final-probes'))env.EVENTOR_ADMISSION_FINAL_PROBES='1';
let created=false,owner,child,cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
async function run(command,args){assert.equal(cancelled,false);await new Promise((resolve,reject)=>{
 child=spawn(command,args,{env:{...env,MIGRATIONS_DIR:folder},stdio:'inherit'});
 child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(command+' failed '+code)));
});child=undefined;}
const canonical=['admission_credentials','checkin_stations','checkin_attempts','attendance_records'];
async function capture(){
 const result={};
 for(const table of canonical){
  result[table]={rows:(await owner.query(`SELECT to_jsonb(t) row FROM eogp.${table} t ORDER BY id`)).rows,
   relation:(await owner.query('SELECT relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) owner,relacl::text acl FROM pg_class WHERE oid=$1::regclass',['eogp.'+table])).rows,
   constraints:(await owner.query('SELECT conname,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE conrelid=$1::regclass ORDER BY conname',['eogp.'+table])).rows,
   triggers:(await owner.query('SELECT tgname,pg_get_triggerdef(oid) definition FROM pg_trigger WHERE tgrelid=$1::regclass AND NOT tgisinternal ORDER BY tgname',['eogp.'+table])).rows,
   policies:(await owner.query("SELECT * FROM pg_policies WHERE schemaname='eogp' AND tablename=$1 ORDER BY policyname",[table])).rows,
   retainedAcl:(await owner.query("SELECT a.grantee,a.grantor,a.privilege_type,a.is_grantable FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid=$1::regclass AND a.grantee<>'eventor_runtime'::regrole ORDER BY a.grantee,a.grantor,a.privilege_type",['eogp.'+table])).rows};
 }
 result.permissions=(await owner.query('SELECT * FROM eogp.permissions ORDER BY code')).rows;
 result.roles=(await owner.query('SELECT * FROM eogp.role_permissions ORDER BY organization_id,role_id,permission_code')).rows;
 result.routines=(await owner.query("SELECT p.oid::regprocedure::text signature,pg_get_functiondef(p.oid) definition,p.proacl::text acl FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' AND p.prokind IN ('f','p') ORDER BY signature")).rows;
 return result;
}
try{
 await admin.connect();assert.equal((await admin.query('SELECT current_database() name')).rows[0].name,'postgres');
 await admin.query(`CREATE DATABASE "${name}" OWNER eventor_owner`);created=true;
 for(const file of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)<='000268')await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await run('bash',['scripts/db/migrate.sh']);
 owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 const baseline=(await owner.query("SELECT checksum_sha256 FROM eogp.schema_migrations WHERE version='000268'")).rows[0];
 assert.equal(baseline.checksum_sha256,'3619a9836892800a1e9d19dbbb7900fce6bc20f93c1e3f2eaac8ad621984b25d');
 const f=await admissionFixture(owner),{org,eventId,sessionId,members}=f,actor=members.supervisor.member;
 await owner.query('BEGIN');
 try{
  await owner.query('SET LOCAL ROLE eventor_owner');
  await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);
  await owner.query("INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,changed_by_membership_id) VALUES($1,$2,'guest_registry',true,$3)",[org,eventId,actor]);
  const person=randomUUID(),participation=randomUUID(),credential=randomUUID(),station=randomUUID(),attempt=randomUUID();
  await owner.query("INSERT INTO eogp.persons(id,organization_id,first_name,last_name,display_name,created_by_membership_id) VALUES($1,$2,'Synthetic','Historical admission','Synthetic historical admission',$3)",[person,org,actor]);
  await owner.query("INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,participation_code,status,added_by_membership_id,person_identity_snapshot) VALUES($1,$2,$3,$4,'SYN-OLD','eligible',$5,$6::jsonb)",[participation,org,eventId,person,actor,JSON.stringify({firstName:'Synthetic',lastName:'Historical admission',displayName:'Synthetic historical admission'})]);
  await owner.query("INSERT INTO eogp.admission_credentials(id,organization_id,event_id,participation_id,credential_kind,token_sha256,issued_by_membership_id) VALUES($1,$2,$3,$4,'other',$5,$6)",[credential,org,eventId,participation,createHash('sha256').update(randomBytes(32)).digest('hex'),actor]);
  await owner.query("INSERT INTO eogp.checkin_stations(id,organization_id,event_id,session_id,station_code,display_name) VALUES($1,$2,$3,$4,'SYN-OLD','Synthetic predecessor station')",[station,org,eventId,sessionId]);
  await owner.query("INSERT INTO eogp.checkin_attempts(id,organization_id,event_id,session_id,station_id,admission_credential_id,outcome,idempotency_key,actor_membership_id) VALUES($1,$2,$3,$4,$5,$6,'accepted','synthetic-predecessor',$7)",[attempt,org,eventId,sessionId,station,credential,actor]);
  await owner.query("INSERT INTO eogp.attendance_records(organization_id,event_id,session_id,participation_id,checkin_attempt_id,attendance_action,attendance_state,actor_membership_id) VALUES($1,$2,$3,$4,$5,'arrived','present',$6)",[org,eventId,sessionId,participation,attempt,actor]);
  const otherSession=(await owner.query("SELECT eogp.create_organizer_event_session($1,$2,$3,'SYN-OLD-OTHER','Synthetic historical alternate session','2032-01-01 10:00Z','2032-01-01 12:00Z') result",[org,eventId,actor])).rows[0].result.sessionId;
  // Valid under published268's older station FK. Preserve this mismatched
  // historical attempt; new writes must obey the exact station/session FK.
  await owner.query("INSERT INTO eogp.checkin_attempts(organization_id,event_id,session_id,station_id,outcome,idempotency_key,actor_membership_id) VALUES($1,$2,$3,$4,'invalid','synthetic-old-mismatched-session',$5)",[org,eventId,otherSession,station,actor]);
  await owner.query('COMMIT');
 }catch(error){await owner.query('ROLLBACK');throw error;}
 const sessionsBefore=(await owner.query('SELECT to_jsonb(s) row FROM eogp.user_sessions s ORDER BY id')).rows;
 const before=await capture();
 const file='000269_scoped_online_admission.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await run('bash',['scripts/db/migrate.sh']);const after=await capture();
 const sessionsAfter=(await owner.query("SELECT to_jsonb(s)-'authenticated_at' row FROM eogp.user_sessions s ORDER BY id")).rows;
 assert.deepEqual(sessionsAfter,sessionsBefore);
 assert.equal((await owner.query('SELECT count(*)::integer count FROM eogp.user_sessions WHERE authenticated_at IS NOT NULL')).rows[0].count,0);
 const oldSignatures=new Set(before.routines.map(r=>r.signature));
 assert.deepEqual(after.routines.filter(r=>oldSignatures.has(r.signature)),before.routines);
 const allowedRuntime=new Set([
  'eogp.assign_admission_purpose(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text[],timestamp with time zone)',
  'eogp.revoke_admission_purpose(uuid,uuid,uuid,uuid,uuid,uuid,text)',
  'eogp.execute_online_admission(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text,text)',
  'eogp.recover_online_admission(uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,text,boolean)',
  'eogp.validate_online_admission(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,text)',
  'eogp.online_admission_workspace(uuid,uuid,uuid,uuid,uuid,text,integer,boolean)',
 ]);
 const additions=after.routines.filter(r=>!oldSignatures.has(r.signature));
 for(const routine of additions)for(const role of ['eventor_runtime','eventor_auth','eventor_worker']){
  assert.equal((await owner.query('SELECT has_function_privilege($1,$2,\'EXECUTE\') allowed',[role,routine.signature])).rows[0].allowed,role==='eventor_runtime'&&allowedRuntime.has(routine.signature));
 }
 for(const table of canonical){
  for(const permission of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'])assert.equal((await owner.query('SELECT has_table_privilege($1,$2,$3) allowed',['eventor_runtime','eogp.'+table,permission])).rows[0].allowed,false);
  after[table].relation[0].acl=before[table].relation[0].acl; // Only the independently verified raw-runtime closure is an allowed ACL delta.
 }
 const credentialGuards=after.admission_credentials.triggers.filter(t=>t.tgname==='online_admission_credential_guard');assert.equal(credentialGuards.length,1);
 after.admission_credentials.triggers=after.admission_credentials.triggers.filter(t=>t.tgname!=='online_admission_credential_guard');
 const expectedConstraints={checkin_stations:'checkin_stations_exact_session_uq',checkin_attempts:'checkin_attempts_exact_station_session_fk'};
 for(const [table,constraint] of Object.entries(expectedConstraints)){
  const additions=after[table].constraints.filter(c=>!before[table].constraints.some(old=>old.conname===c.conname));
  assert.equal(additions.length,1);assert.equal(additions[0].conname,constraint);
  if(table==='checkin_attempts')assert.ok(additions[0].definition.endsWith('NOT VALID'));
  after[table].constraints=after[table].constraints.filter(c=>c.conname!==constraint);
 }
 delete before.routines;delete after.routines;assert.deepEqual(after,before);
 assert.equal((await owner.query("SELECT checksum_sha256 FROM eogp.schema_migrations WHERE version='000269'")).rows[0].checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 console.log('PASS populated268 rows/RLS/retained ACL/policies/old constraints/triggers/routines/catalogue preserved; exact reviewed station/session integrity, credential guard, six runtime entry points and raw-runtime closure verified');
 // Assert exact269 preservation before applying later forwards for current code.
 for(const future of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(future)&&future.slice(0,6)>'000269')await symlink(process.cwd()+'/database/migrations/'+future,folder+'/'+future);
 if((await readdir(folder)).some(file=>file.slice(0,6)>'000269'))await run('bash',['scripts/db/migrate.sh']);
 const current=await verifyAdmissionPurposes(owner,env);
 await verifyAdmissionAuthentication(owner,env,current);
 await verifyAdmissionPurposeContention(owner,env);
 await verifyAdmissionOnlineCore(owner,env);
 await verifyAdmissionHttp(owner,env);
 console.log('PASS owned unpublished online admission domain/HTTP verification; browser and integration gates remain separate');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);
 if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}
 if(created)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
 await admin.end();await rm(folder,{recursive:true,force:true});
}
