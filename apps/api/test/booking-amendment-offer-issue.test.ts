import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectBookingAmendmentIssueReference,projectBookingAmendmentIssueReceipt,projectBookingAmendmentOfferIssues} from '../src/booking-amendment-offer-issue.js';
const id='11111111-1111-4111-8111-111111111111';
const receipt={offerId:id,offerRevisionId:id,revisionNumber:2,state:'issued',validUntil:'2027-01-01T10:00:00.123456Z',capabilityId:id,issueId:id,bookingId:id,expiresAt:'2027-01-01T10:00:00.123456Z',customerLocale:'bs-BA',publicFingerprint:'a'.repeat(64),effectiveAmendment:false,publicAccessEnabled:true};
const entry={issueId:id,offerRevisionId:id,offerRevisionNumber:2,offerState:'issued',publicAccessEnabled:true,canRequestLink:true,issuedAt:'2026-12-01T10:00:00Z',expiresAt:receipt.expiresAt,revokedAt:null,useCount:0,customerLocale:'bs-BA',recipient:{eventId:id,contactId:id,displayNameCiphertext:'private',emailCiphertext:'private'},customerDecision:null};
const history={offerId:id,bookingId:id,historicalOnly:true,entries:[entry],nextBeforeIssueId:null};
test('customer issue receipt strips credentials and derivation material; rejects private or inconsistent receipts',()=>{
 assert.deepEqual(projectBookingAmendmentIssueReceipt({...receipt,acceptanceToken:'private',derivationNonce:'private',reviewFingerprint:'private'}),receipt);
 for(const change of [{publicAccessEnabled:false},{effectiveAmendment:true},{revisionNumber:0},{expiresAt:'2027-01-01T10:00:00.123457Z'},{customerLocale:'invalid'}])assert.throws(()=>projectBookingAmendmentIssueReceipt({...receipt,...change}),TypeError);
});
test('retained status strips secrets and preserves readable metadata when contact decryption fails',()=>{
 const value=projectBookingAmendmentOfferIssues({...history,token:'private',entries:[{...entry,derivationNonce:'private',token_sha256:'private'}]},()=>{throw new Error('unavailable');});
 assert.deepEqual(value.entries[0]?.recipient,{eventId:id,contactId:id,displayName:null,email:null});
 assert.equal(value.entries[0]?.canRequestLink,true);assert.ok(!JSON.stringify(value).includes('private'));
});
test('retained status rejects invented link authority, duplicate revisions and private customer decisions',()=>{
 for(const change of [{publicAccessEnabled:false},{revokedAt:entry.issuedAt},{useCount:1},{canRequestLink:'true'}])assert.throws(()=>projectBookingAmendmentOfferIssues({...history,entries:[{...entry,...change}]},()=>null),TypeError);
 assert.throws(()=>projectBookingAmendmentOfferIssues({...history,entries:[entry,entry]},()=>null),TypeError);
 assert.throws(()=>projectBookingAmendmentOfferIssues({...history,entries:[{...entry,publicAccessEnabled:false,canRequestLink:false,useCount:1,revokedAt:entry.issuedAt,customerDecision:{decisionHistoryId:id,decision:'accepted',decidedAt:entry.issuedAt,displayedLocale:'en'}}]},()=>null),TypeError);
});

test('retained locator exposes only offer identity/lifecycle and never grants draft or issue authority',()=>{
 const value={bookingId:id,requestId:id,canManageIssues:true,offer:{offerId:id,offerRevisionId:id,offerState:'issued'}};
 assert.deepEqual(projectBookingAmendmentIssueReference({...value,draftId:'private',offer:{...value.offer,values:'private'}}),value);
 assert.deepEqual(projectBookingAmendmentIssueReference({...value,canManageIssues:false,offer:null}),{...value,canManageIssues:false,offer:null});
 for(const change of [{canManageIssues:'true'},{canManageIssues:false},{offer:{...value.offer,offerState:'unknown'}},{bookingId:'invalid'}])assert.throws(()=>projectBookingAmendmentIssueReference({...value,...change}),TypeError);
});
