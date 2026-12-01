import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",event="79c00000-0000-4000-8000-00000000000a";
for(const suffix of ["change-requests","change-decisions"] as const)test(`safe event ${suffix} history is scoped, bounded and private`,async()=>{
 let reads=0,revoked=false;
 const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.includes("SELECT eogp.list_event_change_")){reads++;assert.deepEqual(values,[org,actor,event,50]);assert.ok(sql.includes(suffix==="change-requests"?"list_event_change_requests":"list_event_change_decisions"));if(revoked)throw Object.assign(new Error("PRIVATE-EVENT-CHANGE-REVIEW"),{code:"42501"});return{rows:[{result:suffix==="change-requests"?{eventId:event,eventRevision:1,requests:[],nextOffset:null}:{decisions:[],nextOffset:null}}]};}
  assert.ok(!sql.includes("idempotency_records"),"history read created a command");return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{
  const url=`/events/${event}/${suffix}?offset=50`;
  const read=await app.inject({method:"GET",url});assert.equal(read.statusCode,200,read.body);assert.match(read.headers["cache-control"]??"",/no-store/);assert.equal(read.json().data.nextOffset,null);
  assert.equal((await app.inject({method:"GET",url:`/events/${event}/${suffix}?offset=100001`})).statusCode,400);assert.equal(reads,1);
  revoked=true;const denied=await app.inject({method:"GET",url});assert.equal(denied.statusCode,403,denied.body);assert.ok(!denied.body.includes("PRIVATE-EVENT-CHANGE-REVIEW"));
 }finally{await app.close();}
});
