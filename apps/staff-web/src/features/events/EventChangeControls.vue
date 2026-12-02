<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,toRaw,watch} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError,type OrganizerEvent,type CreateEventChangeInput,type EventChangeKind,type EventChangeReconfirmation,type EventChangeReview,type EventChangeReviewRequest,type ExecutedEventChangeDecision,type EventChangeExecutionReview,type EventChangeWithdrawalDetails} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import {formatDateTime} from "../../i18n/format";
import {zonedLocalDateTimeToIso} from "../../local-date-time";
import EventChangeConfirmation from "./EventChangeConfirmation.vue";
const props=defineProps<{organizationId:string;event:OrganizerEvent;disabled:boolean;refreshEvents:()=>Promise<void>}>();
const emit=defineEmits<{busy:[value:boolean]}>();const {t,locale}=useI18n();
type ActiveStatus="submitted"|"under_review"|"approved";
type Common={eventId:string;eventTitle:string;key:string;kind:EventChangeKind;reasonCode:string;publicMessage:string|null;internalReason:string|null};
type Review=(Common&{mode:"submit";body:CreateEventChangeInput})|(Common&{mode:"approve"|"reject";requestId:string;body:{reason:string}})|(Common&{mode:"withdraw";requestId:string;body:{changeKind:EventChangeKind;expectedStatus:ActiveStatus;reason:string}})|(Common&{mode:"execute";requestId:string;execution:EventChangeExecutionReview;body:{changeKind:EventChangeKind;expectedEventRevision:number;reviewFingerprint:string;prepareNotifications:boolean}|null});
const busy=ref(false),error=ref(""),notice=ref(""),heading=ref<HTMLElement|null>(null),editor=ref<HTMLElement|null>(null);
const context=ref<EventChangeReview|null>(null),decisions=ref<ExecutedEventChangeDecision[]>([]),decisionOffset=ref(0),decisionNext=ref<number|null>(null),requestOffset=ref(0);
const createOpen=ref(false),currentEvent=ref<OrganizerEvent|null>(null);
const form=ref({kind:"" as EventChangeKind|"",reasonCode:"",reasonInternal:"",publicMessage:"",knownReplacement:false,startsAt:"",endsAt:"",timezone:"",reconfirmationPolicy:"accepted_tentative" as EventChangeReconfirmation,materialChange:true});
const action=ref<{mode:"approve"|"reject"|"withdraw";request:EventChangeReviewRequest;reason:string;internalReason:string|null}|null>(null);
const privateHeading=ref<HTMLElement|null>(null);let privateReturnTarget:HTMLElement|null=null;
const explanation=ref<{requestId:string;text:string|null}|null>(null),withdrawal=ref<EventChangeWithdrawalDetails|null>(null);
const review=ref<Review|null>(null),attempted=ref(false),notificationChoice=ref<""|"prepare"|"separate">("");
const canCreate=computed(()=>context.value&&(context.value.canSubmitCancellation||context.value.canSubmitPostponement));
const knownReplacement=computed(()=>form.value.kind==="reschedule"||(form.value.kind==="postpone"&&form.value.knownReplacement));
let active=true,generation=0;
const valid=(token:number)=>active&&token===generation;
function setBusy(value:boolean){busy.value=value;emit("busy",value);}
function clearCaptured(){review.value=null;action.value=null;createOpen.value=false;attempted.value=false;notificationChoice.value="";}
function clearSensitive(){privateReturnTarget=null;clearCaptured();context.value=null;decisions.value=[];currentEvent.value=null;explanation.value=null;withdrawal.value=null;form.value.reasonInternal="";}
onBeforeUnmount(()=>{active=false;generation++;if(busy.value)emit("busy",false);});
watch([()=>props.organizationId,()=>props.event.eventId],()=>{generation++;clearSensitive();setBusy(false);});
function failed(failure:unknown){if(failure instanceof ApiError&&[401,403].includes(failure.status))clearSensitive();error.value=failure instanceof ApiError?formatApiError(failure,t):t("eventChanges.failed");}
async function load(token:number,page=0,decisionPage=0){
 const eventId=props.event.eventId;const [requests,history]=await Promise.all([api.listEventChangeRequests(eventId,page),api.listEventChangeDecisions(eventId,decisionPage)]);if(!valid(token))return;
 context.value=requests.data;decisions.value=history.data.decisions;requestOffset.value=page;decisionOffset.value=decisionPage;decisionNext.value=history.data.nextOffset;
}
async function run(operation:(token:number)=>Promise<void>){if(busy.value||props.disabled||review.value)return;const token=generation;setBusy(true);error.value="";notice.value="";try{await operation(token);}catch(failure){if(valid(token))failed(failure);}finally{if(valid(token))setBusy(false);}}
function reload(page=0,decisionPage=0){clearCaptured();explanation.value=null;withdrawal.value=null;void run(token=>load(token,page,decisionPage));}
async function openCreate(){await run(async token=>{
 const eventId=props.event.eventId;const [events,requests]=await Promise.all([api.getOrganizerEvents(props.organizationId),api.listEventChangeRequests(eventId,0)]);if(!valid(token))return;
 const current=events.data.find(item=>item.eventId===eventId);if(!current)throw new ApiError("",403,"FORBIDDEN");if(current.currentRevision!==requests.data.eventRevision)throw new ApiError("",412,"STALE_REVISION");
 context.value=requests.data;requestOffset.value=0;if(!requests.data.canSubmitCancellation&&!requests.data.canSubmitPostponement){notice.value=t("eventChanges.newUnavailable");return;}
 currentEvent.value=structuredClone(current);form.value={kind:"",reasonCode:"",reasonInternal:"",publicMessage:"",knownReplacement:false,startsAt:"",endsAt:"",timezone:current.scheduleTimezoneName??current.timezoneName??"",reconfirmationPolicy:"accepted_tentative",materialChange:true};
 action.value=null;explanation.value=null;withdrawal.value=null;createOpen.value=true;await nextTick();if(valid(token))editor.value?.focus();
});}
function prepareCreate(){
 if(busy.value||props.disabled||!context.value||!currentEvent.value||!form.value.kind)return;
 const kind=form.value.kind;if(kind==="cancel"?!context.value.canSubmitCancellation:!context.value.canSubmitPostponement)return;
 const body:CreateEventChangeInput={changeKind:kind,expectedEventRevision:context.value.eventRevision,reasonCode:form.value.reasonCode.trim()};
 if(form.value.reasonInternal.trim())body.reasonInternal=form.value.reasonInternal.trim();if(form.value.publicMessage.trim())body.publicMessage=form.value.publicMessage.trim();
 try{if(knownReplacement.value){const startsAt=zonedLocalDateTimeToIso(form.value.startsAt,form.value.timezone.trim()),endsAt=zonedLocalDateTimeToIso(form.value.endsAt,form.value.timezone.trim());if(endsAt<=startsAt)throw new Error();body.replacementSchedule={startsAt,endsAt,timezone:form.value.timezone.trim(),venueSummary:structuredClone(toRaw(currentEvent.value.venueSummary??{})),materialChange:form.value.materialChange,reconfirmationPolicy:form.value.reconfirmationPolicy};}}
 catch{error.value=t("eventChanges.invalidDate");return;}
 error.value="";attempted.value=false;review.value={mode:"submit",eventId:props.event.eventId,eventTitle:currentEvent.value.title,key:crypto.randomUUID(),kind,reasonCode:body.reasonCode,publicMessage:body.publicMessage??null,internalReason:body.reasonInternal??null,body};
}
async function openAction(request:EventChangeReviewRequest,mode:"approve"|"reject"|"withdraw"){await run(async token=>{
 if(mode==="withdraw"?!request.canWithdraw:!request.canApprove)return;
 const internal=request.canReadInternalReason?(await api.getEventChangeInternalReason(props.event.eventId,request.changeRequestId,request.changeKind)).data.internalReason:null;if(!valid(token))return;
 createOpen.value=false;explanation.value=null;withdrawal.value=null;action.value={mode,request:structuredClone(toRaw(request)),reason:"",internalReason:internal};await nextTick();if(valid(token))editor.value?.focus();
});}
function prepareAction(){const draft=action.value;if(!draft||busy.value||props.disabled)return;const reason=draft.reason.trim();if(reason.length<3){error.value=t("eventChanges.reasonRequired");return;}
 const common:Common={eventId:props.event.eventId,eventTitle:props.event.title,key:crypto.randomUUID(),kind:draft.request.changeKind,reasonCode:draft.request.reasonCode,publicMessage:draft.request.publicMessage,internalReason:draft.internalReason};
 if(draft.mode==="withdraw"){const status=draft.request.status;if(!["submitted","under_review","approved"].includes(status))return;review.value={...common,mode:"withdraw",requestId:draft.request.changeRequestId,body:{changeKind:draft.request.changeKind,expectedStatus:status as ActiveStatus,reason}};}
 else review.value={...common,mode:draft.mode,requestId:draft.request.changeRequestId,body:{reason}};attempted.value=false;error.value="";
}
async function openExecution(request:EventChangeReviewRequest){await run(async token=>{
 if(!request.canPreviewExecution)return;const eventId=props.event.eventId;const [execution,internal]=await Promise.all([api.reviewEventChangeExecution(eventId,request.changeRequestId,request.changeKind),request.canReadInternalReason?api.getEventChangeInternalReason(eventId,request.changeRequestId,request.changeKind):Promise.resolve(null)]);if(!valid(token))return;
 clearCaptured();explanation.value=null;withdrawal.value=null;review.value={mode:"execute",eventId,eventTitle:execution.data.eventTitle,key:crypto.randomUUID(),kind:execution.data.changeKind,reasonCode:execution.data.reasonCode,publicMessage:execution.data.publicMessage,internalReason:internal?.data.internalReason??null,requestId:request.changeRequestId,execution:execution.data,body:null};
});}
function chooseNotifications(choice:"prepare"|"separate"){const captured=review.value;if(!captured||captured.mode!=="execute"||attempted.value||busy.value||props.disabled)return;notificationChoice.value=choice;captured.body={changeKind:captured.kind,expectedEventRevision:captured.execution.eventRevision,reviewFingerprint:captured.execution.reviewFingerprint,prepareNotifications:choice==="prepare"};}
async function edit(){if(attempted.value||busy.value||props.disabled)return;review.value=null;await nextTick();if(active)(editor.value??heading.value)?.focus();}
const reviewReplacement=computed(()=>{const captured=review.value;if(!captured)return null;if(captured.mode==="execute")return captured.execution.replacementSchedule;if(captured.mode==="submit"&&captured.body.replacementSchedule){const value=captured.body.replacementSchedule;return{startsAt:value.startsAt,endsAt:value.endsAt,timezoneName:value.timezone,materialChange:value.materialChange,reconfirmationPolicy:value.reconfirmationPolicy};}return action.value?.request.replacementSchedule??null;});
const canConfirm=computed(()=>{const captured=review.value;return !!captured&&(captured.mode!=="execute"||(captured.execution.canExecute&&captured.body!==null));});
async function confirm(){
 const captured=review.value;if(!captured||!canConfirm.value||busy.value||props.disabled)return;const token=generation;setBusy(true);attempted.value=true;error.value="";let committed=false;
 try{
  if(captured.mode==="submit")await api.createEventChange(captured.eventId,captured.body,captured.key);
  else if(captured.mode==="approve"||captured.mode==="reject")await api.decideEventChange(captured.requestId,captured.mode,captured.body,captured.key);
  else if(captured.mode==="withdraw")await api.withdrawEventChange(captured.eventId,captured.requestId,captured.body,captured.key);
  else if(captured.mode==="execute"){if(!captured.body)return;await api.executeReviewedEventChange(captured.eventId,captured.requestId,captured.body,captured.key);}
  if(!valid(token))return;committed=true;const prepared=captured.mode==="execute"&&captured.body?.prepareNotifications;clearCaptured();explanation.value=null;withdrawal.value=null;notice.value=t(prepared?"eventChanges.executedCampaign":`eventChanges.done.${captured.mode}`);
  if(captured.mode==="execute"){await props.refreshEvents();if(!valid(token))return;emit("busy",true);}
  await load(token);
 }catch(failure){if(!valid(token))return;
  if(committed){failed(failure);}
  else if(failure instanceof ApiError&&[401,403].includes(failure.status)){failed(failure);}
  else if(failure instanceof ApiError&&[400,404,409,412,422].includes(failure.status)){clearCaptured();error.value=t("eventChanges.stale");try{await load(token);}catch(readFailure){if(valid(token))failed(readFailure);}}
  else error.value=t("eventChanges.uncertain");
 }finally{if(valid(token))setBusy(false);}
}
function capturePrivateReturn(event:Event){privateReturnTarget=event.currentTarget instanceof HTMLElement?event.currentTarget:null;}
async function focusPrivate(token:number){await nextTick();if(valid(token))privateHeading.value?.focus();}
async function closePrivate(){explanation.value=null;withdrawal.value=null;await nextTick();if(active&&privateReturnTarget?.isConnected)privateReturnTarget.focus();privateReturnTarget=null;}
function showReason(request:EventChangeReviewRequest,event:Event){capturePrivateReturn(event);void run(async token=>{const result=await api.getEventChangeInternalReason(props.event.eventId,request.changeRequestId,request.changeKind);if(valid(token)){explanation.value={requestId:request.changeRequestId,text:result.data.internalReason};withdrawal.value=null;await focusPrivate(token);}});}
function showWithdrawal(request:EventChangeReviewRequest,event:Event){capturePrivateReturn(event);void run(async token=>{const result=await api.getEventChangeWithdrawal(props.event.eventId,request.changeRequestId,request.changeKind);if(valid(token)){withdrawal.value=result.data;explanation.value=null;await focusPrivate(token);}});}
const date=(value:string,zone?:string)=>formatDateTime(value,locale.value,zone);
onMounted(()=>{heading.value?.focus();void run(token=>load(token));});
</script>
<template>
 <section class="event-change-controls" aria-labelledby="event-change-controls-heading" :aria-busy="busy">
  <h3 id="event-change-controls-heading" ref="heading" tabindex="-1">{{t("eventChanges.title",{event:event.title})}}</h3><p>{{t("eventChanges.help")}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="notice" role="status">{{notice}}</p>
  <div class="toolbar"><button type="button" class="button button-secondary" :disabled="busy||disabled||!!review" @click="reload()">{{t("eventChanges.reload")}}</button><button v-if="canCreate&&!review" type="button" class="button button-secondary" :disabled="busy||disabled" @click="openCreate">{{t("eventChanges.propose")}}</button></div>
  <EventChangeConfirmation v-if="review" :key="review.key" :mode="review.mode" :event-title="review.eventTitle" :change-kind="review.kind" :reason-code="review.reasonCode" :public-message="review.publicMessage" :internal-reason="review.internalReason" :reason="review.mode==='approve'||review.mode==='reject'||review.mode==='withdraw'?review.body.reason:undefined" :replacement="reviewReplacement" :execution="review.mode==='execute'?review.execution:undefined" :notification-choice="notificationChoice" :busy="busy||disabled" :attempted="attempted" :can-confirm="canConfirm" @confirm="confirm" @edit="edit" @notifications="chooseNotifications" />
  <template v-else-if="context">
   <form v-if="createOpen" class="change-create-form" @submit.prevent="prepareCreate">
    <label for="event-change-kind">{{t("eventChanges.kind")}}</label><select id="event-change-kind" ref="editor" v-model="form.kind" required :disabled="busy||disabled"><option value="" disabled>{{t("eventChanges.chooseKind")}}</option><option v-if="context.canSubmitCancellation" value="cancel">{{t("eventChanges.kinds.cancel")}}</option><template v-if="context.canSubmitPostponement"><option value="postpone">{{t("eventChanges.kinds.postpone")}}</option><option value="reschedule">{{t("eventChanges.kinds.reschedule")}}</option></template></select>
    <label for="event-change-category">{{t("eventChanges.reasonCategory")}}</label><input id="event-change-category" v-model="form.reasonCode" required minlength="2" maxlength="100" :disabled="busy||disabled">
    <label for="event-change-internal">{{t("eventChanges.internalReason")}}</label><textarea id="event-change-internal" v-model="form.reasonInternal" maxlength="4000" :disabled="busy||disabled"/><p class="muted">{{t("eventChanges.internalHelp")}}</p>
    <label for="event-change-message">{{t("eventChanges.publicMessage")}}</label><textarea id="event-change-message" v-model="form.publicMessage" maxlength="4000" :disabled="busy||disabled"/><p class="muted">{{t("eventChanges.publicHelp")}}</p>
    <label v-if="form.kind==='postpone'" class="checkbox"><input v-model="form.knownReplacement" type="checkbox" :disabled="busy||disabled">{{t("eventChanges.knownReplacement")}}</label>
    <template v-if="knownReplacement"><label for="event-change-start">{{t("eventChanges.startsAt")}}</label><input id="event-change-start" v-model="form.startsAt" type="datetime-local" required :disabled="busy||disabled"><label for="event-change-end">{{t("eventChanges.endsAt")}}</label><input id="event-change-end" v-model="form.endsAt" type="datetime-local" required :disabled="busy||disabled"><label for="event-change-timezone">{{t("eventChanges.timezone")}}</label><input id="event-change-timezone" v-model="form.timezone" required maxlength="100" :disabled="busy||disabled"><p>{{t("eventChanges.venueRetained")}}</p><p>{{t("eventChanges.reconfirmation")}}: {{t("eventChanges.reconfirmationPolicies.accepted_tentative")}}</p></template>
    <p v-else-if="form.kind==='postpone'">{{t("eventChanges.unknownReplacement")}}</p><button type="submit" class="button button-primary" :disabled="busy||disabled||!form.kind">{{t("eventChanges.reviewTitles.submit")}}</button>
   </form>
   <form v-if="action" class="change-action-form" @submit.prevent="prepareAction"><h4>{{t(`eventChanges.reviewTitles.${action.mode}`)}}</h4><p>{{t(`eventChanges.kinds.${action.request.changeKind}`)}} · {{action.request.reasonCode}}</p><p v-if="action.internalReason" class="text">{{action.internalReason}}</p><label for="event-change-decision-reason">{{t(action.mode==='withdraw'?"eventChanges.withdrawalReason":"eventChanges.decisionReason")}}</label><textarea id="event-change-decision-reason" ref="editor" v-model="action.reason" required minlength="3" maxlength="2000" :disabled="busy||disabled"/><button type="submit" class="button button-primary" :disabled="busy||disabled">{{t(`eventChanges.reviewTitles.${action.mode}`)}}</button></form>
   <div v-if="explanation" class="private-explanation"><h4 ref="privateHeading" tabindex="-1">{{t("eventChanges.internalReason")}}</h4><p class="text">{{explanation.text??t("eventChanges.notSupplied")}}</p><button type="button" class="button button-secondary" @click="closePrivate">{{t("common.close")}}</button></div>
   <div v-if="withdrawal" class="private-explanation"><h4 ref="privateHeading" tabindex="-1">{{t("eventChanges.withdrawalDetails")}}</h4><p>{{t("eventChanges.recordedBy",{name:withdrawal.recordedByDisplayName??t("eventChanges.nameNotCaptured")})}} · {{date(withdrawal.withdrawnAt)}}</p><p class="text">{{withdrawal.reason}}</p><button type="button" class="button button-secondary" @click="closePrivate">{{t("common.close")}}</button></div>
   <h4>{{t("eventChanges.requests")}}</h4><p v-if="!context.requests.length">{{t("eventChanges.noRequests")}}</p>
   <ul v-else class="request-list"><li v-for="request in context.requests" :key="request.changeRequestId" class="change-request"><h5>{{t(`eventChanges.kinds.${request.changeKind}`)}} · {{t(`eventChanges.statuses.${request.status}`)}}</h5><p>{{request.reasonCode}} · {{date(request.submittedAt)}}</p><p v-if="request.publicMessage" class="text">{{request.publicMessage}}</p><p v-if="request.replacementSchedule">{{date(request.replacementSchedule.startsAt,request.replacementSchedule.timezoneName)}} – {{date(request.replacementSchedule.endsAt,request.replacementSchedule.timezoneName)}} ({{request.replacementSchedule.timezoneName}})</p><p v-else-if="request.changeKind==='postpone'">{{t("eventChanges.unknownReplacement")}}</p><div class="toolbar"><button v-if="request.canReadInternalReason" type="button" class="button button-secondary" :disabled="busy||disabled" @click="showReason(request,$event)">{{t("eventChanges.viewReason")}}</button><button v-if="request.canApprove" type="button" class="button button-secondary" :disabled="busy||disabled" @click="openAction(request,'approve')">{{t("eventChanges.approve")}}</button><button v-if="request.canApprove" type="button" class="button button-secondary" :disabled="busy||disabled" @click="openAction(request,'reject')">{{t("eventChanges.reject")}}</button><button v-if="request.canWithdraw" type="button" class="button button-secondary" :disabled="busy||disabled" @click="openAction(request,'withdraw')">{{t("eventChanges.withdraw")}}</button><button v-if="request.canReadWithdrawal" type="button" class="button button-secondary" :disabled="busy||disabled" @click="showWithdrawal(request,$event)">{{t("eventChanges.withdrawalDetails")}}</button><button v-if="request.canPreviewExecution" type="button" class="button button-secondary" :disabled="busy||disabled" @click="openExecution(request)">{{t("eventChanges.reviewTitles.execute")}}</button></div></li></ul>
   <div v-if="requestOffset||context.nextOffset!==null" class="toolbar"><button type="button" class="button button-secondary" :disabled="busy||disabled||!requestOffset" @click="reload(Math.max(0,requestOffset-50),decisionOffset)">{{t("registry.previous")}}</button><button type="button" class="button button-secondary" :disabled="busy||disabled||context.nextOffset===null" @click="reload(context.nextOffset??0,decisionOffset)">{{t("registry.next")}}</button></div>
   <h4>{{t("eventChanges.decisions")}}</h4><p v-if="!decisions.length">{{t("eventChanges.noDecisions")}}</p><ul v-else class="decision-list"><li v-for="decision in decisions" :key="decision.decisionId"><h5>{{t(`eventChanges.outcomes.${decision.decisionKind==='rescheduled'?'scheduled':decision.decisionKind}`)}} · {{date(decision.effectiveAt)}}</h5><p>{{decision.reasonCode}}</p><p v-if="decision.publicMessage" class="text">{{decision.publicMessage}}</p><p v-if="decision.replacementSchedule">{{date(decision.replacementSchedule.startsAt,decision.replacementSchedule.timezoneName)}} – {{date(decision.replacementSchedule.endsAt,decision.replacementSchedule.timezoneName)}} ({{decision.replacementSchedule.timezoneName}})</p></li></ul>
   <div v-if="decisionOffset||decisionNext!==null" class="toolbar"><button type="button" class="button button-secondary" :disabled="busy||disabled||!decisionOffset" @click="reload(requestOffset,Math.max(0,decisionOffset-50))">{{t("registry.previous")}}</button><button type="button" class="button button-secondary" :disabled="busy||disabled||decisionNext===null" @click="reload(requestOffset,decisionNext??0)">{{t("registry.next")}}</button></div>
  </template>
 </section>
</template>
<style scoped>
.event-change-controls {display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem;min-width:0;padding:1rem;border:1px solid var(--border);border-radius:10px;overflow-wrap:anywhere;}
h3:focus {outline:2px solid var(--accent);outline-offset:3px;}h4,h5 {margin:.25rem 0;font-size:1rem;}
form {display:grid;grid-template-columns:minmax(0,1fr);gap:.5rem;min-width:0;padding:.75rem;border:1px solid var(--border);border-radius:8px;}
.request-list,.decision-list {display:grid;gap:.75rem;list-style:none;padding:0;margin:0;}.change-request,.decision-list>li,.private-explanation {border:1px solid var(--border);border-radius:8px;padding:.75rem;min-width:0;}
.toolbar {display:flex;gap:.5rem;flex-wrap:wrap;}.text {white-space:pre-wrap;}.checkbox {display:flex;gap:.5rem;align-items:center;}input,select,textarea {max-width:100%;min-width:0;}
</style>
