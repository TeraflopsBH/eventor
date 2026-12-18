import assert from 'node:assert/strict';
import test from 'node:test';
import {effectScope,ref} from 'vue';
import {useEventRsvpSettings} from '../src/features/events/useEventRsvpSettings.ts';
const base={eventId:'event-a',timezoneName:'Europe/Sarajevo',policy:{revisionId:'policy-a',revisionNumber:1,allowedResponses:['accepted','declined'],responseDeadline:'2031-10-26T01:30:23.456Z',responseChangeAllowed:true}};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
function fixture(overrides={}){
 const scope=effectScope(),eventId=ref('event-a'),readOnly=ref(false),calls=[];let confirmed=true;
 const api={getEventRsvpSettings:async()=>({data:structuredClone(base)}),publishEventRsvpSettings:async(...args)=>{calls.push(args);throw Error('Synthetic lost reply');},...overrides};
 const state=scope.run(()=>useEventRsvpSettings({eventId,readOnly,api,translate:key=>key,formatError:()=> 'Synthetic failure',confirm:()=>confirmed}));
 return{scope,eventId,readOnly,state,calls,cancel:()=>{confirmed=false;}};
}
test('RSVP exact open-form retry preserves recorded deadline, changed choices use a different key, refresh discards recovery',async t=>{
 const f=fixture();t.after(()=>f.scope.stop());await f.state.load();
 await f.state.publish();await f.state.publish();assert.equal(f.calls[0][2],f.calls[1][2]);assert.deepEqual(f.calls[0][1],f.calls[1][1]);assert.equal(f.calls[0][1].responseDeadline,base.policy.responseDeadline);
 f.state.allowChanges.value=false;await f.state.publish();assert.notEqual(f.calls[1][2],f.calls[2][2]);assert.equal(f.calls[2][1].responseChangeAllowed,false);
 await f.state.load();await f.state.publish();assert.notEqual(f.calls[0][2],f.calls[3][2]);
});
test('RSVP repeated deadlines require a chosen occurrence, skipped times refuse publication and clearing is explicit',async t=>{
 const f=fixture();t.after(()=>f.scope.stop());await f.state.load();
 f.state.deadline.value='2031-10-26T02:45';f.state.deadlineInstant.value='';await f.state.publish();assert.equal(f.calls.length,0);
 f.state.deadlineInstant.value='2031-10-26T00:45:00.000Z';await f.state.publish();assert.equal(f.calls.at(-1)[1].responseDeadline,'2031-10-26T00:45:00.000Z');
 f.state.deadline.value='2031-03-30T02:30';await f.state.publish();assert.equal(f.calls.length,1);
 f.state.deadline.value='';await f.state.publish();assert.equal(f.calls.at(-1)[1].responseDeadline,null);
});
test('RSVP confirmation, read-only state and empty answers never issue a publication',async t=>{
 const f=fixture();t.after(()=>f.scope.stop());await f.state.load();f.readOnly.value=true;await f.state.publish();f.readOnly.value=false;f.state.answers.value=[];await f.state.publish();f.state.answers.value=['accepted'];f.cancel();await f.state.publish();assert.equal(f.calls.length,0);assert.equal(f.state.hasPending.value,false);
});
test('RSVP current denial clears private values and recovery; stale conflicts keep the form for explicit refresh',async t=>{
 let denied=false;
 const f=fixture({publishEventRsvpSettings:async()=>{throw Object.assign(Error('Synthetic rejection'),{status:denied?403:412});}});t.after(()=>f.scope.stop());await f.state.load();await f.state.publish();assert.equal(f.state.settings.value.eventId,'event-a');assert.equal(f.state.hasPending.value,true);
 denied=true;await f.state.publish();assert.equal(f.state.settings.value,null);assert.equal(f.state.deadline.value,'');assert.deepEqual(f.state.answers.value,[]);assert.equal(f.state.hasPending.value,false);
});
test('RSVP old publication cannot overwrite a newer event or release its busy flag',async t=>{
 const old=deferred(),newRead=deferred();let reads=0;
 const f=fixture({getEventRsvpSettings:()=>++reads===1?Promise.resolve({data:structuredClone(base)}):newRead.promise,publishEventRsvpSettings:()=>old.promise});t.after(()=>f.scope.stop());await f.state.load();const publishing=f.state.publish();assert.equal(f.state.busy.value,true);
 f.eventId.value='event-b';const loading=f.state.load();old.resolve({data:structuredClone(base)});await publishing;assert.equal(f.state.settings.value,null);assert.equal(f.state.busy.value,true);assert.equal(f.state.notice.value,'');
 newRead.resolve({data:{...structuredClone(base),eventId:'event-b'}});await loading;assert.equal(f.state.settings.value.eventId,'event-b');assert.equal(f.state.busy.value,false);
});
test('RSVP closing while a reply is pending discards it and its retry; double-submit issues once',async()=>{
 const reply=deferred();let count=0;const f=fixture({publishEventRsvpSettings:()=>{count++;return reply.promise;}});await f.state.load();const first=f.state.publish();await f.state.publish();assert.equal(count,1);f.scope.stop();reply.resolve({data:structuredClone(base)});await first;assert.equal(f.state.settings.value,null);assert.equal(f.state.hasPending.value,false);assert.equal(f.state.notice.value,'');
});
test('RSVP late denial cannot erase a newer event policy',async t=>{
 const old=deferred();const f=fixture({getEventRsvpSettings:async event=>({data:{...structuredClone(base),eventId:event}}),publishEventRsvpSettings:()=>old.promise});t.after(()=>f.scope.stop());await f.state.load();const publishing=f.state.publish();f.eventId.value='event-b';await f.state.load();old.reject(Object.assign(Error('Synthetic late denial'),{status:403}));await publishing;assert.equal(f.state.settings.value.eventId,'event-b');assert.equal(f.state.error.value,'');
});
