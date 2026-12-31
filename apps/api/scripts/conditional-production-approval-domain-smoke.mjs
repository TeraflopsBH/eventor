import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {conditionalProductionApprovalFixture} from './conditional-production-approval-fixture.mjs';
import {productionApprovalEffects} from './production-approval-fixture.mjs';
export async function verifyConditionalProductionApprovalDomain({owner}){
 const f=await conditionalProductionApprovalFixture(owner);
 await f.prepare();const full=await f.plan();assert.ok(full.revision.windows.length>=2);
 const conditions=[f.condition('windowCount','at_least',full.revision.windows.length),f.condition('unplannedTaskCount','at_most',full.revision.source.unplannedCount)];
 const proposed=await f.conditionalInput(conditions),facts={windowCount:full.revision.windows.length,unplannedTaskCount:full.revision.source.unplannedCount};
 const before=await productionApprovalEffects(owner,f.org),preview=await f.synthetic(proposed,facts);
 assert.equal(preview.synthetic,true);assert.equal(preview.evaluation.allSatisfied,true);assert.equal(preview.preview.document.format,3);assert.deepEqual(preview.preview.document.conditions,conditions);
 assert.deepEqual(preview.evaluation.conditions.map(row=>[row.actual,row.threshold,row.satisfied]),conditions.map(row=>[facts[row.fact],row.threshold,true]));
 assert.deepEqual(await productionApprovalEffects(owner,f.org),before,'Synthetic preview made effects');
 const negative=await f.synthetic(proposed,{...facts,windowCount:facts.windowCount-1});assert.equal(negative.evaluation.allSatisfied,false);assert.equal(negative.preview.reviewFingerprint,preview.preview.reviewFingerprint,'Synthetic counts changed the policy identity');
 const changedPreview=await f.policyPreview({...proposed,conditions:[{...conditions[0],threshold:conditions[0].threshold+1},conditions[1]]});assert.notEqual(changedPreview.reviewFingerprint,preview.preview.reviewFingerprint);
 await assert.rejects(f.synthetic(proposed,facts,'coordinator'),{code:'42501'});
 const malformed=[[],[...conditions,{...conditions[0]}],[{...conditions[0],fact:'guestCount'}],[{...conditions[0],operator:'eval'}],[{...conditions[0],threshold:'2'}],[{...conditions[0],threshold:-1}],[{...conditions[0],threshold:1.5}],[{...conditions[0],extra:true}],[{...conditions[0],conditionId:'invalid'}],Array.from({length:11},()=>({...conditions[0],conditionId:randomUUID()}))];
 for(const value of malformed)await assert.rejects(f.policyPreview({...proposed,conditions:value}),{code:'22023'});
 for(const bad of [{...facts,windowCount:'2'},{...facts,unplannedTaskCount:null},{windowCount:1},{...facts,secret:1}])await assert.rejects(f.synthetic(proposed,bad),{code:'22023'});
 await assert.rejects(f.policyPreview({...proposed,format:4}),{code:'22023'});
 await assert.rejects(f.policyPreview({...proposed,format:2}),{code:'22023'});
 const configured=await f.configureConditions(conditions);
 // A reviewed smaller canonical plan fails actual facts even after a passing
 // synthetic preview. Only a new explicit owning save/review can correct it.
 await f.native('save',{expectedVersion:full.headVersion,windows:[full.revision.windows[0]],dependencyDocument:{schemaVersion:1,links:[]},reason:'Synthetic smaller canonical source'});
 let plan=await f.plan();await f.native('review',{expectedVersion:plan.headVersion,reviewFingerprint:plan.reviewFingerprint,acknowledgedUnplanned:true,reason:'Synthetic explicitly reviewed smaller source'});
 let workspace=await f.list();assert.equal(workspace.policyConditionEvaluation.allSatisfied,false);assert.equal(workspace.policyConditionEvaluation.conditions[0].satisfied,false);
 const failedBefore=await productionApprovalEffects(owner,f.org);await assert.rejects(f.submit(),{code:'P2801'});assert.deepEqual(await productionApprovalEffects(owner,f.org),failedBefore,'Failed conditions left effects');
 // The additional policy also fences the existing native publication entry.
 plan=await f.plan();await assert.rejects(f.native('publish',{expectedVersion:plan.headVersion,sourceFingerprint:plan.revision.sourceFingerprint,reason:'Synthetic attempt to bypass failed conditions'}),{code:'P2801'});
 await f.prepare();workspace=await f.list();assert.equal(workspace.policyConditionEvaluation.allSatisfied,true);assert.deepEqual(workspace.policyConditionEvaluation.facts,facts);
 const submitted=await f.submit(),initial=await f.read(submitted.id);assert.equal(initial.conditionEvaluation.allSatisfied,true);assert.equal(initial.conditionEvaluation.planVersion,initial.planVersion);
 assert.deepEqual(initial.conditionEvaluation.facts,facts);assert.equal(initial.reviewSequence.stages.length,2);
 await assert.rejects(f.command('performer',submitted.id,'decide',await f.decisionInput(submitted.id,1,1,'approve')),{code:'P2801'});
 await f.command('replacement',submitted.id,'decide',await f.decisionInput(submitted.id,1,0,'approve'));
 await assert.rejects(f.command('coordinator',submitted.id,'execute',f.base(2)),{code:'P2801'});
 await f.command('performer',submitted.id,'decide',await f.decisionInput(submitted.id,2,1,'approve'));
 // Conditions confer no stage bypass, and earlier withdrawal still fences the
 // later recorded basis until both stages are explicitly reviewed again.
 await f.command('replacement',submitted.id,'decide',await f.decisionInput(submitted.id,3,0,'withdraw'));
 await assert.rejects(f.command('coordinator',submitted.id,'execute',f.base(4)),{code:'P2801'});
 await f.command('replacement',submitted.id,'decide',await f.decisionInput(submitted.id,4,0,'approve'));
 assert.equal((await f.read(submitted.id)).reviewSequence.stages[1].hasStaleApprovals,true);
 await f.command('performer',submitted.id,'decide',await f.decisionInput(submitted.id,5,1,'approve'));
 const commandId=randomUUID(),input=f.base(6),executed=await f.command('coordinator',submitted.id,'execute',input,commandId);
 assert.equal(executed.receipt.stage,'executed');assert.equal((await f.plan()).revision.stage,'published');
 const original=await f.command('coordinator',submitted.id,'execute',input,commandId);assert.equal(original.createdNow,false);assert.deepEqual(original.receipt,executed.receipt);
 const changed=[f.condition('windowCount','at_most',0)];await f.configureConditions(changed);
 assert.equal((await f.list()).policyConditionEvaluation.allSatisfied,false);
 const retained=await f.read(submitted.id);assert.deepEqual(retained.policyDocument.conditions,conditions);assert.equal(retained.conditionEvaluation.allSatisfied,true);
 assert.deepEqual((await f.policyCommand(configured.input,configured.commandId)).receipt,configured.result.receipt);
 assert.deepEqual((await f.command('coordinator',submitted.id,'execute',input,commandId)).receipt,executed.receipt);
 console.log('PASS conditional domain: strict bounded allowlisted conjunction, synthetic/actual separation, equality/failing-source zero effects, explicit owning correction, all-stage quorum/basis and publication, pinned history/original receipts after policy replacement');
}
