import { computed, onScopeDispose, ref, watch, type Ref } from "vue";
import type { EventRsvpSettings, PublishEventRsvpSettingsInput, RsvpAnswer } from "../../api.ts";
import { sessionLocalTime } from "../../local-date-time.ts";
import { resolveEventLocalTime } from "./event-local-time.ts";

export const rsvpResponseCodes: readonly RsvpAnswer[] = ["accepted", "declined", "tentative"];
interface Options {
  eventId: Ref<string>;
  readOnly: Ref<boolean>;
  api: {
    getEventRsvpSettings(eventId: string): Promise<{data: EventRsvpSettings}>;
    publishEventRsvpSettings(eventId: string, body: PublishEventRsvpSettingsInput, key?: string): Promise<{data: EventRsvpSettings}>;
  };
  translate(key: string): string;
  formatError(failure: unknown): string;
  confirm(): boolean;
}

export function useEventRsvpSettings(options: Options) {
  const settings = ref<EventRsvpSettings | null>(null);
  const busy = ref(false), error = ref(""), notice = ref("");
  const answers = ref<RsvpAnswer[]>([]), deadline = ref(""), deadlineInstant = ref("");
  const allowChanges = ref(true);
  const pending = ref<{meaning: string; key: string} | null>(null);
  let active = true, generation = 0;
  const current = (run: number, event: string) => active && run === generation && event === options.eventId.value;
  function clear(): void {
    settings.value = null; answers.value = []; deadline.value = ""; deadlineInstant.value = "";
    allowChanges.value = true; pending.value = null;
  }
  function apply(value: EventRsvpSettings): void {
    settings.value = value;
    answers.value = [...(value.policy?.allowedResponses ?? rsvpResponseCodes)];
    deadline.value = sessionLocalTime(value.policy?.responseDeadline ?? null, value.timezoneName);
    deadlineInstant.value = value.policy?.responseDeadline ?? "";
    allowChanges.value = value.policy?.responseChangeAllowed ?? true;
  }
  function failure(cause: unknown): void {
    const status = cause && typeof cause === "object" && "status" in cause ? cause.status : undefined;
    if (status === 401 || status === 403) clear();
    error.value = options.formatError(cause);
  }
  async function load(): Promise<void> {
    const event = options.eventId.value, run = ++generation;
    clear(); busy.value = true; error.value = ""; notice.value = "";
    try {
      const result = await options.api.getEventRsvpSettings(event);
      if (current(run, event)) apply(result.data);
    } catch (cause) { if (current(run, event)) failure(cause); }
    finally { if (current(run, event)) busy.value = false; }
  }
  async function publish(): Promise<void> {
    if (!settings.value || busy.value || options.readOnly.value) return;
    error.value = ""; notice.value = "";
    if (!answers.value.length) { error.value = options.translate("events.rsvpAnswerRequired"); return; }
    let responseDeadline: string | null;
    try {
      responseDeadline = deadline.value ? resolveEventLocalTime(deadline.value, settings.value.timezoneName,
        deadlineInstant.value, settings.value.policy?.responseDeadline) : null;
    } catch { error.value = options.translate("events.invalidSchedule"); return; }
    if (!options.confirm()) return;
    const event = options.eventId.value, run = ++generation;
    const body: PublishEventRsvpSettingsInput = {
      expectedTimezoneName: settings.value.timezoneName,
      expectedRevisionId: settings.value.policy?.revisionId ?? null,
      allowedResponses: rsvpResponseCodes.filter(code => answers.value.includes(code)),
      responseDeadline, responseChangeAllowed: allowChanges.value,
    };
    const meaning = JSON.stringify([event, body]);
    if (pending.value?.meaning !== meaning) pending.value = {meaning, key: crypto.randomUUID()};
    const key = pending.value.key;
    busy.value = true;
    try {
      const result = await options.api.publishEventRsvpSettings(event, body, key);
      if (!current(run, event)) return;
      apply(result.data); pending.value = null; notice.value = options.translate("events.rsvpPublished");
    } catch (cause) { if (current(run, event)) failure(cause); }
    finally { if (current(run, event)) busy.value = false; }
  }
  watch(options.eventId, () => { generation++; clear(); busy.value = false; error.value = ""; notice.value = ""; }, {flush: "sync"});
  onScopeDispose(() => { active = false; generation++; clear(); busy.value = false; });
  return {settings, busy, error, notice, answers, deadline, deadlineInstant, allowChanges,
    hasPending: computed(() => pending.value !== null), load, publish};
}
