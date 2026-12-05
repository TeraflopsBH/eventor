<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type BookingAmendmentIssueReview,type BookingAmendmentIssueReceipt,type BookingAmendmentOfferIssues} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
import BookingAmendmentCustomerTerms from './BookingAmendmentCustomerTerms.vue';

const props=defineProps<{organizationId:string;bookingId:string;offerId:string;offerRevisionId:string;offerState:string;prepared:boolean;reviewVersion:number;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];denied:[failure:ApiError];stale:[failure:ApiError];changed:[]}>();
const {t,locale}=useI18n();
const review=ref<BookingAmendmentIssueReview|null>(null),history=ref<BookingAmendmentOfferIssues|null>(null),receipt=ref<BookingAmendmentIssueReceipt|null>(null);
const loadingReview=ref(false),loadingHistory=ref(false),busy=ref(false),confirmed=ref(false),error=ref(''),notice=ref('');
const pendingIssue=ref<{key:string;body:{reviewFingerprint:string;publicationConfirmed:true}}|null>(null),pendingRevoke=ref<{key:string;issueId:string}|null>(null);
const scope=computed(()=>[props.organizationId,props.bookingId,props.offerId].join(':'));
const headingId=computed(()=>'amendment-agreement-'+props.offerId);
const unresolved=computed(()=>!!pendingIssue.value||!!pendingRevoke.value);
const link=computed(()=>{
 const current=receipt.value,entry=history.value?.entries.find(value=>value.issueId===current?.issueId);
 if(!current||!entry||props.offerState!=='issued'||!entry.publicAccessEnabled||entry.revokedAt||entry.useCount!==0||entry.offerRevisionId!==props.offerRevisionId||Date.parse(entry.expiresAt)<=Date.now())return '';
 return new URL('/offers/'+encodeURIComponent(current.offerId),window.location.origin).href+'#token='+encodeURIComponent(current.acceptanceToken);
});
let active=true,epoch=0,reviewRead=0,historyRead=0;
const identity=()=>({epoch,scope:scope.value});
const valid=(value:ReturnType<typeof identity>)=>active&&value.epoch===epoch&&value.scope===scope.value;
function setBusy(value:boolean){if(busy.value===value)return;busy.value=value;emit('busy',value);}
function clearReview(){review.value=null;confirmed.value=false;}
function clearAll(){clearReview();history.value=null;receipt.value=null;pendingIssue.value=null;pendingRevoke.value=null;error.value='';notice.value='';}
function failure(value:unknown){
 error.value=value instanceof ApiError?formatApiError(value,t):t('bookingAmendment.failed');
 if(value instanceof ApiError&&[401,403].includes(value.status)){clearAll();error.value=formatApiError(value,t);emit('denied',value);}
 else if(value instanceof ApiError&&value.status===409){clearReview();history.value=null;emit('stale',value);}
}
async function loadReview(){
 if(busy.value||props.disabled||unresolved.value||!props.prepared)return;
 const context=identity(),request=++reviewRead,revision=props.offerRevisionId;loadingReview.value=true;clearReview();error.value='';notice.value='';
 try{
  const result=await api.readBookingAmendmentIssueReview(props.offerId);if(!valid(context)||request!==reviewRead||revision!==props.offerRevisionId)return;
  const data=result.data;
  if(data.reviewContext.offerId!==props.offerId||data.reviewContext.bookingId!==props.bookingId||data.reviewContext.offerRevisionId!==revision||data.capabilityIssued!==false||data.effectiveAmendment!==false)throw new ApiError(t('amendmentIssue.mismatch'),409,'BOOKING_AMENDMENT_ISSUE_REVIEW_INVALID');
  review.value=data;
 }catch(value){if(valid(context)&&request===reviewRead)failure(value);}
 finally{if(valid(context)&&request===reviewRead)loadingReview.value=false;}
}
async function loadHistory(before?:string,internal=false){
 if(!internal&&(busy.value||props.disabled||unresolved.value))return;
 const context=identity(),request=++historyRead,previous=history.value;loadingHistory.value=true;error.value='';if(!before)history.value=null;
 try{
  const result=await api.readBookingAmendmentOfferIssues(props.offerId,before);if(!valid(context)||request!==historyRead)return;
  const data=result.data,seen=new Set(previous?.entries.map(value=>value.issueId)??[]);
  if(data.offerId!==props.offerId||data.bookingId!==props.bookingId||data.historicalOnly!==true||before&&data.entries.some(value=>seen.has(value.issueId)))throw new ApiError(t('amendmentIssue.mismatch'),409,'BOOKING_AMENDMENT_ISSUE_HISTORY_INVALID');
  history.value={...data,entries:before?[...(previous?.entries??[]),...data.entries]:data.entries};
 }catch(value){if(valid(context)&&request===historyRead){history.value=null;failure(value);}}
 finally{if(valid(context)&&request===historyRead)loadingHistory.value=false;}
}
async function issue(){
 if(busy.value||props.disabled||pendingRevoke.value)return;
 if(!pendingIssue.value){
  if(!props.prepared||!review.value||!confirmed.value||!review.value.capacityReview.supported)return;
  pendingIssue.value={key:crypto.randomUUID(),body:{reviewFingerprint:review.value.issueFingerprint,publicationConfirmed:true}};
 }
 const chosen=pendingIssue.value,context=identity();setBusy(true);error.value='';notice.value='';
 try{
  const result=await api.issueBookingAmendmentAgreement(props.offerId,chosen.body,chosen.key);if(!valid(context))return;
  if(result.data.offerId!==props.offerId||result.data.bookingId!==props.bookingId||result.data.publicAccessEnabled!==true||result.data.effectiveAmendment!==false)throw new ApiError(t('amendmentIssue.mismatch'),409,'BOOKING_AMENDMENT_ISSUE_RECEIPT_INVALID');
  receipt.value=result.data;pendingIssue.value=null;clearReview();notice.value=t('amendmentIssue.issued');
  await loadHistory(undefined,true);if(!valid(context))return;setBusy(false);emit('changed');
 }catch(value){
  if(!valid(context))return;
  if(value instanceof ApiError&&value.status>=400&&value.status<500&&value.status!==429&&value.code!=='REQUEST_IN_PROGRESS')pendingIssue.value=null;
  failure(value);
 }finally{if(valid(context))setBusy(false);}
}
async function revoke(issueId:string){
 if(busy.value||props.disabled||pendingIssue.value||pendingRevoke.value&&pendingRevoke.value.issueId!==issueId)return;
 if(!pendingRevoke.value)pendingRevoke.value={issueId,key:crypto.randomUUID()};
 const chosen=pendingRevoke.value,context=identity();setBusy(true);error.value='';notice.value='';
 try{
  const result=await api.revokeBookingAmendmentAgreement(props.offerId,chosen.issueId,chosen.key);if(!valid(context))return;
  if(result.data.offerId!==props.offerId||result.data.bookingId!==props.bookingId||result.data.issueId!==chosen.issueId||result.data.effectiveAmendment!==false)throw new ApiError(t('amendmentIssue.mismatch'),409,'BOOKING_AMENDMENT_ISSUE_REVOCATION_INVALID');
  if(receipt.value?.issueId===chosen.issueId)receipt.value=null;
  pendingRevoke.value=null;notice.value=t('amendmentIssue.revoked');await loadHistory(undefined,true);
  if(!valid(context))return;setBusy(false);emit('changed');
 }catch(value){
  if(!valid(context))return;
  if(value instanceof ApiError&&value.status>=400&&value.status<500&&value.status!==429&&value.code!=='REQUEST_IN_PROGRESS')pendingRevoke.value=null;
  failure(value);
 }finally{if(valid(context))setBusy(false);}
}
async function retrieveLink(issueId:string){
 if(busy.value||props.disabled||unresolved.value)return;
 const context=identity();setBusy(true);receipt.value=null;error.value='';notice.value='';
 try{
  const result=await api.readBookingAmendmentAgreementLink(props.offerId,issueId);if(!valid(context))return;
  if(result.data.offerId!==props.offerId||result.data.bookingId!==props.bookingId||result.data.issueId!==issueId||result.data.publicAccessEnabled!==true||result.data.effectiveAmendment!==false)throw new ApiError(t('amendmentIssue.mismatch'),409,'BOOKING_AMENDMENT_ISSUE_RECEIPT_INVALID');
  receipt.value=result.data;await loadHistory(undefined,true);
 }catch(value){if(valid(context))failure(value);}
 finally{if(valid(context))setBusy(false);}
}
async function copyLink(){if(!link.value)return;try{await navigator.clipboard.writeText(link.value);if(active)notice.value=t('amendmentIssue.copied');}catch{if(active)error.value=t('amendmentIssue.copyManually');}}
watch(scope,()=>{epoch++;reviewRead++;historyRead++;loadingReview.value=false;loadingHistory.value=false;clearAll();setBusy(false);});
watch([()=>props.offerRevisionId,()=>props.reviewVersion],()=>{reviewRead++;historyRead++;loadingReview.value=false;loadingHistory.value=false;clearReview();receipt.value=null;history.value=null;});
watch(()=>props.prepared,()=>{reviewRead++;loadingReview.value=false;clearReview();});
onBeforeUnmount(()=>{active=false;epoch++;reviewRead++;historyRead++;clearAll();setBusy(false);});
</script>
<template>
 <section class="amendment-agreement" :aria-labelledby="headingId" :aria-busy="busy||loadingReview||loadingHistory">
  <h6 :id="headingId">{{t('amendmentIssue.title')}}</h6><p>{{t('amendmentIssue.help')}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="notice" role="status">{{notice}}</p>
  <template v-if="pendingIssue">
   <p v-if="!busy">{{t('amendmentIssue.pendingHelp')}}</p><button type="button" class="button button-primary" :disabled="busy||disabled" @click="issue">{{t(busy?'amendmentIssue.saving':'amendmentIssue.retryIssue')}}</button>
  </template>
  <button v-else-if="prepared&&!receipt" type="button" class="button button-secondary" :disabled="busy||disabled||loadingReview||unresolved" @click="loadReview">{{t('amendmentIssue.review')}}</button>
  <p v-if="loadingReview||loadingHistory" role="status">{{t('amendmentIssue.loading')}}</p>
  <p v-if="busy" role="status">{{t('amendmentIssue.saving')}}</p>
  <template v-if="pendingRevoke">
   <p v-if="!busy">{{t('amendmentIssue.pendingHelp')}}</p><button type="button" class="button button-secondary" :disabled="busy||disabled" @click="revoke(pendingRevoke.issueId)">{{t(busy?'amendmentIssue.saving':'amendmentIssue.retryRevoke')}}</button>
  </template>
  <template v-if="review">
   <p><strong>{{t('amendmentIssue.recipient')}}:</strong> {{review.recipient.displayName??t('bookingAmendment.recipientUnknown')}}<span v-if="review.recipient.email"> — {{review.recipient.email}}</span></p>
   <p>{{t('amendmentIssue.advisory')}}</p><p v-if="!review.capacityReview.supported" class="form-error">{{t('amendmentIssue.unsupported')}}</p>
   <BookingAmendmentCustomerTerms :preview="review.customerPreview"/>
   <form @submit.prevent="issue">
    <label class="agreement-confirm"><input v-model="confirmed" type="checkbox" :disabled="busy||disabled||unresolved"/>{{t('amendmentIssue.confirm')}}</label>
    <button type="submit" class="button button-primary" :disabled="busy||disabled||unresolved||!confirmed||!review.capacityReview.supported">{{t('amendmentIssue.issue')}}</button>
   </form>
  </template>
  <div v-if="link" class="agreement-link">
   <label :for="headingId+'-link'">{{t('amendmentIssue.customerLink')}}</label><input :id="headingId+'-link'" :value="link" readonly spellcheck="false"/>
   <button type="button" class="button button-secondary" :disabled="busy||disabled" @click="copyLink">{{t('amendmentIssue.copy')}}</button>
  </div>
  <button type="button" class="button button-secondary" :disabled="busy||disabled||loadingHistory||unresolved" @click="loadHistory()">{{t('amendmentIssue.history')}}</button>
  <template v-if="history">
   <p>{{t('amendmentIssue.historyHelp')}}</p><p v-if="!history.entries.length">{{t('amendmentIssue.empty')}}</p>
   <ol v-else><li v-for="entry in history.entries" :key="entry.issueId">
    <strong>{{t('amendmentIssue.revision',{revision:entry.offerRevisionNumber})}} · {{t(entry.publicAccessEnabled?'amendmentIssue.published':'amendmentIssue.private')}}</strong>
    <p>{{entry.recipient.displayName??entry.recipient.email??t('bookingAmendment.recipientUnknown')}}<span v-if="entry.recipient.displayName&&entry.recipient.email"> — {{entry.recipient.email}}</span></p>
    <a v-if="entry.publicAccessEnabled" :href="'/staff/booking-offers/'+encodeURIComponent(offerId)+'/approval?issueId='+encodeURIComponent(entry.issueId)" target="_blank" rel="noopener noreferrer">{{t('approvalReview.open')}}</a>
    <p>{{t('amendmentIssue.issuedAt')}}: {{formatDateTime(entry.issuedAt,locale)}} · {{t('amendmentIssue.expiresAt')}}: {{formatDateTime(entry.expiresAt,locale)}}</p>
    <p v-if="entry.customerDecision">{{t('amendmentIssue.decision')}}: {{t('amendmentIssue.decisions.'+entry.customerDecision.decision)}} · {{formatDateTime(entry.customerDecision.decidedAt,locale)}}</p>
    <p v-if="entry.revokedAt">{{t('amendmentIssue.linkClosed')}} · {{formatDateTime(entry.revokedAt,locale)}}</p>
    <button v-if="entry.canRequestLink" type="button" class="button button-secondary" :disabled="busy||disabled||unresolved" @click="retrieveLink(entry.issueId)">{{t('amendmentIssue.retrieve')}}</button>
    <button v-if="!entry.revokedAt&&!pendingRevoke" type="button" class="button button-quiet" :disabled="busy||disabled||!!pendingIssue" @click="revoke(entry.issueId)">{{t('amendmentIssue.revoke')}}</button>
   </li></ol>
   <button v-if="history.nextBeforeIssueId" type="button" class="button button-secondary" :disabled="busy||disabled||loadingHistory||unresolved" @click="loadHistory(history.nextBeforeIssueId)">{{t('amendmentIssue.more')}}</button>
  </template>
 </section>
</template>
<style scoped>
.amendment-agreement{display:grid;gap:.65rem;min-width:0;overflow-wrap:anywhere}.amendment-agreement p{margin:.25rem 0}.agreement-confirm{display:flex;gap:.6rem;align-items:flex-start}.agreement-confirm input{width:auto;flex:0 0 auto}.agreement-link{display:grid;gap:.5rem;min-width:0}.agreement-link input{width:100%;min-width:0;box-sizing:border-box}button{max-width:100%;white-space:normal}li{margin-block:.7rem}form{display:grid;gap:.5rem}
</style>
