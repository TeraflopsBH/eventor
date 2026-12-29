<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError} from '../../api';
import {formatPlanInstant} from './production-plan-time';
import {cueEn,cueBs} from './cue-messages';
import type {RunSheetContext,RunSheetCommand,ProductionCue,CueKind,CueActualHistory,ProductionCueReceipt} from '../../../../../packages/contracts/production-cues.js';
const props=defineProps<{organizationId:string;eventId:string;disabled:boolean}>(),emit=defineEmits<{busy:[boolean]}>();
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?cueBs:cueEn);
const context=ref<RunSheetContext|null>(null),expanded=ref(false),busy=ref(false),error=ref<keyof typeof cueEn|''>(''),notice=ref(false);
const prepareCurrent=ref(false);
const cues=ref<ProductionCue[]>([]),saved=ref('[]'),chosen=ref(''),reason=ref(''),reviewAck=ref(false),publishAck=ref(false),actualAck=ref(false);
const pending=ref<{body:RunSheetCommand;key:string}|null>(null),receipt=ref<ProductionCueReceipt|null>(null),history=ref<CueActualHistory|null>(null),historyTask=ref(''),offset=ref(0);
const form=ref<HTMLFormElement|null>(null),feedback=ref<HTMLElement|null>(null),now=ref(Date.now()),receivedAt=ref(0),roundTrip=ref(0),clockOffset=ref(0);
const allowed=computed(()=>context.value?.canManage?context.value:null),revision=computed(()=>allowed.value?.revision??null);
const latest=computed(()=>!revision.value||revision.value.version===allowed.value?.headVersion),changed=computed(()=>JSON.stringify(cues.value)!==saved.value);
const dirty=computed(()=>prepareCurrent.value||changed.value||!!chosen.value||!!reason.value||reviewAck.value||publishAck.value||actualAck.value||!!pending.value);
const blocked=computed(()=>busy.value||props.disabled||!!pending.value),editable=computed(()=>!!allowed.value&&allowed.value.currentSourceValid&&!['cancelled','archived'].includes(allowed.value.eventStatus));
const source=computed(()=>prepareCurrent.value?allowed.value?.currentTimetable??null:revision.value?.source??allowed.value?.currentTimetable??null),timezone=computed(()=>source.value?.source.context.timezone??'UTC');
const date=(value:string|null)=>formatPlanInstant(value,locale.value,timezone.value);
const task=(id:string)=>source.value?.source.placedTasks.find(t=>t.taskId===id);
const windowFor=(id:string)=>source.value?.windows.find(w=>w.taskId===id);
const actual=(id:string)=>allowed.value?.actuals.find(a=>a.taskId===id);
const status=(id:string)=>actual(id)?.status??'pending';
const canActual=computed(()=>editable.value&&!!revision.value&&revision.value.stage==='published'&&revision.value.version===allowed.value?.publishedVersion&&!allowed.value.sourceChanged&&!changed.value&&!chosen.value&&!prepareCurrent.value);
const degraded=computed(()=>!receivedAt.value||now.value-receivedAt.value>60000||Math.abs(clockOffset.value)>5000||roundTrip.value>2000);
const number=(v:number)=>new Intl.NumberFormat(locale.value,{maximumFractionDigits:0}).format(v);
let generation=0,alive=true,timer:ReturnType<typeof setInterval>|undefined;
const scope=()=>({generation,org:props.organizationId,event:props.eventId}),current=(s:ReturnType<typeof scope>)=>alive&&generation===s.generation&&props.organizationId===s.org&&props.eventId===s.event;
function clearPreparation(){prepareCurrent.value=false;cues.value=[];saved.value='[]';chosen.value='';reason.value='';reviewAck.value=false;publishAck.value=false;actualAck.value=false;history.value=null;historyTask.value='';}
function clearPrivateView(){generation++;context.value=null;pending.value=null;receipt.value=null;busy.value=false;notice.value=false;expanded.value=false;receivedAt.value=0;clearPreparation();emit('busy',false);}
function requestLeave(){return !dirty.value||window.confirm(pending.value?m.value.leavePending:m.value.leave);}
defineExpose({clearPrivateView,requestLeave});
watch(pending,()=>emit('busy',!!pending.value));
watch(cues,()=>{reviewAck.value=false;publishAck.value=false;actualAck.value=false;},{deep:true});
async function focus(){await nextTick();feedback.value?.focus();}
async function failed(e:unknown,s:ReturnType<typeof scope>,write=false){if(!current(s))return;
 if(e instanceof ApiError&&[401,403,404].includes(e.status)){clearPrivateView();error.value='access';}
 else if(e instanceof ApiError&&e.status===409){pending.value=null;error.value='conflict';}
 else if(e instanceof ApiError&&[400,422].includes(e.status)){pending.value=null;error.value='invalid';}
 else error.value=write?'uncertain':'failed';await focus();
}
async function load(version:number|null=null,page=0,afterWrite=false){if(!afterWrite&&!requestLeave())return;generation++;const s=scope();clearPreparation();context.value=null;pending.value=null;error.value='';if(!afterWrite){notice.value=false;receipt.value=null;}busy.value=true;
 const started=Date.now();try{const value=(await api.getRunSheet(s.org,s.event,version,page)).data;if(!current(s))return;const ended=Date.now();context.value=value;offset.value=page;
  if(value.canManage){cues.value=(value.revision?.cues??[]).map(c=>({...c}));saved.value=JSON.stringify(cues.value);receivedAt.value=ended;roundTrip.value=ended-started;clockOffset.value=Date.parse(value.asOf)-(started+ended)/2;}
 }catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
function add(){if(blocked.value||!chosen.value||cues.value.some(c=>c.taskId===chosen.value)||cues.value.length>=200)return;cues.value.push({taskId:chosen.value,sessionId:null,kind:'technical_setup',instruction:''});chosen.value='';}
function move(index:number,delta:number){if(blocked.value||index+delta<0||index+delta>=cues.value.length)return;const items=[...cues.value],item=items.splice(index,1)[0]!;items.splice(index+delta,0,item);cues.value=items;}
async function submit(action:'save'|'review'|'publish'){
 if(blocked.value||!editable.value||!latest.value||!allowed.value||!form.value?.reportValidity()||chosen.value)return;
 const base={expectedVersion:allowed.value.headVersion,reason:reason.value};let body:RunSheetCommand;
 if(action==='save'){const pin=allowed.value.currentTimetable;if(!pin||(revision.value&&allowed.value.sourceChanged&&!prepareCurrent.value))return;body={commandId:crypto.randomUUID(),action,input:{...base,timetableVersion:pin.timetableVersion,cues:JSON.parse(JSON.stringify(cues.value)) as ProductionCue[]}};}
 else{if(changed.value||allowed.value.sourceChanged||!revision.value||(action==='review'?!reviewAck.value:!publishAck.value))return;body={commandId:crypto.randomUUID(),action,input:{...base,sourceFingerprint:revision.value.sourceFingerprint}};}
 pending.value={body,key:crypto.randomUUID()};await retry();
}
async function record(action:'start'|'hold'|'complete'|'skip',taskId:string){if(blocked.value||!canActual.value||!actualAck.value||reason.value.trim().length<2||!revision.value)return;
 pending.value={key:crypto.randomUUID(),body:{commandId:crypto.randomUUID(),action,input:{publicationVersion:revision.value.version,taskId,expectedActualRevision:actual(taskId)?.revision??0,reason:reason.value}}};await retry();
}
async function retry(){if(busy.value||!pending.value)return;const s=scope(),request=pending.value;busy.value=true;error.value='';
 try{const result=(await api.executeRunSheet(s.org,s.event,request.body,request.key)).data;if(!current(s))return;pending.value=null;receipt.value=result;notice.value=true;await load(null,0,true);await focus();}
 catch(e){await failed(e,s,true);}finally{if(current(s))busy.value=false;}
}
async function showHistory(taskId:string,page=0){if(blocked.value||!requestLeave())return;const s=scope();busy.value=true;history.value=null;historyTask.value=taskId;error.value='';try{const result=(await api.getCueHistory(s.org,s.event,taskId,page)).data;if(current(s))history.value=result;}catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}}
function toggle(){if(blocked.value||!requestLeave())return;if(expanded.value&&dirty.value){clearPreparation();cues.value=(revision.value?.cues??[]).map(c=>({...c}));saved.value=JSON.stringify(cues.value);error.value='';}expanded.value=!expanded.value;}
const beforeUnload=(e:BeforeUnloadEvent)=>{if(dirty.value){e.preventDefault();e.returnValue='';}};
onMounted(()=>{window.addEventListener('beforeunload',beforeUnload);timer=setInterval(()=>{now.value=Date.now();},1000);void load();});
onBeforeUnmount(()=>{alive=false;if(timer)clearInterval(timer);clearPrivateView();window.removeEventListener('beforeunload',beforeUnload);});
</script>
<template>
 <section v-if="allowed||error" class="cue-panel" :aria-busy="busy" data-run-sheet>
  <h3>{{m.title}}</h3><p>{{m.intro}}</p>
  <p ref="feedback" tabindex="-1" role="status">{{error?m[error]:notice?m.saved:''}}</p>
  <button v-if="pending&&!busy" class="button button-primary" :disabled="props.disabled" @click="retry">{{m.retry}}</button>
  <template v-if="allowed"><button class="button button-quiet" :disabled="blocked" @click="toggle">{{expanded?m.close:m.open}}</button>
   <template v-if="expanded">
    <button class="button button-quiet" :disabled="blocked" @click="load()">{{m.refresh}}</button><p v-if="busy">{{m.loading}}</p>
    <p>{{m.asOf}}: {{date(allowed.asOf)}} · {{timezone}}</p><p role="status">{{m.sync}}: {{degraded?m.degraded:m.fresh}}</p><p>{{m.roundTrip}}: {{number(roundTrip)}} · {{m.offset}}: {{number(clockOffset)}}</p><p>{{m.syncHelp}}</p>
    <button v-if="revision&&allowed.sourceChanged&&allowed.currentSourceValid&&latest&&!prepareCurrent" class="button button-quiet" :disabled="blocked" @click="prepareCurrent=true">{{m.prepareCurrent}}</button>
    <p v-if="!allowed.currentTimetable">{{m.empty}}</p><p v-if="!allowed.currentSourceValid||allowed.sourceChanged" role="alert">{{m.stale}}</p>
    <p v-if="revision">{{m.version}} {{revision.version}} · {{m[revision.stage]}} · {{revision.recordedByName}} · {{date(revision.recordedAt)}} · {{revision.reason}}</p><p>{{m.timetable}} {{source?.timetableVersion??'—'}}</p>
    <button v-if="!latest" class="button button-quiet" :disabled="blocked" @click="load()">{{m.latest}}</button><button v-if="allowed.publishedVersion&&revision?.version!==allowed.publishedVersion" class="button button-quiet" :disabled="blocked" @click="load(allowed.publishedVersion)">{{m.current}}</button>
    <form ref="form" @submit.prevent="submit('save')">
     <ol class="cue-list"><li v-for="(cue,index) in cues" :key="cue.taskId" :data-cue-task="cue.taskId"><strong>{{task(cue.taskId)?.label??cue.taskId}}</strong><p>{{m.owner}}: {{task(cue.taskId)?.assigneeName??m.unassigned}}</p><p>{{date(windowFor(cue.taskId)?.startsAt??null)}} — {{date(windowFor(cue.taskId)?.endsAt??null)}}</p>
      <template v-if="editable&&latest"><label>{{m.kind}}<select v-model="cue.kind" :aria-label="m.kind" :disabled="blocked"><option v-for="kind in ['rehearsal','briefing','transition','break','technical_setup','teardown'] as CueKind[]" :key="kind" :value="kind">{{m[kind]}}</option></select></label>
       <label>{{m.session}}<select v-model="cue.sessionId" :aria-label="m.session" :disabled="blocked"><option :value="null">{{m.none}}</option><option v-for="s in source?.source.context.sessions.filter(s=>!s.cancelled)??[]" :key="s.id" :value="s.id">{{s.title}}</option></select></label>
       <label>{{m.instruction}}<input v-model="cue.instruction" required minlength="1" maxlength="1000" :disabled="blocked"></label>
       <button type="button" class="button button-quiet" :disabled="blocked||index===0" @click="move(index,-1)">{{m.up}} — {{task(cue.taskId)?.label}}</button><button type="button" class="button button-quiet" :disabled="blocked||index===cues.length-1" @click="move(index,1)">{{m.down}} — {{task(cue.taskId)?.label}}</button><button type="button" class="button button-quiet" :disabled="blocked" @click="cues.splice(index,1)">{{m.remove}} — {{task(cue.taskId)?.label}}</button>
      </template><template v-else><p>{{m[cue.kind]}} · {{cue.instruction}}</p><p>{{source?.source.context.sessions.find(s=>s.id===cue.sessionId)?.title??m.none}}</p></template>
      <section v-if="revision?.stage==='published'"><h4>{{m.actuals}}</h4><p>{{m[status(cue.taskId)]}}</p><p v-if="actual(cue.taskId)">{{m.startedAt}}: {{date(actual(cue.taskId)!.startedAt)}} · {{m.recordedAt}}: {{date(actual(cue.taskId)!.recordedAt)}} · {{actual(cue.taskId)!.recordedByName}}</p>
       <template v-if="canActual"><button v-if="['pending','held'].includes(status(cue.taskId))" type="button" class="button button-quiet" :disabled="blocked||!actualAck||reason.trim().length<2" @click="record('start',cue.taskId)">{{m.start}}</button><button v-if="['pending','started'].includes(status(cue.taskId))" type="button" class="button button-quiet" :disabled="blocked||!actualAck||reason.trim().length<2" @click="record('hold',cue.taskId)">{{m.hold}}</button><button v-if="status(cue.taskId)==='started'" type="button" class="button button-quiet" :disabled="blocked||!actualAck||reason.trim().length<2" @click="record('complete',cue.taskId)">{{m.complete}}</button><button v-if="['pending','started','held'].includes(status(cue.taskId))" type="button" class="button button-quiet" :disabled="blocked||!actualAck||reason.trim().length<2" @click="record('skip',cue.taskId)">{{m.skip}}</button></template>
      </section><button v-if="revision" type="button" class="button button-quiet" :disabled="blocked" @click="showHistory(cue.taskId)">{{m.actualHistory}} — {{task(cue.taskId)?.label}}</button>
     </li></ol>
     <template v-if="editable&&latest&&allowed.currentTimetable"><label>{{m.task}}<select v-model="chosen" :aria-label="m.task" :disabled="blocked||cues.length>=200"><option value="">—</option><option v-for="t in allowed.currentTimetable.source.placedTasks.filter(t=>!cues.some(c=>c.taskId===t.taskId))" :key="t.taskId" :value="t.taskId">{{t.label}}</option></select></label><button type="button" class="button button-quiet" :disabled="blocked||!chosen||cues.length>=200" @click="add">{{m.add}}</button>
      <button type="submit" class="button button-primary" :disabled="blocked||!!chosen||(!!revision&&allowed.sourceChanged&&!prepareCurrent)">{{m.save}}</button>
      <template v-if="revision?.stage==='draft'&&!changed&&!allowed.sourceChanged"><label class="check"><input v-model="reviewAck" type="checkbox" :disabled="blocked">{{m.reviewAck}}</label><button type="button" class="button button-primary" :disabled="blocked||!reviewAck||!cues.length" @click="submit('review')">{{m.review}}</button></template>
      <template v-if="revision?.stage==='reviewed'&&!changed&&!allowed.sourceChanged"><label class="check"><input v-model="publishAck" type="checkbox" :disabled="blocked">{{m.publishAck}}</label><button type="button" class="button button-primary" :disabled="blocked||!publishAck" @click="submit('publish')">{{m.publish}}</button></template>
     </template>
     <label v-if="editable&&(latest||canActual)">{{m.reason}}<input v-model="reason" required minlength="2" maxlength="2000" :disabled="blocked"></label>
     <label v-if="canActual" class="check"><input v-model="actualAck" type="checkbox" :disabled="blocked">{{m.actualAck}}</label>
    </form>
    <section v-if="history"><h4>{{m.actualHistory}} — {{task(historyTask)?.label}}</h4><ol><li v-for="h in history.history" :key="h.receipt.revision">{{m[h.receipt.status]}} · {{date(h.receipt.recordedAt)}} · {{h.receipt.recordedByName}} · {{h.reason}} · {{m.version}} {{h.receipt.publicationVersion}}</li></ol><button v-if="history.nextOffset!==null" class="button button-quiet" :disabled="blocked" @click="showHistory(historyTask,history.nextOffset)">{{m.next}}</button></section>
    <details><summary>{{m.history}}</summary><ol><li v-for="h in allowed.history" :key="h.version">{{m.version}} {{h.version}} · {{m[h.stage]}} · {{h.superseded?m.superseded:''}} · {{date(h.recordedAt)}} · {{h.recordedByName}} · {{h.reason}} <button class="button button-quiet" :disabled="blocked" @click="load(h.version,offset)">{{m.view}} {{h.version}}</button></li></ol><button v-if="offset>0" class="button button-quiet" :disabled="blocked" @click="load(revision?.version??null,Math.max(0,offset-50))">{{m.previous}}</button><button v-if="allowed.historyNextOffset!==null" class="button button-quiet" :disabled="blocked" @click="load(revision?.version??null,allowed.historyNextOffset)">{{m.next}}</button></details>
   </template>
  </template>
 </section>
</template>
<style scoped>
.cue-panel,form,.cue-list li{display:grid;gap:.7rem;min-width:0}.cue-panel{border:1px solid #b7c8c1;padding:1rem;border-radius:.6rem}.cue-list{padding-inline-start:1.3rem}.cue-list li{border-bottom:1px solid #b7c8c1;padding-block:.8rem;overflow-wrap:anywhere}label{display:grid;gap:.3rem}input,select,button{font:inherit;min-height:2.6rem;max-width:100%;box-sizing:border-box}input,select{padding:.4rem;width:100%}.check{display:flex;gap:.6rem;align-items:start}.check input{width:auto;min-height:1.3rem;flex:none}button:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--accent);outline-offset:3px}button:disabled{opacity:.6}
</style>
