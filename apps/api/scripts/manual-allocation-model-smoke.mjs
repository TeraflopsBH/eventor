import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function verifyManualModel(client,f){
 const query=(sql,args=[])=>client.query(sql,args);
 async function actor(member=f.actor){await query("SELECT set_config('app.actor_membership_id',$1,true)",[member]);}
 async function model(operational=true,event=f.eventId,session=f.sessionId,member=f.actor,staff=f.staffSession){
  return(await query('SELECT eogp.build_manual_allocation_model($1,$2,$3,$4,$5,$6) result',[f.org,member,staff,event,session,operational])).rows[0].result;
 }
 async function denied(operation,code){
  await query('SAVEPOINT expected_manual_failure');
  try{await assert.rejects(operation,error=>error.code===code);}finally{await query('ROLLBACK TO SAVEPOINT expected_manual_failure');await query('RELEASE SAVEPOINT expected_manual_failure');}
 }
 await query('BEGIN');
 try{
  await query('SET LOCAL ROLE eventor_owner');await query("SELECT set_config('app.organization_id',$1,true)",[f.org]);await actor();
  const initial=await model();assert.equal(initial.operationalBlock,null);assert.equal(initial.sourceCurrent,true);
  assert.equal(initial.targets.length,4);assert.equal(initial.roster.length,4);
  assert.equal(initial.source.approvalId,f.approvalId);assert.equal(initial.source.projection.capacity.overallCapacity,3);
  assert.equal(initial.targets.some(t=>t.targetId===f.label),false,'Drawn999 is an annotation, not a placement');
  assert.ok(initial.roster.every(p=>p.displayName.startsWith('Synthetic')));
  assert.equal(JSON.stringify(initial).includes('PRIVATE_SYNTHETIC'),false,'Provider capacity evidence is not part of the allocation model');
  assert.equal(JSON.stringify(initial).includes('sourceLinks'),false);
  await query("SET LOCAL TIME ZONE 'UTC'");const utc=await model();
  await query("SET LOCAL TIME ZONE 'Europe/Sarajevo'");assert.equal((await model()).contextHash,utc.contextHash,'Connection timezone must not change a review fingerprint');
  await query("UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3",[f.org,f.prep,f.prepRole]);
  assert.equal((await model()).sourceCurrent,true,'Current allocation authority does not depend on the historical source approver retaining their grants');
  await query('UPDATE eogp.user_role_grants SET revoked_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.prep,f.prepRole]);
  await denied(()=>model(true,randomUUID()),'42501');
  await denied(()=>model(true,f.eventId,randomUUID()),'P0002');
  await denied(()=>model(true,f.eventId,f.sessionId,f.prep,f.staffSession),'42501');
  await actor(f.prep);await denied(()=>model(true,f.eventId,f.sessionId,f.prep,f.prepSession),'42501');await actor();
  await query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='guest.read'",[f.org,f.role]);
  await denied(()=>model(),'42501');await query("INSERT INTO eogp.role_permissions VALUES($1,$2,'guest.read')",[f.org,f.role]);
  await query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='allocation.manage'",[f.org,f.role]);
  await denied(()=>model(),'42501');await query("INSERT INTO eogp.role_permissions VALUES($1,$2,'allocation.manage')",[f.org,f.role]);
  await query("UPDATE eogp.event_capability_overrides SET enabled=false WHERE organization_id=$1 AND event_id=$2 AND capability_code='seating'",[f.org,f.eventId]);
  assert.equal((await model(false)).operationalBlock,'seating_disabled');await denied(()=>model(),'P2681');
  await query("UPDATE eogp.event_capability_overrides SET enabled=true WHERE organization_id=$1 AND event_id=$2 AND capability_code='seating'",[f.org,f.eventId]);
  const changed=(await query("UPDATE eogp.event_participations SET roster_display_name_override='Synthetic later name',revision=revision+1 WHERE organization_id=$1 AND id=$2 RETURNING revision",[f.org,f.guests[0].participationId])).rows[0];
  assert.ok(changed.revision>1);assert.notEqual((await model()).contextHash,initial.contextHash,'Roster label/revision changes invalidate review context');
  await actor(f.prep);
  const capacity={...f.capacity,overallCapacity:2};
  const review=(await query('SELECT eogp.review_venue_capacity($1,$2,$3,$4,$5,$6::jsonb) result',
   [f.org,f.prep,f.prepSession,f.sourceRevisionId,f.capacityConfirmationId,JSON.stringify(capacity)])).rows[0].result;
  await query('SELECT eogp.confirm_venue_capacity($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,true)',
   [f.org,f.prep,f.prepSession,f.sourceRevisionId,randomUUID(),f.capacityConfirmationId,review.reviewId,review.fingerprint,JSON.stringify(capacity)]);
  await actor();const stale=await model(false);assert.equal(stale.sourceCurrent,false);assert.equal(stale.operationalBlock,'source_unusable');
  assert.equal(stale.source.projection.capacity.overallCapacity,3,'Historical copied capacity is not rewritten');await denied(()=>model(),'P2681');
  console.log('PASS actual scoped allocation model without event/venue/Registry authority, canonical source/privacy, timezone stability and source/capability/roster drift');
 }finally{await query('ROLLBACK');}
}
