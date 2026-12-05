<script setup lang="ts">
import {computed,onBeforeUnmount,ref} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type BookingAmendmentCommercialReview,type BookingAmendmentRecipientReview} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
const props=defineProps<{context:BookingAmendmentCommercialReview;disabled:boolean;checkReference:()=>Promise<boolean>}>();
const emit=defineEmits<{busy:[value:boolean];denied:[failure:ApiError];stale:[failure:ApiError];changed:[]}>();
const {t,locale}=useI18n();
const review=ref<BookingAmendmentRecipientReview|null>(null),loading=ref(false),saving=ref(false),error=ref(''),selected=ref(''),confirmed=ref(false);
const headingId=computed(()=>'booking-amendment-recipient-'+props.context.offerId);
const choice=computed(()=>review.value?.contacts.find(c=>c.contactId===selected.value));
let active=true,generation=0,pending:{body:string;key:string}|null=null;
function clear(){review.value=null;selected.value='';confirmed.value=false;}
function failure(value:unknown){
 if(!active)return;error.value=value instanceof ApiError?formatApiError(value,t):t('bookingAmendment.failed');
 if(value instanceof ApiError&&[401,403,409].includes(value.status)){clear();generation++;if(value.status===409)emit('stale',value);else emit('denied',value);}
}
function key(body:unknown){const text=JSON.stringify(body);if(pending?.body!==text)pending={body:text,key:crypto.randomUUID()};return pending!.key;}
function sameContext(value:BookingAmendmentCommercialReview){
 return (Object.keys(props.context) as Array<keyof BookingAmendmentCommercialReview>).every(key=>key==='priceSummary'
  ?Object.keys(props.context.priceSummary).every(field=>value.priceSummary[field as keyof typeof value.priceSummary]===props.context.priceSummary[field as keyof typeof value.priceSummary])
  :value[key]===props.context[key]);
}
async function load(offset=0){
 const request=++generation,proof=props.context.reviewFingerprint,offer=props.context.offerId;
 loading.value=true;error.value='';selected.value='';confirmed.value=false;if(offset===0)review.value=null;
 try{
  const result=await api.readBookingAmendmentRecipientReview(offer,offset);const allowed=await props.checkReference();
  if(!active||request!==generation||proof!==props.context.reviewFingerprint||offer!==props.context.offerId)return;
  if(!allowed)throw new ApiError(t('bookingAmendment.pricingUnavailable'),403,'FORBIDDEN');
  if(!sameContext(result.data.reviewContext)||result.data.requiresExplicitAuthorization!==true||result.data.linkIssued!==false||result.data.effectiveAmendment!==false)throw new ApiError(t('bookingAmendment.stale'),409,'BOOKING_AMENDMENT_SOURCE_UNAVAILABLE');
  if(offset&&review.value&&review.value.latestSelection?.eventId!==result.data.latestSelection?.eventId){await load();return;}
  review.value={...result.data,contacts:offset?[...(review.value?.contacts??[]),...result.data.contacts]:result.data.contacts};pending=null;
 }catch(value){if(active&&request===generation)failure(value);}finally{if(active&&request===generation)loading.value=false;}
}
async function save(withdraw=false){
 if(saving.value||loading.value||props.disabled||!review.value)return;
 const contact=choice.value,withdrawal=review.value.withdrawalFingerprint;if(withdraw?!withdrawal:!contact||!confirmed.value)return;
 const request=++generation,offer=props.context.offerId,revision=props.context.offerRevisionId,proof=props.context.reviewFingerprint;
 saving.value=true;emit('busy',true);error.value='';
 try{
  const body=withdraw?{withdrawalFingerprint:withdrawal!}:{contactId:contact!.contactId,selectionFingerprint:contact!.selectionFingerprint,authorizationConfirmed:true as const};
  const result=withdraw?await api.withdrawBookingAmendmentRecipient(offer,body as {withdrawalFingerprint:string},key(body)):await api.authorizeBookingAmendmentRecipient(offer,body as {contactId:string;selectionFingerprint:string;authorizationConfirmed:true},key(body));
  if(!active||request!==generation||proof!==props.context.reviewFingerprint)return;
  if(result.data.offerId!==offer||result.data.offerRevisionId!==revision||result.data.action!==(withdraw?'withdraw':'authorize')||result.data.contactId!==(withdraw?review.value?.latestSelection?.contactId:contact?.contactId)||result.data.linkIssued!==false||result.data.effectiveAmendment!==false)throw new ApiError(t('bookingAmendment.stale'),409,'BOOKING_AMENDMENT_SOURCE_UNAVAILABLE');
  pending=null;emit('changed');await load();
 }catch(value){if(active&&request===generation)failure(value);}finally{if(active){saving.value=false;emit('busy',false);}}
}
onBeforeUnmount(()=>{active=false;generation++;clear();pending=null;if(saving.value)emit('busy',false);});
</script>
<template>
 <section class="amendment-recipient-authorization" :aria-labelledby="headingId" :aria-busy="loading||saving">
  <h6 :id="headingId">{{t('bookingAmendment.recipientTitle')}}</h6>
  <p>{{t('bookingAmendment.recipientHelp')}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p>
  <p v-if="loading" role="status">{{t('bookingAmendment.recipientLoading')}}</p>
  <button type="button" class="button button-secondary" :disabled="disabled||loading||saving" @click="load()">{{t('bookingAmendment.recipientRefresh')}}</button>
  <template v-if="review">
   <div v-if="review.latestSelection" role="status">
    <p>{{t(review.latestSelection.action==='withdraw'?'bookingAmendment.recipientWithdrawn':review.latestSelection.isCurrent?'bookingAmendment.recipientRecorded':'bookingAmendment.recipientNeedsReview')}}</p>
    <p>{{review.latestSelection.displayName??review.latestSelection.email??t('bookingAmendment.recipientUnknown')}} — {{formatDateTime(review.latestSelection.recordedAt,locale)}}</p>
   </div>
   <p v-if="!review.contacts.length">{{t('bookingAmendment.recipientEmpty')}}</p>
   <form v-else @submit.prevent="save()">
    <label :for="headingId+'-contact'">{{t('bookingAmendment.recipientContact')}}</label>
     <select :id="headingId+'-contact'" v-model="selected" :disabled="disabled||loading||saving" @change="confirmed=false">
      <option value="">{{t('bookingAmendment.recipientChoose')}}</option>
      <option v-for="contact in review.contacts" :key="contact.contactId" :value="contact.contactId" :disabled="!contact.displayName&&!contact.email">{{contact.displayName??contact.email??t('bookingAmendment.recipientUnknown')}}{{contact.displayName&&contact.email?' — '+contact.email:''}}</option>
     </select>
    <label><input v-model="confirmed" type="checkbox" :disabled="disabled||loading||saving||!choice"> {{t('bookingAmendment.recipientAttestation')}}</label>
    <button type="submit" class="button" :disabled="disabled||loading||saving||!choice||!confirmed">{{t('bookingAmendment.recipientRecord')}}</button>
   </form>
   <button v-if="review.nextOffset!==null" type="button" class="button button-secondary" :disabled="disabled||loading||saving" @click="load(review.nextOffset)">{{t('bookingAmendment.recipientMore')}}</button>
   <button v-if="review.withdrawalFingerprint" type="button" class="button button-secondary" :disabled="disabled||loading||saving" @click="save(true)">{{t('bookingAmendment.recipientWithdraw')}}</button>
  </template>
 </section>
</template>

<style scoped>
.amendment-recipient-authorization, label { min-width: 0; }
form { display: grid; gap: .75rem; }
select { width: 100%; min-width: 0; max-width: 100%; }
p { overflow-wrap: anywhere; }
button { max-width: 100%; white-space: normal; }
</style>
