<script setup lang="ts">
import {onMounted,ref} from "vue";
import {useI18n} from "vue-i18n";
import {formatDateTime} from "../../i18n/format";
import type {EventChangeExecutionReview,EventChangeKind,EventChangeReconfirmation} from "../../api";
type Schedule={startsAt:string;endsAt:string;timezoneName:string;materialChange?:boolean;reconfirmationPolicy?:EventChangeReconfirmation};
defineProps<{mode:"submit"|"approve"|"reject"|"withdraw"|"execute";eventTitle:string;changeKind:EventChangeKind;reasonCode:string;publicMessage:string|null;internalReason:string|null;reason?:string;replacement:Schedule|null;execution?:EventChangeExecutionReview;notificationChoice:""|"prepare"|"separate";busy:boolean;attempted:boolean;canConfirm:boolean}>();
const emit=defineEmits<{confirm:[];edit:[];notifications:[value:"prepare"|"separate"]}>();
const {t,locale}=useI18n();const heading=ref<HTMLElement|null>(null);onMounted(()=>heading.value?.focus());
const date=(value:string,zone:string)=>formatDateTime(value,locale.value,zone);
</script>
<template>
 <section class="event-change-confirmation" aria-labelledby="event-change-confirmation-heading">
  <h4 id="event-change-confirmation-heading" ref="heading" tabindex="-1">{{t(`eventChanges.reviewTitles.${mode}`)}}</h4>
  <p>{{t(`eventChanges.reviewHelp.${mode}`)}}</p>
  <dl><dt>{{t("eventChanges.event")}}</dt><dd>{{eventTitle}}</dd><dt>{{t("eventChanges.kind")}}</dt><dd>{{t(`eventChanges.kinds.${changeKind}`)}}</dd><dt>{{t("eventChanges.reasonCategory")}}</dt><dd>{{reasonCode}}</dd></dl>
  <div v-if="publicMessage"><h5>{{t("eventChanges.publicMessage")}}</h5><p class="text">{{publicMessage}}</p></div>
  <div v-if="internalReason"><h5>{{t("eventChanges.internalReason")}}</h5><p class="text">{{internalReason}}</p></div>
  <div v-if="reason"><h5>{{t(mode==='withdraw'?"eventChanges.withdrawalReason":"eventChanges.decisionReason")}}</h5><p class="text">{{reason}}</p></div>
  <div v-if="execution?.originalSchedule"><h5>{{t("eventChanges.originalSchedule")}}</h5><p>{{date(execution.originalSchedule.startsAt,execution.originalSchedule.timezoneName)}} – {{date(execution.originalSchedule.endsAt,execution.originalSchedule.timezoneName)}} ({{execution.originalSchedule.timezoneName}})</p></div>
  <div v-if="replacement"><h5>{{t("eventChanges.replacementSchedule")}}</h5><p>{{date(replacement.startsAt,replacement.timezoneName)}} – {{date(replacement.endsAt,replacement.timezoneName)}} ({{replacement.timezoneName}})</p><p v-if="replacement.reconfirmationPolicy">{{t("eventChanges.reconfirmation")}}: {{t(`eventChanges.reconfirmationPolicies.${replacement.reconfirmationPolicy}`)}}</p></div>
  <p v-else-if="changeKind==='postpone'">{{t("eventChanges.unknownReplacement")}}</p>
  <p v-if="mode==='submit' && replacement">{{t("eventChanges.venueRetained")}}</p>
  <template v-if="execution">
   <p>{{t("eventChanges.outcome",{status:t(`eventChanges.outcomes.${execution.resultStatus}`)})}}</p>
   <p v-if="changeKind==='cancel'">{{t("eventChanges.sessionEffects",{count:execution.futureSessionsToCancel})}}</p>
   <p>{{t("eventChanges.guestHistory")}}</p><p>{{t("eventChanges.bookingSeparate")}}</p>
   <p v-if="execution.requiresScheduleRecovery" role="status">{{t("eventChanges.scheduleRecovery")}}</p>
   <p v-else-if="!execution.venueInformationRetained" role="status">{{t("eventChanges.locationReview")}}</p>
   <p v-else-if="!execution.canExecute">{{t("eventChanges.executionAuthority")}}</p>
   <fieldset v-if="execution.canExecute" :disabled="busy||attempted"><legend>{{t("eventChanges.communicationHandling")}}</legend><label><input type="radio" :name="`change-notifications-${execution.changeRequestId}`" :checked="notificationChoice==='prepare'" @change="emit('notifications','prepare')">{{t("eventChanges.prepareCampaign")}}</label><label><input type="radio" :name="`change-notifications-${execution.changeRequestId}`" :checked="notificationChoice==='separate'" @change="emit('notifications','separate')">{{t("eventChanges.separateCommunications")}}</label></fieldset>
   <p v-if="notificationChoice==='prepare'">{{t("eventChanges.campaignHelp")}}</p>
  </template>
  <div class="toolbar"><button type="button" class="button button-primary" :disabled="busy||!canConfirm" @click="emit('confirm')">{{t(attempted?"eventChanges.retry":`eventChanges.confirmActions.${mode}`)}}</button><button v-if="!attempted" type="button" class="button button-secondary" :disabled="busy" @click="emit('edit')">{{t(mode==='execute'?"eventChanges.backToHistory":"common.edit")}}</button></div>
 </section>
</template>
<style scoped>
.event-change-confirmation {display:grid;grid-template-columns:minmax(0,1fr);gap:.6rem;min-width:0;padding:1rem;border:1px solid var(--border);border-radius:9px;overflow-wrap:anywhere;}
h4:focus {outline:2px solid var(--accent);outline-offset:3px;}h4,h5 {margin:.25rem 0;font-size:1rem;}
dl {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:.5rem;}dt,dd {font-size:1rem;line-height:1.5;}dt {font-weight:600;}dd {margin:0;min-width:0;}.text {white-space:pre-wrap;}
fieldset {display:grid;gap:.5rem;min-width:0;}label {display:flex;gap:.5rem;align-items:flex-start;}.toolbar {display:flex;gap:.6rem;flex-wrap:wrap;}
@media(max-width:600px){dl {grid-template-columns:minmax(0,1fr);}}
</style>
