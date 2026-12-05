import type {components} from './generated/openapi.js';
import {isUuid} from './uuid.js';
import {requireCommercialTimestamp} from './booking-commercial-source.js';
import {commercialInstantMicros} from './booking-amendment-commercial-review.js';
import {projectBookingAmendmentCustomerPreview} from './booking-amendment-customer-preview.js';
import {projectBookingAmendmentCapacityReview} from './booking-amendment-capacity-review.js';
import {projectRecordedBookingContact} from './booking-amendment-recipient-authorization.js';

type Review=components['schemas']['BookingAmendmentIssueReviewEnvelope']['data'];
type Issues=components['schemas']['BookingAmendmentOfferIssuesEnvelope']['data'];
type Receipt=Omit<components['schemas']['BookingAmendmentIssueEnvelope']['data'],'acceptanceToken'>;
type Revoke=components['schemas']['BookingAmendmentIssueRevocationEnvelope']['data'];
type Decode=(value:unknown,kind:'email'|'other')=>string|null;
export class BookingAmendmentIssueContactUnavailable extends Error{}
function invalid():never{throw new TypeError('Unsupported amendment issue projection.');}
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))return invalid();return value as Record<string,unknown>;}
function id(value:unknown):string{if(!isUuid(value))return invalid();return value;}
function proof(value:unknown):string{if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))return invalid();return value;}
function positive(value:unknown):number{if(!Number.isSafeInteger(value)||(value as number)<1)return invalid();return value as number;}
function locale(value:unknown):'en'|'bs-BA'{if(value!=='en'&&value!=='bs-BA')return invalid();return value;}
function recipient(value:unknown,decode:Decode,retained=false){
 const row=object(value),eventId=id(row.eventId),contactId=id(row.contactId);
 try{return{eventId,contactId,...projectRecordedBookingContact(row,decode)};}
 catch(error){if(!retained)throw error;return{eventId,contactId,displayName:null,email:null};}
}
export function projectBookingAmendmentIssueReview(value:unknown,decode:Decode):Review{
 const row=object(value);if(row.capabilityIssued!==false||row.effectiveAmendment!==false)return invalid();
 const preview=projectBookingAmendmentCustomerPreview({reviewContext:row.reviewContext,customerPreview:row.customerPreview,reviewFingerprint:row.reviewFingerprint});
 const capacityReview=projectBookingAmendmentCapacityReview(row.capacityReview),selected=object(row.recipient),contact=recipient(selected,decode);
 if(capacityReview.reviewContext.reviewFingerprint!==preview.reviewContext.reviewFingerprint)return invalid();
 if(contact.displayName===null)throw new BookingAmendmentIssueContactUnavailable('The recorded amendment recipient cannot currently be read.');
 return{reviewContext:preview.reviewContext,customerPreview:preview.customerPreview,capacityReview,
  recipient:{...contact,recordedByMembershipId:id(selected.recordedByMembershipId),recordedAt:requireCommercialTimestamp(selected.recordedAt)},
  issueFingerprint:proof(row.reviewFingerprint),capabilityIssued:false,effectiveAmendment:false};
}
export function projectBookingAmendmentIssueReceipt(value:unknown):Receipt{
 const row=object(value);if(row.state!=='issued'||row.publicAccessEnabled!==true||row.effectiveAmendment!==false)return invalid();
 const validUntil=requireCommercialTimestamp(row.validUntil),expiresAt=requireCommercialTimestamp(row.expiresAt);
 if(commercialInstantMicros(expiresAt)>commercialInstantMicros(validUntil))return invalid();
 return{offerId:id(row.offerId),offerRevisionId:id(row.offerRevisionId),revisionNumber:positive(row.revisionNumber),state:'issued',validUntil,
  capabilityId:id(row.capabilityId),issueId:id(row.issueId),bookingId:id(row.bookingId),expiresAt,customerLocale:locale(row.customerLocale),publicFingerprint:proof(row.publicFingerprint),effectiveAmendment:false,publicAccessEnabled:true};
}
export function projectBookingAmendmentIssueRevocation(value:unknown):Revoke{
 const row=object(value);if(row.effectiveAmendment!==false)return invalid();
 return{issueId:id(row.issueId),offerId:id(row.offerId),bookingId:id(row.bookingId),revokedAt:requireCommercialTimestamp(row.revokedAt),effectiveAmendment:false};
}
export function projectBookingAmendmentOfferIssues(value:unknown,decode:Decode):Issues{
 const row=object(value);if(row.historicalOnly!==true||!Array.isArray(row.entries)||row.entries.length>20)return invalid();
 const seen=new Set<string>();let previous=Infinity;
 const entries:Issues['entries']=row.entries.map(value=>{
  const issue=object(value),issueId=id(issue.issueId),number=positive(issue.offerRevisionNumber);
  if(seen.has(issueId)||number>=previous||typeof issue.canRequestLink!=='boolean'||typeof issue.publicAccessEnabled!=='boolean'||typeof issue.offerState!=='string'||!['draft','issued','accepted','rejected','expired','withdrawn'].includes(issue.offerState)
   ||(issue.useCount!==0&&issue.useCount!==1))return invalid();
  if(issue.canRequestLink&&(!issue.publicAccessEnabled||issue.revokedAt!==null||issue.useCount!==0))return invalid();
  seen.add(issueId);previous=number;
  const issuedAt=requireCommercialTimestamp(issue.issuedAt),expiresAt=requireCommercialTimestamp(issue.expiresAt),revokedAt=issue.revokedAt===null?null:requireCommercialTimestamp(issue.revokedAt);
  if(commercialInstantMicros(expiresAt)<=commercialInstantMicros(issuedAt))return invalid();
  let customerDecision:Issues['entries'][number]['customerDecision']=null;
  if(issue.customerDecision!==null){
   const decision=object(issue.customerDecision);
   if(!issue.publicAccessEnabled||issue.useCount!==1||revokedAt===null||typeof decision.decision!=='string'||!['accepted','rejected','expired'].includes(decision.decision))return invalid();
   customerDecision={decisionHistoryId:id(decision.decisionHistoryId),decision:decision.decision as 'accepted'|'rejected'|'expired',decidedAt:requireCommercialTimestamp(decision.decidedAt),displayedLocale:locale(decision.displayedLocale)};
  }
  return{issueId,offerRevisionId:id(issue.offerRevisionId),offerRevisionNumber:number,offerState:issue.offerState as Issues['entries'][number]['offerState'],publicAccessEnabled:issue.publicAccessEnabled,canRequestLink:issue.canRequestLink,
   issuedAt,expiresAt,revokedAt,useCount:issue.useCount as number,customerLocale:locale(issue.customerLocale),recipient:recipient(issue.recipient,decode,true),customerDecision};
 });
 const nextBeforeIssueId=row.nextBeforeIssueId===null?null:id(row.nextBeforeIssueId);
 if(nextBeforeIssueId!==null&&(entries.length!==20||entries.at(-1)?.issueId!==nextBeforeIssueId))return invalid();
 return{offerId:id(row.offerId),bookingId:id(row.bookingId),historicalOnly:true,entries,nextBeforeIssueId};
}

export function projectBookingAmendmentIssueReference(value:unknown):components['schemas']['BookingAmendmentIssueReferenceEnvelope']['data']{
 const row=object(value);if(typeof row.canManageIssues!=='boolean')return invalid();
 let offer:null|{offerId:string;offerRevisionId:string;offerState:'prepared'|'issued'|'accepted'|'rejected'|'expired'|'withdrawn'}=null;
 if(row.offer!==null){
  const current=object(row.offer);
  if(!row.canManageIssues||typeof current.offerState!=='string'||!['prepared','issued','accepted','rejected','expired','withdrawn'].includes(current.offerState))return invalid();
  offer={offerId:id(current.offerId),offerRevisionId:id(current.offerRevisionId),offerState:current.offerState as NonNullable<typeof offer>['offerState']};
 }
 return{bookingId:id(row.bookingId),requestId:id(row.requestId),canManageIssues:row.canManageIssues,offer};
}
