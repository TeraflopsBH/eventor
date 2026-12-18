import assert from 'node:assert/strict';
import test from 'node:test';
import {effectScope,ref} from 'vue';
import {useBulkGuestFields} from '../src/features/event-guests/useBulkGuestFields.ts';
const fields=[{fieldId:'text-a',label:'Synthetic text',valueType:'text',retired:false},{fieldId:'integer-a',label:'Synthetic integer',valueType:'integer',retired:false},{fieldId:'boolean-a',label:'Synthetic boolean',valueType:'boolean',retired:false},{fieldId:'retired-a',label:'Synthetic retired',valueType:'text',retired:true}];
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
function fixture(overrides={}){
 const scope=effectScope(),eventId=ref('event-a'),guests=ref([{participationId:'guest-b',expectedRevision:2},{participationId:'guest-a',expectedRevision:1}]),disabled=ref(false),calls=[],busy=[],completed=[],denied=[];let confirmed=true;
 const api={listGuestFieldDefinitions:async()=>({data:structuredClone(fields)}),setEventGuestBulkFieldValue:async(...args)=>{calls.push(args);throw Error('Synthetic lost reply');},...overrides};
 const state=scope.run(()=>useBulkGuestFields({eventId,guests,disabled,api,translate:key=>key,formatError:()=> 'Synthetic error',confirm:()=>confirmed,busy:value=>busy.push(value),completed:value=>completed.push(value),denied:value=>denied.push(value)}));
 return{scope,eventId,guests,disabled,state,calls,busy,completed,denied,cancel:()=>{confirmed=false;}};
}
async function open(f){await f.state.load();f.state.fieldId.value='text-a';f.state.draft.value='Synthetic value';}
test('bulk field unchanged form recovers exact sorted selection/body/key; explicit changes discard the old retry',async t=>{
 const f=fixture();t.after(()=>f.scope.stop());await open(f);await f.state.save();await f.state.save();assert.equal(f.calls.length,2);assert.equal(f.calls[0][3],f.calls[1][3]);assert.deepEqual(f.calls[0][2],f.calls[1][2]);assert.equal(f.calls[0][2].guests[0].participationId,'guest-a');
 f.state.draft.value='Changed value';assert.equal(f.state.hasPending.value,false);await f.state.save();assert.notEqual(f.calls[1][3],f.calls[2][3]);
});
test('bulk field typed false/zero and retired clear retain their meaning; invalid or unconfirmed values never send',async t=>{
 const f=fixture();t.after(()=>f.scope.stop());await open(f);f.state.fieldId.value='integer-a';f.state.draft.value='';await f.state.save();f.state.draft.value='1.5';await f.state.save();assert.equal(f.calls.length,0);f.state.draft.value='0';await f.state.save();assert.equal(f.calls.at(-1)[2].value,0);
 f.state.fieldId.value='boolean-a';f.state.draft.value='false';await f.state.save();assert.equal(f.calls.at(-1)[2].value,false);
 f.state.fieldId.value='retired-a';f.state.draft.value='Synthetic';await f.state.save();assert.equal(f.calls.length,2);f.state.clearValue.value=true;await f.state.save();assert.equal(f.calls.at(-1)[2].value,null);
 f.cancel();await f.state.save();assert.equal(f.calls.length,3);
});
test('bulk field current denial clears metadata/value/retry and reports the current parent denial',async t=>{
 const f=fixture({setEventGuestBulkFieldValue:async()=>{throw Object.assign(Error('Synthetic denial'),{status:403});}});t.after(()=>f.scope.stop());await open(f);await f.state.save();assert.equal(f.state.definitions.value,null);assert.equal(f.state.draft.value,'');assert.equal(f.state.hasPending.value,false);assert.equal(f.denied.length,1);
});
test('bulk field old write cannot update a changed selection or release the new metadata read busy flag',async t=>{
 const old=deferred(),newRead=deferred();let reads=0;
 const f=fixture({listGuestFieldDefinitions:()=>++reads===1?Promise.resolve({data:structuredClone(fields)}):newRead.promise,setEventGuestBulkFieldValue:()=>old.promise});t.after(()=>f.scope.stop());await open(f);const saving=f.state.save();f.guests.value=[{participationId:'guest-c',expectedRevision:4}];const loading=f.state.load();old.resolve({data:{processedCount:2,updatedCount:2}});await saving;assert.equal(f.completed.length,0);assert.equal(f.state.busy.value,true);newRead.resolve({data:structuredClone(fields)});await loading;assert.equal(f.state.busy.value,false);
});
test('bulk field obsolete denial cannot clear a newer event form',async t=>{
 const old=deferred();const f=fixture({setEventGuestBulkFieldValue:()=>old.promise});t.after(()=>f.scope.stop());await open(f);const saving=f.state.save();f.eventId.value='event-b';await open(f);f.state.draft.value='Newer form';old.reject(Object.assign(Error('Synthetic obsolete denial'),{status:403}));await saving;assert.equal(f.state.draft.value,'Newer form');assert.equal(f.denied.length,0);assert.equal(f.state.error.value,'');
});
test('bulk field close discards pending completion; double submission issues one command',async()=>{
 const old=deferred();let count=0;const f=fixture({setEventGuestBulkFieldValue:()=>{count++;return old.promise;}});await open(f);const saving=f.state.save();await f.state.save();assert.equal(count,1);f.scope.stop();old.resolve({data:{processedCount:2,updatedCount:2}});await saving;assert.equal(f.state.definitions.value,null);assert.equal(f.completed.length,0);assert.equal(f.busy.at(-1),false);
});
