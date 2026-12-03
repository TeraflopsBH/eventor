<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import {useBookingOffers} from "../booking-offers/useBookingOffers";
import CommercialBookingWorkspaceView from "../booking-drafts/CommercialBookingWorkspaceView.vue";
import {useBookingDraft} from "../booking-drafts/useBookingDraft";
import BookingDraftEditor from "../booking-drafts/BookingDraftEditor.vue";
const props=defineProps<{organizationId:string;bookingId:string;requestId:string;draftId:string;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];denied:[failure:ApiError];closed:[]}>();
const {t}=useI18n();
const busy=ref(false),pageError=ref(""),pageNotice=ref(""),accessProven=ref(false),heading=ref<HTMLElement|null>(null);
let active=true,refreshingAfterCommercialFailure=false;
const commercialVisible=ref(false),commercialError=ref("");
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
 showError:failure=>{if(!active)return;accessProven.value=false;state.reset();pageNotice.value="";pageError.value=failure instanceof ApiError?formatApiError(failure,t):t('bookingAmendment.failed');if(failure instanceof ApiError&&[401,403].includes(failure.status))emit('denied',failure);},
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
  if(!active)return;commercialError.value=failure instanceof ApiError?formatApiError(failure,t):t('bookingAmendment.failed');
  if(failure instanceof ApiError&&[401,403].includes(failure.status)){
   offers.reset();commercialVisible.value=false;refreshingAfterCommercialFailure=true;state.reset();
   void nextTick().then(async()=>{try{if(active)await state.open(props.draftId,true);}finally{refreshingAfterCommercialFailure=false;}});
  }
 },refreshBookingDraft:state.refresh,refreshInquiryDetail:async()=>{},translate:(key,params)=>t(key,params??{}),preparationOnly:true,
});
const workspace={...state,...offers,busy:computed(()=>busy.value||props.disabled)};
async function loadCommercialReference(){
 try{const reference=await offerReference();if(!active)return;commercialVisible.value=reference.canManageOffer;
  if(reference.canManageOffer&&reference.offerId){offers.bookingOfferIdInput.value=reference.offerId;await offers.loadBookingOffer();}
 }catch(failure){if(active){commercialVisible.value=false;state.reset();pageError.value=failure instanceof ApiError?formatApiError(failure,t):t('bookingAmendment.failed');if(failure instanceof ApiError&&[401,403].includes(failure.status))emit('denied',failure);}}
}

watch(busy,value=>{if(active)emit('busy',value);});
watch(state.editorOpen,(value,previous)=>{if(active&&previous&&!value&&!pageError.value&&!refreshingAfterCommercialFailure)emit('closed');});
onMounted(async()=>{await state.open(props.draftId,true);if(active&&state.detail.value)await loadCommercialReference();await nextTick();if(active)heading.value?.focus();});
onBeforeUnmount(()=>{active=false;state.reset();offers.reset();emit('busy',false);});
</script>
<template>
 <section :aria-busy="busy">
  <h6 ref="heading" tabindex="-1">{{t('bookingAmendment.editor')}}</h6>
  <p>{{t('bookingAmendment.separation')}}</p>
  <p v-if="pageError" role="alert" class="form-error">{{pageError}}</p><p v-if="pageNotice" role="status">{{pageNotice}}</p>
  <button v-if="pageError" type="button" class="button button-secondary" :disabled="busy||disabled" @click="state.open(draftId,true)">{{t('bookingDate.reload')}}</button>
  <BookingDraftEditor :workspace="workspace"/>
  <p v-if="commercialError" role="alert" class="form-error">{{commercialError}}</p>
  <CommercialBookingWorkspaceView v-if="commercialVisible&&state.detail.value" section="offer-workspace" :workspace="workspace" preparation-only/>
 </section>
</template>
