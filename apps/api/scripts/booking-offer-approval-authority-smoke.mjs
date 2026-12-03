import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
let source,pool,api;
const context=(c,actor=source.actor)=>c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[source.org,actor]);
async function own(operation){await owner.query('BEGIN');try{await context(owner);const result=await operation();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}}
async function grant(expiring){await own(()=>owner.query(`UPDATE eogp.user_role_grants SET expires_at=${expiring?"clock_timestamp()+interval '2 seconds'":'NULL'} WHERE organization_id=$1 AND membership_id=$2`,[source.org,source.actor]));}
async function fixture(){
 let sql=await readFile(new URL('../../../tests/database/booking_commercial_end_to_end_snapshot_smoke.sql',import.meta.url),'utf8');
 const marker='  v_public_offer:=eogp.get_public_booking_offer_with_capability(v_offer_id,v_token_sha256);';assert.equal(sql.split(marker).length,3);sql=sql.slice(0,sql.indexOf(marker));
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])sql=sql.replaceAll(id,randomUUID());
 const tag=randomUUID().slice(0,8);sql=sql.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 sql+="\n PERFORM set_config('app.ci_approval_authority',jsonb_build_object('org',v_org,'offer',v_offer_id,'revision',v_offer_revision_id,'draftRevision',v_draft_revision_id,'actor',v_approver,'user',v_approver_user,'role',v_approver_role,'creator',v_creator)::text,false);\nEND;\n$test$;\nCOMMIT;";
 await owner.query(sql);return (await owner.query("SELECT current_setting('app.ci_approval_authority')::jsonb data")).rows[0].data;
}
async function snapshot(){return own(async()=>(await owner.query(`SELECT jsonb_build_object(
 'offer',(SELECT to_jsonb(o) FROM eogp.booking_offers o WHERE organization_id=$1 AND id=$2),
 'revision',(SELECT to_jsonb(r) FROM eogp.booking_offer_revisions r WHERE organization_id=$1 AND id=$3),
 'decisions',(SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.id),'[]') FROM eogp.booking_offer_approval_decisions d WHERE organization_id=$1 AND offer_id=$2),
 'audit',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') FROM eogp.audit_events a WHERE organization_id=$1 AND actor_membership_id=$4)) data`,[source.org,source.offer,source.revision,source.actor])).rows[0].data);}
async function block(target){await owner.query('BEGIN');await context(owner);
 if(target==='membership')await owner.query('SELECT 1 FROM eogp.organization_memberships WHERE organization_id=$1 AND id=$2 FOR UPDATE',[source.org,source.actor]);
 else if(target==='grant')await owner.query('SELECT 1 FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 FOR UPDATE',[source.org,source.actor]);
 else if(target==='permission')await owner.query("SELECT 1 FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='booking.approve' FOR UPDATE",[source.org,source.role]);
 else if(target==='offer'||target==='revision')await owner.query(`SELECT 1 FROM eogp.${target==='offer'?'booking_offers':'booking_offer_revisions'} WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[source.org,target==='offer'?source.offer:source.revision]);
 else await owner.query(`LOCK TABLE eogp.${{metadata:'booking_offers',counts:'booking_offer_approval_decisions',audit:'audit_events'}[target]} IN ACCESS EXCLUSIVE MODE`);
}
async function waitForExpiry(pid){
 try{let observed=false;for(let n=0;n<150;n++){const state=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[pid])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'operation did not reach expected owning wait');
  const remaining=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2',[source.org,source.actor])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,remaining+80));
 }finally{await owner.query('COMMIT');}
}
const approval="SELECT eogp.decide_booking_offer_approval($1,$2,$3,$4,'commercial-review',$5,'Synthetic approval authority review') result";
const parameters=decision=>[source.org,source.offer,source.revision,source.actor,decision];
async function deniedWait(label,target,sql,args,write=false){
 await grant(true);const before=write?await snapshot():null;await block(target);await runtime.query('BEGIN');await context(runtime);
 const pending=runtime.query(sql,args).then(result=>({result}),error=>({error}));await waitForExpiry(runtime.processID);assert.equal((await pending).error?.code,'42501',label+'/'+target+' returned stale authority');await runtime.query('ROLLBACK');
 if(write)assert.deepEqual(await snapshot(),before,'denied attempt changed decision/audit or source');
 await grant(false);await runtime.query('BEGIN');await context(runtime);await runtime.query(sql,args);await runtime.query('ROLLBACK');
 if(write)assert.deepEqual(await snapshot(),before,'restored rehearsal did not roll back');
 console.log(`PASS ${label}/${target}: observed expiry denies current authority; restored unchanged action succeeds`);
}
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='20s'");source=await fixture();
 for(const decision of ['approved','rejected','returned_for_changes'])for(const target of ['membership','grant','permission','offer','revision','counts','audit'])await deniedWait(decision,target,approval,parameters(decision),true);
 for(const name of ['get_booking_offer','get_booking_offer_approval_status'])for(const target of ['membership','grant','permission','metadata'])await deniedWait(name,target,`SELECT eogp.${name}($1,$2,$3) result`,[source.org,source.offer,source.actor]);
 const receipt='SELECT eogp.assert_booking_offer_approval_receipt($1,$2,$3,$4)';
 for(const target of ['membership','grant','permission','offer','revision'])await deniedWait('receipt',target,receipt,[source.org,source.offer,source.revision,source.actor]);
 await runtime.query('BEGIN');await context(runtime,source.creator);await assert.rejects(runtime.query(approval,[source.org,source.offer,source.revision,source.creator,'approved']),error=>error.code==='42501');await runtime.query('ROLLBACK');
 await runtime.query('BEGIN');await context(runtime);await assert.rejects(runtime.query(receipt,[source.org,source.offer,randomUUID(),source.actor]),error=>error.code==='P0002');await runtime.query('ROLLBACK');
 await runtime.query('BEGIN');await context(runtime,source.creator);await assert.rejects(runtime.query(receipt,[source.org,source.offer,source.revision,source.actor]),error=>error.code==='42501');await runtime.query('ROLLBACK');
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:1});const lease=await pool.connect(),apiPid=lease.processID;lease.release();
 api=buildApi({pool,authenticateStaff:async()=>({organizationId:source.org,membershipId:source.actor,userId:source.user}),verifyMutationOrigin:async()=>true});
 for(const url of [`/booking-offers/${source.offer}`,`/booking-offers/${source.offer}/approvals`]){const read=await api.inject({method:'GET',url});assert.equal(read.statusCode,200,read.body);}
 const options={method:'POST',url:`/booking-offers/${source.offer}/approvals`,headers:{'idempotency-key':randomUUID()},payload:{offerRevisionId:source.revision,ruleCode:'commercial-review',decision:'approved',reason:'Synthetic independent approval'}};
 await grant(true);const before=await snapshot();await block('offer');const fresh=api.inject(options);await waitForExpiry(apiPid);const denied=await fresh;assert.equal(denied.statusCode,403,denied.body);assert.deepEqual(await snapshot(),before);
 await grant(false);const success=await api.inject(options);assert.equal(success.statusCode,201,success.body);const committed=await snapshot();
 for(const target of ['permission','offer','revision']){
  await grant(true);await block(target);const pending=api.inject(options);await waitForExpiry(apiPid);const denied=await pending;assert.equal(denied.statusCode,403,denied.body);assert.deepEqual(await snapshot(),committed);
  await grant(false);const replay=await api.inject(options);assert.equal(replay.statusCode,201,replay.body);assert.deepEqual(replay.json(),success.json());assert.deepEqual(await snapshot(),committed);
  console.log(`PASS actual cached approval/${target}: current action authority after observed wait; exact retained receipt on restore`);
 }
 await own(async()=>{await context(owner,source.creator);await owner.query(`SELECT eogp.save_booking_offer_revision($1,$2,$3,$4,r.price_list_revision_id,r.cancellation_policy_revision_id,r.approval_policy_revision_id,r.currency,r.terms_snapshot->>'taxBasis',clock_timestamp()+interval '2 days',r.terms_snapshot->'lineItems',r.terms_snapshot->'adjustments',0,'Synthetic successor review',true) FROM eogp.booking_offer_revisions r WHERE r.organization_id=$1 AND r.id=$5`,[source.org,source.draftRevision,source.creator,source.offer,source.revision]);});
 const retained=await api.inject(options);assert.equal(retained.statusCode,201,retained.body);assert.deepEqual(retained.json(),success.json());
 for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.assert_booking_commercial_permission_current(uuid,uuid,text[])','EXECUTE') allowed",[role])).rows[0].allowed,false);
 for(const role of ['eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.assert_booking_offer_approval_receipt(uuid,uuid,uuid,uuid)','EXECUTE') allowed",[role])).rows[0].allowed,false);
 console.log('PASS independent approval-only API audience, fresh denial rollback, committed exact receipt after successor, creator separation, actor/binding and private helper ACLs');
}finally{await Promise.allSettled([owner.query('ROLLBACK'),runtime.query('ROLLBACK')]);await api?.close();await pool?.end();await Promise.allSettled([owner.end(),runtime.end(),observer.end()]);}
