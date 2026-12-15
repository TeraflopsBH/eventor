import type { components } from './generated/openapi.js';
import argon2 from 'argon2';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import {encryptContactValue} from './contact-crypto.js';
import {isUuid} from './uuid.js';
import {projectStaffInvitation,staffInvitationRecipientEmail,staffInvitationRecipientFingerprint} from './staff-invitations.js';
import {deriveStaffEnrollmentToken,enrollmentHmac,enrollmentNonce,enrollmentPublicBase,hashStaffEnrollmentToken,normalizeEnrollmentEmail,
 projectEnrollmentAcceptance,projectEnrollmentReview,staffEnrollmentTokenPattern,validateEnrollmentCredentials} from './staff-email-enrollment.js';

type ErrorFactory=(status:number,code:string,title:string)=>Error;
type IssueBody=components['schemas']['StaffEnrollmentIssue'];
type ProofBody=components['schemas']['StaffEnrollmentProof'];
type AcceptBody=components['schemas']['StaffEnrollmentAccept'];
type RegisterBody=components['schemas']['StaffEnrollmentRegistration'];
const uuidPattern='^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$';
const proofProperties={enrollmentToken:{type:'string',pattern:staffEnrollmentTokenPattern}};
const acceptanceProperties={...proofProperties,reviewFingerprint:{type:'string',pattern:'^[a-f0-9]{64}$'},acceptanceConfirmed:{type:'boolean',const:true}};
const acceptanceRequired=['enrollmentToken','reviewFingerprint','acceptanceConfirmed'];
const nonceHeaders={type:'object',required:['idempotency-key'],properties:{'idempotency-key':{type:'string',minLength:8,maxLength:200}}};
export function registerStaffEnrollmentRoutes(server:FastifyInstance,deps:ApiDependencies,fail:ErrorFactory):void{
 function key():Buffer{if(deps.contactEncryptionKey?.length!==32)throw fail(503,'STAFF_ENROLLMENT_UNAVAILABLE','Email enrollment is not configured.');return deps.contactEncryptionKey;}
 function principal(request:FastifyRequest,org?:string):StaffPrincipal{
  const p=request.staffPrincipal;
  if(!p||!p.sessionId||!isUuid(p.sessionId))throw fail(401,'UNAUTHENTICATED','Sign in again.');
  if(org&&org.toLowerCase()!==p.organizationId.toLowerCase())throw fail(403,'FORBIDDEN','This workspace is unavailable.');return p;
 }
 function nonce(request:FastifyRequest,purpose:string):string{
  const raw=request.headers['idempotency-key'];
  if(typeof raw!=='string'||raw.length<8||raw.length>200||/[\p{Cc}\p{Cs}]/u.test(raw))throw fail(400,'IDEMPOTENCY_KEY_REQUIRED','A valid submission key is required.');
  return enrollmentNonce(purpose,raw);
 }
 function translatedError(error:unknown):Error{
  const e=error as {code?:string;status?:number;constraint?:string};if(typeof e.status==='number')return error as Error;
  if(e.code==='P2561'||e.code==='23505')return fail(409,'STAFF_ENROLLMENT_SIGN_IN_REQUIRED','Use your existing account to sign in, or contact the installation administrator. Existing credentials were not changed.');
  if(e.code==='42501'||e.code==='P0002')return fail(403,'STAFF_ENROLLMENT_UNAVAILABLE','This enrollment is unavailable. If a previous submission may have completed, try signing in.');
  if(e.code==='P2501')return fail(409,'STAFF_ENROLLMENT_REVIEW_CHANGED','Reload and review this invitation again.');
  if(e.code==='55000')return fail(409,'STAFF_ENROLLMENT_CHANGED','This enrollment or its delivery setup changed. Reload its current state.');
  if(e.code==='22023')return fail(422,'DOMAIN_VALIDATION_FAILED','Check the enrollment details.');
  server.log.error({databaseCode: typeof e.code==='string'&&/^[A-Z0-9]{5}$/.test(e.code)?e.code:'UNCLASSIFIED', constraint:typeof e.constraint==='string'&&/^[a-z_0-9]{1,100}$/.test(e.constraint)?e.constraint:undefined},'Staff enrollment transaction failed');
  return fail(500,'STAFF_ENROLLMENT_FAILED','The enrollment request could not be completed. Retry the same submission if its result is uncertain.');
 }
 async function transaction<T>(p:StaffPrincipal|null,operation:(client:PoolClient)=>Promise<T>):Promise<T>{
  const client=await deps.pool.connect();
  try{await client.query('BEGIN');
   if(p)await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
   const result=await operation(client);await client.query('COMMIT');return result;
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw translatedError(error);}finally{client.release();}
 }
 async function call(p:StaffPrincipal|null,sql:string,args:unknown[]):Promise<unknown>{return transaction(p,async c=>(await c.query<{result:unknown}>(sql,args)).rows[0]?.result);}
 async function attempt(request:FastifyRequest,proofHash:string):Promise<void>{
  const allowed=await call(null,'SELECT eogp.reserve_staff_enrollment_attempt($1::text) AS result',[enrollmentHmac(key(),'client-attempt',request.ip)]);
  if(allowed!==true)throw fail(429,'STAFF_ENROLLMENT_RATE_LIMITED','Too many enrollment requests. Try again in a minute.');
  const proofAllowed=await call(null,'SELECT eogp.reserve_staff_enrollment_attempt($1::text) AS result',[enrollmentHmac(key(),'proof-attempt',proofHash)]);
  if(proofAllowed!==true)throw fail(429,'STAFF_ENROLLMENT_RATE_LIMITED','Too many enrollment requests. Try again in a minute.');
 }
 async function publicGuard(request:FastifyRequest):Promise<void>{
  if(!deps.verifyLoginOrigin?.(request))throw fail(403,'ORIGIN_REJECTED','The request origin could not be verified.');
 }
 const metadata=(value:unknown,org:string)=>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw fail(500,'STAFF_ENROLLMENT_PROJECTION_INVALID','Enrollment state could not be read.');
  const raw=value as Record<string,unknown>;
  if(!['queued','sending','submitted','failed','uncertain','cancelled'].includes(String(raw.deliveryStatus))||!Number.isInteger(raw.attemptCount)||Number(raw.attemptCount)<0||Number(raw.attemptCount)>5
   ||!['en','bs-BA'].includes(String(raw.locale))||(raw.lastFailureCode!==null&&(typeof raw.lastFailureCode!=='string'||! /^[A-Z_0-9]{1,60}$/.test(raw.lastFailureCode))))throw fail(500,'STAFF_ENROLLMENT_PROJECTION_INVALID','Enrollment delivery state could not be read.');
  return {...projectStaffInvitation(raw,org),locale:raw.locale as 'en'|'bs-BA',deliveryStatus:raw.deliveryStatus as string,attemptCount:raw.attemptCount as number,lastFailureCode:raw.lastFailureCode as string|null};
 };
 server.addHook('preValidation',async request=>{
  const path=request.url.split('?')[0]??'';
  const issue=/^\/organizations\/[^/]+\/staff-enrollments$/.test(path);
  const review=path==='/public/staff-enrollments/review';
  const registration=path==='/public/staff-enrollments/register';
  const acceptance=path==='/staff-enrollments/accept';
  if(request.method!=='POST'||!(issue||review||registration||acceptance))return;
  const raw=request.body;
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw fail(400,'VALIDATION_FAILED','Enrollment input must be an object.');
  const body=raw as Record<string,unknown>;
  const allowed=issue?['recipientEmail','expiresAt','locale','deliveryConfigRevisionId','replacesInvitationId','emailDeliveryConfirmed']:review?['enrollmentToken']:registration?[...acceptanceRequired,'displayName','password']:acceptanceRequired;
  if(Object.keys(body).some(name=>!allowed.includes(name))||(!review&&body[issue?'emailDeliveryConfirmed':'acceptanceConfirmed']!==true)
    ||Object.entries(body).some(([name,value])=>!['emailDeliveryConfirmed','acceptanceConfirmed','replacesInvitationId'].includes(name)&&typeof value!=='string'))throw fail(400,'VALIDATION_FAILED','Unsupported enrollment fields or missing explicit confirmation.');
 });
 const path='/organizations/:organizationId/staff-enrollments';
 const params={type:'object',additionalProperties:false,required:['organizationId'],properties:{organizationId:{type:'string',pattern:uuidPattern}}};
 server.addHook('onSend',async(request,reply,payload)=>{
  const pathname=request.url.split('?')[0]??'';
  if(pathname.includes('/staff-enrollments'))reply.header('cache-control','no-store, private').header('referrer-policy','no-referrer');
  return payload;
 });
 server.get<{Params:{organizationId:string};Querystring:{offset?:number}}>(path,{schema:{params,querystring:{type:'object',additionalProperties:false,properties:{offset:{type:'integer',minimum:0,maximum:100000}}}}},async request=>{
  const p=principal(request,request.params.organizationId);
  const raw=await call(p,'SELECT eogp.read_staff_email_enrollments($1::uuid,$2::uuid,$3::uuid,$4::integer) AS result',[p.organizationId,p.membershipId,p.sessionId,request.query.offset??0]) as Record<string,unknown>;
  if(!raw||!Array.isArray(raw.invitations)||raw.invitations.length>50||(raw.nextOffset!==null&&(!Number.isInteger(raw.nextOffset)||Number(raw.nextOffset)<0||Number(raw.nextOffset)>100000))||typeof raw.deliveryEnabled!=='boolean'
   ||(raw.deliveryConfigRevisionId!==null&&(typeof raw.deliveryConfigRevisionId!=='string'||!isUuid(raw.deliveryConfigRevisionId))))throw fail(500,'STAFF_ENROLLMENT_PROJECTION_INVALID','Enrollment list could not be read.');
  let publicAddressConfigured=false;try{publicAddressConfigured=Boolean(deps.publicAppBaseUrl&&enrollmentPublicBase(deps.publicAppBaseUrl));}catch{/* Other workflows remain available. */}
  return {data:{organizationId:p.organizationId,deliveryEnabled:raw.deliveryEnabled,deliveryConfigRevisionId:raw.deliveryConfigRevisionId,publicAddressConfigured,nextOffset:raw.nextOffset,
   invitations:raw.invitations.map(value=>({...metadata(value,p.organizationId),recipientEmail:staffInvitationRecipientEmail(value,p.organizationId,key())}))}};
 });
 server.post<{Params:{organizationId:string};Body:IssueBody}>(path,{schema:{params,headers:nonceHeaders,body:{type:'object',additionalProperties:false,
  required:['recipientEmail','expiresAt','locale','deliveryConfigRevisionId','emailDeliveryConfirmed'],properties:{recipientEmail:{type:'string',format:'email',maxLength:254},expiresAt:{type:'string',format:'date-time'},locale:{type:'string',enum:['en','bs-BA']},deliveryConfigRevisionId:{type:'string',pattern:uuidPattern},replacesInvitationId:{type:['string','null'],pattern:uuidPattern},emailDeliveryConfirmed:{type:'boolean',const:true}}}}},async(request,reply)=>{
  const p=principal(request,request.params.organizationId),issueNonce=nonce(request,'issuance-nonce');
  let email:string,base:string,expires:string;
  try{email=normalizeEnrollmentEmail(request.body.recipientEmail);expires=new Date(request.body.expiresAt).toISOString();}
  catch{throw fail(422,'DOMAIN_VALIDATION_FAILED','Enter a valid recipient email and expiry.');}
  try{base=enrollmentPublicBase(deps.publicAppBaseUrl??'');}catch{throw fail(503,'STAFF_ENROLLMENT_PUBLIC_ADDRESS_REQUIRED','Configure the public HTTPS application address before emailing staff invitations.');}
  const fp=staffInvitationRecipientFingerprint(key(),p.organizationId,email),replaces=request.body.replacesInvitationId?.toLowerCase()??null;
  const token=deriveStaffEnrollmentToken(key(),{...p,nonce:issueNonce,expiresAt:expires,recipientFingerprint:fp,replacesInvitationId:replaces});
  const raw=await call(p,'SELECT eogp.queue_staff_email_enrollment($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::bytea,$8::text,$9::timestamptz,$10::uuid,$11::text,$12::text,$13::uuid) AS result',
   [p.organizationId,p.membershipId,p.sessionId,hashStaffEnrollmentToken(token),issueNonce,fp,encryptContactValue(email,key(),{organizationId:p.organizationId,contactKind:'email'}),email,expires,replaces,request.body.locale,base,request.body.deliveryConfigRevisionId]);
  // Idempotency lives in the owning nonce, never in a generic raw-proof response cache.
  return reply.code(200).send({data:metadata(raw,p.organizationId)});
 });
 server.post<{Body:ProofBody}>('/public/staff-enrollments/review',{preHandler:publicGuard,schema:{body:{type:'object',additionalProperties:false,required:['enrollmentToken'],properties:proofProperties}}},async request=>{
  const hash=hashStaffEnrollmentToken(request.body.enrollmentToken)!;await attempt(request,hash);
  const raw=await call(null,'SELECT eogp.review_staff_email_enrollment($1::text) AS result',[hash]);
  return {data:projectEnrollmentReview(raw,key())};
 });
 async function accept(request:FastifyRequest<{Body:RegisterBody|AcceptBody}>,p:StaffPrincipal|null):Promise<unknown>{
  const body=request.body,hash=hashStaffEnrollmentToken(body.enrollmentToken)!,acceptNonce=nonce(request,p?'existing-acceptance-nonce':'registration-nonce');
  await attempt(request,hash);
  const material=projectEnrollmentReview(await call(null,'SELECT eogp.read_staff_enrollment_registration_material($1::text) AS result',[hash]),key());
  let display:string|null=null,passwordHash:string|null=null;
  if(!p){
   const credentials=body as RegisterBody;
   try{display=validateEnrollmentCredentials(credentials.displayName,credentials.password);}catch{throw fail(422,'DOMAIN_VALIDATION_FAILED','Use a display name and a password of 12–1024 UTF-8 bytes.');}
   passwordHash=await argon2.hash(credentials.password,{type:argon2.argon2id});
  }
  const intent=enrollmentHmac(key(),p?'existing-acceptance-intent':'registration-intent',[hash,body.reviewFingerprint,acceptNonce,p?.userId??null,display,p?null:(body as RegisterBody).password]);
  const raw=await call(p,'SELECT eogp.accept_staff_email_enrollment($1::text,$2::text,$3::text,$4::text,$5::text,$6::text,$7::text,$8::uuid,$9::uuid,$10::uuid) AS result',
   [hash,body.reviewFingerprint,acceptNonce,intent,material.recipientEmail,display,passwordHash,p?.organizationId??null,p?.membershipId??null,p?.sessionId??null]);
  return {data:projectEnrollmentAcceptance(raw)};
 }
 server.post<{Body:RegisterBody}>('/public/staff-enrollments/register',{preHandler:publicGuard,schema:{headers:nonceHeaders,body:{type:'object',additionalProperties:false,
  required:[...acceptanceRequired,'displayName','password'],properties:{...acceptanceProperties,displayName:{type:'string',minLength:1,maxLength:250},password:{type:'string',minLength:12,maxLength:1024}}}}},request=>accept(request,null));
 server.post<{Body:AcceptBody}>('/staff-enrollments/accept',{schema:{headers:nonceHeaders,body:{type:'object',additionalProperties:false,required:acceptanceRequired,properties:acceptanceProperties}}},request=>accept(request,principal(request)));
}
