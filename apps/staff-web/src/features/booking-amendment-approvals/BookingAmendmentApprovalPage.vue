<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type BookingAmendmentApprovalReview,type BookingApprovalRule} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
import {resolveLocale} from '../../i18n';
import {formatRecordedMoney} from '../booking-cancellations/amendment-review-presentation';
import BookingAmendmentCustomerTerms from '../booking-cancellations/BookingAmendmentCustomerTerms.vue';
const props=defineProps<{organizationId:string;membershipId:string;offerId:string;issueId?:string;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean]}>();
const {t,locale}=useI18n(),review=ref<BookingAmendmentApprovalReview|null>(null),loading=ref(false),saving=ref(false),reason=ref(''),selectedRule=ref(''),error=ref(''),notice=ref('');
type Decision='approved'|'rejected'|'returned_for_changes';
type Body={offerRevisionId:string;ruleCode:string;decision:Decision;reason:string};
const pending=ref<{key:string;body:Body}|null>(null),scope=computed(()=>[props.organizationId,props.membershipId,props.offerId,props.issueId??''].join(':'));
const eligible=computed(()=>review.value?.requirements.filter(item=>item.canDecide)??[]),canSubmit=computed(()=>!!review.value&&!saving.value&&!props.disabled&&!pending.value&&eligible.value.some(item=>item.requirement.code===selectedRule.value)&&[...reason.value.trim()].length>=3);
const currentUrl=computed(()=>'/staff/booking-offers/'+encodeURIComponent(props.offerId)+'/approval');
let active=true,generation=0,read=0;
const context=()=>({generation,scope:scope.value}),valid=(value:ReturnType<typeof context>)=>active&&value.generation===generation&&value.scope===scope.value;
function busy(value:boolean){if(saving.value===value)return;saving.value=value;emit('busy',value);}
function clear(){review.value=null;pending.value=null;reason.value='';selectedRule.value='';notice.value='';error.value='';}
function failed(value:unknown){
 error.value=value instanceof ApiError?formatApiError(value,t):t('approvalReview.failed');
 if(value instanceof ApiError&&[401,403,404].includes(value.status)){const message=error.value;clear();error.value=message;}
 else if(value instanceof ApiError&&value.status===409)review.value=null;
}
async function load(internal=false){
 if(pending.value||!internal&&(saving.value||props.disabled))return;
 const token=context(),request=++read;loading.value=true;review.value=null;reason.value='';selectedRule.value='';error.value='';
 try{
  const {data}=await api.readBookingAmendmentApprovalReview(props.offerId,props.issueId);if(!valid(token)||request!==read)return;
  if(data.offerId!==props.offerId||props.issueId&&data.issueId!==props.issueId.toLowerCase()||data.reviewingMembershipId!==props.membershipId||data.historicalOnly!==true||data.effectiveAmendment!==false)throw new ApiError(t('approvalReview.mismatch'),500,'BOOKING_AMENDMENT_APPROVAL_REVIEW_INVALID');
  review.value=data;selectedRule.value=data.requirements.find(item=>item.canDecide)?.requirement.code??'';
 }catch(value){if(valid(token)&&request===read)failed(value);}
 finally{if(valid(token)&&request===read)loading.value=false;}
}
async function decide(decision?:Decision){
 if(saving.value||props.disabled)return;
 if(!pending.value){
  if(!decision||!canSubmit.value||!review.value)return;
  pending.value={key:crypto.randomUUID(),body:{offerRevisionId:review.value.offerRevisionId,ruleCode:selectedRule.value,decision,reason:reason.value.trim()}};
 }
 const chosen=pending.value,token=context();busy(true);error.value='';notice.value='';
 try{
  const result=await api.decideBookingOfferApproval(props.offerId,chosen.body,chosen.key);if(!valid(token))return;
  if(result.data.offerId!==props.offerId||result.data.offerRevisionId!==chosen.body.offerRevisionId||result.data.ruleCode!==chosen.body.ruleCode||result.data.decision!==chosen.body.decision)throw new ApiError(t('approvalReview.mismatch'),500,'BOOKING_AMENDMENT_APPROVAL_REVIEW_INVALID');
  pending.value=null;reason.value='';notice.value=t('approvalReview.recorded');await load(true);
 }catch(value){
  if(!valid(token))return;
  if(value instanceof ApiError&&value.status>=400&&value.status<500&&value.status!==429&&value.code!=='REQUEST_IN_PROGRESS')pending.value=null;
  failed(value);
 }finally{if(valid(token))busy(false);}
}
function condition(rule:BookingApprovalRule){
 const value=rule.condition,currency=review.value?.customerPreview.proposal.priceSummary.currency??'';
 if(value.kind==='always')return t('approvalReview.conditions.always');
 if(value.kind==='total_at_least')return t('approvalReview.conditions.total',{amount:formatRecordedMoney(value.amount,value.currency,resolveLocale(locale.value))});
 if(value.kind==='discount_at_least')return t('approvalReview.conditions.discount',{amount:formatRecordedMoney(value.amount,currency,resolveLocale(locale.value))});
 return value.adjustmentKind?t('approvalReview.conditions.adjustmentKind',{kind:t('approvalReview.adjustments.'+value.adjustmentKind)}):t('approvalReview.conditions.adjustment');
}
watch(selectedRule,()=>{reason.value='';},{flush:'sync'});
watch(scope,()=>{generation++;read++;loading.value=false;clear();busy(false);void load(true);},{immediate:true});
onBeforeUnmount(()=>{active=false;generation++;read++;clear();busy(false);});
</script>
<template>
 <section class="amendment-approval-page" :aria-busy="loading||saving">
  <a href="/">{{t('approvalReview.back')}}</a><h1>{{t('approvalReview.title')}}</h1><p>{{t('approvalReview.help')}}</p>
  <p v-if="error" class="form-error" role="alert">{{error}}</p><p v-if="notice" role="status">{{notice}}</p>
  <p v-if="loading" role="status">{{t('approvalReview.loading')}}</p>
  <button v-if="!pending" type="button" class="button button-secondary" :disabled="disabled||saving||loading" @click="load()">{{t('common.refresh')}}</button>
  <section v-if="pending" class="approval-pending" aria-live="polite"><h2>{{t(saving?'approvalReview.saving':'approvalReview.pending')}}</h2><p v-if="!saving">{{t('approvalReview.pendingHelp')}}</p><button type="button" class="button button-primary" :disabled="disabled||saving" @click="decide()">{{t('approvalReview.retry')}}</button></section>
  <template v-if="review">
   <p>{{t('approvalReview.revision',{revision:review.offerRevisionNumber})}}<span v-if="review.customerPreview.bookingCode"> · {{review.customerPreview.bookingCode}}</span></p>
   <p v-if="!review.isLatestOfferRevision" class="form-error">{{t('approvalReview.historical')}} <a :href="currentUrl">{{t('approvalReview.current')}}</a></p>
   <a v-if="review.canFulfill===true&&!pending" :href="'/staff/booking-offers/'+encodeURIComponent(offerId)+'/fulfillment?issueId='+encodeURIComponent(review.issueId)">{{t('amendmentFulfillment.open')}}</a>
   <BookingAmendmentCustomerTerms :preview="review.customerPreview" audience="approver"/>
   <section class="approval-requirements"><h2>{{t('approvalReview.requirements')}}</h2><p>{{t('approvalReview.evidenceHelp')}}</p>
    <p v-if="!review.requirements.length">{{t('approvalReview.none')}}</p>
    <p v-else-if="review.blocked" role="status">{{t('approvalReview.blocked')}}</p><p v-else-if="review.requirementsSatisfied" role="status">{{t('approvalReview.satisfied')}}</p>
    <article v-for="item in review.requirements" :key="item.requirement.code" class="approval-rule">
     <h3>{{item.requirement.code}}</h3><p>{{condition(item.requirement)}}</p><p>{{t('approvalReview.count',{approved:item.approvedCount,required:item.requirement.requiredApprovals})}}</p>
     <p v-if="item.requirement.separationOfDuties">{{t(review.isOfferCreator?'approvalReview.creator':'approvalReview.separation')}}</p>
     <ol v-if="review.decisions.some(record=>record.ruleCode===item.requirement.code)"><li v-for="record in review.decisions.filter(record=>record.ruleCode===item.requirement.code)" :key="record.decisionId"><strong>{{t('approvalReview.decisions.'+record.decision)}}</strong> · {{formatDateTime(record.decidedAt,locale)}}<span v-if="record.actorMembershipId===membershipId"> · {{t('approvalReview.yours')}}</span><p>{{record.reason}}</p></li></ol>
    </article>
   </section>
   <p v-if="!review.canApprove">{{t('approvalReview.readOnly')}}</p>
   <form v-if="eligible.length&&!pending" class="approval-form" @submit.prevent="decide('approved')">
    <h2>{{t('approvalReview.record')}}</h2><label>{{t('approvalReview.rule')}}<select v-model="selectedRule" :disabled="disabled||saving" required><option value="" disabled>{{t('approvalReview.choose')}}</option><option v-for="item in eligible" :key="item.requirement.code" :value="item.requirement.code">{{item.requirement.code}}</option></select></label>
    <label>{{t('approvalReview.reason')}}<textarea v-model="reason" :disabled="disabled||saving" required minlength="3" maxlength="2000" rows="3"/></label>
    <div class="approval-actions"><button type="submit" class="button button-primary" :disabled="!canSubmit">{{t('approvalReview.approve')}}</button><button type="button" class="button button-secondary" :disabled="!canSubmit" @click="decide('rejected')">{{t('approvalReview.reject')}}</button><button type="button" class="button button-secondary" :disabled="!canSubmit" @click="decide('returned_for_changes')">{{t('approvalReview.return')}}</button></div>
   </form>
  </template>
 </section>
</template>
<style scoped>
.amendment-approval-page{display:grid;gap:1rem;min-width:0}.amendment-approval-page :is(p,h1,h2,h3,li){overflow-wrap:anywhere;margin:0}.approval-rule,.approval-pending{border:1px solid var(--border,#ccd4dc);border-radius:.75rem;padding:1rem;display:grid;gap:.65rem;min-width:0}.approval-requirements,.approval-form{display:grid;gap:.9rem}.approval-form label{display:grid;gap:.4rem}.approval-actions{display:flex;gap:.65rem;flex-wrap:wrap}.approval-rule li p{white-space:pre-wrap}.approval-rule ol{padding-inline-start:1.25rem}textarea,select{width:100%;max-width:100%;box-sizing:border-box}
</style>
