import { sessionLocalTime } from "../../local-date-time.ts";

export interface EventLocalTimeChoice {
  instant: string;
  offsetMinutes: number;
}

// Enumerate nearby zone offsets and retain only exact round trips. Never
// normalize a skipped wall time or choose an occurrence of a repeated one.
export function eventLocalTimeChoices(value: string, timeZone: string, recordedInstant?: string | null): EventLocalTimeChoice[] {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return [];
  const wall = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0, 16) !== value) return [];
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
      minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    const offsets = new Set<number>();
    for (let hours = -72; hours <= 72; hours += 6) {
      const sample = wall + hours * 3_600_000;
      const p = Object.fromEntries(formatter.formatToParts(new Date(sample)).map(part => [part.type, part.value]));
      const local = Date.parse(`${p.year.padStart(4, "0")}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
      offsets.add(local - sample);
    }
    const recorded = recordedInstant ? Date.parse(recordedInstant) : NaN;
    return [...offsets].map(offset => ({ milliseconds: wall - offset, offsetMinutes: offset / 60_000 }))
      .filter(choice => sessionLocalTime(new Date(choice.milliseconds).toISOString(), timeZone) === value)
      .sort((a, b) => a.milliseconds - b.milliseconds)
      .map(choice => ({
        instant: Number.isFinite(recorded) && recorded >= choice.milliseconds && recorded < choice.milliseconds + 60_000
          ? recordedInstant! : new Date(choice.milliseconds).toISOString(),
        offsetMinutes: choice.offsetMinutes,
      }));
  } catch { return []; }
}

export function resolveEventLocalTime(value: string, timeZone: string, selected: string, recordedInstant?: string | null): string {
  const choices = eventLocalTimeChoices(value, timeZone, recordedInstant);
  if (choices.length === 1) return choices[0]!.instant;
  const chosen = choices.find(choice => choice.instant === selected);
  if (!chosen) throw new Error("A valid explicit local-time choice is required");
  return chosen.instant;
}

export function formatUtcOffset(minutes: number): string {
  const seconds = Math.round(Math.abs(minutes) * 60);
  const hours = String(Math.floor(seconds / 3600)).padStart(2, "0");
  const remainder = String(Math.floor(seconds % 3600 / 60)).padStart(2, "0");
  const suffix = seconds % 60 ? `:${String(seconds % 60).padStart(2, "0")}` : "";
  return `UTC${minutes < 0 ? "−" : "+"}${hours}:${remainder}${suffix}`;
}
