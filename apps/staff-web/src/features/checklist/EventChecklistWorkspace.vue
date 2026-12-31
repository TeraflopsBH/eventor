<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,reactive,ref} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError} from '../../api';
import {formatDateTime} from '../../i18n/format';
import {sessionLocalTime} from '../../local-date-time';
import EventLocalDateTime from '../events/EventLocalDateTime.vue';
import TaskAccessPanel from './TaskAccessPanel.vue';
import ProductionTimetablePanel from './ProductionTimetablePanel.vue';
import ProductionCuePanel from './ProductionCuePanel.vue';
import StaffingPlanPanel from './StaffingPlanPanel.vue';
import ResourcePlanPanel from './ResourcePlanPanel.vue';
import OwnShiftPanel from './OwnShiftPanel.vue';
import TaskTimetableWindow from './TaskTimetableWindow.vue';
import type {ChecklistAction,ChecklistCommand,ChecklistEvent,ChecklistMember,ChecklistReceipt,ChecklistTask,ChecklistTaskDetails,ChecklistWorkspace} from '../../../../../packages/contracts/event-checklist.js';
import {en,bs} from './messages';
const props=defineProps<{organizationId:string;initialTarget?:{eventId:string;taskId:string}|null}>();
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?bs:en);
const events=ref<ChecklistEvent[]>([]),eventId=ref(''),eventOffset=ref(0),nextEventOffset=ref<number|null>(null);
const workspace=ref<ChecklistWorkspace|null>(null),taskOffset=ref(0),selectedId=ref(''),detail=ref<ChecklistTaskDetails|null>(null),historyOffset=ref(0);
const members=ref<ChecklistMember[]>([]),memberQuery=ref(''),memberOffset=ref(0),nextMemberOffset=ref<number|null>(null);
const accessPanel=ref<{clearPrivateView:()=>void;requestLeave:()=>boolean}|null>(null),accessBusy=ref(false);
const timetablePanel=ref<{clearPrivateView:()=>void;requestLeave:()=>boolean}|null>(null),timetableBusy=ref(false);
const cuePanel=ref<{clearPrivateView:()=>void;requestLeave:()=>boolean}|null>(null),cueBusy=ref(false);
const resourcePanel=ref<{clearPrivateView:()=>void;requestLeave:()=>boolean}|null>(null),resourceBusy=ref(false);
const staffingPanel=ref<{clearPrivateView:()=>void;requestLeave:()=>boolean}|null>(null),staffingBusy=ref(false);
const ownShift=ref<{clearPrivateView:()=>void;requestLeave:()=>boolean}|null>(null),ownShiftBusy=ref(false);
const taskWindow=ref<{clearPrivateView:()=>void}|null>(null);
const busy=ref(false),error=ref<keyof typeof en|''>(''),notice=ref(false),receipt=ref<ChecklistReceipt|null>(null),conflict=ref(false),editing=ref(false);
const form=reactive({label:'',due:'',instant:'',assignee:'',reason:'',reset:false});
const progressReason=ref(''),evidence=ref(''),cancelReason=ref(''),savedDraft=ref('');
const editForm=ref<HTMLFormElement|null>(null),progressForm=ref<HTMLFormElement|null>(null),cancelForm=ref<HTMLFormElement|null>(null),feedback=ref<HTMLElement|null>(null);
const pending=ref<{body:ChecklistCommand;key:string}|null>(null);
let generation=0,active=true;
const scope=()=>({generation,org:props.organizationId,event:eventId.value});
const current=(s:ReturnType<typeof scope>)=>active&&generation===s.generation&&props.organizationId===s.org&&eventId.value===s.event;
const frozen=computed(()=>busy.value||accessBusy.value||timetableBusy.value||cueBusy.value||staffingBusy.value||ownShiftBusy.value||resourceBusy.value||pending.value!==null||conflict.value);
const terminal=computed(()=>!!detail.value&&['completed','cancelled'].includes(detail.value.task.status));
const canEdit=computed(()=>!!workspace.value?.canAssign&&!workspace.value.readOnly&&(!detail.value||detail.value.canAssign)&&!terminal.value);
const canPerform=computed(()=>!!detail.value?.canPerform&&!workspace.value?.readOnly&&!terminal.value);
const changedAssignee=computed(()=>!!detail.value&&form.assignee!==(detail.value.task.assigneeMembershipId??''));
const draft=()=>JSON.stringify({label:form.label,due:form.due,assignee:form.assignee,reason:form.reason,reset:form.reset});
const dirty=computed(()=>(editing.value&&draft()!==savedDraft.value)||!!progressReason.value||!!evidence.value||!!cancelReason.value);
const date=(value:string|null)=>value?formatDateTime(value,locale.value,{timeZone:workspace.value?.timezoneName??'UTC'}):m.value.none;
const actionName=(action:ChecklistAction)=>m.value[`${action}Action`];
const pastDue=(task:ChecklistTask)=>!!task.dueAt&&!!workspace.value&&Date.parse(task.dueAt)<Date.parse(workspace.value.asOf)&&!['completed','cancelled'].includes(task.status);
function clearAnswers(){form.label='';form.due='';form.instant='';form.assignee='';form.reason='';form.reset=false;savedDraft.value=draft();progressReason.value='';evidence.value='';cancelReason.value='';}
function clearPrivateView(){resourcePanel.value?.clearPrivateView();resourceBusy.value=false;staffingPanel.value?.clearPrivateView();ownShift.value?.clearPrivateView();staffingBusy.value=false;ownShiftBusy.value=false;cuePanel.value?.clearPrivateView();cueBusy.value=false;timetablePanel.value?.clearPrivateView();taskWindow.value?.clearPrivateView();timetableBusy.value=false;accessPanel.value?.clearPrivateView();accessBusy.value=false;generation++;events.value=[];eventId.value='';workspace.value=null;detail.value=null;selectedId.value='';members.value=[];pending.value=null;receipt.value=null;notice.value=false;editing.value=false;conflict.value=false;busy.value=false;clearAnswers();}
function requestLeave(){return((!pending.value&&!dirty.value)||window.confirm(pending.value?m.value.leavePending:m.value.leave))&&(accessPanel.value?.requestLeave()??true)&&(timetablePanel.value?.requestLeave()??true)&&(cuePanel.value?.requestLeave()??true)&&(staffingPanel.value?.requestLeave()??true)&&(ownShift.value?.requestLeave()??true)&&(resourcePanel.value?.requestLeave()??true);}
defineExpose({clearPrivateView,requestLeave});
async function focusFeedback(){await nextTick();feedback.value?.focus();}
async function failed(e:unknown,s:ReturnType<typeof scope>,write=false){if(!current(s))return;
 if(e instanceof ApiError&&[401,403,404].includes(e.status)){clearPrivateView();error.value='access';}
 else if(e instanceof ApiError&&e.status===409){pending.value=null;conflict.value=true;error.value='conflict';}
 else if(e instanceof ApiError&&[400,422].includes(e.status)){pending.value=null;error.value='invalid';}
 else error.value=write?'uncertain':'failed';
 await focusFeedback();
}
async function loadEvents(offset=0){if(!requestLeave())return;clearPrivateView();error.value='';eventOffset.value=offset;nextEventOffset.value=null;const s=scope();busy.value=true;
 try{const value=(await api.getChecklistEvents(s.org,offset)).data;if(!current(s))return;events.value=value.events;nextEventOffset.value=value.nextOffset;
 }catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
 if(current(s)&&events.value.length===1)await chooseEvent(events.value[0]!.eventId);
}
async function fetchWorkspace(s:ReturnType<typeof scope>,offset=taskOffset.value){const value=(await api.getChecklist(s.org,s.event,offset)).data;if(!current(s))return false;workspace.value=value;taskOffset.value=offset;return true;}
async function chooseEvent(id:string){if(!requestLeave())return;generation++;eventId.value=id;workspace.value=null;detail.value=null;selectedId.value='';members.value=[];pending.value=null;editing.value=false;conflict.value=false;receipt.value=null;notice.value=false;error.value='';clearAnswers();if(!id)return;
 const s=scope();busy.value=true;try{await fetchWorkspace(s,0);}catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
async function eventChanged(e:Event){const input=e.target as HTMLSelectElement;const chosen=input.value;await chooseEvent(chosen);input.value=eventId.value;}
async function pageTasks(offset:number){if(!requestLeave())return;generation++;const s=scope();workspace.value=null;detail.value=null;selectedId.value='';editing.value=false;pending.value=null;receipt.value=null;notice.value=false;clearAnswers();busy.value=true;error.value='';conflict.value=false;
 try{await fetchWorkspace(s,offset);}catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
async function loadMembers(s:ReturnType<typeof scope>,offset=0){const value=(await api.getChecklistMembers(s.org,s.event,selectedId.value||null,memberQuery.value,offset)).data;if(!current(s))return;members.value=value.members;memberOffset.value=offset;nextMemberOffset.value=value.nextOffset;}
async function searchMembers(offset=0){const s=scope();busy.value=true;error.value='';try{await loadMembers(s,offset);}catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}}
function fillEditor(){const task=detail.value?.task;form.label=task?.label??'';form.due=task?.dueAt?sessionLocalTime(task.dueAt,workspace.value!.timezoneName):'';form.instant=task?.dueAt?new Date(task.dueAt).toISOString():'';form.assignee=task?.assigneeMembershipId??'';form.reason='';form.reset=false;savedDraft.value=draft();}
async function openCreate(){if(!requestLeave())return;generation++;const s=scope();selectedId.value='';detail.value=null;members.value=[];editing.value=false;receipt.value=null;notice.value=false;error.value='';conflict.value=false;pending.value=null;clearAnswers();busy.value=true;
 try{if(!await fetchWorkspace(s)||!current(s)||!workspace.value?.canAssign)return;editing.value=true;fillEditor();await loadMembers(s);}
 catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
async function openTask(id:string,offset=0,force=false){if(!force&&!requestLeave())return;generation++;const s=scope();selectedId.value=id;detail.value=null;workspace.value=null;members.value=[];pending.value=null;editing.value=false;notice.value=false;receipt.value=null;conflict.value=false;clearAnswers();busy.value=true;error.value='';
 try{if(!await fetchWorkspace(s)||!current(s))return;const value=(await api.getChecklistTask(s.org,s.event,id,offset)).data;if(!current(s))return;
  if(value.canAssign!==workspace.value!.canAssign){clearPrivateView();error.value='access';return;}
  detail.value=value;historyOffset.value=offset;memberQuery.value='';
 }catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
async function beginEdit(){if(!canEdit.value||!detail.value)return;editing.value=true;fillEditor();await searchMembers();}
function closeEditor(){if(!requestLeave())return;editing.value=false;fillEditor();}
async function submit(body:ChecklistCommand){pending.value={body,key:crypto.randomUUID()};await retry();}
async function retry(){if(!pending.value||busy.value)return;const submission=pending.value,s=scope();busy.value=true;error.value='';notice.value=false;
 let recorded=false;
 try{const saved=(await api.executeChecklist(s.org,s.event,submission.body,submission.key)).data;if(!current(s))return;
  recorded=true;receipt.value=saved;notice.value=true;pending.value=null;clearAnswers();editing.value=false;selectedId.value=saved.taskId;
  if(!await fetchWorkspace(s)||!current(s))return;const view=(await api.getChecklistTask(s.org,s.event,saved.taskId)).data;if(!current(s))return;
  if(view.canAssign!==workspace.value!.canAssign){clearPrivateView();error.value='access';return;}
  detail.value=view;historyOffset.value=0;receipt.value=saved;notice.value=true;await focusFeedback();
 }catch(e){await failed(e,s,!recorded);}finally{if(current(s))busy.value=false;}
}
async function save(){if(frozen.value||!canEdit.value||!editForm.value?.reportValidity())return;
 if(form.due&&!form.instant){error.value='invalid';await focusFeedback();return;}
 const values={label:form.label,dueAt:form.instant||null,assigneeMembershipId:form.assignee||null,reason:form.reason};
 await submit(detail.value?{commandId:crypto.randomUUID(),action:'update',taskId:detail.value.task.taskId,details:{...values,expectedRevision:detail.value.task.revision,acknowledgedReassignment:form.reset}}
  :{commandId:crypto.randomUUID(),action:'create',taskId:null,details:values});
}
async function recordProgress(action:'acknowledge'|'start'|'block'|'resume'|'complete'){if(frozen.value||!canPerform.value||!detail.value||!progressForm.value?.reportValidity())return;
 const version={expectedRevision:detail.value.task.revision,reason:progressReason.value};
 if(action==='acknowledge')await submit({commandId:crypto.randomUUID(),action,taskId:detail.value.task.taskId,details:version});
 else await submit({commandId:crypto.randomUUID(),action,taskId:detail.value.task.taskId,details:{...version,evidenceNote:evidence.value||null}});
}
async function cancelTask(){if(frozen.value||!canEdit.value||!detail.value||!cancelForm.value?.reportValidity()||!window.confirm(m.value.cancelConfirm))return;
 await submit({commandId:crypto.randomUUID(),action:'cancel',taskId:detail.value.task.taskId,details:{expectedRevision:detail.value.task.revision,reason:cancelReason.value}});
}
async function refresh(){if(!eventId.value){await loadEvents(eventOffset.value);return;}
 const selected=selectedId.value;if(selected)await openTask(selected,historyOffset.value);else await chooseEvent(eventId.value);
}
const beforeUnload=(event:BeforeUnloadEvent)=>{if(dirty.value||pending.value){event.preventDefault();event.returnValue='';}};
onMounted(()=>{window.addEventListener('beforeunload',beforeUnload);void(async()=>{await loadEvents();if(!active||!props.initialTarget)return;const target={...props.initialTarget};await chooseEvent(target.eventId);if(active&&eventId.value===target.eventId&&workspace.value)await openTask(target.taskId);})();});
onBeforeUnmount(()=>{active=false;clearPrivateView();window.removeEventListener('beforeunload',beforeUnload);});
</script>

<template>
 <section class="checklist-workspace" data-testid="checklist-workspace" :aria-busy="busy">
  <header><h1>{{m.title}}</h1><p>{{m.intro}}</p></header>
  <div ref="feedback" tabindex="-1" class="feedback">
   <p v-if="error" role="alert">{{m[error]}}</p><p v-if="notice&&receipt" role="status">{{m.saved}} {{actionName(receipt.action)}} — {{date(receipt.recordedAt)}}</p>
  </div>
  <div v-if="pending&&!busy" class="pending"><p>{{m.uncertain}}</p><button class="button button-quiet" :disabled="busy" @click="retry">{{m.retry}}</button></div>
  <div class="toolbar">
   <label>{{m.event}}<select :value="eventId" :aria-label="m.event" :disabled="frozen" data-checklist-event @change="eventChanged"><option value="">{{m.chooseEvent}}</option><option v-for="event in events" :key="event.eventId" :value="event.eventId">{{event.title}}</option></select></label>
   <button class="button button-quiet" :disabled="frozen" @click="refresh">{{m.refresh}}</button>
   <button class="button button-quiet" v-if="eventOffset>0" :disabled="frozen" @click="loadEvents(Math.max(0,eventOffset-50))">{{m.previous}} — {{m.event}}</button>
   <button class="button button-quiet" v-if="nextEventOffset!==null" :disabled="frozen" @click="loadEvents(nextEventOffset)">{{m.next}} — {{m.event}}</button>
  </div>
  <p v-if="busy" role="status">{{m.loading}}</p><p v-else-if="!events.length">{{m.noEvents}}</p>
  <template v-if="workspace">
   <h2>{{workspace.title}} — {{workspace.canAssign?m.tasks:m.assigned}}</h2>
   <p class="muted">{{m.updated}}: {{date(workspace.asOf)}} · {{workspace.timezoneName}}</p>
   <p v-if="workspace.readOnly" role="status">{{m.readOnly}}</p><p v-if="workspace.hasOtherResponsibilities" class="muted">{{m.otherResponsibilities}}</p>
   <ProductionTimetablePanel :key="eventId" ref="timetablePanel" :organization-id="organizationId" :event-id="eventId" :disabled="resourceBusy||busy||accessBusy||cueBusy||staffingBusy||ownShiftBusy||pending!==null||conflict" @busy="timetableBusy=$event"/>
   <ProductionCuePanel :key="eventId" ref="cuePanel" :organization-id="organizationId" :event-id="eventId" :disabled="resourceBusy||busy||accessBusy||timetableBusy||staffingBusy||ownShiftBusy||pending!==null||conflict" @busy="cueBusy=$event"/>
   <StaffingPlanPanel :key="eventId" ref="staffingPanel" :organization-id="organizationId" :event-id="eventId" :disabled="resourceBusy||busy||accessBusy||timetableBusy||cueBusy||ownShiftBusy||pending!==null||conflict" @busy="staffingBusy=$event"/>
   <ResourcePlanPanel :key="eventId" ref="resourcePanel" :organization-id="organizationId" :event-id="eventId" :disabled="busy||accessBusy||timetableBusy||cueBusy||staffingBusy||ownShiftBusy||pending!==null||conflict" @busy="resourceBusy=$event"/>
   <button class="button button-primary" v-if="workspace.canAssign&&!workspace.readOnly&&!editing" :disabled="frozen" data-checklist-create @click="openCreate">{{m.newTask}}</button>
   <p v-if="!workspace.tasks.length">{{m.noTasks}}</p>
   <ul class="task-list"><li v-for="task in workspace.tasks" :key="task.taskId" :class="{selected:task.taskId===selectedId}">
    <button class="button button-quiet" :aria-current="task.taskId===selectedId?'true':undefined" :disabled="frozen" @click="openTask(task.taskId)">{{task.label}}</button><span>{{m[task.status]}}</span><span>{{task.assigneeName??m.unassigned}}</span><span>{{task.dueAt?date(task.dueAt):m.noDue}}</span><strong v-if="pastDue(task)">{{m.pastDue}}</strong>
   </li></ul>
   <nav :aria-label="m.tasks"><button class="button button-quiet" v-if="taskOffset>0" :disabled="frozen" @click="pageTasks(Math.max(0,taskOffset-50))">{{m.previous}}</button><button class="button button-quiet" v-if="workspace.nextOffset!==null" :disabled="frozen" @click="pageTasks(workspace.nextOffset)">{{m.next}}</button></nav>
   <section v-if="editing&&canEdit" class="task-editor">
    <h2>{{detail?m.editTask:m.newTask}}</h2>
    <form ref="editForm" @submit.prevent="save">
     <label>{{m.label}}<input v-model="form.label" required maxlength="250" :disabled="frozen"></label>
     <EventLocalDateTime v-model="form.due" v-model:instant="form.instant" :label="m.due" :time-zone="workspace.timezoneName" :disabled="frozen" :recorded-instant="detail?.task.dueAt?new Date(detail.task.dueAt).toISOString():null" />
     <label>{{m.members}}<input v-model="memberQuery" maxlength="100" :disabled="frozen"></label><button class="button button-quiet" type="button" :disabled="frozen" @click="searchMembers()">{{m.search}}</button>
     <label>{{m.assignee}}<select v-model="form.assignee" :aria-label="m.assignee" :disabled="frozen"><option value="">{{m.unassigned}}</option><option v-if="detail?.task.assigneeMembershipId&&!members.some(v=>v.membershipId===detail!.task.assigneeMembershipId)" :value="detail.task.assigneeMembershipId">{{m.currentAssignee}}: {{detail.task.assigneeName}}</option><option v-for="member in members" :key="member.membershipId" :value="member.membershipId">{{member.displayName}}</option></select></label>
     <p class="muted">{{m.memberHelp}}</p><div><button class="button button-quiet" v-if="memberOffset>0" type="button" :disabled="frozen" @click="searchMembers(Math.max(0,memberOffset-50))">{{m.previous}}</button><button class="button button-quiet" v-if="nextMemberOffset!==null" type="button" :disabled="frozen" @click="searchMembers(nextMemberOffset)">{{m.memberPage}}</button></div>
     <label v-if="changedAssignee" class="check"><input v-model="form.reset" type="checkbox" required :disabled="frozen">{{m.resetAck}}</label><p v-if="changedAssignee" class="muted">{{m.resetHelp}}</p>
     <label>{{m.reason}}<input v-model="form.reason" required minlength="2" maxlength="2000" :disabled="frozen"></label>
     <div class="toolbar"><button class="button button-primary" type="submit" :disabled="frozen">{{detail?m.save:m.create}}</button><button class="button button-quiet" type="button" :disabled="frozen" @click="closeEditor">{{m.cancelEdit}}</button></div>
    </form>
   </section>
   <section v-if="detail" class="task-details" data-checklist-detail>
    <h2>{{detail.task.label}}</h2>
    <OwnShiftPanel v-if="detail.canPerform" :key="selectedId" ref="ownShift" :organization-id="organizationId" :event-id="eventId" :task-id="selectedId" :disabled="resourceBusy||busy||accessBusy||timetableBusy||cueBusy||staffingBusy||pending!==null||conflict" @busy="ownShiftBusy=$event"/>
    <TaskTimetableWindow :key="selectedId" ref="taskWindow" :organization-id="organizationId" :event-id="eventId" :task-id="selectedId" :revision="detail.task.revision"/>
    <TaskAccessPanel v-if="detail.canAssign" ref="accessPanel" :organization-id="organizationId" :event-id="eventId" :task-id="selectedId" :revision="detail.task.revision" :timezone-name="workspace.timezoneName" :disabled="resourceBusy||busy||timetableBusy||cueBusy||staffingBusy||ownShiftBusy||pending!==null||conflict" @busy="accessBusy=$event"/><dl><dt>{{m.status}}</dt><dd>{{m[detail.task.status]}}</dd><dt>{{m.assignee}}</dt><dd>{{detail.task.assigneeName??m.unassigned}}</dd><dt>{{m.due}}</dt><dd>{{date(detail.task.dueAt)}}</dd><dt>{{m.ackAt}}</dt><dd>{{date(detail.task.acknowledgedAt)}}</dd><dt>{{m.startedAt}}</dt><dd>{{date(detail.task.startedAt)}}</dd><dt>{{m.completedAt}}</dt><dd>{{date(detail.task.completedAt)}}</dd></dl>
    <p v-if="detail.task.evidenceNote">{{detail.task.evidenceNote}}</p><p v-if="terminal">{{m.cancelledHelp}}</p>
    <button class="button button-quiet" v-if="canEdit&&!editing" :disabled="frozen" @click="beginEdit">{{m.editTask}}</button>
    <form v-if="canPerform" ref="progressForm" class="progress" @submit.prevent>
     <h3>{{m.progress}}</h3><p v-if="!detail.task.acknowledgedAt">{{m.ackNeeded}}</p>
     <label>{{m.reason}}<input v-model="progressReason" required minlength="2" maxlength="2000" :disabled="frozen"></label>
     <label>{{m.evidence}}<input v-model="evidence" maxlength="4000" :disabled="frozen"></label>
     <div class="toolbar"><button class="button button-primary" v-if="!detail.task.acknowledgedAt" type="button" :disabled="frozen" @click="recordProgress('acknowledge')">{{m.acknowledge}}</button>
      <template v-else><button class="button button-primary" v-if="detail.task.status==='not_started'" type="button" :disabled="frozen" @click="recordProgress('start')">{{m.start}}</button><button class="button button-primary" v-if="['not_started','in_progress'].includes(detail.task.status)" type="button" :disabled="frozen" @click="recordProgress('block')">{{m.block}}</button><button class="button button-primary" v-if="detail.task.status==='blocked'" type="button" :disabled="frozen" @click="recordProgress('resume')">{{m.resume}}</button><button class="button button-primary" v-if="['in_progress','blocked'].includes(detail.task.status)" type="button" :disabled="frozen" @click="recordProgress('complete')">{{m.complete}}</button></template>
     </div>
    </form>
    <form v-if="canEdit&&!editing" ref="cancelForm" @submit.prevent="cancelTask"><label>{{m.cancelReason}}<input v-model="cancelReason" required minlength="2" maxlength="2000" :disabled="frozen"></label><button class="button button-primary" type="submit" :disabled="frozen">{{m.cancelTask}}</button></form>
    <h3>{{m.history}}</h3><p class="muted">{{m.historyHelp}}</p><ol class="history"><li v-for="entry in detail.history" :key="entry.revision"><strong>{{actionName(entry.action)}} — {{date(entry.recordedAt)}}</strong><p>{{entry.recordedByName}} · {{entry.reason}}</p><p>{{entry.snapshot.label}} · {{m[entry.snapshot.status]}} · {{entry.snapshot.assigneeName??m.unassigned}} · {{entry.snapshot.dueAt?date(entry.snapshot.dueAt):m.noDue}}</p><p v-if="entry.snapshot.evidenceNote">{{entry.snapshot.evidenceNote}}</p></li></ol>
    <nav :aria-label="m.history"><button class="button button-quiet" v-if="historyOffset>0" :disabled="frozen" @click="openTask(selectedId,Math.max(0,historyOffset-50))">{{m.previous}}</button><button class="button button-quiet" v-if="detail.nextOffset!==null" :disabled="frozen" @click="openTask(selectedId,detail.nextOffset)">{{m.next}}</button></nav>
   </section>
  </template>
  <button class="button button-quiet" v-if="conflict" :disabled="busy" @click="refresh">{{m.reload}}</button>
 </section>
</template>
<style scoped>
.checklist-workspace{display:grid;gap:1rem;max-width:80rem;margin:auto;padding:1rem;min-width:0;overflow-wrap:anywhere}.toolbar{display:flex;gap:.7rem;align-items:end;flex-wrap:wrap}label{display:grid;gap:.35rem;min-width:0}input,select,button{font:inherit;max-width:100%;min-height:2.6rem}input,select{padding:.45rem}form{display:grid;gap:.8rem}.task-list,.history{padding:0;list-style:none;display:grid;gap:.6rem}.task-list li{display:flex;align-items:center;flex-wrap:wrap;gap:.7rem;padding:.8rem;border:1px solid #b7c8c1;border-radius:.5rem}.task-list li.selected{border-color:var(--accent)}.task-list button{text-align:start;font-weight:600}.task-editor,.task-details{border:1px solid #b7c8c1;border-radius:.7rem;padding:1rem;min-width:0}.muted{color:var(--muted);font-size:.9rem}.check{display:flex;align-items:start;gap:.6rem}.check input{width:auto;flex:none;min-height:1.3rem;margin-top:.2rem}.history li{padding:.7rem;border-inline-start:3px solid #b7c8c1;overflow-wrap:anywhere}dl{display:grid;grid-template-columns:minmax(8rem,auto) 1fr;gap:.5rem}dd{margin:0;overflow-wrap:anywhere}.feedback:empty{display:none}.feedback [role=alert],.pending{background:#2c2216;color:#ffe0ad;border:1px solid #a66a12;padding:.8rem;border-radius:.5rem}button:disabled{opacity:.6}button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}@media(max-width:600px){.checklist-workspace{padding:.6rem}.toolbar>*{max-width:100%}.task-list li{align-items:stretch;flex-direction:column}.task-editor,.task-details{padding:.7rem}dl{grid-template-columns:1fr;gap:.2rem}dd{margin-bottom:.5rem}input,select{width:100%;box-sizing:border-box}}
</style>
