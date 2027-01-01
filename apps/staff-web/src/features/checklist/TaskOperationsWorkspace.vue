<script setup lang="ts">
import {computed,ref} from 'vue';
import {useI18n} from 'vue-i18n';
import EventChecklistWorkspace from './EventChecklistWorkspace.vue';
import ProductionApprovalsWorkspace from '../production-approvals/ProductionApprovalsWorkspace.vue';
import ReadinessWorkspace from '../readiness/ReadinessWorkspace.vue';
import ExternalPrerequisitesWorkspace from '../external-prerequisites/ExternalPrerequisitesWorkspace.vue';
import OperationalIssuesWorkspace from '../operational-issues/OperationalIssuesWorkspace.vue';
import EventHandoverWorkspace from '../event-handover/EventHandoverWorkspace.vue';
import ChecklistTemplatesWorkspace from '../checklist-templates/ChecklistTemplatesWorkspace.vue';
const props=defineProps<{organizationId:string}>(),{locale}=useI18n();
type Mode='tasks'|'readiness'|'external'|'approvals'|'issues'|'handover'|'templates';
const mode=ref<Mode>('tasks'),taskTarget=ref<{eventId:string;taskId:string}|null>(null);
const task=ref<InstanceType<typeof EventChecklistWorkspace>|null>(null),readiness=ref<InstanceType<typeof ReadinessWorkspace>|null>(null);
const approvals=ref<InstanceType<typeof ProductionApprovalsWorkspace>|null>(null),external=ref<InstanceType<typeof ExternalPrerequisitesWorkspace>|null>(null),issues=ref<InstanceType<typeof OperationalIssuesWorkspace>|null>(null);
const handover=ref<InstanceType<typeof EventHandoverWorkspace>|null>(null);
const templates=ref<InstanceType<typeof ChecklistTemplatesWorkspace>|null>(null);
const m=computed(()=>locale.value==='bs-BA'?{tasks:'Kontrolna lista zadataka',readiness:'Spremnost',external:'Vanjska koordinacija',approvals:'Odobrenja plana',issues:'Operativni problemi',handover:'Primopredaja',templates:'Predlošci kontrolnih lista'}:{tasks:'Task checklist',readiness:'Readiness',external:'External coordination',approvals:'Plan approvals',issues:'Issues',handover:'Handover',templates:'Checklist templates'});
function requestLeave(){const child=mode.value==='tasks'?task.value:mode.value==='readiness'?readiness.value:mode.value==='external'?external.value:mode.value==='approvals'?approvals.value:mode.value==='issues'?issues.value:mode.value==='handover'?handover.value:templates.value;return child?.requestLeave()??true;}
function clearPrivateView(){task.value?.clearPrivateView();readiness.value?.clearPrivateView();external.value?.clearPrivateView();approvals.value?.clearPrivateView();issues.value?.clearPrivateView();handover.value?.clearPrivateView();templates.value?.clearPrivateView();taskTarget.value=null;}
function change(next:Mode){if(next===mode.value||!requestLeave())return;taskTarget.value=null;mode.value=next;}
function relatedTask(target:{eventId:string;taskId:string}){if(!requestLeave())return;taskTarget.value=target;mode.value='tasks';}
defineExpose({clearPrivateView,requestLeave});
</script>
<template>
 <div>
  <nav class="task-modes" :aria-label="m.tasks">
   <button :aria-pressed="mode==='tasks'" @click="change('tasks')">{{m.tasks}}</button><button :aria-pressed="mode==='readiness'" @click="change('readiness')">{{m.readiness}}</button><button :aria-pressed="mode==='external'" @click="change('external')">{{m.external}}</button><button :aria-pressed="mode==='approvals'" @click="change('approvals')">{{m.approvals}}</button><button :aria-pressed="mode==='issues'" @click="change('issues')">{{m.issues}}</button><button :aria-pressed="mode==='handover'" @click="change('handover')">{{m.handover}}</button><button :aria-pressed="mode==='templates'" @click="change('templates')">{{m.templates}}</button>
  </nav>
  <EventChecklistWorkspace v-if="mode==='tasks'" ref="task" :organization-id="props.organizationId" :initial-target="taskTarget"/>
  <ReadinessWorkspace v-else-if="mode==='readiness'" ref="readiness" :organization-id="props.organizationId"/>
  <ExternalPrerequisitesWorkspace v-else-if="mode==='external'" ref="external" :organization-id="props.organizationId"/>
  <ProductionApprovalsWorkspace v-else-if="mode==='approvals'" ref="approvals" :organization-id="props.organizationId"/>
  <OperationalIssuesWorkspace v-else-if="mode==='issues'" ref="issues" :organization-id="props.organizationId" @open-task="relatedTask"/>
  <EventHandoverWorkspace v-else-if="mode==='handover'" ref="handover" :organization-id="props.organizationId"/>
  <ChecklistTemplatesWorkspace v-else ref="templates" :organization-id="props.organizationId" @open-task="relatedTask"/>
 </div>
</template>
<style scoped>.task-modes{display:flex;flex-wrap:wrap;gap:.6rem;margin-block-end:1rem}.task-modes button{font:inherit;min-height:2.6rem;padding:.5rem .8rem}.task-modes button[aria-pressed="true"]{font-weight:700}.task-modes button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}</style>
