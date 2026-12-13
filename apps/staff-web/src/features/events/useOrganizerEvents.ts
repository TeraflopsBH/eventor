import { computed, ref, watch, type Ref } from "vue";
import type {
  CreateOrganizerEventInput,
  CreateOrganizerEventSessionInput,
  OrganizerEvent,
  OrganizerEventAction,
  OrganizerEventSessionAction,
  OrganizerEventSessionDetails,
  UpdateOrganizerEventDetailsInput,
  UpdateOrganizerEventSessionInput,
} from "../../api";

interface Dependencies {
  api: typeof import("../../api").api;
  organizationId: Ref<string>;
  activeTab: Ref<string>;
  busy: Ref<boolean>;
  pageError: Ref<string>;
  pageNotice: Ref<string>;
  clearMessages: () => void;
  showError: (error: unknown) => void;
  translate: (key: string, params?: Record<string, string | number>) => string;
}

export function useOrganizerEvents({
  api, organizationId, activeTab, busy, pageError, pageNotice, clearMessages, showError, translate,
}: Dependencies) {
  const generation = ref(0);
  let activity: symbol | null = null;
  let sessionGeneration = 0;
  const eventRequests = new Map<string, string>();
  const sessionRequests = new Map<string, string>();
  const context = () => ({ organization: organizationId.value, generation: generation.value });
  const current = (scope: ReturnType<typeof context>) => scope.generation === generation.value && scope.organization === organizationId.value;
  function startActivity(): symbol {
    const token = Symbol();
    activity = token;
    busy.value = true;
    return token;
  }
  function finishActivity(token: symbol): void {
    if (activity !== token) return;
    activity = null;
    busy.value = false;
  }
  function requestKey(requests: Map<string, string>, meaning: unknown): string {
    const fingerprint = JSON.stringify(meaning);
    const key = requests.get(fingerprint) ?? crypto.randomUUID();
    requests.set(fingerprint, key);
    return key;
  }
  function reportError(error: unknown, scope: ReturnType<typeof context>): void {
    if (!current(scope)) return;
    if (error instanceof Error && "status" in error && [401, 403].includes(Number(error.status))) reset();
    showError(error);
  }
  const forgetEventCreation = () => eventRequests.clear();
  const forgetSessionCreation = () => sessionRequests.clear();
  const events = ref<OrganizerEvent[]>([]);
  const defaultTimezone = ref("");
  const selectedEventId = ref("");
  const selectedEvent = computed(() => events.value.find((event) => event.eventId === selectedEventId.value) ?? null);
  const sessions = ref<OrganizerEventSessionDetails[] | null>(null);
  const sessionsEventId = ref("");
  const canArchive = (event: OrganizerEvent) => !["active", "scheduled", "archived"].includes(event.status);

  async function loadEvents(): Promise<void> {
    const scope = context();
    if (!organizationId.value) {
      events.value = [];
      selectedEventId.value = "";
      return;
    }
    const result = await api.getOrganizerEvents(scope.organization);
    if (!current(scope)) return;
    events.value = result.data;
    if (!events.value.some((event) => event.eventId === sessionsEventId.value)) {
      closeSessions();
    }
    if (!events.value.some((event) => event.eventId === selectedEventId.value)) {
      selectedEventId.value = events.value[0]?.eventId ?? "";
    }
  }

  async function refresh(): Promise<void> {
    const scope = context();
    clearMessages();
    const token = startActivity();
    try {
      const [profile] = await Promise.all([api.getOrganizationProfile(organizationId.value),loadEvents()]);
      if (!current(scope)) return;
      defaultTimezone.value = profile.data.defaultTimezone;
      if (sessionsEventId.value) await loadSessions(sessionsEventId.value);
    } catch (error) {
      if (!current(scope)) return;
      reportError(error, scope);
    } finally {
      finishActivity(token);
    }
  }

  async function open(): Promise<void> {
    selectedEventId.value = "";
    await refresh();
  }

  function reset(): void {
    generation.value += 1;
    if (activity) finishActivity(activity);
    eventRequests.clear();
    sessionRequests.clear();
    defaultTimezone.value = "";
    events.value = [];
    selectedEventId.value = "";
    closeSessions();
  }

  async function createEvent(input: CreateOrganizerEventInput): Promise<boolean> {
    const scope = context();
    if (busy.value) return false;
    clearMessages();
    const token = startActivity();
    try {
      const result = await api.createOrganizerEvent(scope.organization, input, requestKey(eventRequests, [scope.organization, input]));
      if (!current(scope)) return false;
      forgetEventCreation();
      selectedEventId.value = result.data.eventId;
      pageNotice.value = translate("events.created");
      try { await loadEvents(); } catch (error) { reportError(error, scope); }
      return current(scope);
    } catch (error) {
      if (!current(scope)) return false;
      reportError(error, scope);
      return false;
    } finally {
      finishActivity(token);
    }
  }

  async function updateEvent(event: OrganizerEvent, input: Omit<UpdateOrganizerEventDetailsInput, "expectedDetailsRevision">): Promise<boolean> {
    const scope = context();
    clearMessages();
    const token = startActivity();
    try {
      await api.updateOrganizerEventDetails(scope.organization, event.eventId, {
        ...input,
        expectedDetailsRevision: event.detailsRevision,
      });
      if (!current(scope)) return false;
      pageNotice.value = translate("events.updated");
      try { await loadEvents(); } catch (error) { reportError(error, scope); }
      return current(scope);
    } catch (error) {
      if (!current(scope)) return false;
      reportError(error, scope);
      return false;
    } finally {
      finishActivity(token);
    }
  }

  async function transitionEvent(event: OrganizerEvent, action: OrganizerEventAction): Promise<boolean> {
    const scope = context();
    const confirmation = action === "publish" ? "events.confirmPublish" : action === "complete" ? "events.confirmClose" : null;
    if (confirmation && !window.confirm(translate(confirmation, { title: event.title }))) {
      return false;
    }
    clearMessages();
    const token = startActivity();
    try {
      await api.transitionOrganizerEvent(scope.organization, event.eventId, {
        action,
        expectedDetailsRevision: event.detailsRevision,
        expectedScheduleRevision: event.currentRevision,
      });
      if (!current(scope)) return false;
      pageNotice.value = translate("events.lifecycleUpdated");
      try { await loadEvents(); } catch (error) { reportError(error, scope); }
      return current(scope);
    } catch (error) {
      if (!current(scope)) return false;
      reportError(error, scope);
      return false;
    } finally {
      finishActivity(token);
    }
  }

  async function enableGuestRegistry(event: OrganizerEvent): Promise<void> {
    const scope = context();
    clearMessages();
    const token = startActivity();
    try {
      await api.enableEventGuestRegistry(event.eventId);
      if (!current(scope)) return;
      pageNotice.value = translate("events.guestListEnabled");
      await loadEvents();
    } catch (error) {
      if (!current(scope)) return;
      reportError(error, scope);
    } finally {
      finishActivity(token);
    }
  }

  async function archiveEvent(event: OrganizerEvent): Promise<void> {
    const scope = context();
    if (!canArchive(event)) {
      pageError.value = translate("events.archiveUnavailable");
      return;
    }
    if (!window.confirm(translate("events.confirmArchive", { title: event.title }))) return;
    clearMessages();
    const token = startActivity();
    try {
      await api.archiveOrganizerEvent(scope.organization, event.eventId, event.detailsRevision);
      if (!current(scope)) return;
      pageNotice.value = translate("events.archived");
      await loadEvents();
    } catch (error) {
      if (!current(scope)) return;
      reportError(error, scope);
    } finally {
      finishActivity(token);
    }
  }

  function closeSessions(): void {
    sessionGeneration += 1;
    forgetSessionCreation();
    sessionsEventId.value = "";
    sessions.value = null;
  }

  async function loadSessions(eventId: string): Promise<void> {
    const scope = context();
    const sessionScope = sessionGeneration;
    const result = await api.getOrganizerEventSessions(scope.organization, eventId);
    if (!current(scope)) return;
    if (sessionScope === sessionGeneration && sessionsEventId.value === eventId) sessions.value = result.data;
  }

  async function showSessions(eventId: string): Promise<void> {
    const scope = context();
    if (eventId === sessionsEventId.value) {
      closeSessions();
      return;
    }
    clearMessages();
    const token = startActivity();
    sessionGeneration += 1;
    sessionsEventId.value = eventId;
    sessions.value = null;
    try {
      await loadSessions(eventId);
    } catch (error) {
      if (!current(scope)) return;
      reportError(error, scope);
    } finally {
      finishActivity(token);
    }
  }

  async function createSession(eventId: string, input: CreateOrganizerEventSessionInput): Promise<boolean> {
    const scope = context();
    if (busy.value) return false;
    clearMessages();
    const token = startActivity();
    try {
      await api.createOrganizerEventSession(scope.organization, eventId, input, requestKey(sessionRequests, [scope.organization, eventId, input]));
      if (!current(scope)) return false;
      if (sessionsEventId.value !== eventId) return false;
      forgetSessionCreation();
      pageNotice.value = translate("events.sessionCreated");
      try { await loadSessions(eventId); } catch (error) { reportError(error, scope); }
      return current(scope);
    } catch (error) {
      if (!current(scope)) return false;
      reportError(error, scope);
      return false;
    } finally {
      finishActivity(token);
    }
  }

  async function updateSession(
    eventId: string,
    sessionId: string,
    input: UpdateOrganizerEventSessionInput,
  ): Promise<boolean> {
    const scope = context();
    clearMessages();
    const token = startActivity();
    try {
      await api.updateOrganizerEventSession(scope.organization, eventId, sessionId, input);
      if (!current(scope)) return false;
      pageNotice.value = translate("events.sessionUpdated");
      try { await loadSessions(eventId); } catch (error) { reportError(error, scope); }
      return current(scope);
    } catch (error) {
      if (!current(scope)) return false;
      reportError(error, scope);
      return false;
    } finally {
      finishActivity(token);
    }
  }

  async function transitionSession(
    event: OrganizerEvent,
    session: OrganizerEventSessionDetails,
    action: OrganizerEventSessionAction,
  ): Promise<void> {
    const scope = context();
    clearMessages();
    const token = startActivity();
    try {
      await api.transitionOrganizerEventSession(scope.organization, event.eventId, session.sessionId, {
        action,
        expectedDetailsRevision: session.detailsRevision,
        expectedScheduleRevision: event.currentRevision,
      });
      if (!current(scope)) return;
      pageNotice.value = translate("events.sessionUpdated");
      await loadSessions(event.eventId);
    } catch (error) {
      if (!current(scope)) return;
      reportError(error, scope);
    } finally {
      finishActivity(token);
    }
  }

  watch(organizationId, reset, { flush: "sync" });
  watch(activeTab, (tab) => { if (tab !== "events") reset(); }, { flush: "sync" });

  return {
    contextVersion: generation,
    forgetEventCreation,
    forgetSessionCreation,
    closeSessions,
    events,
    defaultTimezone,
    sessions,
    sessionsEventId,
    showSessions,
    createSession,
    updateSession,
    transitionSession,
    selectedEventId,
    selectedEvent,
    canArchive,
    loadEvents,
    refresh,
    open,
    reset,
    createEvent,
    updateEvent,
    archiveEvent,
    enableGuestRegistry,
    transitionEvent,
  };
}
