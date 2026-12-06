import type {components} from './generated/openapi.js';
import {isUuid} from './uuid.js';
import {requireCommercialTimestamp} from './booking-commercial-source.js';
import {projectBookingCustomerPreviewTerms} from './booking-amendment-customer-preview.js';
type Review=components['schemas']['BookingAmendmentApprovalReviewEnvelope']['data'];
type Rule=components['schemas']['BookingApprovalRule'];
function invalid():never{throw new TypeError('Unsupported amendment approval review.');}
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))return invalid();return value as Record<string,unknown>;}
function id(value:unknown):string{if(!isUuid(value))return invalid();return value;}
function text(value:unknown,max:number,min=1):string{if(typeof value!=='string'||[...value].length<min||[...value].length>max)return invalid();return value;}
function proof(value:unknown):string{if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))return invalid();return value;}
function bool(value:unknown):boolean{if(typeof value!=='boolean')return invalid();return value;}
function integer(value:unknown,min:number,max=Number.MAX_SAFE_INTEGER):number{if(!Number.isSafeInteger(value)||(value as number)<min||(value as number)>max)return invalid();return value as number;}
function amount(value:unknown):number{if(typeof value!=='number'||!Number.isFinite(value)||value<=0)return invalid();return value;}
function rule(value:unknown):Rule{
 const row=object(value),condition=object(row.condition);let projected:Rule['condition'];
 switch(condition.kind){
  case 'always':projected={kind:'always'};break;
  case 'total_at_least':{const currency=text(condition.currency,3,3);if(!/^[A-Z]{3}$/.test(currency))return invalid();projected={kind:'total_at_least',amount:amount(condition.amount),currency};break;}
  case 'discount_at_least':projected={kind:'discount_at_least',amount:amount(condition.amount)};break;
  case 'adjustment_present':{const kind=condition.adjustmentKind;if(kind!==undefined&&(typeof kind!=='string'||!['fee','discount','credit'].includes(kind)))return invalid();projected={kind:'adjustment_present',...(kind===undefined?{}:{adjustmentKind:kind as 'fee'|'discount'|'credit'})};break;}
  default:return invalid();
 }
 if(row.permission!=='booking.approve')return invalid();
 return{code:text(row.code,100),condition:projected,requiredApprovals:integer(row.requiredApprovals,1,10),permission:'booking.approve',separationOfDuties:bool(row.separationOfDuties)};
}
export function projectBookingAmendmentApprovalReview(value:unknown):Review{
 const row=object(value),preview=object(row.customerPreview);
 if(row.historicalOnly!==true||row.effectiveAmendment!==false||preview.purpose!=='booking_amendment'||preview.proposalOnly!==true)return invalid();
 if(!Array.isArray(row.approvalRequirements)||row.approvalRequirements.length>50||!Array.isArray(row.requirements)||row.requirements.length!==row.approvalRequirements.length||!Array.isArray(row.decisions)||row.decisions.length>500)return invalid();
 const reviewingMembershipId=id(row.reviewingMembershipId),canApprove=bool(row.canApprove),isOfferCreator=bool(row.isOfferCreator),isLatestOfferRevision=bool(row.isLatestOfferRevision);
 const state=row.offerRevisionState;if(typeof state!=='string'||!['draft','issued','accepted','rejected','expired','withdrawn'].includes(state))return invalid();
 const approvalRequirements=row.approvalRequirements.map(rule),codes=new Set(approvalRequirements.map(r=>r.code));if(codes.size!==approvalRequirements.length)return invalid();
 const seen=new Set<string>(),actorRules=new Set<string>();
 const decisions:Review['decisions']=row.decisions.map(value=>{
  const decision=object(value),decisionId=id(decision.decisionId),ruleCode=text(decision.ruleCode,100),actorMembershipId=id(decision.actorMembershipId),kind=decision.decision;
  if(seen.has(decisionId)||actorRules.has(actorMembershipId+':'+ruleCode)||!codes.has(ruleCode)||typeof kind!=='string'||!['approved','rejected','returned_for_changes'].includes(kind))return invalid();
  seen.add(decisionId);actorRules.add(actorMembershipId+':'+ruleCode);
  return{decisionId,ruleCode,actorMembershipId,decision:kind as Review['decisions'][number]['decision'],reason:text(decision.reason,2000,3),decidedAt:requireCommercialTimestamp(decision.decidedAt)};
 });
 const requirements:Review['requirements']=row.requirements.map((value,index)=>{
  const item=object(value),requirement=rule(item.requirement);if(JSON.stringify(requirement)!==JSON.stringify(approvalRequirements[index]))return invalid();
  const records=decisions.filter(d=>d.ruleCode===requirement.code),approvedCount=integer(item.approvedCount,0,10),blocked=bool(item.blocked),satisfied=bool(item.satisfied),canDecide=bool(item.canDecide);
  if(approvedCount!==records.filter(d=>d.decision==='approved').length||blocked!==records.some(d=>d.decision!=='approved')||satisfied!==(!blocked&&approvedCount>=requirement.requiredApprovals))return invalid();
  const expected=canApprove&&isLatestOfferRevision&&['issued','accepted'].includes(state)&&!blocked&&approvedCount<requirement.requiredApprovals&&!(requirement.separationOfDuties&&isOfferCreator)&&!records.some(d=>d.actorMembershipId===reviewingMembershipId);
  if(canDecide!==expected)return invalid();
  return{requirement,approvedCount,blocked,satisfied,canDecide};
 });
 if(bool(row.requirementsSatisfied)!==requirements.every(r=>r.satisfied)||bool(row.blocked)!==requirements.some(r=>r.blocked))return invalid();
 const bookingCode=preview.bookingCode===null?null:text(preview.bookingCode,80);
 return{issueId:id(row.issueId),bookingId:id(row.bookingId),requestId:id(row.requestId),sourceVersionId:id(row.sourceVersionId),offerId:id(row.offerId),offerRevisionId:id(row.offerRevisionId),draftRevisionId:id(row.draftRevisionId),approvalPolicyRevisionId:id(row.approvalPolicyRevisionId),reviewingMembershipId,
  offerRevisionNumber:integer(row.offerRevisionNumber,1),evidenceFingerprint:proof(row.evidenceFingerprint),publicFingerprint:proof(row.publicFingerprint),
  customerPreview:{purpose:'booking_amendment',bookingCode,proposalOnly:true,original:projectBookingCustomerPreviewTerms(preview.original),proposal:projectBookingCustomerPreviewTerms(preview.proposal)},
  approvalRequirements,requirements,decisions,requirementsSatisfied:row.requirementsSatisfied as boolean,blocked:row.blocked as boolean,historicalOnly:true,effectiveAmendment:false,
  offerRevisionState:state as Review['offerRevisionState'],isLatestOfferRevision,canApprove,isOfferCreator,...(row.canFulfill===undefined?{}:{canFulfill:bool(row.canFulfill)})};
}
