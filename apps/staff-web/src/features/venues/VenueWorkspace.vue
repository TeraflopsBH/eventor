<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type VenueEditorWorkspace,type VenueEditorSpacePage,type VenueLayoutPage,type VenueLayoutDraft,type VenueLayoutDocument,type VenueLayoutReview,type VenueLayoutPublishReceipt,type VenueLayoutSaveBody,type VenueLayoutPublishBody} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
import NativePlanEditor from './NativePlanEditor.vue';
import VenueCapacityPanel from './VenueCapacityPanel.vue';
import VenuePlanApprovals from './VenuePlanApprovals.vue';
const props=defineProps<{organizationId:string}>();
const {t,locale}=useI18n();
const workspace=ref<VenueEditorWorkspace|null>(null),spaces=ref<VenueEditorSpacePage|null>(null),layouts=ref<VenueLayoutPage|null>(null);
const current=ref<VenueLayoutDraft|null>(null),document=ref<VenueLayoutDocument|null>(null),savedJson=ref('');
const venueId=ref(''),spaceId=ref(''),venueOffset=ref(0),spaceOffset=ref(0),layoutOffset=ref(0),editorGeneration=ref(0);
const running=ref(false),error=ref(''),notice=ref(''),review=ref<VenueLayoutReview|null>(null),acknowledged=ref(false),receipt=ref<VenueLayoutPublishReceipt|null>(null);
const venueForm=ref(false),roomForm=ref(false),venueName=ref(''),timezone=ref(''),roomName=ref('');
const heading=ref<HTMLElement|null>(null),reviewHeading=ref<HTMLElement|null>(null);
const editorRef=ref<InstanceType<typeof NativePlanEditor>|null>(null);
const capacityRef=ref<InstanceType<typeof VenueCapacityPanel>|null>(null);
const approvalRef=ref<InstanceType<typeof VenuePlanApprovals>|null>(null);
type Scope={organization:string;generation:number};
type Pending={kind:string;run:(scope:Scope)=>Promise<void>};
const pending=ref<Pending|null>(null);
let active=true,generation=0;
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
const dirty=computed(()=>!!document.value&&JSON.stringify(document.value)!==savedJson.value);
const localAnswers=computed(()=>dirty.value||(venueForm.value&&!!venueName.value)||(roomForm.value&&!!roomName.value));
const frozen=computed(()=>running.value||pending.value!==null);
const editable=computed(()=>!!current.value?.canManage&&!current.value.publishedAt);
const canStart=computed(()=>!!layouts.value?.space.canManage);
const zone=computed(()=>spaces.value?.venue.timezoneName??workspace.value?.defaultTimezone);
const isCurrent=(s:Scope)=>active&&s.organization===props.organizationId&&s.generation===generation;
const date=(value:string|null)=>formatDateTime(value,locale.value,zone.value);
function resetLayout():void{current.value=null;document.value=null;savedJson.value='';review.value=null;acknowledged.value=false;receipt.value=null;editorGeneration.value++;}
function clearPrivate():void{
 generation++;workspace.value=null;spaces.value=null;layouts.value=null;venueId.value='';spaceId.value='';
 resetLayout();venueForm.value=false;roomForm.value=false;venueName.value='';roomName.value='';timezone.value='';pending.value=null;
 venueOffset.value=0;spaceOffset.value=0;layoutOffset.value=0;notice.value='';error.value='';running.value=false;
}
function requestLeave():boolean{
 if(approvalRef.value&&!approvalRef.value.requestLeave())return false;
 if(capacityRef.value&&!capacityRef.value.requestLeave())return false;
 return !(localAnswers.value||pending.value)||window.confirm(t(pending.value?'nativeVenue.leaveUncertain':'nativeVenue.leave'));
}
function capacityAccessLost(message:string):void{clearPrivate();error.value=message;}
defineExpose({requestLeave});
async function perform(operation:(s:Scope)=>Promise<void>):Promise<void>{
 if(running.value)return;const s={organization:props.organizationId,generation:++generation};running.value=true;error.value='';notice.value='';
 try{await operation(s);}catch(failure){
  if(!isCurrent(s))return;
  if(failure instanceof ApiError&&[401,403,404,410].includes(failure.status))clearPrivate();
  else if(failure instanceof ApiError&&failure.status>=400&&failure.status<500){pending.value=null;review.value=null;acknowledged.value=false;}
  const code=failure instanceof ApiError?failure.code:'';
  error.value=['VENUE_LAYOUT_CHANGED','VENUE_LAYOUT_COMMAND_REUSED','VENUE_LAYOUT_FORMAT_CHANGED','VENUE_LAYOUT_INVALID'].includes(code)
   ?t('nativeVenue.errors.'+code):failure instanceof ApiError?formatApiError(failure,t):t('nativeVenue.failed');
 }finally{if(isCurrent(s))running.value=false;}
}
async function fetchWorkspace(s:Scope,page=venueOffset.value):Promise<void>{
 const result=await api.getVenueWorkspace(s.organization,page);if(!isCurrent(s))return;
 workspace.value=result.data;venueOffset.value=page;if(!timezone.value)timezone.value=result.data.defaultTimezone;
 if(!result.data.canCreateVenue){venueForm.value=false;venueName.value='';}
}
async function fetchSpaces(s:Scope,id=venueId.value,page=spaceOffset.value):Promise<void>{
 const result=await api.getVenueSpaces(s.organization,id,page);if(!isCurrent(s))return;spaces.value=result.data;spaceOffset.value=page;
 if(!result.data.venue.canCreateSpace){roomForm.value=false;roomName.value='';}
}
async function fetchLayouts(s:Scope,id=spaceId.value,page=layoutOffset.value):Promise<void>{
 const result=await api.getVenueLayouts(s.organization,id,page);if(!isCurrent(s))return;layouts.value=result.data;layoutOffset.value=page;
 if(current.value?.spaceId===result.data.space.spaceId&&current.value.canManage&&!result.data.space.canManage){resetLayout();notice.value='nativeVenue.accessChanged';}
}
function hydrate(value:VenueLayoutDraft):void{current.value=value;document.value=clone(value.document);savedJson.value=JSON.stringify(value.document);review.value=null;acknowledged.value=false;editorGeneration.value++;}
async function fetchLayout(s:Scope,id:string):Promise<void>{const result=await api.getVenueLayout(s.organization,id);if(!isCurrent(s))return;hydrate(result.data);}
async function refresh():Promise<void>{if(pending.value)return;await perform(async s=>{
 await fetchWorkspace(s);if(!isCurrent(s))return;
 if(venueId.value)await fetchSpaces(s);if(!isCurrent(s))return;
 if(spaceId.value)await fetchLayouts(s);
});}
async function venuePage(page:number):Promise<void>{if(!requestLeave()||pending.value)return;await perform(async s=>{await fetchWorkspace(s,page);});}
async function selectVenue(id:string):Promise<void>{
 if(id===venueId.value||!requestLeave()||pending.value)return;
 spaces.value=null;layouts.value=null;spaceId.value='';roomForm.value=false;roomName.value='';resetLayout();venueId.value=id;
 if(id)await perform(async s=>{await fetchSpaces(s,id,0);});
}
async function selectRoom(id:string):Promise<void>{
 if(id===spaceId.value||!requestLeave()||pending.value)return;
 layouts.value=null;resetLayout();spaceId.value=id;if(id)await perform(async s=>{await fetchLayouts(s,id,0);});
}
async function venueSelected(event:Event):Promise<void>{const target=event.target as HTMLSelectElement;await selectVenue(target.value);target.value=venueId.value;}
async function roomSelected(event:Event):Promise<void>{const target=event.target as HTMLSelectElement;await selectRoom(target.value);target.value=spaceId.value;}
async function openLayout(id:string):Promise<void>{if(!requestLeave()||pending.value)return;receipt.value=null;await perform(async s=>{await fetchLayout(s,id);await nextTick();if(isCurrent(s))heading.value?.focus();});}
async function attempt(value?:Pending):Promise<void>{
 const selected=pending.value??value;if(!selected)return;
 await perform(async s=>{pending.value=selected;await selected.run(s);});
}
async function createVenue():Promise<void>{
 if(pending.value||!workspace.value?.canCreateVenue)return;
 const body={commandId:crypto.randomUUID(),name:venueName.value,timezoneName:timezone.value},key=crypto.randomUUID();
 await attempt({kind:'createVenue',run:async s=>{
  const result=await api.createVenue(s.organization,body,key);if(!isCurrent(s))return;
  pending.value=null;venueForm.value=false;venueName.value='';venueId.value=result.data.venueId;spaceId.value='';layouts.value=null;resetLayout();
  await fetchWorkspace(s,0);if(!isCurrent(s))return;await fetchSpaces(s,venueId.value,0);if(isCurrent(s))notice.value='nativeVenue.venueCreated';
 }});
}
async function createRoom():Promise<void>{
 if(pending.value||!spaces.value?.venue.canCreateSpace)return;
 const id=venueId.value,body={commandId:crypto.randomUUID(),name:roomName.value},key=crypto.randomUUID();
 await attempt({kind:'createRoom',run:async s=>{
  const result=await api.createVenueSpace(s.organization,id,body,key);if(!isCurrent(s))return;
  pending.value=null;roomForm.value=false;roomName.value='';spaceId.value=result.data.spaceId;resetLayout();
  await fetchSpaces(s,id,0);if(!isCurrent(s))return;await fetchLayouts(s,spaceId.value,0);if(isCurrent(s))notice.value='nativeVenue.roomCreated';
 }});
}
async function start(copyCurrent=false):Promise<void>{
 if(!canStart.value||pending.value||!requestLeave())return;
 const space=spaceId.value,source=copyCurrent?current.value:null;
 const body={commandId:crypto.randomUUID(),sourceRevisionId:source?.revisionId??null,expectedSourceVersion:source?.version??null},key=crypto.randomUUID();
 await attempt({kind:'startLayout',run:async s=>{
  const result=await api.startVenueLayout(s.organization,space,body,key);if(!isCurrent(s))return;
  pending.value=null;receipt.value=null;await fetchLayout(s,result.data.revisionId);if(!isCurrent(s))return;
  await fetchLayouts(s,space,0);if(isCurrent(s))notice.value='nativeVenue.draftStarted';
 }});
}
function edit(value:VenueLayoutDocument):void{if(frozen.value||!editable.value)return;document.value=value;review.value=null;acknowledged.value=false;notice.value='';}
async function save():Promise<void>{
 if(pending.value||!current.value||!document.value||!editable.value)return;
 const id=current.value.revisionId,body:VenueLayoutSaveBody={commandId:crypto.randomUUID(),expectedVersion:current.value.version,document:clone(document.value)},key=crypto.randomUUID();
 await attempt({kind:'saveLayout',run:async s=>{
  const result=await api.saveVenueLayout(s.organization,id,body,key);if(!isCurrent(s))return;
  pending.value=null;if(current.value){current.value.version=result.data.version;savedJson.value=JSON.stringify(body.document);}review.value=null;acknowledged.value=false;
  await fetchLayout(s,id);if(!isCurrent(s))return;await fetchLayouts(s);if(isCurrent(s))notice.value='nativeVenue.saved';
 }});
}
async function reload():Promise<void>{if(!current.value||!requestLeave()||pending.value)return;const id=current.value.revisionId;await perform(s=>fetchLayout(s,id));}
async function reviewSaved():Promise<void>{
 if(!current.value||!document.value||dirty.value||frozen.value||!editable.value)return;
 const id=current.value.revisionId,version=current.value.version;
 await perform(async s=>{const result=await api.reviewVenueLayout(s.organization,id,version);if(!isCurrent(s))return;
  if(JSON.stringify(result.data.document)!==savedJson.value)throw new ApiError(t('nativeVenue.errors.VENUE_LAYOUT_CHANGED'),409,'VENUE_LAYOUT_CHANGED');
  review.value=result.data;acknowledged.value=false;await nextTick();if(isCurrent(s))reviewHeading.value?.focus();
 });
}
async function publish():Promise<void>{
 const selected=review.value;if(!current.value||!selected||!acknowledged.value||dirty.value||pending.value)return;
 if(!window.confirm(t('nativeVenue.confirmPublish')))return;
 const id=current.value.revisionId,body:VenueLayoutPublishBody={commandId:crypto.randomUUID(),expectedVersion:selected.version,reviewId:selected.reviewId,fingerprint:selected.fingerprint,confirmed:true},key=crypto.randomUUID();
 await attempt({kind:'publishLayout',run:async s=>{
  const result=await api.publishVenueLayout(s.organization,id,body,key);if(!isCurrent(s))return;
  pending.value=null;receipt.value=result.data;review.value=null;acknowledged.value=false;
  if(current.value)current.value.publishedAt=result.data.publishedAt;
  await fetchLayout(s,id);if(!isCurrent(s))return;await fetchLayouts(s);if(isCurrent(s))notice.value='nativeVenue.published';
 }});
}
async function abandon():Promise<void>{
 if(!pending.value||running.value||!window.confirm(t('nativeVenue.abandon')))return;
 pending.value=null;venueForm.value=false;roomForm.value=false;venueName.value='';roomName.value='';
 const id=current.value?.revisionId;await perform(async s=>{if(id)await fetchLayout(s,id);if(!isCurrent(s))return;
  await fetchWorkspace(s);if(!isCurrent(s))return;if(venueId.value)await fetchSpaces(s);if(!isCurrent(s))return;if(spaceId.value)await fetchLayouts(s);
 });
}
function beforeUnload(event:BeforeUnloadEvent):void{if(localAnswers.value||pending.value){event.preventDefault();event.returnValue='';}}
async function print():Promise<void>{editorRef.value?.fitPlan();await nextTick();window.print();}
watch(()=>props.organizationId,()=>{clearPrivate();void refresh();},{flush:'sync'});
onMounted(()=>{window.addEventListener('beforeunload',beforeUnload);void refresh();});
onBeforeUnmount(()=>{active=false;window.removeEventListener('beforeunload',beforeUnload);clearPrivate();});
</script>

<template>
 <section class="venue-workspace panel" :aria-label="t('nativeVenue.title')" :aria-busy="running">
  <header class="plan-header"><h2 ref="heading" tabindex="-1">{{t('nativeVenue.title')}}</h2><p>{{t('nativeVenue.scope')}}</p></header>
  <p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="notice" role="status">{{t(notice)}}</p>
  <div v-if="pending&&!running" class="uncertain" role="status"><p>{{t('nativeVenue.unknownOutcome')}}</p><button type="button" class="button button-primary" @click="attempt()">{{t('nativeVenue.retry')}}</button><button type="button" class="button button-secondary" @click="abandon">{{t('nativeVenue.stopRetry')}}</button></div>
  <div class="workspace-controls">
   <div class="toolbar"><button type="button" class="button button-secondary" :disabled="frozen" @click="refresh">{{t('common.refresh')}}</button><button v-if="workspace?.canCreateVenue" type="button" class="button button-primary" :disabled="frozen" @click="venueForm=!venueForm">{{t('nativeVenue.newVenue')}}</button></div>
   <form v-if="venueForm&&workspace?.canCreateVenue" class="compact-form" @submit.prevent="createVenue"><label>{{t('nativeVenue.venueName')}}<input v-model="venueName" :disabled="frozen" minlength="2" maxlength="200" required></label><label>{{t('nativeVenue.timezone')}}<input v-model="timezone" :disabled="frozen" maxlength="80" required></label><button type="submit" class="button button-primary" :disabled="frozen">{{t('nativeVenue.createVenue')}}</button></form>
   <template v-if="workspace">
    <p v-if="!workspace.venues.length">{{t('nativeVenue.noVenues')}}</p>
    <label v-else>{{t('nativeVenue.chooseVenue')}}<select :aria-label="t('nativeVenue.chooseVenue')" :value="venueId" :disabled="frozen" @change="venueSelected"><option value="">{{t('nativeVenue.choose')}}</option><option v-if="spaces&&!workspace.venues.some(v=>v.venueId===venueId)" :value="venueId">{{spaces.venue.name}}</option><option v-for="v in workspace.venues" :key="v.venueId" :value="v.venueId">{{v.name}}</option></select></label>
    <div v-if="venueOffset>0||workspace.nextOffset!==null" class="toolbar"><button type="button" class="button button-secondary" :disabled="frozen||venueOffset===0" @click="venuePage(Math.max(0,venueOffset-50))">{{t('nativeVenue.previous')}}</button><button type="button" class="button button-secondary" :disabled="frozen||workspace.nextOffset===null" @click="venuePage(workspace.nextOffset??0)">{{t('nativeVenue.next')}}</button></div>
   </template>
   <template v-if="spaces">
    <h3>{{spaces.venue.name}}</h3><button v-if="spaces.venue.canCreateSpace" type="button" class="button button-secondary" :disabled="frozen" @click="roomForm=!roomForm">{{t('nativeVenue.newRoom')}}</button>
    <form v-if="roomForm&&spaces.venue.canCreateSpace" class="compact-form" @submit.prevent="createRoom"><label>{{t('nativeVenue.roomName')}}<input v-model="roomName" :disabled="frozen" minlength="2" maxlength="200" required></label><button type="submit" class="button button-primary" :disabled="frozen">{{t('nativeVenue.createRoom')}}</button></form>
    <p v-if="!spaces.spaces.length">{{t('nativeVenue.noRooms')}}</p><label v-else>{{t('nativeVenue.chooseRoom')}}<select :aria-label="t('nativeVenue.chooseRoom')" :value="spaceId" :disabled="frozen" @change="roomSelected"><option value="">{{t('nativeVenue.choose')}}</option><option v-if="layouts&&!spaces.spaces.some(s=>s.spaceId===spaceId)" :value="spaceId">{{layouts.space.name}}</option><option v-for="s in spaces.spaces" :key="s.spaceId" :value="s.spaceId">{{s.name}}</option></select></label>
    <div v-if="spaceOffset>0||spaces.nextOffset!==null" class="toolbar"><button type="button" class="button button-secondary" :disabled="frozen||spaceOffset===0" @click="perform(s=>fetchSpaces(s,venueId,Math.max(0,spaceOffset-50)))">{{t('nativeVenue.previous')}}</button><button type="button" class="button button-secondary" :disabled="frozen||spaces.nextOffset===null" @click="perform(s=>fetchSpaces(s,venueId,spaces?.nextOffset??0))">{{t('nativeVenue.next')}}</button></div>
   </template>
   <template v-if="layouts">
    <h3>{{layouts.space.name}}</h3><button v-if="canStart" type="button" class="button button-secondary" :disabled="frozen" @click="start(false)">{{t('nativeVenue.blankDraft')}}</button>
    <p v-if="!layouts.layouts.length">{{t('nativeVenue.noLayouts')}}</p><ul class="revision-list"><li v-for="item in layouts.layouts" :key="item.revisionId"><button v-if="item.supported" type="button" class="button button-secondary" :disabled="frozen" @click="openLayout(item.revisionId)">{{t('nativeVenue.revision',{number:item.revisionNumber})}} · {{item.publishedAt?t('nativeVenue.publishedStatus'):t('nativeVenue.draftStatus')}}</button><span v-else>{{t('nativeVenue.revision',{number:item.revisionNumber})}} · {{t('nativeVenue.earlierFormat')}}</span><small v-if="item.publishedAt">{{date(item.publishedAt)}}</small></li></ul>
    <div v-if="layoutOffset>0||layouts.nextOffset!==null" class="toolbar"><button type="button" class="button button-secondary" :disabled="frozen||layoutOffset===0" @click="perform(s=>fetchLayouts(s,spaceId,Math.max(0,layoutOffset-50)))">{{t('nativeVenue.previous')}}</button><button type="button" class="button button-secondary" :disabled="frozen||layouts.nextOffset===null" @click="perform(s=>fetchLayouts(s,spaceId,layouts?.nextOffset??0))">{{t('nativeVenue.next')}}</button></div>
   </template>
  </div>
  <template v-if="current&&document">
   <header class="plan-header"><h3>{{current.venueName}} / {{current.spaceName}} · {{t('nativeVenue.revision',{number:current.revisionNumber})}}</h3><p>{{current.publishedAt?t('nativeVenue.publishedAt',{date:date(current.publishedAt)}):t('nativeVenue.draftVersion',{version:current.version})}}</p><p>{{t('nativeVenue.geometryOnly')}}</p></header>
   <p v-if="dirty" role="status">{{t('nativeVenue.unsaved')}}</p>
   <div class="toolbar workspace-controls"><button v-if="editable" type="button" class="button button-primary" :disabled="frozen" @click="save">{{t('nativeVenue.save')}}</button><button type="button" class="button button-secondary" :disabled="frozen" @click="reload">{{t('nativeVenue.reload')}}</button><button v-if="editable" type="button" class="button button-primary" :disabled="frozen||dirty" @click="reviewSaved">{{t('nativeVenue.review')}}</button><button v-if="current.canManage" type="button" class="button button-secondary" :disabled="frozen" @click="start(true)">{{t('nativeVenue.copyRevision')}}</button><button type="button" class="button button-secondary" :disabled="frozen" @click="print">{{t('nativeVenue.print')}}</button></div>
   <NativePlanEditor ref="editorRef" :key="current.revisionId+':'+editorGeneration" :model-value="document" :disabled="frozen" :readonly="!editable" @update:model-value="edit" />
   <VenueCapacityPanel v-if="current.publishedAt" ref="capacityRef" :key="current.revisionId+':capacity:'+editorGeneration" :organization-id="organizationId" :layout="current" :timezone="zone" @access-lost="capacityAccessLost" />
   <VenuePlanApprovals v-if="current.publishedAt&&current.canManage" ref="approvalRef" :key="current.revisionId+':approvals:'+editorGeneration" :organization-id="organizationId" :revision-id="current.revisionId" :services="api" :timezone="zone" @access-lost="capacityAccessLost" />
  </template>
  <section v-if="review" class="layout-review workspace-controls" :aria-label="t('nativeVenue.reviewTitle')"><h3 ref="reviewHeading" tabindex="-1">{{t('nativeVenue.reviewTitle')}}</h3><p>{{review.venueName}} / {{review.spaceName}} · {{t('nativeVenue.draftVersion',{version:review.version})}} · {{t('nativeVenue.objectsCount',{count:review.document.objects.length})}}</p><ul><li v-for="warning in review.warnings" :key="warning">{{t('nativeVenue.warnings.'+warning)}}</li></ul><label class="check"><input v-model="acknowledged" type="checkbox" :disabled="frozen">{{t('nativeVenue.acknowledge')}}</label><button type="button" class="button button-primary" :disabled="frozen||!acknowledged||dirty" @click="publish">{{t('nativeVenue.publish')}}</button></section>
  <p v-if="receipt" role="status">{{t('nativeVenue.originalPublication',{number:receipt.revisionNumber,date:date(receipt.publishedAt)})}}</p>
 </section>
</template>

<style scoped>
.venue-workspace {min-width:0;overflow-wrap:anywhere;display:grid;gap:1rem}.toolbar {display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}.compact-form {display:flex;gap:.75rem;flex-wrap:wrap;align-items:end;border:1px solid var(--border-color,#cbd5e1);padding:1rem}.workspace-controls {display:grid;gap:.75rem;min-width:0}label {display:grid;gap:.3rem;min-width:0}input:not([type=checkbox]),select {box-sizing:border-box;min-width:0;max-width:100%;width:100%}.check {display:flex;gap:.5rem;align-items:flex-start}.revision-list {list-style:none;padding:0;display:flex;gap:.5rem;flex-wrap:wrap}.revision-list li {max-width:100%;display:grid;gap:.3rem}.revision-list small {display:block}.layout-review,.uncertain {border:1px solid var(--border-color,#cbd5e1);border-radius:.4rem;padding:1rem;min-width:0}.uncertain button {margin:.25rem}button {white-space:normal;overflow-wrap:anywhere;max-width:100%}@media(max-width:600px){.compact-form {display:grid;grid-template-columns:minmax(0,1fr)}.toolbar>* {max-width:100%}}@media print{.workspace-controls,.uncertain {display:none!important}:global(.topbar),:global(.tabs),:global(.welcome-row),:global(.footer){display:none!important}.venue-workspace {border:0;padding:0}}
input[type=checkbox] {width:1rem;min-width:1rem;flex:0 0 auto;margin:.15rem 0 0}
</style>
