<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,ref} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError,type DisruptionResponseHistory,type EventDisruptionNotice} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import {formatDateTime} from "../../i18n/format";
const props=defineProps<{eventId:string;eventTitle:string;receipt:EventDisruptionNotice;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];updated:[];denied:[failure:ApiError]}>();
const {t,locale}=useI18n();
const busy=ref(false),error=ref(""),message=ref(""),attempted=ref(false),offset=ref(0),heading=ref<HTMLElement|null>(null);
const select=ref<HTMLSelectElement|null>(null);
const history=ref<DisruptionResponseHistory|null>(null),selected=ref<EventDisruptionNotice["resolutionKind"]>("unresolved");
const review=ref<{eventId:string;eventTitle:string;receipt:EventDisruptionNotice;body:{expectedRevision:number;resolutionKind:EventDisruptionNotice["resolutionKind"]};key:string}|null>(null);
const kinds:EventDisruptionNotice["resolutionKind"][]=["unresolved","relocate","amend_booking","postpone","cancel_event"];
const editable=computed(()=>history.value&&["received","acknowledged","in_progress"].includes(history.value.receipt.status));
let active=true;onBeforeUnmount(()=>{active=false;if(busy.value)emit("busy",false);});
function setBusy(value:boolean){busy.value=value;emit("busy",value);}
function clear(){review.value=null;history.value=null;attempted.value=false;}
async function load(page=0){
 if(busy.value||props.disabled||review.value)return;setBusy(true);error.value="";message.value="";let denied:ApiError|undefined;
 try{const {data}=await api.listDisruptionResponsePlans(props.eventId,props.receipt.noticeId,page);if(!active)return;history.value=data;offset.value=page;selected.value=data.receipt.resolutionKind;}
 catch(failure){if(!active)return;clear();error.value=failure instanceof ApiError?formatApiError(failure,t):t("disruptionResponse.failed");if(failure instanceof ApiError&&[401,403].includes(failure.status))denied=failure;}
 finally{if(active)setBusy(false);}
 if(active&&denied)emit("denied",denied);
}
async function prepare(){
 const receipt=history.value?.receipt;if(!receipt||!editable.value||busy.value||props.disabled)return;
 review.value={eventId:props.eventId,eventTitle:props.eventTitle,receipt:{...receipt,sourceNotice:receipt.sourceNotice?{...receipt.sourceNotice}:null},body:{expectedRevision:receipt.responsePlanRevision,resolutionKind:selected.value},key:crypto.randomUUID()};
 attempted.value=false;error.value="";await nextTick();if(active)heading.value?.focus();
}
async function edit(){if(busy.value||props.disabled||attempted.value)return;review.value=null;await nextTick();if(active)select.value?.focus();}
async function confirm(){
 const chosen=review.value;if(!chosen||busy.value||props.disabled)return;setBusy(true);attempted.value=true;error.value="";let denied:ApiError|undefined;let refresh=false;
 try{await api.recordDisruptionResponsePlan(chosen.eventId,chosen.receipt.noticeId,chosen.body,chosen.key);if(!active)return;clear();message.value=t("disruptionResponse.saved");refresh=true;}
 catch(failure){if(!active)return;
  if(failure instanceof ApiError&&[401,403].includes(failure.status)){clear();error.value=formatApiError(failure,t);denied=failure;}
  else if(failure instanceof ApiError&&[400,404,409,412,422].includes(failure.status)){clear();error.value=t("disruptionResponse.stale");refresh=true;}
  else error.value=t("disruptionResponse.uncertain");
 }finally{if(active)setBusy(false);}
 if(active&&denied)emit("denied",denied);else if(active&&refresh)emit("updated");
}
</script>
<template>
 <section class="disruption-response-plan" :aria-labelledby="`response-plan-${receipt.noticeId}`" :aria-busy="busy">
  <h5 :id="`response-plan-${receipt.noticeId}`">{{t("disruptionResponse.title")}}</h5>
  <p>{{t("disruptionResponse.help")}}</p>
  <p v-if="receipt.responsePlanRevision>0 && ['received','acknowledged','in_progress'].includes(receipt.status)">{{t("disruptionResponse.current",{kind:t(`disruptionResponse.kinds.${receipt.resolutionKind}`),revision:receipt.responsePlanRevision})}}</p>
  <p v-else-if="receipt.responsePlanRevision>0">{{t("disruptionResponse.terminalPlan",{revision:receipt.responsePlanRevision})}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="message" role="status">{{message}}</p>
  <button v-if="!history" type="button" class="button button-secondary" :disabled="busy||disabled" @click="load()">{{t("disruptionResponse.open")}}</button>
  <div v-if="review" class="response-review">
   <h6 ref="heading" tabindex="-1">{{t("disruptionResponse.review")}}</h6>
   <p>{{t("disruptionResponse.reviewHelp")}}</p>
   <dl><dt>{{t("partnerNotice.event")}}</dt><dd>{{review.eventTitle}}</dd><dt>{{t("disruptionResponse.revision")}}</dt><dd>{{review.body.expectedRevision}}</dd><dt>{{t("disruptionResponse.choose")}}</dt><dd>{{t(`disruptionResponse.kinds.${review.body.resolutionKind}`)}}</dd></dl>
   <p v-if="review.receipt.sourceNotice" class="public-summary">{{review.receipt.sourceNotice.publicSummary}}</p>
   <div class="toolbar"><button type="button" class="button button-primary" :disabled="busy||disabled" @click="confirm">{{t(attempted?"disruptionResponse.retry":"disruptionResponse.confirm")}}</button><button v-if="!attempted" type="button" class="button button-secondary" :disabled="busy||disabled" @click="edit">{{t("common.edit")}}</button></div>
  </div>
  <template v-else-if="history">
   <form v-if="editable" @submit.prevent="prepare">
    <label :for="`response-kind-${receipt.noticeId}`">{{t("disruptionResponse.choose")}}</label>
    <select ref="select" :id="`response-kind-${receipt.noticeId}`" v-model="selected" :disabled="busy||disabled"><option v-for="kind in kinds" :key="kind" :value="kind">{{t(`disruptionResponse.kinds.${kind}`)}}</option></select>
    <button type="submit" class="button button-secondary" :disabled="busy||disabled">{{t("disruptionResponse.review")}}</button>
   </form>
   <p v-else>{{t("disruptionResponse.terminal")}}</p>
   <p v-if="!history.plans.length">{{t("disruptionResponse.empty")}}</p>
   <ol v-else class="response-history" :aria-label="t('disruptionResponse.history')"><li v-for="plan in history.plans" :key="plan.revision">{{t("disruptionResponse.entry",{revision:plan.revision,kind:t(`disruptionResponse.kinds.${plan.resolutionKind}`),at:formatDateTime(plan.createdAt,locale)})}}<p v-if="plan.revision===1 && plan.previousStatus==='in_progress'">{{t("disruptionResponse.previous",{kind:t(`disruptionResponse.kinds.${plan.previousResolutionKind}`)})}}</p></li></ol>
   <div class="toolbar"><button type="button" class="button button-secondary" :disabled="busy||disabled" @click="load(0)">{{t("disruptionResponse.reload")}}</button><template v-if="offset||history.nextOffset!==null"><button type="button" class="button button-secondary" :disabled="busy||disabled||!offset" @click="load(Math.max(0,offset-50))">{{t("registry.previous")}}</button><button type="button" class="button button-secondary" :disabled="busy||disabled||history.nextOffset===null" @click="load(history.nextOffset??0)">{{t("registry.next")}}</button></template></div>
  </template>
 </section>
</template>
<style scoped>
.disruption-response-plan,form {display:grid;grid-template-columns:minmax(0,1fr);gap:.6rem;min-width:0;overflow-wrap:anywhere;}
.response-review {border:1px solid var(--border);border-radius:8px;padding:.75rem;min-width:0;}
h5,h6 {margin:.25rem 0;font-size:1rem;}h6:focus {outline:2px solid var(--accent);outline-offset:3px;}
dl {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:.5rem;}dd {margin:0;min-width:0;}dt {font-weight:600;}.response-review dt,.response-review dd {font-size:1rem;line-height:1.5;}
.public-summary {white-space:pre-wrap;}.toolbar {display:flex;flex-wrap:wrap;gap:.5rem;}select {max-width:100%;min-width:0;}
@media(max-width:600px){dl {grid-template-columns:minmax(0,1fr);}}
</style>
