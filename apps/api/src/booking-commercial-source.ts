import type {components} from "./generated/openapi.js";
import {isUuid} from "./uuid.js";
type Result=components["schemas"]["BookingCommercialSourceEnvelope"]["data"];
type Source=components["schemas"]["BookingRecordedCommercialSource"];
const invalid=():never=>{throw new TypeError("Unsupported recorded commercial source projection.");};
function record(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))return invalid();return value as Record<string,unknown>;}
function id(value:unknown):string{if(!isUuid(value))return invalid();return value;}
function timestamp(value:unknown):string{
 if(typeof value!=="string")return invalid();
 const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
 if(!match)return invalid();const [year,month,day,hour,minute,second]=match.slice(1).map(Number) as [number,number,number,number,number,number];
 const calendar=new Date(0);calendar.setUTCFullYear(year,month-1,day);calendar.setUTCHours(hour,minute,second,0);
 const instant=new Date(value);
 if(year<1||calendar.getUTCFullYear()!==year||calendar.getUTCMonth()!==month-1||calendar.getUTCDate()!==day||calendar.getUTCHours()!==hour||calendar.getUTCMinutes()!==minute||calendar.getUTCSeconds()!==second||!Number.isFinite(instant.getTime())||instant.getUTCFullYear()<1||instant.getUTCFullYear()>9999)return invalid();
 return value;
}
function decimal(value:unknown):string{if(typeof value!=="string"||value.length>64||!(/^-?[0-9]+([.][0-9]+)?$/).test(value))return invalid();return value;}
function source(value:unknown):Source{
 const row=record(value);if(!((row.versionNumber===1&&row.sourceKind==="initial_snapshot")||(row.versionNumber===2&&row.sourceKind==="amendment_offer")))return invalid();
 if(typeof row.snapshotSha256!=="string"||!(/^[a-f0-9]{64}$/).test(row.snapshotSha256))return invalid();
 let priceSummary:Source["priceSummary"]=null;
 if(row.priceSummary!==null){const price=record(row.priceSummary);if(typeof price.currency!=="string"||!(/^[A-Z]{3}$/).test(price.currency))return invalid();
  priceSummary={currency:price.currency,subtotal:decimal(price.subtotal),taxAmount:decimal(price.taxAmount),totalAmount:decimal(price.totalAmount)};}
 return{versionId:id(row.versionId),...(row.versionNumber===1?{versionNumber:1 as const,sourceKind:"initial_snapshot" as const}:{versionNumber:2 as const,sourceKind:"amendment_offer" as const}),initialSnapshotId:id(row.initialSnapshotId),offerId:id(row.offerId),
  offerRevisionId:id(row.offerRevisionId),draftRevisionId:id(row.draftRevisionId),cancellationPolicyRevisionId:row.cancellationPolicyRevisionId===null?null:id(row.cancellationPolicyRevisionId),
  snapshotSha256:row.snapshotSha256,ledgerRegisteredAt:timestamp(row.ledgerRegisteredAt),confirmationRecordedAt:row.confirmationRecordedAt===null?null:timestamp(row.confirmationRecordedAt),priceSummary};
}
/** Explicit boundary: no arbitrary stored document/PII and no decimal coercion.
 * Only the initial source and the exact supported amendment source are accepted. */
export function projectBookingCommercialSource(value:unknown):Result{
 const row=record(value);
 if(row.bookingCode!==null&&(typeof row.bookingCode!=="string"||!row.bookingCode.trim()||[...row.bookingCode].length>80||/[\p{Cc}\p{Cs}]/u.test(row.bookingCode)))return invalid();
 if(!["confirmed","completed","cancelled","closed"].includes(row.bookingStatus as string)||typeof row.bookingRevision!=="number"||!Number.isSafeInteger(row.bookingRevision)||row.bookingRevision<1)return invalid();
 return{bookingId:id(row.bookingId),bookingCode:row.bookingCode as string|null,bookingStatus:row.bookingStatus as Result["bookingStatus"],
  bookingRevision:row.bookingRevision,currentSource:row.currentSource===null?null:source(row.currentSource)};
}

// Share the existing strict calendar/decimal boundary with commercial review.
export {timestamp as requireCommercialTimestamp,decimal as requireCommercialDecimal};
