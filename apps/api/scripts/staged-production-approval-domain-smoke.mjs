import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {stagedProductionApprovalFixture} from './staged-production-approval-fixture.mjs';
import {operationalIssueEffects as tenantEffects} from './operational-issue-fixture.mjs';

export async function verifyStagedProductionApprovalDomain({owner}){
 const f=await stagedProductionApprovalFixture(owner),{base,command,read,actors}=f;
 const state=()=>tenantEffects(owner,f.org);
 async function denied(operation,code){const before=await state();await assert.rejects(operation(),error=>error.code===code);assert.deepEqual(await state(),before,'Rejected stage command retained effects');}
 const withoutApproval=rows=>Object.fromEntries(Object.entries(rows).filter(([table])=>!['production_approval_policy_revisions','production_approval_revisions','audit_events','outbox_events','idempotency_records'].includes(table)));
 const beforePolicy=withoutApproval(await state()),policy=await f.configureStages();
 assert.deepEqual(withoutApproval(await state()),beforePolicy,'Policy configuration changed owning data or grants');
 assert.deepEqual((await f.policyCommand(policy.input,policy.commandId)).receipt,policy.result.receipt);
 await f.prepare();const submitted=await f.submit(),id=submitted.id;
 assert.equal((await read(id)).reviewSequence.activeStageId,f.stages[0].stageId);
 const decision=(key,version,index,value,cmd=randomUUID())=>f.decisionInput(id,version,index,value).then(input=>command(key,id,'decide',input,cmd));
 await denied(()=>decision('performer',1,1,'approve'),'P2801');
 await denied(()=>decision('performer',1,0,'approve'),'42501');
 await denied(()=>command('replacement',id,'decide',{...base(1),decision:'approve'}),'P2801');
 const wrong=await f.decisionInput(id,1,0,'approve');
 await denied(()=>command('replacement',id,'decide',{...wrong,stageFingerprint:'0'.repeat(64)}),'P2801');
 await denied(()=>command('replacement',id,'decide',{...wrong,actorMembershipId:actors.coordinator.member}),'22023');
 const beforeVotes=withoutApproval(await state()),firstId=randomUUID(),firstInput=await f.decisionInput(id,1,0,'approve');
 const first=await command('replacement',id,'decide',firstInput,firstId);
 assert.equal(first.receipt.stage,'under_review');assert.deepEqual((await command('replacement',id,'decide',firstInput,firstId)).receipt,first.receipt);
 await denied(()=>command('replacement',id,'decide',firstInput),'P2801');
 let detail=await read(id);assert.equal(detail.reviewSequence.activeStageId,f.stages[1].stageId);
 let own=await read(id,'replacement');assert.equal(own.reviewSequence.stages[0].canWithdrawVote,true);assert.equal(own.reviewSequence.stages[1].canReview,false);
 let next=await read(id,'performer');assert.equal(next.reviewSequence.stages[1].canReview,true);
 await decision('performer',2,1,'approve');detail=await read(id);assert.equal(detail.stage,'approved');
 assert.ok(detail.reviewSequence.stages.every(stage=>typeof stage.canReview==='boolean'&&typeof stage.canWithdrawVote==='boolean'));
 await denied(()=>command('replacement',id,'execute',base(3)),'P2801');
 await denied(()=>command('performer',id,'execute',base(3)),'P2801');
 await decision('replacement',3,0,'withdraw');await decision('replacement',4,0,'approve');detail=await read(id);
 assert.equal(detail.stage,'under_review');assert.equal(detail.reviewSequence.stages[1].hasStaleApprovals,true);assert.equal(detail.reviewSequence.stages[1].currentApprovalCount,0);
 await denied(()=>command('coordinator',id,'execute',base(5)),'P2801');
 await decision('performer',5,1,'approve');assert.deepEqual(withoutApproval(await state()),beforeVotes,'Stage decisions changed owning event/task/plan facts');
 const planBefore=await f.plan(),executeId=randomUUID(),executeInput=base(6),published=await command('coordinator',id,'execute',executeInput,executeId);
 assert.equal(published.receipt.nativeReceipt.stage,'published');assert.equal(published.receipt.nativeReceipt.version,planBefore.headVersion+1);
 assert.deepEqual((await command('coordinator',id,'execute',executeInput,executeId)).receipt,published.receipt);
 assert.deepEqual((await command('replacement',id,'decide',firstInput,firstId)).receipt,first.receipt);
 detail=await read(id);assert.equal(detail.stage,'executed');assert.equal(detail.history.length,7);assert.ok(detail.reviewSequence.stages.every(stage=>!stage.canReview&&!stage.canWithdrawVote));
 // Replacing a policy preserves earlier pinned stage names and blocks pending execution.
 await f.prepare();const pending=await f.submit(),oldName=f.stages[0].name;f.stages[0].name='Synthetic corrected first-stage label';await f.configureStages();
 await denied(async()=>f.command('replacement',pending.id,'decide',await f.decisionInput(pending.id,1,0,'approve')),'P2801');
 await command('coordinator',pending.id,'withdraw',base(1));assert.equal((await read(pending.id)).policyDocument.stages[0].name,oldName);
 assert.deepEqual((await command('coordinator',id,'execute',executeInput,executeId)).receipt,published.receipt);
 // A new canonical draft invalidates the exact submitted plan even if its windows are unchanged.
 const current=await f.plan(),another=await f.submit();
 await f.native('save',{expectedVersion:current.headVersion,windows:current.revision.windows,dependencyDocument:current.dependencyDocument,reason:'Synthetic canonical subject replacement'});
 await denied(async()=>command('replacement',another.id,'decide',await f.decisionInput(another.id,1,0,'approve')),'P2801');
 await command('coordinator',another.id,'withdraw',base(1));
 // Reusing one qualified member across stages still requires two separate decisions.
 const same=await stagedProductionApprovalFixture(owner,{reviewers:[['replacement'],['replacement']]});await same.configureStages();await same.prepare();const sameRequest=await same.submit();
 await same.command('replacement',sameRequest.id,'decide',await same.decisionInput(sameRequest.id,1,0,'approve'));
 assert.equal((await same.read(sameRequest.id)).stage,'under_review');
 await same.command('replacement',sameRequest.id,'decide',await same.decisionInput(sameRequest.id,2,1,'approve'));
 assert.equal((await same.read(sameRequest.id)).stage,'approved');
 await assert.rejects(same.command('replacement',sameRequest.id,'execute',same.base(3)),error=>error.code==='P2801');
 assert.equal((await same.command('coordinator',sameRequest.id,'execute',same.base(3))).receipt.nativeReceipt.stage,'published');
 // Surplus votes in one group cannot satisfy another group's missing quorum.
 const surplus=await stagedProductionApprovalFixture(owner,{reviewers:[['replacement','performer'],['replacement']]});await surplus.configureStages();await surplus.prepare();const surplusRequest=await surplus.submit();
 await surplus.command('replacement',surplusRequest.id,'decide',await surplus.decisionInput(surplusRequest.id,1,0,'approve'));
 async function setReviewerRevocation(value){await owner.query('BEGIN');try{await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[surplus.org,surplus.actors.preparer.member]);await owner.query('UPDATE eogp.user_role_grants SET revoked_at=$2::timestamptz WHERE id=$1',[surplus.reviewerGrants.replacement,value]);await owner.query('COMMIT');}catch(error){await owner.query('ROLLBACK');throw error;}}
 const revoked=(await owner.query('SELECT revoked_at::text value FROM eogp.user_role_grants WHERE id=$1',[surplus.reviewerGrants.replacement])).rows[0].value;
 try{await setReviewerRevocation((await owner.query('SELECT clock_timestamp()::text value')).rows[0].value);await surplus.command('performer',surplusRequest.id,'decide',await surplus.decisionInput(surplusRequest.id,2,0,'approve'));}finally{await setReviewerRevocation(revoked);}
 const surplusRead=await surplus.read(surplusRequest.id);assert.equal(surplusRead.stage,'under_review');assert.equal(surplusRead.reviewSequence.stages[0].currentApprovalCount,2);assert.equal(surplusRead.reviewSequence.currentApprovalCount,1);assert.equal(surplusRead.reviewSequence.stages[1].currentApprovalCount,0);
 // Configuration does not permit arbitrary rules, repeated stage identities or impossible quotas.
 const version=(await surplus.policyRead()).version,input={expectedVersion:version,enabled:true,format:2,stages:surplus.stages};
 for(const invalid of [{...input,stages:[surplus.stages[0],surplus.stages[0]]},{...input,stages:[{...surplus.stages[0],quorum:3}]},{...input,stages:[{...surplus.stages[0],reviewerMembershipIds:[surplus.actors.replacement.member,surplus.actors.replacement.member]}]},{...input,condition:{arbitrary:true}},{...input,format:3}])await assert.rejects(surplus.policyPreview(invalid),error=>error.code==='22023');
 console.log('PASS ordered domain: explicit policy/current stage/immutable basis, scoped capabilities, stale/early/duplicate denial, earlier withdrawal/re-review, publisher exclusion, same-member separate stages, pinned policy/source history, original recovery and unchanged owning facts until explicit publication');
}
