import assert from 'node:assert/strict';
import test from 'node:test';
import { staffInvitationLink, staffInvitationTokenFromLink, consumeStaffInvitation, staffInvitationResumePath } from '../src/features/staff-invitations/staff-invitation-link.ts';
const origin='https://eventor.example.invalid',token='evsi1_'+'a'.repeat(43);
test('staff invitations accept only one exact credential on the same staff origin',()=>{
 const link=staffInvitationLink(token,origin);
 assert.equal(staffInvitationTokenFromLink(link,origin),token);
 for(const invalid of [link.replace(origin,'https://other.example.invalid'),link.replace('#','?tracking=1#'),link+'&invite='+token,link+'&extra=1',link.replace('/staff/membership-invitation','/offers'),link.replace('https://','https://user@'),link.replace('evsi1_','evbi1_'),'/staff/membership-invitation#invite='+token]) assert.equal(staffInvitationTokenFromLink(invalid,origin),null);
});
test('capture clears valid and malformed fragments and queries before returning continuation',()=>{
 for(const suffix of ['#invite='+token,'#invite=bad','?invite='+token,'#invite='+token+'&invite='+token,'']) {
  const location=new URL(origin+'/staff/membership-invitation'+suffix),changes=[];
  const result=consumeStaffInvitation(location,{replaceState:(...args)=>changes.push(args)});
  assert.equal(changes.length,1);assert.deepEqual(changes[0],[null,'','/staff/membership-invitation']);
  assert.equal(result.token,suffix==='#invite='+token?token:null);
  assert.equal(result.invalid,Boolean(suffix)&&suffix!=='#invite='+token);
 }
 const changes=[];assert.deepEqual(consumeStaffInvitation(new URL(origin+'/'),{replaceState:(...args)=>changes.push(args)}),{token:null,invalid:false});assert.equal(changes.length,0);
});
test('workspace reload continuation is a bounded relative private route',()=>{
 assert.equal(staffInvitationResumePath(token),'/staff/membership-invitation#invite='+token);
 for(const bad of [null,'//elsewhere.invalid','evsi1_wrong']) assert.equal(staffInvitationResumePath(bad),'/staff/membership-invitation');
});
