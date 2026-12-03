// Isolated synthetic commercial fixtures; invoke existing commands as runtime.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
const observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
const hash=value=>createHash('sha256').update(value).digest('hex');
let api,pool;
async function context(source){await owner.query("SELECT set_config('app.organization_id',$1,true)",[source.org]);}
async function fixture(deadline='future'){
 let sql=await readFile(new URL('../../../tests/database/booking_commercial_end_to_end_snapshot_smoke.sql',import.meta.url),'utf8');
 const marker='  v_public_offer:=eogp.get_public_booking_offer_with_capability(v_offer_id,v_token_sha256);';
 assert.equal(sql.split(marker).length,3,'owning issued fixture boundary changed');sql=sql.slice(0,sql.indexOf(marker));
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])sql=sql.replaceAll(id,randomUUID());
 const tag=randomUUID().slice(0,8),token=randomBytes(32).toString('base64url');
 sql=sql.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`);
 const tokenDeclaration="v_token_sha256 text := encode(eogp.digest(convert_to(gen_random_uuid()::text,'UTF8'),'sha256'),'hex');";
 assert.equal(sql.split(tokenDeclaration).length,2);sql=sql.replace(tokenDeclaration,`v_token_sha256 text := '${hash(token)}';`);
 if(deadline==='offer'){
  const validity="clock_timestamp()+interval '2 days',v_line_items";
  assert.equal(sql.split(validity).length,2);sql=sql.replace(validity,"clock_timestamp()+interval '2 seconds',v_line_items");
 }
 sql=sql.split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 if(deadline==='capability')sql+="\n UPDATE eogp.external_action_capabilities SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=v_org AND token_sha256=v_token_sha256;";
 sql+="\n PERFORM set_config('app.ci_customer_deadline_fixture',jsonb_build_object('org',v_org,'offer',v_offer_id,'revision',v_offer_revision_id)::text,false);\nEND;\n$test$;\nCOMMIT;";
 await owner.query(sql);return {...(await owner.query("SELECT current_setting('app.ci_customer_deadline_fixture')::jsonb data")).rows[0].data,token,tokenHash:hash(token)};
}
const command="SELECT eogp.decide_booking_offer_with_capability($1,$2,$3,$4,$5,NULL,NULL,$6,$7) result";
const rejectionEnvelope=Buffer.from('ECP1'+'x'.repeat(80));
function args(source,decision,key=randomUUID(),request=randomUUID()){
 return [source.offer,source.tokenHash,decision,hash(key),hash(request),decision==='rejected'?'synthetic_decline':null,decision==='rejected'?rejectionEnvelope:null];
}
async function assertExpiredState(source){
 await owner.query('BEGIN');await context(source);
 const result=(await owner.query(`SELECT r.state,o.status,c.use_count=c.max_uses exhausted,c.revoked_at IS NOT NULL revoked,
 (SELECT count(*)::integer FROM eogp.booking_offer_decision_history h WHERE h.organization_id=r.organization_id AND h.offer_revision_id=r.id AND h.decision='expired') expired,
 (SELECT count(*)::integer FROM eogp.booking_offer_decision_history h WHERE h.organization_id=r.organization_id AND h.offer_revision_id=r.id AND h.decision IN ('accepted','rejected')) decisions
 FROM eogp.booking_offer_revisions r JOIN eogp.booking_offers o ON o.organization_id=r.organization_id AND o.id=r.offer_id
 JOIN eogp.external_action_capabilities c ON c.organization_id=r.organization_id AND c.offer_revision_id=r.id AND c.token_sha256=$3
 WHERE r.organization_id=$1 AND r.id=$2`,[source.org,source.revision,source.tokenHash])).rows[0];
 assert.deepEqual(result,{state:'expired',status:'expired',exhausted:true,revoked:true,expired:1,decisions:0});await owner.query('COMMIT');
}
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='15s'");
 for(const deadline of ['offer','capability'])for(const decision of ['accepted','rejected'])for(const lock of ['capability','offer','revision']){
  const source=await fixture(deadline),parameters=args(source,decision);
  await owner.query('BEGIN');await context(source);
  const targets={capability:['external_action_capabilities','token_sha256',source.tokenHash],offer:['booking_offers','id',source.offer],revision:['booking_offer_revisions','id',source.revision]};
  const [table,column,value]=targets[lock];
  await owner.query(`SELECT 1 FROM eogp.${table} WHERE organization_id=$1 AND ${column}=$2 FOR UPDATE`,[source.org,value]);
  await runtime.query('BEGIN');const pending=runtime.query(command,parameters).then(result=>({result}),error=>({error}));
  try{
   let observed=false;for(let n=0;n<150;n++){const state=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,`${deadline}/${decision}/${lock} did not reach its observed wait`);
   const expiry=deadline==='offer'?['booking_offer_revisions','id',source.revision,'valid_until']:['external_action_capabilities','token_sha256',source.tokenHash,'expires_at'];
   const remaining=(await owner.query(`SELECT greatest(0,extract(epoch FROM ${expiry[3]}-clock_timestamp())*1000)::float8 ms FROM eogp.${expiry[0]} WHERE organization_id=$1 AND ${expiry[1]}=$2`,[source.org,expiry[2]])).rows[0].ms;
   await new Promise(resolve=>setTimeout(resolve,remaining+80));
  }finally{await owner.query('COMMIT');}
  const outcome=await pending;assert.equal(outcome.error,undefined);assert.equal(outcome.result.rows[0].result.decision,'expired',`${deadline}/${decision}/${lock} decided after expiry`);await runtime.query('COMMIT');
  await assertExpiredState(source);
  await runtime.query('BEGIN');const replay=(await runtime.query(command,parameters)).rows[0].result;assert.equal(replay.decision,'expired');assert.equal(replay.replayed,true);await runtime.query('COMMIT');
  await assertExpiredState(source);
  console.log(`PASS customer ${decision}: observed ${lock} wait crosses ${deadline} deadline; exact expired receipt and no accepted/rejected history`);
 }
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:2});
 api=buildApi({pool,contactEncryptionKey:Buffer.alloc(32,82),authenticateStaff:async()=>{throw new Error('Public customer decision must not restore staff session');},verifyMutationOrigin:async()=>true});
 for(const decision of ['accepted','rejected']){
  const source=await fixture('capability'),path=decision==='accepted'?'accept':'reject',key=randomUUID();
  await owner.query('BEGIN');await context(source);await owner.query("UPDATE eogp.external_action_capabilities SET expires_at=clock_timestamp()-interval '1 millisecond' WHERE organization_id=$1 AND token_sha256=$2",[source.org,source.tokenHash]);await owner.query('COMMIT');
  const payload=decision==='accepted'?{}:{reasonCode:'synthetic_decline',reason:'Synthetic customer decline'};
  const options={method:'POST',url:`/booking-offers/${source.offer}/${path}`,headers:{'x-external-booking-token':source.token,'idempotency-key':key},payload};
  const expired=await api.inject(options);assert.equal(expired.statusCode,410,expired.body);assert.equal(expired.json().data.decision,'expired');assert.match(expired.headers['cache-control'],/no-store/);
  const replay=await api.inject(options);assert.equal(replay.statusCode,410,replay.body);assert.equal(replay.json().data.replayed,true);await assertExpiredState(source);
  const fresh=await fixture(),freshOptions={...options,url:`/booking-offers/${fresh.offer}/${path}`,headers:{'x-external-booking-token':fresh.token,'idempotency-key':randomUUID()}};
  const success=await api.inject(freshOptions);assert.equal(success.statusCode,201,success.body);assert.equal(success.json().data.decision,decision);
  await owner.query('BEGIN');await context(fresh);await owner.query("UPDATE eogp.external_action_capabilities SET expires_at=clock_timestamp()-interval '1 millisecond' WHERE organization_id=$1 AND token_sha256=$2",[fresh.org,fresh.tokenHash]);await owner.query('COMMIT');
  const exact=await api.inject(freshOptions);assert.equal(exact.statusCode,201,exact.body);assert.equal(exact.json().data.replayed,true);
  assert.equal(exact.json().data.decidedAt,success.json().data.decidedAt);
  console.log(`PASS public ${decision}: expired410, exact replay/no-store, fresh201 and retained committed receipt after deadline; no staff session`);
 }
}finally{await Promise.allSettled([owner.query('ROLLBACK'),runtime.query('ROLLBACK')]);await api?.close();await pool?.end();await Promise.allSettled([owner.end(),runtime.end(),observer.end()]);}
