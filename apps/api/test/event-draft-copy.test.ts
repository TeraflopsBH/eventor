import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="22222222-2222-4222-8222-222222222222",actor="bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb",source="11000000-0000-4000-8000-000000000001",session="11000000-0000-4000-8000-000000000002",created="11000000-0000-4000-8000-000000000003";
const body={reviewFingerprint:"a".repeat(64),eventCode:"COPY-TEST",title:"Synthetic copied draft",startsAt:"2032-02-10T09:00:00Z",endsAt:"2032-02-10T12:00:00Z",timezoneName:"UTC",copyDescription:false,sessionIds:[] as string[],reviewed:true,resolution:"copy_selected_into_separate_draft"};
const receipt={sourceEventId:source,eventId:created,createdAs:"draft",copiedSessions:[],descriptionCopied:false};
test("event copying scopes reads, strict input, exact command/replay and final current authority",async()=>{
 let calls=0,reads=0,authorizations=0,connections=0,denied=false,sqlFailure="";
 const stored=new Map<string,{request_sha256:unknown;response_status:number|null;response_body:unknown}>();
 const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.includes('read_event_draft_copy_context')){reads++;assert.deepEqual(values,[org,actor,source,session]);if(denied)throw Object.assign(new Error('PRIVATE copy context'),{code:'42501'});return{rows:[{result:{sourceEventId:source,reviewFingerprint:'a'.repeat(64),sessions:[]}}]};}
  if(sql.startsWith('SELECT request_sha256')){const row=stored.get(String(values[3]));return{rows:row?[row]:[]};}
  if(sql.startsWith('INSERT INTO eogp.idempotency_records')){stored.set(String(values[3]),{request_sha256:values[4],response_status:null,response_body:null});return{rows:[{id:created}]};}
  if(sql.startsWith('UPDATE eogp.idempotency_records')){const row=stored.get(String(values[3]))!;row.response_status=Number(values[5]);row.response_body=JSON.parse(String(values[6]));return{rows:[]};}
  if(sql.includes('copy_organizer_event_draft')){calls++;assert.deepEqual(values.slice(0,5),[org,source,actor,session,'copy-request-0001']);assert.deepEqual(JSON.parse(String(values[5])),body);if(sqlFailure)throw Object.assign(new Error('PRIVATE copy failure'),{code:sqlFailure});return{rows:[{result:receipt}]};}
  if(sql.includes('read_event_draft_copy_receipt')){authorizations++;assert.deepEqual(values,[org,source,actor,session,'copy-request-0001']);if(denied)throw Object.assign(new Error('PRIVATE copy replay'),{code:'42501'});return{rows:[{result:receipt}]};}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>{connections++;return client;}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org,sessionId:session}),verifyMutationOrigin:async()=>true});
 try{
  const path=`/organizations/${org}/events/${source}`;
  const review=await app.inject({method:'GET',url:path+'/draft-copy-context'});assert.equal(review.statusCode,200,review.body);assert.equal(review.json().data.sourceEventId,source);assert.match(review.headers['cache-control']??'',/no-store/);
  const post={method:'POST' as const,url:path+'/draft-copies',headers:{'idempotency-key':'copy-request-0001'},payload:body};
  for(const payload of [{...body,reviewed:'true'},{...body,copyDescription:'false'},{...body,sessionIds:[3]},{...body,sessionId:session},{...body,reviewed:false},{...body,resolution:'copy_everything'}])assert.equal((await app.inject({...post,payload})).statusCode,400);
  assert.equal(calls,0);
  const first=await app.inject(post);assert.equal(first.statusCode,201,first.body);assert.deepEqual(first.json().data,receipt);assert.equal(calls,1);assert.equal(authorizations,1);
  const replay=await app.inject(post);assert.equal(replay.statusCode,201,replay.body);assert.deepEqual(replay.json(),first.json());assert.equal(calls,1);assert.equal(authorizations,2);
  const changed=await app.inject({...post,payload:{...body,title:'Changed choice'}});assert.equal(changed.statusCode,409);assert.equal(calls,1);
  const before=connections;const cross=await app.inject({...post,url:`/organizations/${created}/events/${source}/draft-copies`});assert.equal(cross.statusCode,403);assert.equal(connections,before);
  denied=true;const deniedReplay=await app.inject(post);assert.equal(deniedReplay.statusCode,403,deniedReplay.body);assert.ok(!deniedReplay.body.includes('PRIVATE'));assert.equal(calls,1);
  const deniedRead=await app.inject({method:'GET',url:path+'/draft-copy-context'});assert.equal(deniedRead.statusCode,403);assert.equal(reads,2);
  denied=false;stored.clear();sqlFailure='P2521';const stale=await app.inject(post);assert.equal(stale.statusCode,409);assert.equal(stale.json().code,'EVENT_COPY_SOURCE_CHANGED');assert.ok(!stale.body.includes('PRIVATE'));
 }finally{await app.close();}
});
test("copy routes require a real authenticated session identifier before private lookup",async()=>{
 let connected=false;
 const app=buildApi({pool:{connect:async()=>{connected=true;throw Error('should not connect');}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{const response=await app.inject({method:'GET',url:`/organizations/${org}/events/${source}/draft-copy-context`});assert.equal(response.statusCode,401);assert.equal(connected,false);}finally{await app.close();}
});
