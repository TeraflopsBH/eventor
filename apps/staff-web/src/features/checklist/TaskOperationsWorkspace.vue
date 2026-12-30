<script setup lang="ts">
import {computed,ref} from 'vue';
import {useI18n} from 'vue-i18n';
import EventChecklistWorkspace from './EventChecklistWorkspace.vue';
import ProductionApprovalsWorkspace from '../production-approvals/ProductionApprovalsWorkspace.vue';
import ReadinessWorkspace from '../readiness/ReadinessWorkspace.vue';
import ExternalPrerequisitesWorkspace from '../external-prerequisites/ExternalPrerequisitesWorkspace.vue';
const props=defineProps<{organizationId:string}>(),{locale}=useI18n(),mode=ref<'tasks'|'readiness'|'external'|'approvals'>('tasks');
const task=ref<InstanceType<typeof EventChecklistWorkspace>|null>(null),readiness=ref<InstanceType<typeof ReadinessWorkspace>|null>(null);
const approvals=ref<InstanceType<typeof ProductionApprovalsWorkspace>|null>(null);
const external=ref<InstanceType<typeof ExternalPrerequisitesWorkspace>|null>(null);
const m=computed(()=>locale.value==='bs-BA'?{tasks:'Kontrolna lista zadataka',readiness:'Spremnost',external:'Vanjska koordinacija',approvals:'Odobrenja plana'}:{tasks:'Task checklist',readiness:'Readiness',external:'External coordination',approvals:'Plan approvals'});
function requestLeave(){return mode.value==='tasks'?(task.value?.requestLeave()??true):mode.value==='readiness'?(readiness.value?.requestLeave()??true):mode.value==='external'?(external.value?.requestLeave()??true):(approvals.value?.requestLeave()??true);}
function clearPrivateView(){task.value?.clearPrivateView();readiness.value?.clearPrivateView();external.value?.clearPrivateView();approvals.value?.clearPrivateView();}
function change(next:'tasks'|'readiness'|'external'|'approvals'){if(next===mode.value||!requestLeave())return;mode.value=next;}
defineExpose({clearPrivateView,requestLeave});
</script>
<template><div><nav class="task-modes" :aria-label="m.tasks"><button :aria-pressed="mode==='tasks'" @click="change('tasks')">{{m.tasks}}</button><button :aria-pressed="mode==='readiness'" @click="change('readiness')">{{m.readiness}}</button><button :aria-pressed="mode==='external'" @click="change('external')">{{m.external}}</button><button :aria-pressed="mode==='approvals'" @click="change('approvals')">{{m.approvals}}</button></nav><EventChecklistWorkspace v-if="mode==='tasks'" ref="task" :organization-id="props.organizationId"/><ReadinessWorkspace v-else-if="mode==='readiness'" ref="readiness" :organization-id="props.organizationId"/><ExternalPrerequisitesWorkspace v-else-if="mode==='external'" ref="external" :organization-id="props.organizationId"/><ProductionApprovalsWorkspace v-else ref="approvals" :organization-id="props.organizationId"/></div></template>
<style scoped>.task-modes{display:flex;flex-wrap:wrap;gap:.6rem;margin-block-end:1rem}.task-modes button{font:inherit;min-height:2.6rem;padding:.5rem .8rem}.task-modes button[aria-pressed="true"]{font-weight:700}.task-modes button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}</style>
