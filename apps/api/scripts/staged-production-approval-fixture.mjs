import {randomUUID} from 'node:crypto';
import {productionApprovalFixture} from './production-approval-fixture.mjs';

export async function stagedProductionApprovalFixture(owner,{reviewers=[['replacement'],['performer']]}={}){
 const fixture=await productionApprovalFixture(owner);
 const stages=reviewers.map((keys,index)=>({stageId:randomUUID(),name:'Synthetic explicit review '+(index+1),reviewerMembershipIds:keys.map(key=>fixture.actors[key].member),quorum:1}));
 async function configureStages(){
  const policy=await fixture.policyRead('preparer'),input={expectedVersion:policy.version,enabled:true,format:2,stages};
  const preview=await fixture.policyPreview(input),commandId=randomUUID(),body={...input,reviewFingerprint:preview.reviewFingerprint,reviewed:true,reason:'Synthetic explicitly configured ordered publication review'};
  return{input:body,commandId,result:await fixture.policyCommand(body,commandId)};
 }
 async function decisionInput(id,expectedVersion,index,decision){
  const details=await fixture.read(id),stage=details.reviewSequence.stages.find(item=>item.stageId===stages[index].stageId);
  return{...fixture.base(expectedVersion),stageId:stage.stageId,stageFingerprint:stage.stageFingerprint,decision};
 }
 return{...fixture,stages,configureStages,decisionInput};
}
