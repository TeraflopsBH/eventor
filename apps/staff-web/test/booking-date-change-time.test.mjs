import {test} from 'node:test';
import assert from 'node:assert/strict';
import {unambiguousZonedLocalDateTimeToIso as convert} from '../src/local-date-time.ts';
test('date-change review requires one venue-local instant, including half-hour transitions',()=>{
 assert.equal(convert('2027-03-05T11:00','Europe/Sarajevo'),'2027-03-05T10:00:00.000Z');
 assert.throws(()=>convert('2027-03-28T02:30','Europe/Sarajevo'));
 assert.throws(()=>convert('2027-10-31T02:30','Europe/Sarajevo'));
 assert.throws(()=>convert('2027-04-04T01:45','Australia/Lord_Howe'));
 assert.equal(convert('2027-04-04T03:00','Australia/Lord_Howe'),'2027-04-03T16:30:00.000Z');
});
