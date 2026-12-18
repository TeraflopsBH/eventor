<script setup lang="ts">
import { onMounted, toRef } from "vue";
import { formatApiError } from "../../i18n/api-errors";
import { api, ApiError } from "../../api";
import EventLocalDateTime from "./EventLocalDateTime.vue";
import { rsvpResponseCodes as responseCodes, useEventRsvpSettings } from "./useEventRsvpSettings";
const props = defineProps<{ eventId: string; eventTitle: string; readOnly: boolean; t: (key: string, params?: Record<string,string|number>) => string }>();
const {settings,busy,error,notice,answers,deadline,deadlineInstant,allowChanges,hasPending,load,publish}=useEventRsvpSettings({
  eventId:toRef(props,"eventId"),readOnly:toRef(props,"readOnly"),api,translate:props.t,
  formatError:cause=>cause instanceof ApiError?formatApiError(cause,props.t):props.t("common.unexpectedError"),
  confirm:()=>window.confirm(props.t("events.rsvpPublishConfirm")),
});
onMounted(load);
</script>

<template>
  <section class="event-form" :aria-label="t('events.rsvpSettings')" :aria-busy="busy">
    <h3>{{ t("events.rsvpSettings") }} · {{ eventTitle }}</h3>
    <p>{{ t("events.rsvpSnapshotHelp") }}</p>
    <p v-if="error" role="alert" class="message message-error">{{ error }}</p>
    <p v-if="notice" role="status" class="message">{{ notice }}</p>
    <p v-if="error && hasPending">{{t("events.rsvpRetryHelp")}}</p>
    <button type="button" class="button button-secondary" :disabled="busy" @click="load">{{ t("common.refresh") }}</button>
    <form v-if="settings" @submit.prevent="publish">
      <p>{{ settings.policy ? t("events.rsvpRevision", { revision: settings.policy.revisionNumber }) : t("events.rsvpUnconfigured") }}</p>
      <fieldset :disabled="busy || readOnly">
        <legend>{{ t("events.rsvpAllowedAnswers") }}</legend>
        <label class="checkbox-label" v-for="code in responseCodes" :key="code"><input v-model="answers" type="checkbox" :value="code">{{ t(`events.rsvpAnswers.${code}`) }}</label>
      </fieldset>
      <EventLocalDateTime v-model="deadline" v-model:instant="deadlineInstant" :label="t('events.rsvpDeadline', { timezone: settings.timezoneName })" :time-zone="settings.timezoneName" :recorded-instant="settings.policy?.responseDeadline" :disabled="busy || readOnly" />
      <label class="checkbox-label"><input v-model="allowChanges" type="checkbox" :disabled="busy || readOnly">{{ t("events.rsvpAllowChanges") }}</label>
      <button type="submit" class="button button-primary" :disabled="busy || readOnly">{{ t("events.rsvpPublish") }}</button>
    </form>
  </section>
</template>
