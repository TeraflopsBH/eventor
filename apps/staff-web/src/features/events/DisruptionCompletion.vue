<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,ref,toRaw,watch} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError,type DisruptionCompletionCandidate,type DisruptionCompletionReview,type EventDisruptionNotice,type RecordDisruptionCompletionInput} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import {formatDateTime} from "../../i18n/format";
const props=defineProps<{eventId:string;receipt:EventDisruptionNotice;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];updated:[];denied:[failure:ApiError]}>();
const {t,locale}=useI18n();
const history=ref<DisruptionCompletionReview|null>(null),selected=ref(""),offset=ref(0),busy=ref(false),error=ref(""),message=ref(""),attempted=ref(false);
const heading=ref<HTMLElement|null>(null),reviewHeading=ref<HTMLElement|null>(null),select=ref<HTMLSelectElement|null>(null);
const review=ref<{eventId:string;context:DisruptionCompletionReview;candidate:DisruptionCompletionCandidate;body:RecordDisruptionCompletionInput;key:string}|null>(null);
const candidate=computed(()=>history.value?.decisions.find(item=>item.decision.decisionId===selected.value));
let active=true,generation=0;
const valid=(token:number)=>active&&token===generation;
function setBusy(value:boolean){busy.value=value;emit("busy",value);}
function clear(){history.value=null;review.value=null;selected.value="";attempted.value=false;}
watch([()=>props.eventId,()=>props.receipt.noticeId],()=>{generation++;clear();setBusy(false);error.value="";message.value="";});
onBeforeUnmount(()=>{active=false;generation++;if(busy.value)emit("busy",false);});
async function load(page=0){
 if(busy.value||props.disabled||review.value)return;const token=generation;setBusy(true);error.value="";message.value="";let denied:ApiError|undefined;
 try{const {data}=await api.readDisruptionCompletion(props.eventId,props.receipt.noticeId,page);if(!valid(token))return;history.value=data;selected.value="";offset.value=page;await nextTick();if(valid(token))heading.value?.focus();}
 catch(failure){if(!valid(token))return;clear();error.value=failure instanceof ApiError?formatApiError(failure,t):t("disruptionCompletion.failed");if(failure instanceof ApiError&&[401,403].includes(failure.status))denied=failure;}
 finally{if(valid(token))setBusy(false);}
 if(valid(token)&&denied)emit("denied",denied);
}
async function prepare(){
 const context=history.value,chosen=candidate.value;if(!context?.canRecordCompletion||!chosen||busy.value||props.disabled)return;
 review.value={eventId:props.eventId,context:structuredClone(toRaw(context)),candidate:structuredClone(toRaw(chosen)),body:{expectedPlanRevision:context.receipt.responsePlanRevision,decisionId:chosen.decision.decisionId,reviewFingerprint:chosen.reviewFingerprint},key:crypto.randomUUID()};
 attempted.value=false;error.value="";const token=generation;await nextTick();if(valid(token))reviewHeading.value?.focus();
}
async function edit(){if(busy.value||props.disabled||attempted.value)return;review.value=null;const token=generation;await nextTick();if(valid(token))select.value?.focus();}
async function confirm(){
 const chosen=review.value;if(!chosen||busy.value||props.disabled)return;const token=generation;setBusy(true);attempted.value=true;error.value="";let denied:ApiError|undefined,refresh=false;
 try{await api.recordDisruptionCompletion(chosen.eventId,chosen.context.receipt.noticeId,chosen.body,chosen.key);if(!valid(token))return;clear();message.value=t("disruptionCompletion.saved");refresh=true;}
 catch(failure){if(!valid(token))return;
  if(failure instanceof ApiError&&[401,403].includes(failure.status)){clear();error.value=formatApiError(failure,t);denied=failure;}
  else if(failure instanceof ApiError&&[400,404,409,412,422].includes(failure.status)){clear();error.value=t("disruptionCompletion.stale");refresh=true;}
  else error.value=t("disruptionCompletion.uncertain");
 }finally{if(valid(token))setBusy(false);}
 if(valid(token)&&denied)emit("denied",denied);else if(valid(token)&&refresh)emit("updated");
}
const date=(value:string,zone?:string)=>formatDateTime(value,locale.value,zone);
const label=(item:DisruptionCompletionCandidate)=>`${t(`eventChanges.outcomes.${item.decision.decisionKind==='rescheduled'?'scheduled':item.decision.decisionKind}`)} · ${date(item.decision.effectiveAt)} · ${item.decision.reasonCode}`;
</script>
<template>
 <section class="disruption-completion" :aria-labelledby="`disruption-completion-${receipt.noticeId}`" :aria-busy="busy">
  <h5 :id="`disruption-completion-${receipt.noticeId}`" ref="heading" tabindex="-1">{{t("disruptionCompletion.title")}}</h5><p>{{t("disruptionCompletion.help")}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="message" role="status">{{message}}</p>
  <button v-if="!history" type="button" class="button button-secondary" :disabled="busy||disabled" @click="load()">{{t("disruptionCompletion.open")}}</button>
  <div v-if="review" class="completion-review">
   <h6 ref="reviewHeading" tabindex="-1">{{t("disruptionCompletion.review")}}</h6><p>{{t("disruptionCompletion.reviewHelp")}}</p>
   <dl><dt>{{t("eventChanges.event")}}</dt><dd>{{review.context.eventTitle}}</dd><dt>{{t("disruptionCompletion.currentEventState")}}</dt><dd>{{t(`events.status.${review.context.eventStatus}`)}}</dd><dt>{{t("eventDisruptionInbox.receivedAt")}}</dt><dd>{{date(review.context.receipt.createdAt)}}</dd><dt>{{t("disruptionCompletion.previousPlan")}}</dt><dd>{{t(`disruptionResponse.kinds.${review.context.receipt.resolutionKind}`)}} ({{review.body.expectedPlanRevision}})</dd><dt>{{t("disruptionCompletion.executedOutcome")}}</dt><dd>{{label(review.candidate)}}</dd><dt>{{t("disruptionCompletion.result")}}</dt><dd>{{t(`disruptionCompletion.outcomes.${review.candidate.resolutionKind}`)}}</dd></dl>
   <p v-if="review.context.receipt.sourceNotice" class="text">{{review.context.receipt.sourceNotice.publicSummary}}</p><p v-if="review.candidate.decision.publicMessage" class="text">{{review.candidate.decision.publicMessage}}</p>
   <p v-if="review.candidate.decision.originalSchedule">{{t("eventChanges.originalSchedule")}}: {{date(review.candidate.decision.originalSchedule.startsAt,review.candidate.decision.originalSchedule.timezoneName)}} – {{date(review.candidate.decision.originalSchedule.endsAt,review.candidate.decision.originalSchedule.timezoneName)}} ({{review.candidate.decision.originalSchedule.timezoneName}})</p>
   <p v-if="review.candidate.decision.replacementSchedule">{{t("eventChanges.replacementSchedule")}}: {{date(review.candidate.decision.replacementSchedule.startsAt,review.candidate.decision.replacementSchedule.timezoneName)}} – {{date(review.candidate.decision.replacementSchedule.endsAt,review.candidate.decision.replacementSchedule.timezoneName)}} ({{review.candidate.decision.replacementSchedule.timezoneName}})</p><p v-else-if="review.candidate.decision.decisionKind==='postponed'">{{t("eventChanges.unknownReplacement")}}</p>
   <p>{{t("disruptionCompletion.separation")}}</p><div class="toolbar"><button type="button" class="button button-primary" :disabled="busy||disabled" @click="confirm">{{t(attempted?"disruptionCompletion.retry":"disruptionCompletion.confirm")}}</button><button v-if="!attempted" type="button" class="button button-secondary" :disabled="busy||disabled" @click="edit">{{t("common.edit")}}</button></div>
  </div>
  <template v-else-if="history">
   <div v-if="history.completion" class="completion-history"><h6>{{t("disruptionCompletion.recorded")}}</h6><p>{{date(history.completion.recordedAt)}}</p><p>{{t(`disruptionCompletion.outcomes.${history.completion.resolutionKind}`)}} · {{history.completion.decision.reasonCode}} · {{date(history.completion.decision.effectiveAt)}}</p><p>{{t("disruptionCompletion.retainedPlan",{kind:t(`disruptionResponse.kinds.${history.completion.previousResolutionKind}`),revision:history.completion.reviewedPlanRevision})}}</p><p>{{t("disruptionCompletion.separation")}}</p></div>
   <form v-else-if="history.canRecordCompletion&&history.decisions.length" @submit.prevent="prepare"><label :for="`completion-decision-${receipt.noticeId}`">{{t("disruptionCompletion.choose")}}</label><select :id="`completion-decision-${receipt.noticeId}`" ref="select" v-model="selected" required :disabled="busy||disabled"><option value="" disabled>{{t("disruptionCompletion.choosePlaceholder")}}</option><option v-for="item in history.decisions" :key="item.decision.decisionId" :value="item.decision.decisionId">{{label(item)}}</option></select><button type="submit" class="button button-secondary" :disabled="busy||disabled||!candidate">{{t("disruptionCompletion.review")}}</button></form>
   <p v-else>{{t(history.canRecordCompletion?"disruptionCompletion.noEvidence":"disruptionCompletion.legacyTerminal")}}</p>
   <div class="toolbar"><button type="button" class="button button-secondary" :disabled="busy||disabled" @click="load(0)">{{t("disruptionCompletion.reload")}}</button><template v-if="offset||history.nextOffset!==null"><button type="button" class="button button-secondary" :disabled="busy||disabled||!offset" @click="load(Math.max(0,offset-50))">{{t("registry.previous")}}</button><button type="button" class="button button-secondary" :disabled="busy||disabled||history.nextOffset===null" @click="load(history.nextOffset??0)">{{t("registry.next")}}</button></template></div>
  </template>
 </section>
</template>
<style scoped>
.disruption-completion,form {display:grid;grid-template-columns:minmax(0,1fr);gap:.6rem;min-width:0;overflow-wrap:anywhere;}
.completion-review,.completion-history {border:1px solid var(--border);border-radius:8px;padding:.75rem;min-width:0;}
h5,h6 {margin:.25rem 0;font-size:1rem;}h5:focus,h6:focus {outline:2px solid var(--accent);outline-offset:3px;}
dl {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:.5rem;}dd {margin:0;min-width:0;}dt {font-weight:600;}dt,dd {font-size:1rem;line-height:1.5;}.text {white-space:pre-wrap;}.toolbar {display:flex;flex-wrap:wrap;gap:.5rem;}select {max-width:100%;min-width:0;}
@media(max-width:600px){dl {grid-template-columns:minmax(0,1fr);}}
</style>
