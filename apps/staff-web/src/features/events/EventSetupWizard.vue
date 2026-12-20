<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,reactive,ref,useId,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type EventSetupInput,type EventSetupWorkspace,type EventSetupDraft,type EventSetupMode,type EventSetupStep,type EventSetupReview,type EventSetupApplyReceipt} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
import EventLocalDateTime from './EventLocalDateTime.vue';
import {resolveEventLocalTime} from './event-local-time';

const props=defineProps<{organizationId:string}>();
const emit=defineEmits<{close:[];busy:[value:boolean];completed:[];openEvent:[eventId:string]}>();
const {t,locale}=useI18n();
const modeId=useId();
const blank=(zone:string):EventSetupInput=>({title:'',eventCode:'',timezoneName:zone,startsAtLocal:'',endsAtLocal:'',startsAt:null,endsAt:null,guestRegistryEnabled:false});
const input=reactive(blank(''));
const workspace=ref<EventSetupWorkspace|null>(null),draftId=ref(''),revision=ref(0),savedAt=ref(''),expiresAt=ref('');
const mode=ref<EventSetupMode>('quick'),step=ref<EventSetupStep>('basics'),startChoice=ref(''),endChoice=ref('');
const review=ref<EventSetupReview|null>(null),receipt=ref<EventSetupApplyReceipt|null>(null),confirmed=ref(false);
const running=ref(false),error=ref(''),notice=ref(''),savedInput=ref(''),offset=ref(0),heading=ref<HTMLElement|null>(null);
const reviewHeading=ref<HTMLElement|null>(null);
const pending=ref<'save'|'apply'|'discard'|null>(null),keys=new Map<string,string>();
let active=true,generation=0,hydrating=false;
const steps:EventSetupStep[]=['basics','schedule','needs','review'];
const editing=computed(()=>Boolean(draftId.value)&&!receipt.value);
const dirty=computed(()=>editing.value&&JSON.stringify(input)!==savedInput.value);
const frozen=computed(()=>running.value||pending.value!==null);
const complete=computed(()=>input.title.trim().length>=2&&!!input.startsAt&&!!input.endsAt&&Date.parse(input.endsAt)>Date.parse(input.startsAt));
const scope=()=>({organization:props.organizationId,generation:++generation});
const current=(s:ReturnType<typeof scope>)=>active&&s.generation===generation&&s.organization===props.organizationId;
const date=(value:string|null)=>formatDateTime(value,locale.value,input.timezoneName||undefined);
function key(kind:string,body:unknown):string{const meaning=JSON.stringify([kind,draftId.value,body]);const value=keys.get(meaning)??crypto.randomUUID();keys.set(meaning,value);return value;}
function setInput(value:EventSetupInput):void {
 hydrating=true;Object.assign(input,value);startChoice.value=value.startsAt??'';endChoice.value=value.endsAt??'';hydrating=false;
}
function clearPrivate():void {
 generation++;workspace.value=null;draftId.value='';revision.value=0;savedAt.value='';expiresAt.value='';savedInput.value='';notice.value='';error.value='';
 review.value=null;receipt.value=null;confirmed.value=false;pending.value=null;keys.clear();setInput(blank(''));running.value=false;emit('busy',false);
}
async function perform(operation:(s:ReturnType<typeof scope>)=>Promise<void>,preserveReview=false):Promise<void>{
 if(running.value)return;const s=scope();running.value=true;emit('busy',true);error.value='';notice.value='';
 try{await operation(s);}catch(failure){
  if(!current(s))return;
  if(failure instanceof ApiError&&[401,403,410].includes(failure.status))clearPrivate();
  else if(failure instanceof ApiError&&failure.status>=400&&failure.status<500){pending.value=null;if(!preserveReview){review.value=null;confirmed.value=false;}}
  const code=failure instanceof ApiError?failure.code:'';
  error.value=['EVENT_SETUP_EXPIRED','EVENT_SETUP_CHANGED','EVENT_SETUP_REQUEST_REUSED','EVENT_SETUP_CODE_UNAVAILABLE'].includes(code)
   ?t('eventSetup.errors.'+code):failure instanceof ApiError?formatApiError(failure,t):t('eventSetup.failed');
 }finally{if(current(s)){running.value=false;emit('busy',false);}}
}
function canLeave():boolean{return !running.value&&(!(dirty.value||pending.value)||window.confirm(t('eventSetup.leave')));}
function requestClose():boolean{if(!canLeave())return false;emit('close');return true;}
defineExpose({requestClose});
async function loadWorkspace(page=0):Promise<void>{await perform(async s=>{
 const result=await api.getEventSetupWorkspace(s.organization,page);if(!current(s))return;
 workspace.value=result.data;offset.value=page;if(!draftId.value)mode.value=result.data.mode;
});}
async function focus():Promise<void>{await nextTick();if(active)heading.value?.focus();}
function newDraft():void{
 if(!workspace.value||!canLeave())return;
 draftId.value=crypto.randomUUID();revision.value=0;mode.value=workspace.value.mode;step.value='basics';savedAt.value='';expiresAt.value='';
 review.value=null;confirmed.value=false;receipt.value=null;pending.value=null;keys.clear();error.value='';notice.value='';
 setInput(blank(workspace.value.defaultTimezone));savedInput.value=JSON.stringify(input);void focus();
}
function hydrate(d:EventSetupDraft):void{
 if(d.schemaVersion!==1)throw new Error('Unsupported saved setup');
 draftId.value=d.draftId;revision.value=d.revision;savedAt.value=d.savedAt;expiresAt.value=d.expiresAt;
 mode.value=d.mode;step.value=d.step;review.value=null;confirmed.value=false;pending.value=null;
 if(d.state==='editing'&&d.input){receipt.value=null;setInput(d.input);savedInput.value=JSON.stringify(input);}
 else if(d.state==='applied'&&d.receipt&&'eventId' in d.receipt){receipt.value=d.receipt;updateAppliedSummary(d.receipt);setInput(blank(''));savedInput.value='';}
 else{draftId.value='';receipt.value=null;setInput(blank(''));savedInput.value='';notice.value=t('eventSetup.discarded');}
}
function updateAppliedSummary(value:EventSetupApplyReceipt):void{
 if(workspace.value)workspace.value.drafts=workspace.value.drafts.map(item=>item.draftId===value.draftId?{...item,state:'applied',eventId:value.eventId,title:value.title}:item);
}
async function resume(id:string):Promise<void>{
 if(!canLeave())return;
 await perform(async s=>{const result=await api.getEventSetupDraft(s.organization,id);if(!current(s))return;hydrate(result.data);await focus();});
}
async function save():Promise<void>{
 if(!editing.value||(pending.value&&pending.value!=='save'))return;
 const id=draftId.value,body={expectedRevision:revision.value,input:{...input},mode:mode.value,step:step.value},requestKey=key('save',body);
 await perform(async s=>{
  pending.value='save';await api.saveEventSetup(s.organization,id,body,requestKey);if(!current(s))return;
  const result=await api.getEventSetupDraft(s.organization,id);if(!current(s))return;hydrate(result.data);
  notice.value=t(result.data.state==='applied'?'eventSetup.applied':result.data.state==='discarded'?'eventSetup.discarded':'eventSetup.saved');
  const list=await api.getEventSetupWorkspace(s.organization);if(!current(s))return;workspace.value=list.data;offset.value=0;
 });
}
async function changeMode(value:EventSetupMode):Promise<void>{
 if(frozen.value)return;mode.value=value;if(!workspace.value)return;
 const expected=workspace.value.preferenceRevision,requestKey=key('preference',[expected,value]);
 await perform(async s=>{const result=await api.setEventSetupPreference(s.organization,expected,value,requestKey);if(!current(s)||!workspace.value)return;
  workspace.value.mode=result.data.mode;workspace.value.preferenceRevision=result.data.revision;notice.value=t('eventSetup.preferenceSaved');
 },true);
}
async function reviewSaved():Promise<void>{
 if(!editing.value||dirty.value||revision.value<1||!complete.value||pending.value)return;
 const id=draftId.value,expected=revision.value;
 await perform(async s=>{const result=await api.reviewEventSetup(s.organization,id,expected);if(!current(s))return;
  review.value=result.data;confirmed.value=false;step.value='review';await nextTick();if(current(s))reviewHeading.value?.focus();});
}
async function apply():Promise<void>{
 const selected=review.value;if(!selected||!confirmed.value||dirty.value||(pending.value&&pending.value!=='apply'))return;
 if(!window.confirm(t('eventSetup.confirmApply')))return;
 const body={expectedRevision:selected.revision,reviewId:selected.reviewId,reviewFingerprint:selected.reviewFingerprint,confirmed:true as const};
 const requestKey=key('apply',body),id=draftId.value;
 await perform(async s=>{pending.value='apply';const result=await api.applyEventSetup(s.organization,id,body,requestKey);if(!current(s))return;
  receipt.value=result.data;updateAppliedSummary(result.data);pending.value=null;review.value=null;confirmed.value=false;setInput(blank(''));savedInput.value='';notice.value=t('eventSetup.applied');emit('completed');
 });
}
async function discard():Promise<void>{
 if(!editing.value||revision.value<1||(pending.value&&pending.value!=='discard')||!window.confirm(t('eventSetup.confirmDiscard')))return;
 const id=draftId.value,expected=revision.value,requestKey=key('discard',expected);
 await perform(async s=>{pending.value='discard';await api.discardEventSetup(s.organization,id,expected,requestKey);if(!current(s))return;
  draftId.value='';review.value=null;receipt.value=null;pending.value=null;setInput(blank(''));savedInput.value='';notice.value=t('eventSetup.discarded');
  const list=await api.getEventSetupWorkspace(s.organization);if(!current(s))return;workspace.value=list.data;offset.value=0;
 });
}
function syncInstants():void{
 if(hydrating)return;
 try{input.startsAt=resolveEventLocalTime(input.startsAtLocal,input.timezoneName,startChoice.value,input.startsAt);}catch{input.startsAt=null;}
 try{input.endsAt=resolveEventLocalTime(input.endsAtLocal,input.timezoneName,endChoice.value,input.endsAt);}catch{input.endsAt=null;}
}
watch([()=>input.startsAtLocal,()=>input.endsAtLocal,()=>input.timezoneName,startChoice,endChoice],syncInstants,{flush:'sync'});
watch(input,()=>{if(!hydrating){review.value=null;confirmed.value=false;}},{deep:true,flush:'sync'});
watch(()=>props.organizationId,()=>{clearPrivate();void loadWorkspace();},{flush:'sync'});
onMounted(()=>void loadWorkspace());
onBeforeUnmount(()=>{active=false;clearPrivate();});
</script>

<template>
 <section class="event-setup" :aria-label="t('eventSetup.title')">
  <header class="toolbar"><h3 ref="heading" tabindex="-1">{{t('eventSetup.title')}}</h3><button class="button button-secondary" type="button" :disabled="running" @click="requestClose">{{t('eventSetup.close')}}</button></header>
  <p>{{t('eventSetup.explanation')}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p>
  <p v-if="notice" role="status">{{notice}}</p>
  <p v-if="pending&&!running" role="status">{{t('eventSetup.unknownOutcome')}}</p>
  <div class="toolbar">
   <button class="button button-secondary" type="button" :disabled="running" @click="loadWorkspace(offset)">{{t('eventSetup.refreshList')}}</button>
   <button v-if="workspace" class="button button-primary" type="button" :disabled="running||!!pending" @click="newDraft">{{t('eventSetup.start')}}</button>
  </div>
  <template v-if="workspace">
   <h4>{{t('eventSetup.personalList')}}</h4>
   <p v-if="!workspace.drafts.length">{{t('eventSetup.noDrafts')}}</p>
   <ul class="setup-list"><li v-for="draft in workspace.drafts" :key="draft.draftId">
    <button class="button button-secondary" type="button" :disabled="running" @click="resume(draft.draftId)">{{draft.title||t('eventSetup.untitled')}} · {{draft.state==='applied'?t('eventSetup.appliedStatus'):t('eventSetup.resume')}}</button>
    <small>{{t('eventSetup.savedAt',{date:formatDateTime(draft.savedAt,locale,workspace.defaultTimezone)})}}</small>
   </li></ul>
   <div v-if="offset>0||workspace.nextOffset!==null" class="toolbar">
    <button class="button button-secondary" type="button" :disabled="running||offset===0" @click="loadWorkspace(Math.max(0,offset-50))">{{t('eventSetup.previous')}}</button>
    <button class="button button-secondary" type="button" :disabled="running||workspace.nextOffset===null" @click="loadWorkspace(workspace.nextOffset??0)">{{t('eventSetup.nextPage')}}</button>
   </div>
  </template>
  <template v-if="receipt">
   <h4>{{t('eventSetup.applied')}}</h4><p>{{receipt.title}} · {{receipt.eventCode}}</p><p>{{t('eventSetup.historicalReceipt')}}</p>
   <button class="button button-primary" type="button" @click="emit('openEvent',receipt.eventId)">{{t('eventSetup.openEvent')}}</button>
  </template>
  <form v-else-if="editing" novalidate @submit.prevent="save">
   <label :for="modeId">{{t('eventSetup.mode')}}</label><select :id="modeId" :value="mode" :disabled="frozen" @change="changeMode(($event.target as HTMLSelectElement).value as EventSetupMode)">
    <option value="quick">{{t('eventSetup.quick')}}</option><option value="guided">{{t('eventSetup.guided')}}</option><option value="advanced">{{t('eventSetup.advanced')}}</option>
   </select>
   <p v-if="savedAt">{{t('eventSetup.savedAt',{date:date(savedAt)})}} · {{t('eventSetup.expiresAt',{date:date(expiresAt)})}}</p>
   <p v-if="dirty" role="status">{{t('eventSetup.unsaved')}}</p>
   <nav v-if="mode==='guided'" :aria-label="t('eventSetup.steps')" class="toolbar"><button v-for="item in steps" :key="item" class="button button-secondary" type="button" :disabled="frozen" :aria-current="step===item?'step':undefined" @click="step=item;focus()">{{t(item==='review'?'eventSetup.reviewStep':'eventSetup.'+item)}}</button></nav>
   <div v-show="mode!=='guided'||step==='basics'" class="setup-fields">
    <label>{{t('eventSetup.eventTitle')}}<input v-model="input.title" :disabled="frozen" maxlength="250" autocomplete="off"></label>
    <label v-if="mode==='advanced'">{{t('eventSetup.reference')}}<input v-model="input.eventCode" :disabled="frozen" maxlength="80" :placeholder="t('eventSetup.generated')" autocomplete="off"></label>
   </div>
   <div v-show="mode!=='guided'||step==='schedule'" class="setup-fields">
    <label>{{t('eventSetup.timezone')}}<input v-model="input.timezoneName" :disabled="frozen" maxlength="80" autocomplete="off"></label>
    <EventLocalDateTime v-model="input.startsAtLocal" v-model:instant="startChoice" :recorded-instant="input.startsAt" :label="t('eventSetup.starts')" :time-zone="input.timezoneName" :disabled="frozen" />
    <EventLocalDateTime v-model="input.endsAtLocal" v-model:instant="endChoice" :recorded-instant="input.endsAt" :label="t('eventSetup.ends')" :time-zone="input.timezoneName" :disabled="frozen" />
   </div>
   <div v-show="mode!=='guided'||step==='needs'">
    <label class="checkbox-label"><input v-model="input.guestRegistryEnabled" type="checkbox" :disabled="frozen">{{t('eventSetup.guestList')}}</label>
    <p>{{t('eventSetup.guestAuthority')}}</p><p class="muted">{{t('eventSetup.deferred')}}</p>
   </div>
   <div class="toolbar">
    <button class="button button-secondary" type="submit" :disabled="running||!!pending&&pending!=='save'">{{pending==='save'?t('eventSetup.retrySave'):t('eventSetup.save')}}</button>
    <button class="button button-secondary" type="button" :disabled="running||revision<1" @click="resume(draftId)">{{t('eventSetup.reload')}}</button>
    <button class="button button-secondary" type="button" :disabled="running||revision<1||!!pending&&pending!=='discard'" @click="discard">{{t('eventSetup.discard')}}</button>
    <button class="button button-primary" type="button" :disabled="frozen||dirty||revision<1||!complete" @click="reviewSaved">{{t('eventSetup.review')}}</button>
   </div>
   <p v-if="!complete||dirty||revision<1" class="muted">{{t('eventSetup.reviewHelp')}}</p>
   <section v-if="review" class="setup-review" :aria-label="t('eventSetup.reviewTitle')">
    <h4 ref="reviewHeading" tabindex="-1">{{t('eventSetup.reviewTitle')}}</h4><dl>
     <dt>{{t('eventSetup.eventTitle')}}</dt><dd>{{review.input.title}}</dd><dt>{{t('eventSetup.reference')}}</dt><dd>{{review.input.eventCode}}</dd>
     <dt>{{t('eventSetup.timezone')}}</dt><dd>{{review.input.timezoneName}}</dd>
     <dt>{{t('eventSetup.starts')}}</dt><dd>{{formatDateTime(review.input.startsAt,locale,review.input.timezoneName)}} · UTC {{review.input.startsAt}}</dd>
     <dt>{{t('eventSetup.ends')}}</dt><dd>{{formatDateTime(review.input.endsAt,locale,review.input.timezoneName)}} · UTC {{review.input.endsAt}}</dd>
     <dt>{{t('eventSetup.guestList')}}</dt><dd>{{review.input.guestRegistryEnabled?t('eventSetup.enabled'):t('eventSetup.deferredStatus')}}</dd>
    </dl><p>{{t('eventSetup.noSideEffects')}}</p>
    <label class="checkbox-label"><input v-model="confirmed" type="checkbox" :disabled="frozen">{{t('eventSetup.acknowledge')}}</label>
    <button class="button button-primary" type="button" :disabled="running||!confirmed||dirty||!!pending&&pending!=='apply'" @click="apply">{{pending==='apply'?t('eventSetup.retryApply'):t('eventSetup.apply')}}</button>
   </section>
  </form>
 </section>
</template>

<style scoped>
.event-setup {border:1px solid var(--border-color,#cbd5e1);border-radius:.5rem;padding:1rem;margin:1rem 0;min-width:0;overflow-wrap:anywhere}
.event-setup .toolbar {display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}.event-setup h3 {margin-right:auto}
.event-setup form,.setup-fields {display:grid;gap:1rem;min-width:0}.event-setup label {display:grid;gap:.4rem;min-width:0}
.event-setup input:not([type=checkbox]),.event-setup select {box-sizing:border-box;max-width:100%;width:100%;min-width:0}
.event-setup .checkbox-label {display:flex;align-items:flex-start;gap:.5rem}.setup-list {padding-left:1rem}.setup-list li {margin:.6rem 0}.setup-list small {display:block}
.event-setup button {white-space:normal;overflow-wrap:anywhere;max-width:100%}.setup-review {border-top:1px solid var(--border-color,#cbd5e1);padding-top:1rem}
.setup-review dl {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:.5rem}.setup-review dd {margin:0;min-width:0}
@media(max-width:600px){.setup-review dl {grid-template-columns:minmax(0,1fr)}.event-setup .toolbar>* {max-width:100%}}
</style>
