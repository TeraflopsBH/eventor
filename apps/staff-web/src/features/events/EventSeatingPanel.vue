<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type EventSeatingState,type EventSeatingEnableBody,type EventSeatingReceipt} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
const props=defineProps<{organizationId:string;eventId:string}>();
const emit=defineEmits<{accessLost:[message:string]}>();const {t}=useI18n();
const state=ref<EventSeatingState|null>(null),busy=ref(false),error=ref(''),ack=ref(false),receipt=ref<EventSeatingReceipt|null>(null);
const pending=ref<{body:EventSeatingEnableBody;key:string}|null>(null);let active=true,generation=0;
const scope=()=>({org:props.organizationId,event:props.eventId,generation:++generation});type Scope=ReturnType<typeof scope>;
const current=(s:Scope)=>active&&s.org===props.organizationId&&s.event===props.eventId&&s.generation===generation;
function clear():void{generation++;state.value=null;pending.value=null;receipt.value=null;busy.value=false;error.value='';ack.value=false;}
function requestLeave():boolean{return !pending.value||window.confirm(t('allocation.leaveUncertain'));}
defineExpose({requestLeave});
async function perform(run:(s:Scope)=>Promise<void>):Promise<void>{if(busy.value)return;const s=scope();busy.value=true;error.value='';
 try{await run(s);}catch(failure){if(!current(s))return;const message=failure instanceof ApiError?formatApiError(failure,t):t('allocation.failed');
  if(failure instanceof ApiError&&[401,403,404,410].includes(failure.status)){clear();emit('accessLost',message);return;}
  if(failure instanceof ApiError&&failure.status>=400&&failure.status<500)pending.value=null;
  error.value=message;
 }finally{if(current(s))busy.value=false;}}
async function read(s:Scope):Promise<void>{const r=await api.getEventSeatingState(s.org,s.event);if(current(s))state.value=r.data;}
async function retry():Promise<void>{const recipe=pending.value;if(!recipe)return;await perform(async s=>{const r=await api.enableEventSeating(s.org,s.event,recipe.body,recipe.key);if(!current(s))return;receipt.value=r.data;pending.value=null;ack.value=false;await read(s);});}
function enable():void{if(!ack.value||busy.value||pending.value)return;pending.value={body:{commandId:crypto.randomUUID(),confirmed:true},key:crypto.randomUUID()};void retry();}
function unload(event:BeforeUnloadEvent):void{if(pending.value){event.preventDefault();event.returnValue='';}}
watch(()=>[props.organizationId,props.eventId],()=>{clear();void perform(read);});
onMounted(()=>{window.addEventListener('beforeunload',unload);void perform(read);});onBeforeUnmount(()=>{active=false;clear();window.removeEventListener('beforeunload',unload);});
</script>
<template>
 <section class="card seating-panel" :aria-label="t('allocation.seatingTitle')" :aria-busy="busy"><h3>{{t('allocation.seatingTitle')}}</h3><p>{{t('allocation.seatingScope')}}</p><p v-if="error" role="alert">{{error}}</p><p v-if="state" role="status">{{t(state.enabled?'allocation.seatingEnabled':'allocation.seatingDisabled')}}</p><template v-if="state?.canEnable"><label class="check"><input v-model="ack" type="checkbox" :disabled="busy||!!pending">{{t('allocation.seatingAck')}}</label><button :disabled="busy||!!pending||!ack" @click="enable">{{t('allocation.seatingEnable')}}</button></template><template v-if="pending"><p role="status">{{t('allocation.uncertain')}}</p><button :disabled="busy" @click="retry">{{t('allocation.retry')}}</button></template><p v-if="receipt" role="status">{{t('allocation.receipt')}}: {{receipt.commandId}}</p>
 </section>
</template>
<style scoped>.seating-panel{padding:1rem;border:1px solid #cbd5e1;overflow-wrap:anywhere}.check{display:flex;gap:.5rem}button{margin-top:.75rem;padding:.5rem}</style>
