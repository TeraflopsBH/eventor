<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type BookingAmendmentRecipientHistory} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
const props=defineProps<{organizationId:string;bookingId:string;offerId:string;disabled:boolean}>();
const emit=defineEmits<{denied:[failure:ApiError]}>();
const {t,locale}=useI18n();
const history=ref<BookingAmendmentRecipientHistory|null>(null),loading=ref(false),error=ref('');
const scope=computed(()=>[props.organizationId,props.bookingId,props.offerId].join(':'));
const headingId=computed(()=>'amendment-recipient-history-'+props.offerId);
let active=true,generation=0;
function clear(){history.value=null;error.value='';}
async function load(before?:string){
 if(loading.value||props.disabled)return;
 const request=++generation,identity=scope.value;loading.value=true;error.value='';if(!before)history.value=null;
 try{
  const result=await api.readBookingAmendmentRecipientHistory(props.offerId,before);
  if(!active||request!==generation||identity!==scope.value)return;
  const data=result.data,seen=new Set(history.value?.entries.map(e=>e.eventId)??[]);
  if(data.offerId!==props.offerId||data.bookingId!==props.bookingId||data.historicalOnly!==true||data.entries.some(e=>seen.has(e.eventId)))throw new ApiError(t('bookingAmendment.historyMismatch'),409,'BOOKING_AMENDMENT_RECIPIENT_HISTORY_INVALID');
  history.value={...data,entries:before?[...(history.value?.entries??[]),...data.entries]:data.entries};
 }catch(value){
  if(!active||request!==generation||identity!==scope.value)return;
  history.value=null;if(value instanceof ApiError&&[401,403].includes(value.status))emit('denied',value);
  error.value=value instanceof ApiError?formatApiError(value,t):t('bookingAmendment.failed');
 }finally{if(active&&request===generation)loading.value=false;}
}
watch(scope,()=>{generation++;loading.value=false;clear();});
onBeforeUnmount(()=>{active=false;generation++;clear();});
</script>
<template>
 <section class="amendment-recipient-history" :aria-labelledby="headingId" :aria-busy="loading">
  <h6 :id="headingId">{{t('bookingAmendment.historyTitle')}}</h6>
  <p>{{t('bookingAmendment.historyHelp')}}</p>
  <button type="button" class="button button-secondary" :disabled="disabled||loading" @click="load()">{{t('bookingAmendment.historyRefresh')}}</button>
  <p v-if="loading" role="status">{{t('bookingAmendment.historyLoading')}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p>
  <template v-if="history">
   <p v-if="!history.entries.length">{{t('bookingAmendment.historyEmpty')}}</p>
   <ol v-else>
    <li v-for="entry in history.entries" :key="entry.eventId">
     <strong>{{t(entry.action==='authorize'?'bookingAmendment.historyAuthorized':'bookingAmendment.historyWithdrawn')}}</strong>
     <p>{{entry.displayName??entry.email??t('bookingAmendment.recipientUnknown')}}<span v-if="entry.displayName&&entry.email"> — {{entry.email}}</span></p>
     <p>{{t('bookingAmendment.historyRevision',{revision:entry.offerRevisionNumber})}} — {{formatDateTime(entry.recordedAt,locale)}}</p>
    </li>
   </ol>
   <button v-if="history.nextBeforeEventId" type="button" class="button button-secondary" :disabled="disabled||loading" @click="load(history.nextBeforeEventId)">{{t('bookingAmendment.historyMore')}}</button>
  </template>
 </section>
</template>
<style scoped>
.amendment-recipient-history { min-width: 0; }
p, li { overflow-wrap: anywhere; }
button { max-width: 100%; white-space: normal; }
</style>
