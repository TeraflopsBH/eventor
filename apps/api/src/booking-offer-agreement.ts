import type {components} from './generated/openapi.js';
import {isUuid} from './uuid.js';
import {commercialInstantMicros} from './booking-amendment-commercial-review.js';
import {projectBookingCustomerTerms,projectBookingCustomerPreviewTerms} from './booking-amendment-customer-preview.js';
import {requireCommercialTimestamp} from './booking-commercial-source.js';

type PublicOffer=components['schemas']['PublicBookingOfferEnvelope']['data'];
function invalid():never{throw new TypeError('Unsupported amendment customer agreement projection.');}
function record(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))return invalid();return value as Record<string,unknown>;}
function amount(value:unknown):number{if(typeof value!=='number'||!Number.isFinite(value)||value<0)return invalid();return value;}

// Explicit allowlist for the new amendment response. The shared customer terms
// projector preserves historical labels and excludes internal/private fields.
export function projectBookingOfferAgreement(value:unknown):PublicOffer{
 const row=record(value),context=record(row.amendmentContext);
 if(!isUuid(row.offerId)||(row.customerLocale!=='en'&&row.customerLocale!=='bs-BA')||row.status!=='issued'
  ||!Number.isSafeInteger(row.revisionNumber)||(row.revisionNumber as number)<1
  ||typeof row.currency!=='string'||!/^[A-Z]{3}$/.test(row.currency))return invalid();
 if(context.purpose!=='booking_amendment'||context.effectiveAmendment!==false
  ||typeof context.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(context.fingerprint))return invalid();
 if(context.bookingCode!==null&&(typeof context.bookingCode!=='string'||!context.bookingCode.trim()||[...context.bookingCode].length>80||/[\p{Cc}\p{Cs}]/u.test(context.bookingCode)))return invalid();
 const terms=projectBookingCustomerTerms(row.terms),original=projectBookingCustomerPreviewTerms(context.original),proposal=projectBookingCustomerPreviewTerms(context.proposal);
 const subtotal=amount(row.subtotal),taxAmount=amount(row.taxAmount),totalAmount=amount(row.totalAmount),validUntil=requireCommercialTimestamp(row.validUntil);
 if(JSON.stringify(terms)!==JSON.stringify(proposal.terms)||proposal.priceSummary.currency!==row.currency
  ||Number(proposal.priceSummary.subtotal)!==subtotal||Number(proposal.priceSummary.taxAmount)!==taxAmount||Number(proposal.priceSummary.totalAmount)!==totalAmount
  ||!terms.requestedStart||commercialInstantMicros(validUntil)>commercialInstantMicros(terms.requestedStart))return invalid();
 return{offerId:row.offerId,customerLocale:row.customerLocale as PublicOffer['customerLocale'],status:'issued',revisionNumber:row.revisionNumber as number,
  currency:row.currency,subtotal,taxAmount,totalAmount,validUntil,terms,
  amendmentContext:{purpose:'booking_amendment',fingerprint:context.fingerprint,bookingCode:context.bookingCode as string|null,original,proposal,effectiveAmendment:false}};
}
