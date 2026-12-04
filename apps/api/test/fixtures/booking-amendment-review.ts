// Synthetic metadata with privacy canaries for API boundary regression tests.
export const org="10000000-0000-0000-0000-00000000000a";export const actor="30000000-0000-0000-0000-00000000000a";export const offer="23000000-0000-4000-8000-00000000000a";
export function amendmentReviewRaw(){return{bookingId:org,bookingCode:"SYNTHETIC-REVIEW",bookingRevision:1,requestId:org,preparationId:org,sourceVersionId:org,sourceSnapshotId:org,sourceOfferRevisionId:org,sourceDraftRevisionId:org,
 draftId:org,draftRevisionId:org,draftRevisionNumber:3,offerId:offer,offerRevisionId:org,offerRevisionNumber:2,priceListRevisionId:org,cancellationPolicyRevisionId:org,approvalPolicyRevisionId:org,
 priceSummary:{currency:"EUR",subtotal:"9007199254740993.01",taxAmount:"0.00",totalAmount:"9007199254740993.01",privateCanary:"PRIVATE-REVIEW-CANARY"},
 requestedStart:"2027-02-21T12:30:00.123456+00:00",requestedEnd:"2027-02-21T14:30:00+00:00",timezone:"Europe/Sarajevo",validUntil:"2027-01-01T00:00:00Z",reviewFingerprint:"a".repeat(64),advisoryOnly:true,effectiveAmendment:false,
 sourceData:{privateAnswers:"PRIVATE-REVIEW-CANARY"},privateExplanation:"PRIVATE-REVIEW-CANARY"};}
