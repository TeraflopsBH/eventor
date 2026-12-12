import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import ts from 'typescript';
import {effectScope, ref} from 'vue';
const require=createRequire(import.meta.url);
const source=await readFile(new URL('../src/features/events/useOrganizerEvents.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText.replace('from "vue"',`from ${JSON.stringify(pathToFileURL(require.resolve('vue')).href)}`);
const {useOrganizerEvents}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const event={eventId:'event-a',title:'Synthetic meeting',eventCode:'TEST-A',status:'draft'};
const input={title:event.title,eventCode:event.eventCode,startsAt:'2031-01-18T10:00:00Z',endsAt:'2031-01-18T11:00:00Z',timezoneName:'Europe/Sarajevo'};
function fixture(overrides={}){
 const scope=effectScope(),errors=[],organizationId=ref('org-a'),activeTab=ref('events'),busy=ref(false),pageNotice=ref(''),pageError=ref('');
 const api={getOrganizerEvents:async()=>({data:[event]}),getOrganizationProfile:async()=>({data:{defaultTimezone:'Europe/Sarajevo'}}),getOrganizerEventSessions:async()=>({data:[]}),...overrides};
 const state=scope.run(()=>useOrganizerEvents({api,organizationId,activeTab,busy,pageNotice,pageError,clearMessages:()=>{pageNotice.value='';pageError.value='';},showError:e=>errors.push(e),translate:key=>key}));
 return {state,scope,errors,organizationId,activeTab,busy,pageNotice,pageError};
}
test('lost event reply retries exact key; changed details and a fresh form use new keys',async t=>{
 const calls=[];let succeed=false;
 const f=fixture({createOrganizerEvent:async(...args)=>{calls.push(args);if(!succeed)throw Error('synthetic lost reply');return {data:event};}});t.after(()=>f.scope.stop());
 assert.equal(await f.state.createEvent(input),false);
 assert.equal(await f.state.createEvent({...input,title:'Changed meeting'}),false);
 assert.equal(await f.state.createEvent({...input}),false);
 assert.equal(calls[0][2],calls[2][2]);assert.notEqual(calls[0][2],calls[1][2]);
 succeed=true;assert.equal(await f.state.createEvent(input),true);assert.equal(calls[0][2],calls[3][2]);
 assert.equal(f.state.selectedEventId.value,event.eventId);assert.equal(f.state.events.value.length,1);
 await f.state.createEvent(input);assert.notEqual(calls[3][2],calls[4][2]);
 f.state.forgetEventCreation();assert.equal(f.busy.value,false);
});
test('lost session reply recovers same request in its event; closed context clears keys',async t=>{
 const keys=[];let succeed=false;
 const f=fixture({createOrganizerEventSession:async(org,id,body,key)=>{keys.push(key);if(!succeed)throw Error('synthetic lost reply');return {data:{sessionId:'session-a'}};}});t.after(()=>f.scope.stop());
 await f.state.showSessions(event.eventId);
 const body={code:'SESSION-A',title:'Synthetic session'};
 assert.equal(await f.state.createSession(event.eventId,body),false);
 succeed=true;assert.equal(await f.state.createSession(event.eventId,{...body}),true);assert.equal(keys[0],keys[1]);
 f.state.closeSessions();await f.state.showSessions(event.eventId);
 await f.state.createSession(event.eventId,body);assert.notEqual(keys[1],keys[2]);
});
test('old create completion cannot reload or populate the new workspace or release its busy flag',async t=>{
 const old=deferred(),newRead=deferred();let reads=0;
 const f=fixture({createOrganizerEvent:()=>old.promise,getOrganizerEvents:()=>{reads++;return newRead.promise;}});t.after(()=>f.scope.stop());
 const saving=f.state.createEvent(input);assert.equal(f.busy.value,true);
 f.organizationId.value='org-b';assert.equal(f.busy.value,false);
 const refreshing=f.state.refresh();assert.equal(f.busy.value,true);
 old.resolve({data:event});assert.equal(await saving,false);assert.equal(reads,1);assert.equal(f.state.selectedEventId.value,'');assert.equal(f.pageNotice.value,'');assert.equal(f.busy.value,true);
 newRead.resolve({data:[]});await refreshing;assert.equal(f.busy.value,false);assert.deepEqual(f.state.events.value,[]);
});
test('leaving and returning to Events rejects old reads even in the same organization',async t=>{
 const old=deferred();const f=fixture({getOrganizerEvents:()=>old.promise});t.after(()=>f.scope.stop());
 const reading=f.state.refresh();f.activeTab.value='settings';f.activeTab.value='events';
 old.resolve({data:[event]});await reading;assert.deepEqual(f.state.events.value,[]);assert.equal(f.state.defaultTimezone.value,'');
});
test('current denial clears private event/session state; old denial cannot clear a newer workspace',async t=>{
 const denial=Object.assign(new Error('synthetic denied'),{status:403});const old=deferred();
 const f=fixture({createOrganizerEvent:()=>old.promise});t.after(()=>f.scope.stop());await f.state.refresh();await f.state.showSessions(event.eventId);
 const saving=f.state.createEvent(input);old.reject(denial);assert.equal(await saving,false);assert.deepEqual(f.state.events.value,[]);assert.equal(f.state.sessions.value,null);assert.equal(f.errors.at(-1),denial);
});
test('late session read after close/reopen cannot overwrite the newer list',async t=>{
 const old=deferred();let n=0;const newer=[{sessionId:'session-new'}];
 const f=fixture({getOrganizerEventSessions:()=>++n===1?old.promise:Promise.resolve({data:newer})});t.after(()=>f.scope.stop());
 const opening=f.state.showSessions(event.eventId);f.state.closeSessions();await f.state.showSessions(event.eventId);old.resolve({data:[{sessionId:'session-old'}]});await opening;assert.deepEqual(f.state.sessions.value,newer);
});
test('denied obsolete request cannot clear a later workspace or its notice',async t=>{
 const old=deferred();const f=fixture({createOrganizerEvent:()=>old.promise});t.after(()=>f.scope.stop());
 const saving=f.state.createEvent(input);f.organizationId.value='org-b';await f.state.refresh();f.pageNotice.value='New workspace notice';
 old.reject(Object.assign(new Error('synthetic old denial'),{status:403}));assert.equal(await saving,false);assert.equal(f.state.events.value.length,1);assert.equal(f.pageNotice.value,'New workspace notice');assert.equal(f.errors.length,0);
});
test('double submission while saving issues only one event command',async t=>{
 const pending=deferred();let calls=0;const f=fixture({createOrganizerEvent:()=>{calls++;return pending.promise;}});t.after(()=>f.scope.stop());
 const saving=f.state.createEvent(input);assert.equal(await f.state.createEvent(input),false);assert.equal(calls,1);pending.resolve({data:event});assert.equal(await saving,true);
});
