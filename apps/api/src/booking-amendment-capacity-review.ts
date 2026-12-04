import type {components} from './generated/openapi.js';
import {projectBookingAmendmentCommercialReview} from './booking-amendment-commercial-review.js';
type Review=components['schemas']['BookingAmendmentCapacityReviewEnvelope']['data'];
export function projectBookingAmendmentCapacityReview(value:unknown):Review{
 function invalid():never{throw new TypeError('Unsupported amendment capacity review.');}
 if(!value||typeof value!=='object'||Array.isArray(value))return invalid();const row=value as Record<string,unknown>;
 if(typeof row.supported!=='boolean'||row.advisoryOnly!==true||row.createsHold!==false||typeof row.reviewFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(row.reviewFingerprint)||!Array.isArray(row.reasonCodes))return invalid();
 if(row.supported?(typeof row.available!=='boolean'||row.reasonCodes.length!==0):(row.available!==null||row.reasonCodes.length!==1||row.reasonCodes[0]!=='proposal_plan_changed'))return invalid();
 return{reviewContext:projectBookingAmendmentCommercialReview(row.reviewContext),supported:row.supported,available:row.available as boolean|null,reasonCodes:row.supported?[]:['proposal_plan_changed'],reviewFingerprint:row.reviewFingerprint,advisoryOnly:true,createsHold:false};
}
