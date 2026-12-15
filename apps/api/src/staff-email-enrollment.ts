import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {isUuid} from './uuid.js';
import {staffInvitationRecipientEmail,type StaffInvitationTokenContext} from './staff-invitations.js';

export const staffEnrollmentTokenPattern='^evse1_[A-Za-z0-9_-]{43}$';
const tokenPattern=new RegExp(staffEnrollmentTokenPattern);
const digestPattern=/^[a-f0-9]{64}$/;
export function enrollmentDigest(value:string):string{return createHash('sha256').update(value,'utf8').digest('hex');}
// Request identity survives key rotation; changed proof meaning must conflict.
export function enrollmentNonce(purpose:string,value:string):string{return enrollmentDigest(JSON.stringify(['eventor:staff-email-enrollment-nonce:v1',purpose,value]));}
function key32(key:Buffer):void{if(!Buffer.isBuffer(key)||key.length!==32)throw new TypeError('Enrollment requires a 32-byte key');}
export function enrollmentHmac(key:Buffer,purpose:string,value:unknown):string{
 key32(key);return createHmac('sha256',key).update(JSON.stringify(['eventor:staff-email-enrollment:v1',purpose,value]),'utf8').digest('hex');
}
export function hashStaffEnrollmentToken(value:unknown):string|null{return typeof value==='string'&&tokenPattern.test(value)?enrollmentDigest(value):null;}
export function normalizeEnrollmentEmail(value:string):string{
 const email=value.trim().toLowerCase();
 if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||/[\p{Cc}\p{Cs}\s<>(),;:\[\]"\\]/u.test(email))throw new TypeError('Invalid enrollment email');
 return email;
}
export function validateEnrollmentCredentials(displayName:string,password:string):string{
 const display=displayName.trim();const bytes=Buffer.byteLength(password,'utf8');
 if(!display||display.length>250||/[\p{Cc}\p{Cs}]/u.test(display)||bytes<12||bytes>1024||!password.trim()||/[\r\n\0]/u.test(password))throw new TypeError('Use a display name and a password of 12–1024 UTF-8 bytes');
 return display;
}
export function enrollmentPublicBase(value:string):string{
 const url=new URL(value);
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw new TypeError('Enrollment needs a public HTTPS application address');
 return url.toString().replace(/\/+$/,'');
}
export function deriveStaffEnrollmentToken(key:Buffer,context:StaffInvitationTokenContext):string{
 if(!isUuid(context.organizationId)||!isUuid(context.membershipId)||!digestPattern.test(context.recipientFingerprint)
  ||context.nonce.length<8||context.nonce.length>200||/[\p{Cc}\p{Cs}]/u.test(context.nonce)
  ||(context.replacesInvitationId!==null&&!isUuid(context.replacesInvitationId))||!Number.isFinite(Date.parse(context.expiresAt)))throw new TypeError('Invalid enrollment proof context');
 const meaning=[context.organizationId.toLowerCase(),context.membershipId.toLowerCase(),context.nonce,new Date(context.expiresAt).toISOString(),context.recipientFingerprint,context.replacesInvitationId?.toLowerCase()??null];
 return 'evse1_'+Buffer.from(enrollmentHmac(key,'email-control-proof',meaning),'hex').toString('base64url');
}
export function assertEnrollmentTokenBinding(token:string,hash:string):void{
 const actual=hashStaffEnrollmentToken(token);
 if(!actual||!digestPattern.test(hash)||!timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(hash,'hex')))throw new TypeError('Enrollment proof key changed');
}
export interface StaffEnrollmentReview{
 organizationId:string;invitationId:string;organizationName:string;recipientEmail:string;expiresAt:string;locale:'en'|'bs-BA';reviewFingerprint:string;
}
const record=(value:unknown):Record<string,unknown>=>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new TypeError('Invalid enrollment projection');return value as Record<string,unknown>;
};
function uuid(value:unknown):string{if(typeof value!=='string'||!isUuid(value))throw new TypeError('Invalid enrollment identity');return value.toLowerCase();}
function date(value:unknown):string{if(typeof value!=='string'||!Number.isFinite(Date.parse(value)))throw new TypeError('Invalid enrollment date');return new Date(value).toISOString();}
export function projectEnrollmentReview(value:unknown,key:Buffer):StaffEnrollmentReview{
 const raw=record(value),organizationId=uuid(raw.organizationId);
 const recipientEmail=normalizeEnrollmentEmail(staffInvitationRecipientEmail(raw,organizationId,key));
 if(raw.recipientIdentitySha256!==enrollmentDigest(recipientEmail)||typeof raw.organizationName!=='string'||!raw.organizationName.trim()
  ||typeof raw.reviewFingerprint!=='string'||!digestPattern.test(raw.reviewFingerprint)||(raw.locale!=='en'&&raw.locale!=='bs-BA'))throw new TypeError('Invalid enrollment review');
 return {organizationId,invitationId:uuid(raw.invitationId),organizationName:raw.organizationName,recipientEmail,expiresAt:date(raw.expiresAt),locale:raw.locale,reviewFingerprint:raw.reviewFingerprint};
}
export interface StaffEnrollmentAcceptance{invitationId:string;organizationId:string;organizationName:string;membershipId:string;acceptedAt:string;createdAccount:boolean}
export function projectEnrollmentAcceptance(value:unknown):StaffEnrollmentAcceptance{
 const raw=record(value);
 if(typeof raw.organizationName!=='string'||!raw.organizationName.trim()||typeof raw.createdAccount!=='boolean')throw new TypeError('Invalid enrollment receipt');
 return {invitationId:uuid(raw.invitationId),organizationId:uuid(raw.organizationId),organizationName:raw.organizationName,membershipId:uuid(raw.membershipId),acceptedAt:date(raw.acceptedAt),createdAccount:raw.createdAccount};
}
export interface StaffEnrollmentEmailFacts extends StaffInvitationTokenContext{locale:'en'|'bs-BA';organizationName:string;publicAppBaseUrl:string;tokenSha256:string}
export function renderStaffEnrollmentEmail(facts:StaffEnrollmentEmailFacts,token:string):{subject:string;text:string}{
 assertEnrollmentTokenBinding(token,facts.tokenSha256);
 if(!['en','bs-BA'].includes(facts.locale)||typeof facts.organizationName!=='string'||!facts.organizationName.trim()||facts.organizationName.length>250||/[\p{Cc}\p{Cs}]/u.test(facts.organizationName))throw new TypeError('Invalid enrollment message');
 const base=enrollmentPublicBase(facts.publicAppBaseUrl),link=new URL(base+'/staff-enrollments');link.hash='token='+token;
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(facts.expiresAt)).map(x=>[x.type,x.value]));
 const bs=facts.locale==='bs-BA',deadline=bs?`${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute} UTC`:`${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} UTC`;
 return bs?{subject:`Poziv za radni prostor: ${facts.organizationName}`,text:`Pozvani ste u organizaciju ${facts.organizationName}.\n\nPregledajte poziv i kreirajte vlastitu lozinku ili se prijavite postojećim računom:\n${link.toString()}\n\nRok: ${deadline}\nPrihvatanje ne dodjeljuje radne ovlasti. Ne dijelite ovaj privatni link. Ako niste očekivali poziv, zanemarite ga.`}
 :{subject:`Workspace invitation: ${facts.organizationName}`,text:`You have been invited to ${facts.organizationName}.\n\nReview the invitation and choose your own password, or sign in with your existing account:\n${link.toString()}\n\nExpires: ${deadline}\nAcceptance grants no operational roles. Keep this private link to yourself. If you did not expect this invitation, ignore it.`};
}

/** A generic connection/timeout phase does not prove that SMTP DATA was unsent.
 * Retry only definite nonconnection or an explicit SMTP rejection. */
export function staffEnrollmentFailureIsUncertain(error:unknown,started:boolean):boolean{
 if(!started)return false;
 const value=error&&typeof error==='object'?error as {code?:unknown;responseCode?:unknown}:{};
 if(typeof value.responseCode==='number'&&value.responseCode>=400&&value.responseCode<=599)return false;
 return !(typeof value.code==='string'&&['ECONNREFUSED','EHOSTUNREACH','ENETUNREACH','ENOTFOUND','EAI_AGAIN'].includes(value.code));
}
