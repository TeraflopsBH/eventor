<script setup lang="ts">
import {computed} from "vue";
import {useI18n} from "vue-i18n";
import type {BookingCommercialSource,BookingOfferRecord,BookingAmendmentCommercialReview,BookingAmendmentCustomerPreview,BookingAmendmentCapacityReview} from "../../api";
import BookingAmendmentCustomerTerms from "./BookingAmendmentCustomerTerms.vue";
import {resolveLocale} from "../../i18n";
import {formatDateTime} from "../../i18n/format";
import {formatRecordedMoney} from "./amendment-review-presentation";
const props=defineProps<{source:BookingCommercialSource|null;offer:BookingOfferRecord|null;draftRevisionId:string;loading:boolean;error:string;disabled:boolean;boundReview:BookingAmendmentCommercialReview|null;customerPreview:BookingAmendmentCustomerPreview["customerPreview"]|null;reviewLoading:boolean;reviewError:string;capacityReview:BookingAmendmentCapacityReview|null;capacityLoading:boolean;capacityError:string}>();
const emit=defineEmits<{refresh:[];review:[];capacity:[]}>();
const {t,locale}=useI18n();
const original=computed(()=>props.source?.currentSource?.priceSummary??null);
const proposal=computed(()=>props.offer?.currentRevision??null);
const stale=computed(()=>proposal.value!==null&&Boolean(props.draftRevisionId)&&proposal.value.draftRevisionId!==props.draftRevisionId);
const money=(amount:string|number,currency:string)=>formatRecordedMoney(amount,currency,resolveLocale(locale.value));
function date(value:unknown):string{
 if(typeof value!=="string")return t('common.notProvided');
 const zone=proposal.value?.terms.timezone;
 try{return formatDateTime(value,locale.value,typeof zone==="string"?zone:undefined);}catch{return t('common.notProvided');}
}
</script>
<template>
 <section class="amendment-commercial-review" :aria-label="t('bookingAmendment.commercialReview')" :aria-busy="loading">
  <h6>{{t('bookingAmendment.commercialReview')}}</h6>
  <p>{{t('bookingAmendment.commercialReviewHelp')}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p>
  <p v-if="loading" role="status">{{t('bookingAmendment.loadingRecordedTerms')}}</p>
  <div class="amendment-review-grid">
   <div class="amendment-review-card">
    <h6>{{t('bookingAmendment.recordedTerms')}}</h6>
    <p v-if="source?.bookingCode">{{source.bookingCode}}</p>
    <dl v-if="original">
     <dt>{{t('commercialBooking.subtotal')}}</dt><dd>{{money(original.subtotal,original.currency)}}</dd>
     <dt>{{t('commercialBooking.tax')}}</dt><dd>{{money(original.taxAmount,original.currency)}}</dd>
     <dt>{{t('commercialBooking.total')}}</dt><dd><strong>{{money(original.totalAmount,original.currency)}}</strong></dd>
    </dl>
    <p v-else-if="!loading">{{t('bookingAmendment.recordedTermsUnavailable')}}</p>
   </div>
   <div class="amendment-review-card">
    <h6>{{t('bookingAmendment.savedProposal')}}</h6>
    <template v-if="proposal">
     <p>{{t('bookingAmendment.proposalRevision',{revision:proposal.revisionNumber})}}</p>
     <p v-if="stale" role="status">{{t('bookingAmendment.pricesFromEarlierDraft')}}</p>
     <dl>
      <dt>{{t('commercialBooking.subtotal')}}</dt><dd>{{money(proposal.subtotal,proposal.currency)}}</dd>
      <dt>{{t('commercialBooking.tax')}}</dt><dd>{{money(proposal.taxAmount,proposal.currency)}}</dd>
      <dt>{{t('commercialBooking.total')}}</dt><dd><strong>{{money(proposal.totalAmount,proposal.currency)}}</strong></dd>
      <dt>{{t('bookingAmendment.pricedStart')}}</dt><dd>{{date(proposal.terms.requestedStart)}}</dd>
      <dt>{{t('bookingAmendment.pricedEnd')}}</dt><dd>{{date(proposal.terms.requestedEnd)}}</dd>
     </dl>
    </template>
    <p v-else>{{t('bookingAmendment.proposalNotPriced')}}</p>
   </div>
  </div>
  <p v-if="original&&proposal&&original.currency!==proposal.currency" role="status">{{t('bookingAmendment.differentCurrencies')}}</p>
  <div v-if="proposal&&!stale" class="amendment-context-check" :aria-busy="reviewLoading">
   <p v-if="reviewLoading" role="status">{{t('bookingAmendment.checkingContext')}}</p>
   <p v-else-if="boundReview" role="status">{{t('bookingAmendment.contextChecked',{offer:boundReview.offerRevisionNumber,draft:boundReview.draftRevisionNumber})}}</p>
   <p v-else role="status">{{t('bookingAmendment.contextUnchecked')}}</p>
   <p v-if="reviewError" role="alert" class="form-error">{{reviewError}}</p>
   <p>{{t('bookingAmendment.contextCheckHelp')}}</p>
   <details v-if="boundReview&&customerPreview" :key="boundReview.reviewFingerprint" class="amendment-customer-preview">
    <summary>{{t('bookingAmendment.customerPreviewTitle')}}</summary>
    <BookingAmendmentCustomerTerms :preview="customerPreview"/>
   </details>
   <button type="button" class="button button-secondary" :disabled="loading||reviewLoading||disabled" @click="emit('review')">{{t('bookingAmendment.checkContext')}}</button>
  </div>
  <div v-if="proposal&&!stale" class="amendment-capacity-review" :aria-busy="capacityLoading">
   <h6>{{t('bookingAmendment.capacityTitle')}}</h6><p>{{t('bookingAmendment.capacityHelp')}}</p>
   <p v-if="capacityLoading" role="status">{{t('bookingAmendment.capacityChecking')}}</p>
   <p v-else-if="capacityReview" role="status">{{t(!capacityReview.supported?'bookingAmendment.capacityUnsupported':capacityReview.available?'bookingAmendment.capacityAvailable':'bookingAmendment.capacityUnavailable')}}</p>
   <p v-if="capacityError" role="alert" class="form-error">{{capacityError}}</p>
   <button type="button" class="button button-secondary" :disabled="loading||reviewLoading||capacityLoading||disabled||!boundReview" @click="emit('capacity')">{{t('bookingAmendment.capacityCheck')}}</button>
  </div>
  <button type="button" class="button button-secondary" :disabled="loading||disabled" @click="emit('refresh')">{{t('bookingAmendment.refreshRecordedTerms')}}</button>
 </section>
</template>
<style scoped>
.amendment-review-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}
.amendment-review-card{min-width:0;overflow-wrap:anywhere}
.amendment-review-card dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:.35rem .75rem}
.amendment-review-card dd{margin:0}
@media(max-width:700px){.amendment-review-grid{grid-template-columns:minmax(0,1fr)}}
</style>
