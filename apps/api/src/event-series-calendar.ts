import { Temporal } from '@js-temporal/polyfill';
import type {
  EventSeriesCalendar, EventSeriesConfiguration, EventSeriesOccurrence, EventSeriesChoice,
} from '../../../packages/contracts/event-series.js';

function record(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    throw new RangeError('Only the complete documented series fields are accepted.');
  }
}
function integer(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError('Series numbers must be whole numbers within the displayed bounds.');
  }
  return value;
}
function text(value: unknown, minimum: number, maximum: number): string {
  if (typeof value !== 'string' || value !== value.trim() || value.length < minimum || value.length > maximum
    || /[\p{Cc}\p{Cs}]/u.test(value)) throw new RangeError('Invalid series text.');
  return value;
}
function local(value: unknown): Temporal.PlainDateTime {
  const source = text(value, 16, 16);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(source)) throw new RangeError('Use an exact local calendar minute.');
  const parsed = Temporal.PlainDateTime.from(source, { overflow: 'reject' });
  if (parsed.year < 1970 || parsed.year > 2100) throw new RangeError('Local years1970–2100 are supported.');
  return parsed;
}
const localString = (value: Temporal.PlainDateTime): string => value.toString({ smallestUnit: 'minute' });

/** Pure bounded preview. A local-time gap is never shifted to a different clock time. */
export function eventSeriesCalendar(value: unknown): EventSeriesCalendar {
  record(value, ['title', 'timezoneName', 'startsAtLocal', 'frequency', 'interval', 'count', 'durationSeconds', 'exclusions', 'overrides']);
  const title = text(value.title, 2, 250);
  const timezoneName = text(value.timezoneName, 2, 80);
  if (/^[+-]/.test(timezoneName) || timezoneName === 'Z') throw new RangeError('Choose a named IANA timezone.');
  const start = local(value.startsAtLocal);
  if (value.frequency !== 'daily' && value.frequency !== 'weekly') throw new RangeError('Choose daily or weekly recurrence.');
  const interval = integer(value.interval, 1, 52), count = integer(value.count, 1, 100);
  const durationSeconds = integer(value.durationSeconds, 1, 604800);
  if (!Array.isArray(value.exclusions) || value.exclusions.length > count
    || !Array.isArray(value.overrides) || value.overrides.length > count) throw new RangeError('Invalid occurrence choices.');
  const exclusions = value.exclusions.map(item => integer(item, 1, count));
  if (new Set(exclusions).size !== exclusions.length) throw new RangeError('Duplicate occurrence exclusion.');
  const overrides = value.overrides.map(item => {
    record(item, ['ordinal', 'startsAtLocal', 'title', 'durationSeconds']);
    return { ordinal: integer(item.ordinal, 1, count), startsAtLocal: localString(local(item.startsAtLocal)),
      title: text(item.title, 2, 250), durationSeconds: integer(item.durationSeconds, 1, 604800) };
  });
  if (new Set(overrides.map(item => item.ordinal)).size !== overrides.length) throw new RangeError('Duplicate occurrence override.');
  const configuration: EventSeriesConfiguration = { title, timezoneName, startsAtLocal: localString(start), frequency: value.frequency,
    interval, count, durationSeconds, exclusions: exclusions.sort((a, b) => a - b), overrides: overrides.sort((a, b) => a.ordinal - b.ordinal) };
  const occurrences: EventSeriesOccurrence[] = [];
  for (let ordinal = 1; ordinal <= count; ordinal++) {
    const calculated = start.add({ days: (ordinal - 1) * interval * (value.frequency === 'weekly' ? 7 : 1) });
    if (calculated.year > 2100) throw new RangeError('The recurrence exceeds supported local year2100.');
    const override = overrides.find(item => item.ordinal === ordinal);
    const wall = override ? local(override.startsAtLocal) : calculated;
    const duration = override?.durationSeconds ?? durationSeconds;
    const earlier = wall.toZonedDateTime(timezoneName, { disambiguation: 'earlier' });
    const later = wall.toZonedDateTime(timezoneName, { disambiguation: 'later' });
    const candidates = [earlier, later].filter(candidate => candidate.toPlainDateTime().equals(wall));
    const unique = candidates.filter((candidate, index) => candidates.findIndex(other => other.epochNanoseconds === candidate.epochNanoseconds) === index);
    const options = unique.map(candidate => {
      const end = candidate.add({ seconds: duration });
      return { startsAt: candidate.toInstant().toString(), endsAt: end.toInstant().toString(), offset: candidate.offset,
        endsAtLocal: end.toPlainDateTime().toString({ smallestUnit: 'second' }), endOffset: end.offset };
    });
    occurrences.push({ ordinal, startsAtLocal: localString(wall), title: override?.title ?? title, durationSeconds: duration,
      excluded: exclusions.includes(ordinal), kind: options.length === 0 ? 'gap' : options.length === 1 ? 'unique' : 'ambiguous', options });
  }
  return { configuration, occurrences };
}

/** No automatic selection, including unique occurrences. The caller reviews a subset. */
export function eventSeriesSelection(calendar: EventSeriesCalendar, value: unknown): EventSeriesChoice[] {
  if (!Array.isArray(value) || value.length > calendar.configuration.count) throw new RangeError('Invalid selected occurrences.');
  const choices = value.map(item => {
    record(item, ['ordinal', 'startsAt']);
    const ordinal = integer(item.ordinal, 1, calendar.configuration.count);
    const startsAt = text(item.startsAt, 20, 40);
    const occurrence = calendar.occurrences[ordinal - 1];
    if (!occurrence || occurrence.excluded || !occurrence.options.some(option => option.startsAt === startsAt)) {
      throw new RangeError('Select an exact reviewed candidate for a non-excluded occurrence.');
    }
    return { ordinal, startsAt };
  });
  if (new Set(choices.map(choice => choice.ordinal)).size !== choices.length) throw new RangeError('Duplicate selected occurrence.');
  return choices.sort((a, b) => a.ordinal - b.ordinal);
}
