<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError} from '../../api';
import {formatPlanInstant} from './production-plan-time';
import {staffingEn,staffingBs} from './staffing-messages';
import type {TaskStaffing,StaffingCommand,StaffingResponseReceipt} from '../../../../../packages/contracts/internal-staffing.js';
const props=defineProps<{organizationId:string;eventId:string;taskId:string;disabled:boolean}>(),emit=defineEmits<{busy:[boolean]}>();
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?staffingBs:staffingEn);
const value=ref<TaskStaffing|null>(null),busy=ref(false),error=ref<keyof typeof staffingEn|''>(''),reason=ref(''),ack=ref(false),offset=ref(0),receipt=ref<StaffingResponseReceipt|null>(null);
const pending=ref<{body:StaffingCommand<'acknowledge'|'unavailable'>;key:string}|null>(null),feedback=ref<HTMLElement|null>(null),form=ref<HTMLFormElement|null>(null);
const dirty=computed(()=>!!reason.value||ack.value||!!pending.value),blocked=computed(()=>busy.value||props.disabled||!!pending.value),shift=computed(()=>value.value?.publishedShift??null);
let generation=0,alive=true;const scope=()=>({generation,org:props.organizationId,event:props.eventId,task:props.taskId}),current=(s:ReturnType<typeof scope>)=>alive&&generation===s.generation&&props.organizationId===s.org&&props.eventId===s.event&&props.taskId===s.task;
const date=(v:string|null)=>formatPlanInstant(v,locale.value,shift.value?.timezone??'UTC');
function clearPrivateView(){generation++;value.value=null;pending.value=null;receipt.value=null;reason.value='';ack.value=false;busy.value=false;emit('busy',false);}
function requestLeave(){return !dirty.value||window.confirm(pending.value?m.value.leavePending:m.value.leave);}
defineExpose({clearPrivateView,requestLeave});watch(pending,()=>emit('busy',!!pending.value));
async function focus(){await nextTick();feedback.value?.focus();}
async function failed(e:unknown,s:ReturnType<typeof scope>,write=false){if(!current(s))return;if(e instanceof ApiError&&[401,403,404].includes(e.status)){clearPrivateView();error.value='access';}else if(e instanceof ApiError&&e.status===409){pending.value=null;error.value='conflict';}else if(e instanceof ApiError&&[400,422].includes(e.status)){pending.value=null;error.value='invalid';}else error.value=write?'uncertain':'failed';await focus();}
async function load(page=0,afterWrite=false){if(!afterWrite&&!requestLeave())return;generation++;const s=scope();value.value=null;pending.value=null;reason.value='';ack.value=false;error.value='';if(!afterWrite)receipt.value=null;busy.value=true;
 try{const result=(await api.getOwnShift(s.org,s.event,s.task,page)).data;if(!current(s))return;value.value=result;offset.value=page;}catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}}
async function submit(action:'acknowledge'|'unavailable'){if(blocked.value||!value.value?.canReply||!shift.value||!ack.value||!form.value?.reportValidity())return;pending.value={key:crypto.randomUUID(),body:{commandId:crypto.randomUUID(),action,input:{publicationVersion:shift.value.publicationVersion,taskId:props.taskId,expectedResponseRevision:shift.value.response?.receipt.revision??0,reason:reason.value}}};await retry();}
async function retry(){if(busy.value||!pending.value)return;const s=scope(),request=pending.value;busy.value=true;error.value='';try{const result=(await api.executeStaffing(s.org,s.event,request.body,request.key)).data;if(!current(s))return;if(!('status'in result))throw Error('Unexpected staffing response');pending.value=null;receipt.value=result;await load(0,true);await focus();}catch(e){await failed(e,s,true);}finally{if(current(s))busy.value=false;}}
const beforeUnload=(e:BeforeUnloadEvent)=>{if(dirty.value){e.preventDefault();e.returnValue='';}};onMounted(()=>{window.addEventListener('beforeunload',beforeUnload);void load();});onBeforeUnmount(()=>{alive=false;clearPrivateView();window.removeEventListener('beforeunload',beforeUnload);});
</script>
<template>
 <section class="own-shift" :aria-busy="busy" data-own-shift><h3>{{m.own}}</h3><p>{{m.ownHelp}}</p><p ref="feedback" tabindex="-1" role="status">{{error?m[error]:receipt?m.ownSaved:''}}</p><p v-if="receipt">{{m.version}} {{receipt.publicationVersion}} · {{m[receipt.status]}} · {{date(receipt.recordedAt)}}</p>
  <button v-if="pending&&!busy" class="button button-primary" :disabled="props.disabled" @click="retry">{{m.ownRetry}}</button><button class="button button-quiet" :disabled="blocked" @click="load()">{{m.ownRefresh}}</button>
  <template v-if="value"><p v-if="!shift">{{m.noShift}}</p><template v-else><p>{{date(shift.startsAt)}} — {{date(shift.endsAt)}} · {{shift.timezone}} · {{m.version}} {{shift.publicationVersion}}</p><ul><li v-for="b in shift.breaks" :key="b.startsAt">{{m.break}}: {{date(b.startsAt)}} — {{date(b.endsAt)}}</li></ul><p>{{shift.response?m[shift.response.receipt.status]:m.awaiting}}</p><p v-if="shift.response">{{shift.response.reason}} · {{date(shift.response.receipt.recordedAt)}}</p><p v-if="!value.canReply" role="status">{{m.ownBlocked}}</p>
   <form v-else ref="form" @submit.prevent="submit('acknowledge')"><label>{{m.ownReason}}<input v-model="reason" required minlength="2" maxlength="2000" :disabled="blocked"></label><label class="check"><input v-model="ack" type="checkbox" :disabled="blocked">{{m.ownAck}}</label><button v-if="shift.response?.receipt.status!=='acknowledged'" type="submit" class="button button-primary" :disabled="blocked||!ack">{{m.acknowledge}}</button><button v-if="shift.response?.receipt.status!=='unavailable'" type="button" class="button button-quiet" :disabled="blocked||!ack" @click="submit('unavailable')">{{m.reportUnavailable}}</button></form>
  </template><details><summary>{{m.ownHistory}}</summary><ol><li v-for="h in value.history" :key="h.receipt.commandId">{{m.version}} {{h.receipt.publicationVersion}} · {{m[h.receipt.status]}} · {{date(h.receipt.recordedAt)}} · {{h.receipt.recordedByName}} · {{h.reason}}</li></ol><button v-if="offset>0" class="button button-quiet" :disabled="blocked" @click="load(Math.max(0,offset-50))">{{m.previous}}</button><button v-if="value.nextOffset!==null" class="button button-quiet" :disabled="blocked" @click="load(value.nextOffset)">{{m.next}}</button></details></template>
 </section>
</template>
<style scoped>
.own-shift,form{display:grid;gap:.7rem;min-width:0}.own-shift{border:1px solid #b7c8c1;padding:.8rem;border-radius:.5rem;overflow-wrap:anywhere}label{display:grid;gap:.3rem}input,button{font:inherit;min-height:2.6rem;max-width:100%;box-sizing:border-box}input{padding:.4rem;width:100%}.check{display:flex;gap:.6rem;align-items:start}.check input{width:auto;min-height:1.3rem;flex:none}button:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--accent);outline-offset:3px}button:disabled{opacity:.6}
</style>
