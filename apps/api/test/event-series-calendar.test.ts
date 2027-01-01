import test from 'node:test';
import assert from 'node:assert/strict';
import { eventSeriesCalendar, eventSeriesSelection } from '../src/event-series-calendar.js';

const configuration = (patch: Record<string, unknown> = {}) => ({ title: 'Synthetic weekly briefing', timezoneName: 'Europe/Sarajevo',
  startsAtLocal: '2027-03-21T09:00', frequency: 'weekly', interval: 1, count: 3, durationSeconds: 3600,
  exclusions: [], overrides: [], ...patch });

test('weekly recurrence preserves local clock across DST, while duration is elapsed', () => {
  const result = eventSeriesCalendar(configuration());
  assert.deepEqual(result.occurrences.map(item => item.startsAtLocal), ['2027-03-21T09:00', '2027-03-28T09:00', '2027-04-04T09:00']);
  assert.deepEqual(result.occurrences.map(item => item.options[0]?.startsAt), ['2027-03-21T08:00:00Z', '2027-03-28T07:00:00Z', '2027-04-04T07:00:00Z']);
  const crossing = eventSeriesCalendar(configuration({ startsAtLocal: '2027-03-28T01:30', count: 1 }));
  assert.equal(crossing.occurrences[0]?.options[0]?.endsAtLocal, '2027-03-28T03:30:00');
});

test('spring gap remains visible and cannot be selected or silently shifted', () => {
  const result = eventSeriesCalendar(configuration({ startsAtLocal: '2027-03-21T02:30' }));
  assert.equal(result.occurrences[1]?.kind, 'gap');
  assert.deepEqual(result.occurrences[1]?.options, []);
  assert.throws(() => eventSeriesSelection(result, [{ ordinal: 2, startsAt: '2027-03-28T01:30:00Z' }]));
  const changed = eventSeriesCalendar(configuration({ startsAtLocal: '2027-03-21T02:30', overrides: [
    { ordinal: 2, startsAtLocal: '2027-03-28T03:30', title: 'Explicit changed occurrence', durationSeconds: 1800 },
  ] }));
  assert.equal(changed.occurrences[1]?.kind, 'unique');
  assert.equal(changed.occurrences[1]?.options[0]?.startsAt, '2027-03-28T01:30:00Z');
});

test('autumn ambiguity offers both exact choices without an implicit selection', () => {
  const result = eventSeriesCalendar(configuration({ startsAtLocal: '2027-10-31T02:30', count: 1 }));
  assert.equal(result.occurrences[0]?.kind, 'ambiguous');
  assert.deepEqual(result.occurrences[0]?.options.map(item => item.startsAt), ['2027-10-31T00:30:00Z', '2027-10-31T01:30:00Z']);
  assert.deepEqual(eventSeriesSelection(result, []), []);
  for (const option of result.occurrences[0]!.options) {
    assert.deepEqual(eventSeriesSelection(result, [{ ordinal: 1, startsAt: option.startsAt }]), [{ ordinal: 1, startsAt: option.startsAt }]);
  }
  assert.throws(() => eventSeriesSelection(result, [{ ordinal: 1, startsAt: '2027-10-31T02:30:00Z' }]));
});

test('non-hour transitions and the skipped date-line day are represented exactly', () => {
  const repeated = eventSeriesCalendar(configuration({ timezoneName: 'Australia/Lord_Howe', startsAtLocal: '2027-04-04T01:45', count: 1 }));
  assert.deepEqual(repeated.occurrences[0]?.options.map(item => item.offset), ['+11:00', '+10:30']);
  const gap = eventSeriesCalendar(configuration({ timezoneName: 'Australia/Lord_Howe', startsAtLocal: '2027-10-03T02:15', count: 1 }));
  assert.equal(gap.occurrences[0]?.kind, 'gap');
  const dateline = eventSeriesCalendar(configuration({ timezoneName: 'Pacific/Apia', startsAtLocal: '2011-12-29T12:00', frequency: 'daily', count: 3 }));
  assert.deepEqual(dateline.occurrences.map(item => item.kind), ['unique', 'gap', 'unique']);
});

test('finite ordinal identity, exclusions, explicit edits and partial selection remain independent', () => {
  const result = eventSeriesCalendar(configuration({ startsAtLocal: '2028-02-28T10:00', frequency: 'daily', exclusions: [2], overrides: [
    { ordinal: 3, startsAtLocal: '2028-03-02T15:00', title: 'Changed draft only', durationSeconds: 7200 },
  ] }));
  assert.deepEqual(result.occurrences.map(item => [item.ordinal, item.startsAtLocal, item.excluded]), [
    [1, '2028-02-28T10:00', false], [2, '2028-02-29T10:00', true], [3, '2028-03-02T15:00', false],
  ]);
  assert.deepEqual(eventSeriesSelection(result, [{ ordinal: 3, startsAt: '2028-03-02T14:00:00Z' }]), [{ ordinal: 3, startsAt: '2028-03-02T14:00:00Z' }]);
  assert.throws(() => eventSeriesSelection(result, [{ ordinal: 2, startsAt: '2028-02-29T09:00:00Z' }]));
  assert.throws(() => eventSeriesSelection(result, [1, 1].map(() => ({ ordinal: 1, startsAt: '2028-02-28T09:00:00Z' }))));
});

test('strict bounds and calendar validation reject coercion and arbitrary recurrence', () => {
  const invalid = [ { count: 101 }, { count: '3' }, { count: null }, { interval: 0 }, { interval: 53 },
    { frequency: 'monthly' }, { durationSeconds: 604801 }, { durationSeconds: 0 }, { durationSeconds: 1.5 },
    { timezoneName: '+01:00' }, { timezoneName: 'Imaginary/Venue' }, { startsAtLocal: '2027-02-30T10:00' },
    { startsAtLocal: '2027-01-01T10:00Z' }, { startsAtLocal: '2100-12-31T10:00' }, { title: ' trailing ' },
    { exclusions: [1, 1] }, { exclusions: [4] }, { count: 2, overrides: [{ ordinal: 3, startsAtLocal: '2027-01-01T10:00', title: 'Bad', durationSeconds: 60 }] },
    { unknown: true },
  ];
  for (const patch of invalid) assert.throws(() => eventSeriesCalendar(configuration(patch)), JSON.stringify(patch));
  assert.equal(eventSeriesCalendar(configuration({ count: 100 })).occurrences.length, 100);
});
