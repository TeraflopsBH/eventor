import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectBookingOfferAgreement} from '../src/booking-offer-agreement.js';

function fixture(){
 const original={requestedStart:'2027-01-10T10:00:00.123456Z',requestedEnd:'2027-01-10T12:00:00.123456Z',timezone:'Europe/Sarajevo',taxBasis:'exclusive',lineItems:[],adjustments:[],spaces:[],resources:[],cancellationTerms:null};
 const proposal={...original,requestedStart:'2027-01-20T10:00:00.123456Z',requestedEnd:'2027-01-20T12:00:00.123456Z'};
 const priceSummary={currency:'BAM',subtotal:'10.00',taxAmount:'0.00',totalAmount:'10.00'};
 return{offerId:'11111111-1111-4111-8111-111111111111',customerLocale:'bs-BA',status:'issued',revisionNumber:2,currency:'BAM',subtotal:10,taxAmount:0,totalAmount:10,
  validUntil:'2027-01-09T10:00:00.123456Z',terms:proposal,
  amendmentContext:{purpose:'booking_amendment',fingerprint:'a'.repeat(64),bookingCode:'SYNTHETIC-AGREEMENT',original:{priceSummary,terms:original},proposal:{priceSummary,terms:proposal},effectiveAmendment:false}};
}
test('amendment customer projection retains exact original/proposed terms and strips private fields at every level',()=>{
 const raw=fixture();
 const result=projectBookingOfferAgreement({...raw,recipientEmail:'private@example.invalid',reviewFingerprint:'b'.repeat(64),amendmentContext:{...raw.amendmentContext,contactId:'private',proposal:{...raw.amendmentContext.proposal,terms:{...raw.terms,internalReason:'private'}}}});
 assert.deepEqual(result,raw);assert.equal(result.customerLocale,'bs-BA');assert.match(result.terms.requestedStart!,/123456Z$/);
});
test('amendment customer projection rejects inconsistent terms, money, identity, action and deadlines',()=>{
 const raw=fixture();
 for(const broken of[
  {...raw,offerId:'invalid'}, {...raw,status:'expired'}, {...raw,revisionNumber:0}, {...raw,totalAmount:11}, {...raw,totalAmount:NaN},
  {...raw,validUntil:'2027-02-01T10:00:00Z'}, {...raw,terms:raw.amendmentContext.original.terms},
  {...raw,amendmentContext:{...raw.amendmentContext,effectiveAmendment:true}},
  {...raw,amendmentContext:{...raw.amendmentContext,purpose:'ordinary_offer'}},
  {...raw,amendmentContext:{...raw.amendmentContext,fingerprint:'not a proof'}},
  {...raw,amendmentContext:{...raw.amendmentContext,bookingCode:'unsafe\ncode'}},
 ])assert.throws(()=>projectBookingOfferAgreement(broken),TypeError);
});
