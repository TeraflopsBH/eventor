import type {components} from './generated/openapi.js';
import {isUuid} from './uuid.js';
import {requireCommercialTimestamp} from './booking-commercial-source.js';
import {projectBookingCustomerPreviewTerms} from './booking-amendment-customer-preview.js';
type Receipt=components['schemas']['BookingAmendmentFulfillmentReceipt'];
type Review=components['schemas']['BookingAmendmentFulfillmentReviewEnvelope']['data'];
function invalid():never{throw new TypeError('Unsupported amendment fulfillment projection.');}
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))return invalid();return value as Record<string,unknown>;}
function id(value:unknown):string{if(!isUuid(value))return invalid();return value;}
function integer(value:unknown):number{if(!Number.isSafeInteger(value)||(value as number)<1)return invalid();return value as number;}
function bool(value:unknown):boolean{if(typeof value!=='boolean')return invalid();return value;}
function proof(value:unknown):string{if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))return invalid();return value;}
export function projectBookingAmendmentFulfillmentReceipt(value:unknown):Receipt{
 const r=object(value);if(r.sourceVersionNumber!==2||r.effectiveAmendment!==true)return invalid();
 return{bookingId:id(r.bookingId),issueId:id(r.issueId),effectId:id(r.effectId),sourceVersionId:id(r.sourceVersionId),sourceVersionNumber:2,bookingRevision:integer(r.bookingRevision),appliedAt:requireCommercialTimestamp(r.appliedAt),effectiveAmendment:true};
}
const reasons=new Set(['commercial_evidence_incomplete','current_source_requires_review','future_dates_required','proposal_plan_changed','accepted_current_proposal_required','replacement_unavailable']);
export function projectBookingAmendmentFulfillmentReview(value:unknown):Review{
 const r=object(value),p=object(r.customerPreview);
 if(p.purpose!=='booking_amendment'||p.proposalOnly!==true||r.createsHold!==false)return invalid();
 if(p.bookingCode!==null&&(typeof p.bookingCode!=='string'||!p.bookingCode.trim()||[...p.bookingCode].length>80||/[\p{Cc}\p{Cs}]/u.test(p.bookingCode)))return invalid();
 if(!Array.isArray(r.reasonCodes)||r.reasonCodes.length>6||new Set(r.reasonCodes).size!==r.reasonCodes.length||r.reasonCodes.some(v=>typeof v!=='string'||!reasons.has(v)))return invalid();
 const receipt=r.appliedReceipt===null?null:projectBookingAmendmentFulfillmentReceipt(r.appliedReceipt),canApply=bool(r.canApply),available=bool(r.available),bookingId=id(r.bookingId),issueId=id(r.issueId);
 if(receipt&&(receipt.bookingId!==bookingId||receipt.issueId!==issueId||canApply))return invalid();
 const fingerprint=r.reviewFingerprint===null?null:proof(r.reviewFingerprint);
 if(canApply&&(!available||receipt||!fingerprint||r.reasonCodes.length>0)||!receipt&&!fingerprint)return invalid();
 return{bookingId,offerId:id(r.offerId),issueId,offerRevisionId:id(r.offerRevisionId),bookingRevision:integer(r.bookingRevision),canApply,available,reasonCodes:r.reasonCodes as Review['reasonCodes'],reviewFingerprint:fingerprint,appliedReceipt:receipt,reviewedAt:requireCommercialTimestamp(r.reviewedAt),createsHold:false,
  customerPreview:{purpose:'booking_amendment',proposalOnly:true,bookingCode:p.bookingCode as string|null,original:projectBookingCustomerPreviewTerms(p.original),proposal:projectBookingCustomerPreviewTerms(p.proposal)}};
}
