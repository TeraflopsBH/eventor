<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError,type BookingCommercialSource,type BookingAmendmentCommercialReview as BoundCommercialReview,type BookingAmendmentCustomerPreview,type BookingAmendmentCapacityReview} from "../../api";
import BookingAmendmentRecipientAuthorization from "./BookingAmendmentRecipientAuthorization.vue";
import BookingAmendmentRecipientHistory from "./BookingAmendmentRecipientHistory.vue";
import BookingAmendmentAgreement from './BookingAmendmentAgreement.vue';
import BookingAmendmentCommercialReview from "./BookingAmendmentCommercialReview.vue";
import {formatApiError} from "../../i18n/api-errors";
import {useBookingOffers} from "../booking-offers/useBookingOffers";
import CommercialBookingWorkspaceView from "../booking-drafts/CommercialBookingWorkspaceView.vue";
import {useBookingDraft} from "../booking-drafts/useBookingDraft";
import BookingDraftEditor from "../booking-drafts/BookingDraftEditor.vue";
const props=defineProps<{organizationId:string;bookingId:string;requestId:string;draftId:string;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];denied:[failure:ApiError];closed:[]}>();
const {t}=useI18n();
const recipientVersion=ref(0);
const busy=ref(false),pageError=ref(""),pageNotice=ref(""),accessProven=ref(false),heading=ref<HTMLElement|null>(null);
let active=true,refreshingAfterCommercialFailure=false;
const commercialVisible=ref(false),commercialError=ref("");
const recordedSource=ref<BookingCommercialSource|null>(null),sourceLoading=ref(false),sourceError=ref("");
let sourceRead=0,reviewRead=0,capacityRead=0;
const capacityReview=ref<BookingAmendmentCapacityReview|null>(null),capacityLoading=ref(false),capacityError=ref("");
const customerPreview=ref<BookingAmendmentCustomerPreview["customerPreview"]|null>(null);
const boundReview=ref<BoundCommercialReview|null>(null),reviewLoading=ref(false),reviewError=ref("");
async function assertBinding(){const proof=await api.readBookingAmendmentPreparation(props.bookingId,props.requestId);if(proof.data.existingDraft?.draftId!==props.draftId)throw new ApiError(t("bookingAmendment.stale"),409,"BOOKING_AMENDMENT_SOURCE_UNAVAILABLE");}
async function offerReference(){const result=await api.getBookingDraftOfferReference(props.draftId);await assertBinding();if(result.data.draftId!==props.draftId)throw new ApiError(t("bookingAmendment.stale"),409,"BOOKING_AMENDMENT_SOURCE_UNAVAILABLE");return result.data;}
const scopedApi={...api,getBookingDraft:async(draftId:string)=>{
 const result=await api.getBookingDraft(draftId);
 const proof=await api.readBookingAmendmentPreparation(props.bookingId,props.requestId);
 if(proof.data.existingDraft?.draftId!==draftId)throw new ApiError(t('bookingAmendment.stale'),409,'BOOKING_AMENDMENT_SOURCE_UNAVAILABLE');
 if(active)accessProven.value=true;
 return result;
}};
const state=useBookingDraft({api:scopedApi,busy,pageError,pageNotice,canManageDraftPermission:computed(()=>accessProven.value),
 clearMessages:()=>{pageError.value="";pageNotice.value="";},
 showError:failure=>{if(!active)return;recordedSource.value=null;sourceRead++;accessProven.value=false;state.reset();pageNotice.value="";pageError.value=failure instanceof ApiError?formatApiError(failure,t):t('bookingAmendment.failed');if(failure instanceof ApiError&&[401,403].includes(failure.status))emit('denied',failure);},
 refreshInquiryDetail:async()=>{},translate:(key,params)=>t(key,params??{}),
});
const commercialApi={...api,getBookingOffer:async(offerId:string)=>{
 const result=await api.getBookingOffer(offerId);const reference=await offerReference();
 if(!reference.canManageOffer||reference.offerId!==offerId)throw new ApiError(t('bookingAmendment.pricingUnavailable'),403,'FORBIDDEN');
 if(result.data.draftId!==props.draftId)throw new ApiError(t('bookingAmendment.stale'),409,'BOOKING_AMENDMENT_SOURCE_UNAVAILABLE');
 return result;
}};
const offers=useBookingOffers({api:commercialApi,busy,pageError:commercialError,pageNotice,principal:ref(null),bookingDraftDetail:state.detail,
 clearMessages:()=>{commercialError.value="";pageNotice.value="";},showError:failure=>{
  commercialFailure(failure);
 },refreshBookingDraft:state.refresh,refreshInquiryDetail:async()=>{},translate:(key,params)=>t(key,params??{}),preparationOnly:true,
});
const workspace={...state,...offers,busy:computed(()=>busy.value||props.disabled)};
function commercialFailure(failure:unknown){
 if(!active)return;commercialError.value=failure instanceof ApiError?formatApiError(failure,t):t('bookingAmendment.failed');
 if(failure instanceof ApiError&&[401,403].includes(failure.status)){
  sourceRead++;recordedSource.value=null;offers.reset();commercialVisible.value=false;refreshingAfterCommercialFailure=true;state.reset();
  void nextTick().then(async()=>{try{if(active)await state.open(props.draftId,true);}finally{refreshingAfterCommercialFailure=false;}});
 }
}
async function loadRecordedSource(){
 const request=++sourceRead,booking=props.bookingId,draft=props.draftId,organization=props.organizationId,dateRequest=props.requestId;
 recordedSource.value=null;sourceError.value="";sourceLoading.value=true;
 try{
  const result=await api.readBookingCommercialSource(booking);const reference=await offerReference();
  if(!active||request!==sourceRead||booking!==props.bookingId||draft!==props.draftId||organization!==props.organizationId||dateRequest!==props.requestId)return;
  if(!reference.canManageOffer)throw new ApiError(t('bookingAmendment.pricingUnavailable'),403,'FORBIDDEN');
  if(result.data.bookingId!==booking)throw new ApiError(t('bookingAmendment.stale'),409,'BOOKING_AMENDMENT_SOURCE_UNAVAILABLE');
  recordedSource.value=result.data;
 }catch(failure){if(active&&request===sourceRead){
  if(failure instanceof ApiError&&[401,403].includes(failure.status))commercialFailure(failure);
  else sourceError.value=failure instanceof ApiError?formatApiError(failure,t):t('bookingAmendment.failed');
 }}finally{if(active&&request===sourceRead)sourceLoading.value=false;}
}
// Only saved canonical facts participate; unsaved editor input is never labeled reviewed.
const reviewContext=computed(()=>JSON.stringify([props.organizationId,props.bookingId,props.requestId,props.draftId,
 state.detail.value?.currentRevision?.revisionId,offers.bookingOffer.value?.offerId,offers.bookingOffer.value?.currentRevision.offerRevisionId,
 recordedSource.value?.bookingRevision,recordedSource.value?.currentSource?.versionId,commercialVisible.value]));
async function loadBoundReview(){
 const request=++reviewRead,context=reviewContext.value,offer=offers.bookingOffer.value,source=recordedSource.value;
 boundReview.value=null;customerPreview.value=null;reviewError.value="";reviewLoading.value=false;
 if(!active||!commercialVisible.value||!source?.currentSource||!offer||offer.currentRevision.state!=="draft"||offer.currentRevision.draftRevisionId!==state.detail.value?.currentRevision?.revisionId)return;
 reviewLoading.value=true;
 try{
  const result=await api.readBookingAmendmentCustomerPreview(offer.offerId);const reference=await offerReference();
  if(!active||request!==reviewRead||context!==reviewContext.value)return;
  if(!reference.canManageOffer||reference.offerId!==offer.offerId)throw new ApiError(t('bookingAmendment.pricingUnavailable'),403,'FORBIDDEN');
  const data=result.data.reviewContext,original=source.currentSource,revision=offer.currentRevision;
  if(data.bookingId!==props.bookingId||data.bookingRevision!==source.bookingRevision||data.requestId!==props.requestId||data.draftId!==props.draftId
   ||data.sourceVersionId!==original.versionId||data.sourceSnapshotId!==original.initialSnapshotId||data.sourceOfferRevisionId!==original.offerRevisionId||data.sourceDraftRevisionId!==original.draftRevisionId
   ||data.draftRevisionId!==revision.draftRevisionId||data.offerId!==offer.offerId||data.offerRevisionId!==revision.offerRevisionId||data.offerRevisionNumber!==revision.revisionNumber
   ||data.priceListRevisionId!==revision.priceListRevisionId||data.cancellationPolicyRevisionId!==revision.cancellationPolicyRevisionId||data.approvalPolicyRevisionId!==revision.approvalPolicyRevisionId
   ||!/^[a-f0-9]{64}$/.test(result.data.reviewFingerprint)||data.advisoryOnly!==true||data.effectiveAmendment!==false||!/^[a-f0-9]{64}$/.test(data.reviewFingerprint))throw new ApiError(t('bookingAmendment.stale'),409,'BOOKING_AMENDMENT_SOURCE_UNAVAILABLE');
  boundReview.value=data;customerPreview.value=result.data.customerPreview;
 }catch(failure){if(active&&request===reviewRead&&context===reviewContext.value){
  if(failure instanceof ApiError&&[401,403].includes(failure.status))commercialFailure(failure);
  else reviewError.value=failure instanceof ApiError?formatApiError(failure,t):t('bookingAmendment.failed');
 }}finally{if(active&&request===reviewRead)reviewLoading.value=false;}
}
watch(reviewContext,()=>{void loadBoundReview();},{flush:"sync"});
watch([reviewContext,()=>boundReview.value?.reviewFingerprint],()=>{capacityRead++;capacityReview.value=null;capacityError.value="";capacityLoading.value=false;},{flush:"sync"});
async function loadCapacityReview(){
 const request=++capacityRead,context=reviewContext.value,offer=offers.bookingOffer.value,proof=boundReview.value?.reviewFingerprint;
 capacityReview.value=null;capacityError.value="";if(!active||!offer||!proof)return;capacityLoading.value=true;
 try{const result=await api.readBookingAmendmentCapacityReview(offer.offerId);const reference=await offerReference();
  if(!active||request!==capacityRead||context!==reviewContext.value||proof!==boundReview.value?.reviewFingerprint)return;
  if(!reference.canManageOffer||reference.offerId!==offer.offerId)throw new ApiError(t('bookingAmendment.pricingUnavailable'),403,'FORBIDDEN');
  if(result.data.reviewContext.reviewFingerprint!==proof)throw new ApiError(t('bookingAmendment.stale'),409,'BOOKING_AMENDMENT_SOURCE_UNAVAILABLE');
  capacityReview.value=result.data;
 }catch(failure){if(active&&request===capacityRead&&context===reviewContext.value){
  if(failure instanceof ApiError&&[401,403].includes(failure.status))commercialFailure(failure);
  else{if(failure instanceof ApiError&&failure.status===409){boundReview.value=null;customerPreview.value=null;}capacityError.value=failure instanceof ApiError?formatApiError(failure,t):t('bookingAmendment.failed');}
 }}finally{if(active&&request===capacityRead)capacityLoading.value=false;}
}
async function recipientReference(){const reference=await offerReference();return reference.canManageOffer&&reference.offerId===offers.bookingOffer.value?.offerId;}
function recipientStale(failure:ApiError){boundReview.value=null;customerPreview.value=null;reviewError.value=formatApiError(failure,t);}
async function agreementChanged(){boundReview.value=null;customerPreview.value=null;capacityReview.value=null;await offers.loadBookingOffer();}
async function loadCommercialReference(){
 try{const reference=await offerReference();if(!active)return;commercialVisible.value=reference.canManageOffer;
  if(reference.canManageOffer&&reference.offerId){offers.bookingOfferIdInput.value=reference.offerId;await offers.loadBookingOffer();}
  if(active&&commercialVisible.value)await loadRecordedSource();
 }catch(failure){if(active){commercialVisible.value=false;state.reset();pageError.value=failure instanceof ApiError?formatApiError(failure,t):t('bookingAmendment.failed');if(failure instanceof ApiError&&[401,403].includes(failure.status))emit('denied',failure);}}
}

watch(busy,value=>{if(active)emit('busy',value);});
watch(state.editorOpen,(value,previous)=>{if(active&&previous&&!value&&!pageError.value&&!refreshingAfterCommercialFailure)emit('closed');});
onMounted(async()=>{await nextTick();if(!active)return;heading.value?.focus();await state.open(props.draftId,true);if(active&&state.detail.value)await loadCommercialReference();});
onBeforeUnmount(()=>{active=false;sourceRead++;reviewRead++;capacityRead++;capacityReview.value=null;boundReview.value=null;customerPreview.value=null;recordedSource.value=null;state.reset();offers.reset();emit('busy',false);});
</script>
<template>
 <section :aria-busy="busy">
  <h6 ref="heading" tabindex="-1">{{t('bookingAmendment.editor')}}</h6>
  <p>{{t('bookingAmendment.separation')}}</p>
  <p v-if="pageError" role="alert" class="form-error">{{pageError}}</p><p v-if="pageNotice" role="status">{{pageNotice}}</p>
  <button v-if="pageError" type="button" class="button button-secondary" :disabled="busy||disabled" @click="state.open(draftId,true)">{{t('bookingDate.reload')}}</button>
  <BookingDraftEditor :workspace="workspace"/>
  <p v-if="commercialError" role="alert" class="form-error">{{commercialError}}</p>
  <BookingAmendmentCommercialReview v-if="commercialVisible&&state.detail.value" :source="recordedSource" :offer="offers.bookingOffer.value" :draft-revision-id="state.detail.value.currentRevision?.revisionId??''" :loading="sourceLoading" :error="sourceError" :bound-review="boundReview" :customer-preview="customerPreview" :capacity-review="capacityReview" :capacity-loading="capacityLoading" :capacity-error="capacityError" :review-loading="reviewLoading" :review-error="reviewError" :disabled="busy||disabled" @refresh="loadRecordedSource" @review="loadBoundReview" @capacity="loadCapacityReview"/>
  <BookingAmendmentRecipientAuthorization v-if="commercialVisible&&boundReview" :key="reviewContext+boundReview.reviewFingerprint" :context="boundReview" :disabled="busy||disabled" :check-reference="recipientReference" @busy="busy=$event" @denied="commercialFailure" @stale="recipientStale" @changed="recipientVersion++"/>
  <BookingAmendmentRecipientHistory v-if="commercialVisible&&offers.bookingOffer.value" :organization-id="organizationId" :booking-id="bookingId" :offer-id="offers.bookingOffer.value.offerId" :disabled="busy||disabled" @denied="commercialFailure"/>
  <BookingAmendmentAgreement v-if="commercialVisible&&offers.bookingOffer.value" :organization-id="organizationId" :booking-id="bookingId" :offer-id="offers.bookingOffer.value.offerId" :offer-revision-id="offers.bookingOffer.value.currentRevision.offerRevisionId" :offer-state="offers.bookingOffer.value.status" :prepared="offers.bookingOffer.value.status==='prepared'&&offers.bookingOffer.value.currentRevision.state==='draft'&&offers.bookingOffer.value.currentRevision.draftRevisionId===state.detail.value?.currentRevision?.revisionId" :review-version="recipientVersion" :disabled="busy||disabled||sourceLoading" @busy="busy=$event" @denied="commercialFailure" @stale="recipientStale" @changed="agreementChanged"/>
  <CommercialBookingWorkspaceView v-if="commercialVisible&&state.detail.value" section="offer-workspace" :workspace="workspace" preparation-only/>
 </section>
</template>
