<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,reactive,ref} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError} from '../../api';
import {formatDateTime} from '../../i18n/format';
import type {ChecklistTask} from '../../../../../packages/contracts/event-checklist.js';
import type {OperationalIssueAction,OperationalIssueCommand,OperationalIssueDetail,OperationalIssueEventPage,OperationalIssueOwnerChoice,OperationalIssueReceipt,OperationalIssueSeverity,OperationalIssueSeverityCommand,OperationalIssueSource,OperationalIssueWorkspace} from '../../../../../packages/contracts/operational-issues.js';
import {en,bs} from './messages';
const props=defineProps<{organizationId:string}>();
const emit=defineEmits<{openTask:[target:{eventId:string;taskId:string} ]}>();
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?bs:en);
type Mode=OperationalIssueAction|'severity'|null;
type SourceReview={source:OperationalIssueSource;sourceFingerprint:string};
type Pending={kind:'issue';id:string;body:OperationalIssueCommand;key:string}|{kind:'severity';id:string;body:OperationalIssueSeverityCommand;key:string};
const events=ref<OperationalIssueEventPage['events']>([]),eventId=ref(''),eventOffset=ref(0),nextEvent=ref<number|null>(null);
const workspace=ref<OperationalIssueWorkspace|null>(null),selected=ref(''),detail=ref<OperationalIssueDetail|null>(null),offset=ref(0),historyOffset=ref(0),includeClosed=ref(false);
const busy=ref(false),error=ref<keyof typeof en|''>(''),notice=ref<keyof typeof en|''>(''),conflict=ref(false),receipt=ref<OperationalIssueReceipt|null>(null),pending=ref<Pending|null>(null);
const mode=ref<Mode>(null),formId=ref(''),formVersion=ref(0),sourceView=ref<SourceReview|null>(null),severityVersion=ref(0);
const form=reactive({title:'',summary:'',privateContext:'',taskId:'',severity:'',owner:'',decision:'approve' as 'approve'|'return',label:'',retired:false,ack:false,unclassified:false,reason:''});
const tasks=ref<ChecklistTask[]>([]),taskOffset=ref(0),nextTask=ref<number|null>(null);
const owners=ref<OperationalIssueOwnerChoice[]>([]),ownerOffset=ref(0),nextOwner=ref<number|null>(null),retainedOwner=ref<OperationalIssueOwnerChoice|null>(null);
const editor=ref<HTMLFormElement|null>(null),feedback=ref<HTMLElement|null>(null),savedDraft=ref('');
const privateOpen=ref(false),privateBusy=ref(false),privateValue=ref<string|null>(null),privateExpired=ref(false);
let active=true,generation=0,sourceGeneration=0,privateGeneration=0,privateTimer:ReturnType<typeof setTimeout>|undefined;
const scope=()=>({generation,org:props.organizationId,event:eventId.value});
const current=(s:ReturnType<typeof scope>)=>active&&s.generation===generation&&s.org===props.organizationId&&s.event===eventId.value;
const draft=()=>JSON.stringify({mode:mode.value,form});
const dirty=computed(()=>mode.value!==null&&draft()!==savedDraft.value);
const frozen=computed(()=>busy.value||pending.value!==null);
const ownerChoices=computed(()=>retainedOwner.value&&!owners.value.some(o=>o.membershipId===retainedOwner.value?.membershipId)?[retainedOwner.value,...owners.value]:owners.value);
const title=computed(()=>mode.value==='severity'?m.value.severitySettings:mode.value?m.value[mode.value]:m.value.heading);
const date=(value:string|null)=>value?formatDateTime(value,locale.value,{timeZone:workspace.value?.timezoneName??'UTC'}):m.value.none;
const label=(value:string)=>m.value[value as keyof typeof en]??value;
const sourceName=(source:OperationalIssueSource)=>source.task?.label??source.eventTitle;
const availableActions=computed<OperationalIssueAction[]>(()=>{
 const d=detail.value;if(!d||d.readOnly)return[];const actions:OperationalIssueAction[]=[];
 if(d.canManage){
  if(!['resolved','closed'].includes(d.stage)){
   actions.push('edit','triage');if(d.stage!=='reported'&&!d.sourceChanged)actions.push('assign');if(d.sourceChanged)actions.push('refresh_source');
  }
  if(d.stage==='proposed'&&!d.sourceChanged)actions.push('review');
  if(d.stage==='reviewed'&&!d.sourceChanged)actions.push('resolve');
  if(d.stage==='resolved')actions.push('close');
  if(['resolved','closed'].includes(d.stage))actions.push('reopen');
 }
 if(d.canPropose&&!d.sourceChanged)actions.push('propose');return actions;
});
function hideContext(){privateGeneration++;if(privateTimer)clearTimeout(privateTimer);privateTimer=undefined;privateOpen.value=false;privateBusy.value=false;privateValue.value=null;privateExpired.value=false;}
function clearForm(){sourceGeneration++;mode.value=null;formId.value='';formVersion.value=0;severityVersion.value=0;sourceView.value=null;owners.value=[];retainedOwner.value=null;ownerOffset.value=0;nextOwner.value=null;Object.assign(form,{title:'',summary:'',privateContext:'',taskId:'',severity:'',owner:'',decision:'approve',label:'',retired:false,ack:false,unclassified:false,reason:''});savedDraft.value=draft();}
function clearPrivateView(){generation++;hideContext();clearForm();events.value=[];nextEvent.value=null;eventOffset.value=0;offset.value=0;historyOffset.value=0;includeClosed.value=false;taskOffset.value=0;eventId.value='';workspace.value=null;selected.value='';detail.value=null;tasks.value=[];nextTask.value=null;pending.value=null;receipt.value=null;notice.value='';conflict.value=false;busy.value=false;}
function requestLeave(){return(!pending.value&&!dirty.value)||window.confirm(pending.value?m.value.leavePending:m.value.leave);}
defineExpose({clearPrivateView,requestLeave});
async function focusFeedback(){await nextTick();feedback.value?.focus();}
async function failed(failure:unknown,s:ReturnType<typeof scope>,write=false){
 if(!current(s))return;
 if(failure instanceof ApiError&&[401,403,404].includes(failure.status)){clearPrivateView();error.value='access';}
 else if(write){error.value=failure instanceof ApiError&&[400,409,422].includes(failure.status)?'conflict':'uncertain';conflict.value=error.value==='conflict';}
 else error.value='failed';await focusFeedback();
}
async function loadEvents(page=0){
 if(frozen.value||!requestLeave())return;clearPrivateView();eventOffset.value=page;error.value='';const s=scope();busy.value=true;
 try{const data=(await api.getIssueEvents(s.org,page)).data;if(!current(s))return;events.value=data.events;nextEvent.value=data.nextOffset;}
 catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
 if(current(s)&&events.value.length===1)await chooseEvent(events.value[0]!.eventId);
}
async function chooseEvent(id:string){
 if(frozen.value||!requestLeave())return;generation++;hideContext();clearForm();eventId.value=id;workspace.value=null;selected.value='';detail.value=null;tasks.value=[];pending.value=null;receipt.value=null;offset.value=0;historyOffset.value=0;error.value='';notice.value='';conflict.value=false;if(id)await refresh(true);
}
async function eventChanged(event:Event){const input=event.target as HTMLSelectElement;await chooseEvent(input.value);input.value=eventId.value;}
async function refresh(force=false){
 if(!eventId.value||(!force&&(frozen.value||!requestLeave())))return;generation++;hideContext();clearForm();const s=scope();busy.value=true;error.value='';conflict.value=false;
 try{
  const data=(await api.getIssues(s.org,s.event,includeClosed.value,offset.value)).data;if(!current(s))return;workspace.value=data;
  if(selected.value){const d=(await api.getIssue(s.org,s.event,selected.value,historyOffset.value)).data;if(!current(s))return;detail.value=d;}
 }catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
async function view(id:string,page=0){if(frozen.value||!requestLeave())return;selected.value=id;historyOffset.value=page;detail.value=null;receipt.value=null;notice.value='';await refresh(true);}
async function issuePage(page:number){if(frozen.value||!requestLeave())return;offset.value=page;selected.value='';detail.value=null;await refresh(true);}
async function toggleClosed(event:Event){const input=event.target as HTMLInputElement;if(frozen.value||!requestLeave()){input.checked=includeClosed.value;return;}includeClosed.value=input.checked;offset.value=0;await refresh(true);}
async function taskPage(page=0){
 const s=scope();busy.value=true;try{const data=(await api.getChecklist(s.org,s.event,page)).data;if(!current(s))return;tasks.value=data.tasks;taskOffset.value=page;nextTask.value=data.nextOffset;}
 catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
async function chooseTask(){
 const s=scope(),token=++sourceGeneration,id=form.taskId;form.ack=false;sourceView.value=null;busy.value=true;
 try{const data=(await api.getIssueSource(s.org,s.event,id||null)).data;if(!current(s)||token!==sourceGeneration||mode.value!=='report')return;sourceView.value=data;}
 catch(e){await failed(e,s);}finally{if(current(s)&&token===sourceGeneration)busy.value=false;}
}
async function ownerPage(page=0){
 if(!selected.value)return;const s=scope();busy.value=true;
 try{const data=(await api.getIssueOwners(s.org,s.event,selected.value,page)).data;if(!current(s))return;owners.value=data.owners;ownerOffset.value=page;nextOwner.value=data.nextOffset;}
 catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
function ownerText(owner:OperationalIssueOwnerChoice){const name=owner.displayName+' · '+(owner.qualification==='coordinator'?m.value.coordinatorLabel:m.value.performerLabel);return ownerChoices.value.filter(o=>o.displayName===owner.displayName).length>1?name+' · '+owner.membershipId.slice(0,8):name;}
function retireChanged(){form.ack=false;if(form.retired)form.label=workspace.value?.severities.find(s=>s.optionId===formId.value)?.label??form.label;}
function ownerChanged(){retainedOwner.value=owners.value.find(o=>o.membershipId===form.owner)??retainedOwner.value;form.ack=false;}
async function begin(action:OperationalIssueAction){
 if(frozen.value||!workspace.value||workspace.value.readOnly||!requestLeave())return;
 if(action==='report'?!workspace.value.canManage:!availableActions.value.includes(action))return;
 hideContext();clearForm();mode.value=action;formVersion.value=detail.value?.version??0;formId.value=action==='report'?crypto.randomUUID():selected.value;error.value='';notice.value='';conflict.value=false;
 if(action==='report'){selected.value='';detail.value=null;await taskPage();if(mode.value==='report')await chooseTask();}
 else if(detail.value){
  const d=detail.value;sourceView.value=action==='refresh_source'?{source:d.currentSource,sourceFingerprint:d.currentSourceFingerprint}:{source:d.source,sourceFingerprint:d.sourceFingerprint};
  if(action==='edit'){form.title=d.title;form.summary=d.summary;}
  if(action==='triage')form.severity=workspace.value.severities.find(s=>s.optionId===d.severity?.optionId)?.optionId??'';
  if(action==='assign')await ownerPage();
  if(action==='propose')form.summary=d.proposal?.summary??'';
 }
 savedDraft.value=draft();await nextTick();editor.value?.querySelector<HTMLElement>('input,textarea,select')?.focus();
}
async function beginSeverity(option:OperationalIssueSeverity|null=null){
 if(frozen.value||!workspace.value?.canManage||workspace.value.readOnly||!requestLeave())return;hideContext();clearForm();mode.value='severity';formId.value=option?.optionId??crypto.randomUUID();severityVersion.value=option?.version??0;form.label=option?.label??'';savedDraft.value=draft();error.value='';notice.value='';await nextTick();editor.value?.querySelector<HTMLElement>('input')?.focus();
}
function cancelForm(){if(frozen.value||!requestLeave())return;clearForm();conflict.value=false;error.value='';}
async function submit(){
 if(frozen.value||!mode.value||!form.ack||!editor.value?.reportValidity()){error.value='invalid';await focusFeedback();return;}
 const reason=form.reason.trim();if(reason.length<2){error.value='invalid';await focusFeedback();return;}
 if(mode.value==='severity'){
  pending.value={kind:'severity',id:formId.value,body:{commandId:crypto.randomUUID(),expectedVersion:severityVersion.value,label:form.label.trim(),retired:form.retired,reviewed:true,reason},key:crypto.randomUUID()};
 }else{
  const action=mode.value,base={expectedVersion:formVersion.value,reviewed:true as const,reason},fingerprint=sourceView.value?.sourceFingerprint;
  let body:OperationalIssueCommand;const commandId=crypto.randomUUID();
  switch(action){
   case'report':if(!fingerprint)return;body={commandId,action,input:{...base,expectedVersion:0,title:form.title.trim(),summary:form.summary.trim(),taskId:form.taskId||null,sourceFingerprint:fingerprint,privateContext:form.privateContext.trim()||null}};break;
   case'edit':body={commandId,action,input:{...base,title:form.title.trim(),summary:form.summary.trim()}};break;
   case'triage':{const severity=workspace.value?.severities.find(s=>s.optionId===form.severity);if(!severity&&!form.unclassified){error.value='invalid';return;}body={commandId,action,input:{...base,severityOptionId:severity?.optionId??null,expectedSeverityVersion:severity?.version??null,acknowledgedUnclassified:!severity&&form.unclassified}};break;}
   case'assign':if(!fingerprint||!form.owner)return;body={commandId,action,input:{...base,ownerMembershipId:form.owner,sourceFingerprint:fingerprint}};break;
   case'propose':case'resolve':if(!fingerprint)return;body={commandId,action,input:{...base,sourceFingerprint:fingerprint,summary:form.summary.trim()}};break;
   case'review':if(!fingerprint)return;body={commandId,action,input:{...base,sourceFingerprint:fingerprint,decision:form.decision}};break;
   case'refresh_source':if(!fingerprint)return;body={commandId,action,input:{...base,sourceFingerprint:fingerprint}};break;
   case'close':if(!window.confirm(m.value.confirmClose))return;body={commandId,action,input:base};break;
   case'reopen':if(!window.confirm(m.value.confirmReopen))return;body={commandId,action,input:base};break;
  }
  pending.value={kind:'issue',id:formId.value,body:structuredClone(body),key:crypto.randomUUID()};
 }
 await retry();
}
async function retry(){
 if(busy.value||!pending.value)return;const p=pending.value,s=scope();busy.value=true;error.value='';notice.value='';
 try{
  if(p.kind==='issue'){
   const data=(await api.executeIssue(s.org,s.event,p.id,p.body,p.key)).data;if(!current(s))return;receipt.value=data.receipt;selected.value=p.id;historyOffset.value=0;notice.value='saved';
  }else{await api.executeIssueSeverity(s.org,s.event,p.id,p.body,p.key);if(!current(s))return;notice.value='severitySaved';}
  pending.value=null;clearForm();await refresh(true);
 }catch(e){await failed(e,s,true);}finally{if(current(s))busy.value=false;}
}
async function abandon(){if(busy.value||!pending.value||!window.confirm(m.value.abandonConfirm))return;pending.value=null;clearForm();await refresh(true);}
async function readContext(){
 if(frozen.value||privateBusy.value||!detail.value?.canReadPrivateContext)return;hideContext();const token=++privateGeneration,s=scope(),id=selected.value;privateBusy.value=true;
 privateTimer=setTimeout(()=>{if(token!==privateGeneration)return;hideContext();privateExpired.value=true;},30000);
 try{const value=(await api.getIssuePrivateContext(s.org,s.event,id)).data;if(!current(s)||token!==privateGeneration)return;privateValue.value=value.context;privateOpen.value=true;}
 catch(e){hideContext();await failed(e,s);}finally{if(current(s)&&token===privateGeneration)privateBusy.value=false;}
}
function openTask(){if(frozen.value||!detail.value?.taskId)return;hideContext();emit('openTask',{eventId:eventId.value,taskId:detail.value.taskId});}
function beforeUnload(event:BeforeUnloadEvent){if(dirty.value||pending.value){event.preventDefault();event.returnValue='';}}
onMounted(()=>{window.addEventListener('beforeunload',beforeUnload);window.addEventListener('blur',hideContext);void loadEvents();});
onBeforeUnmount(()=>{active=false;clearPrivateView();window.removeEventListener('beforeunload',beforeUnload);window.removeEventListener('blur',hideContext);});
</script>

<template>
 <section class="panel issue-workspace" data-testid="operational-issues-workspace" :aria-busy="busy" aria-labelledby="issue-workspace-heading">
  <h2 id="issue-workspace-heading">{{m.heading}}</h2><p>{{m.intro}}</p>
  <div ref="feedback" tabindex="-1" class="issue-feedback">
   <p v-if="error" role="alert">{{m[error]}}</p><p v-if="notice" role="status">{{m[notice]}}</p>
   <p v-if="receipt" role="status">{{m.receipt}}: {{label(receipt.stage)}} · {{m.cycle}} {{receipt.cycle}} · v{{receipt.version}}</p>
  </div>
  <div v-if="pending" class="issue-pending"><p>{{m.uncertain}}</p><button class="button button-primary" :disabled="busy" @click="retry">{{m.retry}}</button><button class="button button-secondary" :disabled="busy" @click="abandon">{{m.abandon}}</button></div>
  <div class="issue-toolbar">
   <label>{{m.event}}<select :aria-label="m.event" :value="eventId" :disabled="frozen" @change="eventChanged"><option value="">{{m.chooseEvent}}</option><option v-for="event in events" :key="event.eventId" :value="event.eventId">{{event.title}}</option></select></label>
   <button class="button button-secondary" :disabled="frozen" @click="loadEvents(0)">{{m.refreshScope}}</button>
   <button v-if="eventOffset>0" class="button button-secondary" :disabled="frozen" @click="loadEvents(Math.max(0,eventOffset-50))">{{m.previousEvents}}</button><button v-if="nextEvent!==null" class="button button-secondary" :disabled="frozen" @click="loadEvents(nextEvent)">{{m.nextEvents}}</button>
   <button v-if="eventId" class="button button-secondary" :disabled="frozen" @click="refresh()">{{m.refresh}}</button>
  </div>
  <p v-if="!busy&&!events.length">{{m.noEvents}}</p>
  <template v-if="workspace">
   <h3>{{workspace.title}}</h3><p v-if="workspace.readOnly">{{m.readOnly}}</p>
   <label class="issue-check"><input type="checkbox" :checked="includeClosed" :disabled="frozen" @change="toggleClosed">{{m.showClosed}}</label>
   <div class="issue-toolbar"><button v-if="workspace.canManage&&!workspace.readOnly" class="button button-primary" :disabled="frozen" @click="begin('report')">{{m.newIssue}}</button><button v-if="workspace.canManage&&!workspace.readOnly" class="button button-secondary" :disabled="frozen" @click="beginSeverity()">{{m.newSeverity}}</button></div>
   <details v-if="workspace.canManage&&workspace.severities.length" class="issue-catalogue"><summary>{{m.severitySettings}}</summary><ul><li v-for="option in workspace.severities" :key="option.optionId">{{option.label}} <button class="button button-secondary" :disabled="frozen||workspace.readOnly" @click="beginSeverity(option)">{{m.editSeverity}}</button></li></ul></details>
   <div v-if="workspace.issues.length" class="issue-table-wrap"><table><caption>{{m.heading}}</caption><thead><tr><th scope="col">{{m.title}}</th><th scope="col">{{m.status}}</th><th scope="col">{{m.severity}}</th><th scope="col">{{m.owner}}</th><th scope="col">{{m.updated}}</th><th scope="col">{{m.action}}</th></tr></thead><tbody><tr v-for="issue in workspace.issues" :key="issue.issueId"><th scope="row">{{issue.title}}</th><td>{{label(issue.stage)}}</td><td>{{issue.severity?.label??m.unclassified}}</td><td>{{issue.ownerName??m.none}}</td><td>{{date(issue.updatedAt)}}</td><td><button class="button button-secondary" :disabled="frozen" @click="view(issue.issueId)">{{m.view}}</button></td></tr></tbody></table></div><p v-else>{{m.noIssues}}</p>
   <div class="issue-toolbar"><button v-if="offset>0" class="button button-secondary" :disabled="frozen" @click="issuePage(Math.max(0,offset-50))">{{m.previous}}</button><button v-if="workspace.nextOffset!==null" class="button button-secondary" :disabled="frozen" @click="issuePage(workspace.nextOffset)">{{m.next}}</button></div>
   <section v-if="detail" class="issue-detail" aria-labelledby="issue-detail-heading">
    <h3 id="issue-detail-heading">{{detail.title}}</h3><p class="issue-text">{{detail.summary}}</p><p>{{label(detail.stage)}} · {{m.cycle}} {{detail.cycle}} · v{{detail.version}}</p><p>{{m.severity}}: {{detail.severity?.label??m.unclassified}} · {{m.owner}}: {{detail.ownerName??m.none}}</p>
    <div class="issue-source-grid"><section><h4>{{m.source}}</h4><p>{{sourceName(detail.source)}}</p><p v-if="detail.source.task">{{m.sourceVersion}} {{detail.source.task.revision}} · {{label(detail.source.task.status)}} · {{date(detail.source.task.dueAt)}}</p></section><section v-if="detail.sourceChanged"><h4>{{m.currentSource}}</h4><p>{{sourceName(detail.currentSource)}}</p><p v-if="detail.currentSource.task">{{m.sourceVersion}} {{detail.currentSource.task.revision}} · {{label(detail.currentSource.task.status)}} · {{date(detail.currentSource.task.dueAt)}}</p><p role="status">{{m.sourceChanged}}</p><p v-if="!detail.canManage">{{m.sourceNeedsCoordinator}}</p></section></div>
    <button v-if="detail.taskId" class="button button-secondary" :disabled="frozen" @click="openTask">{{m.openTask}}</button>
    <section v-if="detail.proposal"><h4>{{m.proposal}}</h4><p class="issue-text">{{detail.proposal.summary}}</p></section><section v-if="detail.review"><h4>{{m.decision}}</h4><p>{{detail.review.decision==='approve'?m.approve:m.return}} · {{date(detail.review.recordedAt)}}</p></section><section v-if="detail.resolution"><h4>{{m.resolution}}</h4><p class="issue-text">{{detail.resolution.summary}}</p><p>{{date(detail.resolution.recordedAt)}}</p></section>
    <div class="issue-toolbar"><button v-for="action in availableActions" :key="action" class="button button-secondary" :disabled="frozen" @click="begin(action)">{{m[action]}}</button></div>
    <section v-if="detail.canReadPrivateContext" class="issue-private" aria-labelledby="issue-private-heading"><h4 id="issue-private-heading">{{m.privateHeading}}</h4><button v-if="!privateOpen" class="button button-secondary" :disabled="frozen||privateBusy" @click="readContext">{{m.showPrivate}}</button><template v-else><p class="issue-text">{{privateValue??m.privateNone}}</p><button class="button button-secondary" @click="hideContext">{{m.hidePrivate}}</button></template><p v-if="privateExpired" role="status">{{m.privateExpired}}</p></section>
   </section>
   <form v-if="mode" ref="editor" class="issue-editor" aria-labelledby="issue-editor-heading" @submit.prevent="submit">
    <h3 id="issue-editor-heading">{{title}}</h3><p>{{m.safeHelp}}</p><fieldset aria-labelledby="issue-editor-heading" :disabled="frozen||conflict">
     <template v-if="mode==='report'||mode==='edit'"><label>{{m.title}}<input v-model="form.title" required minlength="2" maxlength="160"></label><label>{{m.summary}}<textarea v-model="form.summary" required minlength="2" maxlength="2000" rows="4"/></label></template>
     <template v-if="mode==='report'">
      <label>{{m.taskSource}}<select :aria-label="m.taskSource" v-model="form.taskId" @change="chooseTask"><option value="">{{m.eventSource}}</option><option v-if="form.taskId&&!tasks.some(t=>t.taskId===form.taskId)" :value="form.taskId">{{sourceView?.source.task?.label??m.taskSource}}</option><option v-for="task in tasks" :key="task.taskId" :value="task.taskId">{{task.label}}</option></select></label><p>{{m.taskHelp}}</p>
      <div class="issue-toolbar"><button v-if="taskOffset>0" type="button" class="button button-secondary" @click="taskPage(Math.max(0,taskOffset-50))">{{m.previousTasks}}</button><button v-if="nextTask!==null" type="button" class="button button-secondary" @click="taskPage(nextTask)">{{m.nextTasks}}</button></div>
      <label>{{m.privateLabel}}<textarea v-model="form.privateContext" maxlength="2000" rows="3" autocomplete="off" :spellcheck="false" aria-describedby="issue-private-help"/></label><p id="issue-private-help">{{m.privateHelp}}</p>
     </template>
     <template v-if="mode==='triage'"><label>{{m.severity}}<select :aria-label="m.severity" v-model="form.severity" @change="form.ack=false;form.unclassified=false"><option value="">{{m.unclassified}}</option><option v-for="option in workspace.severities" :key="option.optionId" :value="option.optionId">{{option.label}}</option></select></label><label v-if="!form.severity" class="issue-check"><input v-model="form.unclassified" type="checkbox" required>{{m.ackUnclassified}}</label></template>
     <template v-if="mode==='assign'"><label>{{m.ownerChoice}}<select :aria-label="m.ownerChoice" v-model="form.owner" required @change="ownerChanged"><option value="">{{m.none}}</option><option v-for="owner in ownerChoices" :key="owner.membershipId" :value="owner.membershipId">{{ownerText(owner)}}</option></select></label><p>{{m.ownerHelp}}</p><p v-if="!ownerChoices.length">{{m.noOwners}}</p><div class="issue-toolbar"><button v-if="ownerOffset>0" type="button" class="button button-secondary" @click="ownerPage(Math.max(0,ownerOffset-50))">{{m.previousOwners}}</button><button v-if="nextOwner!==null" type="button" class="button button-secondary" @click="ownerPage(nextOwner)">{{m.nextOwners}}</button></div></template>
     <template v-if="mode==='propose'||mode==='resolve'"><label>{{mode==='propose'?m.proposal:m.resolution}}<textarea v-model="form.summary" required minlength="2" maxlength="2000" rows="4"/></label><button v-if="mode==='resolve'&&detail?.proposal" type="button" class="button button-secondary" @click="form.summary=detail.proposal.summary;form.ack=false">{{m.copyProposal}}</button></template>
     <template v-if="mode==='review'"><label>{{m.decision}}<select :aria-label="m.decision" v-model="form.decision" required @change="form.ack=false"><option value="approve">{{m.approve}}</option><option value="return">{{m.return}}</option></select></label><p>{{m.reviewHelp}}</p></template>
     <template v-if="mode==='severity'"><label>{{m.label}}<input v-model="form.label" required minlength="1" maxlength="80" :readonly="form.retired"></label><p>{{m.labelHelp}}</p><label v-if="severityVersion>0" class="issue-check"><input v-model="form.retired" type="checkbox" @change="retireChanged">{{m.retire}}</label><p v-if="severityVersion>0">{{m.retireHelp}}</p></template>
     <section v-if="sourceView"><h4>{{m.reviewedSource}}</h4><p>{{sourceName(sourceView.source)}}</p><p v-if="sourceView.source.task">{{m.sourceVersion}} {{sourceView.source.task.revision}} · {{sourceView.source.task.assigneeName??m.none}} · {{date(sourceView.source.task.dueAt)}}</p></section>
     <label>{{m.reason}}<textarea v-model="form.reason" required minlength="2" maxlength="2000" rows="2"/></label>
     <label class="issue-check"><input v-model="form.ack" type="checkbox" required :disabled="mode==='report'&&!sourceView">{{m.ack}}</label>
     <button class="button button-primary" type="submit" :disabled="!form.ack||(mode==='report'&&!sourceView)">{{mode==='severity'?m.saveSeverity:m.save}}</button>
    </fieldset>
    <button type="button" class="button button-secondary" :disabled="frozen" @click="cancelForm">{{m.cancel}}</button>
   </form>
   <section v-if="detail" class="issue-history"><h3>{{m.history}}</h3><ol><li v-for="entry in detail.history" :key="entry.version"><details><summary>v{{entry.version}} · {{label(entry.action)}} · {{entry.recordedByName}} · {{date(entry.updatedAt)}}</summary><p>{{label(entry.stage)}} · {{m.cycle}} {{entry.cycle}} · {{entry.severity?.label??m.unclassified}}</p><p class="issue-text">{{entry.reason}}</p><p v-if="entry.proposal" class="issue-text">{{entry.proposal.summary}}</p><p v-if="entry.resolution" class="issue-text">{{entry.resolution.summary}}</p></details></li></ol><div class="issue-toolbar"><button v-if="historyOffset>0" class="button button-secondary" :disabled="frozen" @click="view(selected,Math.max(0,historyOffset-50))">{{m.previousHistory}}</button><button v-if="detail.nextOffset!==null" class="button button-secondary" :disabled="frozen" @click="view(selected,detail.nextOffset)">{{m.nextHistory}}</button></div></section>
  </template>
 </section>
</template>
<style scoped>
.issue-workspace{display:grid;gap:1rem;min-width:0}.issue-workspace p{overflow-wrap:anywhere}.issue-toolbar{display:flex;flex-wrap:wrap;gap:.6rem;align-items:end}.issue-workspace label:not(.issue-check){display:grid;gap:.35rem;min-width:0}.issue-workspace input:not([type=checkbox]),.issue-workspace textarea,.issue-workspace select{font:inherit;box-sizing:border-box;max-width:100%;width:100%;min-height:2.6rem;padding:.5rem;border:1px solid var(--border,#a3a3a3);border-radius:.35rem}.issue-toolbar select{min-width:min(20rem,75vw)}.issue-check{display:flex;align-items:start;gap:.5rem}.issue-check input{margin-top:.25rem}.issue-table-wrap{max-width:100%;overflow-x:auto}.issue-workspace table{border-collapse:collapse;width:100%;text-align:start}.issue-workspace th,.issue-workspace td{padding:.5rem;vertical-align:top;border-bottom:1px solid var(--border,#ccc);overflow-wrap:anywhere}.issue-workspace th{max-width:20rem}.issue-detail,.issue-editor,.issue-history,.issue-private,.issue-catalogue{border:1px solid var(--border,#ccc);padding:1rem;border-radius:.5rem;min-width:0}.issue-editor fieldset{border:0;padding:0;display:grid;gap:1rem;min-width:0;margin-bottom:1rem}.issue-source-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(16rem,100%),1fr));gap:1rem}.issue-text{white-space:pre-wrap;overflow-wrap:anywhere}.issue-history ol{padding-inline-start:1.5rem}.issue-history li{margin-block:.6rem}.issue-feedback:focus{outline:2px solid var(--accent,#2563eb);outline-offset:3px}.issue-workspace :focus-visible{outline:2px solid var(--accent,#2563eb);outline-offset:3px}.issue-pending{border:2px solid var(--accent,#2563eb);padding:1rem}.issue-private{border-style:dashed}.issue-catalogue li{margin-block:.5rem}@media(max-width:600px){.issue-workspace th,.issue-workspace td{min-width:6rem}.issue-editor,.issue-detail,.issue-history,.issue-private{padding:.75rem}.issue-toolbar{align-items:stretch}.issue-toolbar label{width:100%}}
</style>
