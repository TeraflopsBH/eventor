import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function verifyManualCommands(client,f){
 const query=(sql,args=[])=>client.query(sql,args);
 const sql=async(statement,args)=>(await query(statement,args)).rows[0].result;
 const actor=async member=>query("SELECT set_config('app.actor_membership_id',$1,true)",[member]);
 const model=()=>sql('SELECT eogp.build_manual_allocation_model($1,$2,$3,$4,$5,true) result',[f.org,f.actor,f.staffSession,f.eventId,f.sessionId]);
 const heads=()=>sql('SELECT eogp.manual_allocation_heads($1,$2,$3) result',[f.org,f.eventId,f.sessionId]);
 const save=(command,head,published,hash,placements)=>sql("SELECT eogp.save_manual_allocation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,'Synthetic reviewed placement choices') result",
  [f.org,f.actor,f.staffSession,f.eventId,f.sessionId,command,head,published,hash,JSON.stringify(placements)]);
 const review=(head,published,hash)=>sql('SELECT eogp.review_manual_allocation($1,$2,$3,$4,$5,$6,$7,$8) result',[f.org,f.actor,f.staffSession,f.eventId,f.sessionId,head,published,hash]);
 const publish=(command,head,published,hash,checked,ack,staff=f.staffSession)=>sql('SELECT eogp.publish_manual_allocation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,true) result',
  [f.org,f.actor,staff,f.eventId,f.sessionId,command,head,published,hash,checked.reviewId,checked.fingerprint,JSON.stringify(ack)]);
 const lock=(command,head,published,kind,target,expected,reason)=>sql('SELECT eogp.change_manual_allocation_lock($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true) result',
  [f.org,f.actor,f.staffSession,f.eventId,f.sessionId,command,head,published,kind,f.guests[0].participationId,target,expected,reason]);
 const state=(command,head,published,kind)=>sql('SELECT eogp.change_manual_allocation_state($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true) result',
  [f.org,f.actor,f.staffSession,f.eventId,f.sessionId,command,head,published,kind,'Synthetic reviewed cleanup']);
 const placement=(index,target)=>({participationId:f.guests[index].participationId,targetId:target});
 async function denied(operation,code){await query('SAVEPOINT expected_command_failure');try{await assert.rejects(operation,error=>error.code===code);}finally{await query('ROLLBACK TO SAVEPOINT expected_command_failure');await query('RELEASE SAVEPOINT expected_command_failure');}}
 async function conserved(){
  const values={};for(const table of ['persons','event_participations','guest_groups','guest_group_memberships','guest_group_placement_rules','invitations','admission_credentials','attendance_records','resource_reservations','event_session_spaces'])
   values[table]=(await query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') value FROM eogp.${table} t WHERE organization_id=$1`,[f.org])).rows[0].value;
  return values;
 }
 await query('BEGIN');
 try{
  await query('SET LOCAL ROLE eventor_owner');await query("SELECT set_config('app.organization_id',$1,true)",[f.org]);await actor(f.actor);
  await denied(()=>sql('SELECT eogp.enable_event_seating($1,$2,$3,$4,$5,true) result',[f.org,f.actor,f.staffSession,f.eventId,randomUUID()]),'42501');
  await actor(f.prep);await query("DELETE FROM eogp.event_capability_overrides WHERE organization_id=$1 AND event_id=$2 AND capability_code='seating'",[f.org,f.eventId]);
  const seatingCommand=randomUUID(),enabled=await sql('SELECT eogp.enable_event_seating($1,$2,$3,$4,$5,true) result',[f.org,f.prep,f.prepSession,f.eventId,seatingCommand]);
  assert.equal(enabled.receipt.changed,true);assert.equal(enabled.receipt.enabled,true);
  assert.deepEqual(await sql('SELECT eogp.enable_event_seating($1,$2,$3,$4,$5,true) result',[f.org,f.prep,f.prepSession,f.eventId,seatingCommand]),{receipt:enabled.receipt,createdNow:false});
  const seatingState=await sql('SELECT eogp.read_event_seating_state($1,$2,$3,$4) result',[f.org,f.prep,f.prepSession,f.eventId]);assert.equal(seatingState.enabled,true);
  await actor(f.actor);
  const events=await sql('SELECT eogp.list_manual_allocation_events($1,$2,$3,0) result',[f.org,f.actor,f.staffSession]);assert.deepEqual(events.events.map(e=>e.eventId),[f.eventId]);
  const sessions=await sql('SELECT eogp.list_manual_allocation_sessions($1,$2,$3,$4,0) result',[f.org,f.actor,f.staffSession,f.eventId]);assert.deepEqual(sessions.sessions.map(s=>s.sessionId),[f.sessionId]);
  const unchanged=await conserved(),initial=await model(),firstCommand=randomUUID(),firstPlacements=[placement(0,f.seats[0]),placement(1,f.seats[1])];
  const first=await save(firstCommand,null,null,initial.contextHash,firstPlacements);assert.equal(first.createdNow,true);assert.equal(first.receipt.unassignedCount,1);
  const firstDraft=first.receipt.revisionId;
  const stored=(await query('SELECT rules_snapshot FROM eogp.event_allocation_revisions WHERE organization_id=$1 AND id=$2',[f.org,firstDraft])).rows[0].rules_snapshot;
  assert.equal(stored.model.source.projection,null,'Geometry stays in canonical event-owned snapshots');
  assert.deepEqual(await save(firstCommand,null,null,initial.contextHash,firstPlacements),{receipt:first.receipt,createdNow:false});
  await denied(()=>save(firstCommand,null,null,initial.contextHash,[]),'23505');
  const checked=await review(firstDraft,null,initial.contextHash);assert.equal(checked.analysis.unassigned[0].participationId,f.guests[2].participationId);
  const firstPublishCommand=randomUUID();await denied(()=>publish(firstPublishCommand,firstDraft,null,initial.contextHash,checked,[]),'P2684');
  const published=await publish(firstPublishCommand,firstDraft,null,initial.contextHash,checked,[f.guests[2].participationId]);
  const firstPublished=published.receipt.revisionId;assert.notEqual(firstPublished,firstDraft);assert.equal(published.receipt.assignedCount,2);
  const workspace=await sql('SELECT eogp.read_manual_allocation_workspace($1,$2,$3,$4,$5,0) result',[f.org,f.actor,f.staffSession,f.eventId,f.sessionId]);
  assert.equal(workspace.published.revisionId,firstPublished);assert.equal(workspace.draft,null);assert.equal(workspace.history.length,2);
  assert.ok(workspace.model.roster.every(g=>!Object.hasOwn(g,'rootPersonId')));assert.equal(workspace.published.changes[0].action,'plan.publish');
  assert.equal((await query('SELECT state FROM eogp.event_allocation_revisions WHERE organization_id=$1 AND id=$2',[f.org,firstDraft])).rows[0].state,'superseded');
  await denied(()=>query("UPDATE eogp.event_allocations SET seat_label='Synthetic forged label' WHERE organization_id=$1 AND allocation_revision_id=$2",[f.org,firstPublished]),'55000');
  await denied(()=>query('DELETE FROM eogp.event_allocation_revisions WHERE organization_id=$1 AND id=$2',[f.org,firstPublished]),'55000');
  const lockCommand=randomUUID(),protectedPlacement=await lock(lockCommand,firstPublished,firstPublished,'placement.lock',f.seats[0],null,'Synthetic protection');
  const protectedModel=await model();assert.equal(protectedModel.locks.length,1);assert.notEqual(protectedModel.contextHash,initial.contextHash);
  await denied(()=>save(randomUUID(),firstPublished,firstPublished,protectedModel.contextHash,[placement(0,f.seats[2]),placement(1,f.seats[1])]),'P2683');
  const full=[...firstPlacements,placement(2,f.seats[2])];
  const secondDraft=(await save(randomUUID(),firstPublished,firstPublished,protectedModel.contextHash,full)).receipt.revisionId;
  await denied(()=>state(randomUUID(),secondDraft,firstPublished,'plan.withdraw'),'P2681');
  const unlockCommand=randomUUID();const unlocked=await lock(unlockCommand,secondDraft,firstPublished,'placement.unlock',f.seats[0],protectedPlacement.receipt.lockId,'Synthetic explicit release');
  assert.equal(unlocked.createdNow,true);const afterUnlock=await model();assert.equal(afterUnlock.locks.length,0);
  assert.notEqual(afterUnlock.contextHash,initial.contextHash,'A lock/unlock cycle still invalidates an old review');
  await denied(()=>review(secondDraft,firstPublished,afterUnlock.contextHash),'P2681');
  const moved=[placement(0,f.seats[3]),placement(1,f.seats[1]),placement(2,f.seats[2])];
  const thirdDraft=(await save(randomUUID(),secondDraft,firstPublished,afterUnlock.contextHash,moved)).receipt.revisionId;
  const finalReview=await review(thirdDraft,firstPublished,afterUnlock.contextHash),secondPublishCommand=randomUUID();
  const secondPublished=await publish(secondPublishCommand,thirdDraft,firstPublished,afterUnlock.contextHash,finalReview,[]);
  const current=secondPublished.receipt.revisionId;assert.equal(secondPublished.receipt.unassignedCount,0);
  const beforeRecovery=(await query("SELECT jsonb_build_object('revisions',(SELECT count(*) FROM eogp.event_allocation_revisions WHERE organization_id=$1),'audits',(SELECT count(*) FROM eogp.audit_events WHERE organization_id=$1),'outbox',(SELECT count(*) FROM eogp.outbox_events WHERE organization_id=$1)) value",[f.org])).rows[0].value;
  assert.deepEqual(await save(firstCommand,null,null,initial.contextHash,firstPlacements),{receipt:first.receipt,createdNow:false});
  assert.deepEqual(await publish(firstPublishCommand,firstDraft,null,initial.contextHash,checked,[f.guests[2].participationId]),{receipt:published.receipt,createdNow:false});
  assert.deepEqual(await lock(lockCommand,firstPublished,firstPublished,'placement.lock',f.seats[0],null,'Synthetic protection'),{receipt:protectedPlacement.receipt,createdNow:false});
  assert.deepEqual(await lock(unlockCommand,secondDraft,firstPublished,'placement.unlock',f.seats[0],protectedPlacement.receipt.lockId,'Synthetic explicit release'),{receipt:unlocked.receipt,createdNow:false});
  const afterRecovery=(await query("SELECT jsonb_build_object('revisions',(SELECT count(*) FROM eogp.event_allocation_revisions WHERE organization_id=$1),'audits',(SELECT count(*) FROM eogp.audit_events WHERE organization_id=$1),'outbox',(SELECT count(*) FROM eogp.outbox_events WHERE organization_id=$1)) value",[f.org])).rows[0].value;
  assert.deepEqual(afterRecovery,beforeRecovery);assert.equal((await heads()).expectedPublishedRevisionId,current);
  assert.deepEqual(await conserved(),unchanged,'Manual placement did not edit roster, Registry, invitations, admission, reservations or source binding');
  await actor(f.prep);await query('SELECT eogp.withdraw_native_event_plan($1,$2,$3,$4,$5,$6,true)',[f.org,f.prep,f.prepSession,f.approvalId,randomUUID(),'Synthetic source withdrawal']);await actor(f.actor);
  await denied(()=>model(),'P2681');
  assert.deepEqual(await publish(secondPublishCommand,thirdDraft,firstPublished,afterUnlock.contextHash,finalReview,[]),{receipt:secondPublished.receipt,createdNow:false},'Recorded publication recovery survives later source withdrawal');
  const withdrawn=await state(randomUUID(),current,current,'plan.withdraw');assert.equal(withdrawn.createdNow,true);
  assert.equal((await heads()).expectedPublishedRevisionId,null);
  assert.equal((await query('SELECT count(*)::integer n FROM eogp.event_allocations WHERE organization_id=$1 AND allocation_revision_id=$2',[f.org,current])).rows[0].n,3,'Withdrawal preserves placement history');
  const historical=await sql('SELECT eogp.read_manual_allocation_revision_data($1,$2) result',[f.org,firstPublished]);
  assert.ok(historical.changes.some(change=>change.action==='placement.unlock'&&change.reason==='Synthetic explicit release'));
  assert.equal(historical.modelSnapshot.roster[0].rootPersonId,undefined);assert.equal(historical.analysis.assignments.length,2);assert.equal(historical.analysis.unassigned.length,1);
  for(const table of ['event_allocation_revisions','event_allocation_runs','event_allocations','event_allocation_locks'])
   assert.equal((await query("SELECT has_table_privilege('eventor_runtime',$1,'SELECT,INSERT,UPDATE,DELETE') allowed",['eogp.'+table])).rows[0].allowed,false);
  console.log('PASS canonical draft/review/exact-unassigned publication, immutable history, locks/reasoned move, stale review, original recovery after later changes and source-independent withdrawal');
 }finally{await query('ROLLBACK');}
}
