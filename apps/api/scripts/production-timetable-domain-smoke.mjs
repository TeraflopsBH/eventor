import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function verifyTimetableDomain(c,f,partner,legacy){
 const {org,eventId,actors}=f;
 async function call(key,sql,values=[],prepare){
  const a=actors[key];await c.query('BEGIN');try{
   await c.query('SET LOCAL ROLE eventor_runtime');
   await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,a.member]);
   if(prepare)await prepare();const out=await c.query(sql,values);await c.query('COMMIT');return out.rows[0]?.result;
  }catch(e){await c.query('ROLLBACK');throw e;}
 }
 const args=(key)=>[org,actors[key].member,actors[key].session,eventId];
 const read=(key='coordinator',version=null)=>call(key,'SELECT eogp.read_event_timetable($1,$2,$3,$4,$5,0,0) result',[...args(key),version]);
 const own=(key,task)=>call(key,'SELECT eogp.read_task_timetable($1,$2,$3,$4,$5) result',[...args(key),task]);
 const reason='Synthetic explicit timetable decision';
 const command=(action,input,id=randomUUID(),key='coordinator',prepare)=>call(key,'SELECT eogp.execute_event_timetable($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args(key),id,action,JSON.stringify(input)],prepare);
 const task=(kind,id,input,key='coordinator')=>call(key,'SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[...args(key),id,randomUUID(),kind,JSON.stringify(input)]);
 const denied=(fn,codes)=>assert.rejects(fn,e=>codes.includes(e.code),'Expected denial '+codes);
 assert.deepEqual(await read(),{canManage:false},'task coordination alone must not expose a plan');
 await denied(()=>command('save',{expectedVersion:0,windows:[],reason}),['42501']);
 // Trusted fixture qualification, not a timetable permission grant.
 await c.query('BEGIN');await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true)",[org]);
 await c.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'event.manage')",[org,actors.coordinator.role]);await c.query('COMMIT');
 assert.equal((await read()).headVersion,0);
 await denied(()=>call('coordinator',"INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata) VALUES($1,$1,$2,'membership','event.timetable.draft.v1','event',$3,'{}')",[org,actors.coordinator.member,eventId]),['42501']);
 await denied(()=>call('coordinator','SELECT * FROM eogp.event_timetable_revisions'),['42501']);
 const first=(await task('create',null,{label:'Synthetic briefing',dueAt:null,assigneeMembershipId:actors.performer.member,reason})).receipt.taskId;
 const second=(await task('create',null,{label:'Synthetic cleanup',dueAt:null,assigneeMembershipId:actors.replacement.member,reason})).receipt.taskId;
 const windows=[{taskId:first,startsAt:'2032-01-01T08:00:00Z',endsAt:'2032-01-01T08:00:00Z'}];
 const input={expectedVersion:0,windows,reason},id=randomUUID();
 const saved=await command('save',input,id,'coordinator',()=>c.query('SELECT eogp.read_event_timetable($1,$2,$3,$4)',args('coordinator')));
 assert.equal(saved.receipt.stage,'draft');assert.equal(saved.createdNow,true);
 assert.deepEqual((await command('save',input,id)).receipt,saved.receipt);
 await denied(()=>command('save',{...input,reason:'Changed meaning'},id),['P2731']);
 await denied(()=>command('save',input),['P2731']);
 await denied(()=>command('review',{expectedVersion:1,reviewFingerprint:'0'.repeat(64),acknowledgedUnplanned:true,reason}),['P2731']);
 let current=await read();assert.ok(current.currentSource.unplannedCount>0);assert.equal(current.currentSource.hasOtherResponsibilities,true);
 assert.deepEqual((await own('performer',first)).publishedWindow,null);
 await denied(()=>own('replacement',first),['P0002']);await denied(()=>own('performer',legacy.delegated),['P0002']);
 await denied(()=>command('review',{expectedVersion:1,reviewFingerprint:current.reviewFingerprint,acknowledgedUnplanned:false,reason}),['22023']);
 const reviewed=await command('review',{expectedVersion:1,reviewFingerprint:current.reviewFingerprint,acknowledgedUnplanned:true,reason});
 assert.equal(reviewed.receipt.stage,'reviewed');
 // Routine real work is independent of the source fingerprint.
 await task('acknowledge',first,{expectedRevision:1,reason},'performer');
 await task('start',first,{expectedRevision:2,reason,evidenceNote:'Synthetic actual work'},'performer');
 assert.equal((await read()).sourceChanged,false);
 const published=await command('publish',{expectedVersion:2,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
 assert.equal(published.receipt.stage,'published');
 const mine=await own('performer',first);assert.deepEqual(Object.keys(mine).sort(),['label','publishedWindow','taskId']);
 assert.equal(mine.publishedWindow.version,3);assert.equal(mine.publishedWindow.startsAt,mine.publishedWindow.endsAt);
 assert.equal((await own('replacement',second)).publishedWindow,null);
 await task('complete',first,{expectedRevision:3,reason,evidenceNote:'Synthetic completed work'},'performer');
 assert.equal((await read()).sourceChanged,false);
 await command('save',{expectedVersion:3,windows:[{...windows[0],endsAt:'2032-01-01T08:20:00Z'}],reason});
 assert.equal((await own('performer',first)).publishedWindow.version,3,'draft must not supersede publication');
 current=await read();await command('review',{expectedVersion:4,reviewFingerprint:current.reviewFingerprint,acknowledgedUnplanned:true,reason});
 // Canonical structural edits invalidate a reviewed proposal, preserving history.
 await task('update',second,{expectedRevision:1,label:'Synthetic changed cleanup',dueAt:null,assigneeMembershipId:actors.replacement.member,acknowledgedReassignment:false,reason});
 current=await read();assert.equal(current.sourceChanged,true);
 await denied(()=>command('publish',{expectedVersion:5,sourceFingerprint:current.revision.sourceFingerprint,reason}),['P2731']);
 await command('save',{expectedVersion:5,windows:[{...windows[0],endsAt:'2032-01-01T08:20:00Z'}],reason});
 current=await read();const fresh=await command('review',{expectedVersion:6,reviewFingerprint:current.reviewFingerprint,acknowledgedUnplanned:true,reason});
 await command('publish',{expectedVersion:7,sourceFingerprint:fresh.receipt.sourceFingerprint,reason});
 assert.equal((await own('performer',first)).publishedWindow.version,8);
 assert.equal((await read('coordinator',3)).revision.superseded,true);
 assert.deepEqual((await command('save',input,id)).receipt,saved.receipt,'original recovery must not rewrite newer publications');
 assert.equal((await read()).headVersion,8);
 const retained=(await read('coordinator',3)).revision;
 for(const bad of [
  {expectedVersion:'8',windows,reason},
  {expectedVersion:8,windows:[...windows,...windows],reason},
  {expectedVersion:8,windows:[{...windows[0],startsAt:'2032-01-01T08:00:00'}],reason},
  {expectedVersion:8,windows:[{...windows[0],endsAt:'2032-01-01T07:00:00Z'}],reason},
  {expectedVersion:8,windows:[{...windows[0],startsAt:'2032-02-30T08:00:00Z'}],reason},
  {expectedVersion:8,windows:[{...windows[0],taskId:legacy.delegated}],reason},
  {expectedVersion:8,windows:[{...windows[0],taskId:randomUUID()}],reason},
  {expectedVersion:8,windows:Array.from({length:201},()=>({...windows[0],taskId:randomUUID()})),reason},
  {expectedVersion:8,windows,reason,sourceApproval:true},
 ])await denied(()=>command('save',bad),['22023']);
 await denied(()=>call('coordinator','SELECT eogp.read_event_timetable($1,$2,$3,$4) result',[org,actors.coordinator.member,partner.actors.coordinator.session,eventId]),['42501']);
 await denied(()=>call('coordinator','SELECT eogp.read_event_timetable($1,$2,$3,$4) result',[partner.org,actors.coordinator.member,actors.coordinator.session,partner.eventId]),['42501']);
 assert.equal((await read()).headVersion,8,'invalid commands appended revisions');
 async function trusted(sql,values=[]){await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actors.preparer.member]);await c.query(sql,values);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}}
 const session=randomUUID();await trusted("INSERT INTO eogp.event_sessions(id,organization_id,event_id,code,title,starts_at,ends_at,timezone_name) VALUES($1,$2,$3,'SYN-TIMETABLE','Synthetic planned session','2032-01-01T10:00Z','2032-01-01T11:00Z','Europe/Sarajevo')",[session,org,eventId]);
 assert.equal((await read()).sourceChanged,true,'new planned session was not detected');
 await command('save',{expectedVersion:8,windows,reason});current=await read();await command('review',{expectedVersion:9,reviewFingerprint:current.reviewFingerprint,acknowledgedUnplanned:true,reason});
 await trusted("UPDATE eogp.event_sessions SET status='active' WHERE organization_id=$1 AND id=$2",[org,session]);
 assert.equal((await read()).sourceChanged,false,'ordinary actual session lifecycle invalidated the baseline');
 await trusted("UPDATE eogp.event_sessions SET status='cancelled' WHERE organization_id=$1 AND id=$2",[org,session]);
 assert.equal((await read()).sourceChanged,true,'cancelled planned session was not detected');
 current=await read();await denied(()=>command('publish',{expectedVersion:10,sourceFingerprint:current.revision.sourceFingerprint,reason}),['P2731']);
 await trusted("UPDATE eogp.events SET title='Synthetic changed timetable event title' WHERE organization_id=$1 AND id=$2",[org,eventId]);
 assert.equal((await read()).sourceChanged,true);
 assert.deepEqual((await read('coordinator',3)).revision,retained,'source edits rewrote historical plan facts');
 // Empty drafts and cancelled selected tasks remain readable. No silent removal
 // or reactivation: a fresh explicit draft is the correction path.
 await task('cancel',second,{expectedRevision:2,reason});
 await command('save',{expectedVersion:10,windows:[],reason});current=await read();
 await denied(()=>command('review',{expectedVersion:11,reviewFingerprint:current.reviewFingerprint,acknowledgedUnplanned:true,reason}),['22023']);
 await trusted("UPDATE eogp.events SET status='archived' WHERE organization_id=$1 AND id=$2",[org,eventId]);
 assert.deepEqual((await command('save',input,id)).receipt,saved.receipt,'archival blocked current-authorized original recovery');
 await denied(()=>command('save',{expectedVersion:11,windows:[],reason}),['55000']);
 console.log('PASS timetable ordinary task draft/review/unplanned acknowledgement/publication/own minimal windows/actual progress independence/structural drift/new supersession/immutable history/exact original recovery');
 console.log('PASS strict absolute/invalid/duplicate/201/legacy/foreign task rejection, actual session/tenant denial, planned-session/cancellation/context drift, session actual independence, empty draft, archived original receipt and immutable original baseline');
}
