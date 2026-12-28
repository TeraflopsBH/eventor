import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {timetableFixture,timetableEffects} from './production-timetable-fixture.mjs';
export async function verifyProductionDependencyEnvelope(c){
 const f=await timetableFixture(c),a=f.actors.coordinator,args=[f.org,a.member,a.session,f.eventId],reason='Synthetic full dependency-plan envelope';
 async function tx(fn){await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,a.member]);const value=await fn();await c.query('COMMIT');return value;}catch(e){await c.query('ROLLBACK');throw e;}}
 const ids=[...f.tasks];await tx(async()=>{for(let i=2;i<200;i++)ids.push((await c.query("SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({label:'Synthetic dependency envelope '+i,dueAt:null,assigneeMembershipId:null,reason})])).rows[0].result.receipt.taskId);});
 const windows=ids.map(taskId=>({taskId,startsAt:'2032-01-01T08:00:00.123456Z',endsAt:'2032-01-01T08:00:00.123456Z'})),links=[];
 for(let gap=1;links.length<600;gap++)for(let i=0;i+gap<ids.length&&links.length<600;i++)links.push({id:randomUUID(),predecessorTaskId:ids[i],successorTaskId:ids[i+gap],kind:['finish_start','start_start','finish_finish'][links.length%3],lagSeconds:0});
 const dependencyDocument={schemaVersion:1,links},command=(action,input)=>tx(async()=>(await c.query('SELECT eogp.execute_production_plan($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,randomUUID(),action,JSON.stringify(input)])).rows[0].result);
 const started=Date.now();await command('save',{expectedVersion:0,windows,dependencyDocument,reason});
 const state=await tx(async()=>(await c.query('SELECT eogp.read_production_plan($1,$2,$3,$4) result',args)).rows[0].result);assert.equal(state.analysis.nodes.length,200);assert.equal(state.analysis.feasible,true);assert.equal(state.dependencyDocument.links.length,600);assert.equal(state.currentSource.unplannedCount,0);
 const reviewed=await command('review',{expectedVersion:1,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:false,reason});await command('publish',{expectedVersion:2,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
 const before=await timetableEffects(c,f.org);await assert.rejects(()=>command('save',{expectedVersion:3,windows,dependencyDocument:{schemaVersion:1,links:[...links,{...links[0],id:randomUUID()}]},reason}),e=>e.code==='22023');assert.deepEqual(await timetableEffects(c,f.org),before,'oversized graph changed canonical facts');
 console.log('PASS actual200 canonical timed tasks/600 mixed typed links explicit save/review/publication with exact microsecond milestones and601-link write refusal ('+(Date.now()-started)+'ms owned synthetic graph exercise; not a production target)');
}
