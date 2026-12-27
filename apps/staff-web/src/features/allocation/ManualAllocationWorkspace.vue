<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type ManualAllocationEvent,type ManualAllocationSession,type ManualAllocationWorkspace,type ManualPlacement,type ManualAllocationAnalysis,type ManualAllocationReview,type ManualAllocationRevision} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
import NativePlanEditor from '../venues/NativePlanEditor.vue';
const props=defineProps<{organizationId:string}>();
const {t,locale}=useI18n();
const events=ref<ManualAllocationEvent[]>([]),sessions=ref<ManualAllocationSession[]>([]);
const eventId=ref(''),sessionId=ref(''),workspace=ref<ManualAllocationWorkspace|null>(null);
const eventOffset=ref(0),sessionOffset=ref(0),historyOffset=ref(0),guestOffset=ref(0),query=ref('');
const nextEvent=ref<number|null>(null),nextSession=ref<number|null>(null);
const placements=ref<ManualPlacement[]>([]),saved=ref('[]'),analysis=ref<ManualAllocationAnalysis|null>(null);
const review=ref<ManualAllocationReview|null>(null),historical=ref<ManualAllocationRevision|null>(null),ack=ref(false);
const reason=ref(''),busy=ref(false),error=ref(''),notice=ref(''),receipt=ref<{commandId:string;recordedAt:string;recordedByName:string}|null>(null);
const reviewHeading=ref<HTMLElement|null>(null),selectedGuest=ref('');
type Scope={org:string;event:string;session:string;generation:number};
type Pending={run:(s:Scope)=>Promise<{data:{commandId:string;recordedAt:string;recordedByName:string}}>};
const pending=ref<Pending|null>(null);
let generation=0,active=true;
const clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v)) as T;
const current=(s:Scope)=>active&&s.generation===generation&&s.org===props.organizationId&&s.event===eventId.value&&s.session===sessionId.value;
const dirty=computed(()=>JSON.stringify(placements.value)!==saved.value);
const frozen=computed(()=>busy.value||pending.value!==null);
const model=computed(()=>workspace.value?.model??null);
const operational=computed(()=>!!model.value?.sourceCurrent&&!model.value.operationalBlock);
const placementMap=computed(()=>new Map(placements.value.map(p=>[p.participationId,p.targetId])));
const guestMap=computed(()=>new Map(model.value?.roster.map(g=>[g.participationId,g])??[]));
const lockMap=computed(()=>new Map(model.value?.locks.map(l=>[l.participationId,l])??[]));
const filtered=computed(()=>model.value?.roster.filter(g=>!query.value||`${g.displayName} ${g.participationCode}`.toLocaleLowerCase(locale.value).includes(query.value.toLocaleLowerCase(locale.value)))??[]);
const page=computed(()=>filtered.value.slice(guestOffset.value,guestOffset.value+50));
const date=(v:string|null)=>formatDateTime(v,locale.value,model.value?.timezoneName);
const targetName=(id:string|null|undefined,m=model.value)=>id?m?.targets.find(x=>x.targetId===id)?.label??t('allocation.missingTarget'):t('allocation.unassigned');
const guestName=(id:string)=>guestMap.value.get(id)?.displayName??t('allocation.missingGuest');
const groupName=(id:string)=>model.value?.groups.find(g=>g.groupId===id)?.label??id;
function ruleDescription(id:string):string{const r=model.value?.rules.find(r=>r.ruleId===id);return r?`${groupName(r.firstGroupId)} / ${groupName(r.secondGroupId)} · ${t('allocation.rule.'+r.condition)} · ${t('allocation.rule.'+r.scope)}`:id;}
const limitName=(id:string)=>model.value?.source.projection.document?.objects.find(o=>o.id===id)?.label??id;
const head=()=>({expectedHeadRevisionId:workspace.value!.expectedHeadRevisionId,expectedPublishedRevisionId:workspace.value!.expectedPublishedRevisionId});
const context=()=>({...head(),expectedContextHash:model.value!.contextHash});
const validReason=computed(()=>reason.value.trim().length>=2&&reason.value.length<=2000&&!/[\u0000-\u001f\u007f]/u.test(reason.value));
function clearEditor():void{workspace.value=null;placements.value=[];saved.value='[]';analysis.value=null;review.value=null;historical.value=null;ack.value=false;reason.value='';query.value='';guestOffset.value=0;selectedGuest.value='';receipt.value=null;}
function clear():void{generation++;clearEditor();events.value=[];sessions.value=[];eventId.value='';sessionId.value='';pending.value=null;busy.value=false;error.value='';notice.value='';nextEvent.value=null;nextSession.value=null;}
function requestLeave():boolean{return !(dirty.value||reason.value||pending.value)||window.confirm(t(pending.value?'allocation.leaveUncertain':'allocation.leave'));}
defineExpose({requestLeave});
async function perform(operation:(s:Scope)=>Promise<void>):Promise<void>{
 if(busy.value)return;const s={org:props.organizationId,event:eventId.value,session:sessionId.value,generation:++generation};busy.value=true;error.value='';notice.value='';
 try{await operation(s);}catch(failure){if(!current(s))return;
  const message=failure instanceof ApiError?formatApiError(failure,t):t('allocation.failed');
  if(failure instanceof ApiError&&[401,403,404,410].includes(failure.status))clear();
  else if(failure instanceof ApiError&&failure.status>=400&&failure.status<500){pending.value=null;review.value=null;ack.value=false;analysis.value=null;}
  error.value=message;
 }finally{if(current(s))busy.value=false;}
}
async function loadEvents(offset=0):Promise<void>{if(frozen.value)return;await perform(async s=>{const r=await api.getManualAllocationEvents(s.org,offset);if(!current(s))return;events.value=r.data.events;eventOffset.value=offset;nextEvent.value=r.data.nextOffset;});}
async function chooseEvent(id:string):Promise<void>{if(frozen.value||!requestLeave())return;clearEditor();eventId.value=id;sessionId.value='';sessions.value=[];sessionOffset.value=0;nextSession.value=null;
 if(id)await loadSessions();
}
async function loadSessions(offset=0):Promise<void>{await perform(async s=>{const r=await api.getManualAllocationSessions(s.org,s.event,offset);if(!current(s))return;sessions.value=r.data.sessions;sessionOffset.value=offset;nextSession.value=r.data.nextOffset;});}
async function read(s:Scope,offset=0):Promise<void>{const r=await api.getManualAllocationWorkspace(s.org,s.event,s.session,offset);if(!current(s))return;
 workspace.value=r.data;historyOffset.value=offset;const plan=r.data.draft??r.data.published;
 placements.value=clone(plan?.analysis.assignments??[]);saved.value=JSON.stringify(placements.value);analysis.value=null;review.value=null;ack.value=false;historical.value=null;reason.value='';selectedGuest.value='';guestOffset.value=0;
}
async function chooseSession(id:string):Promise<void>{if(frozen.value||!requestLeave())return;clearEditor();sessionId.value=id;if(id)await perform(s=>read(s));}
async function refresh(offset=0):Promise<void>{if(frozen.value||!requestLeave())return;await perform(s=>read(s,offset));}
function place(id:string,target:string):void{if(frozen.value||!operational.value)return;
 placements.value=[...placements.value.filter(p=>p.participationId!==id),...(target?[{participationId:id,targetId:target}]:[])].sort((a,b)=>a.participationId.localeCompare(b.participationId));analysis.value=null;review.value=null;ack.value=false;
}
function pickObject(id:string):void{if(selectedGuest.value&&model.value?.targets.some(x=>x.targetId===id&&!x.blockedReason))place(selectedGuest.value,id);}
async function preview():Promise<void>{if(frozen.value||!model.value)return;const body={...context(),assignments:clone(placements.value)};await perform(async s=>{const r=await api.previewManualAllocation(s.org,s.event,s.session,body);if(current(s))analysis.value=r.data;});}
async function submit():Promise<void>{const recipe=pending.value;if(!recipe)return;await perform(async s=>{const r=await recipe.run(s);if(!current(s))return;
 receipt.value=r.data;pending.value=null;notice.value=t('allocation.recorded');await read(s);
 });}
function save():void{if(frozen.value||!validReason.value||!model.value)return;const body={...context(),assignments:clone(placements.value),reason:reason.value,commandId:crypto.randomUUID()},key=crypto.randomUUID();pending.value={run:s=>api.saveManualAllocation(s.org,s.event,s.session,body,key)};void submit();}
async function prepareReview():Promise<void>{if(frozen.value||dirty.value||!model.value||!workspace.value?.draft)return;const body=context();await perform(async s=>{const r=await api.reviewManualAllocation(s.org,s.event,s.session,body);if(!current(s))return;review.value=r.data;ack.value=false;await nextTick();if(current(s))reviewHeading.value?.focus();});}
function publish():void{if(frozen.value||!review.value||!ack.value||!model.value||dirty.value)return;
 if(!window.confirm(t('allocation.publishPrompt')))return;
 const body={...context(),commandId:crypto.randomUUID(),reviewId:review.value.reviewId,fingerprint:review.value.fingerprint,acknowledgedUnassignedIds:review.value.analysis.unassigned.map(g=>g.participationId),confirmed:true as const},key=crypto.randomUUID();
 pending.value={run:s=>api.publishManualAllocation(s.org,s.event,s.session,body,key)};void submit();
}
function changeState(kind:'discard'|'withdraw'):void{if(frozen.value||dirty.value||!validReason.value||!workspace.value||!window.confirm(t('allocation.'+kind+'Prompt')))return;
 const body={...head(),commandId:crypto.randomUUID(),reason:reason.value,confirmed:true as const},key=crypto.randomUUID();
 pending.value={run:s=>kind==='discard'?api.discardManualAllocation(s.org,s.event,s.session,body,key):api.withdrawManualAllocation(s.org,s.event,s.session,body,key)};void submit();
}
function changeLock(id:string):void{if(frozen.value||dirty.value||!validReason.value||!workspace.value?.published)return;
 const lock=lockMap.value.get(id),target=workspace.value.published.analysis.assignments.find(p=>p.participationId===id)?.targetId;
 if(!target||!window.confirm(t(lock?'allocation.unlockPrompt':'allocation.lockPrompt')))return;
 const body={...head(),commandId:crypto.randomUUID(),participationId:id,targetId:target,expectedLockId:lock?.lockId??null,reason:reason.value,confirmed:true as const},key=crypto.randomUUID();
 pending.value={run:s=>lock?api.unlockManualAllocation(s.org,s.event,s.session,body,key):api.lockManualAllocation(s.org,s.event,s.session,body,key)};void submit();
}
async function openHistory(id:string):Promise<void>{if(frozen.value)return;await perform(async s=>{const r=await api.getManualAllocationRevision(s.org,s.event,s.session,id);if(current(s))historical.value=r.data;});}
function stopRetry():void{if(busy.value||!pending.value||!window.confirm(t('allocation.stopPrompt')))return;pending.value=null;void refresh();}
function unload(event:BeforeUnloadEvent):void{if(dirty.value||pending.value||reason.value){event.preventDefault();event.returnValue='';}}
watch(query,()=>{guestOffset.value=0;});
watch(()=>props.organizationId,()=>{clear();void loadEvents();});
onMounted(()=>{window.addEventListener('beforeunload',unload);void loadEvents();});
onBeforeUnmount(()=>{active=false;clear();window.removeEventListener('beforeunload',unload);});
</script>

<template>
 <section class="allocation-workspace" :aria-label="t('allocation.title')" :aria-busy="busy">
  <h2>{{t('allocation.title')}}</h2><p>{{t('allocation.scope')}}</p>
  <p v-if="error" role="alert" class="error">{{error}}</p><p v-if="notice" role="status">{{notice}}</p>
  <div v-if="pending" class="card" role="status"><p>{{t('allocation.uncertain')}}</p><button :disabled="busy" @click="submit">{{t('allocation.retry')}}</button><button :disabled="busy" @click="stopRetry">{{t('allocation.stopRetry')}}</button></div>
  <div class="allocation-controls">
   <label>{{t('allocation.event')}}<select :aria-label="t('allocation.event')" :value="eventId" :disabled="frozen" @change="chooseEvent(($event.target as HTMLSelectElement).value)"><option value="">{{t('allocation.choose')}}</option><option v-for="e in events" :key="e.eventId" :value="e.eventId">{{e.title}}</option></select></label>
   <button :disabled="frozen||eventOffset===0" @click="loadEvents(Math.max(0,eventOffset-50))">{{t('allocation.previous')}}</button><button :disabled="frozen||nextEvent===null" @click="loadEvents(nextEvent!)">{{t('allocation.next')}}</button>
   <label v-if="eventId">{{t('allocation.session')}}<select :aria-label="t('allocation.session')" :value="sessionId" :disabled="frozen" @change="chooseSession(($event.target as HTMLSelectElement).value)"><option value="">{{t('allocation.choose')}}</option><option v-for="s in sessions" :key="s.sessionId" :value="s.sessionId">{{s.title}}</option></select></label>
   <template v-if="eventId"><button :disabled="frozen||sessionOffset===0" @click="loadSessions(Math.max(0,sessionOffset-50))">{{t('allocation.previous')}}</button><button :disabled="frozen||nextSession===null" @click="loadSessions(nextSession!)">{{t('allocation.next')}}</button></template>
   <button v-if="sessionId" :disabled="frozen" @click="refresh()">{{t('allocation.refresh')}}</button>
  </div>
  <p v-if="!events.length&&!busy">{{t('allocation.noEvents')}}</p>
  <template v-if="workspace">
   <p v-if="workspace.blockedReason||model?.operationalBlock" role="status">{{t('allocation.blocked')}} {{t('allocation.blocks.'+(workspace.blockedReason??model?.operationalBlock))}}</p>
   <template v-if="model">
    <h3>{{model.eventTitle}} · {{model.sessionTitle}}</h3><p>{{date(model.startsAt)}} — {{date(model.endsAt)}} · {{model.timezoneName}}</p>
    <p>{{model.source.spaceName}} · {{t('eventPlan.'+model.source.allocationMode)}} · {{t('allocation.capacity')}}: {{model.source.projection.capacity.overallCapacity}}</p>
    <p v-if="!operational" role="status">{{t('allocation.cleanupOnly')}}</p>
    <p>{{t('allocation.currentState',{draft:workspace.draft?.revisionNumber??'—',published:workspace.published?.revisionNumber??'—'})}}</p>
    <p v-if="dirty" role="status">{{t('allocation.unsaved')}}</p>
    <NativePlanEditor v-if="model.source.projection.document" :key="model.source.approvalId" :model-value="model.source.projection.document" :disabled="frozen" readonly preview-only @select-object="pickObject" />
    <p v-else>{{t('eventPlan.noGeometry')}}</p><p>{{t('allocation.mapHelp')}}</p>
    <label>{{t('allocation.search')}}<input v-model="query" type="search" :disabled="frozen"></label>
    <p>{{t('allocation.showing',{count:filtered.length,placed:placements.length})}}</p>
    <div class="allocation-guests">
     <article v-for="g in page" :key="g.participationId" class="card">
      <h4>{{g.displayName}} <small>{{g.participationCode}}</small></h4><p>{{t('allocation.statuses.'+g.status)}}</p><p v-if="g.groupIds.length">{{g.groupIds.map(groupName).join(' · ')}}</p>
      <label>{{t('allocation.target')}}<select :aria-label="t('allocation.target')" :value="placementMap.get(g.participationId)??''" :disabled="frozen||!operational||!!lockMap.get(g.participationId)" @change="place(g.participationId,($event.target as HTMLSelectElement).value)"><option value="">{{t('allocation.unassigned')}}</option><option v-for="target in model.targets" :key="target.targetId" :value="target.targetId" :disabled="!!target.blockedReason||g.status!=='eligible'">{{target.label}} {{target.number}} · {{target.capacity}}{{target.blockedReason?' · '+t('allocation.capacityAncestry'):''}}</option></select></label>
      <button :disabled="frozen||!operational||g.status!=='eligible'||!!lockMap.get(g.participationId)" :aria-pressed="selectedGuest===g.participationId" @click="selectedGuest=selectedGuest===g.participationId?'':g.participationId">{{t('allocation.selectForMap')}}</button>
      <p v-if="lockMap.get(g.participationId)">{{t('allocation.locked')}}: {{lockMap.get(g.participationId)!.reason}} · {{lockMap.get(g.participationId)!.lockedByName}}</p>
      <button v-if="workspace.published?.analysis.assignments.some(p=>p.participationId===g.participationId)" :disabled="frozen||dirty||!validReason||(!operational&&!lockMap.has(g.participationId))" @click="changeLock(g.participationId)">{{t(lockMap.has(g.participationId)?'allocation.unlock':'allocation.lock')}}</button>
     </article>
    </div>
    <div class="allocation-controls"><button :disabled="frozen||guestOffset===0" @click="guestOffset=Math.max(0,guestOffset-50)">{{t('allocation.previous')}}</button><button :disabled="frozen||guestOffset+50>=filtered.length" @click="guestOffset+=50">{{t('allocation.next')}}</button></div>
    <details><summary>{{t('allocation.constraints')}}</summary><ul><li v-for="target in model.targets" :key="target.targetId">{{target.label}} · {{target.capacity}} · {{t('allocation.countedIn')}}: {{target.countingLimitIds.map(id=>model!.source.projection.document?.objects.find(o=>o.id===id)?.label??id).join(' → ')}} <strong v-if="target.blockedReason">{{t('allocation.capacityAncestry')}}</strong></li></ul><ul><li v-for="r in model.rules" :key="r.ruleId">{{model.groups.find(g=>g.groupId===r.firstGroupId)?.label}} / {{model.groups.find(g=>g.groupId===r.secondGroupId)?.label}} · {{t('allocation.rule.'+r.priority)}} · {{t('allocation.rule.'+r.condition)}} · {{t('allocation.rule.'+r.scope)}}</li></ul></details>
    <div class="allocation-controls"><button :disabled="frozen||!operational" @click="preview">{{t('allocation.check')}}</button><button :disabled="frozen||!operational||!validReason" @click="save">{{t('allocation.save')}}</button><button :disabled="frozen||dirty||!workspace.draft||!operational" @click="prepareReview">{{t('allocation.review')}}</button></div>
   </template>
   <label>{{t('allocation.reason')}}<input v-model="reason" maxlength="2000" :disabled="frozen" :placeholder="t('allocation.reasonHelp')"></label>
   <div v-if="analysis" class="card" role="status"><h3>{{t('allocation.diagnostics')}}</h3><p>{{t('allocation.usage',{count:analysis.usage.overall.count,capacity:analysis.usage.overall.capacity,unassigned:analysis.unassigned.length})}}</p><p>{{t(analysis.valid?'allocation.valid':'allocation.invalid')}}</p><details><summary>{{t('allocation.limitUsage')}}</summary><ul><li v-for="limit in analysis.usage.limits" :key="limit.objectId">{{limitName(limit.objectId)}}: {{limit.count}} / {{limit.capacity}}</li></ul></details><details><summary>{{t('allocation.unassignedCount',{count:analysis.unassigned.length})}}</summary><ul><li v-for="g in analysis.unassigned" :key="g.participationId">{{g.displayName}} · {{g.participationCode}}</li></ul></details><ul><li v-for="(issue,i) in analysis.issues" :key="i">{{t('allocation.issue.'+issue.code)}} <span v-if="issue.ruleId">· {{ruleDescription(issue.ruleId)}}</span><span v-if="issue.groupId">· {{groupName(issue.groupId)}}</span><span v-if="issue.participationId">· {{guestName(issue.participationId)}}</span><span v-if="issue.targetId">· {{targetName(issue.targetId)}}</span><span v-if="issue.limitId">· {{model?.source.projection.document?.objects.find(o=>o.id===issue.limitId)?.label}}</span> · {{t('allocation.rule.'+(issue.severity==='error'?'required':'preferred'))}}</li></ul></div>
   <section v-if="review" class="card" :aria-label="t('allocation.review')"><h3 ref="reviewHeading" tabindex="-1">{{t('allocation.review')}}</h3><p>{{t('allocation.exactReview')}}</p><p>{{date(review.reviewedAt)}}</p><details><summary>{{t('allocation.beforeAfter')}}</summary><ul><li v-for="g in model?.roster" :key="g.participationId">{{g.displayName}}: {{targetName(review.before.find(p=>p.participationId===g.participationId)?.targetId)}} → {{targetName(review.after.find(p=>p.participationId===g.participationId)?.targetId)}}</li></ul></details><p>{{t('allocation.unassignedCount',{count:review.analysis.unassigned.length})}}</p><ul><li v-for="g in review.analysis.unassigned" :key="g.participationId">{{g.displayName}} · {{g.participationCode}}</li></ul><ul><li v-for="(issue,i) in review.analysis.issues" :key="i">{{t('allocation.issue.'+issue.code)}} <span v-if="issue.ruleId">· {{ruleDescription(issue.ruleId)}}</span><span v-if="issue.groupId">· {{groupName(issue.groupId)}}</span></li></ul><label class="check"><input v-model="ack" type="checkbox" :disabled="frozen">{{t('allocation.ack',{count:review.analysis.unassigned.length})}}</label><button :disabled="frozen||!ack||dirty" @click="publish">{{t('allocation.publish')}}</button></section>
   <div class="allocation-controls"><button v-if="workspace.draft" :disabled="frozen||dirty||!validReason" @click="changeState('discard')">{{t('allocation.discard')}}</button><button v-if="workspace.published" :disabled="frozen||dirty||!validReason||!!workspace.draft||!!model?.locks.length" @click="changeState('withdraw')">{{t('allocation.withdraw')}}</button></div>
   <p>{{t('allocation.withdrawHelp')}}</p>
   <p v-if="receipt" role="status">{{t('allocation.receipt')}}: {{receipt.commandId}} · {{receipt.recordedByName}} · {{date(receipt.recordedAt)}}</p>
   <h3>{{t('allocation.history')}}</h3><ul><li v-for="h in workspace.history" :key="h.revisionId"><button :disabled="frozen" @click="openHistory(h.revisionId)">{{t('allocation.version',{number:h.revisionNumber})}} · {{t('allocation.states.'+h.state)}} · {{h.recordedByName}} · {{date(h.recordedAt)}}</button></li></ul><div class="allocation-controls"><button :disabled="frozen||historyOffset===0" @click="refresh(Math.max(0,historyOffset-50))">{{t('allocation.previous')}}</button><button :disabled="frozen||workspace.nextOffset===null" @click="refresh(workspace.nextOffset!)">{{t('allocation.next')}}</button></div>
   <section v-if="historical" class="card"><h3>{{t('allocation.version',{number:historical.revisionNumber})}}</h3><p>{{t('allocation.historyHelp')}}</p><NativePlanEditor v-if="historical.modelSnapshot.source.projection.document" :key="historical.revisionId" :model-value="historical.modelSnapshot.source.projection.document" :disabled="frozen" readonly preview-only /><p>{{t('allocation.unassignedCount',{count:historical.analysis.unassigned.length})}}</p><ul><li v-for="g in historical.modelSnapshot.roster" :key="g.participationId">{{g.displayName}} · {{targetName(historical.analysis.assignments.find(p=>p.participationId===g.participationId)?.targetId,historical.modelSnapshot)}}</li></ul><ul><li v-for="(change,i) in historical.changes" :key="i">{{t('allocation.actions.'+change.action.replaceAll('.','_'))}} · {{change.recordedByName}} · {{date(change.recordedAt)}} <span v-if="change.reason">· {{change.reason}}</span></li></ul></section>
  </template>
 </section>
</template>

<style scoped>
.allocation-workspace{display:grid;gap:1rem;min-width:0}.allocation-controls{display:flex;flex-wrap:wrap;gap:.6rem;align-items:end}.allocation-workspace label{display:grid;gap:.3rem;min-width:0}.allocation-workspace label.check{display:flex;align-items:start}.allocation-workspace select,.allocation-workspace input{max-width:100%;min-width:0}.allocation-guests{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr));gap:.75rem}.allocation-workspace .card{padding:1rem;border:1px solid #cbd5e1;border-radius:.5rem;overflow-wrap:anywhere}.allocation-workspace button{white-space:normal;max-width:100%;padding:.5rem .75rem}.allocation-workspace ul{padding-left:1.3rem;overflow-wrap:anywhere}.allocation-workspace h4{margin:.2rem 0}.error{color:#991b1b}small{display:block;font-weight:normal}
</style>
