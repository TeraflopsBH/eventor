import type {Pool,PoolClient,QueryResultRow} from 'pg';
import {decryptContactValue} from './contact-crypto.js';
import {decryptDeliveryCredentials} from './delivery-credentials-crypto.js';
import {classifySmtpFailure,createSmtpTransport,type SmtpSettings,type SmtpTransportFactory} from './smtp-transport.js';
import {deriveStaffEnrollmentToken,enrollmentPublicBase,normalizeEnrollmentEmail,renderStaffEnrollmentEmail,staffEnrollmentFailureIsUncertain,type StaffEnrollmentEmailFacts} from './staff-email-enrollment.js';
interface TenantRow extends QueryResultRow{organization_id:string}
interface Job extends QueryResultRow{invitation_id:string;attempt_id:string;recipient_ciphertext:Buffer;credentials_ciphertext:Buffer|null;smtp_settings:SmtpSettings;message_facts:StaffEnrollmentEmailFacts}
export interface StaffEnrollmentEmailTotals{tenantsVisited:number;attempts:number;submitted:number;failed:number;uncertain:number;retriesScheduled:number}
async function inTenant<T>(pool:Pool,org:string,operation:(client:PoolClient)=>Promise<T>):Promise<T>{
 const client=await pool.connect();
 try{await client.query('BEGIN');await client.query("SELECT set_config('app.organization_id',$1,true)",[org]);const result=await operation(client);await client.query('COMMIT');return result;}
 catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
}
/** Purpose-specific adapter in the existing notification worker, never a new daemon. */
export async function processPendingStaffEnrollmentEmails(pool:Pool,contactKey:Buffer,deliveryKey:Buffer,publicBase:string,
 batchSize=20,maxTenants=100,factory:SmtpTransportFactory=createSmtpTransport,shouldStop:()=>boolean=()=>false):Promise<StaffEnrollmentEmailTotals>{
 if(contactKey.length!==32||deliveryKey.length!==32)throw new TypeError('Enrollment email requires separate 32-byte keys');
 if(!Number.isInteger(batchSize)||batchSize<1||batchSize>100||!Number.isInteger(maxTenants)||maxTenants<1||maxTenants>1000)throw new RangeError('Invalid enrollment email batch limits');
 const canonicalBase=enrollmentPublicBase(publicBase),totals:StaffEnrollmentEmailTotals={tenantsVisited:0,attempts:0,submitted:0,failed:0,uncertain:0,retriesScheduled:0};
 if(shouldStop())return totals;
 const tenants=await pool.query<TenantRow>('SELECT organization_id FROM eogp.discover_pending_staff_enrollment_email_tenants()');
 for(const tenant of tenants.rows.slice(0,maxTenants)){
  if(shouldStop())break;totals.tenantsVisited++;
  for(let index=0;index<batchSize&&!shouldStop();index++){
   const job=await inTenant(pool,tenant.organization_id,async client=>(await client.query<Job>('SELECT * FROM eogp.claim_staff_enrollment_email($1::uuid)',[tenant.organization_id])).rows[0]);
   if(!job)break;
   let outcome:'submitted'|'failed'|'uncertain'='failed',failure:string|null=null,started=false;
   let transport:ReturnType<SmtpTransportFactory>|undefined;
   let stage:'contact'|'template'|'credentials'|'authority'|'smtp'='contact';
   try{
    const destination=normalizeEnrollmentEmail(decryptContactValue(job.recipient_ciphertext,contactKey,{organizationId:tenant.organization_id,contactKind:'email'}));
    stage='template';
    if(job.message_facts.publicAppBaseUrl!==canonicalBase){failure='PUBLIC_ADDRESS_CHANGED';throw new TypeError('Enrollment public address changed');}
    const token=deriveStaffEnrollmentToken(contactKey,job.message_facts);
    let message:{subject:string;text:string};
    try{message=renderStaffEnrollmentEmail(job.message_facts,token);}catch(error){failure='PROOF_KEY_CHANGED';throw error;}
    stage='credentials';
    const credentials=job.credentials_ciphertext?decryptDeliveryCredentials(job.credentials_ciphertext,deliveryKey,{organizationId:tenant.organization_id,channel:'email'}):null;
    stage='authority';
    await inTenant(pool,tenant.organization_id,client=>client.query('SELECT eogp.assert_staff_enrollment_email_submission($1::uuid,$2::uuid,$3::uuid)',[tenant.organization_id,job.invitation_id,job.attempt_id]));
    if(shouldStop()){failure='ENROLLMENT_UNAVAILABLE';throw new Error('Worker stopping before submission');}
    stage='smtp';transport=factory(job.smtp_settings,credentials);started=true;
    const result=await transport.sendMail({to:destination,subject:message.subject,text:message.text});
    if(!Array.isArray(result.accepted)||!result.accepted.some(value=>typeof value==='string'&&value.toLowerCase()===destination)){outcome='uncertain';failure='SMTP_UNKNOWN';}
    else outcome='submitted';
    // Never retain a provider response/reference: it may echo the proof.
   }catch(error){
    outcome=started&&staffEnrollmentFailureIsUncertain(error,true)?'uncertain':'failed';
    failure??=stage==='contact'?'CONTACT_CIPHERTEXT_INVALID':stage==='template'?'SMTP_TEMPLATE_INVALID':stage==='credentials'?'DELIVERY_CREDENTIALS_INVALID':stage==='authority'?'ENROLLMENT_UNAVAILABLE':classifySmtpFailure(error).code;
   }finally{try{transport?.close();}catch{/* Preserve the recorded submission outcome. */}}
   const result=await inTenant(pool,tenant.organization_id,async client=>(await client.query<{result:{retryScheduled:boolean;outcome:'submitted'|'failed'|'uncertain'}}>(
    'SELECT eogp.complete_staff_enrollment_email($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text) AS result',[tenant.organization_id,job.invitation_id,job.attempt_id,outcome,failure])).rows[0]?.result);
   const recorded=result?.outcome??outcome;
   totals.attempts++;if(recorded==='submitted')totals.submitted++;else if(recorded==='uncertain')totals.uncertain++;else totals.failed++;
   if(result?.retryScheduled)totals.retriesScheduled++;
  }
 }
 return totals;
}
