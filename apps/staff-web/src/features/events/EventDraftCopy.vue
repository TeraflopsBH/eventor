<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type EventDraftCopyContext, type EventDraftCopyInput, type EventDraftCopyReceipt } from "../../api";
import { formatApiError } from "../../i18n/api-errors";
import { generatedReferenceCode } from "../../reference-code";
import { resolveEventLocalTime } from "./event-local-time";
import EventLocalDateTime from "./EventLocalDateTime.vue";

const props = defineProps<{ organizationId: string; sourceEventId: string; disabled: boolean }>();
const emit = defineEmits<{ close: []; created: []; open: [eventId: string] }>();
const { t } = useI18n();
const context = ref<EventDraftCopyContext | null>(null), receipt = ref<EventDraftCopyReceipt | null>(null);
const busy = ref(false), error = ref<unknown>(null), invalidTiming = ref(false), heading = ref<HTMLElement | null>(null);
const startInstant = ref(""), endInstant = ref("");
const form = reactive({ code: "", title: "", startsAt: "", endsAt: "", timezone: "", description: false, sessions: [] as string[], reviewed: false });
const pending = ref<{ key: string; body: EventDraftCopyInput } | null>(null);
let mounted = true, generation = 0;
const errorText = computed(() => error.value === null ? "" : error.value instanceof ApiError ? formatApiError(error.value,t) : t("eventCopy.failed"));
const locked = computed(() => busy.value || props.disabled || pending.value !== null);
function clear(): void {
  startInstant.value = ""; endInstant.value = "";
  generation++; context.value = null; receipt.value = null; pending.value = null; error.value = null; busy.value = false; invalidTiming.value = false;
  Object.assign(form, { code: "", title: "", startsAt: "", endsAt: "", timezone: "", description: false, sessions: [], reviewed: false });
}
function failure(value: unknown): void {
  if (!mounted) return;
  if (value instanceof ApiError && [401,403].includes(value.status)) clear();
  error.value = value;
}
async function load(): Promise<void> {
  if (!mounted || busy.value || props.disabled || pending.value) return;
  clear(); const version = generation; busy.value = true;
  try {
    const result = await api.getEventDraftCopyContext(props.organizationId,props.sourceEventId);
    if (!mounted || version !== generation) return;
    if (result.data.sourceEventId !== props.sourceEventId) throw new ApiError("Invalid event copy context",500,"EVENT_COPY_CONTEXT_INVALID");
    context.value = result.data; form.title = result.data.title; form.timezone = result.data.scheduleTimezoneName ?? result.data.timezoneName;
    heading.value?.focus();
  } catch (value) { if (mounted && version === generation) failure(value); }
  finally { if (mounted && version === generation) busy.value = false; }
}
async function send(): Promise<void> {
  const attempt = pending.value;
  if (!mounted || !attempt || busy.value || props.disabled) return;
  const version = generation; busy.value = true; error.value = null;
  try {
    const result = await api.copyOrganizerEventDraft(props.organizationId,props.sourceEventId,attempt.body,attempt.key);
    if (!mounted || version !== generation) return;
    if (result.data.sourceEventId !== props.sourceEventId || result.data.createdAs !== "draft") throw new ApiError("Invalid event copy receipt",500,"EVENT_COPY_RECEIPT_INVALID");
    receipt.value = result.data; pending.value = null; context.value = null; Object.assign(form, { code: "", title: "", startsAt: "", endsAt: "", timezone: "", description: false, sessions: [], reviewed: false });
    startInstant.value = ""; endInstant.value = "";
    emit("created"); heading.value?.focus();
  } catch (value) {
    if (!mounted || version !== generation) return;
    if (value instanceof ApiError && value.status < 500) pending.value = null;
    if (value instanceof ApiError && value.code === "EVENT_COPY_SOURCE_CHANGED") { context.value = null; form.sessions = []; form.description = false; form.reviewed = false; }
    failure(value);
  } finally { if (mounted && version === generation) busy.value = false; }
}
async function save(): Promise<void> {
  if (!mounted || locked.value || !context.value || !form.reviewed || form.sessions.length > context.value.maximumSelectedSessions) return;
  invalidTiming.value = false;
  let startsAt: string, endsAt: string;
  try {
    startsAt = resolveEventLocalTime(form.startsAt,form.timezone.trim(),startInstant.value);
    endsAt = resolveEventLocalTime(form.endsAt,form.timezone.trim(),endInstant.value);
    if (Date.parse(endsAt) <= Date.parse(startsAt)) throw new Error();
  } catch { invalidTiming.value = true; return; }
  if (!window.confirm(t("eventCopy.confirm", { count: form.sessions.length }))) return;
  pending.value = { key: crypto.randomUUID(), body: {
    reviewFingerprint: context.value.reviewFingerprint, eventCode: form.code.trim() || (form.code = generatedReferenceCode("EVT")),
    title: form.title.trim(), startsAt, endsAt, timezoneName: form.timezone.trim(), copyDescription: form.description,
    sessionIds: [...form.sessions], reviewed: true, resolution: "copy_selected_into_separate_draft",
  } };
  await send();
}
function close(): void { clear(); emit("close"); }
onMounted(load);
onBeforeUnmount(() => { mounted = false; clear(); });
</script>

<template>
  <section class="event-copy" :aria-label="t('eventCopy.heading')" :aria-busy="busy">
    <h3 ref="heading" tabindex="-1">{{ t("eventCopy.heading") }}</h3>
    <p>{{ t("eventCopy.exclusions") }}</p>
    <p v-if="errorText" role="alert" class="form-error">{{ errorText }}</p>
    <p v-if="busy" role="status">{{ t("eventCopy.working") }}</p>
    <template v-if="receipt">
      <p role="status">{{ t("eventCopy.created", { count: receipt.copiedSessions.length }) }}</p>
      <button class="button button-primary" type="button" :disabled="disabled" @click="emit('open', receipt.eventId)">{{ t("eventCopy.openNew") }}</button>
    </template>
    <template v-else-if="pending">
      <p v-if="!busy">{{ t("eventCopy.uncertain") }}</p>
      <button class="button button-primary" type="button" :disabled="busy || disabled" @click="send">{{ t("eventCopy.retry") }}</button>
    </template>
    <form v-else-if="context" @submit.prevent="save">
      <p>{{ t("eventCopy.source", { code: context.eventCode, title: context.title }) }}</p>
      <div class="copy-grid">
        <label>{{ t("events.eventCode") }}<input v-model="form.code" :disabled="locked" :placeholder="t('common.generatedCode')" pattern="[A-Za-z0-9][A-Za-z0-9_\-]{1,79}" maxlength="80"></label>
        <label>{{ t("eventCopy.newTitle") }}<input v-model="form.title" :disabled="locked" required minlength="2" maxlength="250"></label>
        <label>{{ t("events.timezone") }}<input v-model="form.timezone" :disabled="locked" required maxlength="80"></label>
        <EventLocalDateTime v-model="form.startsAt" v-model:instant="startInstant" :label="t('events.startsAt')" :time-zone="form.timezone.trim()" :disabled="locked" required />
        <EventLocalDateTime v-model="form.endsAt" v-model:instant="endInstant" :label="t('events.endsAt')" :time-zone="form.timezone.trim()" :disabled="locked" required />
      </div>
      <p v-if="invalidTiming" role="alert" class="form-error">{{ t("events.invalidSchedule") }}</p>
      <label v-if="context.descriptionInternal" class="copy-choice"><input v-model="form.description" type="checkbox" :disabled="locked">{{ t("eventCopy.description") }}</label>
      <p v-if="form.description" class="source-description">{{ context.descriptionInternal }}</p>
      <fieldset :disabled="locked"><legend>{{ t("eventCopy.sessions") }}</legend>
        <p>{{ t("eventCopy.sessionHelp", { maximum: context.maximumSelectedSessions }) }}</p>
        <label v-for="session in context.sessions" :key="session.sessionId" class="copy-choice"><input v-model="form.sessions" type="checkbox" :value="session.sessionId" :disabled="!session.copyable">{{ session.code }} — {{ session.title }} ({{ t(`events.status.${session.status}`) }}) <span v-if="!session.copyable">{{ t("eventCopy.unsupportedOutline") }}</span></label>
        <p v-if="!context.sessions.length">{{ t("events.noSessions") }}</p>
      </fieldset>
      <p v-if="form.sessions.length > context.maximumSelectedSessions" role="alert" class="form-error">{{ t("eventCopy.tooMany", { maximum: context.maximumSelectedSessions }) }}</p>
      <label class="copy-choice"><input v-model="form.reviewed" type="checkbox" :disabled="locked">{{ t("eventCopy.acknowledge") }}</label>
      <div class="toolbar"><button class="button button-secondary" type="button" :disabled="locked" @click="load">{{ t("eventCopy.refresh") }}</button>
        <button class="button button-primary" type="submit" :disabled="locked || !form.reviewed || form.sessions.length > context.maximumSelectedSessions">{{ t("eventCopy.save") }}</button></div>
    </form>
    <button v-if="!context && !receipt && !pending && !busy" class="button button-secondary" type="button" :disabled="disabled" @click="load">{{ t("eventCopy.refresh") }}</button>
    <button class="button button-secondary" type="button" @click="close">{{ t("common.close") }}</button>
  </section>
</template>
<style scoped>
.event-copy{min-width:0;display:grid;grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere;gap:1rem;padding:1.2rem;border:1px solid var(--border);border-radius:.7rem}
.copy-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}
form{display:grid;gap:1rem;min-width:0}
fieldset{min-width:0;display:grid;gap:.6rem;border:1px solid var(--border);padding:1rem}
.copy-choice{display:flex;align-items:flex-start;gap:.6rem;font-weight:normal;overflow-wrap:anywhere}
.copy-choice input{flex:0 0 auto;width:1rem;min-width:1rem;margin:0}
.toolbar{display:flex;gap:.6rem;flex-wrap:wrap}
.source-description{white-space:pre-wrap;overflow-wrap:anywhere}
.form-error{color:var(--danger)}
@media(max-width:720px){.copy-grid{grid-template-columns:minmax(0,1fr)}}
</style>
