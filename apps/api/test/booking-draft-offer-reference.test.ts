import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",draft="22700000-0000-4000-8000-00000000000a",offer="22700000-0000-4000-8000-00000000000b";
test("draft offer discovery retains current scope, omits unpermitted references and rejects extra input",async()=>{
 let allowed=true,denied=false,reads=0;
 const client={async query(sql:string,values:readonly unknown[]=[]){
  assert.ok(!sql.includes("idempotency_records"));
  if(sql.includes("SELECT eogp.get_booking_draft_offer_reference")){reads++;assert.deepEqual(values,[org,actor,draft]);if(denied)throw Object.assign(new Error("PRIVATE-REFERENCE-AUTHORITY"),{code:"42501"});return{rows:[{result:{draftId:draft,canManageOffer:allowed,offerId:offer,privateUnlisted:"NEVER-RETURN"}}]};}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{
  const url=`/booking-drafts/${draft}/offer-reference`;const response=await app.inject({method:"GET",url});assert.equal(response.statusCode,200,response.body);assert.deepEqual(response.json().data,{draftId:draft,canManageOffer:true,offerId:offer});assert.match(response.headers["cache-control"]??"",/no-store/);assert.ok(!response.body.includes("NEVER-RETURN"));
  allowed=false;const hidden=await app.inject({method:"GET",url});assert.equal(hidden.statusCode,200,hidden.body);assert.deepEqual(hidden.json().data,{draftId:draft,canManageOffer:false,offerId:null});
  const before=reads;assert.equal((await app.inject({method:"GET",url:url+"?private=1"})).statusCode,400);assert.equal((await app.inject({method:"GET",url:url.replace(draft,"invalid")})).statusCode,400);assert.equal(reads,before);
  denied=true;const blocked=await app.inject({method:"GET",url});assert.equal(blocked.statusCode,403,blocked.body);assert.ok(!blocked.body.includes("PRIVATE-REFERENCE-AUTHORITY"));
 }finally{await app.close();}
});
