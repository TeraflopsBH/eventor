import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {manualFixture} from './manual-allocation-fixture.mjs';
import {checklistFixture} from './event-checklist-fixture.mjs';
export async function verifyTimetableReferences(c){
 const f=await manualFixture(c),args=[f.org,f.prep,f.prepSession,f.eventId],reason='Synthetic recorded-source timetable';
 await c.query('BEGIN');await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true)",[f.org]);
 await c.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'task.assign')",[f.org,f.prepRole]);await c.query('COMMIT');
 const provider=await checklistFixture(c),grant=randomUUID();
 async function seedBooking(org,actor){const draft=randomUUID(),revision=randomUUID(),offer=randomUUID(),offerRevision=randomUUID(),booking=randomUUID();
  await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true)",[org]);
   await c.query('INSERT INTO eogp.booking_drafts(id,organization_id,created_by_membership_id) VALUES($1,$2,$3)',[draft,org,actor]);
   await c.query("INSERT INTO eogp.booking_draft_revisions(id,organization_id,draft_id,revision_number,values_snapshot,created_by_membership_id) VALUES($1,$2,$3,1,'{}',$4)",[revision,org,draft,actor]);
   await c.query("INSERT INTO eogp.booking_offers(id,organization_id,draft_id,status) VALUES($1,$2,$3,'accepted')",[offer,org,draft]);
   await c.query("INSERT INTO eogp.booking_offer_revisions(id,organization_id,offer_id,revision_number,draft_revision_id,terms_snapshot,currency,subtotal,tax_amount,total_amount,state,issued_at,accepted_at) VALUES($1,$2,$3,1,$4,'{\"PRIVATE_SYNTHETIC_PROVIDER_TERMS\":true}','BAM',0,0,0,'accepted',clock_timestamp(),clock_timestamp())",[offerRevision,org,offer,revision]);
   await c.query("INSERT INTO eogp.booking_records(id,organization_id,booking_code,source_offer_revision_id) VALUES($1,$2,$3,$4)",[booking,org,'SYN-TIMETABLE-'+booking,offerRevision]);await c.query('COMMIT');return booking;
  }catch(e){await c.query('ROLLBACK');throw e;}}
 const ownBooking=await seedBooking(f.org,f.prep),providerBooking=await seedBooking(provider.org,provider.actors.preparer.member);
 await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true)",[provider.org]);
  await c.query("INSERT INTO eogp.collaboration_grants(id,organization_id,grantee_organization_id,scope_kind,scope_booking_id,purpose,projection,allowed_actions,status,proposed_by_membership_id,accepted_by_membership_id,accepted_at) VALUES($1,$2,$3,'booking',$4,'Synthetic recorded booking link','{}',ARRAY['booking.event.link'],'active',$5,$6,clock_timestamp())",[grant,provider.org,f.org,providerBooking,provider.actors.preparer.member,f.prep]);
  await c.query("SELECT set_config('app.organization_id',$1,true)",[f.org]);
  for(const [booking,owner,g]of [[ownBooking,f.org,null],[providerBooking,provider.org,grant]])await c.query("INSERT INTO eogp.booking_event_links(organization_id,booking_owner_organization_id,booking_id,event_id,grant_owner_organization_id,collaboration_grant_id,created_by_membership_id) VALUES($1,$2,$3,$4,$5,$6,$7)",[f.org,owner,booking,f.eventId,g?provider.org:null,g,f.prep]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}
 async function tx(fn){await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.prep]);const result=await fn();await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}}
 const task=await tx(async()=>(await c.query("SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({label:'Synthetic room briefing',dueAt:null,assigneeMembershipId:null,reason})])).rows[0].result.receipt.taskId);
 const read=()=>tx(async()=>(await c.query('SELECT eogp.read_event_timetable($1,$2,$3,$4) result',args)).rows[0].result);
 const command=(action,input)=>tx(async()=>(await c.query('SELECT eogp.execute_event_timetable($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,randomUUID(),action,JSON.stringify(input)])).rows[0].result);
 const windows=[{taskId:task,startsAt:'2032-01-01T09:00:00Z',endsAt:'2032-01-01T09:10:00Z'}];
 const before=(await c.query('SELECT to_jsonb(s) data FROM eogp.event_venue_snapshots s WHERE organization_id=$1 ORDER BY id',[f.org])).rows;
 await command('save',{expectedVersion:0,windows,reason});let current=await read();
 assert.equal(current.currentSource.context.spatialReferences.length,1);assert.equal(current.currentSource.context.nativeReferences.length,1);
 assert.equal(current.currentSource.context.nativeReferences[0].id,f.approvalId);assert.equal(current.currentSource.context.nativeReferences[0].withdrawn,false);
 assert.equal(current.currentSource.context.bookingReferences.length,2);assert.equal(current.currentSource.context.bookingReferences.find(b=>b.bookingId===ownBooking).grantId,null);
 assert.equal(current.currentSource.context.bookingReferences.find(b=>b.bookingId===providerBooking).grantId,grant);
 assert.ok(!JSON.stringify(current).includes('PRIVATE_SYNTHETIC'));assert.ok(!JSON.stringify(current).includes('snapshot_content'));assert.ok(!JSON.stringify(current).includes('viewBox'));
 const reviewed=await command('review',{expectedVersion:1,reviewFingerprint:current.reviewFingerprint,acknowledgedUnplanned:false,reason});
 await tx(async()=>c.query('SELECT eogp.withdraw_native_event_plan($1,$2,$3,$4,$5,$6,true)',[f.org,f.prep,f.prepSession,f.approvalId,randomUUID(),'Synthetic independent source withdrawal']));
 current=await read();assert.equal(current.sourceChanged,true);assert.equal(current.currentSource.context.nativeReferences[0].withdrawn,true);assert.equal(current.revision.source.context.nativeReferences[0].withdrawn,false);
 await assert.rejects(()=>command('publish',{expectedVersion:2,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason}),e=>e.code==='P2731');
 await command('save',{expectedVersion:2,windows,reason});current=await read();const fresh=await command('review',{expectedVersion:3,reviewFingerprint:current.reviewFingerprint,acknowledgedUnplanned:false,reason});
 await command('publish',{expectedVersion:4,sourceFingerprint:fresh.receipt.sourceFingerprint,reason});
 assert.equal((await read()).revision.source.context.nativeReferences[0].withdrawn,true,'publication silently restored source approval');
 assert.deepEqual((await c.query('SELECT to_jsonb(s) data FROM eogp.event_venue_snapshots s WHERE organization_id=$1 ORDER BY id',[f.org])).rows,before,'timetable rewrote copied geometry');
 assert.ok((await c.query('SELECT withdrawn_at FROM eogp.event_native_plan_approvals WHERE organization_id=$1 AND id=$2',[f.org,f.approvalId])).rows[0].withdrawn_at);
 // Ending an event-owned link changes the timetable source; no provider quote
 // terms or commercial authority are read or changed by timetable publication.
 current=await read();const link=current.currentSource.context.bookingReferences.find(b=>b.bookingId===providerBooking).id;
 await tx(async()=>c.query('SELECT eogp.end_event_booking_link($1,$2,$3,$4)',[f.org,f.eventId,f.prep,link]));
 current=await read();assert.equal(current.sourceChanged,true);assert.equal(current.currentSource.context.bookingReferences.find(b=>b.bookingId===providerBooking).status,'ended');
 console.log('PASS actual copied spatial/native and own/cross-provider booking references without geometry/private capacity/commercial evidence; independent source withdrawal/link ending invalidates current sources, preserves history and never restores approval or changes geometry');
}
