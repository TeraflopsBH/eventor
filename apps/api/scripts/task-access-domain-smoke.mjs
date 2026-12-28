import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export async function verifyTaskAccessDomain(c,f,partner,legacy){
 const {org,eventId,actors}=f,coordinator=actors.coordinator;
 async function call(key,sql,values){
  const a=actors[key];await c.query('BEGIN');try{
   await c.query('SET LOCAL ROLE eventor_runtime');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,a.member]);
   const r=(await c.query(sql,values)).rows[0]?.result;await c.query('COMMIT');return r;
  }catch(e){await c.query('ROLLBACK');throw e;}
 }
 const args=key=>[org,actors[key].member,actors[key].session,eventId];
 const created=await call('coordinator',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[...args('coordinator'),randomUUID(),JSON.stringify({label:'Synthetic access-controlled task',dueAt:null,assigneeMembershipId:null,reason:'Synthetic separate unassigned work'})]);
 const task=created.receipt.taskId;
 const context=(key='coordinator')=>call(key,'SELECT eogp.read_task_access($1,$2,$3,$4,$5) result',[...args(key),task]);
 assert.deepEqual(await context(),{canManage:false});
 await c.query('BEGIN');try{
  await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true)",[org]);
  const issuerRole=randomUUID();
  await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic independent task delegation','organization')",[issuerRole,org,'CI-TASK-ACCESS-'+issuerRole]);
  await c.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'organization.manage'),($1,$2,'task.perform')",[org,issuerRole]);
  await c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$4)",[org,coordinator.member,issuerRole,actors.preparer.member]);
  // Replace the fixture's broad performer source with no source before the explicit task-only grant.
  await c.query("UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp(),expires_at=NULL WHERE organization_id=$1 AND membership_id=$2",[org,actors.performer.member]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}
 assert.equal((await context()).canManage,true);
 assert.equal((await c.query("SELECT has_table_privilege('eventor_runtime','eogp.audit_events','INSERT') allowed")).rows[0].allowed,true,'Predecessor runtime audit privilege unexpectedly changed');
 await assert.rejects(call('coordinator',"INSERT INTO eogp.audit_events(organization_id,actor_organization_id,actor_membership_id,actor_kind,action,aggregate_type,aggregate_id,safe_metadata) VALUES($1,$1,$2,'membership','event.task_access.grant.v1','user_role_grant',$3,$4::jsonb)",[org,coordinator.member,randomUUID(),JSON.stringify({commandId:randomUUID(),receipt:{grantId:randomUUID()}})]),e=>e.code==='42501','Raw runtime audit INSERT forged task-access provenance');
 console.log('PASS retained historical audit INSERT privilege cannot forge the new task-access receipt family; owner command remains required');

 const input={membershipId:actors.performer.member,expectedRevision:1,expiresAt:null,reason:'Synthetic explicitly reviewed task-only access'};
 const review=(kind,value=input)=>call('coordinator','SELECT eogp.review_task_access($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args('coordinator'),task,kind,JSON.stringify(value)]);
 const command=(kind,value,fingerprint,id=randomUUID())=>call('coordinator','SELECT eogp.execute_task_access($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) result',[...args('coordinator'),task,id,kind,JSON.stringify(value),fingerprint]);
 const counts=async()=>(await c.query("SELECT (SELECT count(*) FROM eogp.roles) roles,(SELECT count(*) FROM eogp.user_role_grants) grants,(SELECT count(*) FROM eogp.audit_events) audits,(SELECT count(*) FROM eogp.outbox_events) outbox")).rows[0];
 const before=await counts(),prepared=await review('grant');assert.deepEqual(await counts(),before,'Read/review changed canonical facts');
 const id=randomUUID(),granted=await command('grant',input,prepared.reviewFingerprint,id);assert.equal(granted.createdNow,true);assert.equal(granted.receipt.membershipId,actors.performer.member);
 assert.deepEqual((await command('grant',input,prepared.reviewFingerprint,id)).receipt,granted.receipt);
 const grant=granted.receipt.grantId;
 assert.equal((await context()).sources[0].state,'active');
 await assert.rejects(review('grant'),e=>e.code==='P2721');
 const unchanged=(await call('coordinator','SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,0) result',[...args('coordinator'),task])).task;
 assert.equal(unchanged.assigneeMembershipId,null,'Granting access assigned responsibility');
 await assert.rejects(call('performer','SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,0) result',[...args('performer'),task]),e=>e.code==='P0002');
 await call('coordinator',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,'update',$7::jsonb) result",[...args('coordinator'),task,randomUUID(),JSON.stringify({label:unchanged.label,dueAt:null,assigneeMembershipId:actors.performer.member,reason:'Synthetic separate assignment after access review',expectedRevision:1,acknowledgedReassignment:true})]);
 await call('performer',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,'acknowledge',$7::jsonb) result",[...args('performer'),task,randomUUID(),JSON.stringify({expectedRevision:2,reason:'Synthetic colleague acknowledged exact assigned task'})]);
 await call('performer',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,'start',$7::jsonb) result",[...args('performer'),task,randomUUID(),JSON.stringify({expectedRevision:3,reason:'Synthetic colleague starts work',evidenceNote:null})]);
 assert.deepEqual((await command('grant',input,prepared.reviewFingerprint,id)).receipt,granted.receipt,'Original recovery overwrote later progress');
 const revoke={grantId:grant,expectedRevision:4,reason:'Synthetic explicit revocation with history retained'},rr=await review('revoke',revoke);
 assert.equal(rr.proposal.hasOtherTaskAccess,false);
 const revoked=await command('revoke',revoke,rr.reviewFingerprint);assert.equal(revoked.createdNow,true);assert.ok(revoked.receipt.revokedAt);
 const sourceHistory=(await context()).sources[0];assert.equal(sourceHistory.state,'revoked');assert.equal(sourceHistory.revokedByName,coordinator.name);assert.equal(sourceHistory.revocationReason,revoke.reason);
 await assert.rejects(call('performer','SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,0) result',[...args('performer'),task]),e=>e.code==='42501');
 assert.deepEqual((await command('grant',input,prepared.reviewFingerprint,id)).receipt,granted.receipt);
 const current=(await call('coordinator','SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,0) result',[...args('coordinator'),task]));
 assert.equal(current.task.status,'in_progress');assert.equal(current.task.assigneeMembershipId,actors.performer.member);assert.equal(current.history.length,4);

 const next={...input,expectedRevision:4};
 const deny=(work,codes)=>assert.rejects(work,e=>codes.includes(e.code),'Expected precise task-access rejection');
 const noEffects=await counts();
 await deny(review('grant',{...next,membershipId:coordinator.member}),['42501']);
 await deny(review('grant',{...next,membershipId:partner.actors.performer.member}),['42501']);
 await deny(review('grant',{...next,unknown:true}),['22023']);
 await deny(review('grant',{...next,expectedRevision:3}),['P2721']);
 await deny(review('grant',{...next,expiresAt:'tomorrow'}),['22023']);
 await deny(review('grant',{...next,expiresAt:'2020-01-01T00:00:00Z'}),['P2533']);
 await deny(call('performer','SELECT eogp.read_task_access($1,$2,$3,$4,$5) result',[...args('performer'),task]),['42501']);
 await deny(call('coordinator','SELECT eogp.review_task_access($1,$2,$3,$4,$5,$6,$7::jsonb) result',[org,coordinator.member,partner.actors.coordinator.session,eventId,task,'grant',JSON.stringify(next)]),['42501']);
 await deny(call('coordinator','SELECT eogp.review_task_access($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args('coordinator'),legacy.internal,'grant',JSON.stringify(next)]),['P0002']);
 await deny(call('coordinator','SELECT eogp.retire_organization_event_role($1,$2,$3) result',[org,coordinator.member,granted.receipt.roleId]),['P0002']);
 assert.deepEqual(await counts(),noEffects,'Rejected/read/review commands retained effects');
 const issuerGrant=(await c.query("SELECT g.id,g.role_id FROM eogp.user_role_grants g JOIN eogp.role_permissions rp ON rp.organization_id=g.organization_id AND rp.role_id=g.role_id WHERE g.organization_id=$1 AND g.membership_id=$2 AND rp.permission_code='organization.manage' AND g.scope_kind='organization' AND g.revoked_at IS NULL",[org,coordinator.member])).rows[0];
 await c.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '10 minutes' WHERE id=$1",[issuerGrant.id]);
 await deny(review('grant',next),['P2533']);
 await deny(review('grant',{...next,expiresAt:new Date(Date.now()+1800000).toISOString()}),['P2533']);
 const finite={...next,expiresAt:new Date(Date.now()+300000).toISOString()},finiteReview=await review('grant',finite);
 assert.ok(finiteReview.proposal.authority.ceilingExpiresAt);assert.equal('userId'in finiteReview.proposal.recipient,false);
 const finiteCommand=randomUUID(),finiteReceipt=await command('grant',finite,finiteReview.reviewFingerprint,finiteCommand);
 assert.ok(finiteReceipt.receipt.expiresAt);
 const removeFinite={grantId:finiteReceipt.receipt.grantId,expectedRevision:4,reason:'Synthetic finite source removal'},removeReview=await review('revoke',removeFinite);
 await command('revoke',removeFinite,removeReview.reviewFingerprint);
 assert.deepEqual((await command('grant',finite,finiteReview.reviewFingerprint,finiteCommand)).receipt,finiteReceipt.receipt,'Finite source recovery reactivated revoked access');
 await c.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE id=$1',[issuerGrant.id]);
 const staleReview=await review('grant',next);await c.query("UPDATE eogp.users SET display_name=display_name||' changed' WHERE id=$1",[actors.performer.user]);const beforeStale=await counts();
 await deny(command('grant',next,staleReview.reviewFingerprint),['P2721']);assert.deepEqual(await counts(),beforeStale);
 await c.query('UPDATE eogp.users SET display_name=$2 WHERE id=$1',[actors.performer.user,actors.performer.name]);
 await c.query("UPDATE eogp.roles SET retired_at=clock_timestamp() WHERE id=$1",[issuerGrant.role_id]);assert.equal((await context()).canManage,true,'Retiring an issuer role silently revoked an existing grant');
 await c.query('INSERT INTO eogp.platform_admin_access(user_id,organization_id,membership_id,role_id,grant_id) VALUES($1,$2,$3,$4,$5)',[coordinator.user,org,coordinator.member,issuerGrant.role_id,issuerGrant.id]);
 assert.deepEqual(await context(),{canManage:false},'Managed source qualified as independent delegation authority');
 const ordinaryRole=randomUUID();await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic separate ordinary authority','organization')",[ordinaryRole,org,'CI-ORDINARY-'+ordinaryRole]);
 await c.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'organization.manage'),($1,$2,'task.perform')",[org,ordinaryRole]);
 await c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$4)",[org,coordinator.member,ordinaryRole,actors.preparer.member]);
 assert.equal((await context()).canManage,true,'Independent ordinary authority could not qualify alongside exact managed provenance');
 await c.query('DELETE FROM eogp.platform_admin_access WHERE user_id=$1 AND organization_id=$2',[coordinator.user,org]);

 await c.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=ANY($2::uuid[]) AND permission_code='task.perform'",[org,[issuerGrant.role_id,ordinaryRole]]);
 const exactRole=randomUUID(),exactGrant=randomUUID();
 await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic existing exact-task authority','task')",[exactRole,org,'CI-EXACT-'+exactRole]);
 await c.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'task.perform')",[org,exactRole]);
 await c.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_task_event_id,scope_task_id,granted_by_membership_id) VALUES($1,$2,$3,$4,'task',$5,$6,$7)",[exactGrant,org,coordinator.member,exactRole,eventId,task,actors.preparer.member]);
 const exactReview=await review('grant',next);assert.equal(exactReview.proposal.authority.sources.find(s=>s.permission==='task.perform').grantId,exactGrant);
 await deny(review('revoke',{grantId:exactGrant,expectedRevision:4,reason:'Synthetic legacy source must stay outside this workflow'}),['P0002']);
 const otherTask=(await call('coordinator',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[...args('coordinator'),randomUUID(),JSON.stringify({label:'Synthetic distinct task access scope',dueAt:null,assigneeMembershipId:null,reason:'Synthetic separate scope control'})])).receipt.taskId;
 await deny(call('coordinator','SELECT eogp.review_task_access($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args('coordinator'),otherTask,'grant',JSON.stringify({...next,expectedRevision:1})]),['42501']);
 await c.query("UPDATE eogp.user_role_grants SET scope_kind='event',scope_event_id=$2,scope_task_event_id=NULL,scope_task_id=NULL WHERE id=$1",[exactGrant,eventId]);
 assert.deepEqual(await context(),{canManage:false},'Event-scoped task.perform was inferred');
 await c.query("UPDATE eogp.user_role_grants SET scope_kind='task',scope_event_id=NULL,scope_task_event_id=$2,scope_task_id=$3 WHERE id=$1",[exactGrant,eventId,task]);
 const finalReview=await review('grant',next),finalGrant=await command('grant',next,finalReview.reviewFingerprint);
 await call('performer',"SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,'complete',$7::jsonb) result",[...args('performer'),task,randomUUID(),JSON.stringify({expectedRevision:4,reason:'Synthetic completion through the current task-only source',evidenceNote:null})]);
 await deny(review('grant',{...next,expectedRevision:5,membershipId:actors.replacement.member}),['55000']);
 const terminalRevoke={grantId:finalGrant.receipt.grantId,expectedRevision:5,reason:'Synthetic source revocation preserves completed task'},terminalReview=await review('revoke',terminalRevoke);
 await command('revoke',terminalRevoke,terminalReview.reviewFingerprint);
 const terminal=(await call('coordinator','SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,0) result',[...args('coordinator'),task]));
 assert.equal(terminal.task.status,'completed');assert.equal(terminal.history.length,5);
 assert.deepEqual((await command('grant',input,prepared.reviewFingerprint,id)).receipt,granted.receipt,'Completed-task recovery reactivated old access');
 console.log('PASS exact-task issuer qualification is limited to that task, no event performer inference, legacy source adoption blocked; completed-task new grant denied and source revocation/history recovery retained');
 console.log('PASS strict/self/foreign/session/legacy/stale/expiry denials without effects; finite and indefinite issuer ceilings, original finite receipt after revoke, recipient-name drift, retired-role retention, managed-only denial and independent dual-source qualification');
 console.log('PASS real runtime reviewed task-only grant, zero-effect review, separate assignment, actual colleague ack/work, original recovery after later facts/revocation, explicit revoke and retained task/history');
}
