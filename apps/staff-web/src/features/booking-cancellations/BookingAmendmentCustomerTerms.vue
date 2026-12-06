<script setup lang="ts">
import {useI18n} from 'vue-i18n';
import type {BookingAmendmentCustomerPreview} from '../../api';
import {formatDateTime} from '../../i18n/format';
import {resolveLocale} from '../../i18n';
import {formatRecordedMoney} from './amendment-review-presentation';
const props=withDefaults(defineProps<{preview:BookingAmendmentCustomerPreview['customerPreview'];audience?:'staff'|'customer'|'approver'|'fulfillment'}>(),{audience:'staff'});
const {t,locale}=useI18n();
const money=(amount:string|number,currency:string)=>formatRecordedMoney(amount,currency,resolveLocale(locale.value));
const date=(value:string|null,zone:string|null)=>value?formatDateTime(value,locale.value,zone??undefined):t('common.notProvided');
</script>
<template>
 <section :aria-label="t(props.audience==='fulfillment'?'amendmentFulfillment.termsTitle':props.audience==='approver'?'approvalReview.termsTitle':props.audience==='customer'?'publicAmendment.termsTitle':'bookingAmendment.customerPreviewTitle')">
  <p>{{t(props.audience==='fulfillment'?'amendmentFulfillment.termsHelp':props.audience==='approver'?'approvalReview.termsHelp':props.audience==='customer'?'publicAmendment.termsHelp':'bookingAmendment.customerPreviewHelp')}}</p>
  <div class="customer-preview-grid">
   <article v-for="key in (['original','proposal'] as const)" :key="key" class="customer-preview-card">
    <component :is="props.audience!=='staff'?'h2':'h6'">{{t(props.audience!=='staff'?(key==='original'?'publicAmendment.originalTerms':'publicAmendment.proposedTerms'):(key==='original'?'bookingAmendment.recordedTerms':'bookingAmendment.savedProposal'))}}</component>
    <dl>
     <dt>{{t('publicOffer.requestedStart')}}</dt><dd>{{date(props.preview[key].terms.requestedStart,props.preview[key].terms.timezone)}}</dd>
     <dt>{{t('publicOffer.requestedEnd')}}</dt><dd>{{date(props.preview[key].terms.requestedEnd,props.preview[key].terms.timezone)}}</dd>
     <dt>{{t('commercialBooking.subtotal')}}</dt><dd>{{money(props.preview[key].priceSummary.subtotal,props.preview[key].priceSummary.currency)}}</dd>
     <dt>{{t('commercialBooking.tax')}}</dt><dd>{{money(props.preview[key].priceSummary.taxAmount,props.preview[key].priceSummary.currency)}}</dd>
     <dt>{{t('commercialBooking.total')}}</dt><dd><strong>{{money(props.preview[key].priceSummary.totalAmount,props.preview[key].priceSummary.currency)}}</strong></dd>
    </dl>
    <component :is="props.audience!=='staff'?'h3':'h6'">{{t('publicOffer.venueResources')}}</component>
    <ul><li v-for="(space,index) in props.preview[key].terms.spaces" :key="index">
     {{space.name??t('publicOffer.recordedSpaceNameUnavailable')}} · {{date(space.startsAt,props.preview[key].terms.timezone)}} – {{date(space.endsAt,props.preview[key].terms.timezone)}}<span v-if="space.requestedCapacity!==null"> · {{t('publicOffer.capacity')}} {{space.requestedCapacity}}</span>
    </li><li v-for="(resource,index) in props.preview[key].terms.resources" :key="'resource-'+index">{{resource.label}} · {{t('publicOffer.quantity')}} {{resource.requestedQuantity}}</li></ul>
    <component :is="props.audience!=='staff'?'h3':'h6'">{{t('publicOffer.priceBreakdown')}}</component>
    <ul><li v-for="(line,index) in props.preview[key].terms.lineItems" :key="index">{{line.label}} · {{line.quantity}} {{line.unit}} × {{money(line.unitAmount,props.preview[key].priceSummary.currency)}} · {{money(line.lineTotal,props.preview[key].priceSummary.currency)}}</li>
     <li v-for="(adjustment,index) in props.preview[key].terms.adjustments" :key="'adjustment-'+index">{{adjustment.label}} ({{adjustment.kind}}) · {{money(adjustment.amount,props.preview[key].priceSummary.currency)}}</li></ul>
    <component :is="props.audience!=='staff'?'h3':'h6'">{{t('publicOffer.cancellationTerms')}}</component><p class="customer-preview-text">{{props.preview[key].terms.cancellationTerms??t('publicOffer.noCancellationTerms')}}</p>
   </article>
  </div>
 </section>
</template>
<style scoped>
.customer-preview-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}.customer-preview-card{min-width:0;overflow-wrap:anywhere}.customer-preview-card dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:.35rem .75rem}.customer-preview-card dd{margin:0}.customer-preview-text{white-space:pre-wrap}.customer-preview-card ul{padding-inline-start:1.2rem}@media(max-width:700px){.customer-preview-grid{grid-template-columns:minmax(0,1fr)}}
</style>
