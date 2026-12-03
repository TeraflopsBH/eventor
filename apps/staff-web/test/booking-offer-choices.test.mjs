import assert from 'node:assert/strict';
import test from 'node:test';
import {computed,ref} from 'vue';
import {ApiError} from '../src/api.ts';
import {useBookingOffers} from '../src/features/booking-offers/useBookingOffers.ts';
import {publishedRevisionChoices,useBookingOfferChoices} from '../src/features/booking-offers/useBookingOfferChoices.ts';
const revision=(revisionId,state='published',revisionNumber=1)=>({revisionId,state,revisionNumber,currency:'USD',taxBasis:'exclusive'});
const catalogues=[{name:'Synthetic price list',code:'SYNTHETIC',status:'active',latestRevisionId:'draft2',revisions:[revision('published1'),revision('draft2','draft',2),revision('old0','retired',0)]},{name:'Retired parent',code:'RETIRED',status:'retired',revisions:[revision('retired-parent-published')]}];
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
test('named choices use actual published revisions rather than the newest draft or retired catalogue',()=>{
 const copy=structuredClone(catalogues);const choices=publishedRevisionChoices(catalogues);assert.deepEqual(choices,[{...catalogues[0].revisions[0],name:'Synthetic price list',code:'SYNTHETIC'}]);assert.deepEqual(catalogues,copy);
});
test('commercial choices load atomically and are cleared on scope changes and failed refresh',async()=>{
 const identity=ref('org-a:actor-a:draft-a');let fail=false;
 const read=async()=>{if(fail)throw new Error('Synthetic permission denial');return{data:catalogues};};
 const state=useBookingOfferChoices({getBookingPriceLists:read,getBookingCancellationPolicies:read,getBookingApprovalPolicies:read},computed(()=>identity.value));
 assert.equal(state.loaded.value,false);assert.deepEqual(state.prices.value,[]);assert.equal(await state.load(),true);assert.equal(state.loaded.value,true);
 assert.deepEqual(state.prices.value,[{revisionId:'published1',revisionNumber:1,name:'Synthetic price list',code:'SYNTHETIC',currency:'USD',taxBasis:'exclusive'}]);assert.equal(state.cancellations.value.length,1);assert.equal(state.approvals.value.length,1);
 fail=true;await assert.rejects(state.load(),/Synthetic permission denial/);assert.equal(state.loaded.value,false);assert.equal(state.busy.value,false);for(const key of ['prices','cancellations','approvals'])assert.deepEqual(state[key].value,[]);
 fail=false;await state.load();identity.value='org-b:actor-b:draft-b';assert.equal(state.loaded.value,false);assert.deepEqual(state.prices.value,[]);
});
test('late catalogue replies or denials cannot repopulate another organization or draft',async()=>{
 for(const failure of [false,true]){
  const identity=ref('org-a:actor-a:draft-a'),pending=deferred();const read=()=>pending.promise;
  const state=useBookingOfferChoices({getBookingPriceLists:read,getBookingCancellationPolicies:read,getBookingApprovalPolicies:read},computed(()=>identity.value));
  const result=state.load();assert.equal(state.busy.value,true);identity.value='org-b:actor-b:draft-b';assert.equal(state.busy.value,false);
  if(failure)pending.reject(new Error('Old private error'));else pending.resolve({data:catalogues});
  assert.equal(await result,false);assert.equal(state.loaded.value,false);for(const key of ['prices','cancellations','approvals'])assert.deepEqual(state[key].value,[]);
 }
});

test('explicit named selections supply canonical revision IDs and the selected price currency/tax treatment',async()=>{
 const id='11111111-1111-4111-8111-111111111111',price='22222222-2222-4222-8222-222222222222',cancellation='33333333-3333-4333-8333-333333333333',approval='44444444-4444-4444-8444-444444444444';
 const previous=globalThis.window;globalThis.window={confirm:()=>true};let captured;
 const read=revisionId=>async()=>({data:[{name:'Synthetic named choice',code:'SYNTHETIC',status:'active',revisions:[revision(revisionId)]}]});
 const client={getBookingPriceLists:read(price),getBookingCancellationPolicies:read(cancellation),getBookingApprovalPolicies:read(approval),createBookingOffer:async(draftRevisionId,body)=>{captured={draftRevisionId,body};throw new ApiError('Synthetic denial after payload capture',403,'FORBIDDEN');}};
 const state=useBookingOffers({api:client,busy:ref(false),pageError:ref(''),pageNotice:ref(''),principal:ref({organizationId:id,membershipId:id}),bookingDraftDetail:ref({draftId:id,status:'draft',currentRevisionNumber:1,currentRevision:{revisionId:id}}),clearMessages(){},showError(){},refreshBookingDraft:async()=>{},refreshInquiryDetail:async()=>{},translate:key=>key});
 try{
  await state.saveBookingOfferRevision();assert.equal(captured,undefined,'cannot save before loading the published choices');
  await state.loadBookingOfferChoices();assert.equal(state.bookingOfferCreateForm.priceListRevisionId,'','loading does not choose a price or policy');
  Object.assign(state.bookingOfferCreateForm,{priceListRevisionId:price,cancellationPolicyRevisionId:cancellation,approvalPolicyRevisionId:approval});state.selectBookingOfferPrice();
  assert.equal(state.bookingOfferCreateForm.currency,'USD');assert.equal(state.bookingOfferCreateForm.taxBasis,'exclusive');
  state.bookingOfferValidUntil.value=new Date(Date.now()+86400000).toISOString().slice(0,16);state.bookingOfferTaxAmount.value='0';state.bookingOfferInternalReason.value='Synthetic explicit pricing review';state.bookingOfferLineItemsJson.value='[{"itemCode":"SYNTHETIC","quantity":1}]';
  await state.saveBookingOfferRevision();assert.equal(captured.draftRevisionId,id);assert.equal(captured.body.priceListRevisionId,price);assert.equal(captured.body.cancellationPolicyRevisionId,cancellation);assert.equal(captured.body.approvalPolicyRevisionId,approval);assert.equal(captured.body.currency,'USD');assert.equal(captured.body.taxBasis,'exclusive');assert.deepEqual(captured.body.lineItems,[{itemCode:'SYNTHETIC',quantity:1}]);assert.equal(state.catalogueChoices.loaded.value,false);assert.deepEqual(state.catalogueChoices.prices.value,[]);
 }finally{globalThis.window=previous;state.reset();}
});

test('an unreadable catalogue cannot leave a partially populated selection',async()=>{
 const read=async()=>({data:catalogues});const state=useBookingOfferChoices({getBookingPriceLists:read,getBookingCancellationPolicies:async()=>({data:null}),getBookingApprovalPolicies:read},computed(()=>'synthetic-context'));
 await assert.rejects(state.load());assert.equal(state.loaded.value,false);assert.equal(state.busy.value,false);for(const key of ['prices','cancellations','approvals'])assert.deepEqual(state[key].value,[]);
});
