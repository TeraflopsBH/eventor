import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {productionDependencyFixture} from './production-dependencies-fixture.mjs';
export async function verifyProductionCuesDomain(c){
 const f=await productionDependencyFixture(c,{precise:true}),a=f.actors.coordinator,args=[f.org,a.member,a.session,f.eventId],reason='Synthetic explicit cue coordination';
 async function call(query,values,actor='coordinator'){await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.actors[actor].member]);const result=(await c.query(query,values)).rows[0].result;await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}}
 const command=(action,input,id=randomUUID())=>call('SELECT eogp.execute_run_sheet($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,id,action,JSON.stringify(input)]);
 const read=(v=null)=>call('SELECT eogp.read_run_sheet($1,$2,$3,$4,$5) result',[...args,v]);
 const denied=async(p,codes=['P2751'])=>assert.rejects(p,e=>codes.includes(e.code));
 const capture=async()=>(await c.query("SELECT jsonb_build_object('tasks',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM eogp.event_responsibility_assignments a WHERE organization_id=$1),'events',(SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM eogp.events e WHERE organization_id=$1),'sessions',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.event_sessions s WHERE organization_id=$1),'plans',(SELECT jsonb_agg(to_jsonb(t) ORDER BY version) FROM eogp.event_timetable_revisions t WHERE organization_id=$1)) result",[f.org])).rows[0].result;
 await denied(()=>call("INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata) VALUES($1,$1,$2,'membership','event.run_sheet.actual.v1','event',$3,$4::jsonb) RETURNING id result",[f.org,a.member,f.eventId,JSON.stringify({commandId:randomUUID()})]),['42501']);
 const original=await capture();let state=await read();assert.equal(state.headVersion,0);assert.equal(state.currentSourceValid,true);assert.equal(state.currentTimetable.timetableVersion,3);
 const cues=f.tasks.map((taskId,i)=>({taskId,sessionId:null,kind:i?'briefing':'technical_setup',instruction:'Synthetic private technical cue '+i}));
 const savedId=randomUUID(),input={expectedVersion:0,timetableVersion:3,cues,reason};const saved=await command('save',input,savedId);assert.equal(saved.createdNow,true);
 assert.deepEqual((await command('save',input,savedId)).receipt,saved.receipt);await denied(()=>command('save',{...input,reason:'Different meaning'},savedId));
 state=await read();assert.equal(state.revision.stage,'draft');assert.deepEqual(state.revision.cues,cues);assert.equal(state.publishedVersion,null);
 await denied(()=>command('publish',{expectedVersion:1,sourceFingerprint:state.revision.sourceFingerprint,reason}));
 await denied(()=>command('save',{expectedVersion:1,timetableVersion:3,cues:[cues[0],cues[0]],reason}),['22023']);
 await denied(()=>command('save',{expectedVersion:1,timetableVersion:3,cues:[{...cues[0],sessionId:randomUUID()}],reason}),['22023']);
 await denied(()=>command('review',{expectedVersion:1,sourceFingerprint:'0'.repeat(64),reason}));
 const reviewed=await command('review',{expectedVersion:1,sourceFingerprint:state.revision.sourceFingerprint,reason});
 await command('publish',{expectedVersion:2,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
 let currentPub=3;const actual=(action,taskId,expectedActualRevision,id=randomUUID())=>command(action,{publicationVersion:currentPub,taskId,expectedActualRevision,reason},id);
 await denied(()=>actual('complete',f.tasks[0],0));
 const startId=randomUUID(),started=await actual('start',f.tasks[0],0,startId);assert.equal(started.receipt.status,'started');
 await actual('hold',f.tasks[0],1);await actual('start',f.tasks[0],2);const completed=await actual('complete',f.tasks[0],3);
 assert.equal(completed.receipt.startedAt,started.receipt.startedAt);await denied(()=>actual('start',f.tasks[0],4));
 await actual('hold',f.tasks[1].toUpperCase(),0);await actual('skip',f.tasks[1],1);await denied(()=>actual('complete',f.tasks[1],2));
 const hist=await call('SELECT eogp.read_cue_actual_history($1,$2,$3,$4,$5) result',[...args,f.tasks[0]]);assert.deepEqual(hist.history.map(h=>h.action),['complete','start','hold','start']);assert.equal(hist.nextOffset,null);
 state=await read();assert.equal(state.actuals.length,2);assert.equal(state.actuals[0].status==='completed'||state.actuals[1].status==='completed',true);
 const cues2=[{...cues[1],instruction:'Synthetic later sheet instruction'},cues[0]];
 await command('save',{expectedVersion:3,timetableVersion:3,cues:cues2,reason});state=await read();assert.equal(state.publishedVersion,3);
 await command('review',{expectedVersion:4,sourceFingerprint:state.revision.sourceFingerprint,reason});await command('publish',{expectedVersion:5,sourceFingerprint:state.revision.sourceFingerprint,reason});currentPub=6;
 assert.deepEqual((await read(3)).revision.cues,cues);assert.equal((await read()).actuals.length,2);await denied(()=>actual('start',f.tasks[0],4));
 assert.deepEqual((await command('start',{publicationVersion:3,taskId:f.tasks[0],expectedActualRevision:0,reason},startId)).receipt,started.receipt);
 assert.deepEqual(await capture(),original,'cue coordination altered canonical task/event/session/timetable facts');
 assert.deepEqual(await call('SELECT eogp.read_run_sheet($1,$2,$3,$4) result',[f.org,f.actors.performer.member,f.actors.performer.session,f.eventId],'performer'),{canManage:false});
 await denied(()=>call('SELECT eogp.execute_run_sheet($1,$2,$3,$4,$5,$6,$7::jsonb) result',[f.org,f.actors.performer.member,f.actors.performer.session,f.eventId,randomUUID(),'save',JSON.stringify({expectedVersion:6,timetableVersion:3,cues,reason})],'performer'),['42501']);
 // A new canonical timetable publication makes an old run-sheet pin stale.
 const graph=async(action,input)=>call('SELECT eogp.execute_production_plan($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,randomUUID(),action,JSON.stringify(input)]);
 await graph('save',{expectedVersion:3,windows:f.windows,dependencyDocument:{schemaVersion:1,links:[]},reason});const graphState=await call('SELECT eogp.read_production_plan($1,$2,$3,$4) result',args);
 const graphReview=await graph('review',{expectedVersion:4,reviewFingerprint:graphState.reviewFingerprint,acknowledgedUnplanned:true,reason});await graph('publish',{expectedVersion:5,sourceFingerprint:graphReview.receipt.sourceFingerprint,reason});
 state=await read();assert.equal(state.currentSourceValid,true);assert.equal(state.sourceChanged,true);await denied(()=>command('save',{expectedVersion:6,timetableVersion:3,cues,reason}));
 await command('save',{expectedVersion:6,timetableVersion:6,cues:cues2,reason});state=await read();await command('review',{expectedVersion:7,sourceFingerprint:state.revision.sourceFingerprint,reason});await command('publish',{expectedVersion:8,sourceFingerprint:state.revision.sourceFingerprint,reason});currentPub=9;
 assert.equal((await read()).actuals.find(x=>x.taskId===f.tasks[0]).revision,4);await denied(()=>actual('start',f.tasks[0],4));
 await denied(()=>call('SELECT eogp.read_run_sheet($1,$2,$3,$4) result',[f.org,a.member,f.actors.performer.session,f.eventId]),['42501']);
 // Structural change invalidates new effects, never original facts or recovery.
 await c.query('BEGIN');await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,a.member]);
 await c.query("SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,'update',$7::jsonb)",[...args,f.tasks[0],randomUUID(),JSON.stringify({expectedRevision:1,label:'Synthetic newly changed cue owner task',dueAt:null,assigneeMembershipId:f.actors.performer.member,acknowledgedReassignment:false,reason})]);await c.query('COMMIT');
 state=await read();assert.equal(state.sourceChanged,true);assert.equal(state.currentSourceValid,false);await denied(()=>command('save',{expectedVersion:9,timetableVersion:6,cues,reason}));
 assert.deepEqual((await command('save',input,savedId)).receipt,saved.receipt);
 console.log('PASS internal run sheet save/review/publication, separate explicit cue actuals/holds/resume/terminal guards, stable stream after supersession, original receipt recovery, exact canonical facts unchanged, private performer boundary and structural-source invalidation');
 return f;
}
