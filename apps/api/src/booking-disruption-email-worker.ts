import type {Pool,PoolClient,QueryResultRow} from "pg";
import {decryptContactValue} from "./contact-crypto.js";
import {decryptDeliveryCredentials} from "./delivery-credentials-crypto.js";
import {classifySmtpFailure,createSmtpTransport,type SmtpSettings,type SmtpTransportFactory} from "./smtp-transport.js";
import {bookingDisruptionFailureIsUncertain,renderBookingDisruptionEmail,validateBookingDisruptionRecipient,type BookingDisruptionEmailFacts} from "./booking-disruption-email.js";

interface TenantRow extends QueryResultRow {organization_id:string}
interface JobRow extends QueryResultRow {delivery_id:string;attempt_id:string;recipient_ciphertext:Buffer;credentials_ciphertext:Buffer|null;smtp_settings:SmtpSettings;message_facts:BookingDisruptionEmailFacts}
interface CompletionRow extends QueryResultRow {result:{retryScheduled:boolean}}
export interface BookingDisruptionEmailTotals {tenantsVisited:number;attempts:number;submitted:number;failed:number;uncertain:number;retriesScheduled:number}

async function inTenant<T>(pool:Pool,organizationId:string,operation:(client:PoolClient)=>Promise<T>):Promise<T>{
 const client=await pool.connect();
 try{await client.query("BEGIN");await client.query("SELECT set_config('app.organization_id',$1,true)",[organizationId]);const result=await operation(client);await client.query("COMMIT");return result;}
 catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}finally{client.release();}
}
export async function processPendingBookingDisruptionEmails(
 pool:Pool,contactKey:Buffer,deliveryKey:Buffer,batchSize=20,maxTenants=100,
 factory:SmtpTransportFactory=createSmtpTransport,shouldStop:()=>boolean=()=>false,
):Promise<BookingDisruptionEmailTotals>{
 if(!Buffer.isBuffer(contactKey)||contactKey.length!==32||!Buffer.isBuffer(deliveryKey)||deliveryKey.length!==32)throw new TypeError("Notice delivery requires separate 32-byte contact and delivery-credential keys.");
 if(!Number.isInteger(batchSize)||batchSize<1||batchSize>100||!Number.isInteger(maxTenants)||maxTenants<1||maxTenants>1000)throw new RangeError("Invalid notice delivery batch limits.");
 const totals:BookingDisruptionEmailTotals={tenantsVisited:0,attempts:0,submitted:0,failed:0,uncertain:0,retriesScheduled:0};
 if(shouldStop())return totals;
 const tenants=await pool.query<TenantRow>("SELECT organization_id FROM eogp.discover_pending_booking_disruption_email_tenants()");
 for(const tenant of tenants.rows.slice(0,maxTenants)){
  if(shouldStop())break;totals.tenantsVisited++;
  for(let index=0;index<batchSize&&!shouldStop();index++){
   const job=await inTenant(pool,tenant.organization_id,async client=>(await client.query<JobRow>("SELECT * FROM eogp.claim_booking_disruption_email($1::uuid)",[tenant.organization_id])).rows[0]);
   if(!job)break;
   let outcome:"sent"|"failed"|"uncertain"="failed",failureCode:string|null=null,reference:string|null=null,submissionStarted=false;
   let transport:ReturnType<SmtpTransportFactory>|null=null;
   let stage:"contact"|"template"|"credentials"|"smtp"="contact";
   try{
    const destination=validateBookingDisruptionRecipient(decryptContactValue(job.recipient_ciphertext,contactKey,{organizationId:tenant.organization_id,contactKind:"email"}));
    stage="template";const message=renderBookingDisruptionEmail(job.message_facts);
    stage="credentials";const credentials=job.credentials_ciphertext?decryptDeliveryCredentials(job.credentials_ciphertext,deliveryKey,{organizationId:tenant.organization_id,channel:"email"}):null;
    stage="smtp";transport=factory(job.smtp_settings,credentials);submissionStarted=true;
    const sent=await transport.sendMail({to:destination,subject:message.subject,text:message.text});
    if(!Array.isArray(sent.accepted)||!sent.accepted.some(address=>typeof address==="string"&&address.toLowerCase()===destination.toLowerCase())){
     outcome="uncertain";failureCode="SMTP_UNKNOWN";
    }else{
     outcome="sent";
     if(typeof sent.messageId==="string"&&sent.messageId.length<=998&&!/[\p{Cc}\p{Cs}]/u.test(sent.messageId))reference=sent.messageId||null;
    }
   }catch(error){
    const classification=classifySmtpFailure(error);
    outcome=submissionStarted&&bookingDisruptionFailureIsUncertain(error,true)?"uncertain":"failed";
    failureCode=stage==="contact"?"CONTACT_CIPHERTEXT_INVALID":stage==="template"?"SMTP_TEMPLATE_INVALID":stage==="credentials"?"DELIVERY_CREDENTIALS_INVALID":classification.code;
   }finally{try{transport?.close();}catch{/* Preserve submission evidence. */}}
   const result=await inTenant(pool,tenant.organization_id,async client=>(await client.query<CompletionRow>(
    "SELECT eogp.complete_booking_disruption_email($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text) AS result",
    [tenant.organization_id,job.delivery_id,job.attempt_id,outcome,failureCode,reference],
   )).rows[0]?.result);
   totals.attempts++;if(outcome==="sent")totals.submitted++;else if(outcome==="uncertain")totals.uncertain++;else totals.failed++;
   if(result?.retryScheduled)totals.retriesScheduled++;
  }
 }
 return totals;
}
