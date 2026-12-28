import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {timetableFixture} from './production-timetable-fixture.mjs';
export async function verifyTimetableEnvelope(c){
 const f=await timetableFixture(c),a=f.actors.coordinator,args=[f.org,a.member,a.session,f.eventId],reason='Synthetic supported timetable envelope';
 const placed=[...f.tasks],started=Date.now();
 async function tx(fn){await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,a.member]);const result=await fn();await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}}
 const create=async n=>(await c.query("SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({label:'Synthetic envelope task '+n,dueAt:null,assigneeMembershipId:null,reason})])).rows[0].result.receipt.taskId;
 await tx(async()=>{for(let n=2;n<5000;n++){const task=await create(n);if(n<200)placed.push(task);}});
 const windows=placed.map(taskId=>({taskId,startsAt:'2032-01-01T08:00:00Z',endsAt:'2032-01-01T08:20:00Z'}));assert.equal(windows.length,200);
 const command=async(action,input)=>tx(async()=>(await c.query('SELECT eogp.execute_event_timetable($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,randomUUID(),action,JSON.stringify(input)])).rows[0].result);
 const read=()=>tx(async()=>(await c.query('SELECT eogp.read_event_timetable($1,$2,$3,$4) result',args)).rows[0].result);
 await command('save',{expectedVersion:0,windows,reason});let state=await read();assert.equal(state.currentSource.inventoryCount,5000);assert.equal(state.currentSource.inventoryLimited,false);assert.equal(state.currentSource.unplannedCount,4800);assert.equal(state.tasks.length,50);assert.equal(state.taskNextOffset,50);
 const reviewed=await command('review',{expectedVersion:1,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:true,reason});
 await command('publish',{expectedVersion:2,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
 await tx(()=>create(5000));state=await read();assert.equal(state.currentSource.inventoryCount,5001);assert.equal(state.currentSource.inventoryLimited,true);assert.equal(state.revision.windows.length,200);assert.equal(state.publishedVersion,3);
 await assert.rejects(()=>command('save',{expectedVersion:3,windows,reason}),e=>e.code==='22023');
 const own=await tx(async()=>(await c.query('SELECT eogp.read_task_timetable($1,$2,$3,$4,$5) result',[...args,f.tasks[0]])).rows[0].result);assert.equal(own.publishedWindow.version,3);
 console.log('PASS actual 5000 canonical tasks/200 timed windows review+publication, paged4800 unplanned tasks;5001 blocks new writes while retained plan/history/minimal window remain readable ('+(Date.now()-started)+'ms synthetic envelope exercise; not a production target)');
}
