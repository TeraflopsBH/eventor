<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,ref,toRaw,watch} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError,type BookingDateContext,type BookingDatePreview,type BookingDateInput,type BookingDateDetail} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import {formatDateTime} from "../../i18n/format";
import {sessionLocalTime,unambiguousZonedLocalDateTimeToIso} from "../../local-date-time";
import BookingDateIntervals from "./BookingDateIntervals.vue";
import BookingAmendmentRetainedIssues from './BookingAmendmentRetainedIssues.vue';
import BookingAmendmentPreparation from "./BookingAmendmentPreparation.vue";
const props=defineProps<{organizationId:string;bookingId:string;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];denied:[failure:ApiError]}>();
const {t,locale}=useI18n();
const context=ref<BookingDateContext|null>(null),detail=ref<BookingDateDetail|null>(null),localStart=ref(""),reason=ref(""),busy=ref(false),attempted=ref(false),offset=ref(0),error=ref(""),message=ref("");
const heading=ref<HTMLElement|null>(null),reviewHeading=ref<HTMLElement|null>(null),detailHeading=ref<HTMLElement|null>(null),startInput=ref<HTMLInputElement|null>(null);
const review=ref<{bookingId:string;preview:BookingDatePreview;body:BookingDateInput;key:string}|null>(null);
let active=true,generation=0;
const valid=(token:number)=>active&&token===generation;
const canPrepare=computed(()=>{if(!context.value?.canPrepare||!context.value.referenceTimezone)return false;try{for(const zone of [context.value.referenceTimezone,...context.value.blocks.map(block=>block.timezoneName)])new Intl.DateTimeFormat('en',{timeZone:zone});return true;}catch{return false;}});
function setBusy(value:boolean){busy.value=value;emit("busy",value);}
function clear(){context.value=null;review.value=null;detail.value=null;reason.value="";localStart.value="";attempted.value=false;}
watch([()=>props.organizationId,()=>props.bookingId],()=>{generation++;clear();setBusy(false);error.value="";message.value="";});
onBeforeUnmount(()=>{active=false;generation++;if(busy.value)emit("busy",false);});
async function perform(operation:(token:number)=>Promise<void>){
 if(busy.value||props.disabled)return;const token=generation;setBusy(true);error.value="";let denied:ApiError|undefined;
 try{await operation(token);}catch(failure){if(!valid(token))return;if(failure instanceof ApiError&&[401,403].includes(failure.status)){clear();denied=failure;}error.value=failure instanceof ApiError?formatApiError(failure,t):t('bookingDate.failed');}
 finally{if(valid(token))setBusy(false);}
 if(valid(token)&&denied)emit('denied',denied);
}
async function load(page=0){if(review.value)return;await perform(async token=>{
 const {data}=await api.readBookingDateContext(props.bookingId,page);if(!valid(token))return;clear();context.value=data;offset.value=page;
 if(data.referenceStartsAt&&data.referenceTimezone){try{localStart.value=sessionLocalTime(data.referenceStartsAt,data.referenceTimezone);}catch{localStart.value="";}}
 await nextTick();if(valid(token))heading.value?.focus();
});}
async function prepare(){
 if(!canPrepare.value||!context.value||reason.value.trim().length<3||review.value)return;
 let target:string;try{target=unambiguousZonedLocalDateTimeToIso(localStart.value,context.value.referenceTimezone!);}catch{error.value=t('bookingDate.invalidTime');return;}
 const bookingId=props.bookingId,explanation=reason.value.trim();
 await perform(async token=>{const {data}=await api.previewBookingDate(bookingId,target);if(!valid(token))return;
  review.value={bookingId,preview:structuredClone(toRaw(data)),body:{proposedReferenceStartsAt:target,reviewFingerprint:data.reviewFingerprint,reason:explanation},key:crypto.randomUUID()};attempted.value=false;detail.value=null;
  await nextTick();if(valid(token))reviewHeading.value?.focus();
 });
}
async function edit(){if(busy.value||props.disabled||attempted.value)return;review.value=null;const token=generation;await nextTick();if(valid(token))startInput.value?.focus();}
async function confirm(){
 const chosen=review.value;if(!chosen||!chosen.preview.available||busy.value||props.disabled)return;const token=generation;setBusy(true);attempted.value=true;error.value="";let denied:ApiError|undefined,refresh=false;
 try{await api.recordBookingDate(chosen.bookingId,chosen.body,chosen.key);if(!valid(token))return;clear();message.value=t('bookingDate.saved');refresh=true;}
 catch(failure){if(!valid(token))return;
  if(failure instanceof ApiError&&[401,403].includes(failure.status)){clear();error.value=formatApiError(failure,t);denied=failure;}
  else if(failure instanceof ApiError&&[400,404,409,412,422].includes(failure.status)){clear();error.value=t('bookingDate.stale');}
  else error.value=t('bookingDate.uncertain');
 }finally{if(valid(token))setBusy(false);}
 if(valid(token)&&denied)emit('denied',denied);else if(valid(token)&&refresh)await load(0);
}
async function openDetail(requestId:string){if(review.value)return;await perform(async token=>{detail.value=null;const {data}=await api.readBookingDateDetail(props.bookingId,requestId);if(!valid(token))return;detail.value=data;await nextTick();if(valid(token))detailHeading.value?.focus();});}
function amendmentDenied(failure:ApiError){clear();error.value=formatApiError(failure,t);emit("denied",failure);}
function closeDetail(){detail.value=null;heading.value?.focus();}
const date=(value:string)=>formatDateTime(value,locale.value);
</script>
<template>
 <section class="booking-date-change" :aria-labelledby="`booking-date-${bookingId}`" :aria-busy="busy">
  <h4 :id="`booking-date-${bookingId}`" ref="heading" tabindex="-1">{{t('bookingDate.title')}}</h4><p>{{t('bookingDate.help')}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="message" role="status">{{message}}</p>
  <button v-if="!context&&!review" type="button" class="button button-secondary" :disabled="busy||disabled" @click="load()">{{t('bookingDate.open')}}</button>
  <div v-if="review">
   <h5 ref="reviewHeading" tabindex="-1">{{t('bookingDate.review')}}</h5><p><strong>{{review.preview.bookingCode}}</strong></p><p>{{t('bookingDate.shiftHelp')}}</p>
   <BookingDateIntervals :blocks="review.preview.blocks"/><p>{{t('bookingDate.reason')}}: {{review.body.reason}}</p><p>{{t('bookingDate.separation')}}</p>
   <div class="toolbar"><button type="button" class="button button-primary" :disabled="busy||disabled||!review.preview.available" @click="confirm">{{t(attempted?'bookingDate.retry':'bookingDate.confirm')}}</button><button v-if="!attempted" type="button" class="button button-secondary" :disabled="busy||disabled" @click="edit">{{t('common.edit')}}</button></div>
  </div>
  <template v-else-if="context">
   <p><strong>{{context.bookingCode}}</strong></p><p>{{t('bookingDate.shiftHelp')}}</p>
   <form v-if="canPrepare" @submit.prevent="prepare">
    <label :for="`date-target-${bookingId}`">{{t('bookingDate.target')}} ({{context.referenceTimezone}})</label><input :id="`date-target-${bookingId}`" ref="startInput" v-model="localStart" type="datetime-local" required :disabled="busy||disabled">
    <label :for="`date-reason-${bookingId}`">{{t('bookingDate.reason')}}</label><textarea :id="`date-reason-${bookingId}`" v-model="reason" required minlength="3" maxlength="2000" rows="3" :disabled="busy||disabled"/>
    <button type="submit" class="button button-secondary" :disabled="busy||disabled||reason.trim().length<3">{{t('bookingDate.review')}}</button>
   </form><p v-else>{{t('bookingDate.unsupported')}}</p>
   <BookingDateIntervals :blocks="context.blocks"/>
   <h5>{{t('bookingDate.history')}}</h5><p v-if="!context.requests.length">{{t('bookingDate.empty')}}</p>
   <ol class="booking-date-history"><li v-for="item in context.requests" :key="item.requestId"><p>{{date(item.recordedAt)}} · {{t('bookingDate.recorded')}}</p><p v-if="item.sourceChanged">{{t('bookingDate.sourceChanged')}}</p><button type="button" class="button button-secondary" :disabled="busy||disabled" @click="openDetail(item.requestId)">{{t('bookingDate.detail')}}</button><BookingAmendmentRetainedIssues :organization-id="organizationId" :booking-id="bookingId" :request-id="item.requestId" :disabled="busy||disabled" @busy="setBusy" @denied="amendmentDenied"/><BookingAmendmentPreparation v-if="context.canPrepareAmendment" :organization-id="organizationId" :booking-id="bookingId" :request-id="item.requestId" :disabled="busy||disabled" @busy="setBusy" @denied="amendmentDenied"/></li></ol>
   <div class="toolbar"><button type="button" class="button button-secondary" :disabled="busy||disabled" @click="load(0)">{{t('bookingDate.reload')}}</button><template v-if="offset||context.nextOffset!==null"><button type="button" class="button button-secondary" :disabled="busy||disabled||!offset" @click="load(Math.max(0,offset-50))">{{t('registry.previous')}}</button><button type="button" class="button button-secondary" :disabled="busy||disabled||context.nextOffset===null" @click="load(context.nextOffset??0)">{{t('registry.next')}}</button></template></div>
  </template>
  <section v-if="detail" class="date-detail"><h5 ref="detailHeading" tabindex="-1">{{t('bookingDate.detail')}}</h5><p>{{detail.bookingCode}} · {{date(detail.recordedAt)}}</p><p class="private-reason">{{t('bookingDate.reason')}}: {{detail.reason}}</p><BookingDateIntervals :blocks="detail.blocks"/><p>{{t('bookingDate.separation')}}</p><button type="button" class="button button-secondary" :disabled="busy||disabled" @click="closeDetail">{{t('common.close')}}</button></section>
 </section>
</template>
<style scoped>
.booking-date-change,form{display:grid;grid-template-columns:minmax(0,1fr);gap:.6rem;min-width:0;overflow-wrap:anywhere;}input,textarea{max-width:100%;box-sizing:border-box;}.private-reason{white-space:pre-wrap;}.date-detail{border:1px solid var(--border-color,#ddd);padding:1rem;}
</style>
