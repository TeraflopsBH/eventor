import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {operationalIssueFixture,issueCommands,operationalIssueEffects} from './operational-issue-fixture.mjs';

/** Real canonical commands in an owned synthetic database; no direct journal seeding. */
export async function verifyOperationalIssueDomain({owner}){
 const f=await operationalIssueFixture(owner),api=issueCommands(owner,f),{base,call,run,read,source}=api;
 const denied=(promise,code)=>assert.rejects(promise,error=>error.code===code);
 const counts=async()=>Object.fromEntries((await owner.query("SELECT 'commands' name,count(*)::int n FROM eogp.event_issue_commands WHERE organization_id=$1 UNION ALL SELECT 'revisions',count(*)::int FROM eogp.event_issue_revisions WHERE organization_id=$1 UNION ALL SELECT 'severity',count(*)::int FROM eogp.event_issue_severity_revisions WHERE organization_id=$1 UNION ALL SELECT 'audit',count(*)::int FROM eogp.audit_events WHERE organization_id=$1 UNION ALL SELECT 'outbox',count(*)::int FROM eogp.outbox_events WHERE organization_id=$1",[f.org])).rows.map(r=>[r.name,r.n]));
 async function unchangedFailure(promise,code,before){await denied(promise,code);assert.deepEqual(await counts(),before);}
 await denied(api.workspace('preparer'),'42501');
 await denied(api.workspace('outsider'),'42501');
 await denied(api.workspace('performer'),'42501');
 assert.equal((await api.workspace()).canManage,true);
 assert.equal((await owner.query("SELECT count(*)::int n FROM eogp.permissions WHERE code LIKE 'issue.%'")).rows[0].n,0);
 // Public entry points do not grant direct table or helper access to any application role.
 for(const role of ['eventor_runtime','eventor_auth','eventor_worker']){
  for(const table of ['event_issue_commands','event_issue_revisions','event_issue_severity_revisions']){
   const acl=(await owner.query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') allowed",[role,'eogp.'+table])).rows[0];assert.equal(acl.allowed,false);
  }
  assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.operational_issue_member_manager(uuid,uuid,uuid)','EXECUTE') allowed",[role])).rows[0].allowed,false);
 }
 const report=await api.report(),id=report.id,fp=report.source.sourceFingerprint;
 assert.equal(report.result._newExecution,true);
 assert.equal((await run('coordinator',id,'report',report.input,report.commandId))._newExecution,false);
 await unchangedFailure(run('coordinator',id,'report',{...report.input,title:'Changed command intent'},report.commandId),'P2811',await counts());
 await denied(call('coordinator','SELECT eogp.read_operational_issue($1,$2,$5,$4,$6,0) result WHERE $3::uuid IS NOT NULL',[f.actors.performer.session,id]),'42501');
 await denied(read('performer',id),'P0002');await denied(read('replacement',id),'P0002');
 await denied(call('coordinator','SELECT eogp.recover_operational_issue($1,$2,$3,$4,$5,$6,$7,$8::jsonb,NULL) result',[id,report.commandId,'report',JSON.stringify(report.input)]),'22023');
 await unchangedFailure(run('coordinator',id,'triage',{...base(1),severityOptionId:null,expectedSeverityVersion:null,acknowledgedUnclassified:false}),'22023',await counts());
 const option=randomUUID(),severity=(expectedVersion,label,retired=false,commandId=randomUUID())=>call('coordinator','SELECT eogp.execute_operational_issue_severity($1,$2,$3,$4,$5,$6,$7::jsonb) result',[option,commandId,JSON.stringify({...base(expectedVersion),label,retired})]);
 const severityCommand=randomUUID();const initialSeverity=await severity(0,'Synthetic ordinary category',false,severityCommand);
 await run('coordinator',id,'triage',{...base(1),severityOptionId:option,expectedSeverityVersion:1,acknowledgedUnclassified:false});
 await severity(1,'Synthetic corrected category');
 assert.equal((await read('coordinator',id)).severity.label,'Synthetic ordinary category');
 await severity(2,'Synthetic corrected category',true);
 await unchangedFailure(severity(3,'Synthetic reactivation'),'P2811',await counts());
 await unchangedFailure(run('coordinator',id,'triage',{...base(2),severityOptionId:option,expectedSeverityVersion:3,acknowledgedUnclassified:false}),'P2811',await counts());
 await unchangedFailure(run('coordinator',id,'assign',{...base(2),ownerMembershipId:f.actors.outsider.member,sourceFingerprint:fp}),'42501',await counts());
 await run('coordinator',id,'assign',{...base(2),ownerMembershipId:f.actors.performer.member,sourceFingerprint:fp});
 assert.equal((await read('performer',id)).canPropose,true);
 assert.equal((await read('performer',id)).canManage,false);
 await denied(call('performer','SELECT eogp.read_operational_issue_private_context($1,$2,$3,$4,$5) result',[id]),'42501');
 await unchangedFailure(run('performer',id,'close',base(3)),'42501',await counts());
 await unchangedFailure(run('coordinator',id,'propose',{...base(3),sourceFingerprint:fp,summary:'Coordinator is not the selected owner'}),'42501',await counts());
 await run('performer',id,'propose',{...base(3),sourceFingerprint:fp,summary:'Synthetic first proposal\nSecond safe line'});
 await unchangedFailure(run('coordinator',id,'resolve',{...base(4),sourceFingerprint:fp,summary:'Cannot skip explicit review'}),'P2811',await counts());
 await run('coordinator',id,'review',{...base(4),sourceFingerprint:fp,decision:'return'});
 assert.equal((await read('coordinator',id)).stage,'assigned');
 await run('performer',id,'propose',{...base(5),sourceFingerprint:fp,summary:'Synthetic revised proposal'});
 await run('coordinator',id,'review',{...base(6),sourceFingerprint:fp,decision:'approve'});
 // Change only through the canonical task command. Issue decisions must stop until reviewed refresh.
 const task=(await call('coordinator','SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,0) result',[f.tasks[0]])).task;
 await call('coordinator',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,'update',$7::jsonb) result",[f.tasks[0],randomUUID(),JSON.stringify({expectedRevision:task.revision,label:'Synthetic changed briefing',dueAt:task.dueAt,assigneeMembershipId:task.assigneeMembershipId,acknowledgedReassignment:false,reason:'Synthetic canonical source correction'})]);
 const current=await source(f.tasks[0]);assert.notEqual(current.sourceFingerprint,fp);
 assert.equal((await read('coordinator',id)).sourceChanged,true);
 await unchangedFailure(run('coordinator',id,'resolve',{...base(7),sourceFingerprint:current.sourceFingerprint,summary:'Stale reviewed proposal cannot resolve'}),'P2812',await counts());
 await run('coordinator',id,'refresh_source',{...base(7),sourceFingerprint:current.sourceFingerprint});
 assert.equal((await read('coordinator',id)).review,null);
 await run('performer',id,'propose',{...base(8),sourceFingerprint:current.sourceFingerprint,summary:'Synthetic proposal after explicit refresh'});
 await run('coordinator',id,'review',{...base(9),sourceFingerprint:current.sourceFingerprint,decision:'approve'});
 const nonIssue=rows=>Object.fromEntries(Object.entries(rows).filter(([name])=>!['event_issue_commands','event_issue_revisions','event_issue_severity_revisions','audit_events','outbox_events','idempotency_records'].includes(name)));
 const owningBefore=nonIssue(await operationalIssueEffects(owner,f.org));
 await run('coordinator',id,'resolve',{...base(10),sourceFingerprint:current.sourceFingerprint,summary:'Synthetic recorded resolution; no source mutation'});
 await run('coordinator',id,'close',base(11));
 assert.deepEqual(nonIssue(await operationalIssueEffects(owner,f.org)),owningBefore);
 assert.equal((await api.workspace()).issues.length,0);
 assert.equal((await api.workspace('coordinator',true)).issues.length,1);
 await run('coordinator',id,'reopen',base(12));
 let detail=await read('coordinator',id);
 assert.equal(detail.cycle,2);assert.equal(detail.ownerMembershipId,null);assert.equal(detail.proposal,null);assert.equal(detail.review,null);assert.equal(detail.resolution,null);
 assert.equal(detail.history.length,13);
 assert.deepEqual((await run('coordinator',id,'report',report.input,report.commandId)).receipt,report.result.receipt);
 // Exact paging boundaries and retained safe history, without synthesizing journal rows.
 for(let version=13;version<55;version++)await run('coordinator',id,'edit',{...base(version),title:'Synthetic ordinary corrected title '+version,summary:'Synthetic safe correction retaining all previous facts'});
 detail=await read('coordinator',id);assert.equal(detail.history.length,50);assert.equal(detail.nextOffset,50);
 const older=await read('coordinator',id,50);assert.equal(older.history.length,5);assert.equal(older.nextOffset,null);
 assert.equal(new Set([...detail.history,...older.history].map(r=>r.commandId)).size,55);
 await unchangedFailure(run('coordinator',id,'edit',{...base(54),title:'Synthetic stale edit',summary:'Synthetic summary'}),'P2811',await counts());
 await unchangedFailure(run('coordinator',id,'edit',{...base(55),title:'Synthetic invalid\nmultiline title',summary:'Synthetic summary'}),'22023',await counts());
 await unchangedFailure(run('coordinator',id,'edit',{...base(55),title:'Synthetic valid title',summary:'\n\t'}),'22023',await counts());
 // Event-only issues cannot assign an unrelated task performer.
 const eventIssue=await api.report({taskId:null}),eventFp=eventIssue.source.sourceFingerprint;
 await run('coordinator',eventIssue.id,'triage',{...base(1),severityOptionId:null,expectedSeverityVersion:null,acknowledgedUnclassified:true});
 await unchangedFailure(run('coordinator',eventIssue.id,'assign',{...base(2),ownerMembershipId:f.actors.performer.member,sourceFingerprint:eventFp}),'42501',await counts());
 await run('coordinator',eventIssue.id,'assign',{...base(2),ownerMembershipId:f.actors.coordinator.member,sourceFingerprint:eventFp});
 await run('coordinator',eventIssue.id,'propose',{...base(3),sourceFingerprint:eventFp,summary:'Synthetic event-only coordination'});
 await run('coordinator',eventIssue.id,'review',{...base(4),sourceFingerprint:eventFp,decision:'approve'});
 await run('coordinator',eventIssue.id,'resolve',{...base(5),sourceFingerprint:eventFp,summary:'Synthetic event-only resolution'});
 await run('coordinator',eventIssue.id,'close',base(6));
 const owners=await call('coordinator','SELECT eogp.list_operational_issue_owners($1,$2,$3,$4,$5,0) result',[id]);
 assert.ok(owners.owners.some(r=>r.membershipId===f.actors.performer.member));
 assert.ok(!owners.owners.some(r=>r.membershipId===f.actors.outsider.member));
 const foreign=await operationalIssueFixture(owner),foreignApi=issueCommands(owner,foreign);
 await denied(foreignApi.read('coordinator',id),'P0002');
 await owner.query("DELETE FROM eogp.outbox_events WHERE organization_id=$1 AND topic IN('event.issue.changed.v1','event.issue.severity_changed.v1')",[f.org]);
 assert.deepEqual((await run('coordinator',id,'report',report.input,report.commandId)).receipt,report.result.receipt);
 assert.deepEqual((await severity(0,'Synthetic ordinary category',false,severityCommand)).receipt,initialSeverity.receipt);
 assert.equal((await read('coordinator',id)).version,55);
 for(let index=0;index<50;index++)await call('coordinator','SELECT eogp.execute_operational_issue_severity($1,$2,$3,$4,$5,$6,$7::jsonb) result',[randomUUID(),randomUUID(),JSON.stringify({...base(0),label:'Synthetic bounded option '+index,retired:false})]);
 await unchangedFailure(call('coordinator','SELECT eogp.execute_operational_issue_severity($1,$2,$3,$4,$5,$6,$7::jsonb) result',[randomUUID(),randomUUID(),JSON.stringify({...base(0),label:'Synthetic excess option',retired:false})]),'22023',await counts());
 await owner.query("UPDATE eogp.events SET status='archived' WHERE organization_id=$1 AND id=$2",[f.org,f.eventId]);
 assert.equal((await read('coordinator',id)).readOnly,true);
 assert.deepEqual((await run('coordinator',id,'report',report.input,report.commandId)).receipt,report.result.receipt);
 await unchangedFailure(run('coordinator',id,'edit',{...base(55),title:'Synthetic archived edit',summary:'Synthetic blocked correction'}),'55000',await counts());
 console.log('PASS issue domain: complete linked/event-only journeys, current explicit ownership, ACLs, retired pinned labels, return/review, canonical stale-source/refresh, 55-revision pagination, atomic failures and unchanged owning state');
 return f;
}
