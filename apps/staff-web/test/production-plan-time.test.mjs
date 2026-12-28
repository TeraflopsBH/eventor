import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizePlanInstant,planInstantMicroseconds,formatPlanInstant} from '../src/features/checklist/production-plan-time.ts';
import {eventLocalTimeChoices} from '../src/features/events/event-local-time.ts';
test('production windows retain exact stored microseconds across offset normalization and minute controls',()=>{
 assert.equal(normalizePlanInstant('2032-01-01T09:00:00.123456+01:00'),'2032-01-01T08:00:00.123456Z');
 assert.equal(normalizePlanInstant('2032-01-01T08:00:00.123456Z'),'2032-01-01T08:00:00.123456Z');
 assert.equal(planInstantMicroseconds('1969-12-31T23:59:59.999999Z'),-1n);
 assert.equal(planInstantMicroseconds('2032-01-01T08:00:00.000002Z')-planInstantMicroseconds('2032-01-01T08:00:00.000001Z'),1n);
 const stored='2032-01-01T08:00:01.123456+00:00';
 assert.equal(eventLocalTimeChoices('2032-01-01T09:00','Europe/Sarajevo',stored)[0].instant,stored);
});
test('Bosnian production review makes sub-minute advisory changes visible while preserving ordinary minute formatting',()=>{
 assert.equal(formatPlanInstant('2032-01-01T08:00:00Z','bs-BA','Europe/Sarajevo'),'01.01.2032 09:00');
 assert.equal(formatPlanInstant('2032-01-01T08:00:01.000001Z','bs-BA','Europe/Sarajevo'),'01.01.2032 09:00:01.000001');
 assert.ok(normalizePlanInstant('0001-01-01T00:00:00.000001Z').endsWith('.000001Z'));
 assert.ok(normalizePlanInstant('9999-12-31T23:59:59.999999Z').endsWith('.999999Z'));
});
