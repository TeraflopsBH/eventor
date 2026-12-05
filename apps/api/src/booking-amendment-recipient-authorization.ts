import type {components} from './generated/openapi.js';
import {isUuid} from './uuid.js';
import {requireCommercialTimestamp} from './booking-commercial-source.js';
import {projectBookingAmendmentCommercialReview} from './booking-amendment-commercial-review.js';
type Review=components['schemas']['BookingAmendmentRecipientReviewEnvelope']['data'];
type Receipt=components['schemas']['BookingAmendmentRecipientReceiptEnvelope']['data'];
type Decode=(value:unknown,kind:'email'|'other')=>string|null;
function invalid():never{throw new TypeError('Unsupported amendment recipient projection.');}
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))return invalid();return value as Record<string,unknown>;}
function id(value:unknown):string{if(!isUuid(value))return invalid();return value;}
function proof(value:unknown):string{if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))return invalid();return value;}
function action(value:unknown):'authorize'|'withdraw'{if(value!=='authorize'&&value!=='withdraw')return invalid();return value;}
function text(value:string|null,max:number):string|null{if(value!==null&&(!value.trim()||[...value].length>max||/[\p{Cc}\p{Cs}]/u.test(value)))return invalid();return value;}
function contact(row:Record<string,unknown>,decode:Decode){
 if(typeof row.displayNameCiphertext!=='string'||row.emailCiphertext!==null&&typeof row.emailCiphertext!=='string')return invalid();
 return{displayName:text(decode(row.displayNameCiphertext,'other'),1000),email:text(decode(row.emailCiphertext,'email'),320)};
}
export {contact as projectRecordedBookingContact};
function flags(row:Record<string,unknown>){if(row.linkIssued!==false||row.effectiveAmendment!==false)return invalid();}
export function projectBookingAmendmentRecipientReview(value:unknown,decode:Decode):Review{
 const row=object(value);flags(row);if(row.requiresExplicitAuthorization!==true||!Array.isArray(row.contacts)||row.contacts.length>50)return invalid();
 if(row.nextOffset!==null&&(!Number.isSafeInteger(row.nextOffset)||(row.nextOffset as number)<0||(row.nextOffset as number)>100000))return invalid();
 const reviewContext=projectBookingAmendmentCommercialReview(row.reviewContext),seen=new Set<string>();
 const contacts:Review['contacts']=row.contacts.map(value=>{const c=object(value),contactId=id(c.contactId);if(seen.has(contactId)||typeof c.isPrimary!=='boolean'||typeof c.partyRole!=='string'||!['requester','organizer','contracting_party','payer','billing_contact','authorized_booking_contact'].includes(c.partyRole))return invalid();seen.add(contactId);
  return{contactId,partyRole:c.partyRole as Review['contacts'][number]['partyRole'],isPrimary:c.isPrimary,...contact(c,decode),selectionFingerprint:proof(c.selectionFingerprint)};
 });
 let latestSelection:Review['latestSelection']=null;
 if(row.latestSelection!==null){const latest=object(row.latestSelection),kind=action(latest.action),revision=id(latest.offerRevisionId);if(typeof latest.isCurrent!=='boolean'||latest.isCurrent&&(kind!=='authorize'||revision!==reviewContext.offerRevisionId))return invalid();
  latestSelection={eventId:id(latest.eventId),action:kind,contactId:id(latest.contactId),offerRevisionId:revision,recordedAt:requireCommercialTimestamp(latest.recordedAt),...contact(latest,decode),isCurrent:latest.isCurrent};
 }
 const withdrawalFingerprint=row.withdrawalFingerprint===null?null:proof(row.withdrawalFingerprint);
 if((latestSelection?.action==='authorize')!==(withdrawalFingerprint!==null))return invalid();
 return{reviewContext,contacts,nextOffset:row.nextOffset as number|null,latestSelection,withdrawalFingerprint,requiresExplicitAuthorization:true,linkIssued:false,effectiveAmendment:false};
}
export function projectBookingAmendmentRecipientReceipt(value:unknown):Receipt{
 const row=object(value);flags(row);return{eventId:id(row.eventId),action:action(row.action),contactId:id(row.contactId),offerId:id(row.offerId),offerRevisionId:id(row.offerRevisionId),recordedAt:requireCommercialTimestamp(row.recordedAt),linkIssued:false,effectiveAmendment:false};
}

export function projectBookingAmendmentRecipientHistory(value:unknown,decode:Decode):components['schemas']['BookingAmendmentRecipientHistoryEnvelope']['data']{
 const row=object(value);if(row.historicalOnly!==true||!Array.isArray(row.entries)||row.entries.length>20)return invalid();
 const seen=new Set<string>();
 const entries=row.entries.map(value=>{const event=object(value),eventId=id(event.eventId);
  if(seen.has(eventId)||!Number.isSafeInteger(event.offerRevisionNumber)||(event.offerRevisionNumber as number)<1)return invalid();seen.add(eventId);
  return{eventId,action:action(event.action),contactId:id(event.contactId),offerRevisionId:id(event.offerRevisionId),offerRevisionNumber:event.offerRevisionNumber as number,
   recordedByMembershipId:id(event.recordedByMembershipId),recordedAt:requireCommercialTimestamp(event.recordedAt),...contact(event,decode)};
 });
 const nextBeforeEventId=row.nextBeforeEventId===null?null:id(row.nextBeforeEventId);
 if(nextBeforeEventId!==null&&(entries.length!==20||entries.at(-1)?.eventId!==nextBeforeEventId))return invalid();
 return{offerId:id(row.offerId),bookingId:id(row.bookingId),historicalOnly:true,entries,nextBeforeEventId};
}
