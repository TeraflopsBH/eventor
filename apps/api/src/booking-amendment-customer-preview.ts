import type {components} from './generated/openapi.js';
import {projectBookingAmendmentCommercialReview,commercialInstantMicros} from './booking-amendment-commercial-review.js';
import {requireCommercialDecimal,requireCommercialTimestamp} from './booking-commercial-source.js';
type Preview=components['schemas']['BookingAmendmentCustomerPreviewEnvelope']['data'];
type Terms=components['schemas']['BookingCustomerTerms'];
function invalid():never{throw new TypeError('Unsupported amendment customer preview.');}
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))return invalid();return value as Record<string,unknown>;}
function text(value:unknown,max=1000,multiline=false):string{if(typeof value!=='string'||!value.trim()||[...value].length>max||(multiline?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\p{Cs}]/u:/[\p{Cc}\p{Cs}]/u).test(value))return invalid();return value;}
function nullableText(value:unknown,max:number):string|null{return value===null?null:text(value,max);}
function number(value:unknown):number{if(typeof value!=='number'||!Number.isFinite(value)||value<0)return invalid();return value;}
function array<T>(value:unknown,project:(row:Record<string,unknown>)=>T):T[]{if(!Array.isArray(value)||value.length>1000)return invalid();return value.map(row=>project(object(row)));}
function date(value:unknown):string|null{return value===null?null:requireCommercialTimestamp(value);}
function terms(value:unknown):Terms{
 const row=object(value);if(typeof row.taxBasis!=='string'||!['inclusive','exclusive','not_applicable','to_be_confirmed'].includes(row.taxBasis))return invalid();
 const start=date(row.requestedStart),end=date(row.requestedEnd);
 if(start&&end&&commercialInstantMicros(end)<=commercialInstantMicros(start))return invalid();
 return{requestedStart:start,requestedEnd:end,timezone:nullableText(row.timezone,100),taxBasis:row.taxBasis as Terms['taxBasis'],
 cancellationTerms:row.cancellationTerms===null?null:text(row.cancellationTerms,200000,true),
 lineItems:array(row.lineItems,line=>({label:text(line.label),unit:text(line.unit,100),quantity:number(line.quantity),unitAmount:number(line.unitAmount),lineTotal:number(line.lineTotal)})),
 adjustments:array(row.adjustments,line=>{if(typeof line.kind!=='string'||!['fee','discount','credit'].includes(line.kind))return invalid();return{label:text(line.label),kind:line.kind as Terms['adjustments'][number]['kind'],amount:number(line.amount)};}),
 spaces:array(row.spaces,line=>{const startsAt=requireCommercialTimestamp(line.startsAt),endsAt=requireCommercialTimestamp(line.endsAt);if(commercialInstantMicros(endsAt)<=commercialInstantMicros(startsAt))return invalid();if(line.requestedCapacity!==null&&(!Number.isSafeInteger(line.requestedCapacity)||number(line.requestedCapacity)<0))return invalid();return{code:nullableText(line.code,80),name:nullableText(line.name,1000),blockKind:text(line.blockKind,80),startsAt,endsAt,requestedCapacity:line.requestedCapacity as number|null};}),
 resources:array(row.resources,line=>({label:text(line.label),requestedQuantity:number(line.requestedQuantity)}))};
}
function side(value:unknown):Preview['customerPreview']['original']{
 const row=object(value),price=object(row.priceSummary);if(typeof price.currency!=='string'||!/^[A-Z]{3}$/.test(price.currency))return invalid();
 return{priceSummary:{currency:price.currency,subtotal:requireCommercialDecimal(price.subtotal),taxAmount:requireCommercialDecimal(price.taxAmount),totalAmount:requireCommercialDecimal(price.totalAmount)},terms:terms(row.terms)};
}
export {terms as projectBookingCustomerTerms,side as projectBookingCustomerPreviewTerms};
export function projectBookingAmendmentCustomerPreview(value:unknown):Preview{
 const row=object(value),context=projectBookingAmendmentCommercialReview(row.reviewContext),preview=object(row.customerPreview);
 if(preview.purpose!=='booking_amendment'||preview.proposalOnly!==true||preview.bookingCode!==context.bookingCode||typeof row.reviewFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(row.reviewFingerprint))return invalid();
 const original=side(preview.original),proposal=side(preview.proposal);
 if(JSON.stringify(proposal.priceSummary)!==JSON.stringify(context.priceSummary)||proposal.terms.timezone!==context.timezone||!proposal.terms.requestedStart||!proposal.terms.requestedEnd
  ||commercialInstantMicros(proposal.terms.requestedStart)!==commercialInstantMicros(context.requestedStart)||commercialInstantMicros(proposal.terms.requestedEnd)!==commercialInstantMicros(context.requestedEnd))return invalid();
 return{reviewContext:context,customerPreview:{purpose:'booking_amendment',bookingCode:context.bookingCode,proposalOnly:true,original,proposal},reviewFingerprint:row.reviewFingerprint};
}
