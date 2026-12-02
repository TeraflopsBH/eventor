import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {encryptContactValue} from "../src/contact-crypto.js";
import {renderBookingDisruptionEmail,type BookingDisruptionEmailFacts} from "../src/booking-disruption-email.js";
import {processPendingBookingDisruptionEmails} from "../src/booking-disruption-email-worker.js";
import type {SmtpTransportFactory,SmtpSendResult} from "../src/smtp-transport.js";
const org="10000000-0000-0000-0000-00000000000a",key=Buffer.alloc(32,49),deliveryKey=Buffer.alloc(32,66),destination="synthetic-notice@example.invalid";
const facts:BookingDisruptionEmailFacts={rendererVersion:1,locale:"bs-BA",senderLabel:"Synthetic venue",bookingCode:"CI-BOOKING",noticeCode:"CI-NOTICE",publicSummary:"Synthetic public update",issuedAt:"2026-12-02T14:30:00Z",affectedFrom:null,affectedUntil:null};
interface Options {send?:(message:{to:string;subject:string;text:string})=>Promise<SmtpSendResult>;badContact?:boolean;badRecipient?:boolean;badRenderer?:boolean;completionFails?:boolean;stopAfterSend?:boolean;stopInitially?:boolean}
function harness(options:Options={}){
 let claims=0,sends=0,closes=0,factories=0,queries=0,stopped=options.stopInitially??false;const completions:unknown[][]=[];
 const job={delivery_id:"21600000-0000-4000-8000-000000000001",attempt_id:"21600000-0000-4000-8000-000000000002",recipient_ciphertext:encryptContactValue(options.badRecipient?"recipient@example.invalid\u0000":destination,key,{organizationId:options.badContact?"10000000-0000-0000-0000-00000000000b":org,contactKind:"email"}),credentials_ciphertext:null,smtp_settings:{host:"smtp.example.invalid",port:587,transportSecurity:"starttls" as const,authMode:"none" as const,senderEmail:"sender@example.invalid",senderName:"Synthetic venue",connectionTimeoutMs:1000},message_facts:{...facts,rendererVersion:options.badRenderer?2:1,operationalSummary:"PRIVATE-OPERATIONAL-CANARY"}};
 const client={async query(sql:string,values:unknown[]=[]){queries++;
  if(sql.includes("set_config"))assert.deepEqual(values,[org]);
  if(sql.includes("claim_booking_disruption_email")){claims++;return{rows:claims===1?[job]:[]};}
  if(sql.includes("complete_booking_disruption_email")){completions.push(values);if(options.completionFails)throw Object.assign(new Error("attempt is no longer current"),{code:"55000"});return{rows:[{result:{retryScheduled:values[3]==="failed"&&values[4]==="SMTP_4XX"}}]};}return{rows:[]};
 },release(){}};
 const pool={async query(sql:string){queries++;assert.ok(sql.includes("discover_pending_booking_disruption_email_tenants"));return{rows:[{organization_id:org}]};},connect:async()=>client} as unknown as Pool;
 const factory:SmtpTransportFactory=()=>{factories++;return{verify:async()=>true,sendMail:async message=>{sends++;assert.equal(message.to,destination);assert.equal(message.text,renderBookingDisruptionEmail(facts).text);assert.ok(!message.text.includes("PRIVATE-OPERATIONAL-CANARY"));if(options.stopAfterSend)stopped=true;return options.send?options.send(message):{messageId:"synthetic-reference",accepted:[destination]};},close(){closes++;}};};
 return{run:()=>processPendingBookingDisruptionEmails(pool,key,deliveryKey,20,100,factory,()=>stopped),get state(){return{claims,sends,closes,factories,queries,completions};}};
}
test("booking notice worker submits exactly the reviewed plain text and records only scoped transport evidence",async()=>{
 const h=harness(),result=await h.run();assert.equal(result.submitted,1);assert.equal(result.attempts,1);assert.equal(result.uncertain,0);assert.equal(h.state.sends,1);assert.equal(h.state.closes,1);
 assert.deepEqual(h.state.completions[0],[org,"21600000-0000-4000-8000-000000000001","21600000-0000-4000-8000-000000000002","sent",null,"synthetic-reference"]);assert.ok(!JSON.stringify(h.state.completions).includes(destination));
});
test("booking notice worker keeps missing-phase failures and unexpected acceptance uncertain while definite SMTP rejection may retry",async()=>{
 for(const options of [
  {send:async()=>{throw Object.assign(new Error("private transport diagnostic"),{code:"ETIMEDOUT"});}},
  {send:async()=>({messageId:"synthetic-reference",accepted:["different@example.invalid"]})},
 ]){const h=harness(options),result=await h.run();assert.equal(result.uncertain,1);assert.equal(result.retriesScheduled,0);assert.equal(h.state.completions[0]?.[3],"uncertain");assert.equal(h.state.sends,1);assert.equal(h.state.closes,1);assert.ok(!JSON.stringify(h.state.completions).includes("private transport diagnostic"));}
 const rejected=harness({send:async()=>{throw Object.assign(new Error("synthetic rejection"),{command:"DATA",responseCode:451});}}),result=await rejected.run();assert.equal(result.failed,1);assert.equal(result.retriesScheduled,1);assert.equal(rejected.state.completions[0]?.[4],"SMTP_4XX");
});
test("booking notice worker rejects cross-tenant ciphertext and unsupported renderer before opening SMTP",async()=>{
 for(const options of [{badContact:true},{badRecipient:true},{badRenderer:true}]){const h=harness(options),result=await h.run();assert.equal(result.failed,1);assert.equal(result.retriesScheduled,0);assert.equal(h.state.factories,0);assert.equal(h.state.sends,0);assert.equal(h.state.completions[0]?.[4],options.badContact||("badRecipient" in options&&options.badRecipient)?"CONTACT_CIPHERTEXT_INVALID":"SMTP_TEMPLATE_INVALID");}
});
test("booking notice worker propagates a fenced completion failure without resubmitting and finishes only the current job on shutdown",async()=>{
 const fenced=harness({completionFails:true});await assert.rejects(fenced.run(),(error:unknown)=>typeof error==="object"&&error!==null&&"code" in error&&error.code==="55000");assert.equal(fenced.state.sends,1);assert.equal(fenced.state.claims,1);assert.equal(fenced.state.closes,1);
 const stopped=harness({stopInitially:true});assert.equal((await stopped.run()).attempts,0);assert.equal(stopped.state.queries,0);
 const draining=harness({stopAfterSend:true});assert.equal((await draining.run()).submitted,1);assert.equal(draining.state.claims,1);assert.equal(draining.state.completions.length,1);
});
