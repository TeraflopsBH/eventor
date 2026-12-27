import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {manualFixture} from './manual-allocation-fixture.mjs';
export async function verifyManualModes(c){
 for(const mode of ['zone','capacity_pool']){
  const f=await manualFixture(c,{mode});await c.query('BEGIN');
  try{
   await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.actor]);
   const base=[f.org,f.actor,f.staffSession,f.eventId,f.sessionId],sql=async(q,args)=>(await c.query(q,args)).rows[0].result;
   const model=await sql('SELECT eogp.build_manual_allocation_model($1,$2,$3,$4,$5,true) result',base),target=mode==='zone'?f.tableA:f.pool;
   assert.ok(model.targets.some(t=>t.targetId===target&&!t.blockedReason));assert.equal(model.targets.some(t=>t.targetId===f.label),false);
   const assignments=f.guests.slice(0,2).map(g=>({participationId:g.participationId,targetId:target}));
   const tooMany=await sql('SELECT eogp.analyze_manual_allocation($1::jsonb,$2::jsonb) result',[JSON.stringify(model),JSON.stringify([...assignments,{participationId:f.guests[2].participationId,targetId:target}])]);assert.equal(tooMany.valid,false);assert.ok(tooMany.issues.some(i=>i.code==='target_capacity'));
   const saved=await sql('SELECT eogp.save_manual_allocation($1,$2,$3,$4,$5,$6,NULL,NULL,$7,$8::jsonb,$9) result',[...base,randomUUID(),model.contextHash,JSON.stringify(assignments),'Synthetic '+mode+' review']);
   const checked=await sql('SELECT eogp.review_manual_allocation($1,$2,$3,$4,$5,$6,NULL,$7) result',[...base,saved.receipt.revisionId,model.contextHash]);
   const published=await sql('SELECT eogp.publish_manual_allocation($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,$10,$11::jsonb,true) result',[...base,randomUUID(),saved.receipt.revisionId,model.contextHash,checked.reviewId,checked.fingerprint,JSON.stringify([f.guests[2].participationId])]);
   const workspace=await sql('SELECT eogp.read_manual_allocation_workspace($1,$2,$3,$4,$5,0) result',base);assert.equal(workspace.published.revisionId,published.receipt.revisionId);assert.equal(workspace.published.analysis.assignments.length,2);assert.equal(workspace.published.analysis.unassigned.length,1);
   assert.equal((await c.query('SELECT count(*)::integer n FROM eogp.event_allocations WHERE organization_id=$1 AND allocation_revision_id=$2 AND allocation_kind=$3',[f.org,published.receipt.revisionId,mode])).rows[0].n,2);
   console.log('PASS actual '+mode+' canonical save/review/exact-unassigned publication, target/shared capacity and readback');
  }finally{await c.query('ROLLBACK');}
 }
}
