<script setup lang="ts">
import EventSetupWizard from './EventSetupWizard.vue';
import EventSeriesWorkspace from './EventSeriesWorkspace.vue';
import EventPlanPanel from './EventPlanPanel.vue';
import EventSeatingPanel from './EventSeatingPanel.vue';
import {api} from '../../api';
import EventChangeControls from "./EventChangeControls.vue";
import EventDisruptionInboxView from "./EventDisruptionInboxView.vue";
import EventBookingLinksView from "./EventBookingLinksView.vue";
import EventRsvpSettingsView from "./EventRsvpSettingsView.vue";
import { sessionLocalTime } from "../../local-date-time";
import EventLocalDateTime from "./EventLocalDateTime.vue";
import EventDraftCopy from "./EventDraftCopy.vue";
import EventPortfolio from "./EventPortfolio.vue";
import { resolveEventLocalTime } from "./event-local-time";
import { formatDateTime } from "../../i18n/format";
import { useI18n } from "vue-i18n";
import { generatedReferenceCode } from "../../reference-code";
import { computed, reactive, ref, watch, type Ref } from "vue";
import type { useOrganizerEvents } from "./useOrganizerEvents";
import type { OrganizerEvent, OrganizerEventAction, OrganizerEventSessionAction, OrganizerEventSessionDetails } from "../../api";

type Workspace = ReturnType<typeof useOrganizerEvents> & { busy: Ref<boolean> };

const props = defineProps<{ organizationId:string; canCreate:boolean; workspace: Workspace; t: (key: string, params?: Record<string, string | number>) => string }>();
const t = props.t;
const { locale } = useI18n();
const {
  defaultTimezone, events, sessions, sessionsEventId, busy, canArchive, refresh, createEvent, updateEvent,
  archiveEvent, enableGuestRegistry, transitionEvent, showSessions, createSession, updateSession, transitionSession,
} = props.workspace;
const lifecycleActions: Partial<Record<OrganizerEvent["status"], OrganizerEventAction[]>> = {
  draft: ["plan"],
  planned: ["submit"],
  ready_for_approval: ["approve", "return_to_planning"],
  approved: ["publish", "return_to_planning"],
  scheduled: ["start"],
  active: ["complete"],
};
const canEditEvent = (event: OrganizerEvent) =>
  !["ready_for_approval", "approved", "archived"].includes(event.status);
const planError=ref(''),planSessionId=ref(''),planPanel=ref<InstanceType<typeof EventPlanPanel>|null>(null);
const seatingPanel=ref<InstanceType<typeof EventSeatingPanel>|null>(null);
const seriesOpen=ref(false),seriesPanel=ref<InstanceType<typeof EventSeriesWorkspace>|null>(null);
function requestLeave():boolean{return (!seriesPanel.value||seriesPanel.value.requestLeave())&&(!planPanel.value||planPanel.value.requestLeave())&&(!seatingPanel.value||seatingPanel.value.requestLeave());}
function clearPrivateView(){seriesPanel.value?.clearPrivateView();seriesOpen.value=false;}
function toggleSeries(){if(!requestLeave())return;if(setupOpen.value&&!setupPanel.value?.requestClose())return;seriesOpen.value=!seriesOpen.value;}
defineExpose({requestLeave,clearPrivateView});
function openPlan(sessionId:string):void{if(!requestLeave())return;planError.value='';planSessionId.value=sessionId;}
function planDenied(message:string):void{props.workspace.reset();planSessionId.value='';planError.value=message;}
const createOpen = ref(false);
const setupOpen=ref(false),setupBusy=ref(false),setupPanel=ref<InstanceType<typeof EventSetupWizard>|null>(null);
function startSetup():void {
  if(!requestLeave())return;
  if(createOpen.value&&(createForm.title||createForm.eventCode||createForm.startsAt||createForm.endsAt||createForm.descriptionInternal)&&!window.confirm(t('eventSetup.leave')))return;
  resetCreate();setupOpen.value=true;
}
function toggleDirectCreate():void {
  if(!requestLeave())return;
  if(setupOpen.value&&!setupPanel.value?.requestClose())return;
  createOpen.value=!createOpen.value;
}
async function openSetupEvent(eventId:string):Promise<void>{setupOpen.value=false;await openCopiedEvent(eventId);}
const portfolioIds = ref<string[] | null>(null);
const portfolioValid = ref(true);
const copyEventId = ref("");
const copyEvent = computed(() => events.value.find(event => event.eventId === copyEventId.value));
const createStartInstant = ref("");
const createEndInstant = ref("");
const sessionStartInstant = ref("");
const sessionEndInstant = ref("");
const changeEventId=ref("");
const changeEvent=computed(()=>events.value.find(event=>event.eventId===changeEventId.value));
const disruptionEventId=ref("");
const disruptionEvent=computed(()=>events.value.find(event=>event.eventId===disruptionEventId.value));
const bookingLinksEventId=ref("");
const bookingLinksEvent=computed(()=>events.value.find(event=>event.eventId===bookingLinksEventId.value));
const settingsEventId = ref("");
const settingsEvent = computed(() => events.value.find(event => event.eventId === settingsEventId.value));
const editingEventId = ref("");
const formError = ref("");
const createForm = reactive({
  eventCode: "",
  title: "",
  descriptionInternal: "",
  startsAt: "",
  endsAt: "",
  timezoneName: defaultTimezone.value,
});
watch(defaultTimezone, (value) => {
  if (!createOpen.value) createForm.timezoneName = value;
});
const editForm = reactive({ title: "", descriptionInternal: "" });
watch(props.workspace.contextVersion, () => {
  planSessionId.value='';planError.value='';
  setupOpen.value=false;setupBusy.value=false;
  portfolioIds.value = null;
  portfolioValid.value = true;
  copyEventId.value = "";
  resetCreate();
  resetSessionForm();
  cancelEdit();
  changeEventId.value = "";
  disruptionEventId.value = "";
  bookingLinksEventId.value = "";
  settingsEventId.value = "";
}, { flush: "sync" });
watch(() => props.canCreate, value => { if (!value) { setupOpen.value=false;copyEventId.value = ""; resetCreate(); } });
async function openCopiedEvent(eventId: string): Promise<void> {
  const organization = props.organizationId, version = props.workspace.contextVersion.value;
  await refresh();
  if (organization !== props.organizationId || version !== props.workspace.contextVersion.value) return;
  copyEventId.value = "";
  props.workspace.selectedEventId.value = eventId;
  await showSessions(eventId);
}
const sortedEvents = computed(() => {
  const visible = portfolioIds.value === null ? null : new Set(portfolioIds.value);
  return events.value.filter(event => visible === null || visible.has(event.eventId)).sort((a, b) => {
    const left = a.startsAt ? Date.parse(a.startsAt) : Number.MAX_SAFE_INTEGER;
    const right = b.startsAt ? Date.parse(b.startsAt) : Number.MAX_SAFE_INTEGER;
    return left - right || a.title.localeCompare(b.title, locale.value) || a.eventId.localeCompare(b.eventId);
  });
});
const editingEvent = computed(() => events.value.find((event) => event.eventId === editingEventId.value) ?? null);

const sessionsEvent = computed(() => events.value.find((event) => event.eventId === sessionsEventId.value));
const sessionForm = reactive({ code: "", title: "", startsAt: "", endsAt: "" });
const sessionFormError = ref("");
watch([() => createForm.startsAt, () => createForm.endsAt, () => createForm.timezoneName, createStartInstant, createEndInstant], () => { formError.value = ""; });
watch([() => sessionForm.startsAt, () => sessionForm.endsAt, sessionStartInstant, sessionEndInstant], () => { sessionFormError.value = ""; });
const editingSession = ref<OrganizerEventSessionDetails | null>(null);
const canCreateSession = computed(() => ["draft", "planned"].includes(sessionsEvent.value?.status ?? ""));
const canTransitionSessions = computed(() => ["scheduled", "active"].includes(sessionsEvent.value?.status ?? ""));

function sessionAction(session: OrganizerEventSessionDetails): OrganizerEventSessionAction | undefined {
  if (canTransitionSessions.value && session.status === "planned") return "schedule";
  if (sessionsEvent.value?.status !== "active") return;
  if (session.status === "scheduled") return "start";
  if (session.status === "active") return "complete";
}

function canCancelSession(session: OrganizerEventSessionDetails): boolean {
  return ["draft", "planned", "scheduled", "active"].includes(sessionsEvent.value?.status ?? "")
    && ["planned", "scheduled", "active"].includes(session.status);
}

function cancelSession(event: OrganizerEvent, session: OrganizerEventSessionDetails): Promise<void> | undefined {
  if (window.confirm(t("events.confirmCancelSession", { title: session.title }))) {
    return transitionSession(event, session, "cancel");
  }
}

function advanceSession(event: OrganizerEvent, session: OrganizerEventSessionDetails): Promise<void> | undefined {
  const action = sessionAction(session);
  if (action) return transitionSession(event, session, action);
}

const sessionTimezone = computed(() => editingSession.value?.timezoneName ?? sessionsEvent.value?.timezoneName);

function resetSessionForm(): void {
  props.workspace.forgetSessionCreation();
  Object.assign(sessionForm, { code: "", title: "", startsAt: "", endsAt: "" });
  sessionFormError.value = "";
  editingSession.value = null;
}

async function toggleSessions(eventId: string): Promise<void> {
  if(!requestLeave())return;planSessionId.value='';
  resetSessionForm();
  await showSessions(eventId);
}


function startSessionEdit(session: OrganizerEventSessionDetails): void {
  props.workspace.forgetSessionCreation();
  editingSession.value = session;
  sessionForm.title = session.title;
  sessionForm.startsAt = sessionLocalTime(session.startsAt, session.timezoneName);
  sessionForm.endsAt = sessionLocalTime(session.endsAt, session.timezoneName);
  sessionFormError.value = "";
}

async function submitSession(event: OrganizerEvent): Promise<void> {
  sessionFormError.value = "";
  const editing = editingSession.value;
  const timeZone = sessionTimezone.value;
  let startsAt: string | null = null;
  let endsAt: string | null = null;
  try {
    if (sessionForm.startsAt || sessionForm.endsAt) {
      if (!timeZone) throw new Error();
      startsAt = resolveEventLocalTime(sessionForm.startsAt, timeZone, sessionStartInstant.value, editing?.startsAt);
      endsAt = resolveEventLocalTime(sessionForm.endsAt, timeZone, sessionEndInstant.value, editing?.endsAt);
      if (Date.parse(endsAt) <= Date.parse(startsAt)) throw new Error();
    }
  } catch {
    sessionFormError.value = "events.invalidSchedule";
    return;
  }
  const title = sessionForm.title.trim();
  const saved = editing
    ? await updateSession(event.eventId, editing.sessionId, {
      title, startsAt, endsAt, expectedDetailsRevision: editing.detailsRevision,
    })
    : await createSession(event.eventId, {
      code: sessionForm.code.trim() || (sessionForm.code = generatedReferenceCode("SES")),
      title,
      ...(startsAt && endsAt ? { startsAt, endsAt } : {}),
    });
  if (saved) resetSessionForm();
}


function formatDate(value?: string | null, timeZone?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return formatDateTime(date, locale.value, { ...(timeZone ? { timeZone } : {}) });
}
function statusLabel(status: OrganizerEvent["status"]): string {
  return props.t(`events.status.${status}`);
}
function resetCreate(): void {
  props.workspace.forgetEventCreation();
  Object.assign(createForm, {
    eventCode: "",
    title: "",
    descriptionInternal: "",
    startsAt: "",
    endsAt: "",
    timezoneName: defaultTimezone.value,
  });
  createOpen.value = false;
  formError.value = "";
}
async function submitCreate(): Promise<void> {
  formError.value = "";
  if (!createForm.title.trim() || !createForm.startsAt || !createForm.endsAt) return;
  let startsAt: string;
  let endsAt: string;
  try {
    startsAt = resolveEventLocalTime(createForm.startsAt, createForm.timezoneName.trim(), createStartInstant.value);
    endsAt = resolveEventLocalTime(createForm.endsAt, createForm.timezoneName.trim(), createEndInstant.value);
  } catch {
    formError.value = "events.invalidSchedule";
    return;
  }
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    formError.value = "events.invalidSchedule";
    return;
  }
  const created = await createEvent({
    eventCode: createForm.eventCode.trim() || (createForm.eventCode = generatedReferenceCode("EVT")),
    title: createForm.title.trim(),
    descriptionInternal: createForm.descriptionInternal.trim() || null,
    startsAt,
    endsAt,
    timezoneName: createForm.timezoneName.trim(),
    venueSummary: {},
    scheduleSnapshot: {},
  });
  if (created) resetCreate();
}
function startEdit(event: OrganizerEvent): void {
  editingEventId.value = event.eventId;
  editForm.title = event.title;
  editForm.descriptionInternal = event.descriptionInternal ?? "";
}
async function changeLifecycle(event: OrganizerEvent, action: OrganizerEventAction): Promise<void> {
  if (await transitionEvent(event, action) && editingEventId.value === event.eventId) cancelEdit();
}
function cancelEdit(): void {
  editingEventId.value = "";
  editForm.title = "";
  editForm.descriptionInternal = "";
}
async function submitUpdate(): Promise<void> {
  const event = editingEvent.value;
  if (!event || !editForm.title.trim()) return;
  const saved = await updateEvent(event, {
    title: editForm.title.trim(),
    descriptionInternal: editForm.descriptionInternal.trim() || null,
  });
  if (saved) cancelEdit();
}
</script>

<template>
  <section class="panel event-management">
    <header class="workspace-heading">
      <div>
        <p class="eyebrow">{{ t("events.eyebrow") }}</p>
        <h2>{{ t("events.title") }}</h2>
        <p class="muted">{{ t("events.description") }}</p>
      </div>
      <div class="toolbar">
        <button class="button button-secondary" type="button" :disabled="busy" @click="refresh">
          {{ t("common.refresh") }}
        </button>
        <button v-if="canCreate" class="button button-primary" type="button" :disabled="busy||setupBusy||setupOpen" @click="startSetup">{{t('eventSetup.title')}}</button>
        <button v-if="canCreate" class="button button-secondary" type="button" :disabled="busy||setupBusy" :aria-expanded="seriesOpen" @click="toggleSeries">{{locale==='bs-BA'?'Ponavljajući nacrti':'Recurring drafts'}}</button>
        <button v-if="canCreate" class="button button-secondary" type="button" :disabled="busy||setupBusy" @click="toggleDirectCreate">
          {{ createOpen ? t("common.close") : t("events.create") }}
        </button>
      </div>
    </header>

    <EventSetupWizard v-if="setupOpen&&canCreate" ref="setupPanel" :organization-id="organizationId" @close="setupOpen=false" @busy="setupBusy=$event" @completed="refresh" @open-event="openSetupEvent" />
    <EventSeriesWorkspace v-if="seriesOpen&&canCreate" ref="seriesPanel" :organization-id="organizationId" :default-timezone="defaultTimezone" @close="seriesOpen=false" @completed="refresh" @open-event="openCopiedEvent" />
    <form v-if="createOpen && canCreate" class="event-form" @submit.prevent="submitCreate">
      <h3>{{ t("events.createTitle") }}</h3>
      <p class="muted">{{ t("events.draftRecoveryHelp") }}</p>
      <p v-if="formError" class="form-error">{{ t(formError) }}</p>
      <div class="form-grid">
        <label>
          <span>{{ t("events.eventCode") }}</span>
          <input v-model="createForm.eventCode" :disabled="busy" :placeholder="t('common.generatedCode')" minlength="2" maxlength="80" autocomplete="off">
        </label>
        <label>
          <span>{{ t("events.eventTitle") }}</span>
          <input v-model="createForm.title" :disabled="busy" required minlength="2" maxlength="250">
        </label>
        <EventLocalDateTime v-model="createForm.startsAt" v-model:instant="createStartInstant" :label="t('events.startsAt')" :time-zone="createForm.timezoneName.trim()" :disabled="busy" required />
        <EventLocalDateTime v-model="createForm.endsAt" v-model:instant="createEndInstant" :label="t('events.endsAt')" :time-zone="createForm.timezoneName.trim()" :disabled="busy" required />
        <label>
          <span>{{ t("events.timezone") }}</span>
          <input v-model="createForm.timezoneName" :disabled="busy" required maxlength="80">
        </label>
        <label class="form-wide">
          <span>{{ t("events.internalDescription") }}</span>
          <textarea v-model="createForm.descriptionInternal" :disabled="busy" rows="2" maxlength="10000" />
        </label>
      </div>
      <div class="toolbar">
        <button class="button button-primary" type="submit" :disabled="busy">{{ t("events.saveCreate") }}</button>
        <button class="button button-secondary" type="button" :disabled="busy" @click="resetCreate">{{ t("common.cancel") }}</button>
      </div>
    </form>

    <EventPortfolio :key="organizationId + workspace.contextVersion.value" :events="events" :timezone="defaultTimezone" :disabled="busy" @visible="portfolioIds = $event" @valid="portfolioValid = $event" />
    <p v-if="events.length && portfolioValid && !sortedEvents.length && !busy" role="status">{{ t("eventPortfolio.noMatches") }}</p>

    <div v-if="!events.length" class="empty-state">
      <h3>{{ t("events.emptyTitle") }}</h3>
      <p>{{ t("events.emptyDescription") }}</p>
    </div>

    <div v-else class="table-scroll" tabindex="0" role="region" :aria-label="t('events.title')">
      <table class="data-table">
        <thead>
          <tr>
            <th>{{ t("events.eventTitle") }}</th>
            <th>{{ t("events.eventCode") }}</th>
            <th>{{ t("events.schedule") }}</th>
            <th>{{ t("events.statusLabel") }}</th>
            <th>{{ t("events.revision") }}</th>
            <th>{{ t("common.actions") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="event in sortedEvents" :key="event.eventId">
            <td>
              <strong>{{ event.title }}</strong>
              <small v-if="event.descriptionInternal" class="muted block">{{ event.descriptionInternal }}</small>
            </td>
            <td><code>{{ event.eventCode }}</code></td>
            <td>{{ formatDate(event.startsAt, event.scheduleTimezoneName ?? event.timezoneName) }} – {{ formatDate(event.endsAt, event.scheduleTimezoneName ?? event.timezoneName) }}<small class="muted block">{{ event.scheduleTimezoneName ?? event.timezoneName }}</small></td>
            <td><span class="status-pill">{{ statusLabel(event.status) }}</span></td>
            <td>{{ event.detailsRevision }}</td>
            <td>
              <div class="toolbar compact">
                <button class="button button-secondary button-small" type="button" :disabled="busy || !canEditEvent(event)" @click="startEdit(event)">
                  {{ t("common.edit") }}
                </button>
                <button
                  class="button button-secondary button-small"
                  type="button"
                  :disabled="busy"
                  :aria-expanded="sessionsEventId === event.eventId"
                  @click="toggleSessions(event.eventId)"
                >
                  {{ t("events.sessions") }}
                </button>
                <button
                  v-for="action in lifecycleActions[event.status]"
                  :key="action"
                  class="button button-secondary button-small"
                  type="button"
                  :disabled="busy"
                  @click="changeLifecycle(event, action)"
                >
                  {{ t(`events.lifecycle.${action}`) }}
                </button>
                <button class="button button-secondary button-small" type="button" :aria-expanded="settingsEventId === event.eventId"
                  @click="settingsEventId = settingsEventId === event.eventId ? '' : event.eventId">{{ t("events.rsvpSettings") }}</button>
                <button type="button" class="button button-secondary button-small" :disabled="busy" :aria-label="t('eventBookingLinks.openNamed',{event:event.title})" :aria-expanded="bookingLinksEventId===event.eventId" @click="bookingLinksEventId=bookingLinksEventId===event.eventId?'':event.eventId">{{t("eventBookingLinks.open")}}</button>
                <button type="button" class="button button-secondary button-small" :disabled="busy" :aria-label="t('eventChanges.openNamed',{event:event.title})" :aria-expanded="changeEventId===event.eventId" @click="changeEventId=changeEventId===event.eventId?'':event.eventId">{{t("eventChanges.open")}}</button>
                <button type="button" class="button button-secondary button-small" :disabled="busy" :aria-label="t('eventDisruptionInbox.openNamed',{event:event.title})" :aria-expanded="disruptionEventId===event.eventId" @click="disruptionEventId=disruptionEventId===event.eventId?'':event.eventId">{{t("eventDisruptionInbox.open")}}</button>
                <span v-if="event.guestRegistryEnabled" class="muted">{{ t("events.guestListEnabled") }}</span>
                <button v-else-if="['draft', 'planned', 'scheduled', 'active'].includes(event.status)"
                  class="button button-secondary button-small" type="button" :disabled="busy" @click="enableGuestRegistry(event)">
                  {{ t("events.enableGuestList") }}
                </button>
                <button v-if="canCreate" class="button button-secondary button-small" type="button" :disabled="busy" @click="copyEventId = event.eventId">{{ t("eventCopy.open") }}</button>
                <button class="button button-danger button-small" type="button" :disabled="busy || !canArchive(event)" @click="archiveEvent(event)">
                  {{ t("events.archive") }}
                </button>
              </div>
              <form v-if="editingEventId === event.eventId && canEditEvent(event)" class="inline-edit" @submit.prevent="submitUpdate">
                <label>
                  <span>{{ t("events.eventTitle") }}</span>
                  <input v-model="editForm.title" required minlength="2" maxlength="250">
                </label>
                <label>
                  <span>{{ t("events.internalDescription") }}</span>
                  <textarea v-model="editForm.descriptionInternal" rows="2" maxlength="10000" />
                </label>
                <div class="toolbar compact">
                  <button class="button button-primary button-small" type="submit" :disabled="busy">{{ t("common.save") }}</button>
                  <button class="button button-secondary button-small" type="button" @click="cancelEdit">{{ t("common.cancel") }}</button>
                </div>
              </form>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="planError" class="form-error" role="alert">{{planError}}</p>
    <EventDraftCopy v-if="copyEvent && canCreate" :key="organizationId + copyEvent.eventId" :organization-id="organizationId" :source-event-id="copyEvent.eventId" :disabled="busy" @close="copyEventId = ''" @created="refresh" @open="openCopiedEvent" />
    <EventChangeControls v-if="changeEvent" :key="changeEvent.eventId" :organization-id="organizationId" :event="changeEvent" :disabled="busy" :refresh-events="refresh" @busy="busy=$event" />
    <EventDisruptionInboxView v-if="disruptionEvent" :key="disruptionEvent.eventId" :organization-id="organizationId" :event-id="disruptionEvent.eventId" :event-title="disruptionEvent.title" />
    <EventBookingLinksView v-if="bookingLinksEvent" :key="bookingLinksEvent.eventId" :organization-id="organizationId" :event-id="bookingLinksEvent.eventId" :event-title="bookingLinksEvent.title" />
    <EventRsvpSettingsView v-if="settingsEvent" :key="settingsEvent.eventId" :event-id="settingsEvent.eventId" :event-title="settingsEvent.title" :read-only="['completed','cancelled','archived'].includes(settingsEvent.status)" :t="t" />
    <section v-if="sessionsEvent" class="event-form" aria-labelledby="organizer-sessions-heading">
      <h3 id="organizer-sessions-heading">{{ t("events.sessionsFor", { title: sessionsEvent.title }) }}</h3>
      <div v-if="sessions?.length" class="table-scroll" tabindex="0" role="region" :aria-label="t('events.sessions')">
        <table class="data-table">
          <thead>
            <tr>
              <th scope="col">{{ t("events.sessionCode") }}</th>
              <th scope="col">{{ t("events.sessionTitle") }}</th>
              <th scope="col">{{ t("events.schedule") }}</th>
              <th scope="col">{{ t("events.statusLabel") }}</th>
              <th scope="col">{{ t("common.actions") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="session in sessions" :key="session.sessionId">
              <td>{{ session.code }}</td>
              <td>{{ session.title }}</td>
              <td>
                {{ formatDate(session.startsAt, session.timezoneName) }} –
                {{ formatDate(session.endsAt, session.timezoneName) }}
              </td>
              <td>{{ statusLabel(session.status) }}</td>
              <td>
                <button class="button button-secondary button-small" type="button" :disabled="busy" @click="openPlan(session.sessionId)">{{t('eventPlan.title')}}</button>
                <button
                  v-if="canCreateSession && session.status === 'planned'"
                  class="button button-secondary button-small"
                  type="button"
                  :disabled="busy"
                  @click="startSessionEdit(session)"
                >{{ t("common.edit") }}</button>
                <button
                  v-if="sessionAction(session)"
                  class="button button-secondary button-small"
                  type="button"
                  :disabled="busy"
                  @click="advanceSession(sessionsEvent, session)"
                >{{ t(`events.sessionLifecycle.${sessionAction(session)}`) }}</button>
                <button v-if="canCancelSession(session)" class="button button-secondary button-small" type="button"
                  :disabled="busy" @click="cancelSession(sessionsEvent, session)">{{ t("events.sessionLifecycle.cancel") }}</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="sessions" class="muted">{{ t("events.noSessions") }}</p>
      <EventSeatingPanel ref="seatingPanel" :key="organizationId+sessionsEvent.eventId" :organization-id="organizationId" :event-id="sessionsEvent.eventId" @access-lost="planDenied" />
      <EventPlanPanel v-if="planSessionId" ref="planPanel" :key="organizationId+sessionsEvent.eventId+planSessionId" :organization-id="organizationId" :event-id="sessionsEvent.eventId" :session-id="planSessionId" :services="api" @close="planSessionId=''" @access-lost="planDenied" />
      <form v-if="sessions && canCreateSession" class="form-grid" @submit.prevent="submitSession(sessionsEvent)">
        <p v-if="!editingSession" class="muted form-wide">{{ t("events.draftRecoveryHelp") }}</p>
        <p v-if="sessionFormError" class="form-error form-wide" role="alert">{{ t(sessionFormError) }}</p>
        <label v-if="!editingSession">
          <span>{{ t("events.sessionCode") }}</span>
          <input v-model="sessionForm.code" :disabled="busy" :placeholder="t('common.generatedCode')" pattern="[A-Za-z0-9][A-Za-z0-9_\-]{1,79}" maxlength="80">
        </label>
        <label>
          <span>{{ t("events.sessionTitle") }}</span>
          <input v-model="sessionForm.title" :disabled="busy" required minlength="2" maxlength="250">
        </label>
        <EventLocalDateTime v-model="sessionForm.startsAt" v-model:instant="sessionStartInstant" :label="`${t('events.startsAt')} (${sessionTimezone})`" :time-zone="sessionTimezone ?? ''" :recorded-instant="editingSession?.startsAt" :disabled="busy" :required="!editingSession && Boolean(sessionForm.endsAt)" />
        <EventLocalDateTime v-model="sessionForm.endsAt" v-model:instant="sessionEndInstant" :label="`${t('events.endsAt')} (${sessionTimezone})`" :time-zone="sessionTimezone ?? ''" :recorded-instant="editingSession?.endsAt" :disabled="busy" :required="!editingSession && Boolean(sessionForm.startsAt)" />
        <div class="toolbar form-wide">
          <button class="button button-primary" type="submit" :disabled="busy">
            {{ editingSession ? t("common.save") : t("events.addSession") }}
          </button>
          <button v-if="editingSession" class="button button-secondary" type="button" :disabled="busy" @click="resetSessionForm">
            {{ t("common.cancel") }}
          </button>
        </div>
      </form>
    </section>
  </section>
</template>

<style scoped>
.event-management { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 22px; }
.workspace-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; }
.workspace-heading h2 { margin-bottom: 8px; }
.toolbar { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
.toolbar.compact { gap: 6px; }
.button-small { padding: 7px 10px; font-size: 11px; }
.form-error { color: var(--danger); font-size: 12px; margin: 0; }
.event-form { min-width: 0; grid-template-columns: minmax(0, 1fr); overflow-wrap: anywhere; padding: 20px; border: 1px solid var(--border); border-radius: 12px; background: #171717; display: grid; gap: 18px; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.form-wide { grid-column: 1 / -1; }
.event-management textarea { width: 100%; min-width: 0; resize: vertical; color: #f1f1f1; background: #141414; border: 1px solid #414141; border-radius: 8px; padding: 11px 12px; font: inherit; font-size: 13px; }
.event-management textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px #f5863420; }
.table-scroll { min-width: 0; overflow-x: auto; border: 1px solid var(--border); border-radius: 11px; }
.table-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.data-table { width: 100%; min-width: 850px; border-collapse: collapse; font-size: 12px; }
.data-table th, .data-table td { padding: 13px 14px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
.data-table th { color: var(--muted); background: #191919; font-size: 10px; text-transform: uppercase; letter-spacing: .08em; }
.data-table tr:last-child td { border-bottom: 0; }
.data-table small.block { display: block; margin-top: 5px; max-width: 280px; }
.status-pill { display: inline-flex; padding: 4px 8px; border-radius: 999px; background: #f5863418; color: #f5b27f; font-size: 10px; font-weight: 750; }
.inline-edit { display: grid; gap: 10px; min-width: 240px; margin-top: 12px; padding: 12px; border: 1px solid var(--border); border-radius: 9px; background: #171717; }
.empty-state { padding: 34px; text-align: center; border: 1px dashed var(--border); border-radius: 12px; }
.empty-state h3 { margin-bottom: 8px; }
.empty-state p { margin-bottom: 0; color: var(--muted); font-size: 13px; }
@media (max-width: 720px) {
  .workspace-heading { flex-direction: column; }
  .form-grid { grid-template-columns: 1fr; }
  .form-wide { grid-column: auto; }
}
</style>
