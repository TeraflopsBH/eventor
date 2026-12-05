<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type BookingAmendmentIssueReference} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import BookingAmendmentAgreement from './BookingAmendmentAgreement.vue';
const props=defineProps<{organizationId:string;bookingId:string;requestId:string;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];denied:[failure:ApiError]}>();
const {t}=useI18n(),reference=ref<BookingAmendmentIssueReference|null>(null),busy=ref(false),error=ref('');
const scope=computed(()=>[props.organizationId,props.bookingId,props.requestId].join(':'));
let active=true,generation=0;
function setBusy(value:boolean){if(busy.value===value)return;busy.value=value;emit('busy',value);}
function denied(value:ApiError){reference.value=null;error.value=formatApiError(value,t);emit('denied',value);}
async function load(){
 if(busy.value||props.disabled)return;
 const current=++generation;reference.value=null;error.value='';setBusy(true);
 try{
  const {data}=await api.readBookingAmendmentIssueReference(props.bookingId,props.requestId);if(!active||current!==generation)return;
  if(data.bookingId!==props.bookingId||data.requestId!==props.requestId||!data.canManageIssues&&data.offer!==null)throw new ApiError(t('amendmentIssue.mismatch'),409,'BOOKING_AMENDMENT_ISSUE_HISTORY_INVALID');
  reference.value=data;
 }catch(value){if(active&&current===generation){error.value=value instanceof ApiError?formatApiError(value,t):t('bookingAmendment.failed');if(value instanceof ApiError&&[401,403].includes(value.status))denied(value);}}
 finally{if(active&&current===generation)setBusy(false);}
}
watch(scope,()=>{generation++;reference.value=null;error.value='';setBusy(false);});
onBeforeUnmount(()=>{active=false;generation++;reference.value=null;setBusy(false);});
</script>
<template>
 <section class="amendment-retained-issues" :aria-busy="busy">
  <button type="button" class="button button-secondary" :disabled="disabled||busy" @click="load">{{t('amendmentIssue.retained')}}</button>
  <p v-if="error" role="alert">{{error}}</p>
  <p v-if="reference&&!reference.canManageIssues">{{t('amendmentIssue.organizationRequired')}}</p>
  <p v-else-if="reference&&!reference.offer">{{t('amendmentIssue.none')}}</p>
  <BookingAmendmentAgreement v-if="reference?.canManageIssues&&reference.offer" :organization-id="organizationId" :booking-id="bookingId" :offer-id="reference.offer.offerId" :offer-revision-id="reference.offer.offerRevisionId" :offer-state="reference.offer.offerState" :prepared="false" :review-version="0" :disabled="disabled||busy" @busy="setBusy" @denied="denied" @stale="reference=null"/>
 </section>
</template>
