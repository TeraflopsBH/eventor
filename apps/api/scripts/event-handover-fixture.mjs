import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {productionApprovalFixture} from './production-approval-fixture.mjs';
import {timetableFixture} from './production-timetable-fixture.mjs';
import {issueCommands,operationalIssueEffects} from './operational-issue-fixture.mjs';
export async function eventHandoverFixture(c,{production=true}={}){
 assert.match((await c.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]{16}$/);
 const f=production?await productionApprovalFixture(c):await timetableFixture(c),{org,eventId,actors}=f;
 const args=key=>{const actor=typeof key==='string'?actors[key]:key;return[org,actor.member,actor.session,eventId];};
 async function owner(operation){await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actors.coordinator.member]);const value=await operation();await c.query('COMMIT');return value;}catch(error){await c.query('ROLLBACK');throw error;}}
 async function call(key,statement,values=[]){const actor=typeof key==='string'?actors[key]:key;await c.query('BEGIN');try{await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor.member]);const value=(await c.query(statement,values)).rows[0]?.result;await c.query('COMMIT');return value;}catch(error){await c.query('ROLLBACK');throw error;}}
 const peerGrants={...(f.reviewerGrants??{})};let peerRole=f.reviewerRole;
 if(!production){peerRole=randomUUID();await owner(async()=>{await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic independently qualified handover coordinator','event')",[peerRole,org,'CI-HANDOVER-'+peerRole]);await c.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'event.manage'),($1,$2,'task.assign')",[org,peerRole]);for(const key of ['replacement','performer']){peerGrants[key]=randomUUID();await c.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,$4,'event',$5,$6)",[peerGrants[key],org,actors[key].member,peerRole,eventId,actors.preparer.member]);}});}
 const fixture={...f,args,owner,call,peerGrants,peerRole};
 const issues=issueCommands(c,fixture);let reported;
 const cue=(action,input,key='coordinator',command=randomUUID())=>call(key,'SELECT eogp.execute_run_sheet($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args(key),command,action,JSON.stringify(input)]);
 if(production){
  await f.prepare();const plan=await f.plan();await f.native('publish',{expectedVersion:plan.headVersion,sourceFingerprint:plan.revision.sourceFingerprint,reason:'Synthetic approved handover plan'});reported=await issues.report();
  let saved=await cue('save',{expectedVersion:0,timetableVersion:plan.headVersion+1,cues:[{taskId:f.tasks[0],sessionId:null,kind:'briefing',instruction:'Synthetic earlier production briefing'}],reason:'Synthetic initial published cue source'});
  await cue('review',{expectedVersion:1,sourceFingerprint:saved.receipt.sourceFingerprint,reason:'Synthetic reviewed earlier production cue'});await cue('publish',{expectedVersion:2,sourceFingerprint:saved.receipt.sourceFingerprint,reason:'Synthetic explicit earlier cue publication'});await cue('start',{publicationVersion:3,taskId:f.tasks[0],expectedActualRevision:0,reason:'Synthetic outstanding earlier cue actual'});
  saved=await cue('save',{expectedVersion:3,timetableVersion:plan.headVersion+1,cues:[{taskId:f.tasks[1],sessionId:null,kind:'teardown',instruction:'Synthetic current cleanup cue'}],reason:'Synthetic later run sheet preserves earlier actual history'});
  await cue('review',{expectedVersion:4,sourceFingerprint:saved.receipt.sourceFingerprint,reason:'Synthetic reviewed later cue source'});await cue('publish',{expectedVersion:5,sourceFingerprint:saved.receipt.sourceFingerprint,reason:'Synthetic explicit later cue publication'});
 }
 const workspace=(key='coordinator',offset=0)=>call(key,'SELECT eogp.read_event_handovers($1,$2,$3,$4,$5) result',[...args(key),offset]);
 const read=(id,key='coordinator',section='tasks',offset=0)=>call(key,'SELECT eogp.read_event_handover($1,$2,$3,$4,$5,$6,$7) result',[...args(key),id,section,offset]);
 const preview=(input,key='coordinator',section='tasks',offset=0)=>call(key,'SELECT eogp.preview_event_handover($1,$2,$3,$4,$5::jsonb,$6,$7) result',[...args(key),JSON.stringify(input),section,offset]);
 const command=(key,id,action,input,idempotency=randomUUID())=>call(key,'SELECT eogp.execute_event_handover($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[...args(key),id,idempotency,action,JSON.stringify(input)]);
 const defaultItems=()=>[{itemId:randomUUID(),label:'Synthetic outstanding handover follow-up',state:'open',note:'Synthetic ordinary coordination evidence'}];
 async function offer({key='coordinator',incoming='replacement',id=randomUUID(),items=defaultItems()}={}){const current=await workspace(key),input={expectedVersion:current.headVersion,incomingMembershipId:actors[incoming]?.member??incoming,items},review=await preview(input,key),body={...input,sourceFingerprint:review.document.sourceFingerprint,reviewFingerprint:review.reviewFingerprint,reviewed:true,acknowledgedOutstanding:true,reason:'Synthetic outgoing reviewed exact source, recipient and outstanding obligations'},cmd=randomUUID(),result=await command(key,id,'offer',body,cmd);return{id,input:body,cmd,result,preview:review};}
 async function decisionInput(id,key='replacement',action='accept'){const detail=await read(id,key);return{expectedVersion:detail.version,sourceFingerprint:detail.sourceFingerprint,reviewed:true,reason:'Synthetic independently reviewed handover decision',...(action==='accept'?{reviewFingerprint:detail.acceptFingerprint,acknowledgedOutstanding:true}:{})};}
 return{...fixture,issues,reported,cue,workspace,read,preview,command,defaultItems,offer,decisionInput};
}
export async function handoverEffects(c,org){return operationalIssueEffects(c,org);}
export async function handoverSourceEffects(c,org){const result=await handoverEffects(c,org);delete result.event_handover_revisions;result.audit_events=result.audit_events.filter(row=>!row.action.startsWith('event.handover.'));result.outbox_events=result.outbox_events.filter(row=>row.topic!=='event.handover.changed.v1');result.idempotency_records=result.idempotency_records.filter(row=>!row.operation_id.startsWith('event.handover.'));return result;}
