import type {components} from "./generated/openapi.js";
import {isUuid} from "./uuid.js";
import {requireCommercialDecimal,requireCommercialTimestamp} from "./booking-commercial-source.js";
type Review=components["schemas"]["BookingAmendmentCommercialReviewEnvelope"]["data"];
const ids=["bookingId","requestId","preparationId","sourceVersionId","sourceSnapshotId","sourceOfferRevisionId","sourceDraftRevisionId","draftId","draftRevisionId","offerId","offerRevisionId","priceListRevisionId","cancellationPolicyRevisionId","approvalPolicyRevisionId"] as const;
function invalid():never{throw new TypeError("Unsupported amendment commercial review projection.");}
function record(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))return invalid();return value as Record<string,unknown>;}
function positive(value:unknown):number{if(typeof value!=="number"||!Number.isSafeInteger(value)||value<1)return invalid();return value;}
// PostgreSQL retains microseconds; do not collapse two valid instants into one millisecond.
export function commercialInstantMicros(value:string):bigint{
 const fraction=/\.(\d{1,6})(?:Z|[+-])/.exec(value)?.[1]??"";
 return BigInt(Date.parse(value))*1000n+BigInt(fraction.padEnd(6,"0").slice(3));
}
export function projectBookingAmendmentCommercialReview(value:unknown):Review{
 const row=record(value),price=record(row.priceSummary);
 const identity=Object.fromEntries(ids.map(key=>{const id=row[key];if(!isUuid(id))return invalid();return[key,id];})) as Pick<Review,typeof ids[number]>;
 if(row.bookingCode!==null&&(typeof row.bookingCode!=="string"||!row.bookingCode.trim()||[...row.bookingCode].length>80||/[\p{Cc}\p{Cs}]/u.test(row.bookingCode)))return invalid();
 if(typeof price.currency!=="string"||!/^[A-Z]{3}$/.test(price.currency))return invalid();
 if(typeof row.timezone!=="string"||!row.timezone||row.timezone.length>100||/[\p{Cc}\p{Cs}]/u.test(row.timezone))return invalid();
 if(typeof row.reviewFingerprint!=="string"||!/^[a-f0-9]{64}$/.test(row.reviewFingerprint)||row.advisoryOnly!==true||row.effectiveAmendment!==false)return invalid();
 const requestedStart=requireCommercialTimestamp(row.requestedStart),requestedEnd=requireCommercialTimestamp(row.requestedEnd);
 if(commercialInstantMicros(requestedEnd)<=commercialInstantMicros(requestedStart))return invalid();
 return{...identity,bookingCode:row.bookingCode as string|null,bookingRevision:positive(row.bookingRevision),draftRevisionNumber:positive(row.draftRevisionNumber),offerRevisionNumber:positive(row.offerRevisionNumber),
  priceSummary:{currency:price.currency,subtotal:requireCommercialDecimal(price.subtotal),taxAmount:requireCommercialDecimal(price.taxAmount),totalAmount:requireCommercialDecimal(price.totalAmount)},
  requestedStart,requestedEnd,timezone:row.timezone,validUntil:requireCommercialTimestamp(row.validUntil),reviewFingerprint:row.reviewFingerprint,advisoryOnly:true,effectiveAmendment:false};
}
