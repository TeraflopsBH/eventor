<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,ref,toRaw,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type BookingNoticeEmailContact,type BookingNoticeEmailReceipt,type BookingNoticeEmailPreview,type BookingNoticeEmailDetail,type QueueBookingNoticeEmailInput,type ReconcileBookingNoticeEmailInput} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
const props=defineProps<{organizationId:string;bookingId:string;noticeId:string;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];denied:[failure:ApiError]}>();
const {t,locale}=useI18n();
const opened=ref(false),busy=ref(false),attempted=ref(false),error=ref(''),message=ref('');
const contacts=ref<BookingNoticeEmailContact[]>([]),deliveries=ref<BookingNoticeEmailReceipt[]>([]),contactId=ref(''),language=ref<''|'en'|'bs-BA'>('');
const contactOffset=ref(0),nextContactOffset=ref<number|null>(null),historyOffset=ref(0),nextHistoryOffset=ref<number|null>(null);
const detail=ref<BookingNoticeEmailDetail|null>(null),reason=ref(''),outcome=ref<''|'confirmed_sent'|'confirmed_not_sent'>(''),reference=ref('');
const queueReview=ref<{bookingId:string;noticeId:string;preview:BookingNoticeEmailPreview;body:QueueBookingNoticeEmailInput;key:string}|null>(null);
const evidenceReview=ref<{bookingId:string;deliveryId:string;detail:BookingNoticeEmailDetail;body:ReconcileBookingNoticeEmailInput;key:string}|null>(null);
const heading=ref<HTMLElement|null>(null),reviewHeading=ref<HTMLElement|null>(null),detailHeading=ref<HTMLElement|null>(null),contactInput=ref<HTMLSelectElement|null>(null),reasonInput=ref<HTMLTextAreaElement|null>(null);
const locked=computed(()=>busy.value||props.disabled),reviewing=computed(()=>!!queueReview.value||!!evidenceReview.value);
let active=true,generation=0;
const valid=(token:number)=>active&&token===generation;
function setBusy(value:boolean){busy.value=value;emit('busy',value);}
function clearReview(){queueReview.value=null;evidenceReview.value=null;attempted.value=false;}
function clearPrivate(){detail.value=null;reason.value='';reference.value='';outcome.value='';}
function clear(){opened.value=false;contacts.value=[];deliveries.value=[];contactId.value='';language.value='';contactOffset.value=0;historyOffset.value=0;nextContactOffset.value=null;nextHistoryOffset.value=null;clearReview();clearPrivate();}
watch([()=>props.organizationId,()=>props.bookingId,()=>props.noticeId],()=>{generation++;clear();setBusy(false);error.value='';message.value='';});
onBeforeUnmount(()=>{active=false;generation++;if(busy.value)emit('busy',false);});
async function focus(target:typeof heading,token:number){await nextTick();if(valid(token))target.value?.focus();}
async function perform(operation:(token:number)=>Promise<void>){
 if(locked.value)return;const token=generation;setBusy(true);error.value='';let denied:ApiError|undefined;
 try{await operation(token);}catch(failure){if(!valid(token))return;if(failure instanceof ApiError&&[401,403].includes(failure.status)){clear();denied=failure;}error.value=failure instanceof ApiError?formatApiError(failure,t):t('noticeEmail.failed');}
 finally{if(valid(token))setBusy(false);}
 if(valid(token)&&denied)emit('denied',denied);
}
async function load(){if(reviewing.value)return;await perform(async token=>{
 const [choices,history]=await Promise.all([api.getBookingNoticeEmailContacts(props.bookingId),api.getBookingNoticeEmailHistory(props.bookingId,props.noticeId)]);
 if(!valid(token))return;clear();opened.value=true;contacts.value=choices.data.contacts;nextContactOffset.value=choices.data.nextOffset;deliveries.value=history.data.deliveries;nextHistoryOffset.value=history.data.nextOffset;await focus(heading,token);
});}
async function contactPage(page:number){if(reviewing.value)return;await perform(async token=>{const {data}=await api.getBookingNoticeEmailContacts(props.bookingId,page);if(!valid(token))return;contacts.value=data.contacts;nextContactOffset.value=data.nextOffset;contactOffset.value=page;contactId.value='';await focus(contactInput,token);});}
async function historyPage(page:number){if(reviewing.value)return;await perform(async token=>{const {data}=await api.getBookingNoticeEmailHistory(props.bookingId,props.noticeId,page);if(!valid(token))return;deliveries.value=data.deliveries;nextHistoryOffset.value=data.nextOffset;historyOffset.value=page;clearPrivate();await focus(heading,token);});}
async function prepare(){
 if(reviewing.value||!language.value||!contacts.value.some(c=>c.contactId===contactId.value&&c.usable))return;
 const bookingId=props.bookingId,noticeId=props.noticeId,chosen=contactId.value,chosenLocale=language.value;
 await perform(async token=>{const {data}=await api.previewBookingNoticeEmail(bookingId,noticeId,chosen,chosenLocale);if(!valid(token))return;
  clearPrivate();queueReview.value={bookingId,noticeId,preview:structuredClone(toRaw(data)),body:{contactId:chosen,locale:chosenLocale,reviewFingerprint:data.reviewFingerprint},key:crypto.randomUUID()};attempted.value=false;message.value='';await focus(reviewHeading,token);
 });
}
async function openDetail(deliveryId:string){if(reviewing.value)return;await perform(async token=>{clearPrivate();const {data}=await api.getBookingNoticeEmailDetail(props.bookingId,deliveryId);if(!valid(token))return;detail.value=data;await focus(detailHeading,token);});}
async function prepareEvidence(){
 if(locked.value||reviewing.value||!detail.value?.canReconcile||!outcome.value||reason.value.trim().length<3)return;
 const source=structuredClone(toRaw(detail.value));evidenceReview.value={bookingId:props.bookingId,deliveryId:source.delivery.deliveryId,detail:source,body:{outcome:outcome.value,reviewFingerprint:source.reviewFingerprint,reason:reason.value.trim(),providerMessageReference:reference.value.trim()||null},key:crypto.randomUUID()};attempted.value=false;await focus(reviewHeading,generation);
}
async function edit(){if(locked.value||attempted.value)return;const evidence=!!evidenceReview.value;clearReview();await focus(evidence?reasonInput:contactInput,generation);}
async function confirm(){
 const queue=queueReview.value,evidence=evidenceReview.value;if(locked.value||(!queue&&!evidence)||(queue&&!queue.preview.canQueue))return;
 const token=generation;setBusy(true);attempted.value=true;error.value='';let denied:ApiError|undefined,reload=false;
 try{
  if(queue)await api.queueBookingNoticeEmail(queue.bookingId,queue.noticeId,queue.body,queue.key);
  else if(evidence)await api.reconcileBookingNoticeEmail(evidence.bookingId,evidence.deliveryId,evidence.body,evidence.key);
  if(!valid(token))return;clearReview();clearPrivate();message.value=t(queue?'noticeEmail.queued':'noticeEmail.reconciled');reload=true;
 }catch(failure){if(!valid(token))return;
  if(failure instanceof ApiError&&[401,403].includes(failure.status)){clear();error.value=formatApiError(failure,t);denied=failure;}
  else if(failure instanceof ApiError&&[400,404,409,412,422].includes(failure.status)){clear();error.value=t('noticeEmail.stale');}
  else error.value=t('noticeEmail.uncertain');
 }finally{if(valid(token))setBusy(false);}
 if(valid(token)&&denied)emit('denied',denied);else if(valid(token)&&reload)await load();
}
function closeDetail(){if(locked.value||reviewing.value)return;clearPrivate();heading.value?.focus();}
function close(){if(locked.value||reviewing.value)return;clear();}
const date=(value:string)=>formatDateTime(value,locale.value);
</script>
<template>
 <section class="notice-email" :aria-labelledby="`notice-email-${noticeId}`" :aria-busy="busy">
  <h5 :id="`notice-email-${noticeId}`" ref="heading" tabindex="-1">{{t('noticeEmail.title')}}</h5>
  <p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="message" role="status">{{message}}</p>
  <button v-if="!opened&&!reviewing" type="button" class="button button-secondary" :disabled="locked" @click="load">{{t('noticeEmail.open')}}</button>
  <template v-if="opened||reviewing">
   <p>{{t('noticeEmail.help')}}</p>
   <section v-if="queueReview" class="email-review">
    <h6 ref="reviewHeading" tabindex="-1">{{t('noticeEmail.review')}}</h6>
    <p>{{t('noticeEmail.to')}}: {{queueReview.preview.contactName??t('common.notProvided')}} &lt;{{queueReview.preview.recipientEmail??t('common.notProvided')}}&gt;</p>
    <p>{{t('noticeEmail.from')}}: {{queueReview.preview.sender.name}} &lt;{{queueReview.preview.sender.email??t('common.notProvided')}}&gt;</p><p v-if="queueReview.preview.sender.replyTo">{{t('noticeEmail.replyTo')}}: {{queueReview.preview.sender.replyTo}}</p>
    <p>{{t('noticeEmail.language')}}: {{queueReview.body.locale==='bs-BA'?'Bosanski':'English'}}</p>
    <template v-if="queueReview.preview.message"><p>{{t('noticeEmail.subject')}}: <strong>{{queueReview.preview.message.subject}}</strong></p><pre class="email-message">{{queueReview.preview.message.text}}</pre></template>
    <p v-if="!queueReview.preview.supported">{{t('noticeEmail.unsupported')}}</p>
    <p v-else-if="!queueReview.preview.canQueue">{{t('noticeEmail.exists')}} {{queueReview.preview.existingDelivery?t(`noticeEmail.status.${queueReview.preview.existingDelivery.status}`):''}}</p>
    <p v-if="queueReview.preview.canQueue&&queueReview.preview.existingDelivery">{{t('noticeEmail.replacement')}}</p>
    <p>{{t('noticeEmail.separation')}}</p>
    <div class="toolbar"><button v-if="queueReview.preview.canQueue" type="button" class="button button-primary" :disabled="locked" @click="confirm">{{t(attempted?'noticeEmail.retry':'noticeEmail.confirm')}}</button><button v-if="!attempted" type="button" class="button button-secondary" :disabled="locked" @click="edit">{{t('common.edit')}}</button></div>
   </section>
   <section v-else-if="evidenceReview" class="email-review">
    <h6 ref="reviewHeading" tabindex="-1">{{t('noticeEmail.reviewEvidence')}}</h6>
    <p>{{evidenceReview.detail.contactName}} &lt;{{evidenceReview.detail.recipientEmail}}&gt; · {{t('noticeEmail.revision')}} {{evidenceReview.detail.delivery.deliveryRevision}}</p>
    <template v-if="evidenceReview.detail.message"><p>{{t('noticeEmail.subject')}}: {{evidenceReview.detail.message.subject}}</p><pre class="email-message">{{evidenceReview.detail.message.text}}</pre></template>
    <p>{{t(`noticeEmail.${evidenceReview.body.outcome}`)}}</p><p class="private-reason">{{t('noticeEmail.reason')}}: {{evidenceReview.body.reason}}</p><p v-if="evidenceReview.body.providerMessageReference">{{t('noticeEmail.reference')}}: {{evidenceReview.body.providerMessageReference}}</p><p>{{t('noticeEmail.evidenceHelp')}}</p>
    <div class="toolbar"><button type="button" class="button button-primary" :disabled="locked" @click="confirm">{{t(attempted?'noticeEmail.retry':'noticeEmail.confirmEvidence')}}</button><button v-if="!attempted" type="button" class="button button-secondary" :disabled="locked" @click="edit">{{t('common.edit')}}</button></div>
   </section>
   <template v-else>
    <form class="email-form" @submit.prevent="prepare">
     <label :for="`email-contact-${noticeId}`">{{t('noticeEmail.contact')}}</label><select :id="`email-contact-${noticeId}`" ref="contactInput" v-model="contactId" required :disabled="locked"><option value="">{{t('noticeEmail.choose')}}</option><option v-for="contact in contacts" :key="contact.contactId" :value="contact.contactId" :disabled="!contact.usable">{{contact.displayName??t('common.notProvided')}} · {{contact.email??t('common.notProvided')}}</option></select>
     <div v-if="contactOffset||nextContactOffset!==null" class="toolbar"><button type="button" class="button button-secondary" :disabled="locked||!contactOffset" @click="contactPage(Math.max(0,contactOffset-50))">{{t('registry.previous')}}</button><button type="button" class="button button-secondary" :disabled="locked||nextContactOffset===null" @click="contactPage(nextContactOffset??0)">{{t('registry.next')}}</button></div>
     <p v-if="!contacts.length">{{t('noticeEmail.noContacts')}}</p><p v-else-if="!contacts.some(contact=>contact.usable)">{{t('noticeEmail.noUsableContacts')}}</p>
     <label :for="`email-language-${noticeId}`">{{t('noticeEmail.language')}}</label><select :id="`email-language-${noticeId}`" v-model="language" :disabled="locked" required><option value="">{{t('noticeEmail.chooseLanguage')}}</option><option value="en">English</option><option value="bs-BA">Bosanski</option></select>
     <button type="submit" class="button button-secondary" :disabled="locked||!contactId||!language">{{t('noticeEmail.review')}}</button>
    </form>
    <h6>{{t('noticeEmail.history')}}</h6><p v-if="!deliveries.length">{{t('noticeEmail.empty')}}</p>
    <ol class="email-history"><li v-for="item in deliveries" :key="item.deliveryId"><p>{{t('noticeEmail.revision')}} {{item.deliveryRevision}} · {{date(item.createdAt)}} · {{t(`noticeEmail.status.${item.status}`)}}</p><p>{{t('noticeEmail.attempts')}}: {{item.attemptCount}}</p><p v-if="item.submissionRecordedAt">{{t('noticeEmail.submissionRecordedAt')}}: {{date(item.submissionRecordedAt)}}</p><button type="button" class="button button-secondary" :disabled="locked" @click="openDetail(item.deliveryId)">{{t('noticeEmail.detail')}}</button></li></ol>
    <div class="toolbar"><button type="button" class="button button-secondary" :disabled="locked" @click="load">{{t('noticeEmail.reload')}}</button><template v-if="historyOffset||nextHistoryOffset!==null"><button type="button" class="button button-secondary" :disabled="locked||!historyOffset" @click="historyPage(Math.max(0,historyOffset-50))">{{t('registry.previous')}}</button><button type="button" class="button button-secondary" :disabled="locked||nextHistoryOffset===null" @click="historyPage(nextHistoryOffset??0)">{{t('registry.next')}}</button></template><button type="button" class="button button-secondary" :disabled="locked" @click="close">{{t('common.close')}}</button></div>
    <section v-if="detail" class="email-detail">
     <h6 ref="detailHeading" tabindex="-1">{{t('noticeEmail.detail')}}</h6><p>{{detail.contactName??t('common.notProvided')}} &lt;{{detail.recipientEmail??t('common.notProvided')}}&gt;</p><p>{{t(`noticeEmail.status.${detail.delivery.status}`)}} · {{t('noticeEmail.revision')}} {{detail.delivery.deliveryRevision}}</p><p v-if="detail.delivery.failureCode">{{t('noticeEmail.diagnostic')}}: {{detail.delivery.failureCode}}</p><p v-if="detail.providerMessageReference">{{t('noticeEmail.reference')}}: {{detail.providerMessageReference}}</p>
     <template v-if="detail.message"><p>{{t('noticeEmail.subject')}}: {{detail.message.subject}}</p><pre class="email-message">{{detail.message.text}}</pre></template><p v-else>{{t('noticeEmail.unreadable')}}</p>
     <ol><li v-for="attempt in detail.attempts" :key="attempt.attemptId"><p>{{t('noticeEmail.attempts')}} {{attempt.attemptNumber}} · {{date(attempt.claimedAt)}} · {{attempt.outcome?t(`noticeEmail.status.${attempt.outcome}`):t('noticeEmail.status.sending')}}</p><p v-if="attempt.failureCode">{{t('noticeEmail.diagnostic')}}: {{attempt.failureCode}}</p><p v-if="attempt.providerMessageReference">{{t('noticeEmail.reference')}}: {{attempt.providerMessageReference}}</p></li></ol>
     <div v-if="detail.reconciliation"><p>{{t(`noticeEmail.${detail.reconciliation.outcome}`)}} · {{date(detail.reconciliation.recordedAt)}}</p><p class="private-reason">{{t('noticeEmail.reason')}}: {{detail.reconciliation.reason}}</p></div>
     <form v-if="detail.canReconcile" class="email-form" @submit.prevent="prepareEvidence"><p>{{t('noticeEmail.evidenceHelp')}}</p><label :for="`email-outcome-${noticeId}`">{{t('noticeEmail.outcome')}}</label><select :id="`email-outcome-${noticeId}`" v-model="outcome" required :disabled="locked"><option value="">{{t('noticeEmail.chooseOutcome')}}</option><option value="confirmed_sent">{{t('noticeEmail.confirmed_sent')}}</option><option value="confirmed_not_sent">{{t('noticeEmail.confirmed_not_sent')}}</option></select><label :for="`email-reason-${noticeId}`">{{t('noticeEmail.reason')}}</label><textarea :id="`email-reason-${noticeId}`" ref="reasonInput" v-model="reason" required minlength="3" maxlength="2000" rows="3" :disabled="locked"/><label :for="`email-reference-${noticeId}`">{{t('noticeEmail.reference')}}</label><input :id="`email-reference-${noticeId}`" v-model="reference" maxlength="998" :disabled="locked"><button type="submit" class="button button-secondary" :disabled="locked||!outcome||reason.trim().length<3">{{t('noticeEmail.reviewEvidence')}}</button></form>
     <p>{{t('noticeEmail.separation')}}</p><button type="button" class="button button-secondary" :disabled="locked" @click="closeDetail">{{t('common.close')}}</button>
    </section>
   </template>
  </template>
 </section>
</template>
<style scoped>
.notice-email h5{font-size:1rem;font-weight:600;margin:.5rem 0;}.notice-email h6{font-size:.95rem;font-weight:600;margin:.5rem 0;}.notice-email strong{display:inline;font-size:inherit;text-transform:none;margin:0;}.notice-email .toolbar{display:flex;flex-wrap:wrap;gap:.5rem;}.notice-email,.email-form{display:grid;grid-template-columns:minmax(0,1fr);gap:.6rem;min-width:0;overflow-wrap:anywhere;}.notice-email{margin-top:1rem;border-top:1px solid var(--border,#353535);padding-top:1rem;}input,select,textarea{max-width:100%;min-width:0;box-sizing:border-box;}.email-message,.private-reason{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;}.email-review,.email-detail{border:1px solid var(--border,#353535);padding:.8rem;min-width:0;}.email-history{padding-left:1.2rem;}
</style>
