<script setup lang="ts">
import {computed,onBeforeUnmount,ref} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError,type PartnerNoticeChoice} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import NoticeTransferReview from "../notices/NoticeTransferReview.vue";
const props=defineProps<{eventId:string;eventTitle:string;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];received:[];denied:[failure:ApiError]}>();const {t}=useI18n();
const busy=ref(false),opened=ref(false),attempted=ref(false),error=ref(""),message=ref("");
const choices=ref<PartnerNoticeChoice[]>([]),selected=ref(""),offset=ref(0),next=ref<number|null>(null);
const review=ref<{choice:PartnerNoticeChoice;eventId:string;eventTitle:string;body:{publicationId:string};key:string}|null>(null);
let active=true;onBeforeUnmount(()=>{active=false;if(busy.value)emit("busy",false);});
function setBusy(value:boolean){busy.value=value;emit("busy",value);}
function clear(){choices.value=[];selected.value="";review.value=null;opened.value=false;attempted.value=false;}
const context=computed(()=>[{label:t("partnerNotice.event"),value:review.value?.eventTitle??props.eventTitle},{label:t("collaborationGrants.partner"),value:review.value?.choice.providerName??t("partnerNotice.unnamedProvider")}]);
async function load(page=0){
 if(busy.value||props.disabled||review.value)return;setBusy(true);error.value="";message.value="";let denied:ApiError|undefined;
 try{const {data}=await api.listPartnerNoticeChoices(props.eventId,page);if(!active)return;choices.value=data.options;next.value=data.nextOffset;offset.value=page;selected.value="";opened.value=true;}
 catch(failure){if(!active)return;clear();error.value=failure instanceof ApiError?formatApiError(failure,t):t("partnerNotice.failed");if(failure instanceof ApiError&&[401,403].includes(failure.status))denied=failure;}
 finally{if(active)setBusy(false);}
 if(active&&denied)emit("denied",denied);
}
function prepare(){const choice=choices.value.find(item=>item.publicationId===selected.value);if(!choice||busy.value||props.disabled)return;review.value={choice:{...choice,sourceNotice:{...choice.sourceNotice}},eventId:props.eventId,eventTitle:props.eventTitle,body:{publicationId:choice.publicationId},key:crypto.randomUUID()};attempted.value=false;error.value="";}
async function confirm(){
 const chosen=review.value;if(!chosen||busy.value||props.disabled)return;setBusy(true);attempted.value=true;error.value="";let denied:ApiError|undefined;let received=false;
 try{await api.receivePartnerNotice(chosen.eventId,chosen.body,chosen.key);if(!active)return;clear();message.value=t("partnerNotice.received");received=true;}
 catch(failure){if(!active)return;if(failure instanceof ApiError&&[401,403].includes(failure.status)){clear();error.value=formatApiError(failure,t);denied=failure;}
 else if(failure instanceof ApiError&&[400,404,409,422].includes(failure.status)){clear();error.value=t("partnerNotice.stale");}
 else error.value=t("partnerNotice.uncertain");}
 finally{if(active)setBusy(false);}
 if(active&&denied)emit("denied",denied);else if(active&&received)emit("received");
}
</script>
<template>
 <section class="partner-notice-receive" aria-labelledby="partner-receipt-heading" :aria-busy="busy">
  <h4 id="partner-receipt-heading">{{t("partnerNotice.receiveTitle")}}</h4><p>{{t("partnerNotice.receiveHelp")}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="message" role="status">{{message}}</p>
  <button v-if="!opened" type="button" class="button button-secondary" :disabled="busy||disabled" @click="load()">{{t("partnerNotice.findPartner")}}</button>
  <NoticeTransferReview v-if="review" id="partner-receipt-review" :title="t('partnerNotice.receiveReview')" :notice="review.choice.sourceNotice" :context="context" :help="t('partnerNotice.receiveReviewHelp')" :busy="busy||disabled" :attempted="attempted" @confirm="confirm" @edit="review=null" />
  <template v-else-if="opened">
   <p v-if="!choices.length">{{t("partnerNotice.empty")}}</p>
   <form v-else @submit.prevent="prepare"><label for="partner-publication">{{t("partnerNotice.chooseLabel")}}</label><select id="partner-publication" v-model="selected" required :disabled="busy||disabled"><option value="" disabled>{{t("partnerNotice.choose")}}</option><option v-for="item in choices" :key="item.publicationId" :value="item.publicationId">{{item.providerName??t("partnerNotice.unnamedProvider")}} · {{item.sourceNotice.noticeCode}} · {{item.sourceNotice.publicSummary.slice(0,80)}}</option></select><button type="submit" class="button button-primary" :disabled="busy||disabled||!selected">{{t("partnerNotice.receiveReview")}}</button></form>
   <div v-if="offset||next!==null" class="toolbar"><button type="button" class="button button-secondary" :disabled="busy||disabled||!offset" @click="load(Math.max(0,offset-50))">{{t("registry.previous")}}</button><button type="button" class="button button-secondary" :disabled="busy||disabled||next===null" @click="load(next??0)">{{t("registry.next")}}</button></div>
  </template>
 </section>
</template>
<style scoped>
.partner-notice-receive,form {display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem;min-width:0;overflow-wrap:anywhere;}select {max-width:100%;min-width:0;}.toolbar {display:flex;flex-wrap:wrap;gap:.6rem;}
</style>
