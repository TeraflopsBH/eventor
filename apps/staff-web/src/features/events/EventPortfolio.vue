<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { OrganizerEvent } from "../../api";
import { formatDateTime } from "../../i18n/format";
import { filterPortfolio, portfolioInterval, portfolioMonthDays } from "./event-portfolio";

const props = defineProps<{ events: OrganizerEvent[]; timezone: string; disabled: boolean }>();
const emit = defineEmits<{ visible: [eventIds: string[]]; valid: [valid: boolean] }>();
const { t, locale } = useI18n();
const filters = reactive({ query: "", status: "", from: "", through: "", timezone: props.timezone || "UTC", includeUndated: false });
const month = ref(new Date().toISOString().slice(0, 7));
const displayDate = (value: string) => value ? formatDateTime(value + "T12:00:00Z", locale.value, { timeZone: "UTC", dateStyle: "short" }) : t("eventPortfolio.anyDate");
const statuses = ["draft", "planned", "ready_for_approval", "approved", "scheduled", "active", "completed", "cancelled", "postponed", "archived"];
const result = computed(() => filterPortfolio(props.events, filters));
const mondayFirst = computed(() => locale.value === "bs-BA");
const days = computed(() => portfolioMonthDays(month.value, mondayFirst.value));
const intervals = computed(() => filterPortfolio(props.events, { ...filters, from: "", through: "", includeUndated: false }).events.map(event => portfolioInterval(event, filters.timezone)).filter(value => value !== null));
const countOn = (day: string) => intervals.value.filter(interval => interval.from <= day && interval.through >= day).length;
const dateLabel = (day: string) => new Intl.DateTimeFormat(locale.value, { timeZone: "UTC", weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date(day + "T12:00:00Z"));
const weekdayLabels = computed(() => {
  const first = mondayFirst.value ? 5 : 4; // January4 2026 is Sunday.
  return Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale.value, { timeZone: "UTC", weekday: "short" }).format(new Date(Date.UTC(2026, 0, first + i, 12))));
});
watch(() => props.timezone, value => { if (value) filters.timezone = value; });
watch(result, value => { emit("valid", value.valid); emit("visible", value.events.map(event => event.eventId)); }, { immediate: true });
function reset(): void { Object.assign(filters, { query: "", status: "", from: "", through: "", timezone: props.timezone || "UTC", includeUndated: false }); }
function selectDay(day: string): void { filters.from = day; filters.through = day; filters.includeUndated = false; }
</script>

<template>
  <section class="event-portfolio" :aria-label="t('eventPortfolio.heading')">
    <h3>{{ t("eventPortfolio.heading") }}</h3>
    <p>{{ t("eventPortfolio.help") }}</p>
    <div class="portfolio-filters">
      <label>{{ t("eventPortfolio.search") }}<input v-model="filters.query" type="search" maxlength="250" :disabled="disabled"></label>
      <label>{{ t("events.statusLabel") }}<select v-model="filters.status" :aria-label="t('events.statusLabel')" :disabled="disabled"><option value="">{{ t("eventPortfolio.allStatuses") }}</option><option v-for="status in statuses" :key="status" :value="status">{{ t(`events.status.${status}`) }}</option></select></label>
      <label>{{ t("eventPortfolio.from") }}<input v-model="filters.from" type="date" :disabled="disabled"></label>
      <label>{{ t("eventPortfolio.through") }}<input v-model="filters.through" type="date" :disabled="disabled"></label>
      <label>{{ t("eventPortfolio.timezone") }}<input v-model="filters.timezone" maxlength="80" :disabled="disabled"></label>
    </div>
    <p v-if="result.valid && (filters.from || filters.through)" class="portfolio-range">{{ t("eventPortfolio.range", { from: displayDate(filters.from), through: displayDate(filters.through), timezone: filters.timezone }) }}</p>
    <label class="portfolio-checkbox"><input v-model="filters.includeUndated" type="checkbox" :disabled="disabled">{{ t("eventPortfolio.undated") }}</label>
    <p v-if="disabled" role="status">{{ t("eventPortfolio.refreshing") }}</p>
    <p v-else-if="!result.valid" role="alert">{{ t("eventPortfolio.invalid") }}</p>
    <p v-else-if="events.length" role="status">{{ t("eventPortfolio.count", { count: result.events.length, total: events.length }) }}</p>
    <button class="button button-secondary" type="button" :disabled="disabled" @click="reset">{{ t("eventPortfolio.clear") }}</button>
    <details v-if="events.length">
      <summary>{{ t("eventPortfolio.calendar") }}</summary>
      <label>{{ t("eventPortfolio.month") }}<input v-model="month" type="month" :disabled="disabled"></label>
      <p>{{ t("eventPortfolio.calendarHelp", { timezone: filters.timezone }) }}</p>
      <p v-if="!days.length" role="alert">{{ t("eventPortfolio.invalidMonth") }}</p>
      <div v-else-if="result.valid" class="portfolio-calendar" role="group" :aria-label="t('eventPortfolio.calendar')">
        <span v-for="(weekday, index) in weekdayLabels" :key="index" class="weekday" aria-hidden="true">{{ weekday }}</span>
        <template v-for="(day, index) in days" :key="index">
        <span v-if="!day" aria-hidden="true" />
        <button v-else class="calendar-day" :class="{ outside: !day.startsWith(month), selected: filters.from === day && filters.through === day }" type="button" :disabled="disabled || !result.valid" :aria-label="t('eventPortfolio.day', { date: dateLabel(day), count: countOn(day) })" :aria-pressed="filters.from === day && filters.through === day" @click="selectDay(day)">
          <span>{{ Number(day.slice(-2)) }}</span><small>{{ countOn(day) }}</small>
        </button>
        </template>
      </div>
    </details>
  </section>
</template>

<style scoped>
.event-portfolio{display:grid;grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere;gap:.7rem;min-width:0;padding:1rem;border:1px solid var(--border);border-radius:.7rem}
.portfolio-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:.7rem;min-width:0}
.portfolio-checkbox{display:flex;gap:.6rem;align-items:center;font-weight:normal}.portfolio-checkbox input{width:1rem;min-width:1rem}
.portfolio-calendar{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:.25rem;margin-top:1rem;max-width:44rem}
.weekday{text-align:center;font-size:.8rem;overflow-wrap:anywhere}.calendar-day{display:flex;flex-direction:column;align-items:center;gap:.3rem;min-width:0;min-height:44px;padding:.4rem;border:1px solid var(--border);border-radius:.3rem;background:var(--surface);color:inherit}
.calendar-day small{font-size:.75rem}.calendar-day.outside{opacity:.65}.calendar-day.selected{outline:2px solid currentColor;outline-offset:-2px}
summary{cursor:pointer}details label{max-width:20rem}input,select{min-width:0;max-width:100%}
</style>
