import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {timetableFixture,timetableEffects} from './production-timetable-fixture.mjs';

export async function verifyProductionDependencyDomain(c){
 const f=await timetableFixture(c),a=f.actors.coordinator,args=[f.org,a.member,a.session,f.eventId],reason='Synthetic explicit production dependency decision';
 async function call(sql,values=args,key='coordinator'){
  await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.actors[key].member]);const result=await c.query(sql,values);await c.query('COMMIT');return result.rows[0]?.result;}catch(e){await c.query('ROLLBACK');throw e;}
 }
 const read=version=>call('SELECT eogp.read_production_plan($1,$2,$3,$4,$5) result',[...args,version??null]);
 const oldRead=()=>call('SELECT eogp.read_event_timetable($1,$2,$3,$4) result');
 const command=(action,input,id=randomUUID(),legacy=false)=>call('SELECT eogp.'+(legacy?'execute_event_timetable':'execute_production_plan')+'($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args,id,action,JSON.stringify(input)]);
 const preview=(expectedVersion,windows,dependencyDocument)=>call('SELECT eogp.preview_production_plan($1,$2,$3,$4,$5::jsonb) result',[...args,JSON.stringify({expectedVersion,windows,dependencyDocument})]);
 const denied=(fn,codes)=>assert.rejects(fn,e=>codes.includes(e.code));
 const task=(key,action,taskId,input)=>call('SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[f.org,f.actors[key].member,f.actors[key].session,f.eventId,taskId,randomUUID(),action,JSON.stringify(input)],key);
 await task('coordinator','create',null,{label:'Synthetic explicitly unplanned work',dueAt:null,assigneeMembershipId:null,reason});
 const windows=[{taskId:f.tasks[0],startsAt:'2032-01-01T08:00:00Z',endsAt:'2032-01-01T09:00:00Z'},{taskId:f.tasks[1],startsAt:'2032-01-01T08:00:00Z',endsAt:'2032-01-01T08:30:00Z'}];
 const legacyInput={expectedVersion:0,windows,reason},legacyId=randomUUID(),legacySave=await command('save',legacyInput,legacyId,true);
 let state=await read();assert.equal(state.planningFormat,1);assert.equal(state.sourceChanged,false);
 let reviewed=await command('review',{expectedVersion:1,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:true,reason},randomUUID(),true);
 await command('publish',{expectedVersion:2,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason},randomUUID(),true);
 const legacyPublication=(await read(3)).revision;
 const edge={id:randomUUID(),predecessorTaskId:f.tasks[0],successorTaskId:f.tasks[1],kind:'finish_start',lagSeconds:0},doc={schemaVersion:1,links:[edge]};
 const before=await timetableEffects(c,f.org),diagnostic=await preview(3,windows,doc);assert.equal(diagnostic.analysis.feasible,false);assert.equal(diagnostic.analysis.acyclic,true);assert.equal(diagnostic.analysis.advisoryChanges.length,1);
 const cycle={schemaVersion:1,links:[edge,{...edge,id:randomUUID(),predecessorTaskId:f.tasks[1],successorTaskId:f.tasks[0]}]};
 assert.equal((await preview(3,windows,cycle)).analysis.acyclic,false);
 await denied(()=>command('save',{expectedVersion:3,windows,dependencyDocument:cycle,reason}),['22023']);
 assert.deepEqual(await timetableEffects(c,f.org),before,'preview/cycle rejection created or changed facts');
 const savedInput={expectedVersion:3,windows,dependencyDocument:doc,reason},savedId=randomUUID(),saved=await command('save',savedInput,savedId);
 state=await read();assert.equal(state.headVersion,4);assert.equal(state.planningFormat,2);assert.equal(state.analysis.feasible,false);assert.equal(state.sourceChanged,false);
 await denied(()=>command('save',{expectedVersion:4,windows,reason},randomUUID(),true),['P2741']);
 assert.deepEqual((await command('save',legacyInput,legacyId,true)).receipt,legacySave.receipt,'graph adoption blocked an original legacy receipt');
 await denied(()=>command('review',{expectedVersion:4,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:true,reason}),['P2741']);
 assert.equal((await oldRead()).sourceChanged,false,'legacy projection falsely marks every graph-aware source stale');
 const corrected=windows.map(w=>{const suggestion=diagnostic.analysis.advisoryChanges.find(x=>x.taskId===w.taskId);return suggestion?{...w,startsAt:new Date(suggestion.suggestedStartsAt).toISOString(),endsAt:new Date(suggestion.suggestedEndsAt).toISOString()}:w;});
 // Preview is still advisory: only an explicit new save copies those instants.
 assert.equal((await read()).revision.windows[1].startsAt,'2032-01-01T08:00:00+00:00');
 await command('save',{expectedVersion:4,windows:corrected,dependencyDocument:doc,reason});state=await read();assert.equal(state.analysis.feasible,true);
 await denied(()=>command('review',{expectedVersion:5,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:false,reason}),['22023']);
 reviewed=await command('review',{expectedVersion:5,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:true,reason});
 await task('performer','acknowledge',f.tasks[0],{expectedRevision:1,reason});await task('performer','start',f.tasks[0],{expectedRevision:2,reason,evidenceNote:'Synthetic independent task actual'});
 assert.equal((await read()).sourceChanged,false);
 await command('publish',{expectedVersion:6,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
 let mine=await call('SELECT eogp.read_task_timetable($1,$2,$3,$4,$5) result',[f.org,f.actors.performer.member,f.actors.performer.session,f.eventId,f.tasks[0]],'performer');
 assert.deepEqual(Object.keys(mine).sort(),['label','publishedWindow','taskId']);assert.equal(mine.publishedWindow.version,7);assert.ok(!JSON.stringify(mine).includes(f.tasks[1]));
 const retained=(await read(7)).dependencyDocument;assert.deepEqual(retained,doc);assert.equal((await read(3)).revision.superseded,true);
 const changedDoc={schemaVersion:1,links:[{...edge,lagSeconds:600}]};
 await command('save',{expectedVersion:7,windows:corrected,dependencyDocument:changedDoc,reason});
 assert.equal((await call('SELECT eogp.read_task_timetable($1,$2,$3,$4,$5) result',[...args,f.tasks[0]])).publishedWindow.version,7,'new draft superseded current publication');
 const laterPreview=await preview(8,corrected,changedDoc),later=corrected.map(w=>{const advice=laterPreview.analysis.advisoryChanges.find(x=>x.taskId===w.taskId);return advice?{...w,startsAt:new Date(advice.suggestedStartsAt).toISOString(),endsAt:new Date(advice.suggestedEndsAt).toISOString()}:w;});
 await command('save',{expectedVersion:8,windows:later,dependencyDocument:changedDoc,reason});state=await read();
 reviewed=await command('review',{expectedVersion:9,reviewFingerprint:state.reviewFingerprint,acknowledgedUnplanned:true,reason});
 await command('publish',{expectedVersion:10,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason});
 assert.deepEqual((await read(7)).dependencyDocument,retained);assert.equal((await read(7)).revision.superseded,true);
 assert.deepEqual((await command('save',savedInput,savedId)).receipt,saved.receipt);assert.deepEqual((await command('save',legacyInput,legacyId,true)).receipt,legacySave.receipt);
 await denied(()=>command('save',{...savedInput,dependencyDocument:changedDoc},savedId),['P2731']);
 assert.deepEqual((await read(3)).revision,{...legacyPublication,superseded:true});
 await task('coordinator','update',f.tasks[1],{expectedRevision:1,label:'Synthetic changed current task label',dueAt:null,assigneeMembershipId:f.actors.replacement.member,acknowledgedReassignment:false,reason});
 state=await read();assert.equal(state.sourceChanged,true,'graph fingerprint omitted current structural sources');
 assert.equal(state.headVersion,11);assert.equal(state.publishedVersion,11);
 await denied(()=>call('SELECT eogp.preview_production_plan($1,$2,$3,$4,$5::jsonb) result',[f.org,a.member,f.actors.performer.session,f.eventId,JSON.stringify({expectedVersion:11,windows:later,dependencyDocument:changedDoc})]),['42501']);
 assert.deepEqual(await call('SELECT eogp.read_production_plan($1,$2,$3,$4) result',[f.org,f.actors.performer.member,f.actors.performer.session,f.eventId],'performer'),{canManage:false});
 console.log('PASS actual graph-aware owner journey: retained legacy publication/receipt, zero-effect cyclic/conflict preview, no persisted cycle, explicit draft/advisory correction/review/publication, minimal own windows/independent actuals, superseding graph history, structural drift and legacy-write refusal without silent graph loss');
}
