import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {productionDependencyFixture} from './production-dependencies-fixture.mjs';
import {cueEffects} from './production-cues-fixture.mjs';
export async function verifyProductionCueEnvelope(c){
 const f=await productionDependencyFixture(c),a=f.actors.coordinator,args=[f.org,a.member,a.session,f.eventId],reason='Synthetic bounded200-cue run sheet';
 const runtime=async(fn)=>{await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,a.member]);const result=await fn();await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}};
 const tasks=[...f.tasks];
 await runtime(async()=>{for(let i=0;i<198;i++){const r=(await c.query("SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({label:'Synthetic cue task '+i,dueAt:null,assigneeMembershipId:null,reason})])).rows[0].result;tasks.push(r.receipt.taskId);}});
 const windows=tasks.map(taskId=>({taskId,startsAt:'2032-01-01T08:00:00.123456Z',endsAt:'2032-01-01T08:00:00.123456Z'}));
 await runtime(async()=>{
  const cmd=async(action,input)=>(await c.query('SELECT eogp.execute_production_plan($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,randomUUID(),action,JSON.stringify(input)])).rows[0].result;
  await cmd('save',{expectedVersion:3,windows,dependencyDocument:{schemaVersion:1,links:[]},reason});const state=(await c.query('SELECT eogp.read_production_plan($1,$2,$3,$4) result',args)).rows[0].result;
  const reviewed=await cmd('review',{expectedVersion:4,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:true,reason});await cmd('publish',{expectedVersion:5,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
 });
 const kinds=['rehearsal','briefing','transition','break','technical_setup','teardown'];const cues=tasks.map((taskId,i)=>({taskId,sessionId:null,kind:kinds[i%6],instruction:'Synthetic bounded cue instruction '+i+' '+'.'.repeat(900)}));
 const command=(action,input)=>runtime(async()=>(await c.query('SELECT eogp.execute_run_sheet($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,randomUUID(),action,JSON.stringify(input)])).rows[0].result);
 const started=performance.now();await command('save',{expectedVersion:0,timetableVersion:6,cues,reason});const state=await runtime(async()=>(await c.query('SELECT eogp.read_run_sheet($1,$2,$3,$4) result',args)).rows[0].result);
 const reviewed=await command('review',{expectedVersion:1,sourceFingerprint:state.revision.sourceFingerprint,reason});await command('publish',{expectedVersion:2,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
 assert.equal(state.revision.cues.length,200);const before=await cueEffects(c,f.org);
 await assert.rejects(()=>command('save',{expectedVersion:3,timetableVersion:6,cues:[...cues,cues[0]],reason}),e=>e.code==='22023');assert.deepEqual(await cueEffects(c,f.org),before);
 console.log('PASS actual200 canonical tasks/200 distinct all-kind cues with long private instructions and exact zero-duration windows, explicit save/review/publication,201 refusal without effects; synthetic native journey ms='+Math.round(performance.now()-started)+' (not a production SLA)');
}
