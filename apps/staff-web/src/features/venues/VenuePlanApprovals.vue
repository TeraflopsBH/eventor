<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {ApiError} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
import type {EventPlanApi} from '../../event-plan-api';
import type {EventPlanSourceUses,EventPlanWithdrawBody} from '../../../../../packages/contracts/event-plan';
const props=defineProps<{organizationId:string;revisionId:string;services:EventPlanApi;timezone?:string|undefined}>();
const emit=defineEmits<{accessLost:[message:string]}>();const {t,locale}=useI18n();
const page=ref<EventPlanSourceUses|null>(null),offset=ref(0),busy=ref(false),error=ref(''),notice=ref('');
const chosen=ref(''),reason=ref(''),acknowledged=ref(false);
const pending=ref<{approval:string;body:EventPlanWithdrawBody;key:string}|null>(null);
let active=true,generation=0;
const date=(value:string)=>formatDateTime(value,locale.value,props.timezone);
function clear():void{generation++;page.value=null;offset.value=0;busy.value=false;error.value='';notice.value='';chosen.value='';reason.value='';acknowledged.value=false;pending.value=null;}
function requestLeave():boolean{return !(chosen.value||pending.value)||window.confirm(t(pending.value?'eventPlan.leaveUncertain':'eventPlan.leave'));}
defineExpose({requestLeave});
const scope=()=>({org:props.organizationId,revision:props.revisionId,generation:++generation});
type Scope=ReturnType<typeof scope>;
const current=(s:Scope)=>active&&s.org===props.organizationId&&s.revision===props.revisionId&&s.generation===generation;
async function perform(operation:(s:Scope)=>Promise<void>):Promise<void>{
 if(busy.value)return;const s=scope();busy.value=true;error.value='';notice.value='';
 try{await operation(s);}catch(failure){
  if(!current(s))return;const message=failure instanceof ApiError?formatApiError(failure,t):t('eventPlan.failed');
  if(failure instanceof ApiError&&[401,403,404,410].includes(failure.status)){clear();emit('accessLost',message);return;}
  if(failure instanceof ApiError&&failure.status>=400&&failure.status<500)pending.value=null;
  error.value=message;
 }finally{if(current(s))busy.value=false;}
}
async function read(s:Scope,next=offset.value):Promise<void>{
 const result=await props.services.getEventPlanSourceUses(s.org,s.revision,next);if(!current(s))return;
 page.value=result.data;offset.value=next;chosen.value='';reason.value='';acknowledged.value=false;
}
async function load(next=0):Promise<void>{if(busy.value||pending.value||!requestLeave())return;await perform(s=>read(s,next));}
function choose(approval:string):void{if(busy.value||pending.value)return;chosen.value=approval;reason.value='';acknowledged.value=false;}
async function send(value?:NonNullable<typeof pending.value>):Promise<void>{
 const request=pending.value??value;if(!request)return;
 await perform(async s=>{pending.value=request;await props.services.withdrawEventPlan(s.org,request.approval,request.body,request.key);if(!current(s))return;pending.value=null;await read(s);if(current(s))notice.value='eventPlan.withdrawnNotice';});
}
async function confirm():Promise<void>{
 if(busy.value||pending.value||!chosen.value||!acknowledged.value||reason.value.trim().length<2||!window.confirm(t('eventPlan.withdrawPrompt')))return;
 await send({approval:chosen.value,key:crypto.randomUUID(),body:{commandId:crypto.randomUUID(),reason:reason.value,confirmed:true}});
}
async function abandon():Promise<void>{if(busy.value||!pending.value||!window.confirm(t('eventPlan.abandon')))return;pending.value=null;await perform(s=>read(s));}
function unload(event:BeforeUnloadEvent):void{if(chosen.value||pending.value){event.preventDefault();event.returnValue='';}}
watch(()=>[props.organizationId,props.revisionId],()=>{clear();void perform(s=>read(s));},{flush:'sync'});
onMounted(()=>{window.addEventListener('beforeunload',unload);void perform(s=>read(s));});
onBeforeUnmount(()=>{active=false;window.removeEventListener('beforeunload',unload);clear();});
</script>
<template>
 <section class="source-approvals workspace-controls" :aria-label="t('eventPlan.usesTitle')" :aria-busy="busy">
  <h3>{{t('eventPlan.usesTitle')}}</h3><p v-if="error" class="form-error" role="alert">{{error}}</p><p v-if="notice" role="status">{{t(notice)}}</p>
  <div v-if="pending&&!busy" role="status"><p>{{t('eventPlan.uncertain')}}</p><button type="button" class="button button-primary" @click="send()">{{t('eventPlan.retry')}}</button><button type="button" class="button button-secondary" @click="abandon">{{t('eventPlan.stopRetry')}}</button></div>
  <template v-if="page">
   <button type="button" class="button button-secondary" :disabled="busy||!!pending" @click="load()">{{t('eventPlan.refresh')}}</button>
   <article v-for="item in page.approvals" :key="item.receipt.approvalId">
    <h4 v-if="item.target">{{item.target.eventTitle}} / {{item.target.sessionTitle}}</h4><p v-else>{{t('eventPlan.targetUnavailable')}}</p>
    <p>{{t('eventPlan.approvalReference')}}: <code>{{item.receipt.approvalId}}</code></p>
    <p>{{item.receipt.approvedByName}} · {{date(item.receipt.approvedAt)}}</p>
    <p v-if="!item.isCurrent">{{t('eventPlan.superseded')}}</p><p v-if="item.withdrawal">{{t('eventPlan.withdrawn')}} · {{item.withdrawal.withdrawnByName}} · {{date(item.withdrawal.withdrawnAt)}}</p>
    <p v-if="item.withdrawalReason">{{item.withdrawalReason}}</p>
    <button v-if="!item.withdrawal" type="button" class="button button-secondary" :disabled="busy||!!pending" @click="choose(item.receipt.approvalId)">{{t('eventPlan.withdraw')}}</button>
    <form v-if="chosen===item.receipt.approvalId" @submit.prevent="confirm"><label>{{t('eventPlan.reason')}}<textarea v-model="reason" minlength="2" maxlength="2000" required :disabled="busy||!!pending" /></label><label><input v-model="acknowledged" type="checkbox" :disabled="busy||!!pending" />{{t('eventPlan.withdrawAck')}}</label><button type="submit" class="button button-primary" :disabled="busy||!!pending||!acknowledged||reason.trim().length<2">{{t('eventPlan.withdraw')}}</button><button type="button" :disabled="busy||!!pending" @click="chosen=''">{{t('eventPlan.cancel')}}</button></form>
   </article>
   <button v-if="offset>0" type="button" :disabled="busy||!!pending" @click="load(Math.max(0,offset-50))">{{t('eventPlan.previous')}}</button><button v-if="page.nextOffset!==null" type="button" :disabled="busy||!!pending" @click="load(page.nextOffset??0)">{{t('eventPlan.next')}}</button>
  </template>
 </section>
</template>
<style scoped>
.source-approvals{min-width:0}.source-approvals p{overflow-wrap:anywhere}.source-approvals form,.source-approvals label{display:grid;gap:.5rem}.source-approvals article{border-block-end:1px solid #d1d5db;padding-block:1rem}.source-approvals textarea{max-width:100%;min-width:0}
</style>
