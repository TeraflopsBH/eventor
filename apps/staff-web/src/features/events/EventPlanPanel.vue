<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api as sourceApi,ApiError,type VenueSummary,type VenueSpaceSummary,type VenueLayoutSummary,type VenueLayoutDraft,type VenueCapacityWorkspace} from '../../api';
import NativePlanEditor from '../venues/NativePlanEditor.vue';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
import type {EventPlanApi} from '../../event-plan-api';
import type {EventPlanWorkspace,EventPlanReview,EventPlanChoices,EventPlanAdoptBody,EventPlanWithdrawBody,EventPlanReceipt,EventPlanWithdrawal} from '../../../../../packages/contracts/event-plan';
type Services=EventPlanApi & Pick<typeof sourceApi,'getVenueWorkspace'|'getVenueSpaces'|'getVenueLayouts'|'getVenueLayout'|'getVenueCapacity'>;
const props=defineProps<{organizationId:string;eventId:string;sessionId:string;services:Services}>();
const emit=defineEmits<{accessLost:[message:string];close:[]}>();const {t,locale}=useI18n();
const workspace=ref<EventPlanWorkspace|null>(null),busy=ref(false),error=ref(''),notice=ref('');
const editing=ref(false),venues=ref<VenueSummary[]>([]),rooms=ref<VenueSpaceSummary[]>([]),plans=ref<VenueLayoutSummary[]>([]);
const venueId=ref(''),roomId=ref(''),revisionId=ref(''),mode=ref<EventPlanChoices['allocationMode']|''>(''),layers=ref<string[]>([]);
const venueOffset=ref<number|null>(null),roomOffset=ref<number|null>(null),planOffset=ref<number|null>(null),historyOffset=ref(0);
const source=ref<VenueLayoutDraft|null>(null),capacity=ref<VenueCapacityWorkspace|null>(null),review=ref<EventPlanReview|null>(null),acknowledged=ref(false);
const withdrawing=ref(false),reason=ref(''),withdrawAcknowledged=ref(false),heading=ref<HTMLElement|null>(null);
type Pending={kind:'adopt';body:EventPlanAdoptBody;key:string}|{kind:'withdraw';approval:string;body:EventPlanWithdrawBody;key:string};
const pending=ref<Pending|null>(null),receipt=ref<EventPlanReceipt|EventPlanWithdrawal|null>(null);
let active=true,generation=0;
const frozen=computed(()=>busy.value||pending.value!==null);
const dirty=computed(()=>editing.value||withdrawing.value);
const scope=()=>({org:props.organizationId,event:props.eventId,session:props.sessionId,generation:++generation});
type Scope=ReturnType<typeof scope>;
const current=(s:Scope)=>active&&s.org===props.organizationId&&s.event===props.eventId&&s.session===props.sessionId&&s.generation===generation;
const date=(value:string)=>formatDateTime(value,locale.value,workspace.value?.target.sessionTimezoneName);
function clearChoices():void{editing.value=false;venues.value=[];rooms.value=[];plans.value=[];venueId.value='';roomId.value='';revisionId.value='';mode.value='';layers.value=[];source.value=null;capacity.value=null;review.value=null;acknowledged.value=false;venueOffset.value=null;roomOffset.value=null;planOffset.value=null;}
function clear():void{generation++;workspace.value=null;clearChoices();withdrawing.value=false;reason.value='';withdrawAcknowledged.value=false;pending.value=null;receipt.value=null;busy.value=false;error.value='';notice.value='';historyOffset.value=0;}
function requestLeave():boolean{return !(dirty.value||pending.value)||window.confirm(t(pending.value?'eventPlan.leaveUncertain':'eventPlan.leave'));}
defineExpose({requestLeave});
function close():void{if(requestLeave())emit('close');}
async function perform(operation:(s:Scope)=>Promise<void>):Promise<void>{
 if(busy.value)return;const s=scope();busy.value=true;error.value='';notice.value='';
 try{await operation(s);}catch(failure){
  if(!current(s))return;
  const message=failure instanceof ApiError?formatApiError(failure,t):t('eventPlan.failed');
  if(failure instanceof ApiError&&[401,403,404,410].includes(failure.status)){clear();emit('accessLost',message);return;}
  if(failure instanceof ApiError&&failure.status>=400&&failure.status<500){pending.value=null;review.value=null;acknowledged.value=false;}
  error.value=message;
 }finally{if(current(s))busy.value=false;}
}
async function read(s:Scope,approval?:string,offset=0):Promise<void>{
 const result=await props.services.getEventPlan(s.org,s.event,s.session,approval,offset);if(!current(s))return;
 workspace.value=result.data;historyOffset.value=offset;clearChoices();withdrawing.value=false;reason.value='';withdrawAcknowledged.value=false;
}
async function load(approval?:string,offset=0):Promise<void>{if(frozen.value||!requestLeave())return;await perform(s=>read(s,approval,offset));}
async function moreVenues(s:Scope,offset=0):Promise<void>{const result=await props.services.getVenueWorkspace(s.org,offset);if(!current(s))return;venues.value=offset?[...venues.value,...result.data.venues]:result.data.venues;venueOffset.value=result.data.nextOffset;}
async function prepare():Promise<void>{if(frozen.value||!workspace.value?.canAdopt)return;clearChoices();editing.value=true;await perform(s=>moreVenues(s));}
async function selectVenue():Promise<void>{
 rooms.value=[];plans.value=[];roomId.value='';revisionId.value='';source.value=null;capacity.value=null;layers.value=[];review.value=null;roomOffset.value=null;planOffset.value=null;
 if(!venueId.value)return;await perform(s=>moreRooms(s));
}
async function moreRooms(s:Scope,offset=0):Promise<void>{const id=venueId.value;const result=await props.services.getVenueSpaces(s.org,id,offset);if(!current(s)||id!==venueId.value)return;rooms.value=offset?[...rooms.value,...result.data.spaces]:result.data.spaces;roomOffset.value=result.data.nextOffset;}
async function selectRoom():Promise<void>{plans.value=[];revisionId.value='';source.value=null;capacity.value=null;layers.value=[];review.value=null;planOffset.value=null;if(roomId.value)await perform(s=>morePlans(s));}
async function morePlans(s:Scope,offset=0):Promise<void>{const id=roomId.value;const result=await props.services.getVenueLayouts(s.org,id,offset);if(!current(s)||id!==roomId.value)return;const published=result.data.layouts.filter(p=>p.supported&&p.publishedAt);plans.value=offset?[...plans.value,...published]:published;planOffset.value=result.data.nextOffset;}
async function selectPlan():Promise<void>{
 source.value=null;capacity.value=null;layers.value=[];review.value=null;if(!revisionId.value)return;
 await perform(async s=>{
  const id=revisionId.value;const layout=await props.services.getVenueLayout(s.org,id);if(!current(s)||id!==revisionId.value)return;
  if(!layout.data.publishedAt||!layout.data.canManage){error.value=t('eventPlan.noSourceAuthority');return;}
  const judgment=await props.services.getVenueCapacity(s.org,id);if(!current(s)||id!==revisionId.value)return;
  source.value=layout.data;capacity.value=judgment.data;if(!judgment.data.currentConfirmationId)error.value=t('eventPlan.noCapacity');
 });
}
async function reviewInput():Promise<void>{
 if(frozen.value||!workspace.value?.canAdopt||!source.value?.canManage||!capacity.value?.currentConfirmationId||!mode.value){error.value=t('eventPlan.invalid');return;}
 const body:EventPlanChoices={revisionId:source.value.revisionId,capacityConfirmationId:capacity.value.currentConfirmationId,layerIds:[...layers.value],allocationMode:mode.value,expectedApprovalId:workspace.value.currentApprovalId};
 await perform(async s=>{const result=await props.services.reviewEventPlan(s.org,s.event,s.session,body);if(!current(s))return;review.value=result.data;acknowledged.value=false;await nextTick();if(current(s))heading.value?.focus();});
}
async function send(value?:Pending):Promise<void>{
 const chosen=pending.value??value;if(!chosen)return;
 await perform(async s=>{
  pending.value=chosen;
  const result=chosen.kind==='adopt'?await props.services.adoptEventPlan(s.org,s.event,s.session,chosen.body,chosen.key):await props.services.withdrawEventPlan(s.org,chosen.approval,chosen.body,chosen.key);
  if(!current(s))return;pending.value=null;receipt.value=result.data;await read(s);if(current(s))notice.value=chosen.kind==='adopt'?'eventPlan.recorded':'eventPlan.withdrawnNotice';
 });
}
async function confirm():Promise<void>{
 const r=review.value;if(frozen.value||!r||!acknowledged.value||!window.confirm(t('eventPlan.confirmPrompt')))return;
 const p=r.proposal;await send({kind:'adopt',key:crypto.randomUUID(),body:{commandId:crypto.randomUUID(),reviewId:r.reviewId,fingerprint:r.fingerprint,confirmed:true,revisionId:p.source.revisionId,capacityConfirmationId:p.source.capacityConfirmationId,layerIds:[...p.layerIds],allocationMode:p.allocationMode,expectedApprovalId:p.expectedApprovalId}});
}
async function withdraw():Promise<void>{const selected=workspace.value?.selected;if(frozen.value||!selected?.canWithdraw||!withdrawAcknowledged.value||reason.value.trim().length<2||!window.confirm(t('eventPlan.withdrawPrompt')))return;await send({kind:'withdraw',approval:selected.receipt.approvalId,key:crypto.randomUUID(),body:{commandId:crypto.randomUUID(),reason:reason.value,confirmed:true}});}
async function abandon():Promise<void>{if(busy.value||!pending.value||!window.confirm(t('eventPlan.abandon')))return;pending.value=null;await perform(s=>read(s));}
function unload(event:BeforeUnloadEvent):void{if(dirty.value||pending.value){event.preventDefault();event.returnValue='';}}
watch([mode,layers],()=>{review.value=null;acknowledged.value=false;},{deep:true,flush:'sync'});
watch(()=>[props.organizationId,props.eventId,props.sessionId],()=>{clear();void perform(s=>read(s));},{flush:'sync'});
onMounted(()=>{window.addEventListener('beforeunload',unload);void perform(s=>read(s));});
onBeforeUnmount(()=>{active=false;window.removeEventListener('beforeunload',unload);clear();});
</script>

<template>
 <section class="event-plan-panel workspace-controls" :aria-label="t('eventPlan.title')" :aria-busy="busy">
  <header><h3>{{t('eventPlan.title')}}</h3><button type="button" class="button button-secondary" @click="close">{{t('eventPlan.close')}}</button></header>
  <p>{{t('eventPlan.scope')}}</p><p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="notice" role="status">{{t(notice)}}</p>
  <div v-if="pending&&!busy" role="status"><p>{{t('eventPlan.uncertain')}}</p><button type="button" class="button button-primary" @click="send()">{{t('eventPlan.retry')}}</button><button type="button" class="button button-secondary" @click="abandon">{{t('eventPlan.stopRetry')}}</button></div>
  <template v-if="workspace">
   <p>{{workspace.target.eventTitle}} / {{workspace.target.sessionTitle}} · {{date(workspace.target.sessionStartsAt)}}</p>
   <p v-if="workspace.replacementBlockedReason" role="status">{{t('eventPlan.'+workspace.replacementBlockedReason)}}</p>
   <article v-if="workspace.selected">
    <h4>{{t('eventPlan.version',{version:workspace.selected.receipt.planVersion})}}</h4>
    <p>{{workspace.selected.proposal.source.venueName}} / {{workspace.selected.proposal.source.spaceName}}</p>
    <p>{{t('eventPlan.recordedBy')}}: {{workspace.selected.receipt.approvedByName}} · {{date(workspace.selected.receipt.approvedAt)}}</p>
    <p v-if="workspace.selected.sourceState!=='current'" role="status">{{t('eventPlan.'+workspace.selected.sourceState)}}</p>
    <p>{{t('eventPlan.overall')}}: {{workspace.selected.proposal.projection.capacity.overallCapacity}}</p>
    <p>{{t('eventPlan.confirmedBy')}}: {{workspace.selected.proposal.source.capacityConfirmedByName}} · {{date(workspace.selected.proposal.source.capacityConfirmedAt)}}</p>
    <ul><li v-for="limit in workspace.selected.proposal.projection.capacity.limits" :key="limit.objectId">{{workspace.selected.proposal.projection.document?.objects.find(o=>o.id===limit.objectId)?.label}}: {{limit.capacity}}<span v-if="limit.includedInObjectId"> · {{t('venueCapacity.includedIn',{object:workspace.selected.proposal.projection.document?.objects.find(o=>o.id===limit.includedInObjectId)?.label??''})}}</span></li></ul>
    <NativePlanEditor v-if="workspace.selected.proposal.projection.document" :key="workspace.selected.receipt.approvalId" :model-value="workspace.selected.proposal.projection.document" :readonly="true" :preview-only="true" :disabled="frozen" />
    <p v-else>{{t('eventPlan.noGeometry')}}</p>
    <button v-if="workspace.selected.canWithdraw&&!withdrawing" type="button" class="button button-secondary" :disabled="frozen||editing" @click="withdrawing=true;reason='';withdrawAcknowledged=false">{{t('eventPlan.withdraw')}}</button>
   </article><p v-else>{{t('eventPlan.none')}}</p>
   <div class="toolbar"><button type="button" class="button button-secondary" :disabled="frozen" @click="load()">{{t('eventPlan.refresh')}}</button><button v-if="workspace.canAdopt&&!editing" type="button" class="button button-primary" :disabled="frozen||withdrawing" @click="prepare">{{t(workspace.currentApprovalId?'eventPlan.replace':'eventPlan.prepare')}}</button></div>
   <div v-if="workspace.history.length" :aria-label="t('eventPlan.history')"><h4>{{t('eventPlan.history')}}</h4><button v-for="item in workspace.history" :key="item.receipt.approvalId" type="button" class="button button-secondary" :disabled="frozen" @click="load(item.receipt.approvalId,historyOffset)">{{t('eventPlan.version',{version:item.receipt.planVersion})}} · {{date(item.receipt.approvedAt)}}</button><button v-if="historyOffset>0" type="button" :disabled="frozen" @click="load(undefined,Math.max(0,historyOffset-50))">{{t('eventPlan.previous')}}</button><button v-if="workspace.nextOffset!==null" type="button" :disabled="frozen" @click="load(undefined,workspace.nextOffset??0)">{{t('eventPlan.next')}}</button></div>
   <form v-if="editing&&workspace.canAdopt" @submit.prevent="reviewInput">
    <label>{{t('eventPlan.venue')}}<select :aria-label="t('eventPlan.venue')" v-model="venueId" :disabled="frozen" @change="selectVenue"><option value="">{{t('eventPlan.choose')}}</option><option v-for="item in venues" :key="item.venueId" :value="item.venueId">{{item.name}}</option></select></label><button v-if="venueOffset!==null" type="button" :disabled="frozen" @click="perform(s=>moreVenues(s,venueOffset??0))">{{t('eventPlan.moreVenues')}}</button>
    <label>{{t('eventPlan.room')}}<select :aria-label="t('eventPlan.room')" v-model="roomId" :disabled="frozen||!venueId" @change="selectRoom"><option value="">{{t('eventPlan.choose')}}</option><option v-for="item in rooms.filter(r=>r.canManage)" :key="item.spaceId" :value="item.spaceId">{{item.name}}</option></select></label><button v-if="roomOffset!==null" type="button" :disabled="frozen" @click="perform(s=>moreRooms(s,roomOffset??0))">{{t('eventPlan.moreRooms')}}</button>
    <label>{{t('eventPlan.plan')}}<select :aria-label="t('eventPlan.plan')" v-model="revisionId" :disabled="frozen||!roomId" @change="selectPlan"><option value="">{{t('eventPlan.choose')}}</option><option v-for="item in plans" :key="item.revisionId" :value="item.revisionId">{{t('nativeVenue.revision',{number:item.revisionNumber})}} · {{item.publishedAt?date(item.publishedAt):''}}</option></select></label><button v-if="planOffset!==null" type="button" :disabled="frozen" @click="perform(s=>morePlans(s,planOffset??0))">{{t('eventPlan.morePlans')}}</button>
    <label>{{t('eventPlan.mode')}}<select :aria-label="t('eventPlan.mode')" v-model="mode" :disabled="frozen"><option value="">{{t('eventPlan.choose')}}</option><option v-for="item in (['zone','precise_position','capacity_pool'] as const)" :key="item" :value="item">{{t('eventPlan.'+item)}}</option></select></label>
    <fieldset v-if="source" :disabled="frozen"><legend>{{t('eventPlan.layers')}}</legend><p>{{t('eventPlan.roomOnly')}}</p><label v-for="layer in source.document.layers" :key="layer.id"><input v-model="layers" type="checkbox" :value="layer.id" />{{layer.label}}</label></fieldset>
    <button type="submit" class="button button-primary" :disabled="frozen||!capacity?.currentConfirmationId||!mode">{{t('eventPlan.review')}}</button><button type="button" class="button button-secondary" :disabled="frozen" @click="clearChoices">{{t('eventPlan.cancel')}}</button>
   </form>
   <section v-if="review" class="plan-review" :aria-label="t('eventPlan.reviewTitle')">
    <h4 ref="heading" tabindex="-1">{{t('eventPlan.reviewTitle')}}</h4><p>{{review.proposal.target.eventTitle}} / {{review.proposal.target.sessionTitle}} · {{date(review.proposal.target.sessionStartsAt)}}</p>
    <p>{{review.proposal.source.venueName}} / {{review.proposal.source.spaceName}} · {{t('eventPlan.'+review.proposal.allocationMode)}}</p><ul><li v-for="layer in review.proposal.projection.document?.layers??[]" :key="layer.id">{{layer.label}}</li></ul><p>{{t('eventPlan.confirmedBy')}}: {{review.proposal.source.capacityConfirmedByName}} · {{date(review.proposal.source.capacityConfirmedAt)}}</p><p>{{t('eventPlan.overall')}}: {{review.proposal.projection.capacity.overallCapacity}}</p>
    <NativePlanEditor v-if="review.proposal.projection.document" :key="review.reviewId" :model-value="review.proposal.projection.document" :readonly="true" :preview-only="true" :disabled="frozen" /><p v-else>{{t('eventPlan.noGeometry')}}</p>
    <h5>{{t('eventPlan.ceilings')}}</h5><ul><li v-for="limit in review.proposal.projection.capacity.limits" :key="limit.objectId">{{review.proposal.projection.document?.objects.find(o=>o.id===limit.objectId)?.label}}: {{limit.capacity}}<span v-if="limit.includedInObjectId"> · {{t('venueCapacity.includedIn',{object:review.proposal.projection.document?.objects.find(o=>o.id===limit.includedInObjectId)?.label??''})}}</span></li></ul>
    <label><input v-model="acknowledged" type="checkbox" :disabled="frozen" />{{t('eventPlan.ack')}}</label><button type="button" class="button button-primary" :disabled="frozen||!acknowledged" @click="confirm">{{t('eventPlan.confirm')}}</button>
   </section>
   <form v-if="withdrawing&&workspace.selected?.canWithdraw" @submit.prevent="withdraw"><label>{{t('eventPlan.reason')}}<textarea v-model="reason" minlength="2" maxlength="2000" required :disabled="frozen" /></label><label><input v-model="withdrawAcknowledged" type="checkbox" :disabled="frozen" />{{t('eventPlan.withdrawAck')}}</label><button type="submit" class="button button-primary" :disabled="frozen||!withdrawAcknowledged||reason.trim().length<2">{{t('eventPlan.withdraw')}}</button><button type="button" :disabled="frozen" @click="withdrawing=false">{{t('eventPlan.cancel')}}</button></form>
   <p v-if="receipt" role="status">{{t('eventPlan.original')}} · {{'planVersion' in receipt?t('eventPlan.version',{version:receipt.planVersion}):t('eventPlan.withdrawnNotice')}}</p>
  </template>
 </section>
</template>

<style scoped>
.event-plan-panel{min-width:0}.event-plan-panel header,.toolbar{display:flex;gap:.75rem;flex-wrap:wrap;align-items:center}.event-plan-panel header h3{flex:1}.event-plan-panel form,.plan-review{display:grid;gap:.75rem;margin-block:1rem}.event-plan-panel label{display:grid;gap:.35rem}.event-plan-panel select,.event-plan-panel textarea{max-width:100%;min-width:0}.event-plan-panel fieldset label{display:flex;gap:.5rem}.event-plan-panel p{overflow-wrap:anywhere}
</style>
