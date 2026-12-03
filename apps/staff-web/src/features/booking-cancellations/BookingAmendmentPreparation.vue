<script setup lang="ts">
import {nextTick,onBeforeUnmount,ref,toRaw,watch} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError,type BookingAmendmentPreparationContext,type BookingAmendmentPreparationInput,type BookingAmendmentPreparationResult} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import {formatDateTime} from "../../i18n/format";
import BookingDateIntervals from "./BookingDateIntervals.vue";
import BookingAmendmentDraftEditor from "./BookingAmendmentDraftEditor.vue";
const props=defineProps<{organizationId:string;bookingId:string;requestId:string;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];denied:[failure:ApiError]}>();
const {t,locale}=useI18n();
const context=ref<BookingAmendmentPreparationContext|null>(null),saved=ref<BookingAmendmentPreparationResult|null>(null),reason=ref(""),error=ref(""),busy=ref(false),editorDraftId=ref("");
const chosen=ref<{body:BookingAmendmentPreparationInput;key:string}|null>(null),heading=ref<HTMLElement|null>(null);
let active=true,generation=0;
const valid=(token:number)=>active&&token===generation;
function setBusy(value:boolean){busy.value=value;emit('busy',value);}
function clear(){context.value=null;saved.value=null;chosen.value=null;reason.value="";editorDraftId.value="";}
watch([()=>props.organizationId,()=>props.bookingId,()=>props.requestId],()=>{generation++;clear();error.value="";setBusy(false);});
onBeforeUnmount(()=>{active=false;generation++;emit('busy',false);});
function failure(value:unknown){
 if(value instanceof ApiError&&[401,403].includes(value.status)){clear();error.value=formatApiError(value,t);emit('denied',value);}
 else if(value instanceof ApiError&&[400,404,409,412,422].includes(value.status)){clear();error.value=t('bookingAmendment.stale');}
 else error.value=chosen.value?t('bookingAmendment.uncertain'):value instanceof ApiError?formatApiError(value,t):t('bookingAmendment.failed');
}
async function load(){
 if(busy.value||props.disabled||chosen.value)return;const token=generation;setBusy(true);error.value="";
 try{const result=await api.readBookingAmendmentPreparation(props.bookingId,props.requestId);if(!valid(token))return;clear();context.value=structuredClone(toRaw(result.data));await nextTick();if(valid(token))heading.value?.focus();}
 catch(value){if(valid(token))failure(value);}finally{if(valid(token))setBusy(false);}
}
async function prepare(){
 if(busy.value||props.disabled)return;
 if(!chosen.value){if(!context.value?.canPrepare||!context.value.reviewFingerprint||reason.value.trim().length<3)return;chosen.value={body:{reviewFingerprint:context.value.reviewFingerprint,reason:reason.value.trim()},key:crypto.randomUUID()};}
 const command=chosen.value,token=generation;setBusy(true);error.value="";
 try{const result=await api.prepareBookingAmendmentDraft(props.bookingId,props.requestId,command.body,command.key);if(!valid(token))return;clear();saved.value=result.data;await nextTick();if(valid(token))heading.value?.focus();}
 catch(value){if(valid(token))failure(value);}finally{if(valid(token))setBusy(false);}
}
function openDraft(draftId:string){if(busy.value||props.disabled)return;editorDraftId.value=draftId;}
const date=(value:string)=>formatDateTime(value,locale.value);
</script>
<template>
 <section class="amendment-preparation" :aria-busy="busy">
  <p v-if="error" role="alert" class="form-error">{{error}}</p>
  <button v-if="!context&&!saved" type="button" class="button button-secondary" :disabled="busy||disabled" @click="load">{{t('bookingAmendment.open')}}</button>
  <template v-if="context||saved">
   <h6 ref="heading" tabindex="-1">{{t(saved?'bookingAmendment.saved':'bookingAmendment.review')}}</h6><p>{{t('bookingAmendment.separation')}}</p>
   <template v-if="context&&!context.existingDraft">
    <p v-if="context.requestedStart&&context.requestedEnd">{{date(context.requestedStart)}} – {{date(context.requestedEnd)}} ({{context.timezone}})</p>
    <p>{{t('bookingAmendment.lines',{spaces:context.spaceLineCount??0,resources:context.resourceLineCount??0})}}</p>
    <BookingDateIntervals :blocks="context.blocks??[]"/>
    <form v-if="context.canPrepare" @submit.prevent="prepare">
     <label :for="`amendment-reason-${requestId}`">{{t('bookingAmendment.reason')}}</label>
     <textarea :id="`amendment-reason-${requestId}`" v-model="reason" required minlength="3" maxlength="2000" rows="3" :disabled="busy||disabled||!!chosen"/>
     <button type="submit" class="button button-primary" :disabled="busy||disabled||!chosen&&reason.trim().length<3">{{t(chosen?'bookingAmendment.retry':'bookingAmendment.prepare')}}</button>
    </form><p v-else>{{t('bookingDate.unavailable')}}</p>
   </template>
   <p v-if="context?.existingDraft">{{t('bookingAmendment.retained',{revision:context.existingDraft.currentRevisionNumber})}}</p>
   <button v-if="saved||context?.existingDraft" type="button" class="button button-secondary" :disabled="busy||disabled" @click="openDraft(saved?.draftId??context!.existingDraft!.draftId)">{{t('bookingAmendment.edit')}}</button>
   <button v-if="!chosen&&!editorDraftId" type="button" class="button button-quiet" :disabled="busy||disabled" @click="clear">{{t('common.close')}}</button>
  </template>
  <BookingAmendmentDraftEditor v-if="editorDraftId" :key="editorDraftId" :organization-id="organizationId" :booking-id="bookingId" :request-id="requestId" :draft-id="editorDraftId" :disabled="disabled" @busy="setBusy" @denied="failure" @closed="editorDraftId=''"/>
 </section>
</template>
<style scoped>
.amendment-preparation,form{display:grid;gap:.6rem;min-width:0;overflow-wrap:anywhere;}textarea{max-width:100%;box-sizing:border-box;}
</style>
