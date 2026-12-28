<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api} from '../../api';
import {formatDateTime} from '../../i18n/format';
import {timetableEn,timetableBs} from './timetable-messages';
import type {TaskTimetable} from '../../../../../packages/contracts/production-timetable.js';
const props=defineProps<{organizationId:string;eventId:string;taskId:string;revision:number}>();
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?timetableBs:timetableEn);
const value=ref<TaskTimetable|null>(null),failed=ref(false);let generation=0,alive=true;
function clearPrivateView(){generation++;value.value=null;failed.value=false;}
defineExpose({clearPrivateView});
async function load(){clearPrivateView();const n=generation;try{const result=(await api.getTaskTimetable(props.organizationId,props.eventId,props.taskId)).data;if(alive&&generation===n)value.value=result;}catch{if(alive&&generation===n)failed.value=true;}}
onMounted(()=>void load());watch(()=>props.revision,()=>void load());onBeforeUnmount(()=>{alive=false;clearPrivateView();});
const date=(s:string)=>formatDateTime(s,locale.value,{timeZone:value.value?.publishedWindow?.timezone??'UTC'});
</script>
<template><section data-task-timetable><h3>{{m.own}}</h3><p v-if="failed" role="alert">{{m.failed}}</p><template v-else-if="value"><p v-if="value.publishedWindow">{{date(value.publishedWindow.startsAt)}} — {{date(value.publishedWindow.endsAt)}} · {{value.publishedWindow.timezone}} · {{m.version}} {{value.publishedWindow.version}}</p><p v-else>{{m.noWindow}}</p></template><button class="button button-quiet" @click="load">{{m.refresh}}</button></section></template>
