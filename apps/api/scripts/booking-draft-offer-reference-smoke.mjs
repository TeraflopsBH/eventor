import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const org='11111111-1111-4111-8111-111111111111',actor=randomUUID(),user=randomUUID(),readRole=randomUUID(),manageRole=randomUUID(),readGrant=randomUUID(),manageGrant=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
let pool,api,source;
const scope=(client,member=actor)=>client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,member]);
const sql='SELECT eogp.get_booking_draft_offer_reference($1,$2,$3) result';
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await owner.query('BEGIN');await scope(owner);
 source=(await owner.query(`SELECT p.amendment_draft_id draft,p.booking_id booking,p.prepared_by_membership_id creator,d.id revision,
  (SELECT n.id FROM eogp.booking_price_list_revisions n WHERE n.organization_id=$1 AND n.price_list_id=price.price_list_id AND n.state='published' ORDER BY n.revision_number DESC LIMIT 1) price,
  (SELECT n.id FROM eogp.cancellation_policy_revisions n WHERE n.organization_id=$1 AND n.cancellation_policy_id=cancel.cancellation_policy_id AND n.state='published' ORDER BY n.revision_number DESC LIMIT 1) policy,
  (SELECT n.id FROM eogp.booking_approval_policy_revisions n WHERE n.organization_id=$1 AND n.policy_id=approval.policy_id AND n.state='published' ORDER BY n.revision_number DESC LIMIT 1) approval
 FROM eogp.booking_date_amendment_preparations p JOIN eogp.booking_records b ON b.organization_id=p.organization_id AND b.id=p.booking_id
 JOIN eogp.booking_offer_revisions original ON original.organization_id=b.organization_id AND original.id=b.source_offer_revision_id
 JOIN eogp.booking_price_list_revisions price ON price.organization_id=original.organization_id AND price.id=original.price_list_revision_id
 JOIN eogp.cancellation_policy_revisions cancel ON cancel.organization_id=original.organization_id AND cancel.id=original.cancellation_policy_revision_id
 JOIN eogp.booking_approval_policy_revisions approval ON approval.organization_id=original.organization_id AND approval.id=original.approval_policy_revision_id
 JOIN eogp.booking_drafts draft ON draft.organization_id=p.organization_id AND draft.id=p.amendment_draft_id
 JOIN eogp.booking_draft_revisions d ON d.organization_id=draft.organization_id AND d.draft_id=draft.id AND d.revision_number=draft.current_revision_number
 WHERE p.organization_id=$1 ORDER BY p.prepared_at DESC,p.id DESC LIMIT 1`,[org])).rows[0];assert.ok(source,'seed the genuine proposal fixture first');await scope(owner,source.creator);
 const before=(await owner.query(sql,[org,source.draft,source.creator])).rows[0].result;assert.equal(before.canManageOffer,true);
 if(!before.offerId){const priced=(await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,NULL,$4,$5,$6,'USD','exclusive',clock_timestamp()+interval '1 day','[{\"itemCode\":\"ROOM\",\"quantity\":1}]'::jsonb,'[]'::jsonb,0,'Synthetic canonical proposal pricing',false) result",[org,source.revision,source.creator,source.price,source.policy,source.approval])).rows[0].result;source.offer=priced.offerId;}else source.offer=before.offerId;
 await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic offer reference reader','active')",[user,`ci-${user}@example.invalid`]);await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
 for(const [role,grant,permission] of [[readRole,readGrant,'booking.draft.read'],[manageRole,manageGrant,'booking.manage']]){
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic separate offer reference authority','organization')",[role,org,`CI-${role}`]);await owner.query('INSERT INTO eogp.role_permissions VALUES($1,$2,$3)',[org,role,permission]);await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$3)",[grant,org,actor,role]);
 }
 await owner.query('COMMIT');const args=[org,source.draft,actor];
 const read=async()=>{await runtime.query('BEGIN');await scope(runtime);try{return(await runtime.query(sql,args)).rows[0].result;}finally{await runtime.query('ROLLBACK');}};
 const expected={draftId:source.draft,canManageOffer:true,offerId:source.offer};assert.deepEqual(await read(),expected);
 await runtime.query('BEGIN');await scope(runtime);await assert.rejects(runtime.query(sql,[org,source.draft,source.creator]),error=>error.code==='42501');await runtime.query('ROLLBACK');
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:2});api=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true});
 const url=`/booking-drafts/${source.draft}/offer-reference`;const response=await api.inject({method:'GET',url});assert.equal(response.statusCode,200,response.body);assert.deepEqual(response.json().data,expected);assert.match(response.headers['cache-control']??'',/no-store/);assert.equal((await api.inject({method:'GET',url:url+'?private=1'})).statusCode,400);
 const priceLists=await api.inject({method:'GET',url:'/organization/booking-price-lists'});assert.equal(priceLists.statusCode,200,priceLists.body);assert.ok(priceLists.json().data.some(list=>list.revisions.some(revision=>revision.revisionId===source.price)));
 for(const list of priceLists.json().data)assert.ok(list.createdAt===null||Number.isFinite(Date.parse(list.createdAt)));
 const beforeCreation=(await owner.query('SELECT clock_timestamp()::text at')).rows[0].at;
 const createdPrice=await api.inject({method:'POST',url:'/organization/booking-price-lists',headers:{'idempotency-key':randomUUID()},payload:{code:'CI-CREATED-'+randomUUID().slice(0,8).toUpperCase(),name:'Synthetic recorded creation time',scopeKind:'organization',currency:'USD',taxBasis:'exclusive'}});assert.equal(createdPrice.statusCode,201,createdPrice.body);
 const afterCreation=(await owner.query('SELECT clock_timestamp()::text at')).rows[0].at;
 const refreshedPrices=await api.inject({method:'GET',url:'/organization/booking-price-lists'});assert.equal(refreshedPrices.statusCode,200,refreshedPrices.body);
 const catalogue=refreshedPrices.json().data.find(list=>list.priceListId===createdPrice.json().data.priceListId);assert.ok(catalogue);assert.equal(typeof catalogue.createdAt,'string');assert.ok(Date.parse(catalogue.createdAt)>=Date.parse(beforeCreation)-1000&&Date.parse(catalogue.createdAt)<=Date.parse(afterCreation)+1000);
 console.log('PASS actual price-list collection read and new catalogue creation time; historical unknown values remain supported');
 for(const permission of ['manage','read'])for(const target of ['metadata','permission']){
  const grant=permission==='manage'?manageGrant:readGrant,role=permission==='manage'?manageRole:readRole,code=permission==='manage'?'booking.manage':'booking.draft.read';
  await owner.query('BEGIN');await scope(owner);await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[org,grant]);await owner.query('COMMIT');
  await owner.query('BEGIN');await scope(owner);
  if(target==='metadata')await owner.query('LOCK TABLE eogp.booking_offers IN ACCESS EXCLUSIVE MODE');else await owner.query('SELECT 1 FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code=$3 FOR UPDATE',[org,role,code]);
  await runtime.query('BEGIN');await scope(runtime);const pending=runtime.query(sql,args).then(result=>({result}),error=>({error}));
  try{let blocked=false;for(let i=0;i<150;i++){const state=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,permission+'/'+target+' did not reach the observed lock');const remaining=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,grant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,remaining+70));}finally{await owner.query('COMMIT');}
  const result=await pending;if(permission==='manage'){assert.equal(result.error,undefined);assert.deepEqual(result.result.rows[0].result,{draftId:source.draft,canManageOffer:false,offerId:null});}else assert.equal(result.error?.code,'42501');await runtime.query('ROLLBACK');
  const denied=await api.inject({method:'GET',url});if(permission==='manage'){assert.equal(denied.statusCode,200,denied.body);assert.equal(denied.json().data.offerId,null);}else assert.equal(denied.statusCode,403,denied.body);
  await owner.query('BEGIN');await scope(owner);await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,grant]);await owner.query('COMMIT');assert.deepEqual(await read(),expected);
  console.log(`PASS offer reference ${permission}/${target}: observed natural expiry preserves current draft-only privacy or denies base read; restored authority succeeds`);
 }
 await owner.query('BEGIN');await scope(owner);await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[org,manageGrant]);await owner.query('COMMIT');
 await owner.query('BEGIN');await scope(owner);await owner.query('LOCK TABLE eogp.booking_price_lists IN ACCESS EXCLUSIVE MODE');
 await runtime.query('BEGIN');await scope(runtime);const cataloguePending=runtime.query('SELECT eogp.get_booking_price_lists($1,$2) result',[org,actor]).then(result=>({result}),error=>({error}));
 try{let blocked=false;for(let i=0;i<150;i++){const state=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,'price collection did not reach its observed catalogue wait');const remaining=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,manageGrant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,remaining+70));}finally{await owner.query('COMMIT');}
 assert.equal((await cataloguePending).error?.code,'42501','price collection returned protected data after grant expiry');await runtime.query('ROLLBACK');
 await owner.query('BEGIN');await scope(owner);await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,manageGrant]);await owner.query('COMMIT');
 const restoredCatalogue=await api.inject({method:'GET',url:'/organization/booking-price-lists'});assert.equal(restoredCatalogue.statusCode,200,restoredCatalogue.body);
 console.log('PASS price collection: observed catalogue wait expires organization management before protected return; restored authority succeeds');
 for(const role of ['eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.get_booking_draft_offer_reference(uuid,uuid,uuid)','EXECUTE') allowed",[role])).rows[0].allowed,false);
 console.log('PASS canonical proposal pricing and bound offer discovery SQL/API: independent current rights, actor scope, no-store, strict input and unchanged execution purpose');
}finally{await Promise.allSettled([owner.query('ROLLBACK'),runtime.query('ROLLBACK')]);await api?.close();await pool?.end();await Promise.allSettled([owner.end(),runtime.end(),observer.end()]);}
