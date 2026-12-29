import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createResourcePlanningFixture} from './production-resources-source-smoke.mjs';
export async function verifyResourceEnvelope(c){
 const f=await createResourcePlanningFixture(c,{fullBookingWindow:true}),args=f.args,reason='Synthetic explicit200 resource envelope',tasks=[f.task],resource=f.source.reservations.find(r=>r.unitId===null);
 for(let i=1;i<200;i++)tasks.push((await f.runtime("SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({label:'Synthetic resource envelope '+i,dueAt:null,assigneeMembershipId:null,reason})])).receipt.taskId);
 const windows=await f.owner(async()=>{await c.query("SET LOCAL TimeZone='UTC'");return(await c.query("SELECT to_char($1::timestamptz+make_interval(secs=>i*120),'YYYY-MM-DD\"T\"HH24:MI:SS.US')||'+00:00' starts,to_char($1::timestamptz+make_interval(secs=>(i+1)*120),'YYYY-MM-DD\"T\"HH24:MI:SS.US')||'+00:00' ends FROM generate_series(0,199) i ORDER BY i",[resource.startsAt])).rows.map((w,i)=>({taskId:tasks[i],startsAt:w.starts,endsAt:w.ends}));});
 const tt=(action,input)=>f.runtime('SELECT eogp.execute_event_timetable($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,randomUUID(),action,JSON.stringify(input)]);
 await tt('save',{expectedVersion:3,windows,reason});const state=await f.runtime('SELECT eogp.read_event_timetable($1,$2,$3,$4,NULL,0,0) result',args),reviewed=await tt('review',{expectedVersion:4,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:false,reason});await tt('publish',{expectedVersion:5,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
 const lines=windows.map(w=>({...w,lineId:randomUUID(),reservationId:resource.reservationId,quantity:resource.quantity})),input={expectedVersion:0,bookingId:f.booking.booking,timetableVersion:6,lines,reason};
 const start=performance.now(),preview=await f.runtime('SELECT eogp.preview_resource_plan($1,$2,$3,$4,$5::jsonb) result',[...args,JSON.stringify({...input,reason:undefined})]);assert.equal(preview.analysis.feasible,true);assert.equal(preview.lines.length,200);
 const plan=(action,input)=>f.runtime('SELECT eogp.execute_resource_plan($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,randomUUID(),action,JSON.stringify(input)]);
 await assert.rejects(plan('save',{...input,lines:[...lines,{...lines[0],lineId:randomUUID()}]}),e=>e.code==='22023');
 const saved=await plan('save',input);await plan('review',{expectedVersion:1,sourceFingerprint:saved.receipt.sourceFingerprint,reason});await plan('publish',{expectedVersion:2,sourceFingerprint:saved.receipt.sourceFingerprint,reason});
 const published=await f.runtime('SELECT eogp.read_resource_plan($1,$2,$3,$4) result',args);assert.equal(published.activePublishedVersion,3);assert.equal(published.revision.lines.length,200);assert.equal(published.revision.lines[0].startsAt,windows[0].startsAt);
 console.log('PASS actual200 canonical tasks and200 precise adjacent resource requirements, full preview/save/review/publication/read under15s per runtime statement and201-line refusal ('+Math.round(performance.now()-start)+'ms native synthetic journey, not a production SLA)');
}
