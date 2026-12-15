import assert from 'node:assert/strict';
import test from 'node:test';
import {consumeStaffEnrollment,staffEnrollmentResumePath} from '../src/features/staff-invitations/staff-enrollment-link.ts';
const base='https://staff.example.invalid',token='evse1_'+'a'.repeat(43);
test('email enrollment consumes only one exact proof fragment and strips invalid private input',()=>{
 for(const suffix of ['#token='+token,'?token='+token,'#token='+token+'&token='+token,'#token='+token+'&extra=1','#token=evsi1_'+'a'.repeat(43),'#token=bad','']){
  const writes=[],result=consumeStaffEnrollment(new URL(base+'/staff-enrollments'+suffix),{replaceState:(...args)=>writes.push(args)});
  assert.deepEqual(writes,[[null,'','/staff-enrollments']]);assert.equal(result.token,suffix==='#token='+token?token:null);assert.equal(result.invalid,Boolean(suffix)&&suffix!=='#token='+token);
 }
 assert.deepEqual(consumeStaffEnrollment(new URL(base+'/'),{replaceState:()=>assert.fail('Unrelated path changed')}),{token:null,invalid:false});
 assert.equal(staffEnrollmentResumePath(token),'/staff-enrollments#token='+token);
 for(const bad of [null,'//outside.invalid','evsi1_'+'a'.repeat(43)])assert.equal(staffEnrollmentResumePath(bad),'/staff-enrollments');
});
