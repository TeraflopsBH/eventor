<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError} from '../../api';
import {formatDateTime} from '../../i18n/format';
import EventLocalDateTime from '../events/EventLocalDateTime.vue';
import type {TaskAccessCommand,TaskAccessContext,TaskAccessRequest,TaskAccessReview,TaskAccessReceipt} from '../../../../../packages/contracts/task-access.js';
const props=defineProps<{organizationId:string;eventId:string;taskId:string;revision:number;timezoneName:string;disabled:boolean}>();
const emit=defineEmits<{busy:[boolean]}>();
const en={title:'Task-only access',intro:'Access and responsibility are separate. Granting access does not assign this task.',
 refresh:'Refresh access',members:'Find a colleague',search:'Search',recipient:'Colleague',choose:'Choose a colleague…',expires:'Access ends (optional)',indefinite:'No recorded expiry',ceiling:'Your current delegation limit',reason:'Reason for access change',prepare:'Review task-only access',grant:'Grant task-only access',revoke:'Revoke this access source',cancel:'Back to preparation',review:'Review the exact access change',scope:'Permission to perform this task only. It does not grant event-wide access or assign responsibility.',ack:'I reviewed this colleague, task-only scope, expiry and reason.',other:'This colleague has another current task-permission source. Removing this source may leave access through that source; active membership and assignment remain necessary.',noOther:'No other current task-permission source was found. Active membership and assignment are still required.',sources:'Recorded access sources',empty:'No access sources created by this workflow.',active:'Active',expired:'Expired',revoked:'Revoked',saved:'The access change was recorded. Assign responsibility separately through the task editor.',failed:'Task access could not be loaded. Refresh to try again.',access:'Task access authority changed. Private access details have been cleared.',conflict:'The task, recipient or access sources changed. Refresh and review again.',invalid:'Check the colleague, expiry and reason.',uncertain:'The result is uncertain. Retry the exact original submission before preparing another change.',retry:'Retry original access submission',leave:'Discard unsaved task-access preparation?',leavePending:'This access change may already be recorded. Leave and inspect saved access sources on return?',nextMembers:'More colleagues',previous:'Previous',nextSources:'More access history',closed:'New access cannot be issued for a completed/cancelled task or cancelled/archived event.',recorded:'Recorded by',at:'Recorded at',loading:'Loading access…'};
const bs:Record<keyof typeof en,string>={title:'Pristup samo ovom zadatku',intro:'Pristup i zaduženje su odvojeni. Odobravanje pristupa ne dodjeljuje zadatak.',refresh:'Osvježi pristup',members:'Pronađi kolegu',search:'Pretraži',recipient:'Kolega',choose:'Odaberite kolegu…',expires:'Pristup ističe (neobavezno)',indefinite:'Bez evidentiranog isteka',ceiling:'Vaše trenutno ograničenje dodjele',reason:'Razlog promjene pristupa',prepare:'Pregledaj pristup zadatku',grant:'Odobri pristup samo zadatku',revoke:'Opozovi ovaj izvor pristupa',cancel:'Nazad na pripremu',review:'Pregled tačne promjene pristupa',scope:'Dozvola samo za rad na ovom zadatku. Ne odobrava pristup cijelom događaju niti dodjeljuje zaduženje.',ack:'Pregledao/la sam kolegu, opseg ovog zadatka, rok i razlog.',other:'Kolega ima drugi trenutni izvor dozvole za zadatak. Opoziv ovog izvora može zadržati pristup kroz drugi izvor; aktivno članstvo i zaduženje su i dalje potrebni.',noOther:'Nije pronađen drugi trenutni izvor dozvole za zadatak. Aktivno članstvo i zaduženje su i dalje potrebni.',sources:'Evidentirani izvori pristupa',empty:'Nema izvora pristupa kreiranih ovim postupkom.',active:'Aktivan',expired:'Istekao',revoked:'Opozvan',saved:'Promjena pristupa je evidentirana. Zaduženje dodijelite zasebno kroz uređivanje zadatka.',failed:'Pristup zadatku nije učitan. Osvježite za novi pokušaj.',access:'Ovlaštenje za pristup zadatku se promijenilo. Privatni detalji su uklonjeni.',conflict:'Zadatak, kolega ili izvori pristupa su promijenjeni. Osvježite i ponovo pregledajte.',invalid:'Provjerite kolegu, rok i razlog.',uncertain:'Ishod nije potvrđen. Ponovite potpuno isto izvorno slanje prije pripreme nove promjene.',retry:'Ponovi izvorno slanje pristupa',leave:'Odbaciti nesačuvanu pripremu pristupa zadatku?',leavePending:'Ova promjena je možda već evidentirana. Napustiti prikaz i pregledati sačuvane izvore po povratku?',nextMembers:'Više kolega',previous:'Prethodno',nextSources:'Više historije pristupa',closed:'Novi pristup nije moguć za završen/otkazan zadatak ili otkazan/arhiviran događaj.',recorded:'Evidentirao/la',at:'Vrijeme evidencije',loading:'Učitavanje pristupa…'};
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?bs:en);
const context=ref<TaskAccessContext|null>(null),busy=ref(false),error=ref<keyof typeof en|''>(''),receipt=ref<TaskAccessReceipt|null>(null),review=ref<TaskAccessReview|null>(null);
const member=ref(''),query=ref(''),localExpiry=ref(''),instant=ref(''),reason=ref(''),grantId=ref(''),ack=ref(false),memberOffset=ref(0),sourceOffset=ref(0);
const prepared=ref<TaskAccessRequest|null>(null),pending=ref<{body:TaskAccessCommand;key:string}|null>(null),feedback=ref<HTMLElement|null>(null);
let generation=0,alive=true;
const allowed=computed(()=>context.value?.canManage?context.value:null);
const blocked=computed(()=>busy.value||props.disabled||!!pending.value);
const canGrant=computed(()=>allowed.value&&!['completed','cancelled'].includes(allowed.value.task.status)&&!['cancelled','archived'].includes(allowed.value.eventStatus));
const dirty=computed(()=>!!(member.value||reason.value||localExpiry.value||grantId.value||review.value||pending.value));
const scope=()=>({generation,org:props.organizationId,event:props.eventId,task:props.taskId,revision:props.revision});
const current=(s:ReturnType<typeof scope>)=>alive&&generation===s.generation&&props.organizationId===s.org&&props.eventId===s.event&&props.taskId===s.task&&props.revision===s.revision;
const date=(s:string|null)=>s?formatDateTime(s,locale.value,{timeZone:props.timezoneName}):m.value.indefinite;
function clearPreparation(){member.value='';localExpiry.value='';instant.value='';reason.value='';grantId.value='';prepared.value=null;review.value=null;ack.value=false;}
function clearPrivateView(){generation++;context.value=null;query.value='';pending.value=null;receipt.value=null;busy.value=false;clearPreparation();emit('busy',false);}
function requestLeave(){return !dirty.value||window.confirm(pending.value?m.value.leavePending:m.value.leave);}
defineExpose({clearPrivateView,requestLeave});
watch([busy,pending],()=>emit('busy',busy.value||!!pending.value));
async function focus(){await nextTick();feedback.value?.focus();}
async function failed(e:unknown,s:ReturnType<typeof scope>,write=false){
 if(!current(s))return;
 if(e instanceof ApiError&&[401,403,404].includes(e.status)){clearPrivateView();error.value='access';}
 else if(e instanceof ApiError&&e.status===409){pending.value=null;review.value=null;prepared.value=null;context.value=null;error.value='conflict';}
 else if(e instanceof ApiError&&[400,422].includes(e.status)){pending.value=null;review.value=null;error.value='invalid';}
 else error.value=write?'uncertain':'failed';
 await focus();
}
async function load(mo=0,so=0,afterCommand=false){
 if(!afterCommand&&!requestLeave())return;generation++;clearPreparation();context.value=null;pending.value=null;if(!afterCommand)receipt.value=null;error.value='';
 const s=scope();busy.value=true;
 try{const value=(await api.getTaskAccess(s.org,s.event,s.task,query.value,mo,so)).data;if(!current(s))return;context.value=value;memberOffset.value=mo;sourceOffset.value=so;}
 catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
async function prepare(){
 if(blocked.value||!allowed.value)return;
 const value:TaskAccessRequest=grantId.value?{action:'revoke',input:{grantId:grantId.value,expectedRevision:props.revision,reason:reason.value}}:
  {action:'grant',input:{membershipId:member.value,expectedRevision:props.revision,expiresAt:localExpiry.value?instant.value:null,reason:reason.value}};
 const s=scope();busy.value=true;error.value='';receipt.value=null;
 try{const valueReview=(await api.reviewTaskAccess(s.org,s.event,s.task,value)).data;if(!current(s))return;prepared.value=value;review.value=valueReview;ack.value=false;await focus();}
 catch(e){await failed(e,s);}finally{if(current(s))busy.value=false;}
}
async function submit(retry=false){
 if(busy.value||(!retry&&(props.disabled||!review.value||!prepared.value||!ack.value)))return;
 if(!retry)pending.value={body:{...prepared.value!,commandId:crypto.randomUUID(),reviewFingerprint:review.value!.reviewFingerprint} as TaskAccessCommand,key:crypto.randomUUID()};
 if(!pending.value)return;const request=pending.value,s=scope();busy.value=true;error.value='';
 try{const value=(await api.executeTaskAccess(s.org,s.event,s.task,request.body,request.key)).data;if(!current(s))return;
  pending.value=null;receipt.value=value;clearPreparation();busy.value=false;await load(0,0,true);await focus();
 }catch(e){await failed(e,s,true);}finally{if(current(s))busy.value=false;}
}
function chooseRevoke(id:string){if(blocked.value||!requestLeave())return;clearPreparation();receipt.value=null;grantId.value=id;}
function back(){if(blocked.value)return;review.value=null;prepared.value=null;ack.value=false;}
const beforeUnload=(e:BeforeUnloadEvent)=>{if(dirty.value){e.preventDefault();e.returnValue='';}};
onMounted(()=>{window.addEventListener('beforeunload',beforeUnload);void load();});
onBeforeUnmount(()=>{alive=false;clearPrivateView();window.removeEventListener('beforeunload',beforeUnload);});
watch(()=>props.revision,()=>{if(alive){clearPrivateView();void load();}});
</script>
<template>
 <section v-if="allowed||error||receipt||busy" class="task-access" :aria-busy="busy" data-task-access>
  <h3>{{m.title}}</h3><p>{{m.intro}}</p>
  <div ref="feedback" tabindex="-1" aria-live="polite"><p v-if="error" role="alert">{{m[error]}}</p><p v-if="receipt" role="status" data-task-access-receipt>{{m.saved}} {{m.recorded}}: {{receipt.recordedByName}} · {{m.at}}: {{date(receipt.recordedAt)}}</p></div>
  <p v-if="busy">{{m.loading}}</p>
  <button v-if="pending&&!busy" class="button button-primary" @click="submit(true)">{{m.retry}}</button>
  <button class="button button-quiet" :disabled="blocked" @click="load()">{{m.refresh}}</button>
  <template v-if="allowed">
   <p class="muted">{{m.ceiling}}: {{date(allowed.ceilingExpiresAt)}}</p>
   <form v-if="!review&&(canGrant||grantId)" @submit.prevent="prepare">
    <template v-if="!grantId">
     <label>{{m.members}}<input v-model="query" maxlength="100" :disabled="blocked"></label>
     <button type="button" class="button button-quiet" :disabled="blocked" @click="load(0,sourceOffset)">{{m.search}}</button>
     <label>{{m.recipient}}<select v-model="member" :aria-label="m.recipient" required :disabled="blocked"><option value="">{{m.choose}}</option><option v-for="person in allowed.members" :key="person.membershipId" :value="person.membershipId">{{person.displayName}}</option></select></label>
     <div><button v-if="memberOffset>0" type="button" class="button button-quiet" :disabled="blocked" @click="load(Math.max(0,memberOffset-50),sourceOffset)">{{m.previous}}</button><button v-if="allowed.memberNextOffset!==null" type="button" class="button button-quiet" :disabled="blocked" @click="load(allowed.memberNextOffset,sourceOffset)">{{m.nextMembers}}</button></div>
     <EventLocalDateTime v-model="localExpiry" v-model:instant="instant" :label="m.expires" :time-zone="timezoneName" :disabled="blocked" :recorded-instant="null"/>
    </template>
    <label>{{m.reason}}<input v-model="reason" required minlength="2" maxlength="2000" :disabled="blocked"></label>
    <button class="button button-primary" type="submit" :disabled="blocked">{{m.prepare}}</button>
    <button v-if="grantId" class="button button-quiet" type="button" :disabled="blocked" @click="clearPreparation">{{m.cancel}}</button>
   </form>
   <p v-else-if="!review&&!canGrant" class="muted">{{m.closed}}</p>
   <section v-if="review" data-task-access-review>
    <h4>{{m.review}}</h4><p>{{review.proposal.recipient.displayName}} · {{review.proposal.task.label}}</p><p>{{m.scope}}</p>
    <p>{{m.expires}}: {{date(review.proposal.action==='grant'?review.proposal.expiresAt:review.proposal.source?.expiresAt??null)}}</p>
    <p>{{review.proposal.input.reason}}</p><p>{{review.proposal.hasOtherTaskAccess?m.other:m.noOther}}</p>
    <label class="check"><input v-model="ack" type="checkbox" :disabled="blocked">{{m.ack}}</label>
    <button class="button button-primary" :disabled="blocked||!ack" @click="submit()">{{review.proposal.action==='grant'?m.grant:m.revoke}}</button>
    <button class="button button-quiet" :disabled="blocked" @click="back">{{m.cancel}}</button>
   </section>
   <h4>{{m.sources}}</h4><p v-if="!allowed.sources.length">{{m.empty}}</p>
   <ul><li v-for="source in allowed.sources" :key="source.grantId"><strong>{{source.displayNameSnapshot}}</strong> · {{m[source.state]}} · {{date(source.expiresAt)}}<p>{{m.recorded}}: {{source.recordedByName}} · {{date(source.createdAt)}} — {{source.reason}}</p><p v-if="source.revokedAt">{{m.revoked}}: {{source.revokedByName}} · {{date(source.revokedAt)}} — {{source.revocationReason}}</p>
    <button v-if="source.state!=='revoked'" class="button button-quiet" :disabled="blocked" @click="chooseRevoke(source.grantId)">{{m.revoke}}</button>
   </li></ul>
   <nav><button v-if="sourceOffset>0" class="button button-quiet" :disabled="blocked" @click="load(memberOffset,Math.max(0,sourceOffset-50))">{{m.previous}}</button><button v-if="allowed.sourceNextOffset!==null" class="button button-quiet" :disabled="blocked" @click="load(memberOffset,allowed.sourceNextOffset)">{{m.nextSources}}</button></nav>
  </template>
 </section>
</template>
<style scoped>
.task-access{border-top:1px solid var(--border);padding-top:1rem;margin-top:1rem;overflow-wrap:anywhere}.task-access form{display:grid;gap:.7rem;max-width:40rem}.task-access label{display:grid;gap:.3rem}.task-access input,.task-access select{max-width:100%;min-width:0;box-sizing:border-box}.task-access button{max-width:100%;white-space:normal;margin:.2rem}.task-access .check{display:flex;align-items:flex-start;gap:.6rem}.check input{width:auto;flex-shrink:0}.muted{color:var(--muted)}[role=alert]{color:var(--text);padding:.6rem;border-left:3px solid var(--accent)}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:3px}li{margin:.5rem 0}
</style>
