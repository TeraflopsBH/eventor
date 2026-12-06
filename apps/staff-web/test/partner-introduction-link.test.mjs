import assert from 'node:assert/strict';
import test from 'node:test';
import { partnerIntroductionLink, partnerTokenFromLink, consumePartnerIntroduction, partnerIntroductionResumePath } from '../src/features/collaboration/partner-introduction-link.ts';
const origin='https://eventor.example.invalid',token='evpi1_'+'a'.repeat(43);
test('private introductions accept only one exact credential on the same staff origin',()=>{
 const link=partnerIntroductionLink(token,origin);
 assert.equal(partnerTokenFromLink(link,origin),token);
 for(const invalid of [link.replace(origin,'https://other.example.invalid'),link.replace('#','?tracking=1#'),link+'&partner='+token,link+'&extra=1',link.replace('/staff/partner-introduction','/offers'),link.replace('https://','https://user@'),link.replace('evpi1_','evbi1_'),'/staff/partner-introduction#partner='+token]) assert.equal(partnerTokenFromLink(invalid,origin),null);
});
test('capture clears valid and malformed fragments and queries before returning continuation',()=>{
 for(const suffix of ['#partner='+token,'#partner=bad','?partner='+token,'#partner='+token+'&partner='+token,'']) {
  const location=new URL(origin+'/staff/partner-introduction'+suffix),changes=[];
  const result=consumePartnerIntroduction(location,{replaceState:(...args)=>changes.push(args)});
  assert.equal(changes.length,1);assert.deepEqual(changes[0],[null,'','/staff/partner-introduction']);
  assert.equal(result.token,suffix==='#partner='+token?token:null);
  assert.equal(result.invalid,Boolean(suffix)&&suffix!=='#partner='+token);
 }
 const changes=[];assert.deepEqual(consumePartnerIntroduction(new URL(origin+'/'),{replaceState:(...args)=>changes.push(args)}),{token:null,invalid:false});assert.equal(changes.length,0);
});
test('workspace reload continuation is a bounded relative private route',()=>{
 assert.equal(partnerIntroductionResumePath(token),'/staff/partner-introduction#partner='+token);
 for(const bad of [null,'//elsewhere.invalid','evpi1_wrong']) assert.equal(partnerIntroductionResumePath(bad),'/staff/partner-introduction');
});
