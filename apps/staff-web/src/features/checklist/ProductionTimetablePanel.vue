<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError} from '../../api';
import {formatDateTime} from '../../i18n/format';
import {sessionLocalTime} from '../../local-date-time';
import EventLocalDateTime from '../events/EventLocalDateTime.vue';
import {timetableEn as baseEn,timetableBs as baseBs} from './timetable-messages';
import {dependencyEn,dependencyBs} from './dependency-messages';
import ProductionDependencyEditor from './ProductionDependencyEditor.vue';
import {normalizePlanInstant,planInstantMicroseconds,formatPlanInstant} from './production-plan-time';
import {en as taskEn,bs as taskBs} from './messages';
import type {ChecklistStatus} from '../../../../../packages/contracts/event-checklist.js';
import type {TimetableReceipt,TimetableWindow} from '../../../../../packages/contracts/production-timetable.js';
import type {ProductionPlanCommand,ProductionPlanContext,ProductionDependencyDocument,ProductionPlanPreview} from '../../../../../packages/contracts/production-dependencies.js';
const en=baseEn,bs=baseBs;
const props=defineProps<{organizationId:string;eventId:string;disabled:boolean}>();
const emit=defineEmits<{busy:[boolean]}>();
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?bs:en),dependencyText=computed(()=>locale.value==='bs-BA'?dependencyBs:dependencyEn);
const taskMessages=computed(()=>locale.value==='bs-BA'?taskBs:taskEn);
const status=(value:string)=>Object.hasOwn(taskMessages.value,value)?taskMessages.value[value as ChecklistStatus]:value;
const context=ref<ProductionPlanContext|null>(null),busy=ref(false),error=ref<keyof typeof en|''>(''),receipt=ref<TimetableReceipt|null>(null);
const dependencyPreparing=ref(false);
const expanded=ref(false),reason=ref(''),unplannedAck=ref(false),confirmReview=ref(false),confirmPublish=ref(false),chosen=ref('');
type WindowEditor=TimetableWindow&{label:string;localStart:string;localEnd:string;originalStart:string;originalEnd:string};
const dependencyDocument=ref<ProductionDependencyDocument>({schemaVersion:1,links:[]}),previewResult=ref<{signature:string;value:ProductionPlanPreview}|null>(null);
const windows=ref<WindowEditor[]>([]),saved=ref(JSON.stringify({windows:[],dependencyDocument:{schemaVersion:1,links:[]}})),taskOffset=ref(0),historyOffset=ref(0);
const pending=ref<{body:ProductionPlanCommand;key:string}|null>(null),feedback=ref<HTMLElement|null>(null),form=ref<HTMLFormElement|null>(null);
const allowed=computed(()=>context.value?.canManage?context.value:null);
const timezone=computed(()=>allowed.value?.revision?.timezone??allowed.value?.currentSource.context.timezone??'UTC');
const signature=()=>JSON.stringify({windows:windows.value.map(w=>({taskId:w.taskId,startsAt:normalizePlanInstant(w.startsAt),endsAt:normalizePlanInstant(w.endsAt)})),dependencyDocument:dependencyDocument.value});
const windowsChanged=computed(()=>signature()!==saved.value);
const dirty=computed(()=>dependencyPreparing.value||windowsChanged.value||!!reason.value||unplannedAck.value||confirmReview.value||confirmPublish.value||!!pending.value);
const blocked=computed(()=>busy.value||props.disabled||!!pending.value);
const editable=computed(()=>allowed.value&&!['cancelled','archived'].includes(allowed.value.eventStatus));
const latest=computed(()=>allowed.value&&(!allowed.value.revision||allowed.value.revision.version===allowed.value.headVersion));
let generation=0,alive=true;
const scope=()=>({generation,org:props.organizationId,event:props.eventId});
const current=(s:ReturnType<typeof scope>)=>alive&&generation===s.generation&&props.organizationId===s.org&&props.eventId===s.event;
const date=(s:string|null,zone=timezone.value)=>s?formatDateTime(s,locale.value,{timeZone:zone}):m.value.none;
function clearPreparation(){dependencyPreparing.value=false;previewResult.value=null;dependencyDocument.value={schemaVersion:1,links:[]};windows.value=[];saved.value=signature();reason.value='';unplannedAck.value=false;confirmReview.value=false;confirmPublish.value=false;chosen.value='';}
function clearPrivateView(){generation++;context.value=null;pending.value=null;receipt.value=null;busy.value=false;expanded.value=false;clearPreparation();emit('busy',false);}
function requestLeave(){return !dirty.value||window.confirm(pending.value?m.value.leavePending:m.value.leave);}
defineExpose({clearPrivateView,requestLeave});
// Read-only capability/context loading must not disable canonical task work.
// A consequential submission (including an uncertain reply) still owns the
// parent interaction boundary until its exact original receipt is recovered.
watch(pending,()=>emit('busy',!!pending.value));
async function focus(){await nextTick();feedback.value?.focus();}
async function failed(e:unknown,s:ReturnType<typeof scope>,write=false){if(!current(s))return;
 if(e instanceof ApiError&&[401,403,404].includes(e.status)){clearPrivateView();error.value='access';}
 else if(e instanceof ApiError&&e.status===409&&e.code==='PRODUCTION_APPROVAL_CHANGED'){pending.value=null;context.value=null;clearPreparation();error.value='approvalRequired';}
 else if(e instanceof ApiError&&e.status===409){pending.value=null;context.value=null;clearPreparation();error.value='conflict';}
 else if(e instanceof ApiError&&[400,422].includes(e.status)){pending.value=null;confirmReview.value=false;confirmPublish.value=false;error.value='validation';}
 else error.value=write?'uncertain':'failed';await focus();
}
function fill(){const value=allowed.value,revision=value?.revision;windows.value=(revision?.windows??[]).map(w=>({...w,
 label:revision?.source.placedTasks.find(t=>t.taskId===w.taskId)?.label??w.taskId,
 localStart:sessionLocalTime(w.startsAt,timezone.value),localEnd:sessionLocalTime(w.endsAt,timezone.value),
 originalStart:w.startsAt,originalEnd:w.endsAt}));dependencyDocument.value={schemaVersion:1,links:(value?.dependencyDocument.links??[]).map(l=>({...l}))};saved.value=signature();}
async function load(version:number|null=null,to=0,ho=0,afterCommand=false){
 if(!afterCommand&&!requestLeave())return;generation++;const s=scope();clearPreparation();pending.value=null;context.value=null;error.value='';if(!afterCommand)receipt.value=null;busy.value=true;
 try{const value=(await api.getProductionPlan(s.org,s.event,version,to,ho)).data;if(!current(s))return;context.value=value;taskOffset.value=to;historyOffset.value=ho;fill();}
 catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
function add(){if(blocked.value||!chosen.value||!allowed.value||windows.value.length>=200||windows.value.some(w=>w.taskId===chosen.value))return;
 const task=allowed.value.tasks.find(t=>t.taskId===chosen.value);if(!task)return;
 windows.value.push({taskId:task.taskId,label:task.label,startsAt:'',endsAt:'',localStart:'',localEnd:'',originalStart:'',originalEnd:''});chosen.value='';confirmReview.value=false;confirmPublish.value=false;
}
const ordered=computed(()=>[...windows.value].sort((a,b)=>a.startsAt.localeCompare(b.startsAt)||a.taskId.localeCompare(b.taskId)));
const windowDate=(value:string)=>formatPlanInstant(value,locale.value,timezone.value);
function outside(w:TimetableWindow){const schedule=allowed.value?.currentSource.context.schedule,start=planInstantMicroseconds(w.startsAt),end=planInstantMicroseconds(w.endsAt),scheduleStart=planInstantMicroseconds(schedule?.startsAt??''),scheduleEnd=planInstantMicroseconds(schedule?.endsAt??'');
 return start!==null&&scheduleStart!==null&&start<scheduleStart||end!==null&&scheduleEnd!==null&&end>scheduleEnd;
}
const analysis=computed(()=>previewResult.value?.signature===signature()?previewResult.value.value.analysis:!windowsChanged.value?allowed.value?.analysis??null:null);
const canApply=computed(()=>!!previewResult.value&&previewResult.value.signature===signature()&&previewResult.value.value.analysis.acyclic&&previewResult.value.value.analysis.advisoryChanges.length>0);
watch(signature,()=>{previewResult.value=null;confirmReview.value=false;confirmPublish.value=false;});
async function preview(){if(blocked.value||dependencyPreparing.value||!editable.value||!latest.value||!allowed.value)return;const s=scope(),submitted=signature();busy.value=true;error.value='';
 try{const value=(await api.previewProductionPlan(s.org,s.event,{expectedVersion:allowed.value.headVersion,windows:windows.value.map(w=>({taskId:w.taskId,startsAt:w.startsAt,endsAt:w.endsAt})),dependencyDocument:JSON.parse(JSON.stringify(dependencyDocument.value)) as ProductionDependencyDocument})).data;
  if(!current(s)||signature()!==submitted)return;previewResult.value={signature:submitted,value};await focus();
 }catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
function applyAdvice(){if(blocked.value||!canApply.value||!previewResult.value)return;const changes=previewResult.value.value.analysis.advisoryChanges;
 windows.value=windows.value.map(w=>{const advice=changes.find(c=>c.taskId===w.taskId);return advice?{...w,startsAt:advice.suggestedStartsAt,endsAt:advice.suggestedEndsAt,originalStart:advice.suggestedStartsAt,originalEnd:advice.suggestedEndsAt,localStart:sessionLocalTime(advice.suggestedStartsAt,timezone.value),localEnd:sessionLocalTime(advice.suggestedEndsAt,timezone.value)}:w;});previewResult.value=null;
}
async function submit(action:'save'|'review'|'publish'){
 if(blocked.value||dependencyPreparing.value||!editable.value||!latest.value||!allowed.value||!form.value?.reportValidity())return;
 if(action==='save'&&windows.value.some(w=>!w.startsAt||!w.endsAt||Date.parse(w.endsAt)<Date.parse(w.startsAt))){error.value='validation';await focus();return;}
 const expectedVersion=allowed.value.headVersion,base={expectedVersion,reason:reason.value},commandId=crypto.randomUUID();let body:ProductionPlanCommand;
 if(action==='save')body={commandId,action,input:{...base,dependencyDocument:JSON.parse(JSON.stringify(dependencyDocument.value)) as ProductionDependencyDocument,windows:windows.value.map(w=>({taskId:w.taskId,startsAt:w.startsAt,endsAt:w.endsAt}))}};
 else if(action==='review'){
  if(windowsChanged.value||!confirmReview.value||allowed.value.planningFormat!==2||!analysis.value?.feasible)return;
  body={commandId,action,input:{...base,reviewFingerprint:allowed.value.reviewFingerprint,acknowledgedUnplanned:unplannedAck.value}};
 }else{
  if(windowsChanged.value||!confirmPublish.value||!allowed.value.revision||allowed.value.planningFormat!==2||!analysis.value?.feasible)return;
  body={commandId,action,input:{...base,sourceFingerprint:allowed.value.revision.sourceFingerprint}};
 }
 pending.value={body,key:crypto.randomUUID()};await retry();
}
async function retry(){if(busy.value||!pending.value)return;const request=pending.value,s=scope();busy.value=true;error.value='';
 try{const value=(await api.executeProductionPlan(s.org,s.event,request.body,request.key)).data;if(!current(s))return;pending.value=null;receipt.value=value;await load(null,0,0,true);await focus();}
 catch(e){await failed(e,s,true);}finally{if(current(s))busy.value=false;}
}
function toggle(){if(blocked.value||!requestLeave())return;expanded.value=!expanded.value;}
const beforeUnload=(e:BeforeUnloadEvent)=>{if(dirty.value){e.preventDefault();e.returnValue='';}};
onMounted(()=>{window.addEventListener('beforeunload',beforeUnload);void load();});
onBeforeUnmount(()=>{alive=false;clearPrivateView();window.removeEventListener('beforeunload',beforeUnload);});
</script>
<template>
 <section v-if="allowed||error||busy" class="timetable" :aria-busy="busy" data-timetable>
  <h3>{{m.title}}</h3>
  <div ref="feedback" tabindex="-1" aria-live="polite"><p v-if="error" role="alert">{{m[error]}}</p><p v-if="receipt" role="status" data-timetable-receipt>{{m.saved}} {{m.version}} {{receipt.version}} · {{m[receipt.stage]}} · {{receipt.recordedByName}} · {{date(receipt.recordedAt)}}</p></div>
  <p v-if="busy">{{m.loading}}</p><button v-if="pending&&!busy" class="button button-primary" @click="retry">{{m.retry}}</button>
  <button class="button button-quiet" :disabled="blocked" @click="load()">{{m.refresh}}</button>
  <button v-if="allowed" class="button button-quiet" :disabled="blocked" :aria-expanded="expanded" @click="toggle">{{m.timeline}}</button>
  <template v-if="allowed&&expanded">
   <p>{{m.intro}}</p><p>{{m.noAutomatic}}</p>
   <p>{{m.latest}}: {{allowed.headVersion}} · {{m.published}}: {{allowed.publishedVersion??m.none}}</p>
   <p v-if="!editable">{{m.closed}}</p><p v-if="!allowed.revision">{{m.empty}}</p>
   <p v-if="allowed.sourceChanged" role="status">{{m.sourceChanged}}</p><p v-if="allowed.currentSource.inventoryLimited" role="alert">{{m.limited}}</p>
   <p v-if="allowed.currentSource.invalidPlacedCount" role="alert">{{m.invalid}}</p>
   <template v-if="allowed.revision"><h4>{{m.version}} {{allowed.revision.version}} · {{m[allowed.revision.stage]}} <span v-if="allowed.revision.superseded">({{m.superseded}})</span></h4>
    <p>{{allowed.revision.recordedByName}} · {{date(allowed.revision.recordedAt)}} · {{allowed.revision.reason}}</p></template>
   <p>{{m.timezone}}: {{timezone}}</p><p v-if="allowed.planningFormat===1">{{dependencyText.legacy}}</p><p v-if="allowed.analysisUnavailable" role="status">{{dependencyText.analysisUnavailable}}</p>
   <ol class="planned-timeline" data-timetable-timeline><li v-for="w in ordered" :key="w.taskId"><strong>{{w.label}}</strong><p>{{windowDate(w.startsAt)}} — {{windowDate(w.endsAt)}}</p>
    <span v-if="w.startsAt&&normalizePlanInstant(w.startsAt)===normalizePlanInstant(w.endsAt)">{{m.milestone}}</span><span v-if="outside(w)"> · {{m.outside}}</span></li></ol>
   <details><summary>{{m.sources}}</summary><p>{{m.sourceHelp}}</p>
    <section v-for="(source,index) in [allowed.revision?.source,allowed.currentSource]" :key="index"><template v-if="source">
     <h4>{{index===0?m.recorded:m.current}}</h4><p>{{m.schedule}}: {{date(source.context.schedule?.startsAt??null,source.context.timezone)}} — {{date(source.context.schedule?.endsAt??null,source.context.timezone)}} · {{source.context.timezone}} · {{m.version}} {{source.context.scheduleRevision}}</p>
     <h5>{{m.sessions}}</h5><ul><li v-for="s in source.context.sessions" :key="s.id">{{s.title}} · {{date(s.startsAt,s.timezone)}} — {{date(s.endsAt,s.timezone)}} · {{s.timezone}} · {{s.cancelled}}</li></ul>
     <h5>{{m.bookings}}</h5><ul><li v-for="b in source.context.bookingReferences" :key="b.id">{{b.bookingId}} · {{b.kind}} · {{b.status}}</li></ul>
     <h5>{{m.spatial}}</h5><ul><li v-for="b in source.context.spatialReferences" :key="b.bindingId">{{b.sessionId}} · {{b.snapshotId}} · {{b.objectId}} · {{b.sourceHash}}</li></ul>
     <h5>{{m.native}}</h5><ul><li v-for="n in source.context.nativeReferences" :key="n.id">{{n.id}} · {{m.version}} {{n.version}} · {{n.sourceRevisionId}} · {{n.capacityConfirmationId}} · {{n.sealed}} / {{n.withdrawn}}</li></ul>
    </template></section>
   </details>
   <h4>{{m.unplanned}}: {{allowed.currentSource.unplannedCount}}</h4><p v-if="allowed.currentSource.hasOtherResponsibilities">{{m.other}}</p>
   <ul><li v-for="t in allowed.tasks.filter(t=>!t.planned)" :key="t.taskId"><strong>{{t.label}}</strong> · {{t.assigneeName??m.notAssigned}} · {{status(t.status)}} </li></ul>
   <nav><button v-if="taskOffset>0" class="button button-quiet" :disabled="blocked" @click="load(allowed.revision?.version??null,Math.max(0,taskOffset-50),historyOffset)">{{m.previous}}</button><button v-if="allowed.taskNextOffset!==null" class="button button-quiet" :disabled="blocked" @click="load(allowed.revision?.version??null,allowed.taskNextOffset,historyOffset)">{{m.next}}</button></nav>
   <form v-if="editable&&latest" ref="form" @submit.prevent="submit('save')">
    <div v-for="(w,index) in windows" :key="w.taskId" class="window-editor"><h4>{{w.label}}</h4>
     <EventLocalDateTime v-model="w.localStart" v-model:instant="w.startsAt" :label="m.start" :time-zone="timezone" :recorded-instant="w.originalStart||null" required :disabled="blocked"/>
     <EventLocalDateTime v-model="w.localEnd" v-model:instant="w.endsAt" :label="m.end" :time-zone="timezone" :recorded-instant="w.originalEnd||null" required :disabled="blocked"/>
     <button type="button" class="button button-quiet" :disabled="blocked" @click="windows.splice(index,1)">{{m.remove}} — {{w.label}}</button>
    </div>
    <p>{{m.removeHelp}}</p><label>{{m.task}}<select v-model="chosen" :aria-label="m.task" :disabled="blocked||windows.length>=200"><option value="">{{m.choose}}</option><option v-for="t in allowed.tasks.filter(t=>!windows.some(w=>w.taskId===t.taskId))" :key="t.taskId" :value="t.taskId">{{t.label}}</option></select></label>
    <button type="button" class="button button-quiet" :disabled="blocked||!chosen||windows.length>=200" @click="add">{{m.add}}</button>
    <ProductionDependencyEditor v-model="dependencyDocument" :tasks="windows" :analysis="analysis" :can-apply="canApply" :editable="true" :disabled="blocked" :timezone="timezone" @preview="preview" @apply="applyAdvice" @preparing="dependencyPreparing=$event"/>
    <label>{{m.reason}}<input v-model="reason" required minlength="2" maxlength="2000" :disabled="blocked"></label>
    <p v-if="dependencyPreparing">{{dependencyText.partialLink}}</p><button class="button button-primary" type="submit" :disabled="blocked||dependencyPreparing||allowed.currentSource.inventoryLimited">{{m.save}}</button>
    <p v-if="windowsChanged">{{m.changedDraft}}</p>
    <template v-if="allowed.revision?.stage==='draft'&&!windowsChanged&&allowed.planningFormat===2">
     <p v-if="!windows.length">{{m.emptyWindows}}</p>
     <label v-if="allowed.currentSource.unplannedCount>0" class="check"><input v-model="unplannedAck" type="checkbox" :disabled="blocked">{{m.acknowledge}}</label>
     <label class="check"><input v-model="confirmReview" type="checkbox" :disabled="blocked">{{m.confirmReview}}</label>
     <button type="button" class="button button-primary" :disabled="blocked||!confirmReview||!analysis?.feasible||!windows.length||allowed.currentSource.invalidPlacedCount>0||allowed.currentSource.inventoryLimited||(allowed.currentSource.unplannedCount>0&&!unplannedAck)" @click="submit('review')">{{m.review}}</button>
    </template>
    <template v-if="allowed.revision?.stage==='reviewed'&&!windowsChanged&&allowed.planningFormat===2">
     <label class="check"><input v-model="confirmPublish" type="checkbox" :disabled="blocked">{{m.confirmPublish}}</label>
     <button type="button" class="button button-primary" :disabled="blocked||!confirmPublish||!analysis?.feasible||allowed.sourceChanged||allowed.currentSource.inventoryLimited" @click="submit('publish')">{{m.publish}}</button>
    </template>
   </form>
   <ProductionDependencyEditor v-if="!editable||!latest" v-model="dependencyDocument" :tasks="windows" :analysis="analysis" :can-apply="false" :editable="false" :disabled="true" :timezone="timezone"/>
   <h4>{{m.history}}</h4><ol><li v-for="h in allowed.history" :key="h.version"><button class="button button-quiet" :disabled="blocked" @click="load(h.version,0,historyOffset)">{{m.version}} {{h.version}} · {{m[h.stage]}} <span v-if="h.superseded">({{m.superseded}})</span></button><p>{{h.recordedByName}} · {{date(h.recordedAt)}} · {{h.reason}}</p></li></ol>
   <nav><button v-if="historyOffset>0" class="button button-quiet" :disabled="blocked" @click="load(allowed.revision?.version??null,taskOffset,Math.max(0,historyOffset-20))">{{m.previous}}</button><button v-if="allowed.historyNextOffset!==null" class="button button-quiet" :disabled="blocked" @click="load(allowed.revision?.version??null,taskOffset,allowed.historyNextOffset)">{{m.next}}</button><button class="button button-quiet" :disabled="blocked" @click="load()">{{m.latest}}</button></nav>
  </template>
 </section>
</template>
<style scoped>
.timetable{display:grid;gap:.7rem;min-width:0;border:1px solid #b7c8c1;border-radius:.6rem;padding:1rem;overflow-wrap:anywhere}.planned-timeline{list-style:none;padding:0}.planned-timeline li{border-inline-start:3px solid var(--accent);padding:.6rem 1rem;margin:.5rem 0}.window-editor,form{display:grid;gap:.7rem;min-width:0}.window-editor{border:1px solid #b7c8c1;padding:.8rem;border-radius:.5rem}label{display:grid;gap:.35rem}input,select,button{font:inherit;min-height:2.6rem;max-width:100%;box-sizing:border-box}input,select{padding:.45rem;width:100%}.check{display:flex;gap:.6rem;align-items:start}.check input{width:auto;flex:none;min-height:1.3rem;margin-top:.2rem}button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}button:disabled{opacity:.6}nav{display:flex;flex-wrap:wrap;gap:.5rem}[role=alert]{padding:.7rem;border:1px solid #a66a12}details section{border-inline-start:2px solid #b7c8c1;padding-inline-start:.7rem}@media(max-width:600px){.timetable{padding:.6rem}ol,ul{padding-inline-start:1.3rem}}
</style>
