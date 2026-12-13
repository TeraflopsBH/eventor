import type { OrganizerEvent } from "../../api";

export interface PortfolioFilters {
  query: string;
  status: string;
  from: string;
  through: string;
  timezone: string;
  includeUndated: boolean;
}

export function validPortfolioDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T12:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function portfolioInterval(event: OrganizerEvent, timezone: string): { from: string; through: string } | null {
  if (!event.startsAt || !event.endsAt) return null;
  const start = Date.parse(event.startsAt), end = Date.parse(event.endsAt);
  // PostgreSQL may retain fractions below Date's millisecond precision.
  const remainder = (value: string) => Number((value.match(/\.(\d{1,9})(?:Z|[+-]\d{2}:\d{2})$/)?.[1] ?? "").padEnd(9, "0").slice(3));
  const startRemainder = remainder(event.startsAt), endRemainder = remainder(event.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || (end === start && endRemainder <= startRemainder)) return null;
  const formatter = new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const date = (instant: number) => {
    const parts = formatter.formatToParts(instant);
    return ["year", "month", "day"].map(type => parts.find(part => part.type === type)!.value.padStart(type === "year" ? 4 : 2, "0")).join("-");
  };
  // The recorded end instant is exclusive: a midnight ending does not occupy the next day.
  return { from: date(start), through: date(endRemainder > 0 ? end : end - 1) };
}

export function filterPortfolio(events: readonly OrganizerEvent[], filters: PortfolioFilters): { valid: boolean; events: OrganizerEvent[] } {
  try { new Intl.DateTimeFormat("en", { timeZone: filters.timezone }).format(0); }
  catch { return { valid: false, events: [] }; }
  if ((filters.from && !validPortfolioDate(filters.from)) || (filters.through && !validPortfolioDate(filters.through))
    || (filters.from && filters.through && filters.from > filters.through)) return { valid: false, events: [] };
  const query = filters.query.trim().toLowerCase();
  return { valid: true, events: events.filter(event => {
    if (filters.status && filters.status !== event.status) return false;
    if (query && ![event.title, event.eventCode].some(value => value.toLowerCase().includes(query))) return false;
    if (!filters.from && !filters.through) return true;
    const interval = portfolioInterval(event, filters.timezone);
    if (!interval) return filters.includeUndated;
    return (!filters.from || interval.through >= filters.from) && (!filters.through || interval.from <= filters.through);
  }) };
}

export function portfolioMonthDays(month: string, mondayFirst: boolean): string[] {
  if (!/^\d{4}-\d{2}$/.test(month) || !validPortfolioDate(month + "-01")) return [];
  const date = new Date(month + "-01T12:00:00Z"), weekday = date.getUTCDay();
  date.setUTCDate(1 - (mondayFirst ? (weekday + 6) % 7 : weekday));
  return Array.from({ length: 42 }, () => {
    const result = date.toISOString().split("T")[0]; date.setUTCDate(date.getUTCDate() + 1); return validPortfolioDate(result) ? result : "";
  });
}
