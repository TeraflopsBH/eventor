<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import {useBookingDraft} from "../booking-drafts/useBookingDraft";
import BookingDraftEditor from "../booking-drafts/BookingDraftEditor.vue";
const props=defineProps<{organizationId:string;bookingId:string;requestId:string;draftId:string;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];denied:[failure:ApiError];closed:[]}>();
const {t}=useI18n();
const busy=ref(false),pageError=ref(""),pageNotice=ref(""),accessProven=ref(false),heading=ref<HTMLElement|null>(null);
let active=true;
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
const workspace={...state,busy:computed(()=>busy.value||props.disabled)};
watch(busy,value=>{if(active)emit('busy',value);});
watch(state.editorOpen,(value,previous)=>{if(active&&previous&&!value&&!pageError.value)emit('closed');});
onMounted(async()=>{await state.open(props.draftId,true);await nextTick();if(active)heading.value?.focus();});
onBeforeUnmount(()=>{active=false;state.reset();emit('busy',false);});
</script>
<template>
 <section :aria-busy="busy">
  <h6 ref="heading" tabindex="-1">{{t('bookingAmendment.editor')}}</h6>
  <p>{{t('bookingAmendment.separation')}}</p>
  <p v-if="pageError" role="alert" class="form-error">{{pageError}}</p><p v-if="pageNotice" role="status">{{pageNotice}}</p>
  <button v-if="pageError" type="button" class="button button-secondary" :disabled="busy||disabled" @click="state.open(draftId,true)">{{t('bookingDate.reload')}}</button>
  <BookingDraftEditor :workspace="workspace"/>
 </section>
</template>
