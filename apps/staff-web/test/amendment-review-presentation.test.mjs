import assert from 'node:assert/strict';
import test from 'node:test';
import {formatRecordedMoney} from '../src/features/booking-cancellations/amendment-review-presentation.ts';

test('recorded commercial review preserves decimal text beyond safe integer precision',()=>{
 assert.equal(formatRecordedMoney('9007199254740993.01','USD','en'),'$9,007,199,254,740,993.01');
 assert.equal(formatRecordedMoney('-0.01','USD','en'),'-$0.01');
 assert.equal(formatRecordedMoney('12.345678','USD','en'),'$12.345678');
});
test('recorded review formats Bosnian amounts independently in their own currencies',()=>{
 assert.match(formatRecordedMoney('1234.50','BAM','bs-BA'),/^1\.234,50\s+KM$/);
 assert.match(formatRecordedMoney('9007199254740993.01','EUR','bs-BA'),/^9\.007\.199\.254\.740\.993,01\s+€$/);
 assert.equal(formatRecordedMoney(120,'USD','en'),'$120.00');
});
test('unknown decimal/currency forms retain the recorded text instead of inventing a value',()=>{
 assert.equal(formatRecordedMoney('not-recorded','USD','en'),'not-recorded USD');
 assert.equal(formatRecordedMoney('100.01','invalid','en'),'100.01 invalid');
 const precise='0.'+'1'.repeat(21);assert.equal(formatRecordedMoney(precise,'USD','en'),precise+' USD');
});
