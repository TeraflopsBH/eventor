import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const actor=randomUUID(),user=randomUUID(),role=randomUUID(),grant=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
let source,pool,api,connected=false;
const hash=value=>createHash('sha256').update(value,'utf8').digest('hex');
const context=c=>c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[source.org,actor]);
async function own(fn){await owner.query('BEGIN');try{await context(owner);const result=await fn();await owner.query('COMMIT');return result;}catch(e){await owner.query('ROLLBACK');throw e;}}
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);connected=true;await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='15s'");
 let fixture=readFileSync('tests/database/booking_commercial_end_to_end_snapshot_smoke.sql','utf8');const marker='  v_external_request:=eogp.submit_external_booking_cancellation_request(';assert.equal(fixture.split(marker).length,2);fixture=fixture.slice(0,fixture.indexOf(marker));
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])fixture=fixture.replaceAll(id,randomUUID());const tag=randomUUID().slice(0,8);fixture=fixture.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 fixture+="\n PERFORM set_config('app.ci_capability_authority_source',jsonb_build_object('org',v_org,'booking',v_booking_id,'contact',v_booking_contact_id,'capability',v_request_capability->>'capabilityId','token',v_request_capability_hash,'key',v_external_idempotency_hash,'payload',v_external_request_hash,'statusToken',v_status_capability_hash)::text,false);END;$test$;COMMIT;";
 await owner.query(fixture);source=(await owner.query("SELECT current_setting('app.ci_capability_authority_source')::jsonb source")).rows[0].source;
 await own(async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic capability manager','active')",[user,`cap-${user}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,source.org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic exact capability manager','booking')",[role,source.org,'CI-CAP-'+role]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage')",[source.org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,$4,'booking',$5,$3)",[grant,source.org,actor,role,source.booking]);
 });
 const issueSql="SELECT eogp.issue_external_booking_action_capability($1,$2,$3,$4,'booking_cancellation_request',$5,$6::timestamptz,1) result";
 const submitSql="SELECT eogp.submit_external_booking_cancellation_request($1,$2,$3,'schedule_change',NULL,$4) result";
 const submitArgs=()=>[source.token,source.key,source.payload,source.statusToken];
 const revokeSql="SELECT eogp.revoke_external_booking_action_capability($1,$2,$3,$4,'Synthetic capability revocation') result";
 const originalRequestExpiry=(await own(async()=>(await owner.query('SELECT expires_at::text expiry FROM eogp.external_action_capabilities WHERE organization_id=$1 AND id=$2',[source.org,source.capability])).rows[0])).expiry;
 let requestExpiry=originalRequestExpiry,statusExpiry;
 const snapshot=async()=>(await owner.query(`SELECT jsonb_build_object(
 'booking',(SELECT to_jsonb(r) FROM eogp.booking_records r WHERE organization_id=$1 AND id=$2),
 'contacts',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_party_contacts r WHERE organization_id=$1 AND booking_id=$2),
 'capabilities',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.external_action_capabilities r WHERE organization_id=$1 AND booking_id=$2),
 'lookup',(SELECT jsonb_agg(to_jsonb(r) ORDER BY capability_id) FROM eogp.external_booking_action_capability_lookup r WHERE organization_id=$1 AND capability_id IN(SELECT id FROM eogp.external_action_capabilities WHERE organization_id=$1 AND booking_id=$2)),
 'requests',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_cancellation_requests r WHERE organization_id=$1 AND booking_id=$2),
 'idempotency',(SELECT jsonb_agg(to_jsonb(r) ORDER BY capability_id,idempotency_key_sha256) FROM eogp.booking_cancellation_capability_idempotency r WHERE organization_id=$1 AND capability_id IN(SELECT id FROM eogp.external_action_capabilities WHERE organization_id=$1 AND booking_id=$2)),
 'audit',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.audit_events r WHERE organization_id=$1 AND (actor_membership_id=$3 OR aggregate_id=$2 OR actor_external_capability_id IN(SELECT id FROM eogp.external_action_capabilities WHERE organization_id=$1 AND booking_id=$2))),
 'spaces',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.venue_space_time_blocks r WHERE organization_id=$1 AND booking_id=$2),
 'resources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.resource_reservations r WHERE organization_id=$1 AND booking_id=$2),
 'initialSnapshot',(SELECT to_jsonb(r) FROM eogp.booking_confirmed_snapshots r WHERE organization_id=$1 AND booking_id=$2),
 'versions',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_commercial_source_versions r WHERE organization_id=$1 AND booking_id=$2),
 'requestSources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY request_id) FROM eogp.booking_cancellation_request_sources r WHERE organization_id=$1 AND booking_id=$2),
 'effectSources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY effect_id) FROM eogp.booking_cancellation_effect_sources r WHERE organization_id=$1 AND booking_id=$2),
 'capabilitySources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY capability_id) FROM eogp.booking_cancellation_capability_sources r WHERE organization_id=$1 AND booking_id=$2),
 'head',(SELECT to_jsonb(r) FROM eogp.booking_commercial_source_heads r WHERE organization_id=$1 AND booking_id=$2)) data`,[source.org,source.booking,actor])).rows[0].data;
 const policy=(await own(async()=>(await owner.query('SELECT cancellation_policy_revision_id id FROM eogp.booking_confirmed_snapshots WHERE organization_id=$1 AND booking_id=$2',[source.org,source.booking])).rows[0])).id;
 async function expired(label,authority,sql,makeArgs,lock='booking'){
  let deadline;const baseline=await own(async()=>{
   await owner.query("UPDATE eogp.user_role_grants SET expires_at=CASE WHEN $3::boolean THEN clock_timestamp()+interval '2 seconds' END WHERE organization_id=$1 AND id=$2",[source.org,grant,authority==='member']);
   if(authority==='request'||authority==='status')await owner.query("UPDATE eogp.external_action_capabilities SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[source.org,authority==='request'?source.capability:source.statusCapability]);
   if(authority==='target')deadline=(await owner.query("SELECT (clock_timestamp()+interval '2 seconds')::text deadline")).rows[0].deadline;
   return snapshot();
  });
  const args=makeArgs(deadline);await owner.query('BEGIN');await context(owner);
  const tableLock={lookup:'external_booking_action_capability_lookup',audit:'audit_events','request insertion':'booking_cancellation_requests',idempotency:'booking_cancellation_capability_idempotency'}[lock];
  if(lock==='source head'||lock==='source version')await owner.query(`SELECT 1 FROM eogp.${lock==='source head'?'booking_commercial_source_heads':'booking_commercial_source_versions'} WHERE organization_id=$1 AND booking_id=$2 FOR UPDATE`,[source.org,source.booking]);
  else if(lock==='capability source read')await owner.query('LOCK TABLE eogp.booking_cancellation_capability_sources IN ACCESS EXCLUSIVE MODE');
  else if(lock.endsWith('source insertion'))await owner.query(`LOCK TABLE eogp.${{'request source insertion':'booking_cancellation_request_sources','effect source insertion':'booking_cancellation_effect_sources','capability source insertion':'booking_cancellation_capability_sources'}[lock]} IN SHARE MODE`);
  else if(tableLock)await owner.query(`LOCK TABLE eogp.${tableLock} IN SHARE MODE`);
  else if(lock==='contact')await owner.query('SELECT 1 FROM eogp.booking_party_contacts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[source.org,source.contact]);
  else if(lock==='policy')await owner.query('SELECT 1 FROM eogp.cancellation_policy_revisions WHERE organization_id=$1 AND id=$2 FOR UPDATE',[source.org,policy]);
  else if(lock==='status capability')await owner.query('SELECT 1 FROM eogp.external_action_capabilities WHERE organization_id=$1 AND id=$2 FOR UPDATE',[source.org,source.statusCapability]);
  else await owner.query(lock==='capability'?'SELECT 1 FROM eogp.external_action_capabilities WHERE organization_id=$1 AND id=$2 FOR UPDATE':'SELECT 1 FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[source.org,lock==='capability'?source.capability:source.booking]);
  await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(sql,args).then(result=>({result}),error=>({error}));
  try{
   let blocked=false;for(let i=0;i<150;i++){await observer.query('SELECT pg_stat_clear_snapshot()');const state=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,label+'/'+lock+' did not wait on owning lock');
   const query=authority==='member'?{sql:'SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',args:[source.org,grant]}:authority==='target'?{sql:'SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',args:[deadline]}:{sql:'SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.external_action_capabilities WHERE organization_id=$1 AND id=$2',args:[source.org,authority==='request'?source.capability:source.statusCapability]};
   const ms=(await owner.query(query.sql,query.args)).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+70));
  }finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,authority==='member'?'42501':'55000',label+'/'+lock+' survived natural deadline');await runtime.query('ROLLBACK');
  const restored=await own(async()=>{
   assert.deepEqual(await snapshot(),baseline,'expired authority left partial capability/request/index/idempotency/audit effects');
   await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[source.org,grant]);
   if(authority==='request'||authority==='status')await owner.query('UPDATE eogp.external_action_capabilities SET expires_at=$3::timestamptz WHERE organization_id=$1 AND id=$2',[source.org,authority==='request'?source.capability:source.statusCapability,authority==='request'?requestExpiry:statusExpiry]);
   return snapshot();
  });
  const renewed=[...args];if(authority==='target')renewed[5]=new Date(Date.now()+3600000).toISOString();
  await runtime.query('BEGIN');await context(runtime);assert.ok((await runtime.query(sql,renewed)).rows[0].result);await runtime.query('ROLLBACK');
  await own(async()=>assert.deepEqual(await snapshot(),restored,'restored/renewed rehearsal did not roll back'));
  console.log(`PASS capability ${label}/${lock}: observed natural ${authority} deadline denies without partial effects; restored authority or renewed deadline succeeds in rollback`);
 }
 // Authorization rechecks must preserve failed contact/capability lookups.
 await runtime.query('BEGIN');await context(runtime);
 await assert.rejects(runtime.query(issueSql,[source.org,source.booking,randomUUID(),actor,randomBytes(32).toString('hex'),new Date(Date.now()+3600000).toISOString()]),error=>error.code==='42501');await runtime.query('ROLLBACK');
 await runtime.query('BEGIN');await context(runtime);
 await assert.rejects(runtime.query(revokeSql,[source.org,source.booking,randomUUID(),actor]),error=>error.code==='P0002');await runtime.query('ROLLBACK');
 console.log('PASS capability missing-contact and missing-capability errors survive authorization rechecks');
 const issueArgs=()=>[source.org,source.booking,source.contact,actor,randomBytes(32).toString('hex'),new Date(Date.now()+3600000).toISOString()];
 for(const lock of ['capability','contact','booking','lookup','audit','source head','source version','capability source insertion'])await expired('issuance','member',issueSql,issueArgs,lock);
 for(const lock of ['booking','lookup','source head','source version','capability source insertion'])await expired('issuance','target',issueSql,deadline=>[source.org,source.booking,source.contact,actor,randomBytes(32).toString('hex'),deadline],lock);
 for(const lock of ['capability','audit'])await expired('revocation','member',revokeSql,()=>[source.org,source.booking,source.capability,actor],lock);
 let staffCalls=0;pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:2});
 api=buildApi({pool,authenticateStaff:async()=>{staffCalls++;return{organizationId:source.org,membershipId:actor,userId:user};},verifyMutationOrigin:async()=>true,bookingCapabilityKey:Buffer.alloc(32,47),privateFieldEncryptionKey:Buffer.alloc(32,31)});
 const revokeMutation={method:'POST',url:`/bookings/${source.booking}/external-action-capabilities/${source.capability}/revoke`,headers:{'idempotency-key':randomUUID()},payload:{reason:'Synthetic explicit revocation'}};
 const revoked=await api.inject(revokeMutation);assert.equal(revoked.statusCode,201,'staff revocation failed');assert.deepEqual((await api.inject(revokeMutation)).json(),revoked.json());
 await expired('already-revoked replay','member',revokeSql,()=>[source.org,source.booking,source.capability,actor],'capability');
 const issueMutation={method:'POST',url:`/bookings/${source.booking}/external-action-capabilities`,headers:{'idempotency-key':randomUUID()},payload:{bookingContactId:source.contact,action:'booking_cancellation_request',expiresAt:new Date(Date.now()+3600000).toISOString()}};
 const issued=await api.inject(issueMutation);assert.equal(issued.statusCode,201,'staff issuance failed');assert.deepEqual((await api.inject(issueMutation)).json(),issued.json());
 const requestToken=issued.json().data.token;source.capability=issued.json().data.capabilityId;source.token=hash(requestToken);requestExpiry=issued.json().data.expiresAt;
 await own(async()=>{const stored=(await owner.query('SELECT * FROM eogp.external_action_capabilities WHERE organization_id=$1 AND id=$2',[source.org,source.capability])).rows[0];assert.equal(stored.token_sha256,source.token);assert.ok(!JSON.stringify(stored).includes(requestToken),'raw credential was persisted');});
 for(const lock of ['capability','contact','booking','policy','request insertion','lookup','audit','idempotency','source head','source version','request source insertion','capability source insertion'])await expired('fresh external submission','request',submitSql,submitArgs,lock);
 const resolveSql='SELECT eogp.resolve_external_booking_action_capability($1,$2) result';
 for(const lock of ['booking','source head','source version','capability source read'])await expired('request context','request',resolveSql,()=>[source.token,'booking_cancellation_request'],lock);
 await expired('fresh external submission','request',submitSql,submitArgs,'capability source read');
 const publicCalls=staffCalls,publicMutation={method:'POST',url:'/external/booking-actions/cancellation-requests',headers:{'x-external-booking-token':requestToken,'idempotency-key':randomUUID()},payload:{reasonCode:'schedule_change',explanation:'Synthetic confidential cancellation explanation'}};
 const first=await api.inject(publicMutation);assert.equal(first.statusCode,201,'public cancellation submission failed');assert.ok(!first.body.includes(publicMutation.payload.explanation));assert.match(first.headers['cache-control']??'',/no-store/);
 const statusRead={method:'GET',url:`/external/booking-actions/cancellation-requests/${first.json().data.requestId}`,headers:{'x-external-booking-token':first.json().data.statusToken}};
 const visible=await api.inject(statusRead);assert.equal(visible.statusCode,200,'scoped status read failed');assert.deepEqual(Object.keys(visible.json().data).sort(),['bookingCode','requestedAt','requestId','resolvedAt','status'].sort());assert.match(visible.headers['cache-control']??'',/no-store/);
 assert.equal((await api.inject({...statusRead,url:`/external/booking-actions/cancellation-requests/${randomUUID()}`})).statusCode,404,'status token escaped request/contact scope');
 source.statusCapability=first.json().data.statusCapabilityId;source.statusToken=hash(first.json().data.statusToken);source.key=hash(publicMutation.headers['idempotency-key']);
 await own(async()=>{source.payload=(await owner.query('SELECT request_sha256 FROM eogp.booking_cancellation_capability_idempotency WHERE organization_id=$1 AND capability_id=$2 AND idempotency_key_sha256=$3',[source.org,source.capability,source.key])).rows[0].request_sha256;statusExpiry=(await owner.query('SELECT expires_at::text expiry FROM eogp.external_action_capabilities WHERE organization_id=$1 AND id=$2',[source.org,source.statusCapability])).rows[0].expiry;});
 await own(()=>owner.query("UPDATE eogp.external_action_capabilities SET expires_at=clock_timestamp()-interval '1 second' WHERE organization_id=$1 AND id=$2",[source.org,source.capability]));
 const again=await api.inject(publicMutation);assert.equal(again.statusCode,201,'safe consumed/expired request replay failed');assert.deepEqual({...again.json().data,replayed:false},first.json().data);
 assert.equal((await api.inject({...publicMutation,payload:{reasonCode:'different_reason'}})).statusCode,409,'different payload reused original key');
 for(const lock of ['capability','status capability'])await expired('cached external reply','status',submitSql,submitArgs,lock);
 await expired('status context','status',resolveSql,()=>[source.statusToken,'booking_cancellation_status'],'capability source read');
 assert.equal(staffCalls,publicCalls,'public capability routes restored a staff session');
 await runtime.query('BEGIN');await context(runtime);await assert.rejects(runtime.query(submitSql,[source.token,source.key,source.payload,randomBytes(32).toString('hex')]),error=>error.code==='55000');await runtime.query('ROLLBACK');
 await own(()=>owner.query("UPDATE eogp.external_action_capabilities SET expires_at=clock_timestamp()-interval '1 second' WHERE organization_id=$1 AND id=$2",[source.org,source.statusCapability]));
 assert.equal((await api.inject(publicMutation)).statusCode,409,'expired status authority returned cached reply');
 assert.equal((await api.inject(statusRead)).statusCode,409,'expired status authority returned current status');
 await own(()=>owner.query('UPDATE eogp.external_action_capabilities SET expires_at=$3::timestamptz WHERE organization_id=$1 AND id=$2',[source.org,source.statusCapability,statusExpiry]));
 const statusRevocation=await api.inject({...revokeMutation,url:`/bookings/${source.booking}/external-action-capabilities/${source.statusCapability}/revoke`,headers:{'idempotency-key':randomUUID()}});assert.equal(statusRevocation.statusCode,201,'status revocation failed');
 assert.equal((await api.inject(publicMutation)).statusCode,409,'revoked status authority returned cached reply');
 assert.equal((await api.inject(statusRead)).statusCode,409,'revoked status authority returned current status');
 await own(async()=>{const state=await snapshot();assert.equal(state.requests.length,1);assert.equal(state.idempotency.length,1);assert.equal(state.booking.status,'confirmed');await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[source.org,grant]);});
 assert.equal((await api.inject(issueMutation)).statusCode,403,'revoked manager retrieved issuance');assert.equal((await api.inject(revokeMutation)).statusCode,403,'revoked manager retrieved revocation');
 console.log('PASS real capability API: hash-only credentials, scoped staff commands, public session bypass, one encrypted request/status delegation, safe consumed-request retry, conflict and expired/revoked/mismatched status denial; booking/reservations unchanged, no SMTP or money movement');
}finally{
 if(connected)await Promise.allSettled([runtime.query('ROLLBACK'),owner.query('ROLLBACK')]);
 try{if(source&&connected)await own(()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE organization_id=$1 AND id=$2',[source.org,grant]));}
 finally{await api?.close();await pool?.end();await Promise.allSettled([runtime.end(),observer.end(),owner.end()]);}
}
