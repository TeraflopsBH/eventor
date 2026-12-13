import assert from 'node:assert/strict';
import test from 'node:test';
import {eventLocalTimeChoices,resolveEventLocalTime,formatUtcOffset} from '../src/features/events/event-local-time.ts';

test('ordinary Sarajevo times resolve independently of the host zone',()=>{
 assert.deepEqual(eventLocalTimeChoices('2031-01-18T11:00','Europe/Sarajevo'),[{instant:'2031-01-18T10:00:00.000Z',offsetMinutes:60}]);
 assert.deepEqual(eventLocalTimeChoices('2031-07-18T11:00','Europe/Sarajevo'),[{instant:'2031-07-18T09:00:00.000Z',offsetMinutes:120}]);
 assert.equal(resolveEventLocalTime('2031-01-18T11:00','Europe/Sarajevo',''),'2031-01-18T10:00:00.000Z');
});
test('repeated Sarajevo clock time requires one exact explicit occurrence',()=>{
 const values=eventLocalTimeChoices('2031-10-26T02:30','Europe/Sarajevo');
 assert.deepEqual(values,[{instant:'2031-10-26T00:30:00.000Z',offsetMinutes:120},{instant:'2031-10-26T01:30:00.000Z',offsetMinutes:60}]);
 assert.throws(()=>resolveEventLocalTime('2031-10-26T02:30','Europe/Sarajevo',''));
 for(const value of values)assert.equal(resolveEventLocalTime('2031-10-26T02:30','Europe/Sarajevo',value.instant),value.instant);
 assert.throws(()=>resolveEventLocalTime('2031-10-26T02:30','Europe/Sarajevo','2031-10-26T02:30:00.000Z'));
});
test('skipped, invalid and incomplete inputs never normalize to a different clock time',()=>{
 for(const value of ['2031-03-30T02:30','2031-02-29T12:00','2031-02-31T12:00','2031-13-01T12:00','2031-01-18T24:00','2031-01-18T11:00:30','']){
  assert.deepEqual(eventLocalTimeChoices(value,'Europe/Sarajevo'),[]);assert.throws(()=>resolveEventLocalTime(value,'Europe/Sarajevo','2031-01-18T10:00:00.000Z'));
 }
 assert.deepEqual(eventLocalTimeChoices('2031-01-18T11:00','Invalid/Zone'),[]);
});
test('half-hour transitions and a skipped day retain actual zone offsets',()=>{
 assert.deepEqual(eventLocalTimeChoices('2031-04-06T01:45','Australia/Lord_Howe'),[{instant:'2031-04-05T14:45:00.000Z',offsetMinutes:660},{instant:'2031-04-05T15:15:00.000Z',offsetMinutes:630}]);
 assert.deepEqual(eventLocalTimeChoices('2031-10-05T02:15','Australia/Lord_Howe'),[]);
 assert.deepEqual(eventLocalTimeChoices('2011-12-30T12:00','Pacific/Apia'),[]);
 assert.equal(formatUtcOffset(345),'UTC+05:45');assert.equal(formatUtcOffset(-210),'UTC−03:30');
});
test('an unchanged recorded occurrence preserves seconds and fractions without choosing another occurrence',()=>{
 const offsetForm='2031-10-26T02:30:23.456+01:00';
 assert.equal(resolveEventLocalTime('2031-10-26T02:30','Europe/Sarajevo',offsetForm,offsetForm),offsetForm);
 const original='2031-10-26T01:30:23.456Z';
 const choices=eventLocalTimeChoices('2031-10-26T02:30','Europe/Sarajevo',original);
 assert.equal(choices[1].instant,original);assert.equal(resolveEventLocalTime('2031-10-26T02:30','Europe/Sarajevo',original,original),original);
 assert.equal(resolveEventLocalTime('2031-10-26T02:30','Europe/Sarajevo',choices[0].instant,original),choices[0].instant);
 assert.throws(()=>resolveEventLocalTime('2031-10-26T02:31','Europe/Sarajevo',original,original));
 assert.equal(resolveEventLocalTime('2031-01-18T11:00','Europe/Sarajevo','','2031-01-18T10:00:23.456Z'),'2031-01-18T10:00:23.456Z');
});
