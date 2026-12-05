import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectBookingAmendmentApprovalReview} from '../src/booking-amendment-approval-review.js';
const id='11111111-1111-4111-8111-111111111111',actor='22222222-2222-4222-8222-222222222222';
function fixture(){
 const terms={requestedStart:'2027-01-10T10:00:00Z',requestedEnd:'2027-01-10T12:00:00Z',timezone:'Europe/Sarajevo',taxBasis:'exclusive',lineItems:[],adjustments:[],spaces:[],resources:[],cancellationTerms:null};
 const priceSummary={currency:'BAM',subtotal:'100.00',taxAmount:'0.00',totalAmount:'100.00'},rule={code:'commercial-review',condition:{kind:'always'},requiredApprovals:2,permission:'booking.approve',separationOfDuties:true};
 return{issueId:id,bookingId:id,requestId:id,sourceVersionId:id,offerId:id,offerRevisionId:id,draftRevisionId:id,approvalPolicyRevisionId:id,reviewingMembershipId:actor,
  offerRevisionNumber:2,evidenceFingerprint:'a'.repeat(64),publicFingerprint:'b'.repeat(64),customerPreview:{purpose:'booking_amendment',bookingCode:'SYNTHETIC-APPROVAL',proposalOnly:true,original:{priceSummary,terms},proposal:{priceSummary,terms:{...terms,requestedStart:'2027-01-20T10:00:00Z',requestedEnd:'2027-01-20T12:00:00Z'}}},
  approvalRequirements:[rule],requirements:[{requirement:rule,approvedCount:0,blocked:false,satisfied:false,canDecide:true}],decisions:[],requirementsSatisfied:false,blocked:false,historicalOnly:true,effectiveAmendment:false,offerRevisionState:'issued',isLatestOfferRevision:true,canApprove:true,isOfferCreator:false};
}
test('staff approval projection strips private fields throughout exact terms and rules',()=>{
 const raw=fixture();const result=projectBookingAmendmentApprovalReview({...raw,contactId:'private',token:'private',derivationNonce:'private',customerPreview:{...raw.customerPreview,recipientEmail:'private',original:{...raw.customerPreview.original,terms:{...raw.customerPreview.original.terms,internalReason:'private'}}},approvalRequirements:raw.approvalRequirements.map(rule=>({...rule,private:'private',condition:{...rule.condition,token:'private'}}))});
 assert.deepEqual(result,raw);assert.ok(!JSON.stringify(result).includes('private'));
});
test('staff approval projection recognizes all four existing policy condition types and rejects unknown authority',()=>{
 for(const condition of [{kind:'always'},{kind:'total_at_least',amount:100,currency:'BAM'},{kind:'discount_at_least',amount:10},{kind:'adjustment_present'},{kind:'adjustment_present',adjustmentKind:'credit'}]){
  const raw=fixture(),rule={...raw.approvalRequirements[0]!,condition};const value={...raw,approvalRequirements:[rule],requirements:[{...raw.requirements[0]!,requirement:rule}]};assert.deepEqual(projectBookingAmendmentApprovalReview(value).approvalRequirements[0]?.condition,condition);
 }
 for(const change of [{permission:'booking.override'},{condition:{kind:'future_rule'}},{condition:{kind:'total_at_least',amount:0,currency:'BAM'}},{condition:{kind:'discount_at_least',amount:NaN}},{condition:{kind:'adjustment_present',adjustmentKind:'unsafe'}},{requiredApprovals:11}]){
  const raw=fixture(),rule={...raw.approvalRequirements[0]!,...change};assert.throws(()=>projectBookingAmendmentApprovalReview({...raw,approvalRequirements:[rule],requirements:[{...raw.requirements[0]!,requirement:rule}]}),TypeError);
 }
});
test('staff approval projection rejects action hints inconsistent with role, creator separation or revision state',()=>{
 for(const change of [{canApprove:false},{canApprove:'true'},{isOfferCreator:true},{isLatestOfferRevision:false},{offerRevisionState:'draft'},{offerRevisionState:'expired'},{offerRevisionState:'withdrawn'},{offerRevisionState:'rejected'},{effectiveAmendment:true},{historicalOnly:false}])assert.throws(()=>projectBookingAmendmentApprovalReview({...fixture(),...change}),TypeError);
 const raw=fixture();assert.equal(projectBookingAmendmentApprovalReview({...raw,canApprove:false,requirements:[{...raw.requirements[0]!,canDecide:false}]}).canApprove,false);
});
test('staff approval projection validates exact counts, blocking and own prior decisions',()=>{
 const raw=fixture(),decision={decisionId:id,ruleCode:'commercial-review',actorMembershipId:actor,decision:'approved',reason:'Synthetic reason',decidedAt:'2026-12-05T10:00:00.123456Z'};
 const value={...raw,decisions:[decision],requirements:[{...raw.requirements[0]!,approvedCount:1,canDecide:false}]};assert.equal(projectBookingAmendmentApprovalReview(value).decisions[0]?.decidedAt,decision.decidedAt);
 assert.throws(()=>projectBookingAmendmentApprovalReview({...value,requirements:[{...value.requirements[0]!,canDecide:true}]}),TypeError);
 assert.throws(()=>projectBookingAmendmentApprovalReview({...value,decisions:[decision,decision]}),TypeError);
 assert.throws(()=>projectBookingAmendmentApprovalReview({...value,requirementsSatisfied:true}),TypeError);
 assert.throws(()=>projectBookingAmendmentApprovalReview({...value,decisions:[{...decision,ruleCode:'unknown'}]}),TypeError);
 const rejected={...raw,blocked:true,decisions:[{...decision,decision:'rejected'}],requirements:[{...raw.requirements[0]!,blocked:true,canDecide:false}]};assert.equal(projectBookingAmendmentApprovalReview(rejected).blocked,true);
 assert.throws(()=>projectBookingAmendmentApprovalReview({...rejected,blocked:false}),TypeError);
});
test('staff approval projection rejects malformed evidence identity and mismatched pinned rule sets',()=>{
 const raw=fixture();for(const change of [{issueId:'invalid'},{reviewingMembershipId:'invalid'},{evidenceFingerprint:'unsafe'},{approvalRequirements:[]},{requirements:[]},{requirements:[{...raw.requirements[0]!,requirement:{...raw.approvalRequirements[0]!,code:'changed'}}]}])assert.throws(()=>projectBookingAmendmentApprovalReview({...raw,...change}),TypeError);
});

test('an explicitly pinned policy with no matching requirements is readable without inventing approvals',()=>{
 const raw=fixture();const value={...raw,approvalRequirements:[],requirements:[],requirementsSatisfied:true};const result=projectBookingAmendmentApprovalReview(value);assert.equal(result.requirementsSatisfied,true);assert.equal(result.historicalOnly,true);assert.equal(result.effectiveAmendment,false);assert.deepEqual(result.requirements,[]);
});
