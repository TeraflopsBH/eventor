import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",user="20000000-0000-0000-0000-00000000000a";
const member="74000000-0000-4000-8000-000000000001",session="74000000-0000-4000-8000-000000000002",event="74000000-0000-4000-8000-000000000003";
const path=`/organizations/${org}/memberships/${member}/access-inspection`;
for(const mode of ["current","denied","missing-session"] as const){
 test(`tenant access inspection ${mode} uses actual authenticated scope and no-store`,async()=>{
  let calls=0;
  const result={checkedAt:"2026-12-15T00:00:00Z",member:{membershipId:member},organizationPermissions:[],eventPermissions:[],sources:[],selectedEvent:null,nextOffset:null};
  const client={async query(sql:string,values:unknown[]=[]){
   if(sql.includes("read_tenant_member_access_inspection")){calls++;assert.deepEqual(values,[org,actor,session,member,event,50]);if(mode==="denied")throw Object.assign(new Error("current access changed"),{code:"42501"});return{rows:[{result}]};}return{rows:[]};
  },release(){}};
  const app=buildApi({verifyMutationOrigin:async()=>true,pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user,...(mode!=="missing-session"?{sessionId:session}:{})})});
  try{const r=await app.inject({method:"GET",url:path+`?eventId=${event}&offset=50`});assert.equal(r.statusCode,mode==="current"?200:mode==="denied"?403:401,r.body);assert.equal(r.headers["cache-control"],"no-store, private");assert.equal(calls,mode==="missing-session"?0:1);if(mode==="current")assert.deepEqual(r.json().data,result);else assert.equal(r.json().data,undefined);}finally{await app.close();}
 });
}
test("tenant access inspection rejects caller sessions, extra scope and malformed history pages before database access",async()=>{
 const app=buildApi({verifyMutationOrigin:async()=>true,pool:{connect:async()=>{throw Error("invalid inspection reached database");}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user,sessionId:session})});
 try{for(const suffix of [`?sessionId=${session}`,"?offset=-1","?offset=1.5","?offset=100001","?eventId=not-a-uuid","?scope=platform"]){const r=await app.inject({method:"GET",url:path+suffix});assert.equal(r.statusCode,400,r.body);}}finally{await app.close();}
});
