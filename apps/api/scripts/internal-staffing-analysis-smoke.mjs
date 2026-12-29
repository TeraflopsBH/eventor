import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {productionDependencyFixture} from './production-dependencies-fixture.mjs';
export async function verifyStaffingAnalysis(c){
 const f=await productionDependencyFixture(c),a=f.actors.coordinator;await c.query('BEGIN');try{
  await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,a.member]);
  const source=(await c.query('SELECT eogp.staffing_source($1,$2,3,true) result',[f.org,f.eventId])).rows[0].result;
  const analyze=async(slots,s=source,eligibility=false)=>(await c.query('SELECT eogp.analyze_staffing($1,$2::jsonb,$3::jsonb,$4) result',[f.org,JSON.stringify(s),JSON.stringify(slots),eligibility])).rows[0].result;
  const slot={taskId:f.tasks[0],startsAt:'2032-01-01T07:00:00Z',endsAt:'2032-01-01T10:00:00Z',breaks:[]};assert.equal((await analyze([slot])).feasible,true);
  assert.equal((await analyze([{...slot,breaks:[{startsAt:'2032-01-01T08:30:00Z',endsAt:'2032-01-01T08:45:00Z'}]}])).diagnostics[0].code,'coverage_gap');
  const milestone={...source,windows:[{taskId:f.tasks[0],startsAt:'2032-01-01T08:00:00.123456Z',endsAt:'2032-01-01T08:00:00.123456Z'}]};
  assert.equal((await analyze([{...slot,startsAt:'2032-01-01T08:00:00.123456Z'}],milestone)).feasible,true);
  assert.equal((await analyze([{...slot,endsAt:'2032-01-01T08:00:00.123456Z'}],milestone)).feasible,false);
  assert.equal((await analyze([{...slot,breaks:[{startsAt:'2032-01-01T08:00:00.123456Z',endsAt:'2032-01-01T08:00:00.123457Z'}]}],milestone)).feasible,false);
  assert.equal((await analyze([{...slot,breaks:[{startsAt:'2032-01-01T07:00:00Z',endsAt:'2032-01-01T08:00:00.123456Z'}]}],milestone)).feasible,true);
  const people=Array.from({length:200},()=>({taskId:randomUUID(),assigneeMembershipId:f.actors.performer.member,assignmentEpoch:randomUUID(),label:'Synthetic bounded shift'}));
  const windows=people.map(p=>({taskId:p.taskId,startsAt:'2032-01-01T08:00:00Z',endsAt:'2032-01-01T09:00:00Z'})),large={...source,source:{...source.source,placedTasks:people},windows};
  const started=performance.now(),result=await analyze(windows.map(w=>({...w,breaks:[]})),large);assert.equal(result.feasible,false);assert.equal(result.diagnosticCount,19900);assert.equal(result.diagnostics.length,400);assert.equal(result.diagnosticsTruncated,true);assert.equal(result.unplannedTaskIds.length,0);
  console.log('PASS pure staffing coverage/break and half-open microsecond milestone boundaries; bounded200-node overlap analysis counts19900 conflicts without materializing more than400 diagnostics ('+Math.round(performance.now()-started)+'ms synthetic only)');
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}
}
