<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import { formatDateTime } from "../../i18n/format";
import { eventLocalTimeChoices, formatUtcOffset } from "./event-local-time";

const props = defineProps<{ label: string; timeZone: string; required?: boolean; disabled?: boolean; recordedInstant?: string | null }>();
const local = defineModel<string>({ required: true });
const instant = defineModel<string>("instant", { required: true });
const { t, locale } = useI18n();
const id = useId();
const input = ref<HTMLInputElement | null>(null);
const choices = computed(() => eventLocalTimeChoices(local.value, props.timeZone, props.recordedInstant));
const invalid = computed(() => Boolean(local.value) && choices.value.length === 0);
watch(choices, values => {
  instant.value = values.find(choice => choice.instant === props.recordedInstant)?.instant
    ?? (values.length === 1 ? values[0]!.instant : "");
}, { immediate: true, flush: "sync" });
watch([invalid, input, locale], () => {
  input.value?.setCustomValidity(invalid.value ? t("eventLocalTime.invalid") : "");
}, { immediate: true, flush: "post" });
const selected = computed(() => choices.value.find(choice => choice.instant === instant.value));
const localPreview = (value: string) => formatDateTime(value, locale.value, { timeZone: props.timeZone });
const utc = (value: string) => formatDateTime(value, locale.value, { timeZone: "UTC" });
</script>

<template>
  <div class="event-local-time">
    <label :for="id">{{ label }}</label>
    <input :id="id" ref="input" v-model="local" type="datetime-local" :required="required" :disabled="disabled"
      :aria-describedby="`${id}-help`" :aria-invalid="invalid || undefined">
    <div :id="`${id}-help`" class="time-help">
      <p v-if="invalid" class="form-error" role="alert">{{ t("eventLocalTime.invalid") }}</p>
      <template v-else-if="choices.length > 1">
        <p>{{ t("eventLocalTime.repeated", { timezone: timeZone }) }}</p>
        <label :for="`${id}-occurrence`">{{ t("eventLocalTime.occurrence", { label }) }}</label>
        <select :id="`${id}-occurrence`" v-model="instant" required :disabled="disabled">
          <option value="" disabled>{{ t("eventLocalTime.choose") }}</option>
          <option v-for="choice in choices" :key="choice.instant" :value="choice.instant">
            {{ formatUtcOffset(choice.offsetMinutes) }} — {{ utc(choice.instant) }} UTC
          </option>
        </select>
      </template>
      <p v-if="selected" class="muted">{{ t("eventLocalTime.recorded", { local: localPreview(selected.instant), utc: utc(selected.instant), offset: formatUtcOffset(selected.offsetMinutes), timezone: timeZone }) }}</p>
    </div>
  </div>
</template>
<style scoped>
.event-local-time{min-width:0;display:flex;flex-direction:column;gap:.35rem}
.time-help{font-size:.875rem;overflow-wrap:anywhere}
.time-help p{margin:.3rem 0}
.time-help label{display:block;margin:.4rem 0}
</style>
