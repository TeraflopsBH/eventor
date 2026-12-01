<script setup lang="ts">
import {computed,onBeforeUnmount,ref} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError,type BookingDisruptionNotice,type StaffCollaborationGrant} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import {formatDateTime} from "../../i18n/format";
import NoticeTransferReview from "../notices/NoticeTransferReview.vue";
const props=defineProps<{grant:StaffCollaborationGrant;disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];denied:[failure:ApiError]}>();const {t,locale}=useI18n();
const busy=ref(false),opened=ref(false),attempted=ref(false),error=ref(""),message=ref("");
const sources=ref<BookingDisruptionNotice[]>([]),selected=ref(""),offset=ref(0),next=ref<number|null>(null);
const review=ref<{notice:BookingDisruptionNotice;bookingId:string;body:{sourceNoticeId:string;grantId:string};key:string}|null>(null);
let active=true;onBeforeUnmount(()=>{active=false;if(busy.value)emit("busy",false);});
function setBusy(value:boolean){busy.value=value;emit("busy",value);}
const context=computed(()=>[
 {label:t("collaborationGrants.partner"),value:props.grant.granteeDisplayName??t("collaborationGrants.reference",{id:props.grant.granteeOrganizationId})},
 {label:t("bookingProposal.purpose"),value:props.grant.purpose},
 {label:t("collaborationGrants.validFrom"),value:formatDateTime(props.grant.validFrom,locale.value)},
 {label:t("collaborationGrants.validUntil"),value:props.grant.validUntil?formatDateTime(props.grant.validUntil,locale.value):t("collaborationGrants.noExpiry")},
]);
function clear(){sources.value=[];selected.value="";review.value=null;opened.value=false;attempted.value=false;}
async function load(page=0){
 if(busy.value||props.disabled||review.value||!props.grant.bookingId||!props.grant.canPublishBookingNotice)return;
 setBusy(true);error.value="";message.value="";let denied:ApiError|undefined;
 try{const {data}=await api.getBookingDisruptionNotices(props.grant.bookingId,page);if(!active)return;sources.value=data.notices;next.value=data.nextOffset;offset.value=page;selected.value="";opened.value=true;}
 catch(failure){if(!active)return;clear();error.value=failure instanceof ApiError?formatApiError(failure,t):t("partnerNotice.failed");if(failure instanceof ApiError&&[401,403].includes(failure.status))denied=failure;}
 finally{if(active)setBusy(false);}
 if(active&&denied)emit("denied",denied);
}
function prepare(){const notice=sources.value.find(item=>item.noticeId===selected.value);if(!notice||!props.grant.bookingId||busy.value||props.disabled)return;review.value={notice:{...notice},bookingId:props.grant.bookingId,body:{sourceNoticeId:notice.noticeId,grantId:props.grant.grantId},key:crypto.randomUUID()};attempted.value=false;error.value="";}
async function confirm(){
 const chosen=review.value;if(!chosen||busy.value||props.disabled)return;setBusy(true);attempted.value=true;error.value="";let denied:ApiError|undefined;
 try{await api.publishPartnerBookingNotice(chosen.bookingId,chosen.body,chosen.key);if(!active)return;clear();message.value=t("partnerNotice.published");}
 catch(failure){if(!active)return;if(failure instanceof ApiError&&[401,403].includes(failure.status)){clear();error.value=formatApiError(failure,t);denied=failure;}
 else if(failure instanceof ApiError&&[400,404,409,422].includes(failure.status)){clear();error.value=t("partnerNotice.stale");}
 else error.value=t("partnerNotice.uncertain");}
 finally{if(active)setBusy(false);}
 if(active&&denied)emit("denied",denied);
}
</script>
<template>
 <section class="partner-notice-publish" aria-labelledby="partner-publication-heading" :aria-busy="busy">
  <h5 id="partner-publication-heading">{{t("partnerNotice.publishTitle")}}</h5><p>{{t("partnerNotice.publishHelp")}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="message" role="status">{{message}}</p>
  <button v-if="!opened" type="button" class="button button-secondary" :disabled="busy||disabled" @click="load()">{{t("partnerNotice.findSource")}}</button>
  <NoticeTransferReview v-if="review" id="partner-publication-review" :title="t('partnerNotice.publishReview')" :notice="review.notice" :context="context" :help="t('partnerNotice.publishReviewHelp')" :busy="busy||disabled" :attempted="attempted" @confirm="confirm" @edit="review=null" />
  <template v-else-if="opened">
   <p v-if="!sources.length">{{t("bookingDisruption.empty")}}</p>
   <form v-else @submit.prevent="prepare"><label for="partner-source-notice">{{t("eventDisruptionInbox.source")}}</label><select id="partner-source-notice" v-model="selected" required :disabled="busy||disabled"><option value="" disabled>{{t("eventDisruptionInbox.chooseSource")}}</option><option v-for="item in sources" :key="item.noticeId" :value="item.noticeId">{{item.noticeCode}} · {{item.publicSummary.slice(0,100)}}</option></select><button type="submit" class="button button-primary" :disabled="busy||disabled||!selected">{{t("partnerNotice.publishReview")}}</button></form>
   <div v-if="offset||next!==null" class="toolbar"><button type="button" class="button button-secondary" :disabled="busy||disabled||!offset" @click="load(Math.max(0,offset-50))">{{t("registry.previous")}}</button><button type="button" class="button button-secondary" :disabled="busy||disabled||next===null" @click="load(next??0)">{{t("registry.next")}}</button></div>
  </template>
 </section>
</template>
<style scoped>
.partner-notice-publish,form {display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem;min-width:0;overflow-wrap:anywhere;}select {max-width:100%;min-width:0;}.toolbar {display:flex;flex-wrap:wrap;gap:.6rem;}
</style>
