import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import argon2 from 'argon2';
import {createAmendmentCommercialFixture} from './booking-amendment-review-fixture.mjs';
export async function createResourcePlanningFixture(c,{withSource=true,bookingSource=null,fullBookingWindow=false}={}){
 assert.match((await c.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]{16}$/,'Use an explicitly owned disposable resource database');
 const org='11111111-1111-4111-8111-111111111111',key=Buffer.alloc(32,93);
 await c.query('SET ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,false)",[org]);const booking=bookingSource??await createAmendmentCommercialFixture(c,{org,key});
 assert.equal((await c.query('SELECT count(*)::integer n FROM eogp.booking_records WHERE organization_id=$1 AND id=$2',[org,booking.booking])).rows[0].n,1,'Use the exact same-organization recorded booking');
 const user=randomUUID(),actor=randomUUID(),session=randomUUID(),role=randomUUID(),bookingRole=randomUUID(),bookingGrant=randomUUID(),password='CI-only-password-2026';const passwordHash=await argon2.hash(password,{type:argon2.argon2id}),email='ci-resource-'+user+'@example.invalid';
 async function owner(fn){await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);const v=await fn();await c.query('COMMIT');return v;}catch(e){await c.query('ROLLBACK');throw e;}}
 const interval=await owner(async()=>(await c.query("SELECT to_jsonb(min(starts_at)+interval '15 minutes') starts,to_jsonb(min(starts_at)+interval '30 minutes') ends,to_jsonb(min(starts_at)) booking_starts,to_jsonb(max(ends_at)) booking_ends FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_id=$2 AND status='confirmed'",[org,booking.booking])).rows[0]);
 await owner(async()=>{
  await c.query("INSERT INTO eogp.users(id,email,display_name,status,password_hash) VALUES($1,$2,'Synthetic resource coordinator','active',$3)",[user,email,passwordHash]);
  await c.query('INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES($1,$2,$3)',[actor,org,user]);
  await c.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '1 hour')",[session,user,org,actor,...[0,1].map(()=>createHash('sha256').update(randomBytes(32)).digest('hex'))]);
  await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic event resource planner','organization'),($4,$2,$5,'Synthetic exact booking source','booking')",[role,org,'CI-RESOURCE-'+role,bookingRole,'CI-RESOURCE-BOOKING-'+bookingRole]);
  await c.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'event.manage'),($1,$2,'task.assign'),($1,$3,'booking.manage')",[org,role,bookingRole]);
  await c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$4)",[org,actor,role,booking.creator]);
  await c.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,$4,'booking',$5,$6)",[bookingGrant,org,actor,bookingRole,booking.booking,booking.creator]);
 });
 const event=await owner(async()=>(await c.query("SELECT eogp.create_organizer_event($1,$2,$3,'Synthetic reserved resource planning',NULL,$4,$5,'Europe/Sarajevo','{}','{}') result",[org,actor,'SYN-RESOURCE-'+randomUUID(),fullBookingWindow?interval.booking_starts:interval.starts,fullBookingWindow?interval.booking_ends:interval.ends])).rows[0].result);
 await owner(async()=>{for(const code of ['guest_registry','invitations_rsvp','seating','guest_portal','checkin','prerequisites','operations_cockpit'])await c.query("INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,changed_by_membership_id) VALUES($1,$2,$3,false,$4) ON CONFLICT(organization_id,event_id,capability_code) DO UPDATE SET enabled=false",[org,event.eventId,code,actor]);});
 await owner(()=>c.query('INSERT INTO eogp.booking_event_links(organization_id,booking_owner_organization_id,booking_id,event_id,created_by_membership_id) VALUES($1,$1,$2,$3,$4)',[org,booking.booking,event.eventId,actor]));
 const args=[org,actor,session,event.eventId],reason='Synthetic resource source preparation';
 async function runtime(sql,values){return owner(async()=>{await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SET LOCAL statement_timeout='15s'");return(await c.query(sql,values)).rows[0].result;});}
 const task=(await runtime("SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({label:'Synthetic equipment setup',dueAt:null,assigneeMembershipId:null,reason})])).receipt.taskId;
 const command=(action,input)=>runtime('SELECT eogp.execute_event_timetable($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,randomUUID(),action,JSON.stringify(input)]);
 await command('save',{expectedVersion:0,windows:[{taskId:task,startsAt:interval.starts,endsAt:interval.ends}],reason});
 const state=await runtime('SELECT eogp.read_event_timetable($1,$2,$3,$4,NULL,0,0) result',args);const reviewed=await command('review',{expectedVersion:1,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:false,reason});await command('publish',{expectedVersion:2,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
 const read=()=>owner(async()=>(await c.query('SELECT eogp.resource_plan_source($1,$2,$3,$4,3,$5,true) result',[...args,booking.booking])).rows[0].result);
 const source=withSource?await read():null;await c.query('RESET ROLE');return{org,booking,user,actor,session,role,bookingRole,bookingGrant,password,email,event,task,args,interval,reason,owner,runtime,read,source};
}
export async function verifyResourceSource(c){
 const {org,booking,actor,session,bookingGrant,event,task,args,interval,reason,owner,runtime,read,source}=await createResourcePlanningFixture(c);
assert.equal(source.booking.bookingId,booking.booking);assert.equal(source.booking.sourceKind,'initial_snapshot');assert.ok(source.reservations.length>=2);assert.ok(source.reservations.every(r=>r.usable));assert.ok(source.reservations.some(r=>r.unitId!==null));assert.ok(source.reservations.some(r=>r.unitId===null));
 assert.ok(!JSON.stringify(source).includes('customerTerms'));assert.ok(!JSON.stringify(source).includes('serialReference'));assert.ok(!JSON.stringify(source).includes('priceSummary'));
 const commandPlan=(action,input,id=randomUUID())=>runtime('SELECT eogp.execute_resource_plan($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,id,action,JSON.stringify(input)]);
 const readPlan=(version=null)=>runtime('SELECT eogp.read_resource_plan($1,$2,$3,$4,$5,$6,0) result',[...args,version,booking.booking]);
 const choices=await runtime('SELECT eogp.list_resource_plan_bookings($1,$2,$3,$4,0) result',args);assert.ok(choices.bookings.some(b=>b.bookingId===booking.booking));
 const originalReservations=await owner(async()=>(await c.query("SELECT jsonb_agg(to_jsonb(r) ORDER BY id) rows FROM eogp.resource_reservations r WHERE organization_id=$1 AND booking_id=$2",[org,booking.booking])).rows[0].rows);
 const lines=source.reservations.map(r=>({lineId:randomUUID(),taskId:task,reservationId:r.reservationId,quantity:r.quantity,startsAt:interval.starts,endsAt:interval.ends}));
 const input={expectedVersion:0,bookingId:booking.booking,timetableVersion:3,lines,reason},commandId=randomUUID();
 const preview=await runtime('SELECT eogp.preview_resource_plan($1,$2,$3,$4,$5::jsonb) result',[...args,JSON.stringify({...input,reason:undefined})]);assert.equal(preview.analysis.feasible,true);assert.equal((await readPlan()).headVersion,0);
 const savedPlan=await commandPlan('save',input,commandId);assert.equal(savedPlan.createdNow,true);assert.deepEqual((await commandPlan('save',input,commandId)).receipt,savedPlan.receipt);
 let plan=await readPlan();assert.equal(plan.analysis.feasible,true);assert.equal(plan.revision.lines.length,lines.length);
 await commandPlan('review',{expectedVersion:1,sourceFingerprint:savedPlan.receipt.sourceFingerprint,reason});await commandPlan('publish',{expectedVersion:2,sourceFingerprint:savedPlan.receipt.sourceFingerprint,reason});
 assert.equal((await readPlan()).activePublishedVersion,3);
 const secondEvent=await owner(async()=>(await c.query("SELECT eogp.create_organizer_event($1,$2,$3,'Synthetic other resource event',NULL,$4,$5,'Europe/Sarajevo','{}','{}') result",[org,actor,'SYN-RESOURCE-OTHER-'+randomUUID(),interval.starts,interval.ends])).rows[0].result);
 await owner(()=>c.query('INSERT INTO eogp.booking_event_links(organization_id,booking_owner_organization_id,booking_id,event_id,created_by_membership_id) VALUES($1,$1,$2,$3,$4)',[org,booking.booking,secondEvent.eventId,actor]));
 const otherArgs=[org,actor,session,secondEvent.eventId],otherTask=(await runtime("SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[...otherArgs,randomUUID(),JSON.stringify({label:'Synthetic simultaneous resource need',dueAt:null,assigneeMembershipId:null,reason})])).receipt.taskId;
 const otherTimetable=(action,input)=>runtime('SELECT eogp.execute_event_timetable($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...otherArgs,randomUUID(),action,JSON.stringify(input)]);
 await otherTimetable('save',{expectedVersion:0,windows:[{taskId:otherTask,startsAt:interval.starts,endsAt:interval.ends}],reason});const otherState=await runtime('SELECT eogp.read_event_timetable($1,$2,$3,$4,NULL,0,0) result',otherArgs);
 const otherReviewed=await otherTimetable('review',{expectedVersion:1,reviewFingerprint:otherState.reviewFingerprint,acknowledgedUnplanned:false,reason});await otherTimetable('publish',{expectedVersion:2,sourceFingerprint:otherReviewed.receipt.sourceFingerprint,reason});
 const otherLines=[{...lines[0],lineId:randomUUID(),taskId:otherTask}],otherCommand=(action,input)=>runtime('SELECT eogp.execute_resource_plan($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...otherArgs,randomUUID(),action,JSON.stringify(input)]);
 const otherSaved=await otherCommand('save',{...input,lines:otherLines});
 const otherPreview=()=>runtime('SELECT eogp.preview_resource_plan($1,$2,$3,$4,$5::jsonb) result',[...otherArgs,JSON.stringify({expectedVersion:1,bookingId:booking.booking,timetableVersion:3,lines:otherLines})]);
 assert.equal((await otherPreview()).analysis.feasible,false,'Other event ignored existing published resource use');
 await assert.rejects(otherCommand('review',{expectedVersion:1,sourceFingerprint:otherSaved.receipt.sourceFingerprint,reason}),e=>e.code==='P2771');

 await commandPlan('save',{...input,expectedVersion:3,lines:[]});assert.equal((await readPlan()).activePublishedVersion,3,'Draft released existing published coordination');assert.equal((await otherPreview()).analysis.feasible,false,'Empty draft released another event capacity check');
 const withdrawal=await commandPlan('withdraw',{expectedVersion:4,publicationVersion:3,reason:'Synthetic explicit plan withdrawal'});assert.equal(withdrawal.receipt.stage,'withdrawn');assert.equal((await readPlan()).activePublishedVersion,null);
 assert.equal((await otherPreview()).analysis.feasible,true);await otherCommand('review',{expectedVersion:1,sourceFingerprint:otherSaved.receipt.sourceFingerprint,reason});await otherCommand('publish',{expectedVersion:2,sourceFingerprint:otherSaved.receipt.sourceFingerprint,reason});
 const next=await commandPlan('save',{...input,expectedVersion:5});await assert.rejects(commandPlan('review',{expectedVersion:6,sourceFingerprint:next.receipt.sourceFingerprint,reason}),e=>e.code==='P2771');
 await otherCommand('withdraw',{expectedVersion:3,publicationVersion:3,reason:'Synthetic other event capacity release'});await commandPlan('review',{expectedVersion:6,sourceFingerprint:next.receipt.sourceFingerprint,reason});await commandPlan('publish',{expectedVersion:7,sourceFingerprint:next.receipt.sourceFingerprint,reason});assert.equal((await readPlan()).activePublishedVersion,8);
 assert.deepEqual((await commandPlan('save',input,commandId)).receipt,savedPlan.receipt,'Original receipt replay changed or republished');
 assert.deepEqual(await owner(async()=>(await c.query("SELECT jsonb_agg(to_jsonb(r) ORDER BY id) rows FROM eogp.resource_reservations r WHERE organization_id=$1 AND booking_id=$2",[org,booking.booking])).rows[0].rows),originalReservations,'Planning mutated canonical booking reservations');
 await owner(()=>c.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[org,bookingGrant]));await assert.rejects(read(),e=>e.code==='42501');
 await owner(()=>c.query('UPDATE eogp.user_role_grants SET revoked_at=NULL WHERE organization_id=$1 AND id=$2',[org,bookingGrant]));
 const pooled=source.reservations.find(r=>r.unitId===null);await owner(()=>c.query("UPDATE eogp.resource_pools SET status='inactive' WHERE organization_id=$1 AND id=$2",[org,pooled.poolId]));assert.equal((await read()).reservations.find(r=>r.reservationId===pooled.reservationId).usable,false);
 await owner(()=>c.query("UPDATE eogp.resource_pools SET status='active' WHERE organization_id=$1 AND id=$2",[org,pooled.poolId]));
 await owner(()=>c.query("SELECT eogp.end_event_booking_link($1,$2,$3,id) FROM eogp.booking_event_links WHERE organization_id=$1 AND event_id=$2 AND booking_id=$4",[org,event.eventId,actor,booking.booking]));await assert.rejects(read(),e=>e.code==='P2771');
 await owner(()=>c.query("UPDATE eogp.events SET status='archived' WHERE organization_id=$1 AND id=$2",[org,event.eventId]));
 assert.equal((await readPlan()).currentSourceValid,false);await assert.rejects(commandPlan('save',{...input,expectedVersion:8}),e=>e.code==='55000');await commandPlan('withdraw',{expectedVersion:8,publicationVersion:8,reason:'Synthetic source-ended coordination withdrawal'});assert.equal((await readPlan()).activePublishedVersion,null,'Ended source prevented purely reducing withdrawal');
 await c.query('RESET ROLE');console.log('PASS current resource source from real confirmed pooled/discrete booking, exact published timetable, independent scoped booking permission/revocation, inventory drift and ended-link refusal; backend draft/preview/review/publication/original recovery, two-event consumption/empty-draft retention/reducing withdrawal, archived/ended-source withdrawal and unchanged reservations; API/browser/integration pending');
}
