import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {checklistTemplateFixture,checklistTemplateEffects} from './checklist-template-fixture.mjs';
export async function verifyChecklistTemplateDomain({owner}){
 const f=await checklistTemplateFixture(owner),id=randomUUID(),doc=f.document();
 const save={expectedVersion:0,document:doc,reason:'Synthetic explicit safe declaration draft'};
 for(const value of [{...doc,people:[]},{...doc,items:[]},{...doc,items:[{...doc.items[0],assigneeMembershipId:f.actors.performer.member}]},{...doc,items:[{...doc.items[0],dueOffsetSeconds:'3600'}]},{...doc,items:[{...doc.items[0],dueOffsetSeconds:31536001}]},{...doc,items:[doc.items[0],doc.items[0]]}])await assert.rejects(f.author(randomUUID(),'save',{...save,document:value}),{code:'22023'});
 await assert.rejects(f.author(id,'save',save,'coordinator'),{code:'42501'});
 const commandId=randomUUID(),saved=await f.author(id,'save',save,'preparer',commandId);assert.equal(saved.receipt.version,1);assert.equal(saved.createdNow,true);
 assert.equal((await f.published()).templates.length,0,'Draft configuration leaked to target coordinators');
 await assert.rejects(f.read(id,'coordinator'),{code:'42501'});
 const read=await f.read(id);assert.deepEqual(read.document,doc);assert.equal(read.canPublish,true);
 await assert.rejects(f.author(id,'publish',{expectedVersion:1,reviewFingerprint:'0'.repeat(64),reviewed:true,reason:'Synthetic stale review'}),{code:'P2851'});
 const publication=await f.author(id,'publish',{expectedVersion:1,reviewFingerprint:read.reviewFingerprint,reviewed:true,reason:'Synthetic explicitly reviewed generic publication'});assert.equal(publication.receipt.version,2);
 await f.author(id,'save',{expectedVersion:2,document:{...doc,title:'Synthetic private unpublished replacement'},reason:'Synthetic later draft must not replace published meaning'});
 const target=(await f.published()).templates[0];assert.equal(target.title,doc.title);assert.equal(target.publicationVersion,2);assert.equal(target.templateHeadVersion,3);assert.equal(JSON.stringify(target).includes('private unpublished'),false);
 let preview=await f.preview(id,2);assert.equal(preview.existingTaskCount,3);assert.equal(preview.items.length,2);assert.equal(preview.items[1].dueAt,null);
 const timing=(await owner.query("SELECT extract(epoch FROM($1::timestamptz-$2::timestamptz))::text seconds,to_char($1::timestamptz AT TIME ZONE 'UTC','US') due_fraction,to_char($2::timestamptz AT TIME ZONE 'UTC','US') start_fraction",[preview.items[0].dueAt,preview.source.schedule.startsAt])).rows[0];assert.equal(Number(timing.seconds),-3600);assert.equal(timing.due_fraction,timing.start_fraction);
 await assert.rejects(f.preview(id,2,'outsider'),{code:'42501'});
 const stale=f.input(preview),old=(await f.call('coordinator','SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,0) result',[...f.args('coordinator'),f.tasks[0]])).task;
 await f.call('coordinator',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,'update',$7::jsonb) result",[...f.args('coordinator'),f.tasks[0],randomUUID(),JSON.stringify({expectedRevision:old.revision,label:old.label+' current correction',dueAt:old.dueAt,assigneeMembershipId:old.assigneeMembershipId,acknowledgedReassignment:false,reason:'Synthetic target correction invalidates prepared creation'})]);
 let before=await checklistTemplateEffects(owner,f.org);await assert.rejects(f.apply(id,stale),{code:'P2851'});assert.deepEqual(await checklistTemplateEffects(owner,f.org),before);
 preview=await f.preview(id,2);const input=f.input(preview),applyId=randomUUID(),applied=await f.apply(id,input,'coordinator',applyId);assert.equal(applied.createdNow,true);assert.equal(applied.receipt.tasks.length,2);
 const created=[];for(const task of applied.receipt.tasks){const actual=(await f.call('coordinator','SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,0) result',[...f.args('coordinator'),task.taskId])).task;created.push(actual);assert.equal(actual.assigneeMembershipId,null);assert.equal(actual.status,'not_started');assert.equal(actual.evidenceNote,null);assert.equal(actual.startedAt,null);assert.equal(actual.completedAt,null);assert.equal(actual.acknowledgedAt,null);assert.equal(actual.revision,1);}
 assert.deepEqual(created.map(task=>task.label),doc.items.map(item=>item.label));assert.deepEqual(await f.apply(id,input,'coordinator',applyId),{createdNow:false,receipt:applied.receipt});
 before=await checklistTemplateEffects(owner,f.org);await assert.rejects(f.apply(id,input),{code:'P2851'});assert.deepEqual(await checklistTemplateEffects(owner,f.org),before);
 const other=await f.application(applied.receipt.applicationId,'replacement');assert.deepEqual(other.receipt,applied.receipt);assert.deepEqual(other.document,doc);assert.equal(Object.hasOwn(other.source,'taskInventory'),false);assert.equal((await f.applications('replacement')).applications.length,1);
 await assert.rejects(f.application(applied.receipt.applicationId,'outsider'),{code:'42501'});
 // An independent owning correction never changes the original creation record.
 await f.call('coordinator',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,'update',$7::jsonb) result",[...f.args('coordinator'),created[0].taskId,randomUUID(),JSON.stringify({expectedRevision:1,label:created[0].label+' later independent correction',dueAt:created[0].dueAt,assigneeMembershipId:null,acknowledgedReassignment:false,reason:'Synthetic canonical task remains independently editable'})]);
 assert.deepEqual((await f.application(applied.receipt.applicationId,'replacement')).document,doc);assert.deepEqual(await f.apply(id,input,'coordinator',applyId),{createdNow:false,receipt:applied.receipt});
 const draft=await f.read(id);await f.author(id,'publish',{expectedVersion:3,reviewFingerprint:draft.reviewFingerprint,reviewed:true,reason:'Synthetic new exact publication'});
 const current=await f.preview(id,4),second=await f.apply(id,f.input(current));assert.equal(current.previousApplicationCount,1);assert.equal(second.receipt.tasks.length,2);assert.ok(second.receipt.tasks.every(task=>!applied.receipt.tasks.some(old=>old.taskId===task.taskId)));
 await f.author(id,'retire',{expectedVersion:4,reviewed:true,reason:'Synthetic retirement preserves every applied task and original brief'});
 assert.equal((await f.published()).templates.length,0);await assert.rejects(f.preview(id,4),{code:'P2851'});await assert.rejects(f.author(id,'save',{...save,expectedVersion:5}),{code:'P2851'});
 assert.deepEqual(await f.apply(id,input,'coordinator',applyId),{createdNow:false,receipt:applied.receipt});assert.deepEqual(await f.author(id,'save',save,'preparer',commandId),{createdNow:false,receipt:saved.receipt});assert.equal((await f.read(id)).history.length,5);
 assert.equal((await f.applications()).applications.length,2);assert.deepEqual((await f.application(applied.receipt.applicationId,'replacement')).receipt,applied.receipt);
 for(const table of ['checklist_template_revisions','checklist_template_applications'])await assert.rejects(f.call('preparer','SELECT to_jsonb(t) result FROM eogp.'+table+' t',[]),{code:'42501'});
 await assert.rejects(f.call('preparer','SELECT eogp.checklist_template_document($1::jsonb) result',[JSON.stringify(doc)]),{code:'42501'});

 for(const period of [
  {startsAt:'2032-03-28T00:30:00.123456Z',endsAt:'2032-03-28T03:30:00.123456Z',due:'2032-03-28T01:30:00.123456+00:00'},
  {startsAt:'2032-10-31T00:30:00.654321Z',endsAt:'2032-10-31T03:30:00.654321Z',due:'2032-10-31T01:30:00.654321+00:00'},
 ]){
  const temporal=await checklistTemplateFixture(owner,period),declaration={title:'Synthetic explicit elapsed-time declaration',items:[{itemId:randomUUID(),label:'Synthetic independent elapsed deadline',dueOffsetSeconds:3600}]};
  const template=await temporal.publish(declaration),review=await temporal.preview(template.id,template.version);assert.equal(review.existingTaskCount,0);assert.equal(review.items[0].dueAt,period.due);
  const receipt=await temporal.apply(template.id,temporal.input(review)),task=receipt.receipt.tasks[0].taskId;
  const actual=(await temporal.call('coordinator','SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,0) result',[...temporal.args('coordinator'),task])).task;assert.equal(actual.dueAt,period.due);assert.equal(actual.assigneeMembershipId,null);assert.equal(actual.status,'not_started');
 }

 const unknown=await checklistTemplateFixture(owner),originalTemplate=await unknown.publish(),originalInput=unknown.input(await unknown.preview(originalTemplate.id,originalTemplate.version)),originalCommand=randomUUID(),originalApplication=await unknown.apply(originalTemplate.id,originalInput,'coordinator',originalCommand),pendingTemplate=await unknown.publish();
 await unknown.postpone({startsAt:'2032-02-01T10:00:00Z',endsAt:'2032-02-01T12:00:00Z',timezone:'Europe/Sarajevo'});
 const pending=unknown.input(await unknown.preview(pendingTemplate.id,pendingTemplate.version));await unknown.postpone(null);
 const unchanged=await checklistTemplateEffects(owner,unknown.org);await assert.rejects(unknown.preview(pendingTemplate.id,pendingTemplate.version),{code:'P2854'});await assert.rejects(unknown.apply(pendingTemplate.id,pending),{code:'P2854'});assert.deepEqual(await checklistTemplateEffects(owner,unknown.org),unchanged);
 assert.deepEqual((await unknown.application(originalApplication.receipt.applicationId,'replacement')).receipt,originalApplication.receipt);assert.deepEqual(await unknown.apply(originalTemplate.id,originalInput,'coordinator',originalCommand),{createdNow:false,receipt:originalApplication.receipt});
 const known=await checklistTemplateFixture(owner),knownTemplate=await known.publish();await known.postpone({startsAt:'2032-04-01T10:00:00.123456Z',endsAt:'2032-04-01T12:00:00.123456Z',timezone:'Europe/Sarajevo'});
 const knownReview=await known.preview(knownTemplate.id,knownTemplate.version);assert.equal(knownReview.source.status,'postponed');assert.equal(knownReview.source.schedule.startsAt,'2032-04-01T10:00:00.123456+00:00');assert.equal(knownReview.items[0].dueAt,'2032-04-01T09:00:00.123456+00:00');assert.equal((await known.apply(knownTemplate.id,known.input(knownReview))).receipt.tasks.length,2);
 console.log('PASS template domain: strict explicit generic declarations, author/target separation and draft exclusion, exact publication/head/target review, elapsed/microsecond due resolution through forward/backward DST targets with no preexisting tasks, canonical independent unassigned tasks, zero-effect stale/duplicate denial, later task edits/new publications, retirement/history/original recovery, canonical unknown-date postponement denial with retained history and known replacement-date use, and no raw/helper access');
}
