import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';
import {projectBookingAmendmentFulfillmentReceipt,projectBookingAmendmentFulfillmentReview} from '../src/booking-amendment-fulfillment.js';
const org='10000000-0000-4000-8000-000000000001',actor='10000000-0000-4000-8000-000000000002',offer='10000000-0000-4000-8000-000000000003',issue='10000000-0000-4000-8000-000000000004',booking='10000000-0000-4000-8000-000000000005';
const path=`/booking-offers/${offer}/amendment-fulfillment`,payload={issueId:issue,expectedBookingRevision:1,reviewFingerprint:'a'.repeat(64),reviewedTerms:true},headers={'idempotency-key':'synthetic-apply-key'};
function receipt(){return{bookingId:booking,issueId:issue,effectId:org,sourceVersionId:offer,sourceVersionNumber:2,bookingRevision:2,appliedAt:'2026-12-06T10:00:00.123456Z',effectiveAmendment:true};}
function review(){
 const terms={requestedStart:'2027-01-10T10:00:00Z',requestedEnd:'2027-01-10T12:00:00Z',timezone:'Europe/Sarajevo',taxBasis:'exclusive',lineItems:[],adjustments:[],spaces:[],resources:[],cancellationTerms:null},priceSummary={currency:'BAM',subtotal:'100.00',taxAmount:'0.00',totalAmount:'100.00'};
 return{bookingId:booking,offerId:offer,issueId:issue,offerRevisionId:org,customerPreview:{purpose:'booking_amendment',bookingCode:'SYNTHETIC-APPLY',proposalOnly:true,original:{priceSummary,terms},proposal:{priceSummary,terms:{...terms,requestedStart:'2027-01-20T10:00:00Z',requestedEnd:'2027-01-20T12:00:00Z'}}},bookingRevision:1,canApply:true,available:true,reasonCodes:[],reviewFingerprint:payload.reviewFingerprint,appliedReceipt:null,reviewedAt:'2026-12-06T09:00:00Z',createsHold:false};
}
function harness(){
 const events:string[]=[];let stored:Record<string,unknown>|null=null,hash:string|undefined,deny=false,fresh=true,origin=true,signedIn=true,raw:unknown=review();
 const client={release(){},async query(sql:string,args:unknown[]=[]):Promise<{rows:unknown[]}>{
  if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK')events.push(sql);
  if(sql.startsWith('SELECT request_sha256'))return{rows:stored?[{request_sha256:hash,response_status:201,response_body:stored}]:[]};
  if(sql.startsWith('INSERT INTO eogp.idempotency_records')){hash=args[4] as string;return{rows:[{id:org}]};}
  if(sql.startsWith('UPDATE eogp.idempotency_records')){events.push('store');stored=JSON.parse(args[6] as string) as Record<string,unknown>;}
  if(sql.includes('SELECT eogp.fulfill_booking_amendment')){events.push('apply');assert.deepEqual(args.slice(0,6),[org,offer,issue,actor,1,payload.reviewFingerprint]);assert.match(args[6] as string,/^[a-f0-9]{64}$/);return{rows:[{result:{...receipt(),_freshEffect:fresh,privateCanary:'PRIVATE-APPLY-CANARY'}}]};}
  if(sql.includes('SELECT eogp.assert_booking_amendment_apply_receipt')){events.push('authorize:'+String(args[4]));assert.deepEqual(args.slice(0,4),[org,offer,issue,actor]);if(deny)throw Object.assign(new Error('PRIVATE-AUTHORITY-CANARY'),{code:'42501'});}
  if(sql.includes('SELECT eogp.read_booking_amendment_fulfillment')){events.push('read');assert.deepEqual(args,[org,actor,offer,issue]);return{rows:[{result:raw}]};}
  return{rows:[]};
 }};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>signedIn?{organizationId:org,membershipId:actor,userId:org}:null,verifyMutationOrigin:async()=>origin,privateFieldEncryptionKey:Buffer.alloc(32,96)});
 return{app,events,set deny(v:boolean){deny=v;},set fresh(v:boolean){fresh=v;},set origin(v:boolean){origin=v;},set signedIn(v:boolean){signedIn=v;},set raw(v:unknown){raw=v;}};
}
test('fulfillment uses the canonical command cache, validates after response storage and strips private effect markers',async()=>{
 const h=harness();try{
  const first=await h.app.inject({method:'POST',url:path,headers,payload});assert.equal(first.statusCode,201,first.body);assert.deepEqual(first.json().data,receipt());assert.ok(!first.body.includes('PRIVATE'));assert.ok(!first.body.includes('_freshEffect'));assert.deepEqual(h.events,['BEGIN','apply','store','authorize:true','COMMIT']);
  h.events.length=0;const replay=await h.app.inject({method:'POST',url:path,headers,payload});assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.body,first.body);assert.deepEqual(h.events,['BEGIN','authorize:false','COMMIT']);
  h.events.length=0;const conflict=await h.app.inject({method:'POST',url:path,headers,payload:{...payload,expectedBookingRevision:2}});assert.equal(conflict.statusCode,409);assert.deepEqual(h.events,['BEGIN','ROLLBACK']);
 }finally{await h.app.close();}
});
test('authority loss after response storage aborts the transaction; retained recovery uses receipt authority',async()=>{
 const h=harness();try{h.deny=true;const r=await h.app.inject({method:'POST',url:path,headers,payload});assert.equal(r.statusCode,403,r.body);assert.deepEqual(h.events,['BEGIN','apply','store','authorize:true','ROLLBACK']);assert.ok(!r.body.includes('PRIVATE'));}finally{await h.app.close();}
 const retained=harness();try{retained.fresh=false;const r=await retained.app.inject({method:'POST',url:path,headers,payload});assert.equal(r.statusCode,201,r.body);assert.deepEqual(retained.events,['BEGIN','apply','store','authorize:false','COMMIT']);retained.deny=true;retained.events.length=0;assert.equal((await retained.app.inject({method:'POST',url:path,headers,payload})).statusCode,403);assert.deepEqual(retained.events,['BEGIN','authorize:false','ROLLBACK']);}finally{await retained.app.close();}
});
test('final review and receipt are strict safe projections; applied history cannot become a fresh apply hint',()=>{
 const r=review();assert.deepEqual(projectBookingAmendmentFulfillmentReview({...r,privateCanary:'PRIVATE'}),r);
 assert.deepEqual(projectBookingAmendmentFulfillmentReceipt({...receipt(),_freshEffect:true,intentSha256:'PRIVATE'}),receipt());
 for(const change of [{canApply:'true'},{reviewFingerprint:null},{available:false},{createsHold:true},{reasonCodes:['unknown']},{reasonCodes:['replacement_unavailable']},{bookingRevision:0},{appliedReceipt:receipt()}])assert.throws(()=>projectBookingAmendmentFulfillmentReview({...r,...change}),TypeError);
 const applied={...r,canApply:false,reviewFingerprint:null,appliedReceipt:receipt(),bookingRevision:2};assert.deepEqual(projectBookingAmendmentFulfillmentReview(applied),applied);
 assert.throws(()=>projectBookingAmendmentFulfillmentReceipt({...receipt(),sourceVersionNumber:3}),TypeError);
});
test('exact issue, explicit review, strict caller fields, staff authentication and origin protection precede database work',async()=>{
 const h=harness();try{
  for(const query of ['',`?issueId=${issue}&actorMembershipId=${actor}`])assert.equal((await h.app.inject({method:'GET',url:path+query})).statusCode,400);
  for(const body of [{...payload,reviewedTerms:false},{...payload,actorMembershipId:actor},{...payload,expectedBookingRevision:2147483648},{...payload,reviewFingerprint:'bad'}])assert.equal((await h.app.inject({method:'POST',url:path,headers,payload:body})).statusCode,400);
  assert.deepEqual(h.events,[]);h.origin=false;assert.equal((await h.app.inject({method:'POST',url:path,headers,payload})).statusCode,403);assert.deepEqual(h.events,[]);
  h.signedIn=false;assert.equal((await h.app.inject({method:'GET',url:path+`?issueId=${issue}`})).statusCode,401);assert.deepEqual(h.events,[]);
 }finally{await h.app.close();}
});
test('final review binds normalized offer and issue and never caches protected terms',async()=>{
 const h=harness();try{const r=await h.app.inject({method:'GET',url:path+`?issueId=${issue}`});assert.equal(r.statusCode,200,r.body);assert.match(r.headers['cache-control']??'',/no-store/);assert.deepEqual(r.json().data,review());h.raw={...review(),offerId:org};assert.equal((await h.app.inject({method:'GET',url:path+`?issueId=${issue}`})).statusCode,500);}finally{await h.app.close();}
});
