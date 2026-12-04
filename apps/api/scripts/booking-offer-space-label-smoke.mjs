// Genuine canonical issued offers; isolated synthetic databases only.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
const hash=value=>createHash('sha256').update(value).digest('hex');
let pool,api;
async function own(org,operation){await owner.query('BEGIN');try{await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);const result=await operation();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}}
const publicRead=async source=>(await runtime.query('SELECT eogp.get_public_booking_offer_with_capability($1,$2) result',[source.offer,source.tokenHash])).rows[0].result;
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
 sql+="\n PERFORM set_config('app.ci_customer_deadline_fixture',jsonb_build_object('org',v_org,'offer',v_offer_id,'revision',v_offer_revision_id,'space',v_space_id,'actor',v_creator)::text,false);\nEND;\n$test$;\nCOMMIT;";
 await owner.query(sql);return {...(await owner.query("SELECT current_setting('app.ci_customer_deadline_fixture')::jsonb data")).rows[0].data,token,tokenHash:hash(token)};
}

try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='15s'");
 if(process.argv.includes('--expect-legacy')){
  const org='11111111-1111-4111-8111-111111111111';
  const legacy=await own(org,async()=>(await owner.query(`SELECT o.id offer,c.token_sha256 "tokenHash",r.terms_snapshot terms FROM eogp.booking_offers o
   JOIN eogp.booking_offer_revisions r ON r.organization_id=o.organization_id AND r.offer_id=o.id
   JOIN eogp.external_action_capabilities c ON c.organization_id=r.organization_id AND c.offer_revision_id=r.id
   WHERE o.organization_id=$1 AND o.status='issued' AND r.state='issued' AND r.valid_until>clock_timestamp()
    AND c.action_code='offer_accept' AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp() AND c.use_count<c.max_uses
    AND jsonb_array_length(r.terms_snapshot->'spaceLines')>0 AND NOT(r.terms_snapshot#>'{spaceLines,0}'?'venueSpaceName') LIMIT 1`,[org])).rows[0]);
  assert.ok(legacy,'A genuine published230 issued offer is required');const result=await publicRead(legacy);
  assert.equal(result.terms.spaces.length,legacy.terms.spaceLines.length);for(const space of result.terms.spaces){assert.equal(space.name,null);assert.equal(space.code,null);}
  console.log('PASS genuine230 issued offer: legacy space lines retained with explicit unknown labels');
 }
 const source=await fixture(),before=await publicRead(source);assert.ok(before.terms.spaces.length);
 const snapshot=await own(source.org,async()=>(await owner.query('SELECT terms_snapshot FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND id=$2',[source.org,source.revision])).rows[0].terms_snapshot);
 for(const line of snapshot.spaceLines){assert.ok(line.venueSpaceCode);assert.ok(line.venueSpaceName);assert.ok(before.terms.spaces.some(space=>space.code===line.venueSpaceCode&&space.name===line.venueSpaceName));}
 await own(source.org,()=>owner.query("UPDATE eogp.venue_spaces SET code=$3,name='Synthetic later venue label' WHERE organization_id=$1 AND id=$2",[source.org,source.space,'LATER-'+randomUUID().slice(0,8)]));
 assert.deepEqual(await publicRead(source),before);
 assert.deepEqual(await own(source.org,async()=>(await owner.query('SELECT terms_snapshot FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND id=$2',[source.org,source.revision])).rows[0].terms_snapshot),snapshot);
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:3});api=buildApi({pool,authenticateStaff:async()=>{throw new Error('Public terms must not restore staff sessions');},verifyMutationOrigin:async()=>true});
 const response=await api.inject({method:'GET',url:`/public/booking-offers/${source.offer}`,headers:{'x-external-booking-token':source.token}});assert.equal(response.statusCode,200,response.body);assert.deepEqual(response.json().data,before);assert.match(response.headers['cache-control'],/no-store/);
 console.log('PASS actual public SQL/API: priced space labels remain immutable after catalogue rename; no session restoration');
 const save='SELECT eogp.save_booking_offer_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) result';
 const row=await own(source.org,async()=>(await owner.query('SELECT * FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND id=$2',[source.org,source.revision])).rows[0]);
 const parameters=()=>[source.org,row.draft_revision_id,source.actor,source.offer,row.price_list_revision_id,row.cancellation_policy_revision_id,row.approval_policy_revision_id,row.currency,row.terms_snapshot.taxBasis,new Date(Date.now()+86400000).toISOString(),JSON.stringify(row.terms_snapshot.lineItems.map(line=>({itemCode:line.itemCode,quantity:line.quantity}))),JSON.stringify([]),row.tax_amount,'Synthetic explicit space-label successor',true];
 for(const expiry of ['authority','validity']){
  if(expiry==='authority')await own(source.org,()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND membership_id=$2",[source.org,source.actor]));
  const args=parameters();if(expiry==='validity')args[9]=new Date(Date.now()+2000).toISOString();
  await owner.query('BEGIN');await owner.query('LOCK TABLE eogp.venue_spaces IN ACCESS EXCLUSIVE MODE');
  await runtime.query('BEGIN');await runtime.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[source.org,source.actor]);
  const pending=runtime.query(save,args).then(result=>({result}),error=>({error}));
  try{
   let observed=false;for(let n=0;n<150;n++){const locks=(await observer.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND relation='eogp.venue_spaces'::regclass AND NOT granted) blocked",[runtime.processID])).rows[0];if(locks.blocked){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'new space catalogue metadata wait not observed');
   await new Promise(resolve=>setTimeout(resolve,2200));await owner.query('COMMIT');const result=await pending;assert.equal(result.error?.code,expiry==='authority'?'42501':'55000',result.error?.message);await runtime.query('ROLLBACK');
  }finally{await owner.query('ROLLBACK');await runtime.query('ROLLBACK');}
  if(expiry==='authority')await own(source.org,()=>owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2',[source.org,source.actor]));
  assert.deepEqual(await publicRead(source),before);console.log(`PASS new catalogue wait/${expiry}: actual expiry denies successor, original issued terms unchanged`);
 }
 await runtime.query('BEGIN');await runtime.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[source.org,source.actor]);const successor=(await runtime.query(save,parameters())).rows[0].result;await runtime.query('COMMIT');assert.equal(successor.revisionNumber,2);
 const revisions=await own(source.org,async()=>(await owner.query('SELECT state,terms_snapshot FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND offer_id=$2 ORDER BY revision_number',[source.org,source.offer])).rows);
 assert.equal(revisions[0].state,'withdrawn');assert.deepEqual(revisions[0].terms_snapshot,snapshot);assert.ok(revisions[1].terms_snapshot.spaceLines.some(line=>line.venueSpaceName==='Synthetic later venue label'));
 console.log('PASS canonical explicit successor: new catalogue labels captured, original snapshot/history retained');
}finally{if(api)await api.close();if(pool)await pool.end();await Promise.all([owner.end(),runtime.end(),observer.end()]);}
