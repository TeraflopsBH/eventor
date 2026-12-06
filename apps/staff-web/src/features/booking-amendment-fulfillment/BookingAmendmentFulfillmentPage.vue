<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type BookingAmendmentFulfillmentReview,type BookingAmendmentFulfillmentRequest} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
import BookingAmendmentCustomerTerms from '../booking-cancellations/BookingAmendmentCustomerTerms.vue';
const props=defineProps<{organizationId:string;membershipId:string;offerId:string;issueId?:string;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean]}>();
const {t,locale}=useI18n(),review=ref<BookingAmendmentFulfillmentReview|null>(null),checked=ref(false),loading=ref(false),saving=ref(false),error=ref('');
const pending=ref<{key:string;body:BookingAmendmentFulfillmentRequest}|null>(null),scope=computed(()=>[props.organizationId,props.membershipId,props.offerId,props.issueId??''].join(':'));
let active=true,generation=0,read=0;
const context=()=>({generation,scope:scope.value}),valid=(v:ReturnType<typeof context>)=>active&&v.generation===generation&&v.scope===scope.value;
const canApply=computed(()=>!!review.value?.canApply&&!!review.value.reviewFingerprint&&checked.value&&!pending.value&&!loading.value&&!saving.value&&!props.disabled);
function busy(value:boolean){if(saving.value===value)return;saving.value=value;emit('busy',value);}
function clear(){review.value=null;checked.value=false;pending.value=null;error.value='';}
function failed(value:unknown){
 error.value=value instanceof ApiError?formatApiError(value,t):t('amendmentFulfillment.failed');
 if(value instanceof ApiError&&[401,403,404].includes(value.status)){const message=error.value;clear();error.value=message;}
 else if(value instanceof ApiError&&value.status>=400&&value.status<500&&value.status!==429&&value.code!=='REQUEST_IN_PROGRESS'){review.value=null;checked.value=false;}
}
async function load(internal=false){
 if(pending.value||!internal&&(saving.value||props.disabled))return;
 const token=context(),request=++read;loading.value=true;review.value=null;checked.value=false;error.value='';
 try{
  if(!props.issueId)throw new ApiError(t('amendmentFulfillment.exactIssue'),400,'VALIDATION_FAILED');
  const {data}=await api.readBookingAmendmentFulfillment(props.offerId,props.issueId);if(!valid(token)||request!==read)return;
  if(data.offerId!==props.offerId||data.issueId!==props.issueId||data.createsHold!==false)throw new ApiError(t('amendmentFulfillment.mismatch'),500,'BOOKING_AMENDMENT_FULFILLMENT_INVALID');
  review.value=data;
 }catch(value){if(valid(token)&&request===read)failed(value);}
 finally{if(valid(token)&&request===read)loading.value=false;}
}
async function apply(){
 if(saving.value||props.disabled)return;
 if(!pending.value){
  if(!canApply.value||!review.value?.reviewFingerprint)return;
  pending.value={key:crypto.randomUUID(),body:{issueId:review.value.issueId,expectedBookingRevision:review.value.bookingRevision,reviewFingerprint:review.value.reviewFingerprint,reviewedTerms:true}};
 }
 const chosen=pending.value,token=context();busy(true);error.value='';
 try{
  const {data}=await api.fulfillBookingAmendment(props.offerId,chosen.body,chosen.key);if(!valid(token))return;
  if(data.issueId!==chosen.body.issueId||data.bookingId!==review.value?.bookingId||data.effectiveAmendment!==true||data.sourceVersionNumber!==2)throw new ApiError(t('amendmentFulfillment.mismatch'),500,'BOOKING_AMENDMENT_FULFILLMENT_INVALID');
  // Show the exact immutable receipt even if a subsequent refresh fails.
  review.value={...review.value,canApply:false,reviewFingerprint:null,appliedReceipt:data};pending.value=null;checked.value=false;
 }catch(value){
  if(!valid(token))return;
  if(value instanceof ApiError&&value.status>=400&&value.status<500&&value.status!==429&&value.code!=='REQUEST_IN_PROGRESS')pending.value=null;
  failed(value);
 }finally{if(valid(token))busy(false);}
}
watch(scope,()=>{generation++;read++;loading.value=false;clear();busy(false);void load(true);},{immediate:true});
onBeforeUnmount(()=>{active=false;generation++;read++;clear();busy(false);});
</script>
<template>
 <section class="amendment-fulfillment-page" :aria-busy="loading||saving">
  <a href="/">{{t('approvalReview.back')}}</a><h1>{{t('amendmentFulfillment.title')}}</h1><p>{{t('amendmentFulfillment.help')}}</p>
  <p v-if="error" class="form-error" role="alert">{{error}}</p><p v-if="loading" role="status">{{t('amendmentFulfillment.loading')}}</p>
  <button v-if="!pending" type="button" class="button button-secondary" :disabled="disabled||saving||loading" @click="load()">{{t('common.refresh')}}</button>
  <section v-if="pending" class="fulfillment-notice" aria-live="polite"><h2>{{t(saving?'amendmentFulfillment.saving':'amendmentFulfillment.pending')}}</h2><p>{{t('amendmentFulfillment.pendingHelp')}}</p><button type="button" class="button button-primary" :disabled="disabled||saving" @click="apply()">{{t('amendmentFulfillment.retry')}}</button></section>
  <template v-if="review">
   <p v-if="review.customerPreview.bookingCode">{{review.customerPreview.bookingCode}}</p>
   <section v-if="review.appliedReceipt" class="fulfillment-notice" role="status"><h2>{{t('amendmentFulfillment.applied')}}</h2><p>{{t('amendmentFulfillment.appliedAt',{date:formatDateTime(review.appliedReceipt.appliedAt,locale)})}}</p><p>{{t('amendmentFulfillment.history')}}</p></section>
   <BookingAmendmentCustomerTerms :preview="review.customerPreview" audience="fulfillment"/>
   <template v-if="!review.appliedReceipt">
    <p>{{t('amendmentFulfillment.reviewedAt',{date:formatDateTime(review.reviewedAt,locale)})}}</p>
    <p v-if="review.canApply" role="status">{{t('amendmentFulfillment.ready')}}</p>
    <ul v-else role="status"><li v-for="reason in review.reasonCodes" :key="reason">{{t('amendmentFulfillment.reasons.'+reason)}}</li></ul>
    <form v-if="review.canApply&&!pending" @submit.prevent="apply()"><label><input v-model="checked" type="checkbox" :disabled="disabled||saving" required/> {{t('amendmentFulfillment.confirm')}}</label><button type="submit" class="button button-primary" :disabled="!canApply">{{t('amendmentFulfillment.apply')}}</button></form>
   </template>
  </template>
 </section>
</template>
<style scoped>
.amendment-fulfillment-page{display:grid;gap:1rem;min-width:0}.amendment-fulfillment-page :is(p,h1,h2,li,label){overflow-wrap:anywhere;margin:0}.fulfillment-notice{border:1px solid var(--border,#ccd4dc);border-radius:.75rem;padding:1rem;display:grid;gap:.65rem}.amendment-fulfillment-page form{display:grid;gap:1rem}.amendment-fulfillment-page button{justify-self:start;max-width:100%}
</style>
