import {randomUUID} from 'node:crypto';
import {timetableFixture} from './production-timetable-fixture.mjs';
export async function productionDependencyFixture(c,{precise=false}={}){
 const f=await timetableFixture(c),a=f.actors.coordinator,args=[f.org,a.member,a.session,f.eventId],reason='Synthetic retained legacy publication before graph planning';
 const windows=[{taskId:f.tasks[0],startsAt:precise?'2032-01-01T08:00:00.123456Z':'2032-01-01T08:00:00Z',endsAt:precise?'2032-01-01T09:00:00.123456Z':'2032-01-01T09:00:00Z'},{taskId:f.tasks[1],startsAt:'2032-01-01T08:00:00Z',endsAt:'2032-01-01T08:30:00Z'}];
 const legacyCommand={commandId:randomUUID(),action:'save',input:{expectedVersion:0,windows,reason}};
 await c.query('BEGIN');try{
  await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,a.member]);
  await c.query("SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb)",[...args,randomUUID(),JSON.stringify({label:'Synthetic unplanned follow-up',dueAt:null,assigneeMembershipId:null,reason})]);
  const command=async(action,input,id=randomUUID())=>(await c.query('SELECT eogp.execute_event_timetable($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,id,action,JSON.stringify(input)])).rows[0].result;
  const saved=await command('save',legacyCommand.input,legacyCommand.commandId),state=(await c.query('SELECT eogp.read_event_timetable($1,$2,$3,$4) result',args)).rows[0].result;
  const reviewed=await command('review',{expectedVersion:1,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:true,reason});
  await command('publish',{expectedVersion:2,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
  await c.query('COMMIT');return{...f,windows,legacyCommand,legacyReceipt:saved.receipt,dependencyDocument:{schemaVersion:1,links:[{id:randomUUID(),predecessorTaskId:f.tasks[0],successorTaskId:f.tasks[1],kind:'finish_start',lagSeconds:0}]}};
 }catch(e){await c.query('ROLLBACK');throw e;}
}
